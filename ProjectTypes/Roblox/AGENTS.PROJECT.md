# UIEditor · Roblox 工程规范

按通用入口选择包内技能。布局查 `skills/ui-authoring/SKILL.md`，平台差异查 `skills/ui-platforms/references/roblox.md`，文案查 `skills/ui-localization/SKILL.md`。写交互先读 `skills/ui-scripting/SKILL.md`，只选 `skills/ui-scripting/references/roblox/api.md`。仅在跨工程时读 `skills/ui-cross-platform-migration/SKILL.md`。

本文件适用于所有 Roblox 工程；通用规则与 MCP 文档读取入口遵循同目录 `AGENTS.md`。工程自带本地技能与完整参考资料。

- 确认 `project.json` 的 `mode` 为 `roblox`，操作前核对 UIEditor MCP 当前工程路径与本工作区一致。平台制作指南为 `Docs/Roblox.md`。
- 制作、预览和 Studio 接入读取 `.agents/skills/ui-authoring/references/roblox/guide.md`。
- 编写 Luau 读取 `.agents/skills/ui-scripting/references/roblox/guide.md`。
- 处理文案读取 `.agents/skills/ui-localization/references/roblox/guide.md`。
- 按任务打开各技能的 `references/`，不一次加载全部资料。需要核对当前工具版本时可查 `uie.docs.read`。
- 若有 `styles/Game-DESIGN.md`，按它和关联模板确定画风。平台接口、代码规则和验证范围由上述规范与技能决定。
