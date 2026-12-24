import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { syncBuiltinESMExports } from 'node:module';
import fs, { cp, mkdir, mkdtemp, readFile, readdir, rename, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createHash } from 'node:crypto';
import { createProject } from '../electron/projects';
import { developmentTypes, discoverProjectTypes, platformDirectory } from '../electron/project-types';
import { syncAgentWorkspace } from '../electron/agent-workspace';

async function fixture(t: TestContext) {
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp(resolve('test-results/platform-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const types = join(root, 'ProjectTypes');
  await cp(developmentTypes, types, { recursive: true });
  const platform = join(types, 'Roblox');
  const style = join(platform, 'TemplateStyles/多彩棋格风格');
  const create = async (name: string) => {
    const parent = join(root, name);
    await mkdir(parent);
    return (await createProject(parent, undefined, style, 'roblox', types)).project.path;
  };
  const workspace = await create('first');
  const local = (file: string) => join(workspace, file);
  const source = (file: string) => join(platform, file);
  const sync = () => syncAgentWorkspace(workspace, 'roblox', types);
  const manifest = local('.uieditor/sync-manifest.json');
  const hashes = async () => JSON.parse(await readFile(manifest, 'utf8')).files;
  return { root, types, style, create, local, source, sync, manifest, hashes };
}

async function snapshot(dir: string) {
  const result: Record<string, string> = {};
  for (const name of await readdir(dir, { recursive: true })) {
    const path = join(dir, name);
    if ((await stat(path)).isFile()) result[name] = createHash('sha256').update(await readFile(path)).digest('hex');
  }
  return result;
}

test('类型按配置发现，重名、损坏、无运行时不影响其余平台，不回退', async t => {
  const { types } = await fixture(t);
  await rename(join(types, 'Eggy'), join(types, 'SE'));
  for (const [folder, content] of [['Broken', '{'], ['Other', '{"id":"other","name":"新平台"}'], ['Duplicate', '{"id":"mini","name":"重复"}']]) {
    await mkdir(join(types, folder));
    await writeFile(join(types, folder, 'ProjectType.json'), content);
  }
  const options = discoverProjectTypes(types);
  assert.deepEqual(options.filter(item => !item.problem).map(item => item.id), ['roblox', 'eggy']);
  assert.equal(platformDirectory(types, 'eggy'), join(types, 'SE'));
  assert.throws(() => platformDirectory(types, 'mini'), /Duplicate.*重复/);
  assert.throws(() => platformDirectory(types, 'other'), /缺少对应运行时/);
  assert.match(options.find(item => item.folder === 'Broken')!.problem!, /ProjectType.json/);
});

test('规范升级与风格升级独立，风格下架或模板删除不补回，重复同步不改时间戳', async t => {
  const { local, source, style, sync, create, manifest, hashes } = await fixture(t);
  const before = await snapshot(local('styles'));
  assert.ok(Object.keys(await hashes()).every(path => !path.includes('styles/')));
  const doc = 'Docs/Roblox.md';
  await writeFile(source(doc), 'updated');
  await writeFile(join(style, 'Game-DESIGN.md'), '# New style');
  assert.deepEqual(await sync(), []);
  assert.equal(await readFile(local(doc), 'utf8'), 'updated');
  assert.deepEqual(await snapshot(local('styles')), before);
  const stamps = () => Promise.all([manifest, local(doc)].map(async path => (await stat(path)).mtimeMs));
  const times = await stamps();
  assert.deepEqual(await sync(), []);
  assert.deepEqual(await stamps(), times);
  assert.equal(await readFile(join(await create('second'), 'styles/Game-DESIGN.md'), 'utf8'), '# New style');
  await unlink(local('styles/templates/SmallWindow/SmallWindow.json'));
  const reduced = await snapshot(local('styles'));
  await rename(style, source('retired'));
  await writeFile(local('interfaces/keep.json'), 'ui');
  assert.deepEqual(await sync(), []);
  assert.deepEqual(await snapshot(local('styles')), reduced);
  assert.equal(await readFile(local('interfaces/keep.json'), 'utf8'), 'ui');
});

test('旧工程仅接管已知内容，保护自建同名技能、定制入口、LOCAL 和资源', async t => {
  const { local, source, sync, manifest, hashes } = await fixture(t);
  await unlink(manifest);
  const skill = '.agents/skills/roblox-ui-authoring/SKILL.md';
  const paths = ['AGENTS.md', 'AGENTS.LOCAL.md', skill, 'Docs/Custom.md', 'interfaces/asset.png'];
  for (const path of paths) await writeFile(local(path), path);
  await unlink(local('Docs/Roblox.md'));
  await writeFile(source('Skills/roblox-localization/SKILL.md'), 'next');
  const warnings = await sync();
  assert.match(warnings.join(), /AGENTS.md.*归属.*AGENTS.LOCAL.md/);
  assert.ok(warnings.some(line => line.includes(skill)));
  for (const path of paths) assert.equal(await readFile(local(path), 'utf8'), path);
  assert.equal((await hashes())[skill], undefined);
  assert.equal(await readFile(local('.agents/skills/roblox-localization/SKILL.md'), 'utf8'), 'next');
  assert.deepEqual(await readFile(local('Docs/Roblox.md')), await readFile(source('Docs/Roblox.md')));
});

test('保留本地修改和删除，更新其他文件，仅清理未改动的受管项', async t => {
  const { local, source, sync, hashes } = await fixture(t);
  const old = await hashes();
  await writeFile(local('AGENTS.md'), '<!-- UIEditor managed workspace: local -->');
  await writeFile(source('AGENTS.md'), 'updated');
  await writeFile(source('Docs/Roblox.md'), 'updated');
  const removed = '.agents/skills/roblox-localization/references/audit-text.md';
  await unlink(local(removed));
  for (const file of ['Docs/extra.md', 'Docs/old.md']) await writeFile(source(file), 'extra');
  const warnings = await sync();
  assert.match(warnings.join(), /AGENTS.md.*修改.*AGENTS.LOCAL.md/);
  assert.ok(warnings.some(line => line.includes(removed) && line.includes('删除')));
  assert.equal((await hashes())['AGENTS.md'], old['AGENTS.md']);
  assert.equal(await readFile(local('Docs/Roblox.md'), 'utf8'), 'updated');
  await writeFile(local('Docs/extra.md'), 'mine');
  await unlink(source('Docs/extra.md'));
  await unlink(source('Docs/old.md'));
  await sync();
  await assert.rejects(stat(local(removed)), /ENOENT/);
  await assert.rejects(stat(local('Docs/old.md')), /ENOENT/);
  assert.equal(await readFile(local('Docs/extra.md'), 'utf8'), 'mine');
  assert.equal((await hashes())['Docs/old.md'], undefined);
});

test('来源缺失、异常链接、坏清单、越界路径及目标写入失败均给出提示并停止清理', async t => {
  const { root, local, source, sync, manifest, hashes } = await fixture(t);
  const old = await readFile(manifest);
  const doc = 'Docs/Roblox.md';
  const ref = 'Skills/roblox-localization/references/audit-text.md';
  const keep = local(ref.replace('Skills', '.agents/skills'));
  await unlink(source(ref));
  await unlink(source(doc));
  assert.match((await sync()).join(), /资料缺失/);
  await stat(keep);
  await writeFile(source(doc), 'update');
  const outside = join(root, 'outside');
  await mkdir(outside);
  await symlink(outside, source('Docs/link'), 'junction');
  assert.match((await sync()).join(), /链接/);
  await rm(source('Docs/link'), { recursive: true });
  const bad = { ...JSON.parse(old.toString()), files: { 'Docs/../../outside/victim': '0'.repeat(64) } };
  for (const content of ['{', JSON.stringify(bad)]) {
    await writeFile(manifest, content);
    assert.match((await sync()).join(), /清单|损坏/);
    assert.equal(await readFile(manifest, 'utf8'), content);
    await stat(keep);
  }
  await writeFile(manifest, old);
  await rename(local('Docs'), local('backup'));
  await symlink(outside, local('Docs'), 'junction');
  assert.match((await sync()).join(), /Docs\/Roblox.md.*链接/);
  assert.equal((await hashes())[doc], JSON.parse(old.toString()).files[doc]);
  assert.deepEqual(await readdir(outside), []);
  await stat(keep);
});

test('实际替换失败保留原文件和哈希，成功项照常记录，修复后可重试', async t => {
  const { local, source, sync, hashes } = await fixture(t);
  const doc = 'Docs/Roblox.md';
  const before = await hashes(), original = await readFile(local(doc));
  await writeFile(source(doc), 'changed');
  await writeFile(source('AGENTS.md'), 'new entry');
  const renameFile = fs.rename;
  t.mock.method(fs, 'rename', async (...args: Parameters<typeof fs.rename>) => {
    if (args[1] === local(doc)) throw new Error('write denied');
    return renameFile(...args);
  });
  syncBuiltinESMExports();
  try {
    assert.match((await sync()).join(), /Docs\/Roblox.md.*write denied/);
    assert.deepEqual(await readFile(local(doc)), original);
    assert.equal((await hashes())[doc], before[doc]);
    assert.notEqual((await hashes())['AGENTS.md'], before['AGENTS.md']);
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
  assert.deepEqual(await sync(), []);
  assert.equal(await readFile(local(doc), 'utf8'), 'changed');
});

test('平台文件仅改变大小写时不会误删刚更新的文件', async t => {
  const { local, source, sync, hashes } = await fixture(t);
  await writeFile(source('Docs/Extra.md'), 'first');
  assert.deepEqual(await sync(), []);
  await rename(source('Docs/Extra.md'), source('Docs/extra.md'));
  await writeFile(source('Docs/extra.md'), 'next');
  assert.deepEqual(await sync(), []);
  assert.equal(await readFile(local('Docs/extra.md'), 'utf8'), 'next');
  assert.equal((await hashes())['Docs/Extra.md'], undefined);
  assert.deepEqual(await sync(), []);
});
