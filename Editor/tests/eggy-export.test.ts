import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { ImageAssetStore } from '../electron/image-assets';
import { eggySend, eggyTarget, pageScriptDigest, pageScriptSource, retirementIds, verifyViewScripts, viewBundle } from '../electron/eggy-export';
import { createHash } from 'node:crypto';
import { deliveryPlans, imageRequest, planBatch, repairSummary, retirementMessage, taskMessage, taskNotice, verifyReopened } from '../src/editor/eggyDelivery';
import { applyImageAsset, resolveImageAssets, studId, type ImageAsset } from '../src/shared/imageAssets';
import { eggyBatch, prepareEggy } from '../src/shared/eggyExport';
import { eggyBase, renameCanvas } from '../src/shared/eggyView';
import { projectStrategy } from '../src/editor/roblox';
import { eggyNodes } from '../src/editor/eggy';
import { createEggyExport } from '../src/editor/eggyAutomation';
import { readDocument, writeDocument } from '../electron/documents';
import { allNodes } from '../src/shared/uiDocument';

const strategy = projectStrategy('eggy');
test('并行准备按选择顺序汇总，隔离失败并在取消时等待在途页面', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const pages = ['First', 'Second', 'Third', 'Fourth'].map(name => strategy.createDocument(name));
  let active = 0, peak = 0, calls = 0, cancelled = false;
  const finished: string[] = [];
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { eggyKit: {
    async preflight(doc: typeof pages[number]) {
      calls++;
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, doc.name === 'First' ? 15 : 1));
      active--;
      return doc.name === 'Second' ? { ok: false, error: '预检失败' } : { ok: true };
    },
    async finishImages(id: string) {
      assert.equal(active, 0);
      finished.push(id);
    },
  } } });
  const run = () => deliveryPlans(pages, doc => doc, [], 'project', () => {
    if (cancelled) throw Error('取消');
  });
  const rows = await run();
  assert.equal(peak, 3);
  assert.deepEqual(rows.map(row => row.ok ? row.value.snapshot.id : row.error), [pages[0].id, 'Error: 预检失败', pages[2].id, pages[3].id]);
  calls = 0;
  const pending = run();
  cancelled = true;
  await assert.rejects(pending, /取消/);
  assert.equal(calls, 3);
  assert.equal(new Set(finished).size, 2);
});

