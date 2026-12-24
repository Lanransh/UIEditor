# 交互与模拟接入

## 节点和类

在 OnReady 中从传入的 root 用 FindFirstChild 逐层查找子节点。地图客户端从 `game:GetService("Players").LocalPlayer.PlayerGui.EuiManager:GetRootNode()` 取得根节点，按实际画布层级调整路径。必需节点缺失时报告完整路径。
App 调用 source 时传入 root，调用 integration 时传入 root 和 source 的返回值。示例中的 View、生命周期与连接托管由项目 Lua 定义。显隐、适配、Render 和接入层的职责见[展示与业务接入](presentation-contract.md)。

## 控制与诊断

- 运行：从当前界面启动预览，检查首次显示、隐藏重开、重复刷新、禁用和失败恢复。停止后运行副本丢弃。
- 点击：用 OnClicked:Connect 绑定一次，保存连接并在销毁时 Disconnect。按钮显式开启 TouchEnabled，按业务状态设置 Disabled 和 TouchEnabled，按遮挡需求设置 SwallowTouchEnabled。
- 日志：检查动作名、稳定 ID、调用次数及错误路径。模拟拒绝和无回执时，按钮仍按当前业务状态工作。
- 截图：对照设计态和各运行状态，检查内容、触摸区域与适配。App 只模拟部分 SE API，原生输入、资源加载、滚动回弹及网络结果另验。

## 模板条目克隆

固定控件直接绑定。新增动态业务 ID 时，按运行环境使用设计原型：

- SE 客户端：用 `template:Clone(true, listContainer)` 深拷贝条目原型及子节点，再设置名称、数据和可见性。每个实例独立绑定事件。
- App 预览：用 `game:GetService("World"):CreateUnit` 按原型逐层创建，指定 Name 和 Parent，位置用 Vector2.New。

依据稳定 ID 复用、排序和移除，移除前释放连接。RemoveFromParent 仅处理层级，不替代资源清理。

## 鼠标测试

- 点击：用真实命中区域验证主操作、关闭和禁用。透明节点也可能挡住下层输入，分别检查遮挡和穿透。
- 滚动：检查首尾、增删、重排及刷新后的滚动位置，滚动后再点选，核对业务 ID。
- 拖动：检查按下、移动、抬起、取消和区域外释放。核对拖动后不误触点击，屏幕坐标与 UI 坐标按实际画布转换。
- 试玩：按 eggy-se-eui-playtest 准备场景，启动目标地图，检查日志断言和截图，停止本次启动的试玩。按 App、原生画布、试玩、真机和真实业务分别记录结果，标明未执行项。
