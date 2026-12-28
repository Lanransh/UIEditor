import templates from './templates.json';
import { textureDirectory, textureMeta } from './package';
import { auxiliary, isObject, miniAutoSizes } from '../../src/editor/roblox';
import { canvasContentSize, layoutChildren } from '../../src/editor/layout';
import { scrollGeometry } from '../../src/editor/appearance';
import type { PreviewRect } from '../../src/editor/strategy';
import type { UIDocument, UINode, Vector2 } from '../../src/shared/uiDocument';
import { allNodes } from '../../src/shared/uiDocument';
import { migrateLists } from '../../src/editor/miniMigration';
import { checkLists, listFields } from '../../src/editor/miniList';
import type { BakePreviewConfig } from '../../src/shared/imageAssets';

type Kind = keyof typeof templates | 'List';
export interface Node {
  key: string;
  kind: Kind;
  name: string;
  fields: Record<string, unknown>;
  bake?: BakePreviewConfig;
  children: Node[];
}

function unique(raw: string, used: Set<string>) {
  let base = raw.trim().replace(/[<>:"/\\|?*;\u0000-\u001f]/g, '_').replace(/[ .]+$/g, '').slice(0, 90) || 'Node';
  if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9]|childrenIndex)(\.|$)/i.test(base)) base = '_' + base;
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i++) name = base + '-' + i;
  used.add(name.toLowerCase());
  return name;
}

function color(hex: string, transparency: number) {
  return [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16)).concat(Math.round(255 * (1 - transparency)));
}

// Keep the legacy flag and the native parent-event gate in sync.
function touchFields(blocked: boolean) {
  return { IsNotifyEventStop: blocked, IsTouchEventBlocked: blocked };
}

export function miniTree(document: UIDocument, fontSizes: Record<string, number> = {}, warnings: string[] = []) {
  document = migrateLists(document,warnings);
  checkLists(document.root, warnings);
  const templates = new Set(allNodes(document.root).flatMap(n => n.miniList?.templateNodeIds ?? []));
  function visit(node: UINode, rect: PreviewRect, buttonAncestor: boolean, path: string, itemRoot = false, inItem = false): Node | undefined {
    const p = node.properties;
    const group = node.className === 'CanvasGroup';
    if (group && p.GroupTransparency === 1) return;
    const text = node.className.startsWith('Text');
    const button = node.className.endsWith('Button');
    const clips = group || node.className === 'ScrollingFrame' || p.ClipsDescendants === true;
    const children = ordered(node);
    const list = node.className === 'UIList';
    itemRoot ||= templates.has(node.id);
    inItem ||= itemRoot;
    const stroke = node.skinBinding ? undefined : auxiliary(node, 'UIStroke')?.properties;
    const selfVisual = Number(p.BackgroundTransparency) < 1 || Boolean(!text && stroke?.Enabled)
      || Boolean(node.className.startsWith('Image') && (p.Image || node.imageAssetId) && p.ImageTransparency !== 1)
      || node.className === 'ScrollingFrame';
    const hasImage = (selfVisual || !!node.skinBinding) && rect.width > 0 && rect.height > 0;
    const directText = text && !button && (!hasImage || !node.skinBinding && !auxiliary(node, 'UIGradient') && !auxiliary(node, 'UICorner'));
    const kind = list ? 'List' : button ? 'Button' : directText ? 'Text' : 'Image';
    const fields: Record<string, unknown> = {
      Size: [rect.width, rect.height], Scale: [rect.scale, rect.scale], Rotation: p.Rotation,
      HRelationLength: rect.x + rect.width * rect.scale / 2, VRelationLength: rect.y + rect.height * rect.scale / 2,
      Visible: p.Visible, LineSize: 0, FillColor: [0, 0, 0, 0], ClickPass: false,
      ...touchFields(!inItem && !buttonAncestor),
      ...(itemRoot && { Pivot: [0,0], HRelationLength: rect.x, VRelationLength: rect.y }),
    };
    const entry: Node = { key: 'node:' + node.id, kind, name: node.name, fields, children: [] };
    if (list) {
      fields.FillColor = color(String(p.BackgroundColor3), Number(p.BackgroundTransparency));
      const decorations = node.children.filter(child => child.className === 'UICorner'
          || (['UIGradient', 'UIStroke'].includes(child.className) && child.properties.Enabled));
      if (decorations.length) warnings.push(node.name + '：Mini 原生列表无法保留 ' + decorations.map(child => child.className).join('、') + ' 装饰。');
      Object.assign(fields, listFields(node));
    }
    if (hasImage && !list && !directText) {
      const width = Math.ceil(rect.width), height = Math.ceil(rect.height);
      if (width > 4096 || height > 4096) throw new Error(node.name + ' 的图片尺寸超过 4096 像素。');
      entry.bake = { nodeId: node.id, width, height, mini: 'layer' };
    }
    if (text) {
      const label = {
        Title: String(p.Text || p.PlaceholderText || ''), FontSize: fontSizes[node.id] ?? p.TextSize,
        IsAutoSize: miniAutoSizes.indexOf(String(p.IsAutoSize ?? 'NONE')),
        TitleColor: color(String(p.TextColor3), Number(p.TextTransparency)),
        TextHAlignment: ['Left', 'Center', 'Right'].indexOf(String(p.TextXAlignment)),
        TextVAlignment: ['Top', 'Center', 'Bottom'].indexOf(String(p.TextYAlignment)),
        OutlineEnable: Boolean(stroke?.Enabled),
        ...(stroke?.Enabled && { OutlineColor: color(String(stroke.Color), Number(stroke.Transparency)), OutlineSize: stroke.Thickness }),
      };
      if (directText) Object.assign(fields, label, { FillColor: color(String(p.BackgroundColor3), Number(p.BackgroundTransparency)) });
      else if (!button || label.Title) entry.children.push({ key: 'label:' + node.id, kind: 'Text', name: 'Label', children: [], fields: {
        ...fields, Visible: true, Rotation: 0, Scale: [1, 1], HRelationLength: rect.width / 2, VRelationLength: rect.height / 2,
        Pivot: [.5,.5], ...touchFields(!(inItem || button || buttonAncestor)), ...label,
      } });
    }
    const { width, height } = canvasContentSize(node, rect.width, rect.height);
    const position = p.CanvasPosition as Vector2 | undefined;
    const scroll = position && scrollGeometry(rect.width, rect.height, width, height, Number(p.ScrollBarThickness), position.x, position.y, String(p.ScrollingDirection));
    const rectangles = layoutChildren(node, width, height);
    for (const child of children) {
      const r = rectangles.get(child.id)!;
      const item = visit(child, list ? r : { ...r, x: r.x - (scroll?.x ?? 0), y: r.y - (scroll?.y ?? 0) }, buttonAncestor || button, path + '/' + child.name, list, inItem);
      if (item) entry.children.push(item);
    }
    // Independently exported descendants need the target engine's clipping/compositing.
    if (entry.children.some(child => child.key.startsWith('node:'))) {
      if (clips && !list) warnings.push(node.name + '：Mini 独立子节点无法保留容器裁剪，越界内容可能显示。');
      if (group && Number(p.GroupTransparency) > 0) warnings.push(node.name + '：独立子节点无法保留 GroupTransparency 的整组半透明效果。');
    }
    return entry;
  }
  function ordered(node: UINode) {
    if (node.className === 'UIList') return node.children.filter(isObject);
    return node.children.filter(isObject).sort((a, b) => Number(a.properties.ZIndex) - Number(b.properties.ZIndex));
  }
  const root: Node = { key: 'node:' + document.root.id, kind: 'UIRoot', name: document.name, fields: { Visible: false }, children: [] };
  const rects = layoutChildren(document.root, document.canvas.width, document.canvas.height);
  for (const child of ordered(document.root)) {
    const entry = visit(child, rects.get(child.id)!, false, child.name);
    if (entry) root.children.push(entry);
  }
  function finalize(parent: Node) {
    if (!/^[A-Za-z][A-Za-z0-9_]*$/.test(parent.name) || /^childrenIndex$/i.test(parent.name) || unique(parent.name,new Set()) !== parent.name)
      throw Error('Mini 节点名称无效 ' + parent.name + '，请使用字母开头的英文、数字和下划线');
    const names = new Set<string>();
    for (const child of parent.children) {
      if (names.has(child.name.toLowerCase())) throw Error(parent.name + ' 下同级重名 ' + child.name);
      names.add(child.name.toLowerCase());
      finalize(child);
    }
  }
  finalize(root);
  return root;
}

