import { adaptedDocument, eggyCanvases, updateMargins } from './eggyAdapt';
import { skinFrame } from './skinBake';
import { EggyPreview, useSkinImages } from './EggyPreview';
import { beginListDrag, eggyHits, moveListDrag } from './eggyInput';
import { localDelta, layoutOwner, parentDelta } from './eggy';
import { runtimeGeometry, localMousePoint, movedPointer } from './runtimeMouse';
import { miniDiagnostics } from './miniDiagnostics';
import { memo, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import { findNode, findParent, updateNode, type SkinDraft, type UIDocument, type UDim, type UDim2, type UINode, type Vector2 } from '../shared/uiDocument';
import type { DocumentEditor } from './useDocumentEditor';
import type { PreviewRect, ProjectStrategy } from './strategy';
import { auxiliary, isObject, layoutComponent, robloxStrategy } from './roblox';
import { pixels } from './layout';
import { channels, gradientStyle, imageGradient, rgba, scrollGeometry } from './appearance';
import scrollTop from '../assets/roblox-scrollbars/scroll-top.png';
import scrollMiddle from '../assets/roblox-scrollbars/scroll-middle.png';
import scrollBottom from '../assets/roblox-scrollbars/scroll-bottom.png';
import { applyImageAsset, imagePreviewResolver, type ImageAsset } from '../shared/imageAssets';
import { insertNode } from './commands';
import { textFont, textFontSize } from './text';

interface Gesture {
  pointerId: number; x: number; y: number; kind: 'pan' | 'move' | 'resize';
  pan: { x: number; y: number }; node?: UINode; document: UIDocument; scale: number; rotation: number;
}
export function DocumentCanvas({ editor, visible = true }: { editor: DocumentEditor; visible?: boolean }) {
  const viewport = useRef<HTMLDivElement>(null);
  const [zoomLevel, setZoomLevel] = useState(1);
  const [fitScale, setFitScale] = useState(1);
  const zoom = fitScale / zoomLevel;
  const [pan, setPan] = useState({ x: 24, y: 24 });
  const [draft, setDraft] = useState<UIDocument | null>(null);
  const draftRef = useRef<UIDocument | null>(null);
  const gesture = useRef<Gesture | null>(null);
  const [space, setSpace] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const runtimeRef = useRef(editor.runtime); runtimeRef.current = editor.runtime;
  const editView = useRef<{ zoom: number; pan: { x: number; y: number } } | null>(null);
  const mouseGesture = useRef<{ pointerId: number; buttonId: string | null; button: number; start: { x: number; y: number }; moved: boolean; list?: ReturnType<typeof beginListDrag>; scroll?: { id: string; axis: 'x' | 'y'; position: number; ratio: number; start: number; matrix: NonNullable<ReturnType<typeof runtimeGeometry>>['matrix'] } } | null>(null);
  const suppressClick = useRef(false);
  useEffect(() => {
    const active = mouseGesture.current;
    mouseGesture.current = null; suppressClick.current = true;
    if (active && viewport.current?.hasPointerCapture(active.pointerId)) viewport.current.releasePointerCapture(active.pointerId);
  }, [editor.runtime.inputMode]);
  useEffect(() => {
    const start = () => setCapturing(true), end = () => setCapturing(false);
    window.addEventListener('uie:screenshot-start', start); window.addEventListener('uie:screenshot-end', end);
    return () => { window.removeEventListener('uie:screenshot-start', start); window.removeEventListener('uie:screenshot-end', end); };
  }, []);
  const [pressed, setPressed] = useState<string>();
  const shown = editor.runtime.frame?.document ?? draft ?? editor.preview;
  useEffect(() => {
    const clear = () => setPressed(undefined);
    clear();
    window.addEventListener('blur', clear);
    return () => window.removeEventListener('blur', clear);
  }, [editor.runtime.active]);
  const { width: cw, height: ch } = shown.canvas;
  useEffect(() => {
    const down = (event: KeyboardEvent) => { if (!runtimeRef.current.active && event.code === 'Space' && event.target instanceof HTMLElement && !event.target.closest('input,textarea,select,button')) { event.preventDefault(); setSpace(true); } };
    const up = (event: KeyboardEvent) => { if (event.code === 'Space') setSpace(false); };
    const blur = () => { if (runtimeRef.current.active) void runtimeRef.current.cancelMouse(); mouseGesture.current = null; setSpace(false); gesture.current = null; draftRef.current = null; setDraft(null); };
    window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
    return () => { window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); };
  }, []);
  function fit() {
    const area = viewport.current!;
    const padding = editor.runtime.active ? 48 : 0;
    const scale = Math.max(.001, Math.min((area.clientWidth - padding) / cw, (area.clientHeight - padding) / ch));
    setFitScale(scale); setZoomLevel(1); setPan({ x: (area.clientWidth - cw * scale) / 2, y: (area.clientHeight - ch * scale) / 2 });
  }
  useEffect(() => { if (visible) fit(); }, [editor.document.id, visible, cw, ch]);
  useEffect(() => {
    if (!visible) return;
    const area = viewport.current!;
    const padding = editor.runtime.active ? 48 : 0;
    let previous = { width: area.clientWidth, height: area.clientHeight };
    const observer = new ResizeObserver(() => {
      const width = area.clientWidth, height = area.clientHeight;
      const scale = Math.max(.001, Math.min((width - padding) / cw, (height - padding) / ch));
      const oldScale = Math.max(.001, Math.min((previous.width - padding) / cw, (previous.height - padding) / ch));
      const old = previous; previous = { width, height };
      setFitScale(scale);
      setPan(current => ({ x: width / 2 + (current.x - old.width / 2) * scale / oldScale, y: height / 2 + (current.y - old.height / 2) * scale / oldScale }));
    });
    const preventWheelDefault = (event: WheelEvent) => {
      if (editor.strategy.mode === 'eggy' && (event.target as HTMLElement).closest('[data-eui-scroll]')) return;
      event.preventDefault();
    };
    area.addEventListener('wheel', preventWheelDefault, { passive: false });
    observer.observe(area);
    return () => { observer.disconnect(); area.removeEventListener('wheel', preventWheelDefault); };
  }, [editor.runtime.active, visible, cw, ch]);
  useEffect(() => {
    if (!editor.runtime.active) {
      if (editView.current && editor.strategy.mode === 'eggy') { editView.current = null; if (visible) fit(); }
      if (editView.current) { setZoomLevel(editView.current.zoom); setPan(editView.current.pan); editView.current = null; }
      mouseGesture.current = null; return;
    }
    editView.current = { zoom: zoomLevel, pan };
    setSpace(false); gesture.current = null; draftRef.current = null; setDraft(null);
    fit();
  }, [editor.runtime.active]);
  function nodeId(target: EventTarget) { return (target as HTMLElement).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId ?? null; }
  function point(event: PointerEvent) {
    const rect = viewport.current!.getBoundingClientRect();
    return { x: (event.clientX - rect.left - pan.x) / zoom, y: (event.clientY - rect.top - pan.y) / zoom };
  }
  const eggy = editor.strategy.mode === 'eggy';
  function hitStack(event: PointerEvent) {
    return eggyHits(editor.runtime.artboard.current!, event.clientX, event.clientY);
  }
  function runtimeDown(event: PointerEvent) {
    if (eggy && event.button !== 0) return;
    if (!editor.runtime.ready || mouseGesture.current || ![0, 1, 2].includes(event.button) || (editor.runtime.inputMode === 'mobile' && event.button !== 0)) return;
    event.preventDefault();
    const id = nodeId(event.target), bar = (event.target as HTMLElement).closest<HTMLElement>('[data-scroll-axis]');
    suppressClick.current = false;
    const active: NonNullable<(typeof mouseGesture)['current']> = { pointerId: event.pointerId, buttonId: (event.target as HTMLElement).closest<HTMLElement>('[data-class-name="TextButton"], [data-class-name="ImageButton"]')?.dataset.nodeId ?? null, button: event.button, start: point(event), moved: false };
    if (bar && id && event.button === 0 && editor.runtime.inputMode === 'pc') {
      const axis = bar.dataset.scrollAxis as 'x' | 'y';
      const { matrix } = runtimeGeometry(editor.runtime.frame!, editor.strategy, id)!;
      active.scroll = { id, axis, matrix, start: localMousePoint(matrix, point(event))[axis], position: Number(bar.dataset.position), ratio: Number(bar.dataset.max) / Math.max(.001, Number(bar.dataset.travel)) };
    }
    if (eggy) {
      active.list = beginListDrag(event.target as HTMLElement, editor.runtime.artboard.current!);
      for (const hit of hitStack(event)) {
        const node = findNode(shown.root, hit);
        if (!node?.properties.TouchEnabled || node.properties.Disabled) continue;
        if (node.className === 'EUIButton') { active.buttonId = hit; setPressed(hit); break; }
        if (node.properties.SwallowTouchEnabled) break;
      }
    }
    mouseGesture.current = active;
    viewport.current!.setPointerCapture(event.pointerId);
    if (eggy) { void editor.runtime.eggyTouch('down', point(event), hitStack(event)); return; }
    void editor.runtime.pointer('down', id, point(event), event.button, event.timeStamp, !!active.scroll);
  }
  function runtimeMove(event: PointerEvent) {
    const active = mouseGesture.current;
    if (active && active.pointerId !== event.pointerId) return;
    const mergeMove = active?.moved && !active.scroll;
    if (active) {
      active.moved ||= movedPointer(active.start, point(event));
      suppressClick.current = active.moved;
      if (active.list && active.moved) {
        moveListDrag(active.list, active.start, point(event));
      }
      if (active.scroll) {
        const { id, axis, position, ratio, matrix, start } = active.scroll;
        void editor.runtime.mouse({ action: 'scroll', id, to: { [axis]: position + ((localMousePoint(matrix, point(event))[axis] - start) * ratio) } });
      }
    }
    if (eggy) {
      if (active) {
        if (active.buttonId && !hitStack(event).includes(active.buttonId)) setPressed(undefined);
        void editor.runtime.eggyTouch('move', point(event));
      }
      return;
    }
    void editor.runtime.pointer('move', nodeId(event.target), point(event), event.button, event.timeStamp, false, mergeMove);
  }
  function runtimeUp(event: PointerEvent, cancel = false) {
    const active = mouseGesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    mouseGesture.current = null;
    if (eggy) { setPressed(undefined); void editor.runtime.eggyTouch(cancel ? 'cancel' : 'up', point(event), hitStack(event)); }
    else void editor.runtime.pointer(cancel ? 'cancel' : 'up', nodeId(event.target), point(event), event.button, event.timeStamp);
    if (viewport.current?.hasPointerCapture(event.pointerId)) viewport.current.releasePointerCapture(event.pointerId);
    const releasedButton = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-class-name="TextButton"], [data-class-name="ImageButton"]')?.dataset.nodeId;
    if (editor.strategy.mode !== 'mini' && !cancel && !active.moved && !active.scroll && active.button === 0 && active.buttonId && active.buttonId === releasedButton) void editor.runtime.activate(active.buttonId);
  }
  function start(event: PointerEvent, kind: Gesture['kind'], node?: UINode) {
    if ((editor.busy && !editor.runtime.active) || editor.runtime.active || gesture.current || ![0, 1].includes(event.button)) return;
    event.preventDefault(); event.stopPropagation();
    if (node && editor.select(node.id) === false) return;
    const parent = node && findParent(shown.root, node.id);
    const layout = parent && (eggy ? layoutOwner(shown.root, parent) : layoutComponent(parent));
    if (layout && (kind === 'move' || (kind === 'resize' && ['UIGridLayout', 'EUIGridLayout'].includes(layout.className)))) return;
    let scale = zoom, rotation = 0;
    if (node) {
      let ancestor = kind === 'resize' ? node : findParent(shown.root, node.id);
      while (ancestor && isObject(ancestor)) {
        scale *= (auxiliary(ancestor, 'UIScale')?.properties.Scale as number | undefined) ?? 1;
        rotation += ancestor.properties.Rotation as number;
        ancestor = findParent(shown.root, ancestor.id);
      }
    }
    gesture.current = { pointerId: event.pointerId, kind, x: event.clientX, y: event.clientY, pan, node, document: editor.document, scale, rotation };
    viewport.current!.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    const dx = event.clientX - active.x, dy = event.clientY - active.y;
    if (active.kind === 'pan') { setPan({ x: active.pan.x + dx, y: active.pan.y + dy }); return; }
    const angle = active.rotation * Math.PI / 180;
    const localX = (dx * Math.cos(angle) + dy * Math.sin(angle)) / active.scale;
    const localY = (-dx * Math.sin(angle) + dy * Math.cos(angle)) / active.scale;
    const node = active.node!;
    const document = { ...active.document, root: updateNode(active.document.root, node.id, value => {
      if (editor.strategy.mode === 'eggy') {
        let delta = parentDelta(active.document.root, node, { x: localX, y: localY });
        const properties = { ...node.properties };
        const pos = properties.Position as Vector2;
        if (active.kind === 'resize') {
          const size = properties.Size as Vector2, a = properties.Anchor as Vector2, scale = properties.Scale as Vector2;
          const d = localDelta(value, delta);
          const x = Math.max(1, Math.round(size.x + d.x)), y = Math.max(1, Math.round(size.y + d.y));
          properties.Size = { x, y };
          const angle = Number(properties.Rotation) * Math.PI / 180;
          const ax = (x - size.x) * a.x * scale.x, ay = (y - size.y) * (1 - a.y) * scale.y;
          delta = { x: ax * Math.cos(angle) - ay * Math.sin(angle), y: ax * Math.sin(angle) + ay * Math.cos(angle) };
        }
        properties.Position = { x: Math.round(pos.x + delta.x), y: Math.round(pos.y - delta.y) };
        return updateMargins(editor.preview, { ...value, properties }, active.document.canvas);
      }
      const property = active.kind === 'move' ? 'Position' : 'Size';
      const dimensions = structuredClone(value.properties[property] as UDim2);
      const dx = Math.round(localX), dy = Math.round(localY);
      dimensions.x.offset += dx; dimensions.y.offset += dy;
      const properties = { ...value.properties, [property]: dimensions };
      if (active.kind === 'resize') {
        // Keep the rendered top-left corner fixed while dragging the bottom-right.
        const anchor = value.properties.AnchorPoint as Vector2;
        const ownScale = (auxiliary(value, 'UIScale')?.properties.Scale as number | undefined) ?? 1;
        const angle = (value.properties.Rotation as number) * Math.PI / 180;
        const position = structuredClone(value.properties.Position as UDim2);
        const halfX = dx * ownScale / 2, halfY = dy * ownScale / 2;
        position.x.offset = Math.round(position.x.offset + anchor.x * dx * ownScale - (1 - Math.cos(angle)) * halfX - Math.sin(angle) * halfY);
        position.y.offset = Math.round(position.y.offset + anchor.y * dy * ownScale + Math.sin(angle) * halfX - (1 - Math.cos(angle)) * halfY);
        properties.Position = position;
      }
      return { ...value, properties };
    }) };
    draftRef.current = document; setDraft(adaptedDocument(document, editor.preview.canvas));
  }
  function finish(event: PointerEvent, cancel = false) {
    const active = gesture.current;
    if (!active || active.pointerId !== event.pointerId) return;
    gesture.current = null;
    if (!cancel && draftRef.current && active.document === editor.document) {
      const result = draftRef.current;
      editor.execute(active.kind === 'resize' ? '调整节点尺寸' : '移动节点', () => result);
    }
    draftRef.current = null; setDraft(null);
    if (viewport.current?.hasPointerCapture(event.pointerId)) viewport.current.releasePointerCapture(event.pointerId);
  }
  return <section className="canvas" aria-label={eggy ? '蛋仔画布' : editor.strategy.mode === 'mini' ? 'Mini 画布' : 'Roblox 画布'}>
    <div className="canvas-heading"><span>{cw} × {ch} · {editor.document.name}</span><div className="canvas-tools">
      {editor.strategy.mode === 'mini' && <button onClick={() => {
        const issues = miniDiagnostics(shown,editor.runtime.artboard.current);
        window.alert(issues.length ? issues.map(i => i.path+' · '+i.reason).join('\n') : '1280 × 720 未发现明显布局异常');
      }}>检查布局</button>}
      {eggy && !!editor.runtime.frame?.scenes?.length && <select aria-label="模拟场景" value=""
        onChange={event => void editor.runtime.configureEggy({type:'scene', name:event.target.value})}>
        <option disabled value="">{editor.runtime.frame.scene ?? '选择场景'}</option>
        {editor.runtime.frame.scenes.map(name => <option key={name} value={name}>{name}</option>)}
      </select>}
      {eggy && <select aria-label="蛋仔预览分辨率" title="预览尺寸不写入设计文件"
        disabled={!editor.hasDocument || (editor.runtime.active ? !editor.runtime.ready : editor.busy)}
        value={eggyCanvases.findIndex(c => c.width === cw && c.height === ch)}
        onChange={event => editor.changeResolution(eggyCanvases[Number(event.target.value)])}>
        {eggyCanvases.map((c, i) => <option key={i} value={i}>{c.width} × {c.height}{c.width === 1920 && c.height === 1080 ? ' · 16:9' : c.width === 2280 ? ' · 19:9' : c.width === 2282 ? ' · SE 19:9' : ''}{c.width === editor.document.canvas.width && c.height === editor.document.canvas.height ? ' · 设计' : ''}</option>)}
      </select>}
      <button disabled={editor.busy || editor.runtime.active} onClick={fit}>适应窗口</button><select aria-label="画布缩放" disabled={editor.busy || editor.runtime.active} value={zoomLevel} onChange={event => {
      const next = Number(event.target.value), area = viewport.current!;
      setPan({ x: area.clientWidth / 2 - (area.clientWidth / 2 - pan.x) * zoomLevel / next, y: area.clientHeight / 2 - (area.clientHeight / 2 - pan.y) * zoomLevel / next }); setZoomLevel(next);
    }}><option value={zoomLevel}>{Math.round(zoomLevel * 100)}%</option>{[.1, .25, .5, .75, 1].filter(value => value !== zoomLevel).map(value => <option key={value} value={value}>{value * 100}%</option>)}</select></div></div>
    <div ref={viewport} data-zoom={zoom} className={`canvas-viewport${space ? ' panning' : ''}`} onDragOver={event => { if (!editor.busy && event.dataTransfer.types.includes('application/x-uie-image-asset')) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; } }} onDrop={event => {
      if (editor.busy) return;
      const asset = editor.imageAssets.find(asset => asset.id === event.dataTransfer.getData('application/x-uie-image-asset'));
      if (!asset) return;
      event.preventDefault();
      const bounds = event.currentTarget.getBoundingClientRect(), node = applyImageAsset(editor.strategy.createNode(eggy ? 'EUIImage' : 'ImageLabel'), asset);
      node.properties.Position = eggy ? { x: Math.round((event.clientX - bounds.x - pan.x) / zoom), y: Math.round(ch - (event.clientY - bounds.y - pan.y) / zoom) }
        : { x: { scale: 0, offset: Math.round((event.clientX - bounds.x - pan.x) / zoom) }, y: { scale: 0, offset: Math.round((event.clientY - bounds.y - pan.y) / zoom) } };
      editor.execute('拖入图片资产', document => insertNode(document, document.root.id, node, editor.strategy)); editor.select(node.id);
    }} onContextMenu={event => { if (editor.runtime.active) event.preventDefault(); }} onClickCapture={event => { if (editor.runtime.active && suppressClick.current) { event.preventDefault(); event.stopPropagation(); } }} onPointerLeave={() => { if (!eggy && editor.runtime.active && !mouseGesture.current) void editor.runtime.mouse({ action: 'hover', id: null }); }} onPointerDown={event => { if (editor.runtime.active) { runtimeDown(event); return; } if (event.button === 0 && !space) editor.select(shown.root.id); start(event, 'pan'); }} onPointerMove={event => editor.runtime.active ? runtimeMove(event) : move(event)} onPointerUp={event => editor.runtime.active ? runtimeUp(event) : finish(event)} onPointerCancel={event => editor.runtime.active ? runtimeUp(event, true) : finish(event, true)} onLostPointerCapture={event => editor.runtime.active ? runtimeUp(event, true) : finish(event, true)} onWheel={event => {
      if (editor.runtime.active) {
        event.stopPropagation();
        const id = nodeId(event.target), unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 720 : 1;
        if (!eggy && id) void editor.runtime.wheel(id, { x: event.deltaX * unit, y: event.deltaY * unit });
        return;
      }
      if (editor.busy || gesture.current || event.deltaY === 0) return;
      const next = Math.max(.1, Math.min(1, zoomLevel * (event.deltaY > 0 ? 1.1 : .9)));
      const bounds = viewport.current!.getBoundingClientRect(), x = event.clientX - bounds.left, y = event.clientY - bounds.top;
      setPan({ x: x - (x - pan.x) * zoomLevel / next, y: y - (y - pan.y) * zoomLevel / next }); setZoomLevel(next);
    }}>
      <div ref={editor.runtime.artboard} className="ui-artboard" data-testid="ui-artboard" style={{ width: cw, height: ch, overflow: eggy ? 'hidden' : undefined, transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}>
        <DocumentPreview skins={editor.skinLibrary?.entries ?? null} pressed={pressed} document={shown} strategy={editor.strategy} imageAssets={editor.imageAssets} selected={!capturing && !editor.runtime.active ? editor.selected : undefined} runtime={editor.runtime}
          onNodePointerDown={(event, node) => { if (editor.runtime.active) return; start(event, space || event.button === 1 ? 'pan' : 'move', space || event.button === 1 ? undefined : node); }}
          onResize={(event, node) => start(event, space || event.button === 1 ? 'pan' : 'resize', space || event.button === 1 ? undefined : node)} />
      </div>
      {!capturing && <div className="canvas-hint">{editor.runtime.active ? eggy ? 'SE · 左键模拟触摸 · 触摸穿透结果见输出' : editor.runtime.inputMode === 'mobile' ? '移动端模式 · 左键模拟单指点按 / 拖动内容 · 自动适应窗口' : 'PC 模式 · 滚轮 / 拖动滚动条 · 自动适应窗口' : '滚轮以鼠标位置缩放 · 中键拖动平移 · 100% 全景 / 10% 聚焦 · 静态设计'}</div>}
    </div>
  </section>;
}

