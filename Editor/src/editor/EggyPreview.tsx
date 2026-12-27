import { useEffect, useId, useMemo, useState } from 'react';
import { channels } from './appearance';
import { withoutListSession } from './miniList';
import { allNodes, type UIDocument } from '../shared/uiDocument';
import type { SkinRender } from '../shared/skinBinding';
import type { ImageAsset } from '../shared/imageAssets';
import type { PreviewRect } from './strategy';
import type { PointerEvent } from 'react';
import type { UINode, Vector2 } from '../shared/uiDocument';
import { eggyLayout, eggySize, managed } from './eggy';

interface Props {
  renderSkin?: ((id: string, imageId: string, rect: PreviewRect, size?: { width: number; height: number }) => React.ReactNode) | null;
  renderLayer?: (node: UINode, field: string, rect: PreviewRect) => React.ReactNode;
  pressed?: string;
  design?: UIDocument;
  assets?: ImageAsset[];
  root: UINode;
  canvas: { width: number; height: number };
  selected?: UINode;
  running?: boolean;
  onDown?: (event: PointerEvent, node: UINode) => void;
  onResize?: (event: PointerEvent, node: UINode) => void;
}

export function useSkinImages(design?: UIDocument, assets?: ImageAsset[]) {
  const [ready, setReady] = useState<{ design: UIDocument; assets?: ImageAsset[]; images: SkinRender[]; error: string }>();
  const bound = design && allNodes(design.root).some(n => n.skinBinding || n.imageResources?.length);
  useEffect(() => {
    if (!design || !bound) { setReady(undefined); return; }
    let current = true;
    const frame = requestAnimationFrame(() => void window.imageAssets.skinImages(design.format === 'eggy-ui' ? design : withoutListSession(design)).then(result => {
      if (current) setReady({ design, assets, images: result.ok ? result.value : [], error: result.ok ? '' : result.error });
    }));
    return () => { current = false; cancelAnimationFrame(frame); };
  }, [design, assets, bound]);
  // Keep the last frame while refreshing, but screenshots must wait for the new one.
  const pending = !!bound && (ready?.design !== design || ready?.assets !== assets);
  const images = bound && ready?.design.id === design.id ? ready.images : [];
  return { images, pending, error: bound && !pending ? ready?.error : undefined };
}

