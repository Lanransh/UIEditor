# MCP 自动化

## 脚本入口

工具目录公开 `uie.execute`、`uie.docs.read`、`uie.docs.search`。完整参数见[统一脚本设计](../implementation/MCP改造设计.md)，可执行示例见[脚本 API 技能](../../ai-docs/skills/ui-script-api/SKILL.md)。首次执行可传 `{"source":"return editor.state()"}`。冷启动时第一条实际调用必须为 `editor.project.open(path)`。Lua 自动化、Luau 制作片段与平台运行脚本各自隔离。`editor.project.capabilities()` 区分外层句柄与蛋仔预览节点方法。蛋仔制作诊断覆盖根资源表和旧节点绑定，提示外描边裁剪和渐变露白风险。输入失败保留运行脚本的原始错误，避免会话结束通知抢先到达时丢失错误行号。

工作台底栏显示 AI 操作和当前视图，展开可查看主界面尺寸及后台对象。后台默认只读，项目模板用 `library="templates"` 打开，只读运行和重载始终使用模板库。重新连接需复用客户端身份。界面图片在根节点按英文 Key 统一登记，普通图片和程序贴图跨类型重名拒绝，同类可以更新。用 `node:setImage(nil,field)` 解绑，`ui:removeImage(key)` 删除未被静态引用的登记，原始素材保留。`editor.skins.list()` 通过 `errors` 报告异常文件，其他皮肤仍可用。保存时仍校验实际引用，扫描不完整时禁止删除。

## 兼容调用与内部实现

以下旧名称用于说明存量客户端和桥接协议。新脚本直接调用 editor 命名空间和 UI 方法，宿主管理会话及版本。

制作前先用 `uie.styles.list({})` 查询当前工程的样式名称、节点名和类型，未打开界面也能查询。已有关闭按钮必须复用，除非用户明确要求重做。`uie.styles.insert` 接收 name 和 parentId，返回新节点 id，插入可撤销。`uie.styles.save` 接收 name 和已有节点 id，只新增样式，重名拒绝。两项写操作要求当前 sessionId 和 revision，停止运行后执行。保存样式不保存界面，不携带脚本，引用的皮肤草稿须先随界面保存。

`ui-editor` stdio MCP 服务通过 Electron 本机桥接操作当前编辑会话。工具目录静态声明，App 未启动时也可以发现；docs.read/search 由 stdio 服务直接提供，其他调用读取 Runtime/ui-editor-automation.json，连接随机回环端口并使用随机令牌。除显式 project.open 可启动 App 并打开工程外，其他工具不启动 App；Hub 不隐式激活工程。桥接和渲染 IPC 都校验来源或令牌，同一 stdio 服务的非 docs 请求串行执行。主进程分别排队处理 Play 和前台请求，避免后台脚本等待阻塞其他客户端的前台操作。前台文档切换和会话卸载使旧编辑请求失效。

工程策略声明制作语言、版本、API、节点属性、父子规则和运行能力。Roblox 使用 Luau 0.694。Mini 的制作命令沿用 Luau，运行预览使用 Lua 5.4 和 Click 事件，详见[平台运行时](ui-runtime.md)。主进程的 CodeAdapter 提供执行器，通用 executeCode 检查语言后路由；其他语言需要自己的适配器，不自动翻译或降级。MCP 工具和通用查询不包含 Roblox 节点规则。当前文档格式仍为 version 3。

## 随包指南与文档定位

每次读取或搜索通过本机桥接查询活动平台，建立本次 Markdown 快照。共享层直接读取完整的 ai-docs 目录，不按平台过滤，以后迁入的 Markdown 文档和技能会自动可读可搜；活动平台只叠加各自的 AGENTS.PROJECT.md 与 Docs。切换工程或重连后重新读取，不跨请求缓存。编辑器未运行或停在 Hub 时叠加默认 Roblox 平台规则，ai-docs 仍完整可用。
共享目录或当前平台缺少必要资料时明确报错；平台自己的 Docs 仍禁止跨平台查找。拒绝根目录链接，跳过子链接和非 Markdown 文件，不执行包内脚本。

