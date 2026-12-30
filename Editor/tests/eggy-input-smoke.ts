import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { ImageAssetStore } from '../electron/image-assets';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { createProject } from '../electron/projects';
import { writeDocument } from '../electron/documents';
import { callTool } from '../mcp/server';
import { projectStrategy } from '../src/editor/roblox';

await mkdir('test-results', { recursive: true });
const root = await mkdtemp(resolve('test-results/eggy-input-'));
const { project } = await createProject(root, undefined, undefined, 'eggy');
const workspace = join(root, 'UIEditorWorkspace'), runtime = join(root, 'runtime');
const strategy = projectStrategy('eggy'), doc = strategy.createDocument('Input');
const open = strategy.createNode('EUIButton'), inert = strategy.createNode('EUIButton');
open.name = 'Open';
open.properties.TouchEnabled = true;
open.properties.Position = { x: 300, y: 200 };
inert.name = 'Inert';
inert.properties.Position = { x: 600, y: 200 };
const panel = strategy.createNode('EUILayout'), list = strategy.createNode('EUIListView');
Object.assign(panel.properties, { Rotation: 90, Scale: { x: 1, y: 1.5 }, Size: { x: 400, y: 400 } });
Object.assign(list.properties, { Visible: false, Position: { x: 200, y: 200 }, Size: { x: 300, y: 400 } });
list.name = 'List';
const content = strategy.createNode('EUIListLayout');
Object.assign(content.properties, { Size: { x: 300, y: 0 }, AutomaticSize: true, FillDirection: 0, Wraps: true, Padding: { x: 0, y: 10 } });
const heading = strategy.createNode('EUITextLabel'), sword = strategy.createNode('EUIImage');
Object.assign(heading.properties, { Size: { x: 300, y: 50 }, Text: '武器图鉴' });
sword.name = 'SwordTemplate';
Object.assign(sword.properties, { Size: { x: 100, y: 140 }, Visible: false });
content.children.push(heading);
list.children.push(content);
panel.children.push(list);
doc.root.children.push(open, inert, panel, sword);
const template = strategy.createNode('EUILayout');
template.name = 'RowTemplate';
template.properties.Size = { x: 210, y: 80 };
template.properties.Visible = false;
const lists = [4, 2].map((count, i) => {
  const node = strategy.createNode('EUIListView');
  node.name = 'Preview' + count;
  Object.assign(node.properties, { Position: { x: 250 + i * 260, y: 850 }, Size: { x: 210, y: 350 } });
  return node;
});
doc.root.children.push(template, ...lists);
const blocker = strategy.createNode('EUILayout'), overflow = strategy.createNode('EUITextLabel');
Object.assign(blocker.properties, {Position:open.properties.Position, Size:{x:220,y:100}, TouchEnabled:true, Opacity:0});
Object.assign(overflow.properties, {Position:{x:1450,y:790}, Size:{x:30,y:16}, Text:'检测超长文字换行'});
doc.root.children.push(blocker, overflow);
const bytes = await readFile('src/assets/images/Placeholder.png');
const preview = 'data:image/png;base64,' + bytes.toString('base64');
const asset = await new ImageAssetStore(runtime, workspace, undefined, { project: project.manifest.id, stud: preview })
  .import('project', { name: 'Input.png', dataUrl: preview });
