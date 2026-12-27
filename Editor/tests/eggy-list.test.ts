import test from 'node:test';
import { join, resolve } from 'node:path';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { caseFile, listDocumentAssets, saveDocumentBundle, writeDocument } from '../electron/documents';
import { itemId } from '../src/shared/eggyCases';
import { preflightEggy } from '../electron/runtime/eggy';
import { RuntimeManager } from '../electron/runtime/manager';
import type { RuntimeFrame } from '../src/shared/runtime';
import assert from 'node:assert/strict';
import { projectStrategy } from '../src/editor/roblox';
import { documentCommand } from '../src/editor/commands';
import { prepareEggy } from '../src/shared/eggyExport';

const strategy = projectStrategy('eggy');
test('场景重选还原数据，运行中切尺寸保留状态与会话', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = strategy.createDocument('Shop');
  const label = strategy.createNode('EUITextLabel');
  doc.root.children.push(label);
  doc.scripts.source = doc.scripts.source.replace('function CShopView:Render(state, config)', `function CShopView:Render(state, config)
    local manager = game:GetService("Players").LocalPlayer.PlayerGui.EuiManager
    state.gold = (state.gold or 0) + 1
    self.Root:GetChildren()[1].Text = state.gold .. "/" .. manager:GetDeviceResolution().x`);
  doc.scripts.integration = doc.scripts.integration.replace('preview:OnReady()', `preview.Scenarios = { Rich={Config={},State={gold=9}}, Poor={Config={},State={gold=1}} }
    preview:OnReady()`);
  const {session,frame} = await runtime.start('eggy',doc,async () => []);
  assert.deepEqual(frame.scenes, ['Poor','Rich']);
  for (const name of ['Poor','Rich','Rich']) {
    const next = await runtime.command(session,{type:'scene', name}) as RuntimeFrame;
    assert.equal(next.document.root.children[0].properties.Text, name === 'Poor' ? '2/1920' : '10/1920');
  }
  const resized = await runtime.command(session,{type:'viewport',width:2340,height:1080}) as RuntimeFrame;
  assert.equal(resized.scene,'Rich');
  assert.equal(resized.document.canvas.width,2340);
  assert.equal(resized.document.root.children[0].properties.Text,'10/1920');
  const replay = await runtime.command(session,{type:'scene',name:'Rich'}) as RuntimeFrame;
  assert.equal(replay.document.root.children[0].properties.Text,'10/2340');
  await runtime.stop(session);
  doc.scripts.integration = 'local w = game:GetService("World")\nlocal create = w.CreateUnit\ncreate(w, "EUIImage", {})';
  await assert.rejects(runtime.start('eggy', doc, async () => []), /Shop.*CreateUnit.*Clone/);
});
test('导出试运行按页隔离，脚本异常和未执行首次刷新均阻断当前页', async () => {
  const dir = resolve('native-bin');
  const broken = strategy.createDocument('NoClaim');
  broken.scripts.source = broken.scripts.source.replace('function CNoClaimView:BindControls()',
    'function CNoClaimView:BindControls() assert(self.Root:FindFirstChild("Claim"), "Panel/Claim")');
  await assert.rejects(preflightEggy(dir,broken), /NoClaim.*interface:.*Panel\/Claim/);
  const missing = strategy.createDocument('Missing');
  missing.scripts.integration = 'return {}';
  await assert.rejects(preflightEggy(dir,missing), /Missing.*首次刷新/);
  const doc = strategy.createDocument('Good');
  await preflightEggy(dir,doc);
  assert.equal(doc.root.properties.Visible,true);
});

