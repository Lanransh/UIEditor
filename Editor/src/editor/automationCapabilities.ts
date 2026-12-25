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
    language: 'luau', version: '0.694', actions: ['run', 'stop', 'reset'], event: 'Activated', mouseEvents, dragEvents, mouseTools: ['uie.runtime.hover', 'uie.runtime.scroll', 'uie.runtime.drag'], mouseCoordinates: 'drag from/to: normalized node-local 0–1; event Position: 1280×720 canvas pixels; scroll: content pixels; mouse only, no keyboard/text input', clickableNodeTypes: ['TextButton', 'ImageButton'], scripts: ['source', 'integration'],
    api: ['_G.FX.Class', 'FX.Loader:PlayerGui("ScreenGui.Child")', 'FX.Loader:Here(root,"Child.Descendant")', 'screenGui.Parent:GetGuiObjectsAtPosition(x,y)', 'node:Clone()', 'node:Destroy()', 'node:GetChildren()', 'node:GetPropertyChangedSignal(property):Connect(callback)', 'node.Name', 'node.Parent', 'CUIView', 'OpenAnimation', 'ScreenAdaptation', 'Show', 'Hide', 'OnReady', 'Render', 'GetUIConfig', 'GetUIState', 'RefreshUI', 'OnUIAction', 'EmitUIAction', 'TrackConnection', 'SetButtonEnabled'],
  },
};
export const miniAutomation: AutomationCapabilities = {
  authoring: robloxAutomation.authoring,
  runtime: {
    language: 'lua', version: '5.4', actions: ['run', 'stop', 'reset'], event: 'Click',
    mouseEvents: [], dragEvents: [], mouseTools: [], mouseCoordinates: 'Button clicks only',
    clickableNodeTypes: ['TextButton', 'ImageButton'], scripts: ['source', 'integration'],
    api: ['local root = ...', 'FX.Loader:PlayerGui(name)', 'node:WaitForChild(name)', 'node:FindFirstChild(name)', 'node.Visible', 'node.Title', 'button.Enabled', 'button.Click:Connect(callback)', 'connection:Disconnect()'],
  },
};
export function getCapabilities(strategy: ProjectStrategy, args: Record<string, unknown> = {}) {
  const types = Object.keys(strategy.nodes);
  if (args.className !== undefined && !types.includes(String(args.className))) throw new Error('不支持的节点类型。');
  const selected = args.className === undefined ? types : [String(args.className)];
  const imageAssets = strategy.mode === 'eggy' ? undefined : { platform: 'roblox', tools: ['uie.assets.search', 'uie.assets.get', 'uie.assets.configure', 'uie.assets.import'], apply: 'ui.assets.apply(nodeId,assetId)', resolution: 'asset Roblox ID; missing catalog entry uses document snapshot' };
  const base = { projectType: strategy.mode, ...strategy.automation, imageAssets, ...(strategy.mode === 'eggy' && {
    skins: { nodeTypes: skinClasses, preview: 'uie.skins.preview', assets: ['uie.assets.search', 'uie.assets.get'],
      workflow: [
        '先读风格规范并对照工程同类界面，根据用途、主题和信息层级确定布局、配色与外观。默认用可编辑皮肤承载静态装饰，文字、布局和交互保留原生节点，内容图用自有图片。禁止新增官方图片。',
        'ui.skins.list / ui.skins.get 查候选。外观合适直接复用，局部变化用 ui.skins.duplicate 和返回的图片 ID 映射，造型不适用则 ui.skins.create、skin.nodes.create、skin.setSource。仅用户要求统一修改时先用 ui.skins.getBindings 核对共享范围再改源。builtin:eggy:stud 只在皮肤内平铺。',
        '清空对应直接图片后 ui.skins.bind 到 EUIImage.Image 或 EUIButton 所需字段。普通按钮只需 NormalImage，有视觉差异才增加状态。',
        '交互脚本用 GetAttribute 读取实际绑定键并赋给对应字段，保留点击与禁用逻辑。',
        'ui.skins.getBinding 核对引用，uie.skins.preview 按目标尺寸检查，uie.debug.get_diagnostics 查看 authoringIssues。能力缺失时报告平台或版本问题。',
        '模拟主要操作并预览整页，检查主次、配色、长文案、留白对齐和遮挡，调整后用相同尺寸、数据和状态复查。制作与预览不上传、不写地图。',
      ],
      ...(args.detail !== 'summary' && { nodes: Object.fromEntries(skinClasses.map(c => [c, nodeDefinitions[c]])) }) },
  }) };
  if (args.detail === 'summary') return { ...base, nodeTypes: selected, nodeDetails: 'Use get_capabilities({className}) for properties and allowed children, or omit filters for full capabilities.' };
  return { ...base, nodes: Object.fromEntries(selected.map(name => [name, strategy.nodes[name]])), parenting: Object.fromEntries(selected.map(parent => [parent, types.filter(child => strategy.canParent(strategy.createNode(parent), strategy.createNode(child)))])) };
}
