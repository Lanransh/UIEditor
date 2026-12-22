import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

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
  await button('创建工程').click();
  await page.getByLabel('工程类型').selectOption({ label: '蛋仔派对' });
  assert.equal(await page.getByText('选择模板风格').count(), 0);
  await button('下一步').click();
  const title = page.getByRole('heading', { name: '测试地图 · 蛋仔派对' });
  await title.waitFor();
  assert.equal(JSON.parse(await readFile(join(parent, 'UIEditorWorkspace', 'project.json'), 'utf8')).mode, 'eggy');
  await button('返回 Hub').click();
  await button('打开 测试地图').getByText('蛋仔派对').waitFor();
  await button('打开 测试地图').click();
  await title.waitFor();
  for (const name of ['文件', '运行', '导出']) assert.equal(await button(name).count(), 0);
} finally {
  await app.close();
}
