import { useEffect, useRef, useState, type ComponentType } from 'react';
import { allNodes, dim2, findNode, findParent, updateNode, type PropertyValue, type SkinBinding, type SkinDraft, type Vector2 } from '../shared/uiDocument';
import { checkBinding, copySkin, references, type SkinLibrary } from '../shared/skinBinding';
import { studId } from '../shared/imageAssets';
import { robloxStrategy as strategy } from './roblox';
import { skinClasses, validateSkin } from './skinBake';
import type { DocumentEditor } from './useDocumentEditor';
import type { PropertyDefinition } from './strategy';

type Props = { editor: DocumentEditor; field: ComponentType<{ name: string; definition: PropertyDefinition; value: PropertyValue;
  change(value: PropertyValue): void; disabled: boolean; robux: boolean }> };

export function SkinPanel(props: Props) {
  const [open, setOpen] = useState(false);
  const binding = props.editor.selected.skinBinding;
  return <>
    <button onClick={() => setOpen(true)}>{binding ? '编辑皮肤 · ' + binding.images.map(i => i.key).join(' / ') : '绑定皮肤…'}</button>
    {open && <SkinDialog {...props} close={() => setOpen(false)} />}
  </>;
}

function SkinDialog({ editor, field: Field, close }: Props & { close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const node = editor.selected, binding = node.skinBinding;
  const fields = node.className === 'EUIButton' ? ['NormalImage', 'PressImage', 'DisableImage'] : ['Image'];
  const parent = findParent(editor.inspectionDocument.root, node.id);
  const size = (parent?.className === 'EUIGridLayout' && parent.properties.AutoLayout ? parent.properties.CellSize : node.properties.Size) as Vector2;
  const [library, setLibrary] = useState<SkinLibrary>();
  const [draft, setDraft] = useState<SkinDraft>();
  const [links, setLinks] = useState<SkinBinding['images']>([]);
  const [index, setIndex] = useState(0);
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const [query, setQuery] = useState('');
  const [replace, setReplace] = useState(false);
  const conflicts = links.flatMap(l => l.field && (node.assetBindings?.some(b => b.field === l.field) || node.properties[l.field]) ? [l.field] : []);
  const skin = draft?.skin, image = skin?.images[index];
  const layer = image && (findNode(image.root, selected) ?? image.root);
  function choose(next: SkinDraft) {
    setDraft(next); setIndex(0); select(''); setError(''); setReplace(false);
    setLinks(binding?.skinId === next.skin.id ? binding.images : next.skin.images.slice(0, 1).map(i => ({ imageId: i.id, key: '正常图片', field: fields[0] })));
  }
  useEffect(() => {
    dialog.current!.showModal();
    void window.imageAssets.skins(editor.document.skinDrafts).then(result => {
      if (!result.ok) return setError(result.error);
      setLibrary(result.value);
      const current = result.value.entries.find(e => e.skin.id === binding?.skinId);
      if (current) choose(current);
    });
  }, []);
  useEffect(() => {
    setPreview('');
    if (!image) return;
    let alive = true;
    const frame = requestAnimationFrame(() => void window.imageAssets.renderSkin(image.root, Math.round(size.x), Math.round(size.y)).then(result => {
      if (alive) result.ok ? setPreview(result.value) : setError(result.error);
    }));
    return () => { alive = false; cancelAnimationFrame(frame); };
  }, [image, size.x, size.y]);
  function create(tile = false) {
    const root = strategy.createNode(tile ? 'ImageLabel' : 'Frame');
    root.name = '底板';
    Object.assign(root.properties, { Size: { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } },
      BackgroundColor3: '#52d638', ClipsDescendants: true });
    if (tile) {
      root.imageAssetId = studId;
      Object.assign(root.properties, { ScaleType: 'Tile', TileSize: dim2(40, 40), BackgroundTransparency: 1 });
    } else root.children.push(strategy.createNode('UICorner'));
    choose({ base: null, skin: { format: 'eggy-skin', version: 1, id: crypto.randomUUID(), name: node.name + ' 皮肤',
      size: { width: Math.round(size.x), height: Math.round(size.y) }, images: [{ id: crypto.randomUUID(), name: '正常图片', root }] } });
  }
  function change(edit: (next: NonNullable<typeof skin>) => void) {
    if (!draft) return;
    const next = structuredClone(draft);
    edit(next.skin); setDraft(next); setError('');
  }
  function apply() {
    if (!draft) return;
    try {
      const skin = validateSkin(draft.skin, editor.imageAssets);
      const next = { skinId: skin.id, images: links };
      const updated = structuredClone(node);
      if (replace) for (const field of conflicts) {
        updated.assetBindings = updated.assetBindings?.filter(item => item.field !== field);
        if (!updated.assetBindings?.length) delete updated.assetBindings;
        updated.properties[field] = '';
      }
      checkBinding(updated, next);
      const edited = JSON.stringify(library?.entries.find(e => e.skin.id === skin.id)?.skin) !== JSON.stringify(skin);
      editor.execute('应用皮肤', doc => ({ ...doc,
        ...(edited && { skinDrafts: [...(doc.skinDrafts ?? []).filter(d => d.skin.id !== skin.id), { ...draft, skin }] }),
        root: updateNode(doc.root, node.id, n => ({ ...n, properties: { ...n.properties, ...Object.fromEntries(conflicts.map(key => [key, ''])) },
          assetBindings: updated.assetBindings, skinBinding: next })) }));
      close();
    } catch (cause) { setError(String(cause)); }
  }
  const link = links.find(l => l.imageId === image?.id);
  function map(key: string, field?: string) {
    setReplace(false);
    if (image) setLinks([...links.filter(l => l !== link), { imageId: image.id, key, ...(field && { field }) }]);
  }
  return <dialog ref={dialog} className="skin-dialog editor-fields" aria-label="工程皮肤" onCancel={close} onKeyDown={e => e.stopPropagation()}>
    <header><strong>工程皮肤　/　{node.name} · {size.x} × {size.y}</strong>
      <button onClick={close}>取消</button><button disabled={!preview || !links.length} onClick={apply}>应用并返回</button></header>
    {error && <div role="alert">{error}</div>}
    <div className="skin-columns">
      <section>
        <button disabled={!library} onClick={() => create()}>＋ 新建皮肤</button>
        {node.properties.Image === studId && <button disabled={!library} onClick={() => create(true)}>预览 Stud 转为皮肤</button>}
        {!!conflicts.length && <label><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> 替换原图片
          {conflicts.map(f => <p key={f}>{f} · {String(node.assetBindings?.find(b => b.field === f)?.key ?? node.properties[f]).slice(0, 80)}</p>)}</label>}
        <input aria-label="查找皮肤" placeholder="查找皮肤" value={query} onChange={e => setQuery(e.target.value)} />
        {library?.entries.filter(e => e.skin.name.includes(query)).map(e =>
          <button key={e.skin.id} aria-pressed={skin?.id === e.skin.id} title={e.skin.id} onClick={() => choose(e)}>{e.skin.name}</button>)}
        {binding && <><p>解绑将停止提供 {binding.images.map(i => i.key).join('、')}，请同步检查交互脚本。</p>
          <button onClick={() => { editor.editNode(node.id, ({ skinBinding: _, ...n }) => n, '解除皮肤'); close(); }}>解除绑定</button></>}
        {skin && <><strong>共享范围</strong>
          {[...(library?.uses ?? []), ...references(editor.document, null)].filter(r => r.binding.skinId === skin.id).map(r =>
            <span key={r.file + '/' + r.nodeId} title={r.nodeId}>{r.file ?? '当前工作副本'} · {r.path} · {r.size.x}×{r.size.y}</span>)}
          {!!library?.errors.length && <p>引用扫描不完整：{library.errors.join('、')}</p>}
          <button onClick={() => {
            const copy = copySkin(skin, skin.name + ' 副本');
            choose({ skin: copy.skin, base: null }); setLinks(links.map(l => ({ ...l, imageId: copy.ids.get(l.imageId)! })));
          }}>复制皮肤，仅改此节点</button></>}
      </section>
      {skin && image && layer ? <>
        <section>
          <label>皮肤名称<input value={skin.name} onChange={e => change(s => s.name = e.target.value)} /></label>
          <div>{skin.images.map((i, n) => <button key={i.id} aria-pressed={index === n} onClick={() => { setIndex(n); select(''); setError(''); }}>{i.name}</button>)}
            <button onClick={() => {
              const copy = copySkin(skin, skin.name).skin.images[index];
              copy.name = ['正常图片', '按下图片', '禁用图片', '已领取图片'][skin.images.length] ?? '图片' + (skin.images.length + 1);
              change(s => s.images.push(copy)); setIndex(skin.images.length); select('');
              setLinks([...links, { imageId: copy.id, key: copy.name, ...(fields[skin.images.length] && { field: fields[skin.images.length] }) }]);
            }}>＋ 复制图片</button></div>
          <div className="skin-stage">{preview && <img src={preview} alt="皮肤预览" />}</div>
          <label>图片名称<input value={image.name} onChange={e => change(s => s.images[index].name = e.target.value)} /></label>
          <label><input type="checkbox" checked={!!link} onChange={() => link ? setLinks(links.filter(l => l !== link)) : map(image.name)} /> 绑定到此节点</label>
          {link && <><label>Attribute 键（改名需同步脚本）<input value={link.key} onChange={e => map(e.target.value, link.field)} /></label>
            <select aria-label="预览字段" value={link.field ?? ''} onChange={e => map(link.key, e.target.value)}><option value="">仅业务图片</option>{fields.map(f => <option key={f}>{f}</option>)}</select></>}
          <strong>图层</strong>
          {allNodes(image.root).map(n => <button key={n.id} aria-pressed={n.id === layer.id} onClick={() => select(n.id)}>
            {n !== image.root && findParent(image.root, n.id)?.name + ' / '}{n.name} · {n.className}</button>)}
          <select aria-label="添加图层" value="" onChange={e => {
            const n = strategy.createNode(e.target.value);
            if (n.className === 'ImageLabel') {
              n.imageAssetId = studId;
              Object.assign(n.properties, { ScaleType: 'Tile', TileSize: dim2(40, 40), BackgroundTransparency: 1, Size: { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } } });
            }
            change(s => findNode(s.images[index].root, layer.id)!.children.push(n)); select(n.id);
          }}><option value="">＋ 添加子图层</option>{skinClasses.filter(c => strategy.canParent(layer, strategy.createNode(c))).map(c => <option key={c}>{c}</option>)}</select>
        </section>
        <section key={layer.id}>
          <strong>{layer.className}</strong>
          <label>图层名称<input value={layer.name} onChange={e => change(s => findNode(s.images[index].root, layer.id)!.name = e.target.value)} /></label>
          {layer.imageAssetId && <select aria-label="本地纹理" value={layer.imageAssetId} onChange={e => change(s => findNode(s.images[index].root, layer.id)!.imageAssetId = e.target.value)}>
            {editor.imageAssets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
          {Object.entries(strategy.nodes[layer.className].properties).filter(([k]) => k !== 'Image').map(([k, definition]) =>
            <Field key={k} name={k} definition={definition} value={layer.properties[k]} robux={false} disabled={false}
              change={value => change(s => findNode(s.images[index].root, layer.id)!.properties[k] = value)} />)}
          {layer !== image.root && <button onClick={() => {
            change(s => { const parent = findParent(s.images[index].root, layer.id)!; parent.children = parent.children.filter(n => n.id !== layer.id); }); select('');
          }}>删除图层</button>}
        </section>
      </> : <section>选择共享皮肤，或为当前节点新建一张底图。应用后随界面一起保存。</section>}
    </div>
  </dialog>;
}
