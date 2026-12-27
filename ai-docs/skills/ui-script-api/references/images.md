# 图片与样式

程序贴图示例见[绘制指南](skin-art.md)。回调内 ImageLabel 使用 imageAssetId，Offset 取整数，满幅根描边向内绘制。

工程图片统一从 `editor.images` 查询。列表中的 key 是工程图片 Key，kind 为 file（文件图片）或 procedural（程序图片）。`u:getImages()` 只列当前 UI 登记，sourceKey 对应工程图片，key 对应界面上的取图名。查引用、预览和删除请用 sourceKey。

蛋仔中通过脚本新建 EUIImage 时 Color 默认为白色，新建 EUIButton 时三态染色默认为白色，ButtonText 为空。显式属性优先，已有节点绑定图片时保留原属性。

蛋仔工程的项目图片和程序贴图用文件名去掉最后一个扩展名作为 Key，目录不参与。不同文件不能占用同一 Key，同一文件可跨界面复用。优先用脚本创建，避免手写文件。先检查冲突，登记时按列表返回的 key 原样填写。存量界面的旧登记保留。其他平台使用界面内唯一的英文 Key。

node:setImage(key,field?) 在可显示图片的节点上设置静态字段，nil 解除。蛋仔按钮可用 NormalImage、PressImage、DisableImage。可用 ui:resources({view="runtime"}) 读取运行时图片字段。素材、模板和程序图片列表按 offset、limit 分页。图片路径相对当前项目图片库，永久库用 ID。复制目前支持已登记 Roblox 工程到蛋仔。导入适用于 Roblox 和 Mini。

```lua
local u=editor.ui
return {page=u:getImages(),project=editor.images.list(),conflicts=editor.images.conflicts()}
```

| 调用 | 参数、约束与结果 |
|---|---|
| `ui:setImage(key, path)` | path 为当前 UI 所属工程图片库内含扩展名的相对路径，如 `Icons/Coin.png`。按完整路径解析唯一资产，返回含 key、kind、assetId 的绑定快照 |
| `ui:setImage(key, assetId)` | 已知项目库或永久库的资产 ID 时可直接传入，返回与按路径登记相同的快照 |
| `ui:setImage(key, build, size?)` | build 为同步制作函数，接收临时画布 canvas，返回一个可绘制的 Roblox UI 节点。整棵子树生成一张图。size 为 `{width,height}`，各为 1–4096 的整数像素，省略时要求返回节点具有明确的正整数固定像素宽高。返回 key、kind 和尺寸 |
| `ui:setImage(key, options?, size?)` | 按工程 Key 复用图片。文件图片和单输出程序图片直接用 ui:setImage(key)。多个输出传 {output="名称"}，名称见 outputs。程序图片可指定烘焙尺寸 |
| `ui:editImage(key, callback)` | 局部修改已登记的程序图片。同步调用 callback(root)，传入当前输出图的可编辑根节点，无需返回节点。保留 key 和尺寸，返回是否有变化。键不存在或指向资源图片时报错 |
| `ui:getImage(key)` | 返回单条绑定快照，含 key、kind（file 或 procedural）和对应来源参数，未登记返回 nil |
| `ui:getImages()` | 返回根节点的全部绑定快照数组，包括只供动态脚本使用的键，无需运行或遍历控件 |
| `ui:removeImage(key)` | 先解除静态字段，另查脚本动态引用。删除返回 true，未登记返回 false，仍有静态引用时报错。保留素材文件 |
| `ui:editSharedImage(key,fn,output?)` | 明确需要修改共享源时才调用。fn(root) 只编辑该图层树，返回是否有变化 |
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
| `editor.images.list(options?)` | 列出项目中可用的图片，支持 {project?,kind?,query?,offset?,limit?}。返回 items、total、nextOffset、errors。每项含 key、kind、name、path，程序图片另有 size 和输出名 outputs |
| `editor.images.get(key, options?)` | 按工程 Key 读取图片信息，找不到返回 nil。可指定 project |
| `editor.images.preview(key, options?)` | 两类图片均可预览。可指定 project，程序图片可指定 output 或成对传 width、height，默认预览全部输出 |
| `editor.images.conflicts(options?)` | 返回 count、conflicts、complete、errors。冲突按 Key 忽略大小写分组，selected 为选中文件，others 为其他候选。文件图片优先，同类按相对路径升序。遇到冲突先报告，不自行覆盖 |
| `editor.images.references(key, options?)` | 返回 count、uses、complete、errors。按界面登记或节点绑定计数，包含界面、模板、项目样式和程序图片源中的原图。当前工程用前台设计替换其存档，指定 project 时查磁盘。Key 不存在时报错，扫描不完整不能断定无引用 |
| `editor.images.delete(key)` | 只允许在可写界面标记删除无冲突、无引用的程序图片。先保存解除引用的界面，删除后用 ui:save() 落盘。文件图片由原图资产库管理 |
| `node:setImage(key, field?)` | 按 Key 直接绑定，未登记时自动登记。多个输出先用 ui:setImage 选定输出。默认取首个支持字段。传 nil 清除 |
| `ui:resources(options?)` | view 默认为 design，返回 images 和 issues，runtime 要求已运行 |
