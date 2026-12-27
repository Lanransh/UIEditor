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
const content = strategy.createNode('EUIImage');
content.properties.Size = { x: 300, y: 800 };
list.children.push(content);
panel.children.push(list);
doc.root.children.push(open, inert, panel);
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
doc.scripts.integration = `local root = ...
local open = root:FindFirstChild("Open")
open.NormalImage = open:GetAttribute("正常")
open.PressImage = open:GetAttribute("按下")
local inert = root:FindFirstChild("Inert")
inert.NormalImage = inert:GetAttribute("正常")
for _, n in ipairs(root:GetChildren()) do
    if n.Name == "Progress" then n.Image = open:GetAttribute("正常") end
end
open.OnClicked:Connect(function()
    root:FindFirstChild("List", true).Visible = true
    inert.NormalImage = ""
end)`;
const directory = join(workspace, 'interfaces', doc.name);
await mkdir(directory);
await writeDocument(join(directory, 'Input.json'), doc);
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
  await act('document.open', { relativePath: 'Input/Input.json' });
  const edited = await act('code.execute', { language: 'luau',
    source: `ui.nodes.setProperties("${open.id}", {PressImage="custom://new"})` });
  assert.equal(edited.success, false);
  const design = (await call('editor.get_state', { detail: 'full' })).document;
  assert.deepEqual(design.root.children[0].assetBindings, open.assetBindings);
  assert.ok((await act('runtime.control', { action: 'run' })).result.ok);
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
  const viewport = page.getByTestId('ui-artboard').locator('[data-eui-scroll]');
  await viewport.waitFor();
  assert.ok((await background(open.id)).includes(preview));
  assert.equal(await background(inert.id), 'none');
  await act('runtime.scroll', { id: list.id, to: { y: 0 } });
  assert.match((await act('runtime.drag', { id: list.id, phase: 'down' })).error, /EUI 拖动需要 from 和 to/);
  assert.match((await act('runtime.drag', { id: list.id, targetId: open.id, from: { x: .5, y: .75 }, to: { x: .5, y: .25 } })).error, /不支持 phase、targetId 或 canvasTo/);
  const drag = await act('runtime.drag', { id: list.id, from: { x: .5, y: .75 }, to: { x: .5, y: .25 } });
  console.log({ inert: click.dispatched, batch: batch.success, scroll: batch.results[1]?.result?.position, drag: drag.position });
  assert.equal(click.dispatched, false);
  assert.equal(click.reason, 'disabled');
  assert.equal(batch.success, true);
  assert.equal(batch.results[1].result.position.y, 100);
  assert.equal(drag.position.y, 200);
  assert.equal(await viewport.evaluate(el => el.scrollTop), 200);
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
