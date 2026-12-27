import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { DocumentAsset, DocumentLibrary } from '../shared/documents';
import type { DocumentEditor } from './useDocumentEditor';
import type { SkinDraft, UIDocument } from '../shared/uiDocument';
import { resolveImageAssets } from '../shared/imageAssets';
import { DocumentPreview } from './Canvas';

const libraryNames: Record<DocumentLibrary, string> = { permanent: '永久UI', project: '项目UI', templates: '模板参考' };

const DocumentThumbnail = memo(function DocumentThumbnail({ asset, currentDocument, imageAssets, strategy, library, skins }: {
  asset: { name: string; path: string | null };
  currentDocument: UIDocument | null;
  skins?: SkinDraft[];
  library: DocumentLibrary;
} & Pick<DocumentEditor, 'imageAssets' | 'strategy'>) {
  const [saved, setSaved] = useState<UIDocument | null>(currentDocument);
  const [error, setError] = useState('');
  useEffect(() => {
    if (currentDocument) {
      setSaved(currentDocument);
      return;
    }
    if (!asset.path) return;
    let cancelled = false;
    // Keep the previous frame until the saved document is available.
    void window.documents.previewAsset(asset.path, library).then(result => {
      if (cancelled) return;
      if (result.ok) { setSaved(result.value.document); setError(''); }
      else { setSaved(null); setError(result.error); }
    }).catch(() => { if (!cancelled) { setSaved(null); setError('无法读取缩略图'); } });
    return () => { cancelled = true; };
  }, [asset, currentDocument, library]);
  const document = useMemo(() => currentDocument ?? (saved ? resolveImageAssets(saved, imageAssets) : null), [currentDocument, saved, imageAssets]);
  return <span className="ui-asset-preview ui-document-thumbnail" role="img" aria-label={`${asset.name} 缩略图`} title={error || undefined}>
    {document ? <span className="ui-thumbnail-artboard" style={document.format === 'eggy-ui' ? { width: document.canvas.width, height: document.canvas.height, transform: `scale(${Math.min(122 / document.canvas.width, 69 / document.canvas.height)})`, overflow: 'hidden' } : undefined} aria-hidden="true"><DocumentPreview skins={skins ?? null} document={document} imageAssets={imageAssets} strategy={strategy} /></span>
      : <span className="ui-thumbnail-message">{error ? '预览不可用' : '加载中…'}</span>}
  </span>;
});

export function DocumentAssets({ editor, library }: { editor: DocumentEditor; library: string }) {
  const [assets, setAssets] = useState<DocumentAsset[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [revision, refresh] = useState(0);
  const [menu, setMenu] = useState<{ path: string | null; x: number; y: number; moving?: boolean } | null>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const assetLibrary: DocumentLibrary = library === '模板参考' ? 'templates' : library === '永久UI' ? 'permanent' : 'project';
  useEffect(() => {
    let cancelled = false;
    void window.documents.listAssets(assetLibrary).then(result => {
      if (cancelled) return;
      if (result.ok) { setAssets(result.value); setError(''); }
      else setError(result.error);
    }).catch(() => { if (!cancelled) setError('无法读取界面资产，请重试。'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [revision, assetLibrary, editor.documentAssetRevision]);

  useEffect(() => { setMenu(null); }, [library, editor.busy]);
  useEffect(() => {
    if (!menu) return;
    function dismiss(event: PointerEvent) {
      if (!menuElement.current?.contains(event.target as Node)) setMenu(null);
    }
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', close);
    window.addEventListener('wheel', close, true);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('resize', close);
      window.removeEventListener('wheel', close, true);
    };
  }, [menu]);

  const entries = useMemo(() => assetLibrary === 'project' && editor.hasDocument && !editor.path
    ? [{ name: editor.document.name, path: null }, ...assets] : assets,
  [assetLibrary, editor.hasDocument, editor.path, editor.document.name, assets]);
  return <div className="document-assets" aria-label="UI 界面资产" aria-busy={loading || editor.busy}>
    {error && <div className="asset-error" role="alert">{error}<button disabled={editor.busy} onClick={() => refresh(value => value + 1)}>重试</button></div>}
    <div className="asset-grid">
      {entries.map(asset => <button key={asset.path ?? editor.document.id} className={`ui-asset${asset.path === editor.path ? ' current' : ''}`} disabled={editor.busy}
        aria-label={`UI 资产 ${asset.name}${asset.path ? '' : '（未保存）'}`} aria-current={asset.path === editor.path ? 'true' : undefined}
        title={asset.path ?? '当前界面尚未保存'} onMouseDown={event => { if (event.button === 2) event.preventDefault(); }} onContextMenu={event => {
          event.preventDefault();
          event.currentTarget.focus({ preventScroll: true });
          const bounds = event.currentTarget.getBoundingClientRect();
          setMenu({ path: asset.path, x: Math.max(8, Math.min(event.clientX || bounds.left, window.innerWidth - 150)), y: Math.max(8, Math.min(event.clientY || bounds.bottom, window.innerHeight - 150)) });
        }}>
        <DocumentThumbnail skins={asset.path === editor.path ? editor.skinLibrary?.entries : editor.skinLibrary?.savedEntries ?? editor.skinLibrary?.entries} asset={asset} currentDocument={asset.path === editor.path ? editor.document : null}
          imageAssets={editor.imageAssets} strategy={editor.strategy} library={assetLibrary} />
        <span className="ui-asset-name">{asset.name}</span>
        {!asset.path && <small>未保存</small>}
      </button>)}
    </div>
    {loading && <p role="status">正在加载界面资产…</p>}
    {!loading && !error && entries.length === 0 && <div className="assets-empty" role="status">暂无{library}</div>}
    {menu && createPortal(<div ref={menuElement} className="asset-context-menu" role="menu" aria-label={menu.moving ? '移动UI' : '界面资产操作'} style={{ left: menu.x, top: menu.y }}
      onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setMenu(null); } }}
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null); }}>
      {!menu.moving && <button role="menuitem" autoFocus disabled={editor.busy} onClick={() => {
        const path = menu.path;
        setMenu(null);
        if (path && assetLibrary !== 'project') void editor.openTemplate(path, assetLibrary);
        else if (path) void editor.openDocument(path);
        else void editor.saveProjectUI();
      }}>{menu.path ? assetLibrary === 'permanent' ? '打开副本' : '打开' : '保存为项目UI'}</button>}
      {!menu.moving && <button role="menuitem" disabled={editor.busy || !menu.path} title={!menu.path ? '请先保存界面再移动' : undefined} onClick={() => setMenu({ ...menu, moving: true })}>移动</button>}
      {!menu.moving && <button role="menuitem" disabled={editor.busy || !menu.path} title={!menu.path ? '界面尚未保存' : undefined} onClick={() => {
        const path = menu.path;
        setMenu(null);
        if (path) void editor.deleteAsset(path, assetLibrary);
      }}>删除</button>}
      {menu.moving && (Object.keys(libraryNames) as DocumentLibrary[]).filter(target => target !== assetLibrary).map((target, index) => <button key={target} role="menuitem" autoFocus={index === 0} disabled={editor.busy} onClick={() => {
        const path = menu.path;
        setMenu(null);
        if (path) void editor.moveAsset(path, assetLibrary, target);
      }}>{libraryNames[target]}</button>)}
      {menu.moving && <button role="menuitem" onClick={() => setMenu({ ...menu, moving: false })}>返回</button>}
    </div>, document.body)}
  </div>;
}
