# Roblox UI 代码参考

## 模块与常用函数

使用 Luau。按需查 [CUIView 基类源码](base.md)、[本地化](../../../ui-localization/references/roblox/guide.md) 和[完整展示契约](../../../ui-authoring/references/roblox/script-contract-example.md)。

- `local FX = _G.FX`，用 FX.Class 继承 CUIView。通过 FX.Loader:RequireShared 加载项目提供的 FXText，按实有模块路径调用。动态英文句子用 Text.Define 和 Text.Tr，配置文案用 Text.TrSource。
- OnReady 用 FX.Loader:PlayerGui 取得实际 ScreenGui，再用 Here 解析子路径。示例要求 **ScreenGui 根节点名为 RewardUI**，文档同名不保证根节点同名。
- 用 TrackConnection 管理 Activated，其他清理用 TrackCleanup。读取 GetUIState 和 GetUIConfig，通过 EmitUIAction 发动作。接入层处理 OnUIAction 后 RefreshUI，Render(state) 更新 Text 和 SetButtonEnabled。Show 和 Hide 管理显示。保留父构造与清理。

## 领取组件

节点与验证步骤见[公共范例](../component.md)。以下是独立 RewardUI 的两份完整运行脚本。已有页面只合入对应逻辑。

### source · 展示

```lua
local FX = _G.FX
local FXLoader = FX.Loader
local Text = FXLoader:RequireShared("Scripts.Framework.Shared.Core.FXText")
local Labels = Text.Define("Reward", { Ready = "Ready to claim", Done = "Claimed" })
local View = FX.Class("CRewardView", "CUIView")
View.BaseViewTranslationTexts = Labels

function View:OnReady()
    local root = FXLoader:PlayerGui("RewardUI")
    self.Status = FXLoader:Here(root, "Panel.StatusTxt")
    self.Claim = FXLoader:Here(root, "Panel.ClaimBtn")
    self:TrackConnection(self.Claim.Activated:Connect(function()
        if self:GetUIState().status == "Claimable" then
            self:EmitUIAction("Claim", {entryId = self:GetUIConfig().entryId})
        end
    end))
end

function View:OnShow()
    self:RefreshUI()
end

function View:Render(state)
    local ready = state.status == "Claimable"
    self.Status.Text = Text.Tr(ready and Labels.Ready or Labels.Done)
    self:SetButtonEnabled(self.Claim, ready)
end

return View
```

### integration · 模拟接入

```lua
local FX = _G.FX
local Preview = FX.Class("CRewardPreview", "CRewardView")

function Preview:Ctor(owner)
    Preview.Super.Ctor(self, owner)
    self.Config = {entryId = "online_5"}
    self.State = {status = "Claimable"}
end

function Preview:OnReady()
    Preview.Super.OnReady(self)
    self:BindUIData()
    self:Show()
end

function Preview:OnUIAction(action, payload)
    assert(action == "Claim" and payload.entryId == self.Config.entryId)
    if self.State.status ~= "Claimable" then return end
    print(action, payload.entryId)
    self.State.status = "Claimed"
    self:RefreshUI()
end

return Preview
```
