import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { skinSize, validateSkin } from '../src/editor/skinBake';
import { checkReferences, exactKeys, references, type SkinLibrary } from '../src/shared/skinBinding';
import { allNodes, type SkinDraft, type UIDocument } from '../src/shared/uiDocument';
import type { ImageAsset } from '../src/shared/imageAssets';
import { listDocumentAssets, readDocument } from './documents';
import { readStyles, stylePath } from './project-styles';
import { projectStrategy } from '../src/editor/roblox';

const hash = (data: string) => createHash('sha256').update(data).digest('hex');
async function directory(workspace: string) {
  const path = join(workspace, 'skins');
  const info = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error; });
  if (info && (!info.isDirectory() || info.isSymbolicLink())) throw Error('skins 必须是本工程的普通目录。');
  return path;
}

export async function skinLibrary(workspace: string, drafts: SkinDraft[] = [], scan = false, assets?: ImageAsset[], mode: 'mini' | 'eggy' = 'eggy') {
  const dir = await directory(workspace);
  const files = await readdir(dir, { withFileTypes: true }).catch(error => { if (error.code !== 'ENOENT') throw error; return []; });
  const entries = new Map<string, SkinDraft>();
  let legacyEggy: boolean | undefined;
  for (const file of files) {
    if (!file.name.toLowerCase().endsWith('.json')) continue;
    try {
      if (!file.isFile()) throw Error('需要普通文件。');
      const raw = await readFile(join(dir, file.name), 'utf8');
      const source = JSON.parse(raw);
      // Only existing Eggy projects can read the former tag. Keep the disk hash
      // and validate the full common schema before exposing any of its images.
      if (mode === 'eggy' && source?.format === 'eggy-skin' && source.version === 1) {
        legacyEggy ??= await readFile(join(workspace, 'project.json'), 'utf8')
          .then(text => JSON.parse(text)?.mode === 'eggy', () => false);
        if (legacyEggy) source.format = 'ui-skin';
      }
      const skin = validateSkin(source);
      if (file.name !== skin.id + '.json' || entries.has(skin.id)) throw Error('皮肤 ID 重复或文件名与 ID 不符。');
      entries.set(skin.id, { skin, base: hash(raw) });
    } catch (error) { throw Error(`skins/${file.name}：${error}`); }
  }
  const seen = new Set<string>();
  const removed = new Map<string, Set<string> | null>();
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
  const result: SkinLibrary = { entries: [...entries.values()], uses: [], errors: [] };
  if (scan || removed.size) for (const library of ['project', 'templates'] as const) {
    for (const { path } of await listDocumentAssets(workspace, library)) {
      try { result.uses.push(...references(await readDocument(path, mode), relative(workspace, path))); }
      catch (error) { result.errors.push(`${path}：${error}`); }
    }
  }
  if (scan || removed.size) {
    const strategy = projectStrategy(mode);
    try {
      for (const { name, node } of await readStyles(workspace, strategy)) {
        result.uses.push(...references({ ...strategy.createDocument(name), id: 'style:' + name, root: node }, stylePath));
      }
    } catch (error) { result.errors.push(stylePath + '：' + error); }
  }
  if (removed.size && result.errors.length) throw Error('引用扫描不完整，不能删除：' + result.errors.join('、'));
  for (const ref of result.uses) {
    const lost = removed.get(ref.binding.skinId);
    if (lost === null || ref.binding.images.some(i => lost?.has(i.imageId))) throw Error('皮肤仍有落盘引用：' + ref.path);
  }
  return result;
}

export async function saveSkins(workspace: string, document: UIDocument, assets: ImageAsset[]) {
  const prepared = await prepareSkinSave(workspace, document, assets);
  await prepared.commitSkins?.();
  return prepared.document;
}

export async function prepareSkinSave(workspace: string, document: UIDocument, assets: ImageAsset[]) {
  const { skinDrafts = [], ...ui } = document;
  const { entries } = await skinLibrary(workspace, skinDrafts, false, assets, ui.format === 'eggy-ui' ? 'eggy' : 'mini');
  checkReferences(ui.root, entries.map(entry => entry.skin));
  for (const { path, size } of references(ui, null)) {
    try { skinSize(size.x, size.y); }
    catch (error) { throw Error(`${path} (${size.x}×${size.y})：${error}`); }
  }
  const used = new Set(allNodes(ui.root).map(node => node.skinBinding?.skinId));
  for (const { skin } of entries) if (used.has(skin.id)) validateSkin(skin, assets);
  return { document: ui, commitSkins: skinDrafts.length ? () => commitDrafts(workspace, skinDrafts, entries) : undefined };
}

async function commitDrafts(workspace: string, drafts: SkinDraft[], entries: SkinDraft[]) {
  const dir = await directory(workspace);
  await mkdir(dir, { recursive: true });
  const undo: (() => Promise<void>)[] = [];
  try {
    for (const draft of drafts) {
      const path = join(dir, draft.skin.id + '.json');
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
