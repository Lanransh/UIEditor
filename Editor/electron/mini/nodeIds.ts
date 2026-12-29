import { mkdir, readFile, readdir, rename, writeFile, unlink, open, mkdtemp, rm, lstat } from 'node:fs/promises';
import { join, dirname, relative, sep } from 'node:path';
import { baseKey, folderKey, modulePath, readIndex, stageClient, uiKey, viewKey, windowsText } from './client';
import type { Presentation } from './presentation';
import { textureDirectory } from './package';

interface Reservation { name: string; documentId?: string; start: number; size: number; installed?: boolean; presentation?: 'onlineReward' | 'custom'; ids?: Record<string, number> }
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
async function occupiedIds(root: string) {
  const used = new Map<number, Set<string>>();
  const record = (id: number, path: string) => {
    if (!Number.isSafeInteger(id) || id < 1100 || id >= 10000) return;
    const at = relative(root, path).split(sep);
    const owner = (at[0].toLowerCase() === 'startergui' ? at.slice(0, 2) : at).join('/').replace(/\.json$/i, '').toLowerCase();
    const owners = used.get(id) ?? new Set<string>();
    used.set(id, owners.add(owner));
  };
  async function walk(dir: string) {
    const items = await readdir(dir, { withFileTypes: true });
    for (const item of items) {
      const path = join(dir, item.name);
      if (item.isDirectory()) await walk(path);
      else if (item.isFile() && item.name.endsWith('.json')) {
        const data = JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''));
        record(Number(data?.NodeId), path);
      } else if (item.isFile() && item.name === 'childrenIndex') {
        for (const line of (await readFile(path, 'utf8')).split(/\r?\n/)) {
          const match = /^(\d+);(.+)$/.exec(line.trim());
          if (match) record(Number(match[1]), join(dir, match[2]));
        }
      }
    }
  }
  try { await readdir(root); } catch (error) { if (missing(error)) return used; throw error; }
  await walk(root);
  return used;
}

async function exists(path: string) {
  try { await lstat(path); return true; } catch (error) { if (missing(error)) return false; throw error; }
}

async function installFiles(root: string, workspace: string, files: Map<string, Buffer>, targets: string[]) {
  const stage = await mkdtemp(join(workspace, '.mini-export-'));
  const undo: (() => Promise<void>)[] = [];
  let cleanup = true;
  try {
    for (const [path, data] of files) {
      const staged = join(stage, 'new', path);
      await mkdir(dirname(staged), { recursive: true });
      const content = /(?:\.(?:json|lua|meta)|\/childrenIndex)$/.test(path) ? windowsText(data.toString()) : data;
      await writeFile(staged, content, { flag: 'wx' });
    }
    for (const [i, path] of targets.entries()) {
      const target = join(root, path), staged = join(stage, 'new', path);
      const backup = join(stage, 'backup-' + i);
      if (await exists(target)) {
        await rename(target, backup);
        undo.push(() => rename(backup, target));
      }
      if (await exists(staged)) {
        await mkdir(dirname(target), { recursive: true });
        await rename(staged, target);
        undo.push(() => rename(target, staged));
      }
    }
  } catch (error) {
    cleanup = false;
    for (const restore of undo.reverse()) await restore();
    cleanup = true;
    if ((error as NodeJS.ErrnoException).path) throw Error('Mini 文件提交失败，已回退。' + String(error));
    throw error;
  } finally {
    if (cleanup) await rm(stage, { recursive: true, force: true });
  }
}

export async function writeMiniExport(workspace: string, name: string, documentId: string, keys: string[], build: (ids: ReadonlyMap<string, number>) => Promise<Map<string, Buffer>>,
  presentation?: Presentation, confirmReplacement?: (paths: string[]) => Promise<boolean>) {
  return commitMini(workspace,name,documentId,keys,build,presentation,confirmReplacement);
}

export async function installMiniBase(workspace:string) {
  await commitMini(workspace,'@framework','',[baseKey]);
}

