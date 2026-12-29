# 制作 API

蛋仔工程使用世界编辑器状态同步（SE）。通过 UIEditor MCP 编辑 eggy-ui 设计，由 App 和 Kit 交付画布、皮肤和展示脚本。

通过 `uie.execute` 执行 Lua 5.4，先读 `skills/ui-script-api/SKILL.md`。新界面统一用 `editor.ui:setImage(key,source)` 登记，再用 `node:setImage(key,field)` 绑定。优先通过 MCP 创建程序贴图，尽量避免手写 JSON。先查 `editor.images.conflicts()`。项目图片和程序贴图的 Key 取不含扩展名的文件名，在整个工程中唯一。同一文件可跨界面复用。按钮状态等内置外观可用 `root:GetAttribute(key)` 切换。业务图片先用占位图，预览传当前会话引用，游戏接入传图片 ID。解除默认字段后用 `editor.ui:removeImage(key)` 删除登记。下文 ui.nodes、ui.assets、ui.skins 属于兼容 Luau 片段，旧控件绑定仅用于维护存量界面。

## 用 editor.ui:export(options) 导出到蛋仔

以下 JSON 展示参数结构。调用时改写为 Lua 表，如 `editor.ui:export({operation="plan",documentIds={id}})`。

1. 单页用 `{}` 预检当前设计，包含未保存修改。批量用 `{"operation":"plan","documentIds":["<界面 UUID 1>","<界面 UUID 2>"]}`，从 `editor.documents.list()` 选择当前工程已保存的界面，按顺序读取磁盘版本。预检不会上传图片或写地图。
2. 核对 `target.mapName`、`target.mapId`、`pages` 的警告及 `task.plan` 的变更和冲突。原图需要可用的资源 URI。若 `canApply` 为 false，不可提交部分页面。设计变化或重新预检后，旧预检失效。
3. 用户已授权对应地图和变更且 `canApply` 为 true 时，用 `{"operation":"apply","taskId":"<task.taskId>","mapId":"<target.mapId>"}` 提交一次。Kit 按需上传烘焙图片，交付画布和 View，批次共用一份 CUIView。模拟脚本不写入游戏。
4. 保留同一组 ID，将 operation 改为 `progress` 查询，超时或断线也先查原任务。预检提示存在未完成任务时，使用返回的原任务 ID。确认中断任务和恢复范围已获授权后才用 `resume` 续传原批次。`autoResume=true` 表示 Kit 已核对快照，可在已有导出授权内续跑一次。恢复其他旧快照后要说明当前设计尚未交付，再为当前设计预检。预检过期时用新计划，不重复提交原请求。
5. `waitingSave` 表示仍需在 SE 保存地图、退出原进程并重开。用户确认已重开后，使用原任务和地图 ID 调用 `verify-save`。该操作核验当前绑定的全部待保存页面，可能执行之前已授权的旧图回收。`verified` 表示重开核验通过。单独报告 App 预览、投递、保存重开和 SE 试玩结果。导出不会发布地图。

若返回 `repairSummary`，其中 `uploads` 已包含 `repairs`，`bindings` 是补传涉及的绑定点数。用 `task.plan.repairs[sha256].missingIds` 和 `task.plan.changes` 按摘要关联旧 ID、页面、节点和属性。补传保留旧图，原图恢复后可能出现重复资源。未返回补传字段时不推断自动恢复能力。`task.imageSteps` 中的 `unknown` 和 `pending` 分别表示回执未知和新图待核验，保留原任务核对。`verified` 在图片步骤中仅表示该图可用，仍需检查绑定和地图保存结果。

UIEditor 是蛋仔 UI 的唯一制作来源。无记录时，唯一同名画布会自动选中并在提交时覆盖，无需另行确认接管。多个同名时按 `task.candidates` 展示 ID，让用户选择，不猜测。保留原预检参数并加入 `canvasIds` 再次预检，如 `editor.ui:export({operation="plan",canvasIds={[id]="123"}})`。只使用返回的候选 ID。若 `task.plan.adoptions[id].replaceExisting` 为真，明确告知用户重建将更换画布和节点 ID。原画布缺失且没有同名目标时按原 ID 复检重建。

