import { dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { projectStrategy } from '../src/editor/roblox';
import { eggyFields, eggyUri } from '../src/shared/imageAssets';
import type { EggyRequest, EggyTarget, EggyTask } from '../src/shared/eggyExport';
import type { ImageAssetStore } from './image-assets';
import type { UINode } from '../src/shared/uiDocument';

class Rejected extends Error {}

async function post(workspace: string, action: string, fields: object) {
  const response = await fetch('http://127.0.0.1:34872/ui/' + action, {
    method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root: dirname(workspace), ...fields }), signal: AbortSignal.timeout(15000),
  }).catch(() => { throw new Error('无法连接 Kit，请打开 Kit、绑定地图并检查 SE 编辑窗口。'); });
  const value = await response.json();
  if (!response.ok) {
    const message = value.detail || 'Kit 请求失败 ' + response.status;
    if (response.status >= 500 || response.status === 408) throw new Error(message);
    throw new Rejected(message);
  }
  return value;
}

export async function eggyTarget(workspace: string): Promise<EggyTarget> {
  const { projectId, mapId, mapName, pid } = await post(workspace, 'target', {});
  if (!projectId || !mapId || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Kit 未返回唯一地图窗口，请检查工程绑定。');
  return { workspace, projectId, mapId, mapName, pid };
}

export async function eggySend(workspace: string, store: ImageAssetStore, request: EggyRequest): Promise<EggyTask> {
  const { action, target, taskId } = request;
  if (!target || workspace !== target.workspace || !/^[\da-f-]{36}$/i.test(taskId)
    || !['task', 'retry-save', 'image', 'export'].includes(action)) throw new Error('工程或任务无效，请重新连接。');
  const { projectId, mapId, pid } = target;
  const payload = { projectId, mapId, pid, taskId };
  if (action === 'image') {
    const { sha256, id, data, replace } = request;
    if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('图片版本无效。');
    if (id) {
      const asset = (await store.list()).find(item => item.id === id);
      if (!asset?.eggy?.path || asset.eggy.sha256 !== sha256) throw new Error('项目图片缺失或已更新，请刷新。');
      Object.assign(payload, { id, path: asset.eggy.path, sha256, replace });
    } else {
      if (!data || data.length > 14 * 1024 * 1024 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)
        || createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex') !== sha256) throw new Error('图片数据或版本无效。');
      Object.assign(payload, { data, sha256, replace });
    }
  }
  if (action === 'export') {
    const studs = new Set<string>();
    function check(node: UINode & { stud?: true }, depth = 0) {
      if (depth > 64) throw new Error('节点层级无效。');
      if (node.stud && node.className === 'EUIImage' && node.properties.Image) { studs.add(node.id); delete node.stud; }
      if (node.eggyImages) throw new Error('图片绑定尚未解析。');
      for (const key of eggyFields) if (Object.hasOwn(node.properties, key)) eggyUri(node.properties[key] as string);
      node.children.forEach(child => check(child, depth + 1));
    }
    const input = structuredClone(request.document);
    check(input.root);
    const { name, canvas, root, scripts } = projectStrategy('eggy').validate(input);
    function mark(node: UINode) {
      if (studs.has(node.id)) Object.assign(node, { stud: true });
      node.children.forEach(mark);
    }
    mark(root);
    Object.assign(payload, { name, canvas, tree: root, source: scripts.source });
  }
  try {
    const task: EggyTask = await post(workspace, action, payload);
    if (task.taskId !== taskId || !['running','unknown','success','failed','saveFailed'].includes(task.state))
      throw new Error('Kit 任务回执不匹配。');
    return task;
  } catch (error) {
    return { taskId, state: error instanceof Rejected && (action === 'image' || action === 'export') ? 'failed' : 'unknown',
      message: error instanceof Error ? error.message : String(error) };
  }
}
