import type { UIDocument, Vector2 } from './uiDocument';

// Embedded verbatim in the preview host and the delivery envelope.
export const eggyBase = String.raw`local FX = require("common.Framework.FShared")
local Parent = require("client.Framework.Client.Player.FCUICompClass")
local CUIView = FX.Class("CUIView", Parent)

function CUIView:Ctor(owner)
    Parent.Ctor(self, owner)
    self._cleanup = {}
    self._opacity = {}
end

function CUIView:GetCompName()
    return assert(self.ComponentName, "缺少页面组件名")
end

function CUIView:GetRootNode()
    local name = self.CanvasName
    local path = "PlayerGui/EuiManager/" .. name
    assert(not name:match("^SGTK_"), "临时画布 " .. path)
    local player = assert(self:GetOwner():GetPlayerNode(), path)
    local gui = assert(player.PlayerGui, path)
    local root = assert(assert(gui.EuiManager, path):GetRootNode(), path)
    local found
    for _, node in ipairs(root:GetChildren()) do
        if node.Name == name then
            assert(not found, "画布重名 " .. path)
            found = node
        end
    end
    assert(found and (not self.Root or found == self.Root), "画布缺失或已失效 " .. path)
    return found
end

function CUIView:GetUIConfig() return self.Config end
function CUIView:GetUIState() return self.State end
function CUIView:BindControls() end
function CUIView:BindUIData() end
function CUIView:Render(state, config) end

function CUIView:OnReady()
    if self._ready or self._binding then return end
    assert(not self._disposed, "组件已释放")
    self._binding = true
    local ok, reason = pcall(function()
        self.Root = self:GetRootNode()
        self:Hide()
        self:BindControls()
        self:BindUIData()
        self._binding = false
        self._ready = true
        self:RefreshUI()
    end)
    if not ok then
        self:Dtor()
        error(reason)
    end
end

function CUIView:RefreshUI()
    if not self._ready or self._disposed then return end
    self:GetRootNode()
    self:Render(self:GetUIState(), self:GetUIConfig())
    self._fresh = true
end

function CUIView:SetAnimationTarget(panel)
    assert(self._binding and panel, "请在 BindControls 指定动画面板")
    self._panel = panel
end

function CUIView:_animate(open)
    if self._animating then return end
    local anim = require("client.Framework.Client.FClient").UIAnim
    self._animating = true
    local function finish()
        if self._disposed then return end
        self._animating = false
        if open ~= self._wanted then
            self:_animate(self._wanted)
        elseif open then
            self._shown = true
        else
            self.Root.Visible = false
        end
    end
    if open then
        anim:Show1(self._panel, 0.5, finish)
    else
        -- Close1 在回调返回后才复位面板并清除忙标志。
        anim:Close1(self._panel, function() FX.Task:Defer(finish) end, 0.2)
    end
end

function CUIView:Show()
    assert(self._ready and not self._disposed, "页面未就绪")
    self:GetRootNode()
    if self._panel and self._wanted then return end
    if not self._fresh then self:RefreshUI() end
    self.Root.Visible = true
    self._wanted = true
    if self._panel then self:_animate(true) else self._shown = true end
end

function CUIView:Hide()
    local close = self._panel and self._wanted and not self._disposed
    self._shown, self._fresh, self._wanted = false, false, false
    if close then
        self:_animate(false)
    elseif self.Root and (self._disposed or not self._animating) then
        self.Root.Visible = false
    end
end

function CUIView:SetButtonEnabled(button, enabled)
    local alpha = self._opacity[button] or button.Opacity
    self._opacity[button] = alpha
    button.Disabled = not enabled
    button.TouchEnabled = not not enabled
    button.Opacity = enabled and alpha or alpha * 0.6
end

function CUIView:BindClick(button, callback)
    return self:TrackConnection(button.OnClicked:Connect(function()
        if self._shown and not self._disposed and button.Visible and button.TouchEnabled and not button.Disabled then
            self:GetRootNode()
            callback()
        end
    end))
end

function CUIView:EmitUIAction(action, payload)
    if self._shown and not self._disposed then self:OnUIAction(action, payload) end
end

function CUIView:OnUIAction(action, payload)
    error("请接入界面动作 " .. action)
end

function CUIView:TrackCleanup(callback)
    assert(not self._disposed, "组件已释放")
    local function release()
        if self._cleanup[release] then
            self._cleanup[release] = nil
            callback()
        end
    end
    self._cleanup[release] = true
    return release
end

function CUIView:Dtor()
    if self._disposed then return end
    self._disposed, self._ready, self._binding = true, false, false
    local ok, reason = pcall(self.Hide, self)
    for release in pairs(self._cleanup) do
        local done, err = pcall(release)
        if not done then ok, reason = false, err end
    end
    for button, alpha in pairs(self._opacity) do
        local done, err = pcall(function() button.Opacity = alpha end)
        if not done then ok, reason = false, err end
    end
    self.Root = nil
    Parent.Dtor(self)
    if not ok then error(reason) end
end

return CUIView
`;

