# 模板风格与项目 AI 工作区

## 随包文档与风格边界

MCP 随包文档维护平台节点、脚本语言、展示与业务接入合同、MCP 制作及验证流程。
风格包维护视觉规范、模板、资源和可选专项技能；不再提供项目 AGENTS.md。
模板风格选择适用于 Roblox 和蛋仔派对 SE 工程。Mini 工程从空白工作区开始。

所有新工程，包括空白和历史模板克隆工程，都拥有工作区根目录。
Roblox 将 Editor/ai-docs 的 AGENTS.md 复制为 Docs/Roblox.md，完整 skills 目录安装到 .agents/skills/，保留参考文件的相对路径。
蛋仔只复制平台入口与 Editor/workspace-docs/Eggy.md 到工程根目录和 Docs/Eggy.md。入口提示直接调用已安装的 SE 界面、编辑器 CLI、客户端 Lua 和试玩技能。Mini 沿用原 MCP 入口。
平台指南决定制作和验证流程，styles/ 只提供外观、组件参考和视觉检查。选择画风不改变平台入口。

## 维护源与分发路径

- 公共文档维护源为 Editor/ai-docs；风格维护源为 `TemplateStyles/Roblox/<风格名>` 和 `TemplateStyles/Eggy/<风格名>`。
- MCP 统一读取构建生成的 mcp-dist/ai-docs（打包后位于 resources 下）。
  创建工程在开发时读取 Editor 下的平台资料，打包后读取 resources/mcp-dist 下的 ai-docs 或 workspace-docs。
  风格按工程类型读取 TemplateStyles/Roblox 或 TemplateStyles/Eggy（打包后位于 resources 下），不依赖旧外置 AI 工作区或风格库。
- 两种资源包随应用打包，修改维护源后需重新构建打包才能影响打包版新建工程。
- MCP 仍提供 uie.docs.read/search 供核对当前版本。
  重开仅恢复缺失或带旧管理标记的入口，保留自定义入口。
  旧 Docs/skills 副本不覆盖、不清理、不再更新；项目自有资料继续由项目维护。
- 风格只在新建时复制到 styles/，之后归项目维护，打开和重开不读取或更新 styles/。
  AGENTS.LOCAL.md 仅缺失时创建，已有内容保留。工程移动后继续使用相对引用。
- ToolRuntime/AgentWorkspace 已退役。旧 Stud 资源、来源与视觉示例保存在
  Docs/references/legacy-roblox-ui，仅作历史参考，不分发为当前项目规范。
- UI_EDITOR_USER_DATA 只重定向运行数据，不改变资源包读取位置。

风格文件夹名作为 ID 和显示名称，说明取 Game-DESIGN.md 首个非空、非标题行。
模板命名与用途由实际文件及规范表达，程序不硬编码窗口和按钮名称。

蛋仔派对 SE 的 **多彩棋格风格** 独立提供三档窗口、标题、关闭、操作按钮和进度条。模板使用 EUI 控件，内置透明 Stud 小图由 App 平铺，原生制作需选择经过核实的蛋仔资源。
蛋仔派对 SE 的 **晴空派对** 提供在线奖励、操作按钮、在线进度三份可编辑模板。
在线奖励的 Lua 脚本在 App 中演示领取与关闭，不接入真实奖励。蛋仔工程的界面文案直接使用简体中文，不引入翻译或语言表。这项约定由平台入口提供，适用于所有画风和空白工程。节点与适配见 [蛋仔 UI](eggy-ui.md)。

Roblox 画风 **多彩棋格风格** 从实际 UIEditor 模板取得，保留 7 份独立模板：
SmallWindow、MediumWindow、LargeWindow、Title、CloseButton、
OperationButtonExamples、ProgressBar。不包含用户要求删除的
TemplatePage 展示页；没有修改来源工程原件。
采用鲜明的多彩游戏配色，标题默认红色，可按主题选择红、橙、黄、绿、
蓝、青、紫或粉色，不固定红色。按钮按语义配色；付费购买、充值采用
金黄色 `#FFD633` 与橙色底部压边 `#E58A25`，普通主动作保持亮绿，
标题、按钮和进度使用白字描边；黑色窗口底板与 Stud 平铺纹理保留，
“棋格”不表示改用棋盘格贴图。模板不包含全画布展示背景。
关闭组件采用与参考工程实际界面一致的单个 `CloseSurfaceImg` 图片按钮，
使用 `rbxassetid://98802390031827`，背景透明、`ScaleType=Fit`，保留 52×52
尺寸与原位置。关闭预览随 App 内置为 `builtin:roblox:close`，独立关闭模板
及三个窗口按 Roblox ID 查找预览，不保留来源 `imageAssetId`；脚本直接连接
该按钮的 `Activated`，不再使用 `CloseBtn` 子节点。
配色与节点结构以实际模板及制作规范为依据。
用户提供截图时默认只参考布局，不沿用原语言或配色；显示文案转为英文，
颜色遵循项目规范，只有用户明确要求参考配色时才参考截图颜色。
此规则随制作包复制到新工程，已有工程的独立提示词不会自动更新。

