import { test } from 'node:test';
import childProcess from 'node:child_process';
import { LuaFactory } from 'wasmoon';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ImageAssetStore } from '../electron/image-assets';
import { eggySend, eggyTarget, pageScriptDigest, pageScriptSource, retirementIds, skinReceipts, verifyViewScripts, viewBundle } from '../electron/eggy-export';
import { createHash } from 'node:crypto';
import { imageRequest, planBatch, repairSummary, retirementMessage, taskMessage, verifyReopened } from '../src/editor/eggyDelivery';
import { applyImageAsset, resolveImageAssets, studId, type ImageAsset } from '../src/shared/imageAssets';
import { eggyBatch, prepareEggy } from '../src/shared/eggyExport';
import { eggyBase, renameCanvas } from '../src/shared/eggyView';
import { projectStrategy } from '../src/editor/roblox';
import { eggyNodes } from '../src/editor/eggy';
import { runSequentialExport } from '../src/editor/batchExport';
import { readDocument, writeDocument } from '../electron/documents';
import { allNodes } from '../src/shared/uiDocument';

const strategy = projectStrategy('eggy');
test('仅在导出副本省略关闭触摸节点的非默认吞触属性', async t => {
  const doc = strategy.createDocument('SettingsUI');
  const group = strategy.createNode('EUILayout'), button = strategy.createNode('EUIButton');
  Object.assign(group.properties, { TouchEnabled: false, SwallowTouchEnabled: false });
  Object.assign(button.properties, { TouchEnabled: true, SwallowTouchEnabled: false });
  group.children.push(button);
  doc.root.children.push(group);
  const plan = await prepareEggy(doc, [], 'p', new Map(), []);
  const { workspace, store } = await fixture();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const target = { workspace, projectId: 'kit', mapId: '2', mapName: '测试', pid: 1, overwrite: 1 as const, viewProtocol: 1 as const };
  const taskId = crypto.randomUUID();
  let tree: typeof doc.root | undefined;
  t.mock.method(childProcess, 'execFile', (_file: string, _args: string[], _opts: object, done: Function) =>
    done(null, JSON.stringify({ execution_mode: 'sync_eval', result: 'ready' })));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/target')) return Response.json(target);
    tree = JSON.parse(String(init.body)).documents[0].tree;
    return Response.json({ taskId, state: 'success' });
  });
  await eggySend(workspace, store(), { action: 'plan', taskId, target, batch: eggyBatch([plan]) });
  assert.ok(tree);
  const copy = tree.children[0];
  assert.equal(copy.properties.SwallowTouchEnabled, undefined);
  assert.equal(copy.children[0].properties.SwallowTouchEnabled, false);
  assert.equal(group.properties.SwallowTouchEnabled, false);
  assert.match(plan.warnings.join(' '), /1.*SwallowTouchEnabled/);
});

test('旧蛋仔界面补齐默认字体，导出保留标签和按钮字体，拒绝未知字体', async () => {
  const doc = strategy.createDocument('FontUI');
  const label = strategy.createNode('EUITextLabel'), button = strategy.createNode('EUIButton');
  doc.root.children.push(label, button);
  delete label.properties.Font;
  delete button.properties.ButtonTextFont;
  const migrated = strategy.validate(doc);
  const [text, action] = migrated.root.children;
  assert.equal(text.properties.Font, 'hkxzyt_w9_gb.ttf');
  assert.equal(action.properties.ButtonTextFont, 'hkxzyt_w9_gb.ttf');
  text.properties.Font = 'Huakangweibei_w7.ttf';
  action.properties.ButtonTextFont = 'HuaWenYuanTi-Bold-2.ttf';
  const { snapshot } = await prepareEggy(strategy.validate(migrated), [], 'p');
  assert.equal(snapshot.root.children[0].properties.Font, text.properties.Font);
  assert.equal(snapshot.root.children[1].properties.ButtonTextFont, action.properties.ButtonTextFont);
  text.properties.Font = 'unknown.ttf';
  assert.throws(() => strategy.validate(migrated), /Font/);
});

test('原图和皮肤共用属性导出，保留动态键、默认字段和脚本，按内容去重', async () => {
  const doc = strategy.createDocument('AttributeUI');
  const button = strategy.createNode('EUIButton');
  doc.root.children.push(button);
  button.skinBinding = { skinId: 's', images: [{ imageId: 'a', key: '正常', field: 'NormalImage' }] };
  button.assetBindings = [{ assetId: 'b', key: '按下', field: 'PressImage' }, { assetId: 'b', key: '动态' }];
  const png = 'data:image/png;base64,' + (await readFile('src/assets/images/Placeholder.png')).toString('base64');
  const renders = ['正常', '按下', '动态'].map(key => ({ node: button.id, key, png }));
  await assert.rejects(prepareEggy(doc, [], 'p'), /Attribute/);
  await assert.rejects(prepareEggy(doc, [], 'p', new Map(), renders.slice(0, 2)), /动态/);
  const plan = await prepareEggy(strategy.validate(doc), [], 'p', new Map(), renders);
  const batch = eggyBatch([plan]);
  assert.equal(Object.keys(batch.images).length, 1);
  assert.deepEqual(batch.documents[0].native, { [button.id]: { NormalImage: '正常', PressImage: '按下' } });
  assert.deepEqual(plan.snapshot.scripts, doc.scripts);
  assert.equal(plan.snapshot.root.children[0].assetBindings, undefined);
  assert.equal(button.assetBindings.length, 2);
  plan.resolveGroup(plan.missing[0], 'custom://123');
  assert.deepEqual(plan.attributes, [{ nodeId: button.id, attributes: { 正常: 'custom://123', 按下: 'custom://123', 动态: 'custom://123' } }]);
});

