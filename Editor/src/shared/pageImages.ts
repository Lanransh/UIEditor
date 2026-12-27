import { allNodes, type UINode } from './uiDocument';

export function imageFields(type: string, mode: string) {
  if (mode === 'eggy') {
    if (type === 'EUIButton') return ['NormalImage', 'PressImage', 'DisableImage'];
    return type === 'EUIImage' ? ['Image'] : [];
  }
  if (mode === 'mini' && ['Frame', 'TextButton'].includes(type)) return ['base'];
  return ['ImageLabel', 'ImageButton'].includes(type) ? ['Image'] : [];
}

export function checkImageKey(key: unknown, mode?: string): asserts key is string {
  if (mode === 'eggy') {
    if (typeof key !== 'string' || !key.trim() || /[<>:"/\\|?*\x00-\x1f]/.test(key)) throw Error('图片 key 需要有效文件名。');
    return;
  }
  if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key)) throw Error('图片 key 须以英文字母开头，只能使用英文字母、数字和下划线。');
}

export function validatePageImages(root: UINode, mode: string) {
  const keys = new Set<string>();
  if (root.imageResources !== undefined && !Array.isArray(root.imageResources)) throw Error('图片资源表无效。');
  for (const item of root.imageResources ?? []) {
    checkImageKey(item.key, mode);
    if (keys.has(item.key)) throw Error('图片 key 重复：' + item.key);
    keys.add(item.key);
    const id = (v: unknown) => typeof v === 'string' && !!v.trim() && v.length <= 160 && !/[\\/]/.test(v);
    const dimension = (v: number) => Number.isInteger(v) && v > 0 && v <= 4096;
    if (item.kind === 'image' ? !id(item.assetId) : item.kind !== 'skin' || mode === 'roblox' || !id(item.skinId) ||
        !id(item.imageId) || !dimension(item.size?.width) || !dimension(item.size?.height)) throw Error('图片来源或尺寸无效：' + item.key);
  }
  for (const node of allNodes(root)) {
    if (node !== root && node.imageResources !== undefined) throw Error('资源只能登记在页面根节点。');
    if (node.imageFields === undefined) continue;
    if (!node.imageFields || Array.isArray(node.imageFields) || typeof node.imageFields !== 'object') throw Error('图片字段无效。');
    for (const [field, key] of Object.entries(node.imageFields)) {
      if (!imageFields(node.className, mode).includes(field) || !keys.has(key)) throw Error(node.name + '.' + field + ' 不支持或未登记：' + key);
      if (node.skinBinding || node.assetBindings?.some(b => b.field === field)) throw Error(node.name + ' 请先解除原图片绑定。');
    }
  }
}
