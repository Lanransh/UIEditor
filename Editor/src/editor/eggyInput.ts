import { validateMouseAction, type MouseAction, type Point } from '../shared/runtime-mouse';
import type { EggyScroll, RuntimeCommand } from '../shared/runtime';
import { movedPointer } from './runtimeMouse';

export function eggyHits(board: HTMLElement, x: number, y: number) {
  return document.elementsFromPoint(x, y).filter(element => board.contains(element))
    .map(element => element.getAttribute('data-eui-hit')).filter((id): id is string => !!id);
}

export function touchCommand(action: 'down' | 'move' | 'up' | 'cancel', point: Point, hits: string[] = []): RuntimeCommand {
  return { type: 'mouse', event: action === 'down' ? 'InputBegan' : action === 'move' ? 'InputChanged' : 'InputEnded',
    x: point.x, y: point.y, dx: 0, dy: 0, button: 0, cancelled: action === 'cancel', node: hits[0] ?? '', hits };
}

function metrics(element: HTMLElement) {
  const vertical = element.dataset.euiScroll === 'y';
  return {
    position: { x: element.scrollLeft, y: element.scrollTop },
    range: { x: vertical ? 0 : element.scrollWidth - element.clientWidth, y: vertical ? element.scrollHeight - element.clientHeight : 0 },
  };
}

function canvasMatrix(node: HTMLElement, board: HTMLElement) {
  const matrix = new DOMMatrix();
  for (let parent: HTMLElement | null = node; parent && parent !== board; parent = parent.parentElement) {
    const transform = getComputedStyle(parent).transform;
    if (transform !== 'none') matrix.preMultiplySelf(new DOMMatrix(transform));
  }
  return matrix;
}

const scrolling = new WeakMap<HTMLElement, number>();
function stopScroll(element: HTMLElement) {
  const id = scrolling.get(element);
  if (id !== undefined) cancelAnimationFrame(id);
  scrolling.delete(element);
}

export function scrollEggyLists(board: HTMLElement | null, requests: EggyScroll[]) {
  for (const request of requests) {
    const element = board?.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(request.id)}"] > [data-eui-scroll]`);
    if (!element) continue;
    stopScroll(element);
    const key = element.dataset.euiScroll === 'y' ? 'scrollTop' : 'scrollLeft';
    const from = element[key], start = performance.now();
    const step = (now: number) => {
      if (!element.isConnected) return;
      const t = request.time ? Math.min(1, Math.max(0, now - start) / (request.time * 1000)) : 1;
      const progress = request.attenuated ? 1 - (1 - t) ** 3 : t;
      element[key] = from + (request.position - from) * progress;
      if (t < 1) scrolling.set(element, requestAnimationFrame(step));
      else scrolling.delete(element);
    };
    step(start);
  }
}

export function beginListDrag(target: Element, board: HTMLElement) {
  const element = target.closest<HTMLElement>('[data-eui-scroll]');
  if (!element || target.closest('[data-eui-drag]')) return;
  stopScroll(element);
  const vertical = element.dataset.euiScroll === 'y';
  return { element, vertical, start: vertical ? element.scrollTop : element.scrollLeft,
    inverse: canvasMatrix(element, board).inverse() };
}

export function moveListDrag(list: NonNullable<ReturnType<typeof beginListDrag>>, start: Point, point: Point) {
  const { element, vertical, inverse } = list;
  const delta = inverse.transformPoint({ x: point.x - start.x, y: point.y - start.y, w: 0 });
  element[vertical ? 'scrollTop' : 'scrollLeft'] = list.start - (vertical ? delta.y : delta.x);
}

export function listPositions(board: HTMLElement | null) {
  return Array.from(board?.querySelectorAll<HTMLElement>('[data-eui-scroll]') ?? [], element =>
    ({ id: element.parentElement!.dataset.nodeId, ...metrics(element) }));
}

interface Gesture {
  id: string; node: HTMLElement; from: Point; current: Point;
  point: (local: Point) => Point; list: ReturnType<typeof beginListDrag>;
  phase: 'down' | 'move';
}
const gestures = new WeakMap<HTMLElement, Gesture>();
export function clearEggyGesture(board: HTMLElement | null) {
  if (!board) return;
  gestures.delete(board);
  board.querySelectorAll<HTMLElement>('[data-eui-scroll]').forEach(stopScroll);
}
export function eggyGesture(board: HTMLElement | null) {
  const gesture = board && gestures.get(board);
  return gesture ? { id: gesture.id, phase: gesture.phase } : null;
}

