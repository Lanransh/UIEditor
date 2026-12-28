# 迷你世界 Mini

- 按 UIEditor 设计树读取 Size、Position、AnchorPoint、父级内边距和列表接管的布局。以 1280×720 验收，设备适配由游戏侧负责。导出字段按 Mini 契约处理，不把画布矩形直接填进原生字段。 在编辑器内原点左上，Y 向下。
- 先读 [Mini 制作技能](../../mini-ui-authoring/SKILL.md)，使用 Mini 项目自己的样式、皮肤与模板。用 `u:setImage` 和 `node:setImage` 绑定静态底图，保留独立文字和动作。多态按 Enabled、可见子节点和实际能力表达，动态取图或按压效果缺口单列。
- 界面文字按[目标语言](../../ui-localization/SKILL.md)处理。运行代码见[本平台函数和范例](../../ui-scripting/references/mini/api.md)。

- Frame、ImageLabel、ImageButton、TextButton 每个宿主只绑一张底图。使用原生 UIList，普通列表 Clone 后设 Parent，长列表用 SetVirtual 和 NotifyItemRefresh，按业务 ID 刷新，两种方式不要混用。
- 分别验证按钮激活、指针命中和列表拖动。预览不能证明客户端效果，导出保留 mini-node-batches.json 和业务组件。