## 制作包协议

随包文档必需非空 AGENTS.md，其发现和读取规则见 [MCP 自动化](mcp-automation.md)。
风格包必需非空 Game-DESIGN.md 和至少一份
有效 `template-references/**/*.json`（兼容 .rbxui.json）。按平台校验 roblox-ui 或 eggy-ui，混用时拒绝整包。风格根 AGENTS.md 不复制到工程。
风格可选根 Markdown、assets/、references/、examples/ 和 .agents/skills/，保留子目录。
公共包使用 AGENTS.md、Docs/ 与 .agents/skills/。
技能 SKILL.md 声明有效 name；专项技能从 Game-DESIGN.md 链接，公共技能由 MCP 自动发现。

只在风格包内部校验重复技能 name；不再将公共文档包与风格文件合并或校验跨包技能身份。
包内 Markdown 相对链接独立闭合；不允许绝对本机链接、越界或遗漏资源。
随包指南对项目可选 Game-DESIGN.md 使用存在时读取的约定，不硬链接不存在的风格文件。
HTTP 链接仅作补充资料；App 不下载。复制忽略 node_modules、Git、缓存、构建输出、日志
和临时文件；拒绝符号链接、目录联接及特殊文件。

```text
UIEditorWorkspace/
├─ project.json
├─ interfaces/XXUI/             # XXUI.json、XXUI.view.luau、XXUI.example.luau
├─ AGENTS.md                    # 按工程类型生成的平台入口
├─ Docs/                        # Roblox.md 或 Eggy.md
├─ .agents/skills/              # 仅 Roblox，含各技能的参考资料
├─ AGENTS.LOCAL.md              # 项目维护，提交
└─ styles/                     # 项目风格，新建时复制，以后不自动更新
   ├─ Game-DESIGN.md
   ├─ templates/XXUI/          # 同样使用 UI JSON 与两份 Luau 文件
   ├─ assets/、references/
   └─ skills/
```

源风格包保留原布局：template-references/、Game-DESIGN.md、.agents/skills/。
安装时分别映射到 styles/templates/、styles/Game-DESIGN.md、styles/skills/；
Markdown 相对链接随路径调整，模板转换为三文件格式，二进制资源保持原字节。项目模板读写统一使用 styles/templates/。

蛋仔模板用 official://image/ 资源地址，App 对未支持的贴图显示占位。
Roblox 图片预览来自图片库，模板 JSON 只保存 Roblox `Image` 资源 ID；不允许通过
`imageAssetId` 关联来源工程或全局图片目录，以免后续被来源图片变化覆盖。
随应用分发的模板图片应提供内置预览，按 Roblox ID 查找，不把 `previewImage` 写入节点。
模板保留界面与源码内容，资源按字节复制，提示词仅调整相对链接，不重写元数据、类名或设计属性。
源码类的适配由项目 AI 制作新界面时处理，不修改模板原件。

## 新建、校验与失败

### Hub 画风查看

Hub 的“画风库”打开独立只读查看窗口：左侧列出真实封面、名称、数量和说明，
中间按模板相对路径列出全部模板，右侧复用 `DocumentPreview` 展示所选模板。
蛋仔预览显示完整设计画布，Roblox 预览按可见顶层组件的合并范围聚焦，保留周围留白；支持适应窗口及 25%–400%
缩放，小型关闭按钮不再缩在整张空画布中。无可见组件时回退完整画布。
只读预览不选择或拖动节点、不执行脚本、不保存模板，不创建工程和历史记录。

打开及“刷新”重新发现画风并读取磁盘，保留仍存在的画风和模板选择。
模板读取仅接受平台类型和画风 ID，主进程沿用包、链接、文件格式和资源引用校验，
不接受渲染进程提供任意绝对路径。空库、损坏和读取失败明确展示，可刷新重试。
底部标注“应用画风库”和实际风格目录；开发版和打包版沿用本页既定路径，
不为查看临时改用另一个库。已有工程使用独立副本，不自动同步或覆盖。

