import { allNodes, type UIDocument } from '../shared/uiDocument';
import { nodePaths } from './miniList';

type Rect = {x:number;y:number;width:number;height:number};
function intersect(a:Rect,b:Rect) {
  const x = Math.max(a.x,b.x), y = Math.max(a.y,b.y);
  const width = Math.min(a.x+a.width,b.x+b.width)-x, height = Math.min(a.y+a.height,b.y+b.height)-y;
  if (width > 0 && height > 0) return {x,y,width,height};
}

export function miniDiagnostics(doc:UIDocument, board:HTMLElement | null) {
  const issues: {interface:string; id:string; path:string; viewport:UIDocument['canvas']; type:string; rect:Rect; other?:Rect; reason:string}[] = [];
  if (!board || !board.offsetWidth) return issues;
  const bounds = board.getBoundingClientRect(), scale = bounds.width/doc.canvas.width;
  if (!scale) return issues;
  const paths = nodePaths(doc.root), nodes = new Map(allNodes(doc.root).map(n => [n.id,n]));
  const viewport = {x:0,y:0,...doc.canvas};
  function box(element:Element) {
    const b = element.getBoundingClientRect();
    return {x:(b.x-bounds.x)/scale,y:(b.y-bounds.y)/scale,width:b.width/scale,height:b.height/scale};
  }
  const siblings = new Map<string,Rect[]>();
  for (const el of board.querySelectorAll<HTMLElement>('[data-node-id]')) {
    const id = el.dataset.nodeId!, node = nodes.get(id);
    if (!node) continue;
    const rect = box(el);
    let clipped:Rect|undefined = rect;
    const parent = el.parentElement?.closest<HTMLElement>('[data-node-id]');
    for (let ancestor = parent; ancestor && clipped; ancestor = ancestor.parentElement?.closest<HTMLElement>('[data-node-id]')) {
      const owner = nodes.get(ancestor.dataset.nodeId!);
      if (!owner) continue;
      if (owner.className === 'UIList' ? owner.properties.OverflowType !== 'VISIBLE' :
          owner.properties.ClipsDescendants || ['CanvasGroup','ScrollingFrame'].includes(owner.className))
        clipped = intersect(clipped,box(ancestor));
    }
    if (!clipped || !rect.width || !rect.height) continue;
    const issue = (type:string,reason:string,other?:Rect) => issues.push({interface:doc.name,id,path:paths.get(id)!,viewport:doc.canvas,type,rect,other,reason});
    if (clipped.x < -1 || clipped.y < -1 || clipped.x+clipped.width > viewport.width+1 || clipped.y+clipped.height > viewport.height+1)
      issue('bounds','可见区域超出画布',viewport);
    const text = el.querySelector<HTMLElement>(':scope > div > .preview-text-fill');
    if (text && (text.scrollWidth > text.clientWidth+1 || text.scrollHeight > text.clientHeight+1))
      issue('text','文字超出文本框');
    const parentId = parent?.dataset.nodeId;
    if (parentId && nodes.get(parentId)?.className === 'UIList') {
      const items = siblings.get(parentId) ?? [];
      const overlap = items.find(r => {
        const area = intersect(r,clipped!);
        return area && area.width > 1 && area.height > 1;
      });
      if (overlap) issue('overlap','同一列表内两个可见条目重叠',overlap);
      items.push(clipped);
      siblings.set(parentId,items);
    }
    if (node.className.endsWith('Button')) {
      const area = intersect(clipped,viewport);
      if (!area) continue;
      const hit = document.elementFromPoint(bounds.x+(area.x+area.width/2)*scale,bounds.y+(area.y+area.height/2)*scale);
      if (hit && board.contains(hit) && !el.contains(hit)) issue('occluded','按钮可见区域中心疑似被遮挡',box(hit));
    }
  }
  return issues;
}
