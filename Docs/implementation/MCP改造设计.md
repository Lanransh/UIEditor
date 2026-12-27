# MCP 改造设计 · 统一脚本 API

本文规定 MCP 改造的目标接口和行为，示例适用于改造后的版本。现有行为见 [MCP 自动化](../design/mcp-automation.md) 和 [UI Play](UIPlay跨工程多实例脚本API方案.md)。改造目标是让 AI 用一段脚本完成查询、编辑、交互和截图，用户在主画布看到同一份结果。

## 对象与职责

```text
editor  全局入口
├─ ui                 唯一的前台 UI 实例
├─ state()            查询工作台状态
├─ createUI/getUI     创建或找回具名后台 UI
├─ project            工程与平台能力
├─ documents          存档目录
└─ assets / templates / styles / skins   各类资源

UI（前后台共用）
├─ 当前工程、存档绑定、设计稿、历史、运行副本、日志
└─ state()            查询该实例的界面状态
```

**前台和后台都是同一种 UI 对象。** 全局 `editor` 持有主实例并管理后台实例。前台复用工作台已有的编辑会话，后台各自维护独立会话。两者使用相同的 API，写入和销毁权限由实例角色及打开模式决定。

判断任一界面是否运行，统一检查 `ui:state().mode == "running"`。例如后台预览运行时，`ref:state().mode` 可以是 `running`，同时 `editor.ui:state().mode` 仍为 `editing`。活动页、选中节点和 AI 操作属于工作台，由 `editor.state()` 单独提供。

- App 启动即有 `editor.ui`，名称保留为 `main`。Hub 时没有绑定。用户手动切换界面后，同一对象立即反映新会话。运行、撤销、选中状态和手工操作共用工作台已有入口。
- 后台对象有独立的画布、资源上下文、历史和运行时。打开来源工程不切换前台，不抢焦点。默认只读，可运行、交互、截图。显式创建可写对象才支持编辑和保存。
- App 持有后台实例，脚本结束或 MCP 断线不释放。重连须恢复原客户端身份才可取回，不能凭名称接管其他客户端对象。App 退出释放全部实例，遵循未保存保护。只持久化对象状态，每次脚本局部变量重新创建。
- 工作台显示工程、存档名、修改标记、设计分辨率、当前节点数、运行状态和最近 AI 操作。操作提示由实际调用产生，区分执行中、成功、失败。后台列表展示对象名、工程、存档和状态。点击波纹、拖动轨迹和选择框均不进入截图。

### 调用路径

```text
MCP → 受限自动化脚本 → App 实例管理器 → 指定 UI 会话
                                      ├─ 设计草稿 → 平台校验 → 编辑历史
                                      ├─ 运行副本 → 输入、日志、截图
                                      └─ 存档服务 → JSON 和配套脚本
```

执行器复用 Play 的 Lua 5.4 作为自动化语言。平台节点注册表、属性转换和文档校验沿用现有实现。UI 自身脚本仍按[平台运行时](../design/ui-runtime.md)执行。原 Luau 制作脚本需迁移，不能直接当作 Lua 5.4 执行。自动化 VM 限制执行时间、内存、输出和实例数，不开放任意文件、网络、require 或 Electron。

## 存档怎样绑定到 UI

**UI 是工作中的会话，存档是持久化文件。** 同一个 UI 可以先后打开多个存档，任一时刻至多绑定一个。存档可以在没有任何 UI 打开的情况下改名或删除。对象名 `ref`、存档名「在线奖励」、节点名 `ClaimButton` 分属不同范围。

| 操作 | 内存与绑定变化 | 磁盘变化 |
|---|---|---|
| 创建后台对象 | 空会话，无绑定 | 无 |
| `ui:new("奖励")` | 新草稿，有名字，无绑定 | 无 |
| 草稿首次 `ui:save()` | 成功后绑定新存档，返回存档引用 | 在所属项目库独占新建 |
| `ui:open(target)` | 校验通过后替换内容，绑定目标并重建历史 | 只读入 |
| 已绑定时 `ui:save()` | 保留绑定和历史，更新文件版本 | 写回原件 |
| `ui:saveAs("奖励二")` | 改绑新 ID，原件仍可打开 | 新建副本，禁止覆盖 |
| `editor.documents.rename(ref, "福利")` | 保持 ID，更新关联会话名称、路径和版本 | 同步改名 JSON 及配套脚本 |
| `ui:reload()` | 从同一绑定重读，清空旧历史 | 无 |
| `ui:close()` | 清空会话，保留 UI 对象 | 无 |
| `ui:destroy()` | 释放后台对象，主对象拒绝 | 无 |
| `editor.documents.delete(ref)` | 成功后解除相关绑定，保留空对象 | 删除存档及配套脚本，不能撤销 |

建议单设 `editor.documents`，只放跨存档的目录操作。**新建草稿用 new，创建文件用首次 save**，无需再设一个含义重叠的 create。改名只提供目录入口，避免 `ui:rename` 究竟改对象名还是文件名的歧义。草稿可直接用 saveAs 指定首次落盘的名称。

存档引用 `DocRef` 包含 `projectId、library、documentId`，永久库省略 projectId。名称和相对路径用于查找和展示，身份按库与 UUID 确定。工程 UUID 重复时须补充已核验的 projectPath。UI 内部另存实际文件位置、打开版本和会话版本，脚本不必传 sessionId/revision。

