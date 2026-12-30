import { miniHosts } from '../shared/skinBinding';
import { skinClasses } from './skinBake';
import { nodeDefinitions } from './roblox';
import { dragEvents, mouseEvents } from '../shared/runtime';
import type { ProjectStrategy } from './strategy';

export interface AutomationCapabilities {
  authoring: { language: string; version: string; sourceLimitBytes: number; memoryMiB: number; executionMs: number; api: string[]; values: string[] };
  runtime: { language: string; version: string; actions: string[]; event: string; mouseEvents: readonly string[]; dragEvents: readonly string[]; mouseTools: string[]; mouseCoordinates: string; clickableNodeTypes: string[]; scripts: string[]; api: string[] };
}
export const robloxAutomation: AutomationCapabilities = {
  authoring: {
    language: 'luau', version: '0.694', sourceLimitBytes: 262144, memoryMiB: 64, executionMs: 250,
    api: ['ui.projectType', 'ui.capabilities', 'ui.root.id', 'ui.nodes.get(id)', 'ui.nodes.children(id)', 'ui.nodes.find({name,match,className,parentId,recursive,offset,limit})', 'ui.nodes.create(className,{parentId,name,properties})', 'ui.nodes.setProperties(id,properties)', 'ui.nodes.rename(id,name)', 'ui.nodes.reparent(id,parentId)', 'ui.nodes.duplicate(id,parentId?)', 'ui.nodes.remove(id)', 'ui.scripts.get("source"|"integration")', 'ui.scripts.set("source"|"integration",source)', 'print/warn'],
    values: ['UDim', 'UDim2', 'Vector2', 'Color3', 'Enum'],
  },
  runtime: {
    language: 'luau', version: '0.694', actions: ['run', 'stop', 'reset'], event: 'Activated', mouseEvents, dragEvents, mouseTools: ['uie.runtime.hover', 'uie.runtime.scroll', 'uie.runtime.drag'], mouseCoordinates: 'drag from/to: normalized source/targetId local 0–1 (default centers), canvasTo: logical pixels, phase: down/move/up/cancel; event Position: 1280×720 canvas pixels; scroll: content pixels; mouse only, no keyboard/text input', clickableNodeTypes: ['TextButton', 'ImageButton'], scripts: ['source', 'integration'],
    api: ['_G.FX.Class', 'FX.Loader:PlayerGui("ScreenGui.Child")', 'FX.Loader:Here(root,"Child.Descendant")', 'screenGui.Parent:GetGuiObjectsAtPosition(x,y)', 'node:Clone()', 'node:Destroy()', 'node:GetChildren()', 'node:GetPropertyChangedSignal(property):Connect(callback)', 'node.Name', 'node.Parent', 'CUIView', 'OpenAnimation', 'ScreenAdaptation', 'Show', 'Hide', 'OnReady', 'BindControls', 'BindUIData', 'Render', 'GetUIConfig', 'GetUIState', 'RefreshUI', 'OnUIAction', 'EmitUIAction', 'TrackConnection', 'SetButtonEnabled'],
  },
};
export const miniAutomation: AutomationCapabilities = {
  authoring: robloxAutomation.authoring,
  runtime: {
    language: 'lua', version: '5.4', actions: ['run', 'stop', 'reset'], event: 'Click',
    mouseEvents: [], dragEvents: [], mouseTools: ['uie.runtime.scroll','uie.runtime.drag'], mouseCoordinates: 'UIList: normalized local drag, canvasTo in pixels, interaction.lists in content pixels',
    clickableNodeTypes: ['TextButton', 'ImageButton'], scripts: ['source', 'integration'],
    api: ['FX.Class','CUIView','FX.Loader:Here(root,path)','FX.Loader:PlayerGui(name)', 'node:WaitForChild(name)', 'node:FindFirstChild(name)', 'node.Visible', 'node.Title', 'node.Position / node.Size = Vector2.new(x,y) (preview pixels)', 'node.FillColor = {r,g,b,a} (preview bytes)', 'node.Icon = registered page image key (preview)', 'button.Enabled', 'button.Click:Connect(callback)', 'connection:Disconnect()', 'node:Clone()', 'node.Parent', 'node:Destroy()', 'list:SetVirtual(template)', 'list:SetVirtualItemNum(count)', 'list.NotifyItemRegister', 'list.NotifyItemRefresh'],
  },
};
export function getCapabilities(strategy: ProjectStrategy, args: Record<string, unknown> = {}) {
  const types = Object.keys(strategy.nodes);
  if (args.className !== undefined && !types.includes(String(args.className))) throw new Error('不支持的节点类型。');
  const selected = args.className === undefined ? types : [String(args.className)];
  const imageAssets = strategy.mode === 'eggy' ? {
    platform: 'eggy', tools: ['uie.assets.search', 'uie.assets.get', 'uie.assets.copy'],
    bind: 'ui.assets.bind(nodeId,assetId,{key=key,field=optionalField})', unbind: 'ui.assets.unbind(nodeId,key)',
    resolution: 'Use self.Root:GetAttribute(key) for registered dynamic images in preview. Copy from Roblox before binding. No upload.',
  } : strategy.mode === 'mini' ? {
    platform: 'mini', tools: ['uie.assets.search', 'uie.assets.get', 'uie.assets.import'],
    resolution: 'Use project images or bind one base skin per supported host. No cross-project assets.copy.',
  } : { platform: 'roblox', tools: ['uie.assets.search', 'uie.assets.get', 'uie.assets.configure', 'uie.assets.import'], apply: 'ui.assets.apply(nodeId,assetId)', resolution: 'asset Roblox ID; missing catalog entry uses document snapshot' };
  const base = { projectType: strategy.mode, ...strategy.automation, imageAssets,
    projectStyles: '制作前先用 uie.styles.list 查项目样式，匹配时用 uie.styles.insert 插入。除非用户明确要求重做，已有关闭按钮必须复用。占位图优先复用目标工程同用途资源。用 uie.styles.save 保存指定控件。',
    ...(strategy.mode !== 'roblox' && {
    skins: { list: 'uie.skins.list', nodeTypes: skinClasses, preview: 'uie.skins.preview', assets: ['uie.assets.search', 'uie.assets.get'],
      format: 'ui-skin', version: 1, size: [1, 4096],
      hosts: strategy.mode === 'mini' ? Object.fromEntries(miniHosts.map(name => [name, ['base']]))
        : { EUIButton: ['NormalImage', 'PressImage', 'DisableImage', 'Attribute'], EUIImage: ['Image', 'Attribute'] },
      workflow: strategy.mode === 'mini' ? [
        '仅以 1280 × 720 为设计基准，默认检查这一种屏幕尺寸。游戏侧负责屏幕适配。',
        '先读 Docs/ui-authoring.md，查 uie.styles.list、同类界面和 ui.skins.list。同款共享，缺少时新建。',
        '装饰默认使用可编辑皮肤。整页背景、弹窗底板、标题栏、卡片、按钮、进度槽和填充逐项检查。圆角、描边、高光、阴影和多层静态装饰放进皮肤。',
        '每个宿主只绑定一张底图，key 为 base，省略 field。保留按钮、文字、动作及业务子节点。纯布局不强绑，独立内容图用 ImageLabel 并按用途标记 icon。',
        '局部修改先查 ui.skins.getBindings，仅改单个引用可用 ui.skins.duplicate 派生并按新图片 ID 重绑。批量制作先 dryRun 再提交。',
        '用 ui.skins.getBinding 核对底图，报告共享和未绑定原因。用 uie.skins.preview 和 uie.debug.screenshot 检查，验证 Click 后保存重开。保存当前文件省略 relativePath。',
      ] : [
        '先查项目样式和同类界面，按 Docs/ui-authoring.md 选择流程。局部改色先查状态染色、脚本和 ui.skins.getBindings。仅改一个引用时可用 ui.skins.duplicate 派生重绑。',
        '新页面按风格自主设计。装饰默认用可编辑皮肤，复用或新建，builtin:eggy:stud 只在皮肤内平铺。内容图用自有图片，禁止新增官方图片。',
        '动态列表优先用 EUIListLayout 换行或 EUIGridLayout 排列，开启 AutomaticSize。按数据克隆隐藏单项模板，避免固定行和重复卡片。',
        '同批创建、设置与绑定合并到一段 uie.code.execute，预演后正式执行。用 uie.runtime.batch 分场景验证。',
        '清空对应直接图片后 ui.skins.bind 到 EUIImage.Image 或 EUIButton 所需字段。普通按钮只需 NormalImage，有视觉差异才增加状态。',
        '交互脚本用 GetAttribute 读取实际绑定键并赋给对应字段，保留点击与禁用逻辑。',
        'ui.skins.getBinding 核对引用，uie.skins.preview 按目标尺寸检查，uie.debug.get_diagnostics 查看 authoringIssues。能力缺失时报告平台或版本问题。',
        '按影响范围复查。整页制作时模拟主要操作并预览整页，检查主次、配色、长文案、留白对齐和遮挡，调整后用相同尺寸、数据和状态复查。制作与预览不上传、不写地图。',
      ],
      ...(args.detail !== 'summary' && { nodes: Object.fromEntries(skinClasses.map(c => [c, nodeDefinitions[c]])) }) },
  }) };
  if (args.detail === 'summary') return { ...base, nodeTypes: selected, nodeDetails: 'Use get_capabilities({className}) for properties and allowed children, or omit filters for full capabilities.' };
  return { ...base, nodes: Object.fromEntries(selected.map(name => [name, strategy.nodes[name]])), parenting: Object.fromEntries(selected.map(parent => [parent, types.filter(child => strategy.canParent(strategy.createNode(parent), strategy.createNode(child)))])) };
}
