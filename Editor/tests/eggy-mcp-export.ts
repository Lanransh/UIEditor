import assert from 'node:assert/strict';
import type { ElectronApplication } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createProject } from '../electron/projects';

export async function checkEggyExport(app: ElectronApplication, root: string, call: (name: string, args?: object) => Promise<any>) {
  const parent = join(root, 'eggy');
  await mkdir(parent);
  const { project } = await createProject(parent, undefined, undefined, 'eggy');
  // Replace the network boundary in this isolated process. Keep the real IPC and Lua checks.
  await app.evaluate(() => {
    const qa = { calls: [] as string[], batch: null as any, conflict: false, interrupted: false, select: false };
    (globalThis as any).eggyQA = qa;
    globalThis.fetch = async (url, options) => {
      const action = String(url).split('/').at(-1)!;
      const body = JSON.parse(String(options!.body));
      const { taskId } = body;
      qa.calls.push(action);
      if (action === 'target') return Response.json({ projectId: 'kit', mapName: '测试', mapId: 'map', pid: 7,
        overwrite: 1, nativeSkin: 1, skinAttributes: 1, viewProtocol: 1 });
      const plan = { changes: [], blocked: qa.conflict ? { second: 'conflict' } : {} };
      if (action === 'plan') {
        if (qa.select && !body.canvasIds) return Response.json({ taskId, state: 'failed',
          candidates: { [body.documents[0].documentId]: { name: 'Test', ids: ['123'] } } });
        if (qa.interrupted) return Response.json({ taskId, state: 'failed', resumeId: qa.batch.taskId });
        qa.batch = body;
        return Response.json({ taskId, state: 'success', planId: 'frozen', digest: 'digest', plan });
      }
      const batch = qa.batch;
      if (taskId !== batch.taskId || body.mapId !== 'map') throw Error('wrong task');
      if (action === 'apply' && body.planId === 'frozen' && body.digest === 'digest')
        return Response.json({ taskId, state: 'running' });
      if (action !== 'progress' && action !== 'resume') throw Error('unexpected operation');
      const results: any = {}, uris: any = {};
      for (const hash of Object.keys(batch.images)) uris[hash] = 'custom://test';
      for (const doc of batch.documents) {
        results[doc.documentId] = { attributes: doc.attributes.map((r: any) => ({ nodeId: r.nodeId,
          attributes: Object.fromEntries(Object.entries(r.attributes).map(([key, hash]) => [key, uris[String(hash)]])) })) };
      }
      const scripts = [{ cls: 'CUIView', sha256: batch.viewBundle.sha256 }, ...batch.viewBundle.pages]
        .map(row => ({ ...row, target: row.sha256, readback: row.sha256 }));
      return Response.json({ taskId, state: 'success', phase: 'waitingSave', plan, scripts, uris, results });
    };
  });
  await call('uie.project.open', { path: project.path });
  const state = () => call('uie.editor.get_state', { detail: 'full' });
  const mutate = async (name: string, args: object) => {
    const { sessionId, revision } = await state();
    return call(name, { sessionId, revision, ...args });
  };
  const send = (args = {}) => call('uie.document.export', args);
  const read = () => app.evaluate(() => (globalThis as any).eggyQA);
  const ids = [];
  for (const name of ['CollectionUI', 'RebirthUI']) {
    await mutate('uie.document.new', { name });
    if (name === 'RebirthUI') {
      const made = await mutate('uie.code.execute', { language: 'luau', source: `
local button = ui.nodes.create("EUIButton", {name="Test",properties={Size=Vector2.new(120,60)}})
local skin = ui.skins.create({name="Test",width=120,height=60})
local box = skin.nodes.create("Frame",{properties={Size=UDim2.fromScale(1,1)}})
ui.skins.bind(button.id,skin.id,{{imageId=skin.setSource("正常图片",box.id),key="正常图片",field="NormalImage"}})
` });
      assert.ok(made.success, JSON.stringify(made));
    }
    ids.push((await mutate('uie.document.save', { relativePath: name + '.json' })).documentId);
  }
  const saved = (await state()).document;
  await mutate('uie.scripts.set', { source: saved.scripts.source.replace('function ', '-- unsaved\nfunction ') });
  const before = await state();
  const single = await send();
  assert.equal(single.canApply, true);
  assert.equal(single.operation, 'plan');
  const qa = await read();
  assert.deepEqual(qa.calls, ['target', 'plan']);
  assert.equal(qa.batch.documents[0].source, before.document.scripts.source);
  assert.equal(qa.batch.documents[0].integration, undefined);
  assert.equal(Object.keys(qa.batch.images).length, 1);
  const task = { taskId: single.task.taskId, mapId: single.target.mapId };
  await assert.rejects(send({ operation: 'apply', ...task, mapId: 'other' }), /地图/);
  assert.equal((await send({ operation: 'apply', ...task })).task.state, 'running');
  await assert.rejects(send({ operation: 'apply', ...task }), /预检/);
  assert.equal((await send({ operation: 'progress', ...task })).task.phase, 'waitingSave');
  assert.deepEqual(await state(), before);
  const batch = await send({ operation: 'plan', documentIds: ids });
  assert.deepEqual(batch.pages.map((p: any) => p.documentId), ids);
  const frozen = (await read()).batch;
  assert.equal(frozen.viewBundle.pages.length, 2);
  assert.equal(frozen.documents[1].source, saved.scripts.source);
  task.taskId = batch.task.taskId;
  await send({ operation: 'apply', ...task });
  await app.evaluate(() => { (globalThis as any).eggyQA.interrupted = true; });
  const interrupted = await send();
  assert.equal(interrupted.canApply, false);
  assert.equal(interrupted.task.taskId, task.taskId);
  assert.equal((await send({ operation: 'resume', ...task })).task.scripts.length, 3);
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { interrupted: false, conflict: true }));
  const blocked = await send({ documentIds: ids });
  assert.equal(blocked.canApply, false);
  await assert.rejects(send({ operation: 'apply', taskId: blocked.task.taskId, mapId: 'map' }), /预检/);
  assert.equal((await read()).calls.filter((key: string) => key === 'apply').length, 2);
  assert.deepEqual(await state(), before);
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { conflict: false, select: true }));
  const choice = await send();
  assert.equal(choice.canApply, false);
  const [uid] = Object.keys(choice.task.candidates);
  assert.deepEqual(choice.task.candidates[uid].ids, ['123']);
  const stale = await send({ canvasIds: { [uid]: '123' } });
  assert.deepEqual((await read()).batch.canvasIds, { [uid]: '123' });
  assert.equal(stale.canApply, true);
  await mutate('uie.scripts.set', { source: saved.scripts.source });
  await assert.rejects(send({ operation: 'apply', taskId: stale.task.taskId, mapId: 'map' }), /预检/);
  assert.equal((await read()).calls.filter((key: string) => key === 'apply').length, 2);
  console.log('PASS Eggy MCP single, batch, conflict and recovery');
}
