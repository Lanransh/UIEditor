# 一个组件，三种 View 写法

本例是 RewardUI 的单条领取组件。先按目标建好下面的节点，再只读对应平台的函数表和双脚本。查看已有界面时先取真实节点树和脚本，保留原类名、模块依赖和业务契约。

| 目标 | 根下的 Panel | Panel.StatusTxt | Panel.ClaimBtn | 按需读取 |
| --- | --- | --- | --- | --- |
| Roblox | Frame | TextLabel，Text 为空，AutoLocalize 关 | TextButton，Text 为 Claim，AutoLocalize 开 | [Luau 示例与函数](roblox/api.md) |
| 蛋仔 SE | EUILayout | EUITextLabel，Text 为可领取 | EUIButton，ButtonText 为领取，TouchEnabled 开 | [Lua 示例与函数](eggy/api.md) |
| Mini | Frame | TextLabel，设计 Text 为可领取 | TextButton，设计 Text 为领取 | [Lua 示例与函数](mini/api.md) |

Panel 是容器，两个子节点为同级，状态文字与按钮分别占位。把按钮放在可点击区域，不覆盖文字。三端使用相同的动作与数据。Config.entryId 是稳定字符串 online_5，State.status 只取 Claimable 和 Claimed。真实业务有锁定、等待或错误时按原契约补齐，不能把所有非可领状态都显示为已领取。

## 读写边界

- 编辑器外层先用 `uie.execute` 执行下面的只读检查。要求目标已打开且处于编辑态。节点重名时根据树核对路径并用 ID 定位。
- 平台示例中的第一段为 source（.view.luau），第二段为 integration（.example.luau）。两段都是独立模块。不要直接作为外层 Lua 执行，不要把 editor 写入运行脚本。文件扩展名不决定脚本语言。
- 新建示例可以采用完整双脚本。已有界面先分别读 `u:getScript("source")` 和 `u:getScript("integration")`，把相关方法合入原骨架，保留其他处理分支和清理逻辑。仅在授权制作时用 `u:setScript("source",sourceText)` 与 `u:setScript("integration",integrationText)` 写回完整文本。基类由框架提供，不复制到页面。
- 交互只在初始化时绑定。点击读取最新状态，发送 Claim 和 entryId。接入层模拟成功、更新状态后调用 RefreshUI。Render 只更新展示。真实接入改由业务回执驱动，不在 View 结算。

```lua
local u = editor.ui
assert(u:state().mode == "editing")
local panel = assert(u:find("Panel"))
local status = assert(panel:find("StatusTxt"))
local button = assert(panel:find("ClaimBtn"))
return {panel=panel:id(), status=status:id(), button=button:id(), rect=button:rect()}
```

## 验证

1. 启动预览。确认显示 Ready to claim 或可领取，按钮可用。
2. 点击 ClaimBtn。核对接入层只收到一次 Claim 和 online_5，显示 Claimed 或已领取，按钮禁用。区分框架动作记录与脚本 print 输出，不能把同一次动作的两条日志当成重复派发。
3. 再次激活不能产生第二次领取。重复刷新或隐藏重开同一实例后检查状态与连接。停止重跑创建新模拟实例，初始数据恢复。最后查错误日志并停止本次预览。具体操作见[运行与截图](../../ui-script-api/references/runtime.md)。
