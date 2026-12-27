import { SkinStage } from './SkinStage';
import { appearance } from './nodeAppearance';
import { hostSizes } from '../shared/skinBinding';
import type { Skin } from '../shared/uiDocument';
import { useEffect, useRef, useState, type ComponentType } from 'react';
import { allNodes, dim2, findNode, findParent, updateNode, type PropertyValue, type SkinBinding, type SkinDraft } from '../shared/uiDocument';
import { checkBinding, copySkin, workingReferences, type SkinLibrary } from '../shared/skinBinding';
import { studId } from '../shared/imageAssets';
import { robloxStrategy as strategy } from './roblox';
import { skinClasses, validateSkin } from './skinBake';
import type { DocumentEditor } from './useDocumentEditor';
import type { PropertyDefinition } from './strategy';

type Props = { editor: DocumentEditor; field: ComponentType<{ name: string; definition: PropertyDefinition; value: PropertyValue;
  change(value: PropertyValue): void; disabled: boolean; robux: boolean }> };

function Thumb({ skin, id }: { skin: Skin; id?: string }) {
  const [failure, setFailure] = useState('');
  const [url, setUrl] = useState('');
  const source = id ? skin.images.find(i => i.id === id) : skin.images[0];
  useEffect(() => {
    if (!source) return;
    let alive = true;
    void window.imageAssets.renderSkin(source.root, skin.size.width, skin.size.height).then(r => {
      if (alive) { setUrl(r.ok ? r.value : ''); setFailure(r.ok ? '' : r.error); }
    });
    return () => { alive = false; };
  }, [source, skin.size]);
  if (!source) return <span>缺失 {id}</span>;
  if (failure) return <small>{failure}</small>;
  return url ? <img className="skin-thumb" alt={source?.name} src={url} /> : null;
}

export function SkinPanel(props: Props) {
  const { editor } = props;
  const node = editor.selected, binding = node.skinBinding, lib = editor.skinLibrary;
  const mini = editor.strategy.mode === 'mini';
  const skin = lib?.entries.find(e => e.skin.id === binding?.skinId)?.skin;
  const uses = lib?.uses.filter(r => r.binding.skinId === skin?.id) ?? [];
  const size = hostSizes(editor.inspectionDocument).get(node.id);
  const direct = ['Image', 'NormalImage', 'PressImage', 'DisableImage'].filter(f => node.properties[f] || node.assetBindings?.some(b => b.field === f) || (f === 'Image' && node.imageAssetId));
  const [inspect, setInspect] = useState('');
  const [picking, setPicking] = useState(false);
  const [local, setLocal] = useState(false);
  const open = editor.skinTarget === node.id;
  const dialog = open && !editor.runtime.active && <SkinDialog {...props} picking={picking} local={local} close={() => { setPicking(false); setLocal(false); editor.setSkinTarget(null); }} />;
  if (!mini && !binding) return dialog || null;
  return <div className="skin-card">
    <strong>外观 · {skin?.name ?? (binding ? '缺失 ' + binding.skinId : direct.length ? '直接图片' : '原生外观')}</strong>
    <span>{size?.x} × {size?.y} {mini && ' · 底图 · 导出 1 张'}{skin && ` · 源图 ${skin.size.width} × ${skin.size.height}`}</span>
    {direct.map(f => {
      const asset = editor.imageAssets.find(a => a.id === (node.assetBindings?.find(b => b.field === f)?.assetId ?? node.imageAssetId));
      return <span key={f}>{asset && <img src={asset.previewImage.dataUrl} alt={asset.name} />} {f} · {asset?.name ?? String(node.properties[f])}</span>;
    })}
    {skin && <><div className="skin-states">{binding?.images.map(i => <button key={i.key} aria-pressed={inspect === i.imageId}
        onClick={() => setInspect(inspect === i.imageId ? '' : i.imageId)}><Thumb skin={skin} id={i.imageId} />
        {i.field ?? (mini ? '底图' : i.key)}</button>)}</div>
      {inspect && <div className="skin-inspect"><Thumb skin={skin} id={inspect} /></div>}
      <details><summary>共享 {uses.length} 处 {editor.document.skinDrafts?.some(d => d.skin.id === skin.id) && ' · 未保存'}</summary>
        {uses.map(r => <p key={r.file + '/' + r.nodeId}>{r.file ?? '当前'} · {r.path} · {r.size.x}×{r.size.y}</p>)}</details></>}
    {!!lib?.errors.length && <span>范围未核实 · {lib.errors.join('、')}</span>}
    {!editor.runtime.active && <>
      <button onClick={() => editor.setSkinTarget(node.id)}>{binding ? '编辑皮肤 · ' + binding.images.map(i => i.key).join(' / ') : '选择或新建皮肤…'}</button>
      {binding && <><button onClick={() => { setPicking(true); editor.setSkinTarget(node.id); }}>更换皮肤</button>
        <button onClick={() => { setLocal(true); editor.setSkinTarget(node.id); }}>仅改本节点</button>
        <button onClick={() => editor.editNode(node.id, ({ skinBinding, ...rest }) => rest, '解除皮肤')}>解除绑定</button></>}
      {dialog}</>}
  </div>;
}

