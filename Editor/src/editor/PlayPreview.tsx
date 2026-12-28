import { useEffect, useRef, useState } from 'react';
import type { UIDocument, UINode } from '../shared/uiDocument';
import { allNodes, findNode } from '../shared/uiDocument';
import { equal, executeRuntimeBatch } from '../shared/runtime-batch';
import { itemId, type EggyCase } from '../shared/eggyCases';
import { getNode, nodeTree } from '../shared/automation';
import type { ImageAsset } from '../shared/imageAssets';
import type { Point } from '../shared/runtime-mouse';
import { projectStrategy } from './roblox';
import { DocumentPreview } from './Canvas';
import { useRuntime } from './useRuntime';
import { movedPointer } from './runtimeMouse';
import { miniDiagnostics } from './miniDiagnostics';
import { beginListDrag, eggyHits, moveListDrag } from './eggyInput';

type Source = { name: string; mode: 'roblox' | 'eggy' | 'mini'; projectId: string; document: UIDocument; assets: ImageAsset[];
  miniImages?: import('../shared/skinBinding').SkinRender[] };
export type Press = { start: Point; point: Point; button?: string; moved: boolean; list?: ReturnType<typeof beginListDrag> };
export async function canvasPointer(board: HTMLElement, runtime: ReturnType<typeof useRuntime>, eggy:boolean,
pointer: {current: Press|null}, setPressed:(id?:string)=>void, action: 'down' | 'move' | 'up' | 'hover', point: Point) {
  const bounds=board.getBoundingClientRect();
  const x=bounds.x+point.x*bounds.width/board.offsetWidth, y=bounds.y+point.y*bounds.height/board.offsetHeight;
  const target = document.elementFromPoint(x,y) ?? board;
  if (!board.contains(target)) throw Error('目标不在可见画布内。');
  const hits = eggy ? eggyHits(board,x,y) : [];
  const id = eggy ? hits[0] : target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
  if (action==='hover') {
    if (eggy) throw Error('SE 触摸不支持悬停。');
    checked(await runtime.mouse({action,id:id??null}));
    return {hit:id,dispatched:!!id,point};
  }
  let button = target.closest<HTMLElement>('[data-class-name="TextButton"],[data-class-name="ImageButton"]')?.dataset.nodeId;
  if (eggy) {
    for (const hit of hits) {
      const node = findNode(runtime.inspect().frame!.document.root, hit);
      if (!node?.properties.TouchEnabled || node.properties.Disabled) continue;
      if (node.className === 'EUIButton') { button = hit; break; }
      if (node.properties.SwallowTouchEnabled) break;
    }
  }
  if (action === 'down') {
    if (pointer.current) throw Error('已有按下操作，请先 up。');
    pointer.current = { start: point, point, button, moved: false, list: eggy ? beginListDrag(target, board) : undefined };
    if (eggy) setPressed(button);
  }
  const p = pointer.current;
  if (!p) throw Error('请先 down。');
  p.point = point;
  p.moved ||= movedPointer(p.start, point);
  if (p.list && p.moved) moveListDrag(p.list, p.start, point);
  if (eggy) checked(await runtime.eggyTouch(action, point, hits));
  else checked(await runtime.pointer(action, id ?? null, point) as { ok: boolean; error?: string });
  if (action === 'up') {
    pointer.current = null;
    setPressed(undefined);
    if (!eggy && !p.moved && button && p.button === button) checked(await runtime.activate(button));
  }
  return { hit: id, button, dispatched: !!id, point };
}
const paint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
function delay(ms: number) {
  if (!Number.isInteger(ms) || ms < 0 || ms > 5000) throw Error('等待时间须为 0–5000 毫秒整数。');
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}
function checked<T extends { ok: boolean; error?: string }>(result?: T) {
  if (!result?.ok) throw Error(result?.error ?? '会话已结束。');
  return result;
}

