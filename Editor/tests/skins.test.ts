import { references, workingReferences } from '../src/shared/skinBinding';
import { rebaseSkins } from '../src/editor/skinSaveHistory';
import { documentCommand } from '../src/editor/commands';
import { CommandHistory } from '../src/history/CommandHistory';
import { decorationSkin } from '../src/editor/decorationSkin';
import { appearance } from '../src/editor/nodeAppearance';
import { dim2 } from '../src/shared/uiDocument';
import { getCapabilities } from '../src/editor/automationCapabilities';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';
import { eggyAuthoringIssues } from '../src/editor/eggyAuthoring';
import { validateSkin } from '../src/editor/skinBake';
import { checkReferences, copySkin } from '../src/shared/skinBinding';
import { prepareSkinSave, saveSkins, skinLibrary } from '../electron/skins';
import { readStyles, changeStyle } from '../electron/project-styles';
import { documentBundlePath, moveDocumentAsset, readDocument, readPreviewImage, saveDocumentBundle, writeDocument } from '../electron/documents';
import { openInterface, saveInterface } from '../electron/automation-files';
import { createProject } from '../electron/projects';
import { studId, type ImageAsset } from '../src/shared/imageAssets';
import { executeCode, getCodeAdapter } from '../electron/code-executor';
import type { Skin } from '../src/shared/uiDocument';

const mini = projectStrategy('mini');

test('Mini 底图从布局取整，允许隐藏模板，拒绝跨平台字段和旧格式', async () => {
  const { skin } = fixture();
  const doc = mini.createDocument('Gift');
  const node = mini.createNode('TextButton');
  node.name = 'CloseBtn';
  node.properties.Visible = false;
  node.properties.Size = { x: { scale: .123, offset: 0 }, y: { scale: 0, offset: 60 } };
  node.miniAction = 'claim';
  node.skinBinding = { skinId: skin.id, images: [{ key: 'base', imageId: 'normal' }] };
  doc.root.children.push(node);
  assert.deepEqual(references(mini.validate(doc), null)[0].size, { x: 158, y: 60 });
  assert.equal(appearance(node).icon, 'TextButton');
  assert.throws(() => robloxStrategy.validate(doc));
  const dir = await mkdtemp(resolve('test-results/mini-source-'));
  const saved = await saveSkins(dir, { ...doc, skinDrafts: [{ skin, base: null }] }, []);
  const file = join(dir, 'interfaces', 'Gift.json');
  await writeDocument(file, saved, undefined, 'mini');
  assert.deepEqual((await readDocument(file, 'mini')).root, doc.root);
  const library = await skinLibrary(dir, [], true, undefined, 'mini');
  assert.equal(library.uses.length, 1);
  assert.equal(library.entries[0].skin.format, 'ui-skin');
  for (const images of [[{ key: 'base', imageId: 'normal', field: 'Image' }], [{ key: 'wrong', imageId: 'normal' }],
    [...node.skinBinding.images, ...node.skinBinding.images]]) {
    node.skinBinding.images = images;
    assert.throws(() => mini.validate(doc));
  }
  const old = JSON.stringify({ ...skin, format: 'eggy-skin' });
  const path = join(dir, 'skins', 'green.json');
  await writeFile(path, old);
  const invalid = await skinLibrary(dir, [], false, undefined, 'mini');
  assert.equal(invalid.entries.length, 0);
  assert.match(invalid.errors[0], /green.json.*eggy-skin.*ui-skin/);
  await assert.rejects(saveSkins(dir, await readDocument(file, 'mini'), []), /green/);
  assert.equal(await readFile(path, 'utf8'), old);
});

test('损坏皮肤单独报告，不阻断无关界面保存，不覆盖原文件', async () => {
  await mkdir('test-results', { recursive: true });
  const dir = await mkdtemp(resolve('test-results/skin-isolation-'));
  const { skin, doc } = fixture();
  await mkdir(join(dir, 'skins'));
  const bad = join(dir, 'skins', 'broken.json');
  await writeFile(bad, '{');
  await saveSkins(dir, { ...doc, skinDrafts: [{skin, base:null}] }, []);
  const lib = await skinLibrary(dir);
  assert.deepEqual(lib.entries.map(e => e.skin.id), ['green']);
  assert.match(lib.errors[0], /broken.json/);
  await assert.rejects(saveSkins(dir, { ...doc, skinDrafts: [{skin:{...skin,id:'broken'},base:null}] }, []));
  assert.equal(await readFile(bad, 'utf8'), '{');
});

