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
