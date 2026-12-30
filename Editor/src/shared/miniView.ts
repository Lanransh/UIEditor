import { scriptClassNames } from './uiDocument';

export const miniBase = `-- UIEditor CUIView v1
local FX = _G.FX
local Base = FX.Class("CUIView", "FCUICompClass")

function Base:Ctor(owner)
    Base.Super.Ctor(self, owner)
    self.cleanups = {}
    self.Root = self:GetRootNode()
end

function Base:GetRootNode()
    return self.Root or FX.Loader:PlayerGui(self.ScreenGuiName)
end

function Base:GetUIConfig() return self.Config end
function Base:GetUIState() return self.State end
function Base:TrackCleanup(fn)
    table.insert(self.cleanups, fn)
    return fn
end
function Base:TrackConnection(connection)
    self:TrackCleanup(function() connection:Disconnect() end)
    return connection
end

function Base:BindControls() end
function Base:BindUIData() end
function Base:Render(state, config) end

function Base:OnReady()
    if self.bound or self.binding then return end
    assert(not self.disposed, "组件已释放")
    self.binding = true
    local ok, err = pcall(function()
        self:BindControls()
        self:BindUIData()
        self.bound = true
        self:RefreshUI()
    end)
    self.binding = false
    if not ok then
        self:Dtor()
        error(err)
    end
end

function Base:RefreshUI()
    if not self.bound or self.refreshing or self.disposed then return end
    self.refreshing = true
    local ok, err = pcall(function() self:Render(self:GetUIState(), self:GetUIConfig()) end)
    self.refreshing = false
    self.fresh = ok
    if not ok then error(err) end
end

function Base:SetAnimationTarget(panel) self.panel = panel end
function Base:ApplyVisibility()
    if self.disposed or self.animating or self.shown == self.wanted then return end
    self.shown = self.wanted
    local anim = self.panel and _G.FC and _G.FC.UIAnim
    if not anim then self.Root.Visible = self.shown return end
    self.animating = true
    local function finish()
        if self.disposed then return end
        self.animating = false
        if not self.wanted and not self.shown then self.Root.Visible = false end
    end
    if self.shown then anim:Show1(self.panel, 0.5, finish)
    else anim:Close1(self.panel, finish, 0.2) end
end
function Base:Show()
    assert(self.bound and not self.disposed, "页面未就绪")
    self.wanted = true
    if not self.fresh then self:RefreshUI() end
    self.Root.Visible = true
    self:ApplyVisibility()
end
function Base:Hide()
    self.fresh = false
    self.wanted = false
    self:ApplyVisibility()
end
function Base:OnUpdate(time) self:ApplyVisibility() end
function Base:EmitUIAction(action, payload)
    if self.wanted and self.shown and not self.disposed then
        self:OnUIAction(action, payload)
    end
end
function Base:OnUIAction(action, payload) end
function Base:Dtor()
    if self.disposed then return end
    self.disposed = true
    for i = #self.cleanups, 1, -1 do self.cleanups[i]() end
    self.cleanups = {}
    Base.Super.Dtor(self)
end
return Base
`;

export function miniScripts(name: string) {
  const classes = scriptClassNames(name);
  return {
    source: `local FX = _G.FX
local View = FX.Class("${classes.source}", "CUIView")

function View:Ctor(owner)
    View.Super.Ctor(self, owner)
end

function View:BindControls()
    -- self:TrackConnection(self.Root:WaitForChild("CloseBtn").Click:Connect(function()
    --     self:EmitUIAction("close")
    -- end))
end

function View:Render(state, config)
end
return View
`,
    integration: `local FX = _G.FX
local Preview = FX.Class("${classes.integration}", "${classes.source}")

function Preview:Ctor(owner)
    Preview.Super.Ctor(self, owner)
    self.Config = {}
    self.State = {}
end

function Preview:OnUIAction(action, payload)
    if action == "close" then self:Hide() end
end
return Preview
`,
  };
}