test('仅在导出副本省略关闭触摸节点的非默认吞触属性', async t => {
  const doc = strategy.createDocument('SettingsUI');
  const group = strategy.createNode('EUILayout'), button = strategy.createNode('EUIButton');
  Object.assign(group.properties, { TouchEnabled: false, SwallowTouchEnabled: false });
  Object.assign(button.properties, { TouchEnabled: true, SwallowTouchEnabled: false });
  group.children.push(button);
  doc.root.children.push(group);
  const plan = await prepareEggy(doc, [], 'p', []);
  const { workspace, store } = await fixture();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const target = { workspace, projectId: 'kit', mapId: '2', mapName: '测试', pid: 1, overwrite: 1 as const, viewProtocol: 1 as const };
  const taskId = crypto.randomUUID();
  let tree: typeof doc.root | undefined;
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
  await assert.rejects(prepareEggy(doc, [], 'p', renders.slice(0, 2)), /动态/);
  const plan = await prepareEggy(strategy.validate(doc), [], 'p', renders);
  const batch = eggyBatch([plan]);
  assert.equal(Object.keys(batch.images).length, 1);
  assert.deepEqual(batch.documents[0].native, { [button.id]: { NormalImage: '正常', PressImage: '按下' } });
  assert.deepEqual(plan.snapshot.scripts, doc.scripts);
  assert.equal(plan.snapshot.root.children[0].assetBindings, undefined);
  assert.equal(button.assetBindings.length, 2);
  const [hash] = Object.keys(batch.images);
  assert.deepEqual(batch.documents[0].attributes, [{ nodeId: button.id, attributes: { 正常: hash, 按下: hash, 动态: hash } }]);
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

test('恢复导出提示区分上次窗口忙和图片不可见，技术详情保留原始回执', () => {
  const task = { taskId: 'old-task', resumeId: 'old-task', state: 'unknown' as const, phase: 'paused',
    message: '请先恢复未完成任务 old-task SE 窗口暂忙，无法确认地图，请稍后重试 [EDITOR_BUSY]',
    step: 'upload:abcdef', uploaded: 128,
    scripts: [{ cls: 'CTest', path: 'Generated/CTest.lua', target: 'abcdef', old: null, documentId: null }] };
  assert.match(taskNotice(task)!, /上次.*SE.*重新核验并继续.*128/);
  assert.doesNotMatch(taskNotice(task)!, /old-task|upload:|abcdef|Generated/);
  assert.match(taskMessage(task), /EDITOR_BUSY.*upload:abcdef.*Generated/);
  const missing = taskNotice({ ...task, message: '已取得图片 ID abc，图片暂不可见，请重新核验并继续' })!;
  assert.match(missing, /查不到.*共建.*删除/);
  assert.doesNotMatch(missing, /已确认删除|自动补传/);
  assert.equal(taskNotice({ ...task, message: '脚本冲突' }), undefined);
});

test('图片核验失败时定位含原任务回执的工程 JSON，不显示资源 ID 或误报其他记录', async t => {
  const { workspace, store } = await fixture();
  const editorId = 'p', mapId = 'map', taskId = crypto.randomUUID(), resumeId = crypto.randomUUID();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: editorId, mode: 'eggy' }));
  const target = { workspace, projectId: 'kit', mapId, mapName: '测试', pid: 1, overwrite: 1 as const };
  const file = join(workspace, 'eggy-export', createHash('sha256').update(JSON.stringify({ editorId, mapId })).digest('hex') + '.json');
  await mkdir(join(workspace, 'eggy-export'));
  const uris = { h: 'custom://oldImage' };
  t.mock.method(globalThis, 'fetch', async () => Response.json({ taskId, resumeId, state: 'failed',
    message: '已取得图片 ID oldImage，图片暂不可见，请重新核验并继续' }));
  const query = () => eggySend(workspace, store(), { action: 'progress', taskId, target });
  await writeFile(file, JSON.stringify({ tasks: [{ id: resumeId, uris }] }));
  const task = await query();
  assert.match(taskNotice(task)!, /导出记录.*SE 查不到/);
  assert.doesNotMatch(taskNotice(task)!, /oldImage/);
  assert.ok(taskMessage(task).includes(file));
  await writeFile(file, JSON.stringify({ tasks: [{ id: taskId, uris }, { id: resumeId, uris: {} }] }));
  assert.ok(!taskMessage(await query()).includes(file));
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
  const batch = eggyBatch([await prepareEggy(doc, [], 'p', [])]);
  const target = { workspace, projectId: 'kit', mapId: '2', mapName: '测试', pid: 1,
    overwrite: 1 as const, workspaceImages: 1 as const, viewProtocol: 1 as const };
  const taskId = crypto.randomUUID();
  const request = { action: 'plan' as const, taskId, target, batch };
  const data = preview.dataUrl.split(',')[1];
  const hash = createHash('sha256').update(Buffer.from(data, 'base64')).digest('hex');
  let calls = 0;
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
  const send = () => eggySend(workspace, store(), request, async page => {
    assert.equal(page.id, other.id);
    return ['coin','icon'].map(key => ({ node: page.root.id, key, png: preview.dataUrl }));
  });
  assert.equal((await send()).state, 'success');
  const result = await eggySend(workspace, store(), { action: 'verify-save', target, taskId });
  assert.equal(result.phase, 'verified');
  const current = { ...target, finalScripts: 2 as const, retirementProtocol: 2 as const };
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
  const previewV2 = await eggySend(workspace, store(), { ...request, target: current }, async () => []);
  assert.equal(previewV2.state, 'success', previewV2.message ?? '新版预检失败');
  const applied = await eggySend(workspace, store(), { action: 'apply', target: current, taskId, planId: 'plan', digest: 'digest' });
  assert.equal(applied.state, 'running', applied.message ?? '投递失败');
  const verified = await eggySend(workspace, store(), { action: 'verify-save', target: current, taskId },
    async page => [{ node: page.root.id, key: 'coin', png: preview.dataUrl }]);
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
  const missing = await prepareEggy(document, await images.list(), 'p', renders);
  assert.equal(missing.groups.length, 1);
  assert.equal(missing.groups[0].uses.length, 3);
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
  await assert.rejects(prepareEggy(resolved, [], 'p', []), /缺少成图/);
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
      await assert.rejects(prepareEggy(doc, [], 'p', []), /GetAttribute/);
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
    if (url.endsWith('/target')) return Response.json({ projectId: 'kit', mapName: '地图', pid: 42, mapId: '123', prepareCanvas: 1, skinAttributes: 1, nativeSkin: 1, overwrite: 1, viewProtocol: 1 });
    throw new Error('lost');
  });
  const target = await eggyTarget(workspace);
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const doc = strategy.createDocument('Example');
  for (const type of Object.keys(eggyNodes).slice(1)) doc.root.children.push(strategy.createNode(type));
  const label = doc.root.children.find(n => n.className === 'EUITextLabel')!;
  label.properties.Text = '等级  317 / 325';
  const images = store();
  await images.update(config((await images.list()).find(x => x.id === studId)!, 'custom://tile'));
  const plan = await prepareEggy(doc, await images.list(), 'p');
  const batchRoot = eggyBatch([plan]).documents[0].document.root;
  assert.equal(batchRoot.children.find(n => n.id === label.id)?.properties.Text, '等级  317 / 325');
  const taskId = crypto.randomUUID();
  assert.equal((await eggySend(workspace, images, { action: 'plan', target, taskId, batch: eggyBatch([plan]) })).state, 'unknown');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0], { root });
  assert.equal(calls[1].documents[0].tree.children.length, 15);
  assert.equal(calls[1].documents[0].tree.children[doc.root.children.indexOf(label)].properties.Text, '等级  317 / 325');
  assert.equal(calls[1].documents[0].tree.children[1].properties.Image, '');
  assert.equal(calls[1].documents[0].source, plan.exportScripts.source);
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

