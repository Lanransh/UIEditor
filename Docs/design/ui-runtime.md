# 交互脚本与接入运行时

## 平台运行时

```text
                  RuntimeManager
                         │
        ┌────────────────┼────────────────┐
        ▼                ▼                ▼
  RobloxRuntime     MiniRuntime      EggyRuntime
        │                │                │
    Luau 0.694        Lua 5.4         Lua 5.4
        │                │                │
    Roblox API        Mini API        EggyUI API
        │                │                │
     已迁移           基础实现          基础实现
```

主进程的 `RuntimeManager` 根据已打开工程的 `manifest.mode` 选择平台，渲染进程和 MCP 不能通过运行请求切换平台。每个工作台只保留一个运行会话。管理器负责启动、命令分发、停止、异常结束通知和切换时的清理，过期的启动结果和旧会话命令不能影响新会话。

| 工程 | 运行入口 | 当前能力 |
| --- | --- | --- |
| Roblox | `RobloxRuntime` | 使用现有 Luau 宿主，负责 Roblox 节点校验、API 模拟、事件和运行结果校验。 |
| Mini | `MiniRuntime` | 使用独立 Worker 中的 Lua 5.4（Wasmoon / WebAssembly）预览基础交互。Mini 导出流程独立。 |
| 蛋仔 | `EggyRuntime` | 使用独立 Lua 5.4 会话，模拟 [SE 节点、触摸和拖拽](eggy-ui.md)。 |

Roblox 使用 Luau，Mini 和蛋仔使用 Lua 5.4。宿主选择、节点语义与事件映射由各平台实现负责，公共管理器不指定脚本语言。

平台通过 `PlatformRuntime.start` 接收宿主目录、界面数据和图片资产，返回首帧及 `RuntimeSession`。会话处理命令、正常停止和强制中止。下文除 Mini 专节和共用文件组织外，脚本、节点、事件及宿主限制描述 Roblox 的 Luau 预览。

## Mini Lua 预览

Mini 以隔离的 Lua 5.4 Worker 运行内置 CUIView、交互脚本和模拟接入脚本。View 继承 CUIView，Preview 继承 View。构造 Preview 前设置 View.ScreenGuiName。带 UIEditor 标记的工程基类使用编辑器内置版本预览，已有文件不被改写。自定义基类沿用工程源码。通过 self.Root 和 FX.Loader:Here 查找节点，BindControls 负责一次性绑定，Render(state, config) 负责刷新，EmitUIAction 把业务标识交给接入层，Dtor 清理资源。旧参数式脚本仅兼容预览。

在脚本页可载入四列在线奖励示例。Preview.Scenes 是场景名到初始化函数的映射，InitialScene 指定初始场景。切换场景复用当前实例，重设模拟状态并刷新。支持克隆、重新挂载、销毁、Click、显隐和按钮状态。普通列表与非循环虚拟列表共享几何布局和坐标命中。滚动只修改会话位置，越过拖动阈值会取消点击。

每次运行新建 VM，禁止文件、网络、系统命令、任意模块加载和 JS 桥接。Lua 分配上限 64 MiB，单次请求限时 2 秒。View 和游戏业务的维护范围见 [Mini 导出](mini-export.md)。

## 文件组织

每份 UI 拥有以文件名命名的独立目录；保存会在该目录内生成三份文件：`XXUI.json` 保存节点与样式，`XXUI.view.luau` 保存脚本交互代码，`XXUI.example.luau` 保存模拟接入代码。AI 可通过文件工具直接读写脚本。运行、保存或重开时读取磁盘内容；App 中未保存修改与磁盘更新分别合并 UI、View 和 Example，双方修改同一部分且内容不同时提示冲突，不覆盖。文件工具修改不进入 App 撤销历史。

内存及 MCP 的 source/integration 字段、类继承关系与 Roblox 导出合同保持不变；example 仅用于 App 模拟，导出不包含模拟接入代码。

## 当前能力与边界

中央工作区只有“界面 / 交互脚本 / 接入脚本”三个一级页签。界面页编辑节点和布局；另外两页使用本地打包的 Monaco 编辑 Luau 源码，提供关键字、字符串、注释、数字与函数名称高亮，行号、Tab 缩进、自动缩进与括号配对；没有二级代码、配置、节点引用或模拟状态页签。右侧保留属性面板，底部输出显示打印、警告、动作和错误。