function SkinDialog({ editor, field: Field, close, local, picking }: Props & { picking: boolean; local: boolean; close(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const node = editor.selected, binding = node.skinBinding;
  const fields = node.className === 'EUIButton' ? ['NormalImage', 'PressImage', 'DisableImage'] : ['Image'];
  const mini = editor.strategy.mode === 'mini';
  const size = hostSizes(editor.inspectionDocument).get(node.id)!;
  const [choosing, setChoosing] = useState(picking || !binding);
  const [caption, setCaption] = useState(picking);
  const [sourceSize, setSourceSize] = useState(false);
  const [zoom, setZoom] = useState(0);
  const [background, setBackground] = useState('');
  const [undo, setUndo] = useState<{ draft: SkinDraft; links: SkinBinding['images'] }[]>([]);
  const [pending, setPending] = useState(false);
  const [library, setLibrary] = useState<SkinLibrary>();
  const [draft, setDraft] = useState<SkinDraft>();
  const [links, setLinks] = useState<SkinBinding['images']>([]);
  const [index, setIndex] = useState(0);
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState('');
  const [renderError, setRenderError] = useState('');
  const [query, setQuery] = useState('');
  const [replace, setReplace] = useState(false);
  const conflicts = mini && (node.imageAssetId || node.properties.Image) ? ['Image'] : links.flatMap(l => l.field && (node.assetBindings?.some(b => b.field === l.field) || node.properties[l.field]) ? [l.field] : []);
  const skin = draft?.skin, image = skin?.images[index];
  const layer = image && (findNode(image.root, selected) ?? image.root);
  const uses = workingReferences(editor.document, library).filter(r => r.binding.skinId === skin?.id);
  const changedLinks = binding?.skinId === skin?.id && JSON.stringify(binding?.images ?? []) !== JSON.stringify(links);
  const dirty = !!skin && JSON.stringify(skin) !== JSON.stringify(library?.entries.find(e => e.skin.id === skin.id)?.skin);
  function discard() { return (!dirty && !changedLinks) || window.confirm('放弃本次修改？取消将继续编辑。'); }
  function choose(next: SkinDraft) {
    setUndo([]);
    const current = binding?.skinId === next.skin.id ? binding.images[0]?.imageId : undefined;
    setDraft(next); setIndex(Math.max(0, next.skin.images.findIndex(i => i.id === current))); select(''); setError(''); setReplace(false);
    setLinks(binding?.skinId === next.skin.id ? binding.images : next.skin.images.slice(0, 1).map(i => ({ imageId: i.id, ...(mini ? { key: 'base' } : { key: '正常图片', field: fields[0] }) })));
  }
  useEffect(() => {
    dialog.current!.showModal();
    void window.imageAssets.skins(editor.document.skinDrafts).then(result => {
      if (!result.ok) return setError(result.error);
      setLibrary(result.value);
      const current = result.value.entries.find(e => e.skin.id === binding?.skinId);
      if (current && local && binding) {
        const copy = copySkin(current.skin, current.skin.name + ' 副本');
        choose({ skin: copy.skin, base: null });
        setLinks(binding.images.map(i => ({ ...i, imageId: copy.ids.get(i.imageId)! })));
      } else if (current) choose(current);
    });
  }, []);
  useEffect(() => {
    if (!image) return;
    setPending(true);
    let alive = true;
    const frame = requestAnimationFrame(() => void window.imageAssets.renderSkin(image.root, sourceSize ? skin!.size.width : size.x, sourceSize ? skin!.size.height : size.y).then(result => {
      if (alive) { setPending(false); setRenderError(result.ok ? '' : result.error); if (result.ok) setPreview(result.value); }
    }));
    return () => { alive = false; cancelAnimationFrame(frame); };
  }, [image, size.x, size.y, sourceSize]);
  function create(tile = false, asset?: string) {
    if (!discard()) return;
    setChoosing(false);
    const root = strategy.createNode(tile || asset ? 'ImageLabel' : 'Frame');
    root.name = '底板';
    Object.assign(root.properties, { Size: { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } },
      BackgroundColor3: '#52d638', ClipsDescendants: true });
    if (asset) {
      root.imageAssetId = asset;
      Object.assign(root.properties, { ScaleType: 'Stretch', BackgroundTransparency: 1 });
    } else if (tile) {
      root.imageAssetId = studId;
      Object.assign(root.properties, { ScaleType: 'Tile', TileSize: dim2(40, 40), BackgroundTransparency: 1 });
    } else root.children.push(strategy.createNode('UICorner'));
    choose({ base: null, skin: { format: 'ui-skin', version: 1, id: crypto.randomUUID(), name: node.name + ' 皮肤',
      size: { width: Math.round(size.x), height: Math.round(size.y) }, images: [{ id: crypto.randomUUID(), name: '正常图片', root }] } });
  }
  function change(edit: (next: NonNullable<typeof skin>) => void) {
    if (!draft) return;
    const next = structuredClone(draft);
    setUndo([...undo.slice(-49), { draft, links }]);
    edit(next.skin); setDraft(next); setError('');
  }
  function apply() {
    if (!draft) return;
    try {
      if (mini && ![size.x, size.y].every(n => n >= 1 && n <= 4096)) throw Error('底图尺寸必须在 1–4096 像素内。');
      const skin = validateSkin(draft.skin, editor.imageAssets);
      if (dirty && draft.base && library?.errors.length) throw Error('范围未核实，请先复制皮肤。');
      const next = { skinId: skin.id, images: links };
      const updated = structuredClone(findNode(editor.document.root, node.id)!);
      if (replace) for (const field of conflicts) {
        if (mini) delete updated.imageAssetId;
        updated.assetBindings = updated.assetBindings?.filter(item => item.field !== field);
        if (!updated.assetBindings?.length) delete updated.assetBindings;
        updated.properties[field] = '';
      }
      checkBinding(updated, next);
      const edited = JSON.stringify(library?.entries.find(e => e.skin.id === skin.id)?.skin) !== JSON.stringify(skin);
      editor.execute('应用皮肤', doc => ({ ...doc,
        ...(edited && { skinDrafts: [...(doc.skinDrafts ?? []).filter(d => d.skin.id !== skin.id), { ...draft, skin }] }),
        root: updateNode(doc.root, node.id, () => ({ ...updated, skinBinding: next })) }));
      close();
    } catch (cause) { setError(String(cause)); }
  }
  const link = links.find(l => l.imageId === image?.id);
  function map(key: string, field?: string) {
    setReplace(false); setError('');
    if (mini && image) return setLinks([{ imageId: image.id, key: 'base' }]);
    if (image) setLinks([...links.filter(l => l !== link), { imageId: image.id, key, ...(field && { field }) }]);
  }
  return <dialog ref={dialog} className="skin-dialog editor-fields" aria-label="工程皮肤" onCancel={e => { e.preventDefault(); if (discard()) close(); }} onKeyDown={e => e.stopPropagation()}>
    <header><strong>{editor.document.name} / {node.name} / {skin?.name} · {size.x} × {size.y}</strong>
      <button disabled={!undo.length} onClick={() => {
        const { draft: prev, links: priorLinks } = undo.at(-1)!;
        setDraft(prev); setUndo(undo.slice(0, -1)); setIndex(Math.min(index, prev.skin.images.length - 1));
        setLinks(priorLinks); setError('');
      }}>撤销图层修改</button>
      <button onClick={() => { if (discard()) close(); }}>取消</button>
      <button disabled={pending || !!renderError || !preview || !links.length || (!!conflicts.length && !replace)} onClick={apply}>
        {choosing ? '应用到 ' + node.name : dirty && uses.length > 1 ? '应用到 ' + uses.length + ' 处' : '应用并返回'}</button></header>
    {(error || renderError) && <div role="alert">{error || renderError}</div>}
    <div className="skin-columns">
      <section>
        <button disabled={!library} onClick={() => create()}>＋ 新建皮肤</button>
        <select aria-label="从已有图片开始" value="" onChange={e => create(false, e.target.value)}>
          <option value="">从已有图片开始</option>{editor.imageAssets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
        {mini && <span>底图将替代背景、染色及外观修饰。子节点独立保留：{node.children.map(n => n.name).join('、') || '无'}</span>}
        {node.properties.Image === studId && <button disabled={!library} onClick={() => create(true)}>预览 Stud 转为皮肤</button>}
        {!!conflicts.length && <label><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> 替换原图片
          {conflicts.map(f => <p key={f}>{f} · {String(node.assetBindings?.find(b => b.field === f)?.key ?? node.imageAssetId ?? node.properties[f]).slice(0, 80)}</p>)}</label>}
        <input aria-label="查找皮肤" placeholder="查找皮肤" value={query} onChange={e => setQuery(e.target.value)} />
        {library?.entries.filter(e => e.skin.name.includes(query)).map(e =>
          <button key={e.skin.id} onDoubleClick={() => setCaption(true)} aria-pressed={skin?.id === e.skin.id} title={e.skin.id} onClick={() => { if (discard()) choose(e); }}><Thumb skin={e.skin} />{e.skin.name}
            <small> {e.skin.size.width}×{e.skin.size.height} · {e.skin.images.length} 图 · {editor.skinLibrary?.uses.filter(r => r.binding.skinId === e.skin.id).length} 处</small></button>)}
        {binding && <><p>解绑将停止提供 {binding.images.map(i => i.key).join('、')}，请同步检查交互脚本。</p>
          <button onClick={() => { editor.editNode(node.id, ({ skinBinding: _, ...n }) => n, '解除皮肤'); close(); }}>解除绑定</button></>}
        {skin && <><strong>共享范围</strong>
          {uses.map(r =>
            <span key={r.file + '/' + r.nodeId} title={r.nodeId}>{r.file ?? '当前工作副本'} · {r.path} · {r.size.x}×{r.size.y}</span>)}
          {!!library?.errors.length && <p>引用扫描不完整：{library.errors.join('、')}</p>}
          <button onClick={() => {
            setChoosing(false);
            const copy = copySkin(skin, skin.name + ' 副本');
            choose({ skin: copy.skin, base: null }); setLinks(links.map(l => ({ ...l, imageId: copy.ids.get(l.imageId)! })));
          }}>复制皮肤，仅改此节点</button></>}
      </section>
      {skin && image && layer ? <>
        <section>
          {choosing && <button onClick={() => setChoosing(false)}>编辑所选皮肤</button>}
          <label>皮肤名称<input readOnly={choosing} value={skin.name} onChange={e => change(s => s.name = e.target.value)} /></label>
          <div>{skin.images.map((i, n) => <button key={i.id} aria-pressed={index === n} onClick={() => { setIndex(n); select(''); setError(''); }}>{i.name}</button>)}
            <button disabled={choosing} onClick={() => {
              const copy = copySkin(skin, skin.name).skin.images[index];
              copy.name = ['正常图片', '按下图片', '禁用图片', '已领取图片'][skin.images.length] ?? '图片' + (skin.images.length + 1);
              change(s => s.images.push(copy)); setIndex(skin.images.length); select('');
              if (!mini) setLinks([...links, { imageId: copy.id, key: copy.name, ...(fields[skin.images.length] && { field: fields[skin.images.length] }) }]);
            }}>＋ 复制图片</button></div>
          <div><button onClick={() => setSourceSize(!sourceSize)}>{sourceSize ? '源图 ' + skin.size.width + '×' + skin.size.height : '宿主尺寸'}</button>
            <button onClick={() => setCaption(!caption)}>{caption ? '仅底图' : '带文案'}</button>
            <button onClick={() => setBackground(background === '' ? '#fff' : background === '#fff' ? '#263449' : '')}>明暗背景</button>
            {[0, 1, 2].map(z => <button key={z} onClick={() => setZoom(z)}>{z ? z * 100 + '%' : '适应'}</button>)}</div>
          <SkinStage editor={editor} root={image.root} layer={layer} select={select} preview={preview} caption={caption}
            background={background} zoom={zoom} pending={pending} width={sourceSize ? skin.size.width : size.x} height={sourceSize ? skin.size.height : size.y} />
          {skin.images.length > 1 && <button disabled={choosing || !!link || !!library?.errors.length || library?.uses.some(r => r.binding.skinId === skin.id && r.binding.images.some(i => i.imageId === image.id))}
            title="请先解除已保存和当前引用" onClick={() => {
              change(s => s.images.splice(index, 1)); setIndex(0); select('');
            }}>删除未引用图片</button>}
          <label>图片名称<input readOnly={choosing} value={image.name} onChange={e => change(s => s.images[index].name = e.target.value)} /></label>
          <label><input type="checkbox" checked={!!link} onChange={() => link ? setLinks(links.filter(l => l !== link)) : map(image.name)} /> 绑定到此节点</label>
          {mini && <small>{link ? '底图 · base' : '未用于此控件'}</small>}
          {link && !mini && <><label>Attribute 键（改名需同步脚本）<input value={link.key} onChange={e => map(e.target.value, link.field)} /></label>
            <select aria-label="预览字段" value={link.field ?? ''} onChange={e => map(link.key, e.target.value)}><option value="">仅业务图片</option>{fields.map(f => <option key={f}>{f}</option>)}</select></>}
          {!choosing && <><strong>图层</strong>
          {allNodes(image.root).map(n => <button key={n.id} draggable={n !== image.root} style={{ background: appearance(n).color, color: '#213449', textAlign: 'left', outline: n.id === layer.id ? '2px solid teal' : undefined }}
            onDragStart={e => e.dataTransfer.setData('application/x-skin-layer', n.id)}
            onDragOver={e => e.preventDefault()} onDrop={e => {
              const id = e.dataTransfer.getData('application/x-skin-layer');
              if (!id || id === n.id || !findNode(image.root, id) || !findParent(image.root, id) || findParent(image.root, id) !== findParent(image.root, n.id)) return;
              change(s => {
                const list = findParent(s.images[index].root, id)!.children;
                const to = list.findIndex(x => x.id === n.id);
                list.splice(to, 0, ...list.splice(list.findIndex(x => x.id === id), 1));
              });
            }} aria-pressed={n.id === layer.id} onClick={() => select(n.id)}>
            {n !== image.root && findParent(image.root, n.id)?.name + ' / '}{n.name} · {n.className}</button>)}
          <select aria-label="添加图层" value="" onChange={e => {
            const n = strategy.createNode(e.target.value);
            if (n.className === 'ImageLabel') {
              n.imageAssetId = mini ? 'builtin:roblox:stud' : studId;
              Object.assign(n.properties, { ScaleType: 'Tile', TileSize: dim2(40, 40), BackgroundTransparency: 1, Size: { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } } });
            }
            change(s => findNode(s.images[index].root, layer.id)!.children.push(n)); select(n.id);
          }}><option value="">＋ 添加子图层</option>{skinClasses.filter(c => strategy.canParent(layer, strategy.createNode(c))).map(c => <option key={c}>{c}</option>)}</select></>}
        </section>
        {choosing ? <section><strong>{skin.name}</strong><span>源图 {skin.size.width} × {skin.size.height}</span><span>共享 {uses.length} 处</span><p>确认后应用到 {node.name}，不会修改共享图层。</p></section> : <section key={layer.id}>
          <strong>{layer.className}</strong>
          <label>图层名称<input value={layer.name} onChange={e => change(s => findNode(s.images[index].root, layer.id)!.name = e.target.value)} /></label>
          {layer.imageAssetId && <select aria-label="本地纹理" value={layer.imageAssetId} onChange={e => change(s => findNode(s.images[index].root, layer.id)!.imageAssetId = e.target.value)}>
            {editor.imageAssets.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
          {Object.entries(strategy.nodes[layer.className].properties).filter(([k]) => k !== 'Image').map(([k, definition]) =>
            <Field key={k} name={k} definition={definition} value={layer.properties[k]} robux={false} disabled={false}
              change={value => change(s => findNode(s.images[index].root, layer.id)!.properties[k] = value)} />)}
          {layer !== image.root && <button onClick={() => change(s => {
            const copy = structuredClone(layer);
            allNodes(copy).forEach(n => n.id = crypto.randomUUID());
            findParent(s.images[index].root, layer.id)!.children.push(copy);
          })}>复制图层</button>}
          {layer !== image.root && <button onClick={() => {
            change(s => { const parent = findParent(s.images[index].root, layer.id)!; parent.children = parent.children.filter(n => n.id !== layer.id); }); select('');
          }}>删除图层</button>}
        </section>}
      </> : <section>选择共享皮肤，或为当前节点新建一张底图。应用后随界面一起保存。</section>}
    </div>
  </dialog>;
}
