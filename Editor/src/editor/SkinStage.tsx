import { useEffect, useMemo, useRef, useState } from 'react';
import { dim2, findParent, type UINode } from '../shared/uiDocument';
import { layoutChildren } from './layout';
import { isObject } from './roblox';
import { DocumentPreview, SkinArt } from './Canvas';
import { EggyPreview } from './EggyPreview';
import type { DocumentEditor } from './useDocumentEditor';

function Caption({ editor, width, height }: { editor: DocumentEditor; width: number; height: number }) {
  const { selected, strategy, imageAssets } = editor;
  const doc = useMemo(() => {
    const value = strategy.createDocument();
    const host = structuredClone(selected);
    delete host.skinBinding;
    delete host.assetBindings;
    delete host.imageAssetId;
    if (strategy.mode === 'mini') {
      host.children = host.children.filter(c => !['UICorner', 'UIStroke', 'UIGradient', 'UIScale', 'UIAspectRatioConstraint', 'UISizeConstraint'].includes(c.className));
      if (host.className !== 'TextButton') host.className = 'Frame';
      Object.assign(host.properties, { Visible: true, Rotation: 0, AnchorPoint: { x: 0, y: 0 }, Position: dim2(0, 0),
        Size: dim2(width, height), BackgroundTransparency: 1 });
    } else {
      Object.assign(host.properties, { Visible: true, Rotation: 0, Position: { x: 0, y: 0 }, Anchor: { x: 0, y: 0 },
        Scale: { x: 1, y: 1 }, Size: { x: width, y: height }, Image: '', NormalImage: '', PressImage: '', DisableImage: '' });
    }
    value.root.children = [host];
    return value;
  }, [selected, strategy, width, height]);
  return <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none' }}>
    {strategy.mode === 'mini' ? <DocumentPreview isolated document={doc} strategy={strategy} imageAssets={imageAssets} />
      : <EggyPreview canvas={{ width, height }} root={doc.root} renderLayer={n => n.id === selected.id ? <span /> : undefined} />}
  </div>;
}

export function SkinStage({ editor, root, layer, select, caption, background, zoom, pending, width, height }: {
  editor: DocumentEditor; root: UINode; layer: UINode; select(id: string): void;
  caption: boolean; background: string; zoom: number; pending: boolean; width: number; height: number;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(1);
  useEffect(() => {
    const observer = new ResizeObserver(([{ contentRect: rect }]) =>
      setFit(Math.max(.01, Math.min(2, (rect.width - 32) / width, (rect.height - 32) / height))));
    observer.observe(stage.current!);
    return () => observer.disconnect();
  }, [width, height]);
  const owner = isObject(layer) ? layer : findParent(root, layer.id);
  function targets(parent: UINode, w: number, h: number): React.ReactNode {
    const rects = layoutChildren(parent, w, h);
    return parent.children.filter(isObject).map(child => {
      const r = rects.get(child.id)!;
      if (!child.properties.Visible) return null;
      return <div key={child.id} title={child.name} onClick={e => { e.stopPropagation(); select(child.id); }}
        style={{ position: 'absolute', left: r.x, top: r.y, width: r.width, height: r.height, cursor: 'crosshair',
          transformOrigin: '0 0', transform: `scale(${r.scale}) translate(50%,50%) rotate(${child.properties.Rotation}deg) translate(-50%,-50%)`,
          outline: owner?.id === child.id ? '1px dashed #08766f' : undefined, zIndex: Number(child.properties.ZIndex) }}>
        {targets(child, r.width, r.height)}
      </div>;
    });
  }
  return <div ref={stage} className="skin-stage" style={{ background: background || undefined, height: '32vh', overflow: 'auto' }}>
    <div style={{ position: 'relative', width, height, zoom: zoom || fit }}>
      <div role="img" aria-label="皮肤预览" style={{ position: 'absolute', inset: 0 }}>
        <SkinArt root={root} width={width} height={height} assets={editor.imageAssets} />
      </div>
      {caption && <Caption editor={editor} width={width} height={height} />}
      {targets({ ...root, className: 'Frame', children: [root] }, width, height)}
    </div>
    {pending && <small>正在检查成图…</small>}
  </div>;
}
