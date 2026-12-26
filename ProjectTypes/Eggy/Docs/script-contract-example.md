# 脚本数据契约示例

新页面 RewardUI 使用 CUIView v1。画布下的 Panel 包含 TitleTxt、StatusTxt 和 ClaimBtn。保留新建页面生成的前五行声明，按实际节点替换绑定和渲染。

## source

```lua
local FX = require("common.Framework.FShared")
local CUIView = require("client.UI.Generated.CUIView")
local CRewardView = FX.Class("CRewardView", CUIView)
CRewardView.CanvasName = "RewardUI"
CRewardView.ComponentName = "CRewardUIComp"

-- Config 包含稳定的 entryId 和标题 title，均为字符串。
-- State.status 取 Locked、Claimable 或 Claimed，error 为可选提示。
-- 业务子类在 BindUIData 中准备快照并订阅变化，收到结果后刷新。
function CRewardView:BindControls()
    local panel = assert(self.Root:FindFirstChild("Panel"), "RewardUI/Panel")
    self.Title = assert(panel:FindFirstChild("TitleTxt"), "RewardUI/Panel/TitleTxt")
    self.Status = assert(panel:FindFirstChild("StatusTxt"), "RewardUI/Panel/StatusTxt")
    self.Claim = assert(panel:FindFirstChild("ClaimBtn"), "RewardUI/Panel/ClaimBtn")
    local image = self.Claim:GetAttribute("正常图片")
    if image and image ~= "" then
        self.Claim.NormalImage = image
    end
    self:BindClick(self.Claim, function()
        if self:GetUIState().status == "Claimable" then
            self:EmitUIAction("Claim", { entryId = self:GetUIConfig().entryId })
        end
    end)
end

-- 根据最新快照更新领取许可。
-- @param state table 奖励状态
-- @param config table 条目配置
function CRewardView:Render(state, config)
    self.Title.Text = config.title
    local labels = { Locked = "未达成", Claimable = "可领取", Claimed = "已领取" }
    self.Status.Text = state.error or labels[state.status] or "暂无数据"
    self:SetButtonEnabled(self.Claim, state.status == "Claimable")
end

return CRewardView
```

## integration：用同一份契约提供模拟数据

```lua
local root, View, owner = ...
local FX = require("common.Framework.FShared")
local Preview = FX.Class("CRewardPreview", View)

-- 仅提供示例快照。
function Preview:BindUIData()
    self.Config = { entryId = "online_5", title = "在线 5 分钟奖励" }
    self.State = { status = "Claimable" }
end

-- 仅模拟成功回执。
-- @param action string 动作名
-- @param payload table 业务标识
function Preview:OnUIAction(action, payload)
    assert(action == "Claim" and payload.entryId == self.Config.entryId)
    print(action, payload.entryId)
    self.State = { status = "Claimed" }
    self:RefreshUI()
end

local preview = Preview.New(owner)
preview:OnReady()
preview:Show()
return preview
```

游戏侧单独加载 `client.UI.Generated.CRewardView`，用 FX.Class 定义继承该类的接入组件。由玩家构造挂载接入组件，玩家广播 OnReady，业务入口决定何时 Show。Claim 只提交 entryId，资格与结算由服务端处理。示例不注册真实组件。

## 字典字段示例

列表契约写到叶子字段，并注明键如何对应配置 ID。

```lua
-- State.entries: table，必填；按 kind，再按条目 id 索引的字典，不是数组。
-- entries[kind]: table，每个配置分组必填；kind 为 online/signin/task。
-- entries[kind][id]: table，每个配置条目必填；id = Config.groups 中对应 items 的 id。
-- entries[kind][id].status: string，必填；Locked / Claimable / Claimed，无默认值。
-- entries[kind][id].current: number，task 必填；单位与 config.target 相同，无默认值。
-- 无条目分组使用 {}；缺少配置要求的分组或条目报错，不默认当作 Locked。
```
