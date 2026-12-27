import { eggyBatch, prepareEggy, type EggyPlan, type EggyTarget, type EggyRequest, type EggyTask, type ImageGroup } from '../shared/eggyExport';
import { eggyUri, resolveImageAssets, type ImageAsset } from '../shared/imageAssets';
import { allNodes, findNode, type UIDocument } from '../shared/uiDocument';
import type { SkinRender } from '../shared/skinBinding';
import type { DocumentEditor } from './useDocumentEditor';
import { documentCommand } from './commands';
import { usesEggyView } from '../shared/eggyView';

export async function connectEggy(workspace: string, original?: EggyTarget, recoverBatch = false) {
  const result = await window.eggyKit.target();
  if (!result.ok) throw new Error(result.error);
  const target = result.value;
  const durable = recoverBatch && original?.overwrite === 1 && target.overwrite === 1;
  if (target.workspace !== workspace || (original && (original.workspace !== workspace || original.projectId !== target.projectId
    || original.mapId !== target.mapId || (!durable && original.pid !== target.pid))))
    throw new Error('原工程、地图或窗口已切换，请恢复原连接后继续。');
  return target;
}

export async function sendEggy(request: EggyRequest): Promise<EggyTask> {
  try {
    const result = await window.eggyKit.send(request);
    if (result.ok) return result.value;
    return { taskId: request.taskId, state: ['export','image'].includes(request.action) ? 'failed' : 'unknown', message: result.error };
  } catch (error) {
    return { taskId: request.taskId, state: 'unknown', message: String(error) };
  }
}

export async function deliveryPlan(document: UIDocument, assets: ImageAsset[], project: string, target?: EggyTarget, known = new Map<string, string>()) {
  if (!usesEggyView(document.scripts.source)) throw Error(document.name + ' 旧协议请先备份脚本并迁移到 CUIView，再导出。');
  if (target && (!target.overwrite || target.viewProtocol !== 1))
    throw Error('请升级 Kit 以支持 CUIView v1，再导出界面。');
  const checked = await window.eggyKit.preflight(document);
  if (!checked.ok) throw Error(checked.error);
  const bound = allNodes(document.root).some(n => n.skinBinding);
  if (!target?.skinAttributes) return prepareEggy(document, assets, project, known);
  let renders: SkinRender[] = [];
  if (bound) {
    if (!target.nativeSkin || !target.overwrite) throw Error('请升级 Kit 以支持静态皮肤图片写入和读回。');
    const result = await window.imageAssets.skinImages(document);
    if (!result.ok) throw Error(result.error);
    renders = result.value;
    if (target.overwrite) return prepareEggy(document, assets, project, new Map(), renders);
    const receipts = await window.eggyKit.receipts(target);
    if (!receipts.ok) throw Error(receipts.error);
    for (const [hash, uri] of receipts.value) known.set(hash, uri);
  }
  return prepareEggy(document, assets, project, known, renders);
}

export async function planBatch(target: EggyTarget, plans: Awaited<ReturnType<typeof deliveryPlan>>[], signal?: AbortSignal,
  automation?: { canvasIds?: Record<string, string> }) {
  const taskId = crypto.randomUUID();
  signal?.throwIfAborted();
  const request: EggyRequest = { action: 'plan', target, taskId, batch: eggyBatch(plans), canvasIds: automation?.canvasIds };
  let result = await sendEggy(request);
  signal?.throwIfAborted();
  const rebuilds = new Map<string, string>();
  if (result.candidates) {
    if (automation) return { preview: result, request };
    const canvasIds: Record<string, string> = {};
    for (const [uid, { name, ids, missingId }] of Object.entries(result.candidates)) {
      if (missingId && ids.length === 1 && ids[0] === 'rebuild-' + missingId) {
        rebuilds.set(uid, ids[0]);
        canvasIds[uid] = ids[0];
        continue;
      }
      const selected = ids.length === 1 ? ids[0] : ids.find(id =>
        window.confirm(`地图「${target.mapName}」有多个同名画布「${name}」。\n选择 ID ${id} 查看覆盖差异？取消可查看下一个候选。`));
      if (!selected) throw Error('未选择接管画布，未写入地图。');
      canvasIds[uid] = selected;
    }
    result = await sendEggy({ ...request, canvasIds });
    signal?.throwIfAborted();
    if (result.candidates) throw Error('候选画布已变化，请重新预检。');
  }
  if (result.resumeId) return { preview: result, request: { action: 'resume', target, taskId: result.resumeId } as EggyRequest };
  if (result.state !== 'success' || !result.planId || !result.digest || !result.plan) throw Error(result.message || 'Kit 预检失败');
  if (!automation) {
    const adoptions = result.plan.adoptions ?? {};
    for (const [uid, id] of rebuilds) {
      if (!adoptions[uid]?.rebuild || adoptions[uid].canvasId !== id)
        throw Error('重建目标已变化，请重新预检。');
    }
    const details: string[] = [];
    for (const [uid, item] of Object.entries(adoptions)) {
      if (item.rebuild) {
        if (!rebuilds.has(uid)) throw Error('重建目标已变化，请重新预检。');
        continue;
      }
      const bindings = result.plan!.changes.filter(row => row.documentId === uid && row.kind !== 'same').length;
      details.push([`${item.name} · ID ${item.canvasId} · 保留 ${item.nodes} 个节点`,
        `更新 ${item.properties.length} 个属性、${bindings} 个图片绑定`, ...item.properties.slice(0, 8)].join('\n'));
    }
    if (details.length && !window.confirm([`确认接管「${target.mapName}」中的画布？地图 ID ${target.mapId}`,
      ...details, '确认后将按当前设计写入，后续导出按画布 ID 更新。'].join('\n\n')))
      throw Error('已取消接管，未写入地图。');
  }
  return { preview: result, request: { action: 'apply', target, taskId, planId: result.planId, digest: result.digest } as EggyRequest };
}

