import type { ImageAsset } from '../src/shared/imageAssets';
import { fileReferences, references, type SkinLibrary } from '../src/shared/skinBinding';
import { allNodes, type Skin, type UIDocument } from '../src/shared/uiDocument';

export const imageKey = (filename: string) => filename.replace(/\.[^.]+$/, '');

export function imageKeys(assets: ImageAsset[], library: Pick<SkinLibrary, 'entries' | 'keys'>) {
  const sources = [
    ...assets.filter(a => a.library === 'project').map(a => ({
      kind: 'image', id: a.id, key: imageKey(a.previewImage.name), path: [a.folder, a.previewImage.name].filter(Boolean).join('/'),
    })),
    ...library.entries.map(({ skin }) => {
      const key = library.keys?.[skin.id] ?? skin.id;
      return { kind: 'skin', id: skin.id, key, path: 'skins/' + key + '.json' };
    }),
  ];
  const groups = new Map<string, typeof sources>();
  for (const source of sources) {
    const key = source.key.toLowerCase();
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(source);
  }
  // Project images precede skins. Ties use a stable relative path, independent of scan order.
  const conflicts = [...groups.values()].filter(g => g.length > 1).map(group => {
    const [selected, ...others] = group.sort((a,b) => a.kind === b.kind
      ? (a.path < b.path ? -1 : 1) : a.kind === 'image' ? -1 : 1);
    return { key: selected.key, selected, others };
  });
  function check(kind: string, id: string, key?: string) {
    const source = sources.find(s => s.kind === kind && s.id === id);
    if (!source) return;
    const selected = groups.get(source.key.toLowerCase())![0];
    if (source !== selected) throw Error('图片 Key 冲突：已选用 ' + selected.path + '，不能使用 ' + source.path);
    if (key !== undefined && key !== source.key) throw Error('图片 Key 必须与文件名一致：' + source.key);
  }
  function checkDocument(doc: UIDocument) {
    for (const node of allNodes(doc.root)) {
      if (node.skinBinding) check('skin', node.skinBinding.skinId);
      for (const item of node.assetBindings ?? []) check('image', item.assetId);
      for (const item of node.imageResources ?? []) check(item.kind, item.kind === 'image' ? item.assetId : item.skinId);
    }
  }
  const selected = [...groups.values()].map(g => g[0]);
  return { selected, conflicts, check, checkDocument, find: (key: string) => groups.get(key.toLowerCase())?.[0] };
}

type Source = ReturnType<typeof imageKeys>['selected'][number];

export function describeImage(source: Source, library: SkinLibrary, assets: ImageAsset[]) {
  const { key, path, id } = source;
  if (source.kind === 'image') {
    const asset = assets.find(a => a.id === id)!;
    return { key, path, kind: 'file', name: asset.name, tags: asset.tags };
  }
  const { skin } = library.entries.find(e => e.skin.id === id)!;
  return { key, path, kind: 'procedural', name: skin.name, size: skin.size, outputs: skin.images.map(i => i.name) };
}

export function imageOutput(skin: Skin, output?: string) {
  const matches = skin.images.filter(image => output === undefined || image.name === output);
  if (matches.length !== 1) throw Error('请用 output 指定唯一输出：' + skin.images.map(i => i.name).join('、'));
  return matches[0];
}

export function imageReferences(source: Source, library: SkinLibrary, doc?: UIDocument | null) {
  const { id } = source;
  const errors = library.errors;
  const report = (uses: object[]) => ({ key: source.key, uses, count: uses.length, complete: !errors.length, errors });
  if (source.kind === 'skin') {
    const skin = library.entries.find(e => e.skin.id === id)!.skin;
    const rows = [...library.uses.filter(r => r.documentId !== doc?.id), ...(doc ? references(doc,null) : [])];
    return report(rows.filter(r => r.binding.skinId === id).map(({ binding, ...row }) => ({
      ...row, bindings: binding.images.map(i => ({ key: i.key, field: i.field, output: skin.images.find(o => o.id === i.imageId)?.name })),
    })));
  }
  const rows = [...(library.fileUses ?? []).filter(r => r.documentId !== doc?.id), ...(doc ? fileReferences(doc,null) : [])];
  const uses: object[] = rows.filter(r => r.assetId === id).map(({ assetId, ...row }) => row);
  for (const { skin } of library.entries) for (const image of skin.images) {
    for (const node of allNodes(image.root)) if (node.imageAssetId === id) {
      uses.push({ file: 'skins/' + library.keys![skin.id] + '.json', path: image.name + ' / ' + node.name, nodeId: node.id });
    }
  }
  return report(uses);
}
