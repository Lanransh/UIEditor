# Roblox → 蛋仔 SE

先用 `uie.docs.read` 读取目标工程 `Docs/ui-framework.md`。保留生成的 CUIView 骨架。UIEditor 外层用 `node:find`，View 用 `node:FindFirstChild`。程序贴图按[绘制指南](../../ui-script-api/references/skin-art.md)制作。

## Roblox 到蛋仔的素材迁移

关闭按钮和占位图先查目标工程，再决定是否复制。`editor.styles.list()` 为空时继续查 `editor.templates.list()`、已有窗口及 `editor.images.list()`。例如多彩棋格的“关闭按钮”模板包含 Close 和 CloseMark，checker-close 可能只有底图。保留标记和热区，避免另画或叠加叉号。按目标界面绑定一次关闭动作，验证点叉号和按钮边缘都能关闭。占位图沿用同用途节点的默认绑定，优先复用目标工程的文件或程序图，测试复用条目缺图时恢复原图。没有匹配项再补充，真实商品图按下文迁移。

只查看时不复制。迁移按[视觉还原标准](../SKILL.md#视觉还原标准)核对素材、整体布局和配色。可用的自有或已授权原图优先搬运，避免用近似图标替换。例如商店的钻石应保留原有造型和颜色，不能用「◆」代替。按钮底板用程序图片重绘时，格纹间距或高光宽度略有不同可以接受。

1. 从设计节点、隐藏模板、脚本、模拟数据及运行时状态收集图片。检查 Image、按钮各状态、列表条目、按业务 ID 切换的图标和图集裁切。记录每张图的使用位置、源资产 ID、目标 ID 和处理结果。同一源图只复制一次，所有使用处复用。
2. 用源节点的 imageAssetId 和 `editor.assets.get(id,{project=path})` 核对原图。只有 rbxassetid 时，分页读取 `editor.assets.list({project=path,offset=offset,limit=100})`，按返回的 robloxId 精确匹配，必要时查看永久库和预览。不要把 Roblox 数字 ID 当作图片库 ID。ID 与画面不符时核对当前状态和脚本，不能靠同名猜测。
3. 确认前台是目标蛋仔工程并停止预览。对每张已确认的原图调用 `editor.assets.copy(sourceAssetId,{project=path})`。来源为已登记 Roblox 工程，永久图也传该工程 ID。复制立即保存到目标项目图片库，按内容复用，不上传，无法通过界面撤销。记录返回的 assetId 和 reused。path 使用 editor.project.list() 返回的绝对路径以消除 UUID 歧义。来源仅有未登记路径时仍可用后台 UI 取证，不能用目标工程 ID 代替。
4. 在目标 UI 执行 `u:setImage("Coin",assetId)`，静态默认图再用 `icon:setImage("Coin","Image")`。内置样式的动态候选图同样注册到根，如 `u:setImage("Gem",otherId)`。按钮字段查 `editor.project.capabilities().imageFields`。先查 u:getImages()。用 `editor.images.conflicts()` 查冲突，按目标文件的实际 Key 登记，同步更新静态字段与脚本。仅同类型同用途才复用，更新会影响全部引用。
5. 静态图由节点字段直接显示，无需在 View 初始化时重绑。仅动态切换时用 `icon.Image = assert(root:GetAttribute(key))` 取图，按状态选择已绑定的键。业务图片在模拟接入中传当前会话引用，游戏接入传图片 ID，缺图恢复占位。列表各行从 UI Root 取图，缺图时清除上一条目的显示。不要在脚本中写入编辑器资产 ID、临时引用、本地路径、Custom 或 Roblox 地址。逐个触发切图分支，核对还原效果。
6. 对照两端相同数据和操作的截图，逐项核对图标、按钮、平铺、图集区域、缩放与染色，修复后重测。用 `u:scroll(list,{dy=700})` 验证滚动后点击的业务 ID。检查既有节点的 Color、按钮三态颜色和 ButtonText，避免意外染色和文字叠加。检查 `editor.diagnostics()`，保存重开复查。缺原图、引用有歧义、未获授权或平台不能等效表达时，先完成其他素材，记录具体节点、缺口及替代方案。占位图须明确标注，不能把截图当原图。交付时说明复制、复用、替代和未解决项。上传和写地图另按用户授权及目标导出流程执行。

## 布局与代码转换要点

| 源端语义 | 目标实现时检查 |
| --- | --- |
| ScreenGui、Frame、容器 | 蛋仔按画布与 EUILayout 分组，底板考虑 EUIImage。反向转到 Roblox 时按实际父容器重算 Size、Position 与 AnchorPoint |
| TextLabel、TextButton、ImageButton | 使用蛋仔默认字体，无需匹配 Roblox 字体。检查文字层级、颜色、可读性和按钮各态。独立图片层不要意外吞触 |
| ScrollingFrame、列表布局 | 蛋仔检查 EUIListView、滚动轴、条目模板、触摸穿透和裁剪。反向迁移检查 CanvasSize、排列、间距和实际滚动范围 |
| 图片、圆角、渐变、描边 | 按源界面配色和目标能力选择可编辑控件、程序图片或已有授权资源图片。蛋仔查目标 UI 图片绑定，Roblox 查资产映射和本地预览。资源缺失且未完成替代时列出待替换项 |
| Luau 类型、服务和事件 | Lua 5.4 不直接接受 Luau 类型标注、复合赋值和平台服务。把数据处理与平台节点调用拆开，按目标平台提供的入口重写，检查连接清理 |

布局先用 get(id).rect 取各自设计画布中的实际包围盒，按目标父容器和安全区换算尺寸与位移。无旋转、缩放、滚动或布局接管时，设父框为 P，子框为 C，宽高为 w、h，子框左上相对父框为 dx、dy。Roblox 左上坐标系下锚点 (ax,ay) 的像素位置是 (dx+ax*w,dy+ay*h)。转换到底部为原点的蛋仔局部坐标时，对目标 Anchor (ax,ay) 使用 (dx+ax*w,P.height-dy-h+ay*h)。两端锚点的 y 含义要分别确认。自适应边距、百分比、列表自动布局优先用目标原生规则。存在变换时不要把屏幕包围盒直接写回本地 Size。

### Roblox → 蛋仔 SE 的代码示例

目标为蛋仔时用 docs.read 读取 Docs/editor-api.md、Docs/runtime-api.md、Docs/presentation-contract.md 和 Docs/script-contract-example.md。以下只示范事件转换。假设原版在 OnReady 里通过 FX.Loader 取得 ClaimButton，监听 Activated 并发送 ClaimReward 和 RewardId。先确保目标设计确有 Panel、ClaimBtn、StatusTxt，再将下列方法合入目标 View，用目标生成的类名。

```lua
-- 目标界面 source 中的方法。保留目标文件头和末尾 return。
function CRewardView:BindControls()
    local panel = assert(self.Root:FindFirstChild("Panel"))
    self.Claim = assert(panel:FindFirstChild("ClaimBtn"))
    self.Status = assert(panel:FindFirstChild("StatusTxt"))
    self:BindClick(self.Claim, function()
        local state = self:GetUIState()
        if state.Status == "Claimable" and not state.Pending then
            self:EmitUIAction("ClaimReward", {RewardId=self:GetUIConfig().Reward.Id})
        end
    end)
end

function CRewardView:Render(state, config)
    local text = {Locked="未达成", Claimable="可领取", Claimed="已领取"}
    self.Status.Text = state.Pending and "领取中" or text[state.Status] or "暂无数据"
    self:SetButtonEnabled(self.Claim, state.Status == "Claimable" and not state.Pending)
end
```

```lua
-- 目标 integration 模拟类中的方法。保留目标的构造、OnReady、Show 和 return。
function Preview:BindUIData()
    self.Config = {Reward={Id="online_5min"}}
    self.State = {Status="Claimable", Pending=false}
end

function Preview:OnUIAction(action, payload)
    assert(action == "ClaimReward" and payload.RewardId == self.Config.Reward.Id)
    self.State.Status = "Claimed"
    self:RefreshUI()
end
```

使用真实契约替换示例字段。显示文案可以改为平台规定形式，业务 ID、动作名和数值类型要与目标业务约定一致。列表重排后仍按稳定业务 ID 找条目。不要在 View 内结算或直接改存档。
