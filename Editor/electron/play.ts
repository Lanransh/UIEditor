import { BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { join, relative } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Project } from '../src/shared/project';
import type { UIDocument } from '../src/shared/uiDocument';
import type { ImageAsset } from '../src/shared/imageAssets';
import type { SkinRender } from '../src/shared/skinBinding';
import { RuntimeManager } from './runtime/manager';
import { encodeScreenshot, previewSize } from './screenshot';
import { findByNameOrPath, pageImage, resources, scrollDelta, ScriptSession, type Slot } from './script-session';
import type { AutomationRequest } from '../src/shared/automation';
import { nodeTree } from '../src/shared/automation';
import { fileVersion, interfacePath, saveInterface } from './automation-files';
import { prepareSkinSave, skinLibrary } from './skins';
import { projectStrategy } from '../src/editor/roblox';
import { readStyles } from './project-styles';
import { documentAssetDirectory } from './documents';
import { allNodes, findNode, findParent } from '../src/shared/uiDocument';

type Snapshot = { library?: 'project'|'templates'; relativePath?:string; version?:string; project: Project; document: UIDocument; assets: ImageAsset[]; skins: SkinRender[] };
type Call = { method: string; handle?: string; args: any[] };
type Instance = {
  running?: boolean;
  owner: string; name: string; handle: string; snapshot: Snapshot; window: BrowserWindow; manager: RuntimeManager;
  pending?: { id: string; finish(error?: Error, value?: unknown): void };
};

export class PlayManager {
  private instances = new Map<Electron.WebContents, Instance>();
  private workers = new Set<Worker>();
  private clients = new Map<string, Map<string, Slot>>();
  private url: string;
  private closed = false;
  constructor(source: string, private directory: string, private load: (options: Record<string, unknown>, draft?: Snapshot) => Promise<Snapshot>) {
    const url = new URL(source);
    url.searchParams.set('uiePlay', '1');
    this.url = url.href;
  }

  sender(event: IpcMainInvokeEvent) {
    if (event.senderFrame === event.sender.mainFrame && event.senderFrame.url === this.url) return this.instances.get(event.sender);
  }

  reply(instance: Instance, reply: { requestId: string; ok: boolean; value: unknown; error: string }) {
    if (instance.pending?.id === reply.requestId) instance.pending.finish(reply.ok ? undefined : Error(reply.error), reply.value);
  }

