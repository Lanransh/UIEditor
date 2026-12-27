# 两端对照与恢复

每个代码块分别作为 `uie.execute` 的 source。先核对 `editor.project.current()` 是目标工程，`editor.listUIs()` 中没有同名实例。来源读取磁盘版本，未保存的前台变化不会自动同步。

## 只读取证

```lua
local src=editor.createUI("rewardSource")
src:open({project="F:/Demo/UIEditorWorkspace",name="Reward"})
src:screenshot("来源设计","png")
return {state=src:state(),canvas=src:resolution(),tree=src:tree({depth=4,maxNodes=80}),
        images=src:getImages(),target=editor.ui:state()}
```

对照项目模板时用 `src:open({project=path,library="templates",name="标题栏"})`，支持只读运行、截图、停止和重载。模板与同名项目界面分库查找。同名时改传 documentId。用 `src:getScript("source")` 和 `src:getScript("integration")` 分开读两份脚本。查清数据、动作和素材后再在前台制作。不可向来源传 writable。命名对象跨调用存在，局部变量每次重新获取。

## 对比同一状态

确认两端均已绑定且处于编辑态。先截图，再启动，记录初态。以下示例假设目标沿用 ClaimButton 名称，迁移更名后按业务 ID 找对应按钮。

```lua
local src=assert(editor.getUI("rewardSource"))
local dst=editor.ui
for _,u in ipairs({src,dst}) do
    assert(u:state().mode=="editing")
    u:screenshot(u:state().name.." design")
    u:run()
    u:screenshot(u:state().name.." initial")
end
return {source=src:tree({depth=5}),target=dst:tree({depth=5})}
```

确认奖励资格和条目 ID 相同后再操作。若有同名克隆，先按父容器定位，再用 `u:get(id)` 获取当前运行节点。运行重新开始后不沿用旧句柄。

```lua
local function claim(u)
    local button=assert(u:find("ClaimButton"))
    local dispatched=u:click(button)
    u:wait(0.25)
    u:screenshot(u:state().name.." after claim")
    return {input=dispatched,logs=u:logs(),errors=u:errors()}
end
local source=claim(assert(editor.getUI("rewardSource")))
local target=claim(editor.ui)
return {source=source,target=target}
```

等待单位为秒，按实际反馈核对状态。点击被分发不代表成功。比较动作名、业务 ID、回执、已领取态、重复点击和其他条目。按两端各自的分辨率核对锚点、滚动范围和遮挡。普通截图自动选较小编码，精确比色指定 png。

## 中断与清理

失败后先查两端 state、logs 和截图，确认最后一次操作，必要时 reset 后从相同模拟数据重放。若源文件更新，stop 后 reload。只销毁本次建立的实例，保留目标草稿。

```lua
local src=assert(editor.getUI("rewardSource"))
if src:state().mode=="running" then src:stop() end
src:destroy()
if editor.ui:state().mode=="running" then editor.ui:stop() end
return editor.ui:state()
```
