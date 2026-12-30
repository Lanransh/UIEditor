import { listInterfaces } from './automation-files';
import { readDocument } from './documents';
import type { SkinRender } from '../src/shared/skinBinding';
import { dirname, join } from 'node:path';
import childProcess from 'node:child_process';
import { homedir } from 'node:os';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { allNodes } from '../src/shared/uiDocument';
import { omitInactiveSwallow, type AttributeRow } from '../src/shared/eggyExport';
import { createHash } from 'node:crypto';
import { LuaFactory } from 'wasmoon';
import { eggyBase, usesEggyView } from '../src/shared/eggyView';
import { projectStrategy } from '../src/editor/roblox';
import type { EggyPlan, EggyRequest, EggyTarget, EggyTask } from '../src/shared/eggyExport';
import type { ImageAssetStore } from './image-assets';
import type { UINode } from '../src/shared/uiDocument';

class Rejected extends Error {}
class MissingTask extends Rejected {}

function stripEditorFields(node: UINode) {
  delete node.eggyList;
  if (omitInactiveSwallow(node)) delete node.properties.SwallowTouchEnabled;
}

async function post(workspace: string, action: string, fields: object) {
  const response = await fetch('http://127.0.0.1:34872/ui/' + action, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root: dirname(workspace), ...fields }), signal: AbortSignal.timeout(['plan', 'apply', 'verify-save', 'clear-record'].includes(action) ? 120000 : 15000),
  }).catch(error => {
    const code = error.cause?.code || error.name;
    const reason = error.name === 'TimeoutError' ? 'Kit 请求超时' : '无法连接 Kit，请检查 Kit 服务';
    throw new Error(`${reason} [${code}] · /ui/${action}`);
  });
  const value = await response.json();
  if (!response.ok) {
    const message = value.detail || 'Kit 请求失败 ' + response.status;
    // Kit shares this 409 with expired plans. A progress query carries only a task ID.
    if (['progress', 'resume', 'apply'].includes(action) && response.status === 409 && value.detail === '没有对应任务或计划已过期，请重新预检')
      throw new MissingTask(message);
    if (response.status >= 500 || response.status === 408) throw new Error(message);
    throw new Rejected(message);
  }
  return value;
}

