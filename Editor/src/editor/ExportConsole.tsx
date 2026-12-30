import { useEffect, useRef, type ReactNode } from 'react';
import { LogPanel, useExportLog, type Level } from './ExportLog';
import './exportConsole.css';

export { useExportLog };
type History = ReturnType<typeof useExportLog>;

export function ExportConsole({ history, pages, children }: { history: History; pages: ReactNode; children: ReactNode }) {
  const stages = new Map(history.entries.map(row => [row.stage, row]));
  const issues = new Set(history.entries.filter(row => row.level === '错误').map(row => row.stage));
  const current = history.entries.at(-1)?.stage;
  const steps = useRef<HTMLDivElement>(null);
  useEffect(() => {
    steps.current?.querySelector('[aria-current="step"]')?.scrollIntoView({ block: 'nearest' });
  }, [current]);
  return <div className="export-columns">
    <div className="export-pages">{pages}</div>
    <div className="export-steps" ref={steps}>
      <strong>执行步骤</strong>
      {[...stages].map(([stage, row]) => <button className="export-step" key={stage}
        aria-current={current === stage ? 'step' : undefined} aria-pressed={history.stage === stage}
        onClick={() => history.selectStage(history.stage === stage ? '' : stage)}>
        {stage}{issues.has(stage) && <b className="export-issue">有错误</b>}<small>{row.name && row.name + ' · '}{row.message}</small>
      </button>)}
      {children}
    </div>
    <LogPanel history={history} />
  </div>;
}

export function CurrentExport({ name, stage, message, level, warnings, children }: {
  name: string; stage: string; message: string; level?: Level; warnings?: string[]; children: ReactNode;
}) {
  const history = useExportLog();
  useEffect(() => { history.log(stage, message, level, { path: name, name }); }, [name, stage, message, level]);
  useEffect(() => {
    if (warnings?.length) history.log('导出提示', warnings.join('\n'), '警告', { path: name, name });
  }, [name, warnings?.join('\n')]);
  return <ExportConsole history={history} pages={<><strong>当前界面</strong><div className="export-current">{name}<small>{stage} · {level ?? '信息'}</small></div></>}>
    {children}
  </ExportConsole>;
}