交互类负责供游戏复用的展示、事件和通用交互；测试接入类继承交互类，在自身 Ctor 中定义临时配置、初始化并维护状态，在动作处理中模拟业务结果。配置和状态不再作为独立编辑数据保存。App 运行时支持这些类的预览，Roblox 导入通过 Toolkit 独立执行，只导入界面和交互基类；接入类只在编辑器中预览，也没有真实协议或发奖。

中央工作区的“界面 / 交互脚本 / 接入脚本”页签上方单独一排提供运行控制。“运行 / 停止”共用一个按钮，随会话状态切换；“重置 / 打开 / 隐藏”仅在运行后显示，运行就绪后可用。工具栏左侧为运行/停止与重置，右侧为 PC/移动端分段选择与打开/隐藏；运行用青绿色、停止用浅红色，显示控制用浅蓝色，按钮采用 24px 紧凑高度与 12px 图标，窄区域允许换行。运行与重置控制会话；运行自动切回界面，运行中可以切换脚本页阅读源码。“打开 / 隐藏”从编辑器外部调用当前实例的 Show / Hide，并触发 OnShow / OnHide；隐藏保留实例、状态和事件连接，重新打开不重新构造或绑定。脚本编辑进入文档撤销历史。奖励示例包含静态节点、交互类及测试接入类；载入会替换当前界面，可撤销。示例从 Claimable 开始，领取后接入类修改自身状态为 Claimed 并刷新界面；可以修改接入类构造函数中的状态测试 Locked 或 Claimed。

## 文档与类继承

### 项目文本接口模拟

App 运行时通过 `FX.Loader:RequireShared("Scripts.Framework.Shared.Core.FXText")` 提供冻结的框架 Text
模拟模块，仅允许这一模块，不保留旧模块路径别名。FX.Loader 的模块路径与节点路径统一使用 `.`；
旧脚本需显式修改，不自动重写。`Text.Define(prefix, sources)` 将业务前缀与
PascalCase 条目名展开为只读 Key/Source 定义，校验名称和非空原文，不翻译或全局登记。
`Text.Tr(definition, arguments?)` 校验非空 Key/Source，
按 Source 展开参数；支持普通和数字索引占位符，以及 Roblox 全部 11 个说明符：
int、fixed、num、hex、HEX、datetime、iso8601、shorttime、shortdatetime、shortdate、translate。
十六进制负数使用 64 位补码；日期时间按 Unix 秒计算公历 1..9999 年，固定 UTC 与
英文短日期/12 小时制预览，不读取开发机时区。translate 仅原值替换。
数字说明符要求有限 number，translate 要求 string；同条文案不混用字符串类与数字类说明符。
拒绝 Roblox 不支持的 `:string`，字符串及已格式化值使用普通占位符。
itemDefinition 按原文求值得到 item。无参数时返回 Source，不改变定义与参数。
`Text.TrSource(source)` 返回原文，不展开参数。ValidateDefinition/FromConfig 保持项目定义合同。
不加载真实译文，不模拟玩家语言切换，非法定义、缺失参数及未支持格式明确报错。
保存和导出保留源码，由游戏真实 Text 接口处理翻译；不将模拟实现导出到游戏。

公共本地化 skill 要求新增动态原文在各 Luau 顶层独立用 Text.Define 声明 TranslationTexts，
Key 在收集范围唯一且不随文件或类名变化；App 不实现静态收集器或全项目 Key 校验。
静态节点与配置引用不补表，View 已处理的动态文案不在模拟或游戏接入中重复翻译。
详细作者合同见 [UI 文本与翻译接口](../../ai-docs/skills/ui-localization/references/roblox/text-localization.md)。

### 脚本格式

version=3 的 scripts 只包含 source（交互源码）和 integration（接入源码）。两份脚本都返回自己的类，每份最多 256 KiB 字符。允许带语法错误保存，运行前必须编译成功。已有 version=2 文件加载时，将配置、模拟状态和节点引用转为两份类脚本中的代码，后续保存为 version=3；不支持 version=1。

