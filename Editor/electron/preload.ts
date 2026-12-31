import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { ProjectAPI } from '../src/shared/project';
import type { DocumentAPI } from '../src/shared/documents';
import type { RuntimeAPI } from '../src/shared/runtime';
import type { ImageAssetAPI } from '../src/shared/imageAssets';

const api: ProjectAPI = {
  onAssetsChanged: callback => {
    const listener = (_event: Electron.IpcRendererEvent, event: import('../src/shared/project').ProjectAssetsChanged) => callback(event);
    ipcRenderer.on('project:assets-changed', listener);
    return () => ipcRenderer.removeListener('project:assets-changed', listener);
  },
  openStartup: () => ipcRenderer.invoke('project:open-startup'),
  onActivated: callback => {
    const listener = (_event: Electron.IpcRendererEvent, project: import('../src/shared/project').Project) => callback(project);
    ipcRenderer.on('project:activated', listener);
    return () => ipcRenderer.removeListener('project:activated', listener);
  },
  create: templateSource => ipcRenderer.invoke('project:create', templateSource),
  checkMini: (document, projectId) => ipcRenderer.invoke('project:check-mini', { document, projectId }),
  exportMini: (document, fontSizes, projectId) => ipcRenderer.invoke('project:export-mini', { document, fontSizes, projectId }),
  listTypes: () => ipcRenderer.invoke('project:list-types'),
  listStyles: mode => ipcRenderer.invoke('project:list-styles', mode),
  previewStyle: (id, mode) => ipcRenderer.invoke('project:preview-style', { id, mode }),
  open: () => ipcRenderer.invoke('project:open'),
  openRecent: (path) => ipcRenderer.invoke('project:open-recent', path),
  listRecent: () => ipcRenderer.invoke('project:list-recent'),
  removeRecent: (path) => ipcRenderer.invoke('project:remove-recent', path),
};
contextBridge.exposeInMainWorld('projects', api);
const documents: DocumentAPI = {
  repairMini: () => ipcRenderer.invoke('document:repair-mini'),
  migrateMini: document => ipcRenderer.invoke('document:migrate-mini',document),
  newDocument: () => ipcRenderer.invoke('document:new'),
  open: path => ipcRenderer.invoke('document:open', path),
  reload: () => ipcRenderer.invoke('document:reload'),
  listAssets: (library = 'project') => ipcRenderer.invoke('document:list-assets', library),
  previewAsset: (path, library = 'project') => ipcRenderer.invoke('document:preview-asset', { path, library }),
  openTemplate: (path, library = 'templates') => ipcRenderer.invoke('document:open-template', { path, library }),
  moveAsset: (path, source, target) => ipcRenderer.invoke('document:move-asset', { path, source, target }),
  deleteAsset: (path, library) => ipcRenderer.invoke('document:delete-asset', { path, library }),
  listTemplateFolders: () => ipcRenderer.invoke('document:template-folders'),
  createTemplateFolder: name => ipcRenderer.invoke('document:create-template-folder', name),
  saveTemplate: (document, folder) => ipcRenderer.invoke('document:save-template', { document, folder }),
  save: (document, saveAs = false, projectUI = false) => ipcRenderer.invoke('document:save', { document, saveAs, projectUI }),
  confirmChanges: () => ipcRenderer.invoke('document:confirm'),
  setDirty: dirty => ipcRenderer.send('document:dirty', dirty),
  onCloseRequest: callback => { const listener = () => callback(); ipcRenderer.on('document:close-request', listener); return () => ipcRenderer.removeListener('document:close-request', listener); },
  close: () => ipcRenderer.send('document:close'),
};
contextBridge.exposeInMainWorld('documents', documents);
const imageAssets: ImageAssetAPI = {
  list: () => ipcRenderer.invoke('images:list'),
  import: library => ipcRenderer.invoke('images:import', library),
  importFile: (library, file) => ipcRenderer.invoke('images:import-file', { library, path: webUtils.getPathForFile(file) }),
  skins: drafts => ipcRenderer.invoke('images:skins', drafts),
  skinImages: (document, eggyExport, batchId) => ipcRenderer.invoke(eggyExport ? 'eggy:export-images' : 'images:skin-images',
    eggyExport && batchId ? { document, id: batchId } : document),
  renderSkin: (root, width, height) => ipcRenderer.invoke('images:skin', { root, width, height }),
  bake: (document, nodeId, name, width, height) => ipcRenderer.invoke('images:bake', { document, nodeId, name, width, height }),
  update: value => ipcRenderer.invoke('images:update', value),
  updateRobloxId: (id, robloxId) => ipcRenderer.invoke('images:update-roblox-id', { id, robloxId }),
  openDirectory: id => ipcRenderer.invoke('images:open-directory', id),
  listFolders: () => ipcRenderer.invoke('images:folders'),
  createFolder: path => ipcRenderer.invoke('images:create-folder', path),
  move: (id, folder) => ipcRenderer.invoke('images:move', { id, folder }),
  remove: id => ipcRenderer.invoke('images:remove', id),
};
contextBridge.exposeInMainWorld('imageAssets', imageAssets);
const runtime: RuntimeAPI = {
  start: document => ipcRenderer.invoke('runtime:start', document),
  command: (session, command) => ipcRenderer.invoke('runtime:command', { session, command }),
  stop: session => ipcRenderer.invoke('runtime:stop', session),
  onEnded: callback => {
    const listener = (_event: Electron.IpcRendererEvent, event: { session: string; error: string }) => callback(event);
    ipcRenderer.on('runtime:ended', listener);
    return () => ipcRenderer.removeListener('runtime:ended', listener);
  },
};
contextBridge.exposeInMainWorld('runtime', runtime);
contextBridge.exposeInMainWorld('automation', {
  invoke: (operation: string, argument: unknown) => ipcRenderer.invoke('automation:invoke', { operation, argument }),
  onRequest: (handler: (request: import('../src/shared/automation').AutomationRequest) => Promise<unknown>) => {
    const listener = async (_event: Electron.IpcRendererEvent, request: { requestId: string; name: string; arguments: Record<string, unknown> }) => {
      try { await ipcRenderer.invoke('automation:reply', { requestId: request.requestId, ok: true, value: await handler(request) }); }
      catch (error) { await ipcRenderer.invoke('automation:reply', { requestId: request.requestId, ok: false, error: error instanceof Error ? error.message : String(error) }); }
    };
    ipcRenderer.on('automation:request', listener);
    ipcRenderer.send('automation:ready', true);
    return () => { ipcRenderer.removeListener('automation:request', listener); ipcRenderer.send('automation:ready', false); };
  },
});

