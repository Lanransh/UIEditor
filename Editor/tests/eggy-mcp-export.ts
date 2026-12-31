import assert from 'node:assert/strict';
import type { ElectronApplication } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { createProject } from '../electron/projects';
import { responsiveEggySource } from '../src/shared/eggyView';

export async function checkEggyExport(app: ElectronApplication, root: string, call: (name: string, args?: object) => Promise<any>) {
  const parent = join(root, 'eggy');
  await mkdir(parent);
  const { project } = await createProject(parent, undefined, undefined, 'eggy');
  // Replace the network boundary in this isolated process. Keep the real IPC and Lua checks.
  await app.evaluate(() => {
    const qa = { calls: [] as string[], batch: null as any, conflict: false, interrupted: false, select: false, multiple: false,
      restored: false, uploading: false, stopping: false, pause: false, autoResume: false, expired: false, disconnected: false };
    (globalThis as any).eggyQA = qa;
    globalThis.fetch = async (url, options) => {
      const action = String(url).split('/').at(-1)!;
      const body = JSON.parse(String(options!.body));
      const { taskId } = body;
      qa.calls.push(action);
      if (action === 'target') return Response.json({ projectId: 'kit', mapName: '测试', mapId: 'map', pid: 7,
        prepareCanvas: 1, overwrite: 1, nativeSkin: 1, skinAttributes: 1, viewProtocol: 1, saveVerification: 'reopen' });
      if (action === 'clear-record') {
        if (!body.documentId || !body.editorId || body.mapId !== 'map') throw Error('wrong binding');
        return Response.json({ taskId, state: 'success', phase: 'cleared', message: '已清除当前界面导出记录。' });
      }
      const source = action === 'plan' ? body : qa.batch;
      const uploads = Object.keys(source.images);
      const changes = source.documents.flatMap((doc: any) => doc.attributes.flatMap((row: any) =>
        Object.entries(row.attributes).map(([key, sha256]) => ({
          documentId: doc.documentId, nodeId: row.nodeId, key, sha256, old: 'custom://old', kind: 'replace',
        }))));
      const plan = { changes, uploads, blocked: qa.conflict ? { second: 'conflict' } : {}, protected: {},
        stats: { added: 0, replaced: uploads.length, reused: 0, collected: changes.length, unique: uploads.length,
          recyclable: 0, writes: changes.length, unbinds: 0 },
        repairs: Object.fromEntries(uploads.map(h => [h, { missingIds: ['old'] }])) };
      if (action === 'plan') {
        if (qa.select && !body.canvasIds) return Response.json({ taskId, state: 'failed',
          candidates: { [body.documents[0].documentId]: { name: 'Test', ids: qa.multiple ? ['123', '456'] : ['123'] } } });
        if (qa.select) Object.assign(plan, { adoptions: { [body.documents[0].documentId]: {
          name: 'Test', canvasId: '123', nodes: 1, properties: [], replaceExisting: qa.multiple } } });
        if (qa.interrupted) return Response.json({ taskId, state: 'failed', resumeId: qa.batch.taskId, autoResume: qa.autoResume });
        if (qa.restored) {
          plan.repairs = {};
          plan.stats.reused = uploads.length;
          plan.stats.replaced = 0;
          plan.uploads = [];
        }
        qa.batch = body;
        return Response.json({ taskId, state: 'success', planId: 'frozen', digest: 'digest', plan,
          warnings: { '01234567-89ab-4def-8123-456789abcdef': '未选页面仍引用缺失图片 old' } });
      }
      const batch = qa.batch;
      if (taskId !== batch.taskId || body.mapId !== 'map') throw Error('wrong task');
      if (action === 'verify-save') return Response.json(batch.documents.length === 1
        ? { taskId, state: 'success', phase: 'verified' }
        : { taskId, state: 'success', phase: 'partial', message: '1 个界面核验通过，CollectionUI 待核对',
            warnings: { Collection: 'CollectionUI 位置已变化' } });
      if (qa.uploading && ['apply', 'progress', 'cancel'].includes(action)) {
        if (taskId !== qa.batch.taskId) throw Error('wrong task');
        if (action === 'cancel') qa.stopping = true;
        else if (qa.stopping) {
          qa.uploading = qa.stopping = false;
          return Response.json({ taskId, state: 'failed', phase: 'cancelled', message: '已终止本次上传' });
        }
        return Response.json({ taskId, state: 'running', step: '上传图片 85/266，剩余 181', cancellable: !qa.stopping, stopping: qa.stopping });
      }
      if (action === 'apply' && qa.expired) return Response.json({ detail: '没有对应任务或计划已过期，请重新预检' }, { status: 409 });
      if (action === 'apply' && qa.disconnected) throw Error('lost response');
      if (action === 'apply' && qa.pause)
        return Response.json({ taskId, state: 'unknown', phase: 'paused', plan, uploaded: 1,
          imageSteps: { [uploads[0]]: 'pending' }, uris: { [uploads[0]]: 'custom://test' } });
      if (action === 'apply' && body.planId === 'frozen' && body.digest === 'digest')
        return Response.json({ taskId, state: 'running' });
      if (action !== 'progress' && action !== 'resume') throw Error('unexpected operation');
      const results: any = {}, uris: any = {};
      for (const hash of Object.keys(batch.images)) uris[hash] = 'custom://test';
      for (const doc of batch.documents) {
        results[doc.documentId] = { attributes: doc.attributes.map((r: any) => ({ nodeId: r.nodeId,
          attributes: Object.fromEntries(Object.entries(r.attributes).map(([key, hash]) => [key, uris[String(hash)]])) })) };
        if (batch.documents.length === 2 && doc.name === 'RebirthUI')
          Object.assign(results[doc.documentId], { canvasName: doc.name, replacedCanvasId: '123', record: { ids: ['456'] } });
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
  assert.equal(qa.batch.documents[0].source, responsiveEggySource(before.document));
  assert.equal(qa.batch.documents[0].integration, undefined);
  assert.equal(Object.keys(qa.batch.images).length, 1);
  assert.deepEqual(single.task.plan.repairs[Object.keys(qa.batch.images)[0]].missingIds, ['old']);
  assert.equal(single.repairSummary.uploads, 1);
  assert.equal(single.repairSummary.repairs, 1);
  assert.equal(single.repairSummary.bindings, 1);
  const task = { taskId: single.task.taskId };
  assert.equal((await send({ operation: 'apply', ...task })).task.state, 'running');
  await assert.rejects(send({ operation: 'apply', ...task }), /预检/);
  assert.equal((await send({ operation: 'progress', ...task })).task.phase, 'waitingSave');
  assert.equal((await send({ operation: 'verify-save', ...task })).task.phase, 'verified');
  assert.deepEqual(await state(), before);
  const batch = await send({ operation: 'plan', documentIds: ids });
  assert.deepEqual(batch.pages.map((p: any) => p.documentId), ids);
  const frozen = (await read()).batch;
  assert.equal(frozen.viewBundle.pages.length, 2);
  assert.equal(frozen.documents[1].source, responsiveEggySource(saved));
  task.taskId = batch.task.taskId;
  await send({ operation: 'apply', ...task });
  await app.evaluate(() => { (globalThis as any).eggyQA.interrupted = true; });
  const interrupted = await send();
  assert.equal(interrupted.canApply, false);
  assert.match(interrupted.recovery, /当前设计尚未交付/);
  assert.equal(interrupted.task.taskId, task.taskId);
  const resumed = await send({ operation: 'resume', ...task });
  assert.equal(resumed.task.scripts.length, 3);
  assert.deepEqual(resumed.repairSummary, batch.repairSummary);
  assert.equal(resumed.task.uris[Object.keys(frozen.images)[0]], 'custom://test');
  const verification = (await send({ operation: 'verify-save', ...task })).task;
  assert.equal(verification.phase, 'partial');
  assert.match(verification.warnings.Collection, /位置已变化/);
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { interrupted: false, conflict: true }));
  const blocked = await send({ documentIds: ids });
  assert.equal(blocked.canApply, false);
  await assert.rejects(send({ operation: 'apply', taskId: blocked.task.taskId }), /预检/);
  assert.equal((await read()).calls.filter((key: string) => key === 'apply').length, 2);
  assert.deepEqual(await state(), before);
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { conflict: false, select: true }));
  const unique = await call('uie.execute', { source: 'return editor.ui:export()' });
  assert.equal(unique.result.canApply, true);
  assert.deepEqual((await read()).batch.canvasIds, { [saved.id]: '123' });
  await app.evaluate(() => { (globalThis as any).eggyQA.multiple = true; });
  const choice = await send();
  assert.equal(choice.canApply, false);
  const [uid] = Object.keys(choice.task.candidates);
  assert.deepEqual(choice.task.candidates[uid].ids, ['123', '456']);
  const stale = await send({ canvasIds: { [uid]: '123' } });
  assert.deepEqual((await read()).batch.canvasIds, { [uid]: '123' });
  assert.equal(stale.canApply, true);
  assert.match(stale.task.warnings['replacement-' + uid], /节点 ID 将变化/);
  await mutate('uie.scripts.set', { source: saved.scripts.source });
  await assert.rejects(send({ operation: 'apply', taskId: stale.task.taskId }), /预检/);
  assert.equal((await read()).calls.filter((key: string) => key === 'apply').length, 2);
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { select: false, pause: true, calls: [] }));
  const page = await app.firstWindow();
  const button = (name: string) => page.getByRole('button', { name, exact: true });
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const dialog = document.querySelector('dialog.eggy-export');
      if (dialog?.querySelector('button.import-primary:disabled') &&
          dialog.querySelector('progress[aria-label="正在检查界面初始化和脚本"], progress[aria-label="正在读取原图并生成皮肤图片"]')) {
        observer.disconnect();
        (window as any).sawPreparation = true;
      }
    });
    observer.observe(document.body, { childList: true, attributes: true, subtree: true });
  });
  await button('同步到平台').click();
  await button('核验与恢复').click();
  const dialog = page.getByRole('dialog', { name: '导出到蛋仔' });
  await dialog.locator('button.import-primary:enabled').waitFor();
  assert.equal(await page.evaluate(() => (window as any).sawPreparation), true);
  assert.equal(await dialog.getByRole('progressbar').count(), 0);
  await page.evaluate(() => { window.confirm = () => false; });
  await button('清除当前界面导出记录').click();
  assert.deepEqual((await read()).calls, ['target']);
  await page.evaluate(() => { window.confirm = () => true; });
  await button('清除当前界面导出记录').click();
  await dialog.locator('.eggy-body').getByText('已清除当前界面导出记录。').waitFor();
  await page.evaluate(() => { window.confirm = () => false; });
  await button('导出 UI 和脚本').click();
  await dialog.getByText('新图待核验 1').waitFor();
  await dialog.getByText('01234567-89ab-4def-8123-456789abcdef · 未选页面仍引用缺失图片 old').waitFor();
  assert.deepEqual((await read()).calls, ['target', 'clear-record', 'plan', 'apply']);
  await dialog.getByText(/查看详情 · 1 张图片/).click();
  await dialog.getByText(/旧 ID old/).click();
  await dialog.getByText(/RebirthUI \/ Test .*正常图片/).waitFor();
  await button('取消等待').click();
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await button('重新核验并继续').click();
  await dialog.getByText('已读回绑定 1').waitFor().catch(async error => {
    throw Error(`${error}\n${await dialog.innerText()}\n${(await read()).calls.join(', ')}`);
  });
  assert.deepEqual((await read()).calls.slice(-3), ['apply', 'target', 'resume']);
  await dialog.getByRole('button', { name: '关闭' }).click();
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { interrupted: true, autoResume: true }));
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await button('导出 UI 和脚本').click();
  await dialog.getByText('已读回绑定 1').waitFor();
  assert.deepEqual((await read()).calls.slice(-3), ['target', 'plan', 'resume']);
  await dialog.getByRole('button', { name: '关闭' }).click();
  await app.evaluate(() => { (globalThis as any).eggyQA.autoResume = false; });
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await button('导出 UI 和脚本').click();
  await button('重新核验并继续').waitFor();
  await button('取消等待').click();
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await button('重新核验并继续').click();
  await dialog.getByText(/当前界面尚未导出/).waitFor();
  assert.deepEqual((await read()).calls.slice(-3), ['plan', 'target', 'resume']);
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { interrupted: false, expired: true }));
  await button('导出 UI 和脚本').click();
  await dialog.getByText(/计划已过期/).first().waitFor();
  const expiredId = (await read()).batch.taskId;
  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { expired: false }));
  await button('重新检查').click();
  await button('重新核验并继续').waitFor();
  assert.notEqual((await read()).batch.taskId, expiredId);
  assert.deepEqual((await read()).calls.slice(-3), ['apply', 'plan', 'apply']);
  await button('重新核验并继续').click();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await button('同步到平台').click();
  await button('核验与恢复').click();
  await app.evaluate(() => { (globalThis as any).eggyQA.uploading = true; });
  await button('导出 UI 和脚本').click();
  await button('终止上传').click();
  await dialog.getByText('上传已终止', { exact: true }).first().waitFor();
  assert.deepEqual((await read()).calls.slice(-2), ['cancel', 'progress']);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await button('同步到平台').click();
  const panel = page.getByRole('region', { name: '多选同步项目UI' });
  await panel.getByRole('button', { name: '全选', exact: true }).click();
  await page.evaluate(() => { window.confirm = () => false; });
  await panel.getByRole('button', { name: '开始同步（2）', exact: true }).click();
  await panel.getByText(/队列已暂停/).waitFor();
  await panel.getByText('整批图片统计与保护原因').click();
  await panel.getByText(/查看详情 · 1 张图片/).click();
  await panel.getByText(/旧 ID old/).click();
  await panel.getByText(/RebirthUI \/ Test .*正常图片/).waitFor();
  assert.deepEqual((await read()).calls.slice(-3), ['target', 'plan', 'apply']);
  await panel.getByRole('button', { name: '重新核验并继续' }).click();
  await panel.getByText(/本轮完成 · 2 成功/).waitFor();
  await app.evaluate(() => { (globalThis as any).eggyQA.disconnected = true; });
  await panel.getByRole('button', { name: '开始同步（2）', exact: true }).click();
  await panel.getByRole('button', { name: '继续查询' }).click();
  await panel.getByText(/本轮完成 · 2 成功/).waitFor();
  assert.deepEqual((await read()).calls.slice(-3), ['apply', 'target', 'progress']);
  const rows = panel.locator('.batch-export-item');
  const change = 'RebirthUI 已重建，画布 ID 123 → 456';
  assert.ok((await rows.filter({ hasText: 'RebirthUI' }).innerText()).includes(change));
  assert.ok(!(await rows.filter({ hasText: 'CollectionUI' }).innerText()).includes('已重建'));
  assert.ok((await panel.locator('details > small').first().textContent())?.includes(change));

  await app.evaluate(() => Object.assign((globalThis as any).eggyQA, { uploading: true, disconnected: false }));
  await panel.getByRole('button', { name: '开始同步（2）', exact: true }).click();
  await panel.getByRole('progressbar', { name: '上传图片' }).waitFor();
  assert.match(await panel.locator('.batch-stage').innerText(), /85 \/ 266/);
  await panel.locator('.batch-times [aria-current="step"]').getByText(/上传图片/).waitFor();
  await panel.getByRole('button', { name: '终止上传' }).click();
  await panel.getByText(/本轮完成 · 0 成功/).waitFor();
  assert.deepEqual((await read()).calls.slice(-2), ['cancel', 'progress']);
  const source = saved.scripts.source;
  await mutate('uie.scripts.set', { source: '--'.padEnd(261800 - source.length, 'x') + '\n' + source });
  await mutate('uie.document.save', { relativePath: 'RebirthUI.json' });
  const partial = await send({ operation: 'plan', documentIds: ids });
  assert.equal(partial.canApply, true, JSON.stringify(partial.pages));
  assert.match(partial.pages.find((p: any) => p.documentId === saved.id).reason, /256 KiB/);
  assert.deepEqual((await read()).batch.documents.map((d: any) => d.name), ['CollectionUI']);
  console.log('PASS Eggy MCP and desktop preflight, batch, conflict, recovery and save verification');
}
