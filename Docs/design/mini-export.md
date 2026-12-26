# MiniStudio 工程导出

创建 Mini 工程时选择游戏项目根目录，编辑器在其中建立 `UIEditorWorkspace`。点击「导出」一次写入当前界面的节点、贴图、展示模块和客户端接入文件。节点写入同级的 `Code/ServiceNodes/StarterGui/<界面名>.json` 和同名子树目录，PNG 和纹理元数据写入 `Assets/UI/UIEditor/<界面名>/`。游戏里其他界面仍可引用原有 Figma 贴图。编辑器同步维护 StarterGui 和子树的 `childrenIndex`，每行格式为 `NodeId;名称`。首次导出遇到已有同名界面或资源目录会提示冲突。重复导出会替换该界面的节点子树和编辑器贴图目录。

底图按显式绑定生成。Frame、ImageLabel、ImageButton、TextButton 支持一张工程皮肤底图，绑定键固定为 `base`，省略 field。使用设计布局的最终尺寸向上取整。未绑定节点仅绘制自身，TitleBox 和 CloseBtn 同样保留独立子层。宿主文字独立导出，以 UITextLabel 保存文案、字号、颜色、对齐与已启用的文字描边。带文字的按钮清空自身标题。隐藏节点保留层级和初始 Visible，隐藏模板的图片在独立预览窗口烘焙。布局使用设计画布尺寸计算。带 UIListLayout 或 UIGridLayout 的 ScrollingFrame 输出为原生 UIList。

完全透明的 CanvasGroup 跳过整棵子树。滚动视口、CanvasGroup 和开启 ClipsDescendants 的容器如果包含独立导出的子节点，工作台和 MCP 导出结果会列出受影响的容器，提示越界内容可能显示。半透明 CanvasGroup 的独立子节点也会收到整组透明度提示。

工作区的 `mini-node-batches.json` 按导出根名称保存批次和节点编号映射，请随工程共享。批次 11 至 99 各含 100 个编号。节点和自动生成的文字标签分别按设计节点 ID 复用编号。插入、重排和隐藏节点保留原映射，容量不足时追加批次。旧记录只有批次范围，升级后首次导出按当时的节点顺序建立映射；需要延续原编号时，应先用之前导出的界面版本导出一次。烘焙失败保留上次导出的文件和记录。

分配编号时检查游戏项目 `Code/ServiceNodes` 中已有节点和索引。首次成功导出后，批次记录将输出名称绑定到文档 ID。其他文档使用相同输出名称时须改名。旧记录缺少文档 ID 时，下一次导出会要求确认归属。

隐藏模板中的自适应文字也使用设计快照的布局尺寸和字号约束计算。原生 UIList 保留背景色和透明度；圆角、渐变和描边等无法保留的装饰会列入导出提示。

## 在线奖励

打开名为 `OnlineRewardUI` 的设计后直接点「导出」。编辑器自动使用在线奖励的约定，把面板的 CloseBtn 绑定到关闭动作，把奖励模板的 ClaimBtn 绑定到领取当前档位。已显式保存自定义动作的旧设计沿用其绑定。导出器按最终节点名检查下列相对路径，生成的 Lua 模块保存对应引用。

- 面板位于 `PopupPanelImg`，包含 `CloseBtn` 和 `ContentImg`。
- 内容节点包含 `OnlineStatusImg/OnlineTimeValueTxt`、原生列表 `RewardList` 和初始隐藏的同级模板 `RewardItemTemplate`。
- 模板包含 `MilestoneTxt`、`RewardAmountTxt`、`RewardIconImg` 和 `ClaimBtn/ClaimTxt`。领取按钮直接带文字时，导出器创建 ClaimTxt。

首次接入 Y3 参考版本时，编辑器可以在确认后接管同名界面和贴图目录。需要迁移已有的 `COnlineRewardUICompClass.lua` 时，会单独显示组件路径并要求确认；取消会终止整次导出。玩家数据监听、跨天计时、奖励图标选择和 `C2S_ClaimOnlineReward(milestoneIndex)` 由游戏组件维护。后续导出只刷新界面、贴图及生成的展示模块。

已自定义的组件由游戏作者接入。通过 `require(script.Parent:WaitForChild("OnlineRewardUIView"))` 加载展示模块，再以 `View.new(function(action, milestoneIndex) ... end)` 创建实例。组件将 `close` 交给自己的 Hide，将 `claim` 和档位索引交给已有领取方法。每个配置档位调用一次 `view:AddReward(index, milestoneText, amountText)`，用返回的图标节点设置奖励图片。打开界面和数据更新时调用 `view:SetOnlineTime(text)`、`view:UpdateReward(index, claimed, remainingSeconds)`。展示模块提供 Show、Hide 和 Destroy，负责显隐、按钮状态、倒计时与连接清理。

## 自定义界面

选中需要响应业务点击的按钮后填写「Mini 点击动作」。界面保存动作名称和稳定节点 ID。点击「导出」生成 `<界面名>View.lua`，位于 `Code/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain/UI/`。同名 ModuleScript JSON 和目录 childrenIndex 随 Lua 一起写入。没有绑定按钮的界面也会生成支持数据刷新的展示模块。

对于新界面，首次导出按 Y3 客户端结构创建 `C<界面名>CompClass.lua` 和对应节点，在 ClientMain 加载模块并在玩家对象构造函数中挂载组件。这个组件归游戏维护。组件的 `Show(state)` 和 `Render(state)` 接受以设计节点 ID 为键的表，按需提供 `text`、`icon`、`visible`、`enabled`。游戏在 `OnUIAction(action, nodeId)` 中接收已绑定动作并处理业务。重复导出保留组件修改及已有挂载。
