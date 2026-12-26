import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { projectStrategy } from '../src/editor/roblox';
import { dim2 } from '../src/shared/uiDocument';
import { openProject } from '../electron/projects';
import { writeDocument, readDocument } from '../electron/documents';

const strategy = projectStrategy('mini');
const base = resolve('test-results');
await mkdir(base, { recursive: true });
const parent = await mkdtemp(join(base, 'mini-'));
const workspace = join(parent, 'UIEditorWorkspace');
const client = join(parent, 'Code/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain');
await mkdir(join(client, 'UI'), { recursive: true });
await writeFile(join(client, 'UI/childrenIndex'), '');
await writeFile(client + '.lua', 'FXLoader:Require(UI, "CCommonUICompClass")\n');
await writeFile(join(client, 'CPlayerObjectClass.lua'), '    self:AddComponent("CCommonUICompClass")\n');
const env = { ...process.env, UI_EDITOR_USER_DATA: join(parent, 'runtime'), UI_EDITOR_BACKGROUND: '1' };
delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, parent);
  await page.getByRole('button', { name: '创建工程', exact: true }).click();
  await page.getByLabel('工程类型').selectOption('mini');
  await page.getByRole('button', { name: '下一步' }).click();
  await page.getByText('请打开一个工程', { exact: true }).waitFor();
  assert.equal((await openProject(workspace)).manifest.mode, 'mini');
  const doc = strategy.createDocument('Rewards');
  const title = strategy.createNode('Frame'), decoration = strategy.createNode('Frame');
  title.name = 'TitleBox'; title.properties.BackgroundColor3 = '#ff0000';
  decoration.name = 'Trim'; decoration.properties.BackgroundColor3 = '#0000ff'; decoration.properties.Size = dim2(50, 50);
  const text = strategy.createNode('TextLabel');
  text.name = 'Title'; text.properties.Text = '奖励'; text.properties.BackgroundTransparency = 1;
  decoration.children.push(text); title.children.push(decoration);
  const button = strategy.createNode('TextButton');
  button.properties.Position = dim2(350, 180);
  button.name = 'ClaimBtn'; button.properties.Text = '领取奖励'; button.properties.BackgroundColor3 = '#ff0000';
  const icon = strategy.createNode('ImageLabel'); icon.name = 'Drop'; icon.properties.BackgroundColor3 = '#00ff00';
  icon.imageAssetId = 'builtin:roblox:stud'; icon.properties.Image = 'rbxassetid://82793028306773';
  const hidden = structuredClone(text); hidden.id = crypto.randomUUID(); hidden.properties.Visible = false;
  hidden.properties.TextScaled = true;
  const constraint = strategy.createNode('UITextSizeConstraint');
  constraint.properties.MinTextSize = 31; constraint.properties.MaxTextSize = 31;
  hidden.children.push(constraint);
  const copy = structuredClone(icon); copy.id = crypto.randomUUID(); copy.properties.ZIndex = 3;
  doc.root.children.push(title, icon, copy, button, hidden);
  doc.scripts.source = `local root = ...
local claim = root:WaitForChild("ClaimBtn")
claim.Click:Connect(function()
    claim.Title = _VERSION
    claim.Enabled = false
end)`;
  const file = join(workspace, 'interfaces', 'Rewards', 'Rewards.json');
  await writeDocument(file, doc);
  assert.deepEqual((await readDocument(file)).root, doc.root);
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, file);
  await page.getByRole('button', { name: '文件', exact: true }).click();
  await page.getByRole('button', { name: '打开界面', exact: true }).click();
  await page.getByRole('button', { name: '运行', exact: true }).click();
  const claim = page.getByRole('button', { name: 'ClaimBtn', exact: true });
  await claim.click({ timeout: 10000 });
  await claim.getByText('Lua 5.4', { exact: true }).first().waitFor({ timeout: 5000 });
  assert.equal(await claim.getAttribute('aria-disabled'), 'true');
  await page.getByRole('button', { name: '停止', exact: true }).click();
  await page.getByRole('button', { name: '导出', exact: true }).click();
  await page.getByText(/已导出 .*Rewards\.json/).waitFor({ timeout: 60000 });
  console.log('Mini evidence', parent);
  const files = new Map<string, Buffer>();
  async function collect(path: string) {
    for (const item of await readdir(join(parent, path), { withFileTypes: true })) {
      const child = path + '/' + item.name;
      if (item.isDirectory()) await collect(child);
      else files.set(child, await readFile(join(parent, child)));
    }
  }
  await collect('Code');
  await collect('Assets');
  assert.ok(files.has('Code/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain/UI/RewardsView.lua'));
  assert.ok(files.has('Code/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain/UI/CRewardsCompClass.lua'));
  assert.ok(!(await readdir(workspace)).includes('exports'));
  const dir = 'Code/ServiceNodes/StarterGui/Rewards';
  const json = (path: string) => JSON.parse(files.get(path)!.toString());
  const fields = (path: string) => Object.assign({}, ...json(dir + '/' + path + '.json').reflex);
  for (const [name, data] of files) {
    if (name.endsWith('/childrenIndex')) for (const line of data.toString().trim().split('\n')) {
      const [id, child] = line.split(';');
      assert.equal(json(name.slice(0, -13) + child + '.json').NodeId, id);
    }
    if (name.endsWith('.json')) {
      const icon = Object.assign({}, ...json(name).reflex).Icon;
      if (icon) {
        const png = icon.replace('sandboxId://', 'Assets/');
        assert.ok(files.has(png)); assert.equal(json(png + '.meta').m_AssetImport.setting.m_OrginWidth, files.get(png)!.readUInt32BE(16));
      }
    }
  }
  assert.equal(json(dir + '.json').ClassType, 'UIRoot');
  assert.equal(fields('ClaimBtn').Title, '');
  assert.equal(fields('ClaimBtn/Label').Title, '领取奖励');
  assert.equal(fields('ClaimBtn/Label').IsNotifyEventStop, false);
  assert.equal(fields('TitleBox/Trim/Title').Title, '奖励');
  assert.ok(fields('TitleBox/Trim').Icon);
  assert.notEqual(fields('Drop').Icon, fields('Drop-2').Icon);
  assert.equal([...files.keys()].filter(name => name.endsWith('.png')).length, 5);
  assert.equal(fields('Title').Visible, false);
  assert.equal(fields('Title').FontSize, 31);
  const bitmapColors = async (name: string) => app.evaluate(({ nativeImage }, source) => {
    const pixels = nativeImage.createFromDataURL(source).toBitmap();
    const colors = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) colors.add(pixels.readUInt32LE(i));
    return [...colors].sort();
  }, 'data:image/png;base64,' + files.get('Assets/UI/UIEditor/Rewards/' + name + '.png')!.toString('base64'));
  assert.deepEqual(await bitmapColors('ClaimBtn'), [0xffff0000]);
  assert.deepEqual(await bitmapColors('TitleBox'), [0xffff0000]);
  assert.deepEqual(await bitmapColors('Trim'), [0xff0000ff]);
  const ledger = join(workspace, 'mini-node-batches.json');
  const previous = await readFile(ledger);
  const other = { ...doc, id: crypto.randomUUID(), name: doc.name.toLowerCase() };
  const collision = await page.evaluate(doc => window.projects.exportMini(doc, {}), other);
  assert.equal(collision.ok, false);
  if (!collision.ok) assert.match(collision.error, /其他文档/);
  assert.deepEqual(await readFile(ledger), previous);
  const missing = strategy.createNode('ImageLabel'); missing.imageAssetId = 'missing-image';
  doc.root.children.unshift(missing);
  const failed = await page.evaluate(doc => window.projects.exportMini(doc, {}), doc);
  assert.equal(failed.ok, false);
  assert.deepEqual(await readFile(ledger), previous);
  for (const [name, data] of files) assert.deepEqual(await readFile(join(parent, name)), data);
  doc.root.children.shift();
  doc.root.children.unshift(strategy.createNode('Frame'));
  const repeated = await page.evaluate(doc => window.projects.exportMini(doc, {}), doc);
  assert.ok(repeated.ok);
  const ids = JSON.parse(await readFile(ledger, 'utf8'))[0].ids;
  assert.equal(String(ids['node:' + button.id]), json(dir + '/ClaimBtn.json').NodeId);
  assert.equal(String(ids['label:' + button.id]), json(dir + '/ClaimBtn/Label.json').NodeId);
  await page.getByRole('button', { name: '选择节点 ClaimBtn', exact: true }).click();
  await page.screenshot({ path: join(parent, 'native-card.png') });
  await page.getByText('选择或新建皮肤…').click();
  await page.getByText('＋ 新建皮肤', { exact: true }).click();
  await page.getByRole('img', { name: '皮肤预览' }).waitFor();
  await page.getByText('应用并返回').click();
  await page.locator('.skin-badge').waitFor();
  await page.locator('.skin-card img').first().waitFor();
  await page.locator(`[data-node-id="${button.id}"] .preview-image`).first().waitFor({ timeout: 10000 });
  await page.screenshot({ path: join(parent, 'mini-card.png') });
  await page.getByRole('button', { name: '选择节点 TitleBox', exact: true }).click();
  await page.getByText('选择或新建皮肤…').click();
  await page.getByRole('dialog', { name: '工程皮肤' }).getByRole('button', { name: /ClaimBtn 皮肤/ }).click();
  await page.getByText('应用到 TitleBox', { exact: true }).click();
  await page.getByText(/共享 2 处/).waitFor();
  await page.getByTestId('ui-artboard').locator('.preview-image').first().waitFor();
  await page.screenshot({ path: join(parent, 'shared-card.png') });
  await page.keyboard.press('Control+z');
  await page.getByRole('button', { name: '选择节点 ClaimBtn', exact: true }).click();
  await page.locator('.skin-badge').click();
  await page.getByRole('img', { name: '皮肤预览' }).waitFor();
  await page.getByText('带文案', { exact: true }).click();
  await page.locator('.skin-stage').getByText('领取奖励', { exact: true }).first().waitFor();
  await page.getByRole('dialog', { name: '工程皮肤' }).screenshot({ path: join(parent, 'mini-stage.png') });
  await page.getByRole('dialog', { name: '工程皮肤' }).getByText('取消', { exact: true }).click();
  const save = async () => {
    await page.keyboard.press('Control+s');
    await page.getByText('界面已保存', { exact: true }).waitFor({ timeout: 10000 });
  };
  await save();
  const bound = (await readDocument(file, 'mini')).root.children.find(n => n.id === button.id)!;
  assert.ok(bound.skinBinding);
  await page.keyboard.press('Control+z');
  await page.locator('.skin-badge').waitFor({ state: 'detached' });
  await save();
  assert.equal((await readDocument(file, 'mini')).root.children.find(n => n.id === button.id)!.skinBinding, undefined);
  await page.keyboard.press('Control+y');
  await page.locator('.skin-badge').waitFor();
  await save();
  assert.deepEqual((await readDocument(file, 'mini')).root.children.find(n => n.id === button.id)!.skinBinding, bound.skinBinding);
  const root = strategy.createNode('Frame');
  root.properties.BackgroundColor3 = '#00ff00';
  root.properties.Size = { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } };
  doc.skinDrafts = [{ base: null, skin: { format: 'ui-skin', version: 1, name: '草绿', id: 'grass',
    size: { width: 160, height: 48 }, images: [{ name: '底板', id: 'base', root }] } }];
  button.skinBinding = title.skinBinding = { skinId: 'grass', images: [{ imageId: 'base', key: 'base' }] };
  title.properties.Size = dim2(160, 48);
  button.properties.Size = dim2(224, 68);
  const skinned = await page.evaluate(doc => window.projects.exportMini(doc, {}), doc);
  assert.ok(skinned.ok, JSON.stringify(skinned));
  await collect('Assets');
  await collect('Code');
  for (const [name, w, h] of [['TitleBox', 160, 48], ['ClaimBtn', 224, 68]] as const) {
    const png = files.get('Assets/UI/UIEditor/Rewards/' + name + '.png')!;
    assert.equal(png.readUInt32BE(16), w);
    assert.equal(png.readUInt32BE(20), h);
    assert.deepEqual(await bitmapColors(name), [0xff00ff00]);
  }
  assert.equal(fields('ClaimBtn/Label').Title, '领取奖励');
  assert.equal(json(dir + '/ClaimBtn.json').NodeId, String(ids['node:' + button.id]));
  assert.ok(fields('TitleBox/Trim').Icon);
  console.log('Mini project export, node and asset references, composite pixels, editable text and batch allocation passed.');
} finally { await app.close(); }
