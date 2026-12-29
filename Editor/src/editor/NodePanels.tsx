import { decorationSkin } from './decorationSkin';
import { appearance } from './nodeAppearance';
import { listLabels, nodePaths } from './miniList';
import { miniHosts } from '../shared/skinBinding';
import { Palette, TriangleAlert, Square, Sparkles, Timer, Gauge, EyeOff } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { Layers3, Locate, Move } from 'lucide-react';
import { allNodes, findParent, type PropertyValue, type UDim, type UDim2, type UINode, type Vector2 } from '../shared/uiDocument';
import type { PropertyDefinition } from './strategy';
import type { DocumentEditor } from './useDocumentEditor';
import { layoutComponent } from './roblox';
import { axes, adaptFields } from './eggyAdapt';
import { eggyPaths } from './eggyList';
import { eggyFields } from '../shared/imageAssets';
import { renameCanvas } from '../shared/eggyView';
import { eggyFonts, layoutOwner } from './eggy';
import { moveNode, nodeDropParent, type NodeDropPosition } from './commands';
import { BakeImageDialog } from './BakeImageDialog';
import { SkinPanel } from './SkinPanel';

const nodeIcons = import.meta.glob<string>('../assets/roblox-node-icons/*.png', { eager: true, query: '?url', import: 'default' });

function NodeIcon({ name }: { name: string }) {
  const [failed, setFailed] = useState(false);
  const Glyph = ({ EUIEffect: Sparkles, EUIProgressTimer: Timer, EUILoadingBar: Gauge, Square } as Record<string, typeof Square>)[name];
  if (Glyph || failed) {
    const Icon = Glyph ?? Square;
    return <Icon className="node-icon" size={16} aria-hidden />;
  }
  if (name === 'UIDragDetector') return <Move className="node-icon" size={16} aria-hidden="true" />;
  if (!nodeIcons[`../assets/roblox-node-icons/${name}.png`]) { console.warn('缺少节点图标', name); return <Square size={16} />; }
  return <img onError={() => { console.warn('节点图标加载失败', name); setFailed(true); }} className="node-icon" src={nodeIcons[`../assets/roblox-node-icons/${name}.png`]} width={16} height={16} alt="" draggable={false} />;
}