test('补传按内容计入上传总数，跨页绑定逐项统计，兼容旧 Kit', () => {
  const hashes = Array.from({ length: 20 }, (_, i) => i.toString(16).padStart(64, '0'));
  const plan = {
    changes: Array.from({ length: 48 }, (_, i) => ({
      documentId: i < 24 ? 'a' : 'b', nodeId: String(i), key: '正常图片', kind: 'add', old: '', sha256: hashes[i % 20],
    })),
    stats: { collected: 57, unique: 29, reused: 9, added: 18, replaced: 2, recyclable: 0, writes: 48, unbinds: 0 },
    uploads: hashes, blocked: {}, protected: {},
  };
  assert.equal(repairSummary(plan), undefined);
  const repairs = Object.fromEntries(hashes.map((sha, i) => [sha, { missingIds: ['old' + i, 'older' + i] }]));
  const summary = repairSummary({ ...plan, repairs })!;
  assert.deepEqual([summary.uploads, summary.repairs, summary.bindings], [20, 20, 48]);
  const message = taskMessage({ taskId: 't', phase: 'paused', state: 'unknown', plan: { ...plan, repairs }, uploaded: 1 });
  assert.match(message, /复用 9.*预计上传 20 张，其中补传 20 张.*48 处绑定.*已获上传回执 1/);
});

test('画布改名保留文档 ID、View 和组件归属，只更新模板声明', async () => {
  const doc = strategy.createDocument('OldUI');
  const renamed = renameCanvas(doc, 'NewUI');
  assert.equal(renamed.id, doc.id);
  assert.equal(renamed.scripts.source, doc.scripts.source.replace('CanvasName = "OldUI"', 'CanvasName = "NewUI"'));
  const target = { workspace: '', projectId: 'p', mapId: 'm', mapName: '', pid: 1, overwrite: 1 as const, viewProtocol: 1 as const };
  const { viewBundle: bundle } = await viewBundle(target, [{ name: renamed.name, documentId: renamed.id, source: renamed.scripts.source }]);
  assert.equal(bundle!.pages[0].cls, 'COldView');
  assert.equal(bundle!.pages[0].canvas, 'NewUI');
  assert.equal(renameCanvas({ ...doc, name: 'Mismatch' }, 'Other').scripts.source, doc.scripts.source);
});

test('画布图片按 Kit 实际生成的 View 校验，目标和读回均须符合快照', () => {
  const { root, id } = strategy.createDocument('TestUI');
  const child = strategy.createNode('EUIButton');
  child.name = 'Panel"1';
  root.children = [child];
  const attributes = [{ nodeId: root.id, attributes: { 标题: 'a', Button: 'b' } }];
  const source = 'return CTestView;\n';
  const sha = (text: string) => createHash('sha256').update(text).digest('hex');
  assert.equal(pageScriptDigest(source, 'CTestView', root, [{ ...attributes[0], nodeId: child.id }]), sha(source));
  // Reference output from Kit v1 eggy_views.page_source, including sorted keys and Lua escaping.
  const target = '25c6b37104195363f76b43f183f064d43cd2e1e5f227616856cf14c312855cc2';
  assert.equal(sha(pageScriptSource(source, "CTestView", root, attributes)), target);
  const frozen = [{ id, attributes, script: pageScriptDigest(source, 'CTestView', root, attributes) }];
  const base = { cls: 'CUIView', documentId: null, path: 'CUIView.lua', old: null, target: sha(eggyBase), readback: sha(eggyBase) };
  const page = { cls: 'CTestView', documentId: id, path: 'CTestView.lua', old: null, target, readback: target };
  verifyViewScripts([id], [base, page], frozen);
  assert.throws(() => verifyViewScripts([id], [base, { ...page, readback: sha(source) }], frozen), /原快照/);
  assert.throws(() => verifyViewScripts([id], [base, { ...page, target: sha(source), readback: sha(source) }], frozen), /原快照/);
});

