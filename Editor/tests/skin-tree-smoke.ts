import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createProject } from '../electron/projects';
import { readDocument, writeDocument } from '../electron/documents';
import { saveSkins } from '../electron/skins';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';

await mkdir('test-results', { recursive: true });
const output = await mkdtemp(resolve('test-results/skin-trees-'));
console.log(output);
for (const mode of ['mini', 'eggy'] as const) {
  const parent = join(output, mode);
  await mkdir(parent);
  const { project } = await createProject(parent, undefined, undefined, mode);
  const strategy = projectStrategy(mode);
  const document = strategy.createDocument('Rewards');
  document.root.name = 'Rewards';
  const mini = mode === 'mini';
  function add(owner: typeof document.root, name: string, a: string, b: string) {
    const node = strategy.createNode(mini ? a : b);
    node.name = name;
    owner.children.push(node);
    return node;
  }
  const panel = add(document.root, 'PopupPanelImg', 'Frame', 'EUILayout');
  const icon = add(panel, 'RewardIconImg', 'ImageLabel', 'EUIImage');
  add(panel, 'RewardAmountTxt', 'TextLabel', 'EUITextLabel');
  add(panel, 'RewardList', 'ScrollingFrame', 'EUIListView');
  let item = panel;
  for (let i = 0; i < 6; ++i) item = add(item, 'Item', 'Frame', 'EUILayout');
  const button = add(item, '领取奖励按钮超长名称', 'ImageButton', 'EUIButton');
  button.skinBinding = { skinId: 'lime', images: [{ key: 'base', imageId: 'normal', ...(!mini && { field: 'NormalImage' }) }] };
  const root = robloxStrategy.createNode('Frame');
  root.properties.Size = { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } };
  root.properties.BackgroundColor3 = '#52d638';
  document.skinDrafts = [{ base: null, skin: { id: 'lime', format: 'ui-skin', version: 1, name: '绿色奖励',
    size: { width: 200, height: 80 }, images: [{ id: 'normal', name: '正常图片', root }] } }];
  const file = join(project.path, 'interfaces', 'Rewards', 'Rewards.json');
  await writeDocument(file, await saveSkins(project.path, document, []), undefined, mode);
  const env: Record<string, string> = { ...process.env, UI_EDITOR_USER_DATA: join(parent, 'runtime'),
    UI_EDITOR_BACKGROUND: '1', UI_EDITOR_OPEN_WORKSPACE: project.path };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await electron.launch({ args: ['.'], env });
  try {
    const page = await app.firstWindow();
    page.setDefaultTimeout(15000);
    const select = (name: string) => page.getByRole('button', { name: '选择节点 ' + name, exact: true });
    await app.evaluate(({ dialog }, path) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] }); }, file);
    await page.getByRole('button', { name: '文件', exact: true }).click();
    await page.getByRole('button', { name: '打开界面', exact: true }).click();
    await select(icon.name).click();
    await page.locator('.property-field').filter({ hasText: '普通图片' }).locator('select').selectOption('icon');
    await page.locator('.semantic-tree small').waitFor();
    await select(icon.name).click();
    await page.keyboard.press('Control+z');
    await page.locator('.semantic-tree small').waitFor({ state: 'detached' });
    await page.keyboard.press('Control+y');
    await page.keyboard.press('Control+s');
    await page.getByText('界面已保存', { exact: true }).waitFor();
    assert.equal((await readDocument(file, mode)).root.children[0].children[0].editorRole, 'icon');
    await select(button.name).click();
    const tree = page.locator('aside[aria-label="节点树"]');
    for (const width of [220, 300, 420]) for (const zoom of [1, 1.25]) {
      await page.locator('main.workspace').evaluate((el, { width, zoom }) => {
        el.style.setProperty('--tree-width', width + 'px');
        el.style.zoom = String(zoom);
      }, { width, zoom });
      await select(icon.name).hover();
      const badge = tree.locator('.skin-badge');
      assert.match(await badge.getAttribute('aria-label') ?? '', /图片按钮.*绿色奖励/);
      assert.ok(await badge.evaluate(el => el.getBoundingClientRect().right <= el.closest('aside')!.getBoundingClientRect().right));
      assert.equal(await tree.locator('.node-row.selected').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 229, 202)');
      await tree.screenshot({ path: join(output, mode + '-' + width + '-' + zoom + '.png') });
    }
    await page.getByLabel('筛选皮肤').selectOption('bound');
    assert.equal(await select(icon.name).count(), 0);
    await select(button.name).waitFor();
    console.log('PASS', mode);
  } finally { await app.close(); }
}