AGENTS.PROJECT.md 返回当前平台规范，并附上对应的 Docs/Roblox.md 或 Docs/Eggy.md；附加指南中的相对链接按 Docs/ 路径重写。两份指南也可在各自平台按原路径读取。所有平台都可读取 ai-docs/AGENTS.md 通用规则及 ai-docs/skills/ 中的 Roblox 公共技能与跨工程迁移技能，技能摘要随 AGENTS.PROJECT.md 返回，不因活动工程过滤。蛋仔按任务读取自带的制作、脚本和文案资料，Mini 使用自己的平台规范；不把 Roblox 技能安装到蛋仔或 Mini 工作区。
切换工程后应重新读取入口。工程根目录的通用 AGENTS.md 是共享入口的安装副本，styles/ 中的项目资产不属于随包 MCP 文档。

`uie.docs.read({files:["AGENTS.PROJECT.md"]})` 显式读取入口；只接受必填非空字符串数组 files，
不接受旧 file 参数。单文件和多文件统一返回 `{documents:[{file,content,skills?}]}`。
完整结果只放在 `structuredContent`；文本块按请求顺序每行返回 `读取了 <文件路径> 文件`，
保留重复项，不显示数量、版本或其他提示，也不重复正文。
每个 documents 对象保留完整 Markdown；仅 AGENTS.PROJECT.md 对象额外带自动发现的 skills 摘要
（name、description、file）。按输入顺序返回，重复路径保留；任一文件无效则整次报错，不部分成功。
不接受空值、绝对路径、路径穿越、未登记文件或额外参数，也不自动展开链接。
技能入口位于 `skills/<name>/SKILL.md`；服务解析 YAML frontmatter，校验
name 与目录一致、名称及描述长度、重复键/身份，非法技能及其参考子树不发布并记录服务端诊断，
不影响其他合法技能。无需手写技能目录，也不会自动注册为客户端原生 skill。
链接按所在文档目录解析；调用始终使用包根相对路径，例如 `skills/ui-authoring/references/roblox/editor-api.md`。
文本验收脚本作为技能 Markdown 参考内的完整 Luau 代码块提供，文档服务不执行。

`uie.docs.search` 搜索正文，只返回 `{files,truncated}`：

- pattern 必填，非空且最多 512 字符；mode 默认 literal，区分大小写。
  显式 regex 使用 ECMAScript Unicode 正则，不接收标志；支持字符类、转义、分组、选择、
  量词和行首尾锚点；分组只支持普通括号和 `(?:...)`，不支持环视、命名组、反向引用及内联标志，
  不承诺 rg 兼容。
  按行匹配，不能跨行；编译和匹配在固定程序的 100ms VM 执行预算内完成，
  每次搜索在独立异步 worker 内执行，避免 VM 阻塞 stdio 或文档读取；
  查询和正文只作为数据传入。超时返回 DOCS_SEARCH_LIMIT，非法/不支持语法返回 DOCS_INVALID_REGEX。
- path 可限定包内已登记 Markdown 或目录（可带末尾 `/`），目录按组件边界匹配，
  不能借此搜索用户工程、未登记文件或绕过路径校验。
- maxResults 默认 10、范围 1–20，按去重文件计数，按路径稳定排序。
  JSON 最多 2,000 字符；超限减少文件数，不截断路径或 JSON。
  不附正文、行号、命中次数或总数，不分页。确认无遗漏才返回 truncated=false；
  truncated=true 时缩小范围，不自动读取所有结果。

stdio 仅让 docs.read/search 绕过原串行队列：读取可越过未完成搜索和慢 App 操作，
多个搜索也可重叠；其他请求维持原顺序，不放开有副作用的业务并发。响应使用请求 ID 匹配，
不承诺按输入顺序返回。输入 EOF 后等待全部已接收请求完成，单次错误不阻断后续请求。

服务 instructions、docs 工具说明、业务工具短提示及Roblox 工作区入口共同引导按需加载：
本会话首次使用 UIEditor MCP 时显式读取入口，再读任务所需技能。
同平台已有必要说明时复用，切换工程或工具更新后重读入口与任务依赖。
已知路径直接 read，不知道位置才 search。文档读取不切换工程、改变授权或执行任务。
工程根目录的通用 AGENTS.md、styles/ 和项目自有资料仍使用受授权的文件读取。

验证入口为 `npm run test:docs`：涵盖参数、路径/链接边界、YAML 发现、参考链接、
一致快照、搜索语法/超时/输出预算，以及无 App 的真实 stdio 和重定位资源目录。

## 工具与查询

get_capabilities 省略参数或 detail="full" 保持完整能力返回；detail="summary" 返回 API、运行限制与 nodeTypes，省略节点属性和父子规则。需要节点详细约束时传 className（如 Frame），返回该类型完整属性与允许的子类型；未知类型报错。摘要中的 nodeDetails 指引补查，不能把未加载的规则当成不支持。

