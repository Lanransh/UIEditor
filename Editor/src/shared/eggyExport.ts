import type { UIDocument, UINode } from './uiDocument';
import { responsiveEggySource } from './eggyView';
import { validateScripts } from './runtime';
import { checkEggyImageFields, checkEggyImageScripts, eggyFields, eggyUri, type ImageAsset } from './imageAssets';
import type { Result } from './project';

import type { SkinRender } from './skinBinding';
export interface AttributeRow { nodeId: string; attributes: Record<string, string> }
export interface EggyTarget {
  prepareCanvas?: 1; workspaceImages?: 1; retirementProtocol?: 2; commonFolder?: string;
  viewProtocol?: 1; finalScripts?: 2;
  nativeSkin?: 1;
  projectId: string; mapId: string; mapName: string; pid: number; workspace: string; skinAttributes?: 1; overwrite?: 1;
  deletion?: boolean; deletionReason?: string; saveVerification?: 'reopen';
}
export interface EggyBatch {
  documents: { document: UIDocument; attributes: AttributeRow[]; native?: Record<string, Record<string, string>> }[];
  images: Record<string, string>;
}
export interface EggyPlan {
  retirementHashes?: Record<string, string>;
  recycle?: string[]; folders?: Record<string,string>; workspacePages?: number; scenePages?: number; resourceOnly?: string[];
  uploads?: string[];
  repairs?: Record<string, { missingIds: string[] }>;
  adoptions?: Record<string, { name: string; canvasId: string; nodes: number; properties: string[];
    rebuild?: boolean; automatic?: boolean; replaceExisting?: boolean }>;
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
  placed?: Record<string,string>;
  uploaded?: number; warnings?: Record<string, string>; step?: string;
  imageSteps?: Record<string, 'unknown' | 'pending' | 'verified' | 'rejected'>;
  deleted?: string[]; canRestore?: boolean;
  uris?: Record<string, string>; results?: Record<string, {
    attributes: AttributeRow[]; canvasName?: string; replacedCanvasId?: string; record?: { ids: string[] };
  }>;
  attributes?: AttributeRow[];
  taskId: string;
  state: 'running' | 'success' | 'failed' | 'unknown' | 'saveFailed';
  message?: string; scriptPath?: string; canvasName?: string;
  receipt?: { uploadedFolder?: string; assetId: string; uri: string; sha256: string; uploadedAt: string; assetType: string };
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
  uses: { node: string; path: string; key: string; documentId: string }[];
}

export function legacyImages(document: UIDocument) {
  const rows: string[] = [];
  function visit(node: UINode, path: string) {
    for (const field of eggyFields) {
      const uri = String(node.properties[field] ?? '');
      if (uri)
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

// SE rejects this runtime property in edit mode. It has no effect while touch is off.
export function omitInactiveSwallow(node: UINode) {
  return node.properties.TouchEnabled === false && node.properties.SwallowTouchEnabled === false;
}

// Only use hashes of sources actually encountered by this export.
export async function prepareEggy(document: UIDocument, _assets: ImageAsset[], _project: string, known = new Map<string, string>(), renders?: SkinRender[]) {
  checkEggyImageScripts(document.scripts);
  const snapshot = structuredClone(document);
  delete snapshot.skinDrafts;
  // Validate the exact batch payload while the caller can still isolate this page.
  const exportScripts = validateScripts({ ...snapshot.scripts, source: responsiveEggySource(snapshot) });
  checkEggyImageScripts(exportScripts);
  const groups = new Map<string, ImageGroup>();
  const warnings: string[] = [];
  let skippedSwallow = 0;
  const values = new Map<string, Map<string, string>>();
  const native = new Map<string, Record<string, string>>();
  const hashes = new Map<string, Promise<string>>();
  async function visit(node: UINode, path: string) {
    delete node.editorRole;
    delete node.eggyList;
    if (omitInactiveSwallow(node)) skippedSwallow++;
    checkEggyImageFields(node, path);
    if (node.imageFields) {
      native.set(node.id,{...node.imageFields});
      delete node.imageFields;
    }
    if (node.skinBinding || node.assetBindings || node.imageResources?.length) {
      const bindings: {key:string;field?:string}[] = [...(node.imageResources ?? []), ...(node.skinBinding?.images ?? []), ...(node.assetBindings ?? [])];
      if (!renders) throw Error(path + ' 需要 Kit 支持节点 Attribute 写入与读回，已停止导出。');
      values.set(node.id, new Map());
      const fields = bindings.filter(image => image.field);
      if (fields.length) native.set(node.id, {...native.get(node.id), ...Object.fromEntries(fields.map(image => [image.field!, image.key]))});
      for (const { key } of bindings) {
        const label = path + ' / Attribute ' + key;
        const png = renders.find(r => r.node === node.id && r.key === key)?.png;
        if (!png?.startsWith('data:image/png;base64,')) throw Error(label + ' 缺少成图。');
        if (!hashes.has(png)) hashes.set(png, digest(png));
        const sha256 = await hashes.get(png)!;
        const group: ImageGroup = groups.get(sha256) ?? { sha256, name: node.name + ' · ' + key, preview: png, assets: [], uses: [] };
        group.uses.push({ node: node.id, path: label, key, documentId: document.id });
        groups.set(sha256, group);
      }
      delete node.skinBinding;
      delete node.assetBindings;
      delete node.imageResources;
    }
    for (const child of node.children) await visit(child, path + ' / ' + child.name);
  }
  await visit(snapshot.root, document.name);
  if (skippedSwallow) warnings.push(`${skippedSwallow} 个关闭触摸的节点已省略 SwallowTouchEnabled=false。脚本开启触摸时，请同时设置吞触属性。`);
  const missing: ImageGroup[] = [], reused: ImageGroup[] = [];
  for (const group of groups.values()) {
    const uri = known.get(group.sha256);
    if (!uri) missing.push(group);
    else { reused.push(group); resolveGroup(group, uri); }
  }
  function resolveGroup(group: ImageGroup, uri: string) {
    if (!eggyUri(uri)?.startsWith('custom://')) throw Error('未取得有效的自有图片地址。');
    for (const use of group.uses) {
      values.get(use.node)!.set(use.key, uri);
    }
    known.set(group.sha256, uri);
    const index = missing.indexOf(group);
    if (index >= 0) missing.splice(index, 1);
  }
  return { snapshot, exportScripts, native, missing, warnings, reused, known, resolveGroup, groups: [...groups.values()],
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
    const rows = new Map<string, Map<string, string>>();
    for (const group of plan.groups) for (const use of group.uses) {
      if (!rows.has(use.node)) rows.set(use.node, new Map());
      rows.get(use.node)!.set(use.key, group.sha256);
      images[group.sha256] = group.preview.split(',')[1];
    }
    const document = { ...plan.snapshot, scripts: plan.exportScripts };
    return { document, native: Object.fromEntries(plan.native),
      attributes: [...rows].map(([nodeId, values]) => ({ nodeId, attributes: Object.fromEntries(values) })) };
  });
  return { documents, images };
}
