# UIEditor Lua 编码规范

- 四个空格缩进，一行一条语句。运算符两侧、逗号后留空格。分支、循环、函数、事件回调和较长的表用多行表示。
- 方法名用 PascalCase，局部变量用 lowerCamelCase，私有成员以 `_` 开头。未使用的形参或循环变量也用有含义的名称。
- 函数前用中文说明意图或约束，用 @param 标注实际形参、@return 标注返回值。事件回调就近注明动作和业务 ID。
- 预览用 `local root = ...`，地图客户端从 `game:GetService("Players").LocalPlayer.PlayerGui.EuiManager:GetRootNode()` 取得根节点。用真实名称逐层调用 `FindFirstChild`，缺少必需节点时报告完整路径。例如 `panel:FindFirstChild("HintTxt")`。可用方法见[运行接口](runtime-api.md)。
- 静态效果保存为设计节点与属性。用 TrackConnection 或连接表托管事件，Render 更新展示，接入层处理业务。
- 预览脚本按 Lua 5.4 执行，使用 UTF-8 和标准 Lua 语法。使用 local，避免全局状态。App 不依赖 require、文件系统或地图全局对象。
- 地图按 eggy-se-lua-coding 和目标工程入口组织模块。client 与 server 不互相 require，common 不依赖两端私有模块，data 不反向依赖逻辑。不要直接编辑生成的资源与节点清单。
- 按[展示与业务接入](presentation-contract.md)编写 source 和 integration，参考[脚本契约示例](script-contract-example.md)。
