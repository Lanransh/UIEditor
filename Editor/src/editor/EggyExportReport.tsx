import { useState } from 'react';
import type { EggyPlan, EggyTask } from '../shared/eggyExport';
import { findNode, type UIDocument } from '../shared/uiDocument';
import { canvasReplacement, repairSummary, taskMessage, taskNotice } from './eggyDelivery';
import './eggyExport.css';

type Report = { task?: EggyTask; plan?: EggyPlan };
const stages: Record<string, string> = {
  inspect: '检查画布', locate: '定位画布', create: '创建画布', build: '创建节点',
  finish: '整理画布', attributes: '写入属性', commit: '提交画布', confirm: '确认写入',
};
const kinds: Record<string, string> = { add: '新增', replace: '替换', same: '未变化', unbind: '解绑' };
const imageStates = { unknown: '待核对上传回执', pending: '已取得 ID，等待核验', verified: '图片已核验', rejected: '上传被拒绝' };

export const countedStep = /(?:^| · )(上传图片|创建节点|清理工作区未引用图片) (\d+)\/(\d+)/;
export function eggyStepLabel(step: string, fallback: string) {
  return step.match(countedStep)?.[1] ?? stages[step.split(' · ').at(-1) ?? '']
    ?? (step.startsWith('delete:') ? '回收旧图' : fallback);
}

// Kit reports counts for the current step only. Other steps have no known duration.
function Progress({ step = '', fallback }: { step?: string; fallback: string }) {
  const match = step.match(countedStep);
  const label = eggyStepLabel(step, fallback);
  const total = Number(match?.[3]);
  const done = Number(match?.[2]);
  const counted = total > 0 && done <= total;
  return <section className="eggy-running" role="status">
    <strong>{label}</strong>
    {counted && <b>{done} / {total}</b>}
    <progress aria-label={label} max={counted ? total : 1} value={counted ? done : undefined} />
    {step && <p>{step}</p>}
  </section>;
}

const timing = / · 本次执行 \d+ ms · 恢复 \d+ 次 · 累计画布调用 \d+ 次 · 最长创建批次 \d+ ms/;

export function eggyDisplayMessage(message: string) {
  return message.replace(timing, '').replace(/ \[string "MCP_EVAL"\]:\d+: /g, ' ');
}

export function RepairDetails({ task, plan, documents }: Report & { documents: UIDocument[] }) {
  const summary = repairSummary(plan);
  if (!plan) return null;
  const hashes = new Set(Object.keys(plan.repairs ?? {}));
  for (const [hash, status] of Object.entries(task?.imageSteps ?? {})) {
    if (status !== 'verified') hashes.add(hash);
  }
  if (!hashes.size) return null;
  const pages = new Map(documents.map(doc => [doc.id, doc]));
  return <section className="eggy-warning eggy-repairs">
    {summary && <strong>{summary.message}</strong>}
    {task?.phase === 'paused' && <p>重新核验通过后，将继续原任务的剩余写入。</p>}
    <details>
      <summary>查看详情 · {hashes.size} 张图片</summary>
      {task && <p>任务 ID {task.resumeId ?? task.taskId} · {task.step ?? task.phase ?? '预检'}</p>}
      {task?.state === 'unknown' && <p>{task.message}</p>}
      {[...hashes].map(hash => {
        const repair = plan.repairs?.[hash];
        const status = task?.imageSteps?.[hash];
        const rows = plan.changes.filter(row => row.sha256 === hash);
        const uri = task?.uris?.[hash];
        return <details key={hash}>
          <summary>{repair ? '旧 ID ' + repair.missingIds.join('、') : hash.slice(0, 12)} · {rows.length} 处绑定
            {status && ' · ' + imageStates[status]}</summary>
          {uri && <p>回执 URI {uri}</p>}
          {rows.map(row => {
            const doc = pages.get(row.documentId);
            const node = doc && findNode(doc.root, row.nodeId);
            return <p key={JSON.stringify([row.documentId, row.nodeId, row.key])}>
              {doc?.name ?? row.documentId} / {node?.name} ({row.nodeId}) / {row.key}
            </p>;
          })}
        </details>;
      })}
    </details>
  </section>;
}

