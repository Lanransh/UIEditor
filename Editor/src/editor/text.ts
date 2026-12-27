import type { CSSProperties } from 'react';
import type { UIDocument, UINode } from '../shared/uiDocument';
import { auxiliary, defaultTextLimit } from './roblox';
import { canvasContentSize, layoutChildren } from './layout';

export function textFont(font: unknown): CSSProperties {
  const family = font === 'Arial' ? 'Roblox Arimo' : String(font).startsWith('Gotham') ? 'Roblox Montserrat' : 'Roblox Source Sans Pro';
  return { fontFamily: `'Roblox Symbols', '${family}', 'Microsoft YaHei', sans-serif`, fontWeight: font === 'GothamBold' ? 700 : 400, lineHeight: 1 };
}

let measure: HTMLDivElement | undefined;
export function snapshotFontSizes(snapshot: UIDocument) {
  const sizes: Record<string, number> = Object.create(null);
  function visit(node: UINode, width: number, height: number) {
    if (node.className.startsWith('Text')) {
      // Native auto sizing needs the original size when Lua replaces the title.
      sizes[node.id] = node.properties.IsAutoSize && node.properties.IsAutoSize !== 'NONE'
        ? miniBaseSize(node)
        : textFontSize(node, String(node.properties.Text || node.properties.PlaceholderText || ''), width, height);
    }
    if (!node.children.length) return;
    const content = canvasContentSize(node, width, height);
    const rects = layoutChildren(node, content.width, content.height);
    for (const child of node.children) {
      const rect = rects.get(child.id);
      if (rect) visit(child, rect.width, rect.height);
    }
  }
  visit(snapshot.root, snapshot.canvas.width, snapshot.canvas.height);
  return sizes;
}

function miniBaseSize(node: UINode) {
  const limits = auxiliary(node, 'UITextSizeConstraint')?.properties;
  return Math.max(Number(limits?.MinTextSize ?? 1), Math.min(Number(limits?.MaxTextSize ?? 100), Math.floor(Number(node.properties.TextSize))));
}

export function textFontSize(node: UINode, text: string, width: number, height: number): number {
  const mode = node.properties.IsAutoSize;
  if (mode === 'HEIGHT' || mode === 'BOTH') return miniBaseSize(node);
  const shrink = mode === 'SHRINK';
  if (!shrink && !node.properties.TextScaled) return Math.floor(node.properties.TextSize as number);
  const constraint = auxiliary(node, 'UITextSizeConstraint')?.properties ?? defaultTextLimit(node);
  const min = constraint ? constraint.MinTextSize as number : 1;
  const max = shrink ? miniBaseSize(node) : constraint ? constraint.MaxTextSize as number : 100;
  if (!measure) {
    measure = document.createElement('div');
    Object.assign(measure.style, { position: 'fixed', left: '-100000px', top: '0', visibility: 'hidden', pointerEvents: 'none', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' });
    document.body.append(measure);
  }
  Object.assign(measure.style, textFont(node.properties.Font), { width: `${Math.max(0, width)}px`, whiteSpace: shrink ? 'pre' : 'pre-wrap' });
  measure.textContent = text || '\u200b';
  let low = Math.ceil(min), high = Math.floor(max);
  while (low < high) {
    const size = Math.ceil((low + high) / 2);
    measure.style.fontSize = `${size}px`;
    if (measure.scrollWidth <= width && measure.getBoundingClientRect().height <= height) low = size;
    else high = size - 1;
  }
  return low;
}
