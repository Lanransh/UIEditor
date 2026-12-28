---
name: mini-ui-authoring
metadata:
  task: authoring
  platform: all
description: 在 UIEditor 的 Mini 工程中新建、迁移、修复或验收界面时使用，覆盖棋格画风、图片、动态列表、Lua 预览和关闭行为。
---

# Mini 界面制作

先读当前工程的 AGENTS.PROJECT.md 和 Docs/ui-authoring.md。通过 [脚本 API](../ui-script-api/SKILL.md) 查工程路径、平台和能力。跨工程参考时另读[迁移规范](../ui-cross-platform-migration/SKILL.md)。

## 对照原版

1. 在 1280 × 720 下记录源界面同一状态的截图、节点尺寸、层级和脚本生成的内容。逐项对照标题渐变方向、底色、左侧图案、关闭按钮、卡片间距和进度填充。标题发黑时同时检查底色、渐变色与遮挡。
2. 先查项目样式和同类界面，再查工程画风与皮肤。选了多彩棋格时参考 styles/Game-DESIGN.md 和模板中的独立控件。凸点用平铺纹理，文字、点击区、状态层和进度填充保持可编辑。
3. 清点有权复用的源图，根据当前工程能力导入并登记英文 Key。缺图记录源节点和资源标识，避免静默删掉标题图标或用占位图冒充原图。先验证单张图片和一个模板，再扩展列表。

## 制作和预览

- 制作入口和预览脚本使用 Lua 5.4。沿用工程生成的 CUIView 骨架，在 BindControls 绑定一次，在 Render 刷新数据。业务动作传稳定 ID，模拟接入只更新样例状态。
- 列表用 UIList 排列，条目位置交给布局。普通列表用 Clone 和 Parent，虚拟列表先 SetVirtual，再连接 NotifyItemRefresh，最后 SetVirtualItemNum。复用时重设文字、图片、选中、禁用和点击目标，验证滚动后仍指向正确 ID。
- 进度槽内放一个左对齐的填充节点，按比例更新宽度。检查 0%、中间值、100% 和最大值为零。不要拼接带圆角的小格。布局接管尺寸时先调整父层结构。
- 以下为编辑器预览示例，填充节点锚点在左上，宽高使用设计像素。图片 Key 必须已在本页登记。客户端还须核对向量类型、颜色、锚点和资源路径。

```lua
local ratio = total > 0 and math.max(0, math.min(value / total, 1)) or 0
fill.Visible = ratio > 0
-- 隐藏时仍要烘焙皮肤，保留上次有效尺寸。初始宽高至少为 1 像素。
if fill.Visible then
    fill.Size = Vector2.new(math.max(1, math.floor(trackWidth * ratio + 0.5)), trackHeight)
end
icon.Icon = "Sword"
```

- 自由布局节点可在预览中写 Position、Size，普通底色用 FillColor 四个 0–255 的 RGBA 整数。用实际矩形和截图验证，Lua 读回值不能证明画面生效。预览对象支持的写法不能直接推定为客户端 API。

## 按改动验收

只检查受影响的界面与共用控件。保存重开后对比设计态和运行态，检查缺图、遮挡和文字溢出。按需覆盖列表拖动不误触、点击只派发一次、失败重试和禁用态。

关闭时核对根节点 Enabled 或目标面板 Visible，等待已有关闭动画完成。无关闭按钮的界面检查其约定出口。领取成功后停留在“已领取”只能证明状态已刷新。脚本无报错、按钮可激活、实际命中和窗口消失分别记录。

分开报告编辑器预览、导出文件与客户端实测。工具未提供的键盘输入、自由拖放或动画效果标记为未验证。只有平台文档、客户端源码或实测能支持平台限制的结论。
