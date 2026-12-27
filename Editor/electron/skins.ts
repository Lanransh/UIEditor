import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { imageKeys } from './image-keys';
import { skinSize, validateSkin } from '../src/editor/skinBake';
import { checkReferences, exactKeys, fileReferences, references, type SkinLibrary } from '../src/shared/skinBinding';
import { allNodes, type SkinDraft, type UIDocument } from '../src/shared/uiDocument';
import type { ImageAsset } from '../src/shared/imageAssets';
import { listDocumentAssets, readDocument, safeFileName } from './documents';
import { readStyles, stylePath } from './project-styles';
import { projectStrategy } from '../src/editor/roblox';

const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const hash = (data: string) => createHash('sha256').update(data).digest('hex');
async function directory(workspace: string) {
  const path = join(workspace, 'skins');
  const info = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw Error('skins 必须是本工程的普通目录。');
  return path;
}

// Bound open files and temporary snapshots, preserving duplicate-ID and diagnostic order.
async function* readInOrder<T, R>(files: T[], read: (file: T) => Promise<R>) {
  for (let start = 0; start < files.length; start += 8) {
    const batch = files.slice(start, start + 8);
    const results = await Promise.allSettled(batch.map(read));
    for (const [index, file] of batch.entries()) yield { file, result: results[index] };
  }
}

export async function skinLibrary(workspace: string, drafts: SkinDraft[] = [], scan = false, assets?: ImageAsset[], mode: 'mini' | 'eggy' | 'roblox' = 'eggy') {
  const keys = new Map<string, string>();
  const dir = mode === 'roblox' ? '' : await directory(workspace);
  const files = !dir ? [] : await readdir(dir, { withFileTypes: true }).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
  const entries = new Map<string, SkinDraft>();
  const errors: string[] = [];
  const sources = files.filter(file => file.name.toLowerCase().endsWith('.json'));
  for await (const { file, result } of readInOrder(sources, async file => {
    if (!file.isFile()) throw Error('需要普通文件。');
    return readFile(join(dir, file.name), 'utf8');
  })) {
    try {
      if (result.status === 'rejected') throw result.reason;
      const raw = result.value;
      const skin = validateSkin(JSON.parse(raw));
      if (entries.has(skin.id)) throw Error('皮肤 ID 重复。');
      keys.set(skin.id, file.name.slice(0, -5));
      entries.set(skin.id, { skin, base: hash(raw) });
    } catch (error) { errors.push(`skins/${file.name}：${error}`); }
  }
  const seen = new Set<string>();
  const removed = new Map<string, Set<string> | null>();
  const savedEntries = scan && drafts.length ? [...entries.values()] : undefined;
  for (const draft of drafts) {
    exactKeys(draft, draft.removed === true ? ['skin', 'base', 'removed'] : ['skin', 'base']);
    const skin = validateSkin(draft.skin, draft.removed ? undefined : assets);
    const previous = entries.get(skin.id);
    if (seen.has(skin.id)) throw Error('皮肤草稿 ID 重复。');
    seen.add(skin.id);
    if ((previous?.base ?? null) !== draft.base && JSON.stringify(previous?.skin) !== JSON.stringify(skin))
      throw Error(`${skin.name} 已在外部修改或删除，请保留本地修改后重新打开。`);
    if (draft.removed) {
      removed.set(skin.id, null);
      entries.delete(skin.id);
      continue;
    }
    const lost = previous?.skin.images.filter(old => !skin.images.some(image => image.id === old.id));
    if (lost?.length) removed.set(skin.id, new Set(lost.map(i => i.id)));
    entries.set(skin.id, { skin, base: draft.base });
  }
  const fileUses: ReturnType<typeof fileReferences> = [];
  const result: SkinLibrary = { entries: [...entries.values()], savedEntries, uses: [], errors, fileUses };
  function collect(doc: UIDocument, file: string) {
    if (mode !== 'roblox') result.uses.push(...references(doc, file));
    fileUses.push(...fileReferences(doc, file));
  }
  if (scan || removed.size) for (const library of ['project', 'templates'] as const) {
    const documents = await listDocumentAssets(workspace, library);
    for await (const { file: { path }, result: snapshot } of readInOrder(documents, file => readDocument(file.path, mode))) {
      try {
        if (snapshot.status === 'rejected') throw snapshot.reason;
        collect(snapshot.value, relative(workspace, path));
      } catch (error) { result.errors.push(`${path}：${error}`); }
    }
  }
  if (scan || removed.size) {
    const strategy = projectStrategy(mode);
    try {
      for (const { name, node } of await readStyles(workspace, strategy)) {
        collect({ ...strategy.createDocument(name), id: 'style:' + name, root: node }, stylePath);
      }
    } catch (error) { result.errors.push(stylePath + '：' + error); }
  }
  if (removed.size && result.errors.length) throw Error('引用扫描不完整，不能删除：' + result.errors.join('、'));
  for (const ref of result.uses) {
    const lost = removed.get(ref.binding.skinId);
    if (lost === null || ref.binding.images.some(i => lost?.has(i.imageId))) throw Error('皮肤仍有落盘引用：' + ref.path);
  }
  const taken = new Set(files.map(file => file.name.toLowerCase()));
  for (const { skin } of result.entries) {
    if (keys.has(skin.id)) continue;
    const key = uuid.test(skin.id) ? safeFileName(skin.name.trim()) : skin.id;
    const filename = key.toLowerCase() + '.json';
    if (taken.has(filename)) throw Error('程序贴图 Key 冲突，不能覆盖已有文件：' + key);
    taken.add(filename);
    keys.set(skin.id, key);
  }
  return { ...result, keys: Object.fromEntries(keys) };
}

