import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectStrategy } from '../src/editor/strategy';
import type { UINode } from '../src/shared/uiDocument';

import type { ProjectStyle } from '../src/editor/styleLibrary';
export const stylePath = 'styles/components.json';

function validated(style: ProjectStyle, strategy: ProjectStrategy): ProjectStyle {
  const name = style?.name;
  if (typeof name !== 'string' || !name.trim() || name.length > 80) throw Error('样式名称须为 1–80 个字符。');
  const doc = strategy.createDocument();
  doc.root.children = [style.node];
  const node = strategy.validate(doc).root.children[0];
  if (strategy.nodes[node.className].category !== 'object') throw Error('请选择可显示的控件。');
  return { name: name.trim(), node };
}

export async function readStyles(root: string, strategy: ProjectStrategy): Promise<ProjectStyle[]> {
  const path = join(root, stylePath);
  let raw: string;
  try {
    if (!(await lstat(join(root, 'styles'))).isDirectory() || !(await lstat(path)).isFile()) throw Error('项目样式必须使用工程内的普通目录与文件。');
    raw = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !Array.isArray(data.items)) throw Error('项目样式格式无效。');
  const items: ProjectStyle[] = data.items.map((item: ProjectStyle) => validated(item, strategy));
  if (new Set(items.map(item => item.name)).size !== items.length) throw Error('项目样式名称重复。');
  return items;
}

const writing = new Set<string>();
export async function changeStyle(root: string, strategy: ProjectStrategy, name: string, node?: UINode, previous?: UINode) {
  if (writing.has(root)) throw Error('正在保存项目样式，请稍后重试。');
  writing.add(root);
  try {
    const items = await readStyles(root, strategy);
    const next = node && validated({ name, node }, strategy);
    const index = items.findIndex(item => item.name === (next?.name ?? name));
    if (index >= 0 && !previous) throw Error('同名样式已存在，请复用或明确更新该样式。');
    if (previous && JSON.stringify(items[index]?.node) !== JSON.stringify(previous)) throw Error('样式已变化，请刷新后重试。');
    if (next) items.splice(index < 0 ? items.length : index, index < 0 ? 0 : 1, next);
    else if (previous) items.splice(index, 1);
    else throw Error('缺少样式节点。');
    await mkdir(join(root, 'styles'), { recursive: true });
    const path = join(root, stylePath), temp = path + '.' + randomUUID();
    try {
      await writeFile(temp, JSON.stringify({ version: 1, items }, null, 2) + '\n', { flag: 'wx' });
      await rename(temp, path);
    } finally { await unlink(temp).catch(() => {}); }
    return items;
  } finally { writing.delete(root); }
}
