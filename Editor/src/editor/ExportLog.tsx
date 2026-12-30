import { useCallback, useEffect, useRef, useState } from 'react';

export type Level = '信息' | '成功' | '警告' | '错误';
export type Entry = { time: string; stage: string; level: Level; message: string; path?: string; name?: string };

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
  const log = useCallback((stage: string, message: string, level: Level = '信息', page?: { path: string; name: string }) => {
    const key = page?.path ?? '';
    const signature = JSON.stringify([stage, message, level]);
    if (!message || last.current.get(key) === signature) return;
    last.current.set(key, signature);
    const entry = { stage, message, level, path: page?.path, name: page?.name, time: new Date().toLocaleTimeString('zh-CN', { hour12: false }) };
    setEntries(rows => [...rows, entry]);
  }, []);
  return { entries, log, reset, path, selectPage, stage, selectStage, filter, setFilter };
}

type History = ReturnType<typeof useExportLog>;

export function LogPanel({ history }: { history: History }) {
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
