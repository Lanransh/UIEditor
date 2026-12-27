# 设计文档

- [App 设计](app-design.md)：Hub、工程类型与工作台流程、撤销重做接入，以及文件和运行目录边界。
- [模板风格与项目 AI 工作区](template-styles.md)：随包公共技能与风格专项技能、Hub 画风查看、工程类型发现、平台资料同步与冲突保护。
- [Roblox 静态 UI 编辑](roblox-ui.md)：画布、节点与属性、策略、JSON 保存和显示边界。
- [蛋仔世界编辑器 UI](eggy-ui.md)：SE 节点继承、属性、布局、触摸输入、图片绑定与 Kit 导出。
- [蛋仔界面皮肤与图片烘焙实现方案](蛋仔界面皮肤与图片烘焙实现方案.md) 说明共享视觉树、MCP 编辑、离线预览与节点 Attribute 交付，附[蛋仔皮肤开发与验收清单](蛋仔皮肤开发与验收清单.md)。
- [交互脚本与接入运行时](ui-runtime.md)：平台运行时分发、运行会话、工作区页签、FX 类继承与接入数据合同、UI 值类型、日志与构建验证。
- [UI 展示框架与项目接入](ui-presentation-contract.md)：框架职责、View 通用适配与 MainUI 边界、动态内容，以及页面、模拟和游戏接入示例；区分已实现基础与扩展方案。
- [MCP 自动化](mcp-automation.md)：随包文档读取与搜索、技能发现、工程能力、代码执行与节点查询、运行测试及客户端配置。
- [MCP 改造设计](../implementation/MCP改造设计.md) 说明统一脚本入口、前后台共用的 UI 对象模型、存档绑定、分辨率和各 API 的参数与返回值。
- [UI Play 跨工程多实例脚本 API 方案](../implementation/UIPlay跨工程多实例脚本API方案.md)：AI 在后台打开多个已保存界面，跨调用保持交互状态，按需截图对比并释放实例。
- [图片资产](image-assets.md)：永久与项目图片库、图片及 Roblox ID 跨电脑共享、旧 Runtime 迁移、共用属性面板、Toolkit 上传与同目录工程识别、节点图片引用与本地预览查找。

- [MiniStudio 工程导出](mini-export.md)：Mini 工程的节点与贴图、原生 UIList、交互类和游戏接入边界。
- [Roblox 一次性导入](roblox-import.md)：通过 Toolkit 投递原生 UI 节点、将生成类写入 Script Sync 目录，以及公共中间基类和业务继承边界。