Kit 的 `UIEditorWorkspace/eggy-export/` 导出记录应随游戏工程纳入 Git。UIEditor 不自动提交或推送。

## 维护已有 Luau 制作片段

以下绘制、工程皮肤和批量制作示例仅供 `u:author` 维护存量节点绑定。新界面用[脚本 API](../skills/ui-script-api/SKILL.md)和下方「导入本地图片」的根节点登记方式。

1. 用 `editor.project.current()` 核实工作区、`projectType: eggy` 和未保存状态。调用 `editor.project.capabilities({detail="full"})` 查看制作接口，按 className 查询属性与子节点限制。若 luauAuthor.api 为空，检查正在运行的版本。
2. 用 `editor.ui:new(name)` 新建或 `editor.ui:open(ref)` 打开。
3. 将以下 Luau 片段作为字符串 source 传给 `editor.ui:author(source,{dryRun=true})`。检查后去掉 dryRun 正式执行。

```lua
local panel = ui.nodes.create("EUILayout", {name="PanelBox"})
local button = ui.nodes.create("EUIButton", {
    name="RebirthBtn", parentId=panel.id,
    properties={Position=Vector2.new(200,150), TouchEnabled=true}
})
ui.nodes.setProperties(button.id, {ButtonText="重生", ButtonNormalColor=Color3.fromRGB(10,120,90)})
```

4. 用 `editor.ui:screenshot()` 核对布局，按运行 API 预览 Lua 5.4 脚本。停止预览后用 `editor.ui:save()` 保存并重开核对。制作代码不写入运行脚本。

## 工程皮肤

新页面在 `uie.execute` 外层用 `u:setImage` 与 `node:setImage`。绘制范例查 `skills/ui-script-api/references/skin-art.md`，皮肤图层属性查 `editor.project.capabilities({detail="full"}).images.nodes`。图层的 Offset 必须为整数。满幅根描边向内绘制，渐变直接挂根。Stud 图层用 `imageAssetId="builtin:eggy:stud"` 和 `ScaleType="Tile"`。

### 旧工程兼容 Luau 片段

下列 ui.skins 操作只在 `u:author` 内使用，旧版按钮的 GetAttribute 读取原宿主。

先按同类页面与风格规范设计，再用 `ui.skins.list` 和 `ui.skins.get` 选图。相符时直接复用，局部变化用下文的 duplicate，造型不合适才按示例新建。缺少 skins 能力时核对平台和版本。绑定前清空对应字段的直接图片和资产引用。装饰图绑定 EUIImage.Image 或实际需要的 EUIButton 图片字段。普通按钮只绑定 NormalImage，脚本只读已绑定键。

EUI 节点用 `ui.nodes`。皮肤图层只用 `skin.nodes`，支持类型见 `editor.project.capabilities({detail="full"})` 的 `images.nodes`。在当前界面中用 Luau 试运行，再正式执行，重新读取生成的 ID。以下示例只制作一张图。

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

用 `editor.images.preview(key,{output=name,width=300,height=80})` 只读查看，省略 output 返回全部图片。纹理用 `editor.assets.search` 查询本地资产，创建 ImageLabel 后调用 `skin.assets.apply(layer.id,assetId)`，显式设置 BackgroundTransparency、ScaleType 和 TileSize。凸点可选 `builtin:eggy:stud`、`Tile`、`UDim2.fromOffset(40,40)`。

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

先预演再提交同一源码。正式执行后取实际 ID，检查 success、changed、operationCount 和日志。修订冲突时重读目标再预演，超时先查结果，避免重复创建。用 `editor.ui:setScript(kind,text)` 分别更新 source 和 integration。设计、脚本和保存分别核对结果。

- `EUILayout` 用于分组，`EUIImage` 用于底板。设计时检查 Anchor、Size、适配边距、LocalZOrder、触摸和吞触。分辨率切换后检查窄屏碰撞、长屏分散和文字裁切。
- App 交互脚本与接入脚本分别保存在同目录的 .view.luau 和 .example.luau。后缀沿用文件协议，内容按 Lua 5.4 执行。先确认编辑器未保存内容，避免互相覆盖。

