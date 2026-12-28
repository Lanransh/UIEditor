---
name: ui-platforms
description: 查平台默认分辨率、坐标、锚点、语言和资源能力。制作查当前目标，跨工程时独立查两端。
metadata:
  task: platform
  platform: all
---

# 平台速查

先核对 AGENTS.PROJECT.md 和 editor.project.current()。用户要求优先，再按目标工程的明确规则，最后才用下表。只读相关平台的参考，包内目录为 `skills/ui-platforms/references/`。

| 平台 | 设计基准 | 布局局部坐标 | 默认语言 |
| --- | --- | --- | --- |
| [Roblox](references/roblox.md) | 1280×720 | 左上，Y 向下 | 英文 |
| [蛋仔 SE](references/eggy.md) | 1920×1080 | 左下，Y 向上 | 简体中文 |
| [Mini](references/mini.md) | 1280×720 | 编辑器内左上，Y 向下 | 简体中文 |

## 跨平台读取

`AGENTS.PROJECT.md` 和 `Docs/` 始终指当前平台。要了解其他平台，可在 uie.docs.read 的 files 里直接使用下列路径，或将目录作为 uie.docs.search 的 path。平台前缀入口返回原始规则，按需要另读指南。前缀文档内的 Docs/ 仍加同一平台前缀，skills/ 从包根读取。

| 平台 | 规则 | 指南与能力 |
| --- | --- | --- |
| Roblox | `platforms/roblox/AGENTS.PROJECT.md` | `platforms/roblox/Docs/Roblox.md` 和 `skills/ui-authoring/references/roblox/runtime-api.md` |
| 蛋仔 SE | `platforms/eggy/AGENTS.PROJECT.md` | `platforms/eggy/Docs/ui-framework.md`、`platforms/eggy/Docs/runtime-api.md`、`platforms/eggy/Docs/editor-api.md` |
| Mini | `platforms/mini/AGENTS.PROJECT.md` | `platforms/mini/Docs/ui-authoring.md` 和 `skills/ui-scripting/references/mini/api.md` |

读取来源用于理解能力，不切换工程。editor.project.capabilities() 针对当前工程，不能据此判断来源是否支持某个接口。只读来源工程的已保存版本，以目标实际接口落地。

实际画布用 `u:resolution()`。三端 `node:rect()` 都是画布左上起算的设计像素，自动化坐标输入也遵循该约定。仅在写入布局局部属性时换算原点。截图编码大小、预览缩放和设备物理像素不能代替设计尺寸。

同平台跨工程也要重查资源、节点、字体及脚本。新平台先核实当前能力，不能推断支持其他平台接口。按需查[语言规则](../ui-localization/SKILL.md)、[交互代码](../ui-scripting/SKILL.md)或[跨工程流程](../ui-cross-platform-migration/SKILL.md)。
