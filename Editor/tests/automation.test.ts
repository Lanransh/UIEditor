import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { mkdtemp, mkdir, writeFile, readFile, symlink } from 'node:fs/promises';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';
import { executeCode, robloxCodeAdapter } from '../electron/code-executor';
import { getNode, findNodes } from '../src/shared/automation';
import { CommandHistory } from '../src/history/CommandHistory';
import { documentCommand } from '../src/editor/commands';
import { interfacePath, saveInterface, openInterface } from '../electron/automation-files';
import { updateManagedServer, createCodexMcpSettingsStore } from '../electron/codex-mcp-settings.cjs';
import { definitions, callTool } from '../mcp/server';
import { validateTool } from '../src/shared/automation-tools';
import { startBridge } from '../electron/automation-bridge';
import { encodeScreenshot } from '../electron/screenshot';
import { getCapabilities } from '../src/editor/automationCapabilities';

const directory = resolve('native-bin');
test('截图按实际字节数选择格式，纯色界面及相同大小优先保持无损', () => {
  const image = { toPNG: () => Buffer.alloc(10), toJPEG: () => Buffer.alloc(15) };
  assert.equal(encodeScreenshot(image).mimeType, 'image/png');
  assert.equal(encodeScreenshot(image, 'jpg').bytes, 15);
  image.toJPEG = () => Buffer.alloc(10);
  assert.equal(encodeScreenshot(image).mimeType, 'image/png');
  image.toJPEG = () => Buffer.alloc(9);
  assert.equal(encodeScreenshot(image).mimeType, 'image/jpeg');
  assert.equal(encodeScreenshot(image, 'png').bytes, 10);
  assert.throws(() => validateTool('uie.debug.screenshot', { imageFormat: 'gif' }));
});
test('蛋仔和 Mini 提供各自的皮肤能力，摘要也保留设计和复查要求', () => {
  for (const detail of ['summary', 'full']) {
    const eggy = getCapabilities(projectStrategy('eggy'), { detail });
    assert.match(eggy.skins!.workflow[0], /同类界面/);
    assert.match(eggy.skins!.workflow.at(-1)!, /整页/);
    assert.equal(getCapabilities(projectStrategy('roblox'), { detail }).skins, undefined);
    assert.equal(getCapabilities(projectStrategy('mini'), { detail }).imageAssets.platform, 'mini');
    assert.deepEqual(getCapabilities(projectStrategy('mini'), { detail }).skins?.hosts.TextButton, ['base']);
  }
});
test('authoring rejects removed preview image options and API without committing changes', async () => {
  const before = robloxStrategy.createDocument('Stud');
  for (const source of [
    'ui.nodes.create("ImageLabel", {previewImage={name="a",dataUrl="data:image/png;base64,YQ=="}})',
    'local n=ui.nodes.create("ImageLabel"); ui.nodes.setPreviewImage(n.id,nil)',
  ]) await assert.rejects(executeCode(robloxCodeAdapter, directory, before, 'luau', source));
  assert.equal(before.root.children.length, 0);
  assert.ok(!JSON.stringify(getCapabilities(robloxStrategy, {detail:"summary"})).includes('setPreviewImage'));
});
test('authoring creates nodes and source in one undoable snapshot; values and IDs survive redo', async () => {
  const before = robloxStrategy.createDocument('Test');
  const result = await executeCode(robloxCodeAdapter, directory, before, 'luau', `
local panel = ui.nodes.create("Frame", { name = "Panel" })
local button = ui.nodes.create("TextButton", { parentId = panel.id, name = "ClaimButton" })
ui.nodes.setProperties(button.id, { Position = UDim2.fromScale(0.5, 0.5), TextColor3 = Color3.fromRGB(255, 0, 0), Font = Enum.Font.Gotham })
ui.scripts.set("source", "-- changed source")
print(button.id)
`);
  assert.equal(before.root.children.length, 0);
  assert.equal(result.document.root.children[0].children[0].properties.TextColor3, '#ff0000');
  assert.equal(result.document.scripts.source, '-- changed source');
  const history = new CommandHistory<typeof before>();
  const after = history.execute(documentCommand('AI', () => result.document, robloxStrategy), before);
  assert.deepEqual(history.undo(after), before);
  assert.deepEqual(history.redo(before), after);
  assert.equal(result.logs.length, 1);
});
test('authoring rejects invalid properties, hierarchy cycles, wrong values, unsupported language and runaway code', async () => {
  const document = robloxStrategy.createDocument(); const saved = JSON.stringify(document);
  for (const source of [
    'ui.nodes.create("Missing")',
    'ui.nodes.setProperties(ui.root.id, {Unsupported = 1})',
    'local a = ui.nodes.create("Frame"); ui.nodes.setProperties(a.id,{Size = -1})',
    'local a = ui.nodes.create("Frame"); ui.nodes.reparent(a.id, a.id)',
    'local a = ui.nodes.create("Frame"); ui.nodes.setProperties(a.id,{Size = Vector2.new(1,2)})',
    'while true do end',
  ]) await assert.rejects(executeCode(robloxCodeAdapter, directory, document, 'luau', source));
  await assert.rejects(executeCode(robloxCodeAdapter, directory, document, 'lua51', ''), /luau/);
  assert.equal(JSON.stringify(document), saved);
});
test('query and code lookup use intersection, parent scope, pagination and stable IDs', async () => {
  const document = (await executeCode(robloxCodeAdapter, directory, robloxStrategy.createDocument(), 'luau', `
local panel = ui.nodes.create("Frame",{name="Panel"})
for i = 1, 3 do ui.nodes.create("TextButton",{parentId=panel.id,name="Button"}) end
assert(ui.nodes.find({name="Button",limit=2}).total == 3)
assert(#ui.nodes.find({name="Button",limit=2}).nodes == 2)
assert(ui.nodes.find({name="Button",recursive=false}).total == 0)
`)).document;
  const panel = document.root.children[0];
  const result = findNodes(document, { name: 'Button', className: 'TextButton', parentId: panel.id, recursive: false, limit: 2 });
  assert.equal(result.total, 3); assert.equal(result.nextOffset, 2);
  assert.equal(findNodes(document, { name: 'But', match: 'contains' }).total, 3);
  assert.equal(findNodes(document, { name: 'But' }).total, 0);
  assert.equal(findNodes(document, { name: 'Button', className: 'Frame' }).total, 0);
  assert.equal(findNodes(document, { parentId: panel.id, offset: 2 }).nodes.length, 1);
  assert.throws(() => findNodes(document, { limit: 201 }));
  assert.throws(() => getNode(document, { id: 'missing' }));
  assert.equal((getNode(document, { id: panel.children[0].id }) as any).parentId, panel.id);
});
test('generic executor routes another adapter and rejects mismatched language before execution', async () => {
  let calls = 0;
  const adapter = { ...robloxCodeAdapter, language: 'lua51', version: '5.1', execute: async (_dir: string, document: ReturnType<typeof robloxStrategy.createDocument>) => { ++calls; return { document, logs: [], operationCount: 0 }; } };
  await executeCode(adapter, directory, robloxStrategy.createDocument(), 'lua51', '');
  await assert.rejects(executeCode(adapter, directory, robloxStrategy.createDocument(), 'luau', ''));
  assert.equal(calls, 1);
  const strategy = { ...robloxStrategy, automation: { ...robloxStrategy.automation, authoring: { ...robloxStrategy.automation.authoring, language: 'lua51', version: '5.1' } }, mode: robloxStrategy.mode, nodes: robloxStrategy.nodes, createNode: robloxStrategy.createNode.bind(robloxStrategy), createDocument: robloxStrategy.createDocument.bind(robloxStrategy), canParent: robloxStrategy.canParent.bind(robloxStrategy), validate: robloxStrategy.validate.bind(robloxStrategy), layout: robloxStrategy.layout.bind(robloxStrategy) };
  assert.equal(getCapabilities(strategy).authoring.language, 'lua51');
});
test('project files reject traversal, existing destinations and junction escape', async () => {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/automation-files-'));
  const document = robloxStrategy.createDocument();
  const result = await saveInterface(root, 'reward.rbxui.json', document, true);
  assert.deepEqual((await openInterface(root, 'reward/reward.rbxui.json')).document, document);
  await assert.rejects(saveInterface(root, 'reward.rbxui.json', document, true), /DOCUMENT_ALREADY_EXISTS/);
  for (const target of ['../escape.rbxui.json', 'C:/escape.rbxui.json', 'foo.txt', './a.rbxui.json']) await assert.rejects(interfacePath(root, target));
  const outside = await mkdtemp(resolve('test-results/automation-outside-'));
  await symlink(outside, join(root, 'interfaces/link'), 'junction');
  await assert.rejects(interfacePath(root, 'link/escape.rbxui.json'), /符号链接/);
  const disk = JSON.parse(await readFile(result.path, 'utf8'));
  assert.equal(disk.version, 4);
  assert.equal(Object.hasOwn(disk, 'scripts'), false);
});
test('Codex settings preserve unrelated entries and invalid TOML is never modified', async () => {
  const original = '# keep comment\nmodel = "test"\n[mcp_servers.other]\ncommand = "other"\n';
  const output = updateManagedServer(original, { serverPath: resolve('mcp-dist/server.mjs'), discoveryPath: resolve('test-results/bridge.json'), enabled: true });
  assert.ok(output.startsWith(original.trimEnd())); assert.match(output, /mcp_servers.ui-editor/); assert.match(output, /--discovery/);
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/settings-')), filePath = join(root, 'config.toml');
  await writeFile(filePath, 'bad = [');
  const settings = createCodexMcpSettingsStore({ filePath, serverPath: resolve('mcp-dist/server.mjs'), discoveryPath: join(root, 'bridge.json') });
  await assert.rejects(settings.setEnabled(true), /TOML/); assert.equal(await readFile(filePath, 'utf8'), 'bad = [');
});
test('MCP export keeps default arguments and limits Eggy batches and task actions', () => {
  const tool = definitions.find(tool => tool.name === 'uie.document.export')!;
  assert.deepEqual(tool.inputSchema.required, []);
  assert.deepEqual(Object.keys(tool.inputSchema.properties), ['operation', 'documentIds', 'canvasIds', 'taskId', 'mapId']);
  const id = crypto.randomUUID();
  validateTool(tool.name, { operation: 'plan', documentIds: [id] });
  for (const operation of ['apply', 'progress', 'resume', 'verify-save']) {
    validateTool(tool.name, { operation, taskId: id, mapId: 'abc' });
    assert.throws(() => validateTool(tool.name, { operation, taskId: id }));
    assert.throws(() => validateTool(tool.name, { operation, taskId: id, mapId: 'abc', documentIds: [id] }));
  }
  for (const documentIds of [[], [id, id.toUpperCase()], ['../test'], Array(501).fill(id)])
    assert.throws(() => validateTool(tool.name, { documentIds }));
  validateTool(tool.name, {});
  for (const invalid of [{ sessionId: 'session' }, { revision: 0 },
    { targetId: 'other' }, { relativePath: 'other.json' }, { target: {} }]) {
    assert.throws(() => validateTool(tool.name, invalid));
  }
});
test('MCP directory is static and bridge authenticates forwarding and screenshots', async () => {
  assert.deepEqual(definitions.find(tool => tool.name === 'uie.play.execute')!.inputSchema.required, ['source']);
  assert.throws(() => validateTool('uie.document.open', { relativePath: 'interfaces/A/A.json', revision: 1, sessionId: 's' }), /interfaces/);
  assert.equal(definitions.length, 36); assert.ok(!definitions.some(tool => tool.name.includes('selection')));
  assert.deepEqual(definitions.find(tool => tool.name === 'uie.skins.preview')!.inputSchema.required, ['skinId']);
  for (const name of ['uie.docs.read', 'uie.docs.search', 'uie.assets.search', 'uie.assets.get', 'uie.assets.configure', 'uie.assets.import']) assert.ok(definitions.some(tool => tool.name === name));
  assert.deepEqual(definitions.find(tool => tool.name === 'uie.assets.copy')!.inputSchema.required, ['sessionId', 'revision', 'sourceProjectId', 'sourceAssetId']);
  assert.deepEqual(definitions.find(tool => tool.name === 'uie.assets.import')!.inputSchema.required, ['sessionId', 'revision', 'library', 'filePath']);
  assert.ok(definitions.some(tool => tool.name === 'uie.scripts.get'));
  assert.ok(definitions.some(tool => tool.name === 'uie.scripts.set'));
  assert.ok(!definitions.some(tool => tool.name.startsWith('uie.history.')));
  const root = await mkdtemp(resolve('test-results/bridge-')), discovery = join(root, 'bridge.json');
  const bridge = await startBridge(discovery, async request => request.name === 'uie.debug.screenshot' ? { png: 'test', metadata: { width: 1 } } : { name: request.name });
  try {
    assert.match((await callTool('uie.editor.get_state', {}, discovery)).content[0].text!, /get_state/);
    assert.equal((await callTool('uie.debug.screenshot', {}, discovery)).content[0].type, 'image');
    assert.match((await callTool('uie.document.export', {}, discovery)).content[0].text!, /document.export/);
    const info = JSON.parse(await readFile(discovery, 'utf8'));
    assert.equal((await fetch(`http://127.0.0.1:${info.port}/call`, { method: 'POST' })).status, 403);
  } finally { bridge.close(); }
});