- 切换、重载、关闭、销毁前检查运行状态和未保存内容。运行中先 stop，有修改时默认先 save。只有明确要放弃修改时才调用 close({discardChanges = true})，再打开其他存档。失败保留原会话。重开同一绑定复用当前内容，强制重读使用 reload，不能静默丢弃修改。
- 同一存档允许多个只读快照，最多一个写入者。保存前检查磁盘变化，沿用现有外部脚本合并规则，冲突保留内存修改。后台副本不会自动获取前台未保存内容。
- 改名和删除仅允许当前工程的存档或全局永久库，检查所有绑定者。存在运行中、忙碌、未保存或版本冲突的会话时拒绝。重名、越界、文件组操作失败时不得提交新绑定，已移动文件应恢复，恢复失败需列出受影响路径。模板原件删除须有用户授权。
- 新建、另存和插入模板副本分配独立文档身份。编辑模板原件须显式声明。删除存档与文档内的节点撤销分开处理。

```lua
local ui = editor.ui
ui:new("在线奖励")
local original = ui:save()
editor.documents.rename(original, "在线福利")
local copy = ui:saveAs("在线福利_试验")
ui:close()
ui:open(original)
return {current = ui:document(), copy = copy}
```

## API 阅读约定

下表省略全局前缀时，以小节标出的对象为准。点号调用命名空间函数，冒号调用实例方法。`?` 表示可省略，空括号表示无参数。名称、ID、路径和源码均为字符串。无特别说明的命令成功返回 true，失败抛出带操作名和原因的错误。对象句柄只在脚本内使用，返回给客户端时选取普通数据。

- `Project` 为工程 UUID 或 UIEditorWorkspace 绝对路径。目录查询默认当前工程，实例方法默认该对象所属工程。跨工程读取显式传 project。路径按工作区边界校验。
- `Target` 可为项目库唯一存档名、DocRef 或 `{project?, library?, name}`。library 取 project（默认）、templates、permanent。永久库不传工程。匹配不唯一时返回候选引用，不取第一项。
- `Page` 为 `{offset?, limit?}`，从 0 开始，默认 50 条，范围 1–200。标有分页的选项表直接合入这两个字段，返回 `{items,total,nextOffset}`。
- `NodeRef` 是当前视图内的节点句柄或唯一节点名。已知 ID 用 `ui:get(id)` 取句柄。`Point` 为 `{x,y}`，以设计画布左上角为原点，向右、向下为正，单位为设计像素。

## MCP 入口

| 工具与参数 | 作用和结果 |
|---|---|
| `uie.execute({source})` | source 为非空自动化脚本。返回 result、logs、screenshots，失败附 error、失败步骤及已完成的副作用。图片按索引作为独立内容块返回 |
| `uie.docs.read({files})` | files 为非空包内路径数组，按输入顺序返回 documents |
| `uie.docs.search({pattern,mode?,path?,maxResults?})` | 按表达式搜索，mode 默认 literal，可选 regex。path 限定包内范围，数量默认 10，范围 1–20。返回 files 和 truncated |

文档工具继续支持离线查询。保留原 project.open 冷启动能力时，需由 MCP 端在 App 未运行时仅引导显式打开工程的调用，不能因普通查询隐式启动或执行任意工程脚本。 冷启动验收必须通过真实 stdio 客户端覆盖“App 未启动 → 显式打开工程 → 后续脚本可操作”。不能通过匹配 source 文本中的函数名判断是否启动，注释、字符串和未执行的条件分支都可能包含它。

## 编辑器与工程

| 调用 | 参数、作用与返回 |
|---|---|
| `editor.ui` | 只读属性，返回前台 UI 实例 |
| `editor.createUI(name, options?)` | 非空唯一对象名，保留 main。options 为 `{writable?,project?}`，默认只读。返回空 UI，重复名称报错 |
| `editor.getUI(name)` | 按名称取得自己的后台对象，缺失返回 nil |
| `editor.listUIs()` | 返回主对象及本客户端后台对象的状态摘要数组 |
| `editor.help(topic?)` | 不传列目录，传类型或方法名如 UI.open，返回签名、约束和示例 |
| `editor.state()` | 返回 Hub 或工作台状态、当前工程、活动页、选中节点 ID、忙碌标记、当前及最近 AI 操作和后台实例数 |
| `editor.diagnostics(options?)` | 补充工作台诊断。options.consoleCursor 为可选的上次控制台游标，返回 App 控制台记录、下一游标和截断标记。各 UI 的运行日志仍通过 ui:logs 查询 |
| `editor.project.current()` | 返回前台工程 ID、路径、名称、平台，Hub 返回 nil |
| `editor.project.list()` | 返回当前及最近工程、不可用记录和重复 ID 问题 |
| `editor.project.open(path, options?)` | 按绝对路径打开已有工作区。同工程复用。options.minimized 默认 false，显示或恢复窗口，传 true 可最小化。返回工程信息和实际窗口状态。切换前检查未保存内容和运行状态 |
| `editor.project.capabilities(options?)` | `{project?,className?,detail?}`，detail 默认 summary，可选 full。返回平台支持的节点、属性、父子约束和运行能力 |
| `editor.documents.list(options?)` | `{project?,library?,offset?,limit?}`，分页返回存档引用、名称、路径和异常信息，不加载画布 |
| `editor.documents.rename(ref, newName)` | DocRef 和非空新名称，返回改名后的存档信息 |
| `editor.documents.delete(ref)` | 只接收精确 DocRef，删除文件组，拒绝仅凭名称删除 |

## UI 通用接口

### 状态、存档和源码