export function imageRequest(target: EggyTarget, group: ImageGroup): EggyRequest {
  if (group.blocked) throw new Error('原图缺失，请重新绑定。');
  const generated = group.uses.some(use => use.key !== undefined);
  if (target.overwrite && generated) throw Error('请通过整批预检导出皮肤。');
  const source = !generated && group.assets.find(asset => asset.eggy?.path);
  return { target, taskId: crypto.randomUUID(), action: 'image', sha256: group.sha256,
    generated, replace: !generated && group.assets.some(asset => !!asset.eggy?.uri),
    ...(source ? { id: source.id } : { data: group.preview.split(',')[1] }) };
}

export async function bindGroup(editor: DocumentEditor, group: ImageGroup, uri: string, published?: string) {
  if (!eggyUri(uri)) throw new Error('未取得有效图片地址。');
  if (group.uses.length && group.uses.every(use => use.key !== undefined)) return;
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
  if (!group.uses.some(use => use.embedded)) return;
  editor.history.execute(documentCommand('保存蛋仔图片地址', value => {
    if (value.id !== editor.document.id) throw new Error('界面已切换，请返回原界面。');
    const next = structuredClone(resolveImageAssets(value, editor.inspectImages()));
    for (const use of group.uses) {
      if (!use.embedded) continue;
      const node = findNode(next.root, use.node);
      if (!node || node.properties[use.field] !== group.preview) throw new Error(use.path + ' 已变化，请重新核对。');
      node.eggyImages = { ...node.eggyImages, [use.field]: { uri, project: editor.projectId, sha256: group.sha256 } };
    }
    return next;
  }, editor.strategy));
}

export class EggyBatchDelivery {
  private plans = new WeakMap<UIDocument, Awaited<ReturnType<typeof deliveryPlan>>>();
  private uploads = new Map<string, UIDocument>();

  remember(plan: Awaited<ReturnType<typeof deliveryPlan>>) {
    this.plans.set(plan.snapshot, plan);
  }

  async submit(target: EggyTarget, document: UIDocument, signal: AbortSignal): Promise<EggyTask> {
    const plan = this.plans.get(document);
    if (!plan) throw Error('缺少批量导出快照，请重新选择界面。');
    if (signal.aborted) return { taskId: crypto.randomUUID(), state: 'failed', message: '队列已停止，未写入界面。' };
    const group = plan.missing[0];
    if (!group) return sendEggy({ target, taskId: crypto.randomUUID(), action: 'export', document, attributes: plan.attributes });
    const request = imageRequest(target, group);
    this.uploads.set(request.taskId, document);
    return this.advance(target, await sendEggy(request), signal);
  }

  async status(target: EggyTarget, taskId: string, signal: AbortSignal) {
    return this.advance(target, await sendEggy({ target, taskId, action: 'task' }), signal);
  }

  private async advance(target: EggyTarget, task: EggyTask, signal: AbortSignal): Promise<EggyTask> {
    const document = this.uploads.get(task.taskId);
    if (!document || task.state === 'unknown' || task.state === 'running') return task;
    this.uploads.delete(task.taskId);
    if (task.state !== 'success') return task;
    const plan = this.plans.get(document)!;
    if (task.receipt?.sha256 !== plan.missing[0].sha256) throw Error('成图上传回执不匹配。');
    plan.resolveGroup(plan.missing[0], task.receipt.uri);
    return this.submit(target, document, signal);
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
  if (!target.overwrite) return '当前 Kit 使用旧协议，请升级以支持整批预检。不会回收旧图。';
  if (target.deletion) return '自动回收已开启。保存并核验重开地图后，仅回收已获授权且核实独占的托管图片。';
  return '真实回收未启用，旧图保留。' + (target.deletionReason ?? '');
}

export async function verifyReopened(target: EggyTarget) {
  const current = await connectEggy(target.workspace);
  if (current.projectId !== target.projectId || current.mapId !== target.mapId || current.saveVerification !== 'reopen')
    throw Error('请重开原工程绑定的地图并检查 Kit 版本。');
  const result = await sendEggy({ action: 'verify-save', target: current, taskId: crypto.randomUUID() });
  if (result.state !== 'success' && result.message === '同名画布需选择并确认接管')
    throw Error('待核验的原画布已找不到。请重新导出对应界面以自动重建或确认接管同名画布，再保存并重开地图。');
  if (result.state !== 'success') throw Error(result.message || '未确认重开结果。');
  return { target: current, message: result.message };
}

export function taskMessage(task: EggyTask) {
  const message = task.message || ({ running: '等待蛋仔世界编辑器写入…', failed: '导出失败', saveFailed: '保存地址失败',
    unknown: '结果未知，请继续查询原任务。', success: '已写入' })[task.state];
  const s = task.plan?.stats;
  return [message, task.step, task.phase && '任务 ' + task.taskId, task.canvasName && '画布 ' + task.canvasName, task.scriptPath && '脚本 ' + task.scriptPath,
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
