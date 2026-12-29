import { skinSaveHistory } from './skinSaveHistory';
import { workingReferences, type SkinLibrary } from '../shared/skinBinding';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Project } from '../shared/project';
import { documentLocation, type DocumentAPI, type DocumentLibrary } from '../shared/documents';
import { allNodes, findNode, updateNode, type PropertyValue, type UIDocument, type UINode } from '../shared/uiDocument';
import { useEditorHistory } from '../history/useEditorHistory';
import { useHistoryShortcuts } from '../history/useHistoryShortcuts';
import { adaptedDocument, updateMargins } from './eggyAdapt';
import { projectStrategy } from './roblox';
import { snapshotFontSizes } from './text';
import { withoutListSession } from './miniList';
import { deleteNode, documentCommand, duplicateNode, insertNode, pasteNode, reparentNode } from './commands';
import { useRuntime } from './useRuntime';
import { mergeSavedDocument } from './reloadDocument';
import { useAutomation } from './useAutomation';
import { convertToBakedImage, type BakedNodeClass } from './imageBake';
import { eggyFields, applyImageAsset, resolveImageAssets, type ImageAsset, type ImageAssetUpdate, type ImageLibrary } from '../shared/imageAssets';

declare global { interface Window { documents: DocumentAPI } }

export function useDocumentEditor(project: Project, onBack: () => void) {
  const strategy = projectStrategy(project.manifest.mode);
  const [initial] = useState(() => strategy.createDocument());
  const history = useEditorHistory(initial);
  const [hasDocument, setHasDocument] = useState(false);
  const [skinTarget, setSkinTarget] = useState<string | null>(null);
  const [library, setLibrary] = useState<SkinLibrary>();
  const [selectedId, setSelectedId] = useState(initial.root.id);
  const [inspectedAssetId, setInspectedAssetId] = useState<string | null>(null);
  const [assetConfigurationDirty, setAssetConfigurationDirty] = useState(false);
  function clearAssetInspection() {
    if (assetConfigurationDirty && !window.confirm('图片资产属性尚未保存，是否放弃这些修改？')) return false;
    setAssetConfigurationDirty(false); setInspectedAssetId(null); return true;
  }
  function select(id: string) { if (!clearAssetInspection()) return false; setSelectedId(id); return true; }
  function inspectAsset(id: string) { if (id !== inspectedAssetId && !clearAssetInspection()) return false; setInspectedAssetId(id); return true; }
  const [path, setPath] = useState<string | null>(null);
  const [saved, setSaved] = useState(JSON.stringify(initial));
  const fileState = useRef({ path: null as string | null, saved: JSON.stringify(initial) });
  const [error, setError] = useState('');
  const [miniExport, setMiniExport] = useState<{ path: string; warnings: string[] } | null>(null);
  const [missingScripts,setMissingScripts] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const operating = useRef(false);
  const clipboard = useRef<UINode | null>(null);
  const [imageAssets, setImageAssets] = useState<ImageAsset[]>([]);
  const liveImageAssets = useRef<ImageAsset[]>([]);
  function replaceImages(assets: ImageAsset[]) {
    if (strategy.mode === 'eggy') history.refreshResources(value => resolveImageAssets(value, assets));
    liveImageAssets.current = assets;
    setImageAssets(assets);
  }
  const [assetsLoading, setAssetsLoading] = useState(true);
  const [imageAssetRevision, setImageAssetRevision] = useState(0);
  const [documentAssetRevision, setDocumentAssetRevision] = useState(0);
  useEffect(() => window.projects.onAssetsChanged(event => {
    if (event.path !== project.path) return;
    if (event.error) { setError(event.error); return; }
    if (event.kind === 'images') setImageAssetRevision(value => value + 1);
    else setDocumentAssetRevision(value => value + 1);
  }), [project.path]);
  const document = useMemo(() => resolveImageAssets(history.state, imageAssets), [history.state, imageAssets]);
  useEffect(() => {
    if (strategy.mode === 'roblox') return;
    let current = true;
    void window.imageAssets.skins(hasDocument ? document.skinDrafts : undefined).then(result => {
      if (current) setLibrary(result.ok ? result.value : { entries: [], uses: [], errors: [result.error] });
    });
    return () => { current = false; };
  }, [project.path, path, hasDocument, document.id, history.state.skinDrafts, documentAssetRevision, saved]);
  const skinLibrary = useMemo(() => library && ({ ...library, uses: workingReferences(document, library) }), [library, document]);
  useEffect(() => {
    let cancelled = false;
    void window.imageAssets.list().then(result => {
      if (cancelled) return;
      if (result.ok) replaceImages(result.value); else setError(result.error);
    }).catch(cause => { if (!cancelled) setError(String(cause)); }).finally(() => { if (!cancelled) setAssetsLoading(false); });
    return () => { cancelled = true; };
  }, [project.path, imageAssetRevision]);
  const runtime = useRuntime(document, strategy);
  useHistoryShortcuts({ ...history, canUndo: !busy && !runtime.active && history.canUndo, canRedo: !busy && !runtime.active && history.canRedo });
  const dirty = hasDocument && JSON.stringify(document) !== saved;
  const [resolution, setResolution] = useState<UIDocument['canvas']>();
  const preview = useMemo(() => adaptedDocument(document, resolution), [document, resolution]);
  const inspectionDocument = runtime.frame?.document ?? preview;
  function changeResolution(next: UIDocument['canvas']) {
    if (runtime.active) return runtime.configureEggy({type:'viewport', ...next});
    setResolution(next);
  }
  const selected = findNode(inspectionDocument.root, selectedId) ?? inspectionDocument.root;
  useEffect(() => { window.documents.setDirty(dirty || assetConfigurationDirty); }, [dirty, assetConfigurationDirty]);
  useEffect(() => () => window.documents.setDirty(false), []);

  function execute(label: string, edit: (value: UIDocument) => UIDocument) {
    if (!hasDocument || operating.current || runtime.active) return;
    try { history.execute(documentCommand(label, value => adaptedDocument(edit(resolveImageAssets(value, imageAssets))), strategy)); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : '编辑失败'); }
  }
  function editNode(id: string, edit: (node: UINode) => UINode, label = '修改属性') {
    execute(label, value => ({ ...value, root: updateNode(value.root, id, edit) }));
  }
  function editProperty(id: string, property: string, value: PropertyValue) {
    if (runtime.active) {
      if (!runtime.ready || operating.current) return;
      try {
        const inspection = strategy.mode === 'mini' ? withoutListSession(inspectionDocument) : structuredClone(inspectionDocument);
        if (strategy.mode === 'eggy') for (const node of allNodes(inspection.root))
          for (const key of eggyFields) if (node.properties[key]) node.properties[key] = '';
        strategy.validate({ ...inspection, root: updateNode(inspection.root, id, node => property === 'Name'
          ? { ...node, name: value as string }
          : { ...node, properties: { ...node.properties, [property]: value } }) });
        setError('');
        void runtime.setProperty(id, property, value);
      } catch (cause) { setError(cause instanceof Error ? cause.message : '编辑失败'); }
    } else if (strategy.mode === 'mini' && value && selected.id === id && selected.skinBinding?.images.some(i => (i.field ?? (strategy.mode === 'mini' ? 'Image' : undefined)) === property)) {
      if (!window.confirm('使用直接图片替换 ' + property + ' 的皮肤绑定？')) return;
      editNode(id, ({ skinBinding, ...node }) => {
        const images = skinBinding!.images.filter(i => (i.field ?? (strategy.mode === 'mini' ? 'Image' : undefined)) !== property);
        return { ...node, ...(images.length && { skinBinding: { ...skinBinding!, images } }),
          properties: { ...node.properties, [property]: value } };
      }, '替换皮肤图片');
    } else if (strategy.mode === 'eggy' && (property === 'Position' || property === 'Size')) {
      const current = findNode(preview.root, id)!;
      editNode(id, node => ({ ...node, properties: updateMargins(preview, { ...current, properties: { ...current.properties, [property]: value } }, document.canvas).properties }));
    } else editNode(id, node => property === 'Name' ? { ...node, name: value as string } : { ...node, properties: { ...node.properties, [property]: value } }, property === 'Name' ? '节点改名' : '修改属性');
  }
  async function save(saveAs = false, projectUI = false): Promise<boolean> {
    if (!hasDocument) return false;
    const document = await refreshSavedDocument();
    const committed = await skinSaveHistory(document, history);
    const result = await window.documents.save(document, saveAs, projectUI);
    if (!result.ok) { setError(result.error); return false; }
    if (!result.value) return false;
    if (committed) committed(result.value.document);
    else if (JSON.stringify(result.value.document) !== JSON.stringify(document)) history.reset(result.value.document);
    fileState.current = { path: result.value.path, saved: JSON.stringify(result.value.document) };
    setPath(result.value.path); setSaved(JSON.stringify(result.value.document)); setError('');
    return true;
  }
  async function refreshSavedDocument(): Promise<UIDocument> {
    const current = resolveImageAssets(history.inspect().state, liveImageAssets.current);
    const file = fileState.current;
    if (!file.path) return current;
    const revision = history.inspect().revision;
    const result = await window.documents.reload();
    if (!result.ok) throw new Error(result.error);
    if (!result.value || result.value.path !== file.path || revision !== history.inspect().revision) throw new Error('编辑会话已变化，请重试。');
    const disk = resolveImageAssets(strategy.validate(result.value.document), liveImageAssets.current);
    // Compare all three versions against the same library revision. An ID update
    // alone is not an independent edit of the UI on disk.
    const baseline = resolveImageAssets(JSON.parse(file.saved), liveImageAssets.current);
    const merged = strategy.validate(mergeSavedDocument(baseline, current, disk));
    if (JSON.stringify(merged) !== JSON.stringify(current)) history.reset(merged);
    fileState.current = { path: file.path, saved: JSON.stringify(mergeSavedDocument(baseline, baseline, disk)) };
    setSaved(fileState.current.saved); setError('');
    return merged;
  }
  async function startRuntime() {
    if (operating.current) return { ok: false, error: '当前正在处理操作。' };
    operating.current = true; setBusy(true);
    try { return await runtime.start(adaptedDocument(await refreshSavedDocument(), resolution)); }
    catch (cause) { const error = cause instanceof Error ? cause.message : '读取界面文件失败'; setError(error); return { ok: false, error }; }
    finally { operating.current = false; setBusy(false); }
  }
  async function consent(): Promise<boolean> {
    if (!clearAssetInspection()) return false;
    if (!dirty) return true;
    const answer = await window.documents.confirmChanges();
    if (!answer.ok) { setError(answer.error); return false; }
    return answer.value === 'discard' || (answer.value === 'save' && await save());
  }
  async function run(action: () => Promise<void>) {
    if (operating.current) return;
    operating.current = true; setBusy(true);
    try { await runtime.stop(); await action(); } catch (cause) { setError(cause instanceof Error ? cause.message : '文件操作失败'); }
    finally { operating.current = false; setBusy(false); }
  }
  function reset(value: UIDocument, file: string | null) {
    setMissingScripts([]);
    fileState.current = { path: file, saved: JSON.stringify(resolveImageAssets(value, imageAssets)) };
    setResolution(undefined); setHasDocument(true);
    history.reset(strategy.mode === 'eggy' ? resolveImageAssets(value, imageAssets) : value); setSaved(JSON.stringify(resolveImageAssets(value, imageAssets))); setPath(file); setInspectedAssetId(null); setAssetConfigurationDirty(false); setSelectedId(value.root.id); setError('');
  }
  const newDocument = (name: string) => run(async () => {
    const value = strategy.createDocument(name);
    if (!await consent()) return;
    const result = await window.documents.newDocument();
    if (!result.ok) { setError(result.error); return; }
    reset(value, null);
  });
  const openDocument = (path?: string) => run(async () => {
    if (!await consent()) return;
    const result = await window.documents.open(path);
    if (!result.ok) { setError(result.error); return; }
    if (result.value) {
      reset(strategy.validate(result.value.document), result.value.path);
      setMissingScripts(result.value.missingScripts ?? []);
    }
  });
  const openTemplate = (path: string, library: 'templates' | 'permanent' = 'templates') => run(async () => {
    if (!await consent()) return;
    const result = await window.documents.openTemplate(path, library);
    if (!result.ok) { setError(result.error); return; }
    reset(strategy.validate(result.value.document), library === 'templates' ? result.value.path : null);
  });
  const saveTemplate = (folder?: string) => run(async () => {
    if (!hasDocument) return;
    const document = await refreshSavedDocument();
    const committed = await skinSaveHistory(document, history);
    const result = await window.documents.saveTemplate(document, folder);
    if (!result.ok) { setError(result.error); return; }
    if (result.value) {
      // A template copy commits shared skins without saving the original UI.
      committed?.(result.value.document);
      if (result.value.path === fileState.current.path) {
        fileState.current = { path: result.value.path, saved: JSON.stringify(result.value.document) };
        setSaved(fileState.current.saved);
      }
      setError('');
    }
  });
  const moveAsset = (assetPath: string, source: DocumentLibrary, target: DocumentLibrary) => run(async () => {
    const result = await window.documents.moveAsset(assetPath, source, target);
    if (!result.ok) { setError(result.error); return; }
    if (fileState.current.path === assetPath) {
      fileState.current = { ...fileState.current, path: result.value.path };
      setPath(result.value.path);
    }
    setError('');
  });
  const back = () => run(async () => { if (await consent()) onBack(); });
  function clearDocument() {
    reset(strategy.createDocument(), null);
    setHasDocument(false);
    clipboard.current = null;
    window.documents.setDirty(false);
  }
  const deleteAsset = (assetPath: string, library: DocumentLibrary) => run(async () => {
    if (fileState.current.path === assetPath && assetConfigurationDirty) { setError('请先保存或放弃图片资产属性修改。'); return; }
    const result = await window.documents.deleteAsset(assetPath, library);
    if (!result.ok) { setError(result.error); return; }
    if (!result.value) return;
    if (fileState.current.path === assetPath) clearDocument();
    setDocumentAssetRevision(value => value + 1);
    setError('');
  });
  useEffect(() => window.documents.onCloseRequest(() => { void run(async () => { if (await consent()) window.documents.close(); }); }));
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !event.repeat) { event.preventDefault(); void run(async () => { await save(event.shiftKey); }); }
    };
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (operating.current || event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.shiftKey) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable)) return;
      if (target instanceof HTMLElement && target.closest('dialog')) return;
      if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey && inspectedAssetId) {
        event.preventDefault();
        if (!runtime.active) window.dispatchEvent(new CustomEvent('uie:delete-image-asset', { detail: inspectedAssetId }));
        return;
      }
      if (event.key === 'Delete' && target instanceof HTMLElement && target.closest('.image-assets, .document-assets, .asset-context-menu, dialog')) { event.preventDefault(); return; }
      if (!hasDocument) return;
      if (event.key === 'Delete' && !event.ctrlKey && !event.metaKey) {
        event.preventDefault(); remove(); return;
      }
      if (!(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      if (!['c', 'v', 'd'].includes(key)) return;
      event.preventDefault();
      if (key === 'c') {
        if (selected.id !== document.root.id) clipboard.current = structuredClone(selected);
      } else if (key === 'v') {
        const node = clipboard.current;
        if (node) execute('粘贴节点', value => pasteNode(value, selected.id, node, strategy));
      } else duplicate();
    };
    window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener);
  });
  function add(className: string, parentId: string) {
    const node = strategy.createNode(className);
    const parent = findNode(document.root, parentId);
    if (strategy.mode === 'eggy' && parent) {
      const size = parent === document.root ? { x: document.canvas.width, y: document.canvas.height } : parent.properties.Size as import('../shared/uiDocument').Vector2;
      node.properties.Position = { x: size.x / 2, y: size.y / 2 };
    }
    execute(`新增 ${className}`, value => insertNode(value, parentId, node, strategy));
    // Select only if insertion is valid.
    if (parent && strategy.canParent(parent, node)) select(node.id);
  }
  function remove() { execute('删除节点', value => deleteNode(value, selected.id)); }
  function duplicate() { execute('复制节点', value => duplicateNode(value, selected.id, strategy)); }
  function reparent(parentId: string) { execute('调整父节点', value => reparentNode(value, selected.id, parentId, strategy)); }
  async function refreshImages() {
    const result = await window.imageAssets.list();
    if (!result.ok) throw new Error(result.error);
    replaceImages(result.value); return result.value;
  }
  async function configureImage(value: ImageAssetUpdate) {
    if (operating.current || runtime.active) throw new Error('请停止运行后配置资产。');
    const result = await window.imageAssets.update(value);
    if (!result.ok) throw new Error(result.error);
    replaceImages(result.value); return result.value;
  }
  async function configureImageRobloxId(id: string, robloxId: string) {
    if (operating.current || runtime.active) throw new Error('请停止运行后配置资产。');
    const result = await window.imageAssets.updateRobloxId(id, robloxId);
    if (!result.ok) throw new Error(result.error);
    replaceImages(result.value); return result.value;
  }
  async function importImage(library: ImageLibrary, file?: File) {
    if (operating.current || runtime.active) throw new Error('请停止运行后导入图片。');
    operating.current = true; setBusy(true);
    try {
      const result = file ? await window.imageAssets.importFile(library, file) : await window.imageAssets.import(library);
      if (!result.ok) throw new Error(result.error);
      if (result.value) await refreshImages();
      return result.value;
    } finally { operating.current = false; setBusy(false); }
  }
  function useImage(asset: ImageAsset, create = false, field?: string) {
    if (!hasDocument) return;
    if (create || (strategy.mode !== 'eggy' && !selected.className.startsWith('Image'))) {
      const node = applyImageAsset(strategy.createNode(strategy.mode === 'eggy' ? 'EUIImage' : 'ImageLabel'), asset);
      const parent = strategy.canParent(selected, node) ? selected : document.root;
      execute('插入图片资产', value => insertNode(value, parent.id, node, strategy)); select(node.id);
    } else {
      const target = field ?? (selected.className === 'EUIButton' ? 'NormalImage' : 'Image');
      const binding = selected.skinBinding;
      const images = binding?.images.filter(i => (i.field ?? (strategy.mode === 'mini' ? 'Image' : undefined)) !== target);
      if (binding && images && images.length !== binding.images.length) {
        if (!window.confirm('替换 ' + target + ' 的皮肤绑定为直接图片？')) return;
        editNode(selected.id, ({ skinBinding, ...node }) => applyImageAsset(images.length
          ? { ...node, skinBinding: { ...binding, images } } : node, asset, true, field), '替换皮肤图片');
      } else editNode(selected.id, node => applyImageAsset(node, asset, true, field), '应用图片资产');
    }
  }
  async function bakeImage(id: string, name: string, width: number, height: number, className: BakedNodeClass) {
    if (!hasDocument || operating.current || runtime.active) throw new Error('请停止运行后烘焙图片。');
    operating.current = true; setBusy(true);
    try {
      const result = await window.imageAssets.bake(document, id, name, width, height);
      if (!result.ok) throw new Error(result.error);
      replaceImages([...liveImageAssets.current, result.value]);
      history.execute(documentCommand('烘焙为图片', value => convertToBakedImage(value, id, className, result.value, strategy), strategy));
      setError('');
    } finally { operating.current = false; setBusy(false); }
  }
  async function changeProjectImages(action: () => ReturnType<typeof window.imageAssets.remove>) {
    if (operating.current || runtime.active) throw new Error('请停止运行后管理图片资产。');
    const inspection = inspectedAssetId;
    if (assetConfigurationDirty && !clearAssetInspection()) return false;
    operating.current = true; setBusy(true);
    try {
      const result = await action();
      if (!result.ok) throw new Error(result.error);
      if (result.value) replaceImages(result.value);
      if (inspection) setInspectedAssetId(!result.value || result.value.some(asset => asset.id === inspection) ? inspection : null);
      return result.value !== null;
    } finally { operating.current = false; setBusy(false); }
  }
  async function writeMiniExport(snapshot: UIDocument) {
    await window.document.fonts.ready;
    const result = await window.projects.exportMini(snapshot, snapshotFontSizes(snapshot));
    if (!result.ok) throw new Error(result.error);
    setError('');
    setMiniExport(result.value);
    return result.value;
  }
  const editor = { skinTarget, setSkinTarget, skinLibrary, projectId: project.manifest.id, projectName: project.name, projectPath: project.path, strategy, document, preview, changeResolution, inspectionDocument, inspectionBusy: busy || assetsLoading || (runtime.active && !runtime.ready), hasDocument, history, selected, select, editNode, editProperty, execute, add, reparent,
    inspectedAssetId, inspectAsset, clearAssetInspection, setAssetConfigurationDirty, assetConfigurationDirty,
    imageAssetRevision, documentAssetRevision, imageAssets, inspectImages: () => liveImageAssets.current, assetsLoading, refreshImages, configureImage, configureImageRobloxId, importImage, useImage, bakeImage,
    migrateMini: () => run(async () => {
      const revision = history.inspect().revision;
      const result = await window.documents.migrateMini(document);
      if (!result.ok) throw Error(result.error);
      const migrated = result.value;
      if (!migrated) return;
      if (revision !== history.inspect().revision) throw Error('当前文档已变化，请重新迁移。');
      history.execute(documentCommand('迁移 Mini 界面', () => migrated, strategy));
      setSelectedId(migrated.root.id);
      setError('');
    }),
    missingScripts, repairMini: () => run(async () => {
      const result = await window.documents.repairMini();
      if (!result.ok) throw Error(result.error);
      if (result.value) { await refreshSavedDocument(); setMissingScripts([]); }
    }),
    miniExport, writeMiniExport, exportMini: () => run(async () => { await writeMiniExport(await refreshSavedDocument()); }),
    moveImage: (id: string, folder: string) => changeProjectImages(() => window.imageAssets.move(id, folder)),
    removeImage: (id: string) => changeProjectImages(() => window.imageAssets.remove(id)),
    location: documentLocation(project.path, path), newDocument, openDocument, openTemplate, saveTemplate, moveAsset, deleteAsset, save: (saveAs = false) => run(async () => { await save(saveAs); }),
    saveProjectUI: () => run(async () => { await save(false, true); }), refreshSavedDocument, startRuntime, back, dirty, path, error, busy: busy || runtime.active || assetsLoading, runtime };
  useAutomation(editor, { reset, clear: clearDocument, saved: () => fileState.current.saved, path: () => fileState.current.path, busy: value => { operating.current = value; setBusy(value); }, markSaved: (value, file) => { fileState.current = { path: file, saved: JSON.stringify(value) }; setPath(file); setSaved(fileState.current.saved); } });
  return editor;
}
export type DocumentEditor = ReturnType<typeof useDocumentEditor>;
