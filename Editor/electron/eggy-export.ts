import { dirname, join } from 'node:path';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { allNodes } from '../src/shared/uiDocument';
import type { AttributeRow } from '../src/shared/eggyExport';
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
  const { projectId, mapId, mapName, pid, skinAttributes } = await post(workspace, 'target', {});
  if (!projectId || !mapId || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('Kit 未返回唯一地图窗口，请检查工程绑定。');
  return { workspace, projectId, mapId, mapName, pid, ...(skinAttributes === 1 && { skinAttributes }) };
}

function receiptFolder(runtime: string, target: EggyTarget) {
  return join(runtime, 'skin-uploads', createHash('sha256').update(JSON.stringify([target.workspace, target.projectId])).digest('hex'));
}
export async function skinReceipts(runtime: string, workspace: string, target: EggyTarget) {
  if (workspace !== target.workspace || !target.projectId) throw Error('工程已切换。');
  const dir = receiptFolder(runtime, target);
  const files = await readdir(dir).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
  const result: [string, string][] = [];
  for (const file of files) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const { projectId, taskId, receipt } = JSON.parse(await readFile(join(dir, file), 'utf8'));
    if (projectId === target.projectId && taskId && receipt?.sha256 + '.json' === file && /^custom:\/\/[A-Za-z0-9_-]+$/.test(receipt.uri))
      result.push([receipt.sha256, receipt.uri]);
  }
  return result;
}

function attributeMap(rows: AttributeRow[], nodes?: UINode[]) {
  if (!Array.isArray(rows)) throw Error('Kit 缺少节点 Attribute 读回结果。');
  const result = new Map<string, Record<string, string>>();
  for (const row of rows) {
    const { nodeId, attributes } = row;
    if (typeof nodeId !== 'string' || result.has(nodeId) || (nodes && !nodes.some(n => n.id === nodeId && ['EUIButton', 'EUIImage'].includes(n.className)))
      || Object.keys(row).length !== 2 || !attributes || typeof attributes !== 'object' || Array.isArray(attributes) || !Object.keys(attributes).length)
      throw Error('无效或重复的 Attribute 节点：' + nodeId);
    for (const [key, uri] of Object.entries(attributes)) {
      if (!key.trim() || key.includes('\0') || key.trim() !== key || typeof uri !== 'string' || !/^custom:\/\/[A-Za-z0-9_-]+$/.test(uri))
        throw Error(`${nodeId} / ${key} 需要自有图片完整地址。`);
    }
    result.set(nodeId, attributes);
  }
  return result;
}
const pending = new Map<string, { sha256?: string; attributes?: AttributeRow[] }>();
export async function eggySend(workspace: string, store: ImageAssetStore, request: EggyRequest, runtime?: string): Promise<EggyTask> {
  const { action, target, taskId } = request;
  if (!target || workspace !== target.workspace || !/^[\da-f-]{36}$/i.test(taskId)
    || !['task', 'retry-save', 'image', 'export'].includes(action)) throw new Error('工程或任务无效，请重新连接。');
  const { projectId, mapId, pid } = target;
  const payload = { projectId, mapId, pid, taskId };
  const key = JSON.stringify([workspace, projectId, mapId, pid, taskId]);
  if ((request.action === 'image' && request.generated) || (request.action === 'export' && request.attributes !== undefined)) {
    const actual = await eggyTarget(workspace);
    if (actual.skinAttributes !== 1 || actual.projectId !== projectId || actual.mapId !== mapId || actual.pid !== pid)
      throw Error('Kit 不支持节点 Attribute 或目标已切换。');
  }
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
    if (request.generated) {
      if (id || replace || !data?.startsWith('iVBORw0KGgo') || Buffer.from(data, 'base64').length > 8 * 1024 * 1024) throw Error('皮肤必须使用独立 PNG 上传。');
      pending.set(key, { sha256 });
    }
  }
  if (action === 'export') {
    const studs = new Set<string>();
    function check(node: UINode & { stud?: true }, depth = 0) {
      if (depth > 64) throw new Error('节点层级无效。');
      if (node.stud && node.className === 'EUIImage' && node.properties.Image) { studs.add(node.id); delete node.stud; }
      if (node.eggyImages) throw new Error('图片绑定尚未解析。');
      if (node.skinBinding) throw new Error('Kit 尚未确认节点 Attribute 写入及读回能力。');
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
    if (request.attributes !== undefined) {
      attributeMap(request.attributes, allNodes(root));
      if (studs.size || allNodes(root).some(n => eggyFields.some(k => String(n.properties[k]).startsWith('official://')))) throw Error('请先迁移旧图片。');
      Object.assign(payload, { documentId: input.id, attributes: request.attributes });
      pending.set(key, { attributes: request.attributes });
    }
    Object.assign(payload, { name, canvas, tree: root, source: scripts.source });
  }
  try {
    const task: EggyTask = await post(workspace, action, payload);
    if (task.taskId !== taskId || !['running','unknown','success','failed','saveFailed'].includes(task.state))
      throw new Error('Kit 任务回执不匹配。');
    const expected = pending.get(key);
    if (task.state === 'failed') pending.delete(key);
    if (expected && task.state === 'success') {
      if (expected.attributes) {
        if (!isDeepStrictEqual(attributeMap(expected.attributes), attributeMap(task.attributes!)))
          throw Error('Kit 节点 Attribute 读回不一致，请核对原任务。');
      } else {
        const receipt = task.receipt;
        if (!receipt || receipt.sha256 !== expected.sha256 || receipt.assetType !== 'Image' || !/^custom:\/\/[A-Za-z0-9_-]+$/.test(receipt.uri))
          throw Error('皮肤图片回执不匹配。');
        if (runtime) {
          const dir = receiptFolder(runtime, target);
          await mkdir(dir, { recursive: true });
          const temp = join(dir, taskId + '.tmp');
          await writeFile(temp, JSON.stringify({ projectId, taskId, receipt }));
          await rename(temp, join(dir, receipt.sha256 + '.json'));
        }
      }
    }
    if (task.state === 'success') pending.delete(key);
    return task;
  } catch (error) {
    if (error instanceof Rejected && (action === 'image' || action === 'export')) pending.delete(key);
    return { taskId, state: error instanceof Rejected && (action === 'image' || action === 'export') ? 'failed' : 'unknown',
      message: error instanceof Error ? error.message : String(error) };
  }
}