export function EggyPreview({ renderSkin, canvas, root, selected, running, onDown, onResize, design, assets, pressed, renderLayer }: Props) {
  const prefix = useId();
  const { images, error, pending } = useSkinImages(renderSkin === undefined ? design : undefined, assets);
  const resources = useMemo(() => new Map(root.imageResources?.map(item => [item.key, item])), [root.imageResources]);
  const [offsets, setOffsets] = useState<Record<string, number>>({});
  const sources = useMemo(() => new Map(allNodes(root).map(n => [n.id, n])), [root]);
  function copies(list: UINode, width: number, height: number, owner: string): React.ReactNode {
    const config = list.eggyList;
    if (!config || running || renderLayer) return null;
    const vertical = list.properties.ScrollDirection === 1, gap = Number(list.properties.ItemsMargin);
    const length = vertical ? height : width, offset = offsets[owner] ?? 0;
    const output: React.ReactNode[] = [];
    let cursor = 0;
    for (const child of list.children) {
      const size = eggySize(child);
      cursor += (vertical ? size.y : size.x) + gap;
    }
    for (const id of config.templateNodeIds) {
      const source = sources.get(id), count = config.previewCounts?.[id] ?? 0;
      if (!source || !count) continue;
      const item = { ...source, properties: { ...source.properties, Visible: true } };
      const parent = { ...list, children: [item] };
      const rect = eggyLayout(parent, width, height).get(id)!;
      const step = (vertical ? rect.height : rect.width) + gap;
      const first = step > 0 ? Math.max(0, Math.floor((offset - cursor) / step) - 1) : 0;
      const end = step > 0 ? Math.min(count, Math.ceil((offset + length - cursor) / step) + 1) : count;
      if (end - first > 5000) return <span role="alert">模板过密，请调整间距或尺寸</span>;
      for (let i = first; i < end; i++) {
        const pos = { ...rect, [vertical ? 'y' : 'x']: cursor + i * step };
        output.push(children(parent, width, height, new Map([[id, pos]]), owner + '-' + i + '-'));
      }
      cursor += step * count;
    }
    if (output.length || cursor > 0) output.push(<div key="extent" style={{ position:'absolute', pointerEvents:'none',
      [vertical ? 'height' : 'width']: Math.max(0, cursor - gap), [vertical ? 'width' : 'height']: 1 }} />);
    return output;
  }
  function children(parent: UINode, width: number, height: number, table?: Map<string, PreviewRect>, copy = ''): React.ReactNode {
    const rects = table ?? eggyLayout(parent, width, height);
    return parent.children.map(node => {
      const p = node.properties, type = node.className;
      if (!p.Visible) return null;
      const rect = rects.get(node.id)!;
      const a = p.Anchor as Vector2, scale = p.Scale as Vector2, shadow = p.ShadowOffset as Vector2;
      const button = type === 'EUIButton', ring = type === 'EUIProgressTimer', bar = type === 'EUILoadingBar';
      const has = (key: string) => p[key] || (renderSkin && (node.imageFields?.[key] || node.skinBinding?.images.some(i => i.field === key))) || node.assetBindings?.some(b => b.field === key) || images.some(img => img.node === node.id && img.field === key);
      const field = button ? p.Disabled && has('DisableImage') ? 'DisableImage' : !p.Disabled && pressed === node.id && has('PressImage') ? 'PressImage' : 'NormalImage' : type === 'EUIClippingNode' ? 'ClippingImage' : type === 'EUIListView' ? 'BackgroundImage' : 'Image';
      const resource = renderSkin ? resources.get(node.imageFields?.[field] ?? '') : undefined;
      const binding = node.skinBinding;
      const item = binding?.images.find(i => i.field === field);
      const layer = resource?.kind === 'skin' ? renderSkin?.(resource.skinId, resource.imageId, rect, resource.size)
        : binding && item && renderSkin ? renderSkin(binding.skinId, item.imageId, rect)
        : renderLayer?.(node, field, rect);
      const raw = p[field];
      const original = resource?.kind === 'image' ? resource : node.assetBindings?.find(b => b.field === field);
      const png = (original && assets?.find(a => a.id === original.assetId)?.previewImage.dataUrl)
        ?? (!running ? images.find(img => img.node === node.id && img.field === field)?.png : undefined)
        ?? (running && typeof raw === 'string' && /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(raw) ? raw : undefined);
      const color = button ? (p.Disabled ? p.ButtonDisableColor : pressed === node.id ? p.ButtonPressColor : p.ButtonNormalColor)
        : type === 'EUIImage' ? p.Color : undefined;
      const tint = (png || layer) && typeof color === 'string' && color.toLowerCase() !== '#ffffff' ? channels(color) : null;
      const filterId = `${prefix}-tint-${copy}${node.id}`;
      const flip = `scale(${p.FlippedX ? -1 : 1}, ${p.FlippedY ? -1 : 1})`;
      const fill = png || layer ? '#000' : p.Color;
      const progress = bar ? `linear-gradient(to ${p.Direction ? 'left' : 'right'}, ${fill} ${p.Percent}%, ${png || layer ? 'transparent' : '#0002'} 0%)`
        : ring ? p.Direction ? `conic-gradient(transparent ${100 - Number(p.Percent)}%, ${fill} 0%)`
          : `conic-gradient(${fill} ${p.Percent}%, transparent 0%)` : undefined;
      const hint = type === 'EUIEffect' ? '特效 · ' + (p.Effect || '未配置') : (!png && original) ? '原图缺失' : '';
      const text = String(p.ButtonText || p.Text || p.PlaceHolderText || hint);
      const owner = copy + node.id;
      const scroll = type === 'EUIListView' && (running ? p.ScrollEnabled :
        !renderLayer && (!!node.eggyList || (p.ScrollEnabled && node.children.some(child => child.properties.AutomaticSize))));
      return <div key={owner} className="preview-node" data-node-id={copy ? undefined : node.id} data-template-source={copy ? node.id : undefined} data-class-name={type}
        onPointerDown={copy ? undefined : event => onDown?.(event, node)} style={{
          pointerEvents: copy ? 'none' : undefined,
          position: 'absolute', left: rect.x, top: rect.y, width: rect.width, height: rect.height,
          zIndex: Number(p.LocalZOrder), opacity: Number(p.Opacity),
          transformOrigin: `${a.x * 100}% ${(1 - a.y) * 100}%`,
          transform: `rotate(${p.Rotation}deg) scale(${scale.x}, ${scale.y})`,
          cursor: running ? p.TouchDragEnabled ? 'grab' : p.TouchEnabled ? 'pointer' : 'default' : undefined,
          outline: !running && !renderLayer && !text && !bar && !ring && !png && !layer && type !== 'EUIImage' ? '1px dashed #54778b88' : undefined,
        }}>
        {tint && <svg width="0" height="0" aria-hidden="true" style={{ position: 'absolute' }}><defs>
          <filter id={filterId} colorInterpolationFilters="sRGB" x="0" y="0" width="100%" height="100%">
            <feColorMatrix values={`${tint[0]} 0 0 0 0 0 ${tint[1]} 0 0 0 0 0 ${tint[2]} 0 0 0 0 0 1 0`} />
          </filter>
        </defs></svg>}
        <div data-eui-hit={copy ? undefined : node.id} data-eui-drag={p.TouchEnabled && p.TouchDragEnabled ? 'true' : undefined} style={{ position: 'absolute', inset: 0, overflow: 'hidden',
          opacity: type === 'EUIListView' ? Number(p.BackgroundOpacity ?? 1) : undefined,
          transform: flip, filter: tint ? `url("#${filterId}")` : undefined,
          background: layer ? undefined : button && !png ? String(color)
            : png ? `url("${png}") center / contain no-repeat`
            : type === 'EUIImage' ? String(p.Color) : type === 'EUIInputField' ? '#fff'
            : progress,
          maskImage: png || layer ? progress : undefined,
          borderRadius: ring ? '50%' : button && !png && !layer ? 10 : 0,
        }}>{layer}</div>
        {/* Keep captions and child nodes outside the image filter. */}
        {!!text && <div data-eui-text style={{ position: 'absolute', inset: 0, display: 'grid', overflow: 'hidden', pointerEvents: 'none', transform: flip,
          color: String(p.ButtonTextColor ?? (!p.Text && p.PlaceHolderTextColor || p.TextColor || '#233755')),
          fontSize: Number(p.ButtonTextFontSize ?? p.FontSize ?? 16), fontStyle: p.ItalicEnabled ? 'italic' : undefined,
          textShadow: p.ShadowEnabled ? `${shadow.x}px ${-shadow.y}px ${p.ShadowColor}` : undefined,
          // Paint the fill last so the outline cannot cover narrow Chinese strokes.
          paintOrder: 'stroke fill', whiteSpace: 'pre-wrap',
          WebkitTextStroke: p.OutlineEnabled ? `${2 * Number(p.OutlineWidth)}px ${p.OutlineColor}` : undefined,
          justifyItems: ['start', 'center', 'end'][Number(p.TextHorizontalAlignment ?? 1)],
          alignItems: ['start', 'center', 'end'][Number(p.TextVerticalAlignment ?? 1)],
          fontWeight: p.FontSize ? 700 : undefined,
        }}>{p.GradientEnabled ? <>
          {p.OutlineEnabled && <span aria-hidden style={{ gridArea: '1 / 1', color: 'transparent' }}>{text}</span>}
          <span style={{
          gridArea: '1 / 1', WebkitTextStroke: '0',
          backgroundImage: `linear-gradient(${180 - Number(p.GradientAngle)}deg, ${(p.GradientColors as string[]).join(',')})`,
          backgroundClip: 'text', color: 'transparent',
        }}>{text}</span></> : text}</div>}
        {(!!node.children.length || !!scroll) && <div key={running ? 'run' : 'design'} onScroll={!running && scroll ? e => {
          const value = p.ScrollDirection === 1 ? e.currentTarget.scrollTop : e.currentTarget.scrollLeft;
          setOffsets(old => ({...old, [owner]: value}));
        } : undefined} data-eui-scroll={scroll ? p.ScrollDirection === 1 ? 'y' : 'x' : undefined} style={{ position: 'absolute', inset: 0, scrollbarWidth: 'none', overflow: scroll ? 'auto' : p.ClippingEnabled ? 'hidden' : 'visible' }}>
          {children(node, rect.width, rect.height, !table && parent.className === 'EUITableLayout' && parent.properties.AutoLayout ? rects : undefined, copy)}
          {copies(node, rect.width, rect.height, owner)}
        </div>}
        {!copy && selected?.id === node.id && <div className="node-selection">{!(managed(parent) && parent.className === 'EUIGridLayout') &&
          <button className="node-resize" aria-label="拖动调整尺寸" onPointerDown={event => onResize?.(event, node)} />}</div>}
      </div>;
    });
  }
  return <>{!!root.properties.Visible && children(root, canvas.width, canvas.height)}
    {(pending || renderSkin === null) && <span hidden data-skin-pending />}
    {error && <div role="alert" data-skin-error>{error}</div>}</>;
}
