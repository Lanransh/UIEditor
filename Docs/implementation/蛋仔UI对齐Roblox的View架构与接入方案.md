# 蛋仔 UI 对齐 Roblox 的 View 架构与接入方案

本文是待实施方案。目标是让两端使用相同的分层、制作和接入方式，同时保留各自的控件、组件加载和生命周期机制。先用 Egg_Z1 的 RebirthUI 验证，再用 CollectionUI 验证多页共存和动态列表。本文不授权修改游戏业务、发布地图或清理资产。

## 1. 对齐范围

| 层级 | Roblox_Y1 重生实例 | 蛋仔目标 | 维护方 |
|---|---|---|---|
| 玩家 UI 组件 | FCUICompClass | 已有 FCUICompClass | 游戏框架 |
| 公共展示基类 | Generated/CUIView.luau | Generated/CUIView.lua | UIEditor 提供，Kit 同步 |
| 页面展示类 | Generated/CRebirthUICompClass.luau | Generated/CRebirthView.lua | UIEditor 交互脚本 |
| 正式接入类 | CRebirthIntegrationCompClass.luau | CRebirthIntegrationCompClass.lua | 游戏客户端 |
| 模拟接入 | 编辑器示例脚本 | RebirthUI.example.luau | 仅 UIEditor 预览 |

正式继承顺序为 `FCUICompClass → CUIView → CRebirthView → CRebirthIntegrationCompClass`。只实例化最后一层。沿用蛋仔已有的 `C…View` 名称，避免因统一后缀破坏现有引用。模拟接入和正式接入分别使用同一页面展示类，二者互不依赖。

**当前差距**：Roblox 的[导入约定](../design/roblox-import.md)已包含公共类和交互类。[蛋仔交付流程](../../Editor/src/editor/eggyDelivery.ts)目前只交付页面交互源码。Egg_Z1 的两个 View 都是独立 Lua 表，使用 `Ctor(root, config, state)`。生成的 Rebirth View 已有显示、刷新、点击转发，但默认 `OnUIAction` 会报未接入错误。当前游戏侧还没有注册重生业务组件。导出成功、保存地图和业务可用是三个独立结果。

## 2. 文件归属与加载

以目标地图匹配到的脚本目录为准。下面是拟议的 Egg_Z1 文件布局。

```text
client/
  Framework/Client/Player/FCUICompClass.lua   已有框架文件
  UI/
    Generated/
      CUIView.lua                           多个页面共用一份
      CRebirthView.lua                      重生界面
      CCollectionView.lua                   图鉴界面
    CRebirthIntegrationCompClass.lua         正式业务，单独维护
  Player/CPlayerObjectClass.lua               加载并挂载业务组件
```

- 公共类源码在 UIEditor 内只维护一份。预览宿主和导出包使用同一份实现。Kit 负责校验、同步和读回，不能再维护一份逻辑副本。
- 模块加载顺序为框架、公共类、页面类、业务类。每层显式加载父类，使用蛋仔工程已有的 `require` 与 `FX.Class`。不用 Roblox 的 `script.Parent`、`FXLoader`、`PlayerGui.ScreenGui` 或 Luau 专用语法。
- 文件名来自校验后的实际类名。文档 ID、画布名、脚本类名和组件名分别记录。禁止让两个页面占用同一类名、路径或组件名。禁止页面类使用保留名 `CUIView`。
- UIEditor 和 Kit 只更新确认归属的生成文件。首次遇到同名未知文件、摘要变化或路径冲突时停止并显示原因。页面更名不能自动删除旧文件。禁止自动改写游戏入口、组件列表、网络协议和业务类。

## 3. 公共基类与生命周期

**优先解决构造参数不兼容。** Egg_Z1 的 `AddComponent(name, ...)` 调用 `class.New(self, ...)`，首参是玩家对象。旧 View 的首参是画布根节点。直接把旧类挂到玩家身上会把玩家当作 UI 根节点。