export async function saveSkins(workspace: string, document: UIDocument, assets: ImageAsset[]) {
  const prepared = await prepareSkinSave(workspace, document, assets);
  await prepared.commitSkins?.();
  return prepared.document;
}

export async function prepareSkinSave(workspace: string, document: UIDocument, assets: ImageAsset[]) {
  const { skinDrafts = [], ...ui } = document;
  const { entries, keys } = await skinLibrary(workspace, skinDrafts, false, assets, ui.format === 'eggy-ui' ? 'eggy' : 'mini');
  if (ui.format === 'eggy-ui') imageKeys(assets, { entries, keys }).checkDocument(ui);
  checkReferences(ui.root, entries.map(entry => entry.skin));
  for (const { path, size } of references(ui, null)) {
    try { skinSize(size.x, size.y); }
    catch (error) { throw Error(`${path} (${size.x}×${size.y})：${error}`); }
  }
  const used = new Set(references(ui,null).map(row => row.binding.skinId));
  for (const { skin } of entries) if (used.has(skin.id)) validateSkin(skin, assets);
  return { document: ui, commitSkins: skinDrafts.length ? () => commitDrafts(workspace, skinDrafts, entries, keys) : undefined };
}

async function commitDrafts(workspace: string, drafts: SkinDraft[], entries: SkinDraft[], keys: Record<string, string>) {
  const dir = await directory(workspace);
  await mkdir(dir, { recursive: true });
  const undo: (() => Promise<void>)[] = [];
  try {
    for (const draft of drafts) {
      const path = join(dir, keys[draft.skin.id] + '.json');
      if (draft.removed) {
        const raw = await readFile(path, 'utf8');
        if (!draft.base || hash(raw) !== draft.base) throw Error('删除前皮肤已变化。');
        const removed = join(dir, draft.skin.id + '.' + randomUUID() + '.removed');
        await rename(path, removed);
        undo.push(async () => {
          await writeFile(path, raw, { flag: 'wx' });
          await unlink(removed);
        });
        continue;
      }
      const skin = entries.find(entry => entry.skin.id === draft.skin.id)!.skin;
      const data = JSON.stringify(skin, null, 2) + '\n';
      const raw = await replaceSkin(path, data, draft.base);
      if (raw === undefined) continue;
      undo.push(async () => {
        if (raw !== null) await replaceSkin(path, raw, hash(data));
        else {
          if (await readFile(path, 'utf8') !== data) throw Error(skin.name + ' 已被外部修改，无法回滚。');
          await unlink(path);
        }
      });
    }
  } catch (error) {
    const failures: unknown[] = [];
    for (const restore of undo.reverse()) {
      try { await restore(); } catch (failure) { failures.push(failure); }
    }
    if (failures.length) throw Error(`${error}；部分皮肤回滚失败：${failures.join('、')}`);
    throw error;
  }
}

// Check the version after staging, including when restoring a previous revision.
async function replaceSkin(path: string, data: string, base: string | null) {
  const tmp = join(dirname(path), randomUUID() + '.tmp');
  try {
    await writeFile(tmp, data, { flag: 'wx' });
    const raw = await readFile(path, 'utf8').catch(error => { if (error.code !== 'ENOENT') throw error; return null; });
    if (raw === data) return;
    if ((raw === null ? null : hash(raw)) !== base) throw Error(path + ' 保存期间发生变化。');
    await rename(tmp, path);
    return raw;
  } finally { await unlink(tmp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
