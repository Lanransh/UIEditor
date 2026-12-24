import type { EggyTarget, EggyRequest, EggyTask, ImageGroup } from '../shared/eggyExport';
import { eggyUri, resolveImageAssets } from '../shared/imageAssets';
import { findNode } from '../shared/uiDocument';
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

export function imageRequest(target: EggyTarget, group: ImageGroup): EggyRequest {
  if (group.blocked) throw new Error('原图缺失，请重新绑定。');
  const source = group.assets.find(asset => asset.eggy?.path);
  return { target, taskId: crypto.randomUUID(), action: 'image', sha256: group.sha256,
    replace: group.assets.some(asset => !!asset.eggy?.uri),
    ...(source ? { id: source.id } : { data: group.preview.split(',')[1] }) };
}

export async function bindGroup(editor: DocumentEditor, group: ImageGroup, uri: string, published?: string) {
  if (!eggyUri(uri)) throw new Error('未取得有效图片地址。');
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

export function taskMessage(task: EggyTask) {
  const message = task.message || ({ running: '等待蛋仔世界编辑器写入…', failed: '导出失败', saveFailed: '保存地址失败',
    unknown: '结果未知，请继续查询原任务。', success: '已写入' })[task.state];
  return [message, task.canvasName && '画布 ' + task.canvasName, task.scriptPath && '脚本 ' + task.scriptPath].filter(Boolean).join(' · ');
}