test('Mini 可见外描边越界时只能复制装饰组', () => {
  const doc = mini.createDocument();
  const frame = mini.createNode('Frame');
  const stroke = mini.createNode('UIStroke');
  doc.root.children.push(frame);
  frame.children.push(stroke);
  const plan = decorationSkin(doc, frame, []);
  assert.throws(() => plan.apply(true), /外溢/);
  assert.equal(plan.apply(false).root, doc.root);
  stroke.properties.Transparency = 1;
  assert.deepEqual(decorationSkin(doc, frame, []).risks, []);
  stroke.properties.Transparency = 0;
  const child = mini.createNode('Frame');
  child.properties.Size = dim2(10, 10);
  child.children.push(stroke);
  frame.children = [child];
  assert.throws(() => decorationSkin(doc, frame, []).apply(true), /外溢/);
  child.properties.Position = dim2(5, 5);
  assert.deepEqual(decorationSkin(doc, frame, []).risks, []);
});

test('Mini 装饰组新建独立图层并保留宿主，拒绝交互和文本', () => {
  const doc = mini.createDocument('Gifts');
  const gift = mini.createNode('Frame');
  gift.properties.Position = dim2(100, 40);
  gift.properties.Rotation = 45;
  const bow = mini.createNode('Frame');
  bow.properties.Size = dim2(12, 10);
  gift.children.push(bow, mini.createNode('UICorner'), mini.createNode('UIScale'));
  doc.root.children.push(gift);
  const plan = decorationSkin(doc, gift, []);
  assert.deepEqual(plan.apply(false).root, doc.root);
  const result = mini.validate(plan.apply(true));
  const host = result.root.children[0], source = result.skinDrafts![0].skin.images[0].root;
  assert.equal(host.editorRole, 'icon');
  assert.equal(host.id, gift.id);
  assert.equal(host.children[0].className, 'UIScale');
  assert.equal(source.properties.Rotation, 0);
  assert.equal(host.properties.Rotation, 45);
  assert.notEqual(source.children[0].id, bow.id);
  for (const type of ['ImageButton', 'TextLabel', 'UIDragDetector']) {
    gift.children.push(mini.createNode(type));
    assert.throws(() => decorationSkin(doc, gift, []), /动态内容/);
    gift.children.pop();
  }
});

test('Mini 工程安装的制作指南示例可以给两张卡片共享一张底图', async () => {
  const folder = await mkdtemp(resolve('test-results/mini-guide-'));
  const { project } = await createProject(folder, undefined, undefined, 'mini');
  const guide = 'Docs/ui-authoring.md';
  assert.ok(getCapabilities(mini, { detail: 'summary' }).skins?.workflow.some(step => step.includes(guide)));
  const text = await readFile(join(project.path, guide), 'utf8');
  const snippet = text.match(/```lua\s+([\s\S]*?)```/)?.[1];
  assert.ok(snippet);
  const result = await executeCode(getCodeAdapter('mini'), resolve('native-bin'), mini.createDocument(), 'luau', `
    local cardA = ui.nodes.create("Frame", {}).id
    local cardB = ui.nodes.create("Frame", {}).id
    ${snippet}`);
  const [a, b] = result.document.root.children;
  assert.equal(a.skinBinding?.images[0].key, 'base');
  assert.deepEqual(a.skinBinding, b.skinBinding);
  assert.equal(result.document.skinDrafts?.length, 1);
});

