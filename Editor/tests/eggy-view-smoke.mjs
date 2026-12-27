// Opt-in preview and bundled guide check. Uses a copy, never connects to Kit.
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { _electron as electron } from 'playwright';

assert.ok(process.env.EGGY_WORKSPACE, 'Set EGGY_WORKSPACE to the Egg_Z1 UIEditorWorkspace');
await mkdir('test-results', { recursive: true });
const root = await mkdtemp(resolve('test-results/view-'));
const workspace = join(root, 'UIEditorWorkspace');
const runtime = join(root, 'runtime');
await cp(process.env.EGGY_WORKSPACE, workspace, { recursive: true });
const env = { ...process.env, UI_EDITOR_USER_DATA: runtime, UI_EDITOR_OPEN_WORKSPACE: workspace, UI_EDITOR_BACKGROUND: '1' };
delete env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ env, ...(env.UIE_EXE ? { executablePath: env.UIE_EXE } : { args: ['.'] }) });
try {
  const page = await app.firstWindow();
  await page.getByRole('button', { name: '运行', exact: true }).waitFor({ timeout: 30000 });
  const discovery = JSON.parse(await readFile(join(runtime, 'ui-editor-automation.json'), 'utf8'));
  async function call(name, args = {}) {
    const reply = await fetch('http://127.0.0.1:' + discovery.port + '/call', { method: 'POST',
      headers: { authorization: 'Bearer ' + discovery.token, 'content-type': 'application/json' },
      body: JSON.stringify({ name, arguments: args }) });
    const result = await reply.json();
    assert.ok(result.ok, result.error);
    return result.value;
  }
  async function mutate(name, args) {
    const { sessionId, revision, workspacePath } = await call('uie.editor.get_state');
    assert.equal(workspacePath, workspace);
    return call(name, { sessionId, revision, ...args });
  }
  for (const file of ['presentation-contract', 'script-contract-example', 'ui-authoring', 'runtime-api', 'coding-standards']) {
    const path = 'Docs/' + file + '.md';
    assert.equal(await readFile(join(workspace, path), 'utf8'), await readFile(join('../ProjectTypes/Eggy', path), 'utf8'));
  }
  for (const name of ['RebirthUI', 'CollectionUI']) {
    await mutate('uie.document.open', { relativePath: name + '/' + name + '.json' });
    const { document } = await call('uie.editor.get_state', { detail: 'full' });
    const collect = node => [node, ...node.children.flatMap(collect)];
    const find = key => collect(document.root).find(node => node.name === key);
    const run = await mutate('uie.runtime.control', { action: 'run' });
    assert.ok(run.result.ok, JSON.stringify(run.result));
    if (name === 'RebirthUI') {
      const live = async key => (await call('uie.nodes.get', { id: find(key).id, view: 'runtime' })).node.properties;
      assert.equal((await live('ConfirmBtn')).Disabled, true);
      assert.equal((await live('CloseMark')).Visible, false);
      assert.match((await live('Close')).NormalImage, /^data:image\/png/);
      await mutate('uie.runtime.click', { id: find('PaidPurchaseBtn').id });
      assert.equal((await live('ConfirmBtn')).Disabled, false);
      await mutate('uie.runtime.click', { id: find('ConfirmBtn').id });
      assert.equal((await live('ConfirmBtn')).Disabled, true);
    } else {
      const scroll = await mutate('uie.runtime.scroll', { id: find('WeaponList').id, to: { y: 100 } });
      console.log('Collection scroll', scroll.position, scroll.range);
      assert.ok(scroll.position.y > 0);
    }
    const shot = await call('uie.debug.screenshot', { imageFormat: 'png' });
    await writeFile(join(root, name + '.png'), Buffer.from(shot.data, 'base64'));
    await mutate('uie.runtime.control', { action: 'stop' });
    assert.deepEqual((await call('uie.editor.get_state', { detail: 'full' })).document, document);
    console.log('PASS', name, root);
  }
} finally {
  await app.evaluate(({ app }) => app.exit(0)).catch(() => {});
  await app.close();
}
