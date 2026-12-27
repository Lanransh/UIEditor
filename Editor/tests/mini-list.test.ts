import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { MiniRuntime, verifyMiniView } from '../electron/runtime/mini';
import { readDocument, repairMiniScripts, writeDocument } from '../electron/documents';
import { miniRewardExample } from '../src/editor/miniRewardExample';
import { cloneNode } from '../src/editor/commands';
import { migrateMini } from '../src/editor/miniMigration';
import { projectStrategy } from '../src/editor/roblox';
import { RuntimeMouse } from '../src/editor/runtimeMouse';
import { miniMetrics } from '../src/editor/layout';
import { miniTree } from '../electron/mini/nodes';
import { dim2 } from '../src/shared/uiDocument';
import { getCodeAdapter } from '../electron/code-executor';

const s = projectStrategy('mini'), directory = resolve('native-bin');

test('preview installs only the shared base in a framework and reads the project copy on subsequent runs', async t => {
  const dir = await mkdtemp(resolve(tmpdir(),'mini-base-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const workspace = resolve(dir,'UIEditorWorkspace');
  const framework = resolve(dir,'Code/ServiceNodes/MainStorage/Scripts/Framework');
  const player = resolve(framework,'Client/Player');
  await mkdir(workspace);
  await mkdir(player,{recursive:true});
  await writeFile(resolve(player,'childrenIndex'),'');
  await writeFile(resolve(player,'FCUICompClass.lua'),'-- fixture');
  await writeFile(resolve(framework,'FClient.lua'),'FXLoader:RequireFromParent(script, "Client.Player.FCUICompClass")\n');
  const start = () => MiniRuntime.start(directory,s.createDocument('ShopUI'),[],undefined,workspace);
  const {session} = await start();
  await session.stop();
  const file = resolve(player,'CUIView.lua');
  assert.match(await readFile(file,'utf8'),/UIEditor CUIView/);
  assert.equal((await readFile(resolve(framework,'FClient.lua'),'utf8')).match(/Player\.CUIView/g)?.length,1);
  await assert.rejects(readFile(resolve(dir,'Code/ServiceNodes/StarterGui/childrenIndex')), {code:'ENOENT'});
  await writeFile(file,'error("project base")');
  await assert.rejects(start(),/project base/);
  assert.equal(await readFile(file,'utf8'),'error("project base")');
});

test('migration preserves IDs, old sort order and canvas-relative grid sizing, and leaves plain scrolls alone', async () => {
  const doc = s.createDocument('LegacyUI');
  const scroll = s.createNode('ScrollingFrame'), grid = s.createNode('UIGridLayout');
  const a = s.createNode('Frame'), b = s.createNode('Frame');
  a.name = 'A'; b.name = 'B';
  grid.properties.SortOrder = 'Name';
  grid.properties.FillDirectionMaxCells = 4;
  grid.properties.CellPadding = dim2(12,8);
  grid.properties.CellSize = {x:{scale:0.25,offset:0},y:{scale:0,offset:60}};
  scroll.properties.Size = dim2(300,200);
  scroll.properties.CanvasSize = dim2(600,400);
  scroll.children = [b,grid,a];
  doc.root.children = [scroll,s.createNode('ScrollingFrame')];
  doc.scripts.source = 'local root = ...';
  const original = structuredClone(doc);
  const {document, changes} = migrateMini(doc);
  const [list,plain] = document.root.children;
  assert.deepEqual(doc,original);
  assert.equal(document.id,doc.id);
  assert.equal(list.id,scroll.id);
  assert.deepEqual(list.children.map(n => n.id),[a.id,b.id]);
  assert.deepEqual(list.children[0].properties.Size,dim2(150,60));
  assert.equal(list.properties.ColumnCount,4);
  assert.equal(list.properties.ColumnGap,12);
  assert.equal(list.properties.LineGap,8);
  assert.equal(list.properties.ScrollType,'FLOW_HORIZONTAL');
  assert.equal(list.properties.OverflowType,'BOTH');
  assert.deepEqual(plain,doc.root.children[1]);
  assert.match(changes[0],/VERTICAL/);
  await assert.rejects(verifyMiniView(directory,document),/移植旧逻辑/);
  assert.throws(() => migrateMini({...doc,name:'MainUI'}),/MainUI/);
});

test('legacy migration rounds scaled item and hidden grid sizes to integer offsets', () => {
  const doc = s.createDocument('LegacyUI');
  for (const kind of ['UIListLayout','UIGridLayout']) {
    const scroll = s.createNode('ScrollingFrame'), layout = s.createNode(kind);
    scroll.properties.Size = scroll.properties.CanvasSize = dim2(301,201);
    const item = s.createNode('Frame');
    item.properties.Size = {x:{scale:0.333,offset:0},y:{scale:0.5,offset:0}};
    if (kind === 'UIGridLayout') {
      layout.properties.CellSize = item.properties.Size;
      item.properties.Visible = false;
    }
    scroll.children.push(layout,item);
    doc.root.children.push(scroll);
  }
  const {document} = migrateMini(s.validate(doc));
  for (const list of document.root.children) assert.deepEqual(list.children[0].properties.Size,dim2(100,101));
});

test('Mini preview opens a saved modal, blocks lower input, applies one result and reuses the dialog', async t => {
  const dir = await mkdtemp(resolve(tmpdir(),'mini-modal-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const shop = s.createDocument('ShopUI'), dialog = s.createDocument('ConfirmUI');
  const buy = s.createNode('TextButton'), ok = s.createNode('TextButton');
  shop.root.children.push(buy);
  dialog.root.children.push(ok);
  shop.scripts.integration = shop.scripts.integration.replace('return Preview',`
    function Preview:BindControls()
        self.Root:WaitForChild("TextButton").Click:Connect(function()
            FX.Preview:Open("ConfirmUI",{id=30},function(result) print("paid",result.id) end)
        end)
    end
    return Preview`);
  dialog.scripts.integration = dialog.scripts.integration.replace('return Preview',`
    function Preview:OnOpen(payload) self.item = payload.id end
    function Preview:BindControls()
        self.Root:WaitForChild("TextButton").Click:Connect(function() FX.Preview:Return({id=self.item}) end)
    end
    return Preview`);
  const file = resolve(dir,'interfaces/ConfirmUI/ConfirmUI.json');
  assert.equal(await verifyMiniView(directory,dialog),'CConfirmView');
  await writeDocument(file,dialog,undefined,'mini');
  const {session} = await MiniRuntime.start(directory,shop,[],undefined,dir);
  t.after(() => session.abort());
  let previous:string|undefined;
  for (let i=0;i<2;i++) {
    const frame = await session.command({type:'event',node:buy.id});
    assert.deepEqual(frame.mini?.opened,['ShopUI','ConfirmUI']);
    assert.ok(frame.disabled.includes(buy.id));
    const id = frame.document.root.children[1].children[0].id;
    if (previous) assert.equal(id,previous);
    previous = id;
    assert.deepEqual((await session.command({type:'event',node:buy.id})).logs,[]);
    const result = await session.command({type:'event',node:id});
    assert.deepEqual(result.logs.map(l => l.message),['paid 30']);
    assert.deepEqual(result.mini?.opened,['ShopUI']);
  }
  await session.stop();
  await rm(file.replace('.json','.view.luau'));
  const missing:string[] = [];
  assert.equal((await readDocument(file,'mini',missing)).scripts.source,'');
  await assert.rejects(readDocument(file,'mini'),/缺少/);
  const repaired = await repairMiniScripts(file,missing);
  assert.deepEqual(repaired,dialog);
});

test('opening during close keeps the root and restores the animation target', async t => {
  const doc = miniRewardExample();
  doc.scripts.source = doc.scripts.source.replace('self.items = {}','self.items = {} self:SetAnimationTarget(panel)');
  const {frame,session} = await MiniRuntime.start(directory,doc,[]);
  t.after(() => session.abort());
  assert.equal(frame.mini?.animating,true);
  await session.command({type:'miniTick',seconds:0.5});
  assert.equal((await session.command({type:'hide'})).mini?.accepting,false);
  await session.command({type:'show'});
  await session.command({type:'miniTick',seconds:0.2});
  const end = await session.command({type:'miniTick',seconds:0.5});
  assert.equal(end.document.root.properties.Enabled,true);
  assert.equal(end.mini?.animating,false);
  assert.deepEqual(end.document.root.children[0].properties.Position,doc.root.children[0].properties.Position);
});

test('MCP creates UIList and returns stable template paths and effective settings', async () => {
  const {document} = await getCodeAdapter('mini').execute(directory,s.createDocument('ShopUI'),`
    local n = ui.nodes
    local list = n.create("UIList",{properties={Padding={1,2,3,4},ColumnCount=4}})
    local template = n.create("Frame",{name="Template",properties={Visible=false}})
    n.setTemplates(list.id,{template.id},{[template.id]=0})
    local result = n.getList(list.id)
    assert(result.effective.ColumnCount==0 and result.properties.ColumnCount==4)
    assert(result.templates[1].path=="ScreenGui/Template" and result.templates[1].count==0)
  `);
  const [list,template] = document.root.children;
  assert.deepEqual(list.properties.Padding,[1,2,3,4]);
  assert.equal(list.miniList?.previewCounts?.[template.id],0);
  assert.deepEqual(cloneNode(list).miniList, list.miniList);
  const [copy,source] = cloneNode(document.root).children;
  assert.deepEqual(copy.miniList,{templateNodeIds:[source.id],previewCounts:{[source.id]:0}});
  await getCodeAdapter('mini').execute(directory,s.createDocument('ShopUI'),`
    local n = ui.nodes
    local panel = n.create("Frame")
    local list = n.create("UIList",{parentId=panel.id})
    local template = n.create("Frame",{name="Template",parentId=panel.id})
    n.setTemplates(list.id,{template.id},{[template.id]=3})
    local copy = n.duplicate(panel.id)
    local result = n.getList(copy.children[1].id)
    assert(result.templates[1].count == 3 and result.templates[1].id == copy.children[2].id)
  `);
});

test('native list templates survive disk, retain identity, reject nesting, invalid counts and duplicate siblings', async t => {
  const doc = miniRewardExample();
  const dir = await mkdtemp(resolve(tmpdir(),'mini-list-'));
  t.after(() => rm(dir,{recursive:true,force:true}));
  const path = resolve(dir,'OnlineRewardUI.json');
  await writeDocument(path,doc,undefined,'mini');
  assert.deepEqual(await readDocument(path,'mini'),doc);
  const [, , list,template] = doc.root.children[0].children;
  template.name = 'NewName';
  assert.equal(s.validate(doc).root.children[0].children[2].miniList!.templateNodeIds[0],template.id);
  assert.throws(() => projectStrategy('roblox').validate(doc));
  list.properties.ColumnCount = -1;
  assert.throws(() => s.validate(doc),/ColumnCount/);
  list.properties.ColumnCount = 4;
  template.children.push(s.createNode('UIList'));
  assert.throws(() => s.validate(doc),/RewardList.*NewName/);
  template.children.pop();
  template.name = list.name;
  assert.throws(() => miniTree(doc),/重名/);
  doc.root.children[0].children.pop();
  assert.throws(() => s.validate(doc),/模板无效/);
});

test('flow, pagination, alignment, padding, fold and independent overflow', () => {
  const list = s.createNode('UIList');
  for (let i=0;i<9;i++) {
    const child = s.createNode('Frame');
    child.properties.Size = dim2(170,160);
    list.children.push(child);
  }
  const p = list.properties;
  Object.assign(p,{ScrollType:'FLOW_HORIZONTAL',ColumnCount:4,ColumnGap:20,LineGap:10});
  const metrics = () => miniMetrics(list,761,351);
  assert.deepEqual(metrics().range,{x:0,y:149});
  list.children[2].properties.Visible = false;
  assert.equal(metrics().range.y,0);
  p.FoldInvisibleItems = false;
  p.OverflowType = 'HIDDEN';
  assert.equal(metrics().range.y,0);
  Object.assign(p,{ScrollType:'PAGINATION',LineCount:2,OverflowType:'HORIZONTAL'});
  assert.equal(metrics().rects.get(list.children[8].id)!.x,761);
  Object.assign(p,{ScrollType:'FLOW_VERTICAL',Padding:[1,2,3,4],AutoResizeItem:true});
  assert.equal(metrics().rects.get(list.children[2].id)!.x,191);
  assert.equal(metrics().rects.get(list.children[0].id)!.height,167);
});

test('class mode uses actual Index, suppresses drag clicks, clamps 8/9 and preserves design', async t => {
  for (const count of [0,1,8,9]) {
    const doc = miniRewardExample(count);
    const before = structuredClone(doc);
    const started = await MiniRuntime.start(directory,doc,[]);
    t.after(() => started.session.abort());
    let frame = started.frame;
    const logs:string[] = [];
    const mouse = new RuntimeMouse(() => frame,async c => {
      frame = await started.session.command(c);
      logs.push(...frame.logs.map(l => l.message));
    },s);
    const list = () => frame.document.root.children[0].children[2];
    assert.equal(list().children.length,count);
    assert.equal(miniMetrics(list(),761,351).range.y,count===9 ? 149 : 0);
    if (count === 9) {
      const button = list().children[1].children[3];
      const point = mouse.point(button.children[0].id);
      await mouse.pointer('down',button.id,point);
      await mouse.pointer('move',null,{x:point.x,y:point.y-200});
      await mouse.pointer('up',null,{x:point.x,y:point.y-200});
      assert.deepEqual(list().properties.CanvasPosition,{x:0,y:149});
      assert.deepEqual(logs,[]);
      await mouse.wheel(list().id,{x:0,y:-500});
      for (let i=0;i<2;i++) {
        await mouse.pointer('down',button.id,point);
        await mouse.pointer('up',button.id,point);
      }
      assert.deepEqual(logs,['claim 30']);
      assert.equal(list().children[1].children[3].children[0].properties.Text,'已领取');
      assert.equal(list().children[1].children[3].id,button.id);
      frame = await started.session.command({type:'miniScene',name:'领取失败'});
      await mouse.pointer('down',button.id,point);
      await mouse.pointer('up',button.id,point);
      assert.deepEqual(logs,['claim 30','claim 30']);
      assert.equal(list().children[1].children[3].children[0].properties.Text,'领取');
      await mouse.wheel(list().id,{x:0,y:500});
      frame = await started.session.command({type:'miniScene',name:'8 项'});
      assert.deepEqual(list().properties.CanvasPosition,{x:0,y:0});
      assert.equal(list().children.length,8);
      frame = await started.session.command({type:'miniScene',name:'空列表'});
      assert.equal(list().children.length,0);
    }
    await started.session.stop();
    assert.deepEqual(doc,before);
  }
});

function virtualRank() {
  const doc = s.createDocument('RankUI');
  const list = s.createNode('UIList'), template = s.createNode('TextButton');
  template.properties.Visible = false;
  list.properties.Size = dim2(200,200);
  list.miniList = {templateNodeIds:[template.id]};
  doc.root.children.push(list,template);
  doc.scripts.source = `local V = FX.Class("CRankView","CUIView")
function V:BindControls()
    local list = self.Root:WaitForChild("UIList")
    local template = self.Root:WaitForChild("TextButton")
    list:SetVirtual(template)
    list.NotifyItemRegister:Connect(function(item)
        item.Click:Connect(function() print(item.Title) end)
    end)
    list.NotifyItemRefresh:Connect(function(item,index) item.Title = tostring(index + 10) end)
    list:SetVirtualItemNum(1000)
end
function V:Render() end
return V`;
  return {doc,list};
}

for (const withScale of [false,true]) {
  test('virtual auto-scroll clicks the original logical item ' + (withScale ? 'with UIScale' : 'without components'), async t => {
    const {doc,list} = virtualRank();
    if (withScale) list.children.push(s.createNode('UIScale'));
    const started = await MiniRuntime.start(directory,doc,[]);
    t.after(() => started.session.abort());
    let frame = started.frame;
    const logs:string[] = [];
    const mouse = new RuntimeMouse(() => frame,async c => {
      frame = await started.session.command(c);
      logs.push(...frame.logs.map(l => l.message));
    },s);
    await mouse.scroll(list.id,{y:50});
    assert.deepEqual(frame.document.root.children[0].miniVirtual?.indices,[0,1,2]);
    const point = {x:20,y:175};
    await mouse.pointer('down',null,point);
    await mouse.pointer('up',null,point);
    const current = frame.document.root.children[0];
    assert.deepEqual(current.miniVirtual?.indices,[1,2]);
    assert.deepEqual(logs,['12']);
    assert.equal(mouse.inspect().lists?.[0].instances,2);
    if (withScale) assert.equal(current.children[0].id,list.children[0].id);
  });
}

test('virtual lists allocate only visible items, refresh recycled bindings and reject mixed use', async t => {
  const {doc,list} = virtualRank();
  const {session,frame} = await MiniRuntime.start(directory,doc,[]);
  t.after(() => session.abort());
  const first = frame.document.root.children[0];
  assert.equal(first.children.length,2);
  const end = await session.command({type:'set',node:list.id,property:'CanvasPosition',value:{x:0,y:100000}});
  const last = end.document.root.children[0];
  assert.deepEqual(last.miniVirtual?.indices,[998,999]);
  assert.equal(first.children[1].id,last.children[1].id);
  const click = await session.command({type:'event',node:last.children[1].id});
  assert.deepEqual(click.logs.map(l => l.message),['1009']);
  doc.scripts.source = doc.scripts.source.replace('list:SetVirtual(template)','local item=template:Clone() item.Parent=list list:SetVirtual(template)');
  await assert.rejects(verifyMiniView(directory,doc),/SetVirtual/);
});
