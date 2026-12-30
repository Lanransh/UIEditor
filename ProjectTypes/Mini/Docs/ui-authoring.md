# Mini UI 制作与预览

## 默认交付

制作独立界面时一并编写交互脚本（source）和模拟接入脚本（integration）。把模拟配置、玩家状态和动作结果集中在模拟接入脚本中。只在用户明确要求静态界面时省略交互制作。MainUI 留在游戏工程维护。

## 文字自适应与验收

在实际显示文字的 TextLabel、TextButton 或 TextBox 上设置 `IsAutoSize`。按钮使用独立文字子节点时，设置该子节点。新建 TextButton 默认 `SHRINK`，其他文字和缺少该属性的旧节点默认 `NONE`。修改已有界面时逐项检查本次涉及的文字。

| 模式 | 使用场景 | 布局要求 |
| --- | --- | --- |
| `SHRINK` | 固定区域的标题、按钮、倒计时、奖励数值及其他单行动态文字 | 先留足宽度，设置正常显示时的字号，内容过长时再缩小 |
| `HEIGHT` | 多行描述、公告、道具说明 | 固定宽度，预留增加行数所需的空间，检查上下控件是否被遮挡 |
| `BOTH` | 宽高都可自由扩展的提示文字 | 确认扩展后仍在可见范围内，避开相邻控件 |
| `NONE` | 固定大小的星号、图标字符和装饰文字 | 按目标字号留足空间，避免符号被裁切 |

在 1280 × 720 下用最长预期文案检查截图，核对意外换行、溢出、裁切、遮挡和可读性。动态文字用模拟数据切换长短文案，例如最大积分值、最长倒计时和「领取 / 已领取」，检查更新后是否仍完整可读，换回短文案后字号是否恢复。若文字缩得过小，优先调整可用空间并复测。

## 自动交互测试

AI 按当前版本能力和本次界面功能自动执行以下检查。测试只使用模拟数据，不发起真实购买、发奖或游戏导出。

1. 打开界面并检查截图，核对布局、文字、遮挡和可用按钮。含动画时验证结束状态及快速开关。
2. 操作主要按钮，比较动作参数、触发次数和前后状态。覆盖成功和不可用分支，例如商城模拟余额充足时仅扣一次，余额不足时不扣款。
3. 有列表时从按钮或文字区域拖动，检查偏移变化、松手无误点及滚动后点击的条目身份。仅按 ID 激活按钮不能证明拖拽正确。
4. 关闭再打开，重复操作并检查重复绑定、残留状态和错误日志。修复本次制作的问题后重跑失败步骤及受影响流程。
5. 报告实测结果、未通过项和受当前能力限制的未测项。编辑器模拟不能替代游戏客户端实测。

Mini 以 1280 × 720 为设计基准。AI 制作完成后默认只检查这一种尺寸，游戏侧负责屏幕适配。每个需要验证的状态都在此尺寸核对布局与点击位置。

在 Preview 构造函数中设置 `self.Scenes = {["空列表"]=function(target) target.Config = {} end}` 和 `self.InitialScene = "空列表"`。在 Play 会话中用 `:scene("空列表")` 切换，用 `:diagnostics()` 读取布局问题并结合截图核对。

跨界面验证可在模拟接入脚本中调用 `FX.Preview:Open("ConfirmUI",{id=30},function(result) print(result.id) end)`。目标界面使用同工程已保存版本，在 `Preview:OnOpen(payload)` 接收参数，通过 `FX.Preview:Return({id=self.item})` 回传结果。用 `:state().mini.opened` 核对打开顺序，并验证遮挡、取消与确认。模拟接入代码不会导出。

## 动态列表制作规范

