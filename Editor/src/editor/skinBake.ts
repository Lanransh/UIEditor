import { exactKeys, skinId } from '../shared/skinBinding';
import { allNodes, dim2, type Skin, type UINode } from '../shared/uiDocument';
import { studId, type ImageAsset } from '../shared/imageAssets';
import { robloxStrategy as strategy } from './roblox';

export const skinClasses = ['Frame', 'CanvasGroup', 'ImageLabel', 'TextLabel', 'UICorner', 'UIStroke', 'UIGradient',
  'UIPadding', 'UIScale', 'UIListLayout', 'UIGridLayout', 'UIAspectRatioConstraint', 'UISizeConstraint', 'UITextSizeConstraint'];

export function skinSize(width: number, height: number) {
  if (![width, height].every(n => Number.isInteger(n) && n >= 1 && n <= 4096)) throw new Error('皮肤尺寸必须是 1–4096 的整数。');
  return { width, height };
}

export function validateSkin(skin: Skin, assets?: ImageAsset[]) {
  exactKeys(skin, ['format', 'version', 'id', 'name', 'size', 'images']);
  if (skin.format !== 'ui-skin' || skin.version !== 1 || !Array.isArray(skin.images)) throw Error(`不支持的皮肤格式或版本 ${skin.format} v${skin.version}，需要 ui-skin v1。`);
  if (!skin.images.length) throw Error('皮肤需要至少一张图片。');
  skinId(skin.id);
  exactKeys(skin.size, ['width', 'height']);
  const { width, height } = skinSize(skin.size.width, skin.size.height);
  if (typeof skin.name !== 'string' || !skin.name.trim()) throw Error('请填写皮肤名。');
  const ids = new Set([skin.id]), names = new Set<string>();
  const images = skin.images.map(image => {
    exactKeys(image, ['id', 'name', 'root']);
    skinId(image.id);
    if (typeof image.name !== 'string' || !image.name.trim() || names.has(image.name)) throw Error('图片名为空或重复。');
    names.add(image.name);
    const { source } = skinFrame(image.root, width, height, assets);
    for (const { id } of [image, ...allNodes(source)]) {
      skinId(id);
      if (ids.has(id)) throw Error(`${skin.name} 重复 ID：${id}`);
      ids.add(id);
    }
    return { ...image, root: source };
  });
  return { ...skin, images };
}

export function skinFrame(root: UINode, width: number, height: number, library?: ImageAsset[]) {
  const size = skinSize(width, height);
  const input = strategy.createDocument('SkinPreview');
  const wrapper = strategy.createNode('Frame');
  Object.assign(wrapper.properties, { Size: dim2(width, height), BackgroundTransparency: 1, ClipsDescendants: true });
  wrapper.children.push(root);
  input.root.children.push(wrapper);
  const document = strategy.validate(input);
  const source = document.root.children[0].children[0];
  if (strategy.nodes[source.className].category !== 'object') throw new Error('皮肤根必须是可绘制节点。');
  const available = new Map(library?.map(asset => [asset.id, asset]));
  const assets = new Map<string, ImageAsset>();
  for (const node of allNodes(source)) {
    if (!skinClasses.includes(node.className)) throw new Error(`皮肤不支持 ${node.name} (${node.className})。`);
    if (node.className !== 'ImageLabel') continue;
    const id = node.imageAssetId;
    if (node.properties.Image || !id || (/[\\/:]/.test(id) && id !== studId && !/^builtin:roblox:(stud|placeholder|close)$/.test(id))) throw new Error(`${node.name} 请使用本地图片资产 ID。程序贴图中给 ImageLabel 传 imageAssetId，Image 留空。`);
    if (library) {
      const asset = available.get(id);
      if (!asset?.previewImage.dataUrl) throw new Error(`${node.name} 缺少本地图片 ${id}。`);
      assets.set(id, { ...asset, robloxId: '' });
    }
  }
  const rect = strategy.layout(document.root.children[0], width, height).get(source.id);
  const fillsCanvas = rect && !source.properties.Rotation && rect.x === 0 && rect.y === 0 && rect.width * rect.scale === width && rect.height * rect.scale === height;
  return { document, source, rect, assets: [...assets.values()], config: { nodeId: wrapper.id, skinRootId: fillsCanvas ? source.id : undefined, ...size } };
}
