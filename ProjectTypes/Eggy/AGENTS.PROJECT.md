# UIEditor · 蛋仔派对工程规范（SE）

按通用入口选择包内技能。布局查 `skills/ui-authoring/SKILL.md`，平台差异查 `skills/ui-platforms/references/eggy.md`，文案查 `skills/ui-localization/SKILL.md`。写交互先读 `skills/ui-scripting/SKILL.md`，只选 `skills/ui-scripting/references/eggy/api.md`。仅在跨工程时读 `skills/ui-cross-platform-migration/SKILL.md`。

遵循同目录 AGENTS.md。核对 project.json 的 mode 为 eggy，当前工作区路径与目标一致。平台指南见 Docs/Eggy.md。按任务选读工程自带资料。

- 新建或修改动态列表时，先读[动态列表制作规范](Docs/ui-authoring.md#动态列表制作规范)。每种条目只做一个隐藏单项模板，按数据克隆。优先用原生布局自动换行和 `AutomaticSize` 撑开内容，避免硬编码重复卡片、固定行或脚本计算高度。
- 关闭按钮和占位图优先复用目标工程已有资源。迁移前检查样式、模板、已有界面绑定和工程图片库。优先保留完整关闭控件，按商品、头像等用途选择占位图。
- 制作与预览读 Docs/ui-authoring.md，按需查 Docs/editor-api.md。装饰默认使用可编辑的程序图片。资源图片与程序图片统一用 `editor.ui:setImage` 登记，新建程序图片传制作函数，局部修改用 `editor.ui:editImage`。按 styles/Game-DESIGN.md（如有）确定画风，模板供参考。
- 编写或迁移脚本先读[蛋仔 UI 框架速查](Docs/ui-framework.md)，按生命周期接入。编写 Lua 读 Docs/coding-standards.md 和 Docs/presentation-contract.md。节点和事件查 Docs/runtime-api.md，完整示例见 Docs/script-contract-example.md。
- 改文案读 Docs/chinese-copy.md，将外语展示文案改写为简体中文，直接显示，不接入翻译服务。

只验证受影响的范围及关联引用。制作与预览不上传、不写地图。
