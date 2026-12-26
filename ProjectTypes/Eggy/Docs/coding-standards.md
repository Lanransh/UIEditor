# UIEditor Lua 编码规范

- 四个空格缩进，一行一条语句。运算符两侧、逗号后留空格。分支、循环、函数、事件回调和较长的表用多行表示。
- 方法名用 PascalCase，局部变量用 lowerCamelCase，私有成员以 `_` 开头。未使用的形参或循环变量也用有含义的名称。
- 函数前用中文说明意图或约束，用 @param 标注实际形参、@return 标注返回值。事件回调就近注明动作和业务 ID。
- 新 source 从 CUIView 继承，在 BindControls 内从 self.Root 逐层调用 FindFirstChild，缺少必需节点时报告完整路径。integration 接收 `local root, View, owner = ...`。旧独立表保留原参数。可用方法见[运行接口](runtime-api.md)。
- 静态效果保存为设计节点与属性。用 TrackConnection 或连接表托管事件，Render 更新展示，接入层处理业务。
- 使用 UTF-8 和标准 Lua 5.4，避免全局状态。新版预览只允许 require 内置的 FShared、FCUICompClass 和 CUIView，不能读取业务模块或文件。
- 设计制作代码中的 ui、UDim2、Color3 和 Vector2.new 不用于运行脚本。即使扩展名是 .luau，也不写 Luau 类型标注、+= 或 continue。用标准 Lua 的 local、显式赋值和条件分支。运行接口不混用编辑时 EUIService、Roblox 实例或本地宿主工具。
- 按[展示与业务接入](presentation-contract.md)编写 source 和 integration，参考[脚本契约示例](script-contract-example.md)。
