import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { RuntimeManager } from '../electron/runtime/manager';
import { projectStrategy } from '../src/editor/roblox';
import { emptyScripts } from '../src/shared/uiDocument';
import { rewardExample } from '../src/editor/scriptExample';

const mini = projectStrategy('mini');
const assets = async () => [];
const manager = () => new RuntimeManager(resolve('native-bin'), () => {});

test('Mini executes Lua 5.4 in isolation, binds a click and keeps state only in the session', async t => {
  const runtime = manager();
  t.after(() => runtime.abort());
  const doc = mini.createDocument('Counter');
  const button = mini.createNode('TextButton'), label = mini.createNode('TextLabel');
  doc.root.children.push(button, label);
  doc.scripts.source = `
    assert(_VERSION == "Lua 5.4" and not os and not io and not require and not debug and not js and not load)
    local root = ...
    assert(root == _G.FX.Loader:PlayerGui("Counter"))
    local button = root:WaitForChild("TextButton")
    local label = root:FindFirstChild("TextLabel")
    local removed = button.Click:Connect(function() error("disconnected") end)
    removed:Disconnect()
    button.Click:Connect(function()
      label.Title = tostring(tonumber(label.Title) + 1)
      button.Enabled = false
      print("clicked")
    end)
    return label`;
  doc.scripts.integration = 'local root, label = ...; label.Title = "41"';
  const { session, frame } = await runtime.start('mini', doc, assets);
  assert.equal(frame.document.root.children[1].properties.Text, '41');
  const resized = await runtime.command(session, { type: 'set', node: label.id, property: 'TextSize', value: 30 });
  assert.ok('document' in resized);
  assert.equal(resized.document.root.children[1].properties.TextSize, 30);
  const click = () => runtime.command(session, { type: 'event', node: button.id });
  await runtime.command(session, { type: 'hide' });
  assert.deepEqual((await click()).logs, []);
  await runtime.command(session, { type: 'show' });
  const next = await click();
  assert.ok('document' in next);
  assert.equal(next.document.root.children[1].properties.Text, '42');
  assert.deepEqual(next.disabled, [button.id]);
  assert.equal(next.logs[0].message, 'clicked');
  assert.deepEqual((await click()).logs, []);
  assert.notEqual(label.properties.Text, '42');
  await runtime.stop(session);
  assert.equal(runtime.active, false);
});

test('platform switching rejects stale commands and Eggy has no fallback', async t => {
  const runtime = manager();
  t.after(() => runtime.abort());
  const first = await runtime.start('roblox', rewardExample(), assets);
  const legacy = mini.createDocument('Legacy');
  legacy.scripts = emptyScripts(legacy.name);
  const second = await runtime.start('mini', legacy, assets);
  assert.deepEqual(second.frame.document.scripts, legacy.scripts);
  await assert.rejects(runtime.command(first.session, { type: 'hide' }), /已结束/);
  await runtime.stop(first.session);
  assert.equal(runtime.active, true);
  await runtime.stop(second.session);
  await assert.rejects(runtime.start('eggy', {}, assets), /EggyUI/);
  assert.equal(runtime.active, false);
  const pending = runtime.start('mini', mini.createDocument(), assets);
  runtime.abort();
  await assert.rejects(pending, /已取消/);
});

test('Mini script errors and loops terminate the worker and allow a fresh start', async t => {
  const runtime = manager();
  t.after(() => runtime.abort());
  const doc = mini.createDocument();
  doc.scripts.source = 'error("bad source")';
  await assert.rejects(runtime.start('mini', doc, assets), /bad source/);
  doc.scripts.source = 'while true do end';
  await assert.rejects(runtime.start('mini', doc, assets), /超时/);
  await runtime.start('mini', mini.createDocument(), assets);
  assert.equal(runtime.active, true);
});