test('MCP create and setProperties reject fractional offsets during execution and preserve the input', async () => {
  const before = robloxStrategy.createDocument('Test'), saved = JSON.stringify(before);
  for (const source of [
    'ui.nodes.create("ImageButton", {name="ConfirmBtn", properties={TileSize=UDim2.fromOffset(28.125,28)}})',
    'local n=ui.nodes.create("ImageButton", {name="ConfirmBtn"}); ui.nodes.setProperties(n.id,{TileSize=UDim2.new(.5,28,.25,28.125)})',
    'local n=ui.nodes.create("UICorner", {parentId=ui.nodes.create("Frame").id}); ui.nodes.setProperties(n.id,{CornerRadius=UDim.new(.5,1.5)})',
  ]) await assert.rejects(executeCode(robloxCodeAdapter, directory, before, 'luau', source), (error: any) => {
    assert.equal(error.stage, 'execution'); assert.match(error.message, /Offset 必须是整数/); return true;
  });
  assert.equal(JSON.stringify(before), saved);
  const result = await executeCode(robloxCodeAdapter, directory, before, 'luau', 'ui.nodes.create("ImageButton", {properties={TileSize=UDim2.new(.125,28,.25,-28)}})');
  assert.deepEqual(result.document.root.children[0].properties.TileSize, {x:{scale:.125,offset:28},y:{scale:.25,offset:-28}});
});


test('document.delete requires session, revision and a validated UUID target', () => {
  const args = { sessionId: 'session', revision: 0, target: { library: 'project', documentId: '00000000-0000-4000-8000-000000000000' } };
  validateTool('uie.document.delete', args);
  validateTool('uie.document.delete', { ...args, discardChanges: true });
  for (const key of ['sessionId', 'revision', 'target']) {
    const invalid: Record<string, unknown> = { ...args }; delete invalid[key];
    assert.throws(() => validateTool('uie.document.delete', invalid));
  }
  assert.throws(() => validateTool('uie.document.delete', { ...args, target: { documentId: '../outside' } }));
  assert.throws(() => validateTool('uie.document.delete', { ...args, discardChanges: 'yes' }));
});
