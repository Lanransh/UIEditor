import { createPortal } from 'react-dom';
import { BatchConsole, BatchProgress } from './BatchConsole';
import { useBatchLog } from './batchTiming';
import { useEffect, useRef, useState } from 'react';
import { Check, Circle, LoaderCircle, RefreshCw, X } from 'lucide-react';
import type { DocumentAsset } from '../shared/documents';
import { documentLocation } from '../shared/documents';
import type { BatchExportItem, BatchExportStatus } from './batchExport';
import type { DocumentEditor } from './useDocumentEditor';
import { legacyImages, type EggyTarget, type EggyTask } from '../shared/eggyExport';
import { canResumeEggy, canvasReplacement, retirementMessage, taskMessage } from './eggyDelivery';
import { RepairDetails } from './EggyExportReport';
import { runExport } from './exportPipeline';

const statusText: Record<BatchExportStatus, string> = {
  queued: '等待同步', loading: '读取界面', submitting: '提交中', waiting: '等待 Studio', succeeded: '已完成', failed: '失败',
  stopped: '已暂停', uncertain: '待确认', skipped: '未同步',
};

function StatusIcon({ status }: { status: BatchExportStatus }) {
  if (status === 'succeeded') return <Check size={13} aria-hidden="true" />;
  if (status === 'failed') return <X size={13} aria-hidden="true" />;
  if (['queued', 'stopped', 'uncertain', 'skipped'].includes(status)) return <Circle size={10} aria-hidden="true" />;
  return <LoaderCircle className="batch-export-spinner" size={13} aria-hidden="true" />;
}

