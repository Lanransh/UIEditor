import { createPortal } from 'react-dom';
import { ExportConsole, useExportLog } from './ExportConsole';
import { useEffect, useRef, useState } from 'react';
import { Check, Circle, LoaderCircle, RefreshCw, X } from 'lucide-react';
import type { DocumentAsset } from '../shared/documents';
import { documentLocation } from '../shared/documents';
import { findUnconfiguredRobloxImages } from '../shared/robloxImport';
import type { BatchExportItem, BatchExportStatus } from './batchExport';
import { createBatchExportSnapshot, runSequentialExport } from './batchExport';
import type { DocumentEditor } from './useDocumentEditor';
import { legacyImages, type EggyTarget, type EggyTask } from '../shared/eggyExport';
import { canResumeEggy, canvasReplacement, connectEggy, deliveryPlan, EggyBatchDelivery, planBatch, retirementMessage, sendEggy, taskMessage } from './eggyDelivery';
import { RepairDetails, eggyStepLabel } from './EggyExportReport';
import type { BatchTask } from './batchExport';
import { snapshotFontSizes } from './text';
import type { UIDocument } from '../shared/uiDocument';

function batchTask(task: EggyTask, name: string, documentId?: string): BatchTask {
  const message = [documentId && canvasReplacement(task, documentId), taskMessage(task)].filter(Boolean).join(' · ');
  return { id: task.taskId, name, message,
    status: task.state === 'success' ? 'succeeded' : task.state === 'saveFailed' ? 'failed' : task.state };
}

const statusText: Record<BatchExportStatus, string> = {
  queued: '等待导出', loading: '读取界面', submitting: '提交中', waiting: '等待 Studio', succeeded: '已完成', failed: '失败',
  stopped: '已暂停', uncertain: '结果未知', skipped: '未导出',
};

function StatusIcon({ status }: { status: BatchExportStatus }) {
  if (status === 'succeeded') return <Check size={13} aria-hidden="true" />;
  if (status === 'failed') return <X size={13} aria-hidden="true" />;
  if (['queued', 'stopped', 'uncertain', 'skipped'].includes(status)) return <Circle size={10} aria-hidden="true" />;
  return <LoaderCircle className="batch-export-spinner" size={13} aria-hidden="true" />;
}