export const SkinArt = memo(function SkinArt({ root, width, height, assets, scale = 1 }: {
  root: UINode; width: number; height: number; assets?: ImageAsset[]; scale?: number;
}) {
  try {
    const frame = skinFrame(root, width, height, assets);
    return <div data-skin-art style={{ position: 'absolute', left: '50%', top: '50%', width, height,
      transform: `translate(-50%, -50%) scale(${scale})`, pointerEvents: 'none', overflow: 'hidden' }}>
      <DocumentPreview skinRootId={frame.config.skinRootId} document={frame.document} strategy={robloxStrategy} imageAssets={frame.assets} decorative />
    </div>;
  } catch (error) {
    return <span data-skin-error title={String(error)}>预览失败</span>;
  }
});

export function DocumentPreview({ document: shown, skins, skinRootId, decorative, strategy, imageAssets, isolated, miniSnapshot, previewLists = !isolated, selected: selection, runtime, pressed, respectRootEnabled = runtime?.active, onNodePointerDown, onResize }: {
  miniSnapshot?: import('../shared/skinBinding').SkinRender[];
  skins?: SkinDraft[] | null;
  skinRootId?: string;
  decorative?: boolean;
  pressed?: string;
  document: UIDocument;
  strategy: ProjectStrategy;
  imageAssets?: ImageAsset[];
  isolated?: boolean;
  previewLists?: boolean;
  selected?: UINode;
  runtime?: Pick<DocumentEditor['runtime'], 'active' | 'frame' | 'activate'>;
  respectRootEnabled?: boolean;
  onNodePointerDown?: (event: PointerEvent, node: UINode) => void;
  onResize?: (event: PointerEvent, node: UINode) => void;
}) {
  const filterPrefix = useId();
  const { images, error, pending } = useSkinImages(strategy.mode === 'mini' && !isolated && !miniSnapshot ? shown : undefined, imageAssets);
  const [, fontsLoaded] = useState(0);
  useEffect(() => {
    if (decorative && !shown.root.children.some(hasText)) return;
    function hasText(node: UINode): boolean { return node.className === 'TextLabel' || node.children.some(hasText); }
    let active = true;
    void Promise.all(["400 20px 'Roblox Montserrat'", "700 20px 'Roblox Montserrat'", "400 20px 'Roblox Source Sans Pro'", "400 20px 'Roblox Arimo'", "20px 'Roblox Symbols'"].map(font => window.document.fonts.load(font))).then(() => { if (active) fontsLoaded(value => value + 1); });
    return () => { active = false; };
  }, []);
  const skinIndex = useMemo(() => skins && new Map(skins.map(({ skin }) => [skin.id, skin])), [skins]);
  if (shown.format === 'eggy-ui') {
    return <EggyPreview pressed={pressed} design={runtime?.active ? undefined : shown} assets={imageAssets}
      canvas={shown.canvas} root={shown.root} selected={selection} running={runtime?.active} onDown={onNodePointerDown} onResize={onResize}
      renderSkin={runtime?.active ? undefined : skinIndex && ((id, imageId, rect, size) => {
        const image = skinIndex.get(id)?.images.find(i => i.id === imageId);
        if (!image) return <span data-skin-error>缺少皮肤 {id}/{imageId}</span>;
        const width = size?.width ?? Math.round(rect.width), height = size?.height ?? Math.round(rect.height);
        return <SkinArt root={image.root} width={width} height={height} assets={imageAssets}
          scale={Math.min(rect.width / width, rect.height / height)} />;
      })} />;
  }
  if (strategy.mode === 'eggy') return null;
  const previewFor = imagePreviewResolver(imageAssets);
  function renderNode(node: UINode, rect: PreviewRect, copy = false, sourceId = node.id) {
    if (!node.properties.Visible) return null;
    const p = node.properties;
    const previewImage = previewFor(node);
    const binding = node.skinBinding;
    const key = node.imageFields?.Image ?? node.imageFields?.base;
    // Independent play snapshots are baked before Lua creates list items.
    const bakedId = miniSnapshot ? runtime?.frame?.mini?.skinSources?.[sourceId] ?? sourceId : sourceId;
    const png = (binding || key) && (miniSnapshot ?? images).find(i => key
      ? i.node === shown.root.id && i.key === key
      : i.node === bakedId)?.png;
    const source = isolated && binding ? shown.skinDrafts?.find(d => d.skin.id === binding.skinId)?.skin.images.find(i => i.id === binding.images[0].imageId) : undefined;
    const frame = source && skinFrame(source.root, Math.ceil(rect.width), Math.ceil(rect.height), imageAssets);
    const corner = binding ? undefined : auxiliary(node, 'UICorner')?.properties.CornerRadius as UDim | undefined;
    const stroke = binding ? undefined : auxiliary(node, 'UIStroke')?.properties;
    const gradient = binding ? undefined : auxiliary(node, 'UIGradient')?.properties;
    const textNode = node.className.startsWith('Text');
    const selected = selection && (selection.id === node.id || (strategy.nodes[selection.className].category === 'component' && findParent(shown.root, selection.id)?.id === node.id));
    const resizeLocked = decorative || copy || layoutComponent(findParent(shown.root, node.id)!)?.className === 'UIGridLayout';
    const radius = corner ? Math.max(0, pixels(corner, Math.min(rect.width, rect.height))) : 0;
    // An external outline on a full-size skin root falls outside the PNG.
    const insetStroke = node.id === skinRootId && !!stroke?.Enabled && !textNode && Number(stroke.Thickness) > 0 && Number(stroke.Transparency) < 1;
    const style: CSSProperties = {
      position: 'absolute', left: rect.x, top: rect.y, width: rect.width, height: rect.height,
      transform: `translate(${rect.width * rect.scale / 2}px, ${rect.height * rect.scale / 2}px) rotate(${p.Rotation}deg) translate(${-rect.width * rect.scale / 2}px, ${-rect.height * rect.scale / 2}px) scale(${rect.scale})`, transformOrigin: '0 0',
      zIndex: p.ZIndex as number, borderRadius: radius,
      backgroundColor: binding || gradient?.Enabled ? 'transparent' : rgba(p.BackgroundColor3 as string, p.BackgroundTransparency as number),
      outline: stroke?.Enabled && !textNode && !insetStroke ? `${stroke.Thickness}px solid ${rgba(stroke.Color as string, stroke.Transparency as number)}` : undefined,
      opacity: node.className === 'CanvasGroup' ? 1 - (p.GroupTransparency as number) : 1,
    };
    const scroll = node.className === 'ScrollingFrame';
    const canvas = p.CanvasSize as UDim2 | undefined;
    const contentWidth = scroll ? Math.max(rect.width, pixels(canvas!.x, rect.width)) : rect.width;
    const contentHeight = scroll ? Math.max(rect.height, pixels(canvas!.y, rect.height)) : rect.height;
    const scrollPosition = scroll ? p.CanvasPosition as Vector2 : { x: 0, y: 0 };
    const scrollbar = scrollGeometry(rect.width, rect.height, contentWidth, contentHeight, scroll ? p.ScrollBarThickness as number : 0, scrollPosition.x, scrollPosition.y, p.ScrollingDirection as string);
    const list = node.className === 'UIList';
    const sources = new Map<string,string>();
    const children = node.children.filter(isObject);
    if (list && !runtime?.active && previewLists && node.miniList) {
      for (const id of node.miniList.templateNodeIds) {
        const source = findNode(shown.root, id);
        if (!source) continue;
        const count = node.miniList.previewCounts?.[id] ?? 1;
        for (let i = 0; i < count && children.length < 5000; i++) {
          const key = node.id + ':' + id + ':' + i;
          sources.set(key,id);
          children.push({ ...source, id: key, properties: { ...source.properties, Visible: true } });
        }
      }
    }
    const childRects = strategy.layout(sources.size ? { ...node, children } : node, contentWidth, contentHeight);
    const text = (p.Text as string) || (node.className === 'TextBox' ? p.PlaceholderText as string : '');
    const fontSize = textNode ? textFontSize(node, text, rect.width, rect.height) : undefined;
    const clip = list ? p.OverflowType !== 'VISIBLE' : scroll || p.ClipsDescendants || node.className === 'CanvasGroup';
    const contentStyle: CSSProperties = { position: 'absolute', inset: 0, overflow: clip ? 'hidden' : 'visible' };
    if (insetStroke && radius) Object.assign(contentStyle, { overflow: 'hidden', borderRadius: radius });
    const textStyle: CSSProperties = { ...textFont(p.Font), fontSize, whiteSpace: p.TextWrapped || p.TextScaled ? 'pre-wrap' : 'pre', overflowWrap: 'anywhere', textAlign: String(p.TextXAlignment).toLowerCase() as CSSProperties['textAlign'], justifyContent: p.TextYAlignment === 'Top' ? 'flex-start' : p.TextYAlignment === 'Bottom' ? 'flex-end' : 'center' };
    if (p.IsAutoSize === 'SHRINK') textStyle.whiteSpace = 'pre';
    if (p.IsAutoSize === 'BOTH' || p.IsAutoSize === 'HEIGHT') {
      const both = p.IsAutoSize === 'BOTH';
      Object.assign(textStyle, {
        inset: '50% auto auto 50%', transform: 'translate(-50%, -50%)',
        width: both ? 'max-content' : '100%', height: 'max-content', whiteSpace: both ? 'pre' : 'pre-wrap',
      });
    }
    const tileSize = p.TileSize as UDim2 | undefined;
    const imageFilterId = `${filterPrefix}-image-${node.id}`;
    const tint = node.className.startsWith('Image') ? channels(p.ImageColor3 as string) : [1, 1, 1];
    const thickness = scroll ? p.ScrollBarThickness as number : 0;
    const scrollTexture = (length: number, horizontal = false) => <div style={{ position: 'absolute', width: thickness, height: length, top: horizontal ? thickness : 0, transform: horizontal ? 'rotate(-90deg)' : undefined, transformOrigin: '0 0', backgroundImage: `url("${scrollTop}"), url("${scrollBottom}"), url("${scrollMiddle}")`, backgroundSize: `100% ${thickness}px, 100% ${thickness}px, 100% ${Math.max(0, length - 2 * thickness)}px`, backgroundPosition: 'top, bottom, center', backgroundRepeat: 'no-repeat' }} />;
    const button = ['TextButton', 'ImageButton'].includes(node.className);
    const disabled = runtime?.frame?.disabled.includes(node.id);
    return <div key={node.id} data-node-id={copy || decorative ? undefined : node.id} data-list-preview={copy || undefined} data-class-name={runtime ? node.className : undefined} className="preview-node" style={{ ...style, pointerEvents: copy ? 'none' : undefined, cursor: runtime?.active ? button ? disabled ? 'not-allowed' : 'pointer' : 'default' : undefined }}
      role={runtime?.active && button ? 'button' : undefined} aria-label={runtime?.active && button ? node.name : undefined} aria-disabled={runtime?.active && button ? disabled : undefined}
      onPointerDown={copy ? undefined : event => onNodePointerDown?.(event, node)}>
      {binding && pending && !png ? <div className="preview-image-missing"><small>加载皮肤中…</small></div> : <div style={contentStyle}>
        {binding && !png && !frame && !pending && <span data-skin-error>缺少皮肤 {node.name} / {binding.skinId}</span>}
        {png && (binding || !previewImage) && <div className="preview-image" style={{ backgroundImage: `url("${png}")`, backgroundSize: '100% 100%', pointerEvents: 'none' }} />}
        {frame && <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
          <DocumentPreview skinRootId={frame.config.skinRootId} document={frame.document} strategy={strategy} imageAssets={frame.assets} isolated />
        </div>}
        {gradient?.Enabled && <div className="preview-background" style={{ position: 'absolute', inset: 0, borderRadius: radius, pointerEvents: 'none', ...gradientStyle(gradient, p.BackgroundColor3 as string, p.BackgroundTransparency as number, rect.width, rect.height) }} />}
        {textNode && stroke?.Enabled && <div className="preview-text preview-text-stroke" style={{ ...textStyle, color: 'transparent', WebkitTextStroke: `${2 * (stroke.Thickness as number)}px ${rgba(stroke.Color as string, stroke.Transparency as number)}` }}>{text}</div>}
        {textNode && <div className="preview-text preview-text-fill" style={{ ...textStyle, color: rgba(p.TextColor3 as string, p.TextTransparency as number), ...(gradient?.Enabled ? { ...gradientStyle(gradient, p.TextColor3 as string, p.TextTransparency as number, rect.width, rect.height), backgroundClip: 'text', color: 'transparent' } : {}) }}>{text}</div>}
        {!binding && (!png || previewImage) && node.className.startsWith('Image') && (previewImage ? <>
          <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}><defs><filter id={imageFilterId} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
            <feColorMatrix type="matrix" values={`${tint[0]} 0 0 0 0 0 ${tint[1]} 0 0 0 0 0 ${tint[2]} 0 0 0 0 0 1 0`} result="tinted" />
            {gradient?.Enabled && <><feImage href={imageGradient(gradient, rect.width, rect.height)} result="gradient" preserveAspectRatio="none" /><feComposite in="tinted" in2="gradient" operator="arithmetic" k1="1" k2="0" k3="0" k4="0" /></>}
          </filter></defs></svg>
          <div className="preview-image" style={{ borderRadius: radius, opacity: 1 - (p.ImageTransparency as number), filter: `url("#${imageFilterId}")`, backgroundImage: `url("${previewImage.dataUrl}")`, backgroundSize: p.ScaleType === 'Tile' ? `${Math.max(.01, pixels(tileSize!.x, rect.width))}px ${Math.max(.01, pixels(tileSize!.y, rect.height))}px` : p.ScaleType === 'Stretch' ? '100% 100%' : p.ScaleType === 'Crop' ? 'cover' : 'contain', backgroundPosition: p.ScaleType === 'Tile' ? 'left top' : undefined, backgroundRepeat: p.ScaleType === 'Tile' ? 'repeat' : 'no-repeat' }} />
        </> : <div className="preview-image-missing" style={{ borderRadius: radius }}>▧<small>缺少预览图片</small></div>)}
        {scroll && scrollbar.vertical && <div data-scroll-axis="y" data-position={scrollbar.y} data-max={scrollbar.maxY} data-travel={scrollbar.windowHeight-scrollbar.thumbHeight} className="preview-scrollbar vertical" style={{ pointerEvents: runtime?.active ? 'auto' : undefined, zIndex: 10000, width: thickness, height: scrollbar.thumbHeight, top: scrollbar.top }}>{scrollTexture(scrollbar.thumbHeight)}</div>}
        {scroll && scrollbar.horizontal && <div data-scroll-axis="x" data-position={scrollbar.x} data-max={scrollbar.maxX} data-travel={scrollbar.windowWidth-scrollbar.thumbWidth} className="preview-scrollbar horizontal" style={{ pointerEvents: runtime?.active ? 'auto' : undefined, zIndex: 10000, height: thickness, width: scrollbar.thumbWidth, left: scrollbar.left }}>{scrollTexture(scrollbar.thumbWidth, true)}</div>}
        <div data-list-content={list ? node.id : undefined} style={{ position: 'absolute', width: contentWidth, height: contentHeight, left: scroll ? -scrollbar.x : 0, top: scroll ? -scrollbar.y : 0 }}>
          {children.map(child => renderNode(child, childRects.get(child.id)!, copy || sources.has(child.id), sources.get(child.id)))}
        </div>
        {node.className === 'CanvasGroup' && p.GroupColor3 !== '#ffffff' && <div style={{ position: 'absolute', inset: 0, backgroundColor: p.GroupColor3 as string, mixBlendMode: 'multiply', pointerEvents: 'none' }} />}
      </div>}
      {insetStroke && <div style={{ position: 'absolute', inset: 0, pointerEvents: 'none', borderRadius: radius,
        boxShadow: `inset 0 0 0 ${stroke.Thickness}px ${rgba(stroke.Color as string, stroke.Transparency as number)}` }} />}
      {!copy && selected && <div className="node-selection">{!resizeLocked && <button className="node-resize" aria-label="拖动调整尺寸" onPointerDown={event => onResize?.(event, node)} />}</div>}
    </div>;
  }
  const rectangles = strategy.layout(shown.root, 1280, 720);
  return <>{pending && <span hidden data-skin-pending />}{error && <div role="alert" data-skin-error>{error}</div>}{(!respectRootEnabled || shown.root.properties.Enabled) && shown.root.children.filter(isObject).map(node => renderNode(node, rectangles.get(node.id)!))}</>;
}
