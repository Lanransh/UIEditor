# 蛋仔世界编辑器 UI（SE）

## 范围和继承

目标是世界编辑器的状态同步（SE）屏幕 UI。依据 SE SDK 的 EggyAPI.lua 类型声明，继承关系为 `Unit → EUINodeBase → 具体控件`。以下各行都是直接子类，表中分组用于复用属性定义，不表示原生类之间另有继承。

| 类型 | 主要职责和专属字段 |
|---|---|
| EUIRootNode | 由 PlayerGui.EuiManager:GetRootNode() 取得，文档唯一根 |
| EUILayout | 分组、ClippingEnabled |
| EUIImage | Image、Color |
| EUIButton | ButtonText、ButtonTextColor、ButtonTextFontSize、三态图片与颜色、Disabled |
| EUITextLabel、EUIRichTextLabel、EUISimpleRichTextLabel、EUIInputField | 共享 Text、FontSize、TextColor、描边和阴影，输入框另有 PlaceHolderText |
| EUIClippingNode | ClippingImage、Inverted、AlphaThreshold，编辑器不提供翻转 |
| EUIListView | 滚动容器，ScrollDirection、ScrollEnabled、ItemsMargin |
| EUIListLayout、EUIGridLayout、EUITableLayout | 自动排列直接子节点，网格另有 CellSize、CellPadding，表格按两级结构组织 |
| EUILoadingBar、EUIProgressTimer | Image、Color、Direction、Percent |
| EUIEffect | Effect、LoopPlay |

不在本次范围内的类型包括场景跟随 UI、摇杆、滑动条和三维视口。引擎 SDK 还包含这些类型，不能用编辑时可创建清单推断运行时的全部能力。

## 继承与父子关系

- Unit 提供身份和父子关系。设计树用稳定 ID 区分同名节点。Name 存在节点上，Parent 从树中推导。
- EUINodeBase 提供 Position、Size、Anchor、Scale、Rotation、Visible、Opacity、FlippedX/Y、LocalZOrder、LayoutOrder、适配约束、触摸属性和事件。每个实例独立持有属性值。父容器的变换和隐藏影响整个子树，不能把父级的触摸开关或层级数字复制给孩子。
- Position 指向父节点局部空间里的锚点，原点在左下角，Y 向上。设计画布用左上角原点，未变换时左边为 x − Anchor.x × 宽，顶部为父高 − y − (1 − Anchor.y) × 高。拖动需要逆变换到父空间，不能把屏幕像素直接写入 Position。
- LocalZOrder 管理同一父级内的绘制次序。LayoutOrder 用于自动布局。子树随所属分支排序，不能把所有后代按 LocalZOrder 全局排序。

## 设计画布和多分辨率预览

新建 SE 界面采用 1920 × 1080 逻辑画布。旧 1280 × 720 文档保留原尺寸和坐标，缺少的适配属性按关闭补齐。画布顶部可预览 1920 × 1080、2340 × 1080、1920 × 1440、1920 × 2254、1080 × 1920、1280 × 720。前述尺寸为逻辑尺寸，窗口缩放仅改变显示比例。切换预览不修改文件或撤销历史。运行中切换会重启脚本，清空临时状态，GetDeviceResolution() 和触摸坐标换算跟随预览画布。重新打开界面使用文件设计尺寸。

### 自适应布局

选中自由定位的普通节点，在属性栏按水平、垂直两轴分别选择靠边、居中、拉伸或自由。靠边会把对应的固定边距设为零，拉伸设置两边为零，居中设置锚点为父尺寸的 50%，自由关闭该轴约束。快捷操作可撤销。直接修改数值时使用下列 12 个 SDK 字段。

| 方向 | 模式 | 数值 |
|---|---|---|
| 左、右 | LeftAdaptMode、RightAdaptMode | LeftAdaption、RightAdaption |
| 下、上 | BottomAdaptMode、TopAdaptMode | BottomAdaption、TopAdaption |
| 水平、垂直锚点 | AnchorXAdaptMode、AnchorYAdaptMode | AnchorXAdaption、AnchorYAdaption |

