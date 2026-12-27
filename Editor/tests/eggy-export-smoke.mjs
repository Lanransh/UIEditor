import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

await mkdir('test-results', { recursive: true });
const root = await mkdtemp(resolve('test-results/eggy-export-'));
const parent = join(root, '地图');
await mkdir(parent);
const env = { ...process.env, UI_EDITOR_BACKGROUND: '1', UI_EDITOR_USER_DATA: join(root, 'runtime') };
delete env.ELECTRON_RUN_AS_NODE;
delete env.UI_EDITOR_OPEN_WORKSPACE;
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(7000);
  page.on('pageerror', console.error);
  const button = name => page.getByRole('button', { name, exact: true });
  const menu = async name => { await button('文件').click(); await button(name).click(); };
  const field = name => page.getByLabel(name, { exact: true });
  const calls = () => app.evaluate(() => globalThis.calls);
  await app.evaluate(({ dialog }, path) => {
    dialog.showMessageBox = async () => ({ response: 1 });
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    globalThis.calls = [];
    globalThis.fetch = async (url, options) => {
      const body = JSON.parse(options.body);
      const action = url.split('/').pop();
      globalThis.calls.push({ action, body });
      if (action === 'target') return Response.json({ projectId: 'kit', mapId: '2', pid: 3, mapName: '测试' });
      const { taskId, sha256 } = body;
      if (action === 'image') {
        globalThis.receipt = { uri: 'custom://test', assetId: '123', sha256, assetType: 'Image', uploadedAt: new Date().toISOString() };
        return Response.json({ taskId, state: 'saveFailed', receipt: globalThis.receipt });
      }
      if (action === 'retry-save') return Response.json({ taskId, state: 'success', receipt: globalThis.receipt });
      if (action === 'export') throw new Error('断连');
      return Response.json({ taskId, state: 'success', scriptPath: 'Generated/CTestView.lua', canvasName: 'TestUI' });
    };
  }, parent);
  await button('创建工程').click();
  await page.getByLabel('工程类型').selectOption({ label: '蛋仔派对' });
  await button('下一步').click();
  await menu('新建界面');
  await field('新界面名称').fill('TestUI');
  await button('创建').click();
  // Exercise the legacy delivery path with a v0 page and a v0 Kit.
  await button('交互脚本').click();
  await page.getByRole('textbox', { name: '交互脚本', exact: true }).focus();
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('local CTestView = {}\nreturn CTestView');
  await button('界面').click();
  await button('图片资产').click();
  await button('项目图片').click();
  const source = join(root, 'Local.png');
  await writeFile(source, await readFile('src/assets/images/Placeholder.png'));
  await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, source);
  await button('导入本地图片').click();
  const card = button('图片资产 Local');
  await card.click();
  assert.equal(await field('资源地址').isEditable(), false);
  assert.deepEqual(await calls(), []);
  await button('上传到蛋仔').click();
  await button('上传图片').click();
  await button('重试保存地址').waitFor();
  const metaPath = join(parent, 'ArtSource', 'UI', 'Local.png.eggy.meta');
  const meta = JSON.parse(await readFile(metaPath, 'utf8'));
  const projectUpload = (await calls()).find(call => call.action === 'image').body;
  assert.equal(projectUpload.path, 'UI/Local.png');
  assert.equal(projectUpload.id, meta.id);
  assert.equal(projectUpload.replace, false);
  assert.equal(projectUpload.data, undefined);
  meta.uploads.push(await app.evaluate(() => globalThis.receipt));
  await writeFile(metaPath, JSON.stringify(meta));
  await button('重试保存地址').click();
  await page.waitForFunction(() => document.querySelector('[aria-label="资源地址"]')?.value === 'custom://test');
  await card.click({ button: 'right' });
  await page.getByRole('menuitem', { name: '插入图片节点' }).click();
  await page.locator('.ui-artboard [data-class-name=EUIImage]').waitFor();
  await menu('保存为项目UI');
  await page.getByText('界面已保存', { exact: true }).waitFor();
  await field('节点名称').fill('Edited');
  await field('节点名称').press('Tab');
  await page.getByRole('button', { name: '解除原图绑定' }).waitFor();
  await button('导出到蛋仔').click();
  await page.getByText(/需要 Kit 支持节点 Attribute/).waitFor();
  assert.equal(await button('导出 UI 和脚本').isEnabled(), false);
  await button('关闭').click();
  assert.equal((await calls()).filter(call => call.action === 'export').length, 0);
  await button('项目图片').click();
  await card.click();
  await field('图片资产名称').press('Home');
  await field('图片资产名称').press('Delete');
  assert.equal(await field('图片资产名称').inputValue(), 'ocal');
  await field('图片资产名称').fill('Local');
  await card.waitFor();
  await card.press('Delete');
  await page.waitForFunction(() => !document.querySelector('.image-asset-list > button').disabled);
  await card.waitFor();
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async (_window, options) => {
      globalThis.deleteOptions = options;
      return { response: 0 };
    };
  });
  await card.press('Delete');
  await card.waitFor({ state: 'detached' });
  const confirmation = await app.evaluate(() => globalThis.deleteOptions);
  assert.equal(confirmation.defaultId, 1);
  assert.match(confirmation.detail, /\.eggy\.meta/);
  await page.keyboard.press('Delete');
  assert.equal(await page.locator('.ui-artboard [data-class-name=EUIImage]').count(), 1);
  await app.evaluate(() => {
    const previous = globalThis.fetch;
    globalThis.fetch = async (url, options) => url.endsWith('/target')
      ? Response.json({ projectId: 'kit', mapId: '2', pid: 3, mapName: '测试', skinAttributes: 1, nativeSkin: 1, overwrite: 1 })
      : previous(url, options);
  });
  await button('导出到蛋仔').click();
  await page.getByText(/Edited.*缺少原图/).waitFor();
  assert.equal(await button('导出 UI 和脚本').isEnabled(), false);
  await button('关闭').click();
  console.log('Eggy export smoke passed');
} catch (error) {
  console.error((await (await app.firstWindow()).locator('body').innerText()).slice(-900));
  throw error;
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close();
}