contextBridge.exposeInMainWorld('eggyKit', {
  finishImages: (id: string) => ipcRenderer.invoke('eggy:finish-images', id),
  preflight: (document: unknown) => ipcRenderer.invoke('eggy:preflight', document),
  target: () => ipcRenderer.invoke('eggy:target'),
  send: (request: unknown) => ipcRenderer.invoke('eggy:send', request),
});
contextBridge.exposeInMainWorld('toolkit', {
  imageTargets: () => ipcRenderer.invoke('toolkit:image-targets'),
  imagePlan: (targetId: string, hashes: string[]) => ipcRenderer.invoke('toolkit:image-plan', { targetId, hashes }),
  uploadImage: (targetId: string, image: import('../src/shared/toolkit').ImageUploadSource) => ipcRenderer.invoke('toolkit:image-upload', { targetId, image }),
  imageTask: (targetId: string, taskId: string) => ipcRenderer.invoke('toolkit:image-task', { targetId, taskId }),
  discover: () => ipcRenderer.invoke('toolkit:discover'),
  submit: (targetId: string, document: unknown) => ipcRenderer.invoke('toolkit:submit', { targetId, document }),
  task: (targetId: string, taskId: string, action: string) => ipcRenderer.invoke('toolkit:task', { targetId, taskId, action }),
});
