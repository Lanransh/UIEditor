import { dim, dim2, emptyScripts, type UIDocument, type UINode, type Vector2 } from '../shared/uiDocument';
import { validatePageImages } from '../shared/pageImages';
import { validateScripts } from '../shared/runtime';
import { checkBinding } from '../shared/skinBinding';
import { checkEggyImageFields, checkEggyImageScripts } from '../shared/imageAssets';
import type { NodeDefinition, PreviewRect, ProjectStrategy, PropertyDefinition } from './strategy';
import { adaptFields, eggyCanvases } from './eggyAdapt';
import { checkEggyLists } from './eggyList';
import { eggyNodes, eggyLayout } from './eggy';
import { eggyScripts } from '../shared/eggyView';
import { miniScripts } from '../shared/miniView';
import { layoutChildren } from './layout';
import { arrangements, overflows, horizontalAlign, verticalAlign, checkLists } from './miniList';
import { miniAutomation, robloxAutomation } from './automationCapabilities';

const number = (value: number, min?: number, max?: number, integer = false): PropertyDefinition => ({ kind: 'number', value, min, max, integer });
const string = (value: string): PropertyDefinition => ({ kind: 'string', value });
const bool = (value: boolean): PropertyDefinition => ({ kind: 'boolean', value });
const color = (value: string): PropertyDefinition => ({ kind: 'color', value });
const enumeration = (value: string, choices: string[]): PropertyDefinition => ({ kind: 'enum', value, choices });
const dimension = (offset = 0): PropertyDefinition => ({ kind: 'udim', value: dim(0, offset) });
const dimensions = (width: number, height: number): PropertyDefinition => ({ kind: 'udim2', value: dim2(width, height) });
const vector = (x: number, y: number, min?: number, max?: number): PropertyDefinition => ({ kind: 'vector', value: { x, y }, min, max });
const common = {
  AutoLocalize: bool(true),
  Position: dimensions(0, 0), Size: dimensions(200, 100), AnchorPoint: vector(0, 0, 0, 1),
  Rotation: number(0), Visible: bool(true), ZIndex: number(1, undefined, undefined, true), LayoutOrder: number(0, undefined, undefined, true),
  BackgroundColor3: color('#ffffff'), BackgroundTransparency: number(0, 0, 1), ClipsDescendants: bool(false),
};
const text = {
  Text: string('文字'), TextColor3: color('#263a3a'), TextSize: number(24, 1, 100), TextTransparency: number(0, 0, 1),
  Font: enumeration('SourceSans', ['SourceSans', 'Arial', 'Gotham', 'GothamBold']), TextWrapped: bool(true), TextScaled: bool(true),
  TextXAlignment: enumeration('Center', ['Left', 'Center', 'Right']), TextYAlignment: enumeration('Center', ['Top', 'Center', 'Bottom']),
};
const image = { Image: string(''), ImageColor3: color('#ffffff'), ImageTransparency: number(0, 0, 1), ScaleType: enumeration('Fit', ['Fit', 'Stretch', 'Crop', 'Tile']), TileSize: { kind: 'udim2', value: { x: dim(1, 0), y: dim(1, 0) } } as PropertyDefinition };
const alignment = {
  FillDirection: enumeration('Vertical', ['Vertical', 'Horizontal']), SortOrder: enumeration('LayoutOrder', ['LayoutOrder', 'Name']),
  HorizontalAlignment: enumeration('Left', ['Left', 'Center', 'Right']), VerticalAlignment: enumeration('Top', ['Top', 'Center', 'Bottom']),
};
const object = (properties = {}): NodeDefinition => ({ category: 'object', properties: { ...common, ...properties } });
const component = (properties: NodeDefinition['properties']): NodeDefinition => ({ category: 'component', properties });
export const nodeDefinitions: Record<string, NodeDefinition> = {
  ScreenGui: { category: 'root', properties: { AutoLocalize: bool(true), Enabled: bool(true), DisplayOrder: number(0, undefined, undefined, true) } },
  Frame: object(),
  ScrollingFrame: object({ CanvasSize: dimensions(400, 400), CanvasPosition: vector(0, 0, 0), ScrollBarThickness: number(8, 0, 100), ScrollingDirection: enumeration('XY', ['X', 'Y', 'XY']) }),
  CanvasGroup: object({ GroupTransparency: number(0, 0, 1), GroupColor3: color('#ffffff') }),
  TextLabel: object(text), TextButton: object({ ...text, Text: string('按钮') }), TextBox: object({ ...text, TextScaled: bool(false), PlaceholderText: string('输入文字') }),
  ImageLabel: object(image), ImageButton: object(image),
  UIDragDetector: component({ Enabled: bool(true) }),
  UICorner: component({ CornerRadius: dimension(8) }),
  UIStroke: component({ Color: color('#263a3a'), Thickness: number(1, 0, 100), Transparency: number(0, 0, 1), Enabled: bool(true) }),
  UIGradient: component({ ColorStart: color('#ffffff'), ColorEnd: color('#168b85'), TransparencyStart: number(0, 0, 1), TransparencyEnd: number(0, 0, 1), Rotation: number(0), Enabled: bool(true) }),
  UIPadding: component({ PaddingLeft: dimension(), PaddingRight: dimension(), PaddingTop: dimension(), PaddingBottom: dimension() }),
  UIScale: component({ Scale: number(1, .01, 100) }),
  UIListLayout: component({ ...alignment, Padding: dimension(8) }),
  UIGridLayout: component({ ...alignment, FillDirection: enumeration('Horizontal', ['Horizontal', 'Vertical']), CellSize: dimensions(100, 100), CellPadding: dimensions(8, 8), FillDirectionMaxCells: number(0, 0, 10000, true) }),
  UIAspectRatioConstraint: component({ AspectRatio: number(1, .001, 1000), DominantAxis: enumeration('Width', ['Width', 'Height']) }),
  UISizeConstraint: component({ MinSize: vector(0, 0, 0), MaxSize: vector(10000, 10000, 0) }),
  UITextSizeConstraint: component({ MinTextSize: number(1, 1, 100), MaxTextSize: number(100, 1, 100) }),
};

