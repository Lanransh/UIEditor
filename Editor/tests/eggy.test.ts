import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve, join } from 'node:path';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { LuaFactory } from 'wasmoon';
import { eggyBase } from '../src/shared/eggyView';
import { eggyBatch, prepareEggy } from '../src/shared/eggyExport';
import { readDocument, writeDocument } from '../electron/documents';
import { RuntimeManager } from '../electron/runtime/manager';
import { adaptedDocument, adaptFields, updateMargins } from '../src/editor/eggyAdapt';
import { allNodes, type Vector2 } from '../src/shared/uiDocument';
import { projectStrategy } from '../src/editor/roblox';
import type { RuntimeFrame } from '../src/shared/runtime';

const se = projectStrategy('eggy');
test('Egg_Z1 实际 FX 组件注册、画布隔离、失败清理与重新挂载', { skip: !process.env.EGGY_FRAMEWORK }, async t => {
  const lua = await new LuaFactory().createEngine();
  t.after(() => lua.global.close());
  const modules: Record<string, string> = { 'client.UI.Generated.CUIView': eggyBase };
  for (const name of ['common.Framework.Shared.Core.FXEvent', 'common.Framework.Shared.Object.FXObject',
    'client.Framework.Client.Player.FCPlayerCompClass', 'client.Framework.Client.Player.FCUICompClass'])
    modules[name] = await readFile(join(process.env.EGGY_FRAMEWORK!, name.replaceAll('.', '/') + '.lua'), 'utf8');
  for (const name of ['Rebirth', 'Collection']) {
    const page = name + 'UI';
    const doc = await readDocument(join(process.env.EGGY_FRAMEWORK!, '../../UIEditorWorkspace/interfaces', page, page + '.json'));
    modules['client.UI.Generated.C' + name + 'View'] = doc.scripts.source;
  }
  lua.global.set('sources', modules);
  await lua.doString(`
    game = { GenerateGUID = function() return "test" end }
    local cache = {}
    function require(path)
        if not cache[path] then cache[path] = assert(load(assert(sources[path]), path, "t"))() end
        return cache[path]
    end
    local FX = require("common.Framework.Shared.Object.FXObject")
    cache["common.Framework.FShared"] = FX
    local player = FX.BaseObject.New()
    local roots = {{Name="SGTK_1"}, {Name="RebirthUI"}, {Name="CollectionUI"}}
    local screen = { GetChildren = function() return roots end }
    function player:GetPlayerNode()
        return { PlayerGui = { EuiManager = { GetRootNode = function() return screen end } } }
    end
    local active = 0
    for _, name in ipairs({"Rebirth", "Collection"}) do
        local base = require("client.UI.Generated.C" .. name .. "View")
        local class = FX.Class(name, base)
        function class:BindControls()
            active = active + 1
            self:TrackConnection({Disconnect = function() active = active - 1 end})
        end
        function class:Render() self.count = (self.count or 0) + 1 end
        player:AddComponent(name)
    end
    player:CallAllCompMethod("OnReady")
    local a = player:RequireComponent("CRebirthUIComp")
    local b = player:RequireComponent("CCollectionUIComp")
    a:Show()
    assert(a.Root == roots[2] and b.Root == roots[3] and not b.Root.Visible)
    assert(active == 2 and a.count == 1 and b.count == 1)
    table.insert(roots, {Name="RebirthUI"})
    assert(not pcall(a.RefreshUI, a))
    table.remove(roots)
    player:RemoveComponent("Rebirth")
    assert(active == 1 and not roots[2].Visible)
    local broken = player:AddComponent("Rebirth")
    function broken:BindUIData() error("data") end
    assert(not pcall(broken.OnReady, broken) and active == 1)
    player:RemoveComponent("Rebirth")
    player:AddComponent("Rebirth"):OnReady()
    assert(active == 2)
    player:Dtor()
    assert(active == 0)
  `);
});
test('CUIView 只初始化一次，重开不重复绑定，销毁恢复透明度并释放连接', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('TestUI');
  const button = se.createNode('EUIButton');
  button.properties.Opacity = .5;
  doc.root.children.push(button);
  doc.scripts.integration = `
    assert(select("#", ...) == 0)
    local FX = require("common.Framework.FShared")
    local Preview = FX.Class("CTestPreview", "CTestView")
    local View = Preview.Super
    function Preview:Ctor(owner)
        View.Ctor(self, owner)
        local root = self:GetRootNode()
        local b = root:GetChildren()[1]
        local renders, disposed = 0, 0
        function View:BindControls()
            self:BindClick(b, function() print("click") end)
            self:TrackCleanup(function() disposed = disposed + 1 end)
        end
        function View:BindUIData() self:RefreshUI() end
        function View:Render()
            renders = renders + 1
            self:SetButtonEnabled(b, false)
            assert(b.Disabled and not b.TouchEnabled and b.Opacity == .3)
            self:SetButtonEnabled(b, true)
        end
        local first = View.New(owner)
        first:OnReady()
        assert(not root.Visible and first:GetCompName() == "CTestUIComp")
        first:OnReady()
        first:Show()
        assert(renders == 1)
        first:Hide()
        first:Show()
        assert(renders == 2 and b.Opacity == .5)
        first:Dtor()
        first:Dtor()
        assert(disposed == 1 and not root.Visible)
    end
    return Preview
  `;
  for (let i = 0; i < 2; i++) {
    const { session } = await runtime.start('eggy', doc, async () => []);
    const frame = await runtime.command(session, { type: 'event', node: button.id }) as RuntimeFrame;
    assert.deepEqual(frame.logs.map(log => log.message), ['click']);
    await runtime.stop(session);
  }
  doc.scripts.integration = 'require("io")';
  await assert.rejects(runtime.start('eggy', doc, async () => []), /预览不支持/);
});
test('蛋仔指南按业务状态控制领取，未收到回执时仍可操作', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const guide = await readFile('../ProjectTypes/Eggy/Docs/script-contract-example.md', 'utf8');
  const scripts = [...guide.matchAll(/```lua\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  assert.equal(scripts.length, 3);
  const doc = se.createDocument('RewardUI');
  const panel = se.createNode('EUILayout');
  panel.name = 'Panel';
  doc.root.children.push(panel);
  for (const [name, type] of [['ClaimBtn', 'EUIButton'], ['TitleTxt', 'EUITextLabel'], ['StatusTxt', 'EUITextLabel']]) {
    panel.children.push({ ...se.createNode(type), name });
  }
  doc.scripts = { source: scripts[0], integration: scripts[1] };
  let { session, frame } = await runtime.start('eggy', doc, async () => []);
  const child = (state: RuntimeFrame, name: string) => state.document.root.children[0].children.find(n => n.name === name)!;
  const click = async (name: string) => {
    const node = child(frame, name).id;
    const send = (event: 'InputBegan' | 'InputEnded') =>
      runtime.command(session, { type: 'mouse', event, node, x: 960, y: 720, dx: 0, dy: 0, button: 0 });
    await send('InputBegan');
    return await send('InputEnded') as RuntimeFrame;
  };
  assert.equal(child(frame, 'StatusTxt').properties.Text, '可领取');
  const claimed = await click('ClaimBtn');
  assert.deepEqual(claimed.logs.map(log => log.message), ['Claim online_5']);
  assert.equal(child(claimed, 'StatusTxt').properties.Text, '已领取');
  assert.equal(child(claimed, 'ClaimBtn').properties.Disabled, true);
  assert.deepEqual((await click('ClaimBtn')).logs, []);
  await runtime.stop(session);

  const legacy = await readFile('tests/fixtures/eggy-legacy-reward.md', 'utf8');
  const [source, integration] = [...legacy.matchAll(/```lua\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  doc.scripts.source = source;
  doc.scripts.integration = integration
    .replace(/CRewardPreview:Ctor\(root\)\r?\nCRewardPreview:OnReady\(\)/, `
    CRewardPreview:Dtor()
    CRewardPreview:Ctor(root)
    CRewardPreview:OnReady()
    CRewardPreview:Dtor()
    CRewardPreview:Dtor()
    assert(not CRewardPreview.Panel.Visible)
    CRewardPreview:OnReady()
  `.trim())
    .replace('return CRewardPreview', `
    CRewardPreview.State = { status = "Locked" }
    CRewardPreview:RefreshUI()
    assert(CRewardPreview.ClaimBtn.Disabled and CRewardPreview.StatusTxt.Text == "未达成")
    CRewardPreview:Hide()
    assert(not CRewardPreview.Panel.Visible)
    CRewardPreview.State = { status = "Claimable", error = "请重试" }
    CRewardPreview:Show()
    assert(CRewardPreview.Panel.Visible)
    function CRewardPreview:OnUIAction(action, payload)
        print(action, payload.entryId)
    end
  `);
  ({ session, frame } = await runtime.start('eggy', doc, async () => []));
  assert.equal(child(frame, 'StatusTxt').properties.Text, '请重试');
  for (let i = 0; i < 2; i++) {
    assert.deepEqual((await click('ClaimBtn')).logs.map(log => log.message), ['Claim online_5']);
  }
  await runtime.stop(session);
});

test('蛋仔 SE 接入支持销毁、初始化失败回滚和重新挂载', async t => {
  const guide = await readFile('tests/fixtures/eggy-legacy-reward.md', 'utf8');
  const [source] = [...guide.matchAll(/```lua\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  const client = await readFile('tests/fixtures/eggy-reward-client.lua', 'utf8');
  const lua = await new LuaFactory().createEngine();
  t.after(() => lua.global.close());
  await lua.doString(`
    local view = (function()
        ${source}
    end)()
    local function require(name)
        assert(name == "client.RewardView")
        return view
    end
    local RewardUI = (function()
        ${client}
    end)()
    local click
    local clickConnections = 0
    local button = { OnClicked = {} }
    function button:GetAttribute(key)
        assert(key == "正常图片")
        return "reward-image"
    end
    function button.OnClicked:Connect(callback)
        click = callback
        clickConnections = clickConnections + 1
        return { Disconnect = function() clickConnections = clickConnections - 1 end }
    end
    local status = {}
    local panel = { TitleTxt = {}, StatusTxt = status, ClaimBtn = button }
    local root = { Panel = panel }
    function root:FindFirstChild(name) return self[name] end
    panel.FindFirstChild = root.FindFirstChild
    local rewardClient = { connections = 0, requests = 0, state = { status = "Claimable" } }
    function rewardClient:GetConfig(entryId)
        assert(entryId == "online_5")
        return { entryId = entryId, title = "在线 5 分钟奖励" }
    end
    function rewardClient:GetState(entryId)
        assert(entryId == "online_5")
        return self.state
    end
    function rewardClient:Subscribe(entryId, callback)
        assert(entryId == "online_5")
        self.connections = self.connections + 1
        self.notify = callback
        return { Disconnect = function() self.connections = self.connections - 1 end }
    end
    function rewardClient:RequestClaim(entryId)
        assert(entryId == "online_5")
        self.requests = self.requests + 1
    end

    RewardUI.Destroy()
    panel.Visible = true
    panel.ClaimBtn = nil
    local ok, reason = pcall(RewardUI.Init, root, rewardClient, "online_5")
    assert(not ok and string.find(reason, "缺少 Panel.ClaimBtn", 1, true))
    assert(panel.Visible == false, "缺少子节点时应隐藏已找到的面板")
    assert(rewardClient.connections == 0 and clickConnections == 0)
    panel.ClaimBtn = button

    rewardClient.state = { status = "Invalid" }
    ok, reason = pcall(RewardUI.Init, root, rewardClient, "online_5")
    assert(not ok and string.find(reason, "未知奖励状态"))
    assert(rewardClient.connections == 0 and clickConnections == 0 and not panel.Visible)

    rewardClient.state = { status = "Claimable" }
    RewardUI.Init(root, rewardClient, "online_5")
    assert(button.NormalImage == "reward-image")
    local previousNotify = rewardClient.notify
    local previousClick = click
    rewardClient.notify({ status = "Claimed" })
    click()
    assert(rewardClient.requests == 0)
    assert(status.Text == "已领取")
    RewardUI.Destroy()
    RewardUI.Destroy()
    assert(rewardClient.connections == 0 and clickConnections == 0 and not panel.Visible)
    RewardUI.Init(root, rewardClient, "online_5")
    previousNotify({ status = "Locked" })
    previousClick()
    click()
    assert(rewardClient.requests == 1)
    assert(rewardClient.connections == 1 and clickConnections == 1)
    assert(panel.Visible and status.Text == "可领取")
    RewardUI.Destroy()
  `);
});

test('棋格模板的窗口、独立关闭、操作按钮和数据刷新遵循展示契约', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  for (const name of ['小型窗口', '中型窗口', '大型窗口', '关闭按钮', '操作按钮', '标题栏', '进度条']) {
    const doc = await readDocument('../ProjectTypes/Eggy/TemplateStyles/多彩棋格风格/template-references/' + name + '.json');
    const probe = name === '标题栏' ? 'self:Render({title = "新标题"})'
      : name === '进度条' ? `
        self:Render({current = 5, target = 0})
        assert(self.Fill.Percent == 0 and self.Value.Text == "-- / --")
        self:Render({current = 0, target = 10})
        assert(self.Fill.Percent == 0)
        self:Render({current = 5, target = 10})
        assert(self.Fill.Percent == 50)
        self:Render({current = 12, target = 10})
        assert(self.Fill.Percent == 100 and self.Value.Text == "12 / 10")
        self:Render({current = 3, target = 4})
      ` : 'Preview.Super.OnReady(self)';
    doc.scripts.integration = doc.scripts.integration.replace('return Preview', `
      function Preview:OnReady()
        Preview.Super.OnReady(self)
        ${probe}
      end
      return Preview`);
    const renders = allNodes(doc.root).flatMap(n => n.skinBinding?.images.map(({ key, field }) => ({
      node: n.id, key, field, png: 'data:image/png;base64,' + Buffer.from(n.id).toString('base64'),
    })) ?? []);
    assert.ok(renders.length);
    const { session, frame } = await runtime.start('eggy', doc, async () => [], async () => renders);
    for (const image of renders)
      assert.equal(allNodes(frame.document.root).find(n => n.id === image.node)!.properties[image.field!], image.png);
    const group = frame.document.root.children[0];
    if (name === '标题栏') {
      const title = group.children.find(n => n.name === 'TitleSurface')!.children.find(n => n.name === 'TitleText')!;
      assert.equal(title.properties.Text, '新标题');
    } else if (name === '进度条') {
      assert.equal(group.children.find(n => n.name === 'Fill')!.properties.Percent, 75);
    } else {
      const buttons = group.children.filter(n => n.className === 'EUIButton');
      assert.equal(buttons.length, name === '操作按钮' ? 6 : 1);
      for (const button of buttons) {
        const clicked = await runtime.command(session, { type: 'event', node: button.id }) as RuntimeFrame;
        assert.deepEqual(clicked.logs.map(log => log.message), ['模板预览: ' + button.name.replace(/Btn$/, '')]);
        assert.equal(clicked.document.root.children[0].properties.Visible, !name.endsWith('窗口'));
      }
    }
    await runtime.stop(session);
  }
});

test('SE node schema, independent vectors, layout and file round trip', async t => {
  const doc = se.createDocument('Panel');
  for (const type of Object.keys(se.nodes).slice(1)) doc.root.children.push(se.createNode(type));
  assert.equal(doc.root.children.length, 15);
  for (const { properties: p } of doc.root.children) {
    assert.deepEqual([p.TouchEnabled, p.SwallowTouchEnabled, p.TouchDragEnabled, p.LocalZOrder], [false, true, false, 0]);
  }
  const [panel, image] = doc.root.children;
  panel.properties.Position = { x: 100, y: 200 };
  assert.deepEqual(image.properties.Position, { x: 960, y: 540 });
  assert.deepEqual(se.layout(doc.root, 1280, 720).get(panel.id), { x: -100, y: 370, width: 400, height: 300, scale: 1 });
  assert.equal(se.canParent(panel, doc.root), false);
  assert.throws(() => projectStrategy('roblox').validate(doc));
  const dir = await mkdtemp(join(tmpdir(), 'uie-eggy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'Panel.json');
  await writeDocument(path, doc);
  assert.deepEqual(await readDocument(path), doc);
  panel.properties.LocalZOrder = .5;
  assert.throws(() => se.validate(doc), /LocalZOrder/);
  panel.properties.LocalZOrder = 2;
  panel.properties.ButtonText = 'bad';
  assert.throws(() => se.validate(doc), /属性/);
});

test('框架速查的图片示例支持模拟换图和空值恢复', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const guide = await readFile('../ProjectTypes/Eggy/Docs/ui-framework.md', 'utf8');
  const [view, data] = [...guide.matchAll(/```lua\r?\n([\s\S]*?)```/g)].map(match => match[1]);
  const doc = se.createDocument('ShopUI');
  const icon = se.createNode('EUIImage');
  icon.name = 'Icon';
  doc.root.imageResources = [
    { key: 'Gem', kind: 'image', assetId: 'Gem.png' },
    { key: 'Default', kind: 'image', assetId: 'Default.png' },
  ];
  icon.imageFields = { Image: 'Default' };
  doc.root.children.push(icon);
  doc.scripts.source = doc.scripts.source.replace('return CShopView', view + '\nreturn CShopView');
  doc.scripts.integration = `local FX = require("common.Framework.FShared")
    local Preview = FX.Class("CShopPreview", "CShopView")
    ${data}
    function Preview:OnReady()
        Preview.Super.OnReady(self)
        assert(self.Icon.Image == self.Root:GetAttribute("Gem"))
        self.State.icon = ""
        self:RefreshUI()
    end
    return Preview`;
  const { frame } = await runtime.start('eggy', doc, async () => [], async () => [
    { node: doc.root.id, key: 'Gem', png: 'gem' },
    { node: doc.root.id, key: 'Default', png: 'placeholder' },
  ]);
  assert.equal(frame.document.root.children[0].properties.Image, 'placeholder');
});

test('蛋仔运行时拒绝脚本拼出的图片地址及非当前会话引用', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Direct');
  const icon = se.createNode('EUIImage');
  doc.root.children.push(icon);
  for (const expr of ['"Gem"', '"cust" .. "om://123"', '"data:" .. "image/png;base64,AAAA"', '"skin:" .. "//other"']) {
    doc.scripts.source = `local root = ...; root:FindFirstChild("${icon.name}").Image = ${expr}; return root`;
    await assert.rejects(runtime.start('eggy', doc, async () => []), /GetAttribute/);
  }
});

test('离线皮肤按模板隔离同名键，动态按钮复用并清除已领取图', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('SkinTemplates');
  const a = se.createNode('EUIButton'), b = se.createNode('EUIButton');
  a.name = 'A'; b.name = 'B';
  doc.root.children.push(a, b);
  doc.scripts.integration = '';
  doc.scripts.source = `
    local root = ...
    local a,b = root:FindFirstChild("A"), root:FindFirstChild("B")
    local button = game:GetService("World"):CreateUnit("EUIButton", {Parent=root,Name="Dynamic",TouchEnabled=true})
    assert(b:GetAttribute("已领取图片") == nil)
    button.NormalImage = assert(a:GetAttribute("正常图片"))
    button.DisableImage = assert(a:GetAttribute("已领取图片"))
    button.OnClicked:Connect(function()
      button.NormalImage = assert(b:GetAttribute("正常图片"))
      button.DisableImage = assert(a:GetAttribute("禁用图片"))
      button.Disabled = true
    end)
    return root`;
  const png = (name: string) => 'data:image/png;base64,' + Buffer.from(name).toString('base64');
  const { frame, session } = await runtime.start('eggy', doc, async () => [], async () => [
    { node: a.id, key: '正常图片', png: png('green') }, { node: b.id, key: '正常图片', png: png('red') },
    { node: a.id, key: '已领取图片', png: png('claimed') }, { node: a.id, key: '禁用图片', png: png('locked') },
  ]);
  const button = frame.document.root.children[2];
  assert.equal(button.properties.NormalImage, png('green'));
  assert.equal(button.properties.DisableImage, png('claimed'));
  const update = await runtime.command(session, { type: 'event', node: button.id }) as RuntimeFrame;
  const after = update.document.root.children[2].properties;
  assert.equal(after.NormalImage, png('red'));
  assert.equal(after.DisableImage, png('locked'));
  assert.equal(doc.root.children.length, 2);
});

test('SE Lua dynamic nodes, overlap, capture, parent transform, hide and stop', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Probe');
  doc.canvas = { width: 1280, height: 720 };
  const panel = se.createNode('EUILayout');
  panel.properties.Scale = { x: 2, y: 2 };
  doc.root.children.push(panel);
  doc.scripts.source = `
    assert(not os and not io and not require and not debug and not js and not load)
    local root = game:GetService("Players").LocalPlayer.PlayerGui.EuiManager:GetRootNode()
    local panel = root:FindFirstChild("EUILayout")
    local world = game:GetService("World")
    for i=1,2 do
      local n = world:CreateUnit("EUITextLabel", {Parent=panel, Name="N"..i, TouchEnabled=true,
        Position=Vector2.New(100,80), TouchDragEnabled=i==2, LocalZOrder=i})
      n.OnClicked:Connect(function() print(n.Name, "click") end)
      n.OnTouchEnded:Connect(function(info) print(n.Name, "end", info.EndedPosition.y) end)
    end
    return panel
  `;
  doc.scripts.integration = 'local root, panel = ...; assert(panel.Parent == root)';
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const [lower, upper] = frame.document.root.children[0].children;
  const send = async (event: 'InputBegan' | 'InputChanged' | 'InputEnded', x = 500, y = 300) =>
    await runtime.command(session, { type: 'mouse', event, x, y, node: upper.id, hits: [upper.id, lower.id], dx: 0, dy: 0, button: 0 }) as RuntimeFrame;
  await send('InputBegan');
  assert.deepEqual((await send('InputEnded')).logs.map(l => l.message), ['N2 end 420', 'N2 click']);
  await runtime.command(session, { type: 'set', node: upper.id, property: 'SwallowTouchEnabled', value: false });
  await send('InputBegan');
  assert.deepEqual((await send('InputEnded')).logs.map(l => l.message), ['N2 end 420', 'N2 click', 'N1 end 420', 'N1 click']);
  await send('InputBegan');
  await send('InputChanged', 550, 290);
  const end = await send('InputEnded', 560, 260);
  assert.deepEqual(end.document.root.children[0].children[1].properties.Position, { x: 130, y: 100 });
  assert.deepEqual(end.logs.map(l => l.message), ['N2 end 460', 'N1 end 460']);
  await runtime.command(session, { type: 'hide' });
  await send('InputBegan');
  assert.deepEqual((await send('InputEnded')).logs, []);
  await runtime.stop(session);
  assert.equal(panel.children.length, 0);
});
test('same probe as SE CLI, touch filtering, transparent blocker and drag endpoint', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Probe');
  doc.canvas = { width: 1280, height: 720 };
  doc.scripts.integration = '';
  doc.scripts.source = await readFile('tests/eggy-probe.lua', 'utf8');
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const nodes = frame.document.root.children;
  const touch = async (index: number, event: 'InputBegan' | 'InputEnded', x = 640, y = 360) => {
    const hits = nodes.slice(index, index + 2).map(n => n.id);
    return (await runtime.command(session, { type: 'mouse', event, node: hits[0], hits, x, y, button: 0, dx: 0, dy: 0 })) as RuntimeFrame;
  };
  for (const [index, clicks] of [[0, ['Block']], [2, ['Pass', 'Lower2']], [4, ['Lower3']]] as const) {
    await touch(index, 'InputBegan');
    const end = await touch(index, 'InputEnded');
    assert.deepEqual(end.logs.filter(l => l.message.endsWith(' click')).map(l => l.message.split(' ')[1]), clicks);
  }
  const set = (property: string, value: number | boolean) => runtime.command(session, { type: 'set', node: nodes[0].id, property, value });
  await set('Opacity', 0);
  assert.match((await touch(0, 'InputBegan')).logs.at(-1)!.message, /Block · UI 已吞触/);
  await touch(0, 'InputEnded');
  await set('Visible', false);
  assert.match((await touch(0, 'InputBegan')).logs.at(-1)!.message, /Lower1 · UI 已吞触/);
  await touch(0, 'InputEnded');
  await touch(6, 'InputBegan', 1024, 360);
  const end = await touch(6, 'InputEnded', 1064, 330);
  assert.deepEqual(end.document.root.children[6].properties.Position, { x: 1064, y: 390 });
  assert.equal(end.logs.some(l => l.message.endsWith(' click')), false);
});

test('SE table uses insertion order and max sizes across rows without resizing cells', () => {
  const table = se.createNode('EUITableLayout');
  const [a, b] = [se.createNode('EUILayout'), se.createNode('EUILayout')];
  table.children.push(a, b);
  a.properties.LayoutOrder = 5;
  for (const row of table.children) row.children.push(se.createNode('EUIImage'), se.createNode('EUIButton'));
  a.children[0].properties.Size = { x: 210, y: 90 };
  const rects = se.layout(table, 640, 360);
  assert.equal(rects.get(b.id)?.y, 96);
  assert.equal(rects.get(a.children[1].id)?.x, 216);
  assert.equal(rects.get(b.children[1].id)?.x, 216);
  assert.equal(rects.get(b.children[0].id)?.width, 200);
});

test('inventory example swaps occupied slots, moves into empty slots, restores invalid drops and records actions', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('Bag');
  doc.scripts.integration = '';
  doc.scripts.source = await readFile('src/editor/eggyInventory.lua', 'utf8');
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const board = frame.document.root.children[0];
  const title = board.children.find(n => n.name === 'Title')!;
  assert.equal(title.properties.GradientEnabled, true);
  assert.deepEqual(title.properties.GradientColors, ['#f1f8ff', '#5cf3d1']);
  const invalid = structuredClone(frame.document);
  invalid.root.children[0].children.find(n => n.name === 'Title')!.properties.GradientColors = ['#fff'];
  assert.throws(() => se.validate(invalid), /GradientColors/);
  async function drag(i: number, from: number[], to: number[]) {
    const node = board.children.find(n => n.name === 'Mineral' + i)!.id;
    const send = (event: 'InputBegan' | 'InputEnded', [x, y]: number[]) => runtime.command(session,
      { type: 'mouse', event, node, x: (x + 40) * 1.5, y: (680 - y) * 1.5, dx: 0, dy: 0, button: 0 });
    await send('InputBegan', from);
    const result = await send('InputEnded', to) as RuntimeFrame;
    return result.document.root.children[0].children;
  }
  await drag(1, [121,438], [121,154]);
  await drag(2, [300,438], [479,438]);
  const final = await drag(4, [658,438], [740,90]);
  const positions = final.filter(n => n.name.startsWith('Mineral')).map(n => n.properties.Position);
  assert.deepEqual(positions.slice(0,4), [{x:121,y:154}, {x:479,y:438}, {x:300,y:438}, {x:658,y:438}]);
  const log = final.find(n => n.name === 'History')!.children.map(n => n.children[0].properties.Text);
  assert.deepEqual(log.slice(0,2), ['琥珀  02 → 03  交换', '青晶  01 → 09  移动']);
});

test('free canvas children translate together in design, runtime and exported SE scripts', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('ConfirmDialogUI');
  const panel = se.createNode('EUILayout'), tabs = se.createNode('EUIImage'), pin = se.createNode('EUIImage');
  panel.name = 'SmallWindowGroup';
  tabs.name = '标签"\\u0041';
  pin.name = 'Right';
  panel.properties.Size = { x: 975, y: 570 };
  tabs.properties.Position = { x: 468, y: 540.75 };
  Object.assign(pin.properties, { RightAdaptMode: 1, RightAdaption: 20, Position: { x: 1800, y: 830 } });
  panel.children.push(se.createNode('EUIButton'));
  doc.root.children.push(panel, tabs, pin);
  const wide = adaptedDocument(doc, { width: 2282, height: 1080 });
  function check(frame: typeof doc, width: number, height: number) {
    const [window, tab, pinned] = frame.root.children;
    assert.deepEqual(window.properties.Position, { x: width / 2, y: height / 2 });
    assert.deepEqual(window.properties.Size, panel.properties.Size);
    assert.deepEqual(window.children[0].properties.Position, panel.children[0].properties.Position);
    assert.deepEqual(tab.properties.Position, { x: width / 2 - 492, y: height / 2 + .75 });
    assert.deepEqual(pinned.properties.Position, { x: width - 120, y: height / 2 + 290 });
  }
  check(wide, 2282, 1080);
  check(doc, 1920, 1080);
  assert.deepEqual(updateMargins(wide, wide.root.children[1], doc.canvas).properties.Position, tabs.properties.Position);
  const initial = await runtime.start('eggy', wide, async () => []);
  check(initial.frame.document, 2282, 1080);
  for (const [width, height] of [[1920, 1080], [2280, 1080], [1920, 1440], [1920, 1080]]) {
    const frame = await runtime.command(initial.session, { type: 'viewport', width, height }) as RuntimeFrame;
    check(frame.document, width, height);
  }
  runtime.abort();
  const plan = await prepareEggy(doc, [], 'test');
  const exported = eggyBatch([plan]).documents[0].document;
  assert.equal(plan.snapshot.scripts.source, doc.scripts.source);
  assert.match(exported.scripts.source, /GetDeviceResolution/);
  // Reproduce Kit's fixed margins and start with the old 16:9 positions on a wide device.
  for (const width of [1920, 2282]) {
    const copy = structuredClone(exported);
    copy.canvas.width = width;
    for (const node of copy.root.children) {
      const p = node.properties, pos = p.Position as Vector2, size = p.Size as Vector2;
      if (!p.RightAdaptMode) Object.assign(p, { LeftAdaptMode: 1, LeftAdaption: pos.x - size.x / 2 });
      Object.assign(p, { BottomAdaptMode: 1, BottomAdaption: pos.y - size.y / 2 });
    }
    const result = await runtime.start('eggy', copy, async () => []);
    check(result.frame.document, width, 1080);
    await runtime.command(result.session, { type: 'hide' });
    await runtime.command(result.session, { type: 'viewport', width: 2280, height: 1080 });
    const shown = await runtime.command(result.session, { type: 'show' }) as RuntimeFrame;
    check(shown.document, 2280, 1080);
    runtime.abort();
  }
});

test('SE constraints use percentage points, edge priority and inverse drag offsets; legacy files remain unchanged', () => {
  const doc = se.createDocument('Adapt');
  assert.deepEqual(doc.canvas, { width: 1920, height: 1080 });
  const panel = se.createNode('EUILayout'), child = se.createNode('EUIImage');
  doc.root.children.push(panel);
  panel.children.push(child);
  Object.assign(panel.properties, { LeftAdaptMode: 1, LeftAdaption: 60, RightAdaptMode: 2, RightAdaption: 10,
    TopAdaptMode: 1, TopAdaption: 40, BottomAdaptMode: 2, BottomAdaption: 20,
    AnchorXAdaptMode: 1, AnchorXAdaption: 50 });
  Object.assign(child.properties, { AnchorXAdaptMode: 1, AnchorXAdaption: 50, AnchorYAdaptMode: 1, AnchorYAdaption: 50 });
  const wide = adaptedDocument(doc, { width: 2340, height: 1080 });
  const parent = wide.root.children[0];
  assert.deepEqual(parent.properties.Size, { x: 2046, y: 824 });
  assert.deepEqual(parent.properties.Position, { x: 1083, y: 628 });
  assert.deepEqual(parent.children[0].properties.Position, { x: 1023, y: 412 });
  parent.properties.Position = { x: 1200, y: 628 };
  const moved = updateMargins(wide, parent);
  assert.equal(moved.properties.LeftAdaption, 177);
  assert.equal(moved.properties.RightAdaption, 5);
  assert.deepEqual(panel.properties.Size, { x: 400, y: 300 });
  assert.throws(() => se.validate({ ...doc, canvas: { width: 0, height: 720 } }));
  child.properties.AnchorXAdaptMode = 2;
  assert.throws(() => se.validate(doc), /AnchorXAdaptMode/);
  doc.canvas = { width: 1280, height: 720 };
  for (const n of [child, panel]) for (const k of Object.keys(adaptFields)) delete n.properties[k];
  panel.properties.Position = { x: 640, y: 360 };
  const legacy = adaptedDocument(se.validate(doc));
  assert.deepEqual(legacy.canvas, doc.canvas);
  assert.deepEqual(legacy.root.children[0].properties.Position, { x: 640, y: 360 });
});

test('App Lua and design layout match SE CLI measurements for the same HUD', async t => {
  const runtime = new RuntimeManager(resolve('native-bin'), () => {});
  t.after(() => runtime.abort());
  const doc = se.createDocument('HUD');
  doc.canvas = { width: 1920, height: 2254 };
  doc.scripts.integration = '';
  doc.scripts.source = await readFile('tests/eggy-adapt.lua', 'utf8');
  const { session, frame } = await runtime.start('eggy', doc, async () => []);
  const expected = [
    [[220,850,320],[1568,850,320],[960,540,320],[894,266,1668]],
    [[220,850,320],[1946,850,320],[1170,540,320],[1083,266,2046]],
    [[220,2024,320],[1568,2024,320],[960,1127,320],[894,500.8,1668]],
  ];
  const source = structuredClone(frame.document);
  for (const group of source.root.children) for (const item of group.children) {
    item.properties.Position = { x: 0, y: 0 };
    item.properties.Size = { x: 320, y: 100 };
  }
  for (const snapshot of [frame.document, adaptedDocument(source)]) {
    snapshot.root.children.forEach((group, i) => group.children.forEach((item, j) => {
      const [x, y, w] = expected[i][j];
      const actual = item.properties.Position as Vector2;
      assert.ok(Math.abs(actual.x - x) < .001 && Math.abs(actual.y - y) < .001, group.name + '.' + item.name);
      assert.deepEqual(item.properties.Size, { x: w, y: 100 });
      assert.deepEqual(item.children[0].properties.Position, { x: w/2, y: 50 });
    }));
  }
  const resized = await runtime.command(session, { type: 'set', node: frame.document.root.children[0].id, property: 'Size', value: { x: 2340, y: 1080 } }) as RuntimeFrame;
  const stretched = resized.document.root.children[0].children[3];
  assert.deepEqual(stretched.properties.Size, { x: 2046, y: 100 });
  assert.deepEqual(stretched.children[0].properties.Position, { x: 1023, y: 50 });
});
