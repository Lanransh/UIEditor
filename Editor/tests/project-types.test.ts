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
  await cp(resolve(developmentTypes, '../ai-docs'), join(root, 'ai-docs'), { recursive: true });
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
  const shared = (file: string) => join(root, 'ai-docs', file);
  const sync = () => syncAgentWorkspace(workspace, 'roblox', types);
  const manifest = local('.uieditor/sync-manifest.json');
  const hashes = async () => JSON.parse(await readFile(manifest, 'utf8')).files;
  return { root, types, style, create, local, source, shared, sync, manifest, hashes };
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

test('旧工程仅接管已知内容，保护自建同名技能、定制入口、历史 LOCAL 和资源', async t => {
  const { local, source, shared, sync, manifest, hashes } = await fixture(t);
  await unlink(manifest);
  const skill = '.agents/skills/ui-authoring/SKILL.md';
  const paths = ['AGENTS.md', 'AGENTS.PROJECT.md', 'AGENTS.LOCAL.md', skill, 'Docs/Custom.md', 'interfaces/asset.png'];
  for (const path of paths) await writeFile(local(path), path);
  await unlink(local('Docs/Roblox.md'));
  // Exercise the pre-manifest hash at its historical path in this isolated fixture.
  const legacy = 'skills/roblox-ui-authoring/references/presentation-contract.md';
  await mkdir(join(shared(legacy), '..'), { recursive: true });
  await mkdir(join(local('.agents/' + legacy), '..'), { recursive: true });
  await cp(shared('skills/ui-authoring/references/roblox/presentation-contract.md'), local('.agents/' + legacy));
  await writeFile(shared(legacy), 'next');
  const warnings = await sync();
  for (const guide of ['AGENTS.md', 'AGENTS.PROJECT.md']) {
    const warning = warnings.find(line => line.startsWith(guide + '：'))!;
    assert.match(warning, /无法确认文件归属/);
    assert.match(warning, /项目差异请写入 styles\/Game-DESIGN\.md/);
    assert.doesNotMatch(warning, /AGENTS\.LOCAL\.md/);
  }
  assert.ok(warnings.some(line => line.includes(skill)));
  for (const path of paths) assert.equal(await readFile(local(path), 'utf8'), path);
  assert.equal((await hashes())[skill], undefined);
  assert.equal((await hashes())['AGENTS.PROJECT.md'], undefined);
  assert.equal(await readFile(local('.agents/' + legacy), 'utf8'), 'next');
  assert.deepEqual(await readFile(local('Docs/Roblox.md')), await readFile(source('Docs/Roblox.md')));
});

test('保留本地修改，补回缺失的受管文件，更新其他文件并仅清理未改动的受管项', async t => {
  const { types, local, source, shared, sync, hashes } = await fixture(t);
  const old = await hashes();
  await writeFile(local('AGENTS.md'), '<!-- UIEditor managed workspace: local -->');
  await writeFile(local('AGENTS.PROJECT.md'), '本地定制的平台入口');
  await writeFile(join(types, '../ai-docs/AGENTS.md'), '# 更新后的通用入口');
  await writeFile(source('AGENTS.PROJECT.md'), '更新后的平台规范');
  await writeFile(source('Docs/Roblox.md'), 'updated');
  const removed = '.agents/skills/ui-localization/references/roblox/audit-text.md';
  await unlink(local(removed));
  for (const file of ['Docs/extra.md', 'Docs/old.md']) await writeFile(source(file), 'extra');
  const warnings = await sync();
  for (const guide of ['AGENTS.md', 'AGENTS.PROJECT.md']) {
    const warning = warnings.find(line => line.startsWith(guide + '：'))!;
    assert.match(warning, /本地已修改/);
    assert.match(warning, /项目差异请写入 styles\/Game-DESIGN\.md/);
    assert.doesNotMatch(warning, /AGENTS\.LOCAL\.md/);
    assert.equal((await hashes())[guide], old[guide]);
  }
  assert.ok(!warnings.some(line => line.includes(removed)), '缺失的编辑器维护文件应静默恢复');
  assert.equal(await readFile(local('AGENTS.md'), 'utf8'), '<!-- UIEditor managed workspace: local -->');
  assert.equal(await readFile(local('AGENTS.PROJECT.md'), 'utf8'), '本地定制的平台入口');
  assert.equal(await readFile(local('Docs/Roblox.md'), 'utf8'), 'updated');
  assert.deepEqual(await readFile(local(removed)), await readFile(shared('skills/ui-localization/references/roblox/audit-text.md')));
  assert.equal((await hashes())[removed], old[removed]);
  await writeFile(local('Docs/extra.md'), 'mine');
  await unlink(source('Docs/extra.md'));
  await unlink(source('Docs/old.md'));
  await sync();
  await stat(local(removed));
  await assert.rejects(stat(local('Docs/old.md')), /ENOENT/);
  assert.equal(await readFile(local('Docs/extra.md'), 'utf8'), 'mine');
  assert.equal((await hashes())['Docs/old.md'], undefined);
});