nodes.get/find 可传 compact=true，JSON 节点摘要仅保留 id/name/className，省略重复 path/parentId；get 仍保留属性、图片引用、children 和截断信息，find 保留分页。文本树不受 compact 影响。省略或传 false 保持原返回。

固定工具包含 docs.read/search、editor.get_state/get_capabilities、nodes.get/find、code.execute、play.execute、scripts.get/set、document.list/new/open/save/delete/export、runtime.control/click/hover/scroll/drag/batch、debug.get_diagnostics/screenshot、assets.search/get/configure/import/copy、skins.list/preview 和 project.list/open，均带 uie 前缀。不提供选中节点、MCP undo/redo 或制作代码内部的历史 API。尚未新建或打开界面时，get_state 返回 nodeCount=0，full 详情的 document 为 null；状态同时返回 projectId、projectName 和当前 documentId（无文档时为 null），当前文件 library、库内 relativePath 和 mode（edit/unsaved），以及绝对路径 workspacePath、agentWorkspacePath、gameDesignPath 和 gameDesignExists；文档编辑、保存、运行及当前画布截图要求先新建或打开界面。图片查询、配置、本地导入和 ui.assets.apply 见 [图片资产](image-assets.md)。

scripts.get 读取交互代码 source、接入代码 integration，可用 kind 指定其中一份，省略时读取两份。scripts.set 要求 sessionId/revision，可传 source、integration 或同时传两者，未传字段保持原值。源码长度及结构校验沿用文档边界；语法错误允许保存并在运行时反馈。运行中禁止修改源码。code.execute 内的 ui.scripts.get/set 仍可将源码与节点修改组合提交。

节点 ID 是所属文档内的操作身份；名称路径只辅助显示。get 可省略 id 从根读取，JSON 格式提供属性、父 ID、子节点摘要及可选深度（默认 0，最多 64）；format=tree 返回名称、类型、ID 的 Unicode 文本树，默认展开 3 层，深度从根的 0 层计算。两种格式使用 maxNodes 限制返回节点数，默认 200、最多 2000；JSON 在截断父节点返回 truncated/omittedChildren，文本树返回 truncated/truncationReasons 并在树中标明未展开内容。find 使用名称 exact/contains、类型和父范围的交集，默认递归，按节点树顺序分页，默认 50 条、最多 200 条。默认读取设计文档；运行副本需显式 view=runtime，并返回运行会话和帧序号。

## 启动与切换工作区

`uie.project.open` 接收 `{path,minimized?}`，path 必须是已有 `UIEditorWorkspace` 的绝对路径，沿用 App 的真实路径解析与 project.json 校验，不接受父目录、不创建工程。先校验目标，再操作现有会话。

App 启动时在发现文件旁原子更新 `ui-editor-automation.json.launch.json`，记录本机可执行文件、开发版入口和可选隔离运行目录；退出后保留。已有 MCP 配置升级后需先运行新版 App 一次生成此文件。服务不依赖 AI 的工作目录，不执行工程里的 Run.bat，也不接受调用方指定可执行文件。发现文件缺失或端口拒绝连接时只发起一次启动，清除继承的 Electron Node 模式、旧工作区和开发 URL；等待桥接后显式打开工程。其他连接错误不触发重启。启动失败、单实例持锁但桥接不可用或就绪超时均报错，不强杀进程；MCP 拉起的第二实例请求不恢复已有窗口。

脚本入口 `editor.project.open(path)` 冷启动和复用时均默认显示或恢复窗口，传 `{minimized=true}` 可最小化。AI 默认用前台 `editor.ui` 分阶段制作和预览目标，用只读后台对象查看来源。底层兼容调用 `uie.project.open` 仍默认最小化。测试专用 BACKGROUND 模式优先保持完全隐藏，不伪称已最小化。成功返回当前编辑会话状态、workspacePath、agentWorkspacePath、reused 和实际 minimized，等待新工程渲染会话建立后才成功返回。

同一真实路径的工作区重复打开复用当前会话，不重载文档、不清空修改或历史。不同工作区只在当前会话无未保存界面/图片属性、无运行会话且不忙碌时切换；复用进程，卸载旧工程会话，而非退出整个 App。主进程与渲染器都检查安全状态。不能安全切换时明确报错，包含当前工作区路径与“需要人工介入，请保存并关闭当前 UI 编辑器后重试”；不自动保存、不丢弃、不提供 force/discard 参数，不弹等待人工确认的对话框。目标损坏或切换前准备失败保留旧画布。

