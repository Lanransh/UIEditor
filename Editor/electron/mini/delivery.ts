import { createHash } from 'node:crypto';
import { dirname } from 'node:path';
import { miniBase } from '../../src/shared/miniView';
import type { Project } from '../../src/shared/project';
import type { BakePreviewConfig } from '../../src/shared/imageAssets';
import type { Node } from './nodes';
import type { Presentation } from './presentation';

export async function deliverMini(project: Project, documentId: string, root: Node, presentation: Presentation,
  render: (config: BakePreviewConfig) => Promise<Buffer | null>, confirm: (paths: string[]) => Promise<boolean>) {
  async function request(payload: object) {
    const response = await fetch('http://127.0.0.1:34872/mini/ui', {
      method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ version: 1, root: dirname(project.path), projectId: project.manifest.id, ...payload }),
    }).catch(() => { throw Error('请在 Toolkit 打开同一 MiniStudio 工程，再重新导出。'); });
    if (response.status === 404) throw Error('请更新并重启 Toolkit 以支持 Mini UI 导出。');
    const result = await response.json();
    if (!response.ok) throw Error(result?.detail || 'Toolkit 拒绝了 Mini UI 导出。');
    return result;
  }

  const images = new Map<string, Buffer>();
  async function prepare({ bake, children, ...node }: Node): Promise<object> {
    const bytes = bake && await render(bake);
    const image = bytes ? createHash('sha256').update(bytes).digest('hex') : undefined;
    if (image && bytes) images.set(image, bytes);
    const items = [];
    for (const child of children) items.push(await prepare(child));
    return { ...node, image, children: items };
  }
  const tree = await prepare(root);
  const { missing } = await request({ operation: 'plan', hashes: [...images.keys()] });
  if (!Array.isArray(missing) || missing.some(hash => !images.has(hash))) throw Error('Toolkit 图片计划无效。');
  const payload = { operation: 'apply', documentId, tree, presentation: { ...presentation, base: miniBase },
    images: Object.fromEntries(missing.map(hash => [hash, images.get(hash)!.toString('base64')])) };
  let result = await request(payload);
  if (Array.isArray(result.collisions) && result.collisions.every((path: unknown) => typeof path === 'string')) {
    if (!await confirm(result.collisions)) throw Error('已取消接入 Mini 界面。');
    result = await request({ ...payload, confirmed: result.collisions });
  }
  if (typeof result.path !== 'string' || !result.path) throw Error('Mini 导出目标已变化或回执无效，请重新检查。');
  return result.path;
}
