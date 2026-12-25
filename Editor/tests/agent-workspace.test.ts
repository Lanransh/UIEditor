import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { syncAgentWorkspace } from '../electron/agent-workspace';
import { createProject } from '../electron/projects';
import { listDocumentAssets } from '../electron/documents';

async function snapshot(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (entry.name === '.git') continue;
    const path = join(root, entry.name);
    if (entry.isDirectory()) {
      for (const [key, value] of Object.entries(await snapshot(path))) result[entry.name + '/' + key] = value;
    } else result[entry.name] = (await readFile(path)).toString('base64');
  }
  return result;
}

test('Git 检出保留同步清单时，首次打开恢复忽略的入口并保护后续定制', async t => {
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp(resolve('test-results/agent-checkout-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { project } = await createProject(root);
  const checkout = join(root, 'checkout');
  const git = (...args: string[]) => execFileSync('git', ['-c', 'core.autocrlf=false', ...args], { cwd: project.path });
  git('init', '-q');
  git('add', '.');
  git('checkout-index', '--all', '--prefix=' + checkout.replaceAll('\\', '/') + '/');
  const entry = join(checkout, 'AGENTS.md');
  await stat(join(checkout, '.uieditor/sync-manifest.json'));
  await assert.rejects(stat(entry), { code: 'ENOENT' });
  assert.deepEqual(await syncAgentWorkspace(checkout), []);
  assert.deepEqual(await readFile(entry), await readFile(join(project.path, 'AGENTS.md')));
  await writeFile(entry, 'custom');
  assert.match((await syncAgentWorkspace(checkout)).join(), /AGENTS.md.*本地已修改/);
  assert.equal(await readFile(entry, 'utf8'), 'custom');
});

test('Roblox 工程复制完整技能与指南，重开保留项目文件', async t => {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/agent-route-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = (await createProject(root, undefined, resolve('../ProjectTypes/Roblox/TemplateStyles/多彩棋格风格'))).project;
  const agent = project.path;
  assert.equal(await readFile(join(agent, 'AGENTS.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(agent, 'Docs/Roblox.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/Docs/Roblox.md', 'utf8'));
  assert.deepEqual(await snapshot(join(agent, '.agents/skills')), await snapshot('../ProjectTypes/Roblox/Skills'));
  await mkdir(join(agent, '.agents', 'skills', 'custom'), { recursive: true });
  await writeFile(join(agent, 'Docs', 'runtime-api.md'), '# 旧副本或项目资料');
  await writeFile(join(agent, '.agents', 'skills', 'custom', 'SKILL.md'), '# 项目技能');
  await rm(join(agent, '.uieditor/sync-manifest.json'));
  await writeFile(join(agent, 'AGENTS.md'), '<!-- UIEditor managed workspace: 旧入口 -->\n旧规范');
  await writeFile(join(agent, 'AGENTS.LOCAL.md'), '# 项目要求');
  await writeFile(join(agent, 'styles', 'Game-DESIGN.md'), '# 自定义风格');
  await writeFile(join(agent, '.gitignore'), '# custom\n/cache/\n');
  const styles = await snapshot(join(agent, 'styles'));
  await syncAgentWorkspace(agent);
  assert.equal(await readFile(join(agent, 'AGENTS.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(agent, 'Docs', 'runtime-api.md'), 'utf8'), '# 旧副本或项目资料');
  assert.equal(await readFile(join(agent, '.agents', 'skills', 'custom', 'SKILL.md'), 'utf8'), '# 项目技能');
  assert.equal(await readFile(join(agent, 'AGENTS.LOCAL.md'), 'utf8'), '# 项目要求');
  assert.deepEqual(await snapshot(join(agent, 'styles')), styles);
  const before = await snapshot(agent), timestamp = (await stat(join(agent, 'AGENTS.md'))).mtimeMs;
  await syncAgentWorkspace(agent);
  assert.deepEqual(await snapshot(agent), before);
  assert.equal((await stat(join(agent, 'AGENTS.md'))).mtimeMs, timestamp);
  assert.equal((await listDocumentAssets(agent, 'templates')).length, 7);
  execFileSync('git', ['init', '-q', agent]);
  assert.equal(execFileSync('git', ['check-ignore', 'AGENTS.md'], { cwd: agent }).toString().trim(), 'AGENTS.md');
  for (const path of ['AGENTS.LOCAL.md', 'Docs/runtime-api.md', '.agents/skills/custom/SKILL.md', 'styles/Game-DESIGN.md']) {
    assert.throws(() => execFileSync('git', ['check-ignore', path], { cwd: agent }), error => (error as { status: number }).status === 1);
  }
});

test('蛋仔空白和棋格工程只安装 SE 提示与项目文档，重开不覆盖定制内容', async t => {
  await mkdir(resolve('test-results'), { recursive: true });
  for (const style of [undefined, resolve('../ProjectTypes/Eggy/TemplateStyles/多彩棋格风格')]) {
    const root = await mkdtemp(resolve('test-results/eggy-guide-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const { project } = await createProject(root, undefined, style, 'eggy');
    const entry = join(project.path, 'AGENTS.md');
    const instructions = await readFile(entry, 'utf8');
    for (const skill of ['eggy-se-ui-dev', 'eggy-se-lua-coding', 'eggy-se-editor-cli', 'eggy-editor-eui-ops-se', 'eggy-se-eui-dev', 'eggy-se-eui-playtest']) assert.ok(instructions.includes(skill));
    assert.doesNotMatch(instructions, /roblox-ui-authoring|uie\.docs\.read/);
    assert.match(instructions, /直接写简体中文.*不翻译/);
    await assert.rejects(stat(join(project.path, '.agents')), /ENOENT/);
    const files = ['Eggy.md', 'chinese-copy.md', 'coding-standards.md', 'editor-api.md', 'presentation-contract.md',
      'runtime-api.md', 'script-contract-example.md', 'ui-authoring.md'];
    assert.deepEqual((await readdir(join(project.path, 'Docs'))).sort(), files);
    for (const file of files) {
      assert.equal(await readFile(join(project.path, 'Docs', file), 'utf8'), await readFile('../ProjectTypes/Eggy/Docs/' + file, 'utf8'));
    }
    for (const file of ['Eggy.md', 'coding-standards.md', 'ui-authoring.md', 'chinese-copy.md']) assert.ok(instructions.includes('Docs/' + file));
    assert.equal((await listDocumentAssets(project.path, 'templates')).length, style ? 7 : 0);
    await writeFile(entry, '# 自定义蛋仔指令');
    const local = [join(project.path, 'styles', 'Game-DESIGN.md'), join(project.path, 'skins', 'checker-title.json'),
      join(project.path, 'styles', 'templates', '标题栏', '标题栏.json')];
    if (style) for (const file of local) await writeFile(file, '项目自定义内容');
    await syncAgentWorkspace(project.path, 'eggy');
    if (style) for (const file of local) assert.equal(await readFile(file, 'utf8'), '项目自定义内容');
    assert.equal(await readFile(entry, 'utf8'), '# 自定义蛋仔指令');
  }
});

test('缺失入口和 LOCAL 会生成，自定义入口、旧忽略规则和 LOCAL 保留；不遍历 Docs/skills 链接', async t => {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/agent-empty-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await syncAgentWorkspace(root);
  assert.match(await readFile(join(root, 'AGENTS.md'), 'utf8'), /uie\.docs\.read/);
  await writeFile(join(root, 'AGENTS.md'), '# 自定义入口');
  await writeFile(join(root, 'AGENTS.LOCAL.md'), '# 保留');
  await writeFile(join(root, '.gitignore'), '/Docs/\n/.agents/skills/\n');
  const outside = join(root, 'outside'); await mkdir(outside);
  await rm(join(root, 'Docs'), { recursive: true });
  await symlink(outside, join(root, 'Docs'), 'junction');
  await syncAgentWorkspace(root);
  assert.equal(await readFile(join(root, 'AGENTS.md'), 'utf8'), '# 自定义入口');
  assert.equal(await readFile(join(root, 'AGENTS.LOCAL.md'), 'utf8'), '# 保留');
  assert.ok((await readFile(join(root, '.gitignore'), 'utf8')).startsWith('/Docs/\n/.agents/skills/\n'));
  assert.deepEqual(await readdir(outside), []);
  await rm(join(root, 'AGENTS.md'));
  await mkdir(join(root, 'AGENTS.md'));
  assert.match((await syncAgentWorkspace(root)).join(), /普通文件/);
});