test('Mini 制作脚本提供单底图与用途，Roblox 保持隔离', async () => {
  assert.ok(!('skins' in getCapabilities(robloxStrategy)));
  assert.ok('skins' in getCapabilities(mini));
  const doc = mini.createDocument();
  const source = `local img = ui.nodes.create("ImageLabel",{parentId=ui.root.id})
    ui.skins.setRole(img.id, "icon")
    local s=ui.skins.create({name="Gift",width=100,height=80})
    local root=s.nodes.create("Frame",{})
    ui.skins.bind(img.id,s.id,{{key="base",imageId=s.setSource("底图",root.id)}})`;
  const run = (code: string) => executeCode(getCodeAdapter('mini'), resolve('native-bin'), doc, 'luau', code);
  const result = await run(source + `
    local row = ui.skins.getBindings(s.id).uses[1]
    assert(row.sizeAvailable == false and row.size == nil)`);
  assert.equal(result.document.root.children[0].editorRole, 'icon');
  assert.equal(result.document.skinDrafts![0].skin.format, 'ui-skin');
  await assert.rejects(run(source.replace('key="base"', 'key="normal"')));
  assert.equal(doc.root.children.length, 0);
});

const strategy = projectStrategy('eggy');
test('根登记图片检查白边和越界描边，满幅根内描边与留足边距的图层不误报', () => {
  const { doc, skin, button } = fixture();
  delete button.skinBinding;
  doc.root.imageResources = [{ kind: 'skin', key: 'Panel', skinId: skin.id, imageId: 'normal', size: skin.size }];
  const root = skin.images[0].root;
  Object.assign(root.properties, { Size: dim2(300,80), BackgroundColor3: '#ffffff', BackgroundTransparency: 0 });
  const stroke = robloxStrategy.createNode('UIStroke');
  stroke.properties.Thickness = 4;
  const inner = robloxStrategy.createNode('Frame');
  inner.children.push(robloxStrategy.createNode('UIGradient'));
  root.children.push(stroke, inner);
  const check = (gap: number) => {
    Object.assign(inner.properties, { Position: dim2(gap,gap), Size: dim2(300-2*gap,80-2*gap) });
    return eggyAuthoringIssues(doc, [], 'project', [skin]);
  };
  assert.match(check(5)[0].message, /白底/);
  assert.deepEqual(check(3), []);
  inner.children.push(robloxStrategy.createNode('UIStroke'));
  assert.match(check(0)[0].message, /子层外描边/);
  assert.deepEqual(check(4), []);
  root.properties.Size = dim2(299,80);
  assert.match(check(4)[0].message, /外描边/);
});

function fixture() {
  const root = robloxStrategy.createNode('Frame');
  root.children.push(robloxStrategy.createNode('UICorner'));
  const skin: Skin = { format: 'ui-skin', version: 1, id: 'green', name: '绿色', size: { width: 300, height: 80 },
    images: [{ id: 'normal', name: '底板', root }] };
  const doc = strategy.createDocument('Reward');
  const button = strategy.createNode('EUIButton');
  button.skinBinding = { skinId: skin.id, images: [{ imageId: 'normal', key: '正常图片', field: 'NormalImage' }] };
  doc.root.children.push(button);
  return { doc, button, skin };
}

test('原图属性与皮肤共享键和字段约束，拒绝非法引用及跨平台绑定', () => {
  const { doc, button } = fixture();
  for (const item of [{ key: '正常图片' }, { key: ' ' }, { key: '新', assetId: '' },
    { key: '新', field: 'Image' }, { key: '新', field: 'NormalImage' }]) {
    button.assetBindings = [{ assetId: 'id', ...item }];
    assert.throws(() => strategy.validate(doc));
  }
  button.assetBindings = [{ assetId: 'id', key: '新', field: 'PressImage' }];
  assert.doesNotThrow(() => strategy.validate(doc));
  button.properties.PressImage = 'custom://123';
  assert.throws(() => strategy.validate(doc), /GetAttribute/);
  const rbx = robloxStrategy.createDocument();
  rbx.root.assetBindings = button.assetBindings;
  assert.throws(() => robloxStrategy.validate(rbx));
});

test('带皮肤草稿另存后撤销重做都沿用副本 ID', () => {
  const { doc, skin } = fixture();
  const history = new CommandHistory<typeof doc>();
  history.execute(documentCommand('编辑', ui => ({ ...ui, name: 'Edited', skinDrafts: [{ skin, base: null }] }), strategy), doc);
  const copy = { ...doc, id: crypto.randomUUID(), name: 'Edited' };
  history.mapSnapshots(rebaseSkins([], [{ skin, base: 'saved' }], copy.id));
  const previous = history.undo(copy);
  assert.equal(previous.id, copy.id);
  assert.equal(previous.name, doc.name);
  const next = history.redo(previous);
  assert.equal(next.id, copy.id);
  assert.equal(next.name, copy.name);
  assert.equal(next.skinDrafts, undefined);
});

