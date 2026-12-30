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
import { executeCode, getCodeAdapter } from '../electron/code-executor';
import { eggyLayout, eggySize } from '../src/editor/eggy';

const strategy = projectStrategy('eggy');
test('AutomaticSize 制作、旧版加载、网格换轴与导出', async () => {
  const { document } = await executeCode(getCodeAdapter('eggy'), resolve('native-bin'), strategy.createDocument('Atlas'), 'luau', `
    local list = ui.nodes.create("EUIListLayout", {properties={AutomaticSize=true}})
    local grid = ui.nodes.create("EUIGridLayout", {parentId=list.id})
    ui.nodes.setProperties(grid.id, {AutomaticSize=true, Size=Vector2.new(320,120),
      CellSize=Vector2.new(100,55), CellPadding=Vector2.new(10,10)})
    for i=1,4 do ui.nodes.create("EUILayout", {parentId=grid.id}) end
  `);
  const doc = strategy.validate(JSON.parse(JSON.stringify(document)));
  const list = doc.root.children[0], grid = list.children[0];
  assert.deepEqual(eggySize(list), {x:400,y:120});
  grid.children[0].properties.Visible = false;
  assert.equal(eggySize(list).y,55);
  grid.properties.FillDirection = 1;
  assert.equal(eggySize(grid).x,210);
  grid.properties.FillDirectionMaxCells = 1;
  assert.equal(eggySize(grid).x,320);
  grid.properties.CellPadding = {x:20,y:0};
  assert.equal(eggySize(grid).x,340);
  const exported = (await prepareEggy(doc, [], 'p')).snapshot.root.children[0];
  assert.equal(exported.properties.AutomaticSize,true);
  assert.equal(exported.children[0].properties.AutomaticSize,true);
  assert.deepEqual(exported.children[0].properties.Size,{x:320,y:120});
  grid.properties.AutomaticSize = 1;
  assert.throws(() => strategy.validate(doc), /AutomaticSize/);
  delete grid.properties.AutomaticSize;
  delete list.properties.AutomaticSize;
  const old = strategy.validate(doc).root.children[0];
  assert.equal(old.properties.AutomaticSize,false);
  assert.equal(old.children[0].properties.AutomaticSize,false);
});

test('Lua 网格嵌套、间距变化、手动布局与列表换轴', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = strategy.createDocument('Grid');
  const list = strategy.createNode('EUIListLayout'), grid = strategy.createNode('EUIGridLayout');
  list.properties.AutomaticSize = true;
  Object.assign(grid.properties, {AutomaticSize:true, Size:{x:320,y:0}, CellSize:{x:100,y:55}, CellPadding:{x:10,y:10}});
  for (let i = 0; i < 4; i++) grid.children.push(strategy.createNode('EUILayout'));
  list.children.push(grid);
  doc.root.children.push(list);
  doc.scripts.integration = `local FX = require("common.Framework.FShared")
local Preview = FX.Class("CGridPreview", "CGridView")
function Preview:BindUIData()
    local root = self.Root
    local list = root:GetChildren()[1]
    local grid = list:GetChildren()[1]
    assert(list.Size.y == 120 and grid:GetChildren()[1].Size.x == 100)
    grid.CellPadding = Vector2.New(10,20)
    assert(list.Size.y == 130)
    grid.AutoLayout = false
    grid:GetChildren()[4].Visible = false
    assert(grid.Size.y == 130)
    grid:ApplyLayout()
    assert(list.Size.y == 55)
    grid.AutoLayout = true
    grid.FillDirection = 1
    assert(grid.Size.x == 320)
    grid.CellSize = Vector2.New(80,55)
    list.FillDirection = 0
    assert(list.Size.x == 260)
end
return Preview`;
  const {frame} = await runtime.start('eggy',doc,async () => []);
  assert.deepEqual(frame.document.root.children[0].properties.Size,{x:260,y:55});
});

