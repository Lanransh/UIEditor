import { allNodes, dim2, emptyScripts, type UIDocument, type UDim, type UDim2, type UINode } from '../shared/uiDocument';
import { miniScripts } from '../shared/miniView';
import { auxiliary, isObject, layoutComponent, projectStrategy } from './roblox';
import { canvasContentSize, layoutChildren, pixels } from './layout';

export function legacyList(node: UINode) {
  return node.className === 'ScrollingFrame' && !!layoutComponent(node);
}

// Compute old sizes before removing CanvasSize, layout helpers and scroll offsets.
export function migrateLists(source: UIDocument, changes: string[]) {
  if (!allNodes(source.root).some(legacyList)) return source;
  if (source.name.toLowerCase() === 'mainui') throw Error('MainUI 由游戏工程维护。');
  const document = structuredClone(source);
  function visit(node: UINode, w: number, h: number, path: string) {
    if (!node.children.length) return;
    const { width, height } = canvasContentSize(node,w,h);
    const rects = layoutChildren(node,width,height);
    const items = node.children.filter(isObject);
    for (const child of items) {
      const r = rects.get(child.id)!;
      visit(child,r.width,r.height,path+'/'+child.name);
    }
    if (!legacyList(node)) return;
    const layout = layoutComponent(node)!, p = layout.properties;
    const grid = layout.className === 'UIGridLayout', horizontal = p.FillDirection === 'Horizontal';
    const padding = auxiliary(node,'UIPadding')?.properties;
    const inset = ['Left','Right','Top','Bottom'].map((side,i) =>
      padding ? pixels(padding['Padding'+side] as UDim,i < 2 ? width : height) : 0);
    const innerW = Math.max(0,width-inset[0]-inset[1]), innerH = Math.max(0,height-inset[2]-inset[3]);
    const gap = grid ? p.CellPadding as UDim2 : undefined;
    const direction = node.properties.ScrollingDirection;
    const props = projectStrategy('mini').createNode('UIList').properties;
    for (const key of Object.keys(props)) if (Object.hasOwn(node.properties,key)) props[key] = node.properties[key];
    Object.assign(props,{
      ScrollType:grid ? horizontal ? 'FLOW_HORIZONTAL' : 'FLOW_VERTICAL' : horizontal ? 'SINGLE_ROW' : 'SINGLE_COLUMN',
      OverflowType:direction === 'X' ? 'HORIZONTAL' : direction === 'Y' ? 'VERTICAL' : 'BOTH',
      ColumnGap:gap ? pixels(gap.x,innerW) : horizontal ? pixels(p.Padding as UDim,innerW) : 0,
      LineGap:gap ? pixels(gap.y,innerH) : horizontal ? 0 : pixels(p.Padding as UDim,innerH),
      ColumnCount:grid && horizontal ? p.FillDirectionMaxCells : 0,
      LineCount:grid && !horizontal ? p.FillDirectionMaxCells : 0,
      HorizontalAlign:p.HorizontalAlignment, VerticalAlign:p.VerticalAlignment, Padding:inset,
    });
    items.sort((a,b) => p.SortOrder === 'Name' ? a.name.localeCompare(b.name) : Number(a.properties.LayoutOrder)-Number(b.properties.LayoutOrder));
    for (const child of items) {
      const r = rects.get(child.id)!;
      const cell = p.CellSize as UDim2;
      const hiddenCell = grid && !child.properties.Visible;
      child.properties.Size = dim2(
        Math.round(hiddenCell ? pixels(cell.x,innerW) : r.width),
        Math.round(hiddenCell ? pixels(cell.y,innerH) : r.height),
      );
    }
    node.children = [...node.children.filter(c => !isObject(c) && c !== layout && c.className !== 'UIPadding'),...items];
    node.className = 'UIList';
    node.properties = props;
    changes.push(path+' → UIList '+props.ScrollType+'，方向 '+direction+' → '+props.OverflowType+
      '（旧导出 VERTICAL），列/行间距 '+props.ColumnGap+'/'+props.LineGap+'，条目尺寸按设计像素固定，移除旧滚动偏移。');
  }
  visit(document.root,document.canvas.width,document.canvas.height,source.name);
  return document;
}

export function migrateMini(source: UIDocument) {
  if (source.name.toLowerCase() === 'mainui') throw Error('MainUI 由游戏工程维护。');
  const changes: string[] = [];
  const document = { ...migrateLists(source,changes) };
  const legacy = emptyScripts(source.name);
  const untouched = legacy.source === source.scripts.source && legacy.integration === source.scripts.integration;
  if (untouched || !source.scripts.source.includes('CUIView')) {
    document.scripts = miniScripts(source.name);
    changes.push('用 View 和 Preview 类骨架替换旧脚本。原脚本保存在备份中。');
    if (!untouched) {
      document.scripts.source = 'error("请先从迁移备份移植旧逻辑，再删除本行")\n'+document.scripts.source;
      changes.push('检测到自定义脚本，请从备份移植逻辑。完成前禁止导出。');
    }
  }
  return { document:projectStrategy('mini').validate(document), changes };
}

