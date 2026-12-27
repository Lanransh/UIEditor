import { dragFields, pointSchema, type DragOptions, validateMouseAction, type Point } from './runtime-mouse';
import { findNode } from './uiDocument';
import { validateJSON, type RuntimeFrame } from './runtime';
import type { AutomationRequest } from './automation';

const actions = ['run', 'reset', 'stop', 'click', 'hover', 'scroll', 'drag', 'assert'] as const;
export interface RuntimeBatchStep extends Omit<DragOptions, 'to'> {
  action: typeof actions[number];
  id?: string | null;
  to?: Partial<Point>; delta?: Partial<Point>;
  hovered?: boolean; pressed?: boolean;
  properties?: Record<string, unknown>;
  disabled?: boolean;
  dispatched?: boolean;
  reason?: 'hidden' | 'disabled' | null;
}
export const runtimeBatchStepsSchema = {
  type: 'array', minItems: 1, maxItems: 32,
  items: {
    type: 'object', additionalProperties: false, required: ['action'],
    properties: {
      ...dragFields, action: { enum: actions }, id: { type: ['string', 'null'] }, to: pointSchema, delta: pointSchema, from: pointSchema, holdMs: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, steps: { type: 'integer', minimum: 1, maximum: 32 }, hovered: { type: 'boolean' }, pressed: { type: 'boolean' },
      properties: { type: 'object' }, disabled: { type: 'boolean' },
      dispatched: { type: 'boolean' }, reason: { enum: ['hidden', 'disabled', null] },
    },
  },
};

export function validateRuntimeBatchSteps(value: unknown): asserts value is RuntimeBatchStep[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 32) throw new Error('steps 必须包含 1–32 个步骤。');
  for (const step of value) {
    if (!step || typeof step !== 'object' || Array.isArray(step) || !actions.includes(step.action)) throw new Error('无效的验证步骤。');
    const mouse = ['hover', 'scroll', 'drag'].includes(step.action);
    if (mouse) validateMouseAction(step);
    const allowed = mouse ? ['action', 'id', 'dispatched', 'reason', ...(step.action === 'scroll' ? ['to', 'delta'] : step.action === 'drag' ? ['from', 'to', 'steps', 'holdMs', ...Object.keys(dragFields)] : [])] : step.action === 'click' ? ['action', 'id', 'dispatched', 'reason'] : step.action === 'assert' ? ['action', 'id', 'properties', 'disabled', 'hovered', 'pressed'] : ['action'];
    if (Object.keys(step).some(key => !allowed.includes(key))) throw new Error('验证步骤包含不支持的字段。');
    if (['click', 'assert'].includes(step.action) && (typeof step.id !== 'string' || !step.id)) throw new Error('点击和断言需要稳定节点 id。');
    for (const key of ['disabled', 'dispatched', 'hovered', 'pressed']) if (step[key] !== undefined && typeof step[key] !== 'boolean') throw new Error(`${key} 必须是布尔值。`);
    if (step.reason !== undefined && ![null, 'hidden', 'disabled'].includes(step.reason)) throw new Error('reason 无效。');
    if (step.properties !== undefined) {
      validateJSON(step.properties);
      if (!step.properties || typeof step.properties !== 'object' || Array.isArray(step.properties)) throw new Error('properties 必须是对象。');
    }
    if (step.action === 'assert' && step.disabled === undefined && step.hovered === undefined && step.pressed === undefined && !Object.keys(step.properties ?? {}).length) throw new Error('断言需要 properties、disabled、hovered 或 pressed。');
  }
}

export function equal(actual: unknown, expected: unknown): boolean {
  if (actual === expected) return true;
  if (!actual || !expected || typeof actual !== 'object' || typeof expected !== 'object' || Array.isArray(actual) !== Array.isArray(expected)) return false;
  const a = actual as Record<string, unknown>, b = expected as Record<string, unknown>;
  return Object.keys(a).length === Object.keys(b).length && Object.keys(b).every(key => Object.hasOwn(a, key) && equal(a[key], b[key]));
}