新建名称去除首尾空格后必须满足 `^[A-Za-z_][A-Za-z0-9_]*$`，并排除 Luau 保留字及编辑器保留的上下文关键字。输入 `OnlineReward` 时，交互类和变量名为 `COnlineRewardView`，接入类和变量名为 `COnlineRewardPreview`。接入类继承对应交互基类；初始 Config/State 为空，函数与条件语句采用四空格缩进的多行写法，不包含示例业务和打印。模板仅在创建时生成；后续修改文档名称不重写源码，加载旧文件也不套用新命名。

键盘及菜单撤销重做统一使用文档历史；程序同步源码不记录额外编辑，切换文档清理编辑器实例与模型。运行时两份源码只读。语法高亮不提供类型诊断，编译错误仍由运行时反馈。

类写法参照游戏仓库中的 FXClass 和 FCUICompClass。下面用 `UI` / `Preview` 作为局部别名说明接口：

```lua
local FX = _G.FX
local UI = FX.Class("COnlineRewardView", "CUIView")

function UI:BindControls()
    local root = FX.Loader:PlayerGui("OnlineRewardUI")
    self.Button = FX.Loader:Here(root, "Panel.Button")
    self:TrackConnection(self.Button.Activated:Connect(function()
        self:EmitUIAction("ClaimReward", { RewardId = self:GetUIConfig().Reward.Id })
    end))
end

function UI:Render(state, config)
    self.Button.Text = state.Status
end

return UI
```

接入源码使用 `FX.Class("COnlineRewardPreview", "COnlineRewardView")`，返回 Preview 类。在 `Preview:Ctor(owner)` 中先调用 `Preview.Super.Ctor(self, owner)`，再赋值 `self.Config` 和 `self.State`。接入类可覆盖 GetUIConfig/GetUIState/BindUIData/OnUIAction 和生命周期，也可定义自有方法；覆盖生命周期时用 Super 显式调用父类。临时配置和状态可直接修改；修改后调用 RefreshUI 驱动展示。

App 提供 FX.Class、FX.GetClass、Super、New、IsA、GetClassName 的兼容实现，注册预览所需的 FCUICompClass，并加载 UIEditor 唯一维护的 CUIView 公共类（与导入包同源）；新交互类继承后者，旧直接继承前者的文档保留兼容；没有加载完整游戏框架。基类提供 Ctor、Dtor、GetOwner、GetRootNode、TrackConnection、Show、Hide，以及数据与动作接口。游戏参考类原有的网络、组件管理及动画服务不在 App 模拟范围内；数据与动作接口属于当前编辑器的交互合同，实际游戏接入由导出的公共 CUIView 提供这些接口，原有 FCUICompClass 保持不变；见 [导入设计](roblox-import.md)。

三个平台的 CUIView 都在 Ctor(owner) 后由 OnReady 依次执行 BindControls、BindUIData 和首次 RefreshUI。控件绑定使用各平台原生接口。OnReady 不显示界面，编辑器宿主随后调用 Show，游戏由外部业务决定显示时机。Hide 后重新 Show 会刷新，控件和订阅只绑定一次。停止执行 Hide/OnHide → 可选旧版 OnDispose → Dtor，并统一断开连接。新会话和重置重新构造接入实例，不共享上一轮状态。EmitUIAction 记录动作后调用实例的 OnUIAction；RefreshUI 调用 Render(GetUIState(), GetUIConfig())，拒绝递归刷新。

## 节点与支持接口

脚本直接获取节点对象，不需要额外绑定引用名。FX.Loader:Here(root, "父节点.子节点") 按层级查找，只接受点分隔路径；FX.Loader:PlayerGui("界面名.子节点") 从模拟 PlayerGui 查找当前 ScreenGui 或其子节点。生成脚本优先用 PlayerGui 获取界面、Here 获取子节点，不通过 GetRootNode 查找。预览中 ScreenGui.Parent 是 PlayerGui，提供 Name、ClassName 和 IsA，继续读取 Parent 得到 nil。PlayerGui 仅包含当前文档，空路径和空段明确报错。节点支持 Name/ClassName/Parent、FindFirstChild、WaitForChild、GetChildren、IsA、子节点字段、支持属性的读写，以及按钮 Activated:Connect。支持通过 Clone 克隆已有模板子树、修改 Name、设置 Parent 和 Destroy；不支持 Instance.new。节点路径不存在、同级重名导致歧义或属性不支持时明确报错；修改节点名称或层级后需同步脚本路径。

