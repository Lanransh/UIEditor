# 迷你世界 Mini UI 代码参考

## 模块与基类

Mini 编辑器预览为 Lua 5.4，预览环境没有通用 require。使用宿主注入的 `local FX = _G.FX`。不要引入其他平台的模块路径。需要核对内部实现时再读 [CUIView 基类源码](base.md)。

| 入口 | 用途 |
| --- | --- |
| FX.Class("CRewardView", "CUIView") | 声明展示类。CUIView 继承 FCUICompClass，父构造初始化 self.Root 和清理队列 |
| FX.Class("CRewardPreview", "CRewardView") | 声明模拟接入类。两个模块分别返回类，宿主负责实例化并 Show。不要在脚本末尾自行 New 或 Show |
| FX.GetClass(name) | 查预览中已注册的类。不能用来加载磁盘文件 |
| FX.Loader:PlayerGui(name)、FX.Loader:Here(node, path) | 预览中按当前画布和点分路径查找。普通 View 优先从 self.Root 逐层获取子节点 |
| _G.FC.UIAnim | 基类可选动画依赖，页面用 self:SetAnimationTarget(panel) 选择动画容器，避免自行调用时与基类重复播放 |
| FX.Preview | 仅用于支持页面导航的模拟接入。真实游戏跳转由接入层实现 |

## 常用函数

| 用途 | 调用与约束 |
| --- | --- |
| 初始化 | 在 Ctor 内先调本类.Super.Ctor(self, owner)。宿主调用 OnReady，依次执行 BindControls、BindUIData 和首次 RefreshUI，再调用 Show。游戏由外部决定显示时机。不要在 Render 中连接事件 |
| 节点 | self:GetRootNode()、self.Root、parent:WaitForChild(name)、parent:FindFirstChild(name)、parent:GetChildren()。预览 WaitForChild 要求节点已存在，可选节点用 FindFirstChild |
| 数据 | self:GetUIState()、self:GetUIConfig()。RefreshUI 调用 Render(state, config) |
| 显示 | 设计态 TextLabel、TextButton 设置 Text，运行时更新 node.Title。node.Visible 控制显示，button.Enabled 控制可点。不要把节点的设计属性直接当作运行属性 |
| 事件 | button.Click:Connect(fn) 返回连接。用 self:TrackConnection(connection) 管理固定按钮。self:EmitUIAction(action, payload) 在已显示、未释放时转发给 OnUIAction |
| 生命周期 | self:Show()、self:Hide()。动画期间等待显示完成。基类通过 OnUpdate 推进显隐，覆写时保留父调用 |
| 释放 | self:TrackCleanup(fn) 登记清理，Dtor 逆序执行。单项提前移除时显式 Disconnect 和 Destroy。覆写 Dtor 末尾调用父类 Dtor |

## 列表、模拟场景与弹窗

- 普通列表用 `local row = template:Clone()`，再设置 `row.Parent = list`、`row.Visible = true`。以业务 ID 保存行与连接，复用时更新 Title、Enabled 和可见性。移除时先 `connection:Disconnect()` 再 `row:Destroy()`。重排后点击读取当前业务 ID。
- 虚拟 UIList 使用与列表同级的隐藏模板。初始化时一次 `list:SetVirtual(template)`。需要创建时绑定用 NotifyItemRegister，刷新用 `list.NotifyItemRefresh:Connect(function(item, index) ... end)`。最后 `list:SetVirtualItemNum(#rows)`。预览 index 从 0 开始，Lua 数组读 rows[index + 1]。复用时更新当前 ID，不能在每次刷新中新增连接。与普通克隆方式二选一。预览不支持 SetVirtualAndLoop。
- 模拟多状态时在 Preview:Ctor 提供 self.Scenes 和 self.InitialScene。每个场景函数接收实例，重设完整 Config 和 State。需要弹窗入参时用 Preview:OnOpen(payload)，宿主在 Show 前调用。
- 模拟父页用 `FX.Preview:Open("ConfirmUI", {entryId=id}, callback)`，子页用 `FX.Preview:Return({confirmed=true})`。仅在宿主和目标页面支持时使用。回调更新模拟状态后 RefreshUI。单页隐藏用 Hide。

## 领取组件

节点与验证步骤见[公共范例](../component.md)。以下是独立 RewardUI 的两份完整运行脚本。已有页面只合入对应逻辑。

### source · 展示

```lua
local FX = _G.FX
local View = FX.Class("CRewardView", "CUIView")

function View:Ctor(owner)
    View.Super.Ctor(self, owner)
end

function View:BindControls()
    local panel = self.Root:WaitForChild("Panel")
    self.Status = panel:WaitForChild("StatusTxt")
    self.Claim = panel:WaitForChild("ClaimBtn")
    self:TrackConnection(self.Claim.Click:Connect(function()
        if self:GetUIState().status == "Claimable" then
            self:EmitUIAction("Claim", {entryId = self:GetUIConfig().entryId})
        end
    end))
end

function View:Render(state, config)
    local ready = state.status == "Claimable"
    self.Status.Title = ready and "可领取" or "已领取"
    self.Claim.Enabled = ready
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

function Preview:OnUIAction(action, payload)
    assert(action == "Claim" and payload.entryId == self.Config.entryId)
    if self.State.status ~= "Claimable" then return end
    print(action, payload.entryId)
    self.State.status = "Claimed"
    self:RefreshUI()
end

return Preview
```
