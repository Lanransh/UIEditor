import { validateMouseAction, type MouseAction, type Point } from '../shared/runtime-mouse';
import type { RuntimeCommand } from '../shared/runtime';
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

export function beginListDrag(target: Element, board: HTMLElement) {
  const element = target.closest<HTMLElement>('[data-eui-scroll]');
  if (!element || target.closest('[data-eui-drag]')) return;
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

export async function performEggyInput(board: HTMLElement, input: MouseAction, send: (command: RuntimeCommand) => Promise<void>) {
  validateMouseAction(input);
  if (input.action === 'hover') return { dispatched: false, reason: 'touch-mode' };
  const node = board.querySelector<HTMLElement>(`[data-node-id="${CSS.escape(input.id)}"]`);
  if (!node) throw new Error('EUI 目标不存在或不可见。');
  if (input.action === 'scroll') {
    const element = node.querySelector<HTMLElement>(':scope > [data-eui-scroll]');
    if (!element) throw new Error('滚动目标必须是已开启滚动的 EUIListView。');
    const key = element.dataset.euiScroll === 'y' ? 'scrollTop' : 'scrollLeft';
    const axis = key === 'scrollTop' ? 'y' : 'x';
    element[key] = input.to?.[axis] ?? element[key] + (input.delta?.[axis] ?? 0);
    return { dispatched: true, reason: null, ...metrics(element) };
  }

  if (!input.from || !input.to || input.phase || input.targetId || input.canvasTo)
    throw new Error('EUI 拖动需要 from 和 to，不支持 phase、targetId 或 canvasTo。');
  // The rendered center includes ancestor scrolling and anchors. Apply the
  // linear part of each transform to the displacement from that center.
  const bounds = board.getBoundingClientRect(), rect = node.getBoundingClientRect();
  const zoom = bounds.width / board.offsetWidth;
  if (!zoom || !rect.width || !rect.height) throw new Error('EUI 拖动目标没有可用尺寸。');
  const matrix = canvasMatrix(node, board);
  const point = (local: Point) => {
    const dx = (local.x - .5) * node.offsetWidth, dy = (local.y - .5) * node.offsetHeight;
    return { x: (rect.left + rect.width / 2 - bounds.left) / zoom + matrix.a * dx + matrix.c * dy,
      y: (rect.top + rect.height / 2 - bounds.top) / zoom + matrix.b * dx + matrix.d * dy };
  };
  const from = point(input.from), to = point(input.to), steps = input.steps ?? 8;
  const x = bounds.left + from.x * zoom, y = bounds.top + from.y * zoom;
  const target = document.elementFromPoint(x, y);
  if (!target || !node.contains(target)) return { dispatched: false, reason: 'not-hit' };
  const list = beginListDrag(target, board);
  await send(touchCommand('down', from, eggyHits(board, x, y)));
  let current = from;
  try {
    for (let i = 1; i <= steps; i++) {
      current = { x: from.x + (to.x - from.x) * i / steps, y: from.y + (to.y - from.y) * i / steps };
      if (list && movedPointer(from, current)) moveListDrag(list, from, current);
      await send(touchCommand('move', current));
    }
  } catch (error) {
    await send(touchCommand('cancel', current));
    throw error;
  }
  await send(touchCommand('up', to, eggyHits(board, bounds.left + to.x * zoom, bounds.top + to.y * zoom)));
  return { dispatched: true, reason: null, ...(list && list.element.isConnected ? metrics(list.element) : {}) };
}
