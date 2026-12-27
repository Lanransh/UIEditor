import { WheelInputBuffer } from './wheelInput';
import { RuntimeMouse } from './runtimeMouse';
import { scrollEggyLists, clearEggyGesture, eggyGesture, listPositions, performEggyInput, touchCommand } from './eggyInput';
import type { ProjectStrategy } from './strategy';
import type { MouseAction, Point } from '../shared/runtime-mouse';
import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { UIDocument, PropertyValue } from '../shared/uiDocument';
import { applyRuntimePatch, type RuntimeAPI, type RuntimeCommand, type RuntimeFrame, type RuntimeLog, type RuntimeInputMode } from '../shared/runtime';

declare global { interface Window { runtime: RuntimeAPI } }
export function useRuntime(document: UIDocument, strategy: ProjectStrategy, onActions?: (actions: NonNullable<RuntimeFrame['actions']>) => void) {
  const [active, setActive] = useState(false);
  const [inputMode, setInputMode] = useState<RuntimeInputMode>('pc');
  const [frame, setFrame] = useState<RuntimeFrame | null>(null);
  const [logs, setLogs] = useState<RuntimeLog[]>([]);
  const session = useRef<string | null>(null);
  const generation = useRef(0);
  const snapshot = useRef<UIDocument | null>(null);
  const current = useRef<{ frame: RuntimeFrame | null; logs: (RuntimeLog & { cursor: number })[]; cursor: number; sequence: number }>({ frame: null, logs: [], cursor: 0, sequence: 0 });
  const inputGeneration = useRef<number | null>(null);
  const wheelBuffer = useRef(new WheelInputBuffer());
  const pendingMove = useRef<{ point: Point; time: number; result: Promise<unknown> } | null>(null);
  const inputQueue = useRef<Promise<unknown>>(Promise.resolve());
  const artboard = useRef<HTMLDivElement | null>(null);
  const mouse = useRef<RuntimeMouse | null>(null);
  async function sendInput(input: RuntimeCommand, syncPreview = true) {
    if (inputGeneration.current !== generation.current) throw new Error('运行会话已变化。');
    const result = await command(input, syncPreview);
    if (!result?.ok) throw new Error(result?.error ?? '运行会话已变化。');
  }
  if (!mouse.current) mouse.current = new RuntimeMouse(() => current.current.frame, sendInput, strategy, (id,delta) => {
    const content = artboard.current?.querySelector<HTMLElement>('[data-list-content="'+CSS.escape(id)+'"]');
    if (!content) return;
    content.style.transition = delta ? '' : 'translate 160ms ease-out';
    content.style.translate = delta ? delta.x+'px '+delta.y+'px' : '';
  });
  function enqueue<T>(operation: () => Promise<T>) {
    pendingMove.current = null;
    wheelBuffer.current.seal();
    const token = generation.current;
    const result = inputQueue.current.then(async () => {
      if (token !== generation.current || !session.current) return { ok: false, error: '运行会话已变化。' };
      inputGeneration.current = token;
      try { return { ok: true, ...await operation() }; }
      catch (error) { if (token === generation.current) append([{ kind: 'error', message: String(error) }]); return { ok: false, error: String(error) }; }
    });
    inputQueue.current = result;
    return result;
  }
  function frameChanged(value: RuntimeFrame | null, syncPreview = true) {
    current.current.frame = value;
    if (value?.actions?.length) onActions?.(value.actions);
    if (!value) clearEggyGesture(artboard.current);
    if (value && mouse.current?.observeFrame()) void enqueue(() => mouse.current!.cancelInvalidDetector());
    ++current.current.sequence;
    // The next EUI automation step reads hit targets and scroll ranges directly from the DOM.
    if (value && ((syncPreview && strategy.mode !== 'roblox') || (strategy.mode === 'eggy' && value.scrolls?.length))) flushSync(() => setFrame(value));
    else setFrame(value);
    if (value?.scrolls?.length) scrollEggyLists(artboard.current, value.scrolls);
  }
  function append(entries: RuntimeLog[]) { current.current.logs = [...current.current.logs, ...entries.map(log => ({ ...log, cursor: ++current.current.cursor }))].slice(-500); setLogs(current.current.logs); }
  async function stop() {
    pendingMove.current = null;
    wheelBuffer.current.seal();
    const token = ++generation.current;
    const id = session.current; session.current = null;
    mouse.current!.clear(); setActive(false); frameChanged(null);
    if (id) {
      try {
        const result = await window.runtime.stop(id);
        if (!result.ok && token === generation.current) { append([{ kind: 'error', message: result.error }]); return result; }
      } catch (error) { if (token === generation.current) append([{ kind: 'error', message: String(error) }]); return { ok: false, error: String(error) }; }
    }
    return { ok: true };
  }
  async function start(source = document) {
    pendingMove.current = null;
    wheelBuffer.current.seal();
    const token = ++generation.current;
    const previous = session.current; session.current = null;
    mouse.current!.clear(); snapshot.current = structuredClone(source);
    current.current.logs = []; setLogs([]); setActive(true); frameChanged(null);
    try {
      if (previous) await window.runtime.stop(previous);
      if (token !== generation.current) return;
      const result = await window.runtime.start(source);
      if (token !== generation.current) { if (result.ok) await window.runtime.stop(result.value.session); return; }
      if (!result.ok) { append(result.logs ?? []); throw new Error(result.error); }
      session.current = result.value.session;
      frameChanged(result.value.frame);
      append(result.value.frame.logs);
      return { ok: true, sessionId: session.current, logs: result.value.frame.logs };
    } catch (error) {
      if (token === generation.current) { setActive(false); frameChanged(null); append([{ kind: 'error', message: String(error) }]); }
      return { ok: false, error: String(error) };
    }
  }
  async function command(input: RuntimeCommand, syncPreview = true) {
    const id = session.current, token = generation.current;
    if (!id) return { ok: false, error: '运行会话不存在。' };
    try {
      if (strategy.mode === 'eggy') {
        input.listOffsets = listPositions(artboard.current).map(({id,position}) => ({
          id: id!, position: position.x + position.y,
        }));
      }
      const result = await window.runtime.command(id, input);
      // The worker can notify onEnded before the failing IPC command resolves.
      if (token !== generation.current) return result.ok ? undefined : result;
      if (!result.ok) { append(result.logs ?? []); throw new Error(result.error); }
      const update = result.value;
      const frame = 'document' in update ? update : { ...update, document: applyRuntimePatch(current.current.frame!.document, update.patch) };
      frameChanged(frame, syncPreview); append(update.logs);
      return { ok: true, logs: result.value.logs };
    } catch (error) {
      if (token === generation.current) {
        const stoppedAt = generation.current + 1;
        await stop();
        if (stoppedAt === generation.current) append([{ kind: 'error', message: String(error) }]);
      }
      return { ok: false, error: String(error) };
    }
  }
  useEffect(() => () => {
    ++generation.current;
    if (session.current) void window.runtime.stop(session.current);
    session.current = null;
  }, [document.id]);
  useEffect(() => window.runtime?.onEnded(event => {
    if (session.current !== event.session) return;
    ++generation.current; session.current = null; mouse.current!.clear();
    setActive(false); frameChanged(null);
    append([...(event.logs ?? []), { kind: 'error', message: event.error }]);
  }), []);
  const animating = frame?.mini?.animating;
  useEffect(() => {
    if (!animating) return;
    let previous = performance.now(), stopped = false;
    let id = requestAnimationFrame(step);
    async function step(now: number) {
      const seconds = Math.max(0,(now - previous)/1000);
      previous = now;
      await enqueue(() => sendInput({type:'miniTick',seconds},false));
      if (!stopped) id = requestAnimationFrame(step);
    }
    return () => { stopped = true; cancelAnimationFrame(id); };
  }, [animating]);
  function scene(name:string) {
    return enqueue(async () => {
      await mouse.current!.cancel();
      await sendInput({type:'miniScene',name});
    });
  }
  function eggyTouch(action: 'down' | 'move' | 'up' | 'cancel', point: Point, hits: string[] = []) {
    return enqueue(async () => {
      await sendInput(touchCommand(action, point, hits), action !== 'move');
    });
  }
  const animation = frame?.animation;
  useEffect(() => {
    if (!animation) return;
    const element = artboard.current?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(animation.node)}"]`);
    if (!element) {
      append([{kind:'error', message:'动画面板不可见 · ' + animation.node}]);
      void stop();
      return;
    }
    clearEggyGesture(artboard.current);
    const frames = animation.open ? ['-1200px', '0px'] : ['0px', '1200px'];
    const tween = element.animate({translate:frames}, {
      duration: animation.time * 1000, easing: animation.open ? 'cubic-bezier(.25,.5,.5,1)' : 'cubic-bezier(.5,0,.75,.5)', fill:'both',
    });
    tween.onfinish = () => void enqueue(() => command({type:'animationEnd',token:animation.token}));
    return () => { tween.onfinish = null; tween.cancel(); };
  }, [animation?.token, active]);
  function configureEggy(input: Extract<RuntimeCommand, {type: 'viewport' | 'scene'}>) {
    return enqueue(async () => {
      if (strategy.mode !== 'eggy') throw Error('仅支持蛋仔预览');
      if (input.type === 'scene' && !current.current.frame?.scenes?.includes(input.name))
        throw Error(document.name + ' 未声明场景 ' + input.name);
      clearEggyGesture(artboard.current);
      return await command(input);
    });
  }
  return { configureEggy, scene, active, artboard, eggyTouch, inputMode, setInputMode: (mode: RuntimeInputMode) => enqueue(async () => { await mouse.current!.setMode(mode); setInputMode(mode); }), ready: !!frame, frame, logs, start: (source = document) => start(source), stop, reset: () => start(snapshot.current ?? document), show: () => command({ type: 'show' }), hide: () => enqueue(async () => { clearEggyGesture(artboard.current); await mouse.current!.cancel(); return await command({ type: 'hide' }); }), activate: (node: string) => enqueue(async () => { const result = await command({ type: 'event', node }); if (!result?.ok) throw new Error(result?.error ?? '运行会话已变化。'); append([{ kind: 'input', message: `click ${node}` }]); return result; }), setProperty: (node: string, property: string, value: PropertyValue) => command({ type: 'set', node, property, value }), mouse: (input: MouseAction) => enqueue(async () => {
    const start = performance.now(), sequence = current.current.sequence;
    const result = strategy.mode === 'eggy'
      ? await performEggyInput(artboard.current!, input, sendInput)
      : await mouse.current!.perform(input);
    if (input.action === 'drag') Object.assign(result, { elapsedMs: performance.now() - start, updates: current.current.sequence - sequence });
    append([{ kind: 'input', message: JSON.stringify({ ...input, ...result }) }]);
    return result;
  }), pointer: (action: 'down' | 'move' | 'up' | 'cancel', id: string | null, point: Point, button = 0, time = performance.now(), scrollbarCaptured = false, mergeMove = false) => {
    if (!mergeMove) return enqueue(() => mouse.current!.pointer(action, id, point, button, time, scrollbarCaptured));
    // Keep the first threshold crossing, then replace only moves still waiting in the queue.
    if (pendingMove.current) {
      pendingMove.current.point = point;
      pendingMove.current.time = time;
      return pendingMove.current.result;
    }
    const move = { point, time, result: enqueue((): Promise<void> => {
      if (pendingMove.current === move) pendingMove.current = null;
      return mouse.current!.pointer('move', id, move.point, button, move.time);
    }) };
    pendingMove.current = move;
    return move.result;
  },
  wheel: (id: string, delta: Point) => wheelBuffer.current.push(id, delta, mouse.current!.canMergeWheel(id), enqueue, async total => { await mouse.current!.wheel(id, total); }),
  cancelMouse: () => strategy.mode === 'eggy' ? eggyTouch('cancel', { x: 0, y: 0 }) : enqueue(async () => { await mouse.current!.cancel(); }),
  inspect: () => ({ ...current.current, sessionId: session.current, interaction: strategy.mode === 'eggy'
    ? { hoveredId: null, pressedId: eggyGesture(artboard.current)?.id ?? null, gesture: eggyGesture(artboard.current), viewport: current.current.frame?.document.canvas,
        pageStack: current.current.frame?.pageStack, scenes: current.current.frame?.scenes, scene: current.current.frame?.scene, lists: listPositions(artboard.current) }
    : mouse.current!.inspect() }) };
}
