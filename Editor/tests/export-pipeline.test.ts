import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat, utimes, mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { workspaceSnapshot } from '../src/editor/exportBatchContext';
import { projectStrategy } from '../src/editor/roblox';
import { miniTree } from '../electron/mini/nodes';
import { miniLayerKey } from '../electron/mini/layer';
import { deliverMini } from '../electron/mini/delivery';
import { makePresentation } from '../electron/mini/presentation';
import { dim2 } from '../src/shared/uiDocument';
import { exportRobloxBatch } from '../src/editor/exportRobloxBatch';
import type { DocumentEditor } from '../src/editor/useDocumentEditor';
import type { ImageAsset } from '../src/shared/imageAssets';

test('workspace snapshot isolates the draft, indexes shared references and keeps per-page errors', async () => {
  const s = projectStrategy('mini'), doc = s.createDocument('A');
  const icon = s.createNode('ImageLabel');
  icon.imageAssetId = 'logo';
  doc.root.children.push(icon);
  const other = s.createDocument('B');
  other.root.imageResources = [{ kind: 'image', key: 'shared', assetId: 'logo' }];
  const signal = new AbortController().signal;
  const plan = await workspaceSnapshot(['a', 'b', 'bad'], { path: 'a', document: doc }, signal, async path => {
    if (path !== 'b') throw Error('broken');
    return other;
  });
  doc.name = 'changed';
  assert.equal(plan.get('a').name, 'A');
  assert.deepEqual([...plan.references.get('logo')!], ['a', 'b']);
  assert.throws(() => plan.get('bad'), /broken/);
  await assert.rejects(workspaceSnapshot(['a'], undefined, AbortSignal.abort(), async () => doc), /abort/i);
});

test('Mini layer cache ignores placement and native text, invalidates appearance and dimensions', () => {
  const node = projectStrategy('mini').createNode('TextButton');
  const key = (width = 120) => miniLayerKey(node, { nodeId: node.id, width, height: 60, mini: 'layer' }, []);
  const first = key();
  node.properties.Text = 'new';
  node.properties.Position = dim2(100, 40);
  assert.equal(key(), first);
  assert.notEqual(key(121), first);
  node.properties.BackgroundColor3 = '#123456';
  assert.notEqual(key(), first);
});

test('Roblox synchronizes identical content once and freezes the returned ID on both pages', async t => {
  const s = projectStrategy('roblox');
  const assets = ['a', 'b'].map(id => ({ id, name: id, robloxId: '', usage: 'image', platform: 'roblox',
    previewImage: { name: id, dataUrl: 'data:image/png;base64,AAAA' }, tags: '', library: 'project' } as ImageAsset));
  const signal = new AbortController().signal;
  const snapshot = await workspaceSnapshot(['a', 'b'], undefined, signal, async id => {
    const doc = s.createDocument(id);
    const node = s.createNode('ImageLabel');
    node.imageAssetId = id;
    doc.root.children.push(node);
    return doc;
  });
  const ids: string[] = [];
  let uploads = 0;
  const target = { id: 'kit', name: 'game' };
  const ok = (value: unknown) => ({ ok: true, value });
  const toolkit = {
    discover: async () => ok([target]),
    imageTargets: async () => ok({ automaticTargetId: 'kit', targets: [target] }),
    imagePlan: async (_id: string, hashes: string[]) => { assert.equal(hashes.length, 1); return ok({}); },
    uploadImage: async () => { uploads++; return ok({ status: 'succeeded', robloxId: 'rbxassetid://99' }); },
    submit: async (_target: string, doc: ReturnType<typeof s.createDocument>) => {
      ids.push(String(doc.root.children[0].properties.Image));
      return ok({ status: 'succeeded', id: doc.id });
    },
  };
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { toolkit, confirm: () => true } });
  t.after(() => { Reflect.deleteProperty(globalThis, 'window'); });
  const editor = { inspectImages: () => assets, refreshImages: async () => assets,
    configureImageRobloxId: async (id: string, value: string) => { assets.find(asset => asset.id === id)!.robloxId = value; }
  } as unknown as DocumentEditor;
  await exportRobloxBatch({ editor, snapshot, signal, resume: false, targetId: '', setTargetId() {}, updateItem() {},
    batch: assets.map(asset => ({ path: asset.id, name: asset.name, status: 'queued', message: '' })) });
  assert.equal(uploads, 1);
  assert.deepEqual(ids, ['rbxassetid://99', 'rbxassetid://99']);
});

test('UIEditor plan and apply interoperate with Kit writer and avoid resending PNGs', {
  skip: !process.env.KIT_MINI_UI_WRITER,
}, async t => {
  const root = await mkdtemp(join(tmpdir(), 'mini-delivery-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, 'UIEditorWorkspace');
  const manifest = { version: 1, mode: 'mini', id: crypto.randomUUID(), createdAt: '' } as const;
  await mkdir(path);
  await writeFile(join(path, 'project.json'), JSON.stringify(manifest));
  const framework = join(root, 'StudioNodes/ServiceNodes/MainStorage/Scripts/Framework');
  await mkdir(join(framework, 'Client/Player'), { recursive: true });
  await writeFile(join(framework, 'Client/Player/FCUICompClass.lua'), '-- fixture');
  await writeFile(join(framework, 'FClient.lua'), 'FXLoader:RequireFromParent(script, "Client.Player.FCUICompClass")\n');
  const counts: number[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'http://127.0.0.1:34872/mini/ui');
    const input = String(init.body);
    const request = JSON.parse(input);
    assert.equal(request.root, root);
    if (request.images) counts.push(Object.keys(request.images).length);
    const result = spawnSync(process.execPath, [process.env.KIT_MINI_UI_WRITER!, root], { input, encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0, result.stderr);
    return Response.json(JSON.parse(result.stdout));
  });
  const s = projectStrategy('mini');
  const doc = s.createDocument('Rewards');
  const button = s.createNode('TextButton');
  button.name = 'Claim';
  button.properties.BackgroundTransparency = 0;
  doc.root.children.push(button);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII=', 'base64');
  const save = () => deliverMini({ name: 'game', path, manifest }, doc.id, miniTree(doc),
    makePresentation(doc, 'RewardsView'), async () => png, async () => false);
  const file = await save();
  const claim = join(file.slice(0, -5), 'Claim.json');
  await utimes(claim, 100, 100);
  assert.equal(await save(), file);
  assert.equal((await stat(claim)).mtimeMs, 100000);
  assert.deepEqual(counts, [1, 0]);
  const node = JSON.parse(await readFile(join(file.slice(0, -5), 'Claim.json'), 'utf8'));
  assert.match(Object.assign({}, ...node.reflex).Icon, /^sandboxId:\/\/UIEditor\/_shared\//);
});
