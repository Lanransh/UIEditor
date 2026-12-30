import { imageDigest } from '../shared/imageAssets';
import { findUnconfiguredRobloxImages } from '../shared/robloxImport';
import { createBatchExportSnapshot, delay, runSequentialExport } from './batchExport';
import type { ExportBatchContext } from './exportBatchContext';

export async function exportRobloxBatch({ editor, batch, signal, updateItem, snapshot, resume, targetId, setTargetId }: ExportBatchContext & {
  resume: boolean; targetId: string; setTargetId(id: string): void;
}) {
  const discovered = await window.toolkit.discover();
  if (signal.aborted) throw new Error('队列已停止。');
  if (!discovered.ok) throw new Error(discovered.error);
  if (!discovered.value.length) throw new Error('请在 Toolkit 打开目标游戏工程，并在项目设置填写 PlaceId。');
  if (resume && !discovered.value.some(target => target.id === targetId)) throw new Error('原目标工程连接已失效，请重新连接原工程后继续。');
  if (!resume && discovered.value.length !== 1) throw new Error('Toolkit 连接了多个游戏工程，请在 Toolkit 仅保留本次导出的工程连接。');
  const target = resume ? targetId : discovered.value[0].id;
  setTargetId(target);
  const selected = batch.filter(item => !item.task && !item.document && !snapshot.errors.has(item.path));
  const assets = editor.inspectImages();
  const missing = selected.flatMap(item => findUnconfiguredRobloxImages(
    createBatchExportSnapshot(snapshot.get(item.path), assets), assets));
  if (missing.length) {
    const groups = new Map<string, { dataUrl: string; assets: Map<string, string> }>();
    const unique = new Map(missing.map(image => [image.assetId, image]));
    for (const image of unique.values()) {
      signal.throwIfAborted();
      const hash = await imageDigest(image.dataUrl);
      const group = groups.get(hash) ?? { dataUrl: image.dataUrl, assets: new Map<string, string>() };
      group.assets.set(image.assetId, image.name);
      groups.set(hash, group);
    }
    const targets = await window.toolkit.imageTargets();
    if (!targets.ok) throw Error(targets.error);
    if (targets.value.automaticTargetId !== target || targets.value.targets.length !== 1) throw Error('请在 Toolkit 打开当前 UI 对应的游戏工程后同步图片。');
    signal.throwIfAborted();
    if (!window.confirm('所选界面有 ' + groups.size + ' 张图片缺少 Roblox ID，允许通过 Toolkit 复用或上传到 '
      + targets.value.targets[0].name + ' 并保存 ID 吗？')) throw Error('已取消同步图片。');
    const plan = await window.toolkit.imagePlan(target, [...groups.keys()]);
    if (!plan.ok) throw Error(plan.error);
    for (const [hash, { dataUrl, assets: group }] of groups) {
      signal.throwIfAborted();
      const [id, name] = [...group][0];
      let task = plan.value[hash];
      if (!task) {
        const result = await window.toolkit.uploadImage(target, { name, dataUrl });
        if (!result.ok) throw Error(result.error);
        task = result.value;
      }
      while (task.status === 'processing' || task.status === 'waiting_review') {
        signal.throwIfAborted();
        for (const item of selected) if (snapshot.references.get(id)?.has(item.path))
          updateItem({ ...item, status: 'loading', message: name + ' · ' + task.message });
        await delay(task.pollAfterMs, signal);
        signal.throwIfAborted();
        const poll = await window.toolkit.imageTask(target, task.taskId);
        if (!poll.ok) throw Error(poll.error);
        task = poll.value;
      }
      signal.throwIfAborted();
      if (task.status !== 'succeeded' || !task.robloxId) throw Error(task.message);
      const latest = await editor.refreshImages();
      for (const assetId of group.keys()) {
        signal.throwIfAborted();
        if (latest.find(asset => asset.id === assetId)?.previewImage.dataUrl !== dataUrl)
          throw Error('图片已变化，请重新导出。');
        await editor.configureImageRobloxId(assetId, task.robloxId);
      }
    }
  }
  await runSequentialExport(batch, {
    signal: signal,
    load: async path => createBatchExportSnapshot(snapshot.get(path), editor.inspectImages()),
    validationError: document => {
      const missing = findUnconfiguredRobloxImages(document, editor.inspectImages());
      return missing.length ? `有 ${missing.length} 张图片未配置 Roblox ID，请检查图片后重试。` : '';
    },
    submit: async document => {
      const result = await window.toolkit.submit(target, document);
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    status: async task => {
      const result = await window.toolkit.task(target, task.id, 'status');
      if (!result.ok) throw new Error(result.error);
      return result.value;
    },
    onUpdate: updateItem,
  });
}