export function BatchExportMenu({ editor, onCurrent }: { editor: DocumentEditor; onCurrent(): void }) {
  const eggy = editor.strategy.mode === 'eggy';
  const mini = editor.strategy.mode === 'mini';
  const original = useRef<EggyTarget | undefined>(undefined);
  const known = useRef(new Map<string, string>());
  const delivery = useRef(new EggyBatchDelivery());
  const pageStages = useRef(new Map<string, string>());
  const [open, setOpen] = useState(false);
  const history = useExportLog();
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
  const [stopping, setStopping] = useState(false);
  const [controlling, setControlling] = useState(false);
  const [targetId, setTargetId] = useState('');
  const [error, setError] = useState('');
  useEffect(() => { if (error) history.log('导出异常', error, '错误'); }, [error]);
  const currentPath = queue.find(item => ['loading', 'submitting', 'waiting'].includes(item.status))?.path;
  useEffect(() => {
    panel.current?.querySelector('.batch-export-item:is(.loading,.submitting,.waiting)')?.scrollIntoView({ block: 'nearest' });
  }, [currentPath, open]);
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
  const visible = pages.filter(asset => asset.name.toLowerCase().includes(search.trim().toLowerCase()));
  const chosen = pages.filter(asset => selected.has(asset.path));
  const onlyCurrent = chosen.length === 1 && chosen[0].path === current;
  const completed = queue.filter(item => item.status === 'succeeded' || item.status === 'failed').length;
  const succeeded = queue.filter(item => item.status === 'succeeded').length;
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
      : chosen.map(asset => ({ ...asset, status: 'queued', message: '等待导出…' }));
    if (running.current || editor.busy || !batch.length || (!resume && pending)) return;
    const operation = new AbortController();
    controller.current = operation;
    running.current = true;
    setActive(true);
    setError('');
    if (!resume) {
      setQueue(batch);
      history.reset();
      pageStages.current.clear();
    }
    history.log('工作区', (resume ? '继续处理 ' : '已选择 ') + batch.length + ' 个已保存界面');
    try {
      if (mini) {
        await document.fonts.ready;
        const entries: { item:BatchExportItem; document:UIDocument; view:string }[] = [];
        const pause = (item:BatchExportItem) => updateItem({...item,status:'stopped',message:'尚未写入，继续时将重新读取已保存版本。'});
        for (const item of batch) {
          if (operation.signal.aborted) { pause(item); continue; }
          updateItem({...item,status:'loading',message:'检查已保存的布局与脚本…'});
          try {
            const saved = await window.documents.previewAsset(item.path,'project');
            if (!saved.ok) throw Error(saved.error);
            const snapshot = saved.value.document;
            if (snapshot.name.toLowerCase() === 'mainui') throw Error('MainUI 由游戏工程维护。');
            const check = await window.projects.checkMini(snapshot,editor.projectId);
            if (!check.ok) throw Error(check.error);
            entries.push({item,document:snapshot,view:check.value});
            updateItem({...item,status:'queued',message:'预检通过'});
          } catch (error) { updateItem({...item,status:'failed',message:String(error)}); }
        }
        for (const entry of entries) {
          const {item,document:snapshot,view} = entry;
          if (operation.signal.aborted) { pause(item); continue; }
          const conflict = entries.find(e => e !== entry && (e.document.name.toLowerCase() === snapshot.name.toLowerCase()
            || e.view.toLowerCase() === view.toLowerCase()));
          if (conflict) {
            updateItem({...item,status:'failed',message:'界面或 View 与 '+conflict.item.path+' 重名'});
            continue;
          }
          updateItem({...item,status:'submitting',message:'写入 '+snapshot.name});
          try {
            const result = await window.projects.exportMini(snapshot,snapshotFontSizes(snapshot),editor.projectId);
            if (!result.ok) throw Error(result.error);
            updateItem({...item,status:'succeeded',message:result.value.path,warnings:result.value.warnings});
          } catch (error) { updateItem({...item,status:'failed',message:String(error)}); }
        }
        return;
      }
      if (eggy) {
        if (!resume) { original.current = undefined; known.current.clear(); }
        const target = await connectEggy(editor.projectPath, original.current, !!resume && !retry && !!pending?.task);
        original.current = target;
        setTargetId(editor.projectName + ' · ' + target.mapName + ' · ' + target.mapId);
        const images = await editor.refreshImages();
        if (target.overwrite) {
          const signal = operation.signal;
          const entries: { item: BatchExportItem; plan: Awaited<ReturnType<typeof deliveryPlan>> }[] = [];
          const previous = resume && !retry ? pending?.task : undefined;
          if (!previous) {
            setSummary(undefined);
            for (const item of batch) {
              signal.throwIfAborted();
              updateItem({ ...item, status: 'loading', message: '收集整批成图…' });
              try {
                const result = await window.documents.previewAsset(item.path, 'project');
                if (!result.ok) throw Error(result.error);
                const plan = await deliveryPlan(editor.strategy.validate(result.value.document), images, editor.projectId, target,
                  undefined, step => history.log('收集界面与资源', step, '信息', item));
                entries.push({ item: { ...item, document: plan.snapshot, warnings: plan.warnings }, plan });
              } catch (error) {
                updateItem({ ...item, status: 'failed', message: String(error) });
              }
            }
            if (!entries.length) return;
          }
          if (!previous) history.log('核对贴图', target.workspaceImages ? '收集全工作区 UI 和皮肤，核对共享贴图' : '核对所选界面成图');
          const next = previous ? undefined : await planBatch(target, entries.map(e => e.plan), signal);
          const items = previous ? batch.filter(item => item.task?.id === previous.id) : entries.map(e => e.item);
          if (next) {
            setSummary(next.preview);
            const stats = next.preview.plan?.stats;
            if (stats) history.log('核对贴图', `去重后 ${stats.unique} 张，复用 ${stats.reused} 张，计划上传 ${stats.added + stats.replaced} 张`);
          }
          if (next) priorTaskId.current = next.request.action === 'resume' && !next.preview.autoResume ? next.request.taskId : undefined;
          const taskId = previous?.id ?? next!.request.taskId;
          const show = (result: EggyTask) => {
            setSummary(result);
            if (result.step) history.log(eggyStepLabel(result.step, '平台同步'), result.step);
            if (result.warnings && result.state !== 'running') history.log('平台提示', Object.values(result.warnings).join('\n'), '警告');
            for (const item of items) {
              const id = item.document?.id ?? '';
              const task = batchTask(result, item.name, id);
              const blocked = priorTaskId.current === taskId ? undefined : result.plan?.blocked[id];
              const missing = result.state === 'success' && (priorTaskId.current === taskId || !result.results?.[id]);
              updateItem({ ...item, task, status: blocked || missing ? 'failed' : result.state === 'success' ? 'succeeded'
                : result.state === 'running' ? 'waiting' : result.state === 'unknown' ? 'uncertain' : 'failed',
                message: blocked || (missing ? '原任务已恢复，当前设计未交付，请重新导出。' : task.message) });
            }
          };
          if (next?.request.action === 'resume' && !next.preview.autoResume) {
            show({ ...next.preview, taskId, state: 'unknown',
              phase: next.preview.state === 'failed' ? next.preview.phase ?? 'paused' : undefined });
            return;
          }
          signal.throwIfAborted();
          const action = restore ? 'restore' : summary?.taskId === taskId && canResumeEggy(summary) ? 'resume' : 'progress';
          let result = await sendEggy(next?.request ?? { action, target, taskId });
          while (result.state === 'running') {
            show(result);
            if (signal.aborted) {
              show({ taskId, state: 'unknown', message: '已停止等待，已投递批次仍可能执行。' });
              return;
            }
            await new Promise(resolve => setTimeout(resolve, 1200));
            result = await sendEggy({ action: 'progress', target, taskId });
          }
          show(result);
          return;
        }
        await runSequentialExport(batch, {
          eggy: true, signal: operation.signal, onUpdate: updateItem,
          load: async path => {
            const result = await window.documents.previewAsset(path, 'project');
            if (!result.ok) throw new Error(result.error);
            const plan = await deliveryPlan(editor.strategy.validate(result.value.document), images, editor.projectId, target, known.current);
            if (plan.missing.some(g => !g.uses.some(u => u.key !== undefined))) throw new Error(`有 ${plan.missing.length} 张图片未配置地址，请先用单界面导出处理。\n${plan.warnings.join('\n')}`);
            delivery.current.remember(plan);
            return { snapshot: plan.snapshot, warnings: plan.warnings };
          },
          validationError: () => '',
          submit: async document => batchTask(await delivery.current.submit(target, document, operation.signal), document.name),
          status: async task => batchTask(await delivery.current.status(target, task.id, operation.signal), task.name),
        });
        return;
      }
      const discovered = await window.toolkit.discover();
      if (operation.signal.aborted) throw new Error('队列已停止。');
      if (!discovered.ok) throw new Error(discovered.error);
      if (!discovered.value.length) throw new Error('请在 Toolkit 打开目标游戏工程，并在项目设置填写 PlaceId。');
      if (resume && !discovered.value.some(target => target.id === targetId)) throw new Error('原目标工程连接已失效，请重新连接原工程后继续。');
      if (!resume && discovered.value.length !== 1) throw new Error('Toolkit 连接了多个游戏工程，请在 Toolkit 仅保留本次导出的工程连接。');
      const target = resume ? targetId : discovered.value[0].id;
      setTargetId(target);
      await runSequentialExport(batch, {
        signal: operation.signal,
        load: async path => {
          const result = await window.documents.previewAsset(path, 'project');
          if (!result.ok) throw new Error(result.error);
          return createBatchExportSnapshot(result.value.document, editor.inspectImages());
        },
        validationError: document => {
          const missing = findUnconfiguredRobloxImages(document, editor.inspectImages());
          return missing.length ? `有 ${missing.length} 张图片未配置 Roblox ID，请先用单界面导出处理。` : '';
        },
        submit: async document => {
          const result = await window.toolkit.submit(target, document);
          if (!result.ok) throw new Error(result.error);
          return result.value;
        },
        status: async task => {
          const result = await window.toolkit.task(target, task.id, 'status');
          if (!result.ok) throw new Error(result.error);
          return result.value;
        },
        onUpdate: updateItem,
      });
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
      if (mounted.current) { setActive(false); setStopping(false); }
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
      onClick={openSelection}>导出</button>}
    {open && createPortal(<dialog ref={panel} className="export-window" aria-label="选择导出界面" onCancel={() => setOpen(false)}>
      <section className="batch-export-panel" role="region" aria-label="多选导出项目UI">
      <header className="batch-export-header">
        <div>
          <strong>导出 UI · {eggy ? '蛋仔 SE' : mini ? 'MiniStudio' : 'Roblox'}</strong>
          <span>{onlyCurrent && !active && !pending ? '导出当前编辑内容' : '按顺序导出所选项目 UI 的已保存版本'}</span>
        </div>
        <button type="button" className="batch-export-refresh" title="刷新项目UI列表" aria-label="刷新项目UI列表"
          disabled={active || loading} onClick={() => { setRevision(value => value + 1); }}>
          <RefreshCw size={14} aria-hidden="true" />
        </button>
        <button className="batch-export-refresh" aria-label="关闭导出窗口" onClick={() => setOpen(false)}><X size={14} /></button>
      </header>
      <ExportConsole history={history} pages={<>
        <input type="search" placeholder="搜索界面…" aria-label="搜索界面" value={search} onChange={event => setSearch(event.target.value)} />
        <div className="batch-export-selection">
          {eggy && <button disabled={loading || busy} onClick={() => void scanLegacy()}>{scanning ? '检查中…' : '检查旧图片'}</button>}
          <span>{loading ? '正在读取项目UI…' : `${assets.length} 个项目UI`}</span>
          <button type="button" disabled={active || loading || assets.length === 0} onClick={toggleAll}>{allSelected ? '清空' : draft ? '全选已保存' : '全选'}</button>
        </div>
        <div className="batch-export-list" role="list" aria-label="项目UI列表">
          {eggy && legacy && <div className="property-note" role="status">
            {legacy.length ? '旧 Stud、官方图、仅线上地址及读取问题' : '未发现旧图片或读取问题'}
            {legacy.map((label, i) => <p key={i}>{label}</p>)}
          </div>}
          {visible.map(asset => {
            const item = queue.find(entry => entry.path === asset.path);
            const location = documentLocation(editor.projectPath, asset.path);
            const isCurrent = current === asset.path;
            const checked = active ? queue.some(entry => entry.path === asset.path) : selected.has(asset.path);
            return <div key={asset.path} className={`batch-export-item${checked ? ' selected' : ''}${item ? ` ${item.status}` : ''}`}>
              <label><input type="checkbox" aria-label={asset.name} checked={checked} disabled={busy} onChange={() => toggle(asset.path)} />
              <span className="batch-export-check"><Check size={12} aria-hidden="true" /></span></label>
              <button className="batch-export-copy" aria-pressed={history.path === asset.path} onClick={() => item ? history.selectPage(history.path === asset.path ? '' : asset.path) : !busy && toggle(asset.path)}>
                <strong title={asset.name}>{asset.name}</strong>
                <small title={asset.path}>{isCurrent && '当前 · '}{asset === draft ? '仅单独导出' : location?.relativePath ?? asset.name}</small>
                {(mini || eggy) && item?.message && <small className="batch-export-message" title={item.message}>{item.message}</small>}
                {!!item?.warnings?.length && <small className="batch-export-warning" title={item.warnings.join('\n')}>警告（{item.warnings.length}）{item.warnings.join('、')}</small>}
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
      </>}>
      {!queue.length && <p>{onlyCurrent ? '已选择当前界面，开始后进入平台导出流程。' : '批量导出读取已保存版本，不包含未保存修改。'}</p>}
      {eggy && <small>导出会覆盖关联画布和生成脚本，并上传缺少地址的皮肤成图。没有记录时自动覆盖唯一同名画布，多个同名时需选择。重建会更换画布和节点 ID。{original.current && retirementMessage(original.current)}</small>}
      {eggy && summary?.phase === 'waitingSave' && original.current?.saveVerification === 'reopen'
        && <small>保存并重开 SE 后，在“导出到蛋仔”中核验重开地图。</small>}
      {eggy && targetId && <small>{targetId}</small>}
      {error && <div className="batch-export-error" role="alert">{error}</div>}
      {eggy && summary?.plan && <details><summary>整批图片统计与保护原因</summary>
        <small>{Object.keys(summary.results ?? {}).map(id => canvasReplacement(summary, id)).filter(Boolean).join(' ')}</small>
        <small>{taskMessage(summary)}</small>
        <RepairDetails task={summary} plan={summary.plan} documents={queue.flatMap(item => item.document ?? [])} />
        {Object.entries(summary.plan.protected).map(([id, reason]) => <p key={id}>{id} · {reason}</p>)}
      </details>}
      {!active && pending && <div className="batch-export-recovery" role="status">
        <span>{pending.message}</span>
        {mini ? <small>已完成的界面将保留。</small> : pending.task ? <small>目标：{targetId} · 任务：{pending.task.id}</small>
          : <small>重试当前项会使用原快照恢复任务；确认当前项结束后才会继续。</small>}
      </div>}
      </ExportConsole>
      {queue.length > 0 && <div className="batch-export-progress">
        <div><span>{active ? `正在导出 ${Math.min(completed + 1, queue.length)} / ${queue.length}` : `${pending ? '队列已暂停' : queue.some(item => item.status === 'skipped') ? '队列已停止' : '本轮完成'} · ${succeeded} 成功${failed ? ` · ${failed} 失败` : ''}`}</span>
          <strong>{queue.find(item => ['loading', 'submitting', 'waiting'].includes(item.status))?.message ?? (active ? '准备下一项…' : '')}</strong></div>
        <span className="batch-export-bar" role="progressbar" aria-valuemin={0} aria-valuemax={queue.length} aria-valuenow={completed}>
          <i style={{ width: `${queue.length ? completed / queue.length * 100 : 0}%` }} />
        </span>
      </div>}
      <footer className="batch-export-footer">
        <span>已选 {chosen.length} 个{eggy && !!queue.length && !active && ` · ${queue.filter(item => item.status === 'skipped').length} 跳过`}</span>
        <div className="batch-export-actions">
          {(mini || eggy) && !active && !pending && !!failed && <button type="button" disabled={busy} onClick={() => void start(true, true)}>重试失败项</button>}
          {eggy && !active && !pending && queue.some(item => item.status === 'skipped') && <button type="button" disabled={busy} onClick={() => void start(true)}>继续队列</button>}
          {active ? <button type="button" disabled={stopping} onClick={stop}>{stopping ? '正在停止…' : '停止队列'}</button>
            : pending ? <>
              {eggy && summary?.canRestore && summary.taskId === pending.task?.id &&
                <button disabled={busy} onClick={() => void start(true, false, true)}>用备份修复</button>}
              {!eggy && pending.task && <button type="button" disabled={busy} onClick={() => void cancelTask()}>取消当前任务</button>}
              <button type="button" className="batch-export-start" disabled={busy} onClick={() => void start(true)}>{eggy && original.current?.overwrite && pending.task
                ? canResumeEggy(summary) ? '重新核验并继续' : '继续查询' : mini || pending.task ? '继续队列' : '重试当前项'}</button>
            </> : <button type="button" className="batch-export-start" disabled={busy || loading || chosen.length === 0} onClick={() => {
              if (!onlyCurrent) return void start();
              setOpen(false);
              onCurrent();
            }}>
              {`开始导出${chosen.length ? `（${chosen.length}）` : ''}`}
            </button>}
        </div>
      </footer>
    </section></dialog>, document.body)}
  </>;
}