test('显隐动画保留最后意图，忽略旧回调并在关闭中禁止点击', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = strategy.createDocument('Popup');
  const button = strategy.createNode('EUIButton');
  button.properties.TouchEnabled = true;
  doc.root.children.push(button);
  doc.scripts.source = doc.scripts.source.replace('function CPopupView:BindControls()', `function CPopupView:BindControls()
    local b = self.Root:GetChildren()[1]
    self:SetAnimationTarget(b)
    self:BindClick(b,function() print("once") end)`);
  const {session,frame} = await runtime.start('eggy',doc,async () => []);
  const run = async (cmd: Parameters<RuntimeManager['command']>[1]) => await runtime.command(session,cmd) as RuntimeFrame;
  assert.equal(frame.animation?.time,.5);
  const first = frame.animation!.token;
  assert.equal((await run({type:'show'})).animation?.token, first);
  await run({type:'hide'});
  await run({type:'show'});
  await run({type:'hide'});
  const closing = await run({type:'animationEnd',token:first});
  assert.equal(closing.animation?.time,.2);
  assert.equal(closing.document.root.properties.Visible,true);
  assert.deepEqual((await run({type:'event',node:button.id})).logs,[]);
  await run({type:'show'});
  const again = await run({type:'animationEnd',token:closing.animation!.token});
  assert.equal(again.animation?.open,true);
  assert.equal((await run({type:'animationEnd',token:first})).animation?.token,again.animation?.token);
  await run({type:'animationEnd',token:again.animation!.token});
  assert.deepEqual((await run({type:'event',node:button.id})).logs.map(log=>log.message),['once']);
  const last = await run({type:'hide'});
  assert.equal((await run({type:'animationEnd',token:last.animation!.token})).document.root.properties.Visible,false);
});

test('商城只消费当前弹窗的一次明确确认，缺页和取消后恢复输入', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const shop = strategy.createDocument('Shop'), dialog = strategy.createDocument('Confirm');
  const buy = strategy.createNode('EUIButton'), yes = strategy.createNode('EUIButton');
  for (const button of [buy,yes]) button.properties.TouchEnabled = true;
  shop.root.children.push(buy);
  dialog.root.children.push(yes);
  shop.scripts.integration = `local root, View, owner = ...
local preview = View.New(owner)
preview:OnReady()
preview:Show()
local buy = root:GetChildren()[1]
local gold = 100
buy.ButtonText = tostring(gold)
preview:BindClick(buy, function()
    owner:OpenPage("Confirm", { productId=37 }, function(result)
        if result.confirmed and result.productId == 37 then
            gold = gold - 5
            buy.ButtonText = tostring(gold)
        end
    end)
end)
return preview`;
  dialog.scripts.integration = `local root, View, owner = ...
assert(owner.Params.productId == 37)
local preview = View.New(owner)
preview:OnReady()
preview:Show()
preview:BindClick(root:GetChildren()[1], function()
    owner:ReturnResult({productId=owner.Params.productId,confirmed=true})
end)
return preview`;
  let missing = true;
  const {session} = await runtime.start('eggy',shop,async () => [],undefined,async name => {
    if (missing) throw Error('missing');
    assert.equal(name,'Confirm');
    return { document:dialog, skins:[] };
  });
  const click = async (node:string) => await runtime.command(session,{type:'event',node}) as RuntimeFrame;
  assert.match((await click(buy.id)).logs[0].message,/Shop.*Confirm.*missing/);
  missing = false;
  const opened = await click(buy.id);
  assert.deepEqual(opened.pageStack,['Shop','Confirm']);
  assert.ok(opened.disabled.includes(buy.id));
  assert.deepEqual((await click(buy.id)).pageStack,['Shop','Confirm']);
  const wide = await runtime.command(session,{type:'viewport',width:2340,height:1080}) as RuntimeFrame;
  assert.equal(wide.document.canvas.width,2340);
  assert.deepEqual(wide.pageStack,['Shop','Confirm']);
  const cancel = await runtime.command(session,{type:'hide'}) as RuntimeFrame;
  assert.equal(cancel.document.root.children[0].properties.ButtonText,'100');
  await click(buy.id);
  const confirmed = await click(yes.id);
  assert.deepEqual(confirmed.pageStack,['Shop']);
  assert.equal(confirmed.document.root.children[0].properties.ButtonText,'95');
  assert.equal((await click(yes.id)).document.root.children[0].properties.ButtonText,'95');
});

