# 运行、输入与截图

调用前确认处于编辑态。NodeRef 使用唯一名称或当前节点句柄。Point 为画布设计像素 {x,y}。平台能力以 editor.project.capabilities().runtime 为准，Mini 节点激活与实际指针命中要分别验证。列表拖动检查偏移和误触，键盘输入查当前实例能力。普通截图自动压缩，精确比色指定 png。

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
| `ui:screenshot(label?, format?)` | label 为截图说明。format 默认 auto，可选 png、jpg、jpeg。等待资源和绘制完成，返回索引、标签、视图、实际图片宽高及缩放，图片随 MCP 返回 |
