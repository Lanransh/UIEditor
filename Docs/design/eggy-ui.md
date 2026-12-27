# 蛋仔世界编辑器 UI（SE）

## 范围和继承

目标是世界编辑器的状态同步（SE）屏幕 UI。依据 SE SDK 的 EggyAPI.lua 类型声明，继承关系为 `Unit → EUINodeBase → 具体控件`。以下各行都是直接子类，表中分组用于复用属性定义，不表示原生类之间另有继承。

| 类型 | 主要职责和专属字段 |
|---|---|
| EUIRootNode | 由 PlayerGui.EuiManager:GetRootNode() 取得，文档唯一根 |
| EUILayout | 分组、ClippingEnabled |
| EUIImage | Image、Color |
| EUIButton | ButtonText、ButtonTextColor、ButtonTextFontSize、三态图片与颜色、Disabled |
| EUITextLabel、EUIRichTextLabel、EUISimpleRichTextLabel、EUIInputField | 共享 Text、FontSize、TextColor、描边和阴影，输入框另有 PlaceHolderText |
| EUIClippingNode | ClippingImage、Inverted、AlphaThreshold，编辑器不提供翻转 |
| EUIListView | 滚动容器，ScrollDirection、ScrollEnabled、ItemsMargin、BackgroundImage、BackgroundOpacity、ListviewGravity、BounceEnabled |
| EUIListLayout、EUIGridLayout、EUITableLayout | 列表和网格支持 AutomaticSize，网格另有 CellSize、CellPadding，表格按两级结构组织 |
| EUILoadingBar、EUIProgressTimer | Image、Color、Direction、Percent |
| EUIEffect | Effect、LoopPlay |

不在本次范围内的类型包括场景跟随 UI、摇杆、滑动条和三维视口。引擎 SDK 还包含这些类型，不能用编辑时可创建清单推断运行时的全部能力。

## 继承与父子关系

