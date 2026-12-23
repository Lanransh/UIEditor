import type { PreviewRect } from './strategy';
import type { PointerEvent } from 'react';
import type { UINode, Vector2 } from '../shared/uiDocument';
import { eggyLayout, managed } from './eggy';
import studTile from '../assets/images/StudTile.png';

interface Props {
  root: UINode;
  canvas: { width: number; height: number };
  selected?: UINode;
  running?: boolean;
  onDown?: (event: PointerEvent, node: UINode) => void;
  onResize?: (event: PointerEvent, node: UINode) => void;
}

export function EggyPreview({ canvas, root, selected, running, onDown, onResize }: Props) {
  function children(parent: UINode, width: number, height: number, table?: Map<string, PreviewRect>) {
    const rects = table ?? eggyLayout(parent, width, height);
    return parent.children.map(node => {
      const p = node.properties, type = node.className;
      if (!p.Visible) return null;
      const rect = rects.get(node.id)!;
      const a = p.Anchor as Vector2, scale = p.Scale as Vector2, shadow = p.ShadowOffset as Vector2;
      const button = type === 'EUIButton', ring = type === 'EUIProgressTimer', bar = type === 'EUILoadingBar';
      const studs = type === 'EUIImage' && p.Image === 'builtin:eggy:stud';
      const hint = type === 'EUIEffect' ? '特效 · ' + (p.Effect || '未配置') : (!studs && p.Image && p.Image !== 'official://image/11017') || p.NormalImage || p.ClippingImage ? '资源占位' : '';
      const text = String(p.ButtonText || p.Text || p.PlaceHolderText || hint);
      const scroll = running && type === 'EUIListView' && p.ScrollEnabled;
      return <div key={node.id} className="preview-node" data-node-id={node.id} data-class-name={type}
        onPointerDown={event => onDown?.(event, node)} style={{
          position: 'absolute', left: rect.x, top: rect.y, width: rect.width, height: rect.height,
          zIndex: Number(p.LocalZOrder), opacity: Number(p.Opacity),
          transformOrigin: `${a.x * 100}% ${(1 - a.y) * 100}%`,
          transform: `rotate(${p.Rotation}deg) scale(${scale.x}, ${scale.y})`,
          cursor: running ? p.TouchDragEnabled ? 'grab' : p.TouchEnabled ? 'pointer' : 'default' : undefined,
          outline: !running && !text && !bar && !ring && type !== 'EUIImage' ? '1px dashed #54778b88' : undefined,
        }}>
        <div data-eui-hit={node.id} data-eui-drag={p.TouchEnabled && p.TouchDragEnabled ? 'true' : undefined} style={{ position: 'absolute', inset: 0, display: 'grid', overflow: 'hidden',
          transform: `scale(${p.FlippedX ? -1 : 1}, ${p.FlippedY ? -1 : 1})`,
          background: button ? String(p.Disabled ? p.ButtonDisableColor : p.ButtonNormalColor)
            : studs ? `url("${studTile}") repeat 0 0 / 40px 40px`
            : type === 'EUIImage' ? String(p.Color) : type === 'EUIInputField' ? '#fff'
            : bar ? `linear-gradient(to ${p.Direction ? 'left' : 'right'}, ${p.Color} ${p.Percent}%, #0002 0%)`
            : ring ? p.Direction ? `conic-gradient(transparent ${100 - Number(p.Percent)}%, ${p.Color} 0%)`
              : `conic-gradient(${p.Color} ${p.Percent}%, transparent 0%)` : undefined,
          borderRadius: ring ? '50%' : button ? 10 : 0,
          color: String(p.ButtonTextColor ?? (!p.Text && p.PlaceHolderTextColor || p.TextColor || '#233755')),
          fontSize: Number(p.ButtonTextFontSize ?? p.FontSize ?? 16), fontStyle: p.ItalicEnabled ? 'italic' : undefined,
          textShadow: p.ShadowEnabled ? `${shadow.x}px ${-shadow.y}px ${p.ShadowColor}` : undefined,
          WebkitTextStroke: p.OutlineEnabled ? `${p.OutlineWidth}px ${p.OutlineColor}` : undefined, whiteSpace: 'pre-wrap',
          justifyItems: ['start', 'center', 'end'][Number(p.TextHorizontalAlignment ?? 1)],
          alignItems: ['start', 'center', 'end'][Number(p.TextVerticalAlignment ?? 1)],
          fontWeight: p.FontSize ? 700 : undefined,
        }}>{p.GradientEnabled ? <span style={{
          backgroundImage: `linear-gradient(${180 - Number(p.GradientAngle)}deg, ${(p.GradientColors as string[]).join(',')})`,
          backgroundClip: 'text', color: 'transparent',
        }}>{text}</span> : text}</div>
        {!!node.children.length && <div data-eui-scroll={scroll ? p.ScrollDirection === 1 ? 'y' : 'x' : undefined} style={{ position: 'absolute', inset: 0, scrollbarWidth: 'none', overflow: scroll ? 'auto' : p.ClippingEnabled ? 'hidden' : 'visible' }}>
          {children(node, rect.width, rect.height, !table && parent.className === 'EUITableLayout' && parent.properties.AutoLayout ? rects : undefined)}
        </div>}
        {selected?.id === node.id && <div className="node-selection">{!(managed(parent) && parent.className === 'EUIGridLayout') &&
          <button className="node-resize" aria-label="拖动调整尺寸" onPointerDown={event => onResize?.(event, node)} />}</div>}
      </div>;
    });
  }
  return <>{!!root.properties.Visible && children(root, canvas.width, canvas.height)}</>;
}
