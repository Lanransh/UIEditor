import { makePresentation } from '../electron/mini/presentation';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { miniTree } from '../electron/mini/nodes';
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
  const fields = (path: string) => path.split('/').reduce((parent, name) =>
    parent.children.find(child => child.name === name)!, tree).fields;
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
