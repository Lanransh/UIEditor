# 按来源解读，按目标实现

同一平台跨工程也要重新解析目标资源和节点 ID。以下规则按当前能力选择。源端查实际保存脚本和运行结果，目标端以当前 AGENTS.PROJECT.md 和 `editor.project.capabilities()` 为准。

## Roblox

- 从 ScreenGui 和父级容器解析 Scale、Offset、AnchorPoint、布局、滚动区域及图集裁剪。分开记录图片库 ID、Roblox 资源 ID 和预览图。
- 目标按 Roblox 制作、Luau 和本地化技能处理。使用目标库资产与 ui.assets.apply，核对 Roblox ID 映射和缺图反馈。保留模拟接入与展示模块的分工，复查事件清理。Studio 导入另行验证。

## 蛋仔派对 SE

- 读取设计画布、EUILayout、适配边距、触摸穿透、列表模板、按钮状态图及 GetAttribute 取图键。区分资源图片和程序图片。
- 目标按 Docs/ui-authoring.md、Docs/presentation-contract.md 和 Docs/runtime-api.md 实现，沿用生成的生命周期和事件签名。在 UI Root 用 `u:setImage(key, assetId)` 登记资源图片，用 `u:setImage(key, build, size)` 制作程序图片，局部修改用 `u:editImage(key, callback)`。静态字段用 `node:setImage(key, field)`，动态切换用 `self.Root:GetAttribute(key)`。长宽比变化后复查裁剪与触控范围。

## 迷你世界 Mini

- 从实际树和运行脚本核对控件、Title 等文字字段、Click 及底图。识别运行时创建的节点和脚本修改的属性，不能由保存格式推断运行语义。
- 先读 [Mini 制作技能](../../mini-ui-authoring/SKILL.md)。复用 Mini 工程的样式、皮肤和模板。uie.execute 使用 Lua 5.4，兼容 Luau 片段交给 editor.ui:author，预览脚本按 Lua 5.4 骨架，普通按钮连接 Click。按当前能力核对每个属性，不套用 Roblox 或蛋仔模板。
- Frame、ImageLabel、ImageButton、TextButton 每个宿主只绑一张底图。用 `u:setImage(key,source)` 登记，`node:setImage(key)` 绑定。保留动态文本、业务动作和子节点，不能将整个交互区域烘焙为图片。
- editor.assets.copy 只支持 Roblox → 蛋仔。迁入 Mini 时优先复用目标皮肤，或从有授权的原图按目标能力导入。多态按钮用单底图、Enabled 和可见子节点表达，无法复现的按压效果单列。
- 使用原生 UIList。普通列表 Clone 后设 Parent，长列表用 SetVirtual 和 NotifyItemRefresh，按业务 ID 刷新图文、状态和点击参数。两种方式不要混用。
- 分别检查按钮激活、指针命中和列表拖动。对当前工具未提供的输入方式单列未验证项。先看皮肤预览再看整屏。导出时保留 mini-node-batches.json 和业务组件，编辑器预览不能证明客户端效果。

## 未列出的平台

先查项目规范、空白文档、支持的控件和层级、尺寸单位、图片来源、制作语言、运行入口、事件、保存与验证工具。只转换有依据的能力。缺少写入支持时交付源端清单、映射与未验证项，不把其他平台的格式写入目标。