test('同 ID 模板按文件替换引用，脚本改尺寸后标记工作副本尺寸不可用', async () => {
  const { doc, skin } = fixture();
  const saved = { skin, base: 'saved' };
  const boundFile = 'interfaces/Reward.json';
  const template = 'styles/templates/Reward.json';
  const library = { entries: [saved], errors: [], boundFile,
    uses: [...references(doc, boundFile), ...references(doc, template)] };
  assert.deepEqual(workingReferences(doc, library).map(r => r.file), [template, null]);
  assert.equal(workingReferences(doc, { ...library, boundFile: undefined }).length, 3);
  await executeCode(getCodeAdapter('eggy'), resolve('native-bin'), doc, 'luau', `
    local rows = ui.skins.getBindings("green").uses
    assert(#rows == 2 and rows[1].file == "${template}" and rows[2].working)
    assert(rows[1].sizeAvailable and rows[2].sizeAvailable and type(rows[2].size.x) == "number")
    ui.nodes.setProperties(rows[2].nodeId, {Size=Vector2.new(140,80)})
    rows = ui.skins.getBindings("green").uses
    assert(rows[1].sizeAvailable and rows[2].sizeAvailable == false and rows[2].size == nil)
  `, [], library);
});

test('皮肤拒绝非法层级、重复 ID、缺图、脚本、跨平台绑定和直接图片冲突', () => {
  const { skin, doc, button } = fixture();
  assert.throws(() => validateSkin({ ...skin, version: 2 } as unknown as Skin));
  assert.throws(() => validateSkin({ ...skin, size: { width: NaN, height: 80 } }));
  assert.throws(() => validateSkin({ ...skin, images: [...skin.images, { ...skin.images[0], name: '副本' }] }), /重复/);
  for (const type of ['UICorner', 'TextButton', 'ImageLabel']) {
    assert.throws(() => validateSkin({ ...skin, images: [{ ...skin.images[0], root: robloxStrategy.createNode(type) }] }));
  }
  assert.throws(() => validateSkin(Object.assign(structuredClone(skin), { scripts: {} })));
  const rbx = robloxStrategy.createDocument();
  rbx.root.skinBinding = button.skinBinding;
  assert.throws(() => robloxStrategy.validate(rbx));
  assert.throws(() => checkReferences(doc.root, []), /正常图片/);
  button.properties.NormalImage = 'custom://123';
  assert.throws(() => strategy.validate(doc), /GetAttribute/);
  button.properties.NormalImage = '';
  button.skinBinding!.images.push({ imageId: 'normal', key: '正常图片' });
  assert.throws(() => strategy.validate(doc), /重复/);
});

test('皮肤提交中途发生外部冲突，恢复改名的界面、脚本和已修改、新建、删除的皮肤', async () => {
  const { doc, skin } = fixture();
  await mkdir('test-results', { recursive: true });
  const workspace = await mkdtemp(resolve('test-results/skin-rollback-'));
  const dir = join(workspace, 'skins');
  const path = documentBundlePath(join(workspace, 'interfaces', 'Reward.json'));
  await saveSkins(workspace, { ...doc, skinDrafts: ['green', 'unused', 'last'].map(id => ({ skin: { ...skin, id }, base: null })) }, []);
  await writeDocument(path, doc);
  const { entries } = await skinLibrary(workspace);
  const entry = (id: string) => entries.find(row => row.skin.id === id)!;
  const prepared = await prepareSkinSave(workspace, { ...doc, name: 'Renamed', scripts: { source: '-- new', integration: '-- changed' },
    skinDrafts: [
      { ...entry('green'), skin: { ...skin, name: '修改' } },
      { skin: { ...skin, id: 'created' }, base: null },
      { ...entry('unused'), removed: true },
      { ...entry('last'), skin: { ...skin, id: 'last', name: '最后一个' } },
    ] }, []);
  const external = JSON.stringify({ ...skin, id: 'last', name: '外部修改' });
  await writeFile(join(dir, 'last.json'), external);
  await assert.rejects(saveDocumentBundle(path, prepared.document, prepared.commitSkins), /保存期间发生变化/);
  assert.deepEqual(await readDocument(path), doc);
  assert.deepEqual(await readdir(join(workspace, 'interfaces')), ['Reward']);
  assert.deepEqual((await readdir(dir)).sort(), ['green.json', 'last.json', 'unused.json']);
  assert.equal(await readFile(join(dir, 'last.json'), 'utf8'), external);
  const after = await skinLibrary(workspace);
  for (const id of ['green', 'unused']) assert.deepEqual(after.entries.find(e => e.skin.id === id), entry(id));
});

