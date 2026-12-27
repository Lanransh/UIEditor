import type { UINode } from '../shared/uiDocument';

const types: Record<string, [string, string, string]> = {};
function define(classes: string, label: string, color: string, icon?: string) {
  for (const type of classes.split(' ')) types[type] = [label, color, icon ?? type];
}
define('ScreenGui EUIRootNode', '根节点', '#EEEAF8', 'ScreenGui');
define('Frame EUILayout', '容器', '#EBEFF5', 'Frame');
define('CanvasGroup EUIClippingNode', '分组裁剪', '#E0E8F3', 'CanvasGroup');
define('ImageLabel EUIImage', '普通图片', '#DDEEFF', 'ImageLabel');
define('Icon', '图标图片', '#CEF4EA', 'ImageLabel');
define('ImageButton', '图片按钮', '#FFE5CA');
define('TextButton', '文字按钮', '#FFF0D9');
define('TextLabel EUITextLabel', '文字', '#E3F5D9', 'TextLabel');
define('EUIRichTextLabel EUISimpleRichTextLabel', '富文本', '#D6EECB', 'TextLabel');
define('TextBox EUIInputField', '输入框', '#FFF4BF', 'TextBox');
define('UIList ScrollingFrame EUIListView', '滚动列表', '#D8F3FA', 'ScrollingFrame');
define('UIListLayout EUIListLayout', '线性布局', '#FBE7F1', 'UIListLayout');
define('UIGridLayout EUIGridLayout EUITableLayout', '网格表格', '#F6DDEA', 'UIGridLayout');
define('UICorner UIStroke UIGradient', '外观修饰', '#F2F3F5');
define('UIPadding UIScale UIAspectRatioConstraint UISizeConstraint UITextSizeConstraint', '间距约束', '#E9EDF0');
define('EUILoadingBar', '进度条', '#E2E6FF');
define('EUIProgressTimer', '计时器', '#E2E6FF');
define('UIDragDetector', '拖动', '#F1E2FE');
define('EUIEffect', '特效', '#F1E2FE');

export function appearance(node: UINode) {
  let type = node.editorRole ? 'Icon' : node.className;
  if (type === 'EUIButton') {
    const image = ['NormalImage', 'PressImage', 'DisableImage'].some(key =>
      node.properties[key] || node.assetBindings?.some(b => b.field === key) || node.skinBinding?.images.some(i => i.field === key));
    type = image ? 'ImageButton' : 'TextButton';
  }
  const [label, color, icon] = types[type] ?? [type, '#F2F3F5', 'Square'];
  return { label, color, icon };
}