open.assetBindings = [{ assetId: asset.id, key: '正常', field: 'NormalImage' }, { assetId: asset.id, key: '按下', field: 'PressImage' }];
inert.assetBindings = [{ assetId: asset.id, key: '正常', field: 'NormalImage' }];
for (const type of ['EUILoadingBar', 'EUIProgressTimer']) {
  for (const direction of [0, 1]) {
    const node = strategy.createNode(type);
    node.name = "Progress"
    Object.assign(node.properties, { Percent: 30, Direction: direction, Position: { x: 1600, y: 300 } });
    doc.root.children.push(node);
  }
}
doc.scripts.source = doc.scripts.source.replace("function CInputView:BindControls()", `function CInputView:BindControls()
local root = self.Root
local atlas = root:FindFirstChild("List", true):GetChildren()[1]
local template = root:FindFirstChild("SwordTemplate")
for i = 1, 15 do
    local card = template:Clone(true, atlas)
    card.Name, card.LayoutOrder, card.Visible = "Sword"..i, i, true
end
assert(atlas.Size.y == 800)
local open = root:FindFirstChild("Open")
open.NormalImage = open:GetAttribute("正常")
open.PressImage = open:GetAttribute("按下")
local inert = root:FindFirstChild("Inert")
inert.NormalImage = inert:GetAttribute("正常")
for _, n in ipairs(root:GetChildren()) do
    if n.Name == "Progress" then n.Image = open:GetAttribute("正常") end
end
open.OnClicked:Connect(function()
    local list = root:FindFirstChild("List", true)
    list.Visible = true
    list:ScrollToItem(0, 0)
    list:ScrollToPercent(25, 0, false)
    assert(list:GetScrollPercent() == 25)
    inert.NormalImage = ""
end)`);
const directory = join(workspace, 'interfaces', doc.name);
await mkdir(directory);
await writeDocument(join(directory, 'Input.json'), doc);
const probe = strategy.createDocument('Probe');
const target = strategy.createNode('EUIButton');
Object.assign(target.properties, { TouchEnabled: true, Position: { x: 640, y: 360 }, Size: { x: 300, y: 180 } });
probe.root.children.push(target);
probe.scripts.source = probe.scripts.source.replace('function CProbeView:BindControls()', `function CProbeView:OnUIAction() end
function CProbeView:BindControls()
    local b = self.Root:GetChildren()[1]
    self:SetAnimationTarget(b)
    self:BindClick(b, function() self:EmitUIAction("tap", {id=1}) end)
    b.OnTouchBegan:Connect(function() self:EmitUIAction("begin", {id=1}) end)
    b.OnTouchMoved:Connect(function() self:EmitUIAction("move", {id=1}) end)`);
