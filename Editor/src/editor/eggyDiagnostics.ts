import { allNodes, type UIDocument } from '../shared/uiDocument';
import { eggyHits } from './eggyInput';
import { eggyPaths } from './eggyList';

function intersect(a: DOMRect, b: DOMRect) {
  const x = Math.max(a.left,b.left), y = Math.max(a.top,b.top);
  const w = Math.min(a.right,b.right) - x, h = Math.min(a.bottom,b.bottom) - y;
  return w > 0 && h > 0 ? new DOMRect(x,y,w,h) : null;
}

// Browser bounds include applied ancestor transforms and scrolling.
export function eggyLayoutDiagnostics(board: HTMLElement | null, doc: UIDocument) {
  const viewport = [doc.canvas.width, doc.canvas.height];
  const frame = board?.getBoundingClientRect();
  if (!board || !frame?.width || !frame.height) return { viewport, unavailable:'画布不可见' };
  const scale = frame.width / doc.canvas.width;
  const logical = (r: DOMRect) => [r.left-frame.left, r.top-frame.top, r.width, r.height]
    .map(n => Math.round(10*n/scale)/10);
  const nodes = new Map(allNodes(doc.root).map(n => [n.id,n]));
  const paths = eggyPaths(doc.root), issues: Record<string,unknown>[] = [];
  const rows = new Map<Element, {id:string; rect:DOMRect}[]>();
  const measure = document.createElement('canvas').getContext('2d');
  for (const element of board.querySelectorAll<HTMLElement>('[data-node-id]')) {
    const id = element.dataset.nodeId!, node = nodes.get(id);
    if (!node || !element.offsetWidth || !element.offsetHeight) continue;
    const rect = element.getBoundingClientRect();
    let visible = intersect(frame,rect), clipped = false, inList = false;
    for (let p = element.parentElement; p && p !== board; p = p.parentElement) {
      const list = p.parentElement?.dataset.className === 'EUIListView';
      inList ||= list;
      if (!visible || getComputedStyle(p).overflow === 'visible') continue;
      const part = intersect(visible,p.getBoundingClientRect());
      if (!list && part && (part.width < visible.width-scale || part.height < visible.height-scale)) clipped = true;
      visible = part;
    }
    const warn = (type:string, reason:string, detail = {}) => issues.push({
      page:doc.name, nodeId:id, path:paths.get(id), bounds:logical(rect), severity:'warning', type, reason, ...detail,
    });
    const p = node.properties;
    const control = !!(p.Text || p.ButtonText || p.TouchEnabled);
    if (!inList && control && (rect.left < frame.left-scale || rect.top < frame.top-scale ||
        rect.right > frame.right+scale || rect.bottom > frame.bottom+scale)) warn('outOfBounds','控件边界超出逻辑视口');
    if (!visible) continue;
    if (control && clipped) warn('clipped','祖先裁剪了部分控件', {visible:logical(visible)});
    const text = element.querySelector<HTMLElement>(':scope > [data-eui-text]');
    if (text && (text.scrollWidth > text.clientWidth+1 || text.scrollHeight > text.clientHeight+1)) {
      let measuredWidth = text.scrollWidth, measuredHeight = text.scrollHeight;
      // A single line box can include empty leading above and below the glyphs.
      const value = String(p.ButtonText || p.Text || p.PlaceHolderText || '');
      if (measure && value && !value.includes('\n')) {
        const style = getComputedStyle(text);
        measure.font = [style.fontStyle,style.fontWeight,style.fontSize,style.fontFamily].join(' ');
        const metrics = measure.measureText(value);
        if (metrics.width <= text.clientWidth) {
          measuredHeight = metrics.actualBoundingBoxAscent + metrics.actualBoundingBoxDescent;
          measuredWidth = metrics.actualBoundingBoxLeft + metrics.actualBoundingBoxRight;
        }
      }
      if (measuredWidth > text.clientWidth+1 || measuredHeight > text.clientHeight+1)
        warn('textOverflow','当前预览字体排版超出文本区域', {measuredWidth, measuredHeight});
    }
    const parent = element.parentElement!;
    if (parent.parentElement?.dataset.className === 'EUIListView') {
      const siblings = rows.get(parent) ?? [];
      for (const other of siblings) {
        const area = intersect(visible,other.rect);
        if (area && Math.min(area.width,area.height) > scale)
          warn('listOverlap','列表项可见边界相交，请核对旋转与间距',{other:other.id,intersection:logical(area)});
      }
      siblings.push({id,rect:visible});
      rows.set(parent,siblings);
    }
    if (node.className !== 'EUIButton' || !p.TouchEnabled || p.Disabled) continue;
    const hits = eggyHits(board,visible.x+visible.width/2,visible.y+visible.height/2);
    if (!hits.includes(id)) continue;
    for (const other of hits) {
      if (other === id) break;
      const blocker = nodes.get(other)?.properties;
      if (!blocker?.TouchEnabled || blocker.Disabled || !blocker.SwallowTouchEnabled) continue;
      const hit = board.querySelector<HTMLElement>(`[data-eui-hit="${CSS.escape(other)}"]`);
      const area = hit && intersect(visible,hit.getBoundingClientRect());
      if (area) warn('blocked','按钮可见区域中心被其他控件吞触',{other,intersection:logical(area)});
      break;
    }
  }
  return {viewport,origin:'top-left', geometry:'屏幕轴对齐包围盒，旋转控件需复核',issues};
}