test('CUIView v1 按批次校验父类、返回值、语法与版本，只交付一个公共类', async () => {
  const target = { workspace: '', projectId: 'p', mapId: 'm', mapName: '地图', pid: 1, overwrite: 1 as const, viewProtocol: 1 as const };
  const pages = ['RebirthUI', 'CollectionUI'].map(name => ({ name, documentId: crypto.randomUUID(), source: strategy.createDocument(name).scripts.source }));
  const bundle = (await viewBundle(target, pages)).viewBundle!;
  const updated = (await viewBundle({ ...target, finalScripts: 2 }, pages)).viewBundle!;
  assert.equal(updated.version, 2);
  assert.ok(updated.modules?.includes('common/Framework/FShared'));
  assert.deepEqual(updated.pages, bundle.pages);
  assert.deepEqual(bundle.pages.map(p => p.cls), ['CRebirthView', 'CCollectionView']);
  assert.equal(bundle.sha256, '18a5a72f197c0b3397d5305f7359aa8fdcce7ea565ea5403e435b325329c1561');
  await assert.rejects(viewBundle({ ...target, viewProtocol: undefined }, pages), /升级/);
  await assert.rejects(viewBundle(target, [...pages, pages[0]]), /重复/);
  for (const source of ['return {}', pages[1].source.replace(', CUIView)', ', Other)'),
    pages[1].source.replace('return CCollectionView', 'return CInvalidView'),
    pages[1].source.replace('function', 'oops function')]) {
    await assert.rejects(viewBundle(target, [pages[0], { ...pages[1], source }]));
  }
});
test('重生源文件的静态字段与手工图片分离', { skip: !process.env.REBIRTH_UI_FILE }, async () => {
  const doc = await readDocument(process.env.REBIRTH_UI_FILE!);
  const nodes = allNodes(doc.root);
  assert.equal(doc.name, 'RebirthUI');
  for (const [parent, child, expected] of [
    ['CurrentImg', 'StrengthValueTxt', '7 倍'], ['NextImg', 'StrengthValueTxt', '7.5 倍'],
    ['CurrentMoneyImg', 'MoneyValueTxt', '3.4 倍'], ['NextMoneyImg', 'MoneyValueTxt', '3.6 倍'],
    ['ProgressBarGroup', 'Value', '等级  317 / 325'], ['PaidPurchaseBtn', 'CostTxt', '60'],
    ['Close', 'CloseMark', ''],
  ]) {
    const node = nodes.find(n => n.name === parent)?.children.find(n => n.name === child);
    assert.equal(node?.properties.Text, expected, parent);
  }
  const bindings = nodes.flatMap(n => (n.skinBinding?.images ?? []).map(image => ({ n, image })));
  assert.equal(bindings.length, 11);
  for (const { n, image } of bindings) {
    assert.equal(image.field, n.className === 'EUIButton' ? 'NormalImage' : 'Image');
    assert.ok(!n.assetBindings?.some(item => item.field === image.field));
    assert.ok(!n.properties[image.field!]);
  }
  assert.deepEqual(nodes.find(n => n.name === 'Close')?.properties.Size, { x: 60, y: 60 });
  assert.equal(nodes.flatMap(n => n.assetBindings ?? []).length, 8);
});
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
test('全工程计算图片摘要，只传当前页节点，读取失败时停止预检', async t => {
  const { workspace, store, preview } = await fixture();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const dir = join(workspace, 'interfaces');
  await mkdir(dir);
  const doc = strategy.createDocument('SettingsUI'), other = strategy.createDocument('ShopUI');
  await writeDocument(join(dir, 'SettingsUI.json'), doc, undefined, 'eggy');
  await writeDocument(join(dir, 'ShopUI.json'), other, undefined, 'eggy');
  await writeFile(join(dir, 'ShopUI.tests.json'), '{}');
  const batch = eggyBatch([await prepareEggy(doc, [], 'p', new Map(), [])]);
  const target = { workspace, projectId: 'kit', mapId: '2', mapName: '测试', pid: 1,
    overwrite: 1 as const, workspaceImages: 1 as const, viewProtocol: 1 as const };
  const taskId = crypto.randomUUID();
  const request = { action: 'plan' as const, taskId, target, batch };
  const data = preview.dataUrl.split(',')[1];
  const hash = createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex');
  let calls = 0;
  t.mock.method(childProcess, 'execFile', (_file: string, _args: string[], _opts: object, done: Function) =>
    done(null, JSON.stringify({ execution_mode: 'sync_eval', result: 'ready' })));
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/target')) return Response.json(target);
    const body = JSON.parse(String(init.body));
    if (url.endsWith('/verify-save')) {
      assert.equal(body.workspaceHashes, undefined);
      assert.equal(body.images, undefined);
      return Response.json({ taskId, state: 'success', phase: 'verified' });
    }
    assert.deepEqual(body.documents.map((d: typeof doc) => d.name), ['SettingsUI']);
    assert.deepEqual(body.resourcePages, { [other.id]: { name: 'ShopUI', hashes: [hash] } });
    assert.deepEqual(body.images, { [hash]: data });
    calls++;
    return Response.json({ taskId, state: 'success', plan: { changes: [], blocked: {}, resourceOnly: [hash] } });
  });
  const send = () => eggySend(workspace, store(), request, undefined, async page => {
    assert.equal(page.id, other.id);
    return ['coin','icon'].map(key => ({ node: page.root.id, key, png: preview.dataUrl }));
  });
  assert.equal((await send()).state, 'success');
  const result = await eggySend(workspace, store(), { action: 'verify-save', target, taskId });
  assert.equal(result.phase, 'verified');
  const current = { ...target, prepareCanvas: 1 as const, finalScripts: 2 as const, retirementProtocol: 2 as const };
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url.endsWith('/target')) return Response.json(current);
    const body = JSON.parse(String(init.body));
    if (url.endsWith('/plan')) {
      assert.equal(body.prepareCanvas, true);
      assert.equal(body.viewBundle.version, 2);
      assert.equal(body.viewBundle.pages[0].sha256, createHash('sha256').update(body.documents[0].source).digest('hex'));
      return Response.json({ taskId, state: 'success', planId: 'plan', digest: 'digest',
        plan: { changes: [], blocked: {}, recycle: ['old'], retirementHashes: { old: 'a'.repeat(64) } } });
    }
    if (url.endsWith('/apply')) {
      assert.deepEqual(body.retireIds, ['old']);
      return Response.json({ taskId, state: 'running' });
    }
    assert.deepEqual(body.workspaceHashes, [hash]);
    assert.deepEqual(body.workspaceReferences, []);
    assert.equal(body.images, undefined);
    return Response.json({ taskId, state: 'success', phase: 'verified' });
  });
  const previewV2 = await eggySend(workspace, store(), { ...request, target: current }, undefined, async () => []);
  assert.equal(previewV2.state, 'success', previewV2.message ?? '新版预检失败');
  const applied = await eggySend(workspace, store(), { action: 'apply', target: current, taskId, planId: 'plan', digest: 'digest' });
  assert.equal(applied.state, 'running', applied.message ?? '投递失败');
  const verified = await eggySend(workspace, store(), { action: 'verify-save', target: current, taskId },
    undefined, async page => [{ node: page.root.id, key: 'coin', png: preview.dataUrl }]);
  assert.equal(verified.phase, 'verified');
  await writeFile(join(dir, 'Bad.json'), '{');
  await assert.rejects(send(), /Bad.json/);
  assert.equal(calls, 1);
  assert.deepEqual(batch.images, {});
});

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
  const renders = button.assetBindings!.map(item => ({ node: button.id, key: item.key, png: preview.dataUrl }));
  const missing = await prepareEggy(document, await images.list(), 'p', new Map(), renders);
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
  assert.equal(resolved.root.children[0].properties.PressImage, '');
  assert.deepEqual(resolved.root.children[0].assetBindings, button.assetBindings);
  await writeFile(newFile, await readFile('src/assets/images/Placeholder.png'));
  assert.equal((await images.list()).find(item => item.id === a.id)?.eggy?.uri, '');
  await images.removeProjectImage(a.id);
  assert.deepEqual(await readdir(join(dir, '子目录')), []);
  await assert.rejects(prepareEggy(resolved, [], 'p', new Map(), []), /缺少成图/);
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

