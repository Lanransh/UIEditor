import { LuaWorkerSession } from './luaWorker';
import { viewSource } from '../mini/presentation';
import { dirname, join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { listDocumentAssets, readDocument } from '../documents';
import { dim2 } from '../../src/shared/uiDocument';
import { validateJSON } from '../../src/shared/runtime';
import { isObject, projectStrategy, validProperty } from '../../src/editor/roblox';
import { layoutChildren, miniMetrics } from '../../src/editor/layout';
import { runtimeGeometry } from '../../src/editor/runtimeMouse';
import { resolveImageAssets } from '../../src/shared/imageAssets';
import { miniBase, miniScripts } from '../../src/shared/miniView';
import { allNodes, emptyScripts, interfaceNameError, type UIDocument, type UINode, type Vector2 } from '../../src/shared/uiDocument';
import { type RuntimeCommand, type RuntimeFrame } from '../../src/shared/runtime';
import type { PlatformRuntime } from './platform';

const strategy = projectStrategy('mini');
const button = (node: UINode) => ['TextButton', 'ImageButton'].includes(node.className);
interface Preview {
  nodes: { index:number; source:number; parent?:number; name:string; visible:boolean; enabled:boolean; text?:string; icon?:string;
    position?:Vector2; size?:Vector2; fill?:number[];
    template?:number; logical?:number; total?:number; dirty?:boolean; dx?:number }[];
  scenes:string[]; scene?:string; animating:boolean; accepting:boolean;
  logs: string[] | Record<string, never>;
  requests: {index:number;method:string;value:number|boolean;first?:boolean;ani?:boolean}[];
  view?:string;
  navigation?:{name?:string;payload?:unknown;close?:boolean};
}

async function previewBase(root: string) {
  try {
    const source = await readFile(join(root, 'StudioNodes/ServiceNodes/MainStorage/Scripts/Framework/Client/Player/CUIView.lua'), 'utf8');
    return source.startsWith('-- UIEditor CUIView ') ? miniBase : source;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return miniBase;
    throw error;
  }
}

export const MiniRuntime: PlatformRuntime = {
  async start(directory, source, assets, _skins, workspace) {
    const document = resolveImageAssets(strategy.validate(source), assets);
    const base = workspace && document.name.toLowerCase() !== 'mainui'
      ? await previewBase(dirname(workspace)) : miniBase;
    const session = new MiniSession(directory, document, 'mini');
    session.base = base;
    if (workspace) session.loadModal = async name => {
      const matches = (await listDocumentAssets(workspace)).filter(a => a.name === name);
      if (matches.length !== 1 || name.toLowerCase() === 'mainui') throw Error('找不到唯一的 Mini 界面 '+name);
      const target = resolveImageAssets(await readDocument(matches[0].path,'mini'),assets);
      if (target.name !== name) throw Error('Mini 界面名称与路径不一致 '+name);
      const modal = new MiniSession(directory,target,'mini');
      modal.base = base;
      return modal;
    };
    try {
      const frame = await session.compose(await session.start());
      return { session, frame };
    } catch (error) { session.abort(); throw error; }
  },
};

export async function verifyMiniView(directory:string, document:UIDocument) {
  const session = new MiniSession(directory, document, 'mini');
  try {
    await session.start('verify');
    const view = session.view;
    if (!view || !/^[A-Za-z][A-Za-z0-9_]*View$/.test(view)) throw Error('Mini View 类名无效');
    await session.stop();
    return view;
  } finally { session.abort(); }
}

class MiniSession extends LuaWorkerSession {
  base = miniBase;
  private originals = allNodes(this.frame.document.root);
  private indices = new Map<string,number>();
  private overrides = new Map<number,UINode['properties']>();
  private positions = new Map<number,Vector2>();
  private motion = new Map<number,{from:Vector2;to:Vector2;elapsed:number}>();
  view?: string;
  loadModal?: (name:string) => Promise<MiniSession>;
  private navigation?: Preview['navigation'];
  private stack:MiniSession[] = [];
  private cache = new Map<string,MiniSession>();
  private ended = false;

  async compose(frame:RuntimeFrame) {
    const logs = [...frame.logs];
    let top:MiniSession = this.stack.at(-1) ?? this;
    for (let step=0;top.navigation || top !== this && !top.frame.document.root.properties.Enabled;step++) {
      if (step >= 16 || this.ended) throw Error('Mini 界面联动中断');
      const nav = top.navigation;
      top.navigation = undefined;
      const payload = nav?.payload === undefined ? undefined : validateJSON(nav.payload);
      if (nav?.name) {
        const name = nav.name;
        if (!this.loadModal || name === this.frame.document.name || this.stack.some(s => s.frame.document.name === name))
          throw Error(top.frame.document.name+' 无法打开 '+name);
        let target = this.cache.get(name);
        if (!target) {
          if (this.cache.size >= 16) throw Error('Mini 联动界面数量超过 16');
          try { target = await this.loadModal(name); }
          catch (e) { throw Error(top.frame.document.name+' 打开 '+name+' 失败 '+String(e)); }
          if (this.ended) { target.abort(); throw Error('会话已结束'); }
          this.cache.set(name,target);
          frame = await target.start('modal',payload);
        } else frame = await target.request({type:'open',payload});
        this.stack.push(target);
        top = target;
      } else {
        if (!this.stack.length) throw Error('当前界面没有调用方');
        this.stack.pop();
        top = this.stack.at(-1) ?? this;
        frame = await top.request({type:'return',payload});
      }
      logs.push(...frame.logs);
    }
    const result = structuredClone(this.frame);
    result.logs = logs;
    result.mini = {...top.frame.mini!,opened:[this,...this.stack].filter(s => s.frame.document.root.properties.Enabled).map(s => s.frame.document.name)};
    const usedKeys = new Set(result.document.root.imageResources?.map(item => item.key));
    for (const layer of this.stack) {
      const doc = structuredClone(layer.frame.document), prefix = layer.id+'/';
      // A composed preview has one resource table. Remap only the cloned page.
      const keys = new Map<string,string>();
      for (const image of doc.root.imageResources ?? []) {
        let key = image.key;
        while (usedKeys.has(key)) key = 'Modal_' + key;
        usedKeys.add(key);
        keys.set(image.key,key);
        (result.document.root.imageResources ??= []).push({...image,key});
      }
      const modal = strategy.createNode('Frame');
      modal.name = doc.name;
      modal.id = prefix+doc.root.id;
      Object.assign(modal.properties,{Size:dim2(1280,720),BackgroundTransparency:1,ZIndex:Number.MAX_SAFE_INTEGER});
      modal.children = doc.root.children;
      for (const node of allNodes(doc.root)) {
        node.id = prefix+node.id;
        if (node.imageFields) for (const [field,key] of Object.entries(node.imageFields)) {
          node.imageFields[field] = keys.get(key) ?? key;
        }
        if (node.miniList) node.miniList = {templateNodeIds:node.miniList.templateNodeIds.map(id => prefix+id)};
      }
      result.disabled.push(...allNodes(result.document.root).filter(button).map(n => n.id),...layer.frame.disabled.map(id => prefix+id));
      result.document.root.children.push(modal);
    }
    return result;
  }

  start(mode: 'preview' | 'verify' | 'modal' = 'preview',payload?:unknown) {
    const strict = mode !== 'preview';
    const { name, root, scripts } = this.frame.document;
    const indices = new Map(this.originals.map((node,i) => [node.id,i+1]));
    const nodes = this.originals.map(node => ({
      name:node.name, visible:(node === root ? node.properties.Enabled : node.properties.Visible) !== false,
      button:button(node), list:node.className === 'UIList', component:strategy.nodes[node.className].category === 'component',
      children:node.children.map(child => indices.get(child.id)),
      text:node.properties.Text, icon:node.properties.Image,
    }));
    const legacy = !interfaceNameError(name) && emptyScripts(name);
    const unchanged = legacy && scripts.source === legacy.source && scripts.integration === legacy.integration;
    return this.request({type:'start', name, nodes, base:this.base, strict,payload,verify:mode === 'verify',
      defaultIntegration: legacy && scripts.integration === miniScripts(name).integration,
      ...(strict ? {source:viewSource(this.frame.document),integration:scripts.integration}
        : unchanged ? {source:'',integration:''} : scripts)});
  }

  async stop() {
    try {
      await Promise.all([...this.cache.values()].map(s => s.stop()));
      await this.dispatch({type:'stop'});
    } finally { this.abort(); }
  }

  abort(error?:Error) {
    this.ended = true;
    for (const s of this.cache.values()) s.abort();
    super.abort(error);
  }

  protected async execute(command:RuntimeCommand) {
    const top = this.stack.at(-1) ?? this;
    if (top !== this && 'node' in command) {
      const prefix = top.id+'/';
      if (!command.node.startsWith(prefix)) return this.compose({...top.frame,logs:[]});
      command = {...command,node:command.node.slice(prefix.length)};
    }
    return this.compose(await top.input(command));
  }

  private async input(command:RuntimeCommand) {
    if (command.type === 'miniScene') {
      if (!this.frame.mini?.scenes.includes(command.name)) throw Error('未知 Mini 模拟场景');
      this.motion.clear();
      return this.request(command);
    }
    if (command.type === 'miniTick') {
      if (!Number.isFinite(command.seconds) || command.seconds < 0) throw Error('时间无效');
      for (const [index,m] of this.motion) {
        m.elapsed += command.seconds;
        const t = 1 - Math.max(0,1-m.elapsed/0.3)**2;
        this.positions.set(index,{x:m.from.x+(m.to.x-m.from.x)*t,y:m.from.y+(m.to.y-m.from.y)*t});
        if (t === 1) this.motion.delete(index);
      }
      return this.request(command);
    }
    if (command.type === 'hide') this.motion.clear();
    if (command.type === 'show' || command.type === 'hide') return this.request(command);
    if (command.type !== 'event' && command.type !== 'set') throw Error('Mini 暂不支持该输入。');
    const index = this.indices.get(command.node);
    const {root} = this.frame.document;
    const node = allNodes(root).find(n => n.id === command.node);
    if (!index || !node) throw Error('无效的 Mini 节点。');
    if (command.type === 'event') {
      if (!button(node)) throw Error('无效的 Mini 按钮。');
      const visible = (item:UINode):boolean => (item === root ? item.properties.Enabled : item.properties.Visible) !== false
        && (item === node || item.children.some(visible));
      if (!visible(root) || this.frame.mini?.accepting === false || this.frame.disabled.includes(node.id)) return {...this.frame,logs:[]};
      return this.request({type:'event',index});
    }
    const {property,value} = command;
    if (property === 'CanvasPosition' && node.className === 'UIList') {
      const point = value as Vector2;
      if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y)) throw Error('无效滚动位置');
      this.motion.delete(index);
      this.positions.set(index,point);
      return this.request({type:'scroll'});
    }
    const definition = strategy.nodes[node.className].properties[property];
    if (property === 'Name' ? typeof value !== 'string' || !value.trim() : !definition || !validProperty(value,definition))
      throw Error(node.name+'.'+property+' 无效');
    const key = property === 'Text' ? 'Title' : property === 'Image' ? 'Icon' : property === 'Name' ? 'Name'
      : property === 'Visible' || node === root && property === 'Enabled' ? 'Visible' : null;
    if (key) return this.request({type:'set',index,key,value});
    this.overrides.set(index,{...this.overrides.get(index),[property]:value});
    return this.request({type:'layout'});
  }

  private async request(input:unknown, populated = false):Promise<RuntimeFrame> {
    const result = await this.dispatch<Preview>(input);
    if (result.navigation) this.navigation = result.navigation;
    this.view = result.view;
    const disabled:string[] = [], nodes = new Map<number,UINode>();
    const indices = new Map<string,number>();
    const logical = new Map<number,number[]>();
    const skinSources: Record<string,string> = {};
    for (const row of result.nodes) {
      const source = this.originals[row.source-1];
      const id = row.index === row.source ? source.id : 'mini:'+row.index;
      const node:UINode = {...source,id,name:row.name,children:[],properties:{...source.properties,...this.overrides.get(row.index)}};
      if (indices.has(id)) throw Error('Mini 运行节点 ID 冲突');
      indices.set(id,row.index);
      nodes.set(row.index,node);
      if (source.skinBinding && id !== source.id) skinSources[id] = source.id;
      for (const [key, value] of [['Position',row.position],['Size',row.size]] as const) {
        if (value === undefined) continue;
        if (!(key in node.properties) || !Number.isFinite(value.x) || !Number.isFinite(value.y))
          throw Error(node.name+' '+key+' 需要有限的 x、y 像素值');
        node.properties[key] = dim2(value.x,value.y);
      }
      if (row.fill !== undefined) {
        const rgba = row.fill;
        if (!Array.isArray(rgba) || rgba.length !== 4 || !rgba.every(v => Number.isInteger(v) && v >= 0 && v <= 255))
          throw Error(node.name+' FillColor 需要四个 0–255 的 RGBA 整数');
        node.properties.BackgroundColor3 = '#'+rgba.slice(0,3).map(v => v.toString(16).padStart(2,'0')).join('').toUpperCase();
        node.properties.BackgroundTransparency = 1-rgba[3]/255;
      }
      if (row.dx && node.properties.Position) {
        const pos = node.properties.Position as import('../../src/shared/uiDocument').UDim2;
        node.properties.Position = {...pos,x:{...pos.x,offset:pos.x.offset+row.dx}};
      }
      if (row.parent) nodes.get(row.parent)!.children.push(node);
      if (row.logical !== undefined && row.parent) {
        const list = logical.get(row.parent) ?? [];
        list.push(row.logical);
        logical.set(row.parent,list);
      }
      if (!row.enabled) disabled.push(id);
      const visible = row.index === 1 ? 'Enabled' : 'Visible';
      if (visible in node.properties) node.properties[visible] = row.visible;
      if ('Text' in node.properties) {
        if (typeof row.text !== 'string') throw Error('Mini Title 需要字符串。');
        node.properties.Text = row.text;
      }
      if (row.icon !== undefined && row.icon !== source.properties.Image) {
        const image = nodes.get(1)?.imageResources?.find(item => item.key === row.icon);
        delete node.imageFields;
        delete node.imageAssetId;
        delete node.skinBinding;
        if ('Image' in node.properties) node.properties.Image = image ? '' : row.icon;
        else if (!image && row.icon) throw Error(node.name+' 未登记的图片 Key '+row.icon);
        if (image) {
          const field = 'Image' in node.properties ? 'Image' : 'base';
          node.imageFields = {[field]:image.key};
          if (field === 'Image' && image.kind === 'image') node.imageAssetId = image.assetId;
        }
      }
    }
    const document = strategy.validate({...this.frame.document,root:nodes.get(1)});
    const frame: RuntimeFrame = {document, disabled, listeners:{}, logs:Object.values(result.logs).map(message => ({kind:'output',message}))};
    const targets = new Map(allNodes(document.root).map(n => [indices.get(n.id)!,n]));
    const refresh: {index:number;indices:number[]}[] = [];
    for (const row of result.nodes) {
      const node = targets.get(row.index)!;
      if (node.className !== 'UIList') continue;
      const {width,height} = runtimeGeometry(frame,strategy,node.id)!;
      if (row.template) {
        const template = this.originals[row.template-1];
        const cell = layoutChildren({...node,children:[template]},width,height,true).get(template.id);
        if (!cell || !Number.isSafeInteger(row.total) || row.total! > 100000) throw Error(node.name+' 虚拟模板或数量无效');
        node.miniVirtual = {total:row.total!,indices:logical.get(row.index) ?? [],cell};
      }
      node.properties.CanvasPosition = this.positions.get(row.index) ?? {x:0,y:0};
      let metrics = miniMetrics(node,width,height);
      for (const req of Object.values(result.requests).filter(r => r.index === row.index && result.accepting)) {
        const {position,range,rects,cellAt} = metrics;
        const next = {...position};
        const value = Number(req.value);
        switch (req.method) {
          case 'Top': next.y = 0; break;
          case 'Bottom': next.y = range.y; break;
          case 'Left': next.x = 0; break;
          case 'Right': next.x = range.x; break;
          case 'PercentX': next.x = range.x*value; break;
          case 'PercentY': next.y = range.y*value; break;
          case 'View': {
            const r = cellAt ? value >= 0 && value < row.total! && cellAt(value) : rects.get(node.children.filter(isObject)[value]?.id);
            if (!r) continue;
            const [l,b,t,d] = node.properties.Padding as number[];
            next.x += req.first || r.x < l ? r.x-l : Math.max(0,r.x+r.width*r.scale-width+b);
            next.y += req.first || r.y < t ? r.y-t : Math.max(0,r.y+r.height*r.scale-height+d);
          }
        }
        if (!Number.isFinite(next.x) || !Number.isFinite(next.y)) throw Error(node.name+' 滚动参数无效');
        node.properties.CanvasPosition = next;
        const target = miniMetrics(node,width,height);
        if (req.ani || req.value === true) this.motion.set(row.index,{from:position,to:target.position,elapsed:0});
        else { this.motion.delete(row.index); metrics = target; }
      }
      node.properties.CanvasPosition = metrics.position;
      this.positions.set(row.index,metrics.position);
      if (node.miniVirtual && metrics.cellAt && !populated) {
        const visible:number[] = [];
        for (let i=0;i<node.miniVirtual.total;i++) {
          const r = metrics.cellAt(i);
          if (r.x < width && r.y < height && r.x+r.width*r.scale > 0 && r.y+r.height*r.scale > 0) visible.push(i);
        }
        if (row.dirty || visible.join() !== node.miniVirtual.indices.join()) refresh.push({index:row.index,indices:visible});
      }
    }
    if (!result.accepting) this.motion.clear();
    frame.mini = {scenes:Object.values(result.scenes),scene:result.scene,accepting:result.accepting,animating:result.animating || this.motion.size > 0};
    if (Object.keys(skinSources).length) frame.mini.skinSources = skinSources;
    this.indices = indices;
    if (refresh.length) {
      const updated = await this.request({type:'populate',lists:refresh},true);
      updated.logs.unshift(...frame.logs);
      return updated;
    }
    return this.frame = frame;
  }
}
