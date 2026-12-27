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
    if (name === 'CollectionUI') {
      const id = find('Claim').id;
      const {result} = await mutate('uie.runtime.control',{action:'readTests'});
      assert.equal(result.base,'missing');
      const file = {version:1,cases:[{name:'首次领取',scene:'九件武器',steps:[
        {action:'click',id,dispatched:true},
        {action:'assert',id,disabled:true},
        {action:'click',id,dispatched:false},
      ],expectedActions:[{name:'ClaimCollection',payload:{weaponId:'demo_1'},count:1}]}]};
      const saved = await mutate('uie.runtime.control',{action:'saveTests',base:result.base,file});
      assert.deepEqual(saved.result.file,file);
    }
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
      const list = find('WeaponList');
      assert.equal(list.children.length, 0);
      assert.deepEqual(list.eggyList.templateNodeIds, [find('HeaderTemplate').id, find('RowTemplate').id]);
      assert.equal(find('HeaderTemplate').properties.Visible, false);
      assert.equal(find('RowTemplate').properties.Visible, false);
      for (const [scene, headers, rows, count] of [
        ['空图鉴',0,0,0], ['九件武器',1,3,9], ['分组五加三',2,3,8], ['四件武器',1,1,4],
        ['空图鉴',0,0,0], ['全部未解锁',1,3,9], ['逆序九件',1,3,9],
      ]) {
        const change = await mutate('uie.runtime.control', { action:'scene', scene });
        assert.equal(change.runtimeSessionId, run.runtimeSessionId);
        assert.ok(change.result.ok, JSON.stringify(change.result));
        const { node } = await call('uie.nodes.get', {id:list.id, view:'runtime', depth:2});
        assert.equal(node.children.length, headers + rows);
        assert.equal(node.children.filter(n => n.name.startsWith('Header')).length, headers);
        const cards = node.children.flatMap(n => n.children).filter(n => n.name.startsWith('Card'));
        const valid = cards.filter(n => n.properties.Visible);
        assert.equal(valid.length, count);
        assert.ok(cards.every(n => n.properties.Visible === n.properties.TouchEnabled));
        if (scene === '九件武器' || scene === '逆序九件') {
          const id = valid[scene === '九件武器' ? 8 : 0].id;
          assert.equal((await mutate('uie.runtime.click',{ id })).dispatched, true);
          const claim = { id:find('Claim').id };
          const result = await mutate('uie.runtime.click', claim);
          assert.match(JSON.stringify(result.result.logs), /ClaimCollection demo_9/);
          assert.equal((await mutate('uie.runtime.click', claim)).dispatched, false);
        }
      }
      await mutate('uie.runtime.control', {action:'scene', scene:'九件武器'});
      const rows = (await call('uie.nodes.get', {id:list.id, view:'runtime', depth:2})).node.children;
      const card = row => rows.find(n => n.name === row).children.find(n => n.name === 'Card1').id;
      const tap = async id => {
        const down = await mutate('uie.runtime.drag', {id, phase:'down', from:{x:.5,y:.5}});
        assert.ok(down.dispatched,JSON.stringify(down));
        const up = await mutate('uie.runtime.drag', {id, phase:'up'});
        assert.ok(up.dispatched,JSON.stringify(up));
      };
      const title = async () => (await call('uie.nodes.get', {id:find('Detail').children.find(n=>n.name==='Title').id, view:'runtime'})).node.properties.Text;
      await mutate('uie.runtime.scroll', {id:list.id, to:{y:0}});
      await tap(card('Row1'));
      assert.equal(await title(),'寒霜剑');
      const drag = await mutate('uie.runtime.drag', {id:list.id, from:{x:.12,y:.82}, to:{x:.12,y:.12}});
      assert.ok(drag.position.y > 0 && drag.position.y === drag.range.y, JSON.stringify(drag));
      assert.equal(await title(),'寒霜剑');
      await tap(card('Row3'));
      assert.equal(await title(),'流云剑');
      console.log('Last card touch', drag.position, await title());
      const isolated = await mutate('uie.runtime.control',{action:'runTest',caseName:'首次领取'});
      const {screenshot,...report} = isolated.result;
      assert.ok(report.success,JSON.stringify(report).slice(0,1000));
      assert.ok(screenshot.length>1000);
      assert.equal(report.counts[0].actual,1);
      assert.equal(await title(),'流云剑');
      const diagnostics = await call('uie.debug.get_diagnostics');
      assert.equal(diagnostics.runtimeSessionId,run.runtimeSessionId);
      assert.ok(!diagnostics.layout.issues.some(issue => issue.type === 'listOverlap' || issue.type === 'blocked'));
      assert.ok(!diagnostics.layout.issues.some(issue => issue.type === 'textOverflow' && issue.path.endsWith('/Mystery')));
      console.log('Collection diagnostics',diagnostics.layout.issues.map(issue => [issue.path,issue.type]));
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