test('拒绝旧图快照、直接地址和内嵌 PNG，覆盖加载、保存与导出', async () => {
  const { root, preview } = await fixture();
  for (const [kind, field] of [['EUIImage', 'Image'], ['EUIClippingNode', 'ClippingImage'],
    ['EUIButton', 'PressImage'], ['EUILoadingBar', 'Image'], ['EUIProgressTimer', 'Image']]) {
    const doc = strategy.createDocument('Shop');
    const node = strategy.createNode(kind);
    doc.root.children.push(node);
    for (const uri of ['custom://123', preview.dataUrl, 'official://image/11017', studId, 'local.png']) {
      node.properties[field] = uri;
      assert.throws(() => strategy.validate(doc), /GetAttribute/);
      await assert.rejects(prepareEggy(doc, [], 'p', new Map(), []), /GetAttribute/);
    }
    node.properties[field] = '';
    Object.assign(node, { eggyImages: { [field]: { uri: 'custom://lost' } } });
    assert.throws(() => strategy.validate(doc), /eggyImages/);
    await assert.rejects(writeDocument(join(root, 'Shop.json'), doc), /eggyImages/);
  }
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
  doc.scripts.source = 'local CExampleView = {}\nreturn CExampleView';
  for (const type of Object.keys(eggyNodes).slice(1)) doc.root.children.push(strategy.createNode(type));
  const label = doc.root.children.find(n => n.className === 'EUITextLabel')!;
  label.properties.Text = '等级  317 / 325';
  const images = store();
  await images.update(config((await images.list()).find(x => x.id === studId)!, 'custom://tile'));
  const plan = await prepareEggy(doc, await images.list(), 'p');
  const { snapshot } = plan;
  const batchRoot = eggyBatch([plan]).documents[0].document.root;
  assert.equal(batchRoot.children.find(n => n.id === label.id)?.properties.Text, '等级  317 / 325');
  const taskId = crypto.randomUUID();
  assert.equal((await eggySend(workspace, images, { action: 'export', target, taskId, document: snapshot })).state, 'unknown');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { root });
  assert.equal(calls[1].tree.children.length, 15);
  assert.equal(calls[1].tree.children[doc.root.children.indexOf(label)].properties.Text, '等级  317 / 325');
  assert.equal(calls[1].tree.children[1].properties.Image, '');
  assert.equal(calls[1].source, doc.scripts.source);
  assert.equal(calls[1].mapName, undefined);
  assert.equal(calls[1].integration, undefined);
  await assert.rejects(eggySend('other', images, { action: 'task', target, taskId }));
});

