import { eggyBatch, prepareEggy, type EggyPlan, type EggyTarget, type EggyRequest, type EggyTask, type ImageGroup } from '../shared/eggyExport';
import { eggyUri, type ImageAsset } from '../shared/imageAssets';
import { allNodes, type UIDocument } from '../shared/uiDocument';
import type { Result } from '../shared/project';
import type { SkinRender } from '../shared/skinBinding';
import type { DocumentEditor } from './useDocumentEditor';
import { usesEggyView } from '../shared/eggyView';

export async function connectEggy() {
  const result = await window.eggyKit.target();
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

export async function sendEggy(request: EggyRequest): Promise<EggyTask> {
  try {
    const result = await window.eggyKit.send(request);
    if (result.ok) return result.value;
    return { taskId: request.taskId, state: request.action === 'image' ? 'failed' : 'unknown', message: result.error };
  } catch (error) {
    return { taskId: request.taskId, state: 'unknown', message: String(error) };
  }
}

// Only a Kit report identifies a resumable phase. A lost response needs progress first.
export function canResumeEggy(task?: EggyTask) {
  return task?.state === 'unknown' && ['paused', 'running', 'repair'].includes(task.phase ?? '');
}

export async function deliveryPlan(document: UIDocument, assets: ImageAsset[], project: string,
  onStep?: (step: string) => void, batchId?: string) {
  if (!usesEggyView(document.scripts.source)) throw Error(document.name + ' 旧协议请先备份脚本并迁移到 CUIView，再导出。');
  onStep?.('正在检查界面初始化和脚本');
  const checked = await window.eggyKit.preflight(document);
  if (!checked.ok) throw Error(checked.error);
  const bound = allNodes(document.root).some(n => n.imageResources?.length || n.skinBinding || n.assetBindings);
  let renders: SkinRender[] = [];
  if (bound) {
    onStep?.('正在读取原图并生成皮肤图片');
    const result = await window.imageAssets.skinImages(document, true, batchId);
    if (!result.ok) throw Error(result.error);
    renders = result.value;
    onStep?.(`正在核对 ${renders.length} 个图片绑定并去重`);
  }
  return prepareEggy(document, assets, project, renders);
}

export async function deliveryPlans<T>(items: T[], read: (item: T) => UIDocument, assets: ImageAsset[], project: string,
  verify: () => void, onStep?: (item: T, step: string) => void) {
  const results: Result<Awaited<ReturnType<typeof deliveryPlan>>>[] = [];
  const id = items.length > 1 ? crypto.randomUUID() : undefined;
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      verify();
      const index = cursor++, item = items[index];
      try {
        const value = await deliveryPlan(read(item), assets, project, step => onStep?.(item, step), id);
        results[index] = { ok: true, value };
      } catch (error) {
        results[index] = { ok: false, error: String(error) };
      }
    }
  }
  try {
    // Drain in-flight screenshots on cancellation before releasing the snapshot.
    const workers = await Promise.allSettled(Array.from({ length: Math.min(3, items.length) }, worker));
    for (const result of workers) if (result.status === 'rejected') throw result.reason;
    verify();
    return results;
  } finally {
    if (id) await window.eggyKit.finishImages(id);
  }
}

