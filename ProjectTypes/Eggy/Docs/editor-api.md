# 制作 API

蛋仔工程使用世界编辑器状态同步（SE）。通过 UIEditor MCP 编辑 eggy-ui 设计，由 App 和 Kit 交付画布、皮肤和展示脚本。

## 用 uie.document.export 导出到蛋仔

1. 单页用 `{}` 预检当前设计，包含未保存修改。批量用 `{"operation":"plan","documentIds":["<界面 UUID 1>","<界面 UUID 2>"]}`，从 `uie.document.list` 选择当前工程已保存的界面，按顺序读取磁盘版本。预检不会上传图片或写地图。
2. 核对 `target.mapName`、`target.mapId`、`pages` 的警告及 `task.plan` 的变更和冲突。原图需要可用的资源 URI。若 `canApply` 为 false，不可提交部分页面。设计变化或重新预检后，旧预检失效。
3. 用户已授权对应地图和变更且 `canApply` 为 true 时，用 `{"operation":"apply","taskId":"<task.taskId>","mapId":"<target.mapId>"}` 提交一次。Kit 按需上传烘焙图片，交付画布和 View，批次共用一份 CUIView。模拟脚本不写入游戏。
4. 保留同一组 ID，将 operation 改为 `progress` 查询，超时或断线也先查原任务。预检提示存在未完成任务时，使用返回的原任务 ID。确认中断任务和恢复范围已获授权后才用 `resume` 续传原批次。不要通过重复提交或清理画布解决冲突。
5. `waitingSave` 表示仍需在 SE 保存地图、退出原进程并重开。用户确认已重开后，使用原任务和地图 ID 调用 `verify-save`。该操作核验当前绑定的全部待保存页面，可能执行之前已授权的旧图回收。`verified` 表示重开核验通过。单独报告 App 预览、投递、保存重开和 SE 试玩结果。导出不会发布地图。

若返回 `repairSummary`，其中 `uploads` 已包含 `repairs`，`bindings` 是补传涉及的绑定点数。用 `task.plan.repairs[sha256].missingIds` 和 `task.plan.changes` 按摘要关联旧 ID、页面、节点和属性。补传保留旧图，原图恢复后可能出现重复资源。未返回补传字段时不推断自动恢复能力。`task.imageSteps` 中的 `unknown` 和 `pending` 分别表示回执未知和新图待核验，保留原任务核对。`verified` 在图片步骤中仅表示该图可用，仍需检查绑定和地图保存结果。

若预检返回 `task.candidates`，先按界面 UUID 展示同名画布 ID。让用户选择接管目标，使用原预检参数加 `canvasIds` 再次预检，例如 `{"operation":"plan","canvasIds":{"<界面 UUID>":"<所选 ID>"}}`。多个候选不能默认选择第一项。若返回 `missingId` 且唯一选项是 `rebuild-<旧 ID>`，表示原画布找不到，确认重建会产生新 ID。只使用 Kit 返回的选项。核对 `task.plan.adoptions`、属性差异和图片绑定变化，得到接管或重建授权后再提交。

## 在 UIEditor 中绘制

1. 用 `uie.editor.get_state` 核实工作区、`projectType: eggy` 和未保存状态。调用 `uie.editor.get_capabilities` 查看制作接口，按 className 查询属性与子节点限制。若 authoring.api 为空，检查正在运行的版本。
2. 用 `uie.document.new` 新建或 `uie.document.open` 打开界面。写操作使用最新会话和修订号。
3. 将以下制作代码作为 `uie.code.execute` 的 source，language 选 `luau`。先用 `dryRun: true` 验证，成功后正式执行一次。不要使用 Roblox 节点或资产工具。

```lua
local panel = ui.nodes.create("EUILayout", {name="PanelBox"})
local button = ui.nodes.create("EUIButton", {
    name="RebirthBtn", parentId=panel.id,
    properties={Position=Vector2.new(200,150), TouchEnabled=true}
})
ui.nodes.setProperties(button.id, {ButtonText="重生", ButtonNormalColor=Color3.fromRGB(10,120,90)})
```