test('交互和模拟脚本均拒绝直接图片地址', async () => {
  const doc = strategy.createDocument('Shop');
  for (const kind of ['source', 'integration'] as const) {
    for (const literal of ['"custom://abc"', "'data:image/png;base64,AAAA'", '[[official://image/1]]']) {
      doc.scripts[kind] = 'icon.Image = ' + literal;
      assert.throws(() => strategy.validate(doc), /GetAttribute/);
      await assert.rejects(prepareEggy(doc, [], 'p'), /GetAttribute/);
    }
    doc.scripts[kind] = 'icon.Image = icon:GetAttribute("普通")';
  }
});

test('皮肤按最终字节去重，跨节点回填，校验 Kit 能力和读回，隔离工程回执', async t => {
  const { root, workspace, store } = await fixture();
  const images = store();
  let supported = true, wrong = false, uploads = 0;
  const calls: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    const body = JSON.parse(String(options.body));
    if (url.endsWith('/target')) return Response.json({ projectId: 'kit', mapName: '地图', pid: 42, mapId: '123', skinAttributes: supported ? 1 : undefined });
    calls.push(body);
    if (url.endsWith('/image')) {
      assert.equal(body.replace, false);
      assert.ok(body.data && !body.path);
      return Response.json({ taskId: body.taskId, state: 'success', receipt: { sha256: body.sha256, uri: 'custom://' + ++uploads, assetType: 'Image' } });
    }
    return Response.json({ taskId: body.taskId, state: 'success', attributes: wrong ? [] : body.attributes });
  });
  const target = await eggyTarget(workspace);
  const doc = strategy.createDocument('Reward');
  doc.scripts.source = 'local CRewardView = {}\nreturn CRewardView';
  const keys = ['正常图片', '按下图片', '禁用图片', '已领取图片'];
  const png = await Promise.all(['Frame', 'ScreenGui', 'ImageLabel', 'TextButton', 'ScrollingFrame'].map(async icon =>
    'data:image/png;base64,' + (await readFile('src/assets/roblox-node-icons/' + icon + '.png')).toString('base64')));
  for (let i = 0; i < 2; i++) {
    const button = strategy.createNode('EUIButton');
    button.skinBinding = { skinId: 'green', images: keys.map((key, n) => ({ imageId: 'id' + n, key })) };
    doc.root.children.push(button);
  }
  async function deliver() {
    const renders = doc.root.children.flatMap(n => n.skinBinding ? keys.map((key, i) => ({ node: n.id, key, png: png[i] })) : []);
    const plan = await prepareEggy(doc, [], 'p', new Map(await skinReceipts(root, workspace, target)), renders);
    for (const group of [...plan.missing]) {
      const reply = await eggySend(workspace, images, imageRequest(target, group), root);
      assert.equal(reply.state, 'success', reply.message ?? '上传失败');
      plan.resolveGroup(group, reply.receipt!.uri);
    }
    return eggySend(workspace, images, { action: 'export', taskId: crypto.randomUUID(), document: plan.snapshot, attributes: plan.attributes, target });
  }
  await assert.rejects(prepareEggy(doc, [], 'p'), /Attribute/);
  assert.equal((await deliver()).state, 'success');
  assert.equal(uploads, 4);
  const first = calls.at(-1);
  assert.equal(first.attributes.length, 2);
  assert.deepEqual(first.attributes[0].attributes, first.attributes[1].attributes);
  assert.equal(Object.keys(first.attributes[0].attributes).length, 4);
  assert.equal(first.documentId, doc.id);
  assert.equal(first.tree.children[0].skinBinding, undefined);
  assert.equal(first.source, doc.scripts.source);
  assert.equal((await deliver()).state, 'success');
  assert.equal(uploads, 4);
  png[1] = png[4];
  await deliver();
  assert.equal(uploads, 5);
  assert.equal(calls.at(-1).attributes[1].attributes['按下图片'], 'custom://5');
  assert.deepEqual(await skinReceipts(root, workspace, { ...target, projectId: 'other' }), []);
  delete doc.root.children[1].skinBinding;
  await deliver();
  assert.equal(calls.at(-1).attributes.length, 1);
  wrong = true;
  assert.equal((await deliver()).state, 'unknown');
  supported = false;
  await assert.rejects(deliver(), /Kit/);
});