| 接口 | 目标行为 | 注意事项 |
|---|---|---|
| `Ctor(owner)` | 先调用父构造，建立组件归属和初始状态 | 不在构造时查尚未就绪的画布，不强制显示 |
| `GetCompName()` | 各正式组件返回唯一稳定名称，如 CRebirthUIComp | 框架支持按基类找组件，禁止用 CUIView 查询具体页面 |
| `GetRootNode()` | 通过平台适配层解析当前玩家对应的正式画布 | 区分画布根与 MediumWindowGroup。缺失、重名或失效时报告路径，禁止选中临时画布 |
| `OnReady()` | 解析根节点、绑定控件与事件、接入数据并首次刷新 | 只由一处驱动。初始化失败释放已绑定连接，避免半初始化后重复绑定 |
| `GetUIConfig / GetUIState` | 返回业务或模拟接入提供的配置和状态 | 保留原始数值，展示格式只在 Render 中决定 |
| `BindUIData / RefreshUI / Render` | 接入类订阅变化，公共类调度刷新，页面类渲染 | 首次只刷新一次。避免 BindUIData 和 Show 连续触发两次 Render |
| `Show / Hide` | 控制显隐与输入，支持重开刷新 | 隐藏不销毁，再打开不重复订阅。初始打开由业务入口决定 |
| `SetButtonEnabled` | 统一处理禁用、触摸许可和视觉反馈 | 点击回调也检查最新状态。恢复时保留设计透明度 |
| `EmitUIAction / OnUIAction` | 页面发送动作，正式接入覆写处理函数 | 缺少接入时明确报错，不能静默模拟成功 |
| `Dtor()` | 释放本页持有的动画、定时器、临时节点和事件，调用父清理 | 可重复执行；不删除正式画布、外部节点或他人的连接 |

### 蛋仔框架的三个特殊点

1. Egg_Z1 的 `FCUICompClass` 中 Show、Hide 是未实现接口。蛋仔 CUIView 需要落实显隐行为。Roblox 的动画和屏幕适配分布在不同层，不能假设蛋仔框架已有。先验证即时显隐，再增加可关闭的动画。不要照搬相机、模糊或 1280×720 缩放，避免与 EUI 自适应约束重复。
2. `FCPlayerObjectClass:OnReady()` 已广播给全部组件。优先在玩家构造期间、父构造完成后挂载业务类。不要再手动调用一次 OnReady。若支持延迟挂载，单独验证就绪补发和销毁顺序。
3. `FXObject.lua` 已有 TrackConnection 和统一清理，WatchDataChanged 已自动登记。旧 View 自建的 `_connections` 会覆盖框架字段，迁移时移除重复管理。列表条目和单次打开的临时订阅按实际生命周期单独释放，不能等玩家退出才清理。

## 4. UIEditor 制作与预览

- 新页面模板直接生成继承 CUIView 的页面类。页面负责节点路径、静态皮肤映射、状态渲染、列表复用和动作参数。公共类不包含具体页面名称、等级门槛或奖励规则。
- [蛋仔预览宿主](../../Editor/native/eggy.lua)目前把 root 传给交互源码，再把 root 和返回的 View 传给模拟接入。新协议提供最小的组件基类、类注册和根节点适配，在每次预览会话隔离注册表。禁止开放任意游戏模块加载、文件访问或网络权限。
- 编辑器中的交互脚本对应正式页面类。模拟接入只提供样例配置、状态和动作响应。导出不得携带模拟接入、测试按钮、伪造发奖或示例支付逻辑。
- 动态文本设置有意义的静态初值，运行时由业务快照覆盖。保留故意隐藏或留空的元素。图片按显式字段映射同步原生字段与 Attribute，初始化不能用空值覆盖已导出的原图。关闭图标已包含叉号时，不再叠加文字。
- 同步更新[制作规范](../../ProjectTypes/Eggy/Docs/ui-authoring.md)、[展示契约](../../ProjectTypes/Eggy/Docs/presentation-contract.md)、[脚本示例](../../ProjectTypes/Eggy/Docs/script-contract-example.md)和[运行 API](../../ProjectTypes/Eggy/Docs/runtime-api.md)。修改随包源文件，并验证既有工程更新后能读到新规则。

## 5. 单页、批量与恢复

1. **能力协商**。参考 [Roblox 组包逻辑](../../Editor/src/shared/robloxImport.ts)。建议新增独立的 View 协议版本，明确公共类源码、摘要、页面源码、类名和目标画布。现有 skinAttributes、nativeSkin、overwrite 都不能证明支持新基类。新页面连接旧 Kit 时，在上传或地图写入前提示升级。
2. **预检**。UIEditor 主进程与 Kit 分别校验版本、脚本语法、父类、返回类、路径和摘要。现有 Kit 对独立表和返回值的检查需要按协议分支扩展。按地图 ID 唯一匹配脚本目录。脚本只作为数据传输，不拼进编辑器执行命令。
3. **批量去重**。单页与批量走同一协议。每批只传一份公共类；公共类未变化不写，页面未变化不写。只改某页文案或皮肤不得导致所有脚本重写。若页面依赖不同版本的公共类，预检时阻止不兼容的组合。
4. **共享升级**。替换 CUIView 前检查未选页面和已接入业务依赖。兼容更新允许单页触发；破坏性变更需显式迁移所有受影响页面。没有完整依赖证据时不得静默覆盖。
5. **提交与恢复**。记录每个文件的旧摘要、目标摘要、写入意图和读回结果。先完成整批脚本预检和暂存，再按依赖顺序替换。单文件原子替换不能保证整批原子性。失败后按实际摘要判断已完成、未执行或外部冲突，保留可恢复状态，不覆盖第三方修改。
6. **兼容旧任务**。原任务始终按冻结的脚本和协议版本恢复。恢复旧快照后明确提示当前设计尚未交付。脚本落盘、画布确认、地图保存重开、游戏试玩分开记录。脚本更新失败不能提前进入旧图回收。