4. 用 `uie.debug.screenshot` 核对布局，按运行 API 预览 Lua 5.4 脚本。停止预览后用 `uie.document.save` 保存并重开核对。制作代码不写入运行脚本。

## 工程皮肤

先按同类页面与风格规范设计，再用 `ui.skins.list` 和 `ui.skins.get` 选图。相符时直接复用，局部变化用下文的 duplicate，造型不合适才按示例新建。缺少 skins 能力时核对平台和版本。绑定前清空对应字段的直接图片和资产引用。装饰图绑定 EUIImage.Image 或实际需要的 EUIButton 图片字段。普通按钮只绑定 NormalImage，脚本只读已绑定键。

EUI 节点用 `ui.nodes`。皮肤图层只用 `skin.nodes`，支持类型见 `uie.editor.get_capabilities` 的 `skins.nodes`。在当前界面中用 Luau 试运行，再正式执行，重新读取生成的 ID。以下示例只制作一张图。

```lua
local button = ui.nodes.create("EUIButton", {
    name="ClaimButton", properties={Size=Vector2.new(300,80), ButtonText="领取",
        ButtonNormalColor=Color3.fromRGB(255,255,255), TouchEnabled=true}
})
local skin = ui.skins.create({name="领取", width=300, height=80})
local box = skin.nodes.create("Frame", {properties={
    Size=UDim2.fromScale(1,1), BackgroundColor3=Color3.fromHex("#52D638"), ClipsDescendants=true
}})
skin.nodes.create("UICorner", {parentId=box.id, name="底板圆角", properties={CornerRadius=UDim.new(0,12)}})
local imageId = skin.setSource("绿色底图", box.id)
ui.skins.bind(button.id, skin.id, {{imageId=imageId, key="正常图片", field="NormalImage"}})
print(button.id, skin.id, imageId)
```

按钮会把当前状态颜色与底图逐通道相乘。上例用白色保留正常态原色，按下和禁用时保留默认染色作为反馈。即使共用正常图片，这两个状态也会分别使用 `ButtonPressColor` 和 `ButtonDisableColor`。如需保留对应图片原色，将相应颜色也设为白色。

用 `uie.skins.preview({skinId,imageId,width:300,height:80})` 只读查看，省略 imageId 返回全部图片。纹理用 `uie.assets.search` 查询本地资产，创建 ImageLabel 后调用 `skin.assets.apply(layer.id,assetId)`，显式设置 BackgroundTransparency、ScaleType 和 TileSize。凸点可选 `builtin:eggy:stud`、`Tile`、`UDim2.fromOffset(40,40)`。

通过 `ui.skins.list({name,offset,limit}).skins` 查找。用 `ui.skins.getBinding(nodeId)` 反查，`ui.skins.getBindings(skinId)` 返回 uses、complete 和 errors。修改前确认共享范围，使用 `ui.skins.get(skinId).getSource(imageId).nodes` 的 find、get 和 setProperties 精确定位。只改一个节点时，`local copy, ids = ui.skins.duplicate(skinId,newName)`，用 `ids[原图片ID]` 逐项重绑，保留 key 和 field。解除绑定用 `ui.skins.unbind(nodeId)`。保存解除引用后才可用 `skin.removeSource(imageId)` 或 `ui.skins.remove(skinId)`。修改随界面保存。

每条引用仅在 `sizeAvailable` 为真时提供像素尺寸 `size.x`、`size.y`。脚本修改界面节点属性或层级后，工作副本尺寸暂不可用，提交后重新查询。

在已有 View 初始化处合并 `button.NormalImage = assert(button:GetAttribute("正常图片"), "领取按钮缺少正常图片")`。动态按钮从指定模板读取。三态及已领取图分别绑定后再使用，列表复用时每次刷新都重设 DisableImage。保留原返回值和事件清理。导出不会自动注入初始化代码。

