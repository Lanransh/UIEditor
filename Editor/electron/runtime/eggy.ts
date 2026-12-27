import type { SkinRender } from '../../src/shared/skinBinding';
import { eggyFields } from '../../src/shared/imageAssets';
import { projectStrategy } from '../../src/editor/roblox';
import { eggyNodes, layoutOwner, parentDelta } from '../../src/editor/eggy';
import { allNodes, findParent, findNode, type UINode, type Vector2 } from '../../src/shared/uiDocument';
import type { RuntimeCommand, RuntimeFrame } from '../../src/shared/runtime';
import { LuaWorkerSession } from './luaWorker';
import type { PlatformRuntime } from './platform';

const strategy = projectStrategy('eggy');
type Preview = { nodes: (Omit<UINode, 'children'> & { parent: number })[]; logs: string[] };
type Touch = { start: Vector2; moved: boolean; captures: { id: string; position: Vector2 }[] };

export const EggyRuntime: PlatformRuntime = {
  async start(directory, source, _assets, skins) {
    if ((source as { format?: string } | null)?.format !== 'eggy-ui') throw new Error('需要 EggyUI 界面。');
    const session = new EggySession(directory, strategy.validate(source), 'eggy');
    try { return { session, frame: await session.start(skins) }; }
    catch (error) { session.abort(); throw error; }
  },
};

class EggySession extends LuaWorkerSession {
  private touch?: Touch;

  private local = new Map<string, string>();
  start(skins: SkinRender[] = []) {
    delete this.frame.document.skinDrafts;
    const attributes = new Map<string, Map<string, string>>();
    for (const { node, key, png, field } of skins) {
      if (field && findNode(this.frame.document.root,node)?.imageFields?.[field]===key) continue;
      const ref = 'skin://' + crypto.randomUUID();
      this.local.set(ref, png);
      if (!attributes.has(node)) attributes.set(node, new Map());
      attributes.get(node)!.set(key, ref);
    }
    const { root, scripts } = this.frame.document;
    const nodes: Preview['nodes'] = [];
    const add = (source: UINode, parent: number) => {
      const { children, skinBinding: _, assetBindings: _bindings, imageFields, imageResources, ...node } = source;
      if (imageFields) {
        node.properties = {...node.properties};
        for (const [field,key] of Object.entries(imageFields)) {
          const ref = attributes.get(root.id)?.get(key);
          if (!ref) throw Error(node.name + ' 无法解析图片 ' + key);
          node.properties[field]=ref;
        }
        // Static fields resolve from the page without shadowing legacy control attributes.
      }
      const index = nodes.push({ ...node, parent, ...(attributes.has(node.id) && { attributes: Object.fromEntries(attributes.get(node.id)!) }) });
      children.forEach(child => add(child, index));
    };
    add(root, 0);
    const defaults = Object.fromEntries(Object.keys(eggyNodes).map(type => [type, strategy.createNode(type).properties]));
    return this.request({ type: 'start', name: this.frame.document.name, canvas: this.frame.document.canvas, nodes, defaults, ...scripts });
  }

  protected async execute(command: RuntimeCommand) {
    const { root } = this.frame.document;
    const available = new Map<string, UINode>();
    function visit(node: UINode) {
      if (!node.properties.Visible) return;
      if (node.properties.TouchEnabled && !node.properties.Disabled) available.set(node.id, node);
      node.children.forEach(visit);
    }
    visit(root);
    if (command.type === 'hide') this.touch = undefined;
    if (command.type === 'event' && !available.has(command.node)) return { ...this.frame, logs: [] };
    if (command.type === 'set' && !allNodes(root).some(n => n.id === command.node && (command.property === 'Name' || Object.hasOwn(n.properties, command.property)))) throw new Error('无效的 EUI 属性。');
    if (command.type === 'drag') throw new Error('SE 拖动使用触摸事件。');
    if (command.type !== 'mouse') return this.request(command);
    const { event, x, y, cancelled } = command;
    if (!Number.isFinite(x) || !Number.isFinite(y) || !['InputBegan', 'InputChanged', 'InputEnded'].includes(event)) throw new Error('无效的 EUI 触摸。');
    const hits = new Set(command.hits ?? [command.node]);
    const point = { x, y: this.frame.document.canvas.height - y };
    let swallowed = false;
    if (event === 'InputBegan') {
      const captures: Touch['captures'] = [];
      for (const id of hits) {
        const node = available.get(id);
        if (!node) continue;
        captures.push({ id, position: node.properties.Position as Vector2 });
        if (node.properties.SwallowTouchEnabled) { swallowed = true; break; }
      }
      this.touch = { start: point, moved: false, captures };
    }
    const touch = this.touch;
    if (event === 'InputEnded') this.touch = undefined;
    if (!touch || cancelled) return { ...this.frame, logs: [] };
    const dx = x - touch.start.x, dy = touch.start.y - point.y;
    touch.moved ||= Math.hypot(dx, dy) > 4;
    touch.captures = touch.captures.filter(item => available.has(item.id));
    const targets = touch.captures.map(({ id, position }) => {
      const node = available.get(id)!;
      let move: Vector2 | undefined;
      if (node.properties.TouchDragEnabled && touch.moved && event !== 'InputBegan') {
        if (!layoutOwner(root, findParent(root, id)!)) {
          const delta = parentDelta(root, node, { x: dx, y: dy });
          move = { x: position.x + delta.x, y: position.y - delta.y };
        }
      }
      return { id, move, click: event === 'InputEnded' && !touch.moved && hits.has(id) };
    });
    const frame = targets.length ? await this.request({ type: 'touch', event, targets, point, start: touch.start }) : { ...this.frame, logs: [] };
    if (event === 'InputBegan') frame.logs.push({ kind: 'input', message: `触摸 · ${targets.map(t => available.get(t.id)!.name).join(' → ') || '空白'} · ${swallowed ? 'UI 已吞触，预计阻挡下层操作' : 'UI 未吞触，可传给下层'}（世界输入需实测）` });
    return frame;
  }

  private async request(input: unknown): Promise<RuntimeFrame> {
    const result = await this.dispatch<Preview>(input);
    const tree: UINode[] = [];
    const refs = new Map(result.nodes.map(n => [n.id, n.properties]));
    for (const { parent, ...node } of result.nodes) {
      if (tree.length ? !tree[parent - 1] : parent !== 0 || node.id !== this.frame.document.root.id) throw new Error('EUI 父级无效。');
      const item: UINode = { ...node, properties: { ...node.properties }, children: [] };
      for (const field of eggyFields) if (item.properties[field]) item.properties[field] = '';
      if (parent) tree[parent - 1].children.push(item);
      tree.push(item);
    }
    const document = strategy.validate({ ...this.frame.document, root: tree[0] });
    for (const node of allNodes(document.root)) {
      for (const field of eggyFields) {
        const ref = refs.get(node.id)![field];
        if (!ref) continue;
        const png = this.local.get(ref as string);
        if (!png) throw Error(node.name + '.' + field + ' 请用 GetAttribute 获取绑定图片。');
        node.properties[field] = png;
      }
    }
    return this.frame = { document, disabled: tree.filter(n => n.properties.Disabled).map(n => n.id), logs: Object.values(result.logs).map(message => ({ kind: 'output', message })) };
  }
}
