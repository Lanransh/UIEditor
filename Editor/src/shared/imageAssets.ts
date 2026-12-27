import type { Result } from './project';
import type { UIDocument, UINode } from './uiDocument';
import builtins from '../assets/images/builtins.json';

export type ImageLibrary = 'permanent' | 'project';
export interface ImageAsset {
  id: string; platform: 'roblox' | 'eggy'; library: ImageLibrary;
  eggy?: { project: string; sha256: string; uri: string; path?: string; warning?: string };
  eggyBindings?: Record<string, string>;
  name: string; tags: string; previewImage: { name: string; dataUrl: string };
  robloxId: string;
  usage: 'image' | 'tile' | 'placeholder';
  folder?: string;
}
export interface ImageAssetUpdate { id: string; name: string; tags: string; robloxId: string; eggyUri?: string; sha256?: string; project?: string }
export interface BakePreviewConfig { mini?: 'layer'; nodeId: string; width: number; height: number }
export interface ImageAssetAPI {
  skins(drafts?: UIDocument['skinDrafts']): Promise<Result<import('./skinBinding').SkinLibrary>>;
  skinImages(document: UIDocument): Promise<Result<import('./skinBinding').SkinRender[]>>;
  renderSkin(root: UINode, width: number, height: number): Promise<Result<string>>;
  list(): Promise<Result<ImageAsset[]>>;
  import(library: ImageLibrary): Promise<Result<ImageAsset | null>>;
  importFile(library: ImageLibrary, file: File): Promise<Result<ImageAsset>>;
  bake(document: UIDocument, nodeId: string, name: string, width: number, height: number): Promise<Result<ImageAsset>>;
  update(value: ImageAssetUpdate): Promise<Result<ImageAsset[]>>;
  updateRobloxId(id: string, robloxId: string): Promise<Result<ImageAsset[]>>;
  openDirectory(id: string): Promise<Result<null>>;
  listFolders(): Promise<Result<string[]>>;
  createFolder(path: string): Promise<Result<string[]>>;
  move(id: string, folder: string): Promise<Result<ImageAsset[]>>;
  remove(id: string): Promise<Result<ImageAsset[] | null>>;
}
declare global { interface Window { imageAssets: ImageAssetAPI } }

export function normalizeRobloxId(value: unknown): string {
  if (typeof value !== 'string') throw new Error('Roblox ID 必须是字符串。');
  const text = value.trim();
  if (!text) return '';
  const match = /^(?:rbxassetid:\/\/)?([1-9][0-9]*)$/.exec(text);
  if (!match || match[1].length > 20) throw new Error('Roblox ID 请填写正整数或 rbxassetid://正整数。');
  return `rbxassetid://${match[1]}`;
}
export const studId = 'builtin:eggy:stud';
export const eggyFields = ['Image', 'NormalImage', 'PressImage', 'DisableImage', 'ClippingImage', 'BackgroundImage'];
export function eggyUri(value: string) {
  if (typeof value !== 'string' || (value && !/^(official:\/\/image\/[1-9]\d*|custom:\/\/[A-Za-z0-9_-]+)$/.test(value))) throw new Error('请填写 official://image/数字 或 custom://资源标识。');
  return value;
}
export function validateEggyImages(value: unknown, properties: object) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('蛋仔图片绑定无效。');
  for (const [key, item] of Object.entries(value)) {
    if (!eggyFields.includes(key) || !Object.hasOwn(properties, key) || !item || typeof item.project !== 'string'
      || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)
      || (item.id !== undefined && (typeof item.id !== 'string' || !item.id || item.id.length > 160))
      || (item.preview !== undefined && (typeof item.preview !== 'string' || !/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/.test(item.preview)))
      || Object.keys(item).some(k => !['id','project','sha256','uri','preview'].includes(k))) throw new Error('蛋仔图片绑定无效。');
    eggyUri(item.uri);
  }
}
export function applyImageAsset(node: UINode, asset: ImageAsset, defaults = true, field = eggyFields.find(k => Object.hasOwn(node.properties, k))): UINode {
  if (node.className.startsWith('EUI')) {
    if (!asset.eggy || !field || !eggyFields.includes(field) || !Object.hasOwn(node.properties, field)) throw new Error('选中的控件没有此图片属性。');
    const { project, sha256, uri } = asset.eggy;
    return { ...node, properties: { ...node.properties, [field]: asset.id === studId && node.className === 'EUIImage' ? studId : uri },
      eggyImages: { ...node.eggyImages, [field]: { id: asset.id, project, sha256, uri, preview: asset.previewImage.dataUrl } } };
  }
  if (!['ImageLabel', 'ImageButton'].includes(node.className)) throw new Error('图片资产只能应用到 ImageLabel 或 ImageButton。');
  return { ...node, imageAssetId: asset.id, properties: {
    ...node.properties, Image: asset.robloxId,
    ...(defaults ? { BackgroundTransparency: 1, ScaleType: asset.usage === 'tile' ? 'Tile' : 'Fit',
      ...(asset.usage === 'tile' ? { TileSize: { x: { scale: 0, offset: 27 }, y: { scale: 0, offset: 27 } } } : {}) } : {}),
  } };
}
export function resolveImageAssets(document: UIDocument, assets: ImageAsset[]): UIDocument {
  const index = new Map(assets.map(asset => [asset.id, asset]));
  const visit = (node: UINode): UINode => {
    let resolved = node;
    for (const [field, ref] of Object.entries(node.eggyImages ?? {})) {
      const current = ref.id && index.get(ref.id);
      if (current && current.eggy && (ref.sha256 !== current.eggy.sha256 || ref.uri !== current.eggy.uri || ref.project !== current.eggy.project))
        resolved = applyImageAsset(resolved, current, false, field);
    }
    const asset = node.imageAssetId ? index.get(node.imageAssetId) : undefined;
    const children = node.children.map(visit);
    const imageChanged = asset && node.properties.Image !== asset.robloxId;
    if (!imageChanged && children.every((child, index) => child === node.children[index])) return resolved;
    return { ...(imageChanged ? applyImageAsset(node, asset, false) : resolved), children };
  };
  const root = visit(document.root);
  return root === document.root ? document : { ...document, root };
}

// Preview data belongs to the image library, never to the document or runtime nodes.
export function imagePreviewResolver(assets: ImageAsset[] = builtins as ImageAsset[]) {
  const byId = new Map(assets.map(asset => [asset.id, asset]));
  const byRobloxId = new Map(assets.filter(asset => asset.robloxId).map(asset => [asset.robloxId, asset]));
  return (node: UINode) => {
    const asset = node.imageAssetId ? byId.get(node.imageAssetId) : undefined;
    return (asset && asset.robloxId === node.properties.Image ? asset : byRobloxId.get(String(node.properties.Image)))?.previewImage;
  };
}