| 调用 | 参数、作用与返回 |
|---|---|
| `ui:state()` | 返回对象名、工程、平台、writable、存档引用或 nil、名称、dirty、revision、mode（empty/editing/running）、当前视图 nodeCount、width、height |
| `ui:resolution()` | 返回当前设计分辨率 `{width,height}`，正整数像素，未打开界面时返回 nil |
| `ui:document()` | 返回绑定的 DocRef，草稿或空对象返回 nil |
| `ui:new(name)` | 在所属工程创建指定名称的空白草稿，使用该工程新建界面的画布设置 |
| `ui:open(target, options?)` | 按 Target 打开，返回 state。options.mode 可选 edit 原件、copy 未绑定副本或 read 只读快照。一般按对象写权限默认 edit 或 read，模板须明确模式。前台跨工程先显式 project.open |
| `ui:fromTemplate(target, name?)` | 在模板库按名称或引用创建未绑定副本，可传草稿名，默认沿用模板名。等价于按 copy 打开模板 |
| `ui:reload()` | 重读已绑定存档，返回 state。草稿无来源时拒绝 |
| `ui:save()` | 新建或更新当前存档，返回 DocRef。运行副本不写入 |
| `ui:saveAs(name)` | 按新名称保存到所属工程项目库并改绑，返回新 DocRef |
| `ui:close(options?)` | 解除绑定并清空内容。options.discardChanges 默认 false，显式 true 只丢弃本会话未保存的修改，不删除存档，不绕过运行中或会话已切换检查 |
| `ui:destroy()` | 仅后台可用，释放窗口、运行时和对象名 |
| `ui:undo()` / `ui:redo()` | 各回退或恢复一条设计历史，返回是否发生变化 |
| `ui:edit(label, fn, options?)` | label 为历史说明，fn 为无参同步编辑函数。options.dryRun 默认 false，设为 true 仅校验。返回 changed、operationCount、revision |
| `ui:getScript(kind)` | kind 为 source 或 integration，返回对应交互或接入源码文本 |
| `ui:setScript(kind, source)` | 同上选择脚本，source 为完整源码，进入设计历史 |
| `ui:export(options?)` | 默认以当前设计为目标，蛋仔默认仅预检。返回平台导出结果、诊断及任务 ID（如有）。平台参数见下文 |

导出沿用[现有平台导出协议](../design/mcp-automation.md)。蛋仔分步导出 options.operation 取 plan（规划）、apply（执行）、progress（查询）、resume（续传）、verify-save（检查保存）。documentIds 为存档 UUID 数组，canvasIds 为文档 UUID 到目标画布 ID 的映射，taskId 标识既有任务，mapId 标识目标地图。各阶段按平台规则校验必需字段和授权，不把预览当作发布。

### 分辨率和截图

分辨率随**当前对象打开的界面**变化。已打开时读取该文档设计画布，新建时取所属工程设置。禁止拿前台工程、桌面窗口、DPI 或上一次截图尺寸替代。切换、重载后重新读取。空对象的 state.width 和 height 也为空。运行态与设计态使用同一套输入坐标。

例如来源为 1920×1080，目标为 1280×720，来源点 (960,540) 对应目标 (640,360)。仅在两份布局按比例对应时使用下列换算。宽高比或锚点不同优先按节点定位。

```lua
local ref = editor.getUI("ref")
local a = assert(ref:resolution())
local b = assert(editor.ui:resolution())
return {
    source = a, target = b,
    point = {x = 960 * b.width / a.width, y = 540 * b.height / a.height}
}
```

### 节点查询与编辑

查询默认作用于当前视图，运行中读取运行副本。查找无匹配返回 nil，单节点查询重名报错。树和属性返回普通快照，节点句柄绑定 UI、会话、视图及节点 ID。换档、重置运行副本或删除节点后，旧句柄失效并明确报错。 已知 ID 时先用 ui:get 取句柄，不能将节点 ID 作为名称传给 click。

| 调用 | 参数、作用与返回 |
|---|---|
| `ui:root()` | 取得根节点句柄 |
| `ui:get(id)` | 按稳定节点 ID 查找节点 |
| `ui:find(name)` / `node:find(name)` | 按名称精确递归查找全树或指定节点的后代，返回单个句柄 |
| `ui:findAll(filter?)` | 返回句柄数组。可传 name、className、parentId，条件取交集。match 默认 exact，可选 contains。recursive 默认 true |
| `ui:tree(options?)` / `node:tree(options?)` | 返回全树或子树快照。depth 为展开层数，0 仅根，maxNodes 为正整数上限。省略按宿主预算展开，截断时标明未展开位置 |
| `ui:create(className, init?)` / `node:create(className, init?)` | 在根或指定父节点下创建，返回新句柄。className 为平台类型，init.name 为可选名称，其余键为平台属性 |
| `node:id()` / `node:name()` | 分别返回稳定 ID、当前名称 |
| `node:rect()` | 读取布局后的画布矩形 `{x,y,width,height}`，使用与 Point 相同的设计像素坐标。没有可用布局时返回 nil。矩形不代表节点可见或未被遮挡 |
| `node:parent()` | 返回父节点，根返回 nil |
| `node:children()` / `node:descendants()` | 按树序返回直接子节点或全部后代句柄数组 |
| `node:get(key)` / `node:properties()` | 按属性名取值或获取完整属性表，布局保留 Scale/Offset |
| `node:set(key, value)` / `node:set(patch)` | 写一个属性或按键值表批量更新，只修改指定字段，值须符合平台类型 |
| `node:rename(name)` | 修改节点名称，保持节点 ID |
| `node:clone()` | 同父级复制子树，分配新 ID，返回副本根 |
| `node:moveTo(parent)` | 移到同一界面的目标父节点句柄下，检查循环及平台父子约束 |
| `node:delete()` | 删除节点及后代，禁止删除固定根 |
| `node:insertStyle(name)` | 按所属工程样式名插入带新 ID 的子树，返回新根，不附带脚本 |

### 根节点统一绑定图片资源

**所有供页面使用的普通图片和程序贴图只在 UI 根节点登记。** 制作脚本通过 UI 方法读写这份绑定。控件可以移动、复制、删除或运行时创建，导入器始终只在页面根节点处理图片扩展属性，无需按子节点路径匹配游戏控件。每个 UI 独立维护自己的键。

