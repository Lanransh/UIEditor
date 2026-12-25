import { prepareEggy, type EggyTarget, type EggyRequest, type EggyTask, type ImageGroup } from '../shared/eggyExport';
import { eggyUri, resolveImageAssets, type ImageAsset } from '../shared/imageAssets';
import { allNodes, findNode, type UIDocument } from '../shared/uiDocument';
import type { SkinRender } from '../shared/skinBinding';
import type { DocumentEditor } from './useDocumentEditor';
import { documentCommand } from './commands';

export async function connectEggy(workspace: string, original?: EggyTarget) {
  const result = await window.eggyKit.target();
  if (!result.ok) throw new Error(result.error);
  const target = result.value;
  if (target.workspace !== workspace || (original && (original.projectId !== target.projectId || original.mapId !== target.mapId || original.pid !== target.pid)))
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
  const bound = allNodes(document.root).some(n => n.skinBinding);
  if (!target?.skinAttributes) return prepareEggy(document, assets, project, known);
  let renders: SkinRender[] = [];
  if (bound) {
    const result = await window.imageAssets.skinImages(document);
    if (!result.ok) throw Error(result.error);
    renders = result.value;
    const receipts = await window.eggyKit.receipts(target);
    if (!receipts.ok) throw Error(receipts.error);
    for (const [hash, uri] of receipts.value) known.set(hash, uri);
  }
  return prepareEggy(document, assets, project, known, renders);
}

export function imageRequest(target: EggyTarget, group: ImageGroup): EggyRequest {
  if (group.blocked) throw new Error('原图缺失，请重新绑定。');
  const generated = group.uses.some(use => use.key !== undefined);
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

export function taskMessage(task: EggyTask) {
  const message = task.message || ({ running: '等待蛋仔世界编辑器写入…', failed: '导出失败', saveFailed: '保存地址失败',
    unknown: '结果未知，请继续查询原任务。', success: '已写入' })[task.state];
  return [message, task.canvasName && '画布 ' + task.canvasName, task.scriptPath && '脚本 ' + task.scriptPath].filter(Boolean).join(' · ');
}
