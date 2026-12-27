import type { SkinRender } from '../../src/shared/skinBinding';
import { eggyFields } from '../../src/shared/imageAssets';
import { projectStrategy } from '../../src/editor/roblox';
import { eggyNodes, layoutOwner, parentDelta } from '../../src/editor/eggy';
import { allNodes, findParent, findNode, type UINode, type Vector2 } from '../../src/shared/uiDocument';
import type { RuntimeCommand, RuntimeFrame } from '../../src/shared/runtime';
import { LuaWorkerSession } from './luaWorker';
import { adaptedDocument } from '../../src/editor/eggyAdapt';
import type { EggyPageLoader, PlatformRuntime } from './platform';

const strategy = projectStrategy('eggy');
type Navigation = {name: string; params: unknown; closed?: false} | {closed: true; value: unknown};
type Preview = { actions: NonNullable<RuntimeFrame['actions']>; businessIds: RuntimeFrame['businessIds']; navigation?: Navigation; animation?: RuntimeFrame['animation']; scrolls: NonNullable<RuntimeFrame['scrolls']>; scenes: string[]; scene?: string; nodes: (Omit<UINode, 'children'> & { parent: number })[]; logs: string[] };
type Touch = { start: Vector2; moved: boolean; captures: { id: string; position: Vector2 }[] };

export const EggyRuntime: PlatformRuntime = {
  async start(directory, source, _assets, skins, _workspace, loadPage) {
    if ((source as { format?: string } | null)?.format !== 'eggy-ui') throw new Error('需要 EggyUI 界面。');
    const session = new EggySession(directory, strategy.validate(source), loadPage);
    try { return { session, frame: await session.start(skins) }; }
    catch (error) { session.abort(); throw error; }
  },
};

// Run the selected snapshot in a disposable worker, independent of the user's preview.
export async function preflightEggy(directory: string, input: unknown) {
  const document = strategy.validate(input);
  const session = new EggySession(directory, document);
  try {
    await session.start([], true);
  } catch (error) {
    throw Error(document.name + ' 初始化或首次刷新失败 · ' + String(error));
  } finally {
    session.abort();
  }
}

class EggySession extends LuaWorkerSession {
  private touch?: Touch;
  private modal?: EggySession;
  private navigation?: Navigation;
  private disposed = false;
  private overlay = strategy.createNode('EUILayout');
  constructor(private host: string, document: RuntimeFrame['document'], private loadPage?: EggyPageLoader,
    private ancestors: string[] = []) {
    super(host, document, 'eggy');
  }

  override abort(error?: Error) {
    this.disposed = true;
    this.modal?.abort();
    super.abort(error);
  }

  private local = new Map<string, string>();
  async start(skins: SkinRender[] = [], preflight = false, params?: unknown) {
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
      const { children, eggyList, skinBinding, assetBindings, imageFields, imageResources, ...node } = source;
      if (preflight) {
        for (const { key } of [...(skinBinding?.images ?? []), ...(assetBindings ?? []), ...(imageResources ?? [])]) {
          const ref = 'skin://' + crypto.randomUUID();
          this.local.set(ref, ref);
          if (!attributes.has(node.id)) attributes.set(node.id, new Map());
          attributes.get(node.id)!.set(key, ref);
        }
      }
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
    const frame = await this.request({ type: 'start', preflight, params, modal: !!this.ancestors.length,
      name: this.frame.document.name, canvas: this.frame.document.canvas, nodes, defaults, ...scripts });
    return this.follow(frame);
  }

  private stack(child: RuntimeFrame): RuntimeFrame {
    const { document } = this.frame;
    const { width, height } = document.canvas;
    const root = structuredClone(document.root);
    const lower = allNodes(root);
    const ids = new Set(lower.map(n => n.id));
    if (allNodes(child.document.root).some(n => ids.has(n.id))) throw Error('弹窗节点 ID 与下层重复');
    for (const node of lower) if (node.properties.TouchEnabled) node.properties.TouchEnabled = false;
    const layer = structuredClone(this.overlay);
    layer.name = child.document.name;
    Object.assign(layer.properties, { Size:{x:width,y:height}, Position:{x:width/2,y:height/2},
      LocalZOrder:2147483647, Visible:child.document.root.properties.Visible, TouchEnabled:true });
    layer.children = child.document.root.children;
    root.children.push(layer);
    return { ...child, document:{...document, root}, pageStack:[document.name, ...child.pageStack ?? [child.document.name]],
      disabled:[...child.disabled, ...lower.map(n => n.id)] };
  }

