import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { readDocument, writeDocument } from '../electron/documents';
import { RuntimeManager } from '../electron/runtime/manager';
import { adaptedDocument, adaptFields, updateMargins } from '../src/editor/eggyAdapt';
import type { Vector2 } from '../src/shared/uiDocument';
import { projectStrategy } from '../src/editor/roblox';
import type { RuntimeFrame } from '../src/shared/runtime';

const se = projectStrategy('eggy');
test('SE node schema, independent vectors, layout and file round trip', async t => {
  const doc = se.createDocument('Panel');
  for (const type of Object.keys(se.nodes).slice(1)) doc.root.children.push(se.createNode(type));
  assert.equal(doc.root.children.length, 15);
  for (const { properties: p } of doc.root.children) {
    assert.deepEqual([p.TouchEnabled, p.SwallowTouchEnabled, p.TouchDragEnabled, p.LocalZOrder], [false, true, false, 0]);
  }
  const [panel, image] = doc.root.children;
  panel.properties.Position = { x: 100, y: 200 };
  assert.deepEqual(image.properties.Position, { x: 960, y: 540 });
  assert.deepEqual(se.layout(doc.root, 1280, 720).get(panel.id), { x: -100, y: 370, width: 400, height: 300, scale: 1 });
  assert.equal(se.canParent(panel, doc.root), false);
  assert.throws(() => projectStrategy('roblox').validate(doc));
  const dir = await mkdtemp(join(tmpdir(), 'uie-eggy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'Panel.json');
  await writeDocument(path, doc);
  assert.deepEqual(await readDocument(path), doc);
  panel.properties.LocalZOrder = .5;
  assert.throws(() => se.validate(doc), /LocalZOrder/);
  panel.properties.LocalZOrder = 2;
  panel.properties.ButtonText = 'bad';
  assert.throws(() => se.validate(doc), /属性/);
});

test('SE Lua dynamic nodes, overlap, capture, parent transform, hide and stop', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Probe');
  doc.canvas = { width: 1280, height: 720 };
  const panel = se.createNode('EUILayout');
  panel.properties.Scale = { x: 2, y: 2 };
  doc.root.children.push(panel);
  doc.scripts.source = `
    assert(not os and not io and not require and not debug and not js and not load)
    local root = game:GetService("Players").LocalPlayer.PlayerGui.EuiManager:GetRootNode()
    local panel = root:FindFirstChild("EUILayout")
    local world = game:GetService("World")
    for i=1,2 do
      local n = world:CreateUnit("EUITextLabel", {Parent=panel, Name="N"..i, TouchEnabled=true,
        Position=Vector2.New(100,80), TouchDragEnabled=i==2, LocalZOrder=i})
      n.OnClicked:Connect(function() print(n.Name, "click") end)
      n.OnTouchEnded:Connect(function(info) print(n.Name, "end", info.EndedPosition.y) end)
    end
    return panel
  `;
  doc.scripts.integration = 'local root, panel = ...; assert(panel.Parent == root)';
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const [lower, upper] = frame.document.root.children[0].children;
  const send = async (event: 'InputBegan' | 'InputChanged' | 'InputEnded', x = 500, y = 300) =>
    await runtime.command(session, { type: 'mouse', event, x, y, node: upper.id, hits: [upper.id, lower.id], dx: 0, dy: 0, button: 0 }) as RuntimeFrame;
  await send('InputBegan');
  assert.deepEqual((await send('InputEnded')).logs.map(l => l.message), ['N2 end 420', 'N2 click']);
  await runtime.command(session, { type: 'set', node: upper.id, property: 'SwallowTouchEnabled', value: false });
  await send('InputBegan');
  assert.deepEqual((await send('InputEnded')).logs.map(l => l.message), ['N2 end 420', 'N2 click', 'N1 end 420', 'N1 click']);
  await send('InputBegan');
  await send('InputChanged', 550, 290);
  const end = await send('InputEnded', 560, 260);
  assert.deepEqual(end.document.root.children[0].children[1].properties.Position, { x: 130, y: 100 });
  assert.deepEqual(end.logs.map(l => l.message), ['N2 end 460', 'N1 end 460']);
  await runtime.command(session, { type: 'hide' });
  await send('InputBegan');
  assert.deepEqual((await send('InputEnded')).logs, []);
  await runtime.stop(session);
  assert.equal(panel.children.length, 0);
});
test('same probe as SE CLI, touch filtering, transparent blocker and drag endpoint', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Probe');
  doc.canvas = { width: 1280, height: 720 };
  doc.scripts.source = await readFile('tests/eggy-probe.lua', 'utf8');
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const nodes = frame.document.root.children;
  const touch = async (index: number, event: 'InputBegan' | 'InputEnded', x = 640, y = 360) => {
    const hits = nodes.slice(index, index + 2).map(n => n.id);
    return (await runtime.command(session, { type: 'mouse', event, node: hits[0], hits, x, y, button: 0, dx: 0, dy: 0 })) as RuntimeFrame;
  };
  for (const [index, clicks] of [[0, ['Block']], [2, ['Pass', 'Lower2']], [4, ['Lower3']]] as const) {
    await touch(index, 'InputBegan');
    const end = await touch(index, 'InputEnded');
    assert.deepEqual(end.logs.filter(l => l.message.endsWith(' click')).map(l => l.message.split(' ')[1]), clicks);
  }
  const set = (property: string, value: number | boolean) => runtime.command(session, { type: 'set', node: nodes[0].id, property, value });
  await set('Opacity', 0);
  assert.match((await touch(0, 'InputBegan')).logs.at(-1)!.message, /Block · UI 已吞触/);
  await touch(0, 'InputEnded');
  await set('Visible', false);
  assert.match((await touch(0, 'InputBegan')).logs.at(-1)!.message, /Lower1 · UI 已吞触/);
  await touch(0, 'InputEnded');
  await touch(6, 'InputBegan', 1024, 360);
  const end = await touch(6, 'InputEnded', 1064, 330);
  assert.deepEqual(end.document.root.children[6].properties.Position, { x: 1064, y: 390 });
  assert.equal(end.logs.some(l => l.message.endsWith(' click')), false);
});