**图片来源和显示方式相互独立。** 普通图片来自图片库，程序贴图由静态 Roblox UI 节点树生成。两种来源都能静态绑定，也都能在运行时动态切换。制作时用两个接口完成登记与显示。

| 接口 | 调用对象 | 作用 |
|---|---|---|
| `ui:setImage(key, source, size?)` | UI | 用资源路径、资产 ID、制作函数或已有皮肤引用登记图片 |
| `node:setImage(key, field?)` | 支持图片显示的控件 | 用已登记的键设置默认图片，设计态实时显示，导出时写入控件 |

| 标识 | 作用 | 示例 |
|---|---|---|
| key | UI 内稳定且唯一的图片键，预览和游戏脚本共用 | `ClaimButtonNormal` |
| assetId | 编辑器图片库的原图 ID | 金币图标的资产 ID |
| skinId、imageId、尺寸 | 工程皮肤、其中一张输出及其烘焙尺寸 | 领取按钮皮肤的正常图，300×80 |
| 平台图片 ID | 导出时按目标平台和项目解析出的可用资源 ID 或地址 | 写入根节点`ClaimButtonNormal`属性的值 |

**AI 制作规范。** 新建普通图片和程序贴图的资源键（key）统一使用英文，推荐 PascalCase，如 `CoinIcon`、`ClaimButtonNormal`、`ClaimButtonClaimed`。以英文字母开头，仅使用 ASCII 英文字母、数字和下划线，不使用中文、空格或标点。制作、设计预览、导出与游戏取图必须保持拼写和大小写一致。界面文案和资源显示名可使用中文。

已有中文键不自动改名。迁移时先检查英文键是否重名，再同步修改根节点绑定、预览引用和脚本中的所有取图位置。

**同一 UI 的普通图片和程序贴图共用一个 Key 空间。** 一个 Key 只允许一个登记项。同类重设更新已有项，跨类型重名立即报错，回调不执行，原登记、预览与历史保持不变。不同 UI 可独立使用相同 Key。更换图片、修改皮肤或切换平台时保留 key。平台 ID 和本地预览引用都不能覆盖源存档中的编辑器 ID。皮肤图层内部用到的纹理仍属于皮肤源定义，页面只登记最终要取用的输出图。

**路径仅用于定位。** 字符串符合资产 ID 格式时按 ID 查询，含图片扩展名的相对路径按库内路径查询。路径不能越出图片库，不能传任意磁盘绝对路径、网址或脚本源码。库外素材先用 `editor.assets.import` 导入。按路径登记成功后保存稳定的 assetId，素材移动或改名后只要 ID 不变，控件仍通过原 key 显示。路径不存在、匹配不唯一或来源无效时保留原绑定。Roblox UI 制作代码以函数传入。

| 调用 | 参数、作用与返回 |
|---|---|
| `ui:setImage(key, path)` | path 为当前 UI 所属工程图片库内含扩展名的相对路径，如 `Icons/Coin.png`。按完整路径解析唯一资产，返回含 key、kind、assetId 的绑定快照 |
| `ui:setImage(key, assetId)` | 已知项目库或永久库的资产 ID 时可直接传入，返回与按路径登记相同的快照 |
| `ui:setImage(key, build, size?)` | build 为同步制作函数，接收临时画布 canvas，返回一个可绘制的 Roblox UI 节点。整棵子树生成一张图。size 为 `{width,height}`，各为 1–4096 的整数像素，省略时要求返回节点具有明确的正整数固定像素宽高。成功返回含 key、skinId、imageId、尺寸的绑定快照 |
| `ui:setImage(key, source, size?)` | 同一方法的复用形式。已有皮肤时传 `{skinId,imageId}`，无需重建。尺寸默认采用皮肤设计尺寸，不同烘焙尺寸分别登记 |
| `ui:editImage(key, callback)` | 局部修改已登记的程序贴图。同步调用 callback(root)，传入当前输出图的可编辑根节点，无需返回节点。保留 key 和尺寸，返回是否有变化。键不存在或指向普通图片时报错 |
| `ui:getImage(key)` | 返回单条绑定快照，含 key、kind（image 或 skin）和对应来源参数，未登记返回 nil |
| `ui:getImages()` | 返回根节点的全部绑定快照数组，包括只供动态脚本使用的键，无需运行或遍历控件 |
| `ui:removeImage(key)` | 移除指定键，保留工程资产和皮肤。仍有控件静态引用时拒绝并报告位置。动态脚本依赖需另行检查 |

绑定操作进入设计历史，随 UI 存档保存。复制样式或跨工程迁移时检查相关资源键和来源，遇到同键不同来源时报告冲突，不静默覆盖。多个控件共用一键时，替换会同时影响它们。要单独换图，先登记新键，再调整该控件的静态引用或动态取图代码。

### 删除图片 Key

`ui:removeImage(key)` 对两种来源都适用。成功返回 true，未登记返回 false。删除只影响当前 UI 的登记，保留图片库文件、皮肤源和其他 UI。若仍有任何静态引用，返回节点名称、ID 和字段并拒绝删除。先检查 source、integration 和数据中的动态取图，尤其是拼接的键名。

```lua
local ui = editor.ui
ui:edit("移除奖励图标", function()
    ui:find("CoinIcon"):setImage(nil, "Image")
    ui:removeImage("CoinIcon")
end)
return ui:getImages()
```

如需保留显示，先以新 Key 登记图片，再把控件改绑到新 Key。可将改绑和删除放在同一个 edit 里，任何遗漏的静态引用都会使本次编辑回滚。确认效果后调用 `ui:save()`。

### 一个回调生成一张图片

只在制作时执行 build。编辑器管理皮肤和输出 ID，将返回节点及其后代保存为可编辑的皮肤源树，UI 根节点保存对应引用。回调本身不写进存档，打开、预览、导出和游戏运行都不重跑制作代码。保存重开后仍可按原 key 调用 editImage 修改图层。

