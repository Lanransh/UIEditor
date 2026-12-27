---
name: roblox-ui-authoring
description: 在 UIEditor 的 Roblox 工程中制作、修改和验证可编辑 UI，编写展示类与模拟接入，并交付游戏业务接入契约；视觉规则使用项目选定的风格。
---

# Roblox UI 制作

先读[脚本 API](../ui-script-api/SKILL.md)。下文编辑操作在 `uie.execute` 的 Lua 环境执行，View 和模拟接入使用 Luau。

1. **确认工程与风格。** 用 `editor.project.current()`、`editor.project.list()` 核对目标工程及 workspacePath。读取工程的 AGENTS.PROJECT.md，以及 gameDesignPath 指向的风格规范和专项技能。
2. **选模板。** 用 `editor.templates.list()` 分页查看模板，用 editor.templates.preview(ref) 和 editor.templates.get(ref) 读取截图和节点。选用匹配的模板，新界面使用副本或新建设计。编辑模板原件须获用户明确授权。
3. **编辑设计。** 查 `editor.project.capabilities()`，再按 className 查属性和父子约束。从浅层树定位目标，保留已有节点 ID 和任务外属性。将布局、样式和条目原型保存为设计节点。图片优先复用资产库，缺图保留可替换的图片节点。查询、写入、资产导入及保存参数见[制作 API](references/editor-api.md)。
   **动态列表。** 图鉴、背包、商店、任务、排行榜等界面的条目数量随数据变化时，优先使用 `ScrollingFrame` 实现滚动浏览，按条目原型动态生成内容，并根据布局选用 `UIListLayout`、`UIGridLayout` 或动态分组布局。除非需求明确要求分页，否则不得用固定数量的卡槽配合翻页按钮替代滚动列表。
4. **编写交互。** 按[展示与业务接入](references/presentation-contract.md)和[脚本契约示例](references/script-contract-example.md)编写 View 与模拟接入。使用 `editor.ui:setScript(kind,text)` 分别更新 source 和 integration。脚本遵循[Luau 编码规范](../roblox-luau-standards/SKILL.md)，文字处理遵循[本地化规范](../roblox-localization/SKILL.md)。
5. **验证并保存。** 按[运行 API](references/runtime-api.md)测试实际状态、动作和禁用行为。动态列表测试增删、排序、重复刷新、点击 ID 和滚动位置。检查日志，并用截图核对设计态与关键运行态。脚本失败后读取诊断并显式停止，再修复。停止运行后保存、重开，核对节点、图片和脚本，执行本地化技能的文本验收。
6. **交付。** 写明模板来源、保存位置、占位图及替换方式、视觉差异和实际验证范围。指出游戏接入所需的 Config/State、动作、覆写方法和初始化顺序。Studio、设备及真实业务的结果分别说明。

## UI 改名

保存后从 get_state.relativePath 取得新目录。若需求涉及类名，按两份源码中的 FX.Class、继承和返回值同步修改引用，例如 OnlineRewardUI 对应 COnlineRewardView 和 COnlineRewardPreview。保留自定义父类与业务 ID。ScreenGui 名称独立管理；改动它时同步更新 PlayerGui 路径和导出引用，再运行验证。