test('来源缺失、异常链接、坏清单、越界路径及目标写入失败均给出提示并停止清理', async t => {
  const { root, local, source, shared, sync, manifest, hashes } = await fixture(t);
  const old = await readFile(manifest);
  const doc = 'Docs/Roblox.md';
  const ref = 'skills/ui-localization/references/roblox/audit-text.md';
  const keep = local('.agents/' + ref);
  await unlink(shared(ref));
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
  const { types, local, source, sync, hashes } = await fixture(t);
  const doc = 'Docs/Roblox.md';
  const before = await hashes(), original = await readFile(local(doc));
  await writeFile(source(doc), 'changed');
  await writeFile(join(types, '../ai-docs/AGENTS.md'), '# 更新后的通用入口');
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

test('通用入口或平台规范缺失、为空或类型错误时不创建工程，也不清理原资料', async t => {
  const { root, types, local, sync } = await fixture(t);
  const common = join(root, 'ai-docs', 'AGENTS.md');
  const platform = local('AGENTS.PROJECT.md');
  const commonBefore = await readFile(local('AGENTS.md'));
  const platformBefore = await readFile(platform);
  const parent = join(root, 'invalid');
  await mkdir(parent);
  for (const content of ['', ' \r\n\t']) {
    await writeFile(common, content);
    await assert.rejects(createProject(parent, undefined, undefined, 'roblox', types), /通用指南为空/);
    assert.deepEqual(await readdir(parent), []);
  }
  await rm(common);
  await assert.rejects(createProject(parent, undefined, undefined, 'roblox', types), /通用指南缺失/);
  assert.match((await sync()).join(), /平台资料读取失败.*通用指南缺失/);
  assert.deepEqual(await readFile(local('AGENTS.md')), commonBefore);
  assert.deepEqual(await readFile(platform), platformBefore);
  await mkdir(common);
  await assert.rejects(createProject(parent, undefined, undefined, 'roblox', types), /通用指南缺失或不是普通文件/);
  await rm(common, { recursive: true });
  await writeFile(common, '# common');
  const source = join(types, 'Roblox', 'AGENTS.PROJECT.md');
  const guide = await readFile(source);
  await writeFile(source, ' ');
  await assert.rejects(createProject(parent, undefined, undefined, 'roblox', types), /AGENTS\.PROJECT\.md/);
  assert.deepEqual(await readdir(parent), []);
  await writeFile(source, guide);
  assert.deepEqual(await sync(), []);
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

test('合并专项技能后清理旧版受管入口，保留用户定制和新参考', async t => {
  const { local, shared, sync, manifest, hashes } = await fixture(t);
  const previous = JSON.parse(await readFile(manifest, 'utf8'));
  for (const name of ['roblox-ui-authoring', 'roblox-luau-standards', 'roblox-localization']) {
    const path = '.agents/skills/' + name + '/SKILL.md';
    await mkdir(join(local(path), '..'), { recursive: true });
    await writeFile(local(path), name === 'roblox-localization' ? 'custom' : 'original');
    previous.files[path] = createHash('sha256').update('original').digest('hex');
  }
  await writeFile(manifest, JSON.stringify(previous));
  const warnings = await sync();
  const next = await hashes();
  for (const name of ['roblox-ui-authoring', 'roblox-luau-standards']) {
    const path = '.agents/skills/' + name + '/SKILL.md';
    await assert.rejects(stat(local(path)), /ENOENT/);
    assert.equal(next[path], undefined);
  }
  assert.match(warnings.join(), /roblox-localization.*本地已修改/);
  assert.equal(await readFile(local('.agents/skills/roblox-localization/SKILL.md'), 'utf8'), 'custom');
  for (const name of ['ui-authoring', 'ui-scripting', 'ui-localization']) {
    const guide = 'skills/' + name + '/references/roblox/guide.md';
    assert.deepEqual(await readFile(local('.agents/' + guide)), await readFile(shared(guide)));
  }
});