test('整批快照保留四状态键，按成图字节跨页合并，忽略本地过期回执', async () => {
  const { workspace, root, preview } = await fixture();
  const target = { workspace, projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, overwrite: 1 as const };
  await mkdir(join(root, 'skin-uploads'), { recursive: true });
  assert.deepEqual(await skinReceipts(root, workspace, target), []);
  const keys = ['正常', '按下', '禁用', '领取'];
  async function page(name: string, first: string) {
    const doc = strategy.createDocument(name);
    const node = strategy.createNode('EUIButton');
    node.skinBinding = { skinId: 'skin', images: keys.map((key, i) => ({ key, imageId: key, ...(!i && { field: 'NormalImage' as const }) })) };
    doc.root.children.push(node);
    return prepareEggy(doc, [], 'p', new Map(), keys.map((key, i) => ({ node: node.id, key, png: i ? preview.dataUrl : first })));
  }
  const shop = await page('Shop', preview.dataUrl);
  const bag = await page('Bag', 'data:image/png;base64,' + (await readFile('src/assets/roblox-node-icons/Frame.png')).toString('base64'));
  const batch = eggyBatch([shop, bag]);
  assert.equal(Object.keys(batch.images).length, 2);
  const [a,b] = batch.documents.map(d => d.attributes[0].attributes);
  assert.deepEqual(Object.values(batch.documents[0].native!), [{ NormalImage: keys[0] }]);
  assert.deepEqual(Object.keys(a), keys);
  assert.deepEqual(keys.filter(k => a[k] !== b[k]), ['正常']);
  assert.throws(() => imageRequest(target, shop.missing[0]), /整批预检/);
  assert.deepEqual(eggyBatch([shop]).documents[0], batch.documents[0]);
});

test('多个同名画布由用户选择，重建前提示 ID 变化，自动化不猜', async t => {
  const target = { workspace: '', projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1 };
  const page = await prepareEggy(strategy.createDocument('Test'), [], 'p', new Map(), []);
  const uid = page.snapshot.id;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const choices: boolean[] = [];
  const prompts: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    confirm(message: string) { prompts.push(message); return choices.shift(); },
    eggyKit: { async send({ action, canvasIds, taskId }: any) {
      assert.equal(action, 'plan');
      if (!canvasIds) return { ok: true, value: { taskId, state: 'failed',
        candidates: { [uid]: { name: 'Test', ids: ['1', '2'] } } } };
      assert.deepEqual(canvasIds, { [uid]: '2' });
      const adoptions = { [uid]: { canvasId: '2', name: 'Test', nodes: 2, properties: [], automatic: false, replaceExisting: true } };
      return { ok: true, value: { taskId, state: 'success', plan: { changes: [], adoptions }, planId: 'p', digest: 'd' } };
    } },
  } });
  const preview = await planBatch(target, [page], undefined, {});
  assert.equal(preview.request.action, 'plan');
  assert.equal(prompts.length, 0);
  choices.push(false, true, false);
  await assert.rejects(planBatch(target, [page]), /取消重建/);
  assert.match(prompts.at(-1)!, /画布 ID 2.*节点 ID 将变化/);
  choices.push(false, true, true);
  assert.equal((await planBatch(target, [page])).request.action, 'apply');
  const chosen = await planBatch(target, [page], undefined, { canvasIds: { [uid]: '2' } });
  assert.match(Object.values(chosen.preview.warnings!)[0], /节点 ID 将变化/);
});

test('桌面和 MCP 自动采用新旧 Kit 唯一同名画布，拒绝复检换号', async t => {
  const target = { workspace: '', projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1 };
  const page = await prepareEggy(strategy.createDocument('Test'), [], 'p', new Map(), []);
  const uid = page.snapshot.id;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  let modern = false, id = '42', calls = 0;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    confirm() { assert.fail('不应弹窗'); },
    eggyKit: { async send({ action, canvasIds, taskId }: any) {
      calls++;
      assert.equal(action, 'plan');
      if (!modern && !canvasIds) return { ok: true, value: { taskId, state: 'failed',
        candidates: { [uid]: { name: 'Test', ids: ['42'] } } } };
      if (!modern) assert.deepEqual(canvasIds, { [uid]: '42' });
      const adoptions = { [uid]: { canvasId: id, name: 'Test', nodes: 2, properties: [],
        ...(modern && { automatic: true, replaceExisting: true }) } };
      return { ok: true, value: { taskId, state: 'success', plan: { changes: [], adoptions }, planId: 'p', digest: 'd' } };
    } },
  } });
  for (modern of [true, false]) for (const mode of [undefined, {}]) {
    calls = 0;
    assert.equal((await planBatch(target, [page], undefined, mode)).request.action, 'apply');
    assert.equal(calls, modern ? 1 : 2);
  }
  id = '43';
  await assert.rejects(planBatch(target, [page]), /选定画布已变化/);
});

