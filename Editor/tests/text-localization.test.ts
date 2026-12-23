import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { robloxStrategy as strategy } from '../src/editor/roblox';
import { createRobloxImportPackage } from '../src/shared/robloxImport';
import { getCapabilities } from '../src/editor/automationCapabilities';
import { executeCode, robloxCodeAdapter } from '../electron/code-executor';
import { LuauSession } from '../electron/runtime/roblox';

const textClasses = ['TextLabel', 'TextButton', 'TextBox'];

test('Text module formats source parameters in View and Preview without translating or changing definitions', async () => {
  const document = strategy.createDocument('TextPreview');
  document.root.children.push(strategy.createNode('TextLabel'));
  document.scripts.source = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local TranslationTexts = Text.Define("TextPreview", {
    Reward = "{player} received {count:int} {item}: {value}",
    Item = "Coins",
})
local UI = FX.Class("CTextPreviewView", "CUIView")
function UI:Render(state)
    local arguments = {player = "Player%1", count = 99.8, itemDefinition = TranslationTexts.Item, value = "1.2K"}
    self:GetRootNode():GetChildren()[1].Text = Text.Tr(TranslationTexts.Reward, arguments)
    assert(arguments.item == nil)
    assert(TranslationTexts.Reward.Source == "{player} received {count:int} {item}: {value}")
end
return UI`;
  document.scripts.integration = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local Preview = FX.Class("CTextPreviewPreview", "CTextPreviewView")
function Preview:Ctor(owner)
    Preview.Super.Ctor(self, owner)
    self.State = {}
    assert(Text.TrSource("Hello {name}") == "Hello {name}")
    assert(Text.TrSource("") == "")
    assert(Text.Tr({Key = "TextPreview.Raw", Source = "{count:int}"}) == "{count:int}")
    assert(Text.Tr(Text.FromConfig("{1} / {2:int}"), {"Coins", 12}) == "Coins / 12")
    assert(Text.Tr({Key = "TextPreview.Format", Source = "{a:fixed} / {b:num} / {c:int}"}, {a = 12.5, b = -1234567.5, c = 0}) == "12.50 / -1,234,567.50 / 0")
    assert(Text.Tr({Key = "TextPreview.Name", Source = "{name:translate}"}, {name = "Coins"}) == "Coins")
    assert(Text.Tr({Key = "TextPreview.Countdown", Source = "{minutes}:{seconds}"}, {
        minutes = string.format("%02d", 3), seconds = string.format("%02d", 7),
    }) == "03:07")
    assert(Text.Tr({Key = "TextPreview.NextReward", Source = "Next reward in {time}"}, {time = "03:07"}) == "Next reward in 03:07")
    assert(Text.Tr({Key = "TextPreview.AwayDuration", Source = "You were away for {hours}h {minutes}m"}, {
        hours = 2, minutes = string.format("%02d", 7),
    }) == "You were away for 2h 07m")
    assert(not pcall(Text.Tr, "Old literal"))
    assert(not pcall(Text.Tr, {Key = " ", Source = "text"}))
    assert(not pcall(Text.Tr, {Key = "TextPreview.Missing", Source = "{count}"}, {}))
    assert(not pcall(Text.Tr, {Key = "TextPreview.Unsupported", Source = "{date:unknown}"}, {date = 0}))
    assert(not pcall(function() FX.Loader:RequireShared("Other.Module") end))
    assert(not pcall(function() Text.Tr = function() end end))
end
return Preview`;
  const original = JSON.stringify(document);
  const { session, frame } = await LuauSession.start(resolve('native-bin'), document);
  try {
    assert.equal(frame.document.root.children[0].properties.Text, 'Player%1 received 100 Coins: 1.2K');
    assert.equal(JSON.stringify(document), original);
    const exported = createRobloxImportPackage(document);
    assert.ok(JSON.stringify(exported).includes('Scripts.Framework.Shared.Core.FXText'));
    assert.ok(!JSON.stringify(exported).includes('Scripts/Framework/Shared/Core/FXText'));
    assert.ok(!JSON.stringify(exported).includes('Scripts.Game.Shared.Text'));
    assert.ok(JSON.stringify(exported).includes('TranslationTexts'));
    assert.ok(JSON.stringify(exported).includes('Text.Define'));
    assert.ok(!JSON.stringify(exported).includes('TextPreview.Format'));
  } finally { await session.stop(); }
});

