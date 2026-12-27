import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { createProject } from '../electron/projects';
import { writeDocument } from '../electron/documents';
import { callTool } from '../mcp/server';
import { mouseFixture } from './runtime-mouse-fixture';
import { rewardExample } from '../src/editor/scriptExample';
import { projectStrategy } from '../src/editor/roblox';

await mkdir('test-results', { recursive: true });
const root = await mkdtemp(resolve('test-results/play-'));
const runtime = join(root, 'runtime');
const discovery = join(runtime, 'ui-editor-automation.json');
async function fixture(mode: 'roblox' | 'eggy' | 'mini' | 'foreground') {
  const parent = join(root, mode);
  await mkdir(parent);
  const platform = mode === 'foreground' ? 'eggy' : mode;
  const { project } = await createProject(parent, undefined, undefined, platform);
  const doc = platform === 'roblox' ? rewardExample() : projectStrategy(platform).createDocument('RewardUI');
  if (platform === 'mini') {
    doc.root.children.push({ ...projectStrategy(platform).createNode('TextButton'), name: 'ClaimBtn' });
    doc.scripts.source = 'local root=... local b=root:WaitForChild("ClaimBtn") b.Click:Connect(function() b.Title="Claimed" end)';
  } else if (platform === 'eggy') {
    const se = projectStrategy(platform);
    const panel = se.createNode('EUILayout');
    panel.name = 'Panel';
    doc.root.children.push(panel);
    for (const [name, type] of [['ClaimBtn', 'EUIButton'], ['TitleTxt', 'EUITextLabel'], ['StatusTxt', 'EUITextLabel']])
      panel.children.push({ ...se.createNode(type), name });
    const guide = await readFile('../ProjectTypes/Eggy/Docs/script-contract-example.md', 'utf8');
    const scripts = [...guide.matchAll(/\x60{3}lua\r?\n([\s\S]*?)\x60{3}/g)].map(match => match[1]);
    doc.scripts = { source: scripts[0], integration: scripts[1] };
  }
  await writeDocument(join(project.path, 'interfaces', 'Reward.json'), doc);
  return project.path;
}
const source = await fixture('roblox'), eggy = await fixture('eggy'), mini = await fixture('mini');
const foreground = await fixture('foreground');
async function files() {
  const entries = await readdir(source, { recursive: true, withFileTypes: true });
  return Promise.all(entries.filter(e => e.isFile()).map(async e => [e.name, await readFile(join(e.parentPath, e.name))]));
}
const art = join(source, '..', 'ArtSource', 'UI');
await mkdir(art, { recursive: true });
await writeFile(join(art, 'Untracked.png'), await readFile('src/assets/roblox-scrollbars/scroll-top.png'));
await writeDocument(join(source, 'interfaces', 'Mouse.json'), mouseFixture().document);
const original = await files();
const env: Record<string, string> = { ...Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)), UI_EDITOR_USER_DATA: runtime, UI_EDITOR_BACKGROUND: '1', UI_EDITOR_OPEN_WORKSPACE: foreground };
delete env.ELECTRON_RUN_AS_NODE;
const packaged = process.argv.includes('--packaged');
const folder = resolve(process.env.UI_EDITOR_PACKAGE_OUTPUT || '../ToolRuntime', 'UIEditor-win32-x64');
const app = await electron.launch(packaged ? { executablePath: join(folder, 'UIEditor.exe'), args: [], env } : { args: ['.'], env });
async function play(code: string, expected?: RegExp) {
  const reply = await callTool('uie.play.execute', { source: code }, discovery);
  const data = JSON.parse(reply.content[0].text!);
  if (expected) assert.match(data.error, expected);
  else assert.ok(!data.error, data.error);
  const images = reply.content.slice(1).map(i => Buffer.from(i.data!, 'base64'));
  for (const [i, image] of images.entries()) {
    const mime = reply.content[i + 1].mimeType;
    assert.equal(data.screenshots[i].mimeType, mime);
    assert.equal(data.screenshots[i].bytes, image.length);
    assert.equal(image.subarray(0, 3).toString('hex'), mime === 'image/jpeg' ? 'ffd8ff' : '89504e');
    const size = await app.evaluate(({ nativeImage }, encoded) => nativeImage.createFromBuffer(Buffer.from(encoded, 'base64')).getSize(), image.toString('base64'));
    assert.deepEqual(size, { width: data.screenshots[i].width, height: data.screenshots[i].height });
  }
  return { ...data, images };
}
function create(name: string, path: string) {
  return 'ui.play.create("' + name + '",{project=' + JSON.stringify(path) + ',interface="Reward"})';
}
const current = async () => JSON.parse((await callTool('uie.editor.get_state', {}, discovery)).content[0].text!);
try {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: '运行', exact: true }).waitFor();
  const empty = await current();
  await callTool('uie.document.new', { sessionId: empty.sessionId, revision: empty.revision, name: 'UnsavedUI' }, discovery);
  const draft = await current();
  assert.equal(draft.mode, 'unsaved');
  assert.ok(draft.documentId);
  await callTool('uie.runtime.control', { sessionId: draft.sessionId, revision: draft.revision, action: 'run' }, discovery);
  const initial = await current();
  assert.equal(initial.state, 'runtime');
  const count = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
  const before = await count();
  const get = 'local a=ui.play.get("A") ';
  const first = await play(`assert(io==nil and os==nil and require==nil and debug==nil)
    local a=${create('A', source)}
    a:screenshot("design")
    a:run()
    a:screenshot("run","png")
    local btn=a:find("ClaimButton")
    assert(a:click(btn.id).dispatched)
    a:screenshot("claimed","png")
    return a:get(btn.id)`);
  assert.equal(first.result.properties.Text, 'Claimed');
  assert.equal(first.images.length, 3);
  const colors = await app.evaluate(({ nativeImage }, images: string[]) => images.map(data => {
    const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'));
    return (image.crop({ x: 460, y: 395, width: 1, height: 1 }).getBitmap() as unknown as Buffer).toString('hex');
  }), first.images.slice(1).map((png: Buffer) => png.toString('base64')));
  assert.deepEqual(colors, ['83b842ff', '777766ff']);
  assert.equal(first.screenshots[0].state, 'design');
  assert.equal(first.screenshots[2].label, 'claimed');
  const mixed = await play(get + 'a:screenshot("auto") a:screenshot("jpeg","jpg") a:screenshot("exact","png")');
  const [auto, jpg, png] = mixed.screenshots;
  assert.equal(jpg.mimeType, 'image/jpeg');
  assert.equal(png.mimeType, 'image/png');
  assert.equal(auto.bytes, Math.min(jpg.bytes, png.bytes));
  console.log('Reward screenshot bytes', { auto: auto.bytes, jpg: jpg.bytes, png: png.bytes });
  await play(get + 'a:screenshot("invalid","gif")', /截图格式/);
  for (const target of [undefined, { documentId: JSON.parse(await readFile(join(foreground, 'interfaces', 'Reward.json'), 'utf8')).id }]) {
    const capture = await callTool('uie.debug.screenshot', { target, imageFormat: 'jpeg' }, discovery);
    assert.equal(capture.content[0].mimeType, 'image/jpeg');
    assert.equal(Buffer.from(capture.content[0].data!, 'base64').readUInt16BE(), 0xffd8);
  }
  console.log('Design, runtime, click, captured frames OK');
  await play(get + `local b=${create('B', source)}
    b:run()
    assert(b:get(b:find("ClaimButton").id).properties.Text=="Ready")
    assert(a:get(a:find("ClaimButton").id).properties.Text=="Claimed")
    b:destroy()
    assert(#ui.play.list()==1)
    a:reset()
    assert(a:click(600,410).dispatched)
    assert(a:get(a:find("ClaimButton").id).properties.Text=="Claimed")
    a:stop()
    assert(a:state().state=="design")
    a:reload()
    a:run()
    a:down(600,410)`);
  await play(get + 'a:move(800,510) a:screenshot() a:up() a:drag({x=100,y=100},{x=250,y=250},{duration=50})');
  const partial = await play(get + 'a:screenshot() a:run()', /已经运行/);
  assert.equal(partial.images.length, 1);
  await play(get + 'a:destroy() local b=' + create('A', source) + ' a:state()', /已销毁/);
  console.log('Isolation, reset, reload, pointer, partial error and stale handles OK');
  await play(`local m=ui.play.create("mouse",{project=${JSON.stringify(source)},interface="Mouse"})
    assert(m:tree().nodeCount==4)
    assert(m:find("Absent")==nil)
    assert(m:scripts().source:find("MouseEnter"))
    m:run()
    local id=m:find("Button").id
    m:hover(id)
    assert(m:get(id).properties.Text=="hover")
    m:hover()
    assert(m:get(id).properties.Text=="leave")
    local r=m:scroll(m:find("List").id,0,120)
    assert(r.position.y==120)
    m:wait(20)
    local rect=m:get(id).rect
    m:down(rect.x+5,rect.y+5)
    assert(m:get(id).properties.Text=="down")
    m:move(rect.x+20,rect.y+20)
    assert(m:get(id).properties.Text=="drag")
    m:up()
    assert(m:get(id).properties.Text=="up")
    assert(#m:logs()>0)
    ui.play.destroy("mouse")`);
  await play(get + 'a:run() a:down(600,410) error("interrupt")', /interrupt/);
  await play(get + 'assert(not a:state().pressed)');
  console.log('Query, hover, scroll, drag callbacks and interrupted press OK');
  for (const [name, path] of [['eggy', eggy], ['mini', mini]]) {
    const result = await play(`local a=${create(name, path)}
      a:run()
      if a:state().mode == 'eggy' then
        assert(a:state().width == 1920 and a:state().height == 1080)
        a:down(1890,1040) a:move(1900,1050) a:up()
      end
      assert(a:click(a:find("ClaimBtn").id).dispatched)
      a:screenshot()
      local status = a:find("StatusTxt") or a:find("ClaimBtn")
      return {mode=a:state().mode,text=a:get(status.id).properties.Text}`);
    assert.equal(result.result.text, name === 'mini' ? 'Claimed' : '已领取');
    assert.equal(result.result.mode, name);
  }
  // Another stdio process can use A independently. Normal EOF must release only its own instances.
  const server = resolve(packaged ? join(folder, 'resources') : '.', 'mcp-dist/server.mjs');
  const client = spawn(process.execPath, [server, '--discovery', discovery], { windowsHide: true });
  const lines = createInterface({ input: client.stdout });
  let id = 0;
  async function rpc(name: string, args: object) {
    const next = once(lines, 'line', { signal: AbortSignal.timeout(25000) });
    client.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    const reply = JSON.parse((await next)[0]).result;
    assert.ok(!reply.isError, reply.content[0].text);
    return reply;
  }
  try {
    const guide = await rpc('uie.docs.read', { files: ['skills/ui-cross-platform-migration/SKILL.md'] });
    assert.match(guide.structuredContent.documents[0].content, /editor\.createUI/);
    await rpc('uie.play.execute', { source: 'assert(#ui.play.list()==0) local a=' + create('A', source) });
    const snap = await rpc('uie.play.execute', { source: 'ui.play.get("A"):screenshot("client2")' });
    assert.equal(snap.content[1].type, 'image');
  } finally {
    const exited = once(client, 'exit');
    client.stdin.end();
    await exited;
  }
  assert.equal(await count(), before + 3);
  await play('assert(#ui.play.list()==3) ui.play.destroyAll() assert(#ui.play.list()==0)');
  assert.equal(await count(), before);
  assert.deepEqual(await current(), initial);
  assert.deepEqual(await files(), original);
  assert.deepEqual(await readdir(art), ['Untracked.png']);
  await callTool('uie.runtime.control', { sessionId: initial.sessionId, revision: initial.revision, action: 'stop' }, discovery);
  console.log('Eggy, Mini, read-only, foreground, stdio client separation, EOF and cleanup OK');
} finally { await app.close(); }
