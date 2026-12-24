# 脚本数据契约示例

根节点下已有 Panel（EUILayout），内含 TitleTxt、StatusTxt（EUITextLabel）和 ClaimBtn（EUIButton）。下例展示同一份 View 契约在 App 模拟与 SE 客户端中的接入。制作时替换为实际节点、字段和动作。

## source

```lua
--[[
单条奖励接入契约

职责边界
  View 按奖励状态更新文字和点击许可。客户端接入订阅状态并发请求。服务端校验资格并负责发奖。

Config
  entryId: string，必填，稳定奖励条目 ID。
  title: string，必填，由配置提供的中文标题。

State（首次显示前提供完整状态）
  status: string，必填，Locked / Claimable / Claimed，无默认值。
  error: string，可选，默认 nil，业务返回的可展示中文错误。

展示、动作与结果
  文字优先显示 error，否则按 status 显示。仅 Claimable 允许发送 Claim。
  payload.entryId 为当前 Config.entryId。成功采用权威结果，失败更新 error 和实际 status。

接口与接入顺序（除注明外均无返回值）
  1. 在独立客户端模块中接入 CRewardView，画布就绪后传入根节点，只挂载游戏接入实例。
  2. Ctor(root: EUINodeBase, config: table, state: table) 保存根节点和 Config/State。
     使用 GetUIConfig() -> Config、GetUIState() -> State；分别读取 self.Config、self.State。
  3. 调用 OnReady()，先绑定节点，再 BindUIData()、Show()。
     需要订阅时覆写 BindUIData()，读取完整状态、RefreshUI() 并订阅一次，取代默认的单次刷新。
     TrackConnection(connection) 托管并返回原连接。后续写入完整 State，再调用 RefreshUI()。
  4. 必须实现 OnUIAction(action: string, payload: table)，用 Claim 和 entryId 发送请求。
     按钮继续按当前状态工作。服务端校验领取资格，保证每份奖励只发一次并同步权威状态。
     客户端收到数据更新后刷新。默认实现会报错，接入时替换该方法。
  5. 页面显隐使用 Show()/Hide()。OnShow() 刷新当前状态，隐藏期间保留订阅。
     Render、按钮绑定、EmitUIAction 和 SetButtonEnabled 由 View 管理。
  6. 销毁时调用 Dtor()：断开连接并隐藏面板，允许初始化失败后清理和重复调用。

最小完整数据示例（由接入层准备）：
  self.Config = {
      entryId = "online_5",
      title = "在线 5 分钟奖励",
  }
  self.State = {
      status = "Claimable",
  }
]]
local CRewardView = {}

-- 保存页面根节点和首次显示所需的数据。
-- @param root EUINodeBase 页面根节点
-- @param config table 奖励配置
-- @param state table 初始奖励状态
function CRewardView:Ctor(root, config, state)
    self.Root = root
    self.Config = config
    self.State = state
end

-- 托管一次绑定，销毁时统一断开。
-- @param connection table 事件连接
-- @return table 原连接
function CRewardView:TrackConnection(connection)
    table.insert(self._connections, connection)
    return connection
end

-- 读取当前配置。
-- @return table 奖励配置
function CRewardView:GetUIConfig()
    return self.Config
end

-- 读取当前完整状态。
-- @return table 奖励状态
function CRewardView:GetUIState()
    return self.State
end

-- 仅在数据变化时更新内容。
function CRewardView:RefreshUI()
    self:Render(self:GetUIState())
end

-- 默认执行一次刷新，游戏接入可替换为首次刷新并订阅。
function CRewardView:BindUIData()
    self:RefreshUI()
end

-- 只转发动作，真实校验由服务端负责。
-- @param action string 动作名
-- @param payload table 动作参数
function CRewardView:EmitUIAction(action, payload)
    self:OnUIAction(action, payload)
end

-- 同步显示状态和触摸许可。
-- @param button table 领取按钮
-- @param enabled boolean 是否可操作
function CRewardView:SetButtonEnabled(button, enabled)
    button.Disabled = not enabled
    button.TouchEnabled = enabled
end

-- 绑定已有节点与按钮事件；刷新时不重复连接。
function CRewardView:OnReady()
    assert(not self._connections, "奖励面板已经绑定")
    self.Panel = assert(self.Root:FindFirstChild("Panel"), "缺少 Panel")
    self.TitleTxt = assert(self.Panel:FindFirstChild("TitleTxt"), "缺少 Panel.TitleTxt")
    self.StatusTxt = assert(self.Panel:FindFirstChild("StatusTxt"), "缺少 Panel.StatusTxt")
    self.ClaimBtn = assert(self.Panel:FindFirstChild("ClaimBtn"), "缺少 Panel.ClaimBtn")
    local connections = {}
    self._connections = connections
    -- 点击时读取当前条目 ID，交给接入层处理。
    self:TrackConnection(self.ClaimBtn.OnClicked:Connect(function()
        if self._connections ~= connections or self:GetUIState().status ~= "Claimable" then
            return
        end
        self:EmitUIAction("Claim", { entryId = self:GetUIConfig().entryId })
    end))
    self:BindUIData()
    self:Show()
end

-- 显示面板并刷新。
function CRewardView:Show()
    self.Panel.Visible = true
    self:OnShow()
end

-- 隐藏期间保留订阅。
function CRewardView:Hide()
    self.Panel.Visible = false
end

-- 释放已建立的连接，并隐藏已找到的面板。
function CRewardView:Dtor()
    local connections = self._connections
    self._connections = nil
    if connections then
        for _, connection in ipairs(connections) do
            connection:Disconnect()
        end
    end
    if self.Panel then
        self:Hide()
    end
end

-- 打开时读取最新状态，不重新绑定事件。
function CRewardView:OnShow()
    self:RefreshUI()
end

-- 根据完整展示状态刷新；字段定义与数据样例见文件头 RewardState。
-- @param state table RewardState；status 必填，error 可选
function CRewardView:Render(state)
    self.TitleTxt.Text = self:GetUIConfig().title
    local statusText = ""
    if state.error then
        statusText = state.error
    elseif state.status == "Locked" then
        statusText = "未达成"
    elseif state.status == "Claimable" then
        statusText = "可领取"
    elseif state.status == "Claimed" then
        statusText = "已领取"
    else
        error("未知奖励状态: " .. tostring(state.status))
    end
    self.StatusTxt.Text = statusText
    self:SetButtonEnabled(self.ClaimBtn, state.status == "Claimable")
end

-- 由游戏接入覆写，不在展示层执行业务。
-- @param action string 本页面仅发送 Claim
-- @param payload table { entryId: string }，稳定条目 ID
function CRewardView:OnUIAction(action, payload)
    error("奖励接入必须实现 OnUIAction")
end

return CRewardView
```

