import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { appendFile, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';

await mkdir('test-results', { recursive: true });
const root = await mkdtemp(resolve('test-results/types-'));
const packaged = process.argv.includes('--packaged');
const runtime = join(root, 'runtime');
const env = { ...process.env, UI_EDITOR_USER_DATA: runtime, UI_EDITOR_BACKGROUND: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.UI_EDITOR_OPEN_WORKSPACE;
const copy = join(root, 'app');
if (packaged) await cp(resolve(process.env.UI_EDITOR_PACKAGE_OUTPUT || '../ToolRuntime', 'UIEditor-win32-x64'), copy, { recursive: true });
const resources = packaged ? join(copy, 'resources') : resolve('.');
const types = join(resources, 'ProjectTypes');
const child = spawn(process.execPath, [join(resources, 'mcp-dist/server.mjs'), '--discovery', join(runtime, 'ui-editor-automation.json')], { windowsHide: true });
child.stderr.pipe(process.stderr);
const lines = createInterface({ input: child.stdout });
let id = 0;
async function call(name, args) {
  const response = once(lines, 'line', { signal: AbortSignal.timeout(10000) });
  child.stdin.write(JSON.stringify({ id: ++id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
  return JSON.parse((await response)[0]).result;
}
async function read(file) {
  const result = await call('uie.docs.read', { files: [file] });
  assert.ok(!result.isError, result.content[0].text);
  return result.structuredContent.documents[0];
}
async function check(mode) {
  const entry = await read('AGENTS.PROJECT.md');
  assert.equal(entry.skills.length, 6);
  assert.ok(entry.skills.some(skill => skill.name === 'ui-cross-platform-migration'));
  assert.match(entry.content, { roblox: /Roblox UI 制作指南/, eggy: /蛋仔 UI 制作指南/, mini: /Mini 工程规范/ }[mode]);
  const common = await read('AGENTS.md');
  assert.match(common.content, /UIEditor 工作区通用规则/);
  assert.equal('skills' in common, false);
  assert.ok(JSON.parse((await call('uie.docs.search', { pattern: 'Roblox UI 制作' })).content[0].text).files.length > 0);
  const guides = JSON.parse((await call('uie.docs.search', { pattern: '蛋仔 UI 制作指南' })).content[0].text).files;
  for (const id of ['roblox', 'eggy', 'mini']) {
    const rules = await read('platforms/' + id + '/AGENTS.PROJECT.md');
    assert.ok(rules.content.includes(id));
  }
  assert.ok(guides.includes('platforms/eggy/Docs/Eggy.md'));
  assert.equal(guides.includes('Docs/Eggy.md'), mode === 'eggy');
  assert.doesNotMatch(entry.content, /eggy-se-ui-dev/);
  const skill = await call('uie.docs.read', { files: ['skills/roblox-ui-authoring/SKILL.md'] });
  assert.equal(!skill.isError, true);
  assert.equal((await call('uie.docs.read', { files: [mode === 'eggy' ? 'Docs/Roblox.md' : 'Docs/Eggy.md'] })).isError, true);
}
let app, page;
async function launch() {
  app = await electron.launch(packaged ? { executablePath: join(copy, 'UIEditor.exe'), args: [], env } : { args: ['.'], env });
  page = await app.firstWindow();
  page.setDefaultTimeout(15000);
  await page.getByRole('heading', { name: '选择工程' }).waitFor();
}
async function pick(path) {
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
    dialog.showMessageBox = async (_window, options) => {
      if (options.title === '平台资料同步') globalThis.syncWarning = options.detail;
      return { response: 0, checkboxChecked: false };
    };
  }, path);
}
const button = name => page.getByRole('button', { name, exact: true });
async function hub() {
  await button('文件').click();
  await button('返回 Hub').click();
  await button('创建工程').waitFor();
}
const workspace = mode => join(root, mode, 'UIEditorWorkspace');
async function open(mode) {
  await pick(workspace(mode));
  await button('打开工程').click();
  await button('文件').waitFor();
  await check(mode);
}
async function snapshot() {
  const dir = join(workspace('roblox'), 'styles');
  const result = {};
  for (const file of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (file.isFile()) result[join(file.parentPath, file.name)] = createHash('sha256').update(await readFile(join(file.parentPath, file.name))).digest('hex');
  }
  assert.ok(Object.keys(result).length > 7);
  return result;
}
try {
  await launch();
  await check('roblox');
  for (const mode of ['roblox', 'eggy', 'mini']) {
    const parent = join(root, mode);
    await mkdir(parent);
    await pick(parent);
    await button('创建工程').click();
    const dialog = page.getByRole('dialog');
    await dialog.locator('select').selectOption(mode);
    {
      const name = '多彩棋格风格';
      await dialog.getByRole('radio', { name: new RegExp(name) }).check();
      const preview = await page.evaluate(([mode, name]) => window.projects.previewStyle(name, mode), [mode, name]);
      assert.ok(preview.ok && preview.value.templates.length);
      if (mode === 'mini') {
        assert.deepEqual(preview.value.templates.map(item => item.path).sort(),
          ['标题栏', '操作按钮', '大型窗口', '关闭按钮', '进度条', '小型窗口', '中型窗口'].map(name => name + '.json').sort());
      }
      assert.ok(preview.value.templates.every(item => item.document.format === (mode === 'eggy' ? 'eggy-ui' : 'roblox-ui')));
    }
    await button('下一步').click();
    await button('文件').waitFor();
    assert.equal(JSON.parse(await readFile(join(workspace(mode), 'project.json'))).mode, mode);
    await check(mode);
    await hub();
    await check('roblox');
  }
  for (const mode of ['roblox', 'eggy', 'roblox', 'mini']) { await open(mode); await hub(); }
  if (packaged) {
    const before = await snapshot();
    await app.close();
    app = null;
    await mkdir(join(types, 'Test'));
    await writeFile(join(types, 'Test/ProjectType.json'), '{"id":"test","name":"测试平台"}');
    await appendFile(join(types, 'Roblox/Docs/Roblox.md'), '\nUpdatedGuide\n');
    await appendFile(join(types, 'Roblox/AGENTS.PROJECT.md'), '\nUpdatedEntry\n');
    await appendFile(join(types, 'Roblox/TemplateStyles/多彩棋格风格/Game-DESIGN.md'), '\nNewStyle\n');
    await writeFile(join(workspace('roblox'), 'AGENTS.md'), 'custom');
    await launch();
    await button('创建工程').click();
    const option = page.locator('option[value="test"]');
    assert.ok(await option.evaluate(item => item.disabled && item.matches(':disabled')), await option.evaluate(item => item.outerHTML));
    assert.match(await option.innerText(), /缺少对应运行时/);
    await button('取消').click();
    await open('roblox');
    assert.match((await read('AGENTS.PROJECT.md')).content, /UpdatedEntry/);
    assert.match((await read('Docs/Roblox.md')).content, /UpdatedGuide/);
    assert.match(await readFile(join(workspace('roblox'), 'Docs/Roblox.md'), 'utf8'), /UpdatedGuide/);
    assert.match(await readFile(join(workspace('roblox'), 'AGENTS.PROJECT.md'), 'utf8'), /UpdatedEntry/);
    assert.equal(await readFile(join(workspace('roblox'), 'AGENTS.md'), 'utf8'), 'custom');
    assert.match(await app.evaluate(() => globalThis.syncWarning), /AGENTS.md.*本地已修改.*styles\/Game-DESIGN\.md/);
    assert.deepEqual(await snapshot(), before);
  }
  console.log('PASS', packaged ? 'packaged + editable resources + reconnect' : 'development', 'platforms, previews, reopen, stdio isolation');
} finally {
  child.stdin.end();
  if (app) await app.close();
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
