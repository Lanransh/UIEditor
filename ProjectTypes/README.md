# 工程类型与风格库

与 `ProjectTypes` 平级的 `ai-docs/AGENTS.md` 维护所有 UIEditor 工程共用的通用规则，`ai-docs/skills/` 维护随工具发布的 Roblox 公共技能与参考资料。每个工程类型目录维护自己的平台规范 `AGENTS.PROJECT.md` 及适用的 `Docs/`。新建或打开工程时，通用规则复制到工作区根目录 `AGENTS.md`，平台规范复制到 `AGENTS.PROJECT.md`，两者均由编辑器维护并保持 Git 忽略；Roblox 工程还会把 `ai-docs/skills/` 安装到同样被忽略的 `.agents/skills/`，不提交到工程 Git。`ProjectType.json` 声明类型标识和显示名称。

按工程类型维护 `ProjectTypes/Roblox/TemplateStyles/<风格名>/` 和 `ProjectTypes/Eggy/TemplateStyles/<风格名>/`。蛋仔采用状态同步（SE）节点。
风格只提供视觉规范、模板、资源和可选专项技能，不提供工程规则文件或复制公共代码规范。

必需 Game-DESIGN.md 和至少一份 template-references/**/*.json。Roblox 使用 roblox-ui（兼容 .rbxui.json），蛋仔使用 eggy-ui。两类模板不能混放。
可选 assets/、references/、examples/、其他根 Markdown 和 .agents/skills/。
风格 skills 的 SKILL.md 必须声明有效且在本风格内唯一的 name；不与 MCP 公共技能合并安装。
Game-DESIGN.md 链接到本风格制作时需要读取的专项技能。

创建时模板拆分为界面 JSON 和两个脚本，进入 UIEditorWorkspace/styles/templates/，其他风格文件进入 styles/；
专项技能从源 .agents/skills/ 安装到 styles/skills/。只在新建工程时复制，此后不自动更新；
平台入口独立于画风。Roblox 工程安装完整的平台文档和技能，蛋仔工程安装 SE 项目指南并调用本机技能。风格根 AGENTS.md 不分发。
源包引用沿用原布局，安装时调整 Markdown 相对链接：规范到模板使用 ../template-references/，到技能使用
.agents/skills/<名称>/SKILL.md。包内相对链接必须闭合，不允许本机路径、链接目录或遗漏资源。

库只在创建时复制，项目独立可移动；更新库不改已有工程。打包时随应用分发。