export function BatchExportMenu({ editor, onEggyRecovery }: { editor: DocumentEditor; onEggyRecovery(): void }) {
  const eggy = editor.strategy.mode === 'eggy';
  const mini = editor.strategy.mode === 'mini';
  const currentSource = useRef<string | undefined>(undefined);
  const original = useRef<EggyTarget | undefined>(undefined);
  const pageStages = useRef(new Map<string, string>());
  const [open, setOpen] = useState(false);
  const history = useBatchLog(eggy);
  const [logs, showLogs] = useState(false);
  const [scope, setScope] = useState('所有界面');
  const [search, setSearch] = useState('');
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (open) panel.current?.showModal(); }, [open]);
  const running = useRef(false);
  const mounted = useRef(false);
  const controller = useRef<AbortController | null>(null);
  const current = editor.hasDocument && !(mini && editor.document.name.toLowerCase() === 'mainui')
    ? editor.path ?? 'current:' + editor.document.id : null;
  const [assets, setAssets] = useState<DocumentAsset[]>([]);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [queue, setQueue] = useState<BatchExportItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(false);
  useEffect(() => {
    if (active || !open) { showLogs(false); setScope('所有界面'); }
  }, [active, open]);
  const [stopping, setStopping] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (error) history.log('导出异常', error, '错误'); }, [error]);
  const currentPath = queue.find(item => ['loading', 'submitting', 'waiting'].includes(item.status))?.path;
  useEffect(() => {
    if (history.path) return;
    panel.current?.querySelector('.batch-export-item:is(.loading,.submitting,.waiting)')?.scrollIntoView({ block: 'nearest' });
  }, [currentPath, open, history.path]);
  const [revision, setRevision] = useState(0);
  const [legacy, setLegacy] = useState<string[]>();
  const [summary, setSummary] = useState<EggyTask>();
  const priorTaskId = useRef<string | undefined>(undefined);
  const [scanning, setScanning] = useState(false);
  async function scanLegacy() {
    setScanning(true);
    try {
      const rows: string[] = [];
      for (const asset of assets) {
        const result = await window.documents.previewAsset(asset.path, 'project');
        if (!result.ok) rows.push(asset.name + ' · 无法检查：' + result.error);
        else rows.push(...legacyImages(result.value.document));
      }
      setLegacy(rows);
    } catch (error) { setError(String(error)); }
    finally { setScanning(false); }
  }

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; controller.current?.abort(); };
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLegacy(undefined);
    void window.documents.listAssets('project').then(result => {
      if (cancelled) return;
      if (!result.ok) { setError(result.error); return; }
      const saved = mini ? result.value.filter(a => a.name.toLowerCase() !== 'mainui') : result.value;
      const currentFile = current?.replaceAll('\\', '/').toLowerCase();
      const available = saved.map(asset => current && asset.path.replaceAll('\\', '/').toLowerCase() === currentFile
        ? { ...asset, path: current } : asset);
      setAssets(available);
      const paths = new Set(available.map(asset => asset.path));
      setSelected(previous => new Set([...previous].filter(path => path === current || paths.has(path))));
      setError('');
    }).catch(cause => {
      if (!cancelled) setError(cause instanceof Error ? cause.message : '无法读取项目UI。');
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [open, current, editor.documentAssetRevision, revision]);

  useEffect(() => {
    if (open && !loading && !running.current) {
      panel.current?.querySelector('.batch-export-item.selected')?.scrollIntoView({ block: 'nearest' });
    }
  }, [open, loading]);

  const draft = current && !assets.some(asset => asset.path === current)
    ? { name: editor.document.name, path: current } : null;
  const pages = draft ? [draft, ...assets] : assets;
  const byPath = new Map(queue.map(item => [item.path, item]));
  const visible = pages.filter(asset => {
    if (!asset.name.toLowerCase().includes(search.trim().toLowerCase())) return false;
    const item = byPath.get(asset.path);
    if (scope === '所有界面') return true;
    if (!item || scope === '本轮界面') return !!item;
    if (scope === '进行中') return ['loading', 'submitting', 'waiting'].includes(item.status);
    return ['failed', 'stopped', 'uncertain', 'skipped'].includes(item.status) || item.warnings?.length;
  });
  const chosen = pages.filter(asset => selected.has(asset.path));
  const onlyCurrent = chosen.length === 1 && chosen[0].path === current;
  const failed = queue.filter(item => item.status === 'failed').length;
  const allSelected = assets.length > 0 && assets.every(asset => selected.has(asset.path));
  const busy = active || controlling || editor.busy || scanning;
  const pending = queue.find(item => item.status === 'stopped' || item.status === 'uncertain');

  function openSelection() {
    setSearch('');
    setLoading(true);
    if (!busy && !pending) setSelected(new Set(current ? [current] : []));
    setOpen(true);
  }

  function toggle(path: string) {
    setSelected(current => {
      if (draft?.path === path) return new Set(current.has(path) ? [] : [path]);
      const next = new Set(current);
      if (draft) next.delete(draft.path);
      if (next.has(path)) next.delete(path); else next.add(path);
      return next;
    });
  }

  function toggleAll() {
    setSelected(allSelected ? new Set() : new Set(assets.map(asset => asset.path)));
  }

  function updateItem(updated: BatchExportItem) {
    if (!mounted.current) return;
    const { status, message, warnings } = updated;
    const stage = status === 'failed' || status === 'uncertain' ? pageStages.current.get(updated.path) ?? '导出结果'
      : status === 'loading' || status === 'queued' ? '收集界面与资源'
      : status === 'waiting' ? '等待回执' : status === 'submitting' ? '写入界面' : '导出结果';
    pageStages.current.set(updated.path, stage);
    history.log(stage, message, status === 'failed' ? '错误' : status === 'succeeded' ? '成功'
      : ['stopped', 'uncertain', 'skipped'].includes(status) || message.includes('查询回执失败') ? '警告' : '信息', updated);
    if (warnings?.length && ['failed', 'succeeded'].includes(status)) history.log('导出提示', warnings.join('\n'), '警告', updated);
    setQueue(current => current.map(item => item.path === updated.path ? updated : item));
  }

  async function start(resume = false, retry = false, restore = false) {
    const batch: BatchExportItem[] = retry
      ? queue.filter(item => item.status === 'failed').map(item => ({ ...item, task: undefined }))
      : resume
      ? queue.filter(item => ['stopped', 'uncertain', 'skipped'].includes(item.status))
      : chosen.map(asset => ({ ...asset, status: 'queued', message: '等待同步…' }));
    if (running.current || editor.busy || !batch.length || (!resume && pending)) return;
    const operation = new AbortController();
    controller.current = operation;
    running.current = true;
    setActive(true);
    setError('');
    if (!resume) {
      currentSource.current = onlyCurrent ? current! : undefined;
      setTargetId('');
      setQueue(batch);
      history.reset();
      pageStages.current.clear();
    }
    history.log('工作区', currentSource.current ? '同步当前编辑内容' : (resume ? '继续处理 ' : '已选择 ') + batch.length + ' 个已保存界面');
    try {
      await runExport({ editor, batch, signal: operation.signal, updateItem, current, source: currentSource.current,
        assets, targetId, setTargetId, resume, retry, restore, original, pending,
        history, summary, setSummary, priorTaskId });
    } catch (cause) {
      if (!mounted.current) return;
      const message = cause instanceof Error ? cause.message : String(cause);
      if (!operation.signal.aborted) setError(message);
      else history.log('队列', message, '警告');
      const paths = new Set(batch.map(item => item.path));
      setQueue(current => current.map(item => paths.has(item.path) && !(eggy && resume && item.task)
        && (item.status === 'queued' || item.status === 'loading' || item.status === 'submitting')
        ? { ...item, status: operation.signal.aborted ? 'skipped' : 'failed', message } : item));
    } finally {
      running.current = false;
      if (mounted.current) { history.finish(); setActive(false); setStopping(false); }
    }
  }

  function stop() {
    history.log('队列', '正在停止队列', '警告');
    setStopping(true);
    controller.current?.abort();
  }

  async function cancelTask() {
    if (running.current || !pending?.task) return;
    running.current = true; setControlling(true); setError('');
    try {
      const result = await window.toolkit.task(targetId, pending.task.id, 'cancel');
      if (!mounted.current) return;
      if (!result.ok) throw new Error(result.error);
      const task = result.value;
      updateItem({ ...pending, task, status: task.status === 'succeeded' ? 'succeeded'
        : task.status === 'failed' || task.status === 'cancelled' ? 'failed' : 'stopped',
        message: task.status === 'cancelled' ? '导出已取消' : task.message || '当前任务仍未结束，请继续查询。' });
    } catch (cause) {
      if (mounted.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      running.current = false;
      if (mounted.current) setControlling(false);
    }
  }

  return <>
    {!editor.runtime.active && <button className="runtime-import" aria-expanded={open} disabled={editor.busy}
      onClick={openSelection}>同步到平台</button>}
    {open && createPortal(<dialog ref={panel} className="export-window" aria-label="选择同步界面" onCancel={() => setOpen(false)}>
      <section className="batch-export-panel" role="region" aria-label="多选同步项目UI">
      <header className="batch-export-header">
        <div>
          <strong>同步到平台 · {eggy ? '蛋仔 SE' : mini ? 'MiniStudio' : 'Roblox'}</strong>
          <span>{(active || pending ? currentSource.current : onlyCurrent) ? '同步当前编辑内容' : '仅同步勾选界面的已保存版本，未勾选界面保持不变'}</span>
        </div>
        <button type="button" className="batch-export-refresh" title="刷新项目UI列表" aria-label="刷新项目UI列表"
          disabled={active || loading} onClick={() => { setRevision(value => value + 1); }}>
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <button className="batch-export-refresh" aria-label="关闭同步窗口" onClick={() => setOpen(false)}><X size={14} /></button>
      </header>
      {!!queue.length && <BatchProgress queue={queue} history={history} active={active} stopping={active && (stopping || !!summary?.stopping)}
        waitingSave={eggy && summary?.phase === 'waitingSave'} />}
      <BatchConsole error={error} queue={queue} logs={logs} showLogs={showLogs} history={history} pages={<>
        <input type="search" placeholder="搜索界面…" aria-label="搜索界面" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="batch-export-selection">
          {eggy && <button disabled={loading || busy} onClick={() => void scanLegacy()}>{scanning ? '检查中…' : '检查旧图片'}</button>}
          <span>{loading ? '正在读取项目UI…' : `${assets.length} 个项目UI`}</span>
          <button type="button" disabled={active || loading || assets.length === 0} onClick={toggleAll}>{allSelected ? '清空' : draft ? '全选已保存' : '全选'}</button>
        </div>
        {!!queue.length && <div className="batch-scopes">{['所有界面', '本轮界面', '进行中', '需关注'].map(label =>
          <button key={label} aria-pressed={scope === label} onClick={() => setScope(label)}>{label}</button>)}</div>}
        <div className="batch-export-list" role="list" aria-label="项目UI列表">
          {eggy && legacy && <div className="property-note" role="status">
            {legacy.length ? '旧 Stud、官方图、仅线上地址及读取问题' : '未发现旧图片或读取问题'}
            {legacy.map((label, i) => <p key={i}>{label}</p>)}
          </div>}
          {visible.map(asset => {
            const item = byPath.get(asset.path);
            const location = documentLocation(editor.projectPath, asset.path);
            const isCurrent = current === asset.path;
            const checked = active ? !!item : selected.has(asset.path);
            return <div key={asset.path} className={`batch-export-item${checked ? ' selected' : ''}${item ? ` ${item.status}` : ''}`}>
              <label><input type="checkbox" aria-label={asset.name} checked={checked} disabled={busy} onChange={() => toggle(asset.path)} />
              <span className="batch-export-check"><Check size={12} aria-hidden="true" /></span></label>
              <button className="batch-export-copy" aria-pressed={history.path === asset.path} title={location?.relativePath ?? asset.path} onClick={() => {
                if (item) { history.selectPage(history.path === asset.path ? '' : asset.path); showLogs(true); }
                else if (!busy) toggle(asset.path);
              }}>
                <strong>{asset.name}{isCurrent && !draft && ' · 当前'}</strong>
                {asset === draft && <small>仅单独同步</small>}
                {item?.message.includes('已重建，画布 ID') && <small title={item.message}>{item.message.split(' · ')[0]}</small>}
                {!!item?.warnings?.length && <small className="batch-export-warning" title={item.warnings.join('\n')}>警告 {item.warnings.length}</small>}
              </button>
              {item ? <span className={`batch-export-status ${item.status}`} title={item.message}>
                <StatusIcon status={item.status} />
                {eggy && item.status === 'waiting' ? '等待回执' : eggy && item.status === 'succeeded' && summary?.phase === 'waitingSave' ? '待保存' : statusText[item.status]}
              </span> : <span className={`batch-export-status ${checked ? 'queued' : 'muted'}`}><Circle size={10} aria-hidden="true" />{checked ? '已选择' : '未选择'}</span>}
            </div>;
          })}
          {!!pages.length && !visible.length && <p className="batch-export-empty">没有匹配的界面</p>}
          {!loading && pages.length === 0 && <p className="batch-export-empty">还没有项目UI。先保存当前界面，或在“文件”菜单中选择“保存为项目UI”。</p>}
        </div>
      </>} recovery={!active && pending && <div className="batch-export-recovery" role="status">
        <span>{pending.message}</span>
        {eggy && summary?.receiptFiles?.map(file => <small key={file}>{file}</small>)}
        {mini ? <small>已完成的界面将保留。</small> : pending.task ? <small>目标：{targetId} · 任务：{pending.task.id}</small>
          : <small>重试当前项会使用原快照恢复任务；确认当前项结束后才会继续。</small>}
      </div>}>
      {!queue.length && <p>{onlyCurrent ? '同步当前编辑内容，包含未保存的修改。' : '批量同步读取已保存版本，不包含未保存修改。'}</p>}
      {eggy && <small>同步会更新关联画布和生成脚本，并上传缺少地址的皮肤成图。没有记录时自动覆盖唯一同名画布，多个同名时需选择。重建会更换画布和节点 ID。{original.current && retirementMessage(original.current)}</small>}
      {eggy && summary?.phase === 'waitingSave' && original.current?.saveVerification === 'reopen'
        && <small>保存并重开 SE 后，单选当前界面，点击“核验与恢复”。</small>}
      {targetId && <small>{targetId}</small>}
      {eggy && summary?.plan && <details><summary>整批图片统计与保护原因</summary>
        <small>{Object.keys(summary.results ?? {}).map(id => canvasReplacement(summary, id)).filter(Boolean).join(' ')}</small>
        <small>{taskMessage(summary)}</small>
        <RepairDetails task={summary} plan={summary.plan} documents={queue.flatMap(item => item.document ?? [])} />
        {Object.entries(summary.plan.protected).map(([id, reason]) => <p key={id}>{id} · {reason}</p>)}
      </details>}
      </BatchConsole>
      <footer className="batch-export-footer">
        <span>已选 {chosen.length} 个{eggy && !!queue.length && !active && ` · ${queue.filter(item => item.status === 'skipped').length} 跳过`}</span>
        <div className="batch-export-actions">
          {(mini || eggy) && !active && !pending && !!failed && <button type="button" disabled={busy} onClick={() => void start(true, true)}>重试失败项</button>}
          {eggy && onlyCurrent && !active && !pending && <button type="button" disabled={busy}
            onClick={() => { setOpen(false); onEggyRecovery(); }}>核验与恢复</button>}
          {eggy && !active && !pending && queue.some(item => item.status === 'skipped') && <button type="button" disabled={busy} onClick={() => void start(true)}>继续队列</button>}
          {active ? <button type="button" disabled={stopping} onClick={stop}>{stopping ? '正在停止…' : eggy && summary?.cancellable ? '终止上传' : '停止队列'}</button>
            : pending ? <>
              {eggy && summary?.canRestore && summary.taskId === pending.task?.id &&
                <button disabled={busy} onClick={() => void start(true, false, true)}>用备份修复</button>}
              {!eggy && pending.task && <button type="button" disabled={busy} onClick={() => void cancelTask()}>取消当前任务</button>}
              <button type="button" className="batch-export-start" disabled={busy} onClick={() => void start(true)}>{eggy && pending.task
                ? canResumeEggy(summary) ? '重新核验并继续' : '继续查询' : mini || pending.task ? '继续队列' : '重试当前项'}</button>
            </> : <button type="button" className="batch-export-start" disabled={busy || loading || chosen.length === 0} onClick={() => void start()}>
              {`开始同步${chosen.length ? `（${chosen.length}）` : ''}`}
            </button>}
        </div>
      </footer>
    </section></dialog>, document.body)}
  </>;
}