test('整批快照保留四状态键，按成图字节跨页合并', async () => {
  const { workspace, preview } = await fixture();
  const target = { workspace, projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, overwrite: 1 as const };
  const keys = ['正常', '按下', '禁用', '领取'];
  async function page(name: string, first: string) {
    const doc = strategy.createDocument(name);
    const node = strategy.createNode('EUIButton');
    node.skinBinding = { skinId: 'skin', images: keys.map((key, i) => ({ key, imageId: key, ...(!i && { field: 'NormalImage' as const }) })) };
    doc.root.children.push(node);
    return prepareEggy(doc, [], 'p', keys.map((key, i) => ({ node: node.id, key, png: i ? preview.dataUrl : first })));
  }
  const shop = await page('Shop', preview.dataUrl);
  const bag = await page('Bag', 'data:image/png;base64,' + (await readFile('src/assets/roblox-node-icons/Frame.png')).toString('base64'));
  const batch = eggyBatch([shop, bag]);
  assert.equal(Object.keys(batch.images).length, 2);
  const [a,b] = batch.documents.map(d => d.attributes[0].attributes);
  assert.deepEqual(Object.values(batch.documents[0].native!), [{ NormalImage: keys[0] }]);
  assert.deepEqual(Object.keys(a), keys);
  assert.deepEqual(keys.filter(k => a[k] !== b[k]), ['正常']);
  assert.throws(() => imageRequest(target, shop.groups[0]), /整批预检/);
  assert.deepEqual(eggyBatch([shop]).documents[0], batch.documents[0]);
});

test('自动化按任务 ID 提交冻结计划，目标变化由 Kit 拒绝', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const calls: string[] = [];
  const target = { workspace: 'local', projectId: 'kit', mapId: 'map', pid: 1, mapName: '测试' };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { eggyKit: {
    async target() { calls.push('target'); return { ok: true, value: target }; },
    async preflight() { return { ok: true }; },
    async send(request: import('../src/shared/eggyExport').EggyRequest) {
      calls.push(request.action);
      assert.deepEqual(request.target, target);
      const { taskId } = request;
      return { ok: true, value: request.action === 'plan'
        ? { taskId, state: 'success', planId: 'id', digest: 'digest', plan: { blocked: {} } }
        : { taskId, state: 'failed', message: 'Kit 拒绝目标切换' } };
    },
  } } });
  const send = createEggyExport();
  const editor = { strategy, hasDocument: true, refreshImages: async () => [],
    history: { inspect: () => ({ revision: 1, state: strategy.createDocument('Test') }) },
  } as unknown as Parameters<typeof send>[0];
  const plan = await send(editor, {}, 'session', () => {});
  const args = { operation: 'apply', taskId: plan.task!.taskId };
  const result = await send(editor, args, 'session', () => {});
  assert.equal(result.task?.message, 'Kit 拒绝目标切换');
  await assert.rejects(send(editor, args, 'session', () => {}), /预检/);
  assert.deepEqual(calls, ['target', 'plan', 'apply']);
});