test('模板版本冲突不提交皮肤，含嵌套皮肤的项目 UI 和模板都不能移入永久库', async () => {
  const { doc, skin, button } = fixture();
  const panel = strategy.createNode('EUILayout');
  panel.children.push(button);
  doc.root.children = [panel];
  await mkdir('test-results', { recursive: true });
  const workspace = await mkdtemp(resolve('test-results/skin-move-'));
  const path = documentBundlePath(join(workspace, 'interfaces', 'Reward.json'));
  await writeDocument(path, doc);
  await assert.rejects(moveDocumentAsset(workspace, path, 'project', workspace, 'permanent'), /永久UI不能引用工程皮肤/);
  const moved = await moveDocumentAsset(workspace, path, 'project', workspace, 'templates');
  const target = 'Reward/Reward.json';
  const opened = await openInterface(workspace, target, 'templates');
  const prepared = await prepareSkinSave(workspace, { ...doc, skinDrafts: [{ skin, base: null }] }, []);
  await writeDocument(moved.path, { ...doc, scripts: { ...doc.scripts, source: '-- external' } });
  await assert.rejects(saveInterface(workspace, target, prepared.document, false, 'templates', opened.version, prepared.commitSkins), /外部修改/);
  assert.deepEqual((await skinLibrary(workspace)).entries, []);
  await assert.rejects(moveDocumentAsset(workspace, moved.path, 'templates', workspace, 'permanent'), /永久UI不能引用工程皮肤/);
  assert.equal((await readDocument(moved.path)).scripts.source, '-- external');
  assert.ok(!(await readdir(workspace)).includes('ui-assets'));
});

test('项目样式独立保存子树并保护仅样式引用的皮肤', async () => {
  const { doc, button, skin } = fixture();
  await mkdir('test-results', { recursive: true });
  const workspace = await mkdtemp(resolve('test-results/style-'));
  await saveSkins(workspace, { ...doc, skinDrafts: [{ skin, base: null }] }, []);
  button.children.push(strategy.createNode('EUIImage'));
  await changeStyle(workspace, strategy, '关闭按钮', button);
  assert.deepEqual(await readStyles(workspace, strategy), [{ name: '关闭按钮', node: button }]);
  assert.deepEqual(await readStyles(join(workspace, 'other'), strategy), []);
  await assert.rejects(changeStyle(workspace, strategy, '关闭按钮', button), /同名/);
  await assert.rejects(changeStyle(workspace, strategy, '根', doc.root));
  const entry = (await skinLibrary(workspace)).entries[0];
  await assert.rejects(skinLibrary(workspace, [{ ...entry, removed: true }]), /落盘引用/);
  const updated = { ...button, name: 'Close' };
  await changeStyle(workspace, strategy, '关闭按钮', updated, button);
  await assert.rejects(changeStyle(workspace, strategy, '关闭按钮', undefined, button), /变化/);
  await changeStyle(workspace, strategy, '关闭按钮', undefined, updated);
  assert.deepEqual((await skinLibrary(workspace, [{ ...entry, removed: true }])).entries, []);
});