test('原画布已删除时自动重建，复检必须对应原 ID，后续导出不重复确认', async t => {
  const target = { workspace: '', projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1 };
  const page = await prepareEggy(strategy.createDocument('CollectionUI'), [], 'p', new Map(), []);
  const uid = page.snapshot.id;
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const prompts: string[] = [];
  const calls: string[] = [];
  let accept = false, linked = false, id = 'rebuild-42';
  Object.defineProperty(globalThis, 'window', { configurable: true, value: {
    confirm(message: string) { prompts.push(message); return accept; },
    eggyKit: { async target() { return { ok: true, value: { ...target, saveVerification: 'reopen' } }; },
    async send({ action, canvasIds, taskId }: any) {
      if (action === 'verify-save') return { ok: true, value: { taskId, state: 'failed', message: '同名画布需选择并确认接管' } };
      calls.push(action);
      if (!linked && !canvasIds) return { ok: true, value: { taskId, state: 'failed',
        candidates: { [uid]: { name: 'CollectionUI', ids: ['rebuild-42'], missingId: '42' } } } };
      if (!linked) assert.deepEqual(canvasIds, { [uid]: 'rebuild-42' });
      const adoptions = linked ? undefined : { [uid]: { name: 'CollectionUI', canvasId: id, rebuild: true, nodes: 2, properties: [] } };
      return { ok: true, value: { taskId, state: 'success', plan: { changes: [], adoptions }, planId: 'p', digest: 'd' } };
    } },
  } });
  await assert.rejects(verifyReopened(target), /重新导出/);
  assert.equal(prompts.length, 0);
  assert.equal((await planBatch(target, [page])).request.action, 'apply');
  assert.deepEqual(calls, ['plan', 'plan']);
  id = 'rebuild-43';
  await assert.rejects(planBatch(target, [page]), /重建目标已变化/);
  id = 'rebuild-42';
  assert.equal((await planBatch(target, [page])).request.action, 'apply');
  linked = true;
  assert.equal((await planBatch(target, [page])).request.action, 'apply');
  assert.equal(prompts.length, 0);
});

test('取消整批预检不会投递，缺失界面读回不能标为成功', async t => {
  const { workspace, store } = await fixture();
  const target = { workspace, projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, overwrite: 1 as const, viewProtocol: 1 as const };
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(planBatch(target, [], controller.signal), /abort/i);
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const taskId = crypto.randomUUID();
  const page = await prepareEggy(strategy.createDocument('Test'), [], 'p', new Map(), []);
  const plan = { changes: [], blocked: {} };
  const lua = await new LuaFactory().createEngine();
  t.after(() => lua.global.close());
  await lua.doString(`
    editor = {}
    function editor:GetService(name) assert(name == "EUIService") return self end
    function editor:IsInEUIEditMode() return opened end
    function editor:IsInSceneUICanvasEditMode() return scene end
    function editor:OpenEUIEditor() assert(not opened) opened = true end
    function editor:SwitchToNormalCanvasEditMode() assert(opened and scene) scene = blocked end
    opened, scene, blocked = false, true, true
  `);
  const calls: string[] = [];
  let cliFailure = true;
  t.mock.method(childProcess, 'execFile', async (_file: string, args: string[], _opts: object, done: Function) => {
    calls.push('exec');
    if (cliFailure) return done(Error('exit 1'), JSON.stringify({ error: { code: 'EXEC_TIMEOUT', message: 'editor busy' } }));
    assert.deepEqual(args.slice(0, -1), ['--json', '--editor-instance', '1', 'exec', '--expect-edit-mode']);
    done(null, JSON.stringify({ execution_mode: 'sync_eval', result: await lua.doString(args.at(-1)!) }));
  });
  let pid = 2;
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    calls.push(url.split('/').at(-1)!);
    if (url.endsWith('/target')) return Response.json({ ...target, pid });
    return Response.json(url.endsWith('/plan')
    ? { taskId, plan, state: 'success', planId: 'id', digest: 'digest' }
    : { taskId, plan, state: 'success', phase: 'waitingSave', uris: {}, results: { wrong: { attributes: [] } } });
  });
  const prepare = () => eggySend(workspace, store(), { action: 'plan', taskId, target, batch: eggyBatch([page]) });
  assert.match((await prepare()).message!, /窗口已变化/);
  assert.deepEqual(calls.splice(0), ['target']);
  pid = 1;
  assert.match((await prepare()).message!, /EXEC_TIMEOUT.*editor busy/);
  assert.deepEqual(calls.splice(0), ['target', 'exec']);
  cliFailure = false;
  assert.match((await prepare()).message!, /无法切换/);
  assert.deepEqual(calls.splice(0), ['target', 'exec']);
  await lua.doString('blocked = false');
  for (let i = 0; i < 2; i++) {
    assert.equal((await prepare()).state, 'success');
    assert.deepEqual(calls.splice(0), ['target', 'exec', 'plan']);
  }
  const result = await eggySend(workspace, store(), { action: 'apply', taskId, target, planId: 'id', digest: 'digest' });
  assert.equal(result.state, 'unknown');
  assert.match(result.message!, /原快照/);
});