涉及入口包括 [UIEditor 共享协议](../../Editor/src/shared/eggyExport.ts)、[主进程校验](../../Editor/electron/eggy-export.ts) 和相邻 StudioGameToolkit 的 `backend/app/eggy_ui.py`、`eggy_eui.py`、`eggy_overwrite.py`。当前地图节点写入与皮肤回执逻辑应继续复用。

## 6. 重生业务接入示例

业务组件由游戏侧单独实现和注册。先加载 `client.UI.Generated.CRebirthView`，再定义继承它的 `CRebirthIntegrationCompClass`。在 Egg_Z1 当前的 `client/Player/CPlayerObjectClass.lua` 中按现有组件方式加载业务类并挂载。具体入口变更需单独授权。

| 页面请求 | 游戏侧责任 |
|---|---|
| 初始显示与刷新 | 准备 offerId、level、target、strength、nextStrength、money、nextMoney、cost、canSkip 等完整数据。真实字段映射由业务确认 |
| CloseRebirth | 按游戏窗口规则关闭，释放本次打开产生的临时资源 |
| RequestRebirth | 发送重生请求，等待服务端校验资格和结算结果，再刷新状态 |
| RequestSkip | 仅携带 offerId 等必要标识，由服务端核价、校验和幂等处理 |
| 请求中或失败 | 防止重复点击，提供错误反馈，按最新业务状态恢复按钮 |

示例的 317 / 325、60 钻石等只用于静态展示或模拟。真实数据未就绪时禁止提交操作，不能从控件文字反推价格、资格或奖励。

## 7. 实施顺序与验收

| 次序 | 交付 | 通过条件 |
|---|---|---|
| 1 | 确认蛋仔框架适配与公共接口 | 明确 owner、画布根查找、初始显隐、事件连接和销毁责任。两个页面能同时注册且互不串用 |
| 2 | 新版模板、预览宿主和旧版兼容 | 新旧页面均能打开、保存、重开和预览。首次刷新一次，重复开关不重复响应，移除后无残留 |
| 3 | UIEditor 与 Kit 导出协议 | 单页首次写入公共类和页面类，批量公共类只写一次；原样重复导出零脚本写入；外部改动、旧 Kit、混合版本和中断恢复有回归测试 |
| 4 | 迁移 RebirthUI 并独立接入游戏 | 保留节点 ID、皮肤键、动作名和状态字段。正式入口导出，保存重开后实测初始化、刷新、禁用、点击及销毁 |
| 5 | 迁移 CollectionUI 并固化规范 | 两页共用公共类；列表复用、滚动、克隆、重复打开和事件清理通过。再次导出不覆盖任一业务类 |

迁移前先识别旧脚本是否自定义了构造、连接管理、显示或销毁逻辑。独立表不能靠替换父类字符串完成迁移。旧版继续可读可用，迁移按页面显式执行，保留原源码和回退路径。禁止在普通保存时静默批量改写旧工程。

验证复用 UIEditor 的 `npm run test:skins`、Kit 的 `tests/eggy_connector` 和对应构建流程，补充公共类、导出协议与生命周期专项用例。正式验收从「导出到蛋仔 → 导出 UI 和脚本」和「批量导出 → 开始导出」执行，记录任务 ID、脚本摘要、写入次数与 SE 试玩结果。模拟测试不能代替正式按钮或游戏侧验收。

## 8. 实施前仍需确认

- 以 Egg_Z1 为首个适配目标。其他蛋仔工程是否提供同一套 FX 与玩家组件框架？缺依赖时明确阻止新版导出，不能默认注入整套游戏框架。
- 真实 SE 中正式画布根的获取路径、可用时机和重生后的失效行为，需要按当前 SDK 与试玩结果确定。
- 是否在本轮同时开发游戏业务类和玩家注册入口？公共基类和导出功能本身不包含该授权。
