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
export interface BakePreviewConfig { skinRootId?: string; mini?: 'layer'; nodeId: string; width: number; height: number }
export interface ImageAssetAPI {
  skins(drafts?: UIDocument['skinDrafts']): Promise<Result<import('./skinBinding').SkinLibrary>>;
  skinImages(document: UIDocument, eggyExport?: boolean, batchId?: string): Promise<Result<import('./skinBinding').SkinRender[]>>;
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
export function checkEggyImageFields(node: UINode, path = node.name) {
  if (Object.hasOwn(node, 'eggyImages')) throw Error(path + ' 含旧 eggyImages，请用 ui.assets.bind 或 ui.skins.bind 重新绑定。');
  for (const field of eggyFields) {
    if (Object.hasOwn(node.properties, field) && node.properties[field] !== '')
      throw Error(path + '.' + field + ' 不允许直接写入图片，请绑定扩展属性并用 GetAttribute 取图。');
  }
}

export function checkEggyImageScripts(scripts: UIDocument['scripts']) {
  for (const [kind, source] of Object.entries(scripts)) {
    const match = /(?:["']|\[=*\[)\s*(?:custom:\/\/|official:\/\/|rbxassetid:\/\/|skin:\/\/|data:image\/|builtin:eggy:stud)/i.exec(source);
    if (match) throw Error(kind + ' 第 ' + source.slice(0, match.index).split('\n').length + ' 行含直接图片地址，请用 GetAttribute 取图。');
  }
}

export function applyImageAsset(node: UINode, asset: ImageAsset, defaults = true, field = eggyFields.find(k => Object.hasOwn(node.properties, k))): UINode {
  if (node.className.startsWith('EUI')) {
    if (!asset.eggy || asset.id === studId || !['EUIImage', 'EUIButton'].includes(node.className) || !field || !Object.hasOwn(node.properties, field))
      throw Error('请在图片或按钮上绑定自有原图，Stud 仅用于皮肤。');
    const bindings = node.assetBindings ?? [];
    const existing = bindings.find(item => item.field === field);
    if (existing) return { ...node, assetBindings: bindings.map(item => item === existing ? { ...item, assetId: asset.id } : item) };
    const key = ({ Image: '图片', NormalImage: '正常图片', PressImage: '按下图片', DisableImage: '禁用图片' } as Record<string, string>)[field];
    return { ...node, assetBindings: [...bindings, { assetId: asset.id, key, field }] };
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
  const page = new Map(document.root.imageResources?.map(item => [item.key,item]));
  const visit = (node: UINode): UINode => {
    const entry = node.imageFields?.Image && page.get(node.imageFields.Image);
    const asset = document.format === 'roblox-ui' && entry && entry.kind === 'image'
      ? index.get(entry.assetId) : node.imageAssetId ? index.get(node.imageAssetId) : undefined;
    const children = node.children.map(visit);
    const imageChanged = asset && (node.properties.Image !== asset.robloxId || node.imageAssetId !== asset.id);
    if (!imageChanged && children.every((child, index) => child === node.children[index])) return node;
    return { ...(imageChanged ? applyImageAsset(node, asset, false) : node), children };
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

export async function imageDigest(dataUrl: string) {
  const binary = atob(dataUrl.split(',')[1]);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}
