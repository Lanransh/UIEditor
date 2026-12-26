export interface Point { x: number; y: number }
const dragPhases = ['down', 'move', 'up', 'cancel'] as const;
export type DragOptions = {
  phase?: typeof dragPhases[number]; targetId?: string; canvasTo?: Point;
  from?: Point; to?: Point; steps?: number; holdMs?: number;
};
export type MouseAction = { action: 'hover'; id: string | null } | { action: 'scroll'; id: string; to?: Partial<Point>; delta?: Partial<Point> } | ({ action: 'drag'; id: string } & DragOptions);
export const pointSchema = { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, additionalProperties: false, minProperties: 1 };
export const dragFields = { phase: { enum: dragPhases }, targetId: { type: 'string' }, canvasTo: { ...pointSchema, required: ['x', 'y'] } };
export function validateMouseAction(value: Record<string, unknown>): asserts value is Record<string, unknown> & MouseAction {
  if (!['hover', 'scroll', 'drag'].includes(String(value.action))) throw new Error('不支持的鼠标动作。');
  if (!(value.action === 'hover' && value.id === null) && (typeof value.id !== 'string' || !value.id)) throw new Error('鼠标动作需要稳定节点 id。');
  const point = (v: unknown, normalized: boolean) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('坐标必须是对象。');
    const p = v as Record<string, unknown>, keys = Object.keys(p);
    if (!keys.length || keys.some(k => !['x', 'y'].includes(k)) || (normalized && keys.length !== 2)
      || Object.values(p).some(n => typeof n !== 'number' || !Number.isFinite(n) || (normalized && (n < 0 || n > 1)))) throw new Error('坐标无效；拖动坐标须在 0–1 范围。');
  };
  if (value.action === 'scroll') {
    if ((value.to === undefined) === (value.delta === undefined)) throw new Error('滚动必须且只能提供 to 或 delta。');
    point(value.to ?? value.delta, false);
  }
  if (value.action === 'drag') {
    const { phase, targetId, canvasTo, from, to, steps, holdMs } = value;
    if (phase !== undefined && !dragPhases.includes(phase as typeof dragPhases[number])) throw new Error('无效的拖动阶段。');
    if (targetId !== undefined && (typeof targetId !== 'string' || !targetId.trim())) throw new Error('拖动目标需要节点 id。');
    if (from !== undefined) point(from, true);
    if (to !== undefined) point(to, true);
    if (canvasTo !== undefined) {
      point(canvasTo, false);
      if (Object.keys(canvasTo as Point).length !== 2 || targetId !== undefined || to !== undefined) throw new Error('canvasTo 需要 x 和 y，不能与 targetId 或 to 混用。');
    }
    const endpoint = targetId !== undefined || to !== undefined || canvasTo !== undefined;
    if ((phase === undefined || phase === 'move') && !endpoint) throw new Error('需要拖动终点。');
    if (phase !== undefined && (steps !== undefined || (phase !== 'down' && from !== undefined)
      || (phase !== 'move' && holdMs !== undefined) || ((phase === 'down' || phase === 'cancel') && endpoint)))
      throw new Error('拖动阶段与参数不匹配。');
    if (value.holdMs !== undefined && (typeof value.holdMs !== 'number' || !Number.isSafeInteger(value.holdMs) || value.holdMs < 0)) throw new Error('holdMs 必须为非负安全整数。');
    if (value.steps !== undefined && (typeof value.steps !== 'number' || !Number.isInteger(value.steps) || value.steps < 1 || value.steps > 32)) throw new Error('拖动 steps 必须是 1–32。');
  }
}