// Reuse single-step handlers; do not allow authoring, arbitrary code or file operations.
export async function executeRuntimeBatch(
  args: Record<string, unknown>,
  dispatch: (request: AutomationRequest) => Promise<any>,
  inspect: () => RuntimeFrame | null,
  verify: (revision?: unknown) => void,
  interaction: () => { hoveredId: string | null; pressedId: string | null } = () => ({ hoveredId: null, pressedId: null }),
  resolveId?: (index:number) => string | undefined,
) {
  validateRuntimeBatchSteps(args.steps);
  let revision = args.revision;
  verify(revision);
  const startedAt = Date.now();
  const metadata = new Set(['sessionId', 'revision', 'projectId', 'projectName', 'documentId', 'projectType', 'state', 'dirty', 'relativePath', 'library', 'mode']);
  const results: { index: number; action: string; success: boolean; result?: unknown; error?: string }[] = [];
  for (const [index, original] of args.steps.entries()) {
    let result: any;
    const step = { ...original };
    try {
      verify(revision);
      if (resolveId) step.id = resolveId(index) ?? step.id;
      if (Date.now() - startedAt >= 8000) throw new Error('批量验证超过 8 秒预算，请拆成较小批次。');
      if (step.action === 'assert') {
        const frame = inspect();
        if (!frame) throw new Error('没有运行副本。');
        const node = findNode(frame.document.root, step.id!);
        if (!node) throw new Error('断言节点不存在。');
        result = { id: node.id, properties: Object.fromEntries(Object.keys(step.properties ?? {}).map(key => [key, node.properties[key]])), disabled: frame.disabled.includes(node.id) };
        for (const [key, expected] of Object.entries(step.properties ?? {})) {
          if (!equal(node.properties[key], expected)) throw new Error(`属性 ${key} 不匹配：期望 ${JSON.stringify(expected)}，实际 ${JSON.stringify(node.properties[key])}。`);
        }
        for (const key of ['hovered', 'pressed'] as const) {
          result[key] = interaction()[key === 'hovered' ? 'hoveredId' : 'pressedId'] === node.id;
          if (step[key] !== undefined && result[key] !== step[key]) throw new Error(`${key} 状态不匹配。`);
        }
        if (step.disabled !== undefined && result.disabled !== step.disabled) throw new Error('disabled 状态不匹配。');
      } else {
        const mouse = ['hover', 'scroll', 'drag'].includes(step.action);
        const { action, dispatched, reason, ...input } = step;
        result = await dispatch({
          name: mouse || step.action === 'click' ? `uie.runtime.${step.action}` : 'uie.runtime.control',
          arguments: { sessionId: args.sessionId, revision, ...(mouse || step.action === 'click' ? input : { action: step.action }) },
        });
        if (step.action === 'run' && typeof result.revision === 'number') revision = result.revision;
        verify(revision);
        if (!result.result?.ok) throw new Error(result.result?.error ?? '运行操作失败。');
        if (mouse || step.action === 'click') {
          if (step.dispatched !== undefined && result.dispatched !== step.dispatched) throw new Error('dispatched 状态不匹配。');
          if (step.reason !== undefined && result.reason !== step.reason) throw new Error('reason 不匹配。');
        }
      }
      if (args.compact === true) {
        if (step.action === 'assert') {
          result = Object.fromEntries(Object.entries(result).filter(([key]) => key === 'id' || (key === 'properties' ? step.properties !== undefined : Object.hasOwn(step, key))));
        } else {
          // Keep runtime identities, frame sequence, action payloads and logs as evidence.
          result = Object.fromEntries(Object.entries(result).filter(([key]) => !metadata.has(key)));
        }
      }
      results.push({ index, action: step.action, success: true, result });
    } catch (error) {
      results.push({ index, action: step.action, success: false, result, error: error instanceof Error ? error.message : String(error) });
      break;
    }
  }
  const diagnostics = await dispatch({ name: 'uie.debug.get_diagnostics', arguments: {} });
  return { success: results.every(result => result.success), results, skipped: args.steps.length - results.length, diagnostics: args.compact === true ? Object.fromEntries(Object.entries(diagnostics).filter(([key]) => !metadata.has(key))) : diagnostics };
}