export async function planBatch(target: EggyTarget, plans: Awaited<ReturnType<typeof deliveryPlan>>[], signal?: AbortSignal,
  automation?: { canvasIds?: Record<string, string> }) {
  const taskId = crypto.randomUUID();
  signal?.throwIfAborted();
  const request: EggyRequest = { action: 'plan', target, taskId, batch: eggyBatch(plans), canvasIds: automation?.canvasIds };
  let result = await sendEggy(request);
  signal?.throwIfAborted();
  const canvasIds = { ...automation?.canvasIds };
  const multiple = new Set<string>();
  if (result.candidates) {
    if (result.resumeId || result.state === 'unknown' || !Object.keys(result.candidates).length)
      throw Error(result.message || '候选画布状态异常，请核对原任务。');
    if (automation) {
      const ambiguous = Object.entries(result.candidates).filter(([, c]) => c.ids.length > 1);
      if (ambiguous.length) return { preview: { ...result, candidates: Object.fromEntries(ambiguous) }, request };
    }
    for (const [uid, { name, ids, missingId }] of Object.entries(result.candidates)) {
      if (Object.hasOwn(canvasIds, uid) || ids.some(id => id.startsWith('rebuild-')
        && (!missingId || ids.length !== 1 || id !== 'rebuild-' + missingId)))
        throw Error('候选画布已变化，请重新预检。');
      if (ids.length > 1) multiple.add(uid);
      const selected = ids.length === 1 ? ids[0] : ids.find(id =>
        window.confirm(`地图「${target.mapName}」有多个同名画布「${name}」。\n按 UIEditor 设计覆盖 ID ${id}？取消可查看下一个候选。`));
      if (!selected) throw Error('未选择画布，未写入地图。');
      canvasIds[uid] = selected;
    }
    result = await sendEggy({ ...request, canvasIds });
    signal?.throwIfAborted();
    if (result.candidates) throw Error('候选画布已变化，请重新预检。');
  }
  if (result.resumeId) {
    const autoResume = result.state === 'failed' && result.autoResume === true;
    return { preview: { ...result, autoResume }, request: { action: 'resume', target, taskId: result.resumeId } as EggyRequest };
  }
  if (result.state !== 'success' || !result.planId || !result.digest || !result.plan) throw Error(result.message || 'Kit 预检失败');
  const adoptions = result.plan.adoptions ?? {};
  for (const [uid, id] of Object.entries(canvasIds)) {
    const item = adoptions[uid];
    if (result.plan.blocked?.[uid]) continue;
    if (id.startsWith('rebuild-') && (!item?.rebuild || item.canvasId !== id))
      throw Error('重建目标已变化，请重新预检。');
    if (item?.canvasId !== id) throw Error('选定画布已变化，请重新预检。');
  }
  for (const [uid, item] of Object.entries(adoptions)) {
    if (item.rebuild && canvasIds[uid] !== item.canvasId) throw Error('重建目标已变化，请重新预检。');
    if (!item.rebuild && !item.automatic && !canvasIds[uid]) throw Error('缺少画布选择，请重新预检。');
    if (!item.replaceExisting) continue;
    const warning = `「${item.name}」结构不匹配，将重建并替换画布 ID ${item.canvasId}。画布和节点 ID 将变化，请核对外部引用。`;
    if (automation) result.warnings = { ...result.warnings, ['replacement-' + uid]: warning };
    else if (multiple.has(uid) && !window.confirm(warning + '\n继续覆盖？')) throw Error('已取消重建，未写入地图。');
  }
  return { preview: result, request: { action: 'apply', target, taskId, planId: result.planId, digest: result.digest } as EggyRequest };
}

export function imageRequest(target: EggyTarget, group: ImageGroup): EggyRequest {
  if (group.uses.length) throw Error('请通过整批预检导出皮肤。');
  const source = group.assets.find(asset => asset.eggy?.path);
  return { target, taskId: crypto.randomUUID(), action: 'image', sha256: group.sha256,
    replace: group.assets.some(asset => !!asset.eggy?.uri),
    ...(source ? { id: source.id } : { data: group.preview.split(',')[1] }) };
}

export async function bindGroup(editor: DocumentEditor, group: ImageGroup, uri: string, published?: string) {
  if (!eggyUri(uri)) throw new Error('未取得有效图片地址。');
  if (group.uses.length) return;
  const current = await editor.refreshImages();
  for (const source of group.assets) {
    const asset = current.find(a => a.id === source.id);
    if (!asset?.eggy || asset.eggy.sha256 !== group.sha256 || asset.eggy.project !== editor.projectId)
      throw new Error(source.name + ' 已移动到其他工程、删除或更新，请核对。');
    if (asset.eggy.uri === uri) continue;
    if (asset.id === published) throw new Error(asset.name + ' 尚未读到 Kit 写入的 Meta，请核对后重试保存。');
    await editor.configureImage({ id: asset.id, name: asset.name, tags: asset.tags, robloxId: asset.robloxId,
      project: editor.projectId, sha256: group.sha256, eggyUri: uri });
  }
}

export function repairSummary(plan?: EggyPlan) {
  if (!plan?.repairs || !Object.keys(plan.repairs).length) return;
  const hashes = new Set(Object.keys(plan.repairs));
  const bindings = plan.changes.filter(row => hashes.has(row.sha256));
  const uploads = plan.stats.added + plan.stats.replaced;
  return {
    uploads, repairs: hashes.size, bindings: bindings.length,
    message: `预计上传 ${uploads} 张，其中补传 ${hashes.size} 张，涉及 ${bindings.length} 处绑定。补传保留旧图，旧图恢复后可能存在重复图片。`,
  };
}

