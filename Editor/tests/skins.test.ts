import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';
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

const strategy = projectStrategy('eggy');
function fixture() {
  const root = robloxStrategy.createNode('Frame');
  root.children.push(robloxStrategy.createNode('UICorner'));
  const skin: Skin = { format: 'eggy-skin', version: 1, id: 'green', name: '绿色', size: { width: 300, height: 80 },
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
