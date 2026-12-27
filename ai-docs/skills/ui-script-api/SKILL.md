---
name: ui-script-api
description: 通过 UIEditor MCP 的 uie.execute 查询工程、创建和编辑 UI 与节点、绑定资源图片或程序图片、管理存档、运行交互和截图。所有平台共用，适用于前台和后台 UI。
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

source 使用隔离的 Lua 5.4。命名空间用点，UI 和节点方法用冒号。每次调用重新声明变量，命名 UI 跨调用保留。用 return 返回普通表和标量，节点用 `:id()` 转成字符串。检查返回的 error、result、logs 和截图块。超时或断线先查状态，不重复执行写入或点击。

```lua
local u = editor.ui
return {canvas=u:resolution(), tree=u:tree({depth=3,maxNodes=80}),
        styles=editor.styles.list(), caps=editor.project.capabilities()}
```

下面示例用于蛋仔编辑态。先确认目标名称唯一，首次可给 edit 加第三个参数 `{dryRun=true}` 试跑，正式提交后重新查找节点。

```lua
local u = editor.ui
u:edit("调整奖励图标", function()
    local icon = u:find("RewardIcon") or u:create("EUIImage",{name="RewardIcon"})
    icon:set({Position={x=300,y=300},Color="#ffffff"})
end)
u:screenshot("设计")
return u:state()
```

edit 回调只做同一 UI 的设计修改。失败丢弃尚未提交的草稿。保存、运行、截图和库操作放在回调外，已经提交的修改或磁盘操作不会被后续报错撤销。用 `u:undo()`、`u:redo()` 检查历史。运行中先 `u:stop()` 再编辑。用 `u:getScript("source")` 读展示代码，`u:setScript("integration",text)` 改模拟接入，两者都支持这两种类型。平台文档中使用 ui.nodes 等旧制作环境的 Luau 片段单独传给 `u:author(luauSource,{dryRun=true,label="检查"})`，通过后去掉 dryRun。不要把 editor 调用存进展示代码。

## 资源图片与程序图片

在 UI 根登记图片，节点按 Key 引用。蛋仔工程先查 `editor.images.conflicts()` 和 `editor.images.list()`。项目图片和程序贴图共用工程唯一的文件名 Key，去掉最后一个扩展名，不含目录。跨界面复用同一文件时沿用它的 Key。优先通过 MCP 创建和保存，尽量避免直接写入贴图 JSON。用 `editor.images.list({query="Coin"})` 和 `editor.images.preview("Coin")` 核实素材。列表的 kind 为 file（文件图片）或 procedural（程序图片），可按 kind 筛选。下面假设 Coin.png 是库内唯一匹配路径。只有支持图片字段的节点提供 setImage，字段查 `editor.project.capabilities().imageFields`。

```lua
local u = editor.ui
u:find("RewardIcon"):setImage("Coin")
u:screenshot("默认图","png")
return u:resources()
```

蛋仔和 Mini 可用 Roblox 风格节点烘焙图片。先查 `u:getImages()`。新建程序贴图时先判断是否跨界面共享。仅供当前界面使用时，Key 用固定前缀 `UI_` 加能说明用途的图片英文名，例如 `UI_RewardBadge`，蛋仔工程保存为 `skins/UI_RewardBadge.json`。创建前用 `editor.images.get(key)` 检查是否已占用。若已被其他图片占用，改用更具体的英文名，例如 `UI_DailyRewardBadge`。共享图片沿用原 Key，不加此前缀。已有图片用 `node:setImage(key)` 直接复用。多输出时先用 `u:setImage(key,{output="底图"})` 登记。回调必须返回一个可绘制根节点。只改一处时用 editImage。

```lua
local u = editor.ui
u:setImage("UI_RewardBadge",function(canvas)
    local p=canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
    p:create("UIStroke",{name="Outline",Thickness=2})
    return p
end,{width=128,height=128})
u:find("RewardIcon"):setImage("UI_RewardBadge")
u:editImage("UI_RewardBadge",function(root)
    root:find("Outline"):set("Thickness",3)
end)
u:screenshot("替换后","png")
return u:getImage("UI_RewardBadge")
```