1. **按业务和内部布局分组。** 同类商品、奖励、任务和材料槽即使数量固定，也只在运行时生成。忽略整项位置、文案、图标资源、数值和状态，逐层比较子节点类型、层级、尺寸、锚点和相对位置。布局不同的条目分开处理。固定装备部位、详情字段和独立功能入口可保留静态节点。
2. **让布局决定一行放几项。** 四列商品按单个商品生成，由 UIList 换行。禁止按截图复制 Card1～Card4、预建多行或用固定槽位加翻页代替滚动。只有业务本身以整行为单位时才按行生成。确需分行容器时，按数据创建空容器，内部仍按单项生成。
3. **静态不保存业务实例。** 预览和目标客户端均支持直接创建时，可只留容器，运行时按数据构造条目。也可每种布局只留一个隐藏模板，运行时克隆或使用虚拟列表。设计态可留空，不保存占位副本。验收时同时核对节点树和运行脚本。以稳定业务 ID 关联状态和动作，复用时刷新文字、图片、显隐、禁用和选中状态，事件只绑定一次，点击读取当前 ID。
4. **验收结构和行为。** 先查节点树，确认没有为排版复制的业务节点。用空数据、单项、超过一屏的数据验证；多列再测刚好一行和多一项，分组再测上一组末行未满时的下一组标题。增删、重排后检查无残留或空位，滚动范围随内容更新，点击只触发一次且 ID 正确。

## 原生列表与脚本

单列用 `SINGLE_COLUMN`，单行用 `SINGLE_ROW`，多列横向填充用 `FLOW_HORIZONTAL`，纵向填充用 `FLOW_VERTICAL`。仅在需求明确分页时用 `PAGINATION`。分组时先验证标题能否独占一行，不能假定固定列数支持跨列。禁止嵌套 UIList。

以下 ui.nodes 调用仅用于 u:author 内的兼容制作片段。通过 `ui.nodes.create("UIList", {properties={ScrollType="FLOW_HORIZONTAL", OverflowType="VERTICAL", ColumnCount=4, ColumnGap=20, LineGap=10, Padding={0,0,0,0}}})` 创建四列纵向滚动列表。Padding 顺序为左、右、上、下。用 `ui.nodes.setTemplates(list.id,{template.id},{[template.id]=12})` 关联一个隐藏条目模板并预览 12 项。用 `ui.nodes.getList(list.id)` 检查原值、生效值和模板路径。传空数组解除关联，`ui.nodes.resetList(list.id)` 恢复排布默认值。

交互脚本返回继承 CUIView 的 FX.Class，模拟接入脚本返回继承该 View 的 Preview。用 self.Root 找节点，在 BindControls 中绑定 Click，在 Render 中按稳定业务 ID 更新实例。普通列表用 Clone 和 Parent 添加，删除时断开连接并 Destroy。虚拟列表使用同级隐藏模板，先调用 SetVirtual，再绑定 NotifyItemRefresh，最后调用 SetVirtualItemNum。预览中索引从 0 开始。两种方式不可混用。

### 列表拖拽验收

1. 保留 UIList 容器的触摸响应。导出器负责将静态条目根、隐藏模板根和全部后代（包括图片、文字、按钮和按钮内文字）设置为 `IsNotifyEventStop=false`、`IsTouchEventBlocked=false`、`ClickPass=false`。前两项允许触摸传到父列表，最后一项防止点击穿透到游戏场景。不要只检查按钮、只关一个阻断字段或手改生成文件。
2. 在 1280 × 720 运行预览。先确认排列方向、滚动轴和内容尺寸，准备一组不溢出的数据和一组能滚出下一行或下一列的数据。按实际可见位置分别从卡片背景、文字、按钮区域按住拖动，每次从有剩余行程的位置起拖。松手后核对偏移和可见条目确实变化，业务动作次数为零。直接设置滚动位置不能替代拖拽验证。
3. 滚动后轻点可用按钮，确认只触发一次且业务 ID 对应当前条目。禁用按钮不能触发动作。无溢出时松手后不应保留偏移。
4. 用户要求导出时，逐层核对导出 JSON 的三个字段，包含自动生成的按钮文字。分别报告编辑器预览、导出文件和游戏实测结果。未实测的设备或输入方式明确标为未验证。