test('预检拒绝计划外的补传、无效历史 ID 和非本批受管图片', async t => {
  const { workspace, store, preview } = await fixture();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const target = { workspace, projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, overwrite: 1 as const, viewProtocol: 1 as const };
  const doc = strategy.createDocument('Test');
  const node = strategy.createNode('EUIButton');
  node.skinBinding = { skinId: 'skin', images: [{ key: '正常', imageId: 'normal' }] };
  doc.root.children.push(node);
  const page = await prepareEggy(doc, [], 'p', new Map(), [{ node: node.id, key: '正常', png: preview.dataUrl }]);
  const batch = eggyBatch([page]);
  const taskId = crypto.randomUUID();
  const [sha256] = Object.keys(batch.images);
  const stats = { collected: 1, unique: 1, reused: 0, added: 1, replaced: 0, recyclable: 0, writes: 1, unbinds: 0 };
  const plan = { changes: [{ documentId: doc.id, nodeId: node.id, key: '正常', sha256 }], blocked: {},
    stats: stats as typeof stats | undefined, protected: {},
    uploads: [] as string[], repairs: { [sha256]: { missingIds: ['old'] } } };
  t.mock.method(childProcess, 'execFile', (_file: string, _args: string[], _opts: object, done: Function) =>
    done(null, JSON.stringify({ execution_mode: 'sync_eval', result: 'ready' })));
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    if (url.endsWith('/target')) return Response.json(target);
    assert.ok(url.endsWith('/plan'));
    return Response.json({ taskId, plan, state: 'success', planId: 'id', digest: 'digest' });
  });
  const check = async (reason = /补传项/) => {
    const result = await eggySend(workspace, store(), { action: 'plan', taskId, target, batch });
    assert.match(result.message!, reason);
    assert.equal(result.planId, undefined);
  };
  await check();
  plan.uploads.push(sha256);
  plan.repairs[sha256].missingIds = ['custom://old'];
  await check();
  plan.repairs[sha256].missingIds = ['old'];
  plan.stats = undefined;
  await check(/补传计划/);
  for (const added of [-1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
    plan.stats = { ...stats, added };
    await check(/补传计划/);
  }
  plan.stats = stats;
  assert.equal((await eggySend(workspace, store(), { action: 'plan', taskId, target, batch })).state, 'success');
  batch.images = {};
  batch.documents[0].attributes = [];
  await check();
});

test('自动回收状态跟随 Kit，未声明能力时保留旧图', async t => {
  let enabled: boolean | undefined = true;
  t.mock.method(globalThis, 'fetch', async () => Response.json({
    projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, skinAttributes: 1, overwrite: 1, deletion: enabled,
  }));
  assert.match(retirementMessage(await eggyTarget('workspace')), /自动回收已开启/);
  enabled = undefined;
  assert.match(retirementMessage(await eggyTarget('workspace')), /旧图保留/);
});

test('首次投递断连后仅在 Kit 明确查无任务时允许重新预检', async t => {
  const { workspace, store } = await fixture();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const target = { workspace, projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, overwrite: 1 as const };
  const taskId = crypto.randomUUID();
  const images = store();
  let detail = '';
  t.mock.method(globalThis, 'fetch', async () => {
    if (!detail) throw Error('offline');
    return Response.json({ detail }, { status: 409 });
  });
  const progress = () => eggySend(workspace, images, { action: 'progress', taskId, target });
  const applied = await eggySend(workspace, images, { action: 'apply', taskId, target, planId: 'id', digest: 'digest' });
  assert.equal(applied.state, 'unknown');
  assert.equal((await progress()).state, 'unknown');
  detail = '任务目标已变化';
  assert.equal((await progress()).state, 'unknown');
  assert.equal((await eggySend(workspace, images, { action: 'resume', taskId, target })).state, 'unknown');
  detail = '没有对应任务或计划已过期，请重新预检';
  assert.equal((await progress()).state, 'failed');
  assert.equal((await eggySend(workspace, images, { action: 'resume', taskId, target })).state, 'failed');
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

test('回收授权只接受工作区不再使用且可核对摘要的图片', () => {
  const hash = 'a'.repeat(64);
  const plan = { recycle: ['123'], retirementHashes: { '123': hash }, blocked: {} };
  assert.deepEqual(retirementIds(plan, {}), ['123']);
  assert.throws(() => retirementIds(plan, { [hash]: 'png' }), /引用/);
  assert.throws(() => retirementIds({ ...plan, retirementHashes: {} }, {}), /引用/);
  assert.throws(() => retirementIds({ ...plan, blocked: { shop: 'error' } }, {}), /预检失败/);
});
