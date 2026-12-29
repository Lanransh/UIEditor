import { findParent, type UIDocument, type UINode, type Vector2 } from '../shared/uiDocument';
import type { PropertyDefinition } from './strategy';

export const eggyCanvases = [
  { width: 1920, height: 1080 }, { width: 2340, height: 1080 },
  { width: 1920, height: 1440 }, { width: 1920, height: 2254 },
  { width: 1080, height: 1920 }, { width: 1280, height: 720 },
  { width: 2280, height: 1080 }, { width: 2282, height: 1080 },
];

export const axes = { x: ['Left', 'Right', 'AnchorX'], y: ['Bottom', 'Top', 'AnchorY'] } as const;
export const adaptFields: Record<string, PropertyDefinition> = {};
for (const key of Object.values(axes).flat()) {
  adaptFields[key + 'AdaptMode'] = { kind: 'number', value: 0, min: 0, max: key.startsWith('Anchor') ? 1 : 2, integer: true };
  adaptFields[key + 'Adaption'] = { kind: 'number', value: 0 };
}

export function adaptedDocument(doc: UIDocument, canvas = doc.canvas): UIDocument {
  if (doc.format !== 'eggy-ui') return doc;
  function visit(node: UINode, parentSize: Vector2, managed: boolean, tableRow: boolean, parentIsCanvas = false): UINode {
    const p = node.properties;
    const position = { ...p.Position as Vector2 }, size = { ...p.Size as Vector2 };
    if (node !== doc.root && !managed) {
      for (const axis of ['x', 'y'] as const) {
        const [near, far, anchor] = axes[axis];
        const length = parentSize[axis], pivot = (p.Anchor as Vector2)[axis];
        const margin = (key: string) => Number(p[key + 'Adaption']) * (p[key + 'AdaptMode'] === 2 ? length / 100 : 1);
        if (p[near + 'AdaptMode']) {
          if (p[far + 'AdaptMode']) size[axis] = Math.max(0, length - margin(near) - margin(far));
          position[axis] = margin(near) + pivot * size[axis];
        } else if (p[far + 'AdaptMode']) {
          position[axis] = length - margin(far) - (1 - pivot) * size[axis];
        } else if (p[anchor + 'AdaptMode']) {
          position[axis] = length * Number(p[anchor + 'Adaption']) / 100;
        } else if (parentIsCanvas) {
          position[axis] += (length - (axis === 'x' ? doc.canvas.width : doc.canvas.height)) / 2;
        }
      }
    }
    const childSize = node === doc.root ? parentSize : p.AutoLayout && p.CellSize ? p.CellSize as Vector2 : size;
    const auto = tableRow || !!p.AutoLayout || node.className === 'EUIListView';
    const children = node.children.map(child => visit(child, childSize, auto, node.className === 'EUITableLayout' && !!p.AutoLayout, node === doc.root));
    return { ...node, children, properties: node === doc.root ? p : { ...p, Position: position, Size: size } };
  }
  return { ...doc, canvas, root: visit(doc.root, { x: canvas.width, y: canvas.height }, false, false) };
}

// Keep the constraints consistent with a manual drag or a numeric position edit.
export function updateMargins(doc: UIDocument, node: UINode, design = doc.canvas) {
  const parent = findParent(doc.root, node.id);
  if (!parent) return node;
  const bounds = parent === doc.root ? { x: doc.canvas.width, y: doc.canvas.height } : parent.properties.Size as Vector2;
  const position = { ...node.properties.Position as Vector2 };
  const p: UINode['properties'] = { ...node.properties, Position: position };
  for (const axis of ['x', 'y'] as const) {
    const [near, far, anchor] = axes[axis];
    const pos = (p.Position as Vector2)[axis], size = (p.Size as Vector2)[axis];
    const start = pos - (p.Anchor as Vector2)[axis] * size;
    const write = (key: string, pixels: number, percent: boolean) => {
      if (p[key + 'AdaptMode'] && (!percent || bounds[axis])) p[key + 'Adaption'] = percent ? pixels * 100 / bounds[axis] : pixels;
    };
    write(near, start, p[near + 'AdaptMode'] === 2);
    write(far, bounds[axis] - start - size, p[far + 'AdaptMode'] === 2);
    if (!p[near + 'AdaptMode'] && !p[far + 'AdaptMode']) write(anchor, pos, true);
    if (parent === doc.root && !axes[axis].some(key => p[key + 'AdaptMode'])) {
      position[axis] -= (bounds[axis] - (axis === 'x' ? design.width : design.height)) / 2;
    }
  }
  return { ...node, properties: p };
}