test('SE table uses insertion order and max sizes across rows without resizing cells', () => {
  const table = se.createNode('EUITableLayout');
  const [a, b] = [se.createNode('EUILayout'), se.createNode('EUILayout')];
  table.children.push(a, b);
  a.properties.LayoutOrder = 5;
  for (const row of table.children) row.children.push(se.createNode('EUIImage'), se.createNode('EUIButton'));
  a.children[0].properties.Size = { x: 210, y: 90 };
  const rects = se.layout(table, 640, 360);
  assert.equal(rects.get(b.id)?.y, 96);
  assert.equal(rects.get(a.children[1].id)?.x, 216);
  assert.equal(rects.get(b.children[1].id)?.x, 216);
  assert.equal(rects.get(b.children[0].id)?.width, 200);
});

test('inventory example swaps occupied slots, moves into empty slots, restores invalid drops and records actions', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Bag');
  doc.scripts.source = await readFile('src/editor/eggyInventory.lua', 'utf8');
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const board = frame.document.root.children[0];
  const title = board.children.find(n => n.name === 'Title')!;
  assert.equal(title.properties.GradientEnabled, true);
  assert.deepEqual(title.properties.GradientColors, ['#f1f8ff', '#5cf3d1']);
  const invalid = structuredClone(frame.document);
  invalid.root.children[0].children.find(n => n.name === 'Title')!.properties.GradientColors = ['#fff'];
  assert.throws(() => se.validate(invalid), /GradientColors/);
  async function drag(i: number, from: number[], to: number[]) {
    const node = board.children.find(n => n.name === 'Mineral' + i)!.id;
    const send = (event: 'InputBegan' | 'InputEnded', [x, y]: number[]) => runtime.command(session,
      { type: 'mouse', event, node, x: (x + 40) * 1.5, y: (680 - y) * 1.5, dx: 0, dy: 0, button: 0 });
    await send('InputBegan', from);
    const result = await send('InputEnded', to) as RuntimeFrame;
    return result.document.root.children[0].children;
  }
  await drag(1, [121,438], [121,154]);
  await drag(2, [300,438], [479,438]);
  const final = await drag(4, [658,438], [740,90]);
  const positions = final.filter(n => n.name.startsWith('Mineral')).map(n => n.properties.Position);
  assert.deepEqual(positions.slice(0,4), [{x:121,y:154}, {x:479,y:438}, {x:300,y:438}, {x:658,y:438}]);
  const log = final.find(n => n.name === 'History')!.children.map(n => n.children[0].properties.Text);
  assert.deepEqual(log.slice(0,2), ['琥珀  02 → 03  交换', '青晶  01 → 09  移动']);
});