  private request(instance: Instance, name: string, args: unknown[]) {
    if (instance.pending) throw Error('上一条预览命令仍在处理中。');
    return new Promise<any>((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => { this.dispose(instance); }, 15000);
      instance.pending = { id, finish(error, value) {
        clearTimeout(timer);
        instance.pending = undefined;
        if (error) reject(error); else resolve(value);
      } };
      instance.window.webContents.send('automation:request', { requestId: id, name, arguments: { args } });
    });
  }

  private dispose(instance: Instance) {
    instance.pending?.finish(Error('Play 预览已关闭或操作超时。'));
    instance.manager.abort();
    if (!instance.window.isDestroyed()) instance.window.destroy();
  }

  close() {
    this.closed = true;
    this.clients.clear();
    for (const worker of this.workers) void worker.terminate();
    for (const instance of this.instances.values()) this.dispose(instance);
  }

  checkBinding(projectId:string,documentId:string,writeOnly=false,except?:Instance) {
    for (const instance of this.instances.values()) {
      const {snapshot,owner,name}=instance;
      if(instance===except || !snapshot.relativePath || snapshot.project.manifest.id!==projectId || snapshot.document.id!==documentId) continue;
      const slot=this.clients.get(owner)?.get(name);
      if (writeOnly && (!slot?.writable || slot.readOnly)) continue;
      throw Error('存档已在后台打开，请先关闭对应界面。');
    }
  }

  private async open(owner: string, name: string, options: Record<string, unknown>, signal: AbortSignal, previous?: Instance, draft?: Snapshot) {
    const snapshot = draft && !previous ? draft : await this.load(options,draft);
    const { project } = snapshot;
    if (previous && (project.manifest.id !== previous.snapshot.project.manifest.id ||
      project.manifest.mode !== previous.snapshot.project.manifest.mode || project.path !== previous.snapshot.project.path))
      throw Error('来源工程身份已变化。');
    signal.throwIfAborted();
    if (this.closed) throw Error('编辑器已退出。');
    const window = new BrowserWindow({ ...snapshot.document.canvas, useContentSize: true, show: false, skipTaskbar: true, focusable: false,
      webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    const manager = new RuntimeManager(this.directory, (session, error, logs) => {
      if (!contents.isDestroyed()) contents.send('runtime:ended', { session, error, logs });
    });
    const instance: Instance = { owner, name, handle: previous?.handle ?? randomUUID(), window, manager, snapshot };
    this.instances.set(contents, instance);
    const cancel = () => this.dispose(instance);
    signal.addEventListener('abort', cancel);
    window.once('closed', () => {
      this.instances.delete(contents);
      manager.abort();
      instance.pending?.finish(Error('Play 预览窗口已关闭。'));
    });
    contents.once('render-process-gone', () => this.dispose(instance));
    try {
      const ready = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('预览加载超时。')), 12000);
        instance.pending = { id: 'ready', finish(error) {
          clearTimeout(timer); instance.pending = undefined;
          if (error) reject(error); else resolve();
        } };
      });
      await Promise.all([ready, window.loadURL(this.url)]);
      signal.throwIfAborted();
      if (previous) this.dispose(previous);
      return instance.handle;
    } catch (error) { this.dispose(instance); throw error; }
    finally { signal.removeEventListener('abort', cancel); }
  }

  async runCase(projectId: string, documentId:string, entry:import('../src/shared/eggyCases').EggyCase) {
    const owner = randomUUID();
    const handle = await this.open(owner, entry.name, {projectId, documentId}, new AbortController().signal);
    const instance = [...this.instances.values()].find(i => i.owner === owner && i.handle === handle)!;
    try {
      await this.request(instance,'run',[]);
      const result = await this.request(instance,'runCase',[entry]);
      await this.request(instance,'screenshot',[]);
      const shot = await instance.window.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true});
      return { ...result, screenshot:shot.toPNG().toString('base64') };
    } finally { this.dispose(instance); }
  }

  async execute(owner: string | undefined, source: unknown, editor?: (request: AutomationRequest) => Promise<any>) {
    if (!owner || typeof owner !== 'string' || typeof source !== 'string' || !source.trim() || source.length > 65536)
      throw Error('Play 需要有效的客户端和 1–65536 字符的 Lua 脚本。');
    const images: string[] = [], screenshots: object[] = [];
    const owned = () => [...this.instances.values()].filter(i => i.owner === owner);
    const controller = new AbortController();
    const signal = controller.signal;
    const touched = new Set<Instance>();
    const dispatch = async ({ method, handle, args }: Call) => {
      if (method === 'list') return Promise.all(owned().map(i => this.request(i, 'state', [])));
      if (method === 'destroyAll') { for (const i of owned()) this.dispose(i); return true; }
      const instance = owned().find(i => handle ? i.handle === handle : i.name === args[0]);
      if (method === 'create') {
        if (typeof args[0] !== 'string' || !args[0].trim() || args[0].length > 100 || instance) throw Error('实例名为空、过长或已存在。');
        if (this.instances.size >= 8) throw Error('最多同时打开 8 个 Play 界面。');
        return this.open(owner, args[0], args[1], signal);
      }
      if (!instance) throw Error('实例不存在或已销毁，请查询 ui.play.list()。');
      const { snapshot, window, name } = instance;
      if (method === 'lookup') return instance.handle;
      if (method === 'destroy') { this.dispose(instance); return true; }
      if (method === 'reload') {
        await this.open(owner, name, { project: snapshot.project.path, library:snapshot.library, documentId: snapshot.document.id }, signal, instance);
        return true;
      }
      if (method === 'scripts') return snapshot.document.scripts;
      if (method === 'screenshot' && (images.length >= 8 || (args[0] !== undefined && typeof args[0] !== 'string')))
        throw Error('每次最多 8 张图，标签必须是字符串。');
      if (['down', 'move', 'drag', 'click'].includes(method)) touched.add(instance);
      const result = await this.request(instance, method, args);
      if (method==='run'||method==='reset'||method==='stop') instance.running=method!=='stop';
      if (method !== 'screenshot') return result;
      const image = await window.webContents.capturePage({ x: 0, y: 0, ...snapshot.document.canvas }, { stayHidden: true, stayAwake: true });
      signal.throwIfAborted();
      if (image.isEmpty()) throw Error('未获取到预览画面。');
      const {width,height,zoom}=args[2]==='preview' ? previewSize(snapshot.document.canvas) : {...snapshot.document.canvas,zoom:1};
      const { data, mimeType, bytes } = encodeScreenshot(image.resize({width,height,quality:'best'}), args[1]);
      return picture(data,{...result,label:args[0],mimeType,bytes,view:result.state,width,height,zoom});
    };
    const slots = this.clients.get(owner) ?? new Map<string, Slot>();
    const sessions=new Map<string,ScriptSession>();
    const background = async (name: string, op: string, [a,b,c,d]: any[]): Promise<any> => {
      const slot = slots.get(name);
      if (!slot) throw Error('后台对象不存在。');
      if (['run','reload','destroy','open','new','close','screenshot','state'].includes(op)) {
        await sessions.get(name)?.flush();
        if(!['screenshot','state'].includes(op)) sessions.delete(name);
      }
      const current = slot.handle && owned().find(i => i.handle === slot.handle);
      if(current && ['destroy','close','new','reload','open'].includes(op) && (await this.request(current,'state',[]) as any).state==='runtime')
        throw Error('请先停止后台运行。');
      if (['destroy','close','new','reload','open'].includes(op) && slot.dirty && !(op==='close'&&a?.discardChanges===true))
        throw Error('后台有未保存修改。');
      if (op === 'destroy' || op === 'close') {
        if (current) this.dispose(current);
        slot.handle = undefined;
        slot.dirty=false; slot.undo=[];slot.redo=[];
        if (op === 'destroy') slots.delete(name);
        return true;
      }
      if (op === 'open' || op==='new') {
        if(op==='new' && (!slot.writable || typeof a!=='string'||!a.trim())) throw Error('新建需要可写对象和有效名称。');
        const target = typeof a === 'string' ? {name:a} : a;
        const library=target.library??'project';
        const mode=op==='new'?'edit':b?.mode??(slot.writable && library==='project'?'edit':'read');
        if(!['read','edit','copy'].includes(mode)||(!slot.writable&&mode!=='read')) throw Error('后台打开模式无效或未授权写入。');
        if(library==='templates' && mode!=='read') throw Error('后台模板仅支持只读预览。');
        const project = target.project ?? target.projectId ?? slot.project ?? (await editor!({name:'uie.editor.get_state',arguments:{}})).projectId;
        const opts = { library, ...(/^[0-9a-f-]{36}$/i.test(project) ? {projectId:project} : {project}),
          ...(op==='new'?{createName:a}:target.documentId ? {documentId:target.documentId} : {interface:target.name}) };
        if (!current && this.instances.size >= 8) throw Error('最多 8 个后台实例。');
        const loaded=await this.load(opts);
        if (mode==='edit' && loaded.relativePath) {
          const front=await editor!({name:'uie.editor.get_state',arguments:{}});
          const projectId=loaded.project.manifest.id;
          if(front.projectId===projectId && front.documentId===loaded.document.id) throw Error('前台已打开该存档。');
          this.checkBinding(projectId,loaded.document.id,true,current||undefined);
        }
        if(mode==='copy') {
          loaded.document.id=randomUUID();
          loaded.relativePath=undefined;
          loaded.version=undefined;
        }
        const next = await this.open(owner,name,opts,signal,undefined,loaded);
        slot.readOnly=mode==='read';
        slot.dirty=op==='new'||mode==='copy';slot.undo=[];slot.redo=[];slot.revision=0;
        if(current) this.dispose(current);
        slot.handle = next;
        return background(name,'state',[]);
      }
      if (!current) {
        if(op==='state') return {name,mode:'empty',writable:slot.writable};
        if(op==='document'||op==='resolution') return null;
        throw Error('请先打开后台界面。');
      }
      const {handle,snapshot}=current;
      const run = (method:string,...args:any[]) => dispatch({method,handle,args});
      const state=await run('state');
      const running=state.state==='runtime';
      if (op==='waitFor') {
        const ms = Number(b ?? 10)*1000;
        if (!Number.isFinite(ms) || ms <= 0 || ms > 45000) throw Error('等待时间无效。');
        const end = Date.now()+ms;
        do {
          const match = await background(name,a?.id?'get':'find',[a?.id ?? a]);
          if (match) return match;
          await run('wait',50);
        } while (Date.now()<end);
        throw Error('等待节点超时。');
      }
      if (slot.writable && !slot.readOnly && !running && ['root','get','create','find','findAll','node','tree','begin','commit','getScript','setScript','setImage','getImages','getImage','removeImage','layer','beginImage','beginShared','finishImage','resources','undo','redo','save','saveAs'].includes(op)) {
        if (!sessions.has(name)) {
          const child = new ScriptSession(async req=>{
            const active=owned().find(i=>i.handle===slot.handle);
            if(!active) throw Error('后台对象已关闭。');
            const src=active.snapshot, project=src.project, mode=project.manifest.mode;
            const strategy=projectStrategy(mode);
            const stamp=()=>({sessionId:active.handle,revision:slot.revision??0});
            const args=req.arguments;
            const replace=async (document:UIDocument, meta:Partial<Snapshot>={})=>{
              await this.open(owner,name,{},signal,active,{...src,document,...meta});
              slot.revision=(slot.revision??0)+1;
            };
            if(req.name==='script.snapshot') return {...stamp(),document:structuredClone(src.document),state:'edit',dirty:!!slot.dirty,
              projectType:mode,projectId:project.manifest.id,relativePath:src.relativePath,library:'project'};
            if(req.name==='script.assets') return src.assets;
            if(req.name==='script.style') return (await readStyles(project.path,strategy)).find(s=>s.name===args.name)?.node;
            if(req.name==='script.skins') return skinLibrary(project.path,args.drafts as UIDocument['skinDrafts'],true,src.assets,mode);
            if(req.name==='script.commit'){
              const next=strategy.validate(args.document);
              if(!args.dryRun && JSON.stringify(src.document)!==JSON.stringify(next)) {
                await replace(next);
                (slot.undo??=[]).push(src.document);
                if(slot.undo.length>50) slot.undo.shift();
                slot.redo=[];slot.dirty=true;
              }
              return stamp();
            }
            if(req.name==='script.history'){
              const undo=args.action==='undo';
              const from=undo?slot.undo:slot.redo;
              if(from?.length) {
                await replace(from.at(-1)!);
                from.pop();
                (undo?(slot.redo??=[]):(slot.undo??=[])).push(src.document);
                slot.dirty=true;
              }
              return stamp();
            }
            if(req.name==='uie.document.save') {
              const copy=args.scriptCopy===true;
              const fresh=copy||!src.relativePath;
              const document=copy?{...src.document,id:randomUUID(),name:String(args.copyName)}:src.document;
              const target=fresh?args.relativePath:src.relativePath;
              const front=await editor!({name:'uie.editor.get_state',arguments:{}});
              if(!fresh && front.projectId===project.manifest.id && front.documentId===document.id) throw Error('前台已打开该存档。');
              if(!fresh && await fileVersion(await interfacePath(project.path,target))!==src.version) throw Error('存档已在外部修改。');
              const prepared=mode==='roblox'?{document,commitSkins:undefined}:await prepareSkinSave(project.path,document,src.assets);
              signal.throwIfAborted();
              const saved=await saveInterface(project.path,target,prepared.document,fresh,'project',undefined,prepared.commitSkins,mode);
              await replace(saved.document,{relativePath:relative(documentAssetDirectory(project.path,'project'),saved.path),version:await fileVersion(saved.path)});
              slot.dirty=false;
              if(copy) {slot.undo=[];slot.redo=[];}
              return stamp();
            }
            throw Error('后台不支持此操作：'+req.name);
          },slots,background,()=>{throw Error('后台截图需退出编辑回调。');},signal,name);
          sessions.set(name,child);
        }
        const child=sessions.get(name)!;
        return child.call(op==='node'?['node',a,b,c,d]:['ui',name,op,a,b,c]);
      }
      const ref = {projectId:snapshot.project.manifest.id,documentId:snapshot.document.id,library:snapshot.library??'project'};
      if (op==='resolution') return snapshot.document.canvas;
      if (op==='resources'||op==='getImages'||op==='getImage') {
        const {project,document,assets}=snapshot;
        const library=await skinLibrary(project.path,document.skinDrafts,false,assets,project.manifest.mode);
        if (op!=='resources') {
          const images=(document.root.imageResources??[]).map(item=>pageImage(item,library,assets));
          return op==='getImages'?images:images.find(i=>i.key===a);
        }
        if (a?.view==='runtime' && !running) throw Error('请先运行界面。');
        return resources(a?.view==='runtime' ? await run('snapshot') : document,state.mode,a?.view,library,assets);
      }
      if (op==='document') return snapshot.relativePath ? ref : null;
      if (op==='getScript') return snapshot.document.scripts[a as 'source'|'integration'];
      if (op==='screenshot') return run(op,a??'',b,c);
      if (['state','run','reset','stop','reload','wait'].includes(op)) {
        if(op==='reload') {
          if(!snapshot.relativePath) throw Error('当前没有存档。');
          await run('reload');
          slot.undo=[];slot.redo=[];slot.revision=(slot.revision??0)+1;
          return background(name,'state',[]);
        }
        if(op==='wait') {
          if(!Number.isFinite(a)||a<0||a>45) throw Error('等待时间无效。');
          for(let ms=Math.round(a*1000);ms>0;ms-=5000) await run('wait',Math.min(5000,ms));
        } else if(op!=='state') await run(op);
        const latest=await run('state');
        return {...latest,document:snapshot.relativePath?ref:null,platform:latest.mode,mode:latest.state==='runtime'?'running':'editing',
          dirty:!!slot.dirty,writable:slot.writable&&!slot.readOnly,revision:slot.revision??0,nodeCount:allNodes((await run('snapshot')).root).length};
      }
      if (op==='logs'||op==='errors') {
        const logs=await run('logs');
        return {logs:logs.filter((v:any)=>v.cursor>(a??-1)&&(op==='logs'||v.kind==='error')),cursor:logs.at(-1)?.cursor};
      }
      const doc:UIDocument=await run('snapshot');
      const generation=handle+':'+(state.sessionId??slot.revision);
      const wrap=(node?:UIDocument['root'])=>node?{name,id:node.id,generation}:null;
      const lookup=(v:any,root=doc.root)=>{
        if(v?.id) {
          if(v.generation!==generation) throw Error('后台句柄失效。');
          return findNode(root,v.id);
        }
        const matches=allNodes(root).filter(n=>n.name===v);
        if(matches.length>1) throw Error('节点重名，请按 ID 获取。');
        return matches[0];
      };
      const id=(v:any)=>{const n=lookup(v);if(!n)throw Error('找不到后台节点。');return n.id;};
      if(op==='node') {
        const node=lookup(a);
        if(!node) throw Error('节点失效。');
        if(b==='name') return node.name;
        if(b==='get') return node.properties[c];
        if(b==='properties') return node.properties;
        if(b==='parent') return wrap(findParent(doc.root,node.id));
        if(b==='children') return node.children.map(wrap);
        if(b==='descendants') return allNodes(node).slice(1).map(wrap);
        if(b==='find') return wrap(findByNameOrPath(allNodes(node).slice(1),c));
        if(b==='rect') return (await run('get',node.id)).rect;
        if(b==='tree') return nodeTree(doc,{...c,id:node.id});
      }
      if(op==='root') return wrap(doc.root);
      if(op==='tree') return nodeTree(doc,{depth:64,maxNodes:500,...a});
      if(op==='get') return wrap(findNode(doc.root,a));
      if(op==='find') return wrap(findByNameOrPath(allNodes(doc.root),a));
      if(op==='findAll') {
        const parent=a?.parentId?findNode(doc.root,a.parentId):doc.root;
        if(!parent) throw Error('不存在父节点。');
        const nodes=a?.recursive===false?parent.children:allNodes(parent).slice(a?.parentId?1:0);
        return nodes.filter(n=>(!a?.name||(a.match==='contains'?n.name.includes(a.name):n.name===a.name))&&(!a?.className||n.className===a.className)).map(wrap);
      }
      if(op==='click') return a?.x!==undefined?run('click',a.x,a.y):run('click',id(a));
      if(op==='hover') return a?run('hover',a.x!==undefined?a:id(a)):run('hover');
      if(op==='scroll') {
        const {x,y}=scrollDelta(b);
        return run(op,id(a),x,y);
      }
      if(op==='down'||op==='move') return run(op,a.x,a.y);
      if(op==='up') {if(a)await run('move',a.x,a.y);return run('up');}
      if(op==='drag') {
        const point=(v:any)=>v.x!==undefined?v:id(v);
        return run(op,point(a.from),point(a.to),{steps:a.steps,holdMs:a.holdMs,duration:a.duration===undefined?undefined:Math.round(a.duration*1000)});
      }
      throw Error('后台只读或不支持 '+op);
    };
    // A comparison consumes one MCP image slot. Keep its two input frames local.
    let comparing = false;
    const picture = (data:string,info:any) => {
      if(comparing) return {data,info};
      if(images.length>=8 || images.reduce((n,s)=>n+s.length,data.length)>24*1024*1024) throw Error('截图超出预算。');
      const metadata = {...info,index:images.push(data)};
      screenshots.push(metadata);
      return metadata;
    };
    const script = editor && new ScriptSession(editor, slots, background, picture,signal);
    const compare = async (left:string,right:string,options:any={}) => {
      if(left===right) throw Error('请选择两个不同的 UI 对象。');
      if(Object.keys(options??{}).some(k=>k!=='region')) throw Error('compare 仅支持 region 选项。');
      const region=options?.region??{x:0,y:0,width:1,height:1};
      const {x,y,width,height}=region;
      if(![x,y,width,height].every(Number.isFinite)||x<0||y<0||width<=0||height<=0||x+width>1||y+height>1)
        throw Error('region 需要画布内 0–1 比例的 x,y,width,height。');
      const a=await script!.call(['ui',left,'state']);
      const b=await script!.call(['ui',right,'state']);
      if(a.mode==='empty'||a.mode!==b.mode) throw Error('请打开两端界面，确保同为设计态或同为运行态。');
      const host=owned().find(i=>i.name===(left==='main'?right:left));
      if(!host) throw Error('后台实例不存在。');
      const capture=async ({name,platform,interface:title,width,height,mode}:typeof a)=>{
        const {data,info}=await script!.call(['ui',name,'screenshot','','png',true]);
        return {data,meta:{name,platform,interface:title,width,height,mode,zoom:info.zoom,missingImages:info.missingImages}};
      };
      comparing=true;
      let source,target;
      try {
        source=await capture(a);
        target=await capture(b);
      } finally { comparing=false; }
      const result=await this.request(host,'compare',[source,target,region]);
      return picture(result.data,{label:'compare',mimeType:'image/png',bytes:Buffer.byteLength(result.data,'base64'),
        width:result.width,height:result.height,region,source:source.meta,target:target.meta});
    };
    if(script) this.clients.set(owner,slots);
    let lastOperation = '';
    const completed: {step:number;operation:string}[]=[];
    const status = (operation:string) => {
      if (!editor || operation===lastOperation) return;
      lastOperation=operation;
      const views=[...slots].map(([name,slot])=>{
        const instance=owned().find(i=>i.handle===slot.handle);
        if(!instance) return name+' · 空';
        const {project,document}=instance.snapshot;
        return [name,project.name,document.name+(slot.dirty?' *':''),instance.running?'运行':'编辑'].join(' · ');
      });
      void editor({name:'script.status',arguments:{operation,count:slots.size,views}}).catch(()=>{});
    };
    const worker = new Worker(join(this.directory, 'play-worker.cjs'), { workerData: script ? { source, script:true } : source, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    this.workers.add(worker);
    let calls = 0;
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Play 脚本超过 45 秒。')), 45000);
        signal.addEventListener('abort', () => clearTimeout(timer));
        worker.once('error', reject);
        worker.once('exit', () => reject(Error('Play 脚本进程已退出。')));
        worker.on('message', async message => {
          if (signal.aborted) return;
          if (message.done) {
            try {
              await script?.flush();
              for (const child of sessions.values()) await child.flush();
              resolve(message.result);
            } catch (error) { reject(error); }
            return;
          }
          try {
            if (++calls > 500) throw Error('单次调用最多 500 个方法。');
            if(script) {
              const [op,a,b]=message.args;
              status(op==='ui'?a+'.'+b:op==='node'?a.name+'.'+b:op==='library'?a+'.'+b:String(op));
            }
            const result = !script ? await dispatch(message)
              : message.args[0]==='compare' ? await compare(message.args[1],message.args[2],message.args[3])
              : await script.call(message.args);
            if(script && /\.(save|saveAs|commit|author|delete|rename|export|import|configure|copy|open|run|stop|reset|click|drag|scroll|down|move|up|undo|redo)$/.test(lastOperation) && message.args[0]!=='node')
              completed.push({step:calls,operation:lastOperation});
            if (!signal.aborted) worker.postMessage(result);
          } catch (error) {
            const name = owned().find(i => i.handle === message.handle)?.name ?? message.args?.[0];
            reject(Error(String(name ?? 'play') + '.' + message.method + ': ' + String(error)));
          }
        });
      });
      status('完成');
      return { result, screenshots, images, ...(script && {logs:script.logs}) };
    } catch (error) {
      controller.abort();
      for (const i of touched) {
        if (i.window.isDestroyed()) continue;
        if (i.pending) this.dispose(i);
        else await this.request(i, 'cancelInput', []).catch(() => {});
      }
      status('失败');
      return { error: String(error), screenshots, images, ...(script && {logs:script.logs,step:calls,completed}) };
    } finally {
      if(!slots.size) this.clients.delete(owner);
      controller.abort(); this.workers.delete(worker); void worker.terminate();
    }
  }
}
