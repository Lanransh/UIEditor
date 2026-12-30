---
name: ui-scripting
description: 为 Roblox、蛋仔 SE、Mini 编写或修复 UI View、模拟接入、点击、刷新、列表与清理。只读目标平台示例。
metadata:
  task: interaction
  platform: all
---

# UI 交互脚本

三平台的 CUIView 共用生命周期。Ctor(owner) 调用父构造并准备初值。OnReady 依次调用 BindControls、BindUIData 和首次 RefreshUI，Render(state, config) 更新展示。预览宿主调用 Show，游戏由外部业务调用 Show。页面不手动重复绑定、刷新或显示。Hide 保留绑定，Dtor 释放资源。控件查找和事件绑定使用各平台 API。

先确认当前工程类型。只调整坐标、外观或编辑器操作时跳过本技能。编辑器调用见[脚本 API](../ui-script-api/SKILL.md)。下列参考路径从 `skills/ui-scripting/` 起算，传给 uie.docs.read 时补齐前缀。

1. 先分别用 `u:getScript("source")`、`u:getScript("integration")` 读现有实现。对照实际节点树、根名称和事件，保留项目已有类名、依赖、动作、业务 ID 与参数类型。先确认问题出在节点、展示还是回执。
2. 查表只读当前目标一行。只写事件时读函数与代码即可。新组件或需要运行范例时先读[领取组件与验证步骤](references/component.md)。排查继承、初始化、重复绑定或释放时才读基类。迁移时仅在需要解释源端脚本时再查来源。
3. source 管显示、事件和派发，integration 管模拟输入与回执。连接在初始化或条目创建时绑定一次，刷新读取最新状态，按稳定 ID 复用。真实结算和网络能力由游戏接入提供。严格区分预览模块与游戏模块。
4. 保存重开，验证初态、刷新、重复点击、失败、重新进入和连接释放。检查日志和业务参数。使用[预览 API](../ui-script-api/references/runtime.md)，不要把运行模块传给 uie.execute 直接执行。

| 平台 | 常用函数与完整双脚本 | 按需追查 |
| --- | --- | --- |
| 蛋仔 SE · Lua 5.4 | [模块、BindClick、列表、弹窗](references/eggy/api.md) | [CUIView](references/eggy/base.md) |
| Mini · Lua 5.4 | [宿主、Click、虚拟列表、场景](references/mini/api.md) | [CUIView](references/mini/base.md) |
| Roblox · Luau | [加载器、Activated、本地化](references/roblox/api.md) | [CUIView](references/roblox/base.md)、[Luau 规范](references/roblox/guide.md) |

基类参考由构建自动生成。不要在工程里另建同名基类。蛋仔编写脚本先查 Docs/ui-framework.md，其他平台专用契约与编码规范按当前 AGENTS.PROJECT.md 查阅。