test('SE constraints use percentage points, edge priority and inverse drag offsets; legacy files remain unchanged', () => {
  const doc = se.createDocument('Adapt');
  assert.deepEqual(doc.canvas, { width: 1920, height: 1080 });
  const panel = se.createNode('EUILayout'), child = se.createNode('EUIImage');
  doc.root.children.push(panel);
  panel.children.push(child);
  Object.assign(panel.properties, { LeftAdaptMode: 1, LeftAdaption: 60, RightAdaptMode: 2, RightAdaption: 10,
    TopAdaptMode: 1, TopAdaption: 40, BottomAdaptMode: 2, BottomAdaption: 20,
    AnchorXAdaptMode: 1, AnchorXAdaption: 50 });
  Object.assign(child.properties, { AnchorXAdaptMode: 1, AnchorXAdaption: 50, AnchorYAdaptMode: 1, AnchorYAdaption: 50 });
  const wide = adaptedDocument(doc, { width: 2340, height: 1080 });
  const parent = wide.root.children[0];
  assert.deepEqual(parent.properties.Size, { x: 2046, y: 824 });
  assert.deepEqual(parent.properties.Position, { x: 1083, y: 628 });
  assert.deepEqual(parent.children[0].properties.Position, { x: 1023, y: 412 });
  parent.properties.Position = { x: 1200, y: 628 };
  const moved = updateMargins(wide, parent);
  assert.equal(moved.properties.LeftAdaption, 177);
  assert.equal(moved.properties.RightAdaption, 5);
  assert.deepEqual(panel.properties.Size, { x: 400, y: 300 });
  assert.throws(() => se.validate({ ...doc, canvas: { width: 0, height: 720 } }));
  child.properties.AnchorXAdaptMode = 2;
  assert.throws(() => se.validate(doc), /AnchorXAdaptMode/);
  doc.canvas = { width: 1280, height: 720 };
  for (const n of [child, panel]) for (const k of Object.keys(adaptFields)) delete n.properties[k];
  panel.properties.Position = { x: 640, y: 360 };
  const legacy = adaptedDocument(se.validate(doc));
  assert.deepEqual(legacy.canvas, doc.canvas);
  assert.deepEqual(legacy.root.children[0].properties.Position, { x: 640, y: 360 });
});

test('App Lua and design layout match SE CLI measurements for the same HUD', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('HUD');
  doc.canvas = { width: 1920, height: 2254 };
  doc.scripts.source = await readFile('tests/eggy-adapt.lua', 'utf8');
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const expected = [
    [[220,850,320],[1568,850,320],[960,540,320],[894,266,1668]],
    [[220,850,320],[1946,850,320],[1170,540,320],[1083,266,2046]],
    [[220,2024,320],[1568,2024,320],[960,1127,320],[894,500.8,1668]],
  ];
  const source = structuredClone(frame.document);
  for (const group of source.root.children) for (const item of group.children) {
    item.properties.Position = { x: 0, y: 0 };
    item.properties.Size = { x: 320, y: 100 };
  }
  for (const snapshot of [frame.document, adaptedDocument(source)]) {
    snapshot.root.children.forEach((group, i) => group.children.forEach((item, j) => {
      const [x, y, w] = expected[i][j];
      const actual = item.properties.Position as Vector2;
      assert.ok(Math.abs(actual.x - x) < .001 && Math.abs(actual.y - y) < .001, group.name + '.' + item.name);
      assert.deepEqual(item.properties.Size, { x: w, y: 100 });
      assert.deepEqual(item.children[0].properties.Position, { x: w/2, y: 50 });
    }));
  }
  const resized = await runtime.command(session, { type: 'set', node: frame.document.root.children[0].id, property: 'Size', value: { x: 2340, y: 1080 } }) as RuntimeFrame;
  const stretched = resized.document.root.children[0].children[3];
  assert.deepEqual(stretched.properties.Size, { x: 2046, y: 100 });
  assert.deepEqual(stretched.children[0].properties.Position, { x: 1023, y: 50 });
});
