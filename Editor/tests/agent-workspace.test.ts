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

test('蛋仔导出记录随游戏工程进入 Git，模板同步保留原内容', async t => {
  await mkdir('test-results', { recursive: true });
  const root = await mkdtemp(resolve('test-results/eggy-history-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { project } = await createProject(root, undefined, undefined, 'eggy');
  const folder = join(project.path, 'eggy-export');
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, 'history.json'), '{"id":"42"}');
  execFileSync('git', ['init', '-q'], { cwd: root });
  await syncAgentWorkspace(project.path, 'eggy');
  assert.equal(await readFile(join(folder, 'history.json'), 'utf8'), '{"id":"42"}');
  const files = execFileSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' });
  assert.match(files, /^UIEditorWorkspace\/eggy-export\/history\.json$/m);
});

test('Git 检出只含同步清单时，首次打开恢复全部编辑器维护文件并保护后续定制', async t => {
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
  for (const path of ['AGENTS.md', 'AGENTS.PROJECT.md', 'Docs/Roblox.md', '.agents/skills/ui-authoring/SKILL.md']) {
    await assert.rejects(stat(join(checkout, path)), { code: 'ENOENT' });
  }
  assert.deepEqual(await readFile(join(checkout, '.gitignore')), await readFile(join(project.path, '.gitignore')));
  assert.deepEqual(await syncAgentWorkspace(checkout), []);
  for (const path of ['AGENTS.md', 'AGENTS.PROJECT.md', 'Docs/Roblox.md', '.agents/skills/ui-authoring/SKILL.md', '.gitignore']) {
    assert.deepEqual(await readFile(join(checkout, path)), await readFile(join(project.path, path)));
  }
  await writeFile(entry, 'custom');
  assert.match((await syncAgentWorkspace(checkout)).join(), /AGENTS.md.*本地已修改/);
  assert.equal(await readFile(entry, 'utf8'), 'custom');
});