- 边缘模式 0 关闭，1 固定逻辑像素，2 父级尺寸百分比。锚点模式 0 关闭，1 百分比。比例值 50 表示 50%，与节点自身的 Anchor 取值 0.5 区分。
- 同轴先计算边缘。单侧保持节点大小，双侧按父尺寸减两侧边距确定大小。没有边缘约束时才应用锚点比例。先算父级再算子级。计算使用变换前的 Size，不把 Scale 乘入边距。自动布局接管的节点按布局排列。
- 设计时拖拽或数值编辑位置、尺寸会按当前预览的父级尺寸反推生效中的约束。保存时恢复到设计尺寸计算。切换预览不会自动调整未设置约束的节点。整体缩放仍可通过脚本设置 Scale。
- [设计布局计算](../../Editor/src/editor/eggyAdapt.ts) 和 Lua 预览按同一组用例检查。运行时改父级尺寸或约束在回调结束时重新排版。两侧边距总和大于父尺寸时，SE 可返回负尺寸，App 对预览尺寸下限取 0，避免无效矩形。

[适配对照脚本](../../Editor/tests/eggy-adapt.lua) 在同一次 SE 试玩中创建 1920 × 1080、2340 × 1080 两个固定容器和一个跟随设备的容器。实测设备逻辑尺寸为 1920 × 2254。左侧固定 60，右侧 10% 的快捷栏在两个固定宽度下分别为 1668 和 2046。App 的 [回归测试](../../Editor/tests/eggy.test.ts) 对照固定边距、百分比、居中、拉伸及子级位置。固定容器对照不代表多台设备实测。

## 输入对照

设计时拖动修改文档并可撤销。运行时以按下位置开始一次触摸，移动和结束继续交给捕获的节点。对照测试分别记录 OnTouchBegan、OnTouchMoved、OnTouchEnded、OnClicked、Position，以及 UserInputService.InputBegan 的 gameProcessedEvent。

蛋仔的 [自动化输入](../../Editor/src/editor/eggyInput.ts) 和手动操作共用预览画布的命中、触摸和列表位移逻辑。拖动起点按当前节点的左上角归一化坐标定位，考虑实际画布缩放、节点变换和已滚动距离。起点未命中目标子树时返回 `not-hit`。SE 不发送鼠标悬停事件。目标或参数错误在发送触摸前返回，不关闭预览。脚本执行失败仍按运行会话规则处理。

`uie.runtime.click` 按 ID 触发事件。隐藏节点返回 `hidden`，可见但禁用或未开启触摸的节点返回 `disabled`，两种情况均不派发。批量操作在上一条命令的画面更新后再读取节点和滚动范围。

`uie.runtime.scroll` 直接定位已开启滚动的 EUIListView，`uie.runtime.drag` 模拟手指沿路径移动。列表按自身及祖先的逆变换将画布位移转换为局部位移，再沿滚动轴计算距离。列表位置保存在预览容器中，不写回界面定义。触摸已派发不保证列表发生位移，应比较 `interaction.lists` 中相应节点的实际 position 和 range。

检查重叠节点时，分别切换 TouchEnabled、SwallowTouchEnabled、TouchDragEnabled 和父级可见性。下层 UI 收到事件、引擎将输入标记为已处理、地图业务消费输入是三个独立观察结果。二维预览无法证明真实地图中的相机、射线或业务脚本是否响应。

## App 的实现范围

蛋仔工程进入共享工作台，使用独立的 `eggy-ui` 文档格式。内存版本为 3，落盘沿用版本 4 的 JSON 和同名 `.view.luau`、`.example.luau` 三文件组织。后缀沿用既有文件协议，脚本按 Lua 5.4 执行。打开时检查工程类型，保存和运行时按节点属性表校验，停止预览丢弃运行副本。