export function NodeTree({ editor }: { editor: DocumentEditor }) {
  const shared = editor.strategy.mode !== 'roblox';
  const tree = useRef<HTMLDivElement>(null);
  const scroll = useRef<number | null>(null);
  const [filter, setFilter] = useState('');
  const library = editor.skinLibrary;
  function info(node: UINode) {
    const binding = node.skinBinding;
    const skin = library?.entries.find(e => e.skin.id === binding?.skinId)?.skin;
    const missing = !!library && !!binding && binding.images.some(i => {
      const image = skin?.images.find(s => s.id === i.imageId);
      return !image || (!editor.assetsLoading && allNodes(image.root).some(n => n.imageAssetId && !editor.imageAssets.some(a => a.id === n.imageAssetId)));
    });
    const count = binding && library?.uses.filter(u => u.binding.skinId === binding.skinId).length;
    return { skin, missing, count };
  }
  function openSkin(node: UINode) {
    if (editor.select(node.id) && !editor.runtime.active) editor.setSkinTarget(node.id);
    setMenu(null);
  }
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!query && !filter) return null;
    const ids = new Set<string>();
    function visit(node: UINode): boolean {
      const childMatches = node.children.map(visit).some(Boolean);
      const matches = childMatches || ((!filter || (filter === 'bound' ? !!node.skinBinding : info(node).missing))
        && (node.name.toLowerCase().includes(query) || (shared && appearance(node).label.includes(query))));
      if (matches) ids.add(node.id);
      return matches;
    }
    visit(editor.inspectionDocument.root);
    return ids;
  }, [query, filter, library, shared, editor.inspectionDocument.root, editor.assetsLoading, editor.imageAssets]);
  useEffect(() => {
    if (!shared && visible) setCollapsed(previous => new Set([...previous].filter(id => !visible.has(id))));
  }, [visible]);
  function rememberScroll() {
    if (shared && !visible) scroll.current = tree.current?.closest('aside')?.scrollTop ?? 0;
  }
  useEffect(() => {
    const panel = tree.current?.closest('aside');
    if (!shared || !panel) return;
    if (visible && scroll.current === null) scroll.current = panel.scrollTop;
    if (!visible && scroll.current !== null) {
      panel.scrollTop = scroll.current;
      scroll.current = null;
    }
  }, [visible, shared]);
  const [conversion, setConversion] = useState<ReturnType<typeof decorationSkin>>();
  const [baking, setBaking] = useState<UINode | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; original: string; value: string } | null>(null);
  const [menu, setMenu] = useState<{ parent: UINode; x: number; y: number; context?: boolean } | null>(null);
  const menuElement = useRef<HTMLDivElement>(null);
  const renameInput = useRef<HTMLInputElement>(null);
  const renameCancelled = useRef(false);
  const draggedId = useRef<string | null>(null);
  const [dropTarget, setDropTarget] = useState<{ id: string; position: NodeDropPosition } | null>(null);
  useEffect(() => { setMenu(null); }, [editor.inspectionDocument.root, editor.busy]);
  useEffect(() => {
    if (!renaming) return;
    renameInput.current?.focus();
    renameInput.current?.select();
  }, [renaming?.id]);
  function beginRename(node: UINode) {
    if (editor.busy) return;
    renameCancelled.current = false;
    setMenu(null);
    setRenaming({ id: node.id, original: node.name, value: node.name });
  }
  function commitRename() {
    const current = renaming;
    setRenaming(null);
    if (current && current.value !== current.original) editor.editProperty(current.id, 'Name', current.value);
  }
  useEffect(() => {
    const listener = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.key !== 'F2' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || editor.busy) return;
      const target = event.target;
      if (target instanceof HTMLElement && (target.closest('input, textarea, select') || target.isContentEditable)) return;
      event.preventDefault();
      beginRename(editor.selected);
    };
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [editor.busy, editor.selected.id, editor.selected.name]);
  useEffect(() => {
    if (!menu) return;
    function dismiss(event: PointerEvent) {
      if (!menuElement.current?.contains(event.target as Node)) setMenu(null);
    }
    function scroll(event: Event) {
      if (!menuElement.current?.contains(event.target as Node)) setMenu(null);
    }
    const close = () => setMenu(null);
    window.addEventListener('pointerdown', dismiss);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', scroll, true);
    return () => {
      window.removeEventListener('pointerdown', dismiss);
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', scroll, true);
    };
  }, [menu]);
  function dropPosition(event: DragEvent<HTMLDivElement>): NodeDropPosition {
    const bounds = event.currentTarget.getBoundingClientRect(), offset = event.clientY - bounds.top;
    return offset < bounds.height / 3 ? 'before' : offset > bounds.height * 2 / 3 ? 'after' : 'inside';
  }
  useEffect(() => {
    setCollapsed(previous => {
      const next = new Set(previous);
      let parent = findParent(editor.inspectionDocument.root, editor.selected.id);
      while (parent) { next.delete(parent.id); parent = findParent(editor.inspectionDocument.root, parent.id); }
      return next;
    });
  }, [editor.selected.id, editor.inspectionDocument.root]);
  function branch(node: UINode, depth: number, path = node.name): ReactNode {
    if (visible && !visible.has(node.id)) return null;
    const closed = !(shared && visible) && collapsed.has(node.id);
    const { label, color, icon } = appearance(node);
    const { skin, missing, count } = info(node);
    const dirty = editor.document.skinDrafts?.some(d => d.skin.id === node.skinBinding?.skinId);
    const title = [path, label, node.className, node.skinBinding && (missing ? '缺失 ' + node.skinBinding.skinId : '已绑定 ' + (skin?.name ?? '') + '，共 ' + (count ?? '…') + ' 处引用')].filter(Boolean).join(' · ');
    const position = dropTarget?.id === node.id ? dropTarget.position : null;
    return <div key={node.id} role="treeitem" aria-label={shared ? title : undefined} aria-selected={editor.selected.id === node.id} aria-expanded={node.children.length ? !closed : undefined}>
      <div className={`node-row${editor.selected.id === node.id ? ' selected' : ''}${position ? ` drop-${position}` : ''}`} style={shared ? { '--depth': depth, backgroundColor: color } as React.CSSProperties : { paddingLeft: 6 + depth * 18 }} title={shared ? title : `${node.name} · ${node.className}`}
        draggable={!editor.busy && node.id !== editor.document.root.id && renaming?.id !== node.id}
        onContextMenu={event => {
          event.preventDefault(); event.stopPropagation();
          if (editor.busy || !editor.select(node.id)) return;
          if (editor.strategy.nodes[node.className].category !== 'object' && !node.children.length) { setMenu(null); return; }
          setMenu({ parent: node, context: true, x: Math.max(8, Math.min(event.clientX, window.innerWidth - 208)), y: Math.max(8, Math.min(event.clientY, window.innerHeight - 288)) });
        }}
        onDragStart={event => { draggedId.current = node.id; editor.select(node.id); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', node.id); }}
        onDragEnd={() => { draggedId.current = null; setDropTarget(null); }}
        onDragOver={event => {
          event.stopPropagation();
          const next = dropPosition(event);
          const valid = !editor.busy && draggedId.current && nodeDropParent(editor.document, draggedId.current, node.id, next, editor.strategy);
          event.dataTransfer.dropEffect = valid ? 'move' : 'none';
          if (valid) event.preventDefault();
          setDropTarget(valid ? { id: node.id, position: next } : null);
        }}
        onDragLeave={event => { if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDropTarget(null); }}
        onDrop={event => {
          event.preventDefault(); event.stopPropagation();
          const id = draggedId.current, next = dropPosition(event);
          draggedId.current = null; setDropTarget(null);
          if (!editor.busy && id) editor.execute('拖拽节点', value => moveNode(value, id, node.id, next, editor.strategy));
        }}>
        <button className="node-expand" disabled={!node.children.length} aria-label={`${closed ? '展开' : '折叠'} ${node.name}`} onClick={() => setCollapsed(previous => { const next = new Set(previous); if (closed) next.delete(node.id); else next.add(node.id); return next; })}>{node.children.length ? closed ? '▸' : '▾' : ''}</button>
        {renaming?.id === node.id
          ? <div className="node-select node-renaming"><NodeIcon name={shared ? icon : node.className} /><input ref={renameInput} aria-label={`重命名节点 ${node.name}`} value={renaming.value} onChange={event => setRenaming({ ...renaming, value: event.target.value })} onBlur={() => {
            if (renameCancelled.current) { renameCancelled.current = false; return; }
            commitRename();
          }} onKeyDown={event => {
            if (event.key === 'Enter') event.currentTarget.blur();
            else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); renameCancelled.current = true; setRenaming(null); }
          }} /></div>
          : <button className="node-select" aria-label={`选择节点 ${node.name}`} onClick={() => editor.select(node.id)} onDoubleClick={() => beginRename(node)}><NodeIcon name={shared ? icon : node.className} /><span style={shared && node.properties.Visible === false ? { opacity: .55 } : undefined}>{node.name}</span></button>}
        {shared && node.properties.Visible === false && <EyeOff size={12} />}
        {shared && node.editorRole && <small>◇图标</small>}
        {shared && node.skinBinding && <button className={'skin-badge' + (missing ? ' missing' : '')} aria-label={title}
          onPointerDown={event => event.stopPropagation()} onMouseDown={event => event.preventDefault()} onDragStart={event => event.preventDefault()} onClick={() => openSkin(node)}>
          {missing ? <TriangleAlert size={14} /> : <Palette size={14} />}<span>{missing ? '缺失' : '皮肤'}</span>{dirty && '•'}</button>}
        {editor.strategy.nodes[node.className].category !== 'component' && <button disabled={editor.busy} className="node-add-child" aria-label={`为 ${node.name} 添加子节点`} title="添加子节点" aria-haspopup="menu" aria-expanded={menu?.parent.id === node.id} onClick={event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          setMenu({ parent: node, x: Math.max(8, Math.min(bounds.right, window.innerWidth - 208)), y: Math.max(8, Math.min(bounds.bottom, window.innerHeight - 288)) });
        }}>+</button>}
      </div>
      {!closed && node.children.length > 0 && <div role="group">{node.children.map(child => branch(child, depth + 1, path + ' / ' + child.name))}</div>}
    </div>;
  }
  const addableNodes = menu ? Object.keys(editor.strategy.nodes).filter(name => editor.strategy.canParent(menu.parent, editor.strategy.createNode(name))) : [];
  function setBranchExpanded(node: UINode, expanded: boolean, recursive: boolean) {
    setCollapsed(previous => {
      const next = new Set(previous);
      for (const target of recursive ? allNodes(node) : [node]) {
        if (expanded) next.delete(target.id); else if (target.children.length) next.add(target.id);
      }
      if (expanded && !recursive) for (const child of node.children) if (child.children.length) next.add(child.id);
      return next;
    });
    setMenu(null);
  }
  return <>
    {conversion && <dialog className="skin-dialog" ref={el => { if (el && !el.open) el.showModal(); }} onCancel={() => setConversion(undefined)}>
      <h3>将装饰组制为皮肤 · {conversion.skin.name}</h3>
      <p>{conversion.skin.size.width} × {conversion.skin.size.height} · 替换后仅保留一个 ImageLabel 图标宿主。</p>
      <p>以下图层将移入皮肤，脚本路径可能失效。请确认没有动态图片、动作或外部引用。</p>
      {conversion.paths.map((p, i) => <div key={i}>{p}</div>)}
      {!!conversion.risks.length && <p>可能外溢，仅可创建副本：{conversion.risks.join('、')}</p>}
      <button autoFocus onClick={() => { editor.execute('创建装饰皮肤', () => conversion.apply(false)); setConversion(undefined); }}>只创建副本</button>
      <button disabled={!!conversion.risks.length} onClick={() => { editor.execute('装饰组转为皮肤', () => conversion.apply(true)); setConversion(undefined); }}>确认替换并绑定</button>
      <button onClick={() => setConversion(undefined)}>取消</button>
    </dialog>}
    <h2><Layers3 size={16} />节点树<input className="node-tree-search" type="search" aria-label="搜索节点名称" placeholder={shared ? '名称或类型' : '搜索节点名称'} value={search} onChange={event => { rememberScroll(); setSearch(event.target.value); setMenu(null); }} onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setSearch(''); } }} /></h2>
    <fieldset className="editor-fields" disabled={editor.inspectionBusy}>
      {shared && <select className="skin-filter" aria-label="筛选皮肤" value={filter} onChange={e => { rememberScroll(); setFilter(e.target.value); }}>
        <option value="">全部节点</option><option value="bound">已绑皮肤</option><option value="missing">引用异常</option>
      </select>}
      <div ref={tree} className={shared ? 'semantic-tree' : undefined} role="tree" aria-label={editor.strategy.mode === 'eggy' ? '蛋仔节点' : shared ? 'Mini 节点' : 'Roblox 节点'}>{branch(editor.inspectionDocument.root, 0)}</div>
      {visible?.size === 0 && <p role="status">没有匹配的节点</p>}
      {menu && <div ref={menuElement} className="node-add-menu" role="menu" aria-label={menu.context ? '节点操作' : '添加子节点'} style={{ left: menu.x, top: menu.y }}
        onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setMenu(null); } }}
        onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setMenu(null); }}>
        {menu.context && editor.strategy.mode === 'mini' && ['Frame', 'ImageLabel'].includes(menu.parent.className) && <button role="menuitem" onClick={() => {
          try { setConversion(decorationSkin(editor.document, menu.parent, editor.imageAssets)); }
          catch (error) { window.alert(String(error)); }
          setMenu(null);
        }}>将装饰组制为皮肤…</button>}
        {menu.context && canBind(editor, menu.parent) && <button role="menuitem" onClick={() => openSkin(menu.parent)}>工程皮肤…</button>}
        {menu.context && shared && ['ImageLabel', 'EUIImage'].includes(menu.parent.className) && <button role="menuitem" onClick={() => toggleRole(editor, menu.parent)}>设为{menu.parent.editorRole ? '普通图片' : '图标'}</button>}
        {menu.context && editor.strategy.mode !== 'eggy' && editor.strategy.nodes[menu.parent.className].category === 'object' && <button role="menuitem" autoFocus onClick={() => { setBaking(menu.parent); setMenu(null); }}>烘焙为图片…</button>}
        {menu.context && menu.parent.children.length > 0 && <>
          <button role="menuitem" onClick={() => setBranchExpanded(menu.parent, true, true)}>展开子节点(递归)</button>
          <button role="menuitem" onClick={() => setBranchExpanded(menu.parent, true, false)}>展开子节点</button>
          <button role="menuitem" onClick={() => setBranchExpanded(menu.parent, false, true)}>收起子节点(递归)</button>
          <button role="menuitem" onClick={() => setBranchExpanded(menu.parent, false, false)}>收起子节点</button>
        </>}
        {!menu.context && addableNodes.map((name, index) => <button key={name} role="menuitem" autoFocus={index === 0} onClick={() => {
          editor.add(name, menu.parent.id); setMenu(null);
        }}><NodeIcon name={name} />{name}</button>)}
      </div>}
    </fieldset>
    {baking && <BakeImageDialog editor={editor} node={baking} onClose={() => setBaking(null)} />}
  </>;
}

