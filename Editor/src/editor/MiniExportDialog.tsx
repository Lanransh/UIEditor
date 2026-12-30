import { useEffect, useRef } from 'react';
import type { DocumentEditor } from './useDocumentEditor';
import { CurrentExport } from './ExportConsole';

export function MiniExportDialog({ editor, onClose }: { editor: DocumentEditor; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialog.current?.showModal(); }, []);
  const { busy, error, miniExport } = editor;
  return <dialog ref={dialog} className="new-interface-dialog export-window" aria-label="导出到 MiniStudio"
    onCancel={event => busy ? event.preventDefault() : onClose()}>
    <h2>导出到 MiniStudio</h2>
    <CurrentExport name={editor.document.name} stage={busy ? '准备资源与写入界面' : '导出结果'}
      level={busy ? '信息' : error ? '错误' : '成功'} warnings={!busy && !error ? miniExport?.warnings : undefined}
      message={busy ? '正在处理当前界面和贴图…' : error || miniExport?.path || ''}>
      <p>{editor.projectName}</p>
    </CurrentExport>
    <div className="new-interface-actions"><button disabled={busy} onClick={onClose}>关闭</button></div>
  </dialog>;
}