## 批量制作

同一次设计变更用一段 Luau 完成，按创建顺序传递 ID。以下片段复用上例已有的 skin 和 imageId，在同一 source 中追加同类按钮。

```lua
for i, title in ipairs({"装备", "确认"}) do
    local item = ui.nodes.create("EUIButton", {
        name="Action" .. i, properties={Position=Vector2.new(200 + 320*i, 300),
        Size=Vector2.new(300,80), ButtonText=title, ButtonNormalColor=Color3.fromRGB(255,255,255), TouchEnabled=true}
    })
    ui.skins.bind(item.id, skin.id, {{imageId=imageId, key="正常图片", field="NormalImage"}})
end
```

先预演再提交同一源码。正式执行后取实际 ID，检查 success、changed、operationCount 和日志。修订冲突时重读目标再预演，超时先查结果，避免重复创建。两份脚本都要更新时可一起传给 uie.scripts.set，只改一份时省略另一份。设计、脚本和保存分别核对结果。

- `EUILayout` 用于分组，`EUIImage` 用于底板。设计时检查 Anchor、Size、适配边距、LocalZOrder、触摸和吞触。分辨率切换后检查窄屏碰撞、长屏分散和文字裁切。
- App 交互脚本与接入脚本分别保存在同目录的 .view.luau 和 .example.luau。后缀沿用文件协议，内容按 Lua 5.4 执行。先确认编辑器未保存内容，避免互相覆盖。

## 读取已保存的界面与图片

1. 项目 UI 从 interfaces/ 打开，模板从 styles/templates/ 查看。核对目录、节点树和脚本，不凭展示名称或缩略图定位。
2. 内容图只用项目自有图片，禁止新增 `official://`。旧引用和业务节点上的 Stud 会阻断新协议导出，报告路径和字段。独立图片缺少原图时保留本工程可复用的有效地址并说明缺口。

## 导入本地图片

从已登记的 Roblox 工程迁移时，用 `uie.assets.copy({sessionId,revision,sourceProjectId,sourceAssetId})` 复制项目或永久图片到当前项目库。使用返回的 assetId 和最新会话。复制立即落盘，节点绑定随界面保存，两者都不上传。

普通原图与皮肤统一通过扩展属性取图。以下是 `uie.code.execute` 的 Luau 制作代码，先用目标工程图片库里的 ID 替换示例变量。

```lua
ui.assets.bind(icon.id, goldId, {key="金币图标", field="Image"})
ui.assets.bind(icon.id, gemId, {key="钻石图标"})
ui.assets.bind(button.id, normalId, {key="正常图片", field="NormalImage"})
```

`key` 在同一节点内唯一，皮肤和原图共用键名。可选的 `field` 指定设计预览及导出默认字段，支持 EUIImage 的 Image 和 EUIButton 的 NormalImage、PressImage、DisableImage。无 field 的图也会随界面导出。一个字段只能有一个来源，先解除冲突绑定。用 `uie.nodes.get` 查看 assetBindings，用 `ui.assets.unbind(icon.id,"金币图标")` 按键解除后可重新绑定。皮肤内部仍用 `skin.assets.apply`。

以下是 View 代码。初始化和每次复用列表条目时显式赋值，按业务标识选择已绑定的键。

```lua
local key = isGem and "钻石图标" or "金币图标"
icon.Image = assert(icon:GetAttribute(key), "缺少图片 " .. key)
button.NormalImage = assert(button:GetAttribute("正常图片"))
```

蛋仔只允许通过扩展属性取图。制作使用 `ui.assets.bind` 或 `ui.skins.bind`，不提供 `ui.assets.apply`。设计节点的图片字段保持空串，不可直接填入 Base64、平台地址、路径或旧 `eggyImages`。脚本用 `GetAttribute` 获取图片，也可赋空串清图。其他控件（例如进度条）可在运行时从已绑定的图片或按钮节点取图。

