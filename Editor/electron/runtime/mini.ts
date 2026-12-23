import { LuaWorkerSession } from './luaWorker';
import { projectStrategy } from '../../src/editor/roblox';
import { resolveImageAssets } from '../../src/shared/imageAssets';
import { allNodes, emptyScripts, interfaceNameError, type UIDocument, type UINode } from '../../src/shared/uiDocument';
import { applyRuntimePatch, type RuntimeCommand, type RuntimeFrame, type RuntimePatch } from '../../src/shared/runtime';
import type { PlatformRuntime } from './platform';

const strategy = projectStrategy('mini');
const button = (node: UINode) => ['TextButton', 'ImageButton'].includes(node.className);
interface Preview {
  nodes: { visible: boolean; enabled: boolean; text?: string }[];
  logs: string[] | Record<string, never>;
}

export const MiniRuntime: PlatformRuntime = {
  async start(directory, source, assets) {
    const document = resolveImageAssets(strategy.validate(source), assets);
    const session = new MiniSession(directory, document, 'mini');
    try {
      const frame = await session.start();
      return { session, frame };
    } catch (error) { session.abort(); throw error; }
  },
};

class MiniSession extends LuaWorkerSession {
  start() {
    const { name, root, scripts } = this.frame.document;
    const tree = allNodes(root);
    const indices = new Map(tree.map((node, i) => [node.id, i + 1]));
    const nodes = tree.map(node => ({
      name: node.name, visible: (node === root ? node.properties.Enabled : node.properties.Visible) !== false,
      button: button(node), children: node.children.map(child => indices.get(child.id)),
      ...(typeof node.properties.Text === 'string' ? { text: node.properties.Text } : {}),
    }));
    // Older Mini documents inherited the untouched Roblox script template.
    const legacy = !interfaceNameError(name) && emptyScripts(name);
    const unchanged = legacy && scripts.source === legacy.source && scripts.integration === legacy.integration;
    return this.request({ type: 'start', name, nodes, ...(unchanged ? { source: '', integration: '' } : scripts) });
  }

  protected async execute(command: RuntimeCommand) {
    if (command.type === 'show' || command.type === 'hide') return this.request({ type: command.type });
    if (command.type !== 'event' && command.type !== 'set') throw new Error('Mini 暂不支持该输入。');
    const { root } = this.frame.document;
    const nodes = allNodes(root);
    const index = nodes.findIndex(node => node.id === command.node);
    const node = nodes[index];
    if (!node) throw new Error('无效的 Mini 节点。');
    if (command.type === 'event') {
      if (!button(node)) throw new Error('无效的 Mini 按钮。');
      const visible = (item: UINode): boolean => (item === root ? item.properties.Enabled : item.properties.Visible) !== false
        && (item === node || item.children.some(visible));
      if (!visible(root) || this.frame.disabled.includes(node.id)) return { ...this.frame, logs: [] };
      return this.request({ type: 'event', index: index + 1 });
    }
    const { property, value } = command;
    const change = property === 'Name' ? { name: value as string } : { properties: { [property]: value } };
    const document = strategy.validate(applyRuntimePatch(this.frame.document, { [node.id]: change }));
    const key = property === 'Text' ? 'Title' : property === 'Name' ? 'Name'
      : property === 'Visible' || node === root && property === 'Enabled' ? 'Visible' : null;
    if (!key) return this.frame = { ...this.frame, document, logs: [] };
    this.frame.document = document;
    return this.request({ type: 'set', index: index + 1, key, value });
  }

  private async request(input: unknown): Promise<RuntimeFrame> {
    const result = await this.dispatch<Preview>(input);
    const { document } = this.frame;
    const disabled: string[] = [];
    const patch: RuntimePatch = {};
    allNodes(document.root).forEach((node, i) => {
      const state = result.nodes[i];
      if (!state.enabled) disabled.push(node.id);
      const properties: Record<string, string | boolean> = {};
      const visible = i === 0 ? 'Enabled' : 'Visible';
      if (visible in node.properties && node.properties[visible] !== state.visible) properties[visible] = state.visible;
      if ('Text' in node.properties && node.properties.Text !== state.text) {
        if (typeof state.text !== 'string') throw new Error('Mini Title 需要字符串。');
        properties.Text = state.text;
      }
      if (Object.keys(properties).length) patch[node.id] = { properties };
    });
    const updated = strategy.validate(applyRuntimePatch(document, patch));
    return this.frame = { document: updated, disabled, listeners: {}, logs: Object.values(result.logs).map(message => ({ kind: 'output', message })) };
  }

}
