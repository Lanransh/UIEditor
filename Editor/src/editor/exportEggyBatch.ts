import { type EggyTarget, type EggyTask } from '../shared/eggyExport';
import { canResumeEggy, canvasReplacement, connectEggy, deliveryPlan, EggyBatchDelivery, planBatch, sendEggy, taskMessage } from './eggyDelivery';
import { eggyStepLabel } from './EggyExportReport';
import type { BatchTask, BatchExportItem } from './batchExport';
import type { ExportBatchContext } from './exportBatchContext';
import type { RefObject } from 'react';
import type { useExportLog } from './ExportConsole';
import { runSequentialExport } from './batchExport';

function batchTask(task: EggyTask, name: string, documentId?: string): BatchTask {
  const message = [documentId && canvasReplacement(task, documentId), taskMessage(task)].filter(Boolean).join(' · ');
  return { id: task.taskId, name, message,
    status: task.state === 'success' ? 'succeeded' : task.state === 'saveFailed' ? 'failed' : task.state };
}

export async function exportEggyBatch({ editor, batch, signal, updateItem, resume, retry, restore,
  original, known, delivery, pending, history, summary, setSummary, priorTaskId, setTargetId }: ExportBatchContext & {
  resume: boolean; retry: boolean; restore: boolean;
  original: RefObject<EggyTarget | undefined>;
  known: RefObject<Map<string, string>>;
  delivery: RefObject<EggyBatchDelivery>;
  pending?: BatchExportItem;
  history: ReturnType<typeof useExportLog>;
  summary?: EggyTask;
  setSummary(task?: EggyTask): void;
  priorTaskId: RefObject<string | undefined>;
  setTargetId(id: string): void;
}) {
  if (!resume) { original.current = undefined; known.current.clear(); }
  const target = await connectEggy(editor.projectPath, original.current, !!resume && !retry && !!pending?.task);
  original.current = target;
  setTargetId(editor.projectName + ' · ' + target.mapName + ' · ' + target.mapId);
  const images = await editor.refreshImages();
  if (target.overwrite) {
    const entries: { item: BatchExportItem; plan: Awaited<ReturnType<typeof deliveryPlan>> }[] = [];
    const previous = resume && !retry ? pending?.task : undefined;
    if (!previous) {
      setSummary(undefined);
      for (const item of batch) {
        signal.throwIfAborted();
        updateItem({ ...item, status: 'loading', message: '收集整批成图…' });
        try {
          const result = await window.documents.previewAsset(item.path, 'project');
          if (!result.ok) throw Error(result.error);
          const plan = await deliveryPlan(editor.strategy.validate(result.value.document), images, editor.projectId, target,
            undefined, step => history.log('收集界面与资源', step, '信息', item));
          entries.push({ item: { ...item, document: plan.snapshot, warnings: plan.warnings }, plan });
        } catch (error) {
          updateItem({ ...item, status: 'failed', message: String(error) });
        }
      }
      if (!entries.length) return;
    }
    if (!previous) history.log('核对贴图', target.workspaceImages ? '收集全工作区 UI 和皮肤，核对共享贴图' : '核对所选界面成图');
    const next = previous ? undefined : await planBatch(target, entries.map(e => e.plan), signal);
    const items = previous ? batch.filter(item => item.task?.id === previous.id) : entries.map(e => e.item);
    if (next) {
      setSummary(next.preview);
      const stats = next.preview.plan?.stats;
      if (stats) history.log('核对贴图', `去重后 ${stats.unique} 张，复用 ${stats.reused} 张，计划上传 ${stats.added + stats.replaced} 张`);
    }
    if (next) priorTaskId.current = next.request.action === 'resume' && !next.preview.autoResume ? next.request.taskId : undefined;
    const taskId = previous?.id ?? next!.request.taskId;
    const show = (result: EggyTask) => {
      setSummary(result);
      if (result.step) history.log(eggyStepLabel(result.step, '平台同步'), result.step);
      if (result.warnings && result.state !== 'running') history.log('平台提示', Object.values(result.warnings).join('\n'), '警告');
      for (const item of items) {
        const id = item.document?.id ?? '';
        const task = batchTask(result, item.name, id);
        const blocked = priorTaskId.current === taskId ? undefined : result.plan?.blocked[id];
        const missing = result.state === 'success' && (priorTaskId.current === taskId || !result.results?.[id]);
        updateItem({ ...item, task, status: blocked || missing ? 'failed' : result.state === 'success' ? 'succeeded'
          : result.state === 'running' ? 'waiting' : result.state === 'unknown' ? 'uncertain' : 'failed',
          message: blocked || (missing ? '原任务已恢复，当前设计未交付，请重新导出。' : task.message) });
      }
    };
    if (next?.request.action === 'resume' && !next.preview.autoResume) {
      show({ ...next.preview, taskId, state: 'unknown',
        phase: next.preview.state === 'failed' ? next.preview.phase ?? 'paused' : undefined });
      return;
    }
    signal.throwIfAborted();
    const action = restore ? 'restore' : summary?.taskId === taskId && canResumeEggy(summary) ? 'resume' : 'progress';
    let result = await sendEggy(next?.request ?? { action, target, taskId });
    while (result.state === 'running') {
      show(result);
      if (signal.aborted) {
        show({ taskId, state: 'unknown', message: '已停止等待，已投递批次仍可能执行。' });
        return;
      }
      await new Promise(resolve => setTimeout(resolve, 1200));
      result = await sendEggy({ action: 'progress', target, taskId });
    }
    show(result);
    return;
  }
  await runSequentialExport(batch, {
    eggy: true, signal: signal, onUpdate: updateItem,
    load: async path => {
      const result = await window.documents.previewAsset(path, 'project');
      if (!result.ok) throw new Error(result.error);
      const plan = await deliveryPlan(editor.strategy.validate(result.value.document), images, editor.projectId, target, known.current);
      if (plan.missing.some(g => !g.uses.some(u => u.key !== undefined))) throw new Error(`有 ${plan.missing.length} 张图片未配置地址，请先用单界面导出处理。\n${plan.warnings.join('\n')}`);
      delivery.current.remember(plan);
      return { snapshot: plan.snapshot, warnings: plan.warnings };
    },
    validationError: () => '',
    submit: async document => batchTask(await delivery.current.submit(target, document, signal), document.name),
    status: async task => batchTask(await delivery.current.status(target, task.id, signal), task.name),
  });
}
