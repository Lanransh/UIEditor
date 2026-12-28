# Roblox

- 布局从 ScreenGui 和父容器解析 Size、Position 的 Scale 与 Offset、AnchorPoint、UIScale、约束、内边距、布局和滚动。每轴像素值为可用长度乘 Scale 再加 Offset。保留原有自适应关系，避免对布局后的矩形重复应用 UIScale。 默认设计画布 1280×720，原点左上，Y 向下。
- 图片区分 imageAssetId、robloxId、预览文件和图集区域。按项目库 ID 查 `editor.assets.get(id,{project=path})`。只有 rbxassetid 时分页查 `editor.assets.list({project=path,offset=offset,limit=100})`，按 robloxId 精确匹配并查永久库。缺预览不等于原图不存在。作为目标时按项目资产库和节点能力绑定。
- 界面文字按[目标语言](../../ui-localization/SKILL.md)处理。运行代码见[本平台函数和范例](../../ui-scripting/references/roblox/api.md)。
