# 制作 API

蛋仔工程使用世界编辑器状态同步（SE）。App 通过 UIEditor MCP 编辑 eggy-ui 设计，不直接导出原生节点。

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

## 在世界编辑器中制作原生节点

本机官方技能 eggy-se-ui-dev 负责区分编辑态、客户端和试玩。以下 CLI 与 EUIService 仅用于原生地图操作。

按 eggy-se-editor-cli 用 `editor-instances list` 核对地图。多实例时显式指定 `--editor-instance`，用 `status` 确认 `editor_mode` 为 `se`。地图、关卡或画布归属不明时先确认。
按 eggy-editor-eui-ops-se 查当前版本的 editor-eui-api.md 和 eui-node-property.md。CLI 缺失时继续能独立完成的检查。

## 节点与源码

- `editor:GetService("EUIService")`：先检查 IsInEUIEditMode，必要时调用 OpenEUIEditor 并检查结果。编辑器未打开时 GetDescendants 可能返回空表。
- `eui:GetDescendants()`：核对 GetFullPath、GetParent、GetName 和 GetUnitType。同名时逐层消歧，不能仅凭 FindFirstChild 的首个结果写入。
- `eui:SwitchCanvas(canvas)`：传入已核实的普通画布节点，检查返回值。场景画布按官方流程单独处理。
- `eui:CreateEUINode(unitType, parent, pos, size, name)`：父节点先于子节点，位置与尺寸用 Vector2.New。创建返回 nil 时停止该分支。再次执行先查已有节点，匹配归属和类型后就地更新。
- `node:GetEditableProperties()`：核对可编辑属性名。按属性表设置，例如 `node:SetProperty("Position", {100.0, 200.0})`，检查返回值并用 GetProperty 读回。Position 表示锚点在父节点局部空间的位置，左下为原点，Y 向上。
- `EUILayout` 用于分组，`EUIImage` 用于底板。设计时检查 Anchor、Size、适配边距、LocalZOrder、触摸和吞触。分辨率切换后检查窄屏碰撞、长屏分散和文字裁切。
- App 交互脚本与接入脚本分别保存在同目录的 .view.luau 和 .example.luau。后缀沿用文件协议，内容按 Lua 5.4 执行。先确认编辑器未保存内容，避免互相覆盖。

## 读取已保存的界面与图片

1. 项目 UI 从 interfaces/ 打开，模板从 styles/templates/ 查看。核对目录、节点树和脚本，不凭展示名称或缩略图定位。
2. 官方图片使用已核实的 `official://image/` 地址。核对节点、用途、比例和资源权限。App 占位与原生加载分别验收。

## 导入本地图片

App 可在 `EUIImage.Image` 使用已获授权的小型 PNG 预览图（`data:image/png;base64,...`），
保持比例居中显示。此值仅用于 App 预览，不传给原生 API。接入地图前逐项换成核实的蛋仔图片地址。

缺少可用地址时保留可替换的图片节点，记录资源缺口。不要将本机路径或 `builtin:eggy:stud` 传给原生 API。App 的 Stud 使用小图平铺；地图中换用已核实的纹理，缺失时保留底色、高光和压边并说明差异。

## 运行时测试列表

- 在运行副本中查询列表 ID。用 `uie.runtime.drag` 模拟手指滑动，例如从 `{x:0.5,y:0.9}` 拖到 `{x:0.5,y:0.1}`。坐标以节点左上角为原点，向下为正。起点必须落在可见目标或其子节点上。
- 用 `uie.runtime.scroll` 的 `to` 或 `delta` 直接定位已开启滚动的 EUIListView。纵向用 y，横向用 x，单位是内容像素。用返回的 position、range 或 `uie.debug.get_diagnostics` 的 `interaction.lists` 核对实际位置和范围。
- `uie.runtime.click` 按 ID 触发逻辑。可见节点未开启 TouchEnabled 或已禁用时，返回 `dispatched=false` 和 `reason="disabled"`。验证玩家能否点到时，还需检查滚动后目标的位置、裁切和遮挡。

## 历史、文件与运行边界

- 模板原件默认只读。保留现有节点 ID 和任务外属性，运行时节点不写回设计。
- 停止预览后保存，重开检查节点、图片与两份脚本。原生操作另行读回、截图和试玩，保留其他地图节点与业务脚本。
