# MiniStudio 工程导出

Mini 的 TextLabel、TextButton 和 TextBox 通过「自动调整大小」设置原生文字层的 [IsAutoSize](https://studio.mini1.cn/wiki/Api/Enums/AutoSizeType.html)。旧文档缺省为 NONE（0），沿用原有 TextScaled 和 TextWrapped 计算。新建 TextButton 默认 SHRINK，其他文字默认 NONE。按钮的设置写入 Label 子节点。

画布按文字层模拟 BOTH（1，按内容调整宽高）、HEIGHT（2，固定宽度并换行增高）和 SHRINK（3，保留显式换行，在框内缩小字号），不改写设计框或重排相邻节点。这三种模式导出受字号约束限制的 TextSize，运行时更换 Title 后由 Mini 重新适配。实际字体、换行与缩放以 Studio 为准。

先在 StudioGameToolkit 打开同一游戏目录的 GameKitWorkspace。UIEditor 验证 View，按布局准备逻辑节点和烘焙结果，通过 `127.0.0.1:34872/mini/ui` 发送 `plan` 和 `apply`。Kit 校验工程、分配编号，写入 `StudioNodes/ServiceNodes/StarterGui/<界面名>.json`、同名子树、View、共享 CUIView 和索引。首次接入遇到同名界面会列出冲突路径请求确认。Kit 未连接或版本不支持时停止交付。运行预览只读已有基类，缺失时使用内置实现。

UIEditor 按图层外观、尺寸、原图内容缓存成图。Kit 按最终 PNG 的 SHA-256 在 `Assets/UIEditor/_shared/` 复用贴图和元数据，只传输缺失或损坏的 PNG。已安装页面共享引用记录，更新节点后仅回收本次失去引用且内容仍与摘要相符的托管文件。其他页面或工程脚本、节点仍引用的资源保留。旧版逐页贴图目录保持原样。

底图按显式绑定生成。Frame、ImageLabel、ImageButton、TextButton 支持一张工程皮肤底图，绑定键固定为 `base`，省略 field。使用设计布局的最终尺寸向上取整。未绑定节点仅绘制自身，TitleBox 和 CloseBtn 同样保留独立子层。宿主文字独立导出，以 UITextLabel 保存文案、字号、颜色、对齐与已启用的文字描边。带文字的按钮清空自身标题。隐藏节点保留层级和初始 Visible，隐藏模板的图片在独立预览窗口烘焙。布局使用设计画布尺寸计算。旧 ScrollingFrame 带 UIListLayout 或 UIGridLayout 时兼容导出为 UIList，并在结果中提示方向转换。

完全透明的 CanvasGroup 跳过整棵子树。滚动视口、CanvasGroup 和开启 ClipsDescendants 的容器如果包含独立导出的子节点，工作台和 MCP 导出结果会列出受影响的容器，提示越界内容可能显示。半透明 CanvasGroup 的独立子节点也会收到整组透明度提示。

工作区的 `mini-node-batches.json` 按导出根名称保存批次和节点编号映射，请随工程共享。批次 11 至 99 各含 100 个编号。节点和自动生成的文字标签分别按设计节点 ID 复用编号。插入、重排和隐藏节点保留原映射，容量不足时追加批次。旧记录只有批次范围，升级后首次导出按当时的节点顺序建立映射；需要延续原编号时，应先用之前导出的界面版本导出一次。烘焙失败保留上次导出的文件和记录。

分配编号时检查游戏项目 `StudioNodes/ServiceNodes` 中已有节点和索引。首次成功导出后，批次记录将输出名称绑定到文档 ID。其他文档使用相同输出名称时须改名。旧记录缺少文档 ID 时，下一次导出会要求确认归属。

隐藏模板中的自适应文字也使用设计快照的布局尺寸和字号约束计算。原生 UIList 保留背景色和透明度；圆角、渐变和描边等无法保留的装饰会列入导出提示。

发现 FX 父类的工程首次运行预览时会自动补装缺失的 CUIView 和框架登记，不写入界面和业务组件。已有公共类直接读入隔离环境。独立预览缺少框架时使用内置版本。导出时用标准版本重新预检并同步，仅更新由工具管理的模块。

## 原生列表

旧界面可在脚本面板选择“迁移旧界面”。确认转换清单后，编辑器在工作区 `migration-backups` 下另存布局与两份脚本，再把迁移结果作为一次可撤销编辑载入。只转换带布局的 ScrollingFrame，按旧画布将尺寸和间距换算为像素，保留静态项顺序与节点 ID。旧自定义脚本需要人工移植，生成骨架中的报错用于阻止未完成的导出。MainUI 不参与迁移。

单个列表的设计预览上限为 5000 项，包含静态项。模板副本随设计截图显示，运行、烘焙及导出均不包含这些副本。

Mini 的设计基准为 1280 × 720。AI 默认检查这一种尺寸，游戏端负责屏幕适配。UIList 直接配置排布和溢出轴，支持单列、单行、横向流式、纵向流式和分页。行列上限 0 表示自动计算。Padding 按左、右、上、下保存。列表按子项顺序导出，忽略 ZIndex 对排列次序的影响。

用 miniList.templateNodeIds 关联本界面隐藏模板，previewCounts 按稳定 ID 保存各组设计预览数量。多个列表可以共享模板。列表不能嵌套，模板也不能包含列表。设计副本仅用于画布。运行时由 View 创建条目，导出只写源模板。列表项根 Pivot 取左上角。条目根、模板及其所有后代（含按钮文字）均导出 IsTouchEventBlocked=false 和 IsNotifyEventStop=false，允许触摸传到父列表。ClickPass 保持关闭，避免点击穿透到游戏场景。参见 [UIComponent](https://studio.mini1.cn/wiki/Api/Classes/Scene/UIComponent.html)。

## 交互与接入

“同步到平台”保留页面勾选。Kit 对所选页面的节点、索引、脚本和登记表逐文件比较最终字节，只提交新增、变化和需要移除的文件。未选页面及其仍在使用的共享图片保留。单个导出使用当前快照。批量导出读取已保存的布局和两份脚本，逐项报告预检、写入和失败状态。停止后等待当前写入完成或回退，继续时重新读取未处理项。MainUI 由游戏项目维护。

Mini 导出依赖 FX 框架。FClient.lua 须已有 FCUICompClass 加载登记。Kit 维护 Framework/Client/Player/CUIView.lua、加载登记以及 ClientMain/UI/View 下的 View 模块和节点索引。游戏项目自行创建和挂载真实业务子类，维护 ClientMain.lua 和 CPlayerObjectClass.lua。模拟接入代码不进入游戏。

导出自动创建缺少的 UI 和 View 目录节点，复用游戏已有的 SandboxNode 目录。游戏重建目录后，若编号与批次记录不同，Kit 会校验现有目录和索引，保留游戏目录，并在导出成功时移除过期的目录编号记录。ClientMain、UI、View、Framework/Client/Player 或 StarterGui 缺失 childrenIndex 时，Kit 先按同目录节点 JSON 恢复索引，再登记新增节点。索引与节点编号不一致、目录存在同名 Lua 脚本或框架依赖缺失时停止导出。

交互源码在隔离 VM 中验证后按返回类名写入，模块在返回前设置 ScreenGuiName。根和节点使用英文字母开头的英文、数字、下划线，同级名称必须唯一。导出根初始隐藏。旧脚本需先迁移至类模式。交互接口与奖励示例见 [Mini Lua 预览](ui-runtime.md#mini-lua-预览)。