常用交互代码以 App 预览和 Roblox 游戏复用为目标，节点方法使用 Roblox 的调用写法与主要生命周期语义。App 执行真实 Luau，但节点、布局与事件由宿主模拟，只覆盖公开支持的接口；不是 Roblox 引擎。WaitForChild 找不到时立即报错，不等待引擎对象出现。Roblox 导入保留交互源码，Clone/Parent/Destroy 在游戏中直接使用原生 Instance 接口。

条目模板在设计文档中保留一份完整可编辑子树。Clone() 深拷贝调用时的名称、支持属性、子节点和图片信息，为副本的每个节点生成独立会话 ID；返回的根节点 Parent 为 nil，不复制事件连接。脚本按配置修改副本，设定 Visible、LayoutOrder 等属性，再设置 Parent 挂入容器，并为领取按钮重新连接事件；动作携带稳定业务 ID。模板设为隐藏时，副本也继承隐藏状态，需要显式显示。优先在页面内容容器中克隆条目，继续沿用已有布局组件。

Parent = nil 将子树移出预览，保留对象、属性和连接，后续可重新挂载；GetChildren() 返回当前直接子节点的独立列表。Destroy() 递归移除子树并断开其中的按钮连接，可重复调用，销毁后不能重新挂载。文档根节点不能移除或重新挂载；自引用、后代引用形成的父子循环被拒绝。运行会话中的存活节点（含未挂载副本）最多 5000 个，已挂载树继续遵守节点类型、辅助组件唯一性、属性和深度校验。

| 方法 | 行为 |
| --- | --- |
| self:GetUIConfig() / self:GetUIState() | 默认返回实例的 Config / State，接入类可覆盖 |
| self:RefreshUI() | 读取状态并调用 Render |
| self:EmitUIAction(name, payload) | 记录动作与可序列化参数并调用接入处理 |
| self:TrackConnection(connection) | 跟踪连接，Dtor 清理 |
| self:TrackCleanup(callback) | 登记资源清理，返回可提前调用的幂等 release；Dtor 清理剩余资源 |
| self:SetButtonEnabled(node, boolean) | 设置 App 模拟按钮是否分发点击 |
| print / warn / error | 输出普通信息、警告或终止会话的错误；错误保留原始源码行号 |

旧版迁移脚本继续支持 self.UI:Get/Set/On/SetEnabled，以内嵌的引用名到节点 ID 表解析节点，不再显示引用面板。

