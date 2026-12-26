import { dim2, updateNode, type UIDocument, type UINode } from '../shared/uiDocument';
import { hostSizes } from '../shared/skinBinding';
import type { ImageAsset } from '../shared/imageAssets';
import { cloneNode } from './commands';
import { layoutChildren } from './layout';
import { auxiliary, projectStrategy } from './roblox';
import { skinClasses, validateSkin } from './skinBake';

const retained = ['UIScale', 'UISizeConstraint', 'UIAspectRatioConstraint'];

function outline(node: UINode) {
  const stroke = auxiliary(node, 'UIStroke')?.properties;
  return node.properties.Visible && stroke?.Enabled && Number(stroke.Transparency) < 1 ? Number(stroke.Thickness) : 0;
}

export function decorationSkin(doc: UIDocument, node: UINode, assets: ImageAsset[]) {
  const size = hostSizes(doc).get(node.id);
  if (!size || !['Frame', 'ImageLabel'].includes(node.className)) throw Error('请选择静态容器或图片。');
  const root = cloneNode(node);
  const paths: string[] = [];
  const risks: string[] = [];
  function visit(layer: UINode, path: string, w: number, h: number) {
    if (!skinClasses.includes(layer.className) || layer.className === 'TextLabel' || layer.skinBinding || layer.miniAction)
      throw Error(path + ' 含动态内容、交互或不支持的图层。');
    if (layer.className === 'ImageLabel' && !layer.imageAssetId) throw Error(path + ' 需要静态本地图片资产。');
    if (layer.imageAssetId) layer.properties.Image = '';
    delete layer.editorRole;
    paths.push(path);
    const rects = layoutChildren(layer, w, h);
    for (const child of layer.children) {
      const r = rects.get(child.id);
      const name = path + ' / ' + child.name;
      const margin = r ? outline(child) * r.scale : 0;
      if (r && !layer.properties.ClipsDescendants && (child.properties.Rotation || r.x < margin || r.y < margin ||
        r.x + r.width * r.scale + margin > w || r.y + r.height * r.scale + margin > h)) risks.push(name);
      visit(child, name, r?.width ?? w, r?.height ?? h);
    }
  }
  root.children = root.children.filter(c => !retained.includes(c.className));
  Object.assign(root.properties, { Visible: true, Position: dim2(0, 0), AnchorPoint: { x: 0, y: 0 }, Rotation: 0,
    Size: { x: { scale: 1, offset: 0 }, y: { scale: 1, offset: 0 } } });
  if (outline(root) > 0) risks.push(root.name);
  visit(root, root.name, size.x, size.y);
  const imageId = crypto.randomUUID();
  const skin = validateSkin({ format: 'ui-skin', version: 1, id: crypto.randomUUID(), name: node.name,
    size: { width: size.x, height: size.y }, images: [{ id: imageId, name: '底图', root }] }, assets);
  const host = projectStrategy('mini').createNode('ImageLabel');
  host.id = node.id;
  host.name = node.name;
  host.editorRole = 'icon';
  host.skinBinding = { skinId: skin.id, images: [{ key: 'base', imageId }] };
  host.children = node.children.filter(c => retained.includes(c.className));
  for (const key of ['Position', 'Size', 'AnchorPoint', 'Rotation', 'Visible', 'ZIndex', 'LayoutOrder', 'ClipsDescendants'])
    host.properties[key] = node.properties[key];
  return { paths, risks, skin, apply(replace: boolean) {
    if (replace && risks.length) throw Error('图层可能外溢：' + risks.join('、'));
    return { ...doc, skinDrafts: [...(doc.skinDrafts ?? []), { skin, base: null }],
      root: replace ? updateNode(doc.root, node.id, () => host) : doc.root };
  } };
}
