# UIEditor · 蛋仔派对 SE 工程

先读 AGENTS.LOCAL.md 和 project.json，核对 mode 为 eggy。读取 Docs/Eggy.md（旧工程可能缺失）。
所有玩家可见文案直接写简体中文，包括标题、按钮、状态、动态文本、提示与示例数据。不翻译，不生成其他语言版本，不接入本地化服务或语言表。
若有 styles/Game-DESIGN.md，只用它和模板决定外观。空白工程同样遵循本平台流程。
直接调用本机已安装的技能，按当前任务选择，无需在项目中复制或维护副本。
- 制作 UI 先用 eggy-se-ui-dev。操作世界编辑器时调用 eggy-se-editor-cli 和 eggy-editor-eui-ops-se。
- 编写客户端 Lua 时调用 eggy-se-lua-coding 和 eggy-se-eui-dev。
- 试玩、截图与交互验证调用 eggy-se-eui-playtest。
缺少技能或 CLI 时说明具体缺项，继续能独立完成的工作。不要套用 Roblox 节点、Luau 或 Studio 导出流程。
执行原生修改前核对目标地图、画布和授权范围，保留其他节点和业务脚本。
