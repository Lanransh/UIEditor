import { useEffect, useRef, useState } from 'react';
import { legacyImages, type EggyTarget, type EggyTask, type EggyRequest, type ImageGroup } from '../shared/eggyExport';
import { bindGroup, connectEggy, deliveryPlan, imageRequest, planBatch, retirementMessage, sendEggy, taskMessage, verifyReopened } from './eggyDelivery';
import type { DocumentEditor } from './useDocumentEditor';
import { UploadModal } from './ImageUploadDialog';
import { MissingImages } from './RobloxImportDialog';
import { ExportReport, ExportDetails, RepairDetails } from './EggyExportReport';

type Props = { editor: DocumentEditor; onClose(): void };
type Delivery = { request: EggyRequest; task: EggyTask };
// Remember unfinished work while the project is open, including a closed wait dialog.
const pending = new Map<string, Delivery>();

function useDelivery(editor: DocumentEditor, key: string, initial?: EggyTarget) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [target, setTarget] = useState(initial);
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<Delivery | undefined>(() => pending.get(key));
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const alive = useRef(false);
  const task = operation?.task;
  async function run(fn: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try { await fn(); } catch (cause) { setError(String(cause)); }
    finally { lock.current = false; setBusy(false); }
  }
  function refresh() {
    return run(async () => {
      setTarget(undefined);
      const request = operation?.request;
      setTarget(await connectEggy(editor.projectPath, request?.target ?? initial,
        !!request && ['apply', 'resume', 'restore'].includes(request.action)));
    });
  }
  useEffect(() => {
    alive.current = true;
    dialog.current?.showModal();
    if (!initial || operation) void refresh();
    return () => { alive.current = false; };
  }, []);
  function record(delivery?: Delivery) {
    if (!delivery || delivery.task.state === 'failed' || (delivery.request.action !== 'image' && delivery.task.state === 'success')) pending.delete(key);
    else pending.set(key, delivery);
    setOperation(delivery);
  }
  async function deliver(request: EggyRequest, previous?: EggyTask) {
    const action = request.action === 'apply' || request.action === 'resume' || request.action === 'restore'
      ? previous?.phase && previous.state === 'unknown' ? 'resume' : 'progress'
      : previous?.state === 'saveFailed' ? 'retry-save' : 'task';
    const result = previous?.state === 'success' ? previous : await sendEggy(previous
      ? { action, taskId: request.taskId, target: request.target } : request);
    record({ request, task: result });
    return result;
  }
  const label = target ? editor.projectName + ' · ' + target.mapName + ' · 地图 ID ' + target.mapId : '正在准备连接…';
  return { dialog, alive, target, setTarget, task, operation, busy, error, run, deliver, record, refresh,
    info: <>{target && <p>{label}</p>}{!target && !error && <p>{label}</p>}
      {error && <p role="alert">{error}</p>}
      {task && <div role="status" className="import-result" style={{ overflowWrap: 'anywhere' }}>{taskMessage(task)}</div>}</>,
    reconnect: (!target || error || task?.state === 'failed') && <button type="button" disabled={busy} onClick={refresh}>刷新连接</button> };
}

export function EggyUploadDialog({ editor, groups, initial, onClose }: Props & { groups: ImageGroup[]; initial?: EggyTarget }) {
  const [queue] = useState(groups);
  const [index, setIndex] = useState(0);
  const group = queue[index];
  return <UploadStep key={index} editor={editor} initial={initial} group={group} index={index} total={queue.length}
    onClose={onClose} next={() => index + 1 < queue.length ? setIndex(index + 1) : onClose()} />;
}