function NumberInput({ value, onChange, label, definition, disabled }: { value: number; onChange: (value: number) => void; label: string; definition?: PropertyDefinition; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input type="number" aria-label={label} disabled={disabled} min={definition?.min} max={definition?.max} step={definition?.integer ? 1 : 'any'} value={draft ?? value} onChange={event => setDraft(event.target.value)} onBlur={event => {
    const next = event.target.valueAsNumber;
    if (Number.isFinite(next)) onChange(next);
    setDraft(null);
  }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
}
function StringInput({ value, onChange, label, disabled, robux }: { robux?: boolean; value: string; onChange: (value: string) => void; label: string; disabled?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const field = <input ref={input} aria-label={label} disabled={disabled} value={draft ?? value} onChange={event => setDraft(event.target.value)} onBlur={event => { onChange(event.target.value); setDraft(null); }} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }} />;
  if (!robux || (label !== 'Text' && label !== 'PlaceholderText')) return field;
  return <div>
    {field}
    <button type="button" disabled={disabled} title="在光标处插入 Robux 字符 U+E002，可随 TextSize 缩放" onMouseDown={event => event.preventDefault()} onClick={() => {
      const field = input.current!;
      const start = field.selectionStart ?? field.value.length, end = field.selectionEnd ?? start;
      onChange(`${field.value.slice(0, start)}\uE002${field.value.slice(end)}`);
      setDraft(null);
      requestAnimationFrame(() => { field.focus(); field.setSelectionRange(start + 1, start + 1); });
    }}>插入 Robux 图标</button>
  </div>;
}
const autoSizeLabels: Record<string, string> = { IsAutoSize: '自动调整大小', NONE: '固定尺寸', BOTH: '自动宽高', HEIGHT: '自动高度', SHRINK: '缩小文字' };

function PropertyField({ name, definition, value, change, disabled, robux, list }: { list?: boolean; robux: boolean; name: string; definition: PropertyDefinition; value: PropertyValue; change: (value: PropertyValue) => void; disabled: boolean }) {
  const labels = list ? listLabels : name === 'IsAutoSize' ? autoSizeLabels
    : !robux && (name === 'Font' || name === 'ButtonTextFont') ? eggyFonts : undefined;
  let input: ReactNode;
  if (definition.kind === 'boolean') input = <input type="checkbox" aria-label={name} checked={value as boolean} disabled={disabled} onChange={event => change(event.target.checked)} />;
  else if (definition.kind === 'enum') input = <select aria-label={name} value={value as string} disabled={disabled} onChange={event => change(event.target.value)}>{definition.choices!.map(choice => <option key={choice} value={choice}>{labels?.[choice] ? labels[choice] + ' · ' : ''}{choice}</option>)}</select>;
  else if (definition.kind === 'padding') input = <div className="property-parts">{['左','右','上','下'].map((side,i) =>
    <label key={side}><span>{side}</span><NumberInput label={'Padding.' + side} definition={{kind:'number',value:0,min:0}}
      value={(value as number[])[i]} disabled={disabled} onChange={next => change((value as number[]).map((v,j) => j === i ? next : v))}/></label>)}</div>;
  else if (definition.kind === 'number') input = <NumberInput label={name} value={value as number} definition={definition} disabled={disabled} onChange={change} />;
  else if (definition.kind === 'color') input = <input type="color" aria-label={name} value={value as string} disabled={disabled} onChange={event => change(event.target.value)} />;
  else if (definition.kind === 'colors') {
    const stops = value as string[];
    input = <div className="property-parts" style={{ flexWrap: 'wrap' }}>{stops.map((stop, index) =>
      <input key={index} type="color" aria-label={name + '.' + index} value={stop} disabled={disabled}
        onChange={event => change(stops.map((v, i) => index === i ? event.target.value : v))} />
    )}</div>;
  }
  else if (['vector', 'udim', 'udim2'].includes(definition.kind)) {
    const fields = definition.kind === 'udim2' ? ['x.scale', 'x.offset', 'y.scale', 'y.offset'] : definition.kind === 'udim' ? ['scale', 'offset'] : ['x', 'y'];
    input = <div className="property-parts">{fields.map(field => {
      const [axis, component] = field.split('.');
      const number = component ? (value as UDim2)[axis as 'x' | 'y'][component as 'scale' | 'offset'] : (value as unknown as Record<string, number>)[axis];
      return <label key={field}><span>{field}</span><NumberInput label={`${name}.${field}`} definition={{ ...definition, integer: field === 'offset' || component === 'offset' }} value={number} disabled={disabled} onChange={next => {
        if (component) { const copy = structuredClone(value as UDim2); copy[axis as 'x' | 'y'][component as 'scale' | 'offset'] = next; change(copy); }
        else change({ ...value as UDim | Vector2, [axis]: next });
      }} /></label>;
    })}</div>;
  } else input = <StringInput robux={robux} label={name} value={value as string} disabled={disabled} onChange={change} />;
  return <div className="property-field"><span title={name}>{labels?.[name] ?? name}</span>{input}</div>;
}
function ListTemplates({ editor }: { editor: DocumentEditor }) {
  const node = editor.selected, root = editor.document.root, paths = nodePaths(root);
  const ids = node.miniList?.templateNodeIds ?? [], counts = node.miniList?.previewCounts ?? {};
  const candidates = allNodes(root).filter(n => n.properties.Size && !allNodes(node).includes(n) && !allNodes(n).some(c => c.className === 'UIList'));
  function update(keys: string[], values = counts) {
    editor.editNode(node.id, ({ miniList, ...current }) => keys.length ? { ...current, miniList: {
      templateNodeIds: keys, previewCounts: Object.fromEntries(keys.map(k => [k,values[k] ?? 1])),
    } } : current, '修改列表模板');
  }
  const options = candidates.filter(n => !ids.includes(n.id)).map(n => <option key={n.id} value={n.id}>{paths.get(n.id)}</option>);
  return <fieldset disabled={editor.runtime.active}>
    <legend>关联模板</legend>
    {ids.map((id,i) => <div key={id}>
      <select style={{maxWidth:'100%'}} value={id} aria-label={'模板 ' + (i+1)}
        onChange={e => update(ids.map(k => k === id ? e.target.value : k))}>
        <option value={id}>{paths.get(id) ?? id}</option>{options}
      </select>
      <div className="property-field"><span>预览数量</span><NumberInput label={'预览数量 ' + (i+1)} value={counts[id] ?? 1}
        definition={{kind:'number',value:1,min:0,integer:true}} disabled={false} onChange={n => update(ids,{...counts,[id]:n})}/></div>
      <button disabled={!i} onClick={() => { const keys = ids.slice(); keys.splice(i,1); keys.splice(i-1,0,id); update(keys); }}>上移</button>
      <button onClick={() => update(ids.filter(k => k !== id))}>移除</button>
    </div>)}
    <select style={{maxWidth:'100%'}} aria-label="添加模板" value="" onChange={e => update([...ids,e.target.value])}>
      <option value="" disabled>添加模板</option>{options}
    </select>
    <button disabled={!ids.length} onClick={() => update([])}>清空</button>
    <button onClick={() => editor.editNode(node.id, current => {
      const properties = { ...current.properties };
      for (const [key,value] of Object.entries(editor.strategy.createNode('UIList').properties))
        if (!Object.hasOwn(editor.strategy.nodes.Frame.properties,key)) properties[key] = value;
      return { ...current, properties };
    })}>恢复列表默认属性</button>
  </fieldset>;
}
const adaptLabels = { Left: '左', Right: '右', Bottom: '下', Top: '上', AnchorX: '锚点 X', AnchorY: '锚点 Y' };
function EggyTemplates({ editor }: { editor: DocumentEditor }) {
  const node = editor.selected, root = editor.document.root, paths = eggyPaths(root);
  const ids = node.eggyList?.templateNodeIds ?? [], counts = node.eggyList?.previewCounts ?? {};
  const children = new Set(allNodes(node));
  function update(keys: string[], values = counts) {
    editor.editNode(node.id, ({ eggyList, ...rest }) => keys.length ? { ...rest, eggyList: {
      templateNodeIds: keys, previewCounts: Object.fromEntries(keys.map(k => [k, values[k] ?? 0])),
    } } : rest, '修改蛋仔列表模板');
  }
  return <fieldset><legend>外部隐藏模板</legend>
    {ids.map((id, i) => <div key={id}>
      <div>{paths.get(id)}</div>
      <div className="property-field"><span>预览数量</span>
        <NumberInput label={'预览数量 ' + (i+1)} value={counts[id] ?? 0}
          definition={{kind:'number',value:0,min:0,integer:true}} onChange={n => update(ids,{...counts,[id]:n})}/></div>
      <button disabled={!i} onClick={() => { const keys = ids.slice(); keys.splice(i,1); keys.splice(i-1,0,id); update(keys); }}>上移</button>
      <button onClick={() => update(ids.filter(key => key !== id))}>解除关联</button>
    </div>)}
    <select style={{maxWidth:'100%'}} aria-label="添加隐藏模板" value="" onChange={e => update([...ids,e.target.value])}>
      <option value="" disabled>添加隐藏模板</option>
      {allNodes(root).filter(n => n.properties.Visible === false && n.properties.Size && !ids.includes(n.id)
        && !children.has(n) && !allNodes(n).some(child => child.id === node.id))
        .map(n => <option key={n.id} value={n.id}>{paths.get(n.id)}</option>)}
    </select>
  </fieldset>;
}

function EggyConstraints({ editor }: { editor: DocumentEditor }) {
  const node = editor.selected, p = node.properties;
  return <details className="eggy-adapt" open>
    <summary>自适应布局</summary>
    {(['x', 'y'] as const).map(axis => {
      const keys = axes[axis];
      return <div key={axis}>
        <div className="adapt-preset">
          <strong>{axis === 'x' ? '水平' : '垂直'}</strong>
          {!editor.runtime.active && (axis === 'x' ? ['靠左', '靠右', '居中', '拉伸', '自由'] : ['靠下', '靠上', '居中', '拉伸', '自由']).map((label, index) =>
            <button key={label} aria-label={(axis === 'x' ? '水平' : '垂直') + label} onClick={() => editor.editNode(node.id, current => {
              const properties = { ...current.properties };
              keys.forEach((key, i) => {
                properties[key + 'AdaptMode'] = index === i || (index === 3 && i < 2) ? 1 : 0;
                properties[key + 'Adaption'] = i === 2 ? 50 : 0;
              });
              return { ...current, properties };
            }, '设置' + label + '约束')}>{label}</button>)}
        </div>
        {keys.map((key, i) => {
          const mode = key + 'AdaptMode', value = key + 'Adaption';
          const percent = i === 2 || p[mode] === 2;
          return <div key={key} className="adapt-row">
            <span title={key}>{adaptLabels[key]}</span>
            <select aria-label={mode} title={mode} value={Number(p[mode])} onChange={e => editor.editProperty(node.id, mode, Number(e.target.value))}>
              <option value={0}>无</option>
              {i < 2 && <option value={1}>固定</option>}
              <option value={i === 2 ? 1 : 2}>比例</option>
            </select>
            <NumberInput label={value} disabled={!p[mode]} value={Number(p[value])} onChange={v => editor.editProperty(node.id, value, v)} />
            <span>{percent ? '%' : 'px'}</span>
          </div>;
        })}
        {!!p[keys[2] + 'AdaptMode'] && !!(p[keys[0] + 'AdaptMode'] || p[keys[1] + 'AdaptMode']) && <p className="property-note">此轴的边缘约束优先，锚点比例暂不生效。</p>}
      </div>;
    })}
  </details>;
}

function canBind(editor: DocumentEditor, node: UINode) {
  return editor.strategy.mode === 'mini' ? miniHosts.includes(node.className) :
    editor.strategy.mode === 'eggy' && ['EUIButton', 'EUIImage'].includes(node.className);
}
function toggleRole(editor: DocumentEditor, node: UINode) {
  editor.editNode(node.id, ({ editorRole, ...rest }) => editorRole ? rest : { ...rest, editorRole: 'icon' }, '图片用途');
}

type NodeProps = { editor: DocumentEditor; locateImage(library: string, id: string): void };

function ImageReference({ editor, field, locateImage }: NodeProps & { field: string }) {
  const node = editor.selected;
  const pageKey = node.imageFields?.[field];
  const resource = editor.document.root.imageResources?.find(item => item.key === pageKey);
  const original = node.assetBindings?.find(item => item.field === field);
  const output = node.skinBinding?.images.find(item => item.field === field);
  const key = pageKey ?? original?.key ?? output?.key;
  if (!key) return null;
  const assetId = resource?.kind === 'image' ? resource.assetId : original?.assetId;
  const skinId = resource?.kind === 'skin' ? resource.skinId : node.skinBinding?.skinId;
  const imageId = resource?.kind === 'skin' ? resource.imageId : output?.imageId;
  const asset = assetId ? editor.imageAssets.find(item => item.id === assetId) : undefined;
  const skin = imageId ? editor.skinLibrary?.entries.find(item => item.skin.id === skinId)?.skin : undefined;
  const image = skin?.images.find(item => item.id === imageId);
  const library = asset ? (asset.library === 'permanent' ? '永久图片' : '项目图片') : '程序图片';
  const id = asset ? asset.id : skin && image ? skin.id + '/' + image.id : undefined;
  const title = id ? `${library} · ${asset ? asset.name : skin?.name + ' · ' + image?.name}\n${id}` : '找不到图片来源 · ' + (assetId ?? imageId ?? key);
  return <div className="property-field">
    <span>{field}</span>
    <div className="image-reference" title={title}>
      <input readOnly aria-label={field} value={key} />
      <button type="button" aria-label={`定位 ${field} 图片`} disabled={!id} onClick={() => id && locateImage(library, id)}>
        <Locate size={16} />
      </button>
    </div>
  </div>;
}

export function NodeProperties({ editor, locateImage }: NodeProps) {
  const node = editor.selected, parent = findParent(editor.inspectionDocument.root, node.id);
  const layout = parent && (editor.strategy.mode === 'eggy' ? layoutOwner(editor.inspectionDocument.root, parent) : layoutComponent(parent));
  const descendants = new Set(allNodes(node).map(value => value.id));
  const parents = allNodes(editor.inspectionDocument.root).filter(value => !descendants.has(value.id) && editor.strategy.canParent(value, node, node.id));
  return <fieldset className="editor-fields property-list" disabled={editor.inspectionBusy} key={`${node.id}-${editor.runtime.active}`}>
    {editor.runtime.active && <p className="property-note">运行属性仅临时生效，停止或重置后恢复，不保存。</p>}
    <div className="property-field"><span>界面名称</span><StringInput disabled={editor.runtime.active} label="界面名称" value={editor.document.name} onChange={name => editor.execute('修改界面名称', document => renameCanvas(document, name))} /></div>
    <div className="property-field"><span>节点名称</span><StringInput label="节点名称" value={node.name} onChange={name => editor.editProperty(node.id, 'Name', name)} /></div>
    <p className="property-note">{node.className} · <span title={node.id}>{node.id.slice(0, 8)}</span></p>
    {editor.strategy.mode !== 'roblox' && ['ImageLabel', 'EUIImage'].includes(node.className) && <label className="property-field">用途<select disabled={editor.runtime.active} value={node.editorRole ?? ''} onChange={() => toggleRole(editor, node)}>
      <option value="">普通图片</option><option value="icon">图标</option></select></label>}
    {editor.strategy.mode === 'mini' && canBind(editor, node) && <SkinPanel editor={editor} field={PropertyField} />}
    {parent && <div className="property-field"><span>父节点</span><select disabled={editor.runtime.active} aria-label="父节点" value={parent.id} onChange={event => editor.reparent(event.target.value)}>{parents.map(value => <option key={value.id} value={value.id}>{value.name} · {value.className}</option>)}</select></div>}
    {layout && editor.strategy.nodes[node.className].category === 'object' && <p className="property-note">位置由 {layout.className} 控制；网格同时控制尺寸。请调整 LayoutOrder 或父容器布局。</p>}
    {node.properties.AutomaticSize === true && <p className="property-note">{node.properties.AutoLayout
      ? '内容自动决定' + ((node.properties.FillDirection === 1) !== (node.className === 'EUIGridLayout' || !!node.properties.Wraps) ? '高度' : '宽度') + '，另一轴使用设定尺寸。'
      : 'AutoLayout 已关闭，需在运行时调用 ApplyLayout()。'}</p>}
    {editor.strategy.mode === 'eggy' && parent && <p className="property-note">左下原点，Y 向上。TouchEnabled 接收触摸，TouchDragEnabled 允许拖动，SwallowTouchEnabled 阻止下层响应。透明节点仍可挡住操作。</p>}
    {node.className === 'EUIListView' && !editor.runtime.active && <EggyTemplates editor={editor} />}
    {editor.strategy.mode === 'eggy' && (node.properties.Font || node.properties.ButtonTextFont) ?
      <p className="property-note">预览使用替代字体，所选字体在蛋仔编辑器中生效。</p> : null}
    {editor.strategy.mode === 'eggy' && parent && !layout && <EggyConstraints editor={editor} />}
    {node.className === 'UIList' && <ListTemplates editor={editor} />}
    {Object.entries(editor.strategy.nodes[node.className].properties).filter(([name]) => !Object.hasOwn(adaptFields, name)
      && (node.className !== 'UIList' || (name !== 'ColumnCount' || ['FLOW_HORIZONTAL','PAGINATION'].includes(String(node.properties.ScrollType)))
        && (name !== 'LineCount' || ['FLOW_VERTICAL','PAGINATION'].includes(String(node.properties.ScrollType))))).map(([name, definition]) =>
        editor.strategy.mode === 'eggy' && eggyFields.includes(name)
          ? <ImageReference key={name} editor={editor} field={name} locateImage={locateImage} />
          : <PropertyField list={node.className === 'UIList'} robux={editor.strategy.mode !== 'eggy'} key={name} name={name} definition={definition} value={node.properties[name] ?? definition.value} disabled={(name === 'Image' && !!node.imageAssetId) || (!!layout && editor.strategy.nodes[node.className].category === 'object' && (name === 'Position' || (name === 'Rotation' && editor.strategy.mode !== 'eggy') || (name === 'Size' && ['UIGridLayout', 'EUIGridLayout'].includes(layout.className))))} change={value => editor.editProperty(node.id, name, value)} />)}
    {editor.strategy.mode === 'eggy' && canBind(editor, node) && <SkinPanel editor={editor} field={PropertyField} />}
    {node.assetBindings?.map(({ assetId, key, field }) => {
      const asset = editor.imageAssets.find(a => a.id === assetId);
      return <div key={key} className="image-preview-tools">
        <p className="property-note">{key} · {field ?? '动态图片'} · {asset?.name ?? '原图缺失，请重新绑定'}</p>
        {!field && <button disabled={!asset} onClick={() => window.dispatchEvent(new CustomEvent('uie:configure-asset', { detail: assetId }))}>定位图片资产</button>}
        <button onClick={() => editor.editNode(node.id, current => {
          const { assetBindings, ...rest } = current;
          const remaining = assetBindings?.filter(b => b.key !== key);
          return remaining?.length ? { ...rest, assetBindings: remaining } : rest;
        }, '解除原图绑定')}>解除原图绑定</button>
      </div>;
    })}
    {node.imageAssetId && <div className="image-preview-tools"><p className="property-note">图片资产：{editor.imageAssets.find(a => a.id === node.imageAssetId)?.name ?? '资产库中缺失，使用已保存的 Roblox ID'}<br />实际 Roblox ID：{String(node.properties.Image) || '未配置'}</p>
      <button disabled={editor.runtime.active || !editor.imageAssets.some(a => a.id === node.imageAssetId)} onClick={() => window.dispatchEvent(new CustomEvent('uie:configure-asset', { detail: node.imageAssetId }))}>定位图片资产</button>
      <button disabled={editor.runtime.active} onClick={() => editor.editNode(node.id, current => { const { imageAssetId: _, ...rest } = current; return rest; }, '解除图片资产引用')}>解除资产引用</button></div>}
    {node.className.startsWith('Text') && <p className="property-note">AutoLocalize 控制 Roblox 自动翻译，默认开启，可取消勾选。App 不模拟翻译。字体使用本机替代字体预览，文字排版需在 Roblox 中确认。</p>}
    {node.className === 'UIGradient' && <p className="property-note">ColorStart/End 与 TransparencyStart/End 表示首尾两个关键点，后续导出对应 Roblox 序列。</p>}
    {node.className === 'CanvasGroup' && <p className="property-note">GroupColor3 使用浏览器颜色混合近似展示，最终颜色需在 Roblox 中确认。</p>}
    {node.className.startsWith('Image') && !node.imageAssetId && <p className="property-note">Image 保存 Roblox 资源 ID；本地预览从图片库查找，请从底部图片库应用素材。</p>}
  </fieldset>;
}
