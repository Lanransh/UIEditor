import { useEffect, useRef, useState } from 'react';
import { useExportLog } from './ExportLog';

type Timing = { stage: string; since: number; elapsed: Map<string, number> };

export function advanceTiming(previous: Timing, stage: string, now: number): Timing {
  if (previous.stage === stage) return previous;
  const elapsed = new Map(previous.elapsed);
  if (previous.stage) {
    const prior = elapsed.get(previous.stage) ?? 0;
    elapsed.set(previous.stage, prior + now - previous.since);
  }
  return { stage, since: now, elapsed };
}

const initial: Timing = { stage: '', since: 0, elapsed: new Map() };

export function useBatchLog(eggy: boolean) {
  const history = useExportLog();
  const batchStep = useRef('');
  const [timing, setTiming] = useState(initial);
  function mark(stage: string) {
    const now = performance.now();
    setTiming(previous => advanceTiming(previous, stage, now));
  }
  const log: typeof history.log = (stage, message, level, page) => {
    history.log(stage, message, level, page);
    // Kit echoes the same batch step on each page while waiting for receipts.
    if (eggy && !page) batchStep.current = message;
    if (eggy && stage === '等待回执' && page && batchStep.current && message.includes(batchStep.current)) return;
    if (level === undefined || level === '信息' || stage === '队列') mark(stage);
  };
  return { ...history, log, timing, finish: () => mark(''),
    reset() { history.reset(); setTiming(initial); } };
}

export function useElapsed(timing: Timing) {
  const [, tick] = useState(0);
  useEffect(() => {
    if (!timing.stage) return;
    const id = window.setInterval(() => tick(value => value + 1), 1000);
    return () => window.clearInterval(id);
  }, [timing.stage]);
  return advanceTiming(timing, '', performance.now()).elapsed;
}

export function duration(ms: number) {
  if (ms < 100) return '< 0.1 秒';
  if (ms < 60000) return (ms / 1000).toFixed(1) + ' 秒';
  return Math.floor(ms / 60000) + ' 分 ' + Math.floor(ms / 1000 % 60) + ' 秒';
}
