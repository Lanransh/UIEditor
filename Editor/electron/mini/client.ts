import { readFile, readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { miniBase } from '../../src/shared/miniView';
import type { Presentation } from './presentation';

const services = 'StudioNodes/ServiceNodes/';
export const windowsText = (text:string) => text.replace(/\r?\n/g, '\r\n');
export const uiDirectory = services + 'StartPlayer/StarterPlayerScripts/ClientMain/UI/';
const framework = services + 'MainStorage/Scripts/Framework/';
const player = framework + 'Client/Player/';
export const baseKey = 'module:Framework/CUIView';
export const folderKey = 'module:View';
export const uiKey = 'module:UIRoot';
export const viewKey = (name: string) => 'module:View/' + name;
export const modulePath = (key: string) => key === uiKey ? uiDirectory.slice(0,-1) :
  key === baseKey ? player+'CUIView' : uiDirectory+key.slice(7);

async function read(root: string, path: string) {
  return readFile(join(root,path),'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  });
}

export async function readIndex(root:string, index:string, files:Map<string,Buffer>) {
  const previous = await read(root,index);
  if (previous !== undefined) return previous;
  const dir = dirname(join(root,index));
  const names = await readdir(dir).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  const ids = new Set<string>();
  let rebuilt = '';
  for (const file of names.sort()) {
    if (!file.endsWith('.json')) continue;
    const node = JSON.parse((await readFile(join(dir,file),'utf8')).replace(/^\uFEFF/,''));
    const id = String(node.NodeId), name = file.slice(0,-5);
    if (!/^[1-9]\d*$/.test(id) || ids.has(id) || /[;\r\n]/.test(name))
      throw Error('无法恢复 '+index+'，请检查 '+file+' 的节点编号和名称');
    ids.add(id);
    rebuilt += id+';'+name+'\n';
  }
  files.set(index,Buffer.from(rebuilt));
  return rebuilt;
}

export async function previewBase(root:string, install:() => Promise<void>) {
  const path = modulePath(baseKey)+'.lua';
  const existing = await read(root,path);
  if (existing !== undefined) return existing.startsWith('-- UIEditor CUIView ') ? miniBase : existing;
  if (await read(root,player+'FCUICompClass.lua') === undefined) return miniBase;
  await install();
  return miniBase;
}

export async function stageClient(root:string, p:Presentation | undefined, files:Map<string,Buffer>, ids:ReadonlyMap<string,number>, owned:Set<string>) {
  const targets: string[] = [];
  function put(path:string, text:string) {
    files.set(path,Buffer.from(text));
    targets.push(path);
  }
  async function stage(key:string, source?:string) {
    const path = modulePath(key), name = path.slice(path.lastIndexOf('/')+1);
    const json = await read(root,path+'.json'), lua = await read(root,path+'.lua');
    const node = json === undefined ? undefined : JSON.parse(json.replace(/^\uFEFF/,''));
    const reuse = source === undefined && !ids.has(key);
    if (reuse && (node?.ClassType !== 'SandboxNode' || !/^[1-9]\d*$/.test(String(node.NodeId)) || lua !== undefined))
      throw Error('客户端目录冲突 '+path);
    const id = String(reuse ? node.NodeId : ids.get(key)), entry = id+';'+name;
    const index = path.slice(0,-name.length)+'childrenIndex';
    const previous = await readIndex(root,index,files);
    const lines = previous.replace(/^\uFEFF/,'').split(/\r?\n/);
    const matches = lines.filter(l => l.split(';')[1]?.toLowerCase() === name.toLowerCase());
    if (matches.length > 1 || matches.length && matches[0] !== entry ||
        lines.some(line => line.startsWith(id+';') && line !== entry) ||
        !reuse && !owned.has(key) && (matches.length || json !== undefined || lua !== undefined) ||
        json !== undefined && String(node.NodeId) !== id ||
        lua !== undefined && !(key === baseKey ? lua.startsWith('-- UIEditor CUIView ') : /^-- UIEditor View\r?\n/.test(lua)))
      throw Error('客户端模块登记冲突 '+path);
    if (!matches.length) {
      const nl = previous.includes('\r\n') ? '\r\n' : '\n';
      put(index,previous+(previous && !previous.endsWith('\n') ? nl : '')+entry+nl);
    } else if (files.has(index)) targets.push(index);
    if (reuse) return;
    const folder = source === undefined;
    const reflex = Object.entries({ Name:name, Tag:0, Enabled:true, SyncMode:0, LocalSyncFlag:0, ResourceDynamicLoad:false,
      IgnoreSafeMode:false, ResourceLoadMode:0, Labels:[], ...(!folder && { Scriptid:1, Mode:1, Luafile:'' }) })
      .map(([k,v]) => ({[k]:v}));
    const next = JSON.stringify({ClassID:folder ? 1 : 87, ClassType:folder ? 'SandboxNode' : 'ModuleScript', NodeId:id,
      attribute:[], flags:0, realNodeName:name, reflex}, null,'\t')+'\n';
    if (json !== windowsText(next)) put(path+'.json',next);
    if (source !== undefined && windowsText(source) !== lua) put(path+'.lua',source);
  }
  const loader = framework+'FClient.lua';
  const code = await read(root,loader);
  const anchor = /^FXLoader:RequireFromParent\(script, "Client\.Player\.FCUICompClass"\)[ \t]*$/gm;
  const registration = 'FXLoader:RequireFromParent(script, "Client.Player.CUIView")';
  if (!code || code.match(anchor)?.length !== 1 || !(await read(root,player+'FCUICompClass.lua')))
    throw Error('缺少 FCUICompClass 或 '+loader+' 父类加载登记');
  const lines = code.split(/\r?\n/);
  const found = lines.filter(l => l.includes('Client.Player.CUIView'));
  if (found.length && (found.length !== 1 || found[0].trim() !== registration || code.indexOf(registration) < code.indexOf('Client.Player.FCUICompClass')))
    throw Error(loader+' CUIView 加载冲突');
  if (!found.length) put(loader,code.replace(anchor,'$&'+(code.includes('\r\n') ? '\r\n' : '\n')+registration));
  await stage(baseKey,miniBase);
  if (!p) return targets;
  await stage(uiKey);
  await stage(folderKey);
  await stage(viewKey(p.view),p.source);
  return targets;
}
