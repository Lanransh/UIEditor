import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { callTool } from '../mcp-dist/server.mjs';

await mkdir(resolve('test-results'), { recursive: true });
const root = await mkdtemp(resolve('test-results/eggy-'));
const parent = join(root, '测试地图');
await mkdir(parent);
const env = { ...process.env, UI_EDITOR_BACKGROUND: '1', UI_EDITOR_USER_DATA: join(root, 'runtime') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.UI_EDITOR_OPEN_WORKSPACE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  const button = name => page.getByRole('button', { name, exact: true });
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, parent);
  page.setDefaultTimeout(10000);
  await button('画风库').click();
  await page.getByLabel('画风库工程类型').selectOption('eggy');
  await page.getByRole('button', { name: /多彩棋格风格/ }).click();
  for (const [name, count] of Object.entries({ 小型窗口: 3, 中型窗口: 3, 大型窗口: 3, 关闭按钮: 1, 标题栏: 1, 操作按钮: 6, 进度条: 1 })) {
    await page.getByRole('button', { name: new RegExp('^' + name) }).click();
    const art = page.getByTestId('style-preview-artboard');
    await art.locator('[data-style-skin]').first().waitFor();
    assert.equal(await art.locator('[data-style-skin]').count(), count);
    assert.equal(await art.locator('.preview-image-missing').count(), 0);
    await art.screenshot({ path: join(root, name + '.png') });
  }
  await page.getByRole('button', { name: /小型窗口/ }).click();
  const title = page.getByTestId('style-preview-artboard').getByText('小型窗口');
  await title.waitFor();
  assert.deepEqual(await title.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.paintOrder.split(' ')[0], style.webkitTextStrokeWidth];
  }), ['stroke', '4px']);
  const closeMark = page.getByTestId('style-preview-artboard').getByText('×', { exact: true });
  assert.deepEqual(await closeMark.evaluate(node => {
    const style = getComputedStyle(node);
    return [style.justifyItems, style.alignItems];
  }), ['center', 'center']);
  await page.getByTestId('style-preview-artboard').screenshot({ path: join(root, 'window.png') });
  await button('关闭画风库').click();
  await button('创建工程').click();
  await page.getByLabel('工程类型').selectOption({ label: '蛋仔派对' });
  await page.getByRole('radio', { name: /多彩棋格风格/ }).check();
  await button('下一步').click();
  page.setDefaultTimeout(6000);
  page.on('pageerror', error => console.error(error));
  const menu = async name => { await button('文件').click(); await button(name).click(); };
  const add = async type => {
    const row = button('选择节点 EUIRootNode').locator('..');
    await row.hover();
    await row.getByRole('button', { name: '为 EUIRootNode 添加子节点' }).click();
    await page.getByRole('menuitem', { name: type, exact: true }).click();
  };
  const field = name => page.getByLabel(name, { exact: true });
  await button('文件').waitFor();
  const popup = JSON.parse(await readFile(join(parent, 'UIEditorWorkspace', 'styles', 'templates', '小型窗口', '小型窗口.json'), 'utf8'));
  assert.equal(popup.format, 'eggy-ui');
  await button('模板参考').click();
  await button('UI 资产 小型窗口').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '打开', exact: true }).click();
  const panel = page.getByTestId('ui-artboard');
  await panel.getByText('小型窗口').waitFor();
  await button('运行').click();
  await page.waitForSelector('.runtime-preview-controls button:enabled');
  await panel.getByText('×', { exact: true }).locator('..').locator(':scope > [data-eui-hit]').click();
  await panel.getByText('小型窗口').waitFor({ state: 'hidden' });
  await button('停止').click();
  await button('项目UI').click();
  await menu('新建界面');
  await field('新界面名称').fill('Trial');
  await button('创建').click();
  await add('EUITextLabel');
  await field('TouchEnabled').check();
  await field('TouchDragEnabled').check();
  await field('LocalZOrder').fill('3');
  await field('LocalZOrder').press('Tab');
  await add('EUIImage');
  await field('TouchEnabled').check();
  await field('TouchDragEnabled').check();
  const text = page.locator('.ui-artboard [data-class-name=EUITextLabel]');
  const image = page.locator('.ui-artboard [data-class-name=EUIImage]');
  async function drag() {
    const box = await text.boundingBox();
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 14, y - 10, { steps: 3 });
    await page.mouse.up();
  }
  await drag();
  assert.equal(await field('节点名称').inputValue(), 'EUITextLabel');
  assert.ok(Number(await field('Position.y').inputValue()) > 540);
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelector('[aria-label="Position.y"]').value === '540');
  const resolution = field('蛋仔预览分辨率');
  assert.equal(await resolution.inputValue(), '0');
  await resolution.selectOption({ label: '2282 × 1080 · SE 19:9' });
  assert.equal(await field('Position.x').inputValue(), '1141');
  await field('Position.x').fill('1161');
  await field('Position.x').press('Tab');
  await resolution.selectOption('0');
  assert.equal(await field('Position.x').inputValue(), '980');
  await button('水平居中').focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelector('[aria-label="Position.x"]').value === '960');
  await button('水平居中').click();
  await button('垂直居中').click();
  assert.equal(await field('AnchorXAdaption').inputValue(), '50');
  await resolution.selectOption({ label: '2340 × 1080' });
  assert.equal(await field('Position.x').inputValue(), '1170');
  await menu('保存为项目UI');
  await page.getByText('界面已保存', { exact: true }).waitFor();
  const saved = JSON.parse(await readFile(join(parent, 'UIEditorWorkspace', 'interfaces', 'Trial', 'Trial.json'), 'utf8'));
  assert.deepEqual(saved.canvas, { width: 1920, height: 1080 });
  assert.deepEqual(saved.root.children[0].properties.Position, { x: 960, y: 540 });
  await resolution.selectOption('0');
  await page.getByText('界面已保存', { exact: true }).waitFor();
  assert.equal(JSON.parse(await readFile(join(parent, 'UIEditorWorkspace', 'project.json'), 'utf8')).mode, 'eggy');
  await button('运行').click();
  await page.waitForFunction(() => !document.querySelector('.runtime-preview-controls button')?.disabled && document.querySelector('.runtime-preview-controls'));
  const before = await text.boundingBox(), lower = await image.boundingBox();
  await drag();
  await page.waitForFunction(x => document.querySelector('.ui-artboard [data-class-name=EUITextLabel]').getBoundingClientRect().x > x + 10, before.x);
  assert.deepEqual(await image.boundingBox(), lower);
  await button('停止').click();
  await button('运行').waitFor();
  assert.equal(await field('Position.x').inputValue(), '960');
  assert.equal(await field('Position.y').inputValue(), '540');
  await menu('返回 Hub');
  await writeFile(join(parent, 'UIEditorWorkspace', 'interfaces', 'Trial', 'Trial.view.luau'), await readFile('tests/eggy-probe.lua', 'utf8') + `
    local function put(parent, name, x, y, z)
      return world:CreateUnit("EUILayout", { Parent=parent, Name=name, Position=v(x,y), Size=v(150,120),
        LocalZOrder=z, TouchEnabled=true, SwallowTouchEnabled=true })
    end
    put(root,"first",256,530,30000)
    put(root,"second",256,530,30000)
    put(put(root,"parent",512,530,30000),"child",75,60,0)
    put(put(root,"behind",768,530,30000),"nested",75,60,90000)
    put(root,"front",768,530,30001)
    put(put(root,"negativeParent",1024,530,30000),"negativeChild",75,60,-1)
  `);
  await button('打开 测试地图').click();
  await button('UI 资产 Trial').click({ button: 'right' });
  await page.getByRole('menuitem', { name: '打开', exact: true }).click();
  await text.waitFor();
  assert.equal(await button('同步到平台').count(), 1);
  await field('蛋仔预览分辨率').selectOption({ label: '1280 × 720' });
  await button('运行').click();
  await button('选择节点 Block').waitFor();
  const artboard = await page.locator('.ui-artboard').boundingBox();
  for (const [x, names, y = 360] of [
    [.2, 'Block'], [.4, 'Pass → Lower2'], [.6, 'Lower3'],
    [.2, 'second', 530], [.4, 'child', 530], [.6, 'front', 530], [.8, 'negativeParent', 530],
  ]) {
    await page.mouse.click(artboard.x + artboard.width * x, artboard.y + artboard.height * (1 - y / 720));
    await page.waitForFunction(names => document.querySelector('.script-logs').textContent.includes('触摸 · ' + names + ' ·'), names);
  }
  await button('停止').click();
  await menu('新建界面');
  await field('新界面名称').fill('Bag');
  await button('创建').click();
  await resolution.selectOption({ label: '1280 × 720' });
  await button('交互脚本').click();
  await page.getByRole('textbox', { name: '交互脚本', exact: true }).focus();
  assert.equal(await button('载入背包示例').count(), 0);
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText(await readFile('src/editor/eggyInventory.lua', 'utf8'));
  await button('运行').click();
  await button('选择节点 MineralBag').waitFor();
  const board = page.locator('.ui-artboard > [data-class-name="EUILayout"]');
  const rect = await board.boundingBox();
  const at = (x, y) => [rect.x + x * rect.width / 1200, rect.y + (640 - y) * rect.height / 640];
  const shot = name => board.screenshot({ path: resolve('test-results', 'app-bag' + name + '.png') });
  const log = message => page.waitForFunction(s => document.querySelector('.script-logs').textContent.includes(s), message);
  const move = async (x, y, tx, ty) => {
    await page.mouse.move(...at(x, y));
    await page.mouse.down();
    await page.mouse.move(...at(tx, ty), { steps: 3 });
    await page.mouse.up();
  };
  await shot('');
  await page.mouse.click(...at(121,438));
  await log('持有 8 枚');
  await move(121,438,121,154);
  await log('01 → 09');
  await move(300,438,479,438);
  await log('02 → 03');
  await move(658,438,740,90);
  await page.waitForFunction(() => document.querySelector('.script-logs').textContent.includes('触摸 · Mineral4'));
  await page.waitForFunction(() => document.querySelector('.ui-artboard [data-eui-hit]') && !document.querySelector('.ui-artboard [style*="z-index: 50;"]'));
  await shot('-after');
  await move(965,145,965,490);
  await page.waitForFunction(() => document.querySelector('.ui-artboard [data-eui-scroll]').scrollTop > 230);
  await shot('-scroll');
  const call = async (name, args = {}) => JSON.parse((await callTool(name, args, join(env.UI_EDITOR_USER_DATA, 'ui-editor-automation.json'))).content[0].text);
  const { sessionId, revision } = await call('uie.editor.get_state');
  const list = board.locator('[data-eui-scroll]');
  const id = await list.evaluate(element => element.parentElement.dataset.nodeId);
  const manual = await list.evaluate(element => element.scrollTop);
  const invalid = await call('uie.runtime.scroll', { sessionId, revision, id: await board.getAttribute('data-node-id'), to: { y: 0 } });
  assert.equal(invalid.ok, false);
  assert.match(invalid.error, /EUIListView/);
  const reset = await call('uie.runtime.scroll', { sessionId, revision, id, to: { y: 0 } });
  assert.ok(reset.runtimeSessionId);
  assert.equal(reset.runtimeSessionId, invalid.runtimeSessionId);
  assert.equal(reset.position.y, 0);
  const autoDrag = await call('uie.runtime.drag', { sessionId, revision, id, from: { x: .5, y: .93 }, to: { x: .5, y: .05 } });
  assert.equal(autoDrag.runtimeSessionId, reset.runtimeSessionId);
  assert.equal(autoDrag.position.y, manual);
  // scrollHeight/clientHeight are integers, but Chromium scrollTop can be fractional at non-integer DPI.
  assert.ok(Math.abs(autoDrag.position.y - autoDrag.range.y) < 1);
  assert.equal(await list.evaluate(element => element.scrollTop), manual);
  const delta = await call('uie.runtime.scroll', { sessionId, revision, id, delta: { y: -50 } });
  assert.ok(Math.abs(delta.position.y - (manual - 50)) < 1);
  const diagnostics = await call('uie.debug.get_diagnostics');
  assert.equal(diagnostics.interaction.lists.find(item => item.id === id).position.y, delta.position.y);
  assert.equal(await list.evaluate(element => element.scrollTop), delta.position.y);
  await resolution.selectOption('3');
  await page.waitForFunction(() => document.querySelector('.ui-artboard').style.height === '2254px' && document.querySelector('.ui-artboard [data-class-name=EUIListView]'));
  await shot('-portrait');
  await button('停止').click();
  await menu('保存为项目UI');
  await page.getByText('界面已保存', { exact: true }).waitFor();
  await writeFile(join(parent, 'UIEditorWorkspace', 'interfaces', 'Bag', 'Bag.view.luau'), await readFile('tests/eggy-adapt.lua'));
  // The previous viewport belonged to the stopped session, not the design canvas.
  await resolution.selectOption('3');
  await button('运行').click();
  const hud = page.locator('.ui-artboard');
  for (const [value, width, height] of [['3',1920,2254], ['0',1920,1080], ['7',2282,1080], ['1',2340,1080], ['4',1080,1920]]) {
    if (value !== '3') await resolution.selectOption(value);
    await page.waitForFunction(height => document.querySelector('.ui-artboard').style.height === height + 'px' &&
      document.querySelectorAll('.ui-artboard [data-class-name="EUIImage"]').length === 4, height);
    await page.waitForFunction(width => document.querySelector('.ui-artboard').style.width === width + 'px', width);
    const bounds = await hud.boundingBox();
    const center = await hud.getByText('背包', { exact: true }).boundingBox();
    assert.ok(Math.abs(center.x + center.width/2 - bounds.x - bounds.width/2) < 1);
    assert.ok(Math.abs(center.y + center.height/2 - bounds.y - bounds.height/2) < 1);
    await hud.screenshot({ path: resolve('test-results', `app-adapt-${width}x${height}.png`) });
  }
  await button('停止').click();
} finally {
  // A failed assertion can leave the temporary test document unsaved.
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close();
}
