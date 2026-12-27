# UIEditor · Mini 工程规范

本文件适用于所有 Mini 工程；通用规则与 MCP 文档读取入口遵循同目录 `AGENTS.md`。

- 确认 `project.json` 的 `mode` 为 `mini`，操作前核对 UIEditor 当前工程路径与本工作区一致。
- Mini 工程从空白工作区开始，不使用也不复制 Roblox、蛋仔的模板风格、平台文档或本地技能，不套用其他平台的节点和运行规则。
- 通过 `uie.execute` 先核对 `editor.project.capabilities()` 返回的当前能力与限制，再按实际接口制作和预览。外层脚本使用 Lua 5.4，旧 Luau 制作片段传给 `editor.ui:author(source)`。运行预览使用 Lua 5.4，普通按钮由 Click 事件触发。
- 新界面用 `editor.ui:setImage(key,source)` 登记图片，再用 `node:setImage(key)` 选择静态底图。普通图片与程序贴图的英文 Key 不得重名。Mini 仅支持静态底图，动态取图需另行验证。
- 以下为兼容制作片段。工程皮肤使用 ui-skin v1。先查项目样式与 ui.skins.list，Frame、ImageLabel、ImageButton、TextButton 只用一张底图，调用 `ui.skins.bind(id, skin.id, {{key="base", imageId=imageId}})`。不填写 field，保留动态文字、动作和子节点。图片用途通过 `ui.skins.setRole(id, "icon")` 设置，传 nil 清除。先 dryRun，再提交并用 editor.skins.preview 和整屏截图复查。
- `ui.skins.getBindings(skinId)` 的每条引用仅在 `sizeAvailable` 为真时提供像素尺寸 `size.x`、`size.y`。脚本修改界面节点属性或层级后，工作副本尺寸暂不可用，提交后重新查询。
- Mini 导出会维护游戏项目中的节点、贴图、展示模块和客户端接入文件，具体范围以当前编辑器的 Mini 导出结果为准。`mini-node-batches.json` 保存导出批次和节点编号映射，随工程共享；重复导出不覆盖游戏维护的业务组件修改。
- 交付时说明已保存位置、导出范围和验证方式；App 内预览与导出结果不能替代游戏客户端中的实际显示和业务验证。
