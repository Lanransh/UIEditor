# Roblox 一次性导入

## 使用流程

在 StudioGameToolkit 打开目标游戏的 GameKitWorkspace 工程，在项目设置填写 PlaceId；Studio 打开同一地图，使用更新后的 Toolkit 插件。UIEditor 运行控制栏最右侧的「导出」在 Roblox 工程中进入 Toolkit 导入流程；运行期间隐藏此入口，文件菜单不再提供导入。先检查当前界面图片。若有仅本地预览、缺少 Roblox ID 的图片，导入暂停并显示图片清单，列出图片名称与节点路径；可单张上传，也可全部按顺序上传。上传成功后，图片资产的 ID 保存到资产库，再解析到引用节点；不支持内联节点预览图。失败、审核未完成或 ID 未保存的图片继续阻止导入。所有图片就绪后使用 Toolkit 唯一可用的工程连接，不在编辑器选择目标游戏；没有连接或存在多个连接时明确报错，用户在 Toolkit 处理后刷新连接。用户点击“导出 UI 和脚本”后提交当前编辑快照，不要求先保存。导入操作本身不写入文档历史，也不使用运行副本。

“导出到 Roblox”弹窗仅显示当前界面名、操作状态与必要按钮，不展示类继承说明和生成脚本路径。提交错误、连接错误与失败回执统一显示醒目的红色错误区域；发生错误时显示刷新连接，成功后提示在 Studio 保存场景。

UIEditor 主进程连接固定本机桥接 `127.0.0.1:34871`。工程令牌只留在主进程，渲染进程只得到工程名称、ID 和 PlaceId。更新 Toolkit 后需重启后台；Toolkit 自动更新插件后需重新打开 Studio。

UIEditor 启动进入 Hub 时立即发现 Toolkit 工程，不依赖打开工程、上传弹窗或导入弹窗。连接失败或没有已配置 PlaceId 的工程时，在上次尝试结束 5 秒后再次连接；发现有效工程后停止重试。后台发现与手动刷新共享正在执行的发现请求，避免并发连接；后续请求发现网络断开或工程连接失效时重新启用 5 秒重连，刷新令牌。退出编辑器清理定时器，即使正在连接也不再安排下一次尝试。连接只发现工程，不提交图片或界面。

## 多选队列导出

工作台顶部“批量导出”列出当前工程已保存的项目UI，支持勾选、全选、清空与刷新。当前打开的项目UI首次加载时默认勾选。队列按列表顺序读取磁盘上的界面和同名脚本，解析图片库中的 Roblox ID，再复用单界面导出的 Toolkit 接口；未保存修改须先保存才能参与批量导出，不切换当前编辑文档。

开始时要求 Toolkit 只有一个可用工程连接，并将该连接用于整轮队列。每项显示读取、提交、等待 Studio、成功或失败，前一项取得终态回执后才处理下一项。缺少图片 ID、文件读取失败或 Studio 明确失败时记录该项原因并继续；提交报错不能证明服务端未接收，因此标记“结果未知”并暂停整轮，不提交下一项。重试当前项沿用原界面、脚本及已解析的图片 ID 快照，复用 Toolkit 对相同待完成包的任务去重；恢复任务并取得终态后才继续。快照不保留图片库引用，防止主进程重新解析时改变重试包；不修改已保存的 UI。

查询回执遇到连接错误时保留当前任务并继续查询，不提前提交下一项。“停止队列”中断轮询和后续提交，保留已返回的目标与任务 ID；正在提交的请求先等待返回，以免丢失任务信息。停止本身不取消已提交的 Studio 操作，可用“继续队列”查询同一任务，或通过“取消当前任务”调用 Toolkit 取消；取消失败或任务仍未结束时保留状态，不能启动新一轮。结果未知时只能重试当前快照，不能直接跳过。

返回 Hub、切换工程或组件卸载时停止当前队列并清理轮询；已发出的请求仍可能完成，但返回后不再提交下一项。队列与恢复信息只保存在当前工作台，不跨工程或重启恢复；离开后如需再次导出，应先在 Toolkit/Studio 核对已提交任务。面板显示总进度和成功、失败数量，导出过程中禁用选项和重复启动。缺少图片 ID 的界面须先通过单界面导出处理；队列不自动上传图片。成功后仍须在 Studio 保存地图并检查脚本草稿。

## 导入结果

- 静态模型一次性插入 `StarterGui.<实际根名>`；保留节点名称、层级、属性与稳定 ID。
- 生成类写入游戏 `Scripts/StarterPlayerScripts/Client/UI/Generated/`，脚本由原生 Script Sync 同步；在 Studio 将 StarterPlayerScripts 绑定到本机 Scripts/StarterPlayerScripts，草稿由开发者提交。
- 数据与动作接口由一个公共中间基类承担：

