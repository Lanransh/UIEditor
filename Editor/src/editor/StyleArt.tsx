import type { Skin, UIDocument } from '../shared/uiDocument';
import { EggyPreview } from './EggyPreview';
import { skinFrame } from './skinBake';
import { studId, type ImageAsset } from '../shared/imageAssets';
import studTile from '../assets/images/StudTile.png';
import { DocumentPreview } from './Canvas';
import { projectStrategy } from './roblox';

const tiles: ImageAsset[] = [{ id: studId, platform: 'eggy', library: 'permanent', name: '棋格', tags: '', usage: 'tile',
  robloxId: '', previewImage: { name: 'StudTile.png', dataUrl: studTile } }];

export function StyleArt({ document, skins, assets = tiles }: { document: UIDocument; skins?: Skin[]; assets?: ImageAsset[] }) {
  const strategy = projectStrategy('roblox');
  if (document.format !== 'eggy-ui' && skins) {
    const skinDrafts = skins.map(skin => ({skin,base:null}));
    return <DocumentPreview isolated document={{...document,skinDrafts}} strategy={projectStrategy('mini')}
      imageAssets={tiles.map(tile => ({...tile,id:'builtin:roblox:stud'}))} />;
  }
  if (document.format !== 'eggy-ui') return <DocumentPreview document={document} strategy={strategy} />;
  return <EggyPreview assets={assets} canvas={document.canvas} root={document.root} renderLayer={(node, field, rect) => {
    const binding = node.skinBinding;
    const item = binding?.images.find(i => i.field === field);
    if (!item) return null;
    const image = skins?.find(s => s.id === binding?.skinId)?.images.find(i => i.id === item.imageId);
    if (!image) return null;
    const frame = skinFrame(image.root, Math.round(rect.width), Math.round(rect.height), assets);
    return <div data-style-skin={binding?.skinId} style={{ position: 'absolute', inset: 0, zIndex: -1 }}>
      <DocumentPreview skinRootId={frame.config.skinRootId} document={frame.document} strategy={strategy} imageAssets={frame.assets} />
    </div>;
  }} />;
}
