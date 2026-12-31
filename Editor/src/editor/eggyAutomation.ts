import type { EggyRequest } from '../shared/eggyExport';
import type { UIDocument } from '../shared/uiDocument';
import type { DocumentEditor } from './useDocumentEditor';
import { connectEggy, deliveryPlans, planBatch, repairSummary, sendEggy } from './eggyDelivery';

// Kit keeps one frozen plan. Keep its application token inside this editor session.
export function createEggyExport() {
  let pending: { request: Extract<EggyRequest, { action: 'apply' }>; session: string; revision: number } | undefined;

  return async (editor: DocumentEditor, args: Record<string, unknown>, session: string, verify: () => void) => {
    const operation = args.operation ?? 'plan';
    const revision = editor.history.inspect().revision;
    const plan = operation === 'apply' ? pending : undefined;
    if (operation === 'apply' && (!plan || plan.request.taskId !== args.taskId
      || plan.session !== session || plan.revision !== revision))
      throw Error('预检已失效或已投递，请先查询原任务，设计变化后重新预检。');
    if (operation === 'plan') pending = undefined;
    const target = plan?.request.target ?? await connectEggy();
    verify();

    if (operation === 'verify-save') {
      if (target.saveVerification !== 'reopen') throw Error('Kit 不支持保存重开核验。');
      const taskId = String(args.taskId);
      const current = await sendEggy({ action: 'progress', target, taskId });
      if (current.phase !== 'waitingSave' || current.state !== 'success')
        throw Error(current.message || '请先确认原任务已写入并等待保存。');
      verify();
      const task = await sendEggy({ action: operation, target, taskId });
      return { operation, target, task };
    }
    if (operation === 'progress' || operation === 'resume') {
      if (operation === 'resume') pending = undefined;
      const task = await sendEggy({ action: operation, target, taskId: String(args.taskId) });
      return { operation, target, task, repairSummary: repairSummary(task.plan) };
    }
    if (editor.assetConfigurationDirty) throw Error('请先保存或放弃图片资产属性修改。');
    if (plan) {
      // A lost response must be resolved via progress, never by starting a second job.
      if (pending !== plan || editor.history.inspect().revision !== revision)
        throw Error('预检已失效或已投递，请先查询原任务。');
      pending = undefined;
      const task = await sendEggy(plan.request);
      return { operation, target, task, repairSummary: repairSummary(task.plan) };
    }
    if (operation !== 'plan') throw Error('无效的导出操作。');
    if (!args.documentIds && !editor.hasDocument) throw Error('请打开界面或指定项目界面 UUID。');
    const documents: UIDocument[] = args.documentIds
      ? await window.automation.invoke('file:eggy-export', args.documentIds)
      : [structuredClone(editor.history.inspect().state)];
    const assets = await editor.refreshImages();
    verify();
    const plans = [], failures = [];
    const results = await deliveryPlans(documents, doc => editor.strategy.validate(doc), assets, editor.projectId, verify);
    for (const [index, result] of results.entries()) {
      const document = documents[index];
      if (result.ok) plans.push(result.value);
      else failures.push({ documentId: document.id, name: document.name, preflight: 'failed', delivery: 'notSent', reason: result.error });
    }
    if (!plans.length) return { operation, target, pages: failures, canApply: false };
    const { preview, request } = await planBatch(target, plans, undefined,
      { canvasIds: args.canvasIds as Record<string, string> | undefined });
    verify();
    const pages = [...plans.map(({ snapshot, warnings }) => ({ documentId: snapshot.id, name: snapshot.name, preflight: 'passed', warnings })), ...failures];
    if (request.action === 'resume') {
      const recovery = preview.autoResume ? '可续跑同一快照的原任务。' : '原任务只恢复冻结快照，当前设计尚未交付，请恢复后重新预检。';
      return { operation, target, pages, canApply: false, recovery, repairSummary: repairSummary(preview.plan),
        task: { ...preview, taskId: request.taskId } };
    }
    // Do not silently submit a partial selection when Kit blocks one of the pages.
    if (request.action === 'apply' && preview.plan && !Object.keys(preview.plan.blocked).length)
      pending = { request, session, revision };
    const { planId: _, digest: __, ...task } = preview;
    return { operation, target, pages, canApply: !!pending, task, repairSummary: repairSummary(task.plan) };
  };
}
