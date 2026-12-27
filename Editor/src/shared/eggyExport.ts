import type { UIDocument, UINode } from './uiDocument';
import { eggyFields, eggyUri, resolveImageAssets, studId, type ImageAsset } from './imageAssets';
import type { Result } from './project';

import type { SkinRender } from './skinBinding';
export interface AttributeRow { nodeId: string; attributes: Record<string, string> }
export interface EggyTarget {
  viewProtocol?: 1;
  nativeSkin?: 1;
  projectId: string; mapId: string; mapName: string; pid: number; workspace: string; skinAttributes?: 1; overwrite?: 1;
  deletion?: boolean; deletionReason?: string; saveVerification?: 'reopen';
}
export interface EggyBatch {
  documents: { document: UIDocument; attributes: AttributeRow[]; native?: Record<string, Record<string, string>> }[];
  images: Record<string, string>;
}
export interface EggyPlan {
  uploads?: string[];
  repairs?: Record<string, { missingIds: string[] }>;
  adoptions?: Record<string, { name: string; canvasId: string; nodes: number; properties: string[]; rebuild?: boolean }>;
  stats: { collected: number; unique: number; reused: number; added: number; replaced: number; recyclable: number; writes: number; unbinds: number };
  protected: Record<string, string>;
  blocked: Record<string, string>;
  changes: { documentId: string; nodeId: string; key: string; kind: string; old: string; sha256: string }[];
}
export interface EggyTask {
  integration?: Record<string,{ check:string; status:'verified'|'issue'|'unknown'; path:string; reason:string }[]>;
  candidates?: Record<string, { name: string; ids: string[]; missingId?: string }>;
  autoResume?: boolean;
  scripts?: { cls: string; documentId: string | null; path: string; old: string | null; target: string; intent?: boolean; readback?: string }[];
  plan?: EggyPlan; planId?: string; digest?: string; phase?: string; resumeId?: string;
  uploaded?: number; warnings?: Record<string, string>; step?: string;
  imageSteps?: Record<string, 'unknown' | 'pending' | 'verified' | 'rejected'>;
  deleted?: string[]; canRestore?: boolean;
  uris?: Record<string, string>; results?: Record<string, { attributes: AttributeRow[] }>;
  attributes?: AttributeRow[];
  taskId: string;
  state: 'running' | 'success' | 'failed' | 'unknown' | 'saveFailed';
  message?: string; scriptPath?: string; canvasName?: string;
  receipt?: { assetId: string; uri: string; sha256: string; uploadedAt: string; assetType: string };
}
export type EggyRequest = { target: EggyTarget; taskId: string } & (
  { action: 'plan'; batch: EggyBatch; canvasIds?: Record<string, string> } |
  { action: 'clear-record'; documentId: string } |
  { action: 'apply'; planId: string; digest: string } |
  { action: 'progress' | 'resume' | 'restore' | 'verify-save' } |
  { action: 'task' | 'retry-save' } |
  { action: 'export'; document: UIDocument; attributes?: AttributeRow[] } |
  { action: 'image'; sha256: string; id?: string; data?: string; replace?: boolean; generated?: boolean }
);
declare global {
  interface Window {
    eggyKit: {
      preflight(document: UIDocument): Promise<Result<boolean>>;
      receipts(target: EggyTarget): Promise<Result<[string, string][]>>;
      target(): Promise<Result<EggyTarget>>;
      send(request: EggyRequest): Promise<Result<EggyTask>>;
    };
  }
}

export interface ImageGroup {
  sha256: string; name: string; preview: string; assets: ImageAsset[];
  uses: ({ node: string; path: string } & ({ field: string; embedded: boolean; key?: never } | { key: string; documentId: string; embedded: false; field?: never }))[];
  blocked?: boolean;
}

