---
name: ui-authoring
description: 制作或修改三平台的可编辑 UI，处理面板、布局、标题、图标、列表和视觉验收。交互另读 ui-scripting。
metadata:
  task: design
  platform: all
---

# UI 制作与检查

按用户目标确定范围。局部修改只查相关节点及引用。先用[编辑器 API](../ui-script-api/SKILL.md)核对工作区、平台、文档与草稿，读取当前项目 styles/Game-DESIGN.md 和所需样式说明。首次进入平台按[平台速查](../ui-platforms/SKILL.md)确定设计分辨率和布局原点。

1. 先查 editor.styles.list()，命中后用 parent:insertStyle(name)。未命中查目标模板、已有窗口、节点绑定和图片库。复用副本，未经授权不修改模板和共享原件。已有关闭按钮保留完整子树和热区。
2. 先完成面板、标题与主要分区。尺寸由实际内容框和锚点决定。遇到比例、错位或适配问题查[布局](references/layout.md)。新增列表按当前平台制作规范建立隐藏条目模板，按稳定 ID 复用。
3. 文字、输入、事件和动态内容保留可编辑节点。文案按[语言规则](../ui-localization/SKILL.md)。装饰按当前平台和项目风格制作，按需查[程序图绘制](../ui-script-api/references/skin-art.md)和[图片登记](../ui-script-api/references/image-authoring.md)。不把整页截图做成控件。
4. 先验收一个代表组件，再批量复用。做完逐项查[视觉检查](references/visual-check.md)。需要交互时才读[交互技能](../ui-scripting/SKILL.md)。保存重开核对节点、图片、动态内容和关键动作。编辑器预览与真机结果分别说明。

Roblox 项目可继续读[专项制作指南](references/roblox/guide.md)。蛋仔和 Mini 的平台专用控件、列表和导出限制见目标的 Docs/ui-authoring.md。跨工程时由[迁移流程](../ui-cross-platform-migration/SKILL.md)决定来源、保真与同状态对照要求。