test('跨界面共享、复制、改名、保存冲突和不完整引用保护', async () => {
  const { skin, doc } = fixture();
  await mkdir('test-results', { recursive: true });
  const workspace = await mkdtemp(resolve('test-results/skin-storage-'));
  const path = join(workspace, 'interfaces', 'Reward.json');
  const ui = await saveSkins(workspace, { ...doc, skinDrafts: [{ skin, base: null }] }, []);
  await writeDocument(path, ui);
  const shop = { ...ui, name: 'Shop', id: crypto.randomUUID() };
  await writeDocument(join(workspace, 'interfaces', 'Shop.json'), shop);
  const library = await skinLibrary(workspace, [], true);
  assert.equal(library.uses.length, 2);
  const entry = library.entries[0];
  const copied = copySkin(skin, '独立');
  assert.notEqual(copied.skin.images[0].root.children[0].id, skin.images[0].root.children[0].id);
  assert.equal(copied.ids.get('normal'), copied.skin.images[0].id);
  const unbound = strategy.createDocument();
  await assert.rejects(saveSkins(workspace, { ...unbound, skinDrafts: [{ ...entry, removed: true }] }, []), /落盘引用/);
  await saveSkins(workspace, { ...ui, skinDrafts: [{ ...entry, skin: { ...skin, name: '改名' } }] }, []);
  const reopened = await readDocument(path);
  checkReferences(reopened.root, (await skinLibrary(workspace)).entries.map(e => e.skin));
  await assert.rejects(saveSkins(workspace, { ...ui, skinDrafts: [entry] }, []), /外部/);
  const file = join(workspace, 'skins', 'green.json');
  const raw = await readFile(file, 'utf8');
  await writeFile(join(workspace, 'interfaces', 'broken.json'), '{');
  const current = (await skinLibrary(workspace)).entries[0];
  await assert.rejects(saveSkins(workspace, { ...unbound, skinDrafts: [{ ...current, removed: true }] }, []), /不完整/);
  assert.equal(await readFile(file, 'utf8'), raw);
});

test('多彩棋格按名称复用、派生渐变与新建徽章可同时保存，原模板保持不变', async () => {
  await mkdir('test-results', { recursive: true });
  const parent = await mkdtemp(resolve('test-results/checker-'));
  const { project } = await createProject(parent, undefined, resolve('../ProjectTypes/Eggy/TemplateStyles/多彩棋格风格'), 'eggy');
  const assets: ImageAsset[] = [{ id: studId, library: 'permanent', platform: 'eggy', name: '棋格', usage: 'tile',
    tags: '', robloxId: '', previewImage: await readPreviewImage('src/assets/images/StudTile.png') }];
  const title = join(project.path, 'skins', 'checker-title.json');
  const original = await readFile(title);
  const run = async (name: string, source: string) => {
    const library = await skinLibrary(project.path, [], true);
    const result = await executeCode(getCodeAdapter('eggy'), resolve('native-bin'), strategy.createDocument(name), 'luau', source, assets, library);
    const document = await saveSkins(project.path, result.document, assets);
    const path = join(project.path, 'interfaces', name + '.json');
    await writeDocument(path, document);
    return readDocument(path);
  };
  const button = `
    local green = ui.skins.list({name="多彩棋格 按钮 亮绿"}).skins[1]
    local image = ui.skins.get(green.id).images()[1]
    local btn = ui.nodes.create("EUIButton", {properties={ButtonText=label}})
    ui.skins.bind(btn.id,green.id,{{imageId=image.id,key="正常图片",field="NormalImage"}})
  `;
  const reward = await run('Reward', 'local label="领取"' + button);
  const winter = await run('Winter', 'local label="购买"' + button + `
    local refs = ui.skins.getBindings(green.id)
    assert(refs.complete and #refs.uses == 5)
    local copy, ids = ui.skins.duplicate("checker-title","冰雪标题")
    local src = copy.getSource(ids.normal)
    src.nodes.setProperties(src.rootId,{BackgroundColor3=Color3.fromHex("#ffffff")})
    src.nodes.create("UIGradient",{parentId=src.rootId,properties={
        ColorStart=Color3.fromHex("#65dafa"),ColorEnd=Color3.fromHex("#1551af")}})
    local header = ui.nodes.create("EUIImage",{name="Header"})
    ui.skins.bind(header.id,copy.id,{{imageId=ids.normal,key="底图",field="Image"}})
    local badge = ui.skins.create({name="冰晶徽章",width=90,height=90})
    local base = badge.nodes.create("Frame",{properties={Size=UDim2.fromScale(1,1)}})
    badge.nodes.create("UICorner",{parentId=base.id,properties={CornerRadius=UDim.new(0.5,0)}})
    local icon = ui.nodes.create("EUIImage",{name="Badge"})
    ui.skins.bind(icon.id,badge.id,{{imageId=badge.setSource("圆形",base.id),key="底图",field="Image"}})
  `);
  assert.deepEqual(reward.root.children[0].skinBinding, winter.root.children[0].skinBinding);
  const skins = (await skinLibrary(project.path)).entries.map(entry => entry.skin);
  checkReferences(winter.root, skins);
  assert.equal(skins.length, 14);
  const layers = skins.find(s => s.name === '冰雪标题')!.images[0].root.children;
  assert.ok(layers.some(n => n.className === 'UIGradient'));
  assert.ok(layers.some(n => n.imageAssetId === studId));
  assert.deepEqual(await readFile(title), original);
});

