import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { createProject, RecentProjects } from '../electron/projects';
import { writeDocument } from '../electron/documents';
import { robloxStrategy } from '../src/editor/roblox';
import { ImageAssetStore } from '../electron/image-assets';
import { rewardExample } from '../src/editor/scriptExample';
import { checkEggyExport } from './eggy-mcp-export';

await mkdir(resolve('test-results'), { recursive: true });
const root = await mkdtemp(resolve('test-results/mcp-smoke-'));
const runtime = join(root, 'runtime'), discovery = join(runtime, 'ui-editor-automation.json');
const packaged = process.argv.includes('--packaged');
const packagedExecutable = process.env.UI_EDITOR_PACKAGED_EXECUTABLE || resolve('../ToolRuntime/UIEditor-win32-x64/UIEditor.exe');
const serverPath = packaged ? resolve(packagedExecutable, '../resources/mcp-dist/server.mjs') : resolve('mcp-dist/server.mjs');
const mcp = spawn(process.execPath, [serverPath, '--stdio', '--discovery', discovery], { windowsHide: true, stdio: 'pipe' });
let id = 0;
const pending = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
const lines = createInterface({ input: mcp.stdout });
lines.on('line', line => { const message = JSON.parse(line); const item = pending.get(message.id); if (!item) return; clearTimeout(item.timer); pending.delete(message.id); if (message.error) item.reject(new Error(JSON.stringify(message.error))); else item.resolve(message.result); });
function rpc(method: string, params: unknown = {}) {
  return new Promise<any>((resolve, reject) => { const requestId = ++id; const timer = setTimeout(() => { pending.delete(requestId); reject(new Error(`MCP timeout: ${method}`)); }, 20000); pending.set(requestId, { resolve, reject, timer }); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params }) + '\n'); });
}
async function raw(name: string, args: object = {}) { return rpc('tools/call', { name, arguments: args }); }
async function call(name: string, args: object = {}) {
  const result = await raw(name, args); assert.ok(!result.isError, result.content?.[0]?.text);
  return JSON.parse(result.content[0].text);
}
async function state(detail = 'summary') { return call('uie.editor.get_state', { detail }); }
async function mutate(name: string, args: object = {}) { const s = await state(); return call(name, { sessionId: s.sessionId, revision: s.revision, ...args }); }
const quote = (source: string) => `[==[${source}]==]`;
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
try {
  assert.equal((await rpc('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '1' } })).serverInfo.name, 'ui-editor');
  const listed = (await rpc('tools/list')).tools;
  assert.deepEqual(listed.map((t:any)=>t.name),['uie.execute','uie.docs.read','uie.docs.search']);
  assert.equal((await raw('uie.execute',{source:''})).isError,true);
  assert.equal((await raw('uie.execute',{source:'return 1',extra:true})).isError,true);
  assert.equal((await raw('uie.history.undo')).isError, true);
  assert.equal((await raw('uie.editor.get_state')).isError, true);
  const parent = join(root, 'project'); await mkdir(parent);
  const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), UI_EDITOR_USER_DATA: runtime, UI_EDITOR_BACKGROUND: '1', CODEX_HOME: join(root, 'codex') }; delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch(packaged ? { executablePath: packagedExecutable, env } : { args: ['.'], env });
  const page = await app.firstWindow(); page.setDefaultTimeout(15000);
  await app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window.isVisible() || window.isFocused() || window.isFocusable()) throw new Error('MCP test window is not running in the background.');
    window.on('show', () => { throw new Error('MCP test window must remain hidden.'); });
    window.on('focus', () => { throw new Error('MCP test window must not take focus.'); });
  });
  async function uiHistory(action: 'undo' | 'redo') {
    await page.locator('.canvas-viewport').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press(action === 'undo' ? 'Control+z' : 'Control+y');
  }
  if (packaged) {
    const attemptedPackage = spawnSync(process.execPath, ['scripts/package.mjs'], { env: { ...process.env, UI_EDITOR_PACKAGE_OUTPUT: resolve(packagedExecutable, '../..') }, encoding: 'utf8', windowsHide: true, timeout: 15000 });
    assert.equal(attemptedPackage.status, 1); assert.match(attemptedPackage.stderr, /目标 UIEditor 正在运行/);
  }
  if (packaged) await page.context().setOffline(true);
  const pageErrors: string[] = []; page.on('pageerror', error => pageErrors.push(error.message));
  await page.getByRole('heading', { name: '选择工程', exact: true }).waitFor();
  assert.equal((await state()).workspacePath, null);
  assert.equal(await page.getByRole('button', { name: '打开 AI 工作区', exact: true }).count(), 0);
  assert.equal(await page.getByRole('button', { name: '配置 Codex MCP', exact: true }).count(), 0);
  const settings = page.getByRole('button', { name: '设置', exact: true });
  const settingsBounds = await settings.boundingBox(), titleBounds = await page.locator('#hub-title').boundingBox();
  assert.ok(settingsBounds && titleBounds && settingsBounds.x > titleBounds.x + titleBounds.width && settingsBounds.y < titleBounds.y);
  // Hidden packaged windows can stop producing frames for Playwright screenshots.
  const hub = await app.evaluate(async ({ BrowserWindow }) => {
    const image = await BrowserWindow.getAllWindows()[0].webContents.capturePage(undefined, { stayHidden: true });
    if (image.isEmpty()) throw Error('Empty Hub screenshot');
    return image.toPNG().toString('base64');
  });
  await writeFile(join(root, 'hub.png'), Buffer.from(hub, 'base64'));
  await settings.click();
  await page.getByRole('region', { name: 'Codex MCP', exact: true }).getByRole('button', { name: '启用 MCP', exact: true }).click();
  await page.getByRole('region', { name: 'Codex MCP', exact: true }).getByRole('button', { name: '禁用 MCP', exact: true }).waitFor();
  assert.match(await readFile(join(root, 'codex/config.toml'), 'utf8'), /mcp_servers.ui-editor/);
  await page.getByRole('region', { name: 'Codex MCP', exact: true }).getByRole('button', { name: '禁用 MCP', exact: true }).click();
  await page.getByRole('region', { name: 'Codex MCP', exact: true }).getByRole('button', { name: '启用 MCP', exact: true }).waitFor();
  await page.getByRole('button', { name: '关闭', exact: true }).click();
  await app.evaluate(({ dialog }, parent) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [parent] }); dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }); }, parent);
  await page.getByRole('button', { name: '创建工程', exact: true }).click();
  await page.getByRole('dialog', { name: '创建工程', exact: true }).getByRole('button', { name: '下一步', exact: true }).click();
  await page.getByRole('button', { name: '运行', exact: true }).waitFor();
  const capability = await call('uie.editor.get_capabilities'); assert.equal(capability.authoring.language, 'luau'); assert.ok(capability.nodes.TextButton);
  const summary = await call('uie.editor.get_capabilities', { detail: 'summary' });
  assert.ok(summary.nodeTypes.includes('TextButton')); assert.equal(summary.nodes, undefined);
  assert.ok(JSON.stringify(summary).length < JSON.stringify(capability).length * 0.25);
  const selected = await call('uie.editor.get_capabilities', { className: 'TextButton' });
  assert.deepEqual(selected.nodes, { TextButton: capability.nodes.TextButton });
  assert.equal((await raw('uie.editor.get_capabilities', { className: 'Missing' })).isError, true);
  const initial = await state('full');
  assert.equal(initial.document, null);
  assert.equal((await raw('uie.document.export')).isError, true);
  assert.equal((await state()).nodeCount, 0);
  // Read saved references while the current editor has no document.
  const projectPath = join(parent, 'UIEditorWorkspace');
  const reference = robloxStrategy.createDocument('Reference');
  const panel = robloxStrategy.createNode('Frame'); panel.name = 'ReferenceImg';
  panel.properties.Position = { x: { scale: 0, offset: 160 }, y: { scale: 0, offset: 100 } };
  panel.properties.Size = { x: { scale: 0, offset: 960 }, y: { scale: 0, offset: 520 } };
  panel.properties.BackgroundColor3 = '#12ab34';
  reference.root.children.push(panel);
  reference.scripts.source = 'error("Saved screenshot must not execute scripts")';
  const referencePath = join(projectPath, 'styles', 'templates', '奖励', 'Reference.json');
  await writeDocument(referencePath, reference);
  const targets = await call('uie.document.list', { library: 'templates' });
  assert.equal(targets.interfaces[0].documentId, reference.id);
  assert.equal(targets.projectId, initial.projectId);
  assert.equal(targets.sessionId, initial.sessionId); assert.equal(targets.revision, initial.revision);
  const target = { library: 'templates', documentId: reference.id };
  const tree = await call('uie.nodes.get', { target, format: 'tree', depth: 2 });
  assert.match(tree.tree, /ReferenceImg/); assert.equal(tree.truncated, false);
  assert.equal((await call('uie.nodes.find', { target, name: 'ReferenceImg' })).nodes[0].id, panel.id);
  assert.equal((await call('uie.nodes.get', { target, id: panel.id })).node.properties.BackgroundColor3, '#12ab34');
  const compactSaved = await call('uie.nodes.get', { target, id: panel.id, compact: true });
  assert.equal(compactSaved.node.path, undefined); assert.equal(compactSaved.node.properties.BackgroundColor3, '#12ab34');
  assert.deepEqual((await call('uie.nodes.find', { target, name: 'ReferenceImg', compact: true })).nodes, [{ id: panel.id, name: panel.name, className: panel.className }]);
  assert.equal((await call('uie.scripts.get', { target, kind: 'source' })).scripts.source, reference.scripts.source);
  assert.equal((await raw('uie.nodes.get', { target, view: 'runtime' })).isError, true);
  const preview = await raw('uie.debug.screenshot', { target, imageFormat: 'png' });
  assert.ok(!preview.isError, preview.content?.[0]?.text);
  assert.equal(preview.content[0].type, 'image');
  const previewMeta = JSON.parse(preview.content[1].text);
  assert.equal(previewMeta.width, 1280); assert.equal(previewMeta.height, 720);
  assert.equal(previewMeta.target.projectId, initial.projectId);
  await writeFile(join(root, 'template-preview.png'), Buffer.from(preview.content[0].data, 'base64'));
  const screenshotPixel = await app.evaluate(({ nativeImage }, png) => {
    const bitmap = nativeImage.createFromBuffer(Buffer.from(png, 'base64')).getBitmap() as unknown as Buffer;
    const offset = (200 * 1280 + 200) * 4;
    return [...bitmap.subarray(offset, offset + 4)];
  }, preview.content[0].data);
  assert.deepEqual(screenshotPixel, [0x34, 0xab, 0x12, 0xff]);
  assert.deepEqual(await state('full'), initial);
  assert.equal((await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)), 1);
  const otherParent = join(root, 'other-project'); await mkdir(otherParent);
  const other = (await createProject(otherParent)).project;
  await new RecentProjects(runtime).record(other.path);
  const otherReference = { ...reference, id: crypto.randomUUID(), name: 'OtherReference' };
  await writeDocument(join(other.path, 'interfaces', 'Other.json'), otherReference);
  const images = new ImageAssetStore(runtime, other.path);
  const otherImage = await images.import('project', { name: 'other.png', dataUrl: `data:image/png;base64,${(await readFile(resolve('src/assets/images/Placeholder.png'))).toString('base64')}` });
  assert.equal((await call('uie.project.list')).projects.length, 2);
  assert.equal((await call('uie.document.list', { projectId: other.manifest.id })).interfaces[0].documentId, otherReference.id);
  assert.equal((await call('uie.nodes.get', { target: { projectId: other.manifest.id, documentId: otherReference.id } })).node.id, reference.root.id);
  assert.equal((await call('uie.assets.search', { projectId: other.manifest.id, library: 'project' })).assets[0].id, otherImage.id);
  assert.equal((await raw('uie.assets.get', { projectId: other.manifest.id, id: otherImage.id })).content[0].type, 'image');
  await writeDocument(join(runtime, 'ui-assets', 'Reference.json'), reference);
  assert.equal((await call('uie.document.list', { library: 'permanent' })).interfaces[0].documentId, reference.id);
  assert.equal((await call('uie.nodes.get', { target: { library: 'permanent', documentId: reference.id }, format: 'tree' })).target.projectId, undefined);
  assert.deepEqual(await state('full'), initial);
  assert.deepEqual((await call('uie.styles.list')).styles, []);
  await mutate('uie.document.new', { name: 'Controls' });
  await mutate('uie.code.execute', { language: 'luau', source: 'ui.nodes.create("TextButton", {name="CloseButton"})' });
  const closeId = (await call('uie.nodes.find', { name: 'CloseButton' })).nodes[0].id;
  await mutate('uie.styles.save', { name: '关闭按钮', id: closeId });
  await mutate('uie.document.new', { name: 'Shop', discardChanges: true });
  const parentId = (await state('full')).document.root.id;
  const inserted = await mutate('uie.styles.insert', { name: '关闭按钮', parentId });
  assert.notEqual(inserted.id, closeId);
  assert.equal((await call('uie.nodes.get', { id: inserted.id })).node.name, 'CloseButton');
  await uiHistory('undo');
  assert.equal((await state()).nodeCount, 1);
  await page.getByRole('button', { name: '项目样式', exact: true }).click();
  await page.getByRole('button', { name: '插入样式 关闭按钮' }).click();
  await page.getByLabel('样式名称', { exact: true }).fill('面板副本');
  await page.getByRole('button', { name: '保存选中控件' }).click();
  await page.getByRole('button', { name: '插入样式 面板副本' }).waitFor();
  assert.deepEqual((await call('uie.styles.list')).styles.map((s: any) => s.name), ['关闭按钮', '面板副本']);
  await page.getByRole('button', { name: 'UI 资产', exact: true }).click();
  await mutate('uie.document.new', { name: 'OnlineReward', discardChanges: true });
  const blank = await state('full');
  const fixture = rewardExample();
  const build = `
ui.nodes.rename(ui.root.id, ${quote(fixture.root.name)})
for i, spec in ipairs({{"TextLabel","RewardTitle"},{"TextLabel","StatusText"},{"TextButton","ClaimButton"}}) do
    ui.nodes.create(spec[1], {name=spec[2], properties={Position=UDim2.fromOffset(440,80+i*100), Size=UDim2.fromOffset(400,70)}})
end
ui.scripts.set("source", ${quote(fixture.scripts.source)})
ui.scripts.set("integration", ${quote(fixture.scripts.integration)})
print("Created reward UI")`;
  const dry = await mutate('uie.code.execute', { language: 'luau', source: build, dryRun: true }); assert.equal(dry.success, true); assert.equal(dry.applied, false); assert.equal(dry.wouldChange, true);
  assert.deepEqual((await state('full')).document, blank.document);
  await mutate('uie.code.execute', { language: 'luau', source: build, label: '制作奖励界面' });
  let created = await state('full'); assert.equal(created.document.root.children.length, 3);
  // Replace only the isolated app's Toolkit IPC handlers: never deliver to a real Studio.
  await app.evaluate(({ ipcMain }) => {
    const qa = { targets: [{ id: 'export-target', name: 'Test game', placeId: '123' }], discoverError: '', submitError: '', delayMs: 0, discoveries: 0, submissions: [] as any[] };
    (globalThis as any).exportQA = qa;
    ipcMain.removeHandler('toolkit:discover'); ipcMain.removeHandler('toolkit:submit');
    ipcMain.handle('toolkit:discover', async () => {
      ++qa.discoveries;
      return qa.discoverError ? { ok: false, error: qa.discoverError } : { ok: true, value: qa.targets };
    });
    ipcMain.handle('toolkit:submit', async (_event, value) => {
      qa.submissions.push(value);
      if (qa.delayMs) await new Promise(resolve => setTimeout(resolve, qa.delayMs));
      return qa.submitError ? { ok: false, error: qa.submitError } : { ok: true, value: {
        id: 'a'.repeat(32), deliveryId: 'delivery', name: 'Reward', status: 'awaiting_studio', message: '等待 Studio 回执', scriptPath: 'Generated/CRewardView.luau', sourceClass: 'CRewardView',
      } };
    });
  });
  for (const scenario of [
    { targets: [], discoverError: '', message: /PlaceId/ },
    { targets: [{ id: 'one' }, { id: 'two' }], discoverError: '', message: /多个游戏工程/ },
    { targets: [], discoverError: 'Toolkit offline', message: /Toolkit offline/ },
  ]) {
    await app.evaluate((_electron, scenario) => Object.assign((globalThis as any).exportQA, scenario), { targets: scenario.targets, discoverError: scenario.discoverError });
    const result = await raw('uie.document.export');
    assert.equal(result.isError, true); assert.match(result.content[0].text, scenario.message);
    assert.deepEqual(await state('full'), created);
  }
  await app.evaluate(() => Object.assign((globalThis as any).exportQA, { targets: [{ id: 'export-target', name: 'Test game', placeId: '123' }], discoverError: '' }));
  await mutate('uie.code.execute', { language: 'luau', source: 'local n=ui.nodes.create("ImageLabel", {name="MissingImage"});ui.assets.apply(n.id,"builtin:roblox:placeholder")' });
  const missingExport = await raw('uie.document.export');
  assert.equal(missingExport.isError, true); assert.match(missingExport.content[0].text, /MissingImage/);
  assert.equal(await app.evaluate(() => (globalThis as any).exportQA.submissions.length), 0);
  assert.equal(await app.evaluate(() => (globalThis as any).exportQA.discoveries), 3);
  await uiHistory('undo');
  assert.deepEqual((await state('full')).document, created.document);
  await app.evaluate(() => { (globalThis as any).exportQA.submitError = 'Toolkit rejected export'; });
  const failedExport = await raw('uie.document.export');
  assert.equal(failedExport.isError, true); assert.match(failedExport.content[0].text, /Toolkit rejected export/);
  const beforeExport = await state('full');
  // Exceed both the former 12-second renderer and 15-second MCP timeouts.
  await app.evaluate(() => Object.assign((globalThis as any).exportQA, { submitError: '', delayMs: 16000 }));
  const exported = await call('uie.document.export');
  assert.equal(exported.target.id, 'export-target'); assert.equal(exported.task.status, 'awaiting_studio');
  assert.equal(exported.task.id, 'a'.repeat(32));
  const submissions = await app.evaluate(() => (globalThis as any).exportQA.submissions);
  assert.equal(submissions.length, 2);
  assert.equal(submissions[1].targetId, 'export-target'); assert.deepEqual(submissions[1].document, created.document);
  assert.deepEqual(await state('full'), beforeExport);
  assert.equal(await page.getByRole('dialog', { name: '导出到 Roblox' }).count(), 0);
  created = await state('full');

  await call('uie.nodes.get', { target, format: 'tree' });
  await call('uie.scripts.get', { target });
  assert.deepEqual(await state('full'), created);
  const stale = await raw('uie.scripts.set', { sessionId: blank.sessionId, revision: blank.revision, source: fixture.scripts.source }); assert.equal(stale.isError, true);
  await uiHistory('undo'); assert.deepEqual((await state('full')).document, blank.document);
  await uiHistory('redo'); assert.deepEqual((await state('full')).document, created.document);
  assert.deepEqual((await call('uie.scripts.get')).scripts, fixture.scripts);
  await mutate('uie.scripts.set', { source: fixture.scripts.source + '\n-- MCP edit' });
  assert.equal((await call('uie.scripts.get', { kind: 'source' })).scripts.source, fixture.scripts.source + '\n-- MCP edit');
  assert.equal((await call('uie.scripts.get', { kind: 'integration' })).scripts.integration, fixture.scripts.integration);
  await uiHistory('undo'); assert.deepEqual((await call('uie.scripts.get')).scripts, fixture.scripts);
  await uiHistory('redo'); assert.match((await call('uie.scripts.get')).scripts.source, /MCP edit/);
  await uiHistory('undo');
  await mutate('uie.scripts.set', { source: fixture.scripts.source + '\n-- combined', integration: fixture.scripts.integration + '\n-- combined' });
  assert.match((await call('uie.scripts.get')).scripts.integration, /combined/);
  await uiHistory('undo'); assert.deepEqual((await call('uie.scripts.get')).scripts, fixture.scripts);
  const beforeEmpty = await state();
  assert.equal((await raw('uie.scripts.set', { sessionId: beforeEmpty.sessionId, revision: beforeEmpty.revision })).isError, true);
  assert.equal((await raw('uie.scripts.set', { sessionId: beforeEmpty.sessionId, revision: beforeEmpty.revision, source: 'x'.repeat(262145) })).isError, true);
  assert.deepEqual((await state('full')).document, created.document);
  const beforeNoOp = await state();
  const noOp = await mutate('uie.code.execute', { language: 'luau', source: 'print("no change")' }); assert.equal(noOp.changed, false); assert.equal(noOp.revision, beforeNoOp.revision);
  const failed = await mutate('uie.code.execute', { language: 'luau', source: 'print("before error"); ui.nodes.create("Missing")' }); assert.equal(failed.success, false); assert.equal(failed.logs.length, 1);
  assert.deepEqual((await state('full')).document, created.document);
  const button = (await call('uie.nodes.find', { name: 'ClaimButton', className: 'TextButton' })).nodes[0];
  assert.ok(button.id); assert.equal((await call('uie.nodes.get', { id: button.id })).node.name, 'ClaimButton');
  const firstSave = await mutate('uie.document.save', { relativePath: 'reward.json' });
  const repeatedSave = await mutate('uie.document.save', { relativePath: 'reward/reward.json' });
  assert.equal(repeatedSave.revision, firstSave.revision);
  assert.equal((await state()).dirty, false);
  assert.equal(await page.evaluate(() => Object.keys(localStorage).some(key => key.startsWith('uie.draft.v1:'))), false);
  await uiHistory('undo'); assert.equal((await state()).dirty, true);
  await uiHistory('redo'); assert.equal((await state()).dirty, false);
  // Interleave a real UI edit with MCP history.
  await page.getByLabel('界面名称', { exact: true }).fill('Renamed');
  await page.getByLabel('界面名称', { exact: true }).press('Enter');
  assert.equal((await state('full')).document.name, 'Renamed');
  await uiHistory('undo'); assert.equal((await state('full')).document.name, 'OnlineReward');
  await uiHistory('redo'); assert.equal((await state('full')).document.name, 'Renamed');
  await uiHistory('undo');
  const batch = await mutate('uie.runtime.batch', { steps: [
    { action: 'run' },
    { action: 'assert', id: button.id, properties: { Text: 'Ready' }, disabled: false },
    { action: 'click', id: button.id, dispatched: true, reason: null },
    { action: 'assert', id: button.id, properties: { Text: 'Claimed' }, disabled: true },
    { action: 'click', id: button.id, dispatched: false, reason: 'disabled' },
    { action: 'reset' },
    { action: 'assert', id: button.id, properties: { Text: 'Ready' }, disabled: false },
    { action: 'stop' },
  ] });
  assert.equal(batch.success, true, JSON.stringify(batch));
  assert.equal(batch.results.length, 8); assert.equal(batch.skipped, 0); assert.equal(batch.state, 'edit');
  assert.deepEqual((await state('full')).document, created.document);
  const batchFailure = await mutate('uie.runtime.batch', { compact: true, steps: [
    { action: 'run' }, { action: 'assert', id: button.id, properties: { Text: 'Wrong' } }, { action: 'stop' },
  ] });
  assert.equal(batchFailure.success, false); assert.equal(batchFailure.skipped, 1);
  assert.match(batchFailure.results[1].error, /Text/); assert.equal(batchFailure.state, 'runtime');
  await mutate('uie.runtime.control', { action: 'stop' });
  await mutate('uie.scripts.set', { source: fixture.scripts.source.replace('self:EmitUIAction("ClaimReward"', 'root.Enabled = false\n        self:EmitUIAction("ClaimReward"') });
  const hiddenBatch = await mutate('uie.runtime.batch', { compact: true, steps: [
    { action: 'run' }, { action: 'click', id: button.id, dispatched: true },
    { action: 'assert', id: created.document.root.id, properties: { Enabled: false } },
    { action: 'click', id: button.id, dispatched: false, reason: 'hidden' }, { action: 'stop' },
  ] });
  assert.equal(hiddenBatch.success, true, JSON.stringify(hiddenBatch));
  assert.equal(hiddenBatch.state, 'edit'); assert.ok(hiddenBatch.sessionId);
  assert.equal(hiddenBatch.results[0].result.sessionId, undefined);
  assert.equal(hiddenBatch.results[2].result.disabled, undefined);
  assert.equal(hiddenBatch.results[3].result.reason, 'hidden');
  assert.ok(hiddenBatch.results[1].result.result.logs.some((log: any) => log.kind === 'action'));
  await uiHistory('undo');
  const run = await mutate('uie.runtime.control', { action: 'run' }); assert.equal(run.result.ok, true, JSON.stringify(run.result));
  const wrongSession = await raw('uie.runtime.click', { id: button.id, sessionId: run.runtimeSessionId, revision: run.revision });
  assert.match(wrongSession.content[0].text, /EDITOR_SESSION_MISMATCH/);
  assert.match((await call('uie.debug.get_diagnostics')).lastError, /EDITOR_SESSION_MISMATCH/);
  assert.equal((await raw('uie.document.export')).isError, true);
  assert.equal(await app.evaluate(() => (globalThis as any).exportQA.submissions.length), 2);
  assert.equal((await call('uie.nodes.get', { id: button.id, view: 'runtime' })).node.properties.Text, 'Ready');
  assert.equal((await raw('uie.scripts.set', { sessionId: run.sessionId, revision: run.revision, source: fixture.scripts.source })).isError, true);
  assert.equal((await mutate('uie.runtime.click', { id: button.id })).dispatched, true);
  assert.equal((await call('uie.nodes.get', { id: button.id, view: 'runtime' })).node.properties.Text, 'Claimed');
  assert.equal((await mutate('uie.runtime.click', { id: button.id })).reason, 'disabled');
  const diagnostics = await call('uie.debug.get_diagnostics'); assert.equal(diagnostics.lastError, null); assert.ok(diagnostics.logs.some((log: any) => log.kind === 'action'));
  assert.equal((await call('uie.debug.get_diagnostics', { cursor: diagnostics.cursor })).logs.length, 0);
  const capture = await raw('uie.debug.screenshot', { imageFormat: 'png' }); assert.equal(capture.content[0].type, 'image');
  await writeFile(join(root, 'reward.png'), Buffer.from(capture.content[0].data, 'base64'));
  await mutate('uie.runtime.control', { action: 'reset' }); assert.equal((await call('uie.nodes.get', { id: button.id, view: 'runtime' })).node.properties.Text, 'Ready');
  await mutate('uie.runtime.control', { action: 'stop' });
  assert.deepEqual((await state('full')).document, created.document);
  for (const status of ['Locked', 'Claimed']) {
    await mutate('uie.scripts.set', { integration: fixture.scripts.integration.replace('Status = "Claimable"', `Status = "${status}"`) });
    assert.equal((await mutate('uie.runtime.control', { action: 'run' })).result.ok, true);
    assert.equal((await mutate('uie.runtime.click', { id: button.id })).reason, 'disabled');
    await mutate('uie.runtime.control', { action: 'stop' }); await uiHistory('undo');
  }
  await mutate('uie.scripts.set', { source: 'invalid syntax !!!' });
  assert.equal((await mutate('uie.runtime.control', { action: 'run' })).result.ok, false);
  assert.ok((await call('uie.debug.get_diagnostics')).logs.some((log: any) => log.kind === 'error'));
  await uiHistory('undo');
  await mutate('uie.document.new', { name: 'Another' });
  await mutate('uie.document.open', { relativePath: 'reward/reward.json' });
  assert.deepEqual((await state('full')).document, created.document); assert.equal('history' in (await state()), false);
  assert.equal((await call('uie.document.list')).interfaces.length, 1);
  assert.notEqual(initial.sessionId, (await state()).sessionId);
  await page.getByRole('button', { name: '文件', exact: true }).click();
  await page.getByRole('button', { name: '返回 Hub', exact: true }).click();
  await page.getByRole('heading', { name: '选择工程', exact: true }).waitFor();
  assert.equal((await raw('uie.document.list')).isError, true);
  assert.ok((await call('uie.project.list')).projects.every((project: any) => !project.current));
  assert.equal((await call('uie.document.list', { projectId: initial.projectId, library: 'templates' })).interfaces[0].documentId, reference.id);
  assert.equal((await call('uie.nodes.get', { target: { library: 'permanent', documentId: reference.id }, format: 'tree' })).target.documentId, reference.id);
  assert.ok(!(await raw('uie.debug.screenshot', { target: { library: 'permanent', documentId: reference.id } })).isError);
  // Legacy local drafts must not prompt for recovery when reopening the project.
  await page.evaluate(({ key, document }) => localStorage.setItem(key, JSON.stringify(document)), {
    key: 'uie.draft.v1:' + JSON.stringify([initial.workspacePath, initial.projectId, 'roblox']) + ':previous', document: created.document,
  });
  await call('uie.project.open', { path: projectPath });
  await page.getByRole('button', { name: '文件', exact: true }).waitFor();
  assert.equal(await page.getByText(/本地草稿/).count(), 0);
  assert.equal(await page.getByRole('button', { name: '恢复为新界面' }).count(), 0);
  assert.equal((await state('full')).document, null);
  await page.getByRole('button', { name: '文件', exact: true }).click();
  await page.getByRole('button', { name: '返回 Hub', exact: true }).click();
  await page.getByRole('heading', { name: '选择工程', exact: true }).waitFor();
  await checkEggyExport(app, root, call);
  assert.deepEqual(pageErrors, []);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(window => !window.isVisible() && !window.isFocused())), true);
  console.log(`MCP ${packaged ? 'packaged' : 'development'} smoke passed: ${root}`);
} finally {
  if (app) await app.close(); lines.close(); mcp.kill(); for (const item of pending.values()) clearTimeout(item.timer);
}
