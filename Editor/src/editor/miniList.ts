import { allNodes, type UIDocument, type UINode, type Vector2 } from '../shared/uiDocument';
import type { PreviewRect } from './strategy';

export const arrangements = ['SINGLE_COLUMN', 'SINGLE_ROW', 'FLOW_HORIZONTAL', 'FLOW_VERTICAL', 'PAGINATION'];
export function withoutListSession(document:UIDocument) {
  const snapshot = structuredClone(document);
  for (const node of allNodes(snapshot.root)) if (node.className === 'UIList') {
    delete node.properties.CanvasPosition;
    delete node.miniVirtual;
  }
  return snapshot;
}
export const overflows = ['VISIBLE', 'HIDDEN', 'HORIZONTAL', 'VERTICAL', 'BOTH'];
export const horizontalAlign = ['Left', 'Center', 'Right'];
export const verticalAlign = ['Top', 'Center', 'Bottom'];
export const listLabels: Record<string, string> = {
  SINGLE_COLUMN: '单列', SINGLE_ROW: '单行', FLOW_HORIZONTAL: '横向流式', FLOW_VERTICAL: '纵向流式', PAGINATION: '分页',
  VISIBLE: '显示溢出', HIDDEN: '裁剪', HORIZONTAL: '横滚', VERTICAL: '纵滚', BOTH: '双轴',
  ColumnGap: '列间距', LineGap: '行间距', ColumnCount: '列数', LineCount: '行数', AutoResizeItem: '自动调整尺寸',
  FoldInvisibleItems: '折叠隐藏项', Bounceback: '回弹', ScrollItemToViewOnClick: '点击滚入视野',
  HorizontalAlign: '水平对齐', VerticalAlign: '垂直对齐', ScrollType: '排列', OverflowType: '溢出',
};
export function listFields({ properties: p }: UINode) {
  const ScrollType = arrangements.indexOf(String(p.ScrollType));
  return {
    ScrollType, OverflowType: overflows.indexOf(String(p.OverflowType)),
    ColumnCount: ScrollType === 2 || ScrollType === 4 ? Number(p.ColumnCount) : 0,
    LineCount: ScrollType >= 3 ? Number(p.LineCount) : 0,
    ColumnGap: Number(p.ColumnGap), LineGap: Number(p.LineGap),
    HorizontalAlign: horizontalAlign.indexOf(String(p.HorizontalAlign)), VerticalAlign: verticalAlign.indexOf(String(p.VerticalAlign)),
    Padding: p.Padding as number[], AutoResizeItem: p.AutoResizeItem, Bounceback: p.Bounceback,
    FoldInvisibleItems: p.FoldInvisibleItems, ScrollItemToViewOnClick: p.ScrollItemToViewOnClick,
  };
}

export function nodePaths(root: UINode) {
  const paths = new Map<string, string>();
  function visit(node: UINode, path: string) {
    paths.set(node.id, path);
    node.children.forEach(child => visit(child, path + '/' + child.name));
  }
  visit(root, root.name);
  return paths;
}

export function checkLists(root: UINode, warnings: string[] = []) {
  const paths = nodePaths(root), nodes = new Map(allNodes(root).map(n => [n.id, n]));
  const errors: string[] = [];
  for (const node of nodes.values()) {
    const path = paths.get(node.id);
    if (node.className !== 'UIList') {
      if (node.miniList !== undefined) errors.push(path + ' 不支持 miniList');
      continue;
    }
    const p = listFields(node);
    if (p.ScrollType === 2 && p.OverflowType === 2) warnings.push(path + ' 横向流式建议使用 VERTICAL');
    if (p.ScrollType === 3 && p.OverflowType === 3) warnings.push(path + ' 纵向流式建议使用 HORIZONTAL');
    const check = (target: UINode) => {
      for (const inner of allNodes(target)) if (inner.className === 'UIList')
        errors.push(path + ' 不支持嵌套列表 ' + paths.get(inner.id));
    };
    node.children.forEach(check);
    if (node.miniList === undefined) continue;
    const m = node.miniList, ids = m?.templateNodeIds;
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || Object.keys(m).some(k => !['templateNodeIds','previewCounts'].includes(k)))
      throw Error(path + '.miniList.templateNodeIds 无效或重复');
    for (const id of ids) {
      const target = nodes.get(id);
      if (!target?.properties.Size || allNodes(node).includes(target)) errors.push(path + ' 模板无效 ' + id);
      else check(target);
    }
    const counts = m.previewCounts;
    if (counts !== undefined && (!counts || typeof counts !== 'object' || Array.isArray(counts) ||
      Object.entries(counts).some(([id,n]) => !ids.includes(id) || !Number.isSafeInteger(n) || n < 0)))
      errors.push(path + '.miniList.previewCounts 无效');
    else if (ids.reduce((sum,id) => sum + (counts?.[id] ?? 1), node.children.filter(n => n.properties.Size).length) > 5000)
      errors.push(path + ' 设计预览最多支持 5000 个条目');
  }
  if (errors.length) throw Error(errors.join('\n'));
}

