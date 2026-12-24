import type { UIDocument, UINode } from './uiDocument';
import { eggyFields, eggyUri, resolveImageAssets, studId, type ImageAsset } from './imageAssets';
import type { Result } from './project';

export interface EggyTarget { projectId: string; mapId: string; mapName: string; pid: number; workspace: string }
export interface EggyTask {
  taskId: string;
  state: 'running' | 'success' | 'failed' | 'unknown' | 'saveFailed';
  message?: string; scriptPath?: string; canvasName?: string;
  receipt?: { assetId: string; uri: string; sha256: string; uploadedAt: string; assetType: string };
}
export type EggyRequest = { target: EggyTarget; taskId: string } & (
  { action: 'task' | 'retry-save' } |
  { action: 'export'; document: UIDocument } |
  { action: 'image'; sha256: string; id?: string; data?: string; replace?: boolean }
);
declare global {
  interface Window {
    eggyKit: {
      target(): Promise<Result<EggyTarget>>;
      send(request: EggyRequest): Promise<Result<EggyTask>>;
    };
  }
}

export interface ImageGroup {
  sha256: string; name: string; preview: string; assets: ImageAsset[];
  uses: { node: string; field: string; path: string; embedded: boolean }[];
  blocked?: boolean;
}

export function assetGroup(asset: ImageAsset): ImageGroup {
  return { sha256: asset.eggy!.sha256, name: asset.name, preview: asset.previewImage.dataUrl, assets: [asset], uses: [] };
}

async function digest(dataUrl: string) {
  const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), c => c.charCodeAt(0));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), n => n.toString(16).padStart(2, '0')).join('');
}

// Only use hashes of sources actually encountered by this export.
export async function prepareEggy(document: UIDocument, assets: ImageAsset[], project: string, known = new Map<string, string>()) {
  const snapshot = structuredClone(resolveImageAssets(document, assets));
  const index = new Map(assets.map(asset => [asset.id, asset]));
  const groups = new Map<string, ImageGroup>();
  const warnings: string[] = [];
  const locations = new Map<string, UINode>();
  async function visit(node: UINode, path: string) {
    locations.set(node.id, node);
    const stud = node.className === 'EUIImage' && node.properties.Image === studId;
    for (const field of eggyFields) {
      const raw = String(node.properties[field] ?? '');
      const ref = node.eggyImages?.[field];
      const id = raw === studId ? studId : ref?.id;
      const asset = id ? index.get(id) : undefined;
      const label = path + ' / ' + field;
      if (!id && !raw) continue;
      if (!id && !raw.startsWith('data:')) {
        try { eggyUri(raw); } catch { throw new Error(label + ' 地址无效，请重新绑定图片。'); }
        continue;
      }
      if (!id && !/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(raw)) throw new Error(label + ' 内嵌 PNG 无效。');
      const sha256 = asset?.eggy?.sha256 ?? (id ? ref?.sha256 : await digest(raw));
      if (!sha256) throw new Error(label + ' 缺少图片源文件。');
      const uri = asset?.eggy?.uri ?? (ref?.project === project && ref.sha256 === sha256 ? ref.uri : '');
      if (id && !asset) warnings.push(label + ' 原图缺失，' + (uri ? '使用已保存地址。' : '请重新绑定。'));
      if (asset?.eggy?.warning) warnings.push(label + ' ' + asset.eggy.warning);
      if (uri) {
        node.properties[field] = eggyUri(uri);
        if ((asset || !id) && uri.startsWith('custom://')) known.set(sha256, uri);
        continue;
      }
      const key = id && !asset ? 'missing:' + id : sha256;
      const group = groups.get(key) ?? { sha256, name: asset?.name ?? (id ? '原图缺失' : node.name + '.png'),
        preview: asset?.previewImage.dataUrl ?? ref?.preview ?? raw, assets: [], uses: [], blocked: !!id && !asset } as ImageGroup;
      if (asset && !group.assets.includes(asset)) group.assets.push(asset);
      group.uses.push({ node: node.id, field, path: label, embedded: !id });
      groups.set(key, group);
    }
    // Keep only the Stud marker until the IPC boundary.
    delete node.eggyImages;
    if (stud) Object.assign(node, { stud: true });
    for (const child of node.children) await visit(child, path + ' / ' + child.name);
  }
  await visit(snapshot.root, document.name);
  const missing: ImageGroup[] = [], reused: ImageGroup[] = [];
  for (const group of groups.values()) {
    const uri = known.get(group.sha256);
    if (!uri || group.blocked) missing.push(group);
    else {
      reused.push(group);
      for (const use of group.uses) locations.get(use.node)!.properties[use.field] = uri;
    }
  }
  return { snapshot, missing, warnings, reused, known };
}
