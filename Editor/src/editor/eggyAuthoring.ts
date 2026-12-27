import { eggyFields, type ImageAsset } from '../shared/imageAssets';
import { checkBinding } from '../shared/skinBinding';
import type { Skin, UIDocument, UINode } from '../shared/uiDocument';
import { skinFrame } from './skinBake';

export function eggyAuthoringIssues(doc: UIDocument, assets: ImageAsset[], _project: string, skins: Skin[], libraryError?: string) {
  const issues: { severity: 'error' | 'warning'; path: string; field: string; message: string }[] = [];
  const checked = new Map<string, string>();
  function visit(node: UINode, path: string) {
    function report(field: string, message: string, severity: 'error' | 'warning' = 'error') {
      issues.push({ severity, path, field, message });
    }
    const binding = node.skinBinding;
    for (const item of node.assetBindings ?? []) {
      if (!assets.some(a => a.id === item.assetId && a.eggy))
        report(item.field ?? item.key, item.key + ' 缺少原图 ' + item.assetId + '，请重新绑定。');
    }
    if (binding || node.assetBindings) {
      try { checkBinding(node); }
      catch (error) { report('skinBinding', String(error) + ' 请修复绑定字段和图片来源。'); }
    }
    if (binding) {
      const skin = skins.find(s => s.id === binding.skinId);
      for (const item of binding.images) {
        const image = skin?.images.find(i => i.id === item.imageId);
        const field = item.field ?? item.key;
        const id = binding.skinId + '/' + item.imageId;
        if (!skin || !image) {
          report(field, (libraryError ?? '缺少皮肤图片 ' + id) + '，请修复来源或重新绑定。');
          continue;
        }
        if (!checked.has(id)) {
          try { skinFrame(image.root, skin.size.width, skin.size.height, assets); checked.set(id, ''); }
          catch (error) { checked.set(id, String(error)); }
        }
        const problem = checked.get(id);
        if (problem) report(field, id + ' 请修复皮肤图层。' + problem);
      }
    }
    for (const field of eggyFields) if (node.properties[field])
      report(field, '请清空直接图片，通过扩展属性绑定。');
    if (node.className === 'EUIImage' && !binding && !node.assetBindings && !node.properties.TouchEnabled && !node.children.length &&
      !node.properties.Image &&
      /(?:高光|棋格|压边|Highlight|Stud|Edge)$/i.test(node.name) &&
      !doc.scripts.source.includes(node.name))
      report('Image', '疑似独立静态装饰，确认用途后可合入皮肤。', 'warning');
    node.children.forEach(child => visit(child, path + ' / ' + child.name));
  }
  visit(doc.root, doc.name);
  return issues;
}