export function PlayPreview() {
  const [source, setSource] = useState<Source>();
  useEffect(() => { void window.automation.invoke('play:load').then(setSource); }, []);
  return source ? <Instance {...source} /> : null;
}

function Instance({ name, mode, projectId, document: design, assets, miniImages }: Source) {
  const { width, height } = design.canvas;
  const strategy = projectStrategy(mode);
  const caseActions = useRef<import('../shared/runtime').RuntimeFrame['actions']>(undefined);
  const runtime = useRuntime(design, strategy, actions => caseActions.current?.push(...actions));
  const [pressed, setPressed] = useState<string>();
  const pointer = useRef<Press | null>(null);
  const eggy = mode === 'eggy';
  useEffect(() => {
    if (!runtime.active) { pointer.current = null; setPressed(undefined); }
  }, [runtime.active]);
  useEffect(() => {
    const board = runtime.artboard.current!;
    function rect(id: string) {
      const box = board.querySelector<HTMLElement>('[data-node-id="' + CSS.escape(id) + '"]')?.getBoundingClientRect();
      if (box) return { x: box.x, y: box.y, width: box.width, height: box.height };
    }
    function position(value: Point | string): Point {
      if (typeof value === 'string') {
        const box = rect(value);
        if (!box) throw Error('拖动目标不可见：' + value);
        return position({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      }
      if (!Number.isFinite(value?.x) || !Number.isFinite(value?.y) || value.x < 0 || value.x >= width || value.y < 0 || value.y >= height)
        throw Error(`坐标超出 ${width}×${height} 画布。`);
      return value;
    }
    const input = (action:'down'|'move'|'up', point: Point) => canvasPointer(board,runtime,eggy,pointer,setPressed,action,point);
    function state() {
      const { sessionId, sequence, interaction, logs } = runtime.inspect();
      return { name, projectId, documentId: design.id, interface: design.name, mode, state: sessionId ? 'runtime' : 'design',
        sessionId, sequence, interaction, width, height, pressed: pointer.current?.point,
        mini: runtime.inspect().frame?.mini,
        lastError: [...logs].reverse().find(log => log.kind === 'error')?.message,
        capabilities: { click: true, pointer: true, hover: mode === 'roblox', scroll: true, key: false, type: false } };
    }
    async function waitForAnimation() {
      const deadline = performance.now() + 5000;
      while (runtime.inspect().frame?.animation) {
        if (performance.now() >= deadline) throw Error('等待界面动画结束超时。');
        await paint();
      }
      if (!runtime.inspect().frame) throw Error('运行会话已结束。');
    }
    async function perform(action: string, args: any[]): Promise<any> {
      const { frame, logs } = runtime.inspect(), doc = frame?.document ?? design;
      const [a, b, c] = args;
      switch (action) {
        case 'runCase': {
          if (!eggy || !frame) throw Error('需要蛋仔独立运行会话');
          const entry = a as EggyCase;
          await waitForAnimation();
          if (entry.scene) {
            checked(await runtime.configureEggy({type:'scene',name:entry.scene}));
            await waitForAnimation();
          }
          const actions: NonNullable<typeof frame.actions> = [];
          const steps = entry.steps.map(({item,...step}) => ({...step,id:item?.listId ?? step.id}));
          const batch = await executeRuntimeBatch({steps}, async request => {
            if (request.name === 'uie.debug.get_diagnostics') return runtime.inspect().interaction;
            const {sessionId, revision, ...input} = request.arguments;
            const action = request.name.split('.').at(-1);
            caseActions.current = actions;
            try {
              const result = action === 'click' ? await perform('click',[input.id])
                : checked(await runtime.mouse({...input,action} as import('../shared/runtime-mouse').MouseAction));
              await waitForAnimation();
              return {...result,reason:result.reason ?? null,result:{ok:true}};
            } finally {
              caseActions.current = undefined;
            }
          }, () => runtime.inspect().frame, () => {}, () => runtime.inspect().interaction, index => {
            const item = entry.steps[index].item;
            return item && itemId(runtime.inspect().frame!,item);
          });
          const counts = (entry.expectedActions ?? []).map(expected => ({...expected,
            actual:actions.filter(action => action.name === expected.name && equal(action.payload,expected.payload)).length}));
          return {...batch,name:entry.name, actions, counts, logs:runtime.inspect().logs,
            success:batch.success && counts.every(c => c.count === c.actual)};
        }
        case 'cancelInput':
          if (pointer.current) { pointer.current = null; setPressed(undefined); await runtime.cancelMouse(); }
          return true;
        case 'state': return state();
        case 'snapshot': return doc;
        case 'diagnostics':
          if (mode !== 'mini') throw Error('此检查仅支持 Mini。');
          await paint();
          return { ...state(),layoutIssues:miniDiagnostics(doc,board) };
        case 'scene':
          if (!frame?.mini?.scenes.includes(a)) throw Error('当前会话没有该模拟场景。');
          pointer.current = null;
          checked(await runtime.scene(a));
          return state();
        case 'logs': return logs;
        case 'tree': return nodeTree(doc, { depth: a ?? 64, maxNodes: b ?? 500 });
        case 'get': return { ...getNode(doc, { id: a }) as object, rect: rect(a) };
        case 'find': {
          const root = b === undefined ? doc.root : findNode(doc.root, b);
          if (!root) throw Error('查找范围不存在。');
          const matches = allNodes(root).filter(n => n.name === a);
          if (matches.length > 1) throw Error('节点重名，请指定父节点：' + matches.map(n => n.id).join(', '));
          const node = matches[0];
          return node ? { name: node.name, id: node.id, className: node.className } : null;
        }
        case 'compare': return compareFrames(a,b,c);
        case 'screenshot': {
          await paint();
          const deadline = performance.now() + 8000;
          while (board.querySelector('[data-skin-pending]')) {
            if (performance.now() > deadline) throw Error('皮肤渲染超时。');
            await paint();
          }
          const error = board.querySelector('[data-skin-error]');
          if (error) throw Error(error.textContent ?? '皮肤加载失败。');
          await Promise.all([document.fonts.ready, ...Array.from(board.querySelectorAll('img'), img => img.decode())]);
          await paint();
          return { ...state(), missingImages: Array.from(board.querySelectorAll('.preview-image-missing'),
            el => el.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId) };
        }
        case 'run':
          if (frame) throw Error('已经运行，请用 reset 重新初始化。');
          checked(await runtime.start()); return state();
        case 'wait': await delay(a); return state();
      }
      if (!frame) throw Error('当前为设计态，请先 run。');
      if (action === 'reset' || action === 'stop') {
        pointer.current = null; setPressed(undefined);
        checked(action === 'stop' ? await runtime.stop() : await runtime.reset());
        return state();
      }
      if (action === 'click' && typeof a === 'string') {
        const node = findNode(doc.root, a);
        if (!node || !strategy.automation.runtime.clickableNodeTypes.includes(node.className)) throw Error('目标不是可点击按钮。');
        const visible = (n: UINode): boolean => (n.className === 'ScreenGui' ? !!n.properties.Enabled : n.properties.Visible !== false)
          && (n.id === a || n.children.some(visible));
        if (!visible(doc.root)) return { dispatched: false, reason: 'hidden' };
        if (frame.animation || frame.disabled.includes(a) || (eggy && !node.properties.TouchEnabled)) return { dispatched: false, reason: 'disabled' };
        checked(await runtime.activate(a));
        return { dispatched: true, hit: a };
      }
      switch (action) {
        case 'hover':
          if (mode !== 'roblox') throw Error('当前平台不支持悬停。');
          if (a?.x!==undefined) return canvasPointer(board,runtime,eggy,pointer,setPressed,'hover',position(a));
          return checked(await runtime.mouse({ action, id: a ?? null }));
        case 'scroll': return checked(await runtime.mouse({ action, id: a, delta: { x: b, y: c } }));
        case 'click': await input('down', position({ x: a, y: b })); return input('up', { x: a, y: b });
        case 'down': case 'move': return input(action, position({ x: a, y: b }));
        case 'up':
          if (!pointer.current) throw Error('请先 down。');
          return input('up', pointer.current.point);
        case 'drag': {
          const from = position(a), to = position(b), duration = c?.duration ?? 250;
          if (c?.holdMs !== undefined && (!Number.isInteger(c.holdMs) || c.holdMs < 0 || c.holdMs > 5000)) throw Error('holdMs 超出范围。');
          if (!Number.isInteger(duration) || duration < 0 || duration > 5000) throw Error('duration 超出范围。');
          await input('down', from);
          await delay(c?.holdMs ?? 0);
          const steps = c?.steps ?? Math.min(32, Math.max(1, Math.ceil(duration / 20)));
          if (!Number.isInteger(steps)||steps<1||steps>32) throw Error('steps 超出范围。');
          for (let i = 1; i <= steps; i++) {
            await delay(Math.round(duration / steps));
            await input('move', { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps });
          }
          return input('up', to);
        }
        default: throw Error('未知操作。');
      }
    }
    const off = window.automation.onRequest(async request => {
      try {
        const result = await perform(request.name, request.arguments.args as any[]);
        if (!['tree', 'find', 'get', 'state', 'logs', 'screenshot', 'compare'].includes(request.name)) await paint();
        return result;
      } catch (error) {
        if (pointer.current) { pointer.current = null; setPressed(undefined); await runtime.cancelMouse(); }
        throw error;
      }
    });
    void window.automation.invoke('play:ready');
    return off;
  }, []);
  return <div ref={runtime.artboard} className="ui-artboard" style={{ width, height, overflow: 'hidden' }}>
    <DocumentPreview key={runtime.inspect().sessionId ?? 'design'} document={runtime.frame?.document ?? design} strategy={strategy} imageAssets={assets} runtime={runtime} pressed={pressed}
      miniSnapshot={(runtime.frame?.mini?.opened?.length ?? 0) > 1 ? undefined : miniImages} />
  </div>;
}

type ComparisonFrame = {data:string,meta:{platform:string,interface:string,mode:string,width:number,height:number}};

async function compareFrames(left:ComparisonFrame,right:ComparisonFrame,region:{x:number,y:number,width:number,height:number}) {
  const frames=await Promise.all([left,right].map(async ({data,meta})=>{
    const img=new Image();
    img.src='data:image/png;base64,'+data;
    await img.decode();
    const w=meta.width*region.width, h=meta.height*region.height;
    const cropped=region.width<1 || region.height<1;
    const scale=Math.min(640/w,(cropped?480:360)/h);
    return {img,meta,w:Math.max(1,Math.round(w*scale)),h:Math.max(1,Math.round(h*scale))};
  }));
  const pane=Math.max(420,...frames.map(f=>f.w)), height=Math.max(...frames.map(f=>f.h));
  const canvas=document.createElement('canvas');
  canvas.width=pane*2+8;
  canvas.height=height+42;
  const ctx=canvas.getContext('2d')!;
  ctx.fillStyle='#121822';
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.font='bold 17px "Microsoft YaHei", sans-serif';
  frames.forEach(({img,meta,w,h},i)=>{
    const x=i*(pane+8);
    ctx.fillStyle=i?'#ffc573':'#83d6ff';
    ctx.fillRect(x,0,pane,3);
    const label=[i?'B  目标':'A  来源',meta.platform,meta.width+' × '+meta.height,
      meta.mode==='running'?'运行':'设计',meta.interface].join('   ·   ');
    ctx.fillText(label,x+12,29,pane-24);
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(img,img.width*region.x,img.height*region.y,img.width*region.width,img.height*region.height,
      x+Math.floor((pane-w)/2),42+Math.floor((height-h)/2),w,h);
  });
  return {data:canvas.toDataURL('image/png').split(',')[1],width:canvas.width,height:canvas.height};
}