export const miniAutoSizes = ['NONE', 'BOTH', 'HEIGHT', 'SHRINK'];
const miniNodes = { ...nodeDefinitions,
  TextLabel: object({ ...text, IsAutoSize: enumeration('NONE', miniAutoSizes) }),
  TextButton: object({ ...text, Text: string('按钮'), IsAutoSize: enumeration('SHRINK', miniAutoSizes) }),
  TextBox: object({ ...nodeDefinitions.TextBox.properties, IsAutoSize: enumeration('NONE', miniAutoSizes) }),
  UIList: object({
  ScrollType: enumeration('SINGLE_COLUMN', arrangements), OverflowType: enumeration('VERTICAL', overflows),
  ColumnCount: number(0, 0, undefined, true), LineCount: number(0, 0, undefined, true),
  ColumnGap: number(0), LineGap: number(0), Padding: { kind: 'padding', value: [0,0,0,0] },
  HorizontalAlign: enumeration('Left', horizontalAlign), VerticalAlign: enumeration('Top', verticalAlign),
  AutoResizeItem: bool(false), FoldInvisibleItems: bool(true), Bounceback: bool(true), ScrollItemToViewOnClick: bool(true),
}) };
function isRecord(value: unknown): value is Record<string, unknown> { return !!value && typeof value === 'object' && !Array.isArray(value); }
function exact(value: unknown, keys: string[]): value is Record<string, unknown> {
  return isRecord(value) && Object.keys(value).every(key => keys.includes(key)) && keys.every(key => Object.hasOwn(value, key));
}
function finite(value: unknown, min?: number, max?: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && (min === undefined || value >= min) && (max === undefined || value <= max);
}
export function validProperty(value: unknown, definition: PropertyDefinition): boolean {
  switch (definition.kind) {
    case 'padding': return Array.isArray(value) && value.length === 4 && value.every(x => finite(x, 0));
    case 'number': return finite(value, definition.min, definition.max) && (!definition.integer || Number.isInteger(value));
    case 'boolean': return typeof value === 'boolean';
    case 'string': return typeof value === 'string';
    case 'colors': return Array.isArray(value) && value.length >= 2 && value.length <= 8 && value.every(stop => validProperty(stop, color('')));
    case 'color': return typeof value === 'string' && /^#[\da-f]{6}$/i.test(value);
    case 'enum': return typeof value === 'string' && !!definition.choices?.includes(value);
    case 'vector': return exact(value, ['x', 'y']) && finite(value.x, definition.min, definition.max) && finite(value.y, definition.min, definition.max);
    case 'udim': return exact(value, ['scale', 'offset']) && finite(value.scale) && finite(value.offset) && Number.isInteger(value.offset);
    case 'udim2': return exact(value, ['x', 'y']) && validProperty(value.x, dimension()) && validProperty(value.y, dimension());
  }
}
export function isObject(node: UINode): boolean { return node.className === 'UIList' || nodeDefinitions[node.className]?.category === 'object'; }
export function layoutComponent(node: UINode) { return node.children.find(child => ['UIListLayout', 'UIGridLayout'].includes(child.className)); }
export function auxiliary(node: UINode, className: string) { return node.children.find(child => child.className === className); }
function isDisplayText(className: string) {
  return className === 'TextLabel' || className === 'TextButton';
}