切回普通图时用 `u:find("RewardIcon"):setImage("Coin")`。静态字段在导出时解析。蛋仔的按钮状态、选中框等界面样式可用 `GetAttribute` 切换。武器、商品、头像等业务图片在编辑器里先放占位图，接入代码通过 Config/State 提供图片 ID。View 直接赋值，缺图时恢复占位，避免为每件物品登记图片。核对设计和运行截图后再保存。资源扫描无法穷举脚本分支。

## 删除 Key

确认没有动态取图依赖后，在一次编辑中解除静态绑定并删除。按钮要指定所用字段，如 `button:setImage(nil,"PressImage")`。也可以改绑到其他已登记的 Key。

```lua
local u=editor.ui
u:edit("清理奖励底图",function()
    u:find("RewardIcon"):setImage("Coin")
    u:removeImage("UI_RewardBadge")
end)
return u:getImages()
```

删除成功返回 true，未登记返回 false。仍有静态引用时会报错并回滚本次编辑。删除 Key 保留原始资产和程序图片源文件，确认后用 `u:save()` 保存。

## 常用调用

按任务查阅[工程与存档](references/project.md)、[节点与布局](references/nodes.md)、[图片与样式](references/images.md)、[运行与截图](references/runtime.md)。每次最多 45 秒、500 次方法调用和 8 张图片。分段执行时用 `editor.getUI(name)` 找回本客户端的后台对象。需要跨 stdio 重连时为客户端配置固定且独立的 `UIE_CLIENT_ID`。

- `editor.help()` 查分组。工程用 `editor.project.list()`、`editor.project.capabilities({className="Frame"})`。存档用 `editor.documents.list({project=path,offset=0,limit=50})`，遍历 items 至 nextOffset 为空。用精确引用 `editor.documents.rename(docRef,newName)`、`editor.documents.delete(docRef)`，删除前核对授权。
- `u:new(name)` 新建，`u:open(docRef)` 或 `u:open(name)` 打开，`u:document()` 取绑定。首次 `u:save()` 以界面名保存并返回引用，之后更新原文件。`u:saveAs(name)` 另存并切换。用 `u:reload()` 重读，`u:close()` 关闭。保护未保存改动。导出调用 `u:export(options)`，按当前平台核对参数和授权。
- `u:root()`、`u:get(id)`、`u:find(name)`、`u:findAll({className=type})` 返回节点或列表。节点提供 `name()`、`rect()`、`properties()`、`get(property)`、`parent()`、`children()`、`descendants()`、`find(name)`、`tree(options)`。编辑用 `parent:create(type,props)`、`n:set(property,value)`、`n:rename(name)`、`n:clone()`、`n:moveTo(parent)`、`n:delete()`。切换文档、运行或重置后重新取句柄。
- `editor.templates.list()` 查 items，`editor.templates.get(ref)` 查树，`editor.templates.preview(ref)` 看图，`u:fromTemplate(ref)` 打开未保存副本。样式用 `editor.styles.get(name)`、`parent:insertStyle(name)`、`editor.styles.save(name,node)`。
- `editor.assets.folders()` 查目录，`editor.assets.list({folder=path})` 分页，`editor.assets.get(id)` 查详情，`editor.assets.import(absolutePath,{library="project"})` 导入。导入和复制会独立写入资产库。工程图片统一用 `editor.images.list()`、`editor.images.get(key)`、`editor.images.preview(key)`。复用用 `u:setImage(key)`，查引用用 `u:getImages()`、`editor.images.references(key)`，清除静态字段用 `n:setImage(nil,field)`，确认无引用后 `u:removeImage(key)`。清理程序贴图时先保存解绑，再确认 `editor.images.references(key)` 返回 `complete=true` 且 `count=0`，用 `editor.images.delete(key)` 标记删除并 `u:save()`。仅明确要改共享原件时用 `u:editSharedImage(key,fn,output)`。
- `u:run()` 启动，`u:reset()` 重启模拟，`u:wait(seconds)` 按秒等待。用 `u:click(node)`、`u:hover(node)`、`u:scroll(node,{dy=120})`、`u:drag({from=item,to=slot,steps=8,holdMs=350})` 模拟操作。画布坐标用 `u:down({x=10,y=20})`、`u:move(point)`、`u:up()`。核对 `u:logs()`、`u:errors()`、`editor.diagnostics()` 和画面。停止后保存、重开复查。