test('Roblox 工程安装通用入口、平台规范和技能；重开保留风格与历史项目文件', async t => {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/agent-route-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = (await createProject(root, undefined, resolve('../ProjectTypes/Roblox/TemplateStyles/多彩棋格风格'))).project;
  const agent = project.path;
  assert.equal(await readFile(join(agent, 'AGENTS.md'), 'utf8'), await readFile('../ai-docs/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(agent, 'AGENTS.PROJECT.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.PROJECT.md', 'utf8'));
  await assert.rejects(stat(join(agent, 'AGENTS.LOCAL.md')), /ENOENT/);
  assert.equal(await readFile(join(agent, 'Docs/Roblox.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/Docs/Roblox.md', 'utf8'));
  assert.deepEqual(await snapshot(join(agent, '.agents/skills')), await snapshot('../ai-docs/skills'));
  await mkdir(join(agent, '.agents', 'skills', 'custom'), { recursive: true });
  await writeFile(join(agent, 'Docs', 'runtime-api.md'), '# 旧副本或项目资料');
  await writeFile(join(agent, '.agents', 'skills', 'custom', 'SKILL.md'), '# 项目技能');
  await rm(join(agent, '.uieditor/sync-manifest.json'));
  await rm(join(agent, 'AGENTS.PROJECT.md'));
  await writeFile(join(agent, 'AGENTS.md'), '<!-- UIEditor managed workspace: 旧入口 -->\n旧规范');
  await writeFile(join(agent, 'AGENTS.LOCAL.md'), '# 历史项目要求');
  await writeFile(join(agent, 'styles', 'Game-DESIGN.md'), '# 自定义风格');
  await writeFile(join(agent, '.gitignore'), '# custom\n/cache/\n');
  const styles = await snapshot(join(agent, 'styles'));
  await syncAgentWorkspace(agent);
  assert.equal(await readFile(join(agent, 'AGENTS.md'), 'utf8'), await readFile('../ai-docs/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(agent, 'AGENTS.PROJECT.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.PROJECT.md', 'utf8'));
  assert.equal(await readFile(join(agent, 'Docs', 'runtime-api.md'), 'utf8'), '# 旧副本或项目资料');
  assert.equal(await readFile(join(agent, '.agents', 'skills', 'custom', 'SKILL.md'), 'utf8'), '# 项目技能');
  assert.equal(await readFile(join(agent, 'AGENTS.LOCAL.md'), 'utf8'), '# 历史项目要求', '旧项目文件不自动删除');
  assert.deepEqual(await snapshot(join(agent, 'styles')), styles);
  const before = await snapshot(agent), timestamp = (await stat(join(agent, 'AGENTS.md'))).mtimeMs;
  await syncAgentWorkspace(agent);
  assert.deepEqual(await snapshot(agent), before);
  assert.equal((await stat(join(agent, 'AGENTS.md'))).mtimeMs, timestamp);
  assert.equal((await listDocumentAssets(agent, 'templates')).length, 7);
  execFileSync('git', ['init', '-q', agent]);
  for (const path of ['AGENTS.md', 'AGENTS.PROJECT.md', 'Docs/runtime-api.md', '.agents/skills/custom/SKILL.md']) {
    assert.equal(execFileSync('git', ['check-ignore', path], { cwd: agent }).toString().trim(), path);
  }
  for (const path of ['AGENTS.LOCAL.md', 'styles/Game-DESIGN.md', 'project.json', '.uieditor/sync-manifest.json']) {
    assert.throws(() => execFileSync('git', ['check-ignore', path], { cwd: agent }), error => (error as { status: number }).status === 1);
  }
});

test('蛋仔空白和棋格工程安装通用入口与 SE 平台规范，重开不覆盖受管规范', async t => {
  await mkdir(resolve('test-results'), { recursive: true });
  for (const style of [undefined, resolve('../ProjectTypes/Eggy/TemplateStyles/多彩棋格风格')]) {
    const root = await mkdtemp(resolve('test-results/eggy-guide-'));
    t.after(() => rm(root, { recursive: true, force: true }));
    const { project } = await createProject(root, undefined, style, 'eggy');
    const common = await readFile(join(project.path, 'AGENTS.md'), 'utf8');
    const entry = join(project.path, 'AGENTS.PROJECT.md');
    const instructions = await readFile(entry, 'utf8');
    assert.match(common, /uie\.docs\.read\(\{files:\["AGENTS\.PROJECT\.md"\]\}\)/);
    assert.doesNotMatch(common, /roblox-ui-authoring|eggy-se-ui-dev|uie\.docs\.read\(\{files:\["AGENTS\.md"\]\}\)/);
    assert.doesNotMatch(instructions, /eggy-se-|eggy-editor-eui-ops-se/);
    assert.doesNotMatch(instructions, /roblox-ui-authoring|uie\.docs\.read/);
    assert.match(instructions, /外语展示文案改写为简体中文.*不接入翻译服务/);
    assert.match(instructions, /默认使用可编辑的程序图片/);
    assert.doesNotMatch(common, /默认使用可编辑的程序图片/);
    await assert.rejects(stat(join(project.path, '.agents')), /ENOENT/);
    await assert.rejects(stat(join(project.path, 'AGENTS.LOCAL.md')), /ENOENT/);
    const files = ['Eggy.md', 'chinese-copy.md', 'coding-standards.md', 'editor-api.md', 'presentation-contract.md',
      'runtime-api.md', 'script-contract-example.md', 'ui-authoring.md', 'ui-framework.md'];
    assert.deepEqual((await readdir(join(project.path, 'Docs'))).sort(), files);
    for (const file of files) {
      assert.ok(instructions.includes('Docs/' + file));
      assert.equal(await readFile(join(project.path, 'Docs', file), 'utf8'), await readFile('../ProjectTypes/Eggy/Docs/' + file, 'utf8'));
    }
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

test('缺失通用入口和平台规范会生成；自定义入口保留，旧 LOCAL 原样保留且不再创建', async t => {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/agent-empty-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  await syncAgentWorkspace(root);
  const common = await readFile(join(root, 'AGENTS.md'), 'utf8');
  assert.match(common, /uie\.docs\.read\(\{files:\["AGENTS\.PROJECT\.md"\]\}\)/);
  assert.match(common, /开始任何工作前，必须先读取 @AGENTS\.PROJECT\.md。/);
  assert.match(await readFile(join(root, 'AGENTS.PROJECT.md'), 'utf8'), /Roblox 工程规范/);
  await assert.rejects(stat(join(root, 'AGENTS.LOCAL.md')), /ENOENT/);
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
