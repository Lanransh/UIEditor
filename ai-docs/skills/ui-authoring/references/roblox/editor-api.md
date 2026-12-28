# Roblox 制作片段

外层使用[脚本 API](../../../ui-script-api/SKILL.md)。下面 ui 命名空间仅在 Luau 制作片段内部有效。把片段作为字符串传给 `editor.ui:author(source,{label="制作",dryRun=true})`。先查 `editor.project.capabilities({className="Frame"})`，试跑后去掉 dryRun 正式执行。

## 节点与源码

| API | 行为 |
| --- | --- |
| `ui.root.id` | 当前固定根 ID |
| `ui.projectType / ui.capabilities` | 当前工程与脚本能力 |
| `ui.nodes.get(id)` | 节点快照，不能通过直接修改快照写入文档 |
| `ui.nodes.children(id)` | 直属子节点快照数组 |
| `ui.nodes.find(options)` | 分页查询，返回 nodes、total、nextOffset |
| `ui.nodes.create(className, {parentId?,name?,properties?})` | 创建并返回节点快照，父节点缺省为根 |
| `ui.nodes.setProperties(id, properties)` | 更新传入属性，其他属性保留 |
| `ui.assets.apply(nodeId, assetId)` | 将图片库资产应用到节点 |
| `ui.nodes.rename(id, name)` | 修改名称 |
| `ui.nodes.reparent(id, parentId)` | 移到父节点末尾，禁止根操作和层级环 |
| `ui.nodes.duplicate(id, parentId?)` | 复制子树并生成新 ID，缺省在原父节点末尾 |
| `ui.nodes.remove(id)` | 删除子树，禁止删除根 |
| `ui.scripts.get(kind)` | 读取 source 或 integration 源码 |
| `ui.scripts.set(kind, source)` | 替换一份源码，和节点变更一起提交 |

属性支持 UDim.new、UDim2.new/fromScale/fromOffset、Vector2.new、Color3.new/fromRGB/fromHex、Enum，以及现有 JSON 属性形式。没有隐式像素与 Scale 换算。

平铺图用 ImageLabel，ScaleType 设为 Enum.ScaleType.Tile，TileSize 取风格规定的值。Image 使用 Roblox 资源 ID，本地预览通过图片库绑定。

`find` 采用名称 exact/contains、className、parentId、recursive、offset、limit。默认递归，默认 50 条，最多 200 条。过滤条件取交集。parentId 指定时不包含父节点自身；recursive=false 只查直属子节点。

## 外层查询与文件

用 `editor.ui:tree({depth=2,maxNodes=80})` 定位子树。通过 `editor.templates.list()` 分页选模板，再用 `editor.ui:fromTemplate(ref)` 制作副本。图片用 `editor.assets.search(query)` 核实，缺少时用 `editor.assets.import(path)` 导入。导入独立保存，上传与配置另行核实。

用 `editor.documents.rename(ref,name)` 改名。仅经授权用 `editor.documents.delete(ref)` 删除存档及配套脚本，无法通过文档历史撤销。

运行中禁止制作和历史操作。停止后才能修改。普通运行属性变化不会写回设计文档。

每份 UI 单独存放，例如 interfaces/OnlineRewardUI/ 下包含同名 .json（version=4）、.view.luau（source）与 .example.luau（integration）。导出只包含 View。通过文件工具修改脚本后，运行、保存或重开会读取磁盘更新；同一部分在两侧均有修改时报冲突。

改名后普通保存会同步改名目录和三个文件，保留文档与节点 ID。发生命名冲突时拒绝覆盖；撤销名称后再次保存可改回文件名。类名、脚本引用和 ScreenGui 名称独立管理。