export function nodeKeys(node: Node): string[] {
  return [node.key, ...node.children.flatMap(nodeKeys)];
}

export async function miniFiles(root: Node, ids: ReadonlyMap<string, number>, render: (config: BakePreviewConfig) => Promise<Buffer | null>) {
  const files = new Map<string, Buffer>(), images = new Set<string>();
  async function write(node: Node, path: string, name: string): Promise<string> {
    const id = String(ids.get(node.key)!);
    const fields = { ...node.fields, Name: name } as Record<string, unknown>;
    if (node.bake) {
      const png = await render(node.bake);
      if (png) {
        const filename = unique(name, images) + '.png';
        const resource = textureDirectory(root.name) + '/' + filename;
        if (node.kind === 'Image') fields.FillColor = [255, 255, 255, 255];
        fields.Icon = 'sandboxId://' + resource;
        files.set('Assets/' + resource, png);
        files.set('Assets/' + resource + '.meta', Buffer.from(JSON.stringify(textureMeta(png), null, 4)));
      }
    }
    const template = node.kind === 'List' ? {
      ...templates.Image, ClassID: 146, ClassType: 'UIList',
      reflex: [...templates.Image.reflex.slice(0, templates.Image.reflex.findIndex(item => 'Icon' in item)),
        { Alpha: 1 }, { OverflowType: 3 }, { ScrollType: 2 }, { LineCount: 0 }, { ColumnCount: 1 },
        { LineGap: 0 }, { ColumnGap: 0 }, { HorizontalAlign: 0 }, { VerticalAlign: 0 }, { AutoResizeItem: false },
        { Padding: [0, 0, 0, 0] }, { FoldInvisibleItems: true }, { Bounceback: true }, { ScrollItemToViewOnClick: true }],
    } : templates[node.kind];
    const reflex = template.reflex.map(item => {
      const key = Object.keys(item)[0];
      return Object.hasOwn(fields, key) ? { [key]: fields[key] } : item;
    });
    files.set(path + '.json', Buffer.from(JSON.stringify({ ...template, NodeId: id, realNodeName: name, reflex }, null, '\t') + '\n'));
    const index: string[] = [];
    for (const child of node.children) {
      const childName = child.name;
      index.push(await write(child, path + '/' + childName, childName));
    }
    if (index.length) files.set(path + '/childrenIndex', Buffer.from(index.join('\n') + '\n'));
    return id + ';' + name;
  }
  await write(root, 'StudioNodes/ServiceNodes/StarterGui/' + root.name, root.name);
  return files;
}
