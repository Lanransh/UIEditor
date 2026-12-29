import { makePresentation } from '../electron/mini/presentation';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeMiniExport } from '../electron/mini/nodeIds';
import { baseKey, folderKey, modulePath, uiDirectory, uiKey } from '../electron/mini/client';
import { miniTree, miniFiles, nodeKeys } from '../electron/mini/nodes';
import { projectStrategy } from '../src/editor/roblox';
import { dim, dim2 } from '../src/shared/uiDocument';

test('Mini text sizing preserves legacy buttons and exports all native modes', () => {
  const strategy = projectStrategy('mini'), doc = strategy.createDocument('CaptionUI');
  const button = strategy.createNode('TextButton');
  doc.root.children.push(button);
  assert.equal(button.properties.IsAutoSize, 'SHRINK');
  delete button.properties.IsAutoSize;
  assert.equal(strategy.validate(doc).root.children[0].properties.IsAutoSize, 'NONE');
  for (const [value, mode] of ['NONE', 'BOTH', 'HEIGHT', 'SHRINK'].entries()) {
    const label = strategy.createNode('TextLabel');
    label.properties.IsAutoSize = mode;
    doc.root.children = [label];
    assert.equal(miniTree(strategy.validate(doc)).children[0].fields.IsAutoSize, value);
    assert.throws(() => projectStrategy('roblox').validate(doc));
  }
  doc.root.children[0].properties.IsAutoSize = 'WIDTH';
  assert.throws(() => strategy.validate(doc), /IsAutoSize/);
});

test('Mini horizontal layout exports horizontal overflow and propagating item buttons', async () => {
  const s = projectStrategy('mini'), doc = s.createDocument('ShopUI');
  const list = s.createNode('ScrollingFrame'), layout = s.createNode('UIListLayout');
  layout.properties.FillDirection = 'Horizontal';
  list.properties.ScrollingDirection = 'X';
  list.children.push(layout, s.createNode('ImageButton'));
  doc.root.children.push(list);
  const tree = miniTree(doc);
  const files = await miniFiles(tree, new Map(nodeKeys(tree).map((key,i) => [key,i+1])), async () => null);
  const fields = (path: string) => Object.assign({}, ...JSON.parse(files.get('StudioNodes/ServiceNodes/StarterGui/ShopUI/' + path + '.json')!.toString()).reflex);
  assert.equal(fields('ScrollingFrame').OverflowType, 2);
  assert.equal(fields('ScrollingFrame/ImageButton').IsNotifyEventStop, false);
  assert.equal(fields('ScrollingFrame/ImageButton').IsTouchEventBlocked, false);
  assert.equal(fields('ScrollingFrame').IsTouchEventBlocked, true);
  assert.deepEqual(fields('ScrollingFrame/ImageButton').Pivot, [0,0]);
});

test('OnlineRewardUI preserves reward paths, one ClaimTxt, and independent decorations under skinned buttons', () => {
  const strategy = projectStrategy('mini');
  const doc = strategy.createDocument('OnlineRewardUI');
  function add(parent: typeof doc.root, name: string, type = 'Frame') {
    const child = strategy.createNode(type);
    child.name = name;
    parent.children.push(child);
    return child;
  }
  const panel = add(doc.root, 'PopupPanelImg');
  const close = add(panel, 'CloseBtn', 'ImageButton');
  add(close, 'Cross');
  const content = add(panel, 'ContentImg');
  const list = add(content, 'RewardList', 'UIList');
  add(add(content, 'OnlineStatusImg'), 'OnlineTimeValueTxt', 'TextLabel');
  const template = add(content, 'RewardItemTemplate');
  template.properties.Visible = false;
  add(template, 'MilestoneTxt', 'TextLabel');
  add(template, 'RewardAmountTxt', 'TextLabel');
  add(template, 'RewardIconImg', 'ImageLabel').editorRole = 'icon';
  const claim = add(template, 'ClaimBtn', 'TextButton');
  list.miniList = {templateNodeIds:[template.id]};
  for (const stage of ['plain', 'bound', 'label']) {
    if (stage === 'bound') claim.skinBinding = close.skinBinding = { skinId: 'green', images: [{ key: 'base', imageId: 'normal' }] };
    if (stage === 'label') add(claim, 'ClaimTxt', 'TextLabel');
    const root = miniTree(strategy.validate(doc));
    const view = makePresentation(doc, 'COnlineRewardView');
    assert.ok(view.source.includes(doc.scripts.source));
    assert.match(view.source, /ScreenGuiName = "OnlineRewardUI"/);
    const tree = JSON.stringify(root);
    assert.equal(tree.match(/"name":"ClaimTxt"/g)?.length ?? 0, stage === 'label' ? 1 : 0);
    assert.match(tree, /"name":"Cross"/);
    const item = root.children[0].children[1].children[2];
    assert.deepEqual(item.fields.Pivot,[0,0]);
    assert.equal(item.children[3].fields.IsNotifyEventStop,false);
    assert.equal(root.children[0].children[0].fields.IsNotifyEventStop,true);
    assert.doesNotMatch(tree, /editorRole|skinBinding|merged/);
  }
});

