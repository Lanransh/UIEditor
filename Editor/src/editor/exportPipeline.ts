import type { ExportBatchContext } from './exportBatchContext';
import { workspaceSnapshot } from './exportBatchContext';
import { exportEggyBatch, type EggyBatchControls } from './exportEggyBatch';
import { exportMiniBatch } from './exportMiniBatch';
import { exportRobloxBatch } from './exportRobloxBatch';

type ExportRequest = Omit<ExportBatchContext, 'snapshot'> & EggyBatchControls & {
  assets: { path: string }[];
  current: string | null;
  source?: string;
  targetId: string;
};

export async function runExport(request: ExportRequest) {
  const { editor, current, source, batch, signal, assets, pending, history } = request;
  const mode = editor.strategy.mode;
  if (source && source !== current && batch.some(item => !item.task && !item.document))
    throw Error('当前界面已切换，请重新选择。');
  const live = source && source === current && !pending?.task
    ? { path: source, document: mode === 'mini' ? await editor.refreshSavedDocument() : editor.document } : undefined;
  // Eggy checks unselected pages in the main process at plan and save verification.
  const paths = (mode === 'eggy' ? batch : assets).map(item => item.path);
  const snapshot = await workspaceSnapshot(paths, live, signal, async path => {
    const result = await window.documents.previewAsset(path, 'project');
    if (!result.ok) throw Error(result.error);
    return result.value.document;
  });
  history.log('资源引用', '图片与皮肤 ' + snapshot.references.size + ' 项，读取异常 ' + snapshot.errors.size + ' 项');
  const context = { ...request, snapshot };
  switch (mode) {
    case 'mini': return exportMiniBatch(context);
    case 'eggy': return exportEggyBatch(context);
    case 'roblox': return exportRobloxBatch(context);
  }
}
