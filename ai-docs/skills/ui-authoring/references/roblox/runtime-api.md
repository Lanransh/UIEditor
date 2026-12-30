# 交互与模拟接入

## 节点和类

在 BindControls 中调用 FX.Loader:PlayerGui("ExampleUI") 获取当前 ScreenGui，用 FX.Loader:Here(root, "Panel.HintTxt") 相对查找子节点，也可用 PlayerGui("ExampleUI.Panel.HintTxt")。空路径或空段报错。WaitForChild 在 App 中找不到节点会立即报错。
App 提供有限的 FX.Class、模拟节点及固定的 [FXText 模块](../../../ui-localization/references/roblox/text-localization.md)。显隐、适配、Render 和接入类的职责见[展示与业务接入](presentation-contract.md)。

## 控制与诊断

在 `uie.execute` 内令 `local u=editor.ui`。用 `u:run()` 启动模拟，`u:reset()` 从初态重启，结束用 `u:stop()`。用 `u:screenshot("初态","png")` 看精确像素，省略格式自动压缩。用 `editor.diagnostics({cursor=cursor})` 读增量日志，关注截断标记。隐藏和禁用按钮不应分发。

## 模板条目克隆

运行时支持 `template:Clone()`、`node.Name = name`、`node.Parent = container`、`node:GetChildren()` 和 `node:Destroy()`，采用 Roblox 常用写法。Clone 复制完整子树、支持属性和图片信息，返回未挂载的独立副本；名称和 Visible 继承模板，事件连接不复制。隐藏模板的副本须显式设为可见，并重新连接按钮事件。按配置生成条目时，用稳定业务 ID 关联配置、状态和动作参数；不要以显示文字作为身份。

`Parent = nil` 暂时移出预览，保留属性和连接，可重新挂载。Destroy 递归移除并断开连接，重复调用无效果，销毁后不可重新挂载。文档根节点不能销毁或重新挂载。运行节点只存在于本次会话，停止和重置后不保留，也不写入设计文档、保存文件或撤销历史。用 `u:findAll({className="TextButton"})` 定位运行副本，再用 `u:click(button)` 测试。

App 使用真实 Luau 和模拟节点，覆盖公开支持的属性与接口；常用交互源码在导入后使用 Roblox 原生节点方法。App 预览通过后，仍须分别验证 Studio 与设备显示。

## 鼠标测试

运行画布自动适应窗口，滚轮不会缩放或平移编辑画布。鼠标测试使用当前运行节点。

- `u:hover(button)` 悬停，`u:hover()` 移出。`u:scroll(list,{dy=120})` 按逻辑像素滚动。
- `u:drag({from=item,to=slot,steps=8,holdMs=350})` 从道具拖到目标中心。holdMs 为按下到首次移动的模拟毫秒数，轻划用 0。目标也可传逻辑画布坐标。
- 分段测试用 `u:down({x=100,y=100})`、`u:move({x=300,y=300})`、`u:screenshot("拖动中")`、`u:up()`。通过运行节点属性和日志核实落点结果。