test('多个同名画布由用户选择，重建前提示 ID 变化，自动化不猜', async t => {
  const target = { workspace: '', projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1 };
  const page = await prepareEggy(strategy.createDocument('Test'), [], 'p', []);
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
  const page = await prepareEggy(strategy.createDocument('Test'), [], 'p', []);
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
  const page = await prepareEggy(strategy.createDocument('CollectionUI'), [], 'p', []);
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
  await assert.rejects(verifyReopened(), /重新导出/);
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
  const page = await prepareEggy(strategy.createDocument('Test'), [], 'p', []);
  const plan = { changes: [], blocked: {} };
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, options: RequestInit) => {
    if (url.endsWith('/plan')) {
      assert.equal(JSON.parse(String(options.body)).prepareCanvas, true);
      if (!calls.length) {
        calls.push('rejected');
        return Response.json({ detail: 'Kit 拒绝目标切换' }, { status: 409 });
      }
    }
    calls.push(url.split('/').at(-1)!);
    return Response.json(url.endsWith('/plan')
    ? { taskId, plan, state: 'success', planId: 'id', digest: 'digest' }
    : { taskId, plan, state: 'success', phase: 'waitingSave', uris: {}, results: { wrong: { attributes: [] } } });
  });
  const prepare = () => eggySend(workspace, store(), { action: 'plan', taskId, target, batch: eggyBatch([page]) });
  assert.equal((await prepare()).message, 'Kit 拒绝目标切换');
  assert.deepEqual(calls, ['rejected']);
  for (let i = 0; i < 2; i++) {
    assert.equal((await prepare()).state, 'success');
    assert.deepEqual(calls.splice(1), ['plan']);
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
  const page = await prepareEggy(doc, [], 'p', [{ node: node.id, key: '正常', png: preview.dataUrl }]);
  const batch = eggyBatch([page]);
  const taskId = crypto.randomUUID();
  const [sha256] = Object.keys(batch.images);
  const stats = { collected: 1, unique: 1, reused: 0, added: 1, replaced: 0, recyclable: 0, writes: 1, unbinds: 0 };
  const plan = { changes: [{ documentId: doc.id, nodeId: node.id, key: '正常', sha256 }], blocked: {},
    stats: stats as typeof stats | undefined, protected: {},
    uploads: [] as string[], repairs: { [sha256]: { missingIds: ['old'] } } };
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
    projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, prepareCanvas: 1, skinAttributes: 1, nativeSkin: 1, overwrite: 1, viewProtocol: 1, deletion: enabled,
  }));
  assert.match(retirementMessage(await eggyTarget('workspace')), /自动回收已开启/);
  enabled = undefined;
  assert.match(retirementMessage(await eggyTarget('workspace')), /旧图保留/);
});

test('桌面导出启用失联保护，终止只发送原任务和绑定', async t => {
  const { workspace, store } = await fixture();
  await writeFile(join(workspace, 'project.json'), JSON.stringify({ id: 'p', mode: 'eggy' }));
  const target = { workspace, projectId: 'kit', mapId: 'map', mapName: '测试', pid: 1, overwrite: 1 as const };
  const taskId = crypto.randomUUID();
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    sent.push(new URL(url).pathname);
    if (sent.length === 1) assert.equal(new Headers(init.headers).get('X-Cancellable'), 'true');
    const { root, ...payload } = JSON.parse(String(init.body));
    assert.ok(root);
    assert.deepEqual(payload, { projectId: 'kit', mapId: 'map', pid: 1, editorId: 'p', taskId });
    return Response.json({ taskId, state: 'running', stopping: sent.length === 2 });
  });
  await eggySend(workspace, store(), { action: 'resume', taskId, target, monitorUploads: true });
  const result = await eggySend(workspace, store(), { action: 'cancel', taskId, target });
  assert.deepEqual(sent, ['/ui/resume', '/ui/cancel']);
  assert.equal(result.stopping, true);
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

test('回收授权只接受工作区不再使用且可核对摘要的图片', () => {
  const hash = 'a'.repeat(64);
  const plan = { recycle: ['123'], retirementHashes: { '123': hash }, blocked: {} };
  assert.deepEqual(retirementIds(plan, {}), ['123']);
  assert.throws(() => retirementIds(plan, { [hash]: 'png' }), /引用/);
  assert.throws(() => retirementIds({ ...plan, retirementHashes: {} }, {}), /引用/);
  assert.throws(() => retirementIds({ ...plan, blocked: { shop: 'error' } }, {}), /预检失败/);
});
