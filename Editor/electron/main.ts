import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell } from 'electron';
import { join, dirname, basename, relative, isAbsolute } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { mkdir, stat, writeFile, rename } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { miniTree } from './mini/nodes';
import { miniLayerKey } from './mini/layer';
import { deliverMini } from './mini/delivery';
import { makePresentation } from './mini/presentation';
import { allNodes, findNode, type UIDocument, type UINode } from '../src/shared/uiDocument';
import { verifyMiniView } from './runtime/mini';
import { repairMiniScripts } from './documents';
import { migrateMini } from '../src/editor/miniMigration';
import { createProject, describeError, openProject, RecentProjects } from './projects';
import type { Project, Result, RecentProjectView } from '../src/shared/project';
import { caseFile, readDocument, writeDocument, safeFileName, listDocumentAssets, openDocumentAsset, moveDocumentAsset, deleteDocumentAsset, listTemplateFolders, templateFolderPath, documentAssetDirectory, documentBundlePath, saveDocumentBundle, checkPermanentDocument } from './documents';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';
import { getCapabilities } from '../src/editor/automationCapabilities';
import { encodeScreenshot, previewSize } from './screenshot';
import { PlayManager } from './play';
import { RuntimeManager } from './runtime/manager';
import { RuntimeError } from './runtime/platform';
import { ToolkitClient } from './toolkit';
import { AutomationReader } from './automation-reader';
import { getNode, nodeTree, findNodes, integer } from '../src/shared/automation';
import { documentLocation } from '../src/shared/documents';
import { startBridge } from './automation-bridge';
import { executeCode, getCodeAdapter } from './code-executor';
import { adaptedDocument } from '../src/editor/eggyAdapt';
import { interfacePath, openInterface, saveInterface, fileVersion } from './automation-files';
import { createCodexMcpSettingsStore } from './codex-mcp-settings.cjs';
import { createCursorMcpSettingsStore } from './cursor-mcp-settings.cjs';
import { preflightEggy } from './runtime/eggy';
import { imageKeys } from './image-keys';
import { skinLibrary, prepareSkinSave } from './skins';
import { changeStyle, readStyles } from './project-styles';
import { checkReferences, type SkinRender } from '../src/shared/skinBinding';
import { references } from '../src/shared/skinBinding';
import { skinFrame } from '../src/editor/skinBake';
import { eggySend, eggyTarget } from './eggy-export';
import stud from '../src/assets/images/StudTile.png';
import { ImageAssetStore, permanentImageRoot } from './image-assets';
import { watchAssetDirectory } from './asset-watcher';
import { discoverProjectTypes, projectTypesRoot } from './project-types';
import { syncAgentWorkspace } from './agent-workspace';
import { ensureWorkspaceLauncher } from './workspace-launcher';
import { listTemplateStyles, previewTemplateStyle, styleDirectory, templateStylesDirectory } from './template-styles';
import { resolveImageAssets, type ImageAsset, type BakePreviewConfig, type ImageAssetUpdate, type ImageLibrary } from '../src/shared/imageAssets';

const runtime = process.env.UI_EDITOR_USER_DATA
  ? process.env.UI_EDITOR_USER_DATA
  : join(app.isPackaged ? dirname(dirname(process.execPath)) : join(__dirname, '..', '..', 'ToolRuntime'), 'Runtime');
const permanentImages = permanentImageRoot(app.isPackaged, app.getAppPath(), process.execPath, process.env.UI_EDITOR_USER_DATA);
for (const name of ['userData', 'sessionData', 'logs', 'crashDumps'] as const) {
  const directory = join(runtime, name);
  mkdirSync(directory, { recursive: true });
  app.setPath(name, directory);
}

