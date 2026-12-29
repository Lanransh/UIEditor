import { adaptFields } from './eggyAdapt';
import { findParent, type UINode, type Vector2 } from '../shared/uiDocument';
import type { NodeDefinition, PreviewRect, PropertyDefinition } from './strategy';

const number = (value: number, min?: number, max?: number, integer = false): PropertyDefinition => ({ kind: 'number', value, min, max, integer });
const int = (value = 0, min?: number, max?: number) => number(value, min, max, true);
const vector = (x: number, y: number, min?: number, max?: number): PropertyDefinition => ({ kind: 'vector', value: { x, y }, min, max });
const bool = (value = false): PropertyDefinition => ({ kind: 'boolean', value });
const string = (value = ''): PropertyDefinition => ({ kind: 'string', value });
const color = (value: string): PropertyDefinition => ({ kind: 'color', value });
const base = {
  Visible: bool(true), Position: vector(960, 540), Size: vector(200, 80, 0), Anchor: vector(.5, .5, 0, 1),
  Scale: vector(1, 1, .001), Rotation: number(0), Opacity: number(1, 0, 1), LocalZOrder: int(), LayoutOrder: int(),
  ...adaptFields,
  TouchEnabled: bool(), TouchDragEnabled: bool(), SwallowTouchEnabled: bool(true),
};
const node = (extra: NodeDefinition['properties'], flip = true): NodeDefinition => ({
  category: 'object', properties: { ...base, ...(flip ? { FlippedX: bool(), FlippedY: bool() } : {}), ...extra },
});
export const eggyFonts: Record<string, string> = {
  'hkxzyt_w9_gb.ttf': '综艺体', 'HuaWenYuanTi-Bold-2.ttf': '粗圆体', 'HuaWenYuanTi-REGULAR-2.ttf': '细圆体',
  'Huakangbiaotisong_w9.ttf': '宋体', 'Huakangweibei_w7.ttf': '魏碑体', 'FZLongKSXSJW.ttf': '行书',
  'Shangshouzhuiguang.ttf': '手写体',
};
const font: PropertyDefinition = { kind: 'enum', value: 'hkxzyt_w9_gb.ttf', choices: Object.keys(eggyFonts) };
const text = {
  TextHorizontalAlignment: int(1, 0, 2), TextVerticalAlignment: int(1, 0, 2),
  Text: string('文字'), Font: font, FontSize: int(28, 1), TextColor: color('#243348'), ItalicEnabled: bool(),
  OutlineEnabled: bool(), OutlineColor: color('#ffffff'), OutlineWidth: int(1, 0),
  ShadowEnabled: bool(), ShadowOffset: vector(2, -2), ShadowColor: color('#566070'),
};
const richText = {
  ...text, GradientEnabled: bool(), GradientAngle: number(0),
  GradientColors: { kind: 'colors', value: ['#ffffff', '#5cf3d1'] } as PropertyDefinition,
};
const container = { Size: vector(400, 300, 0) };
const auto = { ...container, AutoLayout: bool(true), AutomaticSize: bool(), FillDirection: int(1, 0, 1), SortOrder: int(0, 0, 1) };
const progress = { Color: color('#16ae96'), Image: string(), Percent: number(60, 0, 100), Direction: int(0, 0, 1) };
export const eggyNodes: Record<string, NodeDefinition> = {
  EUIRootNode: { category: 'root', properties: { Visible: bool(true) } },
  EUILayout: node({ ...container, ClippingEnabled: bool() }),
  EUIImage: node({ Color: color('#88b6da'), Image: string() }),
  EUIButton: node({
    Disabled: bool(), ButtonText: string('按钮'), ButtonTextFont: font, ButtonTextFontSize: int(26, 1),
    ButtonTextColor: color('#ffffff'), ButtonNormalColor: color('#168b85'), ButtonDisableColor: color('#909aaa'),
    ButtonPressColor: color('#116b65'), NormalImage: string(), PressImage: string(), DisableImage: string(),
  }),
  EUITextLabel: node(text), EUIRichTextLabel: node(richText), EUISimpleRichTextLabel: node(richText),
  EUIInputField: node({ ...text, Text: string(), PlaceHolderText: string('输入文字'), PlaceHolderTextColor: color('#808898') }),
  EUIClippingNode: node({ ...container, ClippingEnabled: bool(true), ClippingImage: string(), AlphaThreshold: number(.5, 0, 1), Inverted: bool() }, false),
  EUIListView: node({ ...container, ClippingEnabled: bool(true), ScrollEnabled: bool(true), ScrollDirection: int(1, 1, 2), ItemsMargin: int(4),
    BackgroundImage: string(), BackgroundOpacity: number(1, 0, 1), ListviewGravity: int(0, 0, 5), BounceEnabled: bool() }),
  EUIListLayout: node({ ...auto, Padding: vector(6, 6), Wraps: bool() }),
  EUIGridLayout: node({ ...auto, FillDirection: int(0, 0, 1), FillDirectionMaxCells: int(0, 0), CellSize: vector(80, 80, 1), CellPadding: vector(6, 6, 0) }),
  EUITableLayout: node({ ...container, AutoLayout: bool(true), MajorAxis: int(0, 0, 1), Padding: vector(6, 6, 0) }),
  EUILoadingBar: node({ ...progress, Size: vector(260, 30, 0) }),
  EUIProgressTimer: node({ ...progress, Size: vector(100, 100, 0) }),
  EUIEffect: node({ Effect: string(), LoopPlay: bool(true) }),
};

