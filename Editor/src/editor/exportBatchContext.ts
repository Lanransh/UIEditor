import type { BatchExportItem } from './batchExport';
import type { DocumentEditor } from './useDocumentEditor';

export interface ExportBatchContext {
  editor: DocumentEditor;
  batch: BatchExportItem[];
  signal: AbortSignal;
  updateItem(item: BatchExportItem): void;
}
