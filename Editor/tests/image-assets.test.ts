import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdtemp, mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { ImageAssetStore, permanentImageRoot } from '../electron/image-assets';
import { normalizeRobloxId, applyImageAsset, resolveImageAssets, imagePreviewResolver } from '../src/shared/imageAssets';
import { robloxStrategy } from '../src/editor/roblox';
import { executeCode, robloxCodeAdapter } from '../electron/code-executor';
import { writeDocument, readDocument } from '../electron/documents';
import { validateTool } from '../src/shared/automation-tools';
import { CommandHistory } from '../src/history/CommandHistory';
import { documentCommand } from '../src/editor/commands';

async function fixture() {
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp(resolve('test-results/image-assets-'));
  const runtime = join(root, 'runtime'), project = join(root, 'game', 'UIEditorWorkspace');
  await mkdir(project, { recursive: true }); await mkdir(runtime);
  return { root, runtime, project, store: new ImageAssetStore(runtime, project) };
}

test('project image folders move image and metadata together, preserve references and reject collisions and traversal', async () => {
  const { store, project } = await fixture();
  const preview = (await store.list())[0].previewImage;
  const asset = await store.import('project', { ...preview, name: 'Close.png' });
  const root = join(project, '..', 'ArtSource', 'UI');
  const before = await readFile(join(root, 'Close.png.meta'), 'utf8');
  assert.deepEqual(await store.createProjectFolder('按钮'), ['按钮']);
  assert.deepEqual(await store.createProjectFolder('按钮/关闭'), ['按钮', '按钮/关闭']);
  for (const path of ['../outside', '/absolute', '按钮/../../outside', 'C:/outside', 'bad\\path', '按钮//child']) {
    await assert.rejects(store.createProjectFolder(path));
    await assert.rejects(store.moveProjectImage(asset.id, path));
  }
  const assets = await store.moveProjectImage(asset.id, '按钮/关闭');
  const moved = assets.find(item => item.id === asset.id)!;
  assert.equal(moved.folder, '按钮/关闭');
  assert.equal(moved.previewImage.dataUrl, asset.previewImage.dataUrl);
  assert.equal(await readFile(join(root, '按钮/关闭/Close.png.meta'), 'utf8'), before);
  await assert.rejects(stat(join(root, 'Close.png')));
  const other = await store.import('project', { ...preview, name: 'Close.png' });
  await assert.rejects(store.moveProjectImage(other.id, '按钮/关闭'), /同名/);
  assert.equal(await readFile(join(root, 'Close.png.meta'), 'utf8').then(JSON.parse).then(meta => meta.id), other.id);
  await store.removeProjectImage(asset.id);
  await assert.rejects(stat(join(root, '按钮/关闭/Close.png')));
  await assert.rejects(stat(join(root, '按钮/关闭/Close.png.meta')));
  assert.ok((await store.list()).some(item => item.id === other.id));
  assert.deepEqual(await store.projectFolders(), ['按钮', '按钮/关闭']);
  await assert.rejects(store.removeProjectImage('builtin:roblox:stud'), /不存在/);
});
test('Roblox IDs normalize and reject invalid input without losing precision', () => {
  assert.equal(normalizeRobloxId(' 82793028306773 '), 'rbxassetid://82793028306773');
  assert.equal(normalizeRobloxId('rbxassetid://123'), 'rbxassetid://123');
  assert.equal(normalizeRobloxId(''), '');
  for (const value of ['0', '-1', '1e3', '1.2', 'https://example.com/1', 'rbxassetid://', 123]) assert.throws(() => normalizeRobloxId(value));
  assert.throws(() => validateTool('uie.assets.get', {}));
});