export function eggyScripts(name: string) {
  const stem = (name.replace(/UI$/, '') || name).replace(/[^a-zA-Z0-9_]/gu, c => '_' + c.codePointAt(0)!.toString(16));
  const cls = /^ui$/i.test(stem) ? 'CUIPageView' : 'C' + stem + 'View';
  return {
    source: `local FX = require("common.Framework.FShared")
local CUIView = require("client.UI.Generated.CUIView")
local ${cls} = FX.Class("${cls}", CUIView)
${cls}.CanvasName = ${JSON.stringify(name)}
${cls}.ComponentName = "C${stem}UIComp"

function ${cls}:BindControls()
end

function ${cls}:Render(state, config)
end

return ${cls}
`,
    integration: `local FX = require("common.Framework.FShared")
local Preview = FX.Class("${cls.slice(0, -4)}Preview", "${cls}")

function Preview:Ctor(owner)
    Preview.Super.Ctor(self, owner)
    self.Config, self.State = {}, {}
end

return Preview
`,
  };
}

export function renameCanvas(document: UIDocument, name: string): UIDocument {
  if (document.format !== 'eggy-ui') return { ...document, name };
  const source = document.scripts.source.replace(
    /^(\s*local FX = require\("common\.Framework\.FShared"\)\s+local CUIView = require\("client\.UI\.Generated\.CUIView"\)\s+local (C\w+View) = FX\.Class\("\2", CUIView\)\s+\2\.CanvasName = )("(?:\\.|[^"\\])*")/,
    (line, prefix, _cls, value) => value === JSON.stringify(document.name) ? prefix + JSON.stringify(name) : line,
  );
  return { ...document, name, scripts: { ...document.scripts, source } };
}

export function usesEggyView(source: string) {
  return /\bCUIView\b|\bFX\s*\.\s*Class\b/.test(source);
}

// Generate only into the frozen delivery copy. Kit pins unconstrained axes to
// left/bottom, so record which axes were free before Kit converts them.
export function responsiveEggySource({ scripts: { source }, root, canvas }: UIDocument) {
  const end = /\breturn\s+(C\w+View)\s*;?\s*$/.exec(source);
  if (!end || !usesEggyView(source)) return source;
  const byName = new Map<string, string[]>();
  let needed = false;
  for (const { name, properties: p } of root.children) {
    const pos = p.Position as Vector2;
    const x = p.LeftAdaptMode || p.RightAdaptMode || p.AnchorXAdaptMode ? 'nil' : pos.x - canvas.width / 2;
    const y = p.BottomAdaptMode || p.TopAdaptMode || p.AnchorYAdaptMode ? 'nil' : pos.y - canvas.height / 2;
    if (x !== 'nil' || y !== 'nil') needed = true;
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name)!.push(`{${x}, ${y}}`);
  }
  if (!needed) return source;
  const entries = Array.from(byName, ([name, rows]) => {
    const key = JSON.stringify(name).replace(/\\(?:u([0-9a-f]{4})|.)/gi, (escaped, code) => code ? `\\u{${code}}` : escaped);
    return `        [${key}] = {${rows.join(', ')}},`;
  });
  const cls = end[1];
  return source.slice(0, end.index) + `
-- UIEditor: preserve offsets from the design center on unconstrained axes.
do
    local offsets = {
${entries.join('\n')}
    }
    local function adapt(self)
        local size = self:GetOwner():GetPlayerNode().PlayerGui.EuiManager:GetDeviceResolution()
        if self._uieWidth == size.x and self._uieHeight == size.y then return end
        local seen = {}
        for _, node in ipairs(self.Root:GetChildren()) do
            local name = node.Name
            seen[name] = (seen[name] or 0) + 1
            local row = offsets[name] and offsets[name][seen[name]]
            if row then
                if row[1] then node.LeftAdaption = size.x / 2 + row[1] - node.Anchor.x * node.Size.x end
                if row[2] then node.BottomAdaption = size.y / 2 + row[2] - node.Anchor.y * node.Size.y end
            end
        end
        self._uieWidth, self._uieHeight = size.x, size.y
    end
    local bind, show = ${cls}.BindControls, ${cls}.Show
    function ${cls}:BindControls(...)
        adapt(self)
        return bind(self, ...)
    end
    function ${cls}:Show(...)
        adapt(self)
        return show(self, ...)
    end
end

` + end[0];
}
