# 工程与存档

工程用 UUID 或已登记工作区的绝对路径。存档引用含 projectId、library、documentId，项目库为 project，模板库为 templates。列表按 offset=0、limit=50 起步，最多 200 条，返回 items、total、nextOffset。前台模板明确选择 edit 或 copy。后台默认只读打开项目界面。后台项目模板用 `ref:open({project=path,library="templates",name="标题栏"})`，支持运行、截图、停止和重载。即使对象可写，模板也仅允许 read，不支持后台编辑或另存模板。指定 writable=true 后才可新建或编辑，后台不提供平台导出。被后台占用的存档改名或删除前先关闭对应对象。

```lua
local u=editor.ui
return {state=u:state(),binding=u:document(),files=editor.documents.list({limit=10})}
```

| 调用 | 参数、约束与结果 |
|---|---|
| `editor.ui` | 只读属性，返回前台 UI 实例 |
| `editor.createUI(name, options?)` | 非空唯一对象名，保留 main。options 为 `{writable?,project?}`，默认只读。返回空 UI，重复名称报错 |
| `editor.getUI(name)` | 按名称取得自己的后台对象，缺失返回 nil |
| `editor.listUIs()` | 返回主对象及本客户端后台对象的状态摘要数组 |
| `editor.help(topic?)` | 不传列目录，传类型或方法名如 UI.open，返回对应参考和示例 |
| `editor.state()` | 返回 Hub 或工作台状态、当前工程、活动页、选中节点 ID、忙碌标记、当前及最近 AI 操作和后台实例数 |
| `editor.diagnostics(options?)` | 补充工作台诊断。options.consoleCursor 为可选的上次控制台游标，返回 App 控制台记录、下一游标和截断标记。各 UI 的运行日志仍通过 ui:logs 查询 |
| `editor.project.current()` | 返回前台工程 ID、路径、名称、平台，Hub 返回 nil |
| `editor.project.list()` | 返回当前及最近工程、不可用记录和重复 ID 问题 |
| `editor.project.open(path, options?)` | 按绝对路径打开已有工作区。同工程复用。options.minimized 默认 false，显示或恢复窗口，传 true 可最小化。返回工程信息和实际窗口状态。切换前检查未保存内容和运行状态 |
| `editor.project.capabilities(options?)` | `{project?,className?,detail?}`，detail 默认 summary，可选 full。返回平台支持的节点、属性、父子约束和运行能力 |
| `editor.documents.list(options?)` | `{project?,library?,offset?,limit?}`，分页返回存档引用、名称、路径和异常信息，不加载画布 |
| `editor.documents.rename(ref, newName)` | DocRef 和非空新名称，返回改名后的存档信息 |
| `editor.documents.delete(ref)` | 只接收精确 DocRef，删除文件组，拒绝仅凭名称删除 |
| `ui:state()` | 返回对象名、工程、平台、writable、存档引用或 nil、名称、dirty、revision、mode（empty/editing/running）、当前视图 nodeCount、width、height |
| `ui:resolution()` | 返回当前设计分辨率 `{width,height}`，正整数像素，未打开界面时返回 nil |
| `ui:document()` | 返回绑定的 DocRef，草稿或空对象返回 nil |
| `ui:new(name)` | 在所属工程创建指定名称的空白草稿，使用该工程新建界面的画布设置 |
| `ui:open(target, options?)` | 按 Target 打开，返回 state。options.mode 可选 edit 原件、copy 未绑定副本或 read 只读快照。一般按对象写权限默认 edit 或 read，模板须明确模式。前台跨工程先显式 project.open |
| `ui:fromTemplate(target, name?)` | 在模板库按名称或引用创建未绑定副本，可传草稿名，默认沿用模板名。等价于按 copy 打开模板 |
| `ui:reload()` | 重读已绑定存档，返回 state。草稿无来源时拒绝 |
| `ui:save()` | 新建或更新当前存档，返回 DocRef。运行副本不写入 |
| `ui:saveAs(name)` | 按新名称保存到所属工程项目库并改绑，返回新 DocRef |
| `ui:close(options?)` | 解除绑定并清空内容。options.discardChanges 默认 false，显式 true 只丢弃本会话未保存的修改，不删除存档，不绕过运行中或会话已切换检查 |
| `ui:destroy()` | 仅后台可用，释放窗口、运行时和对象名 |
| `ui:undo()` / `ui:redo()` | 各回退或恢复一条设计历史，返回是否发生变化 |
| `ui:edit(label, fn, options?)` | label 为历史说明，fn 为无参同步编辑函数。options.dryRun 默认 false，设为 true 仅校验。返回 changed、operationCount、revision |
| `ui:getScript(kind)` | kind 为 source 或 integration，返回对应交互或接入源码文本 |
| `ui:setScript(kind, source)` | 同上选择脚本，source 为完整源码，进入设计历史 |
| `ui:export(options?)` | 默认以当前设计为目标，蛋仔默认仅预检。返回平台导出结果、诊断及任务 ID（如有）。平台参数见下文 |
| `ui:author(source, options?)` | 在前台执行兼容 Luau 制作片段，支持 label、dryRun，返回日志和改动摘要 |