test('asset directories follow the library and reject unknown asset IDs', async () => {
  const { store, root, project } = await fixture();
  const builtin = (await store.list())[0];
  assert.equal(await store.assetDirectory(builtin.id), join(root, 'SharedAssets', 'image-assets'));
  const imported = await store.import('project', builtin.previewImage);
  assert.equal(await store.assetDirectory(imported.id), join(project, '..', 'ArtSource', 'UI'));
  await assert.rejects(store.assetDirectory('../outside'), /不存在/);
});
test('MCP copy requires a registered project UUID and asset ID, rejects arbitrary image file paths', () => {
  const args = { sessionId: 's', revision: 0, sourceProjectId: crypto.randomUUID(), sourceAssetId: 'builtin:placeholder' };
  assert.doesNotThrow(() => validateTool('uie.assets.copy', args));
  assert.doesNotThrow(() => validateTool('uie.assets.copy', { ...args, sourceProjectPath: 'F:/game/UIEditorWorkspace' }));
  for (const key of Object.keys(args)) {
    const incomplete: Record<string, unknown> = { ...args }; delete incomplete[key];
    assert.throws(() => validateTool('uie.assets.copy', incomplete), /缺少参数/);
  }
  for (const patch of [{ sourceProjectId: 'bad' }, { sourceAssetId: ' ' }, { filePath: 'a.png' }])
    assert.throws(() => validateTool('uie.assets.copy', { ...args, ...patch }));
});

test('copy shared images into Eggy by bytes, keeping same-name variants and separate metadata', async () => {
  const { store, runtime, project } = await fixture();
  const [one, two] = await store.list();
  const source = await store.import('permanent', { ...one.previewImage, name: 'Icon.png' });
  const target = new ImageAssetStore(runtime, project, undefined, { project: crypto.randomUUID(), stud: one.previewImage.dataUrl });
  const copies = await Promise.all([target.copyToProject(source), target.copyToProject(source)]);
  assert.equal(copies[0].assetId, copies[1].assetId);
  assert.deepEqual(copies.map(c => c.reused), [false, true]);
  const variant = await target.copyToProject({ ...source, previewImage: { ...two.previewImage, name: 'Icon.png' } });
  assert.notEqual(variant.assetId, copies[0].assetId);
  const images = (await target.list()).filter(a => a.library === 'project');
  assert.deepEqual(images.map(a => a.name).sort(), ['Icon', 'Icon-2']);
  assert.ok(images.every(a => !a.robloxId && a.eggy?.uri === ''));
});

test('MCP local import requires a library, file path and current session', () => {
  const args = { sessionId: 's', revision: 0, library: 'project', filePath: resolve('local.png') };
  assert.doesNotThrow(() => validateTool('uie.assets.import', args));
  for (const key of Object.keys(args)) {
    const incomplete = { ...args } as Record<string, unknown>; delete incomplete[key];
    assert.throws(() => validateTool('uie.assets.import', incomplete), /缺少参数/);
  }
  assert.throws(() => validateTool('uie.assets.import', { ...args, library: 'templates' }), /无效/);
  assert.throws(() => validateTool('uie.assets.import', { ...args, projectId: crypto.randomUUID() }), /不支持/);
});
test('local file import persists previews without a Roblox ID and rejects invalid files without changing the catalog', async () => {
  const { store, project, root } = await fixture();
  const preview = (await store.list())[0].previewImage;
  const path = join(root, 'local.png');
  await writeFile(path, Buffer.from(preview.dataUrl.split(',')[1], 'base64'));
  const asset = await store.importFile('project', path);
  assert.equal(asset.name, 'local'); assert.equal(asset.robloxId, '');
  assert.equal(asset.previewImage.dataUrl, preview.dataUrl);
  assert.deepEqual((await store.list()).find(a => a.id === asset.id), asset);
  const catalog = join(project, '..', 'ArtSource', 'UI', 'local.png.meta'), before = await readFile(catalog, 'utf8');
  await assert.rejects(store.importFile('project', 'local.png'), /绝对路径/);
  await assert.rejects(store.importFile('project', join(root, 'missing.png')));
  await assert.rejects(store.importFile('project', root), /文件类型/);
  await writeFile(join(root, 'invalid.png'), 'not an image');
  await assert.rejects(store.importFile('project', join(root, 'invalid.png')), /仅支持/);
  await writeFile(join(root, 'large.png'), Buffer.alloc(8 * 1024 * 1024 + 1));
  await assert.rejects(store.importFile('project', join(root, 'large.png')), /8 MiB/);
  assert.equal(await readFile(catalog, 'utf8'), before);
});
test('each image has one Roblox ID; permanent IDs are shared and project imports move with project', async () => {
  const { store, root, runtime, project } = await fixture();
  const initial = await store.list();
  assert.equal(initial.length, 3);
  const stud = initial.find(a => a.usage === 'tile')!, placeholder = initial.find(a => a.usage === 'placeholder')!;
  assert.equal(placeholder.robloxId, '');
  await store.update({ ...stud, robloxId: '12345' });
  assert.equal((await new ImageAssetStore(runtime, project).list()).find(a => a.id === stud.id)!.robloxId, 'rbxassetid://12345');
  const other = join(root, 'other', 'UIEditorWorkspace'); await mkdir(other, { recursive: true });
  const otherStore = new ImageAssetStore(runtime, other);
  assert.equal((await otherStore.list()).find(a => a.id === stud.id)!.robloxId, 'rbxassetid://12345');
  assert.equal('projectRobloxId' in (await otherStore.list())[0], false);
  const imported = await store.import('project', placeholder.previewImage);
  await mkdir(join(project, '..', 'GameKitWorkspace'));
  await writeFile(join(project, '..', 'GameKitWorkspace', 'setting.json'), JSON.stringify({ robloxOwnerType: 'user', robloxOwnerId: '123' }));
  await store.update({ ...imported, robloxId: '54321' });
  assert.equal((await otherStore.list()).some(a => a.id === imported.id), false);
  const moved = join(root, 'moved'); await rename(join(project, '..'), moved);
  assert.equal((await new ImageAssetStore(runtime, join(moved, 'UIEditorWorkspace')).list()).find(a => a.id === imported.id)!.robloxId, 'rbxassetid://54321');
});
test('invalid updates and corrupt catalogs preserve data and report errors', async () => {
  const { store, project } = await fixture();
  const imported = await store.import('project', (await store.list())[0].previewImage);
  const file = join(project, '..', 'ArtSource', 'UI', imported.previewImage.name + '.meta'), before = await readFile(file, 'utf8');
  await assert.rejects(store.update({ ...imported, robloxId: 'invalid' }));
  assert.equal(await readFile(file, 'utf8'), before);
  await writeFile(file, '{}'); await assert.rejects(store.list(), /格式/);
});

