import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launchEditor, capture } from './electronSmoke';
import { projectStrategy } from '../src/editor/roblox';
import { miniRewardExample } from '../src/editor/miniRewardExample';
import { dim2 } from '../src/shared/uiDocument';
import { openProject } from '../electron/projects';
import { writeDocument, readDocument } from '../electron/documents';

const strategy = projectStrategy('mini');
const base = resolve('test-results');
await mkdir(base, { recursive: true });
const parent = await mkdtemp(join(base, 'mini-'));
const workspace = join(parent, 'UIEditorWorkspace');
const client = join(parent, 'StudioNodes/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain');
await mkdir(client, { recursive: true });
await writeFile(join(client, 'CPlayerObjectClass.json'), JSON.stringify({NodeId:'4742181',reflex:[]}));
await writeFile(client + '.lua', 'FXLoader:Require(UI, "CCommonUICompClass")\n');
await writeFile(join(client, 'CPlayerObjectClass.lua'), '    self:AddComponent("CCommonUICompClass")\n');
const framework = join(parent,'StudioNodes/ServiceNodes/MainStorage/Scripts/Framework');
await mkdir(join(framework,'Client/Player'),{recursive:true});
await writeFile(join(framework,'Client/Player/FCUICompClass.json'),JSON.stringify({NodeId:'4742182',reflex:[]}));
await writeFile(join(framework,'Client/Player/FCUICompClass.lua'),'-- fixture');
await writeFile(join(framework,'FClient.lua'),'FXLoader:RequireFromParent(script, "Client.Player.FCUICompClass")\n');
const env = { ...process.env, UI_EDITOR_USER_DATA: join(parent, 'runtime'), UI_EDITOR_BACKGROUND: '1' };
delete (env as NodeJS.ProcessEnv).ELECTRON_RUN_AS_NODE;
const app = await launchEditor(env);
try {
  // Run the Kit writer against only this temporary fixture, never a live game.
  await app.evaluate((_, { writer, node, root }) => {
    const original = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      if (String(url) !== 'http://127.0.0.1:34872/mini/ui') return original(url, options);
      const input = String(options?.body);
      if (JSON.parse(input).root !== root) throw Error('Unexpected fixture root');
      const result = process.getBuiltinModule('child_process')!.spawnSync(node, [writer, root],
        { input, encoding: 'utf8', windowsHide: true });
      return Promise.resolve(result.status === 0 ? new Response(result.stdout)
        : Response.json({ detail: result.stderr }, { status: 422 }));
    };
  }, { writer: resolve(process.env.KIT_MINI_UI_WRITER ?? '../../StudioGameToolkit/backend/app/mini_ui/apply.mjs'),
    node: process.execPath, root: parent });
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
  button.properties.TextSize = 80;
  button.name = 'ClaimBtn'; button.properties.Text = '领取奖励'; button.properties.BackgroundColor3 = '#ff0000';
  const icon = strategy.createNode('ImageLabel'); icon.name = 'Drop'; icon.properties.BackgroundColor3 = '#00ff00';
  icon.imageAssetId = 'builtin:roblox:stud'; icon.properties.Image = 'rbxassetid://82793028306773';
  const hidden = structuredClone(text); hidden.id = crypto.randomUUID(); hidden.properties.Visible = false;
  hidden.properties.TextScaled = true;
  const constraint = strategy.createNode('UITextSizeConstraint');
  constraint.properties.MinTextSize = 31; constraint.properties.MaxTextSize = 31;
  hidden.children.push(constraint);
  const copy = structuredClone(icon); copy.id = crypto.randomUUID(); copy.properties.ZIndex = 3; copy.name = 'DropCopy';
  doc.root.imageResources = [{ kind: 'image', key: 'StudTile', assetId: icon.imageAssetId }];
  copy.imageFields = { Image: 'StudTile' };
  Object.assign(copy.properties, { ScaleType: 'Tile', TileSize: dim2(27, 27), Size: dim2(162, 54) });
  doc.root.children.push(title, icon, copy, button, hidden);
  doc.scripts.source = `local View = FX.Class("CRewardsView","CUIView")
function View:BindControls()
local root = self.Root
local claim = root:WaitForChild("ClaimBtn")
claim.Title = "在线奖励测试 · 共九项"
claim.Click:Connect(function()
    claim.Title = _VERSION
    claim.Enabled = false
end)
end
function View:Render(state) end
return View`;
  const file = join(workspace, 'interfaces', 'Rewards', 'Rewards.json');
  await writeDocument(file, doc, undefined, 'mini');
  assert.deepEqual((await readDocument(file, 'mini')).root, doc.root);
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, file);
  await page.getByRole('button', { name: '文件', exact: true }).click();
  await page.getByRole('button', { name: '打开界面', exact: true }).click();
  await page.getByRole('button', { name: '选择节点 ClaimBtn', exact: true }).click();
  const sizing = page.getByLabel('IsAutoSize', { exact: true });
  assert.equal(await sizing.inputValue(), 'SHRINK');
  const caption = page.getByTestId('ui-artboard').locator(`[data-node-id="${button.id}"] .preview-text-fill`);
  const metrics = () => caption.evaluate(el => [el.clientWidth, el.clientHeight, parseFloat(getComputedStyle(el).fontSize)]);
  assert.ok((await metrics())[2] < 80);
  await sizing.selectOption('BOTH');
  assert.ok((await metrics())[0] > 200);
  await sizing.selectOption('HEIGHT');
  const [width, height] = await metrics();
  assert.equal(width, 200);
  assert.ok(height > 100);
  await sizing.selectOption('SHRINK');
  await page.getByRole('button', { name: '运行', exact: true }).click();
  const claim = page.getByRole('button', { name: 'ClaimBtn', exact: true });
  const runtimeSize = () => claim.locator('.preview-text-fill').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  await claim.getByText('在线奖励测试 · 共九项', { exact: true }).first().waitFor();
  const longSize = await runtimeSize();
  await claim.click({ timeout: 10000 });
  await claim.getByText('Lua 5.4', { exact: true }).first().waitFor({ timeout: 5000 });
  assert.ok(await runtimeSize() > longSize);
  assert.equal(await claim.getAttribute('aria-disabled'), 'true');
  await page.getByRole('button', { name: '停止', exact: true }).click();
  const before = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  let created = 0;
  const record = () => { created++; };
  app.on('window', record);
  await page.getByRole('button', { name: '同步到平台', exact: true }).click();
  await page.getByRole('button', { name: '开始同步（1）' }).click();
  const report = page.getByRole('region', { name: '多选同步项目UI' });
  await report.getByText(/本轮完成/).waitFor({ timeout: 60000 });
  assert.match(await report.innerText(), /本轮完成 · 1 成功/);
  await report.getByRole('button', { name: '关闭同步窗口' }).click();
  console.log('Mini evidence', parent);
  app.off('window', record);
  assert.equal(created, 1);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length), before);
  const files = new Map<string, Buffer>();
  async function collect(path: string) {
    for (const item of await readdir(join(parent, path), { withFileTypes: true })) {
      const child = path + '/' + item.name;
      if (item.isDirectory()) await collect(child);
      else files.set(child, await readFile(join(parent, child)));
    }
  }
  await collect('StudioNodes');
  await collect('Assets');
  assert.ok(files.has('StudioNodes/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain/UI/View/CRewardsView.lua'));
  assert.match(await readFile(join(client,'childrenIndex'),'utf8'),/^4742181;CPlayerObjectClass\r\n\d+;UI\r\n$/);
  assert.match(await readFile(join(framework,'Client/Player/childrenIndex'),'utf8'),/^4742182;FCUICompClass\r\n\d+;CUIView\r\n$/);
  assert.ok(!files.has('StudioNodes/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain/UI/CRewardsCompClass.lua'));
  assert.equal(await readFile(client+'.lua','utf8'),'FXLoader:Require(UI, "CCommonUICompClass")\n');
  assert.equal(await readFile(join(client,'CPlayerObjectClass.lua'),'utf8'),'    self:AddComponent("CCommonUICompClass")\n');
  assert.ok((await readFile(join(client,'UI/View/CRewardsView.lua'),'utf8')).includes(doc.scripts.source.replace(/\r?\n/g,'\r\n')));
  assert.ok(!(await readFile(join(client,'UI/View/CRewardsView.lua'),'utf8')).includes('CRewardsPreview'));
  assert.ok(!(await readdir(workspace)).includes('exports'));
  const dir = 'StudioNodes/ServiceNodes/StarterGui/Rewards';
  const json = (path: string) => JSON.parse(files.get(path)!.toString());
  const fields = (path: string) => Object.assign({}, ...json(dir + '/' + path + '.json').reflex);
  for (const [name, data] of files) {
    if (name.endsWith('/childrenIndex')) for (const line of data.toString().trim().split('\r\n')) {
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
  assert.equal(fields('ClaimBtn/Label').IsAutoSize, 3);
  assert.equal(fields('ClaimBtn/Label').FontSize, 80);
  assert.equal(fields('ClaimBtn/Label').IsNotifyEventStop, false);
  assert.equal(fields('ClaimBtn/Label').IsTouchEventBlocked, false);
  assert.equal(fields('TitleBox/Trim/Title').Title, '奖励');
  assert.ok(fields('TitleBox/Trim').Icon);
  assert.notEqual(fields('Drop').Icon, fields('DropCopy').Icon);
  const texture = (name: string) => files.get(fields(name === 'Trim' ? 'TitleBox/Trim' : name).Icon.replace('sandboxId://', 'Assets/'))!;
  const tiles = texture('DropCopy');
  assert.deepEqual([tiles.readUInt32BE(16), tiles.readUInt32BE(20)], [162, 54]);
  const icons = new Set(['TitleBox', 'TitleBox/Trim', 'ClaimBtn', 'Drop', 'DropCopy'].map(name => fields(name).Icon));
  assert.equal([...files.keys()].filter(name => name.endsWith('.png')).length, icons.size);
  for (const icon of icons) assert.match(icon, /^sandboxId:\/\/UIEditor\/_shared\/[a-f0-9]{64}\.png$/);
  assert.equal(fields('Title').Visible, false);
  assert.equal(fields('Title').FontSize, 31);
  const bitmapColors = async (name: string) => app.evaluate(({ nativeImage }, source) => {
    const pixels = nativeImage.createFromDataURL(source).toBitmap();
    const colors = new Set<number>();
    for (let i = 0; i < pixels.length; i += 4) colors.add(pixels.readUInt32LE(i));
    return [...colors].sort();
  }, 'data:image/png;base64,' + texture(name).toString('base64'));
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
  const hiddenFrame = strategy.createNode('Frame');
  hiddenFrame.name = 'HiddenFrame';
  hiddenFrame.properties.Visible = false;
  hiddenFrame.properties.BackgroundColor3 = '#ffaabb';
  doc.root.children.push(hiddenFrame);
  const viewPath = join(client,'UI/View/CRewardsView.lua');
  const repeated = await page.evaluate(doc => window.projects.exportMini(doc, {}), doc);
  assert.ok(repeated.ok, JSON.stringify(repeated));
  await writeFile(viewPath, (await readFile(viewPath,'utf8')).replace(/\r?\n/g,'\n'));
  const fromLF = await page.evaluate(doc => window.projects.exportMini(doc, {}), doc);
  assert.ok(fromLF.ok, JSON.stringify(fromLF));
  assert.match(await readFile(viewPath,'utf8'), /^-- UIEditor View\r\n/);
  await collect('Assets');
  await collect('StudioNodes');
  assert.deepEqual(await bitmapColors('HiddenFrame'), [0xffffaabb]);
  const batches = JSON.parse(await readFile(ledger, 'utf8'));
  const ids = batches.find((entry:{documentId?:string}) => entry.documentId === doc.id).ids;
  assert.ok(ids['module:Framework/CUIView']);
  assert.equal(String(ids['node:' + button.id]), json(dir + '/ClaimBtn.json').NodeId);
  assert.equal(String(ids['label:' + button.id]), json(dir + '/ClaimBtn/Label.json').NodeId);
  await page.getByRole('button', { name: '选择节点 ClaimBtn', exact: true }).click();
  await capture(app, page, join(parent, 'native-card.png'));
  await page.getByText('选择或新建皮肤…').click();
  await page.getByText('＋ 新建皮肤', { exact: true }).click();
  await page.getByRole('img', { name: '皮肤预览' }).waitFor();
  await page.getByText('应用并返回').click();
  await page.locator('.skin-badge').waitFor();
  await page.locator('.skin-card [data-skin-art]').first().waitFor();
  await page.locator(`[data-node-id="${button.id}"] .preview-image`).first().waitFor({ timeout: 10000 });
  await capture(app, page, join(parent, 'mini-card.png'));
  const board = page.getByTestId('ui-artboard');
  const watch = await board.evaluateHandle((el, id) => {
    const selector = `[data-node-id="${id}"] .preview-image`;
    const result = { missing: false, observer: new MutationObserver(() => {
      if (!el.querySelector(selector)) result.missing = true;
    }) };
    result.observer.observe(el, { childList: true, subtree: true });
    return result;
  }, button.id);
  await page.getByRole('button', { name: '选择节点 TitleBox', exact: true }).click();
  await page.getByText('选择或新建皮肤…').click();
  await page.getByRole('dialog', { name: '工程皮肤' }).getByRole('button', { name: /ClaimBtn 皮肤/ }).click();
  await page.getByText('应用到 TitleBox', { exact: true }).click();
  await page.getByText(/共享 2 处/).waitFor();
  await board.locator('[data-skin-pending]').waitFor({ state: 'detached' });
  assert.equal(await watch.evaluate(result => { result.observer.disconnect(); return result.missing; }), false);
  await page.getByTestId('ui-artboard').locator('.preview-image').first().waitFor();
  await capture(app, page, join(parent, 'shared-card.png'));
  await page.keyboard.press('Control+z');
  await page.getByRole('button', { name: '选择节点 ClaimBtn', exact: true }).click();
  await page.locator('.skin-badge').click();
  await page.getByRole('img', { name: '皮肤预览' }).waitFor();
  await page.getByText('带文案', { exact: true }).click();
  await page.locator('.skin-stage').getByText('领取奖励', { exact: true }).first().waitFor();
  await capture(app, page, join(parent, 'mini-stage.png'), page.getByRole('dialog', { name: '工程皮肤' }));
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
  await collect('StudioNodes');
  for (const [name, w, h] of [['TitleBox', 160, 48], ['ClaimBtn', 224, 68]] as const) {
    const png = texture(name);
    assert.equal(png.readUInt32BE(16), w);
    assert.equal(png.readUInt32BE(20), h);
    assert.deepEqual(await bitmapColors(name), [0xff00ff00]);
  }
  assert.equal(fields('ClaimBtn/Label').Title, '领取奖励');
  assert.equal(json(dir + '/ClaimBtn.json').NodeId, String(ids['node:' + button.id]));
  assert.ok(fields('TitleBox/Trim').Icon);
  const rewards = miniRewardExample();
  const outcome = await page.evaluate(doc => window.projects.exportMini(doc,{}), rewards);
  assert.ok(outcome.ok,JSON.stringify(outcome));
  await collect('StudioNodes');
  const panel = 'StudioNodes/ServiceNodes/StarterGui/OnlineRewardUI/PopupPanelImg/';
  assert.equal(json(panel+'RewardList.json').ClassID,146);
  const props = (name:string) => Object.assign({}, ...json(panel+name+'.json').reflex);
  for (const path of ['Heading','CloseBtn/Label','RewardItemTemplate/MilestoneTxt',
    'RewardItemTemplate/RewardAmountTxt','RewardItemTemplate/ClaimBtn/ClaimTxt'])
    assert.equal(props(path).IsAutoSize,3,path);
  assert.equal(props('RewardItemTemplate/RewardIconImg').IsAutoSize,0);
  assert.equal(props('RewardList').ColumnCount,4);
  assert.equal(props('RewardList').ScrollType,2);
  assert.equal(props('RewardList').OverflowType,3);
  assert.deepEqual(props('RewardItemTemplate').Pivot,[0,0]);
  assert.equal(props('RewardItemTemplate/ClaimBtn').IsNotifyEventStop,false);
  for (const path of ['RewardItemTemplate','RewardItemTemplate/MilestoneTxt','RewardItemTemplate/RewardIconImg',
    'RewardItemTemplate/RewardAmountTxt','RewardItemTemplate/ClaimBtn','RewardItemTemplate/ClaimBtn/ClaimTxt']) {
    assert.equal(props(path).IsTouchEventBlocked,false,path);
    assert.equal(props(path).ClickPass,false,path);
  }
  assert.equal(props('RewardList').IsTouchEventBlocked,true);
  assert.equal(props('CloseBtn').IsTouchEventBlocked,true);
  assert.equal(props('RewardItemTemplate/ClaimBtn').ClickPass,false);
  assert.equal(props('CloseBtn').IsNotifyEventStop,true);
  assert.equal((await readFile(join(framework,'FClient.lua'),'utf8')).match(/Player\.CUIView/g)?.length,1);
  assert.ok(!files.has(panel+'RewardList/childrenIndex'));
  const rewardFile = join(workspace,'interfaces','OnlineRewardUI','OnlineRewardUI.json');
  await writeDocument(rewardFile,rewards,undefined,'mini');
  await app.evaluate(({dialog},path) => { dialog.showOpenDialog = async () => ({canceled:false,filePaths:[path]}); },rewardFile);
  await page.getByRole('button',{name:'文件',exact:true}).click();
  await page.getByRole('button',{name:'打开界面',exact:true}).click();
  await board.locator('[data-list-preview]').first().waitFor();
  await page.getByRole('button',{name:'运行',exact:true}).click();
  const scene = page.getByLabel('模拟场景');
  await scene.waitFor();
  const buttons = board.getByRole('button',{name:'ClaimBtn',exact:true});
  assert.equal(await buttons.count(),9);
  const second = buttons.nth(1);
  const box = (await second.boundingBox())!;
  const x = box.x+box.width/2, y = box.y+box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y-box.height*3,{steps:6});
  await page.mouse.up();
  await page.waitForFunction(({id,y}) => document.querySelector('[data-node-id="'+id+'"]')!.getBoundingClientRect().y < y-3,
    {id:await second.getAttribute('data-node-id'),y:box.y});
  assert.equal(await second.getAttribute('aria-disabled'),'false');
  await scene.selectOption('8 项');
  await buttons.nth(8).waitFor({state:'detached'});
  await second.click();
  await second.getByText('已领取',{exact:true}).first().waitFor();
  assert.equal(await board.locator('.preview-image-missing').count(),0);
  await capture(app, page, join(parent,'mini-reward.png'), board);
  await page.getByRole('button',{name:'停止',exact:true}).click();
  await board.locator('[data-list-preview]').first().waitFor();
  await page.getByRole('button',{name:'同步到平台',exact:true}).click();
  const batch = page.getByRole('region',{name:'多选同步项目UI'});
  const selectAll = batch.getByRole('button',{name:'全选'});
  await selectAll.click();
  await batch.getByRole('button',{name:'开始同步（2）'}).click();
  await batch.getByText(/本轮完成/).waitFor({timeout:90000});
  assert.match(await batch.innerText(),/本轮完成 · 2 成功/);
  assert.equal((await readFile(join(framework,'FClient.lua'),'utf8')).match(/Player\.CUIView/g)?.length,1);
  console.log('Mini project export, node and asset references, composite pixels, editable text and batch allocation passed.');
} finally { await app.close(); }
