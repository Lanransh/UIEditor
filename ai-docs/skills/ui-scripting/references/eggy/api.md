# 蛋仔派对 SE UI 代码参考

## 模块与基类

两个运行脚本均为 Lua 5.4。示例沿用生成的模块路径。页面继承 CUIView，接入类继承页面。需要追查调用顺序时再读 [CUIView 基类源码](base.md)。

| 入口 | 在哪里用 |
| --- | --- |
| `require("common.Framework.FShared")` | 得到 FX。用 FX.Class 声明 View 和 Preview，实例化用 Preview.New(owner) |
| `require("client.UI.Generated.CUIView")` | source 的直接父类。保留新建脚本的 CanvasName 和 ComponentName |
| `require("client.Framework.Client.Player.FCUICompClass")` | CUIView 内部的父类，提供 GetOwner、TrackConnection 等。普通页面无需再次继承 |
| `require("client.Framework.Client.FClient").UIAnim` | 基类使用的动画接口。页面在 BindControls 里调用 self:SetAnimationTarget(panel)，由 Show 和 Hide 管理 |
| `local root, View, owner = ...` | integration 的宿主入参，直接继承传入的 View。不要猜测页面 require 路径 |

以上是当前 CUIView 预览宿主提供的模块。外层 uie.execute 没有 require。游戏项目自定义模块须先核实存在和预览支持，模拟数据放 integration。不要从源脚本照搬服务、计时器、网络或业务依赖。

## 常用函数

| 用途 | 调用与约束 |
| --- | --- |
| 初始化 | OnReady 获取根、Hide、BindControls、BindUIData、首次 RefreshUI。不要在 BindControls 依赖尚未装入的模拟数据 |
| 根与节点 | self:GetRootNode() 校验画布，self.Root 缓存根。逐层 parent:FindFirstChild(name)，用 parent:GetChildren() 枚举。画布名必须实际存在且唯一 |
| 数据 | self:GetUIConfig()、self:GetUIState() 读取最新快照。接入层在 BindUIData 准备 Config 和 State，更新后 self:RefreshUI() 调用 Render(state, config) |
| 按钮 | self:BindClick(button, callback) 绑定 OnClicked 并跟踪连接，self:SetButtonEnabled(button, enabled) 同步 Disabled、TouchEnabled 和透明度。不要再绑一遍 OnClicked |
| 派发 | self:EmitUIAction(action, payload) 仅在页面显示且未释放时转发给 OnUIAction。接入层校验稳定 ID、处理回执 |
| 显示 | self:Show()、self:Hide()。使用开场动画时等动画完成再测点击。Hide 保留实例，Dtor 才释放 |
| 属性 | label.Text、button.ButtonText、node.Visible。动态图片从 self.Root:GetAttribute(key) 读取已登记值，写入 Image 或 NormalImage 等字段。向量用 Vector2.New，颜色用 Color.New |
| 清理 | self:TrackConnection(connection) 管理其他信号。self:TrackCleanup(fn) 注册清理并返回可提前调用的释放函数。覆写 Dtor 时调用父类 Dtor |

## 列表、图片与弹窗

- 列表用隐藏原型 `local row = template:Clone(true, listContainer)`，显式设置 row.Visible。按稳定 ID 复用，首次创建绑定一次，复用时更新行对应的 ID 和全部显示状态。移除时先 `connection:Disconnect()` 再 `row:RemoveFromParent()`。不要让闭包保留旧索引。
- 静态图由设计绑定显示。动态切图前保存默认值，数据缺图时恢复，不能沿用上一行。检查按钮正常、按压、禁用三态。读目标 Docs/runtime-api.md 和 Docs/ui-framework.md 核对其他控件。
- 仅在支持多页面模拟的 integration 中，父页可用 `owner:OpenPage("ConfirmUI", {entryId=id}, callback)`，子页用 `owner:ReturnResult({confirmed=true})`。先核对目标页面、宿主能力与参数契约。等待回调期间不重复打开。普通关闭用 Hide，真实跳转交给游戏接入。

## 领取组件

节点与验证步骤见[公共范例](../component.md)。以下是独立 RewardUI 的两份完整运行脚本。已有页面只合入对应逻辑。

### source · 展示

```lua
local FX = require("common.Framework.FShared")
local CUIView = require("client.UI.Generated.CUIView")
local View = FX.Class("CRewardView", CUIView)
View.CanvasName = "RewardUI"
View.ComponentName = "CRewardUIComp"

function View:BindControls()
    local panel = assert(self.Root:FindFirstChild("Panel"))
    self.Status = assert(panel:FindFirstChild("StatusTxt"))
    self.Claim = assert(panel:FindFirstChild("ClaimBtn"))
    self:BindClick(self.Claim, function()
        if self:GetUIState().status == "Claimable" then
            self:EmitUIAction("Claim", {entryId = self:GetUIConfig().entryId})
        end
    end)
end

function View:Render(state, config)
    local ready = state.status == "Claimable"
    self.Status.Text = ready and "可领取" or "已领取"
    self:SetButtonEnabled(self.Claim, ready)
end

return View
```

### integration · 模拟接入

```lua
local root, View, owner = ...
local FX = require("common.Framework.FShared")
local Preview = FX.Class("CRewardPreview", View)

function Preview:BindUIData()
    self.Config = {entryId = "online_5"}
    self.State = {status = "Claimable"}
end

function Preview:OnUIAction(action, payload)
    assert(action == "Claim" and payload.entryId == self.Config.entryId)
    if self.State.status ~= "Claimable" then return end
    print(action, payload.entryId)
    self.State.status = "Claimed"
    self:RefreshUI()
end

local preview = Preview.New(owner)
preview:OnReady()
preview:Show()
return preview
```