- `canvas:create(className, init?)` 在独立的 Roblox 静态画布中创建候选根节点。init 支持 name 和 Roblox 属性，返回节点句柄。使用 `node:create(className, init?)` 追加子节点。目标工程即使是蛋仔或 Mini，也按皮肤支持的 Roblox 类型和属性校验。
- 皮肤树中的 ImageLabel 在创建时使用 `init.imageAssetId` 指定本地纹理，例如 `panel:create("ImageLabel", {imageAssetId = textureId})`。该字段写入图层的 imageAssetId，不写入 properties.Image，也不要求给纹理单独登记页面 key。烘焙前按[皮肤校验规则](../../Editor/src/editor/skinBake.ts)检查图片存在且可预览。
- 可返回 Frame、CanvasGroup、TextLabel 或 ImageLabel 等可绘制节点。圆角、描边、渐变和布局组件附在树中，不能独立作为输出根。指定 size 后以该画布解析相对尺寸。输出始终是一张静态图片。
- 拒绝空返回、多根返回、外部节点、不可绘制根、非法尺寸和未解析的素材。回调仅能构造临时树，校验成功后将皮肤草稿和绑定一起提交。失败保留旧绑定，不留下半成品。

### 静态绑定与实时预览

`node:setImage(key, field?)` 仅在当前平台支持显示图片的页面控件上提供。普通节点、页面根节点和皮肤内部图层不提供这个方法。用 `editor.project.capabilities({className = ...})` 查询目标类型支持的图片字段、默认字段和来源限制。判断依据是平台声明的显示能力，不能仅凭类名推断。

| 平台 | 支持的控件 | 字段规则 |
|---|---|---|
| Roblox | ImageLabel、ImageButton | 默认 Image。普通 Frame、TextLabel 无此方法 |
| 蛋仔 | EUIImage | 默认 Image |
| 蛋仔 | EUIButton | 默认 NormalImage，也可显式指定 PressImage、DisableImage |
| Mini | 平台声明支持底图的控件 | 使用默认底图位置。现有 Frame、ImageLabel、ImageButton、TextButton 的皮肤底图能力按[Mini 导出规则](../design/mini-export.md)映射，不套用蛋仔字段 |

- key 为本 UI 已登记的英文键。控件只保存字段到键的引用，无需区分图片库 ID 和皮肤 ID。field 省略时使用平台默认字段。传 `nil` 清除指定字段的静态引用，保留根节点登记。
- 同一控件的每个字段只有一个默认图片。键未登记、字段不支持或来源与平台能力不兼容时，报告节点路径、字段和键，保留原设置。禁止给不支持图片的节点临时添加图片属性。
- 绑定成功后立即刷新设计画布。普通图片读取本地素材，程序贴图按绑定尺寸在本地渲染。同类型更新已有键、修改皮肤图层或撤销重做后，自动刷新受影响的控件，无需运行、保存、上传或导出。异步渲染只显示最新版本，截图等待该版本绘制完成。资源缺失时明确提示，不能把旧图当作最新结果。
- 运行首帧使用同一默认图片，脚本可以覆盖运行副本中的图片值。停止后恢复设计画面。静态显示无需初始化脚本。

#### 制作示例

以下示例假设已打开蛋仔界面，包含 EUIImage 类型的 CoinIcon 和 EUIButton 类型的 ClaimButton，项目图片库已收录 `Icons/Coin.png`。

```lua
local ui = editor.ui
ui:setImage("CoinIcon", "Icons/Coin.png")
local function buttonArt(color)
    return function(canvas)
        local panel = canvas:create("Frame", {
            Size = UDim2.fromScale(1, 1),
            BackgroundColor3 = Color3.fromHex(color)
        })
        panel:create("UICorner", {CornerRadius = UDim.new(0, 12)})
        panel:create("UIStroke", {name = "描边", Thickness = 2})
        return panel
    end
end
local size = {width = 300, height = 80}
ui:setImage("ClaimButtonNormal", buttonArt("#52D638"), size)
ui:setImage("ClaimButtonClaimed", buttonArt("#909090"), size)
ui:find("CoinIcon"):setImage("CoinIcon")
ui:find("ClaimButton"):setImage("ClaimButtonNormal", "NormalImage")
ui:screenshot("未运行的设计图")
return ui:getImages()
```

金币图标来自图片库，领取按钮背景来自程序贴图。两者都通过 setImage 显示。只需固定图片时，制作到此结束。若把 CoinIcon 键重新登记为程序贴图，控件仍引用同一个键，无需重新绑定。

#### 动态切换与混合使用

动态图片可以只在根节点登记，运行时按数据选键。需要默认图时先做静态绑定，再在状态变化时覆盖。以下蛋仔 View 片段只处理按钮，金币图标无需写代码。控件复用时按最新状态重新赋值，避免保留上个条目的图片。

```lua
local key = claimed and "ClaimButtonClaimed" or "ClaimButtonNormal"
self.ClaimButton.NormalImage = assert(self.Root:GetAttribute(key))
```

#### 导出、导入与再次更新

1. 本地运行时，根节点通过 key 提供本地图片引用。游戏中同一键对应平台图片 ID 或地址，页面脚本共用同一套取图逻辑。
2. 导出时，按根节点登记清单逐项解析目标平台的资源。原图查对应平台 ID，皮肤按指定输出和尺寸生成成图，内容变化后重新核对映射。相同成图可复用平台资源。缺少有效 ID 时沿用平台既有上传和授权规则，无法解析则报告对应 key 并阻止交付。
3. 仅在页面根节点写入并读回核对图片扩展属性。生成控件时，将静态引用解析为平台图片 ID，写入控件的原生图片字段或平台底图位置。多个控件可共用一个键。返回包含键、来源、目标平台和最终 ID 的映射清单。
4. 重新导入时，用最新映射刷新受管字段，清除已解除的受管静态引用，保护无关业务字段。导出副本使用平台值，编辑器源存档继续保存 key。删除仍被静态字段引用的键时，返回节点路径和字段，避免悬空引用。 与业务属性冲突时拒绝覆盖。交付副本不包含编辑器皮肤树或本地路径。
5. 若键缺失、没有可用的平台 ID 或目标控件不支持持久化该字段，预检列出节点路径、字段、键和原因。不能把仅在编辑器里能显示的预览图当作导入成功，也不自动生成运行脚本兜底。