test('Mini uses canvas layout for anchors, rotation, scale and sibling order', () => {
  const strategy = projectStrategy('mini');
  assert.equal(strategy.mode, 'mini');
  const doc = strategy.createDocument('Rewards');
  const button = strategy.createNode('TextButton');
  Object.assign(button.properties, { Size: dim2(100, 60), Position: { x: dim(.5, 10), y: dim(.5, -5) }, AnchorPoint: { x: 1, y: .5 }, Rotation: 25, ZIndex: 4 });
  const scale = strategy.createNode('UIScale');
  scale.properties.Scale = 2;
  button.children.push(scale);
  const back = strategy.createNode('Frame'); back.name = 'Back';
  doc.root.children.push(button, back);
  const root = miniTree(doc);
  assert.deepEqual(root.children.map(child => child.name), ['Back', 'TextButton']);
  const { fields, children } = root.children[1];
  assert.deepEqual([fields.HRelationLength, fields.VRelationLength], [550, 355]);
  assert.deepEqual(fields.Scale, [2, 2]); assert.equal(fields.Rotation, 25);
  assert.equal(children[0].fields.Rotation, 0); assert.deepEqual(children[0].fields.Scale, [1, 1]);
});

test('Mini re-export replaces textures and removes stale files only for the exported screen', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-textures-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'UIEditorWorkspace');
  await mkdir(workspace);
  const save = (name: string, version: string) =>
    writeMiniExport(workspace, name, 'doc-' + name, ['root'], async () => {
      const dir = 'Assets/UIEditor/' + name + '/';
      const files = new Map([
        ['StudioNodes/ServiceNodes/StarterGui/' + name + '.json', Buffer.from('{}')],
        [dir + 'icon.png', Buffer.from(version)],
        [dir + 'icon.png.meta', Buffer.from(version)],
      ]);
      if (version === 'old') files.set(dir + 'removed.png', Buffer.from('old'));
      return files;
    });
  await save('Rewards', 'old');
  await save('Inventory', 'old');
  await save('Rewards', 'new');
  const assets = join(root, 'Assets', 'UIEditor');
  for (const file of ['icon.png', 'icon.png.meta']) {
    assert.equal(await readFile(join(assets, 'Rewards', file), 'utf8'), 'new');
    assert.equal(await readFile(join(assets, 'Inventory', file), 'utf8'), 'old');
  }
  await assert.rejects(readFile(join(assets, 'Rewards', 'removed.png')), { code: 'ENOENT' });
});

test('Mini reserves whole batches including existing node files and child indexes', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-ids-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'UIEditorWorkspace'), starter = join(root, 'StudioNodes', 'ServiceNodes', 'StarterGui');
  await mkdir(workspace); await mkdir(starter, { recursive: true });
  await writeFile(join(starter, 'Existing.json'), JSON.stringify({ NodeId: '1199' }));
  await writeFile(join(starter, 'childrenIndex'), '1201;Other\n');
  const keys = Array.from({ length: 101 }, (_, i) => 'node:' + i);
  const save = async (name: string, keys: string[]) => {
    const path = await writeMiniExport(workspace, name, 'doc-' + name, keys, async ids => new Map([
      ['StudioNodes/ServiceNodes/StarterGui/' + name + '.json', Buffer.from(JSON.stringify(Object.fromEntries(ids)))],
    ]));
    return JSON.parse(await readFile(path, 'utf8'));
  };
  const first = await save('Rewards', keys);
  assert.equal(first[keys[0]], 1300);
  assert.equal((await save('Inventory', ['root'])).root, 1500);
  const next = await save('Rewards', [...keys.map(k => 'label:' + k), ...keys.slice().reverse()]);
  for (const key of keys) assert.equal(next[key], first[key]);
  assert.ok(Object.values(next).includes(1600));
  const ledger = join(workspace, 'mini-node-batches.json');
  const before = await readFile(ledger);
  for (const name of ['Rewards', 'Failed']) {
    await assert.rejects(writeMiniExport(workspace, name, 'doc-' + name, ['extra'], async () => { throw new Error('bake failed'); }), /bake failed/);
  }
  assert.deepEqual(await readFile(ledger), before);
  assert.deepEqual(JSON.parse(await readFile(join(starter, 'Rewards.json'), 'utf8')), next);
  assert.equal(await readFile(join(starter, 'childrenIndex'), 'utf8'), '1201;Other\r\n' + next['label:' + keys[0]] + ';Rewards\r\n1500;Inventory\r\n');
  await assert.rejects(save('Existing', ['root']), /同名/);
  await assert.rejects(save('Other', ['root']), /同名/);
  await assert.rejects(save('Oversized', Array.from({ length: 8901 }, (_, i) => String(i))), /空位/);
});

