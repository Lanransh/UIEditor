import { studId } from './imageAssets';
import { canvasContentSize, layoutChildren } from '../editor/layout';
import { allNodes, type Skin, type SkinBinding, type SkinDraft, type UIDocument, type UINode, type Vector2 } from './uiDocument';
import { eggyLayout } from '../editor/eggy';

export const miniHosts = ['Frame', 'ImageLabel', 'ImageButton', 'TextButton'];

export function hostSizes(document: UIDocument) {
  const mini = document.format !== 'eggy-ui';
  const round = mini ? Math.ceil : Math.round;
  const sizes = new Map<string, Vector2>();
  function visit(node: UINode, width: number, height: number) {
    sizes.set(node.id, { x: round(width), y: round(height) });
    if (!node.children.length) return;
    const content = canvasContentSize(node, width, height);
    const rects = mini ? layoutChildren(node, content.width, content.height) : eggyLayout(node, width, height);
    for (const child of node.children) {
      const rect = rects.get(child.id);
      if (rect) visit(child, rect.width, rect.height);
    }
  }
  visit(document.root, document.canvas.width, document.canvas.height);
  return sizes;
}

export function references(document: UIDocument, file: string | null) {
  const sizes = hostSizes(document);
  const rows: { file: string | null; documentId: string; path: string; nodeId: string; size: Vector2; binding: SkinBinding }[] = [];
  function visit(node: UINode, path: string) {
    if (node.skinBinding) rows.push({ file, documentId: document.id, path, nodeId: node.id, size: sizes.get(node.id)!, binding: node.skinBinding });
    for (const item of node.imageResources ?? []) if (item.kind === 'skin') {
      rows.push({file,documentId:document.id,path,nodeId:node.id,size:{x:item.size.width,y:item.size.height},
        binding:{skinId:item.skinId,images:[{imageId:item.imageId,key:item.key}]}});
    }
    node.children.forEach(child => visit(child, path + ' / ' + child.name));
  }
  visit(document.root, document.name);
  return rows;
}
export function fileReferences(doc: UIDocument, file: string | null) {
  const uses: { file: string | null; documentId: string; nodeId: string; path: string; assetId: string; key?: string }[] = [];
  for (const node of allNodes(doc.root)) {
    const row = { file, documentId: doc.id, nodeId: node.id, path: doc.name + ' / ' + node.name };
    if (node.imageAssetId) uses.push({ ...row, assetId: node.imageAssetId });
    for (const item of [...(node.assetBindings ?? []), ...(node.imageResources ?? [])]) {
      if ('assetId' in item) uses.push({ ...row, assetId: item.assetId, key: item.key });
    }
  }
  return uses;
}

export interface SkinLibrary { savedEntries?: SkinDraft[]; fileUses?: ReturnType<typeof fileReferences>; keys?: Record<string, string>; entries: SkinDraft[]; uses: ReturnType<typeof references>; errors: string[]; boundFile?: string }
export function workingReferences(document: UIDocument, library?: SkinLibrary) {
  return [...(library?.uses ?? []).filter(row => row.file !== library?.boundFile), ...references(document, null)];
}
export interface SkinRender { node: string; key: string; field?: string; png: string }

export function exactKeys(value: unknown, keys: string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
    Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw Error('皮肤字段无效。');
}
export function skinId(id: string) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(id) || /^(con|aux|nul|prn|com\d|lpt\d)$/i.test(id)) throw Error('皮肤或图片 ID 无效。');
}
export function checkBinding(node: UINode, binding = node.skinBinding) {
  if (binding !== undefined) {
    exactKeys(binding, ['skinId', 'images']);
    skinId(binding.skinId);
    if (!Array.isArray(binding.images) || !binding.images.length) throw Error('皮肤需要绑定至少一个键。');
  }
  if (node.assetBindings !== undefined && (!Array.isArray(node.assetBindings) || !node.assetBindings.length))
    throw Error('原图需要绑定至少一个键。');
  if (binding && miniHosts.includes(node.className)) {
    if (!Array.isArray(binding.images) || binding.images.length !== 1 || binding.images[0]?.key !== 'base')
      throw Error(node.name + ' 只能绑定一张 base 底图。');
    exactKeys(binding.images[0], ['imageId', 'key']);
    skinId(binding.images[0].imageId);
    if (node.imageAssetId || node.properties.Image) throw Error(node.name + ' 请先解除原图片绑定。');
    return;
  }
  const allowed = node.className === 'EUIButton' ? ['NormalImage', 'PressImage', 'DisableImage'] : node.className === 'EUIImage' ? ['Image'] : [];
  if (!allowed.length) throw Error('图片属性需要绑定按钮或图片。');
  const keys = new Set<string>(), fields = new Set<string>();
  for (const [id, items] of [['imageId', binding?.images], ['assetId', node.assetBindings]] as const) {
    for (const item of items ?? []) {
      exactKeys(item, item?.field === undefined ? [id, 'key'] : [id, 'key', 'field']);
      if ('imageId' in item) skinId(item.imageId);
      else if (typeof item.assetId !== 'string' || !item.assetId.trim() || item.assetId === studId || item.assetId.length > 160)
        throw Error(node.name + ' 图片资产 ID 无效。');
      checkKey(item.key, item.field);
    }
  }
  function checkKey(key: string, field?: string) {
    if (typeof key !== 'string' || !key.trim() || key.includes('\0') || key !== key.trim() || keys.has(key)) throw Error(`${node.name} 图片键为空或重复：${key}`);
    keys.add(key);
    if (field === undefined) return;
    if (!allowed.includes(field) || fields.has(field) || node.properties[field])
      throw Error(`${node.name}.${field} 不可用或有多个来源，请先解除原图片绑定。`);
    fields.add(field);
  }
}

export function checkReferences(root: UINode, skins: Skin[]) {
  for (const item of root.imageResources ?? []) if (item.kind === 'skin' &&
    !skins.find(s => s.id === item.skinId)?.images.some(i => i.id === item.imageId))
    throw Error(root.name + ' 缺少程序贴图：' + item.key);
  function visit(node: UINode, path: string) {
    const binding = node.skinBinding;
    if (binding) {
      checkBinding(node, binding);
      const skin = skins.find(s => s.id === binding.skinId);
      for (const image of binding.images) if (!skin?.images.some(i => i.id === image.imageId))
        throw Error(`${path} (${node.id}) / ${image.field ?? 'skinBinding'} / ${image.key} 缺少皮肤图片 ${binding.skinId}/${image.imageId}，请重新绑定。`);
    }
    node.children.forEach(child => visit(child, path + ' / ' + child.name));
  }
  visit(root, root.name);
}

export function copySkin(source: Skin, name: string) {
  const skin = structuredClone(source);
  skin.id = crypto.randomUUID();
  skin.name = name;
  const ids = new Map<string, string>();
  for (const image of skin.images) {
    const id = crypto.randomUUID();
    ids.set(image.id, id);
    image.id = id;
    for (const layer of allNodes(image.root)) layer.id = crypto.randomUUID();
  }
  return { skin, ids };
}
