import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ImageAssetStore } from '../electron/image-assets';
import { eggySend, eggyTarget } from '../electron/eggy-export';
import { applyImageAsset, resolveImageAssets, studId, type ImageAsset } from '../src/shared/imageAssets';
import { prepareEggy } from '../src/shared/eggyExport';
import { projectStrategy } from '../src/editor/roblox';
import { eggyNodes } from '../src/editor/eggy';
import { runSequentialExport } from '../src/editor/batchExport';
import { readDocument, writeDocument } from '../electron/documents';

const strategy = projectStrategy('eggy');
async function fixture() {
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp(resolve('test-results/eggy-assets-'));
  const workspace = join(root, 'UIEditorWorkspace');
  await mkdir(workspace);
  const stud = 'data:image/png;base64,' + (await readFile('src/assets/images/StudTile.png')).toString('base64');
  const store = (project = 'p') => new ImageAssetStore(join(root, 'runtime'), workspace, join(root, 'SharedAssets'), { project, stud });
  const preview = { name: '金币.png', dataUrl: stud };
  return { root, workspace, store, preview };
}
function config(asset: ImageAsset, eggyUri?: string) {
  return { id: asset.id, name: asset.name, tags: asset.tags, robloxId: '', project: asset.eggy!.project, sha256: asset.eggy!.sha256, eggyUri };
}

test('项目图片保留 Kit 回执、未知字段和稳定引用，删除只移除原图和蛋仔 Meta', async () => {
  const { root, store, preview } = await fixture();
  const images = store();
  const a = await images.import('project', preview);
  const dir = join(root, 'ArtSource', 'UI'), file = join(dir, preview.name);
  assert.equal((await images.importFile('project', file)).id, a.id);
  assert.deepEqual((await readdir(dir)).sort(), ['金币.png', '金币.png.eggy.meta']);
  const document = strategy.createDocument('TestUI');
  let button = strategy.createNode('EUIButton');
  for (const key of ['NormalImage', 'PressImage', 'DisableImage']) button = applyImageAsset(button, a, true, key);
  document.root.children.push(button);
  const missing = await prepareEggy(document, await images.list(), 'p');
  assert.equal(missing.missing.length, 1);
  assert.equal(missing.missing[0].uses.length, 3);
  const meta = JSON.parse(await readFile(file + '.eggy.meta', 'utf8'));
  const receipt = { assetId: '123', uri: 'custom://abc', sha256: a.eggy!.sha256, assetType: 'Image' };
  meta.uploads.push(receipt); meta.extra = 'unchanged';
  await writeFile(file + '.eggy.meta', JSON.stringify(meta));
  await images.update({ ...config(a), tags: 'A,B', name: '新图' });
  await images.createProjectFolder('子目录');
  const moved = await images.moveProjectImage(a.id, '子目录');
  const newFile = join(dir, '子目录', '新图.png');
  const saved = JSON.parse(await readFile(newFile + '.eggy.meta', 'utf8'));
  assert.deepEqual(saved.uploads, [receipt]);
  assert.equal(saved.extra, 'unchanged');
  const resolved = resolveImageAssets(document, moved);
  assert.equal(resolved.root.children[0].properties.PressImage, receipt.uri);
  await writeFile(newFile, await readFile('src/assets/images/Placeholder.png'));
  assert.equal((await images.list()).find(item => item.id === a.id)?.eggy?.uri, '');
  await images.removeProjectImage(a.id);
  assert.deepEqual(await readdir(join(dir, '子目录')), []);
  assert.equal((await prepareEggy(resolved, [], 'p')).missing.length, 0);
  assert.equal((await prepareEggy(document, [], 'p')).missing[0].blocked, true);
  assert.equal((await prepareEggy(resolved, [], 'other')).missing[0].blocked, true);
});

test('永久图片与 Stud 按工程版本隔离，Roblox 配置更新保留绑定，不复制 Stud', async () => {
  const { root, store, preview, workspace } = await fixture();
  const a = await store().import('permanent', preview);
  await store().update(config(a, 'custom://one'));
  const b = (await store('b').list()).find(x => x.id === a.id)!;
  assert.equal(b.eggy?.uri, '');
  await store('b').update(config(b, 'custom://two'));
  const stud = (await store().list()).find(x => x.id === studId)!;
  await store().update(config(stud, 'custom://tile'));
  await new ImageAssetStore(join(root, 'runtime'), workspace).updateRobloxId(a.id, '123');
  assert.equal((await store().list()).find(x => x.id === a.id)?.eggy?.uri, 'custom://one');
  assert.equal((await store('b').list()).find(x => x.id === a.id)?.eggy?.uri, 'custom://two');
  const catalog = JSON.parse(await readFile(join(root, 'SharedAssets/image-assets/catalog.json'), 'utf8'));
  assert.equal(catalog.assets.length, 1);
  assert.equal(catalog.assets[0].robloxId, 'rbxassetid://123');
  assert.equal((await store().list()).find(x => x.id === studId)?.eggy?.uri, 'custom://tile');
});