```text
Generated/
  CUIView.luau                 # 继承 FCUICompClass
  COnlineRewardView.luau         # 继承公共基类
```

公共基类源码唯一维护在 `Editor/src/shared/uiCompClass.ts`；构建时嵌入编辑器运行宿主，导入时随 `scripts.shared` 提交给 Toolkit。UIEditor 生成完整交互源码（公共类 require、ScreenGuiName 元数据及旧父类兼容转换）；Toolkit 原样同步 `scripts.source/shared`，只负责目标工程、生成脚本落盘与原生节点投递。UIEditor 不读取目标工程结构。旧 UIEditor 未携带公共类时，Toolkit 提示更新客户端。

类文件按源码中的实际类名命名，不从可改的文档显示名猜测。界面交互类附加 ScreenGuiName 元数据供公共基类查找 PlayerGui；公共基类提供组件名、根节点、配置、状态、刷新、动作转发与原生按钮禁用。连接清理、Show/Hide 仍继承游戏 FCUICompClass。App 加载这份公共类，宿主仅适配固定画布、原生按钮禁用与动作日志，不载入完整游戏框架。

导出交互源码统一使用 LF，修正 CRLF 和重复回车的 CRCRLF，不压缩源码内部空行。以独立顶层 `return 类变量` 结束的标准脚本，在该语句前写入 `类变量.ScreenGuiName`，保留原类变量与单个返回，不增加匿名函数包装；返回表达式或末尾带注释等其他形式保留原有包装兼容路径。处理仅作用于导出包，不改写保存的源码。

新文档使用公共基类；旧直接继承 FCUICompClass 的交互类保留 App 兼容，导入时仅转换类声明的父类。迁移不修改已保存源码。已移除旧公共类名 CUIEditorUICompClass 的兼容别名，交互类应直接继承 CUIView。

公共模块现命名为 `CUIView.luau`；本仓库已验证导出包，新名称在外部 Toolkit 与 Studio 的实际导入仍需联调验证。

## 分辨率适配与自动翻译

普通页面默认 `ScreenAdaptation = true`；MainUI 可在类上设置 `ScreenAdaptation = false`，自行管理屏幕布局。公共类在 Ctor 中按开关启动适配，以 1280×720 为设计基准，取当前 ScreenGui 可用宽高比例的较小值，整体等比缩放并居中；大屏可放大，比例不同时留白。仅处理直属 GuiObject，不增加父级容器，保留节点查找路径；直属位置与尺寸中的 Scale/Offset 先按设计画布解析，子孙节点沿用内部布局。已有 UIScale 与设备比例相乘，避免重复缩放；尺寸变化和新增直属节点自动更新，移出节点与组件销毁时恢复设计值并清理监听。编辑器运行在固定 1280×720 画布，设备适配比例为 1。

UIEditor 生成的 ScreenGui 和全部 GuiObject 使用文档中的 AutoLocalize 开关，默认开启，导入保留显式关闭的值。根节点关闭可停止整页及后代的自动翻译。布局与约束节点不写此属性；自动翻译由 Roblox 的游戏本地化表提供，App 不模拟翻译服务。

## 通用窗口动画

公共 CUIView 的类开关 `OpenAnimation` 默认 true，控制整页缩放、背景模糊和相机视野变化；常驻 HUD 在交互类设为 false，立即显隐。
`ScreenAdaptation` 默认 true，控制 1280×720 等比居中适配，false 时由界面自行管理设备布局。
两个开关独立，在类定义中设置并注释用途；父构造中读取，不在 OnReady/Render 动态切换。
游戏端存在 FCUICompClass.SetOpenAnimation 时，公共类创建不挂入节点树的动画倍率控制器，
通过框架登记弹窗；框架继续负责 Tween、共享背景模糊、相机视野、关闭完成后隐藏与动画清理。
公共类将倍率叠加到全部直属 GuiObject 的缩放与相对屏幕中心的位置，不增加父容器、不改变节点路径，
标题与内容分离也能同步运动。尺寸变化和新增直属节点沿用当前倍率，析构恢复原布局并销毁控制器。
不启用屏幕适配时保留原 Size，动画仅调整原 Position 与 UIScale，动画结束恢复原显示比例。