编辑器会话使用本地引用，导出时 Kit 按内容复用或上传 PNG 并写入自有图片地址。不要保存会话引用或把地址写到脚本里。缺少原图时先记录缺口，恢复原图或重新绑定后再交付。Stud 仅在皮肤内部小图平铺。制作与预览不上传、不写地图。

## 自动尺寸

`EUIListLayout` 和 `EUIGridLayout` 的 `AutomaticSize` 是布尔属性，默认 false。用 `ui.nodes.create` 的 properties 或 `ui.nodes.setProperties` 设置，保持 AutoLayout 开启。例如在纵向滚动列表内创建图鉴内容区：

```lua
local content = ui.nodes.create("EUIListLayout", {
    parentId=list.id, name="Content",
    properties={Size=Vector2.new(320,0), FillDirection=0, Wraps=true,
                Padding=Vector2.new(10,10), AutomaticSize=true}
})
```

- FillDirection 为 0 时横排，1 时竖排。列表不换行时，主轴尺寸为可见直接子项尺寸之和加项间距。开启 Wraps 后固定主轴，按每行最大高度或每列最大宽度加行列间距计算另一轴。
- 网格始终按 CellSize 排列。FillDirectionMaxCells 为 0 时按可用尺寸和 CellPadding 推算容量，至少一格。横排自动算高度，竖排自动算宽度。网格会覆盖单元尺寸，混排满宽标题和卡片用列表布局。
- 保持换行依据的那一轴有明确尺寸。无可见子项时保留当前 Size。运行中关闭 AutoLayout 后需要调用 `content:ApplyLayout()` 才会重排。

## 运行时测试列表

- 在运行副本中查询列表 ID。用 `uie.runtime.drag` 模拟手指滑动，例如从 `{x:0.5,y:0.9}` 拖到 `{x:0.5,y:0.1}`。坐标以节点左上角为原点，向下为正。起点必须落在可见目标或其子节点上。
- 通过 `ui.nodes.setTemplates(listId, {headerId,itemId}, {[headerId]=1,[itemId]=2})` 关联列表外有尺寸的隐藏模板。用 `ui.nodes.getList(listId).templates` 读取 id、path、count。只重排时省略数量表，新关联默认 0，清空传空数组。先解除引用再删除模板。 示例预览一个标题和两个独立条目，数量不传入业务脚本。
- 分段拖动用同一 id 发送 phase=down 和 from、move 和 to、up（可带 to），或 cancel。中途可截图。运行中用 `uie.runtime.control` 的 action=viewport 与 width、height 切换预设尺寸，action=scene 与 scene 重选场景。用诊断的 interaction 查看 scenes、scene、viewport、gesture。
- `uie.debug.get_diagnostics` 的 layout 使用逻辑画布左上角原点，bounds 和 intersection 按 x、y、宽、高排列。文字溢出、裁剪、列表相交与按钮中心吞触是预览警告，旋转边界和实际字体需对照截图复核。
- 用 `uie.runtime.scroll` 的 `to` 或 `delta` 直接定位已开启滚动的 EUIListView。纵向用 y，横向用 x，单位是内容像素。用返回的 position、range 或 `uie.debug.get_diagnostics` 的 `interaction.lists` 核对实际位置和范围。
- `uie.runtime.click` 按 ID 触发逻辑。可见节点未开启 TouchEnabled 或已禁用时，返回 `dispatched=false` 和 `reason="disabled"`。验证玩家能否点到时，还需检查滚动后目标的位置、裁切和遮挡。

## 历史、文件与运行边界

- 模板原件默认只读。保留现有节点 ID 和任务外属性，运行时节点不写回设计。
- 停止预览后保存，重开检查节点、图片与两份脚本。