test('Mini reports unsupported clipping and group opacity and skips fully transparent groups', () => {
  const strategy = projectStrategy('mini');
  const doc = strategy.createDocument('Rewards');
  const group = strategy.createNode('CanvasGroup');
  group.properties.GroupTransparency = 0.5;
  const scroll = strategy.createNode('ScrollingFrame');
  const frame = strategy.createNode('Frame');
  frame.properties.ClipsDescendants = true;
  const button = strategy.createNode('TextButton');
  button.properties.Position = dim2(0, 300);
  frame.children.push(button);
  scroll.children.push(frame);
  group.children.push(scroll);
  doc.root.children.push(group);
  const warnings: string[] = [];
  miniTree(doc, {}, warnings);
  assert.ok(warnings.some(message => message.includes('CanvasGroup') && message.includes('GroupTransparency')));
  for (const name of ['ScrollingFrame', 'Frame']) assert.ok(warnings.some(message => message.startsWith(name + '：') && message.includes('裁剪')));
  group.properties.GroupTransparency = 1;
  const hiddenWarnings: string[] = [];
  assert.equal(miniTree(doc, {}, hiddenWarnings).children.length, 0);
  assert.deepEqual(hiddenWarnings, []);
});

test('Mini native list keeps its background and reports unsupported decoration', () => {
  const strategy = projectStrategy('mini');
  const doc = strategy.createDocument('Menu');
  const list = strategy.createNode('ScrollingFrame');
  list.properties.BackgroundColor3 = '#123456';
  list.properties.BackgroundTransparency = 0.5;
  list.children.push(strategy.createNode('UIListLayout'), strategy.createNode('UIGradient'));
  doc.root.children.push(list);
  const warnings: string[] = [];
  const exported = miniTree(doc, {}, warnings).children[0];
  assert.equal(exported.kind, 'List');
  assert.deepEqual(exported.fields.FillColor, [18, 52, 86, 128]);
  assert.ok(warnings.some(w => w.includes(list.name) && w.includes('UIGradient')));
});

test('a legacy export acquires its document owner only after confirmation', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-owner-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'UIEditorWorkspace');
  await mkdir(workspace);
  const ledger = join(workspace, 'mini-node-batches.json');
  const old = JSON.stringify([{ name: '_CON', start: 1100, size: 100, installed: true, ids: { root: 1107 } }]);
  await writeFile(ledger, old);
  const build = async (ids: ReadonlyMap<string, number>) => {
    assert.equal(ids.get('root'), 1107);
    return new Map([['StudioNodes/ServiceNodes/StarterGui/_CON.json', Buffer.from('{"NodeId":"1107"}')]]);
  };
  const save = (id: string, accept: boolean) => writeMiniExport(workspace, '_CON', id, ['root'], build, undefined, async () => accept);
  await assert.rejects(save('first', false), /已取消/);
  assert.equal(await readFile(ledger, 'utf8'), old);
  await save('first', true);
  assert.equal(JSON.parse(await readFile(ledger, 'utf8'))[0].documentId, 'first');
  await assert.rejects(save('second', true), /其他文档/);
});

