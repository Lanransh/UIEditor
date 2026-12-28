# Mini 多彩棋格风格

鲜色渐变、厚描边与平铺凸点，搭配深色内嵌区和高对比文字。

七个静态参考使用 Mini 的 1280 × 720 画布。按需复制控件，再接入实际交互。

- [小型窗口](../template-references/小型窗口.json) 650 × 380、[中型窗口](../template-references/中型窗口.json) 780 × 450、[大型窗口](../template-references/大型窗口.json) 820 × 520。三档窗口均有 70 像素高的标题栏和独立关闭按钮。
- [标题栏](../template-references/标题栏.json)和[关闭按钮](../template-references/关闭按钮.json)可单独使用。标题和关闭符号保留为原生文字。
- [操作按钮](../template-references/操作按钮.json)提供确认、取消、购买、付费购买、装备、卸下六种示例。
- [进度条](../template-references/进度条.json)包含轨道、左对齐的连续填充和独立数值文字。满进度填充宽 520 像素，零进度隐藏填充，保留有效尺寸。

在工程皮肤中按“多彩棋格”搜索。主面板用 checker-panel，内嵌区用 checker-inset，标题用 checker-title，关闭用 checker-close。领取、付费、危险、禁用按钮分别用 green、gold、red、muted 后缀。每个宿主绑定 normal 底图。保持凸点平铺，不创建逐点节点。
