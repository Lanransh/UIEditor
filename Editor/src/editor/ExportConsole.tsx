import { useEffect, useRef, useState, type ReactNode } from 'react';
import './exportConsole.css';

type Level = '信息' | '成功' | '警告' | '错误';
type Entry = { time: string; stage: string; level: Level; message: string; path?: string; name?: string };

export function useExportLog() {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [path, selectPage] = useState('');
  const [stage, selectStage] = useState('');
  const [filter, setFilter] = useState('全部');
  const last = useRef(new Map<string, string>());
  function reset() {
    last.current.clear();
    setEntries([]);
    selectPage('');
    selectStage('');
    setFilter('全部');
  }
  function log(stage: string, message: string, level: Level = '信息', page?: { path: string; name: string }) {
    const key = page?.path ?? '';
    const signature = JSON.stringify([stage, message, level]);
    if (!message || last.current.get(key) === signature) return;
    last.current.set(key, signature);
    const entry = { stage, message, level, path: page?.path, name: page?.name, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) };
    setEntries(rows => [...rows, entry]);
  }
  return { entries, log, reset, path, selectPage, stage, selectStage, filter, setFilter };
}

type History = ReturnType<typeof useExportLog>;

function LogPanel({ history }: { history: History }) {
  const { entries, stage, path, filter, setFilter } = history;
  const list = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);
  const [copy, setCopy] = useState('复制');
  useEffect(() => { setCopy('复制'); }, [entries]);
  const scoped = entries.filter(row => (!stage || row.stage === stage) && (!path || row.path === path));
  const visible = scoped.filter(row => filter === '全部' || row.level === filter);
  useEffect(() => { setCopy('复制'); setFollow(true); }, [stage, path, filter]);
  useEffect(() => {
    if (follow && list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [entries, follow, stage, path, filter]);
  async function copyLog() {
    try {
      await navigator.clipboard.writeText(visible.map(row =>
        [row.time, row.level, row.stage, row.path, row.message].filter(Boolean).join(' · ')).join('\n'));
      setCopy('已复制');
    } catch { setCopy('复制失败'); }
  }
  return <section className="export-log" aria-label="执行日志">
    <header><strong>执行日志</strong>
      <button disabled={!visible.length} onClick={copyLog}>{copy}</button>
    </header>
    <div className="export-filters">
      {['全部', '警告', '错误'].map(level => <button key={level} aria-pressed={level === filter}
        onClick={() => setFilter(level)}>{level} {level === '全部' ? scoped.length : scoped.filter(row => row.level === level).length}</button>)}
      {path && <button title={path} onClick={() => history.selectPage('')}>{entries.find(row => row.path === path)?.name || '界面'} ×</button>}
      {stage && <button onClick={() => history.selectStage('')}>{stage} ×</button>}
    </div>
    <div className="export-lines" ref={list} onScroll={({ currentTarget: el }) =>
      setFollow(el.scrollHeight - el.clientHeight - el.scrollTop < 6)}>
      {!visible.length && <small>{entries.length ? '没有匹配的日志' : '等待导出…'}</small>}
      {visible.map((row, i) => <div key={i} data-level={row.level}>
        <time>{row.time}</time> <b>{row.level}</b> · {row.stage}{row.name && ' · ' + row.name}
        <div>{row.message}</div>
      </div>)}
    </div>
    {!follow && <button onClick={() => setFollow(true)}>回到底部 ↓</button>}
  </section>;
}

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