test('动态武器图鉴：标题独占行、隐藏单项克隆、清空与滚动范围刷新', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = strategy.createDocument('Atlas');
  const view = strategy.createNode('EUIListView'), flow = strategy.createNode('EUIListLayout');
  const card = strategy.createNode('EUIButton'), title = strategy.createNode('EUITextLabel');
  Object.assign(view.properties,{Size:{x:320,y:140}});
  Object.assign(flow.properties,{Size:{x:320,y:0}, FillDirection:0, Wraps:true, AutomaticSize:true, Padding:{x:10,y:10}});
  Object.assign(card.properties,{Visible:false, Size:{x:100,y:55}});
  Object.assign(title.properties,{Visible:false, Size:{x:320,y:35}});
  doc.root.children.push(view,card,title);
  view.children.push(flow);
  doc.scripts.source = doc.scripts.source.replace('function CAtlasView:Render(state, config)', `function CAtlasView:Render(state, config)
    local list, weapon, heading = table.unpack(self.Root:GetChildren())
    local content = list:GetChildren()[1]
    for _,child in ipairs(content:GetChildren()) do child:RemoveFromParent() end
    for i,kind in ipairs(state.items or {}) do
        local item = (kind == "title" and heading or weapon):Clone(true,content)
        item.LayoutOrder, item.Visible = i,true
        if kind == "title" then item.Text = "分类"..i else item.ButtonText = "剑"..i end
    end
    list:ScrollToPercent(100,0,false)
    assert(list:GetScrollPercent() == (content.Size.y > 140 and 100 or 0))`);
  doc.scripts.integration = doc.scripts.integration.replace('return Preview', `Preview.Scenarios = {
      Full={Config={},State={items={"title",1,2,3,4,"title",5,6}}},
      Small={Config={},State={items={"title",1,2}}},
      Empty={Config={},State={items={}}}
    }
    return Preview`);
  const {session,frame} = await runtime.start('eggy',doc,async () => []);
  assert.deepEqual(frame.document.root.children[0].children[0].properties.Size,{x:320,y:0});
  for (const [name,height] of [['Full',275],['Small',100],['Empty',55],['Full',275]] as const) {
    const next = await runtime.command(session,{type:'scene',name}) as RuntimeFrame;
    const content = next.document.root.children[0].children[0];
    assert.deepEqual(content.properties.Size,{x:320,y:height});
    assert.equal(next.scrolls?.[0].position,Math.max(0,height-140));
    if (name === 'Empty') assert.equal(content.children.length,0);
    if (name !== 'Full') continue;
    assert.equal(content.children.length,8);
    const rects = eggyLayout(content,320,height);
    assert.deepEqual(content.children.map(n => rects.get(n.id)!.y),[0,45,45,45,110,175,220,220]);
    assert.equal(eggySize(content).y,height);
    content.children[4].properties.Visible = false;
    assert.equal(eggySize(content).y,210);
    content.children[1].properties.Size = {x:101,y:65};
    assert.equal(eggySize(content).y,285);
  }
});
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
  doc.scripts.integration = doc.scripts.integration.replace('return Preview', `Preview.Scenarios = { Rich={Config={},State={gold=9}}, Poor={Config={},State={gold=1}} }
    return Preview`);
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
test('导出试运行按页隔离，脚本异常和未返回预览类均阻断当前页', async () => {
  const dir = resolve('native-bin');
  const broken = strategy.createDocument('NoClaim');
  broken.scripts.source = broken.scripts.source.replace('function CNoClaimView:BindControls()',
    'function CNoClaimView:BindControls() assert(self.Root:FindFirstChild("Claim"), "Panel/Claim")');
  await assert.rejects(preflightEggy(dir,broken), /NoClaim.*interface:.*Panel\/Claim/);
  const missing = strategy.createDocument('Missing');
  missing.scripts.integration = 'return {}';
  await assert.rejects(preflightEggy(dir,missing), /Missing.*预览类/);
  missing.scripts.integration = `local FX = require("common.Framework.FShared")
local Preview = FX.Class("CMissingPreview", "CMissingView")
return Preview.New({})`;
  await assert.rejects(preflightEggy(dir,missing), /Missing.*预览类/);
  const doc = strategy.createDocument('Good');
  const icon = strategy.createNode('EUIImage');
  doc.root.imageResources = [{kind:'image', key:'RewardIcon', assetId:'coin'}];
  icon.imageFields = {Image:'RewardIcon'};
  doc.root.children.push(icon);
  doc.scripts.source = doc.scripts.source.replace('function CGoodView:BindControls()',
    'function CGoodView:BindControls() assert(self.Root:GetAttribute("RewardIcon"))');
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
  shop.scripts.integration = `local FX = require("common.Framework.FShared")
local Preview = FX.Class("CShopPreview", "CShopView")
function Preview:BindUIData()
    local owner = self:GetOwner()
    local buy = self.Root:GetChildren()[1]
    local gold = 100
    buy.ButtonText = tostring(gold)
    self:BindClick(buy, function()
        owner:OpenPage("Confirm", { productId=37 }, function(result)
            if result.confirmed and result.productId == 37 then
                gold = gold - 5
                buy.ButtonText = tostring(gold)
            end
        end)
    end)
end
return Preview`;
  dialog.scripts.integration = `local FX = require("common.Framework.FShared")
local Preview = FX.Class("CConfirmPreview", "CConfirmView")
function Preview:BindUIData()
    local owner = self:GetOwner()
    assert(owner.Params.productId == 37)
    self:BindClick(self.Root:GetChildren()[1], function()
        owner:ReturnResult({productId=owner.Params.productId,confirmed=true})
    end)
end
return Preview`;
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
