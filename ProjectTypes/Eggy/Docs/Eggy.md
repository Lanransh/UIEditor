# UIEditor · 蛋仔世界编辑器 UI 制作指南

本工具负责可继续编辑的蛋仔 UI、Lua 展示与模拟预览，原生界面在世界编辑器（SE）中制作。
蛋仔工程在打开时同步 Docs/Eggy.md 并保留本地修改，项目规范和参考资料在工程根目录的 Docs/。
按工作区 AGENTS.PROJECT.md 选择本机官方 SE 技能，保留项目定制。下文的 Docs/ 路径均相对于 MCP 文档包。
平时不主动加载全部说明。本会话首次使用 UIEditor MCP 时，
显式调用 `uie.docs.read({files:["AGENTS.PROJECT.md"]})`，获取平台规范、本指南并核对工程类型，
按任务读取相关 SKILL.md 及参考文档；当前上下文已有必要说明时复用。
官方技能由本机提供，工程不复制或安装技能。

## 按需读取

- `uie.docs.read` 只接受必填的非空字符串数组 `files`，不再接受 `file`；单文件也使用数组。
  例如 `uie.docs.read({files:["AGENTS.PROJECT.md","Docs/editor-api.md"]})`。所有路径相对于随工具发布的文档包，不是用户工作区。
  返回 `{documents:[{file,content,skills?}]}`，按输入顺序保留重复项；
  完整结果位于 structuredContent；文本块每行只显示 `读取了 <文件路径> 文件`。
  任一文件无效则整次报错，不部分返回。只有 AGENTS.PROJECT.md 对象带 skills 摘要。
  content 为完整 Markdown（skill 保留 YAML 文件头），不展开链接。相对链接以当前文件所在目录解析，
  调用时仍传包根相对路径。项目规范在 `Docs/`，官方 API 参考位于对应本机技能的 `references/` 子目录。
- 已知路径直接 read；不知道细节位置时调用 `uie.docs.search({pattern:"关键词"})`，
  仅按需读取命中路径。搜索不替代指南或技能流程；无命中不代表没有规则。
- read/search 可彼此并发，也不等待排队中的 App 操作；响应按请求 ID 对应，不保证输入顺序。
  非 docs 业务仍按原顺序串行。每次 read/search 独立查询活动平台并从对应文档包建立只读快照。
  需要同一快照中的多个文件时，在一次 read 中传入全部路径。切换工程或工具更新后重新读取入口及任务依赖。
  不搜索用户工程，不修改文件、切换工程或授予任何操作权限。

## 项目边界

- 操作前读取目标工作区的通用 AGENTS.md、平台规范 AGENTS.PROJECT.md；有 styles/Game-DESIGN.md 时读取风格和
  其链接的参考资料。项目约束和用户授权仍须遵守，不因本工具文档改变优先级。
- 核对 project.json 的 mode 和工程路径，不盲信当前窗口。操作原生地图前核对 SE 实例和画布。
  UIEditor MCP 支持蛋仔设计的自动绘制、预览、保存和重开。先用 `uie.editor.get_capabilities`
  确认制作 API，按 [制作 API](editor-api.md) 用 Luau 绘制，运行脚本使用 Lua 5.4。
- 制作按 Docs/ui-authoring.md 完成模板检查、能力确认、编辑、运行验证、保存和重开。
  不直接编辑 UI JSON。已保存的 view/example Lua 可用文件工具按契约编辑。
- 只有用户明确要求或同意，才可编辑或保存模板原件；制作新界面、参考模板不构成授权。
- 展示层发送动作与业务标识，真实业务负责资格、数据、发奖与结果。
  example 仅用于 App 模拟，不带入游戏；App 检查不证明 SE 试玩、设备或真实业务通过。
- 先对照同类界面和风格规范设计，再查询皮肤库。默认用可编辑皮肤做装饰，独立内容图用项目自有图片，文字和交互用原生控件。按[制作流程](ui-authoring.md)复用、派生或新建，检查绑定和整页运行效果。
- 制作与预览不上传、不写地图。交付绑定皮肤的界面需要 Kit 返回 `skinAttributes: 1`。此协议也会拒绝无皮肤界面中的官方图和旧 Stud。缺少能力时报告版本或平台问题，不回退到官方图片。