**兼容边界。** 现有[蛋仔制作接口](../../ProjectTypes/Eggy/Docs/editor-api.md)按控件写属性，[Mini 导出](../design/mini-export.md)按宿主生成底图。迁移旧存档时要处理跨控件重名键、原烘焙尺寸和脚本中旧的属性读取位置。旧脚本从控件读取的地方需一次性改为从页面根读取，不可直接丢弃旧绑定。各平台须先验证根节点属性的写入、读回和运行时访问，未支持时明确报告。

### 编辑事务和会话冲突

连续设计修改先写草稿，后续查询可见。脚本成功结束或进入保存、运行、截图等外部操作前校验并提交一条历史。显式 edit 划定独立事务，禁止嵌套或在回调内执行外部操作。校验失败、执行异常、超时或用户抢先修改时，当前事务整体回滚。无变化或 dryRun 不写历史。已完成的保存和点击不会随之后的脚本错误回滚。

同一次 execute 首次访问某个 UI 时记录会话身份，跨等待、渲染和交互后继续写入前再次核对。脚本自己成功切换存档时更新记录。若用户在等待期间切换了前台，后续操作应停止，即使新页面存在同名节点。跨调用继续编辑时，可用 `ui:document()` 和 `ui:state().revision` 核对上次返回的目标与版本。

### 查询当前 UI 引用的贴图

用 `ui:getImages()` 查询所有登记项。需要按类型查看或诊断缺失时，`ui:resources(options?)` 返回 `{view, images, skins, issues}`。options.view 默认 design，按根节点登记项区分原图和程序贴图，保留 key 和来源 ID，issues 报告未解析的键及原因。皮肤内部的纹理可通过 `editor.skins.get(skinId)` 追溯。

传 runtime 要求正在运行，返回当前运行控件可读取的图片值和位置。仅在能确定来源时附上对应键。登记项可能仅供其他逻辑分支使用，当前未显示不代表可以删除。

### 截图、运行、交互与诊断

**`ui:screenshot()` 无需先运行。** 前台和后台都按调用时的状态截图，不改变运行状态。返回的 view 区分设计图和运行图。

| `ui:state().mode` | 截图行为 |
|---|---|
| editing | view 为 design。打开或新建后即可截取基础节点按设计属性绘制的画面，包含未保存的设计修改。不会执行初始化脚本或创建运行副本 |
| running | view 为 runtime。截取脚本初始化或后续交互后的当前画面，不重置模拟数据 |
| empty | 没有界面可截，返回明确错误 |

调用 `stop()` 后再次截图得到设计画面。`reset()` 仍处于运行态，得到的是重新初始化后的运行画面。

| 调用 | 参数、作用与返回 |
|---|---|
| `ui:run()` | 从设计快照启动运行副本，返回运行状态 |
| `ui:stop()` | 停止运行并回到设计视图，保留日志 |
| `ui:reset()` | 运行中重建模拟数据和运行副本，不读盘、不改设计 |
| `ui:wait(seconds)` | 等待非负秒数，允许小数，期间继续处理渲染和交互 |
| `ui:waitFor(target, timeout?)` | 等待 NodeRef 对应节点出现，返回句柄。timeout 为正秒数，省略使用本次执行剩余预算 |
| `ui:click(target)` | 按 NodeRef 或 Point 点击，节点直接激活，只有坐标点击验证遮挡 |
| `ui:hover(target)` | 按 NodeRef 或 Point 移入，传 nil 移出 |
| `ui:down(point)` / `ui:move(point)` / `ui:up(point?)` | 按 Point 按下、移动、释放，up 省略终点时在最后位置释放。单一指针状态跨调用保留，停止或重置时清除 |
| `ui:drag(options)` | from、to 可为 Point 或 NodeRef，节点取可用布局矩形中心。holdMs 为移动前按住的非负毫秒数，默认 0，duration 为可选非负秒数，steps 为可选插值步数 1–32，省略使用平台默认手势 |
| `ui:scroll(target, delta)` | 在 NodeRef 处滚动。delta 为垂直像素增量或 {dx,dy}，正值向右、向下 |
| `ui:logs(cursor?)` / `ui:errors(cursor?)` | 获取日志或仅错误，传上次返回的游标增量读取，默认从最早保留记录开始，返回记录、下一游标和截断标记 |
| `ui:screenshot(label?, format?)` | label 为截图说明。format 默认 auto，可选 png、jpg、jpeg。等待资源和绘制完成，返回索引、标签、视图、实际图片宽高及缩放，图片随 MCP 返回 |

输入只作用于运行副本，返回是否分发、命中节点和未分发原因。坐标越界、目标禁用、遮挡或平台不支持均明确反馈。主界面截取实际画布视口，后台按各自设计画布绘制。截图像素尺寸不能直接用作点击坐标。运行只操作模拟数据，不触发真实发奖。 旧 Play 的 wait 使用毫秒，新接口使用秒，迁移时 `ref:wait(500)` 应改为 `ref:wait(0.5)`。

## 资源 API

