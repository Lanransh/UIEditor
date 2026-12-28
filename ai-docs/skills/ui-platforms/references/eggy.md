# 蛋仔派对 SE

- 来源查 EUILayout、Position、Size、Anchor、Scale、安全区、适配边距、EUIListView 与裁剪。Position 指锚点在父级局部空间的位置。运行时位置和尺寸用 Vector2.New，颜色用 Color.New。画布测量与手势坐标不翻转。 默认设计画布 1920×1080，原点左下，Y 向上。
- 图片先查 `editor.images.conflicts()`、项目库和根绑定。按实际文件名去扩展名取 Key，界面专用新程序图用 UI_ 加英文名。以 `u:setImage(key,assetId)` 登记，`node:setImage(key,"Image")` 等按字段绑定。按钮查 NormalImage、PressImage、DisableImage、染色和 ButtonText。动态候选图先在 UI 根登记，View 用 `self.Root:GetAttribute(key)` 取图。业务图由接入层提供，缺图恢复占位。
- 界面文字按[目标语言](../../ui-localization/SKILL.md)处理。运行代码见[本平台函数和范例](../../ui-scripting/references/eggy/api.md)。
