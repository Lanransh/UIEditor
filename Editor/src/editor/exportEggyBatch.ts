import { type EggyTarget, type EggyTask } from '../shared/eggyExport';
import { canResumeEggy, canvasReplacement, connectEggy, type deliveryPlan, deliveryPlans, planBatch, sendEggy, taskMessage, taskNotice } from './eggyDelivery';
import { eggyStepLabel } from './EggyExportReport';
import type { BatchTask, BatchExportItem } from './batchExport';
import type { ExportBatchContext } from './exportBatchContext';
import type { RefObject } from 'react';
import type { useExportLog } from './ExportConsole';

function batchTask(task: EggyTask, name: string, documentId?: string): BatchTask {
  const message = [documentId && canvasReplacement(task, documentId), taskNotice(task) ?? taskMessage(task)].filter(Boolean).join(' · ');
  return { id: task.taskId, name, message,
    status: task.state === 'success' ? 'succeeded' : task.state === 'saveFailed' ? 'failed' : task.state };
}

export interface EggyBatchControls {
  resume: boolean; retry: boolean; restore: boolean;
  original: RefObject<EggyTarget | undefined>;
  pending?: BatchExportItem;
  history: ReturnType<typeof useExportLog>;
  summary?: EggyTask;
  setSummary(task?: EggyTask): void;
  priorTaskId: RefObject<string | undefined>;
  setTargetId(id: string): void;
}

export async function exportEggyBatch({ editor, batch, signal, updateItem, snapshot, resume, retry, restore,
  original, pending, history, summary, setSummary, priorTaskId, setTargetId }: ExportBatchContext & EggyBatchControls) {
  const target = await connectEggy();
  original.current = target;
  setTargetId(editor.projectName + ' · ' + target.mapName + ' · ' + target.mapId);
  const images = await editor.refreshImages();
  const entries: { item: BatchExportItem; plan: Awaited<ReturnType<typeof deliveryPlan>> }[] = [];
  const previous = resume && !retry ? pending?.task : undefined;
  if (!previous) {
    setSummary(undefined);
    const results = await deliveryPlans(batch, item => {
      updateItem({ ...item, status: 'loading', message: '收集整批成图…' });
      return editor.strategy.validate(snapshot.get(item.path));
    }, images, editor.projectId, () => signal.throwIfAborted(),
      (item, step) => history.log('收集界面与资源', step, '信息', item));
    results.forEach((result, index) => {
      const item = batch[index];
      if (!result.ok) return updateItem({ ...item, status: 'failed', message: result.error });
      const plan = result.value;
      entries.push({ item: { ...item, document: plan.snapshot, warnings: plan.warnings }, plan });
    });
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
  let result = await sendEggy({ ...(next?.request ?? { action, target, taskId }), monitorUploads: true });
  let stopping = false;
  while (result.state === 'running') {
    show(result);
    if (signal.aborted && !stopping) {
      if (!result.cancellable && !result.stopping) {
        show({ taskId, state: 'unknown', message: '当前阶段不支持终止上传，已提交的操作仍可能执行，请继续查询。' });
        return;
      }
      stopping = true;
      if (!result.stopping) {
        result = await sendEggy({ action: 'cancel', target, taskId });
        continue;
      }
    }
    await new Promise<void>(resolve => {
      const wake = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', wake);
        resolve();
      };
      const timer = setTimeout(wake, 1200);
      if (!stopping) signal.addEventListener('abort', wake, { once: true });
    });
    if (signal.aborted && !stopping) continue;
    result = await sendEggy({ action: 'progress', target, taskId });
  }
  show(result);
}