export function legacyImages(document: UIDocument) {
  const rows: string[] = [];
  function visit(node: UINode, path: string) {
    for (const field of eggyFields) {
      const uri = String(node.properties[field] ?? '');
      if (uri === studId || uri.startsWith('official://') || (uri.startsWith('custom://') && !node.eggyImages?.[field]?.id))
        rows.push(`${path} / ${field} · ${uri}`);
    }
    node.children.forEach(n => visit(n, path + ' / ' + n.name));
  }
  visit(document.root, document.name);
  return rows;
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
export async function prepareEggy(document: UIDocument, assets: ImageAsset[], project: string, known = new Map<string, string>(), renders?: SkinRender[]) {
  const snapshot = structuredClone(resolveImageAssets(document, assets));
  delete snapshot.skinDrafts;
  const index = new Map(assets.map(asset => [asset.id, asset]));
  const groups = new Map<string, ImageGroup>();
  const warnings: string[] = [];
  const locations = new Map<string, UINode>();
  const values = new Map<string, Map<string, string>>();
  const native = new Map<string, Record<string, string>>();
  const hashes = new Map<string, Promise<string>>();
  async function visit(node: UINode, path: string) {
    delete node.editorRole;
    delete node.eggyList;
    if (node.skinBinding) {
      if (!renders) throw Error(path + ' 需要 Kit 支持节点 Attribute 写入与读回，已停止导出。');
      values.set(node.id, new Map());
      const fields = node.skinBinding.images.filter(image => image.field);
      if (fields.length) native.set(node.id, Object.fromEntries(fields.map(image => [image.field!, image.key])));
      for (const { key } of node.skinBinding.images) {
        const label = path + ' / Attribute ' + key;
        const png = renders.find(r => r.node === node.id && r.key === key)?.png;
        if (!png?.startsWith('data:image/png;base64,')) throw Error(label + ' 缺少成图。');
        if (!hashes.has(png)) hashes.set(png, digest(png));
        const sha256 = await hashes.get(png)!;
        const group: ImageGroup = groups.get(sha256) ?? { sha256, name: node.name + ' · ' + key, preview: png, assets: [], uses: [] };
        group.uses.push({ node: node.id, path: label, key, documentId: document.id, embedded: false });
        groups.set(sha256, group);
      }
      delete node.skinBinding;
    }
    locations.set(node.id, node);
    const stud = node.className === 'EUIImage' && node.properties.Image === studId;
    for (const field of eggyFields) {
      const raw = String(node.properties[field] ?? '');
      const ref = node.eggyImages?.[field];
      const id = raw === studId ? studId : ref?.id;
      const asset = id ? index.get(id) : undefined;
      const label = path + ' / ' + field;
      if (renders && (raw === studId || id === studId || raw.startsWith('official://') || ref?.uri.startsWith('official://') || asset?.eggy?.uri.startsWith('official://')))
        throw Error(label + ' 仍依赖旧 Stud 或官方图片，请先替换为自有图片或皮肤。');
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
    else { reused.push(group); resolveGroup(group, uri); }
  }
  function resolveGroup(group: ImageGroup, uri: string) {
    if (!eggyUri(uri)?.startsWith('custom://')) throw Error('未取得有效的自有图片地址。');
    for (const use of group.uses) {
      if (use.key !== undefined) values.get(use.node)!.set(use.key, uri);
      else locations.get(use.node)!.properties[use.field] = uri;
    }
    known.set(group.sha256, uri);
    const index = missing.indexOf(group);
    if (index >= 0) missing.splice(index, 1);
  }
  return { snapshot, native, missing, warnings, reused, known, resolveGroup, groups: [...groups.values()],
    get attributes() {
      if (!renders) return undefined;
      if (missing.length) throw Error('图片上传尚未完成。');
      return Array.from(values, ([nodeId, attrs]) => ({ nodeId, attributes: Object.fromEntries(attrs) }));
    },
  };
}

export function eggyBatch(plans: Awaited<ReturnType<typeof prepareEggy>>[]): EggyBatch {
  const images: Record<string, string> = {};
  const documents = plans.map(plan => {
    if (plan.missing.some(g => g.uses.some(u => u.field !== undefined)))
      throw Error(plan.snapshot.name + ' 请先配置原生图片地址。');
    const rows = new Map<string, Map<string, string>>();
    for (const group of plan.groups) for (const use of group.uses) {
      if (use.key === undefined) continue;
      if (!rows.has(use.node)) rows.set(use.node, new Map());
      rows.get(use.node)!.set(use.key, group.sha256);
      images[group.sha256] = group.preview.split(',')[1];
    }
    return { document: plan.snapshot, native: Object.fromEntries(plan.native),
      attributes: [...rows].map(([nodeId, values]) => ({ nodeId, attributes: Object.fromEntries(values) })) };
  });
  return { documents, images };
}