test('RequireShared only accepts the dot-separated framework FXText path without legacy aliases', async () => {
  const document = strategy.createDocument('LoaderPaths');
  document.scripts.source = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local UI = FX.Class("CLoaderPathsView", "CUIView")
function UI:OnReady()
    assert(Text == FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText"))
    for _, path in ipairs({
        "Scripts.Game.Shared.Text",
        "Scripts/Game/Shared/Text",
        "Scripts/Framework/Shared/Core/FXText",
        "Scripts.Framework/Shared.Core.FXText",
        "",
        ".Scripts.Framework.Shared.Core.FXText",
        "Scripts.Framework.Shared.Core.FXText.",
        "Scripts..Framework.Shared.Core.FXText",
        "Scripts.Framework.Shared.Core.Other",
    }) do
        local ok, message = pcall(function() FX.Loader:RequireShared(path) end)
        assert(not ok, "Unsupported module path was accepted: " .. path)
        assert(string.find(tostring(message), "Unsupported shared module:", 1, true), tostring(message))
    end
end
return UI`;
  document.scripts.integration = 'return _G.FX.Class("CLoaderPathsPreview", "CLoaderPathsView")';
  const { session } = await LuauSession.start(resolve('native-bin'), document);
  await session.stop();
});

test('Text.Tr rejects unsupported string specifiers in welfare text during preview', async () => {
  const document = strategy.createDocument('InvalidTextFormat');
  document.scripts.source = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local UI = FX.Class("CInvalidTextFormatView", "CUIView")
function UI:OnReady()
    for _, source in ipairs({
        "{minutes:string}:{seconds:string}",
        "Next reward in {time:string}",
        "You were away for {hours:int}h {minutes:string}m",
    }) do
        local ok, message = pcall(Text.Tr, {Key = "Welfare.Invalid", Source = source}, {
            minutes = "07", seconds = "03", time = "07:03", hours = 2,
        })
        assert(not ok, "Unsupported :string was accepted: " .. source)
        assert(string.find(tostring(message), "Text: unsupported format string", 1, true), tostring(message))
    end
end
return UI`;
  document.scripts.integration = 'return _G.FX.Class("CInvalidTextFormatPreview", "CInvalidTextFormatView")';
  const { session } = await LuauSession.start(resolve('native-bin'), document);
  await session.stop();
});

test('Text.Tr supports every Roblox format specifier and preserves templates on export', async () => {
  const document = strategy.createDocument('RobloxTextFormats');
  const label = strategy.createNode('TextLabel');
  document.root.children.push(label);
  document.scripts.source = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local TranslationTexts = Text.Define("RobloxFormats", {
    Timestamp = "{time:iso8601}",
})
local UI = FX.Class("CRobloxTextFormatsView", "CUIView")
function UI:OnReady()
    local cases = {
        {"{value}", "Player%1", "Player%1"},
        {"{value:int}", 99.8, "100"},
        {"{value:fixed}", -12.5, "-12.50"},
        {"{value:num}", 1234567.5, "1,234,567.50"},
        {"{value:hex}", 1023, "3ff"},
        {"{value:HEX}", 1023, "3FF"},
        {"{value:hex}", 0, "0"},
        {"{value:hex}", 4294967296, "100000000"},
        {"{value:hex}", -1, "ffffffffffffffff"},
        {"{value:HEX}", -1023, "FFFFFFFFFFFFFC01"},
        {"{value:hex}", -9223372036854775808, "8000000000000000"},
        {"{value:datetime}", 1507642690, "2017-10-10 13:38:10"},
        {"{value:iso8601}", 1507845758, "2017-10-12T22:02:38Z"},
        {"{value:shorttime}", 1507642690, "1:38 PM"},
        {"{value:shortdatetime}", 1507642690, "10/10/2017 1:38 PM"},
        {"{value:shortdate}", 1507642690, "10/10/2017"},
        {"{value:translate}", "Coins", "Coins"},
        {"{value:iso8601}", 0, "1970-01-01T00:00:00Z"},
        {"{value:shorttime}", 0, "12:00 AM"},
        {"{value:shorttime}", 43200, "12:00 PM"},
        {"{value:iso8601}", -1, "1969-12-31T23:59:59Z"},
        {"{value:iso8601}", 951782400, "2000-02-29T00:00:00Z"},
        {"{value:iso8601}", 4107542400, "2100-03-01T00:00:00Z"},
        {"{value:iso8601}", 0.9, "1970-01-01T00:00:00Z"},
        {"{value:iso8601}", -62135596800, "0001-01-01T00:00:00Z"},
        {"{value:iso8601}", 253402300799, "9999-12-31T23:59:59Z"},
    }
    for _, case in ipairs(cases) do
        local arguments = {value = case[2]}
        local result = Text.Tr({Key = "RobloxFormats.Case", Source = case[1]}, arguments)
        assert(result == case[3], case[1] .. ": expected " .. case[3] .. ", got " .. result)
        assert(arguments.value == case[2])
    end
    assert(Text.Tr({Key = "RobloxFormats.Index", Source = "{1:HEX} / {2:fixed}"}, {1023, 12.5}) == "3FF / 12.50")
    assert(Text.Tr({Key = "RobloxFormats.MixedPlain", Source = "{name}: {count:int}"}, {name = "Coins", count = 12}) == "Coins: 12")
    self:GetRootNode():GetChildren()[1].Text = Text.Tr(TranslationTexts.Timestamp, {time = 1507845758})
end
return UI`;
  document.scripts.integration = 'return _G.FX.Class("CRobloxTextFormatsPreview", "CRobloxTextFormatsView")';
  const original = JSON.stringify(document);
  const { session, frame } = await LuauSession.start(resolve('native-bin'), document);
  try {
    assert.equal(frame.document.root.children[0].properties.Text, '2017-10-12T22:02:38Z');
    assert.equal(JSON.stringify(document), original);
    const loaded = strategy.validate(JSON.parse(original));
    assert.equal(loaded.scripts.source, document.scripts.source);
    const exported = createRobloxImportPackage(loaded);
    assert.ok(JSON.stringify(exported).includes('{time:iso8601}'));
    assert.ok(!JSON.stringify(exported).includes('CRobloxTextFormatsPreview'));
  } finally { await session.stop(); }
});

test('Text.Tr validates format argument types, finite values and incompatible specifier types', async () => {
  const document = strategy.createDocument('RobloxTextValidation');
  document.scripts.source = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local UI = FX.Class("CRobloxTextValidationView", "CUIView")
function UI:OnReady()
    for _, format in ipairs({"int", "fixed", "num", "hex", "HEX", "datetime", "iso8601", "shorttime", "shortdatetime", "shortdate"}) do
        local definition = {Key = "RobloxFormats.Invalid", Source = "{value:" .. format .. "}"}
        for _, argument in ipairs({"12", true, {}, math.huge, -math.huge, 0/0}) do
            assert(not pcall(Text.Tr, definition, {value = argument}), "Accepted invalid " .. format .. " argument")
        end
        assert(not pcall(Text.Tr, definition, {}))
    end
    assert(not pcall(Text.Tr, {Key = "RobloxFormats.Invalid", Source = "{value:translate}"}, {value = 12}))
    assert(not pcall(Text.Tr, {Key = "RobloxFormats.Invalid", Source = "{value:hex}"}, {value = 2^64}))
    assert(not pcall(Text.Tr, {Key = "RobloxFormats.Invalid", Source = "{value:hex}"}, {value = -2^64}))
    assert(not pcall(Text.Tr, {Key = "RobloxFormats.Invalid", Source = "{value:iso8601}"}, {value = 1e30}))
    for _, source in ipairs({"{name:translate} {count:int}", "{count:num} {name:translate}"}) do
        assert(not pcall(Text.Tr, {Key = "RobloxFormats.Invalid", Source = source}, {name = "Coins", count = 12}))
    end
end
return UI`;
  document.scripts.integration = 'return _G.FX.Class("CRobloxTextValidationPreview", "CRobloxTextValidationView")';
  const { session } = await LuauSession.start(resolve('native-bin'), document);
  await session.stop();
});

test('Text.Define expands stable keys, freezes results and validates names and sources without a global registry', async () => {
  const document = strategy.createDocument('TextDefinitions');
  document.scripts.source = `local FX = _G.FX
local Text = FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local TranslationTexts = Text.Define("OnlineReward", {
    Progress = "{current:int} / {required:int} minutes",
    Claimable = "Ready!",
})
local UI = FX.Class("CTextDefinitionsView", "CUIView")
function UI:OnReady()
    assert(Text == FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText"))
    assert(not pcall(function() FX.Loader:RequireShared("Scripts.Framework.Shared.Core.Other") end))
    assert(TranslationTexts.Progress.Key == "OnlineReward.Progress")
    assert(TranslationTexts.Progress.Source == "{current:int} / {required:int} minutes")
    assert(TranslationTexts.Claimable.Key == "OnlineReward.Claimable")
    assert(Text.Tr(TranslationTexts.Progress, {current = 5, required = 10}) == "5 / 10 minutes")
    assert(table.isfrozen(TranslationTexts))
    assert(table.isfrozen(TranslationTexts.Progress))
    assert(not pcall(function() TranslationTexts.New = {} end))
    assert(not pcall(function() TranslationTexts.Progress = {} end))
    assert(not pcall(function() TranslationTexts.Progress.Key = "Other.Key" end))
    assert(not pcall(function() TranslationTexts.Progress.Source = "Changed" end))
    assert(next(Text.Define("Empty", {})) == nil)
    assert(Text.Define("OnlineReward", {Claimable = "Ready!"}).Claimable.Key == TranslationTexts.Claimable.Key)
    assert(Text.Define("OtherReward", {Claimable = "Ready!"}).Claimable.Key == "OtherReward.Claimable")
    local sources = {Message = "Original"}
    local definitions = Text.Define("Copy", sources)
    sources.Message = "Changed"
    assert(definitions.Message.Source == "Original")
    assert(not table.isfrozen(sources))
    for _, prefix in ipairs({"", " ", "reward", "Reward.View", "Reward_View", "1Reward"}) do
        assert(not pcall(Text.Define, prefix, {Message = "Text"}))
    end
    assert(not pcall(Text.Define, 1, {}))
    assert(not pcall(Text.Define, "Reward", nil))
    assert(not pcall(Text.Define, "Reward", "text"))
    for _, name in ipairs({"", " ", "message", "Reward.Message", "Reward_Message", "1Message"}) do
        assert(not pcall(Text.Define, "Reward", {[name] = "Text"}))
    end
    assert(not pcall(Text.Define, "Reward", {[1] = "Text"}))
    for _, source in ipairs({"", " ", 1, false, {}}) do
        assert(not pcall(Text.Define, "Reward", {Message = source}))
    end
end
return UI`;
  document.scripts.integration = 'return _G.FX.Class("CTextDefinitionsPreview", "CTextDefinitionsView")';
  const { session } = await LuauSession.start(resolve('native-bin'), document);
  await session.stop();
});

test('runtime OnReady can disable localization on the root and visual descendants', async () => {
  const document = strategy.createDocument('Localization');
  const classes = ['Frame', 'ScrollingFrame', 'CanvasGroup', 'ImageLabel', 'ImageButton', ...textClasses];
  for (const className of classes) document.root.children.push(strategy.createNode(className));
  document.scripts.source = `local UI = _G.FX.Class("CLocalizationView", "CUIView")
function UI:OnReady()
    local root = self:GetRootNode()
    assert(typeof(root) == "Instance")
    root.AutoLocalize = false
    for _, node in ipairs(root:GetChildren()) do
        node.AutoLocalize = false
    end
end
return UI`;
  const original = JSON.stringify(document);
  const { session, frame } = await LuauSession.start(resolve('native-bin'), document);
  try {
    assert.equal(frame.document.root.properties.AutoLocalize, false);
    for (const node of frame.document.root.children) assert.equal(node.properties.AutoLocalize, false);
    assert.equal(JSON.stringify(document), original);
    const imported = createRobloxImportPackage(frame.document);
    assert.equal(imported.model.properties.AutoLocalize, false);
    for (const node of imported.model.children) assert.equal(node.properties.AutoLocalize, false);
  } finally { await session.stop(); }
  for (const node of [document.root, ...document.root.children]) delete node.properties.AutoLocalize;
  const legacy = strategy.validate(document);
  for (const node of [legacy.root, ...legacy.root.children]) assert.equal(node.properties.AutoLocalize, true);
});

test('text localization defaults and legacy migration preserve explicit opt-out on save and import', () => {
  const document = strategy.createDocument('Localization');
  for (const className of textClasses) {
    const node = strategy.createNode(className);
    assert.equal(node.properties.AutoLocalize, true);
    const legacy = strategy.createNode(className); legacy.name = `${className}Legacy`;
    delete legacy.properties.AutoLocalize;
    node.properties.AutoLocalize = false;
    document.root.children.push(node, legacy);
  }
  const saved = JSON.stringify(document);
  const loaded = strategy.validate(JSON.parse(saved));
  assert.equal(JSON.stringify(document), saved);
  assert.equal(loaded.version, 3);
  const roundTrip = strategy.validate(JSON.parse(JSON.stringify(loaded)));
  assert.deepEqual(roundTrip, loaded);
  const imported = createRobloxImportPackage(roundTrip);
  for (let i = 0; i < textClasses.length; i++) {
    assert.equal(roundTrip.root.children[i * 2].properties.AutoLocalize, false);
    assert.equal(roundTrip.root.children[i * 2 + 1].properties.AutoLocalize, true);
    assert.equal(imported.model.children[i * 2].properties.AutoLocalize, false);
    assert.equal(imported.model.children[i * 2 + 1].properties.AutoLocalize, true);
  }
  for (const className of textClasses) {
    const node = roundTrip.root.children.find(node => node.className === className)!;
    node.properties.AutoLocalize = 'false';
    assert.throws(() => strategy.validate(roundTrip), /AutoLocalize/);
    node.properties.AutoLocalize = false;
  }
});

test('MCP authoring discovers localization, defaults to enabled and can opt out on create or update', async () => {
  const before = strategy.createDocument('Localization');
  for (const className of textClasses) {
    const capabilities = getCapabilities(strategy, { className });
    assert.ok('nodes' in capabilities);
    assert.deepEqual(capabilities.nodes[className].properties.AutoLocalize, { kind: 'boolean', value: true });
  }
  const result = await executeCode(robloxCodeAdapter, resolve('native-bin'), before, 'luau', `
for _, className in ipairs({"TextLabel", "TextButton", "TextBox"}) do
    local node = ui.nodes.create(className, {name=className})
    assert(ui.nodes.get(node.id).properties.AutoLocalize == true)
    ui.nodes.setProperties(node.id, {AutoLocalize=false})
    ui.nodes.create(className, {name=className .. "Custom", properties={AutoLocalize=false}})
end
`);
  for (const node of result.document.root.children) assert.equal(node.properties.AutoLocalize, false);
  for (const node of createRobloxImportPackage(result.document).model.children) assert.equal(node.properties.AutoLocalize, false);
  assert.equal(before.root.children.length, 0);
  await assert.rejects(executeCode(robloxCodeAdapter, resolve('native-bin'), before, 'luau',
    'ui.nodes.create("TextLabel", {properties={AutoLocalize="false"}})'));
});
