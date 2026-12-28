import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { isAbsolute } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { allNodes, findNode, findParent, type UINode, type UIDocument, type PageImage, type Skin } from '../src/shared/uiDocument';
import { describeImage, imageKey, imageKeys, imageOutput, imageReferences } from './image-keys';
import { safeFileName } from './documents';
import { checkImageKey, imageFields } from '../src/shared/pageImages';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';
import { cloneNode } from '../src/editor/commands';
import { skinSize, validateSkin } from '../src/editor/skinBake';
import type { SkinLibrary } from '../src/shared/skinBinding';
import { nodeTree, type AutomationRequest } from '../src/shared/automation';
import { validateTool } from '../src/shared/automation-tools';
import type { ImageAsset } from '../src/shared/imageAssets';

type Dispatch = (request: AutomationRequest) => Promise<any>;
declare const UIE_SCRIPT_REFERENCE: Record<string,string>;
function help(topic?:string) {
  const guide='skills/ui-script-api/SKILL.md';
  const query=topic?.toLowerCase().replaceAll(':','.');
  if(!query) return {guide,topics:Object.keys(UIE_SCRIPT_REFERENCE),example:'return editor.help("UI.open")'};
  const sections=Object.entries(UIE_SCRIPT_REFERENCE).filter(([name,text])=>
    name===query || text.split('\n').some(row=>row.startsWith('| `') && row.split('|')[1].toLowerCase().replaceAll(':','.').includes(query)));
  return {guide,topic,reference:sections.map(([,text])=>text).join('\n')};
}
type Ref = { id: string; name: string; generation: string; image: boolean };
type Snapshot = { sessionId: string; revision: number; document: UIDocument | null; projectType: 'roblox'|'mini'|'eggy';
  projectId: string; state: string; dirty: boolean; relativePath?: string; library?: string; busy: boolean; selectedId?: string;
  writable?:boolean;activeTab?:string;ai?:{current?:string;last?:string} };
