# 蛋仔 SE UI 框架速查

先读 `editor.ui:getScript("source")` 与 `editor.ui:getScript("integration")`，保留生成的类名、CanvasName、ComponentName 和返回值。新增页面用 `u:new(name)` 生成骨架。只改外观时无需重写脚本。

## 代码放在哪里

| 位置 | 职责 | 常用入口 |
|---|---|---|
| `uie.execute` 外层 | 编辑设计、运行和验收 | `local u=editor.ui`，`u:find("Panel"):find("Icon"):get("Image")` |
| `*.view.luau` 即 source | FX.Class 继承 CUIView，缓存控件、按快照显示、发动作 | `self.Root:FindFirstChild("Panel")`，`self:BindClick`，`self:EmitUIAction` |
| `*.example.luau` 即 integration | `local root, View, owner = ...`，继承 View，提供模拟数据及回执 | `BindUIData`，`OnUIAction`，`self:RefreshUI()` |
| 游戏接入类 | 继承导出的 View，订阅真实数据、提交动作、刷新 | 单独保存。资格、扣款、发奖由业务处理 |

两个预览脚本都用 Lua 5.4。用普通 if 语句和 `n = n + 1`。不支持 Luau 类型、if 表达式、复合赋值。外层没有 require。预览只允许框架提供的模块，不能用 pcall、os.clock、io、FX.Task:Delay 或 ConvertToLocalPosition。按 `editor.project.capabilities()` 的 authoring 与 runtime 分开查方法，节点属性用 `{className="EUIButton"}` 查。输入框是 EUIInputField。

## 首次打开、刷新和关闭

1. 模拟脚本创建 `local page = Preview.New(owner)`，调用 `page:OnReady()`。基类按 CanvasName 找唯一根，隐藏页面，依次调用 BindControls、BindUIData、RefreshUI。首次 Render 时界面仍隐藏。
2. View 在 BindControls 逐层 `assert(parent:FindFirstChild("Icon"))` 并缓存。不能用 `parent.Icon`。静态按钮只在这里 BindClick 一次。用 `self:SetButtonEnabled(button, enabled)` 统一控制禁用、触摸与透明度。
3. 接入类在 BindUIData 填好 self.Config 和 self.State。RefreshUI 调用 `Render(state, config)`，每次都恢复文本、状态图、可见性和禁用态。不要在 Render 重绑事件或递归刷新。
4. 模拟脚本 `page:Show()` 后 `return page`。点击经 `self:EmitUIAction("Purchase", {productId=id})` 到接入类 `OnUIAction(action, payload)`。默认处理会报错。接入类更新模拟快照后刷新。Hide 保留实例，再次 Show 会按需刷新。不要直接改 _shown、_ready 等基类字段。
5. 动态列表按稳定业务 ID 复用 `template:Clone(true, parent)`。移除单项时先 Disconnect 再 RemoveFromParent。页面级连接交给 TrackConnection，其他释放操作用 TrackCleanup，Dtor 统一清理。见[完整双脚本示例](script-contract-example.md)和[列表规范](ui-authoring.md)。

## 商品图从有图切回缺图

下面两段可接入现有骨架。前提是根下有 EUIImage 名为 Icon，已静态绑定占位图。模拟用的 Gem 已在当前 UI 登记。文件 Key 是查找名，预览引用只在当前会话有效。游戏接入层改为提供游戏图片 ID，无需登记每件商品。

View 中合入对应方法，示例类名按实际骨架替换。

```lua
function CShopView:BindControls()
    self.Icon = assert(self.Root:FindFirstChild("Icon"))
    self.Placeholder = self.Icon.Image
end

function CShopView:Render(state, config)
    local image = state.icon
    self.Icon.Image = image and image ~= "" and image or self.Placeholder
end
```

模拟脚本中提供 State。测试缺图时把 `self.State.icon` 设为空串后调用 `self:RefreshUI()`。不要把 `"Gem"`、本地资产 ID、路径或自造地址直接赋给 Image。

```lua
function Preview:BindUIData()
    self.Config = {}
    self.State = { icon = assert(self.Root:GetAttribute("Gem"), "请先登记 Gem") }
end
```

静态图只需绑定。内置选中图、按钮状态图使用 `self.Root:GetAttribute(key)`。旧版节点属性只从原宿主读取。详见[图片设置](editor-api.md)和[预览事件](runtime-api.md)。
