import { _electron as electron } from 'playwright';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdir, mkdtemp, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { prepareEggy, eggyBatch } from '../src/shared/eggyExport';
import { createProject } from '../electron/projects';

await mkdir(resolve('test-results'), { recursive: true });
const root = await mkdtemp(resolve('test-results/project-opening-smoke-'));
const runtime = join(root, 'runtime'), discovery = join(runtime, 'ui-editor-automation.json');
const first = (await createProject(root)).project;
const otherParent = join(root, 'other'); await mkdir(otherParent);
const other = (await createProject(otherParent)).project;
const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), UI_EDITOR_USER_DATA: runtime, UI_EDITOR_BACKGROUND: '1' };
delete env.ELECTRON_RUN_AS_NODE;
delete env.UI_EDITOR_OPEN_WORKSPACE;
const mcp = spawn(process.execPath, [resolve('mcp-dist/server.mjs'), '--discovery', discovery], {
  // Only the final cold-start test uses a real window.
  env: { ...env, UI_EDITOR_BACKGROUND: '0' }, stdio: 'pipe', windowsHide: true,
});
const replies = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }>();
let id = 0;
const lines = createInterface({ input: mcp.stdout });
lines.on('line', line => {
  const message = JSON.parse(line), item = replies.get(message.id);
  if (item) { clearTimeout(item.timer); replies.delete(message.id); item.resolve(message.result); }
});
function raw(name: string, args: object = {}) {
  return new Promise<any>((resolve, reject) => {
    const requestId = ++id, timer = setTimeout(() => { replies.delete(requestId); reject(new Error(`Timeout: ${name}`)); }, 75000);
    replies.set(requestId, { resolve, reject, timer });
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: requestId, method: 'tools/call', params: { name, arguments: args } }) + '\n');
  });
}
async function call(name: string, args: object = {}) {
  const result = await raw(name, args);
  assert.ok(!result.isError, result.content?.[0]?.text);
  return JSON.parse(result.content[0].text);
}
async function state() { return call('uie.editor.get_state', { detail: 'full' }); }
async function mutate(name: string, args: object) {
  const s = await state(); return call(name, { sessionId: s.sessionId, revision: s.revision, ...args });
}
let app: Awaited<ReturnType<typeof electron.launch>> | undefined;
let coldPid: number | undefined;
let coldStarted = false;
try {
  app = await electron.launch({ args: ['.'], env });
  const page = await app.firstWindow();
  await page.getByRole('heading', { name: '选择工程', exact: true }).waitFor();
  await app.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => { throw new Error('MCP must not display a confirmation dialog.'); };
  });
  assert.equal((await state()).workspacePath, null);
  assert.equal((await call('uie.project.open', { path: first.path })).workspacePath, first.path);
  await page.getByText('请打开一个工程', { exact: true }).waitFor();
  await mutate('uie.document.new', { name: 'KeepMe' });
  const source = (await state()).document.scripts.source + '\n-- unsaved edits';
  await mutate('uie.scripts.set', { source });
  const dirty = await state();
  assert.equal(dirty.dirty, true);
  const reused = await call('uie.project.open', { path: first.path });
  assert.equal(reused.reused, true);
  assert.deepEqual(await state(), dirty);
  const blocked = await raw('uie.project.open', { path: other.path });
  assert.equal(blocked.isError, true);
  assert.match(blocked.content[0].text, /人工介入/);
  assert.ok(blocked.content[0].text.includes(first.path));
  assert.deepEqual(await state(), dirty);
  assert.equal((await raw('uie.project.open', { path: root })).isError, true);
  assert.deepEqual(await state(), dirty);
  await mutate('uie.document.save', { relativePath: 'KeepMe.json' });
  assert.equal((await mutate('uie.runtime.control', { action: 'run' })).result.ok, true);
  const running = await raw('uie.project.open', { path: other.path });
  assert.equal(running.isError, true); assert.match(running.content[0].text, /人工介入/);
  await mutate('uie.runtime.control', { action: 'stop' });
  const imported = await mutate('uie.assets.import', { library: 'project', filePath: resolve('src/assets/images/Placeholder.png') });
  await page.getByRole('button', { name: '图片资产', exact: true }).click();
  await page.getByRole('button', { name: '项目图片', exact: true }).click();
  await page.getByRole('button', { name: `图片资产 ${imported.asset.name}`, exact: true }).click();
  const assetName = page.getByRole('textbox', { name: '图片资产名称', exact: true });
  await assetName.fill('Unsaved asset metadata');
  const assetBlocked = await raw('uie.project.open', { path: other.path });
  assert.equal(assetBlocked.isError, true); assert.match(assetBlocked.content[0].text, /人工介入/);
  assert.equal(await assetName.inputValue(), 'Unsaved asset metadata');
  await assetName.fill(imported.asset.name);
  const opened = await call('uie.project.open', { path: other.path });
  assert.equal(opened.workspacePath, other.path); assert.equal(opened.reused, false);
  assert.equal((await state()).document, null);
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().every(w => !w.isVisible() && !w.isFocused())), true);
  assert.equal((await call('uie.project.open', { path: first.path })).workspacePath, first.path);
  await mutate('uie.document.open', { relativePath: 'KeepMe/KeepMe.json' });
  assert.equal((await state()).document.scripts.source, source);
  const eggyParent = join(root, 'eggy'); await mkdir(eggyParent);
  const eggy = (await createProject(eggyParent, undefined, undefined, 'eggy')).project;
  assert.equal((await call('uie.project.open', { path: eggy.path })).projectType, 'eggy');
  const caps = await call('uie.editor.get_capabilities', { detail: 'summary' });
  assert.equal(caps.authoring.language, 'luau');
  assert.equal(caps.runtime.language, 'lua');
  assert.ok(caps.nodeTypes.includes('EUIButton'));
  assert.ok(caps.imageAssets.tools.includes('uie.assets.copy'));
  const from = { sourceProjectId: first.manifest.id, sourceProjectPath: first.path, sourceAssetId: imported.asset.id };
  const beforeCopy = await state();
  const missing = await raw('uie.assets.copy', { ...from, sourceAssetId: 'missing', sessionId: beforeCopy.sessionId, revision: beforeCopy.revision });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /源图片资产不存在/);
  const copy = await mutate('uie.assets.copy', from);
  assert.equal(copy.reused, false);
  assert.equal(copy.uploaded, false);
  assert.notEqual(copy.assetId, from.sourceAssetId);
  assert.equal((await raw('uie.assets.copy', { ...from, sessionId: beforeCopy.sessionId, revision: beforeCopy.revision })).isError, true);
  const again = await mutate('uie.assets.copy', from);
  assert.equal(again.assetId, copy.assetId);
  assert.equal(again.reused, true);
  const images = await call('uie.assets.search', { library: 'project' });
  assert.equal(images.total, 1);
  assert.equal(images.assets[0].eggy.uri, '');
  assert.deepEqual(await readFile(join(eggyParent, 'ArtSource/UI/Placeholder.png')), await readFile(resolve('src/assets/images/Placeholder.png')));
  await mutate('uie.document.new', { name: 'RebirthUI' });
  const draw = { language: 'luau', source: `
    local panel = ui.nodes.create("EUILayout", {name="Panel"})
    local button = ui.nodes.create("EUIButton", {parentId=panel.id, properties={Position=Vector2.new(200,150), TouchEnabled=true}})
    local icon = ui.nodes.create("EUIImage", {parentId=panel.id})
    ui.assets.bind(icon.id, "${copy.assetId}", {key="图标",field="Image"})
    ui.assets.bind(button.id, "${copy.assetId}", {key="按下图片",field="PressImage"})
    ui.nodes.setProperties(button.id, {ButtonText="重生", ButtonNormalColor=Color3.fromRGB(10,120,90)})
  ` };
  assert.equal((await mutate('uie.code.execute', { ...draw, dryRun: true })).success, true);
  assert.equal((await state()).document.root.children.length, 0);
  const drawn = await mutate('uie.code.execute', draw);
  assert.equal(drawn.success, true, drawn.error);
  const design = (await state()).document;
  const iconBinding = design.root.children[0].children[1].assetBindings[0];
  assert.equal(iconBinding.assetId, copy.assetId);
  assert.equal(design.root.children[0].children[0].assetBindings[0].field, 'PressImage');
  const direct = await mutate('uie.code.execute', { language: 'luau', source: `ui.assets.apply("${design.root.children[0].children[1].id}", "${copy.assetId}")` });
  assert.equal(direct.success, false);
  assert.equal(design.root.children[0].children[0].properties.ButtonText, '重生');
  assert.equal((await mutate('uie.code.execute', { language: 'luau', source: 'ui.nodes.create("Frame")' })).success, false);
  assert.deepEqual((await state()).document, design);
  assert.equal((await mutate('uie.runtime.control', { action: 'run' })).result.ok, true);
  assert.ok((await raw('uie.debug.screenshot')).content.some((item: any) => item.type === 'image'));
  await mutate('uie.runtime.control', { action: 'stop' });
  const saved = await mutate('uie.document.save', { relativePath: 'RebirthUI.json' });
  await mutate('uie.document.save', {});
  await mutate('uie.document.new', { name: 'Blank' });
  await mutate('uie.document.open', { relativePath: saved.relativePath, discardChanges: true });
  assert.deepEqual((await state()).document, design);
  const alt = await mutate('uie.assets.copy', { ...from, sourceAssetId: 'builtin:roblox:close' });
  await mutate('uie.document.new', { name: 'AttributeUI' });
  const bound = await mutate('uie.code.execute', { language: 'luau', source: `
    local icon = ui.nodes.create("EUIImage", {name="Icon"})
    ui.assets.bind(icon.id, "${copy.assetId}", {key="默认", field="Image"})
    ui.assets.bind(icon.id, "${alt.assetId}", {key="临时"})
    ui.assets.unbind(icon.id, "临时")
    ui.assets.bind(icon.id, "${alt.assetId}", {key="选中"})
    ui.scripts.set("source", [[local CAttributeView = {}
    function CAttributeView:Ctor(root)
      local icon = assert(root:FindFirstChild("Icon"))
      local normal = assert(icon:GetAttribute("默认"))
      local selected = assert(icon:GetAttribute("选中"))
      assert(normal ~= selected and not icon:GetAttribute("临时"))
      icon.Image = normal
      icon.Image = selected
    end
    return CAttributeView]])
    ui.scripts.set("integration", [[local root, view = ...
    view:Ctor(root)]])
  ` });
  assert.ok(bound.success, JSON.stringify(bound.error));
  const file = await mutate('uie.document.save', { relativePath: 'AttributeUI.json' });
  await mutate('uie.document.new', { name: 'Blank' });
  await mutate('uie.document.open', { relativePath: file.relativePath, discardChanges: true });
  const reopened = (await state()).document;
  const icon = reopened.root.children[0];
  assert.deepEqual(icon.assetBindings, [{ assetId: copy.assetId, key: '默认', field: 'Image' }, { assetId: alt.assetId, key: '选中' }]);
  const rendered = await page.evaluate(async () => window.imageAssets.list());
  assert.ok(rendered.ok);
  const selected = rendered.value.find(a => a.id === alt.assetId)!;
  const normal = rendered.value.find(a => a.id === copy.assetId)!;
  const hit = page.getByTestId('ui-artboard').locator(`[data-eui-hit="${icon.id}"]`);
  assert.ok((await hit.evaluate(el => el.style.backgroundImage)).includes(normal.previewImage.dataUrl));
  const output = await page.evaluate(doc => window.imageAssets.skinImages(doc), reopened);
  assert.ok(output.ok);
  const batch = eggyBatch([await prepareEggy(reopened, rendered.value, eggy.manifest.id, new Map(), output.value)]);
  assert.equal(Object.keys(batch.images).length, 2);
  assert.deepEqual(batch.documents[0].native, { [icon.id]: { Image: '默认' } });
  assert.equal(batch.images[batch.documents[0].attributes[0].attributes['选中']], selected.previewImage.dataUrl.split(',')[1]);
  const run = await mutate('uie.runtime.control', { action: 'run' });
  assert.ok(run.result.ok, JSON.stringify(run.result));
  const live = (await call('uie.nodes.get', { id: icon.id, view: 'runtime' })).node;
  assert.ok(live.properties.Image === selected.previewImage.dataUrl);
  await mutate('uie.runtime.control', { action: 'stop' });
  const scripted = await call('uie.execute', {source:`
    local asset=editor.assets.copy("${imported.asset.id}",{project=${JSON.stringify(first.path)}})
    assert(asset.reused)
    local u=editor.ui
    u:new("RootImages")
    u:setImage("Placeholder","Placeholder.png")
    assert(u:getImage("Placeholder").assetId==asset.assetId)
    u:setImage("CloseButton","${alt.assetId}")
    local icon=u:create("EUIImage",{name="Icon"})
    icon:setImage("Placeholder")
    u:setImage("CloseBG",function(canvas)
      return canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
    end,{width=86,height=86})
    local button=u:create("EUIButton",{name="Close"})
    button:setImage("CloseBG","NormalImage")
    button:setImage("Placeholder","PressImage")
    u:setScript("source",[[
      local View={}
      function View:Ctor(root)
        local icon=assert(root:FindFirstChild("Icon"))
        assert(icon.Image==root:GetAttribute("Placeholder"))
        icon.Image=assert(root:GetAttribute("CloseButton"))
      end
      return View
    ]])
    u:setScript("integration","local root,view=... view:Ctor(root)")
    u:save()
    u:reload()
    u:run()
    local value=u:find("Icon"):get("Image")
    u:stop()
    return value`});
  assert.equal(scripted.result,selected.previewImage.dataUrl,scripted.error);
  for(const source of [
    'editor.ui:setImage("Placeholder",function() error("must not run") end)',
    'editor.ui:setImage("Placeholder",{skinId="x",imageId="y"})',
  ]){
    const conflict=await raw('uie.execute',{source});
    assert.match(conflict.structuredContent.error,/Key 冲突.*普通图片/);
  }
  assert.equal((await call('uie.execute',{source:'return editor.ui:getImage("Placeholder")'})).result.assetId,copy.assetId);
  const pageDoc=(await state()).document;
  const baked=await page.evaluate(doc=>window.imageAssets.skinImages(doc),pageDoc);
  assert.ok(baked.ok);
  const packet=eggyBatch([await prepareEggy(pageDoc,rendered.value,eggy.manifest.id,new Map(),baked.value)]).documents[0];
  assert.deepEqual(packet.native,{[pageDoc.root.children[0].id]:{Image:'Placeholder'},
    [pageDoc.root.children[1].id]:{NormalImage:'CloseBG',PressImage:'Placeholder'}});
  assert.equal(packet.attributes[0].nodeId,pageDoc.root.id);
  assert.deepEqual(Object.keys(packet.attributes[0].attributes).sort(),['CloseBG','CloseButton','Placeholder']);
  const click = (name: string) => page.getByRole('button', { name, exact: true }).click();
  const board = page.getByTestId('ui-artboard');
  await board.locator('[data-skin-art]').first().waitFor();
  assert.equal(await board.locator('[data-skin-art] [data-node-id]').count(), 0);
  await click('选择节点 Close');
  assert.equal(await page.locator('.skin-card').count(), 0);
  assert.equal(await page.getByLabel('NormalImage', { exact: true }).inputValue(), 'CloseBG');
  await click('定位 NormalImage 图片');
  await page.locator('.ui-asset.current [data-skin-art]').waitFor();
  assert.equal(await page.getByRole('button', { name: '程序图片', exact: true }).getAttribute('aria-pressed'), 'true');
  await click('定位 PressImage 图片');
  await page.locator('.ui-asset.current').filter({ hasText: 'Placeholder' }).waitFor();
  await click('选择节点 Icon');
  await click('定位 Image 图片');
  assert.equal(await page.getByLabel('Image', { exact: true }).inputValue(), 'Placeholder');
  assert.equal((await state()).dirty, false);
  await app.close(); app = undefined;

  // Real cold start through stdio, using the persisted launch configuration, not Playwright.
  coldStarted = true;
  assert.equal((await raw('uie.execute',{source:'if false then editor.project.open("ignored") end return editor.state()'})).isError,true);
  const cold = (await call('uie.execute',{source:'return editor.project.open('+JSON.stringify(other.path)+')'})).result;
  coldPid = JSON.parse(await readFile(discovery, 'utf8')).pid;
  assert.ok(Number.isInteger(coldPid) && coldPid !== process.pid);
  assert.equal(cold.workspacePath, other.path);
  assert.equal(cold.minimized, false);
  assert.equal((await call('uie.execute',{source:'return editor.project.current()'})).result.workspacePath,other.path);
  assert.equal((await state()).workspacePath, other.path);
  const duplicate = await call('uie.project.open', { path: other.path });
  assert.equal(duplicate.reused, true); assert.equal(duplicate.minimized, true);
  const reopen = (await call('uie.execute',{source:'return editor.project.open('+JSON.stringify(other.path)+')'})).result;
  assert.equal(reopen.reused, true); assert.equal(reopen.minimized, false);
  assert.equal((await call('uie.execute',{source:'return editor.project.open('+JSON.stringify(other.path)+',{minimized=true})'})).result.minimized,true);
  assert.equal(JSON.parse(await readFile(discovery, 'utf8')).pid, coldPid);
  const visible = await call('uie.project.open', { path: other.path, minimized: false });
  assert.equal(visible.minimized, false);
  assert.equal((await call('uie.project.open', { path: other.path })).minimized, true);
  console.log('PASS: Hub state, directory validation, duplicate reuse, unsaved/runtime protection, safe switch, saved reopen, MCP cold start and default/optional minimization.');
} finally {
  if (app) await app.close();
  if (coldStarted && !coldPid) coldPid = await readFile(discovery, 'utf8').then(s => JSON.parse(s).pid, () => undefined);
  if (coldPid) process.kill(coldPid); // Only the isolated instance launched by this test.
  mcp.kill(); lines.close();
  for (const item of replies.values()) clearTimeout(item.timer);
}