test('Toolkit sidecars are read recursively and refreshed from shared upload history', async () => {
  const { store, project } = await fixture();
  const previewImage = (await store.list())[0].previewImage;
  const root = join(project, '..'), folder = join(root, 'ArtSource', 'UI', 'Icons');
  await mkdir(folder, { recursive: true }); await mkdir(join(root, 'GameKitWorkspace'));
  await writeFile(join(root, 'GameKitWorkspace', 'setting.json'), JSON.stringify({ robloxOwnerType: 'user', robloxOwnerId: '123' }));
  const bytes = Buffer.from(previewImage.dataUrl.split(',')[1], 'base64');
  const image = join(folder, 'Money.png'); await writeFile(image, bytes);
  const upload = { ownerType: 'user', ownerId: '123', sha256: createHash('sha256').update(bytes).digest('hex'), assetId: '111', uploadedAt: '2026-01-01T00:00:00Z' };
  const meta = { schemaVersion: 1, id: 'a'.repeat(32), kind: 'Image', tags: ['money'], uploads: [upload], extra: { preserved: true } };
  await writeFile(image + '.meta', JSON.stringify(meta));
  const asset = (await store.list()).find(item => item.id === meta.id)!;
  assert.equal(asset.robloxId, 'rbxassetid://111'); assert.equal(asset.tags, 'money');
  assert.equal(await store.assetDirectory(asset.id), folder);
  await store.update({ ...asset, name: 'Coins', tags: 'daily reward, currency' });
  const renamed = join(folder, 'Coins.png');
  await assert.rejects(readFile(image));
  assert.deepEqual(await readFile(renamed), bytes);
  const saved = JSON.parse(await readFile(renamed + '.meta', 'utf8'));
  assert.equal('uiEditor' in saved, false);
  assert.deepEqual(saved.tags, ['daily reward', 'currency']);
  assert.deepEqual(saved.extra, meta.extra); assert.deepEqual(saved.uploads, meta.uploads);
  saved.uploads.push({ ...upload, assetId: '222', uploadedAt: '2099-01-01T00:00:00Z' });
  await writeFile(renamed + '.meta', JSON.stringify(saved));
  assert.equal((await store.list()).find(item => item.id === meta.id)!.robloxId, 'rbxassetid://222');
  await store.update({ id: meta.id, name: 'Coins', tags: 'currency', robloxId: '' });
  assert.equal((await store.list()).find(item => item.id === meta.id)!.robloxId, '');
  await writeFile(renamed + '.meta', '{}'); await assert.rejects(store.list(), /meta/);
  assert.equal(await readFile(renamed + '.meta', 'utf8'), '{}');
});