export const managed = (parent: UINode) => parent.properties.AutoLayout === true || parent.className === 'EUIListView';

function tableLayout(parent: UINode) {
  const rects = new Map<string, PreviewRect>();
  const rowMajor = parent.properties.MajorAxis === 0;
  const gap = parent.properties.Padding as Vector2;
  const tracks: number[] = [];
  for (const group of parent.children) {
    group.children.forEach((cell, index) => {
      const size = cell.properties.Size as Vector2;
      tracks[index] = Math.max(tracks[index] ?? 0, rowMajor ? size.x : size.y);
    });
  }
  let offset = 0;
  for (const group of parent.children) {
    const size = group.properties.Size as Vector2;
    rects.set(group.id, { x: rowMajor ? 0 : offset, y: rowMajor ? offset : 0, width: size.x, height: size.y, scale: 1 });
    let cursor = 0, extent = group.children.length ? 0 : rowMajor ? size.y : size.x;
    group.children.forEach((cell, index) => {
      const size = cell.properties.Size as Vector2;
      rects.set(cell.id, { x: rowMajor ? cursor : 0, y: rowMajor ? 0 : cursor, width: size.x, height: size.y, scale: 1 });
      cursor += tracks[index] + (rowMajor ? gap.x : gap.y);
      extent = Math.max(extent, rowMajor ? size.y : size.x);
    });
    offset += extent + (rowMajor ? gap.y : gap.x);
  }
  return rects;
}

export function layoutOwner(root: UINode, parent: UINode) {
  const table = findParent(root, parent.id);
  if (table?.className === 'EUITableLayout' && table.properties.AutoLayout) return table;
  return managed(parent) ? parent : undefined;
}

export function eggySize(node: UINode): Vector2 {
  const p = node.properties, size = p.Size as Vector2;
  if (!p.AutomaticSize || !p.AutoLayout) return size;
  return flow(node, size.x, size.y).size;
}

export function eggyLayout(parent: UINode, width: number, height: number) {
  if (parent.className === 'EUITableLayout' && parent.properties.AutoLayout) return tableLayout(parent);
  return flow(parent, width, height).rects;
}

function flow(parent: UINode, width: number, height: number) {
  const rects = new Map<string, PreviewRect>();
  const p = parent.properties, grid = parent.className === 'EUIGridLayout';
  const vertical = p.FillDirection === 1 || p.ScrollDirection === 1;
  const gap = (p.CellPadding ?? p.Padding) as Vector2 | undefined;
  const gx = gap?.x ?? Number(p.ItemsMargin ?? 0), gy = gap?.y ?? Number(p.ItemsMargin ?? 0);
  const children = [...parent.children];
  if (managed(parent)) children.sort((a, b) => p.SortOrder === 1 ? a.name.localeCompare(b.name) : Number(a.properties.LayoutOrder) - Number(b.properties.LayoutOrder));
  let x = 0, y = 0, cross = 0, count = 0;
  for (const child of children) {
    const c = child.properties, pos = c.Position as Vector2, anchor = c.Anchor as Vector2;
    const size = grid && p.AutoLayout ? p.CellSize as Vector2 : eggySize(child);
    if (p.AutoLayout && c.Visible === false) {
      // Hidden templates still need a rectangle for skin export.
      rects.set(child.id, { x: 0, y: 0, width: size.x, height: size.y, scale: 1 });
      continue;
    }
    if (!managed(parent)) {
      x = pos.x - anchor.x * size.x;
      y = height - pos.y - (1 - anchor.y) * size.y;
    } else if (count && (grid || p.Wraps)) {
      const wrap = p.FillDirectionMaxCells ? count >= Number(p.FillDirectionMaxCells) : vertical ? y + size.y > height : x + size.x > width;
      if (wrap) {
        if (vertical) { x += cross + gx; y = 0; } else { y += cross + gy; x = 0; }
        count = cross = 0;
      }
    }
    if (parent.className === 'EUIListView') {
      if (vertical) x = (width - size.x) * (p.ListviewGravity === 1 ? 1 : p.ListviewGravity === 2 ? .5 : 0);
      else y = (height - size.y) * (p.ListviewGravity === 4 ? 1 : p.ListviewGravity === 5 ? .5 : 0);
    }
    rects.set(child.id, { x, y, width: size.x, height: size.y, scale: 1 });
    if (vertical) y += size.y + gy; else x += size.x + gx;
    cross = Math.max(cross, vertical ? size.x : size.y);
    count++;
  }
  // SE leaves the current Size unchanged when no visible items remain.
  if (count && p.AutomaticSize && p.AutoLayout) {
    if (grid || p.Wraps) {
      if (vertical) width = x + cross; else height = y + cross;
    } else if (vertical) height = y - gy;
    else width = x - gx;
  }
  return { rects, size: { x: Math.max(0, width), y: Math.max(0, height) } };
}

export function localDelta(node: UINode, delta: Vector2) {
  const p = node.properties, scale = p.Scale as Vector2;
  const angle = Number(p.Rotation) * Math.PI / 180;
  return {
    x: (delta.x * Math.cos(angle) + delta.y * Math.sin(angle)) / scale.x,
    y: (delta.y * Math.cos(angle) - delta.x * Math.sin(angle)) / scale.y,
  };
}

export function parentDelta(root: UINode, node: UINode, delta: Vector2) {
  const chain = [];
  let ancestor = findParent(root, node.id);
  while (ancestor && ancestor !== root) {
    chain.unshift(ancestor);
    ancestor = findParent(root, ancestor.id);
  }
  for (const item of chain) delta = localDelta(item, delta);
  return delta;
}