`uie.editor.get_state` 在工程内继续返回绝对 workspacePath；Hub 返回 state=hub、workspacePath=null、projectId=null，full 文档为 null。App 未运行时仍报错，不以 get_state 隐式启动。

## 工程与保存文件的只读目标

project.list 从当前工程和最近工程记录重新读取 project.json，返回工程 UUID、名称、path、mode、是否当前工程，以及不可用记录和重复 UUID 问题，不扫描磁盘、不切换工程。显式 projectId 只解析已登记且 UUID 唯一的工程；未登记工程需先在 App 或通过 project.open 打开。省略 projectId 使用当前打开工程，不自动选择最近工程。工程移动后重新打开即可更新位置；同一 UUID 对应多个位置时只传 ID 报冲突。document.list 和 assets.search/get 可同时传 projectPath，assets.copy 用 sourceProjectPath，均须与登记的 ID 和 path 精确匹配。

document.list 接收 projectId?、projectPath?、library?、offset?、limit?，默认读取当前工程 project 库；templates 是当前/指定工程模板库，permanent 是全局永久UI库且不接受 projectId。返回 interfaces 的 documentId、名称、库内相对路径、问题，以及 total/nextOffset，默认 50 条、最多 200 条；不返回文档内容、图片或脚本。界面 ID 沿用保存定义中的 UUID，不增加路径身份或修改已有文件。损坏文件或旧格式中的非 UUID 界面 ID 单独标明问题，不自动修改文件；同一库内多个文件 UUID 相同时标明问题并拒绝按 ID 读取。跨库、跨工程的相同界面 ID 由目标范围区分。

nodes.get/find、scripts.get 和 debug.screenshot 共用可选 target：`{projectId?,library?,documentId}`。省略 target 读取当前画布（包括未保存修改）；传 target 读取磁盘保存版本，library 默认 project，省略 projectId 使用当前工程。永久库全局读取，不要求打开工程，也不接受 projectId。文件目标不接受 view=runtime；读取不激活工程、不打开文档、不改变会话、dirty 或历史。空白画布或 Hub 中仍可读取有明确来源的保存文件。返回规范化 target，保存文件结果不提供可用于编辑的 sessionId/revision。

目标文件在主进程按 UUID 查找、校验，不接受任意文件路径；库根禁止符号链接，遍历跳过链接。图片引用使用来源工程与永久图片库解析；永久UI只使用永久图片及文件内快照。assets.search/get 增加 projectId?，省略使用当前工程，library=permanent 是全局；不通过查询改变资产配置。

保存文件截图使用独立隐藏、不可聚焦窗口，复用 DocumentPreview 渲染器，等待图片、字体和绘制完成。输出固定 1280×720 画面（规范化 Windows DPI）、来源 target 和 view=saved-design；不执行文档脚本、不影响前台画布。未传 target 的截图保持现有视口与缩放行为。写入工具及 runtime.control/click、debug.get_diagnostics、get_capabilities 继续绑定当前会话，不接受跨工程目标。

当前画布和已保存目标的 `uie.debug.screenshot({imageFormat})`，以及 Play 的 `obj:screenshot(label, format)` 默认使用 auto。对同一帧比较质量 80 的 JPEG 和 PNG，只传较小者，等大保留 PNG。可指定 jpg、jpeg 或 png。按 MCP 图片块的 mimeType 解码，元数据 bytes 是编码后的文件字节数。精确像素检查指定 png。截图压缩不改变坐标、源贴图、皮肤烘焙和导出。

## Play 跨工程后台实例

每个实例以文件的设计画布为准，窗口、渲染、指针边界和截图共用 state() 返回的 width 和 height。

`uie.play.execute({source})` 在 App 已启动时执行一段受限 Lua 5.4。AI 用 `uie.docs.read({files:["skills/ui-cross-platform-migration/SKILL.md"]})` 读取[迁移流程](../../ai-docs/skills/ui-cross-platform-migration/SKILL.md)。调用方法见 [Play 参考](../../ai-docs/skills/ui-cross-platform-migration/references/play.md)。详细设计见 [UI Play 方案](../implementation/UIPlay跨工程多实例脚本API方案.md)。