test('内嵌 PNG、遮罩和进度条按字节合并，保存重开后复用，源图变化时失效', async () => {
  const { preview, root } = await fixture();
  const doc = strategy.createDocument('TestUI');
  for (const type of ['EUIImage', 'EUIClippingNode', 'EUILoadingBar', 'EUIProgressTimer']) {
    const node = strategy.createNode(type);
    node.properties[type === 'EUIClippingNode' ? 'ClippingImage' : 'Image'] = preview.dataUrl;
    doc.root.children.push(node);
  }
  const { missing } = await prepareEggy(doc, [], 'p');
  assert.equal(missing.length, 1);
  assert.equal(missing[0].uses.length, 4);
  doc.root.children[0].eggyImages = { Image: { project: 'p', sha256: missing[0].sha256, uri: 'custom://bound' } };
  const file = join(root, 'TestUI.json');
  await writeDocument(file, doc);
  const reopened = await readDocument(file);
  const plan = await prepareEggy(reopened, [], 'p');
  assert.equal(plan.missing.length, 0);
  assert.equal(plan.snapshot.root.children[1].properties.ClippingImage, 'custom://bound');
  assert.equal(reopened.root.children[0].properties.Image, preview.dataUrl);
  reopened.root.children[0].properties.Image = 'data:image/png;base64,' + (await readFile('src/assets/images/Placeholder.png')).toString('base64');
  assert.equal((await prepareEggy(reopened, [], 'p')).missing.length, 2);
});

test('主进程仅向 Kit 发送设计树、交互脚本和指定目标，断连不重发', async t => {
  const { root, workspace, store } = await fixture();
  const calls: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    calls.push(JSON.parse(String(options.body)));
    assert.deepEqual(options.headers, { 'Content-Type': 'application/json' });
    if (url.endsWith('/target')) return Response.json({ projectId: 'kit', mapName: '地图', pid: 42, mapId: '123' });
    throw new Error('lost');
  });
  const target = await eggyTarget(workspace);
  const doc = strategy.createDocument('Example');
  for (const type of Object.keys(eggyNodes).slice(1)) doc.root.children.push(strategy.createNode(type));
  doc.root.children[1].properties.Image = studId;
  const images = store();
  await images.update(config((await images.list()).find(x => x.id === studId)!, 'custom://tile'));
  const { snapshot } = await prepareEggy(doc, await images.list(), 'p');
  const taskId = crypto.randomUUID();
  assert.equal((await eggySend(workspace, images, { action: 'export', target, taskId, document: snapshot })).state, 'unknown');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { root });
  assert.equal(calls[1].tree.children.length, 15);
  assert.equal(calls[1].tree.children[1].stud, true);
  assert.equal(calls[1].tree.children[1].properties.Image, 'custom://tile');
  assert.equal(calls[1].source, doc.scripts.source);
  assert.equal(calls[1].mapName, undefined);
  assert.equal(calls[1].integration, undefined);
  await assert.rejects(eggySend('other', images, { action: 'task', target, taskId }));
});

test('批量遇到缺图继续，断连暂停，恢复查询后仅提交剩余项', async () => {
  const events: string[] = [];
  const hooks = {
    eggy: true, load: async (name: string) => strategy.createDocument(name),
    validationError: ({ name }: { name: string }) => name === 'Missing' ? '缺图' : '',
    submit: async ({ name }: { name: string }) => {
      events.push(name);
      return { id: name, name, status: name === 'Lost' ? 'unknown' as const : 'succeeded' as const, message: '结果' };
    },
    status: async ({ id }: { id: string }) => { events.push('query:' + id); return { id, name: id, status: 'succeeded' as const, message: '完成' }; },
    onUpdate() {},
  };
  const first = await runSequentialExport(['First','Missing','Lost','Last'].map(name => ({ name, path: name })), hooks);
  assert.deepEqual(first.map(x => x.status), ['succeeded','failed','uncertain','skipped']);
  await runSequentialExport(first.slice(2), hooks);
  assert.deepEqual(events, ['First','Lost','query:Lost','Last']);
});
