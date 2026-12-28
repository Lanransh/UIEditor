# 运行、输入与截图

调用前确认处于编辑态。NodeRef 使用唯一名称或当前节点句柄。Point 为画布设计像素 {x,y}。平台能力以 editor.project.capabilities().runtime 为准，Mini 节点激活与实际指针命中要分别验证。列表拖动检查偏移和误触，键盘输入查当前实例能力。普通截图默认缩小，精确比色用后台对象调用 `u:screenshot("原图","png","full")`。

```lua
local u=editor.ui
u:screenshot("设计")
u:run()
u:screenshot("初态","png")
local errors=u:errors()
u:stop()
return errors
```

| 调用 | 参数、约束与结果 |
|---|---|
| `ui:run()` | 从设计快照启动运行副本，返回运行状态 |
| `ui:stop()` | 停止运行并回到设计视图，保留日志 |
| `ui:reset()` | 运行中重建模拟数据和运行副本，不读盘、不改设计 |
| `ui:wait(seconds)` | 等待非负秒数，允许小数，期间继续处理渲染和交互 |
| `ui:waitFor(target, timeout?)` | 等待 NodeRef 对应节点出现，返回句柄。timeout 为正秒数，默认 10 秒，受执行预算限制 |
| `ui:click(target)` | 按 NodeRef 或 Point 点击，节点直接激活，只有坐标点击验证遮挡 |
| `ui:hover(target)` | Roblox 按节点或画布坐标移入，传 nil 移出 |
| `ui:down(point)` / `ui:move(point)` / `ui:up(point?)` | 按 Point 按下、移动、释放，up 省略终点时在最后位置释放。单一指针状态跨调用保留，停止或重置时清除 |
| `ui:drag(options)` | from、to 可为 Point 或 NodeRef，节点取可用布局矩形中心。holdMs 为移动前按住的非负毫秒数，默认 0，duration 为可选非负秒数，steps 为可选插值步数 1–32，省略使用平台默认手势 |
| `ui:scroll(target, delta)` | 在 NodeRef 处滚动。delta 为垂直像素增量或 `{dx,dy}`，至少给一个有限数值，省略的轴按零处理，例如 `u:scroll(list,{dy=120})`。正值向右、向下 |
| `ui:logs(cursor?)` / `ui:errors(cursor?)` | 获取日志或仅错误，传上次返回的游标增量读取，默认从最早保留记录开始，返回记录、下一游标和截断标记 |
| `ui:screenshot(label?, format?, size?)` | label 为截图说明。size 默认 preview，等比缩小至 768×432 以内，不放大小图。full 保留当前截图尺寸，前台仍受视口缩放影响。format 默认 auto，比较无损 PNG 与质量 80 的 JPEG，取较小者。可强制 png、jpg、jpeg，查看返回 mimeType。等待资源和绘制完成，返回索引、标签、视图、实际图片宽高及缩放，图片随 MCP 返回 |

## 双画面对照

`editor.compare(src,dst[,options])` 接收两个不同的 UI 对象，同为设计态或同为运行态。左 A 来源，右 B 目标。一次返回一张 PNG 和索引、尺寸、region、source、target 等元数据。两端依次截图，先对齐数据和动画进度。不会启动、点击或保存。整屏每侧等比适配到 640×360 以内，局部每侧最多 640×480，另加 8 像素间隔和 42 像素标题栏，合图有重采样，像素级检查另取后台单图 `u:screenshot("原图","png","full")`。前台只截画板，画板须完整可见，缩小后放大不能恢复细节。检查存档优先用两个后台对象。

`editor.compare(src,dst,{region={x=0.6,y=0,width=0.4,height=0.4}})` 对两端取相同相对区域再放大。以各自画布左上角为原点，向右、向下为正，四项用 0 到 1 比例，宽高为正且不能越界。局部从原始截图裁取。不要用节点自身坐标代替画布比例。
