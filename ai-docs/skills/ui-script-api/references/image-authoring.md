# 编辑器图片制作示例

## 资源图片与程序图片

关闭按钮和占位图优先复用目标工程资源。先查 `editor.styles.list()`、`editor.templates.list()` 和同类页面。样式命中用 `parent:insertStyle(name)`，模板可用 `editor.templates.get(name)` 检查完整控件。缺少样式不代表缺少素材。蛋仔用 `editor.images.list({query="Placeholder"})` 或“占位”等关键词查工程图片，核对用途和预览后沿用原 Key。

在 UI 根登记图片，节点按 Key 引用。蛋仔工程先查 `editor.images.conflicts()` 和 `editor.images.list()`。项目图片和程序贴图共用工程唯一的文件名 Key，去掉最后一个扩展名，不含目录。跨界面复用同一文件时沿用它的 Key。优先通过 MCP 创建和保存，尽量避免直接写入贴图 JSON。用 `editor.images.list({query="Coin"})` 和 `editor.images.preview("Coin")` 核实素材。列表的 kind 为 file（文件图片）或 procedural（程序图片），可按 kind 筛选。下面假设 Coin.png 是库内唯一匹配路径。只有支持图片字段的节点提供 setImage，字段查 `editor.project.capabilities().imageFields`。

```lua
local u = editor.ui
u:find("RewardIcon"):setImage("Coin")
u:screenshot("默认图","png")
return u:resources()
```

蛋仔和 Mini 可用 Roblox 风格节点烘焙图片。先看[程序贴图绘制与验收](skin-art.md)。Offset 用整数，满幅根用内描边，渐变直接挂根，子层外描边要留边距。先查 `u:getImages()`。新建程序贴图时先判断是否跨界面共享。仅供当前界面使用时，Key 用固定前缀 `UI_` 加能说明用途的图片英文名，例如 `UI_RewardBadge`，蛋仔工程保存为 `skins/UI_RewardBadge.json`。创建前用 `editor.images.get(key)` 检查是否已占用。若已被其他图片占用，改用更具体的英文名，例如 `UI_DailyRewardBadge`。共享图片沿用原 Key，不加此前缀。已有图片用 `node:setImage(key)` 直接复用。多输出时先用 `u:setImage(key,{output="底图"})` 登记。回调必须返回一个可绘制根节点。只改一处时用 editImage。

```lua
local u = editor.ui
u:setImage("UI_RewardBadge",function(canvas)
    local p=canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
    p:create("UICorner",{CornerRadius=UDim.new(0,8)})
    p:create("UIStroke",{name="Outline",Thickness=2,Color="#000000"})
    return p
end,{width=128,height=128})
u:find("RewardIcon"):setImage("UI_RewardBadge")
u:editImage("UI_RewardBadge",function(root)
    root:find("Outline"):set("Thickness",3)
end)
u:screenshot("替换后","png")
return u:getImage("UI_RewardBadge")
```

切回普通图时用 `u:find("RewardIcon"):setImage("Coin")`。静态字段在导出时解析。蛋仔的按钮状态、选中框等界面样式可用 `GetAttribute` 切换。武器、商品、头像等业务图片在编辑器里先放占位图，蛋仔模拟通过 Config/State 传当前会话的 `root:GetAttribute(key)` 返回值，游戏接入提供图片 ID。View 直接赋值，缺图时恢复占位，避免为每件物品登记图片。核对设计和运行截图后再保存。资源扫描无法穷举脚本分支。

## 删除 Key

确认没有动态取图依赖后，在一次编辑中解除静态绑定并删除。按钮要指定所用字段，如 `button:setImage(nil,"PressImage")`。也可以改绑到其他已登记的 Key。

```lua
local u=editor.ui
u:edit("清理奖励底图",function()
    u:find("RewardIcon"):setImage("Coin")
    u:removeImage("UI_RewardBadge")
end)
return u:getImages()
```

删除成功返回 true，未登记返回 false。仍有静态引用时会报错并回滚本次编辑。删除 Key 保留原始资产和程序图片源文件，确认后用 `u:save()` 保存。