function UploadStep({ editor, group, initial, index, total, next, onClose }: Props & {
  group: ImageGroup; initial?: EggyTarget; index: number; total: number; next(): void;
}) {
  const d = useDelivery(editor, editor.projectPath + ':image:' + group.sha256, initial);
  const { task, target, busy } = d;
  const automatic = useRef(!!initial);
  const waiting = task?.state === 'running';
  const saved = task?.state === 'success';
  function submit() {
    return d.run(async () => {
      if (!target) return;
      const resume = d.operation && task?.state !== 'failed' ? d.operation : undefined;
      const request = resume?.request ?? imageRequest(target, group);
      if (request.action !== 'image') throw new Error('图片任务无效。');
      const result = await d.deliver(request, resume?.task);
      if (result.state !== 'success' || !d.alive.current) return;
      if (!result.receipt || result.receipt.sha256 !== group.sha256) throw new Error('上传回执与原图版本不一致，请核对。');
      await connectEggy(editor.projectPath, request.target);
      await bindGroup(editor, group, result.receipt.uri, request.id);
      d.record();
      next();
    });
  }
  useEffect(() => {
    if (!target || busy || d.error) return;
    if (automatic.current && !task) { automatic.current = false; void submit(); return; }
    if (waiting) {
      const timer = setTimeout(submit, 1200);
      return () => clearTimeout(timer);
    }
  }, [target, task, busy, d.error]);
  return <UploadModal dialog={d.dialog} platform="蛋仔" busy={busy} onClose={onClose}>
    <img width={64} height={64} style={{ objectFit: 'contain' }} src={group.preview} alt={group.name} />
    <p>{group.name} · 第 {index + 1} / {total} 张</p>
    {d.info}
    {task?.receipt && <input aria-label="上传地址" readOnly value={task.receipt.uri} onFocus={event => event.target.select()} />}
    <p>关闭不会撤销已发起的上传。内嵌图片地址需保存界面后才能保留。</p>
    <div className="new-interface-actions">{d.reconnect}
      <button type="button" disabled={busy || !target || waiting} onClick={submit}>{saved || task?.state === 'saveFailed' ? '重试保存地址'
        : task?.state === 'unknown' ? '继续查询' : waiting ? '正在上传…' : task ? '重试上传' : '上传图片'}</button>
      <button type="button" disabled={busy} onClick={onClose}>关闭</button>
    </div>
  </UploadModal>;
}