## 先区分底图和内容

制作前通过 uie.execute 核对 editor.project.current()、editor.ui:state() 和 editor.project.capabilities()。查 `editor.styles.list()`，命中时用 `parent:insertStyle(name)` 复用控件。检查同项目模板、已有界面和 `editor.images.list()`，沿用合适的造型，缺少时按当前设计新建。已有关闭按钮按工程规则复用。

| 用途 | 制作方式 |
| --- | --- |
| 整页背景、弹窗底板、标题栏、内容内框 | 把底色、圆角、描边、渐变、纹理、高光和阴影放入皮肤。宿主保留位置、尺寸和子节点。 |
| 重复卡片、按钮、里程碑 | 同款共享皮肤和图片 ID。不同造型可派生。保留各自的文字、点击动作和稳定 ID。 |
| 进度条 | 轨道与填充分别绑定底图，保留可变宽度的填充节点。不要把数值、进度状态或倒计时画进底图。 |
| 多层静态装饰 | 宝箱的箱盖、锁扣、饰带和投影放入皮肤图层。界面树只留一个宝箱宿主，不逐个复制装饰零件。 |
| 纯布局容器、动态文字、独立物品图片 | 不强绑皮肤。独立图标用 ImageLabel，调用 `ui.skins.setRole(id, "icon")` 标记，传 nil 清除。图标下的卡槽仍用皮肤。 |

## 制作和修改

以下 ui.skins 调用属于兼容 Luau 制作片段。通过 uie.execute 将片段作为字符串传给 `editor.ui:author(source,{dryRun=true})`，确认后去掉 dryRun 执行。新制作优先按脚本 API 使用 editor.ui:setImage。下面示例适用于已有两个卡片宿主且库中没有合适底板的情况。将 cardA 和 cardB 换成实际节点 ID。

```lua
local skin = ui.skins.create({name="海岛卡片", width=260, height=364})
local face = skin.nodes.create("Frame", {name="底板", properties={
    Size=UDim2.fromScale(1,1), BackgroundColor3=Color3.fromHex("#203456")
}})
skin.nodes.create("UICorner", {parentId=face.id, properties={CornerRadius=UDim.new(0,24)}})
local imageId = skin.setSource("底图", face.id)
for _, id in ipairs({cardA, cardB}) do
    ui.skins.bind(id, skin.id, {{key="base", imageId=imageId}})
end
```

每个宿主只用一个 base，省略 field。原界面重做时先核对脚本引用、动作和子节点，保留业务节点，移除已被皮肤接管的纯装饰。用 `ui.skins.getBinding(id)` 查当前绑定，用 `ui.skins.getBindings(skinId)` 查影响范围。仅改一个引用时，优先复用合适皮肤，或用 `local copy, ids = ui.skins.duplicate(skinId, name)` 派生，使用 `ids[oldImageId]` 重新绑定该节点。引用扫描不完整时不要直接覆盖共享源。

## 验收与保存

1. 检查整页背景、面板、卡片、按钮、轨道、填充和装饰，逐项列出未绑底图的可见装饰及原因。核对重复控件是否实际共享同一皮肤和图片。布局、文字与内容图单独统计。
2. 用 `editor.images.preview(key)` 按实际尺寸抽查，再用 `editor.ui:screenshot("设计")` 检查整屏。修改布局后重新查询引用，仅在 sizeAvailable 为真时读取 size。检查小尺寸圆角、文字对比、裁切与遮挡。
3. 用 Lua 5.4 和 Click 验证可点击、禁用及状态变化。模拟预览只操作示例数据。停止运行后保存，已绑定的当前界面调用 `editor.ui:save()`，核对返回的 documentId 和当前 dirty。重开后复核绑定、动作和截图。报告共享情况与例外，未经要求不导出到游戏。
