# 蛋仔 UI 制作指南

UIEditor 负责可编辑布局、皮肤、Lua 展示和模拟预览。所需规则随工程提供。跨工程可读取来源平台资料，目标脚本按蛋仔运行契约实现。

- [蛋仔 UI 框架速查](ui-framework.md)涵盖 View、模拟脚本与业务图片。OnReady 依次执行 BindControls、BindUIData、RefreshUI，再由接入层 Show。预览图片传根 GetAttribute 的返回值。
- MCP 读取 AGENTS.PROJECT.md 已附带本指南。已知路径用 `uie.docs.read({files:["Docs/ui-authoring.md","Docs/editor-api.md"]})` 一次读取所需文件，查看 structuredContent.documents。未知位置用 uie.docs.search。路径相对发布包，工程风格和本地定制以工作区为准。切工程或更新版本后重读入口。
- 通过 `uie.execute` 调用 `editor.project.current()` 和 `editor.ui:state()` 核对工程、未保存内容和修订号。按[制作 API](editor-api.md)使用脚本 API 编辑设计，兼容 Luau 片段传给 `editor.ui:author(source)`，不直接改 UI JSON。模拟和展示脚本按 Lua 5.4 执行。只在获明确授权时修改模板原件。
- 展示层发送动作和稳定业务 ID。模拟只改示例数据，不进入游戏。App 验证不能证明设备表现或真实业务结果。
- 导出绑定皮肤的界面要求 Kit 支持 `skinAttributes: 1`。该协议也拒绝无皮肤页面的官方图和旧 Stud。能力缺失时报告版本问题。
- 按[制作 API](editor-api.md)调用 `editor.ui:export(options)`。无参数仅预检，确认用户授权、地图和变更后再提交。任务处于 `waitingSave` 时仍需在 SE 保存并重开核验。
