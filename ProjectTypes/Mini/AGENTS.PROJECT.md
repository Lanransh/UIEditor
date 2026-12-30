# UIEditor · Mini 工程规范

按通用入口选择包内技能。布局查 `skills/ui-authoring/SKILL.md`，平台差异查 `skills/ui-platforms/references/mini.md`，文案查 `skills/ui-localization/SKILL.md`。写交互先读 `skills/ui-scripting/SKILL.md`，只选 `skills/ui-scripting/references/mini/api.md`。仅在跨工程时读 `skills/ui-cross-platform-migration/SKILL.md`。

本文件适用于所有 Mini 工程；通用规则与 MCP 文档读取入口遵循同目录 `AGENTS.md`。

默认交付可运行、可测试的独立 UI。除非明确要求只做静态界面，需同时制作布局、交互脚本和模拟接入脚本，并在编辑器运行验证。主界面 MainUI 由游戏项目维护。

AI 制作交互界面时，按制作指南自动执行适用的交互测试，核对操作结果。发现本次制作的问题后修复并复测，报告未通过或无法执行的项目。仅初始化成功不能算交互验证通过。

- 确认 `project.json` 的 `mode` 为 `mini`，操作前核对 UIEditor 当前工程路径与本工作区一致。
- 默认使用简体中文展示，用户或项目另有语言约定时按约定。以 1280 × 720 为设计基准，AI 制作完成后默认只检查这一种尺寸。屏幕适配由游戏侧负责。
- 按用途设置文字节点的 `IsAutoSize`。固定区域内的标题、按钮、倒计时、奖励数值等动态文字用 `SHRINK`，固定宽度的多行说明用 `HEIGHT`，宽高均可自由扩展的提示用 `BOTH`，固定大小的符号和装饰文字用 `NONE`。交付前按[文字自适应与验收](Docs/ui-authoring.md#文字自适应与验收)检查最长预期文案。
- 新建或修改动态列表时，先读[动态列表制作规范](Docs/ui-authoring.md#动态列表制作规范)。仅合并内部布局一致的同类条目。静态不保存业务实例，运行时按数据创建或复用隐藏模板，用原生布局控制列数和换行。
- 制作可滚动 UIList 时，保留列表容器的触摸响应。条目根、隐藏模板及全部后代的导出值必须同时满足 `IsNotifyEventStop=false`、`IsTouchEventBlocked=false`、`ClickPass=false`。按[列表拖拽验收](Docs/ui-authoring.md#列表拖拽验收)分别从卡片背景、文字、按钮起拖，确认能滚动且不误触，轻点可用按钮只触发一次。
- Mini 支持空白工程和本平台的多彩棋格风格。先查 styles/Game-DESIGN.md 和 styles/templates/（存在时）。通过 uie.docs.read 读取 skills/mini-ui-authoring/SKILL.md，按原版截图、素材与实际节点逐项验收。不套用其他平台的运行规则。
- Mini 允许跨平台读取来源文档和脚本以理解布局与交互。目标从 Mini 工作区制作，使用 Mini 的节点和运行规则，不复制其他平台的模板或本地技能。
- 通过 `uie.execute` 先核对 `editor.project.capabilities()` 返回的当前能力与限制，再按实际接口制作和预览。外层脚本使用 Lua 5.4，旧 Luau 制作片段传给 `editor.ui:author(source)`。运行预览使用 Lua 5.4，普通按钮由 Click 事件触发。
- 制作与预览先读 [Mini UI 制作指南](Docs/ui-authoring.md)。装饰默认使用可编辑皮肤，包括整页背景、弹窗底板、标题栏、卡片、按钮、进度槽和多层装饰。先查项目样式和已有皮肤，同款共享，缺少时新建。不要只给按钮绑皮肤，也不要在界面树里重复拼装饰图层。
- 新界面用 `editor.ui:setImage(key,source)` 登记图片，再用 `node:setImage(key)` 选择静态底图。普通图片与程序贴图的英文 Key 不得重名。预览脚本可用 node.Icon 切换本页已登记的图片 Key，客户端资源路径需另验。
- 以下为兼容制作片段。工程皮肤使用 ui-skin v1。先查项目样式与 ui.skins.list，Frame、ImageLabel、ImageButton、TextButton 只用一张底图，调用 `ui.skins.bind(id, skin.id, {{key="base", imageId=imageId}})`。不填写 field，保留动态文字、动作和子节点。图片用途通过 `ui.skins.setRole(id, "icon")` 设置，传 nil 清除。先 dryRun，再提交并用 editor.images.preview 和整屏截图复查。
- `ui.skins.getBindings(skinId)` 的每条引用仅在 `sizeAvailable` 为真时提供像素尺寸 `size.x`、`size.y`。脚本修改界面节点属性或层级后，工作副本尺寸暂不可用，提交后重新查询。
- Mini 导出维护节点、贴图、View、共享 CUIView 和框架加载登记。客户端业务组件、入口和玩家注册由游戏项目维护。`mini-node-batches.json` 保存导出批次和节点编号映射，随工程共享。
- 交付时说明已保存位置、导出范围和验证方式；App 内预览与导出结果不能替代游戏客户端中的实际显示和业务验证。