- [属性定义和布局](../../Editor/src/editor/eggy.ts) 支持上表 16 类节点。根节点只开放 Visible，普通节点以基类属性为起点。设计时新节点放在父级中央。列表和网格按 LayoutOrder 或名称排列，表格按插入顺序排列两级内容，按各列最大宽度和各行最大高度定位，不改变单元格尺寸。
- [画布](../../Editor/src/editor/EggyPreview.tsx) 用嵌套变换和局部堆叠顺序显示，按绘制面命中，考虑父级旋转、缩放和矩形裁剪。滚动列表支持滚轮和按住拖动。官方纯色色块 11017 用 Color 显示，图片优先使用本地预览，没有预览的其他图片 URI 和特效使用占位，遮罩使用矩形近似，输入框仅展示文本。两种富文本支持 GradientEnabled、GradientAngle 和 GradientColors（预览支持 2 到 8 个不透明颜色），0 度从上到下，90 度从左到右。尚未实现富文本内联标记。尚未模拟资源加载、粒子播放、原生输入法、滚动回弹或全部控件状态。
- [Lua 宿主](../../Editor/native/eggy.lua) 在独立 Worker 内执行两份脚本。交互脚本接收 root，接入脚本接收 root 和交互返回值。支持 World:CreateUnit、EuiManager:GetRootNode / GetDeviceResolution、Vector2.New、非透明 RGB 的 Color.New、节点属性、Parent、GetChildren、FindFirstChild、RemoveFromParent 和四种触摸/点击信号的 Connect / Disconnect。屏幕坐标转换按逻辑画布计算。宿主只模拟该子集，不能据此保证任意地图代码可直接运行。
- [运行会话](../../Editor/electron/runtime/eggy.ts) 按下时从前往后遍历命中节点，跳过隐藏分支和未启用触摸的节点，遇到吞触即停止。运行输出列出响应节点和吞触结果。移动超过 4 个逻辑像素时，预览抑制点击，可拖动的自由定位节点在父空间内更新位置。4 像素是本地预览阈值，未确认与客户端完全一致。布局管理的位置由布局决定。

## 图片和导出

项目图片直接读写游戏工程的 `ArtSource/UI`，原图和 `.eggy.meta` 一起移动。Kit 维护上传历史，编辑器根据当前原图的 SHA-256 读取匹配的地址。手填地址保存在 Meta 的 `uiImage` 字段，后续 Kit 发布新版本时以新回执为准。永久图片与内置 Stud 在共享图片目录的 `catalog.json` 里按工程 ID 和图片版本区分地址。Stud 使用内置原图，预览按 40 × 40 平铺。

节点的 `eggyImages` 按图片属性记录资产标识、地址、版本及可用的预览快照，按钮三态独立。原图丢失时提示使用位置，有效的同工程地址仍可导出，预览快照不能用于上传。内嵌 PNG 保留在原属性，上传地址随文档保存。仅导入图片不需要连接 Kit，上传成功后仍需确认导出。

[单页导出](../../Editor/src/editor/EggyDialogs.tsx) 使用当前设计内容，[批量导出](../../Editor/src/editor/BatchExportMenu.tsx) 顺序读取项目 UI 的已保存版本。主进程通过 [Kit 本机接口](../../Editor/electron/eggy-export.ts) 核对目标，发送界面名、设计尺寸、替换图片地址后的节点树和交互脚本。Stud 节点另带平铺标记。预览分辨率、运行副本、接入脚本和本地图片绑定不进入导出包。

断连后查询原任务。明确失败后重投使用新任务 ID 和原快照。批量遇到缺图会继续下一项，回执未知时暂停，停止队列不撤销已发出的写入。图片发布成功但保存失败时只补保存。Kit 返回写入成功后仍需用户在蛋仔世界编辑器保存地图。

[桌面测试](../../Editor/tests/eggy-export-smoke.mjs) 在 `Editor` 目录构建后运行 `node tests/eggy-export-smoke.mjs`，使用模拟 Kit 核对请求和恢复流程。SE 实际写入、原生撤销、保存重开与游戏脚本挂载需要单独验证。

### Stud 凸点问题（蛋仔端平铺待验证）

App 在 `EUIImage.Image` 为 `builtin:eggy:stud` 时，从左上角按 40 × 40 设计单位重复绘制透明小图。导出时，[图片转换逻辑](../../Editor/src/shared/eggyExport.ts) 把内置标识换成当前工程可用的图片地址，并在节点上附加 `stud: true`。直接把同一个上传地址填进普通图片的 `Image` 属性不会触发这个标记。导出包没有单独传递平铺尺寸，也不会为每个凸点创建节点。

