import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import { projectStrategy } from '../../src/editor/roblox';
import { resolveImageAssets } from '../../src/shared/imageAssets';
import { allNodes, emptyScripts, interfaceNameError, type UIDocument, type UINode } from '../../src/shared/uiDocument';
import { applyRuntimePatch, type RuntimeCommand, type RuntimeFrame, type RuntimePatch } from '../../src/shared/runtime';
import type { PlatformRuntime, RuntimeSession } from './platform';

const strategy = projectStrategy('mini');
const button = (node: UINode) => ['TextButton', 'ImageButton'].includes(node.className);
interface Preview {
  nodes: { visible: boolean; enabled: boolean; text?: string }[];
  logs: string[] | Record<string, never>;
}

export const MiniRuntime: PlatformRuntime = {
  async start(directory, source, assets) {
    const document = resolveImageAssets(strategy.validate(source), assets);
    const session = new MiniSession(directory, document);
    try {
      const frame = await session.start();
      return { session, frame };
    } catch (error) { session.abort(); throw error; }
  },
};

class MiniSession implements RuntimeSession {
  readonly id = randomUUID();
  onEnded?: RuntimeSession['onEnded'];
  private worker: Worker;
  private closed = false;
  private pending?: (error: Error) => void;
  private queue: Promise<unknown> = Promise.resolve();
  private frame: RuntimeFrame;

  constructor(directory: string, document: UIDocument) {
    this.frame = { document, logs: [], disabled: [], listeners: {} };
    this.worker = new Worker(join(directory, 'mini-worker.cjs'), { resourceLimits: { maxOldGenerationSizeMb: 128 } });
    this.worker.on('error', error => this.abort(error instanceof Error ? error : new Error(String(error))));
    this.worker.on('exit', () => this.abort(new Error('Mini Lua 运行进程已退出。')));
  }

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

  command(command: RuntimeCommand) {
    const result = this.queue.then(() => this.execute(command));
    this.queue = result.catch(() => {});
    return result;
  }

  private async execute(command: RuntimeCommand) {
    if (this.closed) throw new Error('运行会话已结束。');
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
    const result = await new Promise<Preview>((resolve, reject) => {
      const timer = setTimeout(() => this.abort(new Error('Mini Lua 运行超时，会话已结束。')), 2000);
      this.pending = error => { clearTimeout(timer); reject(error); };
      this.worker.once('message', value => { clearTimeout(timer); this.pending = undefined; resolve(value); });
      this.worker.postMessage(input);
    });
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

  async stop() { this.abort(); }
  abort(error = new Error('运行会话已结束。')) {
    if (this.closed) return;
    this.closed = true;
    this.pending?.(error);
    void this.worker.terminate();
    this.onEnded?.(error.message, []);
  }
}