async function commitMini(workspace:string, name:string, documentId:string, keys:string[],
  build?: (ids: ReadonlyMap<string, number>) => Promise<Map<string, Buffer>>,
  presentation?: Presentation, confirmReplacement?: (paths:string[]) => Promise<boolean>) {
  const file = join(workspace, 'mini-node-batches.json'), lockPath = file + '.lock';
  const lock = await open(lockPath, 'wx').catch(error => {
    if (error.code === 'EEXIST') throw new Error('Mini 节点批次正在分配。若编辑器异常退出，请检查 mini-node-batches.json.lock。');
    throw error;
  });
  const root = dirname(workspace);
  const starter = 'StudioNodes/ServiceNodes/StarterGui/';
  const node = starter + name;
  const assets = 'Assets/' + textureDirectory(name);
  try {
    let original: string | undefined;
    try { original = await readFile(file, 'utf8'); } catch (error) { if (!missing(error)) throw error; }
    const ranges: Reservation[] = original === undefined ? [] : JSON.parse(original);
    const valid = (r: Reservation) => r && typeof r.name === 'string' && Number.isInteger(r.start / 100) &&
      Number.isInteger(r.size / 100) && r.start >= 1100 && r.size > 0 && r.start + r.size <= 10000;
    if (!Array.isArray(ranges) || !ranges.every(valid)) throw new Error('Mini 节点批次记录无效。');
    const key = name.toLowerCase();
    const previousReservation = ranges.find(range => range.name.toLowerCase() === key);
    if (previousReservation?.documentId !== undefined && previousReservation.documentId !== documentId) {
      throw new Error('导出名称 ' + name + ' 已属于其他文档，请更改界面名称后重试。');
    }
    const owned = new Set<string>();
    const shared = new Set([baseKey,uiKey,folderKey]);
    if (presentation) {
      keys = [...keys,baseKey,viewKey(presentation.view)];
      for (const key of [uiKey,folderKey]) {
        const path = join(root,modulePath(key)+'.json');
        if (!await exists(path)) {
          keys.push(key);
          continue;
        }
        const range = ranges.find(range => range.ids?.[key] !== undefined);
        if (range?.ids) {
          const node = JSON.parse((await readFile(path,'utf8')).replace(/^\uFEFF/,''));
          // A recreated game folder must pass stageClient's existing-directory checks.
          if (String(node.NodeId) !== String(range.ids[key])) delete range.ids[key];
          else keys.push(key);
        }
      }
    }
    const used = await occupiedIds(join(dirname(workspace), 'StudioNodes', 'ServiceNodes'));
    const owner = 'startergui/' + key;
    const ids = new Map<string, number>();
    const claimed = new Set<number>();
    const available: { id: number; range: Reservation }[] = [];
    for (const range of ranges) {
      const ours = range.name.toLowerCase() === key;
      const assigned = new Set<number>();
      const moduleOwners = new Map<number, string>();
      if (range.ids !== undefined && (!range.ids || typeof range.ids !== 'object' || Array.isArray(range.ids))) throw new Error('Mini 节点映射无效。');
      for (const [node, id] of Object.entries(range.ids ?? {})) {
        if (!Number.isInteger(id) || id < range.start || id >= range.start + range.size || assigned.has(id) || (ours && ids.has(node))) throw new Error('Mini 节点映射无效。');
        assigned.add(id);
        if (node.startsWith('module:') && (ours || (shared.has(node) && keys.includes(node)))) {
          moduleOwners.set(id, modulePath(node).slice('StudioNodes/ServiceNodes/'.length).toLowerCase());
        }
        if (ours || shared.has(node)) {
          ids.set(node,id);
          owned.add(node);
        }
      }
      for (let id = range.start; id < range.start + range.size; id++) {
        if (claimed.has(id)) throw new Error('Mini 节点批次重叠。');
        claimed.add(id);
        if (!ours && !moduleOwners.has(id)) continue;
        const owners = used.get(id);
        if (owners && (owners.size !== 1 || !owners.has(moduleOwners.get(id) ?? owner))) {
          if (assigned.has(id)) throw new Error('Mini 节点编号 ' + id + ' 与游戏工程冲突。');
          continue;
        }
        if (ours && !assigned.has(id)) available.push({ id, range });
      }
    }
    const fresh = keys.filter(k => !ids.has(k));
    for (let start = 1100; available.length < fresh.length && start < 10000; start += 100) {
      const batch = Array.from({ length: 100 }, (_, i) => start + i);
      if (batch.some(id => claimed.has(id) || used.has(id))) continue;
      const range: Reservation = { name, start, size: 100 };
      ranges.push(range);
      for (const id of batch) available.push({ id, range });
    }
    if (available.length < fresh.length) throw new Error('MiniStudio 批次 11–99 中没有足够的空位。');
    fresh.forEach((node, i) => {
      const { id, range } = available[i];
      (range.ids ??= {})[node] = id;
      ids.set(node, id);
    });
    const ledger = relative(root, file);
    if (!build) {
      const files = new Map<string,Buffer>();
      const targets = await stageClient(root,undefined,files,ids,owned);
      files.set(ledger,Buffer.from(JSON.stringify(ranges,null,2)+'\n'));
      await installFiles(root,workspace,files,[...targets,ledger]);
      return join(root,modulePath(baseKey)+'.lua');
    }
    const index = starter + 'childrenIndex';
    const recovered = new Map<string,Buffer>();
    const previous = await readIndex(root,index,recovered);
    const entry = ids.get(keys[0]) + ';' + name;
    const existing = previous.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.split(';')[1]?.toLowerCase() === key);
    const reservation = ranges.find(range => range.name.toLowerCase() === key)!;
    if (existing.length > 1) throw new Error('StarterGui 同名界面登记重复：' + name);
    const targets = [node + '.json', node, assets];
    if (!reservation.installed || !reservation.documentId) {
      const collisions: string[] = [];
      for (const target of targets) {
        if (await exists(join(root, target))) collisions.push(target);
      }
      if (existing.length && !collisions.includes(node + '.json')) collisions.push(index);
      if (previousReservation && !reservation.documentId) collisions.push(relative(root, file));
      if (collisions.length) {
        if (!confirmReplacement) throw new Error('Mini 工程已有同名界面或资源：' + name);
        if (!await confirmReplacement(collisions)) throw new Error('已取消接入 Mini 界面。');
      }
    }
    const files = await build(ids);
    if (recovered.has(index)) files.set(index,recovered.get(index)!);
    if (presentation) {
      targets.push(...await stageClient(root, presentation, files, ids, owned));
      reservation.presentation = 'custom';
    }
    if (!existing.length) {
      const newline = previous.includes('\r\n') ? '\r\n' : '\n';
      files.set(index, Buffer.from(previous + (previous && !previous.endsWith('\n') ? newline : '') + entry + newline));
    } else if (existing[0] !== entry) {
      files.set(index, Buffer.from(previous.replace(/[^\r\n\uFEFF]+/g, line => line === existing[0] ? entry : line)));
    }
    reservation.installed = true;
    reservation.documentId = documentId;
    files.set(ledger, Buffer.from(JSON.stringify(ranges, null, 2) + '\n'));
    if (files.has(index)) targets.push(index);
    targets.push(ledger);
    await installFiles(root, workspace, files, targets);
    return join(root, node + '.json');
  } finally {
    await lock.close();
    await unlink(lockPath);
  }
}
