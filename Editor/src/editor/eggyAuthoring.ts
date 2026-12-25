import { eggyFields, studId, type ImageAsset } from '../shared/imageAssets';
import { checkBinding } from '../shared/skinBinding';
import type { Skin, UIDocument, UINode } from '../shared/uiDocument';
import { skinFrame } from './skinBake';

export function eggyAuthoringIssues(doc: UIDocument, assets: ImageAsset[], project: string, skins: Skin[], libraryError?: string) {
  const issues: { severity: 'error' | 'warning'; path: string; field: string; message: string }[] = [];
  const checked = new Map<string, string>();
  function visit(node: UINode, path: string) {
    function report(field: string, message: string, severity: 'error' | 'warning' = 'error') {
      issues.push({ severity, path, field, message });
    }
    const binding = node.skinBinding;
    if (binding) {
      try { checkBinding(node, binding); }
      catch (error) { report('skinBinding', String(error) + ' 请修复绑定字段和图片来源。'); }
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
    for (const field of eggyFields) {
      const raw = String(node.properties[field] ?? ''), ref = node.eggyImages?.[field];
      if (raw === studId || ref?.id === studId || raw.startsWith('official://') || ref?.uri.startsWith('official://'))
        report(field, '新协议无法导出旧 Stud 或官方图片，请改用皮肤或自有图片。');
      else if (ref?.id && !assets.some(asset => asset.id === ref.id)) {
        if (ref.project === project && ref.uri.startsWith('custom://')) report(field, '原图缺失，将保留已保存的自有图片地址。', 'warning');
        else report(field, '缺少原图和本工程可用地址，请重新绑定。');
      }
    }
    if (node.className === 'EUIImage' && !binding && !node.properties.TouchEnabled && !node.children.length &&
      !node.eggyImages?.Image && ['', studId, 'official://image/11017'].includes(String(node.properties.Image)) &&
      /(?:高光|棋格|压边|Highlight|Stud|Edge)$/i.test(node.name) &&
      !doc.scripts.source.includes(node.name))
      report('Image', '疑似独立静态装饰，确认用途后可合入皮肤。', 'warning');
    node.children.forEach(child => visit(child, path + ' / ' + child.name));
  }
  visit(doc.root, doc.name);
  return issues;
}
