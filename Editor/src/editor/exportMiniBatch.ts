import { snapshotFontSizes } from './text';
import type { UIDocument } from '../shared/uiDocument';
import type { BatchExportItem } from './batchExport';
import type { ExportBatchContext } from './exportBatchContext';

export async function exportMiniBatch({ editor, batch, signal, updateItem, snapshot: workspace }: ExportBatchContext) {
  await document.fonts.ready;
  const entries: { item:BatchExportItem; document:UIDocument; view:string }[] = [];
  const pause = (item:BatchExportItem) => updateItem({...item,status:'stopped',message:'尚未写入，继续时将重新检查界面。'});
  for (const item of batch) {
    if (signal.aborted) { pause(item); continue; }
    updateItem({...item,status:'loading',message:'检查布局与脚本…'});
    try {
      const snapshot = workspace.get(item.path);
      if (snapshot.name.toLowerCase() === 'mainui') throw Error('MainUI 由游戏工程维护。');
      const check = await window.projects.checkMini(snapshot,editor.projectId);
      if (!check.ok) throw Error(check.error);
      entries.push({item,document:snapshot,view:check.value});
      updateItem({...item,status:'queued',message:'预检通过'});
    } catch (error) { updateItem({...item,status:'failed',message:String(error)}); }
  }
  for (const entry of entries) {
    const {item,document:snapshot,view} = entry;
    if (signal.aborted) { pause(item); continue; }
    const conflict = entries.find(e => e !== entry && (e.document.name.toLowerCase() === snapshot.name.toLowerCase()
      || e.view.toLowerCase() === view.toLowerCase()));
    if (conflict) {
      updateItem({...item,status:'failed',message:'界面或 View 与 '+conflict.item.path+' 重名'});
      continue;
    }
    updateItem({...item,status:'submitting',message:'写入 '+snapshot.name});
    try {
      const result = await window.projects.exportMini(snapshot,snapshotFontSizes(snapshot),editor.projectId);
      if (!result.ok) throw Error(result.error);
      updateItem({...item,status:'succeeded',message:result.value.path,warnings:result.value.warnings});
    } catch (error) { updateItem({...item,status:'failed',message:String(error)}); }
  }
}