## 读取已保存的界面与图片

1. 项目 UI 从 interfaces/ 打开，模板从 styles/templates/ 查看。核对目录、节点树和脚本，不凭展示名称或缩略图定位。
2. 内容图只用项目自有图片，禁止新增 `official://`。旧引用和业务节点上的 Stud 会阻断新协议导出，报告路径和字段。缺少原图时记录缺口，不将旧地址当作原图。

## 导入本地图片

关闭按钮和占位图先查目标工程。检查 `editor.styles.list()`、`editor.templates.list()` 和同类界面，按实际用途核对 `editor.images.preview(key)`。已有匹配项时直接复用，不重复导入。下例的 Placeholder 是工程已有文件示例，实际使用查到的 Key 和路径。

从已登记的 Roblox 工程迁移缺少的素材时，用 `editor.assets.copy(sourceAssetId,{project=path})` 复制原图，path 取自 editor.project.list()。使用返回的 assetId。复制立即落盘，节点绑定随界面保存，两者都不上传。

以下为 `uie.execute` 的 Lua 代码，假设 Icon、Buy 已存在，项目根图片目录有 Placeholder.png，BuySurface.json 只有一张输出图。

```lua
local u = editor.ui
local icon = assert(u:find("Icon"))
local button = assert(u:find("Buy"))
u:setImage("Placeholder", "Placeholder.png")
icon:setImage("Placeholder", "Image")
u:setImage("BuySurface", {}, {width=300,height=80})
button:setImage("BuySurface", "NormalImage")
```

文件 Key 在整个工程内唯一，可跨界面复用同一文件。用 `u:getImages()` 查登记，`u:resources()` 查引用，`icon:setImage(nil,"Image")` 解除字段绑定。确认无动态依赖后才用 `u:removeImage(key)` 移除登记。

商品图标在编辑器中先绑定占位图。模拟数据用 `self.Root:GetAttribute("Gem")` 返回的当前会话引用，禁止直接传文件 Key 或游戏 ID。参见[双脚本图片示例](ui-framework.md#商品图从有图切回缺图)。在 BindControls 中保存 `self.Placeholder = self.Icon.Image`。真实游戏接入层通过 State 提供图片 ID，Render 每次刷新都重新赋值。

```lua
self.Icon.Image = state.icon and state.icon ~= "" and state.icon or self.Placeholder
```

节点静态绑定使用 Image、NormalImage、PressImage 或 DisableImage。不要把 Base64、Custom 地址、路径或旧 eggyImages 写进字段。需要清空动态图片时赋空串。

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

- 在运行副本中查询列表位置，调用 `editor.ui:drag({from={x=500,y=600},to={x=500,y=200}})`。坐标为画布左上角起算的设计像素，起点要落在可见目标上。
- 用 `editor.ui:scroll(list,{dy=120})` 滚动，横向用 dx。用 `editor.diagnostics()` 的 interaction.lists 核对实际位置和范围。
- `editor.ui:click(editor.ui:get(id))` 按 ID 触发逻辑。可见节点未开启 TouchEnabled 或已禁用时，返回 `dispatched=false` 和 `reason="disabled"`。验证玩家能否点到时，还需检查滚动后目标的位置、裁切和遮挡。
- 通过 `ui.nodes.setTemplates(listId, {headerId,itemId}, {[headerId]=1,[itemId]=2})` 关联列表外有尺寸的隐藏模板。用 `ui.nodes.getList(listId).templates` 读取 id、path、count。只重排时省略数量表，新关联默认 0，清空传空数组。先解除引用再删除模板。 示例预览一个标题和两个独立条目，数量不传入业务脚本。
- `editor.diagnostics()` 的 layout 使用逻辑画布左上角原点，bounds 和 intersection 按 x、y、宽、高排列。文字溢出、裁剪、列表相交与按钮中心吞触是预览警告，旋转边界和实际字体需对照截图复核。

## 历史、文件与运行边界

- 模板原件默认只读。保留现有节点 ID 和任务外属性，运行时节点不写回设计。
- 停止预览后保存，重开检查节点、图片与两份脚本。
