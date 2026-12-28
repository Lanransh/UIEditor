# uie.execute 执行与恢复

先读 [脚本 API](../../ui-script-api/SKILL.md)。每个完整示例单独传给 `uie.execute` 的 source，替换示例路径、界面名和节点名。外层为受限 Lua 5.4，没有 pcall、os、io、require。局部变量不跨调用，后台对象跨调用存在。

## 检查现场

```lua
return {project=editor.project.current(), target=editor.ui:state(),
        views=editor.listUIs(), projects=editor.project.list()}
```

核对 workspacePath、projectId、projectType、documentId、dirty、mode 和路径。单独查 `return editor.project.capabilities()`。已登记工程按返回的绝对路径调用 `editor.documents.list({project=path,offset=0,limit=50})`，遍历 items 至 nextOffset 为空。相同 UUID 用路径消歧。未登记来源跳过 documents.list，按用户指定目录只读清点，用后台 open 核实。

## 只读测量，单次完成

先确认 migrationMeasure 未占用。节点名必须唯一，同名时从树取稳定 ID，用 `local node = assert(u:get(id))`。矩形是方法返回值，调用 `node:rect()`。

```lua
local u = editor.createUI("migrationMeasure")
u:open({project="F:/Demo/UIEditorWorkspace", name="CollectionUI"})
local node = assert(u:find("PopupPanelImg"))
local result = {canvas=u:resolution(), rect=assert(node:rect()), mode=u:state().mode}
u:destroy()
return result
```

已打开目标文档时另取 `return editor.ui:resolution()`。空白前台不当作目标文档。按[节点 API](../../ui-script-api/references/nodes.md)检查属性。需要深入分析时先建独立后台对象，分次取树、图片和脚本。

## 两端对照

确认目标前台已打开正确界面、没有其他人的运行现场，migrationSource 名称未占用。只读任务不操作前台，用第二个独立只读后台对象打开已保存目标。

```lua
local src = editor.createUI("migrationSource")
src:open({project="F:/Demo/UIEditorWorkspace", name="Reward"})
return {state=src:state(), canvas=src:resolution(),
        tree=src:tree({depth=4,maxNodes=80})}
```

后台模板用 `src:open({project=path,library="templates",name="标题栏"})`，不传 writable。下例承接上一步，目标为已核对的前台。验收存档时将 dst 换为已打开目标的只读后台对象。先比设计，再比运行。大页面可拆成两次并重新取对象。

```lua
local src = assert(editor.getUI("migrationSource"))
local dst = editor.ui
assert(src:state().mode=="editing" and dst:state().mode=="editing")
editor.compare(src,dst)
src:run()
dst:run()
editor.compare(src,dst)
local result = {source=src:errors(),target=dst:errors()}
dst:stop()
src:stop()
return result
```

先看 A，再看 B。整体核对面板占屏比例、边距和层级。看不清时在 stop 前追加 `editor.compare(src,dst,{region={x=0.75,y=0,width=0.25,height=0.35}})`。根据实际位置调整 region，确保两侧标题及关闭区都在裁剪内。逐项写「来源可见事实 → 目标可见事实 → 修复或保留理由」。检查标题字高、基线、背板和截断，关闭图标中心相对底板、与面板右上角的间距和热区，正文语言按目标平台判断。疑似错位用两端 `node:rect()` 相对父框的比例复核。没看到来源、状态不同或裁掉关键区域时标待核实。旧版缺少 compare 时记录版本阻塞，单图只供排查，不能据此通过移植验收。

测试交互时，在运行初态截图后、读取日志前按[运行 API](../../ui-script-api/references/runtime.md)插入操作。以真实模板克隆和业务 ID 定位节点。将 u 分别绑定到 src 和 dst，操作后再用 `editor.compare(src,dst)` 核对结果。以下片段不能单独执行，仅适用于存在唯一 ClaimButton 且支持该输入的运行实例。

```lua
for _,u in ipairs({src,dst}) do
    local button = assert(u:find("ClaimButton"))
    u:click(button)
    u:wait(0.25)
end
editor.compare(src,dst)
```

等待单位为秒，按反馈核对派发、回执、状态和日志。仅在局部合图仍不足以检查像素时取后台 `u:screenshot("原图","png","full")`。每次最多 45 秒、500 次方法调用和 8 张图。大页面把设计、初态和交互分次执行，重新取得对象并检查模式。重跑后重新查节点。

## 制作和错误恢复

- 外层用 `u:find`、`node:get`、`node:set`。在编辑态用 `u:edit(label,fn,{dryRun=true})` 试跑，正式执行去掉第三参数，重查真实 ID。回调仅改同一 UI。保存、截图、运行和库操作放在外面。兼容制作片段用 `u:author(source,{dryRun=true})`。平台 View 的运行时方法不能直接放到外层。
- 报错时先读 error、step、completed、已返回截图与 state。先前操作可能已生效，尤其是资源复制和点击。先查结果再决定是否重试。属性或方法错误时查当前平台 capabilities 与实际节点类型，缩小到一次查询或一次修改复测。
- 连接恢复先查 `editor.listUIs()`，核对路径、文档 ID 和归属后使用 `editor.getUI(name)`。不复用他人实例。运行中不能直接编辑、重载或销毁。只停止自己启动的预览。前台草稿冲突时先重读状态和文件，不用 discardChanges。

## 释放本次后台对象

以下名称换成本次实际名称。中途失败的测量对象也要检查并释放。前台不用 destroy。

```lua
local u = editor.getUI("migrationSource")
if u then
    if u:state().mode=="running" then u:stop() end
    u:destroy()
end
return editor.listUIs()
```