test('测试文件随界面改名，损坏、重复和旧修订不会覆盖原件', async () => {
  await mkdir('test-results',{recursive:true});
  const dir = await mkdtemp('test-results/cases-');
  const doc = strategy.createDocument('Before');
  const list = strategy.createNode('EUIListView');
  const button = strategy.createNode('EUIButton');
  doc.root.children.push(list,button);
  const path = join(dir,'interfaces','Before','Before.json');
  await writeDocument(path,doc);
  const item = {listId:list.id,businessId:37,path:['Buy']};
  const entry = {name:'购买',steps:[{action:'click',item}]};
  const file = {version:1,cases:[entry]};
  await caseFile(path,doc,{base:'missing',file});
  await assert.rejects(caseFile(path,doc,{base:'missing',file}),/版本冲突/);
  const {base} = await caseFile(path,doc);
  await assert.rejects(caseFile(path,doc,{base,file:{version:1,cases:[entry,entry]}}),/重复/);
  assert.equal((await listDocumentAssets(dir)).length,1);
  doc.name = 'After';
  const moved = await saveDocumentBundle(path,doc);
  assert.deepEqual((await caseFile(moved.path,doc)).file,file);
  const broken = join(dir,'interfaces','After','After.tests.json');
  await writeFile(broken,'{');
  await assert.rejects(caseFile(moved.path,doc,{base,file}),/保留原件/);
  assert.equal(await readFile(broken,'utf8'),'{');
  const frame = {document:doc,logs:[],disabled:[],businessIds:{row:37}};
  assert.throws(()=>itemId(frame,item),/未命中/);
  list.children.push({...strategy.createNode('EUILayout'),id:'row',children:[{...button,id:'copy',name:'Buy'}]});
  assert.equal(itemId(frame,item),'copy');
  list.children[0].children.push({...button,id:'copy2',name:'Buy'});
  assert.throws(()=>itemId(frame,item),/多义/);
});

function fixture() {
  const doc = strategy.createDocument('Lists');
  const lists = ['First','Second'].map((name,i) => {
    const list = strategy.createNode('EUIListView');
    list.name = name;
    list.eggyList = { templateNodeIds: ['header','row'], previewCounts: { header: 1, row: i ? 2 : 4 } };
    return list;
  });
  const sources = ['row','header'].map(id => {
    const node = strategy.createNode('EUILayout');
    node.id = node.name = id;
    node.properties.Visible = false;
    return node;
  });
  doc.root.children.push(...lists, ...sources);
  return { doc, lists, sources };
}
test('共享隐藏源、改名、重排、撤销重做、旧尺寸与导出隔离', async () => {
  const {doc, lists} = fixture();
  assert.deepEqual(doc.canvas, { width:1920, height:1080 });
  doc.canvas = { width:1280, height:720 };
  for (const key of ['BackgroundImage','BackgroundOpacity','ListviewGravity','BounceEnabled']) delete lists[1].properties[key];
  Object.assign(lists[0].properties, { BackgroundOpacity:0, BounceEnabled:false });
  assert.deepEqual(strategy.validate(JSON.parse(JSON.stringify(doc))), doc);
  const cmd = documentCommand('重排', old => {
    const next = structuredClone(old);
    next.root.children[2].name = 'Renamed';
    next.root.children[0].eggyList!.templateNodeIds.reverse();
    next.root.children[0].eggyList!.previewCounts!.header = 0;
    return next;
  }, strategy);
  const after = cmd.execute(doc);
  assert.equal(after.root.children[0].eggyList!.previewCounts!.row, 4);
  assert.equal(after.root.children[1].eggyList!.previewCounts!.row, 2);
  assert.deepEqual(cmd.undo(after), doc);
  assert.deepEqual(cmd.execute(doc), after);
  const without = structuredClone(after);
  without.root.children.forEach(n => delete n.eggyList);
  assert.deepEqual((await prepareEggy(after, [], 'p')).snapshot, without);
});
test('无效配置、删除共享模板与循环依赖在提交前报错', () => {
  const {doc, lists, sources} = fixture();
  const invalid: Record<string, number>[] = [{ row:-1 }, { row:.5 }, { row:2**53 }, { extra:0 }];
  for (const counts of invalid) {
    lists[0].eggyList!.previewCounts = counts;
    assert.throws(() => strategy.validate(doc), /previewCounts/);
  }
  delete lists[0].eggyList!.previewCounts;
  lists[0].properties.ListviewGravity = 6;
  assert.throws(() => strategy.validate(doc), /ListviewGravity/);
  lists[0].properties.ListviewGravity = 0;
  doc.root.children.splice(2,1);
  assert.throws(() => strategy.validate(doc), /First.*row[\s\S]*Second.*row/);
  doc.root.children = sources;
  sources.forEach((n,i) => {
    n.children = [lists[i]];
    lists[i].eggyList = {templateNodeIds: [sources[1-i].id]};
  });
  assert.throws(() => strategy.validate(doc), /循环/);
});