窗口入口与关闭按钮调用 Show/Hide；Render 不提前隐藏整窗主体。制作提示词与 HUD 覆写示例见
[随包展示合同](../../ProjectTypes/Roblox/Skills/roblox-ui-authoring/references/presentation-contract.md#通用打开与关闭动画)。
App 宿主不提供 SetOpenAnimation，继续立即显隐，不创建控制器或模拟游戏相机动画。

## 游戏业务继承

生成目录由编辑器管理。正式业务子类放在相邻的 `Client/UI`，不放入 Generated。编辑器接入脚本只用于模拟预览，不进入导入包或游戏目录。初始化顺序由业务入口显式管理；已有 Main.client.luau 和玩家组件列表不自动修改。

```lua
local FX = _G.FX
local FXLoader = FX.Loader
local Base = FXLoader:RequireFromParent(script, "Generated.COnlineRewardView")
local Business = FX.Class("COnlineRewardUICompClass", Base)

-- 数据和事件先就绪，再执行首次刷新。
function Business:OnReady()
    Business.Super.OnReady(self)
    self:BindUIData()
    self:Show()
end

-- 真实数据由游戏维护；动作回调应覆写 OnUIAction。
-- 业务 Ctor 需要先调用 Super.Ctor，再提供 Config 和 State。
return Business
```

`Main.client.luau` 在游戏框架初始化后 require 业务类，再由玩家对象 AddComponent。重生、真实数据订阅和协议处理仍由业务接入负责。每个界面仅导入交互基类，文件名使用实际类名，例如 `COnlineRewardView.luau`；接入源码保留在编辑器文档中。

## 校验与重复更新

导入拒绝同级重名、非法节点名、非整数 Offset、未配置资源 ID 的图片资产和无效资源引用。UIEditor 导入对话框在提交前处理缺少 Roblox ID 的预览图；图片上传仍需用户显式发起，批量上传逐张等待成功并保存 ID。Scale/Offset 保留，颜色/向量转换为带类型的节点属性；渐变转换为 ColorSequence/NumberSequence；静态模型补齐 BorderSizePixel=0、IgnoreGuiInset=true、ResetOnSpawn=false。预览 Data URL 不导入 Roblox 包。

Toolkit 校验包结构、节点数量、深度和类继承关系；原生节点只投递到 StarterGui，脚本不嵌入节点包。生成类平铺在 Generated 下，此目录专用于生成脚本，按实际类名直接覆盖同名交互类和公共基类，不检查旧文件生成标记、文档归属或目录外的同名类。Toolkit 不再读取或写入 `.uie-owners.json`；已有清单不参与导入。类改名后旧文件保留，目录外脚本不修改。

仅按本次根名称查找替换目标，同名 ScreenGui 完整替换，没有同名目标时新增。允许同一文档修改根名称，不按文档来源查找或删除旧名称的 UI。旧对象保留用于撤销；非 ScreenGui 或多个同名目标拒绝覆盖，其他 UI 保留。同一界面在两个电脑同时导入仍会互相覆盖，源文件通过 Git 合并后由一人执行最终导入。

脚本先写入本机工程，UI 单独等待节点回执；节点成功时仍需检查并提交脚本草稿和保存地图。相同待完成包重发复用任务，旧回执不能完成新投递；尚未领取可取消，脚本保留。失败或取消不会撤销已写入脚本。

工程发现、提交、连接及 Studio 失败回执的原因在导入弹窗中以醒目的红色错误区域显示，并以 `[Roblox Import]` 前缀输出到开发者控制台及启动终端，包含界面名和目标工程 ID；轮询中持续不变的错误不重复刷屏。

Toolkit 的文档 ID 用于未完成任务冲突检查，不限制根名称变更。根名称修改后可直接导入，无需另存为独立文档；同一文档或同名界面存在未完成任务时仍需先完成或取消。UIEditor 生成导入包时将根 ScreenGui 的 `Enabled` 强制设为 `false`，避免多人协作时默认显示遮挡其他开发者，由游戏业务代码按需开启；编辑器文档和预览、子节点属性不受影响。

## 验证

- `npx tsx --test tests/roblox-import.test.ts tests/toolkit.test.ts tests/script-templates.test.ts tests/runtime.test.ts`：转换、通信、公共类模板和 App 运行。
- `lua tests/ui-comp-scaling.luau`（在 Editor 目录，需要 Lua 5.4）：使用模拟引擎接口验证缩放、居中与清理，不代替 Studio 渲染。
- `npm run test:roblox-import`：隔离 Electron 对话框测试，不向实际后台或地图投递。
- `npm run test:batch-export`：构建、队列逻辑与隔离 Electron 多选测试，覆盖串行回执、明确失败后继续、查询中断、停止与恢复、取消失败、提交响应丢失后的快照重试、卸载清理、图片 ID 解析及多工程连接拦截；不向真实 Studio 投递。
- `node tests/runtime-smoke.mjs --import-toolbar`（先构建）：仅验证导出入口在运行栏右侧、文件菜单移除，以及运行时隐藏和停止后恢复。
- Toolkit `pytest tests/roblox_sync tests/figma_roblox/test_studio_delivery.py -q`：原生节点构造、归属、回执、失败保留及共享插件回归。

这些检查不证明 Studio 实际显示、原生 Activated 行为或设备性能。实际导入与游戏业务接入需在目标地图验证。
