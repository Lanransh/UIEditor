# 节点与布局

查询读取当前视图。用 ui:resolution() 取得 width 和 height。创建或修改先核对平台属性，运行中停止后才能编辑。属性表只传实际属性，创建时可额外传 name。布局使用平台定义的 Scale 和 Offset。

```lua
local u=editor.ui
local node=assert(u:root())
return {id=node:id(),tree=node:tree({depth=2,maxNodes=80})}
```

已知层级时一次查完，避免中间节点为空导致链式调用报错。Lua 返回表中的 nil 字段会消失，需表示是否存在时单独返回布尔值。

```lua
local icon = editor.ui:find("Templates.SignInBoxTemplateImg.EggIconBox.RewardIconImg")
return {found=icon~=nil, iconSize=icon and icon:get("Size")}
```

| 调用 | 参数、约束与结果 |
|---|---|
| `ui:root()` | 取得根节点句柄 |
| `ui:get(id)` | 按稳定节点 ID 查找节点 |
| `ui:find(nameOrPath)` / `node:find(nameOrPath)` | 全树或当前节点的后代中优先精确匹配完整名称（兼容含点名称）。否则按点分路径，首段递归查找，后续段仅匹配直接子节点。无匹配返回 `nil`，完整结果重名时报错，用 ID 消歧 |
| `ui:findAll(filter?)` | 返回句柄数组。按名用 `u:findAll({name="UpgradeBtn"})`，不能直接传字符串。可传 name、className、parentId，条件取交集。match 默认 exact，可选 contains。recursive 默认 true |
| `ui:tree(options?)` / `node:tree(options?)` | 返回全树或子树快照。depth 为展开层数，0 仅根，maxNodes 为正整数上限。省略按宿主预算展开，截断时标明未展开位置 |
| `ui:create(className, init?)` / `node:create(className, init?)` | 在根或指定父节点下创建，返回新句柄。className 为平台类型，init.name 为可选名称，其余键为平台属性 |
| `node:id()` / `node:name()` | 分别返回稳定 ID、当前名称 |
| `node:rect()` | 读取布局后的画布矩形 `{x,y,width,height}`，使用与 Point 相同的设计像素坐标。没有可用布局时返回 nil。矩形不代表节点可见或未被遮挡 |
| `node:parent()` | 返回父节点，根返回 nil |
| `node:children()` / `node:descendants()` | 按树序返回直接子节点或全部后代句柄数组 |
| `node:get(key)` / `node:properties()` | 按属性名取值或获取完整属性表，布局保留 Scale/Offset |
| `node:set(key, value)` / `node:set(patch)` | 写一个属性或按键值表批量更新，只修改指定字段，值须符合平台类型 |
| `node:rename(name)` | 修改节点名称，保持节点 ID |
| `node:clone()` | 同父级复制子树，分配新 ID，返回副本根 |
| `node:moveTo(parent)` | 移到同一界面的目标父节点句柄下，检查循环及平台父子约束 |
| `node:delete()` | 删除节点及后代，禁止删除固定根 |
| `node:insertStyle(name)` | 按所属工程样式名插入带新 ID 的子树，返回新根，不附带脚本 |
