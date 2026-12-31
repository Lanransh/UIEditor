import type { ReactNode } from 'react';
import { LogPanel } from './ExportLog';
import { duration, useElapsed, type useBatchLog } from './batchTiming';
import './exportConsole.css';
import { countedStep } from './EggyExportReport';
import type { BatchExportItem } from './batchExport';

type History = ReturnType<typeof useBatchLog>;

export function BatchProgress({ queue, history, active, stopping, waitingSave }: {
  queue: BatchExportItem[]; history: History; active: boolean; stopping: boolean; waitingSave: boolean;
}) {
  const elapsed = useElapsed(history.timing);
  const count = (...statuses: string[]) => queue.filter(item => statuses.includes(item.status)).length;
  const success = count('succeeded');
  const failed = count('failed');
  const uncertain = count('uncertain');
  const paused = count('stopped');
  const skipped = count('skipped');
  const done = success + failed;
  const state = stopping ? '正在停止队列' : active ? '正在同步' : uncertain || paused ? '队列已暂停' : skipped ? '队列已停止' : '本轮完成';
  const latest = history.entries.at(-1);
  let stage;
  for (let index = history.entries.length - 1; index >= 0; index--) {
    const row = history.entries[index];
    if (!row.path && countedStep.test(row.message)) { stage = row; break; }
  }
  const match = stage?.message.match(countedStep);
  const current = Number(match?.[2]);
  const total = Number(match?.[3]);
  const counted = match && total > 0 && current <= total;
  const currentStage = active && stage && latest?.message.includes(stage.message);
  const live = active && !stopping && latest?.stage !== '队列';
  const percent = (value: number, max: number) => Math.min(value < max ? 99 : 100, Math.round(value / max * 100)) + '%';
  return <section className="batch-export-progress">
    <div>
      <b>{state} · {success} 成功{waitingSave && success > 0 && '（待保存）'}{failed > 0 && <em> · {failed} 失败</em>}</b>
      <time>总耗时 {duration([...elapsed.values()].reduce((sum, value) => sum + value, 0))}</time>
      <span>已处理 {done} / {queue.length} 个界面　<b>{percent(done, queue.length)}</b></span>
    </div>
    <div className="batch-export-bar" role="progressbar" aria-label="已处理界面" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={done}>
      <i style={{ width: success / queue.length * 100 + '%' }} />
      <i className="failed" style={{ width: failed / queue.length * 100 + '%' }} />
    </div>
    <div className="batch-counts">
      {active && <span>进行中 {count('loading', 'submitting', 'waiting')}</span>}
      {!!count('queued') && <span>排队中 {count('queued')}</span>}
      {uncertain > 0 && <b>待确认 {uncertain}</b>}
      {paused > 0 && <b>已暂停 {paused}</b>}
      {!!skipped && <span>未同步 {skipped}</span>}
      {live && !currentStage && latest && <strong title={latest.message}>{latest.stage} · {latest.name && latest.name + ' · '}{latest.message}</strong>}
    </div>
    {counted && (!live || currentStage) && <div className="batch-stage">
      <span>{live && currentStage ? '当前阶段' : '最近进度'} · {match[1]} · 剩余 {total - current}</span>
      <progress aria-label={match[1]} max={total} value={current} />
      <b>{current} / {total}　{percent(current, total)}</b>
    </div>}
    {live && !(counted && currentStage) && <progress aria-label="正在处理" />}
  </section>;
}

export function BatchConsole({ history, queue, pages, recovery, children, logs, showLogs, error }: {
  error: string; history: History; queue: BatchExportItem[]; pages: ReactNode; recovery: ReactNode; children: ReactNode;
  logs: boolean; showLogs(value: boolean): void;
}) {
  const elapsed = useElapsed(history.timing);
  const stages = logs ? new Set(history.entries.map(row => row.stage)) : new Set(elapsed.keys());
  const issues = new Map<string, { level: string; message: string; names: Set<string> }>();
  function addIssue(level: string, message: string, name?: string) {
    const key = level + ' · ' + message;
    if (!issues.has(key)) issues.set(key, { level, message, names: new Set() });
    if (name) issues.get(key)!.names.add(name);
  }
  for (const item of queue) {
    if (item.status === 'failed') addIssue('失败', item.message, item.name);
    for (const warning of item.warnings ?? []) addIssue('警告', warning, item.name);
  }
  for (const row of history.entries) {
    if (!row.path && row.level === '警告' && row.stage !== '队列') addIssue('警告', row.message);
  }
  if (error) addIssue('失败', error);
  const steps = <div className={logs ? 'batch-stages' : 'batch-stages batch-times'}>{[...stages].map(stage =>
    <button key={stage} className="export-step" aria-current={history.timing.stage === stage ? 'step' : undefined} aria-pressed={history.stage === stage}
      onClick={() => { history.selectStage(logs && history.stage === stage ? '' : stage); showLogs(true); }}>
      {stage}
      {!logs && <time>{duration(elapsed.get(stage)!)}</time>}
    </button>)}</div>;
  return <div className="batch-columns">
    <div className="export-pages">{pages}</div>
    <div className="batch-details">
      <div className="export-filters">
        <button aria-pressed={!logs} onClick={() => showLogs(false)}>任务概览</button>
        {!!issues.size && <button className="batch-issues-count" onClick={() => showLogs(false)}>问题 {issues.size}</button>}
        <button aria-pressed={logs} onClick={() => showLogs(true)}>执行日志 {history.entries.length}</button>
      </div>
      {logs ? <>
        {steps}
        <LogPanel history={history} />
      </> : <div className="export-steps">
        {recovery}
        {[...issues].map(([key, { level, message, names }]) => <article key={key} className="batch-issue" data-error={level === '失败'}>
          <b>{level} · </b><span className={message === error ? 'batch-export-error' : undefined}
            role={message === error ? 'alert' : undefined}>{message}</span>
          {!!names.size && <details open={names.size <= 3}><summary>涉及 {names.size} 个界面</summary>{[...names].join('、')}</details>}
        </article>)}
        {!!stages.size && <><h4>步骤耗时 <small>按阶段累计，点击查看日志</small></h4>{steps}</>}
        {children}
      </div>}
    </div>
  </div>;
}