await mkdir(join(workspace, 'interfaces', probe.name));
await writeDocument(join(workspace, 'interfaces', probe.name, 'Probe.json'), probe);
const env: Record<string, string> = {
  ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
  UI_EDITOR_BACKGROUND: '1', UI_EDITOR_USER_DATA: runtime, UI_EDITOR_OPEN_WORKSPACE: workspace,
};
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.getByRole('button', { name: '运行', exact: true }).waitFor();
  const call = async (name: string, args = {}) => JSON.parse((await callTool('uie.' + name, args, join(runtime, 'ui-editor-automation.json'))).content[0].text!);
  const act = async (name: string, args: object) => {
    const { sessionId, revision } = await call('editor.get_state');
    return call(name, { sessionId, revision, ...args });
  };
  await act('document.open', { relativePath: 'Probe/Probe.json' });
  const steps = [{ action: 'click', id: target.id, dispatched: true },
    { action: 'drag', id: target.id, from: { x: .2, y: .5 }, to: { x: .8, y: .5 }, steps: 3 }];
  const expectedActions = ['tap', 'begin', 'move'].map(name => ({ name, payload: { id: 1 }, count: name === 'move' ? 3 : 1 }));
  const saved = await act('runtime.control', { action: 'saveTests', base: 'missing', file: { version: 1,
    cases: [{ name: 'gesture', steps, expectedActions }] } });
  assert.ok(saved.result, saved.error);
  const run = await act('runtime.control', { action: 'runTest', caseName: 'gesture' });
  assert.ok(run.result, run.error);
  assert.ok(run.result.success, JSON.stringify([run.result.results, run.result.counts]));
  assert.deepEqual(run.result.actions.map((a: { name: string }) => a.name), ['tap', 'begin', 'move', 'move', 'move']);
  await act('document.open', { relativePath: 'Input/Input.json' });
  const templates = await act('code.execute', { language: 'luau',
    source: lists.map((n, i) => `ui.nodes.setTemplates("${n.id}", {"${template.id}"}, {["${template.id}"]=${i ? 2 : 4}})
      assert(ui.nodes.getList("${n.id}").templates[1].path:find("RowTemplate"))`).join('\n') });
  assert.ok(templates.success, templates.error);
  const copies = page.getByTestId('ui-artboard').locator(`[data-template-source="${template.id}"]`);
  assert.equal(await copies.count(), 6);
  const edited = await act('code.execute', { language: 'luau',
    source: `ui.nodes.setProperties("${open.id}", {PressImage="custom://new"})` });
  assert.equal(edited.success, false);
  const design = (await call('editor.get_state', { detail: 'full' })).document;
  assert.deepEqual(design.root.children[0].assetBindings, open.assetBindings);
  const started = await act('runtime.control', { action: 'run' });
  assert.ok(started.result.ok);
  assert.equal(await copies.count(), 0);
  const diagnostics = await call('debug.get_diagnostics');
  assert.ok(diagnostics.layout.issues.some((issue:any) => issue.type === 'blocked' && issue.nodeId === open.id && issue.other === blocker.id));
  assert.ok(diagnostics.layout.issues.some((issue:any) => issue.type === 'textOverflow' && issue.nodeId === overflow.id));
  assert.ok(!diagnostics.layout.issues.some((issue:any) => issue.nodeId === template.id));
  const background = (id: string) => page.getByTestId('ui-artboard').locator(`[data-eui-hit="${id}"]`)
    .evaluate(el => getComputedStyle(el).backgroundImage);
  assert.ok((await background(open.id)).includes(preview));
  assert.ok((await background(inert.id)).includes(preview));
  const masks = await page.getByTestId('ui-artboard').locator('[data-class-name=EUILoadingBar] > [data-eui-hit], [data-class-name=EUIProgressTimer] > [data-eui-hit]')
    .evaluateAll(elements => elements.map(el => getComputedStyle(el).maskImage));
  assert.match(masks[0], /linear-gradient.*30%/);
  assert.match(masks[1], /linear-gradient.*30%/);
  assert.notEqual(masks[0], masks[1]);
  assert.match(masks[2], /conic-gradient.*30%/);
  assert.match(masks[3], /conic-gradient.*70%/);
  const click = await act('runtime.click', { id: inert.id });
  const batch = await act('runtime.batch', { steps: [
    { action: 'click', id: open.id, dispatched: true },
    { action: 'scroll', id: list.id, to: { y: 100 } },
  ] });
  const viewport = page.getByTestId('ui-artboard').locator(`[data-node-id="${list.id}"] > [data-eui-scroll]`);
  assert.equal(await viewport.evaluate(el => el.scrollHeight - el.clientHeight), 400);
  await viewport.waitFor();
  assert.ok((await background(open.id)).includes(preview));
  assert.equal(await background(inert.id), 'none');
  await act('runtime.scroll', { id: list.id, to: { y: 0 } });
  assert.match((await act('runtime.drag', { id: list.id, phase: 'down' })).error, /EUI 拖动需要 from 和 to/);
  assert.match((await act('runtime.drag', { id: list.id, targetId: open.id, from: { x: .5, y: .75 }, to: { x: .5, y: .25 } })).error, /不支持 targetId 或 canvasTo/);
  const down = { id: list.id, phase: 'down', from: { x: .5, y: .75 } };
  const move = { id: list.id, phase: 'move', to: { x: .5, y: .5 } };
  assert.match((await act('runtime.drag', move)).error, /先发送 down/);
  assert.ok((await act('runtime.drag', down)).dispatched);
  assert.match((await act('runtime.drag', down)).error, /已有活动手势/);
  assert.match((await act('runtime.drag', { ...move, id: open.id })).error, /同一源/);
  assert.equal((await act('runtime.drag', move)).position.y, 100);
  assert.equal((await act('runtime.drag', move)).position.y, 100);
  assert.equal((await act('runtime.drag', { id: list.id, phase: 'up' })).position.y, 100);
  await act('runtime.drag', down);
  assert.ok((await act('runtime.drag', { id: list.id, phase: 'cancel' })).dispatched);
  await act('runtime.scroll', { id: list.id, to: { y: 0 } });
  const drag = await act('runtime.drag', { id: list.id, from: { x: .5, y: .75 }, to: { x: .5, y: .25 } });
  console.log({ inert: click.dispatched, batch: batch.success, scroll: batch.results[1]?.result?.position, drag: drag.position });
  assert.equal(click.dispatched, false);
  assert.equal(click.reason, 'disabled');
  assert.equal(batch.success, true);
  assert.equal(batch.results[1].result.position.y, 100);
  assert.equal(drag.position.y, 200);
  assert.equal(await viewport.evaluate(el => el.scrollTop), 200);
  const current = started.runtimeSessionId;
  assert.ok(current);
  for (const width of [2340, 1920]) {
    const resized = await act('runtime.control', { action:'viewport', width, height:1080 });
    assert.ok(resized.result?.ok, JSON.stringify(resized));
    assert.equal(resized.runtimeSessionId, current);
    assert.equal(await viewport.evaluate(el => el.scrollTop), 200);
  }
  const box = (await viewport.boundingBox())!;
  await page.mouse.move(box.x + box.width * .75, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * .25, box.y + box.height / 2, { steps: 3 });
  await page.mouse.up();
  assert.ok(await viewport.evaluate(el => el.scrollTop) < 3);
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close();
}