export function retirementMessage(target: EggyTarget) {
  if (target.deletion && target.workspaceImages && target.retirementProtocol === 2)
    return '保存并核验重开地图后，才会复查并回收无引用的受管图片。未选页面仍在使用的旧图会保留。';
  if (target.deletion && target.workspaceImages) return '导出成功后自动清理本游戏 UI 导出目录内工作区未引用的托管图片，含公共图。旧地图引用不阻止删除，请先同步 Git 并保存其他页面。';
  if (target.deletion) return '自动回收已开启。保存并核验重开地图后，仅回收已获授权且核实独占的托管图片。';
  return '真实回收未启用，旧图保留。' + (target.deletionReason ?? '');
}

export async function verifyReopened(taskId?: string) {
  const current = await connectEggy();
  const result = await sendEggy({ action: 'verify-save', target: current, taskId: taskId ?? crypto.randomUUID() });
  if (result.state !== 'success' && result.message === '同名画布需选择并确认接管')
    throw Error('待核验的原画布已找不到。请重新导出对应界面，唯一同名画布会自动覆盖，多个同名时需选择。完成后请保存并重开地图。');
  if (result.state !== 'success') throw Error(result.message || '未确认重开结果。');
  return { target: current, message: result.message, verified: result.phase === 'verified' };
}

export function canvasReplacement(task: EggyTask, id: string) {
  const row = task.results?.[id];
  if (!row?.replacedCanvasId) return '';
  const next = row.record?.ids?.[0];
  return `${row.canvasName ?? id} 已重建，画布 ID ${row.replacedCanvasId} → ${next ?? '未返回新 ID'}，请核对外部引用。`;
}

export function taskNotice(task: EggyTask) {
  if (task.state !== 'unknown' && task.state !== 'failed') return;
  const message = task.message ?? '';
  const retry = canResumeEggy(task) ? '点击“重新核验并继续”' : '重试';
  const receipts = task.uploaded ? ` 已收到 ${task.uploaded} 张图片的上传回执。` : '';
  if (message.includes('[EDITOR_BUSY]')) {
    return (task.resumeId ? '上次导出时，' : '') + 'SE 窗口忙，无法确认目标地图。请确认地图已打开，等窗口恢复响应后' + retry + '。' + receipts;
  }
  if (message.includes('图片暂不可见')) {
    const records = task.receiptFiles?.length ? '请将下方文件路径和任务信息发给维护者' : '未能定位记录文件，请将任务信息发给维护者';
    return 'Kit 导出记录显示图片已上传，但 SE 查不到这张图，旧任务无法继续。请与共建成员确认是否删除过贴图。'
      + '若未删除，请等同步完成后' + retry + '。若已删除，' + records + '，解除旧任务后重新导出。请勿删除整份 JSON。';
  }
}

export function taskMessage(task: EggyTask) {
  const message = task.message || ({ running: '等待蛋仔世界编辑器写入…', failed: '导出失败', saveFailed: '保存地址失败',
    unknown: '结果未知，请继续查询原任务。', success: '已写入' })[task.state];
  const s = task.plan?.stats;
  return [message, ...(task.receiptFiles ?? []), task.step, task.phase && '任务 ' + task.taskId, task.canvasName && '画布 ' + task.canvasName, task.scriptPath && '脚本 ' + task.scriptPath,
    s && `预计收集 ${s.collected} · 去重 ${s.unique} · 复用 ${s.reused} · 新增 ${s.added} · 替换 ${s.replaced} · 可回收 ${s.recyclable} · 写入 ${s.writes} · 解绑 ${s.unbinds}`,
    repairSummary(task.plan)?.message,
    ...(task.scripts ?? []).map(s => [s.path, s.intent ? '写入' : '复用', s.readback ?? '待读回'].join(' ')),
    ...Object.entries(task.integration ?? {}).map(([id, checks]) => {
      const page = task.scripts?.find(s => s.documentId === id)?.cls ?? id;
      const labels = {verified:'已核对',issue:'发现问题',unknown:'无法判定'};
      return page + ' 接入检查 ' + checks.map(c => [c.check, labels[c.status], c.reason, c.path].join(' ')).join(' / ');
    }),
    task.uploaded !== undefined && '已获上传回执 ' + task.uploaded,
    task.deleted && '已确认回收 ' + task.deleted.length, ...Object.values(task.warnings ?? {})].filter(Boolean).join(' · ');
}