export function EggyExportDialog({ editor, onClose }: Props) {
  const d = useDelivery(editor, editor.projectPath + ':export:' + editor.document.id);
  const { target, task, busy } = d;
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof deliveryPlan>>>();
  const legacy = legacyImages(editor.document);
  const [problem, setProblem] = useState('');
  const [uploads, setUploads] = useState<ImageGroup[]>();
  const [preview, setPreview] = useState<EggyTask>();
  const [recovered, setRecovered] = useState(false);
  const [verification, setVerification] = useState<string>();
  const waiting = task?.state === 'running' || task?.state === 'unknown';
  useEffect(() => {
    if (uploads || task) return;
    let active = true;
    setPlan(undefined); setProblem('');
    void deliveryPlan(editor.document, editor.imageAssets, editor.projectId, target).then(result => {
      if (active) setPlan(result);
    }).catch(error => { if (active) setProblem(String(error)); });
    return () => { active = false; };
  }, [editor.document, editor.imageAssets, uploads, task, target]);
  function submit() {
    return d.run(async () => {
      if (!target) return;
      setRecovered(false);
      setVerification(undefined);
      if (d.operation && !(target.overwrite && task?.state === 'failed')) {
        const original = d.operation.request;
        if (task?.state === 'failed') await d.deliver({ ...original, taskId: crypto.randomUUID() });
        else {
          const result = await d.deliver({ ...original, target }, task);
          if (original.action === 'resume' && !preview?.autoResume && result.state === 'success') {
            d.record();
            setPreview(undefined);
            setRecovered(true);
          }
        }
        return;
      }
      setPreview(undefined);
      if (task?.state === 'failed') d.record();
      const images = await editor.refreshImages();
      const { state: design, revision } = editor.history.inspect();
      const fresh = await deliveryPlan(design, images, editor.projectId, target);
      if (target.overwrite) {
        const next = await planBatch(target, [fresh]);
        setPreview(next.preview);
        if (next.request.action === 'resume' && !next.preview.autoResume) {
          d.record({ request: next.request, task: { ...next.preview, taskId: next.request.taskId, state: 'unknown', phase: 'paused' } });
          return;
        }
        if (!d.alive.current || revision !== editor.history.inspect().revision)
          throw Error('设计已变化，请重新预检。');
        await d.deliver(next.request);
        return;
      }
      if (fresh.missing.length) { setPlan(fresh); return; }
      for (const group of fresh.reused) await bindGroup(editor, group, fresh.known.get(group.sha256)!);
      await d.deliver({ target, taskId: crypto.randomUUID(), action: 'export', document: fresh.snapshot, attributes: fresh.attributes });
    });
  }
  useEffect(() => {
    if (task?.state !== 'running' || !target || busy || d.error) return;
    const timer = setTimeout(submit, 1200);
    return () => clearTimeout(timer);
  }, [task, target, busy, d.error]);
  const missing = !task && plan?.missing.length ? plan.missing.flatMap(g => {
    if (!target?.overwrite) return [g];
    const uses = g.uses.filter(u => u.field !== undefined);
    return uses.length ? [{ ...g, uses }] : [];
  }) : [];
  const details = task?.plan ?? preview?.plan;
  const dialogBody = useRef<HTMLDivElement>(null);
  useEffect(() => { dialogBody.current?.scrollTo(0, 0); }, [task?.state, d.error, verification]);
  return <dialog ref={d.dialog} className="new-interface-dialog roblox-import-dialog eggy-export" aria-label="导出到蛋仔"
    onCancel={event => { event.preventDefault(); if (!busy && !uploads) onClose(); }}>
    <h2>导出到蛋仔 · {editor.document.name}</h2>
    <div className="eggy-body" ref={dialogBody}>
      {target && <div className="eggy-map">{editor.projectName} · {target.mapName}</div>}
      {d.error && <p role="alert">{d.error}</p>}
      {problem && <p role="alert">{problem}</p>}
      {verification && <p role="status">{verification}</p>}
      {recovered && <p role="status">原任务已恢复，当前界面尚未导出。请重新点击“导出 UI 和脚本”。</p>}
      <ExportReport task={task} plan={details} preview={preview} busy={busy} connected={!!target} />
      <RepairDetails task={task ?? preview} plan={details} documents={[editor.document]} />
      {target && !task && <section>
        <strong>导出准备</strong>
        {target.overwrite && <p>请在 SE 打开普通 UI 画布。将自动预检并上传皮肤成图。</p>}
        <p>将提交画布与交互脚本。重复导出时由 Kit 核对画布和属性归属。内嵌图片上传后请另行保存界面。</p>
      </section>}
      {target && !waiting && <section>
        <strong>{target.saveVerification === 'reopen' ? '保存核验' : '图片回收'}</strong>
        <p>{retirementMessage(target)}</p>
        {target.saveVerification === 'reopen' && <div className="eggy-verify">
          <span>在 SE 保存地图并退出原进程，重新打开地图后再核验。</span>
          <button className="secondary" disabled={busy} onClick={() => d.run(async () => {
            setVerification(undefined);
            const verified = await verifyReopened(target);
            setVerification(verified.message);
            if (task?.phase === 'waitingSave') { d.record(); setPreview(undefined); }
            d.setTarget(verified.target);
          })}>核验重开地图</button>
          {target.overwrite && <button className="secondary" disabled={busy} onClick={() => d.run(async () => {
            if (!window.confirm(`清除地图「${target.mapName}」中「${editor.document.name}」的导出记录？\n下次导出将重新检查资源，已有同名画布需确认接管。\n保留本地设计、蛋仔画布、脚本和图片。`)) return;
            setVerification(undefined);
            const result = await sendEggy({ action: 'clear-record', target, taskId: crypto.randomUUID(), documentId: editor.document.id });
            if (result.state !== 'success' || result.phase !== 'cleared')
              throw Error(result.message || '清除失败，请检查 Kit 版本和地图连接。');
            d.record();
            setPreview(undefined);
            setRecovered(false);
            setVerification(result.message || '已清除当前界面导出记录。');
          })}>清除当前界面导出记录</button>}
        </div>}
      </section>}
      {!!legacy.length && <details><summary>旧 Stud、官方图和仅有线上地址的图片（{legacy.length}）</summary>
        {legacy.map((label, i) => <p key={i}>{label}</p>)}</details>}
      {!task && plan?.warnings.map((warning, i) => <p role="alert" key={i}>{warning}</p>)}
      <ExportDetails task={task} plan={details} mapId={target?.mapId} document={editor.document} />
      {missing.length ? <MissingImages busy={busy} offline={!target} onClose={onClose}
        images={missing.map((group, i) => ({ key: String(i), dataUrl: group.preview, name: group.name,
          nodePaths: group.uses.map(use => use.path), blocked: group.blocked }))}
        onUpload={i => setUploads([missing[i]])} onAll={() => setUploads(missing)}>{d.reconnect}</MissingImages> : null}
    </div>
    {!missing.length &&
      <div className="new-interface-actions">{d.reconnect}
        {task?.canRestore && target && <button disabled={busy} onClick={() => d.run(async () => {
          await d.deliver({ action: 'restore', taskId: task.taskId, target });
        })}>用备份重传旧图并修复</button>}
        {task && task.state !== 'success' && <button disabled={busy || !target || task.state === 'running'} onClick={submit}>{task.state === 'unknown' && task.phase ? '重新核验并继续' : waiting ? '继续查询' : target?.overwrite ? '重新检查' : '重新投递 UI'}</button>}
        <button disabled={busy} onClick={onClose}>{waiting ? '取消等待' : '关闭'}</button>
        {!task && <button className="import-primary" disabled={busy || !target || !plan} onClick={submit}>导出 UI 和脚本</button>}
      </div>
    }
    {uploads && <EggyUploadDialog editor={editor} groups={uploads} initial={target} onClose={() => setUploads(undefined)} />}
  </dialog>;
}
