---
name: ui-script-api
description: 通过 UIEditor MCP 的 uie.execute 查询工程、创建和编辑 UI 与节点、绑定资源图片或程序图片、管理存档、运行交互和截图。所有平台共用，适用于前台和后台 UI。
metadata:
  task: editor
  platform: all
---

# UIEditor 脚本 API

先用 `uie.docs.read` 读取 `AGENTS.PROJECT.md`。下列 JSON 可直接作为 `uie.execute` 参数。

```json
{"source":"return {project=editor.project.current(), main=editor.ui:state(), views=editor.listUIs()}"}
```

**默认在前台主对象 `editor.ui`（main）打开、新建、编辑、运行和保存目标 UI，让用户看到制作过程。** 核对工作区、平台、存档、dirty 和 mode。已打开目标就直接复用，不要另建可写后台副本。跨工程参考按[迁移技能](../ui-cross-platform-migration/SKILL.md)用只读后台对象打开来源。用户明确要求后台制作时才使用可写后台对象。

冷启动或切换制作工程时用 `editor.project.open(工作区绝对路径)`，默认显示窗口。冷启动时让它成为第一条操作，随后重读平台入口。用户要求显示已最小化的窗口时，可用同一路径恢复，不要每步重复打开。切换前保护未保存的修改和运行现场。

较长任务按可独立验收的部分分次调用 `uie.execute`，例如先完成并提交主面板和标题，再处理内容和按钮。每阶段在主画布核对结果，保持相关联的改动在同一事务内。查资料、准备素材或 `dryRun` 期间画布可能没有变化，耗时较长时主动告诉用户正在做什么、下一步会看到什么。

## 先读后改

**执行前先区分四种环境。** 外层没有 pcall、os、io、require。用 editor.help() 和 editor.project.capabilities() 查询支持的方法、属性、节点类型与运行输入。不要将平台运行脚本当作编辑器命令。

| 环境 | 从哪里执行 | 适用接口 |
| --- | --- | --- |
| 外层 Lua 5.4 | uie.execute 的 source | editor.ui、u:find、node:get、node:set、u:edit、u:errors、u:logs |
| 兼容制作片段 Luau | u:author(source,options) | ui.nodes、ui.skins，仅在片段内部有效 |
| 页面 View | 存入 source 脚本 | 根据目标使用 FX.Loader、FindFirstChild 或 WaitForChild 等，见[平台函数](../ui-scripting/SKILL.md) |
| 模拟接入 | 存入 integration 脚本 | 提供数据、处理 OnUIAction 并刷新，不连接真实业务 |

每次先 `local u=editor.ui` 并读 `u:state()`。只停止自己开启的预览。编辑后保存，`u:run()` 一次，点击或拖动后查日志和截图。`reset()` 后已经在运行。失败先查 errors 和 state，再决定是否 stop。停止后 `reload()` 重读已保存版本，复测关键动作。先 `editor.getUI(name)` 查已有后台实例，避免重复创建。

source 使用隔离的 Lua 5.4。命名空间用点，UI 和节点方法用冒号。每次调用重新声明变量，命名 UI 跨调用保留。用 return 返回普通表和标量，节点用 `:id()` 转成字符串。检查返回的 error、result、logs 和截图块。超时或断线先查状态，不重复执行写入或点击。

```lua
local u = editor.ui
return {canvas=u:resolution(), tree=u:tree({depth=3,maxNodes=80}),
        styles=editor.styles.list(), caps=editor.project.capabilities()}
```

下例在已打开且处于编辑态的目标中试跑。将 RewardIcon 换成已核实的唯一节点名。需要正式编辑时才去掉第三参数，再重新查节点并截图。

```lua
local u = editor.ui
assert(u:state().mode == "editing")
u:edit("检查图标显示", function()
    -- 已知层级时用 u:find("Panel.Box.RewardIcon")，任一级缺失返回 nil。
    local icon = assert(u:find("RewardIcon"))
    icon:set("Visible", true)
end, {dryRun=true})
return u:state()
```

edit 回调只做同一 UI 的设计修改。失败丢弃尚未提交的草稿。保存、运行、截图和库操作放在回调外，已经提交的修改或磁盘操作不会被后续报错撤销。用 `u:undo()`、`u:redo()` 检查历史。运行中先 `u:stop()` 再编辑。用 `u:getScript("source")` 读展示代码，`u:setScript("integration",text)` 改模拟接入，两者都支持这两种类型。平台文档中使用 ui.nodes 等旧制作环境的 Luau 片段单独传给 `u:author(luauSource,{dryRun=true,label="检查"})`，通过后去掉 dryRun。不要把 editor 调用存进展示代码。

## 按任务查阅

包内目录为 `skills/ui-script-api/references/`。已知路径直接读对应文件，不一次加载全部示例。

- [工程和存档](references/project.md) · 新建、打开、草稿、存档、后台实例。
- [节点与布局](references/nodes.md) · 查树、定位、创建、属性、矩形。完整制作流程见[UI 制作](../ui-authoring/SKILL.md)。
- [图片与样式](references/images.md) · 先查绑定和引用。需要创建、修改或删除时读[图片示例](references/image-authoring.md)。局部修改用 `u:editImage(...)`，程序图详见[绘制指南](references/skin-art.md)。
- [运行与截图](references/runtime.md) · 运行、输入和日志。移植验收必须用 `editor.compare(src,dst)` 查看并排 PNG，细节用 region。普通截图默认缩小，按需取 full。写页面逻辑才读[交互脚本](../ui-scripting/SKILL.md)。
- [报错排查](references/troubleshooting.md) · 先确认已执行步骤和当前模式，再重试最小操作。

每次最多 45 秒、500 次方法调用和 8 张图片。分段执行时用 `editor.getUI(name)` 找回本客户端的后台对象。需要跨 stdio 重连时为客户端配置固定且独立的 `UIE_CLIENT_ID`。