export type Slot = { handle?: string; project?: string; writable: boolean; readOnly?:boolean; revision?: number; dirty?: boolean; undo?: UIDocument[]; redo?: UIDocument[] };
export type Background = (name: string, method: string, args: any[]) => Promise<any>;
type Image = { key: string; root?: UINode; before?: string; source?: Skin; imageId?: string; shared?: boolean; generation: string };
const label = (v: unknown): string => {
  if (typeof v !== 'string' || !v.trim() || /[\\/:*?"<>|\x00-\x1f]/.test(v) || v === '..' || v === '.') throw Error('无效名称。');
  return v.trim();
};
function unique(nodes: UINode[], name: string) {
  return singleMatch(nodes.filter(n => n.name === name));
}

// Preserve literal names containing dots. Only the first path segment searches recursively.
export function findByNameOrPath(nodes: UINode[], name: string) {
  const exact = unique(nodes, name);
  if (exact || typeof name !== 'string' || !name.includes('.')) return exact;
  const [first, ...rest] = name.split('.');
  if (!first || rest.includes('')) return undefined;
  let matches = nodes.filter(n => n.name === first);
  for (const part of rest) {
    matches = matches.flatMap(n => n.children.filter(child => child.name === part));
    if (!matches.length) return undefined;
  }
  return singleMatch(matches);
}

function singleMatch(matches: UINode[]): UINode | undefined {
  if (matches.length > 1) throw Error('节点重名，请按 ID 选择：' + matches.map(n => n.id).join(','));
  return matches[0];
}
export function scrollDelta(value: any) {
  const delta = typeof value === 'number' ? {dy:value} : value;
  if (!delta || (delta.dx === undefined && delta.dy === undefined)
    || Object.keys(delta).some(k => !['dx','dy'].includes(k) || !Number.isFinite(delta[k])))
    throw Error('滚动需要有限数字或包含 dx、dy 至少一项的表。');
  return { x:delta.dx ?? 0, y:delta.dy ?? 0 };
}
const scriptDefaults: Record<string, Record<string,string>> = {
  EUIImage: { Color: '#ffffff' },
  EUIButton: { ButtonText: '', ButtonNormalColor: '#ffffff', ButtonPressColor: '#ffffff', ButtonDisableColor: '#ffffff' },
};
function newNode(strategy: ReturnType<typeof projectStrategy>, type: string, init: any = {}, layer = false) {
  const node = strategy.createNode(type);
  const { name, imageAssetId, ...properties } = init;
  if (name !== undefined) node.name = label(name);
  if (imageAssetId !== undefined) {
    if (!layer || type !== 'ImageLabel') throw Error('页面图片请使用 setImage。');
    node.imageAssetId = imageAssetId;
  }
  node.properties = { ...node.properties, ...scriptDefaults[type], ...properties };
  return node;
}
function refFor(s: Snapshot) {
  return s.relativePath && s.document ? { projectId: s.projectId, documentId: s.document.id, library: s.library ?? 'project' } : null;
}

export function pageImage(item: PageImage, library?: SkinLibrary, assets?: ImageAsset[]) {
  if (item.kind==='image') {
    const asset=assets?.find(a=>a.id===item.assetId);
    return { ...item, kind:'file', sourceKey:asset && imageKey(asset.previewImage.name) };
  }
  const skin=library?.entries.find(e=>e.skin.id===item.skinId)?.skin;
  return { key:item.key, kind:'procedural', size:item.size, sourceKey:library?.keys?.[item.skinId],
    output:skin?.images.find(i=>i.id===item.imageId)?.name };
}

export function resources(doc: UIDocument, mode: string, view = 'design', library?: SkinLibrary, assets?: ImageAsset[]) {
  const entries = doc.root.imageResources ?? [];
  const issues: string[] = [];
  const images: object[] = entries.map(item=>pageImage(item,library,assets));
  for (const node of allNodes(doc.root)) {
    if (node.imageAssetId) images.push({kind:'file',nodeId:node.id,assetId:node.imageAssetId});
    for (const binding of node.assetBindings ?? []) images.push({...binding,kind:'file',nodeId:node.id});
    for (const image of node.skinBinding?.images ?? []) images.push({key:image.key,field:image.field,kind:'procedural',
      sourceKey:library?.keys?.[node.skinBinding!.skinId],nodeId:node.id});
    for (const [field,key] of Object.entries(node.imageFields ?? {})) {
      if (!entries.some(item => item.key === key)) issues.push(node.id+'.'+field+' 缺少图片 '+key);
    }
    if (view === 'runtime') for (const field of imageFields(node.className, mode)) {
      const value = node.properties[field];
      if (value) images.push({nodeId:node.id,field,value});
    }
  }
  return {images,issues,view};
}

export class ScriptSession {
  private current?: Snapshot;
  private generation = randomUUID() as string;
  private changes = 0;
  private edit?: { label: string; dryRun: boolean };
  private image?: Image;
  readonly logs: string[] = [];
  constructor(private dispatch: Dispatch, private slots: Map<string, Slot>, private background: Background,
    private picture: (data: string, info: any) => object, private signal: AbortSignal, private viewName = 'main') {}

  private async invoke(name: string, args: any = {}) {
    this.signal.throwIfAborted();
    if (name.startsWith('uie.')) validateTool(name, args);
    return this.dispatch({ name, arguments: args });
  }
  private async snapshot() {
    if (!this.current) this.current = await this.invoke('script.snapshot');
    return this.current!;
  }
  private async doc() {
    const s = await this.snapshot();
    if (!s.document) throw Error('请先打开界面。');
    return s.document;
  }
  private stamp() {
    const { sessionId, revision } = this.current!;
    return { sessionId, revision };
  }
  private modify() {
    if (this.current?.writable===false || this.current?.state !== 'edit') throw Error('需处于可写编辑态。');
    this.changes++;
  }
  private async refresh(switching = false) {
    const next: Snapshot = await this.invoke('script.snapshot');
    if (!switching && this.current && (this.current.sessionId !== next.sessionId || this.current.revision !== next.revision))
      throw Error('编辑会话或版本已变化，请重新读取。');
    if (switching) this.generation = randomUUID();
    this.current = next;
    return next;
  }
  async flush(explicit = false) {
    if (this.image || (this.edit && !explicit)) throw Error('编辑回调内不能执行外部操作。');
    const count = this.changes, opts = this.edit;
    this.edit = undefined;
    if (count) {
      const document = await this.doc();
      const previous = this.current!.revision;
      const stamp = await this.invoke('script.commit', { ...this.stamp(), document, ...opts });
      this.current!.revision = stamp.revision;
      this.changes = 0;
      await this.refresh();
      return { operationCount: count, changed: previous !== stamp.revision, revision: stamp.revision };
    }
    return { operationCount: 0, changed: false, revision: this.current?.revision };
  }
  private async external() { await this.flush(); return this.refresh(); }

  private handle(node?: UINode, name = this.viewName, generation = this.generation) {
    if (!node) return null;
    return { id: node.id, name, generation, image: !this.image && !!imageFields(node.className, this.current?.projectType ?? '').length };
  }
  private async node(ref: Ref, op: string, a: any, b: any) {
    if (ref.name !== this.viewName) return this.background(ref.name, 'node', [ref,op,a,b]);
    const doc = await this.doc(), img = this.image;
    const root = img ? img.root : doc.root;
    const generation = img?.generation ?? this.generation;
    const n = root && findNode(root, ref.id);
    if (!root || !n || ref.generation !== generation) throw Error('节点句柄已失效或跨树使用。');
    const strategy = img ? robloxStrategy : projectStrategy(this.current!.projectType);
    const wrap = (v?: UINode) => this.handle(v, this.viewName, generation);
    const parent = findParent(root, n.id);
    switch (op) {
      case 'name': return n.name;
      case 'properties': return n.properties;
      case 'get': return Object.hasOwn(n.properties,a) ? n.properties[a] : null;
      case 'parent': return wrap(parent);
      case 'children': return n.children.map(wrap);
      case 'descendants': return allNodes(n).slice(1).map(wrap);
      case 'find': return wrap(findByNameOrPath(allNodes(n).slice(1), a));
      case 'tree': return nodeTree({ ...doc, root }, { ...a, id: n.id });
      case 'rect': {
        if (img) throw Error('皮肤图层无页面坐标。');
        let x=0, y=0, { width,height }=doc.canvas;
        const chain = [n];
        while (chain[0] !== root) chain.unshift(findParent(root,chain[0].id)!);
        for (let i=1;i<chain.length;i++) {
          const box = strategy.layout(chain[i-1],width,height).get(chain[i].id);
          if (!box) return null;
          x+=box.x; y+=box.y; width=box.width; height=box.height;
        }
        return { x,y,width,height };
      }
    }
    if (!img) this.modify();
    switch (op) {
      case 'create': {
        const child = newNode(strategy,a,b,!!img);
        if (!strategy.canParent(n,child)) throw Error('不支持的父子关系。');
        n.children.push(child);
        return wrap(child);
      }
      case 'set': n.properties = { ...n.properties, ...(typeof a === 'string' ? { [a]: b } : a) }; break;
      case 'rename': n.name = label(a); break;
      case 'delete': case 'moveTo': case 'clone': {
        if (!parent) throw Error('禁止修改根层级。');
        if (op === 'clone') { const copy=cloneNode(n); parent.children.push(copy); return wrap(copy); }
        parent.children.splice(parent.children.indexOf(n),1);
        if (op === 'moveTo') {
          const target = findNode(root,a.id);
          if (!target || a.generation !== generation || !strategy.canParent(target,n)) throw Error('不支持的父节点或循环引用。');
          target.children.push(n);
        }
        break;
      }
      case 'insertStyle': {
        if (img) throw Error('不能在图层中插入样式。');
        const style = await this.invoke('script.style',{name:a});
        if (!style) throw Error('找不到样式。');
        const child = cloneNode(style);
        n.children.push(child);
        return wrap(child);
      }
      case 'setImage': {
        const fields = imageFields(n.className,this.current!.projectType);
        const field = b ?? fields[0];
        if (img || !fields.includes(field)) throw Error('该节点不支持图片字段。');
        n.imageFields ??= {};
        if (a === false) delete n.imageFields[field];
        else {
          checkImageKey(a,this.current!.projectType);
          if (!doc.root.imageResources?.some(item=>item.key===a)) await this.images('setImage',a,undefined,undefined);
          n.imageFields[field] = a;
        }
        if (!Object.keys(n.imageFields).length) delete n.imageFields;
        if (this.current!.projectType !== 'eggy' && field === 'Image') {
          delete n.imageAssetId; n.properties.Image = '';
        }
        break;
      }
      default: throw Error('不支持的节点操作。');
    }
    return true;
  }

  private async librarySkins(): Promise<SkinLibrary> {
    return this.invoke('script.skins',{drafts:(await this.snapshot()).document?.skinDrafts ?? []});
  }
  private async images(op: string, a: any,b: any,c: any) {
    const doc = await this.doc(), entries = doc.root.imageResources ?? [];
    const item = entries.find(i=>i.key===a);
    if (op==='setImage' || op==='beginImage') {
      checkImageKey(a,this.current!.projectType);
      const kind=op==='setImage' && typeof b==='string' ? 'image' : 'skin';
      if (item && (op==='beginImage'||b!==undefined) && item.kind!==kind) {
        const existing=item.kind==='image'?'普通图片':'程序贴图';
        throw Error('图片 Key 冲突：'+a+' 已用于'+existing+'，请另选英文 Key。');
      }
    }
    if (op==='getImage' || op==='getImages' || op==='resources') {
      if (op==='getImage' && !item) return null;
      const library=await this.librarySkins();
      const assets:ImageAsset[]=await this.invoke('script.assets');
      if (op==='getImage') return pageImage(item!,library,assets);
      if (op==='getImages') return entries.map(entry=>pageImage(entry,library,assets));
      const running = this.current!.state === 'runtime';
      if (a?.view === 'runtime' && !running) throw Error('请先运行界面。');
      const source = running && a?.view !== 'runtime' ? (await this.invoke('script.snapshot',{design:true})).document : doc;
      return resources(source,this.current!.projectType,a?.view,library,assets);
    }
    if (op === 'layer') {
      if (!this.image || this.image.root) throw Error('需要一个根图层。');
      this.image.root = newNode(robloxStrategy,a,b,true);
      return this.handle(this.image.root,this.viewName,this.image.generation);
    }
    if (op === 'beginImage' || op === 'beginShared') {
      if (this.image) throw Error('不能嵌套贴图回调。');
      const shared = op === 'beginShared';
      this.image = {key:a,generation:randomUUID(),shared};
      if (!shared && !b) return true;
      const library = await this.librarySkins();
      const selected = shared ? imageKeys(await this.invoke('script.assets'),library).find(a) : undefined;
      if (shared && (selected?.kind!=='skin' || selected.key!==a)) throw Error('找不到程序图片 Key：'+a);
      const skinId = shared ? selected?.id : item?.kind==='skin' ? item.skinId : null;
      if (!skinId) throw Error('editImage 只支持程序贴图。');
      const source = library.entries.find(e=>e.skin.id===skinId)?.skin;
      if (!source) throw Error('程序图片不存在：'+a);
      const imageId = shared ? imageOutput(source,b).id : item?.kind==='skin' ? item.imageId : undefined;
      const root = source?.images.find(i=>i.id===imageId)?.root;
      if (!root) throw Error('缺少源图层。');
      this.image = {...this.image, imageId,source,root:structuredClone(root),before:JSON.stringify(root)};
      return this.handle(root,this.viewName,this.image.generation);
    }
    const bind = (entry: PageImage) => {
      this.modify();
      doc.root.imageResources = entries.some(i=>i.key===entry.key)
        ? entries.map(i=>i.key===entry.key ? entry : i) : [...entries,entry];
      return pageImage(entry);
    };
    if (op==='finishImage') {
      const img = this.image;
      if (!img?.root || a.generation!==img.generation || a.id!==img.root.id) throw Error('必须返回当前画布的根节点。');
      this.image = undefined;
      if (img.before===JSON.stringify(img.root)) return false;
      const lib=await this.librarySkins();
      const old = entries.find(i=>i.key===img.key);
      const src = old?.kind==='skin' ? old : undefined;
      const previous = lib.entries.find(e=>e.skin.id===(img.source?.id ?? src?.skinId));
      const name = this.current!.projectType==='eggy' ? img.key : doc.name+'_'+img.key;
      const exclusive = previous && !lib.errors.length && previous.skin.images.length===1 &&
        (this.current!.projectType==='eggy' ? lib.keys?.[previous.skin.id]===name : previous.skin.name===name) && entries.filter(i=>i.kind==='skin' && i.skinId===previous.skin.id).length===1 &&
        lib.uses.every(u=>u.binding.skinId!==previous.skin.id || u.documentId===doc.id);
      const dims = img.root.properties.Size as any;
      const size = b ?? img.source?.size ?? {width:dims?.x.scale===0 && dims.x.offset,height:dims?.y.scale===0 && dims.y.offset};
      const id = img.shared || exclusive ? previous!.skin.id : randomUUID();
      const imageId = img.shared ? img.imageId! : exclusive ? previous!.skin.images[0].id : randomUUID();
      const source: Skin = img.shared ? {...img.source!, images:img.source!.images.map(i=>i.id===imageId?{...i,root:img.root!}:i)}
        : {format:'ui-skin',version:1,id,name,size:skinSize(size.width,size.height),
           images:[{id:imageId,name:img.key,root:img.root}]};
      const assets: ImageAsset[] = await this.invoke('script.assets');
      const skin = validateSkin(source,assets);
      if (this.current!.projectType==='eggy') {
        const index = imageKeys(assets,lib);
        if (previous) index.check('skin',previous.skin.id);
        if (!img.shared && !exclusive) {
          const taken = index.find(name);
          if (taken) throw Error('图片 Key 冲突：'+taken.path+' 已存在，请复用或换新 Key。');
          if (safeFileName(name.trim())!==name) throw Error('图片 Key 不能用作文件名。');
        }
      }
      if (!img.shared && src && previous) {
        const oldRoot = previous.skin.images.find(i => i.id === src.imageId)?.root;
        const shape = (node: UINode): object => {
          const {id,children,...fields} = node;
          return {...fields,children:children.map(shape)};
        };
        if (oldRoot && isDeepStrictEqual(skin.size,src.size) && isDeepStrictEqual(shape(oldRoot),shape(skin.images[0].root))) return pageImage(src,lib);
      }
      doc.skinDrafts = [...(doc.skinDrafts ?? []).filter(d=>d.skin.id!==id),{skin,base:previous?.skin.id===id?previous.base:null}];
      if (img.shared) {this.modify();return true;}
      const saved=bind({key:img.key,kind:'skin',skinId:id,imageId,size:skin.size});
      return img.before!==undefined ? true : saved;
    }
    checkImageKey(a,this.current!.projectType);
    if (op==='removeImage') {
      if (!item) return false;
      const uses=allNodes(doc.root).flatMap(n=>Object.entries(n.imageFields??{})
        .filter(([,key])=>key===a).map(([field])=>n.name+' ('+n.id+').'+field));
      if (uses.length) throw Error('图片 Key '+a+' 仍被引用：'+uses.join('、')+'。请先解除或更换绑定。');
      this.modify();
      doc.root.imageResources=entries.filter(i=>i.key!==a);
      if (!doc.root.imageResources.length) delete doc.root.imageResources;
      return true;
    }
    if (typeof b==='string') {
      const assets: ImageAsset[]=await this.invoke('script.assets');
      const matches=assets.filter(x=>x.id===b || (x.library==='project' && [x.folder,x.previewImage.name].filter(Boolean).join('/')===b));
      if (matches.length!==1 || b.split(/[\\/]/).includes('..')) throw Error('图片不存在或路径不唯一：'+b);
      if (this.current!.projectType==='eggy') imageKeys(assets,await this.librarySkins()).check('image',matches[0].id,a);
      return bind({key:a,kind:'image',assetId:matches[0].id});
    }
    const library=await this.librarySkins();
    const source=imageKeys(await this.invoke('script.assets'),library).find(a);
    if (!source || source.key!==a) throw Error('找不到工程图片 Key：'+a);
    if (b!==undefined && (!b || typeof b!=='object' || Object.keys(b).some(key=>key!=='output')))
      throw Error('复用图片请传 Key，多输出时指定 {output=名称}。');
    if (source.kind==='image') {
      if (b?.output!==undefined || c!==undefined) throw Error('文件图片不能指定程序输出或烘焙尺寸。');
      return bind({key:a,kind:'image',assetId:source.id});
    }
    const skin=library.entries.find(e=>e.skin.id===source.id)!.skin;
    const output=imageOutput(skin,b?.output);
    return bind({key:a,kind:'skin',skinId:skin.id,imageId:output.id,size:c ?? skin.size});
  }

  private async state() {
    const s=await this.snapshot(), d=s.document;
    return {name:'main',platform:s.projectType,projectId:s.projectId,document:refFor(s),documentId:d?.id,
      interface:d?.name,mode:!d?'empty':s.state==='runtime'?'running':'editing',writable:s.writable!==false,
      dirty:s.dirty||!!this.changes,revision:s.revision,nodeCount:d?allNodes(d.root).length:0,...d?.canvas};
  }
  private async scope(options: any={}) {
    const {project,...rest}=options;
    if (!project) return rest;
    if (!isAbsolute(project)) return {...rest,projectId:project};
    const {projects}=await this.invoke('uie.project.list');
    const match=projects.find((p:any)=>p.path.replaceAll('\\','/').toLowerCase()===project.replaceAll('\\','/').toLowerCase());
    if (!match) throw Error('未登记的项目，后台打开请直接传 project 路径。');
    return {...rest,projectId:match.projectId,projectPath:match.path};
  }
  private async target(t:any,library?:string) {
    const opts=typeof t==='string'?{name:t}:t;
    if (opts?.documentId) return {documentId:opts.documentId,projectId:opts.projectId,library:library??opts.library??'project'};
    const matches=[];
    let offset=0;
    do {
      const r=await this.invoke('uie.document.list',await this.scope({project:opts.project,library:library??opts.library??'project',offset,limit:200}));
      for (const entry of r.interfaces) if (entry.name===opts.name) matches.push({documentId:entry.documentId,projectId:r.projectId??undefined,library:r.library});
      offset=r.nextOffset;
    } while(offset);
    if(matches.length!==1 || !matches[0].documentId) throw Error('找不到唯一存档：'+JSON.stringify(matches));
    return matches[0];
  }
  private async library(group:string,op:string,a:any,b:any) {
    await this.flush();
    if (group==='project') {
      if(op==='current') return (await this.snapshot()).state==='hub' ? null : this.invoke('uie.editor.get_state');
      if(op==='list') return this.invoke('uie.project.list');
      if(op==='open') {
        const r=await this.invoke('uie.project.open',{path:a,minimized:b?.minimized ?? false});
        await this.refresh(true);
        return r;
      }
      if(op==='capabilities') {
        const {project, ...options}=a??{};
        const caps=project ? await this.invoke('script.capabilities',await this.scope(a))
          : await this.invoke('uie.editor.get_capabilities',{detail:options.className?'full':'summary',...options});
        const types=caps.nodeTypes??Object.keys(caps.nodes);
        const {authoring,projectStyles,imageAssets,skins,runtime,...rest}=caps;
        if (rest.nodeDetails) rest.nodeDetails = 'Use editor.project.capabilities({className=type}) for properties and allowed children.';
        if (rest.nodes && caps.projectType === 'eggy') {
          rest.nodes = structuredClone(rest.nodes);
          for (const type of types) for (const [key,value] of Object.entries(scriptDefaults[type] ?? {}))
            rest.nodes[type].properties[key].value = value;
        }
        return {...rest,authoring:{language:'lua',version:'5.4',entry:'uie.execute',guide:'skills/ui-script-api/SKILL.md',
            nodeMethods:{id:true,name:true,rect:true,get:true,properties:true,set:true,rename:true,moveTo:true,delete:true,tree:true,
              parent:true,find:true,create:true,clone:true,insertStyle:true,children:true,descendants:true,setImage:'imageFields'},
            unavailable:['pcall','os','io','require']},
          runtime:{...runtime,...(caps.projectType==='eggy' && {
            guide:'Docs/ui-framework.md',unavailable:['pcall','os','io','FX.Task:Delay','ConvertToLocalPosition'],
            nodeMethods:{GetAttribute:true,GetChildren:true,FindFirstChild:true,RemoveFromParent:true,Clone:true,
              ApplyLayout:true,GetScrollPercent:true,ScrollToItem:true,ScrollToPercent:true}
          }),mouseTools:runtime.mouseTools?.map((v:string)=>v.replace('uie.runtime.','ui:'))},
          luauAuthor:authoring,projectStyles:'关闭按钮和占位图优先复用目标工程已有资源。先查 editor.styles.list()、editor.templates.list() 和同类界面。样式用 parent:insertStyle(name)，保存用 editor.styles.save(name,node)',
          imageAssets:{tools:imageAssets.tools.map((v:string)=>v.replace('uie.','editor.')),bind:'ui:setImage(key,source); node:setImage(key,field)'},
          ...(skins && {images:{kinds:['file','procedural'],nodeTypes:skins.nodeTypes,nodes:skins.nodes,size:skins.size,preview:'editor.images.preview'}}),
          imageFields:Object.fromEntries(types.map((t:string)=>[t,imageFields(t,caps.projectType)]))};
      }
    }
    if(group==='templates' || group==='documents') {
      if(op==='list') {
        const result=await this.invoke('uie.document.list',await this.scope({...a,...(group==='templates'?{library:'templates'}:{})}));
        const {interfaces,...rest}=result;
        return {...rest,items:interfaces.map((item:any)=>({...item,projectId:result.projectId??undefined,library:result.library}))};
      }
      if(op==='get'||op==='preview') {
        const target=await this.target(a,'templates');
        if(op==='get') return this.invoke('uie.nodes.get',{target,depth:64,maxNodes:2000});
        const r=await this.invoke('uie.debug.screenshot',{target});
        return this.picture(r.data??r.png,r.metadata);
      }
      await this.refresh();
      if (!a?.documentId) throw Error('请传精确的 DocRef。');
      const target=await this.target(a);
      if (op==='delete'||op==='rename') {
        const result=op==='delete'?await this.invoke('uie.document.delete',{...this.stamp(),target}):
          await this.invoke('script.rename',{...this.stamp(),target,name:label(b)});
        await this.refresh(true);
        return result;
      }
    }
    if (group==='styles') {
      if(op==='list'||op==='get'||op==='preview') {
        const scope=await this.scope(op==='list'?a:b);
        const result=await this.invoke('script.styles',{...scope,op,name:op==='list'?undefined:a});
        return op==='preview'?this.picture(result.data,result.metadata):result;
      }
      if(op==='save') {
        await this.refresh();
        if (b.generation!==this.generation) throw Error('节点已失效。');
        return this.invoke('uie.styles.save',{...this.stamp(),id:b.id,name:a});
      }
    }
    if(group==='images') {
      const opts=op==='list'||op==='conflicts'?a:b;
      const from=opts?.project ? await this.scope({project:opts.project}) : undefined;
      if (from && op==='delete') throw Error('仅可删除当前工程的图片。');
      const {library,assets}: {library:SkinLibrary;assets:ImageAsset[]} = from
        ? await this.invoke('script.sourceSkins',from)
        : {library:await this.librarySkins(),assets:await this.invoke('script.assets')};
      const index=imageKeys(assets,library);
      const describe=(row:typeof index.selected[number])=>describeImage(row,library,assets);
      const {errors}=library;
      if (op==='conflicts') {
        const conflicts=index.conflicts.map(({key,selected,others})=>({key,selected:describe(selected),others:others.map(describe)}));
        return {conflicts,count:conflicts.length,complete:!errors.length,errors};
      }
      if (op==='list') {
        const {query='',kind,offset=0,limit=50}=opts??{};
        if(typeof query!=='string'||(kind!==undefined&&!['file','procedural'].includes(kind))||
          !Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200) throw Error('图片查询参数无效。');
        const matches=index.selected.map(describe).filter(row=>(!kind||row.kind===kind) &&
          (row.key+' '+row.name+' '+row.path).toLowerCase().includes(query.toLowerCase()));
        return {items:matches.slice(offset,offset+limit),errors,total:matches.length,nextOffset:offset+limit<matches.length?offset+limit:null};
      }
      if (typeof a!=='string'||!a) throw Error('需要图片 Key。');
      const source=index.find(a);
      if (!source || source.key!==a) {
        if (op==='get') return null;
        throw Error('找不到工程图片 Key：'+a);
      }
      if (op==='get') {
        const info=describe(source);
        if (source.kind==='image') return info;
        const skin=library.entries.find(e=>e.skin.id===source.id)!.skin;
        return {...info,layers:skin.images.map(({name,root})=>({name,root}))};
      }
      if (op==='references'||op==='delete') {
        const current=from ? null : await this.snapshot();
        const doc:UIDocument|null|undefined=current?.state==='runtime' ? (await this.invoke('script.snapshot',{design:true})).document : current?.document;
        const report=imageReferences(source,library,doc);
        if (op==='references') return report;
        if (!report.complete) throw Error('引用扫描不完整，不能删除：'+errors.join('、'));
        if (index.conflicts.some(group=>group.selected===source)) throw Error('请先解决图片 Key 冲突。');
        if (source.kind==='image') throw Error('文件图片由原图资产库管理，不能通过脚本删除。');
        if (!doc) throw Error('请先打开可写界面。');
        if (report.count) throw Error(a+' 仍有引用：'+report.count+' 处。');
        if (library.uses.some(r=>r.binding.skinId===source.id)) throw Error('请先保存解除引用的界面，再删除程序图片。');
        const entry=library.entries.find(e=>e.skin.id===source.id)!;
        this.modify();
        const drafts=(doc.skinDrafts??[]).filter(d=>d.skin.id!==source.id);
        if (entry.base!==null) drafts.push({...entry,removed:true});
        if (drafts.length) doc.skinDrafts=drafts;
        else delete doc.skinDrafts;
        return true;
      }
      if (op==='preview') {
        if (source.kind==='image') {
          const asset=assets.find(x=>x.id===source.id)!;
          const [,mimeType,data]=/^data:([^;]+);base64,(.+)$/.exec(asset.previewImage.dataUrl)!;
          return [this.picture(data,{mimeType,key:a})];
        }
        if((b?.width===undefined)!==(b?.height===undefined)) throw Error('请同时提供宽高。');
        const skin=library.entries.find(e=>e.skin.id===source.id)!.skin;
        const params={skinId:source.id,width:b?.width,height:b?.height,imageId:b?.output===undefined?undefined:imageOutput(skin,b.output).id};
        const {previews}=from ? await this.invoke('script.sourceSkins',{...params,...from,preview:true})
          : await this.invoke('uie.skins.preview',params);
        return previews.map(({png,imageId,...info}:any)=>this.picture(png.replace(/^data:image\/png;base64,/,''),{...info,key:a}));
      }
    }
    if(group==='assets') {
      if(op==='get'||op==='preview') {
        const {asset}=await this.invoke('uie.assets.get',{...await this.scope(b),id:a});
        const {previewImage,...meta}=asset;
        if(op==='get') return {...meta,key:imageKey(previewImage.name),path:[meta.folder,previewImage.name].filter(Boolean).join('/'),hasPreview:!!previewImage?.dataUrl};
        const [,mimeType,data]=/^data:(image\/[^;]+);base64,(.+)$/.exec(previewImage.dataUrl)!;
        return this.picture(data,{mimeType,name:meta.name});
      }
      if(['list','folders','search'].includes(op)) {
        const opts=await this.scope(op==='search'?b:a);
        const {folder='',offset=0,limit=50,library='project',...scope}=opts;
        if(typeof folder!=='string'||folder.split('/').includes('..')||!Number.isInteger(offset)||offset<0||!Number.isInteger(limit)||limit<1||limit>200) throw Error('目录或分页参数无效。');
        const items=[];
        let page=0;
        do {
          const r=await this.invoke('uie.assets.search',{...scope,library,query:op==='search'?a:'',offset:page,limit:200});
          items.push(...r.assets.map((item:{path:string})=>({...item,key:imageKey(item.path.split('/').pop()!)}))); page=r.nextOffset;
        } while(page);
        const prefix=folder?folder+'/':'';
        if(op==='folders') return [...new Set(items.map(i=>i.folder).filter(p=>p?.startsWith(prefix)).map(p=>prefix+p.slice(prefix.length).split('/')[0]))];
        const list=items.filter(i=>(i.folder??'')===folder || (op==='search' && (!folder||i.folder?.startsWith(prefix))));
        return {items:list.slice(offset,offset+limit),total:list.length,nextOffset:offset+limit<list.length?offset+limit:null};
      }
      await this.refresh();
      const from=op==='copy'?await this.scope(b):{};
      const opts=op==='configure'?{...b,id:a}:op==='import'?{filePath:a,library:b?.library??'project'}:
        {sourceProjectId:from.projectId,sourceProjectPath:from.projectPath,sourceAssetId:a};
      const r=await this.invoke('uie.assets.'+op,{...opts,...this.stamp()});
      await this.refresh(true);
      return r.asset??r;
    }
    throw Error('当前平台不支持 '+group+'.'+op);
  }
  private async ui(op:string,a:any,b:any,c:any):Promise<any> {
    const s=await this.snapshot();
    if (op==='state') return this.state();
    if (op==='resolution') return s.document?.canvas;
    if (op==='document') return refFor(s);
    if(s.writable===false && ['save','saveAs','author','undo','redo','begin','export'].includes(op)) throw Error('当前界面只读。');
    if (op==='commit') {
      if(!this.edit) throw Error('没有编辑事务。');
      return this.flush(true);
    }
    if(op==='begin') {
      await this.external(); this.edit={label:String(a),dryRun:b?.dryRun===true}; return true;
    }
    if(['new','open','fromTemplate','reload'].includes(op)) {
      const current=await this.external();
      let args:any;
      if(op==='new') args={name:label(a)};
      else {
        const target=op==='reload'?refFor(current):await this.target(a,op==='fromTemplate'?'templates':undefined);
        if(!target) throw Error('当前没有存档。');
        if(op==='open'&&target.documentId===refFor(current)?.documentId&&target.library===current.library&&(!target.projectId||target.projectId===current.projectId)&&!b?.mode) return this.state();
        const mode=op==='fromTemplate'?'copy':op==='reload'?(s.writable===false?'read':'edit'):b?.mode;
        if(mode!==undefined && !['edit','copy','read'].includes(mode)) throw Error('打开模式无效。');
        args={target,mode:mode==='read'?'edit':mode};
        if(mode==='read'||mode==='copy') {
          const copyName=op==='fromTemplate' && b!==undefined?label(b):undefined;
          const params={...this.stamp(),...args};
          validateTool('uie.document.open',params);
          await this.dispatch({name:'uie.document.open',arguments:{...params,scriptRead:mode==='read',scriptCopy:mode==='copy',copyName}});
          await this.refresh(true);
          return this.state();
        }
      }
      await this.invoke(op==='new'?'uie.document.new':'uie.document.open',{...this.stamp(),...args});
      await this.refresh(true);
      return this.state();
    }
    const d=await this.doc();
    const wrap=(n?:UINode)=>this.handle(n);
    switch(op) {
      case 'root': return wrap(d.root);
      case 'create': return this.node(wrap(d.root)!,'create',a,b);
      case 'tree': return nodeTree(d,{depth:64,maxNodes:500,...a});
      case 'get': return wrap(findNode(d.root,a));
      case 'find': return wrap(findByNameOrPath(allNodes(d.root),a));
      case 'findAll': {
        const parent=a?.parentId?findNode(d.root,a.parentId):d.root;
        if(!parent) throw Error('不存在父节点。');
        const nodes=a?.recursive===false?parent.children:allNodes(parent).slice(a?.parentId?1:0);
        return nodes.filter(n=>(!a?.name||(a.match==='contains'?n.name.includes(a.name):n.name===a.name))&&(!a?.className||n.className===a.className)).map(wrap);
      }
      case 'getScript': case 'setScript':
        if(a!=='source' && a!=='integration') throw Error('脚本类型无效。');
        if(op==='getScript') return d.scripts[a as 'source'|'integration'];
        this.modify(); d.scripts[a as 'source'|'integration']=b; return true;
      case 'getImages': case 'getImage': case 'setImage': case 'removeImage': case 'resources':
      case 'beginImage': case 'beginShared': case 'layer': case 'finishImage': return this.images(op,a,b,c);
    }
    const fresh=await this.external();
    const stamp=this.stamp();
    if(op==='author') {
      const result=await this.invoke('uie.code.execute',{...stamp,language:'luau',source:a,label:b?.label,dryRun:b?.dryRun});
      if (!result.success) throw Error(result.error);
      await this.refresh(true);
      return result;
    }
    if (op==='save'||op==='saveAs') {
      const copy=op==='saveAs';
      const name=label(copy?a:d.name);
      const args={...stamp,relativePath:copy||!fresh.relativePath?name+'.json':undefined};
      if(copy) await this.dispatch({name:'uie.document.save',arguments:{...args,scriptCopy:true,copyName:name}});
      else await this.invoke('uie.document.save',args);
      return refFor(await this.refresh(true));
    }
    if(op==='undo'||op==='redo'||op==='close') {
      await this.invoke('script.history',{...stamp,action:op,discardChanges:a?.discardChanges});
      const after=await this.refresh(true);
      return op==='close'||after.revision!==stamp.revision;
    }
    if(op==='export') return this.invoke('uie.document.export',a??{});
    if(op==='screenshot') {
      const r=await this.invoke('uie.debug.screenshot',{imageFormat:b,artboardOnly:c===true,preview:c==="preview"});
      return this.picture(r.data??r.png,{...r.metadata,label:a,view:fresh.state==='runtime'?'runtime':'design'});
    }
    if(op==='logs'||op==='errors') {
      const r=await this.invoke('uie.debug.get_diagnostics',{cursor:a});
      return {logs:op==='logs'?r.logs:r.logs.filter((l:any)=>l.kind==='error'),cursor:r.cursor,truncated:r.truncated,lastError:r.lastError};
    }
    if(op==='wait'||op==='waitFor') {
      const ms=Number(op==='wait'?a:b??10)*1000;
      if(!Number.isFinite(ms)||ms<0||ms>45000) throw Error('等待时间无效。');
      const end=Date.now()+ms;
      do {
        if(op==='waitFor') {
          const match=await this.ui(a?.id?'get':'find',a?.id??a,null,null);
          if(match) return match;
        }
        await wait(op==='wait'?ms:50,undefined,{signal:this.signal});
        await this.refresh();
      } while(Date.now()<end && op!=='wait');
      if(op==='waitFor') throw Error('等待节点超时。');
      return true;
    }
    if(['run','stop','reset'].includes(op)) {
      const r=await this.invoke('uie.runtime.control',{...stamp,action:op});
      if(r.result?.ok===false) throw Error(r.result.error);
      await this.refresh(true);
      return this.state();
    }
    const id=(target:any)=>{
      if(target?.generation && target.generation!==this.generation) throw Error('节点句柄已失效。');
      const n=target?.id?findNode(d.root,target.id):unique(allNodes(d.root),target);
      if(!n) throw Error('找不到目标节点。');
      return n.id;
    };
    let args:any;
    if (['down','up','move','drag'].includes(op) || (['click','hover'].includes(op) && a?.x!==undefined)) {
      const point=(v:any)=>v?.x===undefined?id(v):v;
      const value=op==='drag'?{...a,from:point(a.from),to:point(a.to)}:a;
      const result=await this.invoke('script.pointer',{...stamp,action:op,value});
      await this.refresh();
      return result;
    }
    if(op==='scroll') args={id:id(a),delta:scrollDelta(b)};
    else if(op==='hover'||op==='click') args={id:a==null?null:id(a)};
    else throw Error('当前前台不支持 '+op);
    const result=await this.invoke('uie.runtime.'+op,{...stamp,...args});
    await this.refresh();
    return result;
  }
  async call([op,a,b,c,d,e]:any[]):Promise<any> {
    if(this.image && !(op==='node'||(op==='ui'&&['layer','finishImage'].includes(b)))) throw Error('贴图回调内只能操作当前图层。');
    switch(op) {
      case 'print': if(this.logs.length<200)this.logs.push(a); return true;
      case 'state': {
        const s=await this.snapshot();
        return {...await this.invoke('uie.editor.get_state'),busy:s.busy,selectedId:s.selectedId,activeTab:s.activeTab,ai:s.ai,backgroundCount:this.slots.size};
      }
      case 'help': return help(a);
      case 'diagnostics': return this.invoke('uie.debug.get_diagnostics',a??{});
      case 'node': return this.node(a,b,c,d);
      case 'library': return this.library(a,b,c,d);
      case 'getUI': return this.slots.has(a);
      case 'createUI':
        if(typeof a!=='string'||!a.trim()||a==='main'||this.slots.has(a)||this.slots.size>=8) throw Error('后台名称无效、重复或超出限制。');
        if(b?.writable!==undefined && typeof b.writable!=='boolean') throw Error('writable 须为布尔值。');
        this.slots.set(a,{writable:b?.writable===true,project:b?.project});
        return true;
      case 'listUIs': return [await this.state(),...await Promise.all([...this.slots.keys()].map(n=>this.background(n,'state',[])))];
      case 'ui':
        if(a===this.viewName) return this.ui(b,c,d,e);
        await this.flush();
        return this.background(a,b,[c,d,e]);
    }
    throw Error('未知操作。');
  }
}