// Only newly created nodes opt in. Legacy scaled text may grow beyond TextSize.
export function defaultTextLimit(node: UINode) {
  if (!node.limitToTextSize || !node.properties.TextScaled || auxiliary(node, 'UITextSizeConstraint')) return undefined;
  return { MinTextSize: 1, MaxTextSize: Math.round(node.properties.TextSize as number) };
}

class DocumentStrategy implements ProjectStrategy {
  get automation() {
    if (this.mode !== 'roblox') return {
      authoring: { ...robloxAutomation.authoring, api: [...robloxAutomation.authoring.api,
        ...(this.mode === 'mini' ? ['ui.nodes.setTemplates(id,templateIds,previewCounts?)','ui.nodes.getList(id)','ui.nodes.resetList(id)'] : []),
        ...(this.mode === 'eggy' ? ['ui.nodes.setTemplates(id, templateIds, previewCounts?)', 'ui.nodes.getList(id)'] : []),
        'ui.skins.setRole(nodeId,"icon"|nil)', 'ui.skins.list({name,offset,limit})', 'ui.skins.get(id)', 'ui.skins.create({name,width,height})',
        'skin.nodes.create(className,options)', 'skin.assets.apply(id,assetId)', 'skin.setSource(name,rootId)',
        'skin.getSource(imageId)', 'skin.images()', 'skin.rename(name)', 'skin.removeSource(imageId)', 'ui.skins.remove(id)', 'ui.skins.getBinding(nodeId)',
        'ui.skins.getBindings(skinId)', 'ui.skins.bind(nodeId,skinId,images)', 'ui.skins.unbind(nodeId)', 'ui.skins.duplicate(id,name)'] },
      runtime: this.mode === 'mini' ? miniAutomation.runtime : { ...miniAutomation.runtime, actions: ['run','stop','reset','viewport','scene','readTests','saveTests','runTest'], event: 'OnClicked', clickableNodeTypes: Object.keys(eggyNodes).slice(1), mouseTools: ['uie.runtime.scroll', 'uie.runtime.drag'],
        mouseCoordinates: 'drag: phase down/move/up/cancel or complete from/to, normalized local 0–1 from top left, EUI events: bottom left; scroll: content pixels; interaction.lists: position and range', api: ['World:CreateUnit (legacy only)', 'node:Clone(true, parent)', 'list:GetScrollPercent()', 'list:ScrollToItem(index,time)', 'list:ScrollToPercent(percent,time,attenuated)', 'EuiManager:GetRootNode', 'node:GetAttribute(key)'] },
    };
    return robloxAutomation;
  }
  constructor(readonly mode: ProjectStrategy['mode'] = 'roblox') {}
  get nodes(): Record<string, NodeDefinition> { return this.mode === 'eggy' ? eggyNodes : this.mode === 'mini' ? miniNodes : nodeDefinitions; }
  get rootType() { return this.mode === 'eggy' ? 'EUIRootNode' : 'ScreenGui'; }
  createNode(className: string): UINode {
    const definition = this.nodes[className];
    if (!Object.hasOwn(this.nodes, className)) throw new Error(`不支持节点类型 ${className}`);
    return { id: crypto.randomUUID(), className, name: className, ...(isDisplayText(className) && { limitToTextSize: true }),
      properties: Object.fromEntries(Object.entries(definition.properties).map(([key, property]) => [key, structuredClone(property.value)])), children: [] };
  }
  createDocument(name = 'Untitled'): UIDocument {
    return { format: this.mode === 'eggy' ? 'eggy-ui' : 'roblox-ui', version: 3, id: crypto.randomUUID(), name: name.trim(), canvas: this.mode === 'eggy' ? { ...eggyCanvases[0] } : { width: 1280, height: 720 }, root: this.createNode(this.rootType), scripts: this.mode === 'eggy' ? eggyScripts(name.trim()) : this.mode === 'mini' ? miniScripts(name.trim()) : emptyScripts(name) };
  }
  canParent(parent: UINode, child: UINode, excludingId?: string) {
    if (parent.className === 'UIList' && ['UIListLayout','UIGridLayout','UIPadding'].includes(child.className)) return false;
    if (!Object.hasOwn(this.nodes, parent.className) || !Object.hasOwn(this.nodes, child.className) || child.className === this.rootType || this.nodes[parent.className].category === 'component') return false;
    if (this.nodes[child.className].category === 'component') {
      if (parent.className === 'ScreenGui') return false;
      if (child.className === 'UITextSizeConstraint' && !parent.className.startsWith('Text')) return false;
      return !parent.children.some(sibling => sibling.id !== excludingId && (sibling.className === child.className || (['UIListLayout', 'UIGridLayout'].includes(child.className) && ['UIListLayout', 'UIGridLayout'].includes(sibling.className))));
    }
    return true;
  }
  validate(source: unknown): UIDocument {
    if (!isRecord(source)) throw new Error('界面格式或版本不支持。');
    source = structuredClone(source);
    const drafts = this.mode !== 'roblox' && isRecord(source) && Object.hasOwn(source, 'skinDrafts') ? source.skinDrafts : undefined;
    if (drafts !== undefined && isRecord(source)) {
      if (!Array.isArray(drafts)) throw Error('皮肤草稿无效。');
      delete source.skinDrafts;
    }
    const mini = isRecord(source) && Object.hasOwn(source, 'miniPresentation');
    if (!exact(source, ['format', 'version', 'id', 'name', 'canvas', 'root', 'scripts', ...(mini ? ['miniPresentation'] : [])]) || (this.mode === 'eggy' ? source.format !== 'eggy-ui' || source.version !== 3 || mini : source.format !== 'roblox-ui' || ![2, 3].includes(source.version as number))) throw new Error('界面格式或版本不支持。');
    if (mini && source.miniPresentation !== 'onlineReward' && source.miniPresentation !== 'custom') throw new Error('未知 Mini 展示绑定。');
    if (typeof source.id !== 'string' || !source.id.trim() || typeof source.name !== 'string' || !source.name.trim() || !exact(source.canvas, ['width', 'height']) ) throw new Error('界面名称、ID 或画布尺寸无效。');
    const { width, height } = source.canvas;
    if (this.mode === 'eggy' ? !eggyCanvases.some(c => c.width === width && c.height === height) : width !== 1280 || height !== 720) throw new Error('界面名称、ID 或画布尺寸无效。');
    const ids = new Set<string>();
    let count = 0;
    const check = (value: unknown, depth: number): UINode => {
      if (++count > 5000 || depth > 64) throw new Error('界面最多支持 5000 个节点、64 层。');
      if (!isRecord(value) || Object.keys(value).some(key => !['id', 'name', 'className', 'properties', 'children', 'imageAssetId', 'imageResources', 'imageFields', ...(this.mode === 'eggy' ? ['eggyImages', 'assetBindings', 'eggyList'] : []), ...(this.mode !== 'roblox' ? ['skinBinding', 'editorRole'] : []), ...(this.mode === 'mini' ? ['miniList'] : []), 'miniAction', 'limitToTextSize'].includes(key)) || typeof value.id !== 'string' || !value.id.trim() || ids.has(value.id) || typeof value.name !== 'string' || !value.name.trim() || typeof value.className !== 'string' || !Object.hasOwn(this.nodes, value.className) || !Array.isArray(value.children)) throw new Error('节点类型、名称、ID 或层级无效（ID 不可重复）。');
      if (Object.hasOwn(value, 'limitToTextSize') && (!isDisplayText(value.className) || value.limitToTextSize !== true)) throw new Error('默认字号上限标记无效。');
      if (Object.hasOwn(value, 'miniAction') && (this.mode === 'eggy' || !value.className.endsWith('Button') || typeof value.miniAction !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(value.miniAction))) throw new Error('Mini 按钮动作需要有效的英文标识。');
      if (Object.hasOwn(value, 'imageAssetId') && (!value.className.startsWith('Image') || typeof value.imageAssetId !== 'string' || !value.imageAssetId.trim() || value.imageAssetId.length > 160)) throw new Error('图片资产引用无效。');
      ids.add(value.id);
      const definition = this.nodes[value.className];
      if (definition.properties.IsAutoSize && isRecord(value.properties) && !Object.hasOwn(value.properties, 'IsAutoSize')) value.properties.IsAutoSize = 'NONE';
      if (Object.hasOwn(definition.properties, 'AutoLocalize') && isRecord(value.properties) && !Object.hasOwn(value.properties, 'AutoLocalize')) value.properties.AutoLocalize = definition.properties.AutoLocalize.value;
      if (value.className.startsWith('Image') && isRecord(value.properties) && !Object.hasOwn(value.properties, 'TileSize')) value.properties.TileSize = structuredClone(image.TileSize.value);
      if (value.className === 'ScrollingFrame' && isRecord(value.properties) && !Object.hasOwn(value.properties, 'ScrollingDirection')) value.properties.ScrollingDirection = definition.properties.ScrollingDirection.value;
      if (this.mode === 'eggy' && isRecord(value.properties)) {
        for (const key of [...Object.keys(adaptFields), 'AutomaticSize', 'Font', 'ButtonTextFont', 'TextHorizontalAlignment', 'TextVerticalAlignment', 'GradientAngle', 'GradientEnabled', 'GradientColors']) {
          if (definition.properties[key] && !Object.hasOwn(value.properties, key)) value.properties[key] = structuredClone(definition.properties[key].value);
        }
      }
      const optional = value.className === 'EUIListView' ? ['BackgroundImage', 'BackgroundOpacity', 'ListviewGravity', 'BounceEnabled'] : [];
      const keys = Object.keys(definition.properties).filter(k => !optional.includes(k) || Object.hasOwn(value.properties as object, k));
      if (!exact(value.properties, keys)) throw new Error(`${value.name} 存在缺失或不支持的属性。`);
      for (const [key, property] of Object.entries(definition.properties)) if (keys.includes(key) && !validProperty(value.properties[key], property)) {
        const detail = ['udim', 'udim2'].includes(property.kind) ? ' Scale 必须是有限数字，Offset 必须是整数。' : '';
        throw new Error(`${value.name}.${key} 属性值无效。${detail}`);
      }
      if (this.mode === 'eggy') checkEggyImageFields(value as unknown as UINode);
      const p = value.properties;
      if (value.className === 'UISizeConstraint' && ((p.MinSize as Vector2).x > (p.MaxSize as Vector2).x || (p.MinSize as Vector2).y > (p.MaxSize as Vector2).y)) throw new Error('最小尺寸不能大于最大尺寸。');
      if (value.className === 'UITextSizeConstraint' && (p.MinTextSize as number) > (p.MaxTextSize as number)) throw new Error('最小字号不能大于最大字号。');
      const node = value as unknown as UINode;
      if (Object.hasOwn(node, 'editorRole') && (node.editorRole !== 'icon' || !['ImageLabel', 'EUIImage'].includes(node.className))) throw Error('仅图片节点支持图标用途。');
      if (Object.hasOwn(node, 'skinBinding') || Object.hasOwn(node, 'assetBindings')) checkBinding(node);
      if (definition.category === 'component' && node.children.length) throw new Error('辅助节点不能包含子节点。');
      node.children.forEach(child => {
        check(child, depth + 1);
        if (!this.canParent(node, child, child.id)) throw new Error(`${node.name} 不允许包含 ${child.className}，或辅助节点重复。`);
      });
      return node;
    };
    const root = check(source.root, 0);
    validatePageImages(root, this.mode);
    if (this.mode === 'mini') checkLists(root);
    if (this.mode === 'eggy') checkEggyLists(root);
    if (root.className !== this.rootType) throw new Error(`根节点必须是 ${this.rootType}。`);
    const scripts = validateScripts(source.scripts, source.version === 2);
    if (this.mode === 'eggy') checkEggyImageScripts(scripts);
    return structuredClone({ ...source, version: 3, scripts, ...(drafts ? { skinDrafts: drafts } : {}) }) as unknown as UIDocument;
  }
  layout(parent: UINode, width: number, height: number): Map<string, PreviewRect> { return this.mode === 'eggy' ? eggyLayout(parent, width, height) : layoutChildren(parent, width, height); }
}
export class RobloxProjectStrategy extends DocumentStrategy {
  constructor(mode: 'roblox' | 'mini' = 'roblox') { super(mode); }
}
export const robloxStrategy = new RobloxProjectStrategy();
const eggyStrategy = new DocumentStrategy('eggy');
const miniStrategy = new RobloxProjectStrategy('mini');
export function projectStrategy(mode: import('../shared/project').ProjectManifest['mode']): ProjectStrategy {
  if (mode === 'eggy') return eggyStrategy;
  return mode === 'mini' ? miniStrategy : robloxStrategy;
}