export async function eggyTarget(workspace: string): Promise<EggyTarget> {
  const { projectId, mapId, mapName, pid, skinAttributes, nativeSkin, overwrite, deletion, deletionReason, saveVerification, viewProtocol, finalScripts, prepareCanvas, retirementProtocol, workspaceImages, commonFolder } = await post(workspace, 'target', {});
  if (!projectId || !mapId || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Kit 未返回唯一地图窗口，请检查工程绑定。');
  return { workspace, projectId, mapId, mapName, pid, ...(skinAttributes === 1 && { skinAttributes }),
    ...(prepareCanvas === 1 && { prepareCanvas }),
    ...(retirementProtocol === 2 && { retirementProtocol }),
    ...(workspaceImages === 1 && { workspaceImages, commonFolder }),
    ...(nativeSkin === 1 && { nativeSkin }),
    ...(viewProtocol === 1 && { viewProtocol }),
    ...(finalScripts === 2 && { finalScripts }),
    ...(skinAttributes === 1 && overwrite === 1 && { overwrite, deletion: deletion === true,
      deletionReason: typeof deletionReason === 'string' ? deletionReason : undefined,
      saveVerification: saveVerification === 'reopen' ? saveVerification : undefined }) };
}

const prepareCanvas = `
local service = editor:GetService("EUIService")
if not service:IsInEUIEditMode() then
    service:OpenEUIEditor()
end
if not service:IsInEUIEditMode() then return "无法打开 UI 编辑器" end
if service:IsInSceneUICanvasEditMode() then
    service:SwitchToNormalCanvasEditMode()
end
if not service:IsInEUIEditMode() or service:IsInSceneUICanvasEditMode() ~= false then
    return "无法切换到普通画布"
end
return "ready"
`;

async function ensureNormalCanvas(target: EggyTarget) {
  // Recheck the binding with Kit before targeting a local editor process.
  const current = await eggyTarget(target.workspace);
  if (current.projectId !== target.projectId || current.mapId !== target.mapId || current.pid !== target.pid)
    throw Error('工程、地图或 SE 窗口已变化，请刷新连接。');
  const cli = join(homedir(), '.eggitor', 'cli', 'editor-cli.exe');
  const args = ['--json', '--editor-instance', String(current.pid), 'exec', '--expect-edit-mode', prepareCanvas];
  const output = await new Promise<string>((resolve, reject) => {
    childProcess.execFile(cli, args, { windowsHide: true, timeout: 15000 }, (error, stdout) => {
      if (error && !stdout) reject(Error(`无法准备普通画布 [${error.killed ? 'CLI_TIMEOUT' : error.code}]，请检查蛋仔 editor-cli 和 SE 编辑状态。`));
      else resolve(stdout);
    });
  });
  const reply = JSON.parse(output);
  if (reply.error) throw Error(`准备普通画布 [${reply.error.code ?? reply.code ?? 'CLI_ERROR'}] ${reply.error.message ?? reply.message ?? reply.error}`);
  if (reply.execution_mode !== 'sync_eval' || reply.result !== 'ready')
    throw Error(reply.result === '无法打开 UI 编辑器' || reply.result === '无法切换到普通画布'
      ? reply.result : '未能确认 SE 普通画布状态，请刷新连接后重试。' + (reply.fallback_reason ?? ''));
}

const sha = (source: string) => createHash('sha256').update(source).digest('hex');

// Keep v1 byte compatibility so old and new Kit receipts verify identically.
export function pageScriptSource(source: string, cls: string, root: UINode, attributes: AttributeRow[]) {
  const keys = Object.keys(attributes.find(row => row.nodeId === root.id)?.attributes ?? {});
  if (!keys.length) return source;
  const storage = root.children[0]?.name;
  const end = new RegExp('\\breturn\\s+' + cls + '\\s*;?\\s*$').exec(source);
  if (new RegExp('\\b' + cls + '\\s*[:.]\\s*GetRootNode\\b').test(source))
    throw Error(cls + ' 页面图片不能覆盖自定义 GetRootNode。');
  if (!storage || root.children.filter(child => child.name === storage).length !== 1 || !end) throw Error(cls + ' 缺少页面图片节点或返回类。');
  const literal = (value: string) => '"' + value.replace(/["\\\x00-\x1f]/g,
    char => '\\' + String(char.charCodeAt(0)).padStart(3, '0')) + '"';
  // Match Python's Unicode code point ordering, including supplementary characters.
  keys.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const adapter = `
-- SE drops canvas attributes when entering play. Restore them before BindControls.
function ${cls}:GetRootNode()
    local root = CUIView.GetRootNode(self)
    if not self.Root then
        local storage = assert(root:FindFirstChild(${literal(storage)}), "缺少页面图片节点")
        for _, key in ipairs({${keys.map(literal).join(',')}}) do
            local uri = assert(storage:GetAttribute("SGTK_Page_" .. key), "缺少页面图片 " .. key)
            root:SetAttribute(key, uri)
        end
    end
    return root
end

`;
  return source.slice(0, end.index) + adapter + source.slice(end.index);
}

export function pageScriptDigest(...args: Parameters<typeof pageScriptSource>) {
  return sha(pageScriptSource(...args));
}

export async function viewBundle(target: EggyTarget, docs: { name: string; source: string; documentId: string; tree?: UINode; attributes?: AttributeRow[] }[]) {
  const pages = docs.filter(doc => usesEggyView(doc.source));
  if (!pages.length) return {};
  if (target.viewProtocol !== 1 || !target.overwrite) throw Error('请升级 Kit 以支持 CUIView v1。');
  if (pages.length !== docs.length) throw Error('新旧 View 请分批导出。');
  const names = new Set<string>();
  const engine = await new LuaFactory(typeof __dirname === 'string'
    ? join(__dirname, __dirname.includes('app.asar') ? '../../native-bin' : '../native-bin', 'glue.wasm')
    : undefined).createEngine({ enableProxy: false });
  function compile(source: string) {
    engine.global.set('source', source);
    engine.doStringSync('assert(load(source, "@View", "t", {}))');
    engine.global.setTop(0);
    return sha(source);
  }
  try {
    const views = pages.map(({ source, name, documentId, tree, attributes }) => {
      const header = /^\s*local FX = require\("common\.Framework\.FShared"\)\s+local CUIView = require\("client\.UI\.Generated\.CUIView"\)\s+local (C\w+View) = FX\.Class\("\1", CUIView\)\s+\1\.CanvasName = "(\w+)"\s+\1\.ComponentName = "(C\w+Comp)"\s/.exec(source);
      const cls = header?.[1];
      if (!header || !cls || cls.length > 120 || cls.toLowerCase() === 'cuiview' || header[2] !== name
        || !/^[a-zA-Z_]\w{0,99}$/.test(name) || /^SGTK_/i.test(name)
        || !new RegExp('\\breturn\\s+' + cls + '\\s*;?\\s*$').test(source))
        throw Error(name + ' 请核对 CUIView 声明、画布名和返回类。');
      for (const [field, key] of Object.entries({ cls, component: header[3], name, documentId })) {
        const id = field + '/' + key.toLowerCase();
        if (names.has(id)) throw Error('重复页面标识 ' + key);
        names.add(id);
      }
      const final = target.finalScripts && tree && attributes ? pageScriptSource(source, cls, tree, attributes) : source;
      return { documentId, cls, component: header[3], canvas: name, sha256: compile(final) };
    });
    const modules = ['common/Framework/FShared', 'common/Framework/Shared/Object/FXObject',
      'client/Framework/Client/Player/FCPlayerCompClass', 'client/Framework/Client/Player/FCUICompClass'];
    if (pages.some(doc => doc.source.includes('SetAnimationTarget')))
      modules.push('client/Framework/Client/FClient', 'client/Framework/Client/FCUIAnim', 'common/Framework/Shared/Core/FXTask');
    const protocol = target.finalScripts === 2 ? { version: 2, modules, compatibleBases: [
      '96f131d8ba34a5f17d31868df36dae17a5fa70bfcd9ce4c439399dbe73956d51',
      'e688c8d3aab11dbbd23ea046a50498efa999745019fe88d8ac7bfa721eb7c26a',
      '18a5a72f197c0b3397d5305f7359aa8fdcce7ea565ea5403e435b325329c1561',
    ] } : { version: 1 };
    return { viewBundle: { ...protocol, source: eggyBase, sha256: compile(eggyBase), pages: views } };
  } finally { engine.global.close(); }
}

function receiptFolder(runtime: string, target: EggyTarget) {
  return join(runtime, 'skin-uploads', createHash('sha256').update(JSON.stringify([target.workspace, target.projectId])).digest('hex'));
}
export async function skinReceipts(runtime: string, workspace: string, target: EggyTarget) {
  if (target.overwrite) return [];
  if (workspace !== target.workspace || !target.projectId) throw Error('工程已切换。');
  const dir = receiptFolder(runtime, target);
  const files = await readdir(dir).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
  const result: [string, string][] = [];
  for (const file of files) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const { projectId, taskId, receipt } = JSON.parse(await readFile(join(dir, file), 'utf8'));
    if (projectId === target.projectId && taskId && receipt?.sha256 + '.json' === file && /^custom:\/\/[A-Za-z0-9_-]+$/.test(receipt.uri))
      result.push([receipt.sha256, receipt.uri]);
  }
  return result;
}

function attributeMap(rows: AttributeRow[], nodes?: UINode[]) {
  if (!Array.isArray(rows)) throw Error('Kit 缺少节点 Attribute 读回结果。');
  const result = new Map<string, Record<string, string>>();
  for (const row of rows) {
    const { nodeId, attributes } = row;
    if (typeof nodeId !== 'string' || result.has(nodeId) || (nodes && !nodes.some(n => n.id === nodeId && ['EUIRootNode', 'EUIButton', 'EUIImage'].includes(n.className)))
      || Object.keys(row).length !== 2 || !attributes || typeof attributes !== 'object' || Array.isArray(attributes) || !Object.keys(attributes).length)
      throw Error('无效或重复的 Attribute 节点：' + nodeId);
    for (const [key, uri] of Object.entries(attributes)) {
      if (!key.trim() || key.includes('\0') || key.trim() !== key || typeof uri !== 'string' || !/^custom:\/\/[A-Za-z0-9_-]+$/.test(uri))
        throw Error(`${nodeId} / ${key} 需要自有图片完整地址。`);
    }
    result.set(nodeId, attributes);
  }
  return result;
}
const pending = new Map<string, { sha256?: string; attributes?: AttributeRow[] }>();
interface FrozenPage { id: string; attributes: AttributeRow[]; script?: string }
const batches = new Map<string, FrozenPage[]>();
let retirement: { key: string; planId: string; digest: string; ids: string[] } | undefined;

export function retirementIds(plan: Pick<EggyPlan, 'recycle' | 'retirementHashes' | 'blocked'>, images: Record<string, string>) {
  const ids = plan.recycle ?? [];
  if (Object.keys(plan.blocked ?? {}).length && ids.length) throw Error('部分界面预检失败，禁止回收。');
  for (const id of ids) {
    const hash = plan.retirementHashes?.[id];
    if (!/^[a-zA-Z0-9_-]+$/.test(id) || !hash || !/^[a-f0-9]{64}$/.test(hash) || Object.hasOwn(images, hash))
      throw Error('不能确认旧图已无引用：' + id);
  }
  return [...ids];
}

export function verifyViewScripts(ids: string[], scripts: EggyTask['scripts'] = [], frozen?: FrozenPage[]) {
  if (!frozen?.some(d => d.script) && !scripts.length) return;
  if (scripts.length !== ids.length + 1 || scripts[0]?.cls !== 'CUIView'
    || (frozen && scripts[0].target !== sha(eggyBase))
    || scripts.some(s => s.target !== s.readback || !/^[a-f0-9]{64}$/.test(s.target))
    || ids.some(id => !scripts.some(s => s.documentId === id
      && (!frozen || s.target === frozen.find(d => d.id === id)?.script))))
    throw Error('公共类或页面脚本与原快照不一致。');
}

type RenderImages = (doc: Awaited<ReturnType<typeof readDocument>>, assets: Awaited<ReturnType<ImageAssetStore['list']>>,
  workspace: string, mode: 'eggy', lane: number) => Promise<SkinRender[]>;

async function collectImages(workspace: string, store: ImageAssetStore, render: RenderImages | undefined,
  selected: Set<string>, images: Record<string, string>) {
  if (!render) throw Error('无法核验整个工作区的图片。');
  const pages: Record<string, { name: string; hashes: string[] }> = Object.create(null);
  const seen = new Set<string>(), references = new Set<string>();
  const assets = await store.list();
  const pendingPages: { doc: Awaited<ReturnType<typeof readDocument>>; relativePath: string }[] = [];
  for (const { relativePath } of await listInterfaces(workspace, true)) {
    if (/\.tests\.json$/i.test(relativePath)) continue;
    try {
      const doc = await readDocument(join(workspace, 'interfaces', relativePath), 'eggy');
      if (seen.has(doc.id)) throw Error('界面 ID 重复');
      seen.add(doc.id);
      if (selected.has(doc.id)) continue;
      for (const uri of JSON.stringify(doc).match(/custom:\/\/[A-Za-z0-9_-]+/g) ?? []) references.add(uri);
      pages[doc.id] = { name: doc.name, hashes: [] };
      pendingPages.push({ doc, relativePath });
    } catch (error) { throw Error(relativePath + ' 图片核验失败 ' + error); }
  }
  // Each lane owns one hidden window. Drain in-flight frames before closing on error.
  let cursor = 0;
  const workers = Array.from({ length: Math.min(3, pendingPages.length) }, async (_, lane) => {
    while (cursor < pendingPages.length) {
      const { doc, relativePath } = pendingPages[cursor++];
      try {
        const hashes = new Set<string>();
        for (const { png } of await render(doc, assets, workspace, 'eggy', lane)) {
          const data = png.split(',')[1] ?? '';
          const bytes = Buffer.from(data, 'base64');
          if (!png.startsWith('data:image/png;base64,iVBORw0KGgo') || bytes.length > 8 * 1024 * 1024 || bytes.toString('base64') !== data)
            throw Error('PNG 无效或超过 8 MiB');
          const hash = createHash('sha256').update(bytes).digest('hex');
          images[hash] = data;
          hashes.add(hash);
        }
        pages[doc.id].hashes = [...hashes];
      } catch (error) {
        cursor = pendingPages.length;
        throw Error(relativePath + ' 图片核验失败 ' + error);
      }
    }
  });
  for (const result of await Promise.allSettled(workers)) {
    if (result.status === 'rejected') throw result.reason;
  }
  return { resourcePages: pages, workspaceReferences: [...references] };
}

export async function eggySend(workspace: string, store: ImageAssetStore, request: EggyRequest, runtime?: string, render?: RenderImages): Promise<EggyTask> {
  const { action, target, taskId } = request;
  if (!target || workspace !== target.workspace || !/^[\da-f-]{36}$/i.test(taskId)
    || !['task', 'retry-save', 'image', 'export', 'plan', 'apply', 'progress', 'resume', 'restore', 'verify-save', 'clear-record'].includes(action)) throw new Error('工程或任务无效，请重新连接。');
  const { projectId, mapId, pid } = target;
  const payload = { projectId, mapId, pid, taskId };
  const key = JSON.stringify([workspace, projectId, mapId, pid, taskId]);
  const batchKey = JSON.stringify([workspace, projectId, mapId, taskId]);
  const images: Record<string, string> = {};
  let planned: FrozenPage[] = [];
  if (['plan', 'apply', 'progress', 'resume', 'restore', 'verify-save', 'clear-record'].includes(action)) {
    if (!target.overwrite) throw Error('请升级 Kit 后重试覆盖导出。');
    const { id, mode } = JSON.parse(await readFile(join(workspace, 'project.json'), 'utf8'));
    if (!id || mode !== 'eggy') throw Error('工程标识无效。');
    Object.assign(payload, { editorId: id });
    if (action === 'clear-record') {
      if (!/^[\w-]{1,128}$/.test(request.documentId)) throw Error('界面标识无效。');
      Object.assign(payload, { documentId: request.documentId });
    }
    if (action === 'plan') {
      Object.assign(images, request.batch.images);
      for (const [hash, data] of Object.entries(images)) {
        const bytes = Buffer.from(data, 'base64');
        if (!data.startsWith('iVBORw0KGgo') || bytes.length > 8 * 1024 * 1024 || bytes.toString('base64') !== data
          || createHash('sha256').update(bytes).digest('hex') !== hash) throw Error('PNG 或摘要无效。');
      }
      const documents = request.batch.documents.map(({ document, attributes, native = {} }) => {
        const { name, canvas, root, scripts } = projectStrategy('eggy').validate(document);
        const nodes = allNodes(root);
        nodes.forEach(stripEditorFields);
        if (nodes.some(n => n.skinBinding || n.assetBindings))
          throw Error('请先解析图片和皮肤。');
        attributeMap(attributes.map(row => ({ nodeId: row.nodeId, attributes: Object.fromEntries(
          Object.entries(row.attributes).map(([k, h]) => [k, Object.hasOwn(images, h) ? 'custom://' + h : ''])) })), nodes);
        for (const [id, fields] of Object.entries(native)) {
          if (!target.nativeSkin) throw Error('请升级 Kit 以支持静态皮肤。');
          const node = nodes.find(n => n.id === id);
          const attrs = attributes.find(row => row.nodeId === id)?.attributes;
          const page = attributes.find(row => row.nodeId === root.id)?.attributes;
          for (const [field, key] of Object.entries(fields)) {
            if (!node || (!Object.hasOwn(attrs ?? {}, key) && !Object.hasOwn(page ?? {}, key)) || node.properties[field] ||
                !(node.className === 'EUIImage' ? field === 'Image' :
                  node.className === 'EUIButton' && ['NormalImage', 'PressImage', 'DisableImage'].includes(field)))
              throw Error(id + ' / ' + key + ' 原生图片字段冲突 ' + field);
          }
        }
        return { name, canvas, tree: root, source: scripts.source, documentId: document.id, attributes, native };
      });
      const bundle = await viewBundle(target, documents);
      if (target.workspaceImages) Object.assign(payload, await collectImages(workspace, store, render,
        new Set(documents.map(doc => doc.documentId)), images));
      const final = bundle.viewBundle?.version === 2 ? bundle.viewBundle.pages : undefined;
      Object.assign(payload, { images, documents: final ? documents.map((doc, i) => ({
        ...doc, source: pageScriptSource(doc.source, final[i].cls, doc.tree, doc.attributes),
      })) : documents }, bundle);
      planned = documents.map(({ documentId, attributes, tree, source }, index) => ({
        id: documentId, attributes, script: bundle.viewBundle
          ? final?.[index].sha256 ?? pageScriptDigest(source, bundle.viewBundle.pages[index].cls, tree, attributes) : undefined,
      }));
      if (request.canvasIds && Object.keys(request.canvasIds).length) {
        for (const [uid, id] of Object.entries(request.canvasIds)) {
          if (!documents.some(doc => doc.documentId === uid) || typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id))
            throw Error('所选画布与预检界面不匹配。');
        }
        Object.assign(payload, { canvasIds: request.canvasIds });
      }
    }
    if (action === 'apply') {
      Object.assign(payload, { planId: request.planId, digest: request.digest });
      if (target.retirementProtocol === 2 && target.workspaceImages) {
        if (retirement?.key !== key || retirement.planId !== request.planId || retirement.digest !== request.digest)
          throw Error('回收计划已过期，请重新预检。');
        Object.assign(payload, { retireIds: retirement.ids });
      }
    }
    if (action === 'verify-save' && target.retirementProtocol === 2 && target.workspaceImages) {
      const { workspaceReferences } = await collectImages(workspace, store, render, new Set(), images);
      Object.assign(payload, { workspaceHashes: Object.keys(images), workspaceReferences });
    }
  }
  if ((request.action === 'image' && request.generated) || (request.action === 'export' && request.attributes !== undefined)) {
    const actual = await eggyTarget(workspace);
    if (actual.skinAttributes !== 1 || actual.projectId !== projectId || actual.mapId !== mapId || actual.pid !== pid)
      throw Error('Kit 不支持节点 Attribute 或目标已切换。');
  }
  if (action === 'image') {
    const { sha256, id, data, replace } = request;
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('图片版本无效。');
    if (id) {
      const asset = (await store.list()).find(item => item.id === id);
      if (!asset?.eggy?.path || asset.eggy.sha256 !== sha256) throw new Error('项目图片缺失或已更新，请刷新。');
      Object.assign(payload, { id, path: asset.eggy.path, sha256, replace });
    } else {
      if (!data || data.length > 14 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
        || createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex') !== sha256) throw new Error('图片数据或版本无效。');
      Object.assign(payload, { data, sha256, replace });
    }
    if (request.generated) {
      if (target.overwrite) throw Error('皮肤必须通过整批预检上传。');
      if (id || replace || !data?.startsWith('iVBORw0KGgo') || Buffer.from(data, 'base64').length > 8 * 1024 * 1024) throw Error('皮肤必须使用独立 PNG 上传。');
      pending.set(key, { sha256 });
    }
  }
  if (action === 'export') {
    const input = structuredClone(request.document);
    const { name, canvas, root, scripts } = projectStrategy('eggy').validate(input);
    if (usesEggyView(scripts.source)) throw Error('请升级 Kit 并使用整批预检交付 CUIView。');
    allNodes(root).forEach(stripEditorFields);
    if (allNodes(root).some(n => n.skinBinding || n.assetBindings)) throw Error('图片扩展属性尚未解析。');
    if (request.attributes !== undefined) {
      attributeMap(request.attributes, allNodes(root));

      Object.assign(payload, { documentId: input.id, attributes: request.attributes });
      pending.set(key, { attributes: request.attributes });
    }
    Object.assign(payload, { name, canvas, tree: root, source: scripts.source });
  }
  if (action === 'plan') {
    try {
      if (target.prepareCanvas === 1) Object.assign(payload, { prepareCanvas: true });
      else await ensureNormalCanvas(target);
    } catch (error) {
      return { taskId, state: 'failed', message: error instanceof Error ? error.message : String(error) };
    }
  }
  try {
    const task: EggyTask = await post(workspace, action, payload);
    if (task.taskId !== taskId || !['running','unknown','success','failed','saveFailed'].includes(task.state))
      throw new Error('Kit 任务回执不匹配。');
    const expected = pending.get(key);
    if (task.plan?.repairs !== undefined) {
      const { repairs, uploads, changes, stats } = task.plan;
      if (!repairs || typeof repairs !== 'object' || Array.isArray(repairs) || !Array.isArray(changes))
        throw Error('Kit 补传计划格式异常。');
      if (!stats || [stats.collected, stats.unique, stats.reused, stats.added, stats.replaced,
        stats.recyclable, stats.writes, stats.unbinds].some(count => !Number.isSafeInteger(count) || count < 0))
        throw Error('Kit 补传计划统计缺失或无效。');
      for (const [hash, item] of Object.entries(repairs)) {
        if (!/^[a-f0-9]{64}$/.test(hash) || !Array.isArray(uploads) || !uploads.includes(hash)
          || (!changes.some(row => row.sha256 === hash) && !(target.workspaceImages && task.plan.resourceOnly?.includes(hash))) || !Array.isArray(item?.missingIds) || !item.missingIds.length
          || item.missingIds.some(id => typeof id !== 'string' || !/^[\w-]+$/.test(id))
          || (request.action === 'plan' && !task.resumeId && !Object.hasOwn(images, hash)))
          throw Error('Kit 补传项与受管图片或上传计划不匹配。');
      }
    }
    if (task.state === 'success' && action === 'verify-save' && task.phase !== 'verified'
      && !(task.phase === 'partial' && task.message && Object.keys(task.warnings ?? {}).length))
      throw Error('缺少地图重开核验结果。');
    if (request.action === 'plan' && task.state === 'success') {
      if (!task.plan?.blocked || !Array.isArray(task.plan.changes)) throw Error('缺少整批预检结果。');
      if (target.retirementProtocol === 2 && target.workspaceImages && task.planId && task.digest) {
        retirement = { key, planId: task.planId, digest: task.digest, ids: retirementIds(task.plan, images) };
      }
      const blocked = task.plan.blocked;
      batches.clear();
      batches.set(batchKey, planned.filter(d => !Object.hasOwn(blocked, d.id)));
    }
    if (task.state === 'success' && ['apply','progress','resume'].includes(action)) {
      if (!task.plan || !task.uris || !task.results || !['waitingSave','saved'].includes(task.phase ?? ''))
        throw Error('缺少覆盖任务读回。');
      const actual = new Map(Object.entries(task.results).map(([id, result]) => [id, attributeMap(result.attributes)]));
      const frozen = batches.get(batchKey);
      if (!actual.size || (frozen && actual.size !== frozen.length)) throw Error('界面读回数量不匹配。');
      for (const doc of frozen ?? []) {
        const rows = doc.attributes.map(row => ({ nodeId: row.nodeId, attributes: Object.fromEntries(
          Object.entries(row.attributes).map(([k, h]) => [k, task.uris![h]])) }));
        if (!isDeepStrictEqual(attributeMap(rows), actual.get(doc.id))) throw Error(doc.id + ' 与原快照不一致。');
      }
      verifyViewScripts([...actual.keys()], task.scripts, frozen);
      for (const sha of task.plan.resourceOnly ?? []) {
        if (!/^[a-f0-9]{64}$/.test(sha) || !/^custom:\/\/[A-Za-z0-9_-]+$/.test(task.uris[sha] ?? ''))
          throw Error('缺少工作区图片的云端地址 ' + sha);
      }
      for (const row of task.plan.changes) {
        const uri = row.sha256 ? task.uris[row.sha256] : undefined;
        if (!actual.has(row.documentId) || (row.sha256 && !uri) || actual.get(row.documentId)?.get(row.nodeId)?.[row.key] !== uri)
          throw Error(`${row.documentId} / ${row.nodeId} / ${row.key} 读回不一致。`);
      }
      batches.delete(batchKey);
    }
    if (task.state === 'failed') {
      pending.delete(key);
      batches.delete(batchKey);
    }
    if (expected && task.state === 'success') {
      if (expected.attributes) {
        if (!isDeepStrictEqual(attributeMap(expected.attributes), attributeMap(task.attributes!)))
          throw Error('Kit 节点 Attribute 读回不一致，请核对原任务。');
      } else {
        const receipt = task.receipt;
        if (!receipt || receipt.sha256 !== expected.sha256 || receipt.assetType !== 'Image' || !/^custom:\/\/[A-Za-z0-9_-]+$/.test(receipt.uri))
          throw Error('皮肤图片回执不匹配。');
        if (runtime) {
          const dir = receiptFolder(runtime, target);
          await mkdir(dir, { recursive: true });
          const temp = join(dir, taskId + '.tmp');
          await writeFile(temp, JSON.stringify({ projectId, taskId, receipt }));
          await rename(temp, join(dir, receipt.sha256 + '.json'));
        }
      }
    }
    if (task.state === 'success') pending.delete(key);
    return task;
  } catch (error) {
    if (error instanceof MissingTask) {
      batches.delete(batchKey);
      return { taskId, state: 'failed', message: error.message };
    }
    if (error instanceof Rejected && (action === 'image' || action === 'export')) pending.delete(key);
    return { taskId, state: error instanceof Rejected && ['image','export','plan','apply'].includes(action) ? 'failed' : 'unknown',
      message: error instanceof Error ? error.message : String(error) };
  }
}