资源按工程解析，读操作可以指定来源工程。写操作以当前工程为目标，跨工程复制返回目标库的新引用。预览按截图方式返回图片和索引。图片库和项目样式库写入独立于 UI 撤销历史，皮肤草稿随所属 UI 编辑和保存。

| 调用 | 参数、作用与返回 |
|---|---|
| `editor.assets.folders(options?)` | `{project?,library?,folder?}`，library 为 project（默认）或 permanent。folder 为库内相对目录，默认根。返回子目录列表 |
| `editor.assets.list(options?)` | 同上加分页参数，返回目录内图片 ID、名称、路径与平台映射摘要 |
| `editor.assets.search(query, options?)` | query 为搜索文本，范围和分页同 list，递归查找匹配图片 |
| `editor.assets.get(id, options?)` | 按图片 ID 及可选 project、library 获取元数据、标签、平台 ID 和预览可用性 |
| `editor.assets.preview(id, options?)` | 定位同 get，返回实际图片预览 |
| `editor.assets.import(path, options?)` | path 为本机图片文件路径，options.library 指定目标库，默认项目库。返回导入的图片信息 |
| `editor.assets.configure(id, patch)` | 按 ID 更新当前工程图片，patch 可含 name、tags、robloxId 字符串，省略字段保持原值。返回更新后的元数据 |
| `editor.assets.copy(id, options)` | id 为来源图片 ID，options.project 必填，指定来源工程。复制到当前工程并返回目标图片信息 |
| `editor.templates.list(options?)` | 按 project 和分页参数列出 templates 库的完整 UI，复用 documents.list |
| `editor.templates.get(target)` / `editor.templates.preview(target)` | 按模板名或模板引用读取已保存设计快照或返回预览图，不激活原件 |
| `editor.styles.list(options?)` | options.project 可选，返回项目样式名称、根节点名和类型 |
| `editor.styles.get(name, options?)` / `editor.styles.preview(name, options?)` | 按样式名和可选 project 返回可复用子树快照或预览图 |
| `editor.styles.save(name, node)` | 用当前工程的节点句柄保存命名子树。重名拒绝，引用的皮肤草稿需先保存。返回样式摘要 |
| `editor.skins.list(options?)` | `{project?,query?,offset?,limit?}`，按关键词分页查询程序贴图，区分草稿和已保存版本 |
| `editor.skins.get(id, options?)` | 按皮肤 ID 和可选 project 返回样式定义、设计尺寸及输出图片清单 |
| `editor.skins.preview(id, options?)` | 可传 project、imageId、width、height。默认按设计尺寸预览全部输出，指定尺寸时成对提供正整数像素。返回 PNG 预览 |

完整模板用于创建界面，项目样式用于插入可编辑子树，图片资产引用已有图片，皮肤保留生成参数。蛋仔和 Mini 在导出阶段按平台规则烘焙，不因查询或预览自动上传。详见[图片资产](../design/image-assets.md)和[皮肤与图片烘焙](../design/蛋仔界面皮肤与图片烘焙实现方案.md)。

### 修改程序贴图的源节点

蛋仔和 Mini 的皮肤保存在工程 `skins/<id>.json`。一份 `ui-skin` v1 定义包含设计尺寸和一张或多张命名图片，每张图片保存一棵独立的静态 Roblox 节点树。例如按钮的正常图和按下图可以共用皮肤 ID，各有自己的 imageId 和根节点。UI 根节点只保存绑定，皮肤图层不属于页面的 children。

编辑时修改源节点，再按需要预览 PNG。保存保留可编辑的树，导出按平台规则烘焙输出。修改源定义不会自动替换已经交付到游戏的图片。图层可使用 Frame、ImageLabel、UICorner、UIStroke、UIGradient 等[支持的静态类型](../../Editor/src/editor/skinBake.ts)，图片引用本地资产，树内不运行脚本。

#### 整体覆盖和局部修改

在可写 UI 的编辑态下，按英文 key 操作即可。运行中先调用 `ui:stop()`。现有版本的制作脚本见[蛋仔制作 API](../../ProjectTypes/Eggy/Docs/editor-api.md)。

**整体覆盖**。再次调用 `ui:setImage` 时，同类型的 Key 直接更新，无需先删除。普通图片和程序贴图必须使用不同的 Key。例如把制作示例里的绿色按钮整体换成蓝色，已有控件仍引用 ClaimButtonNormal。

```lua
local ui = editor.ui
ui:setImage("ClaimButtonNormal", function(canvas)
    local panel = canvas:create("Frame", {
        Size = UDim2.fromScale(1, 1),
        BackgroundColor3 = Color3.fromHex("#368BFF")
    })
    panel:create("UIStroke", {name = "描边", Thickness = 2})
    return panel
end, {width = 300, height = 80})
```

**局部修改**。若只改颜色或描边，直接编辑原树。回调参数是这张图的根节点，可查找、创建、修改或删除其子节点，不能移入其他树的节点。未修改的图层和属性保持原样。

```lua
local ui = editor.ui
ui:editImage("ClaimButtonNormal", function(root)
    root:set("BackgroundColor3", Color3.fromHex("#246BCE"))
    local stroke = assert(root:find("描边"))
    stroke:set("Thickness", 3)
end)
ui:screenshot("检查按钮颜色和描边")
```

#### 更新范围和历史

- 同一 UI 内引用该 key 的控件全部实时刷新，无需重新绑定。若要只修改一个控件，先给它分配独立的 key。
- 更新仅影响当前 UI 的指定 key。若其他键、样式或界面也引用同一输出，编辑器在发生实际修改时自动隔离该输出，保留其他引用的原图。不能确认独占时按共享处理。
- 连续覆盖同一键时复用该键独占的自动生成资源，不为相同内容重复创建皮肤文件。没有实际变化时不创建副本或撤销记录。旧版本只为撤销、重做或仍存在的引用保留，不自动删除用户维护的工程素材。
- 回调抛错、找不到必需图层或校验失败时，按编辑事务规则回滚，保留原绑定、节点树和预览。成功后绑定与源树一起进入设计历史，撤销和重做同步刷新画布，不重新执行回调。确认效果后用 `ui:save()` 持久化。