## integration：用同一份契约提供模拟数据

```lua
local root, CRewardPreview = ...
local initView = CRewardPreview.Ctor

-- 准备符合 View 契约的模拟数据。
-- @param root EUINodeBase 编辑器根节点
function CRewardPreview:Ctor(root)
    local config = {
        entryId = "online_5",
        title = "在线 5 分钟奖励",
    }
    local state = {
        status = "Claimable",
    }
    initView(self, root, config, state)
end

-- 模拟立即成功；已领取的奖励不会再次处理。
-- @param action string 本页面仅支持 Claim
-- @param payload table { entryId: string }，须与当前配置一致
function CRewardPreview:OnUIAction(action, payload)
    assert(action == "Claim", "不支持的奖励动作: " .. tostring(action))
    assert(payload.entryId == self.Config.entryId, "未知奖励条目")
    if self.State.status ~= "Claimable" then
        return
    end
    print(action, payload.entryId)
    self.State.status = "Claimed"
    self.State.error = nil
    self:RefreshUI()
end

CRewardPreview:Ctor(root)
CRewardPreview:OnReady()
return CRewardPreview
```

运行示例并点击 Claim，检查状态从 Claimable 变为 Claimed。再分别提供 Locked 和带 error 的状态，核对按钮与提示。模拟只接收动作、暂不更新状态时，验证 Claim 仍可点击。

## SE 客户端接入

将 source 保存为 `client/RewardView.lua`，下例保存为 `client/RewardUI.lua`。画布就绪后，用 `game:GetService("Players").LocalPlayer.PlayerGui.EuiManager:GetRootNode()` 取得屏幕根节点，再沿实际画布层级找到包含 Panel 的页面根节点。从客户端入口调用 `RewardUI.Init(root, rewardClient, entryId)`，卸载页面或切换画布时调用 `RewardUI.Destroy()`。

`rewardClient` 由项目业务层提供。GetConfig 和 GetState 读取本地已同步的完整数据，Subscribe 注册状态通知并返回可 Disconnect 的连接，RequestClaim 发送请求。四者使用同一个稳定条目 ID。由服务端校验、结算并同步状态。

```lua
local CRewardView = require("client.RewardView")
local RewardUI = {}
local activeView

-- 绑定一个页面，订阅权威状态，并在画布就绪后首次显示。
-- @param root EUINodeBase 页面根节点
-- @param rewardClient table 项目提供的奖励客户端接口
-- @param entryId string 稳定奖励条目 ID
function RewardUI.Init(root, rewardClient, entryId)
    assert(not activeView, "奖励界面已经初始化")
    local view = setmetatable({}, { __index = CRewardView })
    view:Ctor(root, rewardClient:GetConfig(entryId), rewardClient:GetState(entryId))

    -- 注册一次订阅，再取最新完整数据。
    function view:BindUIData()
        self:TrackConnection(rewardClient:Subscribe(entryId, function(state)
            if activeView == self then
                self.State = state
                self:RefreshUI()
            end
        end))
        self.State = rewardClient:GetState(entryId)
        self:RefreshUI()
    end

    -- 仅把领取意图发给业务层。
    -- @param action string 本页面仅发送 Claim
    -- @param payload table { entryId: string }，稳定条目 ID
    function view:OnUIAction(action, payload)
        assert(action == "Claim", "不支持的奖励动作: " .. tostring(action))
        rewardClient:RequestClaim(payload.entryId)
    end

    activeView = view
    local ok, reason = pcall(view.OnReady, view)
    if not ok then
        RewardUI.Destroy()
        error(reason, 0)
    end
end

-- 解除当前页面的订阅和点击连接。
function RewardUI.Destroy()
    local view = activeView
    activeView = nil
    if view then
        view:Dtor()
    end
end

return RewardUI
```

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