test('project imports use only Toolkit metadata and reject conflicting file renames', async () => {
  const { store, project } = await fixture();
  const preview = (await store.list())[0].previewImage;
  const first = await store.import('project', { ...preview, name: 'First.png' });
  const second = await store.import('project', { ...preview, name: 'First.png' });
  assert.equal(second.name, 'First-2');
  const metaPath = join(project, '..', 'ArtSource', 'UI', 'First.png.meta');
  const before = await readFile(metaPath, 'utf8'), meta = JSON.parse(before);
  assert.deepEqual(Object.keys(meta).sort(), ['schemaVersion', 'id', 'kind', 'tags', 'uploads'].sort());
  assert.equal(meta.id, first.id); assert.match(first.id, /^[a-f0-9]{32}$/);
  await assert.rejects(store.update({ ...first, name: second.name }), /同名/);
  await assert.rejects(store.updateRobloxId(first.id, '123'), /所有者/);
  assert.equal(await readFile(metaPath, 'utf8'), before);
});
test('legacy catalogs keep each image ID and stop applying old overrides; new writes remove override fields', async () => {
  const { store, root, project, runtime } = await fixture();
  const stud = (await store.list())[0];
  await mkdir(join(project, 'image-assets'));
  await mkdir(join(runtime, 'image-assets'));
  await writeFile(join(project, 'image-assets/catalog.json'), JSON.stringify({ version: 1, assets: [], overrides: { [stud.id]: 'rbxassetid://999' } }));
  await writeFile(join(runtime, 'image-assets/catalog.json'), JSON.stringify({ version: 1, assets: [{ ...stud, projectRobloxId: '' }], overrides: {} }));
  assert.equal((await store.list())[0].robloxId, stud.robloxId);
  await store.update({ ...stud, robloxId: '123' });
  const saved = JSON.parse(await readFile(join(root, 'SharedAssets/image-assets/catalog.json'), 'utf8'));
  assert.equal(saved.version, 2); assert.equal('overrides' in saved, false);
  assert.equal('projectRobloxId' in saved.assets[0], false);
  assert.throws(() => validateTool('uie.assets.configure', { id: stud.id, sessionId: 's', revision: 1, projectRobloxId: '456' }), /不支持/);
});
test('permanent library roots are shared by development and packaged App and isolated in tests', () => {
  const root = resolve('editor-repository');
  assert.equal(permanentImageRoot(false, join(root, 'Editor'), 'unused'), join(root, 'SharedAssets'));
  assert.equal(permanentImageRoot(true, 'unused', join(root, 'ToolRuntime', 'UIEditor-win32-x64', 'UIEditor.exe')), join(root, 'SharedAssets'));
  assert.equal(permanentImageRoot(true, 'unused', 'unused', join(root, 'test', 'runtime')), join(root, 'test', 'SharedAssets'));
});
test('another computer reads identical permanent images and Roblox IDs without the original Runtime', async () => {
  const a = await fixture(), b = await fixture();
  const preview = (await a.store.list())[0].previewImage;
  const imported = await a.store.import('permanent', preview);
  await a.store.update({ ...imported, name: 'Shared uploaded image', tags: 'shared', robloxId: '987654321012345' });
  const builtin = (await a.store.list()).find(asset => asset.usage === 'tile')!;
  await a.store.update({ ...builtin, robloxId: '123456789012345' });
  await cp(join(a.root, 'SharedAssets'), join(b.root, 'SharedAssets'), { recursive: true });
  const onB = new ImageAssetStore(join(b.root, 'new-runtime'));
  assert.deepEqual(await onB.list(), (await a.store.list()).filter(asset => asset.library === 'permanent'));
  assert.equal((await onB.list()).find(asset => asset.id === imported.id)!.robloxId, 'rbxassetid://987654321012345');
  const doc = robloxStrategy.createDocument('Shared');
  doc.root.children.push(applyImageAsset(robloxStrategy.createNode('ImageLabel'), imported));
  assert.equal(resolveImageAssets(doc, await onB.list()).root.children[0].properties.Image, 'rbxassetid://987654321012345');
});
test('legacy migration keeps shared IDs authoritative, retains originals and runs only once', async () => {
  const { store, root, runtime } = await fixture();
  const stud = (await store.list()).find(asset => asset.usage === 'tile')!;
  await store.update({ ...stud, robloxId: '111' });
  const legacyDirectory = join(runtime, 'image-assets'); await mkdir(legacyDirectory);
  const legacyFile = join(legacyDirectory, 'catalog.json');
  const oldImage = { ...stud, id: 'legacy-upload', name: 'Old upload', robloxId: 'rbxassetid://222' };
  const content = JSON.stringify({ version: 2, assets: [{ ...stud, robloxId: 'rbxassetid://999' }, oldImage] });
  await writeFile(legacyFile, content);
  assert.equal((await store.list()).find(asset => asset.id === stud.id)!.robloxId, 'rbxassetid://111');
  assert.equal((await store.list()).find(asset => asset.id === oldImage.id)!.robloxId, 'rbxassetid://222');
  assert.equal(await readFile(legacyFile, 'utf8'), content);
  const sharedFile = join(root, 'SharedAssets/image-assets/catalog.json'), before = await readFile(sharedFile, 'utf8');
  await writeFile(legacyFile, 'corrupt after completed migration');
  await store.list();
  assert.equal(await readFile(sharedFile, 'utf8'), before);
});
test('corrupt shared catalogs prevent migration without overwriting either library', async () => {
  const { store, root, runtime } = await fixture();
  const stud = (await store.list())[0];
  const shared = join(root, 'SharedAssets/image-assets'), legacy = join(runtime, 'image-assets');
  await mkdir(shared, { recursive: true }); await mkdir(legacy);
  await writeFile(join(shared, 'catalog.json'), '{}');
  const old = JSON.stringify({ version: 2, assets: [stud] });
  await writeFile(join(legacy, 'catalog.json'), old);
  await assert.rejects(store.list(), /格式/);
  assert.equal(await readFile(join(shared, 'catalog.json'), 'utf8'), '{}');
  assert.equal(await readFile(join(legacy, 'catalog.json'), 'utf8'), old);
});
test('a delayed concurrent migration cannot overwrite a newly saved Roblox ID', async () => {
  const { store, runtime } = await fixture();
  const stud = (await store.list())[0];
  await mkdir(join(runtime, 'image-assets'));
  await writeFile(join(runtime, 'image-assets/catalog.json'), JSON.stringify({ version: 2, assets: [{ ...stud, robloxId: 'rbxassetid://111' }] }));
  const slow = new ImageAssetStore(runtime);
  const writer = slow as unknown as { write(library: string, catalog: unknown): Promise<void> };
  const original = writer.write.bind(slow);
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const ready = new Promise<void>(resolve => { entered = resolve; });
  writer.write = async (...args) => { entered(); await gate; return original(...args); };
  const migrating = slow.list();
  await ready;
  const fast = new ImageAssetStore(runtime);
  const updating = fast.update({ ...stud, robloxId: '777' });
  const finishedBeforeRelease = await Promise.race([updating.then(() => true), new Promise<boolean>(resolve => setTimeout(() => resolve(false), 100))]);
  release();
  await Promise.all([migrating, updating]);
  assert.equal((await fast.list()).find(asset => asset.id === stud.id)!.robloxId, 'rbxassetid://777');
  assert.equal(finishedBeforeRelease, false);
});
test('uploaded ID updates retain current metadata across store instances and release locks on failure', async () => {
  const { store, runtime } = await fixture();
  const beforeUpload = (await store.list())[0];
  const other = new ImageAssetStore(runtime);
  await other.update({ ...beforeUpload, name: 'Updated during upload', tags: 'new tags' });
  const assets = await store.updateRobloxId(beforeUpload.id, '777');
  const saved = assets.find(asset => asset.id === beforeUpload.id)!;
  assert.equal(saved.name, 'Updated during upload'); assert.equal(saved.tags, 'new tags');
  assert.equal(saved.robloxId, 'rbxassetid://777');
  await assert.rejects(store.update({ ...saved, name: '' }), /无效/);
  await other.updateRobloxId(saved.id, '888');
  assert.equal((await store.list()).find(asset => asset.id === saved.id)!.robloxId, 'rbxassetid://888');
  await assert.rejects(store.updateRobloxId(saved.id, ''), /无效/);
});
test('asset references resolve the single Roblox ID without embedding preview data; authoring remains undoable', async () => {
  const { store, root } = await fixture();
  const assets = await store.list(), stud = assets.find(a => a.usage === 'tile')!;
  const document = robloxStrategy.createDocument('AssetTest');
  const image = applyImageAsset(robloxStrategy.createNode('ImageLabel'), stud);
  document.root.children.push(image);
  const file = join(root, 'AssetTest.rbxui.json'); await writeDocument(file, document);
  const loaded = await readDocument(file);
  assert.equal(loaded.root.children[0].imageAssetId, stud.id);
  assert.deepEqual(resolveImageAssets(loaded, []), loaded);
  assert.equal(resolveImageAssets(loaded, assets), loaded);
  const overridden = { ...stud, robloxId: 'rbxassetid://1234' };
  const resolved = resolveImageAssets(loaded, [overridden]);
  assert.equal(resolved.root.children[0].properties.Image, 'rbxassetid://1234');
  assert.equal(loaded.root.children[0].properties.Image, stud.robloxId);
  assert.equal('previewImage' in resolved.root.children[0], false);
  assert.deepEqual(imagePreviewResolver([overridden])(resolved.root.children[0]), stud.previewImage);
  assert.equal((await readFile(file, 'utf8')).includes('data:image'), false);
  const result = await executeCode(robloxCodeAdapter, resolve('native-bin'), robloxStrategy.createDocument('McpAsset'), 'luau', `local n=ui.nodes.create("ImageLabel"); ui.assets.apply(n.id,"${stud.id}")`, [overridden]);
  assert.equal(result.document.root.children[0].properties.Image, 'rbxassetid://1234');
  assert.equal(result.document.root.children[0].imageAssetId, stud.id);
  assert.deepEqual(result.document.root.children[0].properties.TileSize, { x: { scale: 0, offset: 27 }, y: { scale: 0, offset: 27 } });
  const before = robloxStrategy.createDocument('History'), history = new CommandHistory<typeof before>();
  const after = history.execute(documentCommand('应用图片资产', () => result.document, robloxStrategy), before);
  assert.deepEqual(history.undo(after), before); assert.deepEqual(history.redo(before), after);
  await assert.rejects(executeCode(robloxCodeAdapter, resolve('native-bin'), document, 'luau', 'ui.assets.apply(ui.root.id,"missing")', assets));
});


test('previews follow library references and runtime image changes without mutating documents', () => {
  const node = robloxStrategy.createNode('ImageLabel');
  const make = (id: string, robloxId: string) => ({ id, platform: 'roblox' as const, library: 'project' as const,
    name: id, tags: '', usage: 'image' as const, robloxId, previewImage: { name: id, dataUrl: `data:image/png;base64,${id}` } });
  const first = make('first', 'rbxassetid://123'), second = make('second', 'rbxassetid://456'), pending = make('pending', '');
  const preview = imagePreviewResolver([first, second, pending]);
  const linked = applyImageAsset(node, first);
  assert.equal(preview(linked), first.previewImage);
  assert.equal(preview({ ...linked, properties: { ...linked.properties, Image: second.robloxId } }), second.previewImage);
  assert.equal(preview({ ...linked, properties: { ...linked.properties, Image: 'rbxassetid://999' } }), undefined);
  assert.equal(preview({ ...linked, imageAssetId: 'missing' }), first.previewImage);
  assert.equal(preview(applyImageAsset(node, pending)), pending.previewImage);
  assert.equal(preview(node), undefined);
  assert.equal('previewImage' in linked, false);
  assert.equal(linked.properties.Image, first.robloxId);
});