export async function performEggyInput(board: HTMLElement, input: MouseAction, send: (command: RuntimeCommand) => Promise<void>) {
  validateMouseAction(input);
  if (input.action === 'hover') return { dispatched: false, reason: 'touch-mode' };
  const node = board.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(input.id)}"]`);
  let gesture = gestures.get(board);
  const phase = input.action === 'drag' ? input.phase : undefined;
  if (gesture && !gesture.node.isConnected) {
    gestures.delete(board);
    await send(touchCommand('cancel', gesture.current));
    throw Error('手势源已失效。');
  }
  if (gesture && (!phase || phase === 'down' || gesture.id !== input.id)) throw Error('已有活动手势，请使用同一源继续或取消。');
  if (!gesture && phase && phase !== 'down') throw Error('请先发送 down。');
  if (!node) throw new Error('EUI 目标不存在或不可见。');
  if (input.action === 'scroll') {
    const element = node.querySelector<HTMLElement>(':scope > [data-eui-scroll]');
    if (!element) throw new Error('滚动目标必须是已开启滚动的 EUIListView。');
    const key = element.dataset.euiScroll === 'y' ? 'scrollTop' : 'scrollLeft';
    stopScroll(element);
    const axis = key === 'scrollTop' ? 'y' : 'x';
    element[key] = input.to?.[axis] ?? element[key] + (input.delta?.[axis] ?? 0);
    return { dispatched: true, reason: null, ...metrics(element) };
  }

  if (input.targetId || input.canvasTo) throw Error('EUI 不支持 targetId 或 canvasTo。');
  if ((!phase || phase === 'down') && !input.from || !phase && !input.to) throw Error('EUI 拖动需要 from 和 to，down 需要 from。');
  const bounds = board.getBoundingClientRect(), zoom = bounds.width / board.offsetWidth;
  if (!gesture) {
    const rect = node.getBoundingClientRect(), width = node.offsetWidth, height = node.offsetHeight;
    if (!zoom || !rect.width || !rect.height) throw Error('EUI 拖动目标没有可用尺寸。');
    const matrix = canvasMatrix(node, board);
    const point = (local: Point) => {
      const dx = (local.x - .5) * width, dy = (local.y - .5) * height;
      return { x: (rect.left + rect.width / 2 - bounds.left) / zoom + matrix.a * dx + matrix.c * dy,
        y: (rect.top + rect.height / 2 - bounds.top) / zoom + matrix.b * dx + matrix.d * dy };
    };
    const from = point(input.from!);
    const x = bounds.left + from.x * zoom, y = bounds.top + from.y * zoom;
    const target = document.elementFromPoint(x, y);
    if (!target || !node.contains(target)) return { dispatched: false, reason: 'not-hit' };
    gesture = { id: input.id, node, point, from, current: from, list: beginListDrag(target, board), phase: 'down' };
    await send(touchCommand('down', from, eggyHits(board, x, y)));
    gestures.set(board, gesture);
  }
  const { from, list, point } = gesture;
  const result = () => ({ dispatched: true, reason: null, ...(list?.element.isConnected ? metrics(list.element) : {}) });
  if (phase === 'down') return result();
  try {
    if (phase === 'cancel') {
      gestures.delete(board);
      await send(touchCommand('cancel', gesture.current));
      return result();
    }
    if (input.to) {
      const to = point(input.to), steps = phase ? 1 : input.steps ?? 8;
      for (let i = 1; i <= steps; i++) {
        const current = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
        if (list && (gesture.phase === 'move' || movedPointer(from, current))) moveListDrag(list, from, current);
        gesture.current = current;
        gesture.phase = 'move';
        await send(touchCommand('move', current));
      }
    }
    if (phase !== 'move') {
      gestures.delete(board);
      const end = gesture.current;
      await send(touchCommand('up', end, eggyHits(board, bounds.left + end.x * zoom, bounds.top + end.y * zoom)));
    }
    return result();
  } catch (error) {
    if (gestures.delete(board)) await send(touchCommand('cancel', gesture.current));
    throw error;
  }
}