每个 stdio 服务进程有独立的实例命名空间。操作脚本执行完即释放，具名对象可跨调用取回。每个对象使用来源平台的运行管理器、已保存文档和资源快照，以独立隐藏窗口处理预览、交互和截图。创建和重新加载不激活工程，不生成图片 meta。前台编辑、撤销和运行会话保持独立。脚本正常结束不释放实例，显式 destroy、stdio 正常 EOF 或 App 退出时释放。异常强杀服务后新进程不能接管旧实例。

操作步骤按调用顺序生效，失败保留已完成的截图及交互。返回首个文本块和 structuredContent 给出结果、错误与截图元数据，后续图片块按调用顺序排列。签名、输入能力、资源上限和示例以随包 Skill 为准。用 `npm run test:play` 验证独立临时工程、三平台运行、跨调用状态、真实截图像素、客户端隔离及清理。

## 稳定鼠标接口

运行输入要求当前 sessionId/revision。uie.runtime.click 保持按 ID 直接激活的语义，不能证明按钮在屏幕上可点击。蛋仔 SE 的触摸和列表规则见[输入对照](eggy-ui.md#输入对照)。下表说明 Roblox 行为。

| 工具 | 参数（省略会话字段） | 行为 |
| --- | --- | --- |
| uie.runtime.hover | `{id}`，id 可为 null | 悬停节点或移出；重复悬停同一节点不重复进入 |
| uie.runtime.scroll | `{id,to:{x?,y?}}` 或 `{id,delta:{x?,y?}}` | 目标必须是 ScrollingFrame；二选一，逻辑内容像素；缺省轴保留；返回实际 position 和 range |
| uie.runtime.drag | `{id,from?,targetId?,to?,canvasTo?,steps?,holdMs?,phase?}` | 局部归一化坐标 0–1，steps 默认 8、范围 1–32；holdMs 为首次移动前的模拟按住毫秒数，默认 0，移动端列表长按拖动可用 350；不激活按钮 |

蛋仔 EUI 拖动必须提供 from 和 to，不支持 targetId、canvasTo 或 phase。Roblox 完整拖动从 id 的 from 出发，终点选 targetId 的 to、原节点的 to 或逻辑画布像素 canvasTo（含 x、y，不能与 targetId 或 to 并用）。局部点默认中心。分段时固定源 id，依次用 phase=down（可带 from）、move（指定终点，可带 holdMs）、up（默认当前位置，可指定终点），也可 cancel。分段调用间可查询、断言、截图，不传 steps。分段返回 point。拖动调用的 elapsedMs 为输入处理毫秒数，updates 为运行帧更新次数，均不代表渲染帧率。

scroll 的 delta 分发滚轮事件并执行默认滚动，to 定位滚动且只产生属性变化通知，不伪造滚轮。MouseMoved 与 InputChanged 描述拖动路径；普通节点的位移由脚本决定。隐藏或禁用目标返回 dispatched=false 和 reason，不绕过状态；非法类型/参数报错。所有步骤串行等待运行帧更新，返回运行身份、帧序号和 interaction（hoveredId/pressedId）。不提供键盘、焦点或文本输入工具。

runtime.batch 接收同名鼠标步骤，支持 dispatched/reason 预期；assert 除属性和 disabled 外支持 hovered/pressed。运行视图的 nodes.get/find 及 get_diagnostics 返回 interaction，后者沿用日志游标返回 input 日志及脚本输出。AI 应先查询本次运行副本的节点 ID，批量输入并断言 CanvasPosition、样式和按钮状态，再截取关键状态；重置后重新查询动态节点 ID。Roblox 按 ID 操作不做屏幕坐标命中或遮挡检查，截图和真实鼠标验证保持独立。

## 代码事务与历史

制作执行在独立 Luau VM 中操作草稿，通过当前节点注册表提供创建和属性转换。值类型构造与现有运行宿主共享；不开放文件、网络、require 或 Electron。每次代码最多 256 KiB、5000 次编辑操作、200 条制作日志，沿用 64 MiB VM、250 ms 执行预算、2 秒主进程看门狗及 8 MiB 消息限制。

图片节点通过 ui.assets.apply 引用图片库，或设置 Roblox Image 资源 ID。节点不支持 previewImage，create 拒绝旧选项，不提供 ui.nodes.setPreviewImage。图片数据只保存在图片库，制作 VM 不读取文件或联网；失败仍整笔回滚。

源码执行成功后严格校验完整文档，再校验当前 sessionId/revision，最后提交一条现有文档命令。节点、属性、层级和两份源码的一次组合修改可以在 App 内整体撤销，scripts.set 的一次修改同样进入文档历史。App redo 恢复已验证快照，不重跑代码。失败、超时、冲突、dry-run 和无变化不影响历史；新编辑清空 redo。手动与 MCP 编辑共用历史，保存不清空历史，新建或打开另一界面重置历史。revision 同时覆盖手动编辑、MCP 提交及 App 内 undo/redo；MCP 不提供历史操作和历史摘要。

## 运行与文件

前台操作使用编辑器 sessionId 和最新 revision。reset 直接重启运行副本，后续可以点击。编辑会话、修订号、操作中图片变化和重复启动分别返回带错误码的提示。lastError 记录最近一次失败，下一次成功的前台请求清除它，读取诊断本身不清除。code.execute 的 wouldChange 描述模拟差异，applied 只表示已经修改编辑状态，不表示保存。

蛋仔和 Mini 可用 uie.skins.list 按 query、offset、limit 查询皮肤和当前草稿的图片名称及 ID，区别于 styles.list 的已保存样式。

工作区 AI 入口位于 UIEditorWorkspace 根目录，agentWorkspacePath 与 workspacePath 相同。界面保存为同目录 `.json`、`.view.luau`、`.example.luau`，脚本允许文件工具直接修改；Run/Save 前读取并合并磁盘更新，同一部分双侧修改冲突时拒绝覆盖。MCP 的 scripts.get/set 继续支持内存脚本编辑及撤销；外部文件编辑不属于撤销事务。Roblox 导出格式保持不变。


`uie.runtime.batch` 将已知验证步骤合并为一次 MCP 往返，要求当前 sessionId/revision。
steps 为 1–32 个顺序执行的 `run / reset / stop / click / hover / scroll / drag / assert`，不接受任意
代码、设计修改、文件操作或嵌套批次。click 使用稳定节点 id，可断言 dispatched
和 reason（null、disabled、hidden）；assert 使用稳定节点 id，精确比较指定
properties 的 JSON 值及可选 disabled 状态，只读取运行副本。所有步骤在执行前
完整校验，每步前及异步运行操作后检查编辑会话和 revision。

返回 success、逐步 results（零基 index、结果及失败原因）、skipped、当前会话状态
和有界运行/控制台 diagnostics。第一个运行错误、断言失败或会话冲突即停止后续
步骤，不回滚已执行动作，也不隐式 stop；失败后仍运行时先截图取证，再显式停止
后修复。每批执行前检查 8 秒预算，超过预算不再开始下一步，需拆成较小批次；
原有单步运行超时和桥接超时仍生效。批量操作不修改设计文档、dirty 或历史。

runtime.batch 可传 compact=true：成功步骤移除重复的编辑会话及工程元数据，成功断言只回传所检查的字段；顶层仍提供 sessionId/revision 和最终状态。运行身份、帧序号、动作参数及日志保留；失败步骤保持完整结果和错误。diagnostics 只移除重复元数据，保留日志、错误、游标和截断标记。步骤日志与诊断日志可能重叠，本轮不按文本去重，以免误删重复动作证据。省略或传 false 保持完整返回。

AI 优先一次取得关键节点 ID，再提交带明确预期的验证批次；普通领取、重复点击、
重置及另一领取分支可以放在同一批次。截图保留设计态、确有视觉差异的关键运行态
及保存重开后的结果，不为每次点击重复截图。需要运行态截图时让批次停在该状态，
截图后再继续另一批次。截图与保存重开保持独立，属性断言不能替代视觉检查。

只有编辑和运行状态；运行中禁止设计修改和历史操作。run/stop/reset 与用户工具栏共用运行控制，click 与用户按钮共用事件入口，不可见或禁用时返回未分发原因。运行副本与日志不保存、不进入历史。运行错误结束会话，保留日志并恢复编辑。诊断分别提供运行日志及 App 控制台游标，各最多保留 500 条并报告截断。截图切回界面页、等待绘制，捕获实际画布视口，隐藏选择装饰与提示，返回截图尺寸和缩放；它不是 Roblox 设备渲染结果。

当前画布截图在主进程转发请求前临时关闭后台节流，让隐藏或最小化窗口中的绘制等待正常完成；成功、失败或超时后还原原设置。捕获使用 stayHidden/stayAwake，不主动恢复窗口或抢焦点；保存文件的独立隐藏窗口截图同样显式使用这两个选项。`npm run test:screenshot` 使用隔离工程验证前台、隐藏、最小化的设计及运行截图、运行状态更新后的实际像素、窗口状态与文档不变，以及截图失败后的节流还原和后续调用。

document.open 接受 interfaces 内的 relativePath，或 UUID target，二者互斥；target 只允许当前工程 project/templates。模板必须显式指定 mode=edit（原件）或 copy（未保存副本）。编辑原件绑定实际文件位置并保留文档与既有节点 ID，复用 code.execute、scripts.set 和 App 历史。

document.save 无路径时保存当前绑定的项目 UI 或模板原件；带 relativePath 时，解析后与当前绑定项目文件一致则更新该文件，其余路径在 interfaces 独占新建，不覆盖。模板原件保存使用打开时的文件内容版本检查外部修改、移动或删除，发生冲突时保留画布修改并报错；成功后更新版本。路径检查越界与符号链接。切换未保存界面需先保存或显式 discardChanges；MCP 不弹系统文件对话框，不自动放弃修改。

document.delete 接收 sessionId、revision、UUID target 和可选 discardChanges。仅删除当前工程的
project/templates 或全局 permanent 库 UI；不接受跨工程删除。模板原件删除须由用户提出或同意。
删除 JSON 及同名两份 Luau 脚本并保留其他文件，不弹对话框，不支持文档撤销。
要求停止预览；删除当前打开文件时，未保存修改须先保存或明确 discardChanges=true，成功后清空编辑区。
删除其他文件保留当前修改；没有打开 UI 时也能删除已保存资产。成功后更新会话标识，后续修改需重读状态。

Roblox 工程的 `uie.document.export` 无参数，要求编辑态，直接导出当前编辑器中的最新设计（包括未保存修改）；通过与工具栏相同的 Toolkit 发现与提交接口，导出当前设计快照和交互脚本；不要求保存、不修改 dirty 或历史、不使用运行副本、不弹导出对话框。图片缺少 Roblox ID 时报告节点路径并拒绝提交，不自动上传；连接必须是唯一可用工程，不接受目标覆盖或跨工程文档来源。会话与 revision 由内部捕获，发现连接后再次校验，避免提交已失效的快照，不要求调用方先读取状态。返回 target 与 task，awaiting_studio 仅表示等待回执，不代表 Studio 已导入或保存；完整流程见 [Roblox 一次性导入](roblox-import.md)。导出等待 Toolkit 提交的超时预算单独放宽，其他 MCP 工具不变。

蛋仔工程的 `uie.document.export` 默认只预检当前设计。传 `documentIds` 时按顺序读取当前工程已保存的 UI，无需切页。两种入口都复用窗口的皮肤烘焙、View 校验和 Kit 批次协议。任一页被阻止时 MCP 不提交其余页面。只有最近一次可提交的预检在原编辑会话和修订号下有效，提交前复核目标地图和连接。补传数量与旧 ID 见 `repairSummary` 和 `task.plan.repairs`。调用方用 `taskId` 和 `mapId` 明确选择 `apply`、`progress`、`resume` 或保存重开后的 `verify-save`。提交令牌只消费一次，断线先查原任务。详见[蛋仔制作 API](../../ProjectTypes/Eggy/Docs/editor-api.md)。

随包指南要求只有用户提出或同意时才能修改模板原件；普通制作仅参考模板或使用副本。该授权是 AI 工作规则，不新增确认弹窗或授权令牌。规范文件 styles/Game-DESIGN.md 由 AI 根据 get_state 返回的绝对路径使用文件工具读写；路径不会授予文件系统权限，不提供项目 Markdown 写接口。修改规范不自动修改模板，修改模板不自动更新已有项目 UI、其他工作区或全局画风库。

## Hub、工作区与打包

Hub 右上角“设置”提供 Codex 与 Cursor MCP 配置，不提供 AI 工作区打开按钮。配置管理 CODEX_HOME/config.toml（未设置时为用户 .codex/config.toml）中的 ui-editor command/args/enabled，保留其他配置并验证 TOML。启动路径包含显式发现文件地址，不依赖 Codex 工作目录；写入前检查配置是否变化，再原子替换。Cursor 提供独立启用/禁用开关及启动路径修复，固定读写用户主目录 `~/.cursor/mcp.json`，不写工程目录。启用时添加或更新 `mcpServers.ui-editor` 的 Node 启动命令与绝对路径参数，禁用时移除该服务；保留其他服务及顶层字段。JSON 或配置结构无效时拒绝写入；同样检查外部修改并原子替换。Cursor 开关表示全局文件中是否注册该服务，不读取客户端内部的连接或工具开关状态。

开发构建输出 Editor/mcp-dist/server.mjs，打包到 resources/mcp-dist，由 Node 在 ASAR 外启动。主进程与 MCP 共用仓库的 ai-docs、ProjectTypes，或打包版的 resources/ai-docs、resources/ProjectTypes；MCP 对所有平台公开完整的 ai-docs，工作区的 .agents/skills 由同步逻辑从同一源的 skills/ 安装，目前只装到 Roblox 工程。原生宿主位于 resources/native-bin。Hub 检查服务文件与 Node。资料分发与同步流程见 [模板风格与项目 AI 工作区](template-styles.md)。

## 验证

`npm run test:docs` 验证 files-only 批量读取、白名单与快照、正则限制、入口附加指南的相对链接、ai-docs 共享内容对所有平台公开、两套 AGENTS 入口的创建及 Roblox 技能同步，
并通过真实 stdio 与可控 worker/桥接 gate 验证 docs 并发、业务串行、EOF 排空和错误恢复；
测试不依赖耗时阈值判断并发。`npm run test:project-opening` 构建并验证真实 stdio 冷启动、默认/可选最小化、同工程复用、未保存/运行保护、工程切换与保存重开；只有窗口状态专项验证使用隔离的真实窗口，其余检查保持后台隐藏。`npm run build:runtime` 构建原生宿主与编辑入口；`npm run build` 包含 MCP bundle。`tests/automation-reader.test.ts` 检查 UUID 来源、默认工程、全局库、文件重命名、重复身份、图片来源、树截断与校验；`tests/automation.test.ts` 检查真实 Luau、事务、查询、文件、配置及桥接；`npm run test:mcp` 使用真实 stdio 与隔离 Electron 工程检查制作、历史、运行、点击、日志、截图及保存重开；导出使用隔离 Toolkit IPC 替身验证无参数导出最新未保存快照、空白/运行态、缺失图片、唯一连接、提交错误、慢提交回执与文档/历史不变，不向真实 Studio 投递；并验证空白/脏画布下读取模板和跨工程查询不改变会话、独立截图的像素/尺寸及窗口清理。`npx tsx tests/template-editing-smoke.ts` 验证模板卡片直接打开、人工与 MCP 混合编辑及撤销重做、原件保存重开、外部冲突、副本隔离和风格文件重开保留。先 package 后执行 `npm run test:mcp:packaged` 验证打包路径。所有 App 测试不能替代 Studio 或设备验收。

需要保留正在运行的打包应用时，可用 UI_EDITOR_PACKAGE_OUTPUT 指定隔离打包目录，再以 UI_EDITOR_PACKAGED_EXECUTABLE 指定该 exe 执行打包 MCP 测试，不需要终止现有用户会话。

MCP 冒烟测试默认设置 `UI_EDITOR_BACKGROUND=1`：窗口从启动起保持隐藏，不显示任务栏入口、不获取焦点，也不因第二实例请求恢复窗口；后台渲染不节流，仍执行真实界面操作与画布截图。测试检查窗口始终未显示、未获取焦点。普通启动不设置此变量，保持原有可见窗口行为；后台启动仍需使用隔离的 `UI_EDITOR_USER_DATA`，避免连接到用户的前台实例。

其他 Electron 自动化验证（UI、运行时、图片、模板、工作区启动、显示、导入和打包冒烟）也显式启用此后台模式。打包验证使用隔离运行数据；打包 EXE 必须包含最新后台启动逻辑，不能用旧 EXE 验证后台行为。

## 脚本画面对照

`uie.execute` 内的 `editor.compare(src,dst[,options])` 复用当前客户端的前后台截图链路。两端状态需一致，前台按完整画板截取，后台按画布分辨率截取。先取 PNG，再由后台预览按归一化 region 等比并排渲染为一张 PNG，计入原截图数量及总大小限制。两张输入帧不发给 MCP。整屏每侧最多 640×360，局部每侧最多 640×480。脚本普通截图默认最多 768×432，第三参数 full 保留截图尺寸。移植验收必须逐页查看同状态合图。合图用于视觉检查，不计算相似度或判定交互通过。详见 `ai-docs/skills/ui-script-api/references/runtime.md`。
