# 程序贴图绘制与验收

在蛋仔或 Mini 中通过 `uie.execute` 的 `u:setImage` 创建。以下是蛋仔示例，假设当前 UI 可编辑且 Key 尚未占用。先查 `editor.images.get("UI_ShopBuy")` 及 `editor.images.conflicts()`，已有同名图时核对引用。修改已用程序图优先用 `u:editImage`。

```lua
local u = editor.ui
u:setImage("UI_ShopBuy", function(canvas)
    local root = canvas:create("Frame", {
        Size=UDim2.fromScale(1,1), BackgroundColor3="#ffffff", BackgroundTransparency=0
    })
    root:create("UICorner", {CornerRadius=UDim.new(0,8)})
    root:create("UIStroke", {Color="#000000", Thickness=4})
    root:create("UIGradient", {ColorStart="#25b8c5", ColorEnd="#397bc6", Rotation=0})
    root:create("ImageLabel", {
        name="Stud", Position=UDim2.fromOffset(4,4), Size=UDim2.new(1,-8,1,-8),
        BackgroundTransparency=1, imageAssetId="builtin:eggy:stud",
        ScaleType="Tile", TileSize=UDim2.fromOffset(40,40), ImageTransparency=0.25
    })
    return root
end, {width=204,height=64})
return u:getImage("UI_ShopBuy")
```

1. 回调返回一个可绘制根。宽高为 1–4096 整数，UDim 和 UDim2 的 Offset 必须为整数。跨分辨率换算时先取整左右边界，再相减得到宽度，Scale 可为有限小数。
2. 未旋转、原点对齐且铺满画布的非文字根描边向内绘制，圆角内描边会裁住子层。渐变直接挂根上，避免白色底板露边。外圈另有留白或子层使用外描边时，给四边预留至少一个描边宽度。普通 Roblox 节点仍用外描边。
3. 纹理用本地 imageAssetId，Image 留空。蛋仔 Stud 只需一个平铺层。高光放在描边内侧，底部压边两端跟随圆角，别让深色线穿出按钮。用相对尺寸随画布伸缩，输出宽高比与控件一致，避免等比缩放留空。
4. 按钮用 `u:find("PurchaseBtn"):setImage("UI_ShopBuy","NormalImage")`。可先检查 `u:screenshot("按钮","png")` 和 `editor.diagnostics().authoringIssues`。保存后用 `editor.images.preview("UI_ShopBuy")` 检查实际 PNG。检查四条直边连续、四角透明、无白缝、纹理平铺。诊断仅提示部分风险，仍需核对设计、预览和保存重开后的结果。
