# 图片与样式

资源图片和程序图片统一用 `ui:setImage` 登记，Key 属于当前 UI。新建程序图片传制作函数，局部修改用 `ui:editImage`。返回值中的 `kind="skin"` 和 `skinId` 表示程序图片及其源，交付时按图片说明，无需另建一套皮肤。

蛋仔中通过脚本新建 EUIImage 时 Color 默认为白色，新建 EUIButton 时三态染色默认为白色，ButtonText 为空。显式属性优先，已有节点绑定图片时保留原属性。

同一 UI 内 Key 唯一，使用英文，按大小写匹配。资源图片与程序图片不能使用相同 Key，同类型可以更新。node:setImage(key,field?) 在可显示图片的节点上设置静态字段，nil 解除。蛋仔按钮可用 NormalImage、PressImage、DisableImage。可用 ui:resources({view="runtime"}) 读取运行时图片字段。素材、模板和程序图片列表按 offset、limit 分页。图片路径相对当前项目图片库，永久库用 ID。复制目前支持已登记 Roblox 工程到蛋仔。导入适用于 Roblox 和 Mini。

```lua
local u=editor.ui
return {keys=u:getImages(),uses=u:resources(),assets=editor.assets.list({folder=""})}
```

| 调用 | 参数、约束与结果 |
|---|---|
| `ui:setImage(key, path)` | path 为当前 UI 所属工程图片库内含扩展名的相对路径，如 `Icons/Coin.png`。按完整路径解析唯一资产，返回含 key、kind、assetId 的绑定快照 |
| `ui:setImage(key, assetId)` | 已知项目库或永久库的资产 ID 时可直接传入，返回与按路径登记相同的快照 |
| `ui:setImage(key, build, size?)` | build 为同步制作函数，接收临时画布 canvas，返回一个可绘制的 Roblox UI 节点。整棵子树生成一张图。size 为 `{width,height}`，各为 1–4096 的整数像素，省略时要求返回节点具有明确的正整数固定像素宽高。成功返回含 key、skinId、imageId、尺寸的绑定快照 |
| `ui:setImage(key, source, size?)` | 同一方法的复用形式。已有程序图片时传 `{skinId,imageId}`，无需重建。尺寸默认采用源设计尺寸，不同烘焙尺寸分别登记 |
| `ui:editImage(key, callback)` | 局部修改已登记的程序图片。同步调用 callback(root)，传入当前输出图的可编辑根节点，无需返回节点。保留 key 和尺寸，返回是否有变化。键不存在或指向资源图片时报错 |
| `ui:getImage(key)` | 返回单条绑定快照，含 key、kind（image 或 skin）和对应来源参数，未登记返回 nil |
| `ui:getImages()` | 返回根节点的全部绑定快照数组，包括只供动态脚本使用的键，无需运行或遍历控件 |
| `ui:removeImage(key)` | 先解除静态字段，另查脚本动态引用。删除返回 true，未登记返回 false，仍有静态引用时报错。保留素材文件 |
| `ui:editSkin(skinId,imageId,fn)` | 明确需要修改共享源时才调用。fn(root) 只编辑该图层树，返回是否有变化 |
| `editor.assets.folders(options?)` | `{project?,library?,folder?}`，library 为 project（默认）或 permanent。folder 为库内相对目录，默认根。返回子目录列表 |
| `editor.assets.list(options?)` | 同上加分页参数，返回目录内图片 ID、名称、路径与平台映射摘要 |
| `editor.assets.search(query, options?)` | query 为搜索文本，范围和分页同 list，递归查找匹配图片 |
| `editor.assets.get(id, options?)` | 按图片 ID 及可选 project、library 获取元数据、标签、平台 ID 和预览可用性 |
| `editor.assets.preview(id, options?)` | 定位同 get，返回实际图片预览 |
| `editor.assets.import(path, options?)` | path 为本机图片文件路径，options.library 指定目标库，默认项目库。返回导入的图片信息 |
| `editor.assets.configure(id, patch)` | 按 ID 更新当前工程图片，patch 可含 name、tags、robloxId 字符串，省略字段保持原值。返回更新后的元数据 |
| `editor.assets.copy(id, options)` | id 为来源图片 ID，options.project 必填，指定来源工程。复制到当前工程并返回目标图片信息 |
| `editor.templates.list(options?)` | 按 project 和分页参数列出 templates 库的完整 UI，复用 documents.list |
| `editor.templates.get(target)` / `editor.templates.preview(target)` | 按模板名或模板引用读取已保存设计快照或返回预览图，不激活原件 |
| `editor.styles.list(options?)` | options.project 可选，返回项目样式名称、根节点名和类型 |
| `editor.styles.get(name, options?)` / `editor.styles.preview(name, options?)` | 按样式名和可选 project 返回可复用子树快照或预览图 |
| `editor.styles.save(name, node)` | 用当前工程的节点句柄保存命名子树。重名拒绝，引用的程序图片草稿需先保存。返回样式摘要 |
| `editor.skins.list(options?)` | `{project?,query?,offset?,limit?}`，按关键词分页查询程序图片，区分草稿和已保存版本。检查返回的 errors，损坏或不支持的文件会单独报告，不影响其余条目 |
| `editor.skins.get(id, options?)` | 按程序图片源 ID 和可选 project 返回样式定义、设计尺寸及输出图片清单 |
| `editor.skins.preview(id, options?)` | 可传 project、imageId、width、height。默认按设计尺寸预览全部输出，指定尺寸时成对提供正整数像素。返回 PNG 预览 |
| `ui:skinUses(skinId)` | 按所属工程的程序图片源 ID 查询共享范围，返回 uses、complete、errors。uses 列出存档、根节点资源键和输出图 ID，当前界面以未保存设计为准。扫描不完整时不能断定没有其他引用 |
| `node:setImage(key, field?)` | 选择静态字段，默认取首个支持字段。传 nil 清除 |
| `ui:resources(options?)` | view 默认为 design，返回 images、skins 和 issues，runtime 要求已运行 |