#### 工程级共享源操作

只有明确要修改共享源本身时才使用下列接口。先核对引用范围，扫描不完整时不能假设只影响当前界面。

| 调用 | 参数、作用与返回 |
|---|---|
| `ui:skinUses(skinId)` | 按所属工程的皮肤 ID 查询共享范围，返回 uses、complete、errors。uses 列出存档、根节点资源键和输出图 ID，当前界面以未保存设计为准。扫描不完整时不能断定没有其他引用 |
| `ui:editSkin(skinId, imageId, fn)` | 按两个 ID 定位一张输出图，调用同步函数 fn(root)。root 是该图的可绘制根节点，复用节点查找、创建、属性修改和子节点删除接口。限制在本树内，不能移入界面节点。校验失败回滚，成功保留皮肤及输出图 ID，返回是否有变化 |

## 跨项目迁移示例

前台已打开目标工程的在线奖励，后台从另一工程读取同名存档。两者都支持按节点交互。第一段交给一次 execute，第二段可以稍后独立执行。

```lua
local ref = editor.createUI("ref")
ref:open({project = "F:/GameA/UIEditorWorkspace", name = "在线奖励"})
ref:screenshot("来源设计图（未运行）")
ref:run()
ref:screenshot("来源运行初态")
return {size = ref:resolution(), tree = ref:tree({depth = 2})}
```

```lua
local ref = assert(editor.getUI("ref"))
local main = editor.ui
main:run()
local a = ref:click("ClaimButton")
local b = main:click("ClaimButton")
ref:screenshot("来源点击后")
main:screenshot("目标点击后")
local result = {
    source = {size = ref:resolution(), click = a, logs = ref:logs()},
    target = {size = main:resolution(), click = b, logs = main:logs()}
}
ref:stop()
ref:destroy()
main:stop()
return result
```

## 脚本 API 上线与技能同步

[脚本 API 技能](../../ai-docs/skills/ui-script-api/SKILL.md)与执行器一起发布。未实现的方法只留在本设计文档中。

- `ui-script-api` 作为脚本调用入口。首页给出一次可执行的查询、编辑、保存和验证流程，详细参考按工程与存档、UI 和节点、资源与皮肤、运行与截图、错误恢复分开。每个方法写明参数、默认值、返回值、可用状态、平台限制及副作用。覆盖英文资源键和回调生成图片。
- `ui-cross-platform-migration` 负责迁移流程。将旧 Play 示例换成 `editor.createUI`、`editor.getUI` 和 `editor.ui`，复用公共 API 参考。保留来源只读、目标未保存修改、分辨率差异、素材与脚本转换、失败续做和双端验收。旧节点取图迁移到根节点时检查键冲突及运行首帧。
- 同步检查 Roblox 制作、Luau 规范、本地化技能及各平台指南。区分自动化、页面脚本和接入代码，保留平台专属规则。同步清理失效工具名、毫秒等待示例和旧会话参数。
- 从三个平台的 AGENTS.PROJECT.md 验证技能发现、搜索和链接。用真实 MCP 逐段执行新技能的最小示例与跨工程复测，验证失败恢复，确认不再依赖旧入口后再下线旧工具。

## 改造验收边界

- 两个控件共用同一键，另一界面引用相同输出。重复覆盖、保存重开后局部改描边，验证两个控件同步刷新、其他界面不变、未修改图层保留。检查重复执行不堆积皮肤文件，失败不污染原图，撤销重做能恢复对应版本。

- 按库内路径登记原图并保存，验证改名后按同一资产 ID 重开仍能显示。用同一键登记制作函数应报冲突，反向也应拒绝。解除所有静态引用后可删除键，撤销恢复登记与引用。验证越界路径、无效 ID 和歧义路径不会覆盖旧值。
- 用初始化脚本会换图的页面验证设计截图和运行截图。普通图片与回调生成的图片均可离线预览。保存重开无需执行回调，返回装饰节点或抛错时原绑定不变。
- 验证普通素材和程序贴图都能通过同一个控件方法实时预览。更换来源、编辑图层及撤销后检查所有引用同一键的控件。验证不支持图片的节点不暴露该方法，非法字段或无效键不会覆盖原图。
- 不执行页面取图脚本，检查首次导入、保存重开及换图重导后静态图仍可见。移动或重建按钮后，确认只有根节点持有图片扩展属性，控件原生图片字段正确，业务属性和编辑器源 ID 不变。
- 各平台分别验证最小页面。一个静态图标和一个动态创建的按钮共用根节点资源，检查离线设计图、运行首帧、状态切换、实际导入、保存重开及再次导入。缺少映射、同名业务属性和不支持根属性读写均须明确报错。编辑器截图不能代替游戏验证。
- 用现有[工具目录](../../Editor/src/shared/automation-tools.ts)核对能力。原 code.execute、play.execute 合入 execute，runtime.batch 用脚本顺序、循环和断言表达。旧入口退出前验证平台差异、冷启动、诊断、导出授权与文档示例。
- 前台手动编辑后脚本能读取未保存节点，脚本批量创建的节点可一次撤销。脚本等待时用户切换界面，后续写入不得误落到新存档。
- 新建、首次保存、改名、另存、重开、删除逐步核对 UUID、配套脚本和磁盘内容。对重名、外部修改、只读写入以及文件组失败验证原始数据可恢复。
- 主后台使用不同分辨率，分别核对画布、输入边界和截图元数据。缩放编辑器不改变 resolution。跨调用保留后台交互，关闭后台不改变前台工程、历史或运行状态。
