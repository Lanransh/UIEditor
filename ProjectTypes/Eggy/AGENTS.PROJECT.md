# UIEditor · 蛋仔派对世界编辑器工程规范（SE）

本文件适用于所有蛋仔派对工程；通用规则与 MCP 文档读取入口遵循同目录 `AGENTS.md`。工程自带项目规范与参考资料，技能使用本机安装的蛋仔官方 SE 技能。

- 确认 `project.json` 的 `mode` 为 `eggy`，操作前核对 UIEditor 当前工程路径与本工作区一致。平台制作指南为 `Docs/Eggy.md`。
- 制作、预览和世界编辑器接入读取 `Docs/ui-authoring.md` 和 `eggy-se-ui-dev`。
- 编写 Lua 读取 `Docs/coding-standards.md` 和 `eggy-se-lua-coding`。
- 处理文案读取 `Docs/chinese-copy.md`。玩家可见文案直接写简体中文，不翻译。
- 按任务打开各技能的参考资料，不一次加载全部资料。编辑画布用 `eggy-se-editor-cli` 和 `eggy-editor-eui-ops-se`，客户端用 `eggy-se-eui-dev`，试玩用 `eggy-se-eui-playtest`。
- 若有 `styles/Game-DESIGN.md`，按它和关联模板确定画风。平台接口、代码规则和验证范围由上述规范与技能决定。
