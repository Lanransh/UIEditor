import { findUnconfiguredRobloxImages } from '../shared/robloxImport';
import { createBatchExportSnapshot, runSequentialExport } from './batchExport';
import type { ExportBatchContext } from './exportBatchContext';

export async function exportRobloxBatch({ editor, batch, signal, updateItem, resume, targetId, setTargetId }: ExportBatchContext & {
  resume: boolean; targetId: string; setTargetId(id: string): void;
}) {
  const discovered = await window.toolkit.discover();
  if (signal.aborted) throw new Error('队列已停止。');
  if (!discovered.ok) throw new Error(discovered.error);
  if (!discovered.value.length) throw new Error('请在 Toolkit 打开目标游戏工程，并在项目设置填写 PlaceId。');
  if (resume && !discovered.value.some(target => target.id === targetId)) throw new Error('原目标工程连接已失效，请重新连接原工程后继续。');
  if (!resume && discovered.value.length !== 1) throw new Error('Toolkit 连接了多个游戏工程，请在 Toolkit 仅保留本次导出的工程连接。');
  const target = resume ? targetId : discovered.value[0].id;
  setTargetId(target);
  await runSequentialExport(batch, {
    signal: signal,
    load: async path => {
      const result = await window.documents.previewAsset(path, 'project');
      if (!result.ok) throw new Error(result.error);
      return createBatchExportSnapshot(result.value.document, editor.inspectImages());
    },
    validationError: document => {
      const missing = findUnconfiguredRobloxImages(document, editor.inspectImages());
      return missing.length ? `有 ${missing.length} 张图片未配置 Roblox ID，请先用单界面导出处理。` : '';
    },
    submit: async document => {
      const result = await window.toolkit.submit(target, document);
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    status: async task => {
      const result = await window.toolkit.task(target, task.id, 'status');
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    onUpdate: updateItem,
  });
}
