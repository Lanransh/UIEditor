import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launchEditor, capture } from './electronSmoke';
import { projectStrategy, robloxStrategy as strategy } from '../src/editor/roblox';
import { dim2 } from '../src/shared/uiDocument';
import { responsiveEggySource } from '../src/shared/eggyView';
import { studId } from '../src/shared/imageAssets';

await mkdir('test-results', { recursive: true });
const path = await mkdtemp(resolve('test-results/skin-'));
const env: Record<string, string> = { ...process.env, UI_EDITOR_BACKGROUND: '1', UI_EDITOR_USER_DATA: join(path, 'runtime') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.UI_EDITOR_OPEN_WORKSPACE;
const app = await launchEditor(env);
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, path);
  await button('创建工程').click();
  await page.getByLabel('工程类型').selectOption({ label: '蛋仔派对' });
  assert.equal(await page.getByLabel('工程类型').inputValue(), 'eggy');
  await page.getByRole('radio', { name: /多彩棋格风格/ }).click();
  await button('下一步').click();
  await button('文件').waitFor();
  const root = strategy.createNode('ImageLabel');
  root.imageAssetId = studId;
  Object.assign(root.properties, { Size: { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } },
    BackgroundColor3: '#52d638', ScaleType: 'Tile', TileSize: dim2(40, 40) });
  root.children.push(strategy.createNode('UICorner'));
  const original = structuredClone(root);
  const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const before = await windows();
  const eggy = projectStrategy('eggy');
  const sample = eggy.createDocument('SkinBatch');
  const colors = ['green', 'gold', 'red', 'muted', 'title', 'tab', 'reward', 'track'];
  for (let i = 0; i < 30; i++) {
    const node = eggy.createNode('EUIButton');
    node.name = 'Button' + i;
    node.properties.Size = { x: 160 + (i % colors.length) * 12, y: 60 };
    node.skinBinding = { skinId: 'checker-' + colors[i % colors.length], images: [{ imageId: 'normal', key: '正常图片', field: 'NormalImage' }] };
    sample.root.children.push(node);
  }
  const render = async () => {
    const start = performance.now();
    const output = await page.evaluate(doc => window.imageAssets.skinImages(doc), sample);
    if (!output.ok) throw Error(output.error);
    assert.deepEqual(output.value.map(item => item.node), sample.root.children.map(node => node.id));
    return { elapsed: Math.round(performance.now() - start), images: output.value.map(item => item.png) };
  };
  let createdWindows = 0;
  const countWindow = () => { createdWindows++; };
  app.on('window', countWindow);
  const cold = await render();
  assert.equal(new Set(cold.images).size, colors.length);
  const warm = [];
  for (let i = 0; i < (process.env.UIE_BENCH ? 20 : 1); i++) {
    const cached = await render();
    assert.deepEqual(cached.images, cold.images);
    warm.push(cached.elapsed);
  }
  for (const [i, color] of colors.entries()) {
    const png = Buffer.from(cold.images[i].split(',')[1], 'base64');
    assert.equal(png.readUInt32BE(16), 160 + i * 12);
    await writeFile(join(path, color + '.png'), png);
  }
  console.log('Batch ms', cold.elapsed, warm.join(','), path);
  assert.equal(await windows(), before);
  app.off('window', countWindow);
  assert.equal(createdWindows, 1, 'one hidden window for all misses, none for warm hits');
  const large = structuredClone(sample);
  large.root.children = large.root.children.slice(0, 4);
  const sizes = [[1920, 1080], [2172, 724], [1024, 2049], [2048, 2048]];
  large.root.children.forEach((node, i) => { node.properties.Size = { x: sizes[i][0], y: sizes[i][1] }; });
  const preview = await page.evaluate(doc => window.imageAssets.skinImages(doc), large);
  if (!preview.ok) throw Error(preview.error);
  const dimensions = ({ png }: { png: string }) => {
    const bytes = Buffer.from(png.split(',')[1], 'base64');
    return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
  };
  assert.deepEqual(preview.value.map(dimensions), sizes);
  const file = join(path, 'large.png');
  await writeFile(file, Buffer.from(preview.value[2].png.split(',')[1], 'base64'));
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, file);
  const imported = await page.evaluate(() => window.imageAssets.import('project'));
  assert.ok(imported.ok && imported.value);
  const icon = eggy.createNode('EUIImage');
  icon.assetBindings = [{ assetId: imported.value.id, key: '原图', field: 'Image' }];
  large.root.children.push(icon);
  const exported = await page.evaluate(doc => window.imageAssets.skinImages(doc, true), large);
  if (!exported.ok) throw Error(exported.error);
  const rows = large.root.children.map(node => exported.value.find(row => row.node === node.id)!);
  assert.deepEqual(rows.map(dimensions), [[1920, 1080], [2048, 683], [1024, 2048], [2048, 2048], [1024, 2048]]);
  assert.equal(rows[3].png, preview.value[3].png);
  assert.ok(rows[4].png === rows[2].png, '相同原图与皮肤缩放后仍可去重');
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); }, path);
  const edge = await app.evaluate(({ nativeImage }, url) => {
    const img = nativeImage.createFromDataURL(url);
    const pixels = img.toBitmap();
    return [[4, 55], [15, 54], [80, 54], [80, 49]].map(([x, y]) => pixels[(y * img.getSize().width + x) * 4 + 1]);
  }, cold.images[0]);
  const [corner, left, middle, above] = edge;
  assert.ok(corner < 40 && middle > 150 && Math.abs(left - middle) < 30 && Math.abs(above - middle) < 30, JSON.stringify(edge));
  for (const width of [80, 180, 1320]) {
    const result = await page.evaluate(({ root, width }) => window.imageAssets.renderSkin(root, width, 40), { root, width });
    if (!result.ok) throw Error(result.error);
    await writeFile(join(path, width + '.png'), Buffer.from(result.value.split(',')[1], 'base64'));
    const pixels = await app.evaluate(({ nativeImage }, url) => {
      const img = nativeImage.createFromDataURL(url);
      return { ...img.getSize(), data: img.toBitmap().toString('base64') };
    }, result.value);
    assert.equal(pixels.width, width);
    assert.equal(pixels.height, 40);
    const data = Buffer.from(pixels.data, 'base64');
    assert.equal(data[3], 0);
    assert.equal(data[width * 4 - 1], 0);
    const columns = (x: number) => Array.from({ length: 12 }, (_, i) => data.readUInt32LE(((14 + i) * width + x) * 4));
    assert.ok(new Set(Array.from({ length: 40 }, (_, x) => columns(x).join())).size > 1);
    // The rounded clip antialiases the two outside edges.
    for (let x = 41; x < width - 1; x++) assert.deepEqual(columns(x), columns(x - 40));
  }
  assert.deepEqual(root, original);
  assert.equal(await windows(), before);
  console.log('PASS skin tiles, alpha, window cleanup', path);
  const discovery = JSON.parse(await readFile(join(env.UI_EDITOR_USER_DATA, 'ui-editor-automation.json'), 'utf8'));
  async function call(name: string, args = {}) {
    const reply = await fetch('http://127.0.0.1:' + discovery.port + '/call', { method: 'POST',
      headers: { authorization: 'Bearer ' + discovery.token, 'content-type': 'application/json' },
      body: JSON.stringify({ name, arguments: args }) });
    const result = await reply.json();
    assert.ok(result.ok, result.error);
    return result.value;
  }
  async function mutate(name: string, args: object) {
    const { sessionId, revision } = await call('uie.editor.get_state');
    return call(name, { sessionId, revision, ...args });
  }
  createdWindows = 0;
  app.on('window', countWindow);
  await button('图片资产').click();
  await button('程序图片').click();
  await page.locator('.image-asset-entry [data-skin-art]').first().waitFor();
  assert.equal(await page.locator('.image-asset-entry [data-skin-art]').count(), await page.locator('.image-asset-entry').count());
  app.off('window', countWindow);
  assert.equal(createdWindows, 0, 'program images render in the editor');
  assert.equal(await button('导入本地图片').count(), 0);
  await button('UI 资产').click();
  await mutate('uie.document.new', { name: 'SkinTest' });
  await page.getByText('新界面尚未保存', { exact: true }).waitFor();
  const caps = await call('uie.editor.get_capabilities');
  assert.ok(caps.skins.nodes.Frame && !caps.nodes.Frame);
  const deliveryScripts = (await call('uie.editor.get_state', { detail: 'full' })).document.scripts;
  const source = `
local button = ui.nodes.create("EUIButton", {name="ClaimButton", properties={Size=Vector2.new(300,80), ButtonText="领取", TouchEnabled=true}})
local skin = ui.skins.create({name="绿色领取按钮",width=300,height=80})
local images = {}
for n, name in ipairs({"正常图片","按下图片","禁用图片","已领取图片"}) do
    local box = skin.nodes.create("Frame",{properties={Size=UDim2.fromScale(1,1),BackgroundColor3=Color3.fromHex(({"#52D638","#389B25","#999999","#558899"})[n])}})
    skin.nodes.create("UICorner",{parentId=box.id,name="底板圆角",properties={CornerRadius=UDim.new(0,12)}})
    images[n] = {imageId=skin.setSource(name,box.id),key=name,field=({"NormalImage","PressImage","DisableImage"})[n]}
end
ui.skins.bind(button.id,skin.id,images)
ui.assets.bind(button.id,"builtin:roblox:close",{key="额外原图"})
ui.scripts.set("source", [[local CSkinTestView = {}
function CSkinTestView:Ctor(root)
    local b = assert(root:FindFirstChild("ClaimButton"))
    assert(b:GetAttribute("额外原图"))
    local normal = assert(b:GetAttribute("正常图片"), "正常图片")
    local press = assert(b:GetAttribute("按下图片"), "按下图片")
    local disabled = assert(b:GetAttribute("禁用图片"), "禁用图片")
    local claimed = assert(b:GetAttribute("已领取图片"), "已领取图片")
    b.NormalImage, b.PressImage = normal, press
    b.ButtonNormalColor = Color.New(255, 128, 0, 255)
    b.ButtonPressColor = Color.New(0, 255, 255, 255)
    self.Render = function(_, state)
        b.DisableImage = state == "Claimed" and claimed or disabled
        b.Disabled = state ~= "Claimable"
    end
end
return CSkinTestView]])
ui.scripts.set("integration", [[local root, view = ...
view:Ctor(root)
view:Render("Claimed")
view:Render("Locked")
view:Render("Claimable")
local world = game:GetService("World")
local normal = root:FindFirstChild("ClaimButton").NormalImage
world:CreateUnit("EUIImage", {
    Parent = root, Name = "Face", Image = normal, Color = Color.New(0, 255, 128, 255),
    Position = Vector2.New(400, 300), Size = Vector2.New(300, 80)
})
world:CreateUnit("EUIButton", {
    Parent = root, Name = "Locked", NormalImage = normal, Disabled = true,
    ButtonDisableColor = Color.New(255, 0, 255, 255), ButtonText = "",
    Position = Vector2.New(400, 500), Size = Vector2.New(300, 80)
})]])
`;
  const code = (source: string, dryRun = false) => mutate('uie.code.execute', { source, language: 'luau', dryRun });
  const dry = await code(source, true);
  assert.ok(dry.success, dry.error);
  assert.equal((await call('uie.editor.get_state')).nodeCount, 1);
  const created = await code(source);
  assert.ok(created.success, created.error);
  const state = async () => (await call('uie.editor.get_state', { detail: 'full' })).document;
  const btn = (await state()).root.children[0];
  const { skinId, images } = btn.skinBinding;
  await button('图片资产').click();
  await button('程序图片').click();
  const generated = page.locator('.image-asset-entry').filter({ hasText: '绿色领取按钮' });
  await generated.filter({ hasText: '草稿' }).first().waitFor();
  assert.equal(await generated.count(), 4);
  await button('文件').click();
  await button('保存为模板参考').click();
  await page.getByRole('dialog', { name: '保存UI' }).getByRole('button', { name: '保存', exact: true }).click();
  await page.waitForFunction(() => !document.querySelector('fieldset')?.disabled);
  assert.equal((await state()).skinDrafts, undefined);
  await generated.filter({ hasText: '已保存' }).first().waitFor();
  await button('项目图片').click();
  await button('导入本地图片').waitFor();
  await button('UI 资产').click();
  const snapshot = await call('uie.editor.get_state');
  assert.equal(snapshot.dirty, true);
  assert.equal(snapshot.relativePath, null);
  const skinPath = join(path, 'UIEditorWorkspace', 'skins', '绿色领取按钮.json');
  const originalSkin = await readFile(skinPath, 'utf8');
  const shot = await call('uie.skins.preview', { skinId, imageId: images[0].imageId, width: 400, height: 80 });
  assert.equal(Buffer.from(shot.previews[0].png, 'base64').readUInt32BE(16), 400);
  const all = await call('uie.skins.preview', { skinId, width: 400, height: 80 });
  assert.deepEqual(all.previews.map((item: { imageId: string }) => item.imageId), images.map((item: { imageId: string }) => item.imageId));
  assert.equal(all.previews[0].png, shot.previews[0].png);
  assert.equal(new Set(all.previews.map((item: { png: string }) => item.png)).size, 4);
  const edit = await code(`local src=ui.skins.get("${skinId}").getSource("${images[0].imageId}")
    local result=src.nodes.find({className="UICorner",name="底板圆角"})
    assert(result.total==1)
    src.nodes.setProperties(result.nodes[1].id,{CornerRadius=UDim.new(0,20)})`);
  assert.ok(edit.success, edit.error);
  const listedSkins = await call('uie.skins.list', {});
  assert.ok(listedSkins.skins.some((item: { id: string }) => item.id === skinId));
  const existing = join(path, 'UIEditorWorkspace', 'interfaces', 'SkinTest', 'SkinTest.example.luau');
  await mkdir(join(path, 'UIEditorWorkspace', 'interfaces', 'SkinTest'), { recursive: true });
  await writeFile(existing, 'occupied', { flag: 'wx' });
  await assert.rejects(mutate('uie.document.save', { relativePath: 'SkinTest.json' }), /EEXIST|已存在|同名/);
  assert.equal(await readFile(skinPath, 'utf8'), originalSkin);
  assert.equal(await readFile(existing, 'utf8'), 'occupied');
  assert.ok((await state()).skinDrafts.length);
  await unlink(existing);
  await mutate('uie.document.save', { relativePath: 'SkinTest.json' });
  const saved = JSON.parse(await readFile(skinPath, 'utf8'));
  assert.deepEqual(saved.images.map((i: typeof saved.images[number]) => i.root.children[0].properties.CornerRadius.offset), [20, 12, 12, 12]);
  await mutate('uie.document.open', { relativePath: (await call('uie.editor.get_state')).relativePath });
  assert.equal((await state()).skinDrafts, undefined);
  const run = await mutate('uie.runtime.control', { action: 'run' });
  assert.ok(run.result.ok, JSON.stringify(run.result));
  const live = (await call('uie.nodes.get', { id: btn.id, view: 'runtime' })).node;
  assert.match(live.properties.NormalImage, /^data:image\/png/);
  assert.notEqual(live.properties.NormalImage, live.properties.PressImage);
  const hit = page.getByTestId('ui-artboard').locator(`[data-eui-hit="${btn.id}"]`);
  const bounds = (await hit.boundingBox())!;
  const background = () => hit.evaluate(element => element.style.backgroundImage);
  // Sample the skin away from its rounded edge and the button caption.
  async function checkTint(expected: number[], target = hit) {
    const png = await capture(app, page, join(path, 'tint-' + expected.join('-') + '.png'), target);
    const rgb = await app.evaluate(({ nativeImage }, data) => {
      const img = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
      const { width, height } = img.getSize();
      const offset = (Math.floor(height / 2) * width + Math.floor(width / 4)) * 4;
      return [...img.toBitmap().subarray(offset, offset + 3)].reverse();
    }, png.toString('base64'));
    assert.ok(rgb.every((v, i) => Math.abs(v - expected[i]) <= 2), `expected ${expected}, got ${rgb}`);
  }
  await checkTint([82, 107, 0]);
  const board = page.getByTestId('ui-artboard');
  await checkTint([0, 214, 28], board.locator('[data-class-name="EUIImage"] > [data-eui-hit]'));
  await checkTint([82, 0, 56], board.locator('[data-class-name="EUIButton"] > [data-eui-hit]').last());
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  assert.ok((await background()).includes(live.properties.PressImage));
  await checkTint([0, 155, 37]);
  await page.mouse.move(bounds.x - 8, bounds.y - 8);
  assert.ok((await background()).includes(live.properties.NormalImage));
  await page.mouse.up();
  await mutate('uie.runtime.control', { action: 'stop' });
  assert.equal((await state()).root.children[0].properties.NormalImage, '');
  await button('选择节点 ClaimButton').click();
  await hit.locator('[data-skin-art]').waitFor();
  const tint = (await state()).root.children[0].properties.ButtonNormalColor;
  await checkTint([82, 214, 56].map((value, i) => Math.round(value * parseInt(tint.slice(1 + i * 2, 3 + i * 2), 16) / 255)));
  await capture(app, page, join(path, 'eggy-card.png'));
  await page.getByRole('button', { name: /编辑皮肤 ·/ }).click();
  await page.getByRole('img', { name: '皮肤预览' }).waitFor();
  await button('带文案').click();
  await page.locator('.skin-stage [data-eui-hit]').first().waitFor();
  await capture(app, page, join(path, 'skin-editor.png'), page.getByRole('dialog', { name: '工程皮肤' }));
  await button('复制皮肤，仅改此节点').click();
  await button('应用并返回').click();
  await page.getByRole('dialog', { name: '工程皮肤' }).waitFor({ state: 'detached' });
  assert.notEqual((await state()).root.children[0].skinBinding.skinId, skinId);
  await page.keyboard.press('Control+z');
  assert.equal((await state()).root.children[0].skinBinding.skinId, skinId);
  console.log('PASS skin authoring, edit, save, reopen, runtime and copy/undo');
  await button('项目样式').click();
  await button('选择节点 ClaimButton').click();
  await page.getByLabel('样式名称', { exact: true }).fill('领取按钮');
  await button('保存选中控件').click();
  await button('插入样式 领取按钮').locator('[data-skin-art]').first().waitFor();
  await capture(app, page, join(path, 'project-styles.png'), page.locator('.panel.assets'));
  const copy = await mutate('uie.styles.insert', { name: '领取按钮', parentId: (await state()).root.id });
  assert.notEqual(copy.id, btn.id);
  assert.deepEqual((await state()).root.children.at(-1).skinBinding, btn.skinBinding);
  const inserted = page.locator(`.preview-node[data-node-id="${copy.id}"]`).first();
  await inserted.waitFor({ state: 'attached' });
  // Send undo to the editor after the automation mutation has rendered.
  await button('项目样式').press('Control+z');
  await inserted.waitFor({ state: 'detached' });
  assert.equal((await state()).root.children.some((child: { id: string }) => child.id === copy.id), false);
  await button('UI 资产').click();
  await mutate('uie.scripts.set', deliveryScripts);
  await mutate('uie.document.save', {});
  // Replace the main-process transport before opening any delivery controls.
  await app.evaluate(() => {
    const state = globalThis as typeof globalThis & { uploads: number; exports: unknown[]; releasePlan?: () => void; finishRecovery?: () => void };
    const recovery = new Promise<void>(resolve => { state.finishRecovery = resolve; });
    state.uploads = 0; state.exports = [];
    const uris: Record<string, string> = {};
    const prior = crypto.randomUUID();
    let recover = true, disconnect = true, rejected = 0, uploading = true;
    let batch: any;
    globalThis.fetch = async (url, options) => {
      const body = JSON.parse(String(options!.body));
      const { taskId } = body;
      if (String(url).endsWith('/target')) return Response.json({ projectId: 'mock', mapId: 'map', mapName: '模拟地图', pid: disconnect ? 12 : 13, skinAttributes: 1, nativeSkin: 1, overwrite: 1, viewProtocol: 1, prepareCanvas: 1,
        saveVerification: 'reopen', deletion: false, deletionReason: '缺少独占证据' });
      if (String(url).endsWith('/verify-save')) return Response.json({ taskId, state: 'success', phase: 'verified', message: '重开核验通过' });
      if (String(url).endsWith('/plan')) {
        if (body.prepareCanvas !== true) throw Error('缺少 Kit 画布预检请求');
        if (recover) return Response.json({ taskId, state: 'failed', resumeId: prior });
        if (state.exports.length && rejected++ < 2)
          return Response.json({ detail: '模拟预检失败 ' + rejected }, { status: 409 });
        if (rejected === 3) await new Promise<void>(resolve => { state.releasePlan = resolve; });
        batch = body;
        return Response.json({ taskId, state: 'success', planId: 'test', digest: 'test', plan: { changes: [], blocked: {}, protected: {} } });
      }
      if (String(url).endsWith('/resume') && taskId === prior) {
        recover = false;
        return Response.json({ taskId, state: 'running', step: '上传图片 3/9，剩余 6 · 123456' });
      }
      if (String(url).endsWith('/progress')) {
        if (taskId === prior && uploading) {
          uploading = false;
          return Response.json({ taskId, state: 'running', step: '测试 · 创建节点 12/40，剩余 28 · 标题' });
        }
        if (taskId === prior) await recovery;
        if (taskId === prior) return Response.json({ taskId, state: 'success', phase: 'waitingSave', uris,
          results: { other: { attributes: [] } }, plan: { changes: [], blocked: {}, protected: {} } });
        if (body.pid !== 13) throw Error('未使用重开后的 SE 窗口');
        return Response.json({ detail: '没有对应任务或计划已过期，请重新预检' }, { status: 409 });
      }
      if (!String(url).endsWith('/apply') || batch.taskId !== taskId) throw Error('Unexpected action');
      if (disconnect) { disconnect = false; throw Error('offline'); }
      for (const hash of Object.keys(batch.images)) uris[hash] ??= 'custom://' + ++state.uploads;
      const [doc] = batch.documents;
      const changes: unknown[] = [];
      for (const row of doc.attributes) for (const key of Object.keys(row.attributes)) {
        const sha256 = row.attributes[key];
        changes.push({ nodeId: row.nodeId, documentId: doc.documentId, key, sha256, old: '', kind: 'add' });
        row.attributes[key] = uris[sha256];
      }
      state.exports.push(doc);
      const scripts = [{ cls: 'CUIView', sha256: batch.viewBundle.sha256 }, ...batch.viewBundle.pages]
        .map(row => ({ ...row, target: row.sha256, readback: row.sha256 }));
      return Response.json({ taskId, state: 'success', phase: 'waitingSave', scripts, uris, results: { [doc.documentId]: doc },
        message: '已更新，等待保存地图 · 本次执行 22017 ms · 恢复 1 次 · 累计画布调用 29 次 · 最长创建批次 3995 ms',
        warnings: { other: '引用未核实，保留旧图：CollectionUI / [string "MCP_EVAL"]:100: 同名冲突，已保留原画布' },
        uploaded: state.uploads, deleted: [],
        plan: { changes, blocked: {}, protected: {}, stats: { collected: changes.length, unique: state.uploads, reused: 0,
          added: state.uploads, replaced: 0, recyclable: 0, writes: changes.length, unbinds: 0 } } });
    };
  });
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await page.getByText(/真实回收未启用，旧图保留。缺少独占证据/).waitFor();
  await button('核验重开地图').click();
  await page.locator('.eggy-body').getByText('重开核验通过').waitFor();
  assert.equal(await page.getByText(/全部上传/).count(), 0);
  await button('导出 UI 和脚本').click();
  await button('重新核验并继续').click();
  const upload = page.getByRole('progressbar', { name: '上传图片' });
  await upload.waitFor();
  assert.equal(await upload.getAttribute('value'), '3');
  assert.equal(await upload.getAttribute('max'), '9');
  const progress = page.getByRole('progressbar', { name: '创建节点' });
  await progress.waitFor();
  assert.equal(await progress.getAttribute('value'), '12');
  assert.equal(await progress.getAttribute('max'), '40');
  await capture(app, page, join(path, 'progress.png'), page.locator('dialog.eggy-export'));
  await app.evaluate(() => (globalThis as typeof globalThis & { finishRecovery: () => void }).finishRecovery());
  await page.getByText(/当前界面尚未导出/).waitFor();
  assert.equal(await page.getByText('请在蛋仔世界编辑器保存地图。').count(), 0);
  await button('导出 UI 和脚本').click();
  await button('取消等待').click();
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await button('继续查询').click();
  await page.locator('.eggy-body').getByText(/没有对应任务或计划已过期/).waitFor();
  await button('重新检查').click();
  const saveMap = page.getByText('请在蛋仔世界编辑器保存地图。');
  const processing = page.locator('.eggy-body').getByText(/正在处理工程，请稍后重试/);
  await saveMap.or(processing).first().waitFor();
  if (await processing.isVisible()) await button('导出 UI 和脚本').click();
  await saveMap.waitFor();
  const report = page.locator('dialog.eggy-export');
  assert.equal(await report.getByRole('progressbar', { name: '界面写入' }).getAttribute('value'), '1');
  assert.match(await report.innerText(), /CollectionUI.*同名冲突/);
  assert.doesNotMatch(await report.innerText(), /MCP_EVAL|累计画布调用/);
  await capture(app, page, join(path, 'export.png'), report);
  await report.getByText(/图片差异与保留原因/).click();
  await report.getByRole('cell', { name: '新增' }).first().waitFor();
  assert.ok(await report.evaluate(el => el.scrollWidth <= el.clientWidth));
  await report.getByText('技术信息', { exact: true }).click();
  await report.locator('pre').filter({ hasText: 'MCP_EVAL' }).waitFor();
  assert.ok(await button('关闭').evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
  await button('关闭').click();
  const exportedSource = responsiveEggySource(await state());
  await mutate('uie.document.new', { name: 'OtherUI' });
  await button('同步到平台').click();
  await button('检查旧图片').click();
  await page.getByText('未发现旧图片或读取问题').waitFor();
  await button('全选已保存').click();
  await button('开始同步（1）').click();
  await page.locator('.batch-export-error').filter({ hasText: '模拟预检失败 1' }).waitFor();
  await button('重试失败项').click();
  await page.locator('.batch-export-error').filter({ hasText: '模拟预检失败 2' }).waitFor();
  await button('重试失败项').click();
  const deadline = Date.now() + 15000;
  while (!await app.evaluate(() => 'releasePlan' in globalThis)) {
    assert.ok(Date.now() < deadline, '未进入批量预检');
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  await button('停止队列').click();
  await app.evaluate(() => (globalThis as typeof globalThis & { releasePlan: () => void }).releasePlan());
  await button('继续队列').click();
  await page.getByText(/本轮完成 · 1 成功/).waitFor();
  const sent = await app.evaluate(() => {
    const state = globalThis as typeof globalThis & { uploads: number; exports: any[] };
    return { uploads: state.uploads, exports: state.exports };
  });
  assert.equal(sent.uploads, 5);
  assert.equal(sent.exports.length, 2);
  assert.deepEqual(sent.exports[0].attributes, sent.exports[1].attributes);
  assert.equal(sent.exports[0].attributes[0].nodeId, btn.id);
  assert.equal(sent.exports[0].tree.children[0].skinBinding, undefined);
  assert.equal(sent.exports[0].source, exportedSource);
  assert.equal(sent.exports[1].source, exportedSource);
  assert.equal(sent.exports[0].integration, undefined);
  assert.equal(sent.exports[0].tree.children[0].assetBindings, undefined);
  assert.match(sent.exports[0].attributes[0].attributes['额外原图'], /^custom:\/\//);
  assert.equal(Object.keys(sent.exports[0].attributes[0].attributes).length, 5);
  console.log('PASS mock single and batch skin delivery');
} catch (error) {
  console.error((await (await app.firstWindow()).locator('body').innerText()).slice(-1500));
  throw error;
} finally {
  await app.evaluate(({ app }) => app.exit()).catch(() => {});
  await app.close();
}