  private async follow(frame: RuntimeFrame): Promise<RuntimeFrame> {
    const action = this.navigation;
    if (!action || action.closed) return frame;
    this.navigation = undefined;
    const page = this.frame.document.name, chain = [...this.ancestors,page];
    this.touch = undefined;
    try {
      if (!this.loadPage || chain.includes(action.name) || chain.length >= 8) throw Error('无法加载或循环引用');
      const {document, skins} = await this.loadPage(action.name);
      if (this.disposed) throw Error('预览已停止');
      this.modal = new EggySession(this.host, adaptedDocument(strategy.validate(document), frame.document.canvas), this.loadPage, chain);
      const opened = await this.modal.start(skins, false, action.params);
      if (this.modal.navigation?.closed) throw Error('初始化期间不能返回结果');
      return this.stack({...opened, actions:[...frame.actions ?? [], ...opened.actions ?? []], logs:[...frame.logs,...opened.logs]});
    } catch (error) {
      this.modal?.abort();
      this.modal = undefined;
      const restored = await this.request({type:'pageResult', failed:true});
      restored.logs.push({kind:'error', message:page + ' → ' + action.name + ' ' + String(error)});
      return restored;
    }
  }

  protected async execute(command: RuntimeCommand): Promise<RuntimeFrame> {
    const modal = this.modal;
    if (!modal) return this.follow(await this.localCommand(command));
    if (command.type === 'viewport') await this.localCommand(command);
    const child = await modal.command(command);
    if (!modal.navigation?.closed && child.document.root.properties.Visible) return this.stack(child);
    const value = modal.navigation?.closed ? modal.navigation.value : {confirmed:false};
    this.modal = undefined;
    modal.abort();
    const restored = await this.request({type:'pageResult', value});
    restored.logs.unshift(...child.logs);
    restored.actions?.unshift(...child.actions ?? []);
    return this.follow(restored);
  }

  private async localCommand(command: RuntimeCommand) {
    const { root } = this.frame.document;
    // Do not replay scroll commands on a subsequent touch without targets.
    this.frame = { ...this.frame, scrolls: [], actions: [] };
    const available = new Map<string, UINode>();
    function visit(node: UINode) {
      if (!node.properties.Visible) return;
      if (node.properties.TouchEnabled && !node.properties.Disabled) available.set(node.id, node);
      node.children.forEach(visit);
    }
    visit(root);
    if (command.type === 'viewport' || command.type === 'scene' || command.type === 'hide') this.touch = undefined;
    if (command.type === 'viewport') return this.request(command, {width: command.width, height: command.height});
    if (this.frame.animation && (command.type === 'mouse' || command.type === 'event')) return { ...this.frame, logs: [] };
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
    const frame = targets.length ? await this.request({ type: 'touch', event, targets, point, listOffsets: command.listOffsets, start: touch.start }) : { ...this.frame, logs: [] };
    if (event === 'InputBegan') frame.logs.push({ kind: 'input', message: `触摸 · ${targets.map(t => available.get(t.id)!.name).join(' → ') || '空白'} · ${swallowed ? 'UI 已吞触，预计阻挡下层操作' : 'UI 未吞触，可传给下层'}（世界输入需实测）` });
    return frame;
  }

  private async request(input: unknown, canvas = this.frame.document.canvas): Promise<RuntimeFrame> {
    const result = await this.dispatch<Preview>(input);
    this.navigation = result.navigation;
    const tree: UINode[] = [];
    const refs = new Map(result.nodes.map(n => [n.id, n.properties]));
    for (const { parent, ...node } of result.nodes) {
      if (tree.length ? !tree[parent - 1] : parent !== 0 || node.id !== this.frame.document.root.id) throw new Error('EUI 父级无效。');
      const item: UINode = { ...node, properties: { ...node.properties }, children: [] };
      for (const field of eggyFields) if (item.properties[field]) item.properties[field] = '';
      if (parent) tree[parent - 1].children.push(item);
      tree.push(item);
    }
    const document = strategy.validate({ ...this.frame.document, canvas, root: tree[0] });
    for (const node of allNodes(document.root)) {
      for (const field of eggyFields) {
        const ref = refs.get(node.id)![field];
        if (!ref) continue;
        const png = this.local.get(ref as string);
        if (!png) throw Error(node.name + '.' + field + ' 请用 GetAttribute 获取绑定图片。');
        node.properties[field] = png;
      }
    }
    if (result.animation) this.touch = undefined;
    return this.frame = { document, actions:Object.values(result.actions), businessIds:result.businessIds, pageStack:[document.name], animation: result.animation, scrolls: Object.values(result.scrolls), scenes: Object.values(result.scenes), scene: result.scene, disabled: tree.filter(n => n.properties.Disabled).map(n => n.id), logs: Object.values(result.logs).map(message => ({ kind: 'output', message })) };
  }
}