### 新建工程

新建始终先显示选择步骤；可选空白工程、整套风格，
风格选项左侧显示真实模板的静态缩略图，沿用 UI 资产的预览渲染，
右侧保留名称和说明。封面取设计规范中首先链接的模板；
没有模板链接时按模板相对路径排序取首个，不固定任何风格的模板名。
预览不执行脚本、不修改模板；不可用风格显示占位并保持禁选。
Roblox 有历史时可选兼容的历史模板克隆。单选来源互斥，
主进程只接受单个风格 ID 或已登记的历史路径，
不接受渲染进程提供任意来源绝对路径或两种混合来源。

对话框显示风格描述、模板数量及缺失文档/坏模板/访问错误；
坏风格保留可见但禁选。库读取错误明确展示，仍可创建空白工程。
历史克隆只从来源工程复制模板，平台资料与空白 Roblox 工程一致。

选择父文件夹后独占创建工程目录。有效目标已存在时仅询问打开；
无效目标提示更换位置，不改已有模板、规范或工作区。
新建时将平台资料和可选风格一起安装。
文件使用独占创建。失败仅清理本次创建的文件及空目录，不递归删除用户内容。
清理受权限等阻碍时报告具体未清理路径，不谎称成功回滚。

工程内容不依赖全局库，项目移动后仍能使用相对引用；
修改项目不回写风格库，修改库不更新已建工程。
实际打开前仅刷新缺失或带旧管理标记的入口，并补齐 Run.bat/AGENTS.md 的 Git 忽略规则；
不复制、删除或覆盖 Docs/skills，不覆盖自定义入口、AGENTS.LOCAL.md 或 styles，已有忽略规则保留。
只读校验工程及列出最近工程不触发同步。同步失败时不激活工程，显示具体错误，可修复后重试。
编辑器不包含通用旧工作区迁移逻辑，也不自动修改 Git 索引。
project.json 保持既有版本和字段，不保存源工程本机路径。

## 项目 AI 工作入口

AGENTS.md 是编辑器维护的入口，明确要求读取 AGENTS.LOCAL.md。
Roblox 入口指向本地技能与完整参考，使用 MCP 时另见 [MCP 自动化](mcp-automation.md)。
蛋仔入口指向项目指南和本机已安装的官方技能，区分 App 设计、世界编辑器原生节点、客户端 Lua 和试玩。
存在 styles/Game-DESIGN.md 时读取风格规范及其明确链接的专项技能，不依赖 styles/skills 自动发现。
没有选定风格也能使用平台能力，不强制套用默认蓝色窗口、签到示例或多彩棋格主题。

Roblox 制作技能指导通过 MCP 读取工程模板结构与截图，确认当前工程身份、节点能力和运行限制，
再制作、运行测试、截图检查、保存并重开。模板查询使用 library/target，不将图片查询当模板查询。
模板原件只有用户提出或同意才可修改；通过现有 MCP 编辑和保存。get_state 返回当前工程
及 Game-DESIGN.md 的绝对路径和存在状态，风格 Markdown 使用文件工具直接读写；重开保留 styles。
具体接口与冲突规则见 [MCP 自动化](mcp-automation.md)。
展示类声明数据字段、必需及可选覆写方法与动作；模拟接入实现同一契约，真实业务独立接入。
当前未实现的 API 或适配开关不能因写入设计方案就作为已支持能力使用。

风格技能只补充实际视觉制作方法和检查，普通代码流程不重复维护。
UIEditor 模拟状态不能作为真实资格、支付或发奖依据；App 检查不证明 Studio/设备显示。

## 验证

`tests/template-styles.test.ts` 覆盖发现、损坏、访问受限、平台资料与风格分别安装及风格独立复制、风格内部技能冲突、空白工程工作区、
独立性、移动、已有目标保护、相对引用、链接拒绝、复制失败回滚、
开发/打包的单一读取路径、外置旧副本隔离，以及更新后新工程使用新版、
已有工程风格保留原快照。agent-workspace.test.ts 验证平台入口、旧 Docs/skills 不再同步、LOCAL/styles 保护、
重复生成不改写、Git 忽略及受管入口链接拒绝（不遍历用户 Docs/skills）。
`npm run test:styles` 构建后运行相关单元测试、真实风格选择与历史克隆冒烟；
`npm run test:styles:packaged` 验证已打包应用的同一流程。
可使用 UI_EDITOR_PACKAGE_OUTPUT/ UI_EDITOR_PACKAGED_EXECUTABLE 隔离打包验证，
不替换正在运行的用户应用。