test('a second Mini page checks shared module owners before writing', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-shared-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'UIEditorWorkspace');
  await mkdir(workspace);
  const ledger = join(workspace, 'mini-node-batches.json');
  const old = JSON.stringify([{ name: 'First', start: 1100, size: 100, ids: { [baseKey]: 1100, [folderKey]: 1101 } }]);
  await writeFile(ledger, old);
  for (const [i, key] of [baseKey, folderKey].entries()) {
    const path = join(root, modulePath(key));
    await mkdir(path, { recursive: true });
    await writeFile(path + '.json', JSON.stringify({ NodeId: 1100 + i }));
  }
  const presentation = { name: 'Second', component: 'CSecondUICompClass', view: 'CSecondView', source: '', online: false };
  const save = () => writeMiniExport(workspace, 'Second', 'doc2', ['root'], async () => {
    throw Error('reached build');
  }, presentation);
  const other = join(root, 'StudioNodes/ServiceNodes/Other.json');
  for (const id of [1100, 1101]) {
    await writeFile(other, JSON.stringify({ NodeId: id }));
    await assert.rejects(save(), new RegExp(id + ' 与游戏工程冲突'));
    assert.equal(await readFile(ledger, 'utf8'), old);
  }
  await writeFile(other, JSON.stringify({ NodeId: 1102 }));
  await assert.rejects(save(), /reached build/);
});

test('Mini reuses renumbered client folders only when their indexes agree', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-folders-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'UIEditorWorkspace');
  await mkdir(workspace);
  const ledger = join(workspace, 'mini-node-batches.json');
  const old = JSON.stringify([{ name: 'First', start: 1100, size: 100, ids: { root: 1100, [uiKey]: 1101, [folderKey]: 1102 } }]);
  await writeFile(ledger, old);
  const player = join(root, modulePath(baseKey), '..');
  await mkdir(player, { recursive: true });
  await writeFile(join(player, 'FCUICompClass.lua'), '-- framework');
  await writeFile(join(player, '../../FClient.lua'), 'FXLoader:RequireFromParent(script, "Client.Player.FCUICompClass")');
  const ui = join(root, modulePath(uiKey));
  await mkdir(join(ui, 'View'), { recursive: true });
  const directory = JSON.stringify({ ClassType: 'SandboxNode', NodeId: '4742182', custom: true });
  await writeFile(ui + '.json', directory);
  await writeFile(join(ui, 'View.json'), JSON.stringify({ ClassType: 'SandboxNode', NodeId: '4742183' }));
  await writeFile(join(ui, 'childrenIndex'), '4742183;View\n');
  const index = join(ui, '../childrenIndex');
  await writeFile(index, '1101;UI\n');
  const presentation = { name: 'Second', component: 'CSecondUICompClass', view: 'CSecondView', source: '-- UIEditor View\n', online: false };
  const save = () => writeMiniExport(workspace, 'Second', 'doc2', ['root'], async () => new Map(), presentation);
  await assert.rejects(save(), /客户端模块登记冲突/);
  assert.equal(await readFile(ledger, 'utf8'), old);
  await writeFile(index, '4742182;UI\n');
  await save();
  await save();
  assert.equal(await readFile(ui + '.json', 'utf8'), directory);
  assert.deepEqual(JSON.parse(await readFile(ledger, 'utf8'))[0].ids, { root: 1100 });
  assert.equal(await readFile(join(ui, 'View/CSecondView.lua'), 'utf8'), '-- UIEditor View\r\n');
});

test('missing framework during a reward export preserves the game and workspace', async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-migration-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const workspace = join(root, 'UIEditorWorkspace');
  await mkdir(workspace);
  await mkdir(join(root, uiDirectory), { recursive: true });
  const component = 'COnlineRewardUICompClass';
  const path = uiDirectory + component + '.lua';
  await writeFile(join(root, path), '-- existing component');
  await writeFile(join(root, uiDirectory, 'childrenIndex'), '');
  const presentation = { name: 'OnlineRewardUI', component, view: 'OnlineRewardUIView', source: '', online: true };
  await assert.rejects(writeMiniExport(workspace, presentation.name, 'doc-rewards', ['root'], async () => new Map(), presentation), /FCUICompClass/);
  assert.equal(await readFile(join(root, path), 'utf8'), '-- existing component');
  assert.equal(await readFile(join(root, uiDirectory, 'childrenIndex'), 'utf8'), '');
  for (const file of [join(workspace, 'mini-node-batches.json'), join(root, uiDirectory, presentation.view + '.lua')]) {
    await assert.rejects(readFile(file), { code: 'ENOENT' });
  }
});
