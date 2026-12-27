import { eggyFields, type ImageAsset } from '../shared/imageAssets';
import { checkBinding } from '../shared/skinBinding';
import type { Skin, UIDocument, UINode } from '../shared/uiDocument';
import { skinFrame } from './skinBake';
import { auxiliary, robloxStrategy } from './roblox';

function skinRisks(frame: ReturnType<typeof skinFrame>, width: number, height: number) {
  const root = frame.source;
  const risks: string[] = [];
  const rect = frame.rect;
  if (!rect || !root.properties.Visible) return risks;
  const stroke = auxiliary(root, 'UIStroke')?.properties;
  const thickness = stroke?.Enabled && Number(stroke.Transparency) < 1 ? Number(stroke.Thickness) : 0;
  const inset = frame.config.skinRootId ? thickness : 0;
  const margin = Math.min(rect.x, rect.y, width - rect.x - rect.width * rect.scale, height - rect.y - rect.height * rect.scale);
  if (!inset && !root.className.startsWith('Text') && thickness && margin < thickness * rect.scale)
    risks.push(root.name + ' 外描边可能被画布裁剪，请铺满画布或留足描边宽度。');
  const white = root.properties.BackgroundTransparency === 0 && String(root.properties.BackgroundColor3).toLowerCase() === '#ffffff'
    && !auxiliary(root, 'UIGradient')?.properties.Enabled;
  const layers = robloxStrategy.layout(root, rect.width, rect.height);
  for (const layer of root.children) {
    const r = layers.get(layer.id);
    if (!r || !layer.properties.Visible) continue;
    const gap = Math.min(r.x, r.y, rect.width - r.x - r.width * r.scale, rect.height - r.y - r.height * r.scale);
    if (white && gap > inset && auxiliary(layer, 'UIGradient')?.properties.Enabled)
      risks.push(layer.name + ' 渐变与描边之间可能露出白底，请核对原图或将渐变放在根层。');
    const line = auxiliary(layer, 'UIStroke')?.properties;
    if (frame.config.skinRootId && !layer.className.startsWith('Text') && line?.Enabled && Number(line.Transparency) < 1 && gap < Number(line.Thickness) * r.scale)
      risks.push(layer.name + ' 子层外描边可能被画布裁剪，请预留边距。');
  }
  return risks;
}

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
    const bindings = binding ? [binding] : [];
    for (const resource of node.imageResources ?? []) {
      if (resource.kind === 'skin') bindings.push({ skinId: resource.skinId, images: [resource] });
    }
    for (const source of bindings) {
      const skin = skins.find(s => s.id === source.skinId);
      for (const item of source.images) {
        const image = skin?.images.find(i => i.id === item.imageId);
        const field = item.field ?? item.key;
        const id = source.skinId + '/' + item.imageId;
        if (!skin || !image) {
          report(field, (libraryError ?? '缺少皮肤图片 ' + id) + '，请修复来源或重新绑定。');
          continue;
        }
        if (!checked.has(id)) {
          try {
            const { width, height } = skin.size;
            const frame = skinFrame(image.root, width, height, assets);
            for (const risk of skinRisks(frame, width, height)) report(field, skin.name + ' / ' + risk, 'warning');
            checked.set(id, '');
          }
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