test('蛋仔制作指南批量创建并绑定同一皮肤，失败不留下部分节点', async () => {
  const guide = await readFile('../ProjectTypes/Eggy/Docs/editor-api.md', 'utf8');
  const [, create, append] = [...guide.matchAll(/```lua\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  const blank = strategy.createDocument('Batch');
  const execute = (source: string) => executeCode(getCodeAdapter('eggy'), resolve('native-bin'), blank, 'luau', source, [],
    { entries: [], uses: [], errors: [] });
  for (const count of [1, 3, 10, 30]) {
    const labels = Array.from({ length: count - 1 }, (_, i) => '操作' + i);
    const source = create + '\n' + (count === 3 ? append : append.replace('{"装备", "确认"}', '{' + labels.map(s => JSON.stringify(s)).join(',') + '}'));
    const { document } = await execute(source);
    assert.equal(document.root.children.length, count);
    assert.equal(document.skinDrafts?.length, 1);
    for (const button of document.root.children) {
      assert.equal(button.skinBinding?.skinId, document.skinDrafts![0].skin.id);
      assert.equal(button.properties.ButtonNormalColor, '#ffffff', button.name + ' 应保留皮肤原色');
    }
  }
  await assert.rejects(execute(create + '\n' + append.replace('ui.skins.bind(item.id', 'ui.skins.bind("missing"')));
  assert.equal(blank.root.children.length, 0);
  assert.equal(blank.skinDrafts, undefined);
});

test('Luau 图层作用域隔离、重复绑定无变化、落盘引用不能删', async () => {
  const { skin, doc, button } = fixture();
  const run = (source: string) => executeCode(getCodeAdapter('eggy'), resolve('native-bin'), doc, 'luau', source, [],
    { entries: [{ skin, base: 'saved' }], uses: [{ file: 'Reward.json', documentId: doc.id, path: 'Reward / Claim', nodeId: button.id,
      size: { x: 300, y: 80 }, binding: button.skinBinding! }], errors: [] });
  const prefix = `local id="${button.id}" local s=ui.skins.get("green") `;
  await assert.rejects(run(prefix + 's.getSource("normal").nodes.remove(id)'), /Unknown node/);
  await assert.rejects(run(prefix + 'ui.skins.unbind(id) ui.skins.remove("green")'), /Reward/);
  await assert.rejects(run(prefix + 's.rename("changed") s.getSource("normal").nodes.setProperties(id,{Bad=1})'));
  assert.equal(skin.name, '绿色');
  const same = await run(prefix + 'ui.skins.bind(id,s.id,ui.skins.getBinding(id).images)');
  assert.equal(same.document, doc);
  const duplicate = await run(prefix + 'local copy,map=ui.skins.duplicate(s.id,"Copy") ui.skins.bind(id,copy.id,{{imageId=map.normal,key="正常图片"}})');
  const copied = duplicate.document.skinDrafts![0].skin;
  assert.equal(copied.id, duplicate.document.root.children[0].skinBinding!.skinId);
  assert.notEqual(copied.images[0].id, 'normal');
});
