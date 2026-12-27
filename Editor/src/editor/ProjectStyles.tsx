import { useEffect, useMemo, useState } from 'react';
import { findNode, type UINode } from '../shared/uiDocument';
import { resolveImageAssets } from '../shared/imageAssets';
import { DocumentPreview } from './Canvas';
import { cloneNode, insertNode } from './commands';
import { listStyles, saveStyle, type ProjectStyle } from './styleLibrary';
import type { DocumentEditor } from './useDocumentEditor';

function Thumbnail({ editor: { strategy, imageAssets, skinLibrary }, node }: { editor: DocumentEditor; node: UINode }) {
  const doc = useMemo(() => {
    const value = strategy.createDocument();
    value.root.children = [{ ...node, properties: { ...node.properties, Visible: true } }];
    return resolveImageAssets(value, imageAssets);
  }, [strategy, node, imageAssets]);
  const { width, height } = doc.canvas;
  const rect = strategy.layout(doc.root, width, height).get(node.id)!;
  const zoom = Math.min(110 / Math.max(1, rect.width), 62 / Math.max(1, rect.height), 2);
  return <span className="ui-asset-preview ui-document-thumbnail" aria-hidden="true">
    <span className="ui-thumbnail-artboard" style={{ width, height, left: '50%', top: '50%', background: 'transparent',
      transform: `scale(${zoom}) translate(${-rect.x - rect.width / 2}px, ${-rect.y - rect.height / 2}px)` }}>
      <DocumentPreview skins={skinLibrary?.savedEntries ?? skinLibrary?.entries ?? null} document={doc} strategy={strategy} imageAssets={imageAssets} />
    </span>
  </span>;
}

export function ProjectStyles({ editor }: { editor: DocumentEditor }) {
  const { projectId, strategy, selected, busy, hasDocument } = editor;
  const source = hasDocument && selected.id !== editor.document.root.id ? findNode(editor.document.root, selected.id) : undefined;
  const [items, setItems] = useState<ProjectStyle[]>([]);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => { setName(source?.name ?? ''); }, [source?.id, source?.name]);
  useEffect(() => {
    let active = true;
    const reload = () => refresh(n => n + 1);
    window.addEventListener('uie:styles-changed', reload);
    void listStyles(projectId).then(data => { if (active) { setItems(data); setError(''); } })
      .catch(reason => { if (active) setError(String(reason)); });
    return () => { active = false; window.removeEventListener('uie:styles-changed', reload); };
  }, [projectId, revision]);
  async function change(remove?: ProjectStyle) {
    if (!source && !remove) return;
    const previous = items.find(item => item.name === name.trim());
    if (remove ? !window.confirm('从项目样式移除「' + remove.name + '」？已插入的控件会保留。')
      : previous && !window.confirm('用所选控件更新「' + previous.name + '」？已插入的控件不会替换。')) return;
    setPending(true); setError('');
    try {
      if (remove) setItems(await window.automation.invoke('styles:remove', { projectId, name: remove.name, previous: remove.node }));
      else await saveStyle(projectId, editor.document, name, source!, previous?.node);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setPending(false); }
  }
  function insert(item: ProjectStyle) {
    const copy = cloneNode(item.node);
    const parent = strategy.canParent(selected, copy) ? selected : editor.document.root;
    editor.execute('插入项目样式', doc => insertNode(doc, parent.id, copy, strategy));
    editor.select(copy.id);
  }
  return <div className="document-assets project-styles">
    <form className="document-asset-toolbar" onSubmit={event => { event.preventDefault(); void change(); }}>
      <input aria-label="样式名称" placeholder="选择控件后命名" value={name} maxLength={80} onChange={event => setName(event.target.value)} />
      <button disabled={busy || pending || !source || !name.trim()}>{items.some(i => i.name === name.trim()) ? '更新同名样式' : '保存选中控件'}</button>
      <button type="button" onClick={() => refresh(n => n + 1)}>刷新</button>
      <span>{hasDocument ? '点击样式插入副本，优先放入当前选中的容器。' : '打开界面后可插入样式。'}</span>
    </form>
    {error && <p role="alert" className="asset-error">{error}</p>}
    {!items.length && !error && <p>选中关闭按钮等常用控件，保存为项目样式。AI 制作新界面时会优先查找这里。</p>}
    <div className="asset-grid">{items.map(item => <div key={item.name}>
      <button className="ui-asset" aria-label={'插入样式 ' + item.name} title={item.name} disabled={busy || pending || !hasDocument} onClick={() => insert(item)}>
        <Thumbnail editor={editor} node={item.node} /><span className="ui-asset-name">{item.name}</span>
      </button>
      <button className="style-remove" disabled={busy || pending} aria-label={'移除样式 ' + item.name} onClick={() => void change(item)}>移除</button>
    </div>)}</div>
  </div>;
}
