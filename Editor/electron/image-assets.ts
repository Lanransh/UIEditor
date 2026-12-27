import { mkdir, readFile, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import builtins from '../src/assets/images/builtins.json';
import { eggyUri, studId, normalizeRobloxId, type ImageAsset, type ImageAssetUpdate, type ImageLibrary } from '../src/shared/imageAssets';
import { readPreviewImage } from './documents';
import { RobloxImageAssetStore } from './roblox-image-assets';

interface Catalog {
  version: 2; assets: ImageAsset[];
  stud?: { name: string; tags: string; bindings: Record<string, string> };
}
const empty = (): Catalog => ({ version: 2, assets: [] });
const catalogQueues = new Map<string, Promise<void>>();
async function withCatalog<T>(directory: string, action: () => Promise<T>): Promise<T> {
  const path = resolve(directory), key = process.platform === 'win32' ? path.toLowerCase() : path;
  const previous = catalogQueues.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>(resolve => { release = resolve; });
  catalogQueues.set(key, current);
  await previous;
  try { return await action(); }
  finally {
    release();
    if (catalogQueues.get(key) === current) catalogQueues.delete(key);
  }
}
export function permanentImageRoot(packaged: boolean, applicationPath: string, executablePath: string, isolatedRuntime?: string): string {
  const root = isolatedRuntime ? dirname(isolatedRuntime)
    : packaged ? dirname(dirname(dirname(executablePath))) : dirname(applicationPath);
  return join(root, 'SharedAssets');
}
async function regular(path: string, directory = false) {
  const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (info && (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile()))) throw new Error('图片资产路径不能是链接或其他文件类型。');
  return info;
}
function validateAsset(value: unknown): ImageAsset {
  const a = value as ImageAsset;
  if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id || a.id.length > 160 || a.platform !== 'roblox' || !['permanent', 'project'].includes(a.library) || typeof a.name !== 'string' || !a.name.trim() || a.name.length > 100 || typeof a.tags !== 'string' || a.tags.length > 500 || !['image', 'tile', 'placeholder'].includes(a.usage)
    || !a.previewImage || typeof a.previewImage.name !== 'string' || typeof a.previewImage.dataUrl !== 'string' || a.previewImage.dataUrl.length > 14 * 1024 * 1024 || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(a.previewImage.dataUrl)) throw new Error('图片资产记录无效。');
  return { ...(a.eggyBindings ? { eggyBindings: a.eggyBindings } : {}), id: a.id, platform: 'roblox', library: a.library, name: a.name.trim(), tags: a.tags.trim(), usage: a.usage,
    previewImage: { name: a.previewImage.name, dataUrl: a.previewImage.dataUrl }, robloxId: normalizeRobloxId(a.robloxId) };
}
export class ImageAssetStore {
  constructor(private runtime: string, private project?: string, private permanent = join(dirname(runtime), 'SharedAssets'), private eggy?: { project: string; stud: string }) {}
  private projectStore() {
    if (!this.project) throw new Error('请先打开工程。');
    return new RobloxImageAssetStore(this.project, this.eggy?.project);
  }
  private directory(library: ImageLibrary) {
    if (library === 'project') return this.projectStore().root;
    const root = library === 'permanent' ? this.permanent : this.project;
    if (!root) throw new Error('请先打开工程。');
    return join(root, 'image-assets');
  }
  async assetDirectory(id: string): Promise<string> {
    const asset = (await this.list()).find(a => a.id === id);
    if (!asset) throw new Error('图片资产不存在。');
    if (asset.library === 'project') return withCatalog(this.directory('project'), () => this.projectStore().directory(id));
    const directory = this.directory(asset.library);
    await regular(directory, true); await mkdir(directory, { recursive: true });
    return directory;
  }
  private async read(library: ImageLibrary, suppliedDirectory?: string): Promise<Catalog> {
    if (library === 'project' && !this.project) return empty();
    const directory = suppliedDirectory ?? this.directory(library);
    const path = join(directory, 'catalog.json');
    if (!await regular(directory, true)) return empty();
    const info = await regular(path);
    if (!info) return empty();
    if (info.size > 64 * 1024 * 1024) throw new Error('图片资产目录超过 64 MiB。');
    const value = JSON.parse(await readFile(path, 'utf8'));
    if (![1, 2].includes(value.version) || !Array.isArray(value.assets) || value.assets.length > 100) throw new Error('图片资产目录格式无效。');
    const assets = value.assets.map(validateAsset) as ImageAsset[];
    if (assets.some(a => a.library !== library) || new Set(assets.map(a => a.id)).size !== assets.length) throw new Error('图片资产库或 ID 无效。');
    return { version: 2, assets, ...(value.stud ? { stud: value.stud } : {}) };
  }
  private async migratePermanent() {
    const legacyDirectory = join(this.runtime, 'image-assets');
    if (!await regular(legacyDirectory, true)) return;
    const marker = join(legacyDirectory, 'shared-library-migrated.json');
    if (await regular(marker)) return;
    if (!await regular(join(legacyDirectory, 'catalog.json'))) return;
    const legacy = await this.read('permanent', legacyDirectory);
    const shared = await this.read('permanent');
    // The committed library is authoritative: another computer's old Runtime
    // must never replace a shared image or its Roblox ID.
    const ids = new Set(shared.assets.map(asset => asset.id));
    const additions = legacy.assets.filter(asset => !ids.has(asset.id));
    if (additions.length) await this.write('permanent', { ...shared, assets: [...shared.assets, ...additions] });
    await writeFile(marker, JSON.stringify({ version: 1 }), { flag: 'wx' }).catch(error => {
      if (error.code !== 'EEXIST') throw error;
    });
  }
  private async write(library: ImageLibrary, catalog: Catalog) {
    const directory = this.directory(library);
    await regular(directory, true); await mkdir(directory, { recursive: true });
    const path = join(directory, 'catalog.json'); await regular(path);
    const content = JSON.stringify(catalog, null, 2);
    if (Buffer.byteLength(content) > 64 * 1024 * 1024 || catalog.assets.length > 100) throw new Error('图片资产库最多 100 张、64 MiB。');
    const temp = join(directory, `${randomUUID()}.tmp`);
    try { await writeFile(temp, content, { flag: 'wx' }); await rename(temp, path); }
    finally { await rm(temp, { force: true }); }
  }
  async list(readOnly = false): Promise<ImageAsset[]> {
    const permanent = await withCatalog(this.directory('permanent'), async () => {
      if (!readOnly) await this.migratePermanent();
      return this.read('permanent');
    });
    const project = this.project ? { assets: await withCatalog(this.directory('project'), () => this.projectStore().list(readOnly)) } : empty();
    const assets = new Map((builtins as ImageAsset[]).map(a => [a.id, validateAsset(a)]));
    for (const a of permanent.assets) assets.set(a.id, a);
    if (this.eggy) {
      const { project, stud } = this.eggy;
      assets.set(studId, { id: studId, platform: 'eggy', name: permanent.stud?.name ?? 'Stud 棋格', usage: 'tile', library: 'permanent',
        tags: permanent.stud?.tags ?? '', robloxId: '', previewImage: { name: 'StudTile.png', dataUrl: stud }, eggyBindings: permanent.stud?.bindings });
      for (const [id, asset] of assets) {
        const sha256 = createHash('sha256').update(Buffer.from(asset.previewImage.dataUrl.split(',')[1], 'base64')).digest('hex');
        const uri = eggyUri(asset.eggyBindings?.[project + ':' + sha256] ?? '');
        assets.set(id, { ...asset, platform: 'eggy', eggy: { project, sha256, uri } });
      }
    }
    for (const a of project.assets) {
      if (assets.has(a.id)) throw new Error('图片资产 ID 重复。');
      assets.set(a.id, a);
    }
    return [...assets.values()];
  }
  async copyToProject(source: ImageAsset) {
    const { previewImage } = source;
    const hash = createHash('sha256').update(Buffer.from(previewImage.dataUrl.split(',')[1], 'base64')).digest('hex');
    const store = this.projectStore();
    const id = randomUUID().replaceAll('-', '');
    const assetId = await withCatalog(store.root, async () => {
      const match = (await store.list()).find(asset => asset.eggy?.sha256 === hash);
      if (match) return match.id;
      await store.import({ id, platform: 'roblox', library: 'project', name: source.name, tags: source.tags,
        previewImage, robloxId: '', usage: 'image' });
      return id;
    });
    return { assetId, reused: assetId !== id, uploaded: false };
  }
  async importFile(library: ImageLibrary, path: string): Promise<ImageAsset> {
    if (typeof path !== 'string' || !isAbsolute(path)) throw new Error('请提供本地图片的绝对路径。');
    await regular(path);
    if (this.eggy && library === 'project') {
      const store = this.projectStore();
      const current = (await store.list()).find(a => resolve(store.root, a.folder ?? '', a.previewImage.name).toLowerCase() === resolve(path).toLowerCase());
      if (current) return current;
    }
    return this.import(library, await readPreviewImage(path));
  }
  async projectFolders(): Promise<string[]> {
    return withCatalog(this.directory('project'), () => this.projectStore().folders());
  }
  async createProjectFolder(path: string): Promise<string[]> {
    await withCatalog(this.directory('project'), () => this.projectStore().createFolder(path));
    return this.projectFolders();
  }
  async moveProjectImage(id: string, folder: string): Promise<ImageAsset[]> {
    await withCatalog(this.directory('project'), () => this.projectStore().move(id, folder));
    return this.list();
  }
  async removeProjectImage(id: string): Promise<ImageAsset[]> {
    await withCatalog(this.directory('project'), () => this.projectStore().remove(id));
    return this.list();
  }
  async import(library: ImageLibrary, previewImage: ImageAsset['previewImage']): Promise<ImageAsset> {
    if (!['permanent', 'project'].includes(library)) throw new Error('图片资产库无效。');
    let asset = validateAsset({ id: library === 'project' ? randomUUID().replaceAll('-', '') : randomUUID(), platform: 'roblox', library, name: previewImage.name.replace(/\.[^.]+$/, ''), tags: '', previewImage, robloxId: '', usage: 'image' });
    await withCatalog(this.directory(library), async () => {
      if (library === 'project') {
        asset = await this.projectStore().import(asset);
        return;
      }
      if (library === 'permanent') await this.migratePermanent();
      const catalog = await this.read(library); catalog.assets.push(asset); await this.write(library, catalog);
    });
    return this.eggy ? (await this.list()).find(a => a.id === asset.id)! : asset;
  }
  async update(input: ImageAssetUpdate): Promise<ImageAsset[]> {
    if (!input || typeof input.id !== 'string') throw new Error('图片资产配置无效。');
    if (this.eggy) {
      if (input.project !== this.eggy.project) throw new Error('工程已切换，不能保存图片地址。');
      return this.patch(input.id, { name: input.name, tags: input.tags, eggyUri: input.eggyUri, sha256: input.sha256 });
    }
    return this.patch(input.id, { name: input.name, tags: input.tags, robloxId: input.robloxId });
  }
  async updateRobloxId(id: string, robloxId: string): Promise<ImageAsset[]> {
    const normalized = normalizeRobloxId(robloxId);
    if (!normalized) throw new Error('上传资源 ID 无效。');
    return this.patch(id, { robloxId: normalized });
  }
  private async patch(id: string, changes: Partial<Omit<ImageAssetUpdate, 'id'>>): Promise<ImageAsset[]> {
    if (typeof id !== 'string') throw new Error('图片资产配置无效。');
    const asset = (await this.list()).find(a => a.id === id);
    if (!asset) throw new Error('图片资产不存在。');
    await withCatalog(this.directory(asset.library), async () => {
      if (asset.library === 'project') {
        const current = (await this.projectStore().list()).find(item => item.id === id);
        if (!current) throw new Error('图片资产不存在。');
        validateAsset({ ...current, ...changes, platform: 'roblox' });
        await this.projectStore().patch(id, changes);
        return;
      }
      if (asset.library === 'permanent') await this.migratePermanent();
      const catalog = await this.read(asset.library);
      const index = catalog.assets.findIndex(a => a.id === id);
      const binding = this.eggy && this.eggy.project + ':' + changes.sha256;
      if (binding && changes.sha256 !== asset.eggy?.sha256) throw new Error('图片已变化，请重新核对。');
      if (binding && id === studId) {
        const { name, tags } = validateAsset({ ...asset, ...changes, platform: 'roblox' });
        const bindings = { ...catalog.stud?.bindings };
        if (changes.eggyUri !== undefined) bindings[binding] = eggyUri(changes.eggyUri);
        catalog.stud = { name, tags, bindings };
        return this.write(asset.library, catalog);
      }
      const current = index >= 0 ? catalog.assets[index] : asset.library === 'permanent' ? (builtins as ImageAsset[]).find(a => a.id === id) : undefined;
      if (!current) throw new Error('图片资产不存在。');
      const updated = validateAsset({ ...current, ...changes });
      if (binding && changes.eggyUri !== undefined) updated.eggyBindings = { ...current.eggyBindings, [binding]: eggyUri(changes.eggyUri) };
      if (index < 0) catalog.assets.push(updated); else catalog.assets[index] = updated;
      await this.write(asset.library, catalog);
    });
    return this.list();
  }
}