export function arrangeList(node: UINode, width: number, height: number, rects: Map<string, PreviewRect>, position: Vector2 = { x: 0, y: 0 }) {
  const p = listFields(node), [left,right,top,bottom] = p.Padding;
  const w = Math.max(0, width-left-right), h = Math.max(0, height-top-bottom);
  const items = node.children.filter(c => rects.has(c.id) && (!p.FoldInvisibleItems || c.properties.Visible));
  const gx = p.ColumnGap, gy = p.LineGap, mode = p.ScrollType;
  const first = node.miniVirtual?.cell ?? (items.length ? rects.get(items[0].id)! : undefined);
  const capacity = (size: number, gap: number, item: number) => Math.max(1, Math.floor((size+gap)/Math.max(1,item+gap)));
  const cols = p.ColumnCount || capacity(w,gx,first ? first.width*first.scale : 1);
  const rows = p.LineCount || capacity(h,gy,first ? first.height*first.scale : 1);
  if (node.miniVirtual) {
    const {cell,total,indices} = node.miniVirtual;
    const a = p.AutoResizeItem && mode !== 1 && mode !== 3 ? mode === 0 ? w : Math.max(0,(w+gx)/cols-gx) : cell.width*cell.scale;
    const b = p.AutoResizeItem && mode !== 0 && mode !== 2 ? mode === 1 ? h : Math.max(0,(h+gy)/rows-gy) : cell.height*cell.scale;
    const nx = mode === 0 ? 1 : mode === 1 ? total : mode === 3 ? Math.ceil(total/rows) : Math.min(cols,total);
    const ny = mode === 1 ? 1 : mode === 0 ? total : mode === 3 ? Math.min(rows,total) : Math.min(mode === 4 ? rows : total, Math.ceil(total/cols));
    const pages = mode === 4 ? Math.max(0,Math.ceil(total/(cols*rows))-1) : 0;
    const endX = total ? nx*(a+gx)-gx : 0, endY = total ? ny*(b+gy)-gy : 0;
    const range = { x: [2,4].includes(p.OverflowType) ? pages*width+Math.max(0,endX-w) : 0,
      y: p.OverflowType >= 3 ? Math.max(0,endY-h) : 0 };
    const offset = { x: Math.max(0,Math.min(position.x,range.x)), y: Math.max(0,Math.min(position.y,range.y)) };
    function cellAt(i: number) {
      const col = mode === 3 ? Math.floor(i/rows) : i%nx;
      const row = mode === 3 ? i%rows : Math.floor(i/nx)%ny;
      const page = mode === 4 ? Math.floor(i/(cols*rows)) : 0;
      return { x: left+page*width+col*(a+gx)+Math.max(0,w-endX)*p.HorizontalAlign/2-offset.x,
        y: top+row*(b+gy)+Math.max(0,h-endY)*p.VerticalAlign/2-offset.y,
        width: a/cell.scale, height: b/cell.scale, scale:cell.scale };
    }
    node.children.filter(child => rects.has(child.id)).forEach((child,i) => {
      if (indices[i] !== undefined) rects.set(child.id,cellAt(indices[i]));
    });
    return { range, position:offset, rects, cellAt };
  }
  let x = 0, y = 0, span = 0, count = 0, page = 0, line = 0, endX = 0, endY = 0;
  for (const item of items) {
    const r = rects.get(item.id)!;
    if (p.AutoResizeItem) {
      if (mode === 0 || mode === 2 || mode === 4) r.width = (mode === 0 ? w : Math.max(0,(w+gx)/cols-gx))/r.scale;
      if (mode === 1 || mode >= 3) r.height = (mode === 1 ? h : Math.max(0,(h+gy)/rows-gy))/r.scale;
    }
    const a = r.width*r.scale, b = r.height*r.scale;
    const down = mode === 0 || mode === 3;
    if (count && mode >= 2 && (down ? p.LineCount ? count >= rows : y+b > h : p.ColumnCount ? count >= cols : x+a > w)) {
      if (down) { x += span+gx; y = 0; }
      else { y += span+gy; x = 0; line++; }
      span = count = 0;
    }
    if (mode === 4 && (line >= rows || (!p.LineCount && y > 0 && y+b > h))) {
      page++; line = x = y = count = span = 0;
    }
    r.x = left + x + page*width; r.y = top + y;
    endX = Math.max(endX, x+page*width+a); endY = Math.max(endY, y+b);
    if (down) y += b+gy; else x += a+gx;
    span = Math.max(span, down ? a : b);
    count++;
  }
  const range = { x: [2,4].includes(p.OverflowType) ? Math.max(0,endX-w,page*width) : 0,
    y: p.OverflowType >= 3 ? Math.max(0,endY-h) : 0 };
  const offset = { x: Math.max(0,Math.min(position.x,range.x)), y: Math.max(0,Math.min(position.y,range.y)) };
  for (const item of items) {
    const r = rects.get(item.id)!;
    r.x += Math.max(0,w-endX)*p.HorizontalAlign/2-offset.x;
    r.y += Math.max(0,h-endY)*p.VerticalAlign/2-offset.y;
  }
  return { range, position: offset, rects };
}