脚本环境提供 UI 常用值类型的有限模拟：UDim.new；UDim2.new（四个数值或两个 UDim）、fromScale/fromOffset；Vector2.new；Color3.new/fromRGB/fromHex。支持 Scale/Offset、X/Y、Width/Height、R/G/B 字段和 typeof，值只读。Enum 提供当前属性注册表支持的类型与选项（如 Enum.Font.Gotham），支持 Name/EnumType 字段；EnumType 当前用类型名字符串表示。构造与字段依据 [Roblox 数据类型文档](https://create.roblox.com/docs/reference/engine/datatypes)。不提供完整引擎数据类型的方法、运算符或实例 API。

接入类配置可包含这些值类型，赋给节点属性时转换成界面定义的 Scale/Offset、向量、十六进制颜色或枚举名，主进程继续校验属性。读取节点属性时还原相应值类型。仍接受已有脚本使用的 JSON 形式属性值；错误的值类型或枚举类型会报错。值类型只存在于运行会话，不改变文档保存格式。

事件与刷新串行执行；首次运行及节点增删、挂载或重排时返回完整已挂载节点树；普通命令只返回实际改变的节点名称和属性，以及日志、禁用状态与事件订阅。主进程合入增量时按节点类型校验变化属性，结构、名称或成对尺寸和字号约束变化时仍校验完整文档，再通过 IPC 发送增量；React 保留未变节点引用并更新画布。非法属性或脚本错误结束会话，不提交部分更新。不可见或禁用按钮不分发事件；连接在停止时统一失效。

首版通过条件判断设置文字、颜色和显隐，不提供状态编辑器、SetState、键盘/文本输入、Instance.new、定时任务或复杂动画。

## 设备输入与运行画布

运行时固定使用 1280×720 逻辑画布，持续等比适应可用窗口区域并居中；窗口、面板尺寸变化自动重新适应。运行中禁用手动缩放、滚轮平移/缩放、空格和中键平移，停止后恢复运行前的编辑视图。TextBox 仍只显示文本，不接收键盘或文本输入。

人工鼠标和 MCP 共用鼠标处理层，支持 MouseEnter、MouseLeave、MouseMoved、MouseWheelForward/Backward、InputBegan/Changed/Ended；按钮激活继续使用 Activated。Input 回调提供 Position/Delta 的 X/Y/Z 字段、UserInputType 和 UserInputState，位置使用逻辑画布像素；运行工具栏提供 PC / 移动端切换，默认 PC。PC 使用鼠标输入；移动端用左键模拟单指触摸，Input 回调的 UserInputType 为 Enum.UserInputType.Touch，不产生鼠标悬停、移动和滚轮事件。切换先取消当前输入并清除悬停，保留运行实例、模拟数据和滚动位置；重置保留所选输入模式。本实现不提供完整 InputObject 或引擎输入服务。拖动捕获起始节点，释放后结束，窗口失焦会取消并清理悬停；停止或重置清除鼠标状态，旧请求不能进入新会话。普通拖动不自动改变节点位置，也不触发按钮 Activated，脚本通过输入事件更新支持属性。

在道具的 GuiObject 下添加启用的 `UIDragDetector`，运行预览即可用左键或单指拖动。当前预览支持默认二维平移，保留按下时的抓取偏移，更新父对象 Position 的 Offset。DragStart 回调可将道具移入浮层并重新定位，后续移动使用回调结束后的父级坐标和位置。拖动期间用滚轮滚动列表，图标上的抓取点仍跟随指针。移动端沿列表可继续滚动的方向轻划会滚动列表。垂直列表内横划、沿已到达的边界向外划，或列表没有滚动范围时，轻划会拖动道具。按住至少 350 毫秒再移动可直接拖动道具。两种输入模式都以 3 个逻辑画布像素区分点击和拖动。UIGridLayout 控制格子的位置，检测器应挂在格子里面的道具图标下。跨格移动时保持格子 Visible，并让道具及其祖先处于可见绘制层级。

检测器的 DragStart、DragContinue、DragEnd 均传入一个 Vector2。交互脚本可用 `self:GetRootNode().Parent:GetGuiObjectsAtPosition(p.X, p.Y)` 查询当前画布，按从前到后的显示顺序寻找目标格。预览在查询时使用当前已挂载节点的布局，只同步上次查询后发生变化的节点，同一回调内的隐藏、移动和换父级立即生效，并考虑父级旋转、缩放、裁剪和滚动。检测器在拖动中失效或输入取消时，用画布外位置结束，命中列表为空。放置、恢复原位或发送背包动作由交互脚本处理。导入保留原生检测器和交互脚本；游戏内由 Roblox 分发事件和执行命中查询。

PC 模式下 ScrollingFrame 默认处理滚轮和滚动条拖动，不通过拖动内容滚动；移动端忽略滚轮，支持从内容及其子节点开始单指拖动，按容器的旋转和缩放换算位移，遵循 ScrollingDirection，不把拖动识别为按钮点按。两种模式都将裁剪到范围内的 CanvasPosition 写入运行副本，不要求绑定脚本。滚轮在子节点上输入时通知该节点，并由最近的 ScrollingFrame 处理；达到边界时不继续滚动外层容器。滚动条范围与绘制使用相同布局计算。GetPropertyChangedSignal(property) 支持已注册属性，只有值实际变化才通知，回调不带参数；连接沿用 TrackConnection 和 Destroy/停止时的清理规则。

人工拖动保留第一次越过移动阈值的输入，随后连续等待处理的移动只取最新位置。滚轮、松开、取消和其他输入隔断合并。检测器更新位置时，若有 DragContinue 订阅且没有 Position 变化订阅，在同一次 Luau 调用中先移动再通知。Position 监听可能禁用或移除检测器，因此有监听时先单独更新并检查状态。MCP 按指定步数执行。

运行帧携带当前已连接的事件订阅。未被脚本监听的鼠标通知不进入 Luau 往返；滚动位置未变化时不重复提交。人工连续滚轮只合并尚未开始、同一节点同方向且无滚轮/InputChanged/CanvasPosition 监听的输入，累加位移；反向、其他输入、停止和重置隔断合并。有脚本监听时保留每次通知，MCP 操作不合并。

PC / 移动端仅切换输入模拟，均保留 1280×720 画布。尚不模拟触摸惯性、边界回弹、多指手势、长按、屏幕安全区或引擎输入服务；TextBox 仍不接收文本或软键盘。Roblox 原生滚动条支持拖动，触摸滚动默认还有边界回弹，依据 [Scrolling frames](https://create.roblox.com/docs/ui/scrolling-frames)；这些物理效果与实际设备差异仍需在 Roblox 验证。

按节点 ID 的 MCP 操作是语义操作，会检查节点类型、显隐与按钮禁用状态，不声称验证屏幕遮挡；视觉可操作性仍需截图和人工鼠标测试。输入日志有界保留，交互状态可通过 MCP 查询，接口见 [MCP 自动化](mcp-automation.md)。

## 会话与安全

MCP 通过现有运行控制启动、停止、重置及模拟点击、悬停、滚动和拖动，操作完成后返回结果和日志；节点查询可显式读取运行副本。详情见 [MCP 自动化](mcp-automation.md)。

进入运行时创建文档快照，画布不显示选择框与拖动手柄，点击按钮继续执行脚本。左侧节点树显示当前已挂载运行节点（包括脚本克隆的节点），可点击查看右侧属性；节点名称和支持属性可临时修改，修改通过会话命令同步到 Luau 节点，后续脚本可读取或覆盖它们。属性面板明确提示临时修改不保存；界面名称、父级、节点增删拖拽和图片资产/本地预览图修改仍禁用。布局控制的属性继续遵循静态编辑限制。停止或运行失败后恢复设计文档，临时节点消失时属性面板回退到根节点。运行中两份源码只读；调整临时配置或初始状态需停止后编辑接入脚本，再重新运行。运行修改和日志不写入文档，也不进入撤销历史；重置使用运行开始时的快照重新构造接入实例。

主进程通过受限 IPC 启动 ui-luau.exe，每次运行独立 VM。辅助程序使用官方 Luau 0.694 的固定提交及 nlohmann/json 3.11.3；JSON 行传递命令和结果。编译错误标记 interface/integration，运行错误保留原始源码行号。

VM 内存上限 64 MiB、每条命令执行预算 250 ms，主进程 2 秒看门狗兜底；消息最多 8 MiB，面板最多保留 500 条日志。用户环境仅提供受限的 _G.FX，没有 game、require、文件、网络、Node 或 Electron 接口；标准库和框架公共接口只读。运行失败或进程意外退出恢复编辑状态，旧会话消息不能更新新会话。文档切换、工作台卸载、窗口关闭与渲染进程退出清理运行资源。

## 构建与验证

在 Editor 运行 `npm run build:runtime`：需要 CMake 3.20+、Git 和 C++17 编译器，首次获取固定源码需联网。Windows 可使用 MSVC 或 MinGW；通过附加 CMake 参数选择生成器与编译器。UI_EDITOR_CMAKE 可以指定 CMake 路径，UI_EDITOR_LUAU_SOURCE/UI_EDITOR_JSON_SOURCE 可以指定对应固定版本的本地源码。

输出位于忽略的 native-bin，包含 exe、宿主脚本及依赖许可证；打包复制到 resources/native-bin，普通用户不需要编译器或网络。BuildAndRun.bat 在辅助程序缺失时构建它；修改 native 源码后需主动再次执行 build:runtime。

`npm test` 包含真实 Luau 执行、超时、类继承、数据维护、原子更新和连接清理测试，先构建辅助程序。`npm run test:runtime` 检查 Electron 中的三个一级页签、按钮、接入状态、重置、错误恢复及文档隔离。`node tests/runtime-smoke.mjs --packaged` 验证已打包程序的运行链路。上述检查不能证明 Roblox 的显示或设备性能。

公共类统一使用 `CUIView`，不再注册旧 `CUIEditorUICompClass` 兼容别名；旧文件不自动重写。
新界面名末尾的 `UI` 后缀会去除一次，例如 WelfareUI 生成 CWelfareView / CWelfarePreview。
页面默认启用 ScreenAdaptation；MainUI 可在类上设置 `UI.ScreenAdaptation = false` 后自行适配。

复杂福利工程固定在 `Editor/tests/fixtures/roblox-welfare/UIEditorWorkspace`；`npm run test:welfare`
从测试目录复制到临时目录，验证领取、进度、稳定条目、资源清理与 MCP 保存重开，不依赖来源游戏路径。