const startupWorkspace = process.env.UI_EDITOR_OPEN_WORKSPACE;
const background = process.env.UI_EDITOR_BACKGROUND === '1';
const mcpLaunch = process.env.UI_EDITOR_MCP_LAUNCH === '1';
const startMinimized = process.env.UI_EDITOR_MINIMIZED === '1';
delete process.env.UI_EDITOR_OPEN_WORKSPACE;
delete process.env.UI_EDITOR_MCP_LAUNCH;
delete process.env.UI_EDITOR_MINIMIZED;
if (!app.requestSingleInstanceLock({ workspacePath: startupWorkspace ?? null, mcpLaunch })) {
  app.quit();
} else {
  void app.whenReady().then(async () => {
    const toolkit = new ToolkitClient();
    toolkit.startConnection();
    app.once('will-quit', () => toolkit.stopConnection());
    Menu.setApplicationMenu(null);
    const window = new BrowserWindow({
      width: 1200, height: 800, minWidth: 900, minHeight: 600,
      title: 'UI 编辑器', backgroundColor: '#f7f8fa', show: false,
      skipTaskbar: background, focusable: !background,
      icon: join(__dirname, '../dist/app-icon.png'),
      webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: !background && !startMinimized },
    });
    app.on('second-instance', (_event, _argv, _cwd, data) => {
      if ((data as { mcpLaunch?: boolean } | null)?.mcpLaunch) return;
      if (!background) {
        if (window.isMinimized()) window.restore();
        window.show();
        window.focus();
      }
      const path = (data as { workspacePath?: unknown } | null)?.workspacePath;
      if (typeof path !== 'string') return;
      void (async () => {
        if (dirty || busy) throw new Error('请先保存当前界面并完成当前操作，再运行工作区 Run.bat。');
        busy = true;
        try { window.webContents.send('project:activated', await remember(await openProject(path))); }
        finally { busy = false; }
      })().catch(error => dialog.showMessageBox(window, { type: 'error', title: '无法打开工作区', message: describeError(error) }));
    });
    if (!background) window.once('ready-to-show', () => { if (startMinimized) window.minimize(); else window.show(); });
    const source = !app.isPackaged && process.env.UI_EDITOR_DEV_URL
      ? process.env.UI_EDITOR_DEV_URL : pathToFileURL(join(__dirname, '../dist/index.html')).href;
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event) => event.preventDefault());
    const recent = new RecentProjects(runtime);
    const typesRoot = projectTypesRoot(app.isPackaged, app.getAppPath(), process.execPath);
    const types = discoverProjectTypes(typesRoot);
    const stylesRoot = (mode: 'mini' | 'eggy' | 'roblox') => templateStylesDirectory(app.isPackaged, app.getAppPath(), process.execPath, mode);
    function styleMode(value: unknown) {
      if (value === undefined || value === 'roblox') return 'roblox';
      if (value === 'eggy' || value === 'mini') return value;
      throw new Error('不支持此风格库类型。');
    }
    let activeProject: Project | null = null;
    let hubReady = false;
    let assetWatchers: (() => void)[] = [];
    function stopAssetWatchers() { assetWatchers.forEach(stop => stop()); assetWatchers = []; }
    window.on('closed', stopAssetWatchers);
    const reader = new AutomationReader(runtime, recent, () => automationReady ? activeProject : null, permanentImages);
    type BakeFrame = { document: UIDocument; assets: ImageAsset[]; bake: BakePreviewConfig };
    type SkinBatch = { preview?: BrowserWindow; next?: (frame: BakeFrame | null) => void };
    const previews = new Map<Electron.WebContents, { document: UIDocument; assets: ImageAsset[]; bake?: BakePreviewConfig; batch?: SkinBatch; ready(): void; fail?(error: Error): void }>();
    function closeBatch(batch: SkinBatch) {
      batch.next?.(null);
      if (batch.preview && !batch.preview.isDestroyed()) batch.preview.destroy();
    }
    async function savedScreenshot(document: UIDocument, target: object, assets: ImageAsset[], format: unknown) {
      const preview = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, show: false, skipTaskbar: true, focusable: false,
        webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      preview.webContents.on('will-navigate', event => event.preventDefault());
      const url = new URL(source); url.searchParams.set('uiePreview', '1');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const ready = new Promise<void>((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('模板截图渲染超时。')), 10000);
          previews.set(preview.webContents, { document, assets, ready: resolve });
        });
        // Attach the readiness wait before navigation so a load failure cannot leave a rejected promise unhandled.
        await Promise.all([preview.loadURL(url.href), ready]);
        const captured = await preview.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 720 }, { stayHidden: true, stayAwake: true });
        const image = captured.resize({ width: 1280, height: 720, quality: 'best' });
        const { data, mimeType, bytes } = encodeScreenshot(image, format);
        return { data, metadata: { ...image.getSize(), mimeType, bytes, zoom: 1, target, view: 'saved-design' } };
      } finally { if (timer) clearTimeout(timer); previews.delete(preview.webContents); preview.destroy(); }
    }
    async function bakeScreenshot(document: UIDocument, bake: BakePreviewConfig, snapshotAssets?: ImageAsset[], batch?: SkinBatch): Promise<Buffer> {
      const assets = snapshotAssets ?? await imageStore().list();
      const preview = batch?.preview ?? new BrowserWindow({ width: bake.width, height: bake.height, useContentSize: true, transparent: true, backgroundColor: '#00000000', show: false, skipTaskbar: true, focusable: false,
        webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      if (!batch?.preview) {
        preview.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
        preview.webContents.on('will-navigate', event => event.preventDefault());
        if (batch) batch.preview = preview;
      }
      const contents = preview.webContents;
      const failed = () => previews.get(contents)?.fail?.(new Error('图片烘焙窗口已关闭。'));
      contents.once('render-process-gone', failed);
      preview.once('closed', failed);
      const url = new URL(source); url.searchParams.set('uiePreview', '1');
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const ready = new Promise<void>((resolve, reject) => {
          timer = setTimeout(() => reject(new Error('图片烘焙渲染超时。')), 15000);
          previews.set(contents, { document, assets, bake, batch, ready: resolve, fail: reject });
        });
        if (batch?.next) {
          preview.setContentSize(bake.width, bake.height);
          batch.next({ document, assets, bake });
          batch.next = undefined;
          await ready;
        } else await Promise.all([preview.loadURL(url.href), ready]);
        const captured = await preview.webContents.capturePage({ x: 0, y: 0, width: bake.width, height: bake.height });
        const size = captured.getSize();
        return (size.width === bake.width && size.height === bake.height ? captured : captured.resize({ width: bake.width, height: bake.height, quality: 'best' })).toPNG();
      } finally {
        if (timer) clearTimeout(timer);
        contents.off('render-process-gone', failed);
        preview.off('closed', failed);
        previews.delete(contents);
        if (!batch && !preview.isDestroyed()) preview.destroy();
      }
    }
    let documentPath: string | null = null;
    let templateVersion: { path: string; version: string } | null = null;
    function checkProjectFormat(document: UIDocument) {
      if ((requireProject().manifest.mode === 'eggy') !== (document.format === 'eggy-ui')) throw new Error('界面与当前工程类型不匹配。');
    }
    function bindFile(file: { path: string; version?: string; document?: UIDocument }) {
      if (file.document) checkProjectFormat(file.document);
      documentPath = file.path;
      templateVersion = file.version ? { path: file.path, version: file.version } : null;
    }
    function skinWorkspace() {
      const project = requireProject();
      if (project.manifest.mode === 'roblox') throw Error('当前工程不支持皮肤。');
      return project.path;
    }
    async function currentLibrary(drafts?: UIDocument['skinDrafts']) {
      const workspace = skinWorkspace();
      const boundFile = documentPath ? relative(workspace, documentPath) : undefined;
      const library = await skinLibrary(workspace, drafts, true, undefined, requireProject().manifest.mode === 'mini' ? 'mini' : 'eggy');
      return { ...library, boundFile };
    }
    function hasSkins(document: UIDocument) {
      return (document.skinDrafts?.length || document.root.imageResources?.some(r=>r.kind==='skin') || allNodes(document.root).some(node => node.skinBinding));
    }
    async function checkSources(document: UIDocument) {
      if (hasSkins(document)) checkReferences(document.root, (await skinLibrary(skinWorkspace())).entries.map(e => e.skin));
    }
    async function prepareSources(document: UIDocument) {
      const bound = allNodes(document.root).filter(node => node.assetBindings);
      const skins = hasSkins(document);
      const originals = document.root.imageResources?.filter(item=>item.kind==='image') ?? [];
      if (!skins && !bound.length && !originals.length) return { document, commitSkins: undefined };
      const assets = await imageStore().list();
      for (const item of originals) {
        if (!assets.some(asset=>asset.id===item.assetId && (document.format!=='eggy-ui'||asset.eggy)))
          throw Error(item.key+' 缺少原图 '+item.assetId+'，请先重新绑定。');
      }
      for (const node of bound) for (const item of node.assetBindings!) {
        if (!assets.some(asset => asset.id === item.assetId && asset.eggy))
          throw Error(node.name + ' / ' + item.key + ' 缺少原图 ' + item.assetId + '，请先重新绑定。');
      }
      return skins ? prepareSkinSave(skinWorkspace(), document, assets) : { document, commitSkins: undefined };
    }
    async function saveBoundFile(path: string, source: UIDocument) {
      const project = requireProject(), location = documentLocation(project.path, path);
      const permanent = relative(documentAssetDirectory(runtime, 'permanent'), path);
      if (!isAbsolute(permanent) && !/^\.\.(?:[\\/]|$)/.test(permanent)) checkPermanentDocument(source);
      const { document, commitSkins } = await prepareSources(source);
      const result = location?.library === 'templates' && path === documentPath
        ? await saveInterface(project.path, location.relativePath, document, false, 'templates', templateVersion?.path === path ? templateVersion.version : undefined, commitSkins, project.manifest.mode)
        : path === documentPath ? await saveDocumentBundle(path, document, commitSkins, project.manifest.mode) : { path, document: await writeDocument(path, document, commitSkins, project.manifest.mode) };
      bindFile({ path: result.path, version: location?.library === 'templates' ? await fileVersion(result.path) : undefined });
      return result;
    }

    let dirty = false;
    let allowClose = false;
    const trusted = (event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent) => event.sender === window.webContents && event.senderFrame === window.webContents.mainFrame && event.senderFrame.url === source;
    const nativeDirectory = join(__dirname, app.isPackaged ? '../../native-bin' : '../native-bin');
    const discoveryPath = join(runtime, 'ui-editor-automation.json');
    const launchPath = `${discoveryPath}.launch.json`, launchTemporary = `${launchPath}.${randomUUID()}.tmp`;
    await writeFile(launchTemporary, JSON.stringify({
      version: 1, executablePath: process.execPath,
      ...(app.isPackaged ? {} : { applicationPath: app.getAppPath() }),
      ...(process.env.UI_EDITOR_USER_DATA ? { userDataPath: process.env.UI_EDITOR_USER_DATA } : {}),
    }), { flag: 'wx' });
    await rename(launchTemporary, launchPath);
    const mcpSettings = createCodexMcpSettingsStore({ serverPath: app.isPackaged ? join(process.resourcesPath, 'mcp-dist/server.mjs') : join(__dirname, '../mcp-dist/server.mjs'), discoveryPath });
    const cursorMcpSettings = createCursorMcpSettingsStore({ serverPath: app.isPackaged ? join(process.resourcesPath, 'mcp-dist/server.mjs') : join(__dirname, '../mcp-dist/server.mjs'), discoveryPath });
    let automationReady = false;
    const pending = new Map<string, { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
    const consoleLogs: { cursor: number; level: string; message: string }[] = []; let consoleCursor = 0;
    window.webContents.on('console-message', (_event, level, message) => {
      consoleLogs.push({ cursor: ++consoleCursor, level: String(level), message: message.slice(0, 4096) });
      if (consoleLogs.length > 500) consoleLogs.shift();
      if (message.startsWith('[Roblox Import]')) console.error(message);
    });
    function cancelAutomation() { automationReady = false; for (const item of pending.values()) { clearTimeout(item.timer); item.reject(new Error('编辑会话已关闭。')); } pending.clear(); }
    ipcMain.on('automation:ready', (event, ready) => { if (trusted(event)) { if (!ready) cancelAutomation(); else automationReady = true; } });
    ipcMain.handle('automation:reply', (event, reply) => {
      const instance = play.sender(event);
      if (instance) return play.reply(instance, reply);
      if (!trusted(event)) throw new Error('无效来源。');
      const item = pending.get(reply?.requestId); if (!item) return;
      clearTimeout(item.timer); pending.delete(reply.requestId);
      if (reply.ok) item.resolve(reply.value); else item.reject(new Error(reply.error));
    });
    function sendAutomation(request: { name: string; arguments: Record<string, unknown> }): Promise<unknown> {
      const requestId = randomUUID();
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(requestId); reject(request.name === 'uie.project.open' ? intervention('工程切换超时') : new Error('编辑器操作超时。')); }, request.name === 'uie.document.export' ? 140000 : 12000);
        pending.set(requestId, { resolve, reject, timer }); window.webContents.send('automation:request', { ...request, requestId });
      });
    }
    const intervention = (reason = '当前有未保存修改、运行会话或未完成操作') => new Error(`当前工作区：${activeProject?.path ?? 'Hub'}。${reason}，无法安全关闭当前工程会话，需要人工介入：请保存并关闭当前 UI 编辑器后重试。`);
    async function waitForEditor(ready: () => boolean) {
      const deadline = Date.now() + 10000;
      while (!ready()) {
        if (window.isDestroyed() || Date.now() >= deadline) throw intervention('等待编辑器就绪超时或窗口已关闭');
        await delay(50);
      }
    }
    const runtimeDirectory = join(__dirname, app.isPackaged ? '../../native-bin' : '../native-bin');
    const play = new PlayManager(source, runtimeDirectory, async (options, draft) => {
      const { project, document: saved, relativePath, version } = draft ?? await reader.playSource(options);
      const { mode, id } = project.manifest;
      const assets = await new ImageAssetStore(runtime, project.path, permanentImages, mode === 'eggy' ? { project: id, stud } : undefined).list(true);
      const document = adaptedDocument(resolveImageAssets(projectStrategy(mode).validate(saved), assets));
      const skins = mode !== 'roblox' ? await renderBindings(document, assets, project.path, mode) : [];
      const library = options.library === 'templates' ? 'templates' : 'project';
      return { project, document, assets, skins, relativePath, version, library };
    });
    window.once('closed', () => play.close());
    const dispatch = async (request: import('../src/shared/automation').AutomationRequest & { playOwner?: string }): Promise<any> => {
      if (request.name === 'uie.execute') return play.execute(request.playOwner, request.arguments.source, dispatch);
      if (request.name === 'script.snapshot' && !automationReady) return { state: 'hub', document: null };
      if (request.name === 'script.skins') return requireProject().manifest.mode === 'roblox'
        ? skinLibrary(requireProject().path, [], true, undefined, 'roblox') : currentLibrary(request.arguments.drafts as any);
      if (request.name === 'script.assets') return imageStore().list();
      const a = request.arguments;
      if (request.name==='script.sourceSkins') {
        const project=await reader.project(a.projectId,a.projectPath);
        const mode=project.manifest.mode;
        const library=await skinLibrary(project.path,[],!a.preview,undefined,mode);
        const assets=await new ImageAssetStore(runtime,project.path,permanentImages,mode==='eggy'?{project:project.manifest.id,stud}:undefined).list(true);
        if(!a.preview) return {library,assets};
        const skin=library.entries.find(e=>e.skin.id===a.skinId)?.skin;
        if(!skin) throw Error('程序图片不存在。');
        const previews=[];
        for(const image of skin.images) {
          if(a.imageId!==undefined && image.id!==a.imageId) continue;
          const width=Number(a.width??skin.size.width),height=Number(a.height??skin.size.height);
          const png=await renderSkin(project.path,image.root,width,height,assets,undefined,true);
          previews.push({imageId:image.id,name:image.name,width,height,png});
        }
        if(!previews.length) throw Error('没有对应的命名图片。');
        return {previews};
      }
      if (request.name === 'script.styles'||request.name==='script.capabilities') {
        const project = a.projectId ? await reader.project(a.projectId,a.projectPath) : requireProject();
        const strategy = projectStrategy(project.manifest.mode);
        if (request.name==='script.capabilities') return getCapabilities(strategy,{...a,detail:a.detail??(a.className?'full':'summary')});
        const items = await readStyles(project.path,strategy);
        if (a.op === 'list') return items.map(({name,node})=>({name,nodeName:node.name,className:node.className}));
        const item = items.find(s=>s.name===a.name);
        if (!item) throw Error('找不到样式。');
        if (a.op === 'get') return item.node;
        const document = strategy.createDocument();
        document.root.children = [item.node];
        const assets = await new ImageAssetStore(runtime,project.path,permanentImages,{project:project.manifest.id,stud}).list();
        if (hasSkins(document)) document.skinDrafts = (await skinLibrary(project.path)).entries;
        return savedScreenshot(resolveImageAssets(document,assets),{style:item.name},assets,undefined);
      }
      if (request.name === 'uie.play.execute') return play.execute(request.playOwner, a.source);
      if (request.name === 'uie.project.open') {
        if (typeof a.path !== 'string' || !isAbsolute(a.path)) throw new Error('path 必须是 UIEditorWorkspace 的绝对路径。');
        const project = await openProject(a.path);
        await waitForEditor(() => hubReady && (automationReady || !busy));
        const same = automationReady && activeProject?.path.toLowerCase() === project.path.toLowerCase();
        if (!same) {
          if (busy || dirty || runtimeManager.active || (activeProject && !automationReady && window.webContents.isCrashed())) throw intervention();
          let opened: Project;
          if (automationReady) opened = await sendAutomation({ name: 'uie.project.open', arguments: { path: project.path } }) as Project;
          else {
            busy = true;
            try { opened = await remember(project, false); }
            finally { busy = false; }
          }
          cancelAutomation();
          window.webContents.send('project:activated', opened);
          await waitForEditor(() => automationReady && activeProject?.path === project.path);
        }
        const state = await sendAutomation({ name: 'uie.editor.get_state', arguments: {} });
        if (!background) {
          window.webContents.setBackgroundThrottling(false);
          if (a.minimized !== false) window.minimize();
          else { if (window.isMinimized()) window.restore(); window.show(); window.focus(); }
        }
        return { ...(state as object), workspacePath: project.path, agentWorkspacePath: project.path, reused: same, minimized: window.isMinimized() };
      }
      if (request.name === 'uie.project.list') return reader.listProjects();
      if (request.name === 'uie.document.list' && (a.projectId !== undefined || a.library === 'permanent' || !automationReady)) return reader.listDocuments(a);
      if (a.target !== undefined && !['uie.document.open', 'uie.document.delete'].includes(request.name)) {
        const saved = await reader.read(a.target);
        switch (request.name) {
          case 'uie.nodes.get': return { target: saved.target, ...(a.format === 'tree' ? nodeTree(saved.document, a) : { node: getNode(saved.document, a) }) };
          case 'uie.nodes.find': return { target: saved.target, ...findNodes(saved.document, a) };
          case 'uie.scripts.get': return { target: saved.target, scripts: a.kind === undefined ? saved.document.scripts : { [String(a.kind)]: saved.document.scripts[a.kind as 'source' | 'integration'] } };
          case 'uie.debug.screenshot': {
            if (!saved.target.projectId || (saved.document.format !== 'eggy-ui' && !hasSkins(saved.document)))
              return savedScreenshot(saved.document, saved.target, saved.assets, a.imageFormat);
            const project = await reader.project(saved.target.projectId);
            const assets = project.manifest.mode === 'mini' ? saved.assets : await new ImageAssetStore(runtime, project.path, permanentImages, { project: project.manifest.id, stud }).list();
            const document = resolveImageAssets(saved.document, assets);
            if (hasSkins(document)) {
              const used = new Set(references(document,null).map(row => row.binding.skinId));
              const entries = (await skinLibrary(project.path)).entries.filter(entry => used.has(entry.skin.id));
              checkReferences(document.root, entries.map(entry => entry.skin));
              for (const { skin } of entries) for (const image of skin.images)
                skinFrame(image.root, skin.size.width, skin.size.height, assets);
              // Only the isolated screenshot receives these sources. Never use the active project's drafts.
              document.skinDrafts = entries;
            }
            return savedScreenshot(document, saved.target, assets, a.imageFormat);
          }
        }
      }
      if (['uie.assets.search', 'uie.assets.get'].includes(request.name) && (a.projectId !== undefined || (a.library === 'permanent' && activeProject?.manifest.mode !== 'eggy'))) {
        const { assets, projectId } = await reader.images(a);
        if (request.name === 'uie.assets.get') {
          const asset = assets.find(asset => asset.id === a.id);
          if (!asset) throw new Error('图片资产不存在。');
          return { projectId, asset: { ...asset, permission: 'unverified' } };
        }
        const query = String(a.query ?? '').toLowerCase();
        const matches = assets.filter(asset => `${asset.name} ${asset.tags}`.toLowerCase().includes(query));
        const offset = integer(a.offset, 0, 0, 10000), limit = integer(a.limit, 50, 1, 200);
        return { projectId, assets: matches.slice(offset, offset + limit).map(({ previewImage, ...asset }) => ({...asset,path:[asset.folder,previewImage.name].filter(Boolean).join('/')})), total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null };
      }
      if (!automationReady || window.isDestroyed()) {
        if (request.name === 'uie.editor.get_state') return { connected: true, state: 'hub', projectId: null, projectName: null, documentId: null, workspacePath: null, agentWorkspacePath: null, nodeCount: 0, ...(a.detail === 'full' ? { document: null } : {}) };
        if (request.name === 'uie.debug.get_diagnostics') return { connected: true, state: 'hub', console: consoleLogs, consoleCursor };
        throw new Error('请先打开工程，当前没有编辑会话。');
      }
      const screenshot = request.name === 'uie.debug.screenshot';
      const throttling = window.webContents.getBackgroundThrottling();
      let value: unknown;
      try {
        // Resume animation frames before the renderer waits for screenshot preparation.
        if (screenshot) window.webContents.setBackgroundThrottling(false);
        value = await sendAutomation(request);
      } finally {
        if (screenshot && !window.isDestroyed() && !window.webContents.isDestroyed()) window.webContents.setBackgroundThrottling(throttling);
      }
      if (request.name === 'uie.editor.get_state') {
        const workspacePath = activeProject!.path, agentWorkspacePath = workspacePath;
        const gameDesignPath = join(agentWorkspacePath, 'styles', 'Game-DESIGN.md');
        const gameDesignExists = await stat(gameDesignPath).then(info => info.isFile(), (error: NodeJS.ErrnoException) => { if (error.code === 'ENOENT') return false; throw error; });
        return { ...(value as object), workspacePath, agentWorkspacePath, gameDesignPath, gameDesignExists };
      }
      const cursor = typeof request.arguments.consoleCursor === 'number' ? request.arguments.consoleCursor : 0;
      if (request.name === 'uie.runtime.batch') {
        const batch = value as { diagnostics: object };
        return { ...batch, diagnostics: { ...batch.diagnostics, console: consoleLogs, consoleCursor } };
      }
      return request.name === 'uie.debug.get_diagnostics' ? { ...(value as object), console: consoleLogs.filter(log => log.cursor > cursor), consoleCursor, consoleTruncated: cursor < (consoleLogs[0]?.cursor ?? consoleCursor + 1) - 1 } : value;
    };
    const bridge = await startBridge(discoveryPath, dispatch, () => automationReady ? activeProject?.manifest.mode ?? null : null);
    window.on('closed', () => { cancelAutomation(); bridge.close(); });
    let recoveryWorkspace: string | undefined;
    window.webContents.on('render-process-gone', async (_event, details) => {
      cancelAutomation();
      if (background || window.isDestroyed() || details.reason === 'clean-exit') return;
      const { response } = await dialog.showMessageBox(window, {
        type: 'error', message: '编辑器界面进程已退出',
        detail: `未保存的修改可能已丢失。重新加载只会读取已保存内容。\n原因：${details.reason}（${details.exitCode}）`,
        buttons: ['重新加载', '关闭窗口'], cancelId: 1,
      });
      if (window.isDestroyed() || !window.webContents.isCrashed()) return;
      if (response === 1) { window.destroy(); return; }
      recoveryWorkspace = activeProject?.path;
      dirty = false;
      window.reload();
    });
    ipcMain.handle('automation:invoke', async (event, input) => {
      const instance = play.sender(event);
      if (instance && input.operation === 'play:load') {
        const { project, document, assets } = instance.snapshot;
        return { name: instance.name, mode: project.manifest.mode, projectId: project.manifest.id, document, assets,
          miniImages: project.manifest.mode === 'mini' ? instance.snapshot.skins : undefined };
      }
      if (instance && input.operation === 'play:ready') return instance.pending?.id === 'ready' && instance.pending.finish();
      const preview = previews.get(event.sender);
      if (preview && event.senderFrame === event.sender.mainFrame && new URL(event.senderFrame.url).searchParams.get('uiePreview') === '1') {
        if (input?.operation === 'preview:document') return preview.document;
        if (input?.operation === 'preview:assets') return preview.assets;
        if (input?.operation === 'preview:config') return preview.bake ?? null;
        if (input?.operation === 'preview:ready') {
          if (preview.bake && input.argument !== preview.bake.nodeId) throw Error('图片烘焙任务已过期。');
          // The renderer waits here while the main process captures this frame.
          const batch = preview.batch;
          const next = batch ? new Promise<BakeFrame | null>(resolve => { batch.next = resolve; }) : null;
          preview.ready();
          return next;
        }
        if (input?.operation === 'preview:error') { preview.fail?.(new Error(String(input.argument))); return null; }
        throw new Error('截图窗口只允许读取预览。');
      }
      if (!trusted(event)) throw new Error('无效来源。');
      const argument = input?.argument;
      switch (input?.operation) {
        case 'project:open': {
          if (!automationReady || busy || dirty || runtimeManager.active || typeof argument?.requestId !== 'string' || !pending.has(argument.requestId)) throw intervention();
          busy = true;
          try { return await remember(await openProject(argument.path), false, argument.requestId); }
          finally { busy = false; }
        }
        case 'settings:get': return mcpSettings.getStatus();
        case 'settings:set': return mcpSettings.setEnabled(argument);
        case 'settings:cursor:get': return cursorMcpSettings.getStatus();
        case 'settings:cursor:set': return cursorMcpSettings.setEnabled(argument);
        case 'styles:list':
        case 'styles:save':
        case 'styles:remove': {
          const project = activeProject;
          if (!project || project.manifest.id !== argument.projectId) throw Error('当前工程已变化。');
          const strategy = projectStrategy(project.manifest.mode);
          if (input.operation === 'styles:list') return readStyles(project.path, strategy);
          if (runtimeManager.active) throw Error('请先停止运行。');
          if (input.operation === 'styles:remove') return changeStyle(project.path, strategy, argument.name, undefined, argument.previous);
          if (!argument.node) throw Error('请选择样式节点。');
          if (strategy.mode !== 'roblox') checkReferences(argument.node, (await skinLibrary(project.path)).entries.map(e => e.skin));
          return changeStyle(project.path, strategy, argument.name, argument.node, argument.previous);
        }
        case 'skins:preview': {
          const workspace = skinWorkspace();
          const { entries } = await skinLibrary(workspace, argument.drafts);
          const skin = entries.find(entry => entry.skin.id === argument.skinId)?.skin;
          if (!skin) throw Error('皮肤 ID 不存在。');
          const images = skin.images.filter(image => argument.imageId === undefined || argument.imageId === image.id);
          if (!images.length) throw Error('没有对应的命名图片。');
          const width = Number(argument.width ?? skin.size.width), height = Number(argument.height ?? skin.size.height);
          const assets = await imageStore().list();
          const batch: SkinBatch = {}, previews = [];
          try {
            for (const image of images) {
              try {
                const png = await renderSkin(workspace, image.root, width, height, assets, batch);
                previews.push({ imageId: image.id, name: image.name, width, height, png: png.split(',')[1] });
              } catch (error) { throw Error(image.name + '：' + describeError(error)); }
            }
            return { skinId: skin.id, previews };
          } finally { closeBatch(batch); }
        }
        case 'code': {
          if (!activeProject || !automationReady) throw new Error('请先打开工程。');
          const adapter = getCodeAdapter(activeProject.manifest.mode);
          const assets = await imageStore().list();
          const library = adapter.strategy.mode !== 'roblox' ? await currentLibrary(argument.document.skinDrafts) : undefined;
          return executeCode(adapter, nativeDirectory, argument.document, argument.language, argument.source, assets, library).catch(error => ({ error: error.message, stage: error.stage ?? 'execution', logs: error.logs ?? [] }));
        }
        case 'assets:copy': {
          if (!automationReady || activeProject?.manifest.mode !== 'eggy') throw Error('请先打开目标蛋仔工程。');
          const target = activeProject;
          const source = await reader.project(argument.sourceProjectId, argument.sourceProjectPath);
          if (source.manifest.mode !== 'roblox') throw Error('源工程必须是 Roblox 工程。');
          const assets = await new ImageAssetStore(runtime, source.path, permanentImages).list(true);
          const asset = assets.find(item => item.id === argument.sourceAssetId);
          if (!asset) throw Error('源图片资产不存在，请核对工程和原图。');
          if (!automationReady || activeProject !== target) throw Error('目标工程已切换。');
          return imageStore().copyToProject(asset);
        }
        case 'assets:import': {
          if (!activeProject || !automationReady) throw new Error('请先打开工程。');
          return imageStore().importFile(argument?.library, argument?.filePath);
        }
        case 'file:open': {
          if (!activeProject || !automationReady) throw new Error('请先打开工程。');
          let library: 'project' | 'templates' = 'project', path = argument.relativePath;
          if (argument.target !== undefined) {
            if (argument.relativePath !== undefined) throw new Error('target 与 relativePath 不能同时提供。');
            const target = argument.target;
            if (target.library === 'permanent' || (target.projectId !== undefined && target.projectId.toLowerCase() !== activeProject.manifest.id.toLowerCase())) throw new Error('只允许打开当前工程的项目 UI 或模板。');
            const saved = await reader.read(target);
            library = saved.target.library as 'project' | 'templates'; path = saved.relativePath;
          }
          if (library === 'templates' && !['edit', 'copy'].includes(argument.mode)) throw new Error('打开模板必须明确 mode=edit 或 copy；修改原件须经用户提出或同意。');
          const result = await openInterface(activeProject.path, path, library, activeProject.manifest.mode);
          if (library === 'templates' && argument.mode === 'copy') await checkSources(result.document);
          checkProjectFormat(result.document);
          if (argument.target && result.document.id.toLowerCase() !== argument.target.documentId.toLowerCase()) throw new Error('界面身份已变化，请重新查询。');
          if (!argument.scriptRead && argument.mode!=='copy') play.checkBinding(activeProject.manifest.id,result.document.id,true);
          if (argument.mode === 'copy') { documentPath = null; templateVersion = null; return { document: result.document, path: null }; }
          bindFile(result); return result;
        }
        case 'file:rename': {
          const project = requireProject();
          if (!automationReady || runtimeManager.active || argument.target.library === 'permanent' ||
            (argument.target.projectId && argument.target.projectId !== project.manifest.id)) throw Error('仅可在编辑态重命名当前工程存档。');
          const saved = await reader.read(argument.target);
          play.checkBinding(project.manifest.id,saved.document.id);
          const path = await interfacePath(project.path, saved.relativePath, saved.target.library as 'project'|'templates');
          const current = documentPath === path;
          if (current && dirty) throw Error('当前界面未保存。');
          const result = await saveDocumentBundle(path, {...saved.document, name:argument.name},undefined,project.manifest.mode);
          if (current) bindFile({...result,version:await fileVersion(result.path)});
          return {...result,current,target:saved.target};
        }
        case 'file:delete': {
          if (!activeProject || !automationReady || runtimeManager.active) throw new Error('请打开工程并停止运行后删除界面。');
          const target = argument.target;
          if (target?.projectId !== undefined && target.projectId.toLowerCase() !== activeProject.manifest.id.toLowerCase()) throw new Error('只允许删除当前工程或永久库的界面。');
          const saved = await reader.read(target);
          if (saved.target.library==='project') play.checkBinding(activeProject.manifest.id,saved.document.id);
          const library = saved.target.library;
          const root = library === 'permanent' ? runtime : activeProject.path;
          const path = join(documentAssetDirectory(root, library), saved.relativePath);
          const current = documentPath === path;
          if (current && dirty && argument.discardChanges !== true) throw new Error('当前界面未保存，请先保存或明确 discardChanges。');
          await deleteDocumentAsset(root, path, library);
          if (current) { documentPath = null; templateVersion = null; dirty = false; }
          return { deleted: true, current, target: saved.target };
        }
        case 'file:list': return reader.listDocuments(argument ?? {});
        case 'file:eggy-export': return reader.eggyDocuments(argument);
        case 'file:eggy-tests': {
          const path = documentPath, project = activeProject;
          if (!path || project?.manifest.mode !== 'eggy' || !(await listDocumentAssets(project.path)).some(a => a.path === path))
            throw Error('仅支持本工程已保存的蛋仔界面');
          const document = await readDocument(path,'eggy');
          if (document.id !== argument.documentId || project !== activeProject || path !== documentPath) throw Error('页面已变化');
          const result = await caseFile(path,document,argument.action === 'saveTests' ? argument : undefined);
          if (argument.action !== 'runTest') return result;
          const entry = result.file?.cases.find(c => c.name === argument.caseName);
          if (!entry) throw Error('没有此测试用例');
          return play.runCase(project.manifest.id,document.id,entry);
        }
        case 'file:new': if (!automationReady) throw new Error('请先打开工程。'); documentPath = null; return null;
        case 'file:save': {
          if (!activeProject || !automationReady) throw new Error('请先打开工程。');
          const document = projectStrategy(activeProject.manifest.mode).validate(argument.document);
          if (!argument.copy && documentPath && (argument.relativePath === undefined ||
            documentBundlePath(await interfacePath(activeProject.path, argument.relativePath)) === documentPath)) {
            return saveBoundFile(documentPath, document);
          }
          const target = argument.relativePath ?? (documentPath ? relative(join(activeProject.path, 'interfaces'), documentPath) : null);
          const prepared = await prepareSources(document);
          const result = await saveInterface(activeProject.path, target, prepared.document, argument.relativePath !== undefined, 'project', undefined, prepared.commitSkins, activeProject.manifest.mode);
          bindFile(result); return result;
        }
        case 'screenshot': {
          if (!automationReady) throw new Error('请先打开工程。');
          const { x, y, width, height } = argument.rect;
          if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw new Error('画布区域不可见。');
          const image = await window.webContents.capturePage({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }, { stayHidden: true, stayAwake: true });
          const size=previewSize(image.getSize());
          const shrink=argument.preview && size.zoom<1;
          const output=shrink ? image.resize({width:size.width,height:size.height,quality:'best'}) : image;
          const { data, mimeType, bytes } = encodeScreenshot(output, argument.imageFormat);
          return { data, metadata: { ...output.getSize(), mimeType, bytes, zoom: argument.zoom*(shrink?size.zoom:1) } };
        }
        default: throw new Error('不支持的自动化操作。');
      }
    });
    const runtimeManager = new RuntimeManager(runtimeDirectory, (session, error, logs) => {
      if (!window.isDestroyed()) window.webContents.send('runtime:ended', { session, error, logs });
    });
    const stopRuntime = () => runtimeManager.abort();
    window.on('closed', stopRuntime);
    window.webContents.on('render-process-gone', stopRuntime);
    ipcMain.handle('runtime:start', async (event, document) => {
      const instance = play.sender(event);
      const project = instance?.snapshot.project ?? activeProject;
      if (!project || (!instance && !trusted(event))) return { ok: false, error: '无效的运行来源。' };
      try {
        const value = instance ? await instance.manager.start(project.manifest.mode, instance.snapshot.document,
          async () => instance.snapshot.assets, async () => instance.snapshot.skins, undefined, project.path) : await runtimeManager.start(project.manifest.mode, document, () => new ImageAssetStore(runtime, project.path, permanentImages).list(),
          project.manifest.mode === 'eggy' ? renderBindings : undefined,
          project.manifest.mode === 'eggy' ? async name => {
            const matches = (await listDocumentAssets(project.path)).filter(asset => asset.name === name);
            if (matches.length !== 1 || activeProject !== project) throw Error('本工程页面缺失、重名或已切换 ' + name);
            const document = await readDocument(matches[0].path, 'eggy');
            if (document.name !== name) throw Error('文件与页面名称不一致 ' + name);
            return { document, skins: await renderBindings(document) };
          } : undefined, project.path);
        return { ok: true, value };
      } catch (error) { return { ok: false, error: describeError(error), logs: error instanceof RuntimeError ? error.logs : [] }; }
    });
    ipcMain.handle('runtime:command', async (event, argument) => {
      const manager = play.sender(event)?.manager ?? (trusted(event) ? runtimeManager : null);
      if (!manager) return { ok: false, error: '无效的运行来源。' };
      try { return { ok: true, value: await manager.command(argument?.session, argument?.command) }; }
      catch (error) { return { ok: false, error: describeError(error), logs: error instanceof RuntimeError ? error.logs : [] }; }
    });
    ipcMain.handle('runtime:stop', async (event, id) => {
      const manager = play.sender(event)?.manager ?? (trusted(event) ? runtimeManager : null);
      if (!manager) return { ok: false, error: '无效的运行来源。' };
      try { await manager.stop(id); return { ok: true, value: null }; }
      catch (error) { return { ok: false, error: describeError(error) }; }
    });
    ipcMain.on('document:dirty', (event, value) => { if (trusted(event) && typeof value === 'boolean') dirty = value; });
    ipcMain.on('document:close', event => { if (trusted(event)) { allowClose = true; window.close(); } });
    window.on('close', event => {
      if (!allowClose && (dirty || busy)) { event.preventDefault(); if (!busy) window.webContents.send('document:close-request'); }
    });
    async function recentViews(): Promise<RecentProjectView[]> {
      return Promise.all((await recent.list()).map(async item => {
        const view: RecentProjectView = { ...item, name: basename(dirname(item.path)) || dirname(item.path) };
        try { view.mode = (await openProject(item.path)).manifest.mode; } catch (error) { view.problem = describeError(error); }
        return view;
      }));
    }
    let busy = false;
    let preflights = 0;
    function handle<T>(channel: string, action: (argument: unknown) => Promise<T>) {
      const assetRead = ['images:skins', 'images:skin-images', 'eggy:export-images', 'eggy:finish-images', 'images:skin', 'project:list-types', 'images:list', 'images:folders', 'document:list-assets', 'document:preview-asset', 'project:list-styles', 'project:preview-style'].includes(channel);
      ipcMain.handle(channel, async (event, argument): Promise<Result<T>> => {
        const instance = play.sender(event);
        if (instance && channel === 'images:skin-images') {
          const {project,assets,skins} = instance.snapshot;
          // The initial snapshot does not include pages opened by FX.Preview.
          if (project.manifest.mode !== 'mini') return { ok: true, value: skins as T };
          try { return { ok: true, value: await renderBindings(argument,assets,project.path,'mini') as T }; }
          catch (error) { return { ok: false, error: describeError(error) }; }
        }
        if (event.sender !== window.webContents || event.senderFrame !== window.webContents.mainFrame || event.senderFrame.url !== source) return { ok: false, error: '无效的操作来源。' };
        const preflight = channel === 'eggy:preflight';
        if (!assetRead && busy && !(preflight && preflights)) return { ok: false, error: '正在处理工程，请稍后重试。' };
        if (preflight) preflights++;
        if (!assetRead) busy = true;
        try { return { ok: true, value: await action(argument) }; }
        catch (error) { return { ok: false, error: describeError(error) }; }
        finally {
          if (preflight) preflights--;
          if (!assetRead && !preflights) busy = false;
        }
      });
    }
    async function remember(project: Project, interactive = true, requestId?: string): Promise<Project> {
      const warnings = await syncAgentWorkspace(project.path, project.manifest.mode, typesRoot);
      if (warnings.length) {
        void dialog.showMessageBox(window, { type: 'warning', title: '平台资料同步', message: '部分平台资料未应用，已保留本地文件。', detail: warnings.join('\n') });
      }
      await ensureWorkspaceLauncher(project.path, process.execPath, app.isPackaged ? undefined : app.getAppPath());
      if (!interactive) await recent.record(project.path);
      if (requestId && !pending.has(requestId)) throw intervention('工程切换请求已超时或失效');
      stopRuntime();
      stopAssetWatchers();
      activeProject = project; documentPath = null; dirty = false;
      for (const [directory, kind] of [
        [documentAssetDirectory(project.path, 'project'), 'documents'],
        [documentAssetDirectory(project.path, 'templates'), 'documents'],
        [documentAssetDirectory(runtime, 'permanent'), 'documents'],
        [join(dirname(project.path), 'ArtSource', 'UI'), 'images'],
      ] as const) {
        const notify = (error?: string) => {
          if (!window.isDestroyed()) window.webContents.send('project:assets-changed', { path: project.path, kind, ...(error ? { error } : {}) });
        };
        assetWatchers.push(watchAssetDirectory(directory, () => notify(), error => notify(`资产目录监听失败：${error.message}`)));
      }
      try { if (interactive) await recent.record(project.path); }
      catch (error) {
        await dialog.showMessageBox(window, { type: 'warning', title: '无法保存最近记录', message: '工程已打开，但无法更新最近工程列表。', detail: describeError(error) });
      }
      return project;
    }
    async function pick(title: string) {
      const result = await dialog.showOpenDialog(window, { title, properties: ['openDirectory'] });
      return result.canceled ? undefined : result.filePaths[0];
    }
    handle('project:list-types', async () => types);
    handle('project:list-styles', async input => {
      const mode = styleMode(input);
      return listTemplateStyles(stylesRoot(mode), mode);
    });
    handle('project:preview-style', async input => {
      const { id, mode: requested } = input as { id: unknown; mode?: unknown };
      const mode = styleMode(requested);
      return previewTemplateStyle(stylesRoot(mode), id, mode);
    });
    handle('project:create', async input => {
      let source: string | undefined;
      let style: string | undefined;
      let mode: Project['manifest']['mode'] = 'roblox';
      if (typeof input === 'string') source = await recent.resolveRecent(input);
      else if (input !== undefined) {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('模板来源无效。');
        const value = input as Record<string, unknown>;
        if (value.kind === 'recent' && Object.keys(value).every(key => ['kind', 'path'].includes(key))) source = await recent.resolveRecent(value.path);
        else if ((value.kind === 'mini' || value.kind === 'style' || value.kind === 'eggy') && Object.keys(value).every(key => ['kind', 'id'].includes(key))) {
          mode = value.kind === 'style' ? 'roblox' : value.kind;
          if (mode === 'roblox' || value.id !== undefined) style = styleDirectory(stylesRoot(mode), value.id);
        }
        else throw new Error('模板来源无效；模板风格与历史工程克隆不能同时使用。');
      }
      const parent = await pick('选择父文件夹 — 将自动创建 UIEditorWorkspace');
      if (!parent) return null;
      const result = await createProject(parent, source, style, mode, typesRoot);
      if (result.kind === 'existing') {
        const answer = await dialog.showMessageBox(window, { type: 'question', title: '工程已存在', message: '此位置已有有效工程，是否打开？', detail: result.project.path, buttons: ['打开工程', '取消'], defaultId: 0, cancelId: 1 });
        if (answer.response !== 0) return null;
      }
      return remember(result.project);
    });
    handle('project:open', async () => {
      const directory = await pick('打开工程 — 选择 UIEditorWorkspace 文件夹');
      return directory ? remember(await openProject(directory)) : null;
    });
    handle('project:open-recent', async path => remember(await openProject(await recent.resolveRecent(path))));
    let startupConsumed = false;
    handle('project:open-startup', async () => {
      hubReady = true;
      const path = recoveryWorkspace ?? (startupConsumed ? undefined : startupWorkspace);
      recoveryWorkspace = undefined;
      startupConsumed = true;
      return path ? remember(await openProject(path)) : null;
    });
    handle('project:list-recent', recentViews);
    handle('project:remove-recent', async path => { await recent.remove(await recent.resolveRecent(path)); return recentViews(); });
    const requireProject = () => { if (!activeProject) throw new Error('请先打开工程。'); return activeProject; };
    handle('toolkit:discover', async () => toolkit.discover());
    handle('toolkit:image-targets', async () => toolkit.imageTargets(requireProject().path));
    handle('toolkit:image-plan', async argument => {
      const value = argument as { targetId: string; hashes: string[] };
      return toolkit.imagePlan(value.targetId, value.hashes);
    });
    handle('toolkit:image-upload', async argument => {
      const value = argument as { targetId: string; image: { assetId?: string; name: string; dataUrl?: string } };
      if (!value || typeof value.targetId !== 'string' || !value.image || typeof value.image !== 'object') throw new Error('图片上传参数无效。');
      if (value.image.assetId !== undefined) {
        const asset = (await imageStore().list()).find(asset => asset.id === value.image.assetId);
        if (!asset) throw new Error('图片资产不存在。');
        return toolkit.uploadImage(value.targetId, asset.name, asset.previewImage.dataUrl);
      }
      if (typeof value.image.dataUrl !== 'string') throw new Error('图片内容无效。');
      return toolkit.uploadImage(value.targetId, value.image.name, value.image.dataUrl);
    });
    handle('toolkit:image-task', async argument => {
      requireProject();
      const value = argument as { targetId: string; taskId: string };
      return toolkit.imageTask(value.targetId, value.taskId);
    });
    handle('toolkit:submit', async argument => {
      requireProject();
      const value = argument as { targetId: string; document: unknown };
      const assets=await imageStore().list();
      return toolkit.submit(value.targetId, resolveImageAssets(robloxStrategy.validate(value.document), assets), assets);
    });
    handle('toolkit:task', async argument => {
      const value = argument as { targetId: string; taskId: string; action: string };
      return toolkit.task(value.targetId, value.taskId, value.action);
    });

    handle('document:new', async () => { requireProject(); stopRuntime(); documentPath = null; return null; });
    const documentStorage = (library: unknown) => {
      const project = requireProject();
      if (library === undefined || library === 'project') return { root: project.path, library: 'project' as const };
      if (library === 'templates') return { root: project.path, library: 'templates' as const };
      if (library === 'permanent') return { root: runtime, library: 'permanent' as const };
      throw new Error('UI 资产库无效。');
    };
    handle('document:list-assets', async library => {
      const storage = documentStorage(library);
      return listDocumentAssets(storage.root, storage.library);
    });
    // Read-only thumbnails may load concurrently without occupying the file-operation lock.
    ipcMain.handle('document:preview-asset', async (event, argument) => {
      if (!trusted(event)) return { ok: false, error: '无效的操作来源。' };
      try {
        if (!argument || typeof argument !== 'object') throw new Error('预览参数无效。');
        const storage = documentStorage(argument.library);
        const value = await openDocumentAsset(storage.root, argument.path, storage.library, activeProject?.manifest.mode);
        checkProjectFormat(value.document);
        return { ok: true, value };
      }
      catch (error) { return { ok: false, error: describeError(error) }; }
    });
    handle('document:open-template', async argument => {
      if (!argument || typeof argument !== 'object' || !('library' in argument) || !('path' in argument) || !['templates', 'permanent'].includes(String(argument.library))) throw new Error('UI 资产库无效。');
      const storage = documentStorage(argument.library);
      const file = await openDocumentAsset(storage.root, argument.path, storage.library, activeProject?.manifest.mode);
      await checkSources(file.document);
      checkProjectFormat(file.document);
      if (storage.library === 'templates') {
        const opened = await openInterface(storage.root, relative(documentAssetDirectory(storage.root, 'templates'), file.path), 'templates', requireProject().manifest.mode);
        stopRuntime(); bindFile(opened); return opened;
      }
      stopRuntime(); documentPath = null; templateVersion = null;
      return file;
    });
    handle('document:move-asset', async argument => {
      if (!argument || typeof argument !== 'object' || !('path' in argument) || !('source' in argument) || !('target' in argument)) throw new Error('移动参数无效。');
      if (!['project', 'templates', 'permanent'].includes(String(argument.source)) || !['project', 'templates', 'permanent'].includes(String(argument.target))) throw new Error('UI 资产库无效。');
      const source = documentStorage(argument.source), target = documentStorage(argument.target);
      const asset = await moveDocumentAsset(source.root, argument.path, source.library, target.root, target.library, requireProject().manifest.mode);
      if (documentPath === argument.path) {
        documentPath = asset.path;
        if (templateVersion && templateVersion.path === argument.path) templateVersion.path = asset.path;
        else if (argument.target === 'templates') templateVersion = { path: asset.path, version: await fileVersion(asset.path) };
      }
      return asset;
    });
    handle('document:delete-asset', async argument => {
      if (!argument || typeof argument !== 'object' || !('path' in argument) || !('library' in argument) || typeof argument.path !== 'string') throw new Error('删除参数无效。');
      const storage = documentStorage(argument.library);
      const path = argument.path;
      const asset = (await listDocumentAssets(storage.root, storage.library)).find(asset => asset.path === path);
      if (!asset) throw new Error('界面资产不在指定库中，请刷新后重试。');
      const current = documentPath === asset.path;
      const answer = await dialog.showMessageBox(window, { type: 'warning', title: '删除UI', message: `确定删除“${asset.name}”？`, detail: `将永久删除界面 JSON 和同名的两份 Luau 脚本，无法撤销。${current && dirty ? '\n当前界面未保存的修改也将丢弃。' : ''}\n${asset.path}`, buttons: ['删除', '取消'], defaultId: 1, cancelId: 1 });
      if (answer.response !== 0) return null;
      await deleteDocumentAsset(storage.root, asset.path, storage.library);
      if (current) { stopRuntime(); documentPath = null; templateVersion = null; dirty = false; }
      return asset;
    });
    ipcMain.handle('document:template-folders', async event => {
      if (!trusted(event)) return { ok: false, error: '无效的操作来源。' };
      try { return { ok: true, value: await listTemplateFolders(requireProject().path) }; }
      catch (error) { return { ok: false, error: describeError(error) }; }
    });
    handle('document:create-template-folder', async name => {
      const project = requireProject();
      await mkdir(documentAssetDirectory(project.path, 'templates'), { recursive: true });
      await mkdir(templateFolderPath(project.path, name));
      return null;
    });
    handle('document:save-template', async argument => {
      const project = requireProject();
      const { document: source, folder } = argument as { document: unknown; folder?: string };
      const document = projectStrategy(project.manifest.mode).validate(source);
      const directory = folder === undefined || folder === '' ? documentAssetDirectory(project.path, 'templates') : templateFolderPath(project.path, folder);
      if (folder && !(await listTemplateFolders(project.path)).includes(folder)) throw new Error('模板文件夹不存在，请刷新后重试。');
      const path = documentBundlePath(join(directory, `${safeFileName(document.name)}.json`));
      if (path === documentPath) return saveBoundFile(path, document);
      const exists = await stat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
      if (exists) {
        const answer = await dialog.showMessageBox(window, { type: 'question', title: '模板参考已存在', message: '是否覆盖同名模板参考？', detail: path, buttons: ['覆盖', '取消'], defaultId: 1, cancelId: 1 });
        if (answer.response !== 0) return null;
      }
      const prepared = await prepareSources(document);
      return { path, document: await writeDocument(path, prepared.document, prepared.commitSkins, project.manifest.mode) };
    });
    const imageStore = () => {
      const { path, manifest } = requireProject();
      return new ImageAssetStore(runtime, path, permanentImages, manifest.mode === 'eggy' ? { project: manifest.id, stud } : undefined);
    };
    function eggyWorkspace() {
      const project = requireProject();
      if (project.manifest.mode !== 'eggy') throw new Error('请先打开蛋仔工程。');
      return project.path;
    }
    handle('eggy:target', () => eggyTarget(eggyWorkspace()));
    let selection: {
      id: string; workspace: string; assets: Promise<ImageAsset[]>; library?: ReturnType<typeof skinLibrary>;
    } | undefined;
    window.webContents.on('render-process-gone', () => { selection = undefined; });
    window.webContents.on('did-start-loading', () => { selection = undefined; });
    handle('eggy:finish-images', async id => {
      if (selection?.id === id) selection = undefined;
      return true;
    });
    handle('eggy:export-images', async input => {
      const workspace = eggyWorkspace();
      if (!input || typeof input !== 'object' || !('document' in input))
        return renderBindings(input, undefined, undefined, undefined, { eggyExport: true });
      const { id, document } = input as { id: string; document: UIDocument };
      if (typeof id !== 'string' || !id) throw Error('无效的成图批次。');
      selection ??= { id, workspace, assets: imageStore().list() };
      const current = selection;
      if (current.id !== id || current.workspace !== workspace) throw Error('成图批次或工程已切换。');
      const assets = await current.assets;
      if (selection !== current || workspace !== eggyWorkspace()) throw Error('成图批次已结束。');
      return renderBindings(document, assets, undefined, undefined, {
        eggyExport: true, sharedLibrary: document.skinDrafts?.length ? undefined : current.library ??= skinLibrary(workspace),
      });
    });
    handle('eggy:preflight', async input => {
      eggyWorkspace();
      await preflightEggy(runtimeDirectory, input);
      return true;
    });
    handle('eggy:send', async request => {
      const batches: SkinBatch[] = [];
      let library: ReturnType<typeof skinLibrary> | undefined;
      try {
        return await eggySend(eggyWorkspace(), imageStore(), request as import('../src/shared/eggyExport').EggyRequest,
          (doc, assets, workspace, mode, lane) => renderBindings(doc, assets, workspace, mode, {
            eggyExport: true, sharedBatch: batches[lane] ??= {},
            sharedLibrary: doc.skinDrafts?.length ? undefined : library ??= skinLibrary(workspace),
          }));
      } finally {
        batches.forEach(closeBatch);
      }
    });
    handle('project:check-mini', async input => {
      const project = requireProject(), value = input as { document: unknown; projectId: string };
      if (project.manifest.mode !== 'mini' || project.manifest.id !== value.projectId) throw Error('Mini 工程已切换。');
      const document = projectStrategy('mini').validate(value.document);
      miniTree(document);
      return verifyMiniView(runtimeDirectory,document);
    });
    handle('project:export-mini', async input => {
      const project = requireProject();
      if (project.manifest.mode !== 'mini') throw new Error('此工程不支持 MiniStudio 导出。');
      const value = input as { document: unknown; fontSizes: Record<string, number>; projectId?: string };
      if (value.projectId !== undefined && value.projectId !== project.manifest.id) throw Error('Mini 工程已切换。');
      const document = projectStrategy(requireProject().manifest.mode).validate(value.document);
      if (!value.fontSizes || !Object.values(value.fontSizes).every(size => Number.isFinite(size) && size > 0)) throw new Error('文字字号无效。');
      const warnings: string[] = [];
      const tree = miniTree(document, value.fontSizes, warnings);
      if (tree.name.toLowerCase() === 'mainui') throw Error('MainUI 由游戏工程维护。');
      const presentation = makePresentation(document,await verifyMiniView(runtimeDirectory,document));
      const assets = await imageStore().list();
      const images = new Map((await renderBindings(document, assets)).map(row => [row.node, row.png]));
      // A page image binding supplies one tile. Bake the repeated layer at its layout size.
      for (const node of allNodes(document.root)) {
        if (node.properties.ScaleType === 'Tile' && node.imageAssetId && !node.skinBinding) images.delete(node.id);
      }
      const batch: SkinBatch = {};
      const layers = new Map(allNodes(document.root).map(node => [node.id, node]));
      const path = await deliverMini(project, document.id, tree, presentation, async config => {
        const skin = images.get(config.nodeId);
        if (skin) return Buffer.from(skin.split(',')[1], 'base64');
        const layer = layers.get(config.nodeId)!;
        const key = miniLayerKey(layer, config, assets);
        const hit = rendered.get(key);
        if (hit !== undefined) return hit ? Buffer.from(hit, 'base64') : null;
        const png = await bakeScreenshot(document, config, assets, batch);
        const visible = nativeImage.createFromBuffer(png).toBitmap().some((byte, i) => i % 4 === 3 && byte);
        rememberRender(key, visible ? png.toString('base64') : '');
        return visible ? png : null;
      }, async paths => (await dialog.showMessageBox(window, {
        type: 'question', title: '接入已有 Mini 界面', message: '允许本次导出更新下列已有文件或目录吗？',
        detail: [dirname(project.path), ...paths].join('\n'), buttons: ['接入', '取消'], defaultId: 1, cancelId: 1,
      })).response === 0).finally(() => closeBatch(batch));
      return { path, warnings };
    });
    handle('images:skins', async input => currentLibrary(input as UIDocument['skinDrafts']));
    async function renderBindings(input: unknown, snapshot?: ImageAsset[], referenceWorkspace?: string, sourceMode?: string,
      { sharedBatch, sharedLibrary, eggyExport = false }: {
        sharedBatch?: SkinBatch; sharedLibrary?: ReturnType<typeof skinLibrary>; eggyExport?: boolean;
      } = {}) {
      const mode = referenceWorkspace ? (sourceMode==='mini'?'mini':'eggy') : requireProject().manifest.mode;
      const document = projectStrategy(mode).validate(input);
      const result: SkinRender[] = [];
      const skins = hasSkins(document);
      if (!skins && !document.root.imageResources?.length && !allNodes(document.root).some(n => n.assetBindings)) return result;
      const workspace = referenceWorkspace ?? skinWorkspace();
      const library = sharedLibrary ? await sharedLibrary : skins || mode === 'eggy'
        ? await skinLibrary(workspace, document.skinDrafts, false, undefined, mode === 'mini' ? 'mini' : 'eggy') : { entries: [] };
      const { entries } = library;
      checkReferences(document.root, entries.map(e => e.skin));
      const assets = snapshot ?? await imageStore().list();
      if (mode === 'eggy') imageKeys(assets, library).checkDocument(document);
      const batch: SkinBatch = sharedBatch ?? {};
      const sources = new Map(entries.map(({ skin }) => [skin.id, new Map(skin.images.map(image => [image.id, image.root]))]));
      const cache = new Map<string, string>();
      try {
        for (const node of allNodes(document.root)) {
          const label = node.name;
          const originals: {key:string;assetId:string;field?:string}[] = [...(node.assetBindings ?? [])];
          for (const image of node.imageResources ?? []) if (image.kind==='image') originals.push(image);
          for (const item of originals) {
            let png = cache.get(item.assetId);
            if (!png) {
              const asset = assets.find(a => a.id === item.assetId);
              if (!asset || (mode==='eggy' && !asset.eggy)) throw Error(label + ' / ' + item.key + ' 缺少原图 ' + item.assetId);
              png = asset.previewImage.dataUrl;
              const isPng = png.startsWith('data:image/png;base64,');
              if (eggyExport || !isPng) {
                const image = nativeImage.createFromDataURL(png);
                if (image.isEmpty()) throw Error(label + ' / ' + item.key + ' 无法解码，请使用 PNG 原图。');
                const output = eggyExport ? fitEggyImage(image) : image;
                if (output !== image || !isPng) {
                  const bytes = output.toPNG();
                  if (bytes.length > 8 * 1024 * 1024) throw Error(label + ' / ' + item.key + ' 转换后超过 8 MiB。');
                  png = 'data:image/png;base64,' + bytes.toString('base64');
                }
              }
              cache.set(item.assetId, png);
            }
            result.push({ node: node.id, key: item.key, field: item.field, png });
          }
        }
        for (const { binding, nodeId, path: label, size } of references(document, null)) {
          for (const item of binding.images) {
            const { x: px, y: py } = size;
            const key = JSON.stringify([binding.skinId, item.imageId, px, py]);
            let png = cache.get(key);
            if (!png) {
              const root = sources.get(binding.skinId)!.get(item.imageId)!;
              try { png = await renderSkin(workspace, root, px, py, assets, batch, !!referenceWorkspace, eggyExport); }
              catch (error) { throw Error(`${label} / ${item.key} (${px}×${py})：${error}`); }
              cache.set(key, png);
            }
            result.push({ node: nodeId, key: item.key, field: item.field, png });
          }
        }
        const page = new Map(result.filter(row=>row.node===document.root.id).map(row=>[row.key,row.png]));
        for (const node of allNodes(document.root)) for (const [field,key] of Object.entries(node.imageFields ?? {})) {
          const png=page.get(key);
          if (!png) throw Error(node.name+' 缺少图片 '+key);
          result.push({node:node.id,key,field,png});
        }
        return result;
      } finally { if (!sharedBatch) closeBatch(batch); }
    }
    handle('images:skin-images', renderBindings);
    handle('images:skin', async input => {
      const workspace = skinWorkspace();
      const { root, width, height } = input as { root: UINode; width: number; height: number };
      return renderSkin(workspace, root, width, height, await imageStore().list());
    });
    const rendered = new Map<string, string>();
    const baking = new Map<string, Promise<Buffer>>();
    let renderedBytes = 0;
    function fitEggyImage(image: Electron.NativeImage) {
      const { width, height } = image.getSize();
      const scale = 2048 / Math.max(width, height);
      if (scale >= 1) return image;
      return image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'best' });
    }
    async function renderSkin(workspace: string, root: UINode, width: number, height: number, assets: ImageAsset[], batch?: SkinBatch, reference = false, eggyExport = false) {
      const frame = skinFrame(root, width, height, assets);
      const byName = allNodes(frame.source).some(n => n.properties.SortOrder === 'Name');
      const digest = createHash('sha256').update(JSON.stringify([workspace, width, height, frame.source],
        (key, value) => key === 'id' || (!byName && key === 'name') ? undefined : value));
      for (const asset of frame.assets) digest.update(asset.previewImage.dataUrl);
      const key = (eggyExport ? 'eggy-export:' : '') + digest.digest('hex');
      const hit = rendered.get(key);
      if (!reference && workspace !== skinWorkspace()) throw new Error('工程已切换。');
      if (hit) return hit;
      let pending = baking.get(key);
      if (!pending) {
        pending = bakeScreenshot(frame.document, frame.config, frame.assets, batch).finally(() => baking.delete(key));
        baking.set(key, pending);
      }
      let png = await pending;
      if (!reference && workspace !== skinWorkspace()) throw new Error('工程已切换。');
      const image = nativeImage.createFromBuffer(png);
      const output = eggyExport ? fitEggyImage(image) : image;
      if (output !== image) png = output.toPNG();
      if (png.length > 8 * 1024 * 1024) throw new Error('皮肤图片超过 8 MiB。');
      if (!output.toBitmap().some((byte, index) => index % 4 === 3 && byte))
        throw Error('皮肤成图完全透明，请检查图层与尺寸。');
      const url = 'data:image/png;base64,' + png.toString('base64');
      rememberRender(key, url);
      return url;
    }
    function rememberRender(key: string, url: string) {
      if (!rendered.has(key)) {
        rendered.set(key, url);
        renderedBytes += url.length;
        while (renderedBytes > 64 * 1024 * 1024 || rendered.size > 512) {
          const oldest = rendered.keys().next().value!;
          renderedBytes -= rendered.get(oldest)!.length;
          rendered.delete(oldest);
        }
      }
    }
    handle('images:bake', async input => {
      const store = imageStore();
      const value = input as { document: unknown; nodeId: string; name: string; width: number; height: number };
      if (!value || typeof value.nodeId !== 'string' || typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 100 || /[<>:"/\\|?*\u0000-\u001f]/.test(value.name) || /[. ]$/.test(value.name.trim()) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(value.name.trim())) throw new Error('图片名称无效，请填写 1–100 个字符的有效文件名。');
      if (![value.width, value.height].every(dimension => Number.isInteger(dimension) && dimension >= 1 && dimension <= 4096)) throw new Error('图片分辨率必须是 1–4096 的整数。');
      const document = projectStrategy(requireProject().manifest.mode).validate(value.document);
      const node = findNode(document.root, value.nodeId);
      if (!node || projectStrategy(requireProject().manifest.mode).nodes[node.className].category !== 'object') throw new Error('请选择可显示的界面节点进行烘焙。');
      const bound = allNodes(node).filter(n => n.skinBinding || n.miniAction);
      if (bound.length) throw Error('烘焙会丢失皮肤或按钮动作：' + bound.map(n => n.name).join('、'));
      const png = await bakeScreenshot(document, { nodeId: node.id, width: value.width, height: value.height });
      if (png.length > 8 * 1024 * 1024) throw new Error('烘焙图片超过 8 MiB，请降低分辨率。');
      return store.import('project', { name: `${value.name.trim()}.png`, dataUrl: `data:image/png;base64,${png.toString('base64')}` });
    });
    handle('images:list', async () => imageStore().list());
    handle('images:folders', async () => imageStore().projectFolders());
    handle('images:create-folder', async path => imageStore().createProjectFolder(path as string));
    handle('images:move', async input => {
      const value = input as { id: string; folder: string };
      if (!value || typeof value.id !== 'string' || typeof value.folder !== 'string') throw new Error('图片移动参数无效。');
      return imageStore().moveProjectImage(value.id, value.folder);
    });
    handle('images:remove', async id => {
      const store = imageStore();
      const asset = (await store.list()).find(asset => asset.id === id && asset.library === 'project');
      if (!asset) throw new Error('请选择项目图片资产。');
      const answer = await dialog.showMessageBox(window, { type: 'warning', title: '删除图片资产', message: `确定删除图片“${asset.name}”吗？`, detail: asset.eggy ? 'UIEditor 与 Kit 共用此原图和 .eggy.meta，删除后无法撤销。保留云端资源和引用节点。' : '将删除项目中的原图及 .meta 文件。已引用的节点保留预览快照；不会删除云端 Roblox 资源。', buttons: ['删除', '取消'], defaultId: 1, cancelId: 1 });
      if (answer.response !== 0) return null;
      return store.removeProjectImage(asset.id);
    });
    handle('images:update', async input => imageStore().update(input as ImageAssetUpdate));
    handle('images:update-roblox-id', async input => {
      const value = input as Pick<ImageAssetUpdate, 'id' | 'robloxId'>;
      if (!value) throw new Error('图片资产配置无效。');
      return imageStore().updateRobloxId(value.id, value.robloxId);
    });
    handle('images:open-directory', async id => {
      if (typeof id !== 'string') throw new Error('图片资产 ID 无效。');
      const error = await shell.openPath(await imageStore().assetDirectory(id));
      if (error) throw new Error(error);
      return null;
    });
    handle('images:import-file', async input => {
      const value = input as { library: ImageLibrary; path: string };
      if (!value || !['permanent', 'project'].includes(value.library) || typeof value.path !== 'string' || !value.path) throw new Error('请拖入本地图片文件。');
      return imageStore().importFile(value.library, value.path);
    });
    handle('images:import', async library => {
      const store = imageStore();
      if (!['permanent', 'project'].includes(String(library))) throw new Error('图片资产库无效。');
      const result = await dialog.showOpenDialog(window, { title: '导入图片资产（不会上传）', properties: ['openFile'], filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
      return result.canceled || !result.filePaths[0] ? null : store.importFile(library as ImageLibrary, result.filePaths[0]);
    });
    handle('document:reload', async () => {
      if (!documentPath) return null;
      const version = templateVersion ? await fileVersion(documentPath) : undefined;
      const document = await readDocument(documentPath, requireProject().manifest.mode);
      if (version && version !== await fileVersion(documentPath)) throw new Error('模板读取期间发生变化，请重试。');
      if (version) templateVersion = { path: documentPath, version };
      return { path: documentPath, document };
    });
    handle('document:migrate-mini', async input => {
      const project = requireProject();
      if (project.manifest.mode !== 'mini') throw Error('请先打开 Mini 工程。');
      const original = projectStrategy('mini').validate(input);
      const {document,changes} = migrateMini(original);
      if (!changes.length) throw Error('没有可自动迁移的旧列表或脚本。');
      const backup = join(project.path,'migration-backups',randomUUID(),safeFileName(original.name)+'.json');
      const answer = await dialog.showMessageBox(window,{
        type:'question',title:'迁移 Mini 界面',message:'备份当前版本并迁移到可撤销的草稿？原文件不会自动保存。',
        detail:[...changes,'备份位置',backup].join('\n'),buttons:['备份并迁移','取消'],defaultId:1,cancelId:1,
      });
      if (answer.response !== 0) return null;
      if (requireProject() !== project) throw Error('当前工程已切换。');
      await writeDocument(backup,original,undefined,'mini');
      return document;
    });
    handle('document:repair-mini', async () => {
      if (!documentPath || requireProject().manifest.mode !== 'mini') throw Error('请先打开 Mini 界面。');
      const path = documentPath, missing:string[] = [];
      await readDocument(path,'mini',missing);
      if (missing.length && (await dialog.showMessageBox(window,{
        type:'question', title:'修复 Mini 脚本', message:'为以下缺失文件创建标准骨架？已有脚本会保留。', detail:missing.join('\n'),
        buttons:['补建','取消'], defaultId:1, cancelId:1,
      })).response !== 0) return false;
      if (path !== documentPath) throw Error('当前界面已切换。');
      await repairMiniScripts(path,missing);
      return true;
    });
    handle('document:open', async assetPath => {
      stopRuntime();
      const project = requireProject();
      const missingScripts:string[] = [];
      if (assetPath !== undefined) {
        const file = await openDocumentAsset(project.path, assetPath, undefined, project.manifest.mode,missingScripts);
        bindFile(file);
        return {...file,missingScripts};
      }
      const result = await dialog.showOpenDialog(window, { title: '打开界面', defaultPath: join(project.path, 'interfaces'), properties: ['openFile'], filters: [{ name: project.manifest.mode === 'eggy' ? 'Eggy UI' : 'Roblox UI', extensions: ['json'] }] });
      if (result.canceled || !result.filePaths[0]) return null;
      const path = result.filePaths[0], location = documentLocation(project.path, path);
      const file = location?.library === 'templates'
        ? await openInterface(project.path, location.relativePath, 'templates', project.manifest.mode) : { path, document: await readDocument(path, project.manifest.mode,missingScripts) };
      bindFile(file); return {...file,missingScripts};
    });
    handle('document:save', async argument => {
      const project = requireProject();
      if (!argument || typeof argument !== 'object' || !('document' in argument) || !('saveAs' in argument) || typeof argument.saveAs !== 'boolean') throw new Error('保存参数无效。');
      if ('projectUI' in argument && typeof argument.projectUI !== 'boolean') throw new Error('保存参数无效。');
      // The destination is issued by the main process, never by a renderer path.
      let path = documentPath;
      let document = projectStrategy(project.manifest.mode).validate(argument.document);
      if ('projectUI' in argument && argument.projectUI) {
        if (path && !argument.saveAs && documentLocation(project.path, path)?.library === 'project') return saveBoundFile(path, document);
        path = documentBundlePath(join(project.path, 'interfaces', `${safeFileName(document.name)}.json`));
        const exists = await stat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
        if (exists && path !== documentPath) {
          const answer = await dialog.showMessageBox(window, { type: 'question', title: '文件已存在', message: '是否覆盖已有项目UI？', detail: path, buttons: ['覆盖', '取消'], defaultId: 1, cancelId: 1 });
          if (answer.response !== 0) return null;
        }
      } else if (!path || argument.saveAs) {
        const directory = join(project.path, 'interfaces');
        await mkdir(directory, { recursive: true });
        const result = await dialog.showSaveDialog(window, { title: '保存界面', defaultPath: join(directory, `${safeFileName(document.name)}.json`), filters: [{ name: project.manifest.mode === 'eggy' ? 'Eggy UI' : 'Roblox UI', extensions: ['json'] }] });
        if (result.canceled || !result.filePath) return null;
        path = documentBundlePath(result.filePath.toLowerCase().endsWith('.json') ? result.filePath : `${result.filePath}.json`);
        // Appending the extension can change the file checked by the native overwrite dialog.
        if (path !== result.filePath) {
          const exists = await stat(path).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; });
          if (exists) {
            const answer = await dialog.showMessageBox(window, { type: 'question', title: '文件已存在', message: '是否覆盖已有界面文件？', detail: path, buttons: ['覆盖', '取消'], defaultId: 1, cancelId: 1 });
            if (answer.response !== 0) return null;
          }
        }
      }
      if ((documentPath || argument.saveAs) && (!documentPath || relative(documentPath, path) !== '')) {
        document = { ...document, id: randomUUID() };
      }
      return saveBoundFile(path, document);
    });
    handle('document:confirm', async () => {
      const result = await dialog.showMessageBox(window, { type: 'question', title: '界面尚未保存', message: '是否保存当前界面的修改？', buttons: ['保存', '不保存', '取消'], defaultId: 0, cancelId: 2 });
      return (['save', 'discard', 'cancel'] as const)[result.response];
    });
    void window.loadURL(source);
  });
  app.on('window-all-closed', () => app.quit());
}