- 列表和网格的 AutomaticSize 默认关闭，旧版 v3 缺省字段按 false 读取。设计态按可见子项自下而上测量，保留源文件设定的 Size，导出传递原生属性。Lua 预览将结果回写到运行副本，供父布局和滚动范围使用。空布局保留当前尺寸。增长方向和间距见[自动尺寸](../../ProjectTypes/Eggy/Docs/editor-api.md#自动尺寸)。

- Unit 提供身份和父子关系。设计树用稳定 ID 区分同名节点。Name 存在节点上，Parent 从树中推导。
- EUINodeBase 提供 Position、Size、Anchor、Scale、Rotation、Visible、Opacity、FlippedX/Y、LocalZOrder、LayoutOrder、适配约束、触摸属性和事件。每个实例独立持有属性值。父容器的变换和隐藏影响整个子树，不能把父级的触摸开关或层级数字复制给孩子。
- Position 指向父节点局部空间里的锚点，原点在左下角，Y 向上。设计画布用左上角原点，未变换时左边为 x − Anchor.x × 宽，顶部为父高 − y − (1 − Anchor.y) × 高。拖动需要逆变换到父空间，不能把屏幕像素直接写入 Position。
- LocalZOrder 管理同一父级内的绘制次序。LayoutOrder 用于自动布局。子树随所属分支排序，不能把所有后代按 LocalZOrder 全局排序。

## 设计画布和多分辨率预览

新建 SE 界面采用 1920 × 1080 逻辑画布。旧 1280 × 720 文档保留原尺寸和坐标，缺少的适配属性按关闭补齐。画布顶部可预览 1920 × 1080、2340 × 1080、1920 × 1440、1920 × 2254、1080 × 1920、1280 × 720。前述尺寸为逻辑尺寸，窗口缩放仅改变显示比例。切换预览不修改文件或撤销历史。运行中切换保留当前会话和模拟数据，取消手势并重算约束，GetDeviceResolution() 和触摸坐标换算跟随预览画布。重新打开界面使用文件设计尺寸。

### 自适应布局

选中自由定位的普通节点，在属性栏按水平、垂直两轴分别选择靠边、居中、拉伸或自由。靠边会把对应的固定边距设为零，拉伸设置两边为零，居中设置锚点为父尺寸的 50%，自由关闭该轴约束。快捷操作可撤销。直接修改数值时使用下列 12 个 SDK 字段。

| 方向 | 模式 | 数值 |
|---|---|---|
| 左、右 | LeftAdaptMode、RightAdaptMode | LeftAdaption、RightAdaption |
| 下、上 | BottomAdaptMode、TopAdaptMode | BottomAdaption、TopAdaption |
| 水平、垂直锚点 | AnchorXAdaptMode、AnchorYAdaptMode | AnchorXAdaption、AnchorYAdaption |

- 边缘模式 0 关闭，1 固定逻辑像素，2 父级尺寸百分比。锚点模式 0 关闭，1 百分比。比例值 50 表示 50%，与节点自身的 Anchor 取值 0.5 区分。
- 同轴先计算边缘。单侧保持节点大小，双侧按父尺寸减两侧边距确定大小。没有边缘约束时才应用锚点比例。先算父级再算子级。计算使用变换前的 Size，不把 Scale 乘入边距。自动布局接管的节点按布局排列。
- 设计时拖拽或数值编辑位置、尺寸会按当前预览的父级尺寸反推生效中的约束。保存时恢复到设计尺寸计算。切换预览不会自动调整未设置约束的节点。整体缩放仍可通过脚本设置 Scale。
- [设计布局计算](../../Editor/src/editor/eggyAdapt.ts) 和 Lua 预览按同一组用例检查。运行时改父级尺寸或约束在回调结束时重新排版。两侧边距总和大于父尺寸时，SE 可返回负尺寸，App 对预览尺寸下限取 0，避免无效矩形。

[适配对照脚本](../../Editor/tests/eggy-adapt.lua) 在同一次 SE 试玩中创建 1920 × 1080、2340 × 1080 两个固定容器和一个跟随设备的容器。实测设备逻辑尺寸为 1920 × 2254。左侧固定 60，右侧 10% 的快捷栏在两个固定宽度下分别为 1668 和 2046。App 的 [回归测试](../../Editor/tests/eggy.test.ts) 对照固定边距、百分比、居中、拉伸及子级位置。固定容器对照不代表多台设备实测。

## 输入对照

设计时拖动修改文档并可撤销。运行时以按下位置开始一次触摸，移动和结束继续交给捕获的节点。对照测试分别记录 OnTouchBegan、OnTouchMoved、OnTouchEnded、OnClicked、Position，以及 UserInputService.InputBegan 的 gameProcessedEvent。

蛋仔的 [自动化输入](../../Editor/src/editor/eggyInput.ts) 和手动操作共用预览画布的命中、触摸和列表位移逻辑。拖动起点按当前节点的左上角归一化坐标定位，考虑实际画布缩放、节点变换和已滚动距离。起点未命中目标子树时返回 `not-hit`。SE 不发送鼠标悬停事件。目标或参数错误在发送触摸前返回，不关闭预览。脚本执行失败仍按运行会话规则处理。

`uie.runtime.click` 按 ID 触发事件。隐藏节点返回 `hidden`，可见但禁用或未开启触摸的节点返回 `disabled`，两种情况均不派发。批量操作在上一条命令的画面更新后再读取节点和滚动范围。

[列表模板](../../Editor/src/editor/eggyList.ts) 以 eggyList.templateNodeIds 保存同文档、列表外、有尺寸的隐藏源。previewCounts 按源 ID 记录非负安全整数，未设置时为零。多个列表可共享源。子节点和模板引用组成的图必须无环，删除前需解除所有引用。设计画布按组绘制视口附近的副本，节点树、运行数据和交付快照都不包含副本。已有列表内的行仍按原方式保留。

`uie.runtime.drag` 也支持 down、move、up、cancel。每个画布保留一条手势，后续位移沿用按下时的变换。诊断包含手势、视口、可选场景和列表范围。模拟接入可在返回的预览对象上声明 Scenarios，选择时复制对应 Config、State，调用 RefreshUI。

`uie.runtime.scroll` 直接定位已开启滚动的 EUIListView，`uie.runtime.drag` 模拟手指沿路径移动。列表按自身及祖先的逆变换将画布位移转换为局部位移，再沿滚动轴计算距离。列表位置保存在预览容器中，不写回界面定义。触摸已派发不保证列表发生位移，应比较 `interaction.lists` 中相应节点的实际 position 和 range。

检查重叠节点时，分别切换 TouchEnabled、SwallowTouchEnabled、TouchDragEnabled 和父级可见性。下层 UI 收到事件、引擎将输入标记为已处理、地图业务消费输入是三个独立观察结果。二维预览无法证明真实地图中的相机、射线或业务脚本是否响应。

## App 的实现范围

蛋仔工程进入共享工作台，使用独立的 `eggy-ui` 文档格式。内存版本为 3，落盘沿用版本 4 的 JSON 和同名 `.view.luau`、`.example.luau` 三文件组织。后缀沿用既有文件协议，脚本按 Lua 5.4 执行。打开时检查工程类型，保存和运行时按节点属性表校验，停止预览丢弃运行副本。

- [属性定义和布局](../../Editor/src/editor/eggy.ts) 支持上表 16 类节点。根节点只开放 Visible，普通节点以基类属性为起点。设计时新节点放在父级中央。列表和网格按 LayoutOrder 或名称排列，表格按插入顺序排列两级内容，按各列最大宽度和各行最大高度定位，不改变单元格尺寸。
- [画布](../../Editor/src/editor/EggyPreview.tsx) 用嵌套变换和局部堆叠顺序显示，按绘制面命中，考虑父级旋转、缩放和矩形裁剪。滚动列表支持滚轮和按住拖动。官方纯色色块 11017 用 Color 显示，图片优先使用本地预览，没有预览的其他图片 URI 和特效使用占位，遮罩使用矩形近似，输入框仅展示文本。两种富文本支持 GradientEnabled、GradientAngle 和 GradientColors（预览支持 2 到 8 个不透明颜色），0 度从上到下，90 度从左到右。尚未实现富文本内联标记。尚未模拟资源加载、粒子播放、原生输入法、滚动回弹或全部控件状态。
- [Lua 宿主](../../Editor/native/eggy.lua) 在独立 Worker 中执行两份脚本。旧版仍传入 root 和交互返回值。新版加传模拟 owner，每次会话独立注册 FX 类，只提供 FShared、FCUICompClass 和 [CUIView](../../Editor/src/shared/eggyView.ts)。新版只允许通过 Clone 增加节点，旧版仍支持 World:CreateUnit。两者均支持列表的 ScrollToItem、ScrollToPercent、GetScrollPercent，以及 EuiManager:GetRootNode / GetDeviceResolution、Vector2.New、非透明 RGB 的 Color.New、节点属性、Parent、GetChildren、FindFirstChild、RemoveFromParent 和四种触摸/点击信号。真实画布路径和就绪时机需要 SE 试玩确认。

新页面声明 CanvasName 和 ComponentName。CUIView 在玩家广播 OnReady 时按名称查找唯一的正式画布，隐藏后绑定控件和数据并首次渲染。业务入口控制显隐和请求。连接由父类回收，页面资源单独登记。详见[展示契约](../../ProjectTypes/Eggy/Docs/presentation-contract.md)。
- [运行会话](../../Editor/electron/runtime/eggy.ts) 按下时从前往后遍历命中节点，跳过隐藏分支和未启用触摸的节点，遇到吞触即停止。运行输出列出响应节点和吞触结果。移动超过 4 个逻辑像素时，预览抑制点击，可拖动的自由定位节点在父空间内更新位置。4 像素是本地预览阈值，未确认与客户端完全一致。布局管理的位置由布局决定。

## 图片和导出

新增界面先对照同类页面和风格规范确定布局与外观，再复用、复制派生或新建工程皮肤。静态装饰放入皮肤，可替换内容用自有图片，文字、进度和交互由原生节点承担。单图按钮只需正常态。风格包安装与离线预览见[模板风格](template-styles.md)。

设计预览按绑定和最终像素尺寸复用成图。一次界面渲染或一次 `uie.skins.preview` 中，未命中的图片串行使用同一个隐藏窗口，逐张更新视口、资源和文档，收到对应帧的就绪回执后截图。批次结束或失败时释放窗口。成图缓存按工程、尺寸、图层内容和纹理隔离。只读皮肤预览无需扫描其他界面的引用。

蛋仔工程的 `uie.debug.get_diagnostics` 在有界面时返回 `authoringIssues`，按节点路径和字段报告旧图、失效绑定及原图缺失。疑似拆分的静态装饰只提示，不自动删除或阻断导出。当前画布截图等待皮肤就绪，超时明确报错。按目标读取的已保存截图使用来源工程的皮肤和图片，不执行交互脚本。

选中 EUIButton 或 EUIImage，在属性面板打开[工程皮肤](../../Editor/src/editor/SkinPanel.tsx)。命名图片使用受限 Roblox 静态图层，支持本地 ImageLabel 平铺、圆角、描边、渐变等。可复制单张图制作其他状态，或复制皮肤后只重绑当前节点。应用并返回后，以一次历史命令提交绑定和设计修改。取消将放弃弹窗内的局部修改。

保存时，[工程皮肤存储](../../Editor/electron/skins.ts)先校验来源和外部变更。界面文件和两份脚本写入成功后才提交 `skins/<id>.json`。皮肤提交失败时回滚本次皮肤改动和界面文件，回滚遇到外部冲突时提示用户。界面节点只保存 `skinBinding`。

应用后到保存前可以撤销。提交皮肤草稿后重置当前文档历史。另存模板副本也会提交皮肤，但原界面仍按原路径和上次保存的内容判断是否有未保存修改。删除检查覆盖项目、模板和当前编辑副本。永久 UI 不携带工程皮肤源，含皮肤绑定的界面须先解除绑定并保存，才能移入永久库。修改共享皮肤后需重新导出受影响的界面。

设计态按绑定字段显示。运行时必须在交互脚本用 `GetAttribute` 取图并赋值。模拟会话允许从模板读取后赋给动态控件，停止后丢弃本地引用。编辑工具和脚本示例见[蛋仔工程制作指南](../../ProjectTypes/Eggy/Docs/editor-api.md)。

画布预览在 sRGB 空间将图片逐通道乘以节点颜色，保留透明度，文字和子节点独立显示。`EUIImage` 使用 `Color`，按钮按禁用、按下、正常的优先级使用对应状态颜色。缺少按下或禁用图片时，正常图片仍使用当前状态颜色。原样显示彩色图片时将对应颜色设为白色，按数据动态染色时可共用白色底图。预览不改写皮肤源或导出图片。

皮肤导出要求 Kit 在 `/ui/target` 返回 `skinAttributes: 1`、`nativeSkin: 1` 和 `overwrite: 1`。单页和批量都按目标尺寸烘焙完整透明 PNG。绑定中指定的 `field` 将同一图片同时交付给 Attribute 和对应的 Image、NormalImage、PressImage 或 DisableImage。未指定字段的附加键只交付给 Attribute。覆盖与解绑按上次读回的受管映射检查旧值，遇到手工改图即停止。旧 Stud 和官方图片须先迁移。

当 Kit 另有 `overwrite: 1` 时，先在 SE 打开普通 UI 画布。单页视为一页的批次。编辑器收集整批文档、交互脚本、节点键对应的完整 SHA-256 和去重后的 PNG，通过 `/ui/plan` 预检，按确认的计划调用 `/ui/apply`。此路径忽略本地 `skin-uploads`，也不提前逐张上传皮肤。不同项目分别发布，同图返回相同资产 ID 时保留并提示。

支持补传的 Kit 对本批受管图片按 ID 直查，统一等待 2 秒后只复查未命中项。同一内容有可用回执时复用。两次都未找到且原图可验证时，Kit 在 `plan.repairs` 中按摘要列出缺失的旧 ID。补传包含在新增和替换合计数中，跨页同图只计一次上传。绑定数按页面、节点和属性键分别计算。补传保留旧图，旧图恢复后可能出现重复图片。仅直查可用不会授予移动或回收权限。旧 Kit 未返回该字段时沿用原流程。

单页和批量导出自动补传已确认缺失的托管图片。原任务仍在等待保存且补传图再次缺失时，同一 SE 进程内阻止重复上传；重开地图后重新检查并按需补传。报告分别展示上传回执、待核验图片和绑定读回。回执未知或新图暂不可见时，关闭报告会保留任务。使用“重新核验并继续”核对原请求，成功后继续冻结计划。原生图片和手填地址不进入皮肤补传。

导出窗口根据 Kit 返回的回收能力显示开启状态和保护原因，分别统计计划回收数和已确认删除数。新版 Kit 默认开启自动回收，仅限开启后由当前项目新建、重开核验通过且有有效逐资产授权的托管成图。缺少授权记录时可回收数为零，仍可正常覆盖导出。其他工程须独立上传。手工配置的原图、历史未知来源图片、跨项目同 ID 及无法排除其他消费者的资源均受保护。仅支持旧协议的 Kit 仍可通过原入口非回收导出。

主进程按冻结的属性集比对完整 URI 与独立读回。显示“等待保存地图”时，在 SE 保存、退出原进程并重开地图，再打开“导出到蛋仔”点击“核验重开地图”。Kit 核对当前绑定下各界面的最新待保存结果，检查节点、属性、解绑键及图片可用性。全部通过才更新本机基线，并复查授权与引用后回收独占旧图。回收未确认时保留新基线并显示待处理原因。这项操作不发布游戏，也不证明已发布版本的资源可用性。

出现“旧图已删，待修复”时暂勿保存或发布。先恢复原任务以完成新图交付。Kit 确认可以恢复备份时，单页与批量入口提供备份修复按钮。恢复会重新上传旧图并写入新 URI，完成后仍应核验重开地图，当前设计需要另行导出。

项目图片直接读写游戏工程的 `ArtSource/UI`，原图和 `.eggy.meta` 一起移动。Kit 维护上传历史，编辑器根据当前原图的 SHA-256 读取匹配的地址。手填地址保存在 Meta 的 `uiImage` 字段，后续 Kit 发布新版本时以新回执为准。永久图片与内置 Stud 在共享图片目录的 `catalog.json` 里按工程 ID 和图片版本区分地址。Stud 使用内置原图，预览按 40 × 40 平铺。

节点的 `eggyImages` 按图片属性记录资产标识、地址、版本及可用的预览快照，按钮三态独立。原图丢失时提示使用位置，有效的同工程地址仍可导出，预览快照不能用于上传。内嵌 PNG 保留在原属性，上传地址随文档保存。仅导入图片不需要连接 Kit，上传成功后仍需确认导出。

[单页导出](../../Editor/src/editor/EggyDialogs.tsx) 使用当前设计内容，[批量导出](../../Editor/src/editor/BatchExportMenu.tsx) 顺序读取项目 UI 的已保存版本。主进程通过 [Kit 本机接口](../../Editor/electron/eggy-export.ts) 核对目标，发送界面名、设计尺寸、替换图片地址后的节点树和交互脚本。预览分辨率、运行副本、接入脚本和本地图片绑定不进入导出包。

[CUIView](../../Editor/src/shared/eggyView.ts) 默认即时显隐，BindControls 可通过 SetAnimationTarget 指定面板。开场向右滑入 0.5 秒，关闭向右滑出 0.2 秒。动画中保留最后一次请求，完成后决定是否反向。游戏关闭回调先于面板复位，因而通过 FX.Task:Defer 再处理反向请求。App 使用画布动画完成事件驱动同一状态切换。

新页面要求 Kit 支持 viewProtocol 1 和整批预检。主进程编译检查 Lua 5.4，校验模板声明、画布及返回类，按批附一份与预览相同的公共源码。Kit 以冻结快照分文件暂存和读回，主进程复核脚本摘要。普通保存和兼容预览保留旧脚本，导出前需显式迁移。面板和 MCP 逐页用独立 Lua Worker 执行初始化与首次刷新，失败页不参与交付。试运行用临时皮肤引用检查访问路径，成图和资源映射另行验证。蛋仔工程的 eggy-skin v1 只在读取时按通用皮肤结构校验，不自动改写原件。

同名画布没有本地关联时，支持接管的 Kit 先返回候选 ID。单页和批量入口在写入前显示目标地图、节点数和变更摘要，多个候选先选择再确认。接管保留根和子节点 ID，要求名称、类型、层级、顺序及非托管字段匹配。无法安全匹配时保留现场。若本地映射缺失，Kit 优先用同一绑定的历史回执复核。

原画布 ID 消失且无同名候选时，单页和批量导出按原 ID 复检，目标未变化就自动重建。同名候选仍需确认接管。导出成功后 Kit 更新关联，外部引用需另行核对新 ID。重开核验只检查保存结果，画布缺失时提示重新导出。

单页“保存核验”区可确认清除当前工程、地图和界面的导出记录。Kit 解除画布关联和该页待核验状态，保留本地设计、实际画布、脚本归属及图片回执。下次导出重新查询，仍存在的同名画布需确认接管。正在执行或结果未知的任务需先核对。

增量写入后独立读回。只有仍返回旧值时才复查，最多读回三次。仅在按钮正常图片与托管记录相符且未绑定按下图时，空的 `PressImage` 允许读回 `official://image/10056`。显式绑定仍比较完整 URI。

断连后用 `/ui/progress` 查询原任务。网络结果未知时继续查询，Kit 明确查无任务时允许重新预检。桌面端再次预检时，若工程、地图进程、整批文档和 View 快照一致，且 Kit 返回 `autoResume`，自动续跑一次原画布任务。其他情况保留“重新核验并继续”或“继续队列”。原任务只交付冻结快照，后续设计变更需另行导出。

批量预检会隔离无法写入的界面。尚未投递的项目预检失败后可重试，取消后可继续队列。停止等待不会撤销已经交给 Kit 的批次。旧协议图片发布成功但保存失败时只补保存。

[桌面测试](../../Editor/tests/eggy-export-smoke.mjs) 在 `Editor` 目录构建后运行 `node tests/eggy-export-smoke.mjs`，使用模拟 Kit 核对请求和恢复流程。SE 实际写入、原生撤销、保存重开与游戏脚本挂载需要单独验证。

### 旧工程的 Stud 凸点

批量导出中的“检查旧图片”只读扫描已保存的项目 UI。选中旧 Stud 图片后，在绑定皮肤弹窗中预览转换结果并确认替换。新设计在 ImageLabel 内按 40 × 40 平铺，随皮肤烘焙。下文只描述旧 Kit 兼容流程。

App 在 `EUIImage.Image` 为 `builtin:eggy:stud` 时，从左上角按 40 × 40 设计单位重复绘制透明小图。旧协议的[图片转换逻辑](../../Editor/src/shared/eggyExport.ts) 把内置标识换成当前工程可用的图片地址，并在节点上附加 `stud: true`。直接把同一个上传地址填进普通图片的 `Image` 属性不会触发这个标记。

图片上传成功只能说明有可用地址。[导出测试](../../Editor/tests/eggy-export.test.ts) 能确认地址和标记到达模拟 Kit，仍需核对 Kit 写入后 SE 如何绘制纹理。若整张小图被拉伸到控件大小，按钮越宽，凸点就越宽，和 App 的固定间距不一致。当前尚未确认发生差异的具体环节。

对照时，在同一界面给 80 × 40 和 180 × 40 的两个图片节点都选用内置「Stud 棋格」。预期前者横向显示两块完整纹理，后者显示四块半，右边缘裁切，凸点大小和间距相同。分别检查 App、SE 导入后和保存重开后的效果。若有差异，先核对导出节点的图片地址和 `stud` 标记，再检查 Kit 写入的平铺方式和尺寸。

## 星矿背包示例

[自动化测试](../../Editor/tests/eggy-project-smoke.mjs) 在测试工程的「交互脚本」页输入[示例脚本](../../Editor/src/editor/eggyInventory.lua)并运行。脚本面板不提供一键替换当前界面的入口。示例运行时生成 12 格背包、8 个矿石卡片、渐变标题和滚动记录。点按查看数量，拖到空格移动，拖到占用格交换，落点按卡片中心判断，放在格外归位。操作记录保留最近 10 条。停止后运行节点和记录清空。

App 和 SE 客户端共用脚本。对照项包括 01 移到 09、02 与 03 交换、04 拖出后还原，以及记录滚动到底。SE 以设备像素注入触摸起止点，通过 ScrollToPercent 检查列表末端。App 以桌面鼠标连续拖动。两者字体、字距和设备画幅存在差异。

### 模拟联动和测试

同工程弹窗按保存的页面名加载。各层独立运行，顶层接收输入，关闭后释放并将结果交给调用方。模拟导航不自动选择导出页面。Kit 的接入报告只读核对文件摘要、业务继承和玩家注册声明，运行结果另验。

可选的同名 `.tests.json` 文件随界面改名，通过内容摘要检查写入冲突。每个用例使用独立 Play 窗口，复用批测步数和时间限制，动态目标按业务标识和相对路径在当前帧定位。用法见[模拟联动与独立用例](../../ProjectTypes/Eggy/Docs/runtime-api.md)。布局诊断依据预览字体、可见边界和中心命中，旋转控件按轴对齐包围盒估算。警告不阻断导出。

## SE 试玩对照与验证边界

SE 客户端通过 World:CreateUnit 新建的 15 类普通节点均读回 TouchEnabled=false、SwallowTouchEnabled=true、TouchDragEnabled=false、LocalZOrder=0。新建按钮需要显式打开触摸。其他设计初值由编辑器提供，不视为 SDK 默认值。

| 条件 | SE 实际结果 |
|---|---|
| 同级重叠，高层先创建、低层后创建 | 高层先响应。高层吞触时低层不响应，两者均不吞触时依次响应 |
| 同级同层 | 后创建者先响应 |
| 子节点层级为 0 或负数 | 0 时子节点先响应，−1 时父节点先响应 |
| 父级位于另一分支之后，子节点层级更高 | 子节点不能越过前方分支 |
| 顶层覆盖游戏跳跃键，触摸和吞触均开启 | 覆盖节点收到按下，角色没有起跳。Opacity=0 仍会阻挡 |
| 覆盖节点关闭吞触 | 覆盖节点收到按下，同时触发角色起跳 |
| 覆盖节点关闭触摸，或 Visible=false | 覆盖节点没有收到按下，角色起跳 |
| 允许拖动，按下和抬起位置不同 | 位置随位移改变，未触发点击。当前客户端不支持 CLI 的 mock_touch_moved，连续移动仅在 App 内验证 |

复测时在临时试玩客户端执行 [共用探针](../../Editor/tests/eggy-probe.lua)，按日志里的设备坐标点击 Block、Pass、Off，在 Drag 处用不同的起止坐标按下和抬起。用 [App 回归测试](../../Editor/tests/eggy.test.ts) 和 [桌面冒烟测试](../../Editor/tests/eggy-project-smoke.mjs) 对照相同脚本。层级和跳跃另做独立测试。跳跃测试先截图定位原生跳跃键，用 ConvertScreenToUIPosition 放置临时覆盖节点，分别记录按下回调、Character.Controller.OnJump 和角色位置。停止试玩清理临时节点和监听。

此次 CLI 触摸未触发可供判断的 UserInputService.InputBegan 回调，世界阻挡结论仅覆盖实测的原生跳跃操作，不能外推到自定义射线、相机和所有输入设备。