export function ExportReport({ task, plan, preview, busy, connected, preparing }: Report & {
  preview?: EggyTask; busy: boolean; connected: boolean; preparing?: string;
}) {
  const stats = plan?.stats;
  const warnings = Object.entries(task?.warnings ?? preview?.warnings ?? {}).map(([id, message]) => message.startsWith(id) ? message : id + ' · ' + message);
  const pending = Object.values(task?.imageSteps ?? {}).filter(status => status === 'pending').length;
  const message = task && (taskNotice(task) ?? task.message?.replace(timing, ''));
  const success = task?.state === 'success';
  const running = task?.state === 'running';
  const metrics = stats && [
    ['收集', stats.collected], ['去重后', stats.unique], ['复用', stats.reused],
    ['新增', stats.added], ['替换', stats.replaced], ['可回收', stats.recyclable],
  ];
  return <>
    {running || busy || preparing ? <Progress step={running ? task.step : undefined}
      fallback={preparing || (!connected ? '连接编辑器' : running ? '正在写入界面' : !task ? '正在处理请求' : '等待编辑器响应')} />
      : success ? <section className="eggy-success" role="status">
        <strong>{message || (task.phase === 'saved' ? '已核验保存' : '界面已写入，等待保存地图')}</strong>
        <progress aria-label="界面写入" value={1} max={1} />
        {task.phase !== 'saved' && <p>请在蛋仔世界编辑器保存地图。</p>}
      </section> : task && <section role="alert">
        <strong>{task.state === 'unknown' ? '待确认导出结果' : task.phase === 'cancelled' ? '上传已终止' : '导出失败'}</strong>
        <p>{message || '请检查连接后继续处理原任务。'}</p>
        {task.receiptFiles?.map(file => <p key={file} style={{ overflowWrap: 'anywhere' }}>{file}</p>)}
      </section>}
    {task?.cancellable ? <p>终止后不再上传新图片，已提交的图片将等待回执并归类。关闭窗口不会立即终止上传。</p>
      : (running || task?.state === 'unknown') && <p>关闭窗口不会撤销已开始的写入。</p>}
    {warnings.length > 0 && <section className="eggy-warning">
      <strong>注意事项（{warnings.length}）</strong>
      {warnings.map((warning, index) => <p key={index}>{eggyDisplayMessage(warning)}</p>)}
    </section>}
    {metrics && <section>
      <strong>图片处理计划</strong>
      {plan?.workspacePages && <p>资源扫描 {plan.workspacePages} 页，写入节点 {plan.scenePages} 页</p>}
      {plan?.folders && <details>
        <summary>图片归类与保留原因</summary>
        {[...new Set(Object.values(plan.folders))].map(folder => <p key={folder}>{folder} · 计划 {Object.values(plan.folders!).filter(f => f === folder).length} 张，已记录归类 {Object.values(task?.placed ?? {}).filter(f => f === folder).length} 张</p>)}
        {!!plan.recycle?.length && <p>待清理 ID（计划） {plan.recycle.join('、')}</p>}
        {!!task?.deleted?.length && <p>确认已删除 ID {task.deleted.join('、')}</p>}
        {Object.entries(plan.protected).map(([id, reason]) => <p key={id}>{id} · {reason}</p>)}
      </details>}
      <dl>{metrics.map(([label, count]) => <div key={label}><dt>{label}</dt><dd>{count}</dd></div>)}</dl>
      {task && (task.uploaded !== undefined || task.deleted || pending > 0 || (success && task.results)) && <div className="eggy-receipts">
        {task.uploaded !== undefined && <span>已获上传回执 {task.uploaded}</span>}
        {pending > 0 && <span>新图待核验 {pending}</span>}
        {success && task.results && <span>已读回绑定 {stats.collected}</span>}
        {Object.entries(task.results ?? {}).map(([id, row]) => row.replacedCanvasId &&
          <span key={id}>{canvasReplacement(task, id)}</span>)}
        {task.deleted && <span>已确认回收 {task.deleted.length}</span>}
      </div>}
    </section>}
  </>;
}

export function ExportDetails({ task, plan, document, mapId }: Report & { document: UIDocument; mapId?: string }) {
  const [expanded, setExpanded] = useState(false);
  const [showLog, setShowLog] = useState(false);
  const [copy, setCopy] = useState('');
  const technical = [mapId && '地图 ID ' + mapId, task && !task.phase && '任务 ID ' + task.taskId,
    task && taskMessage(task)].filter(Boolean).join('\n');
  const times = task?.message?.match(timing)?.[0].slice(3).split(' · ');
  return <div className="eggy-details">
    {plan && <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>图片差异与保留原因（{plan.changes.length}）</summary>
      {expanded && <>
        {Object.values(plan.blocked).map((reason, i) => <p key={i}>{reason}</p>)}
        <table>
          <thead><tr><th>节点</th><th>图片类型</th><th>变更</th></tr></thead>
          <tbody>{plan.changes.map((row, i) => {
            const node = row.documentId === document.id && findNode(document.root, row.nodeId);
            const reason = plan.protected[row.old.slice(9)];
            return <tr key={i}>
              <td title={row.nodeId}>{node ? node.name : row.nodeId}
                {row.old && <small>{row.old}</small>}{reason && <small>{reason}</small>}</td>
              <td>{row.key}</td><td>{kinds[row.kind] ?? row.kind ?? '—'}</td>
            </tr>;
          })}</tbody>
        </table>
      </>}
    </details>}
    {times && <details><summary>执行详情（{times[0]}）</summary>
      {times.slice(1).map(item => <p key={item}>{item}</p>)}
    </details>}
    {technical && <details onToggle={event => setShowLog(event.currentTarget.open)}><summary>技术信息</summary>
      {showLog && <pre>{technical}</pre>}
      <button className="secondary" onClick={async () => {
        try { await navigator.clipboard.writeText(technical); setCopy('已复制'); }
        catch { setCopy('请手动复制'); }
      }}>复制技术信息</button> {copy}
    </details>}
  </div>;
}
