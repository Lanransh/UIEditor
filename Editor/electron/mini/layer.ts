import { createHash } from 'node:crypto';
import { imagePreviewResolver, type BakePreviewConfig, type ImageAsset } from '../../src/shared/imageAssets';
import type { UINode } from '../../src/shared/uiDocument';

// Mini captures only the background layer. Placement, native text and child nodes are exported separately.
export function miniLayerKey(node: UINode, config: BakePreviewConfig, assets: ImageAsset[]) {
  const { Position, AnchorPoint, Rotation, Visible, ZIndex, Text, ...style } = node.properties;
  const decorations = node.children.filter(child => ['UIStroke', 'UIGradient', 'UICorner', 'UIScale'].includes(child.className))
    .map(child => [child.className, child.properties]);
  const hash = createHash('sha256').update(JSON.stringify([node.className, node.imageAssetId, style, decorations, config.width, config.height]));
  hash.update(imagePreviewResolver(assets)(node)?.dataUrl ?? '');
  return 'mini:' + hash.digest('hex');
}
