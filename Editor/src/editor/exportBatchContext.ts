import { allNodes, type UIDocument } from '../shared/uiDocument';
import type { BatchExportItem } from './batchExport';
import type { DocumentEditor } from './useDocumentEditor';

export interface ExportBatchContext {
  editor: DocumentEditor;
  batch: BatchExportItem[];
  snapshot: Awaited<ReturnType<typeof workspaceSnapshot>>;
  signal: AbortSignal;
  updateItem(item: BatchExportItem): void;
}

export async function workspaceSnapshot(paths: string[], current: { path: string; document: UIDocument } | undefined,
  signal: AbortSignal, read: (path: string) => Promise<UIDocument>) {
  const pages = new Map<string, UIDocument>();
  const errors = new Map<string, unknown>();
  const references = new Map<string, Set<string>>();
  for (const path of new Set(current ? [...paths, current.path] : paths)) {
    signal.throwIfAborted();
    try {
      const doc = current?.path === path ? structuredClone(current.document) : await read(path);
      pages.set(path, doc);
      for (const node of allNodes(doc.root)) {
        const ids = [node.imageAssetId, ...(node.assetBindings ?? []).map(binding => binding.assetId)];
        if (node.skinBinding) ids.push('skin:' + node.skinBinding.skinId);
        for (const resource of node.imageResources ?? [])
          ids.push(resource.kind === 'image' ? resource.assetId : 'skin:' + resource.skinId);
        for (const id of ids) {
          if (!id) continue;
          const users = references.get(id) ?? new Set<string>();
          users.add(path);
          references.set(id, users);
        }
      }
    } catch (error) { errors.set(path, error); }
  }
  signal.throwIfAborted();
  return {
    references, errors,
    get(path: string) {
      if (errors.has(path)) throw errors.get(path);
      const doc = pages.get(path);
      if (!doc) throw Error('界面已移除，请刷新导出列表。');
      return doc;
    },
  };
}