图片上传成功只能说明有可用地址。[导出测试](../../Editor/tests/eggy-export.test.ts) 能确认地址和标记到达模拟 Kit，仍需核对 Kit 写入后 SE 如何绘制纹理。若整张小图被拉伸到控件大小，按钮越宽，凸点就越宽，和 App 的固定间距不一致。当前尚未确认发生差异的具体环节。

对照时，在同一界面给 80 × 40 和 180 × 40 的两个图片节点都选用内置「Stud 棋格」。预期前者横向显示两块完整纹理，后者显示四块半，右边缘裁切，凸点大小和间距相同。分别检查 App、SE 导入后和保存重开后的效果。若有差异，先核对导出节点的图片地址和 `stud` 标记，再检查 Kit 写入的平铺方式和尺寸。

## 星矿背包示例

[自动化测试](../../Editor/tests/eggy-project-smoke.mjs) 在测试工程的「交互脚本」页输入[示例脚本](../../Editor/src/editor/eggyInventory.lua)并运行。脚本面板不提供一键替换当前界面的入口。示例运行时生成 12 格背包、8 个矿石卡片、渐变标题和滚动记录。点按查看数量，拖到空格移动，拖到占用格交换，落点按卡片中心判断，放在格外归位。操作记录保留最近 10 条。停止后运行节点和记录清空。

App 和 SE 客户端共用脚本。对照项包括 01 移到 09、02 与 03 交换、04 拖出后还原，以及记录滚动到底。SE 以设备像素注入触摸起止点，通过 ScrollToPercent 检查列表末端。App 以桌面鼠标连续拖动。两者字体、字距和设备画幅存在差异。

## SE 试玩对照与验证边界

SE 客户端通过 World:CreateUnit 新建的 15 类普通节点均读回 TouchEnabled=false、SwallowTouchEnabled=true、TouchDragEnabled=false、LocalZOrder=0。新建按钮需要显式打开触摸。其他设计初值由编辑器提供，不视为 SDK 默认值。

| 条件 | SE 实际结果 |
|---|---|
| 同级重叠，高层先创建、低层后创建 | 高层先响应。高层吞触时低层不响应，两者均不吞触时依次响应 |
| 同级同层 | 后创建者先响应 |
| 子节点层级为 0 或负数 | 0 时子节点先响应，−1 时父节点先响应 |
| 父级位于另一分支之后，子节点层级更高 | 子节点不能越过前方分支 |
| 顶层覆盖游戏跳跃键，触摸和吞触均开启 | 覆盖节点收到按下，角色没有起跳。Opacity=0 仍会阻挡 |
| 覆盖节点关闭吞触 | 覆盖节点收到按下，同时触发角色起跳 |
| 覆盖节点关闭触摸，或 Visible=false | 覆盖节点没有收到按下，角色起跳 |
| 允许拖动，按下和抬起位置不同 | 位置随位移改变，未触发点击。当前客户端不支持 CLI 的 mock_touch_moved，连续移动仅在 App 内验证 |

复测时在临时试玩客户端执行 [共用探针](../../Editor/tests/eggy-probe.lua)，按日志里的设备坐标点击 Block、Pass、Off，在 Drag 处用不同的起止坐标按下和抬起。用 [App 回归测试](../../Editor/tests/eggy.test.ts) 和 [桌面冒烟测试](../../Editor/tests/eggy-project-smoke.mjs) 对照相同脚本。层级和跳跃另做独立测试。跳跃测试先截图定位原生跳跃键，用 ConvertScreenToUIPosition 放置临时覆盖节点，分别记录按下回调、Character.Controller.OnJump 和角色位置。停止试玩清理临时节点和监听。

此次 CLI 触摸未触发可供判断的 UserInputService.InputBegan 回调，世界阻挡结论仅覆盖实测的原生跳跃操作，不能外推到自定义射线、相机和所有输入设备。
