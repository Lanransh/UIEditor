# 交互与模拟接入

## 节点和类

新页面使用 CUIView v1。正式运行时，GetRootNode 在所属玩家 PlayerGui.EuiManager:GetRootNode() 的直接子节点中精确查找 CanvasName，重名、失效和临时画布会报错。BindControls 从 self.Root 逐层查找面板。预览中 integration 接收 root、页面类和模拟 owner，返回已就绪的预览实例。旧脚本仍接收原参数。详见[展示与业务接入](presentation-contract.md)。

## 控制与诊断

- 运行：从当前界面启动预览，检查首次显示、隐藏重开、重复刷新、禁用和失败恢复。停止后运行副本丢弃。
- 点击：用 OnClicked:Connect 绑定一次，保存连接并在销毁时 Disconnect。按钮显式开启 TouchEnabled，按业务状态设置 Disabled 和 TouchEnabled，按遮挡需求设置 SwallowTouchEnabled。
- 日志：检查动作名、稳定 ID、调用次数及错误路径。模拟拒绝和无回执时，按钮仍按当前业务状态工作。
- 截图：对照设计态和各运行状态，检查内容、触摸区域与适配。App 只模拟部分 SE API，原生输入、资源加载、滚动回弹及网络结果另验。

## 模板条目克隆

固定控件直接绑定。新增动态业务 ID 时，按运行环境使用设计原型：

- SE 客户端：用 `template:Clone(true, listContainer)` 深拷贝条目原型及子节点，再设置名称、数据和可见性。每个实例独立绑定事件。
- App 预览支持同一 Clone 调用，复制属性、Attribute 和子节点，事件需重新绑定。

依据稳定 ID 复用、排序和移除，移除前释放连接。RemoveFromParent 仅处理层级，不替代资源清理。

## 鼠标测试

- 点击：用真实命中区域验证主操作、关闭和禁用。透明节点也可能挡住下层输入，分别检查遮挡和穿透。
- 滚动：检查首尾、增删、重排及刷新后的滚动位置，滚动后再点选，核对业务 ID。
- 拖动：检查按下、移动、抬起、取消和区域外释放。核对拖动后不误触点击，屏幕坐标与 UI 坐标按实际画布转换。
- 用 `uie.runtime.batch` 顺序执行 1–32 步。示例参数中的 ID 换成实际稳定节点 ID：
  `{"compact":true,"steps":[{"action":"run"},{"action":"click","id":"按钮ID","dispatched":true},{"action":"stop"}]}`。按场景追加 assert 检查状态，需截图时先停在目标状态，截图后再 stop。失败查看 results 中的 index、error、skipped 数和 diagnostics，后续 stop 可能被跳过。

## 展示脚本常用值

- 运行时用 Vector2.New(x, y) 表示位置与尺寸，用 Color.New(r, g, b, 255) 表示不透明颜色，通道为 0–255。不要传普通表。Position 表示锚点在父节点局部空间的位置，左下为原点，Y 向上。自动化手势坐标另按[制作 API](editor-api.md)处理。
- 文本用 Text 或 ButtonText。EUIImage 的 Image、按钮的 NormalImage、PressImage、DisableImage 使用对应图片值。颜色用 Color 或 ButtonNormalColor、ButtonPressColor、ButtonDisableColor，白色保持原图。运行时先按设计键 GetAttribute 取图，详细示例见[制作 API](editor-api.md)。
- OnClicked:Connect 返回连接，销毁时 Disconnect。TrackConnection、Render 和 EmitUIAction 由项目提供。App 仅模拟已支持的节点、属性和事件，不假定其他接口可用。
