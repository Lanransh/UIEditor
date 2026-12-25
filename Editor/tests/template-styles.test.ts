import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve, sep } from 'node:path';
import { createProject, describeError, openProject } from '../electron/projects';
import { listTemplateStyles, previewTemplateStyle, projectStylePath, relocateStyleFile, readTemplateStyle, styleDirectory, templateStylesDirectory } from '../electron/template-styles';
import { robloxStrategy } from '../src/editor/roblox';
import { writeDocument, readDocument, documentFiles } from '../electron/documents';
import { imagePreviewResolver } from '../src/shared/imageAssets';
import { skinLibrary } from '../electron/skins';
import { eggyAuthoringIssues } from '../src/editor/eggyAuthoring';
import { allNodes } from '../src/shared/uiDocument';

test('蛋仔内置模板使用中文名称和文案，棋格风格独立提供七个组件', async () => {
  const root = resolve('../ProjectTypes/Eggy/TemplateStyles');
  const styles = await listTemplateStyles(root, 'eggy');
  assert.ok(styles.some(style => style.name === '多彩棋格风格'));
  for (const { name: style } of styles) {
    const pack = await readTemplateStyle(join(root, style), 'eggy');
    if (style === '多彩棋格风格') {
      assert.equal(pack.templateCount, 7);
      assert.equal(pack.preview.name, '小型窗口');
    }
    for (const { document, path } of pack.templates) {
      assert.equal(path, document.name + '.json');
      assert.match(document.name, /^[\p{Script=Han}]+$/u);
      const visit = (node: typeof document.root) => {
        for (const key of ['Text', 'ButtonText', 'PlaceHolderText']) {
          assert.doesNotMatch(String(node.properties[key] ?? ''), /[a-z]/i);
        }
        node.children.forEach(visit);
      };
      visit(document.root);
    }
  }
});

test('蛋仔风格独立安装，重开保留可编辑节点和脚本', async t => {
  const root = templateStylesDirectory(false, resolve('.'), process.execPath, 'eggy');
  assert.equal(root, resolve('../ProjectTypes/Eggy/TemplateStyles'));
  assert.throws(() => templateStylesDirectory(true, '', resolve('app/editor.exe'), 'eggy'), /平台资料不可用/);
  const style = join(root, '多彩棋格风格');
  const pack = await readTemplateStyle(style, 'eggy');
  assert.equal(pack.preview.name, '小型窗口');
  await assert.rejects(readTemplateStyle(style), /工程类型不匹配/);
  await assert.rejects(readTemplateStyle(resolve('../ProjectTypes/Roblox/TemplateStyles/多彩棋格风格'), 'eggy'), /工程类型不匹配/);
  await mkdir(resolve('test-results'), { recursive: true });
  const parent = await mkdtemp(resolve('test-results/eggy-style-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const { project } = await createProject(parent, undefined, style, 'eggy');
  assert.equal((await openProject(project.path)).manifest.mode, 'eggy');
  const library = await skinLibrary(project.path, [], true);
  assert.equal(library.entries.length, 12);
  assert.deepEqual(library.entries.map(s => s.skin), pack.skins);
  assert.equal(library.uses.filter(r => r.binding.skinId === 'checker-green').length, 3);
  assert.equal(library.uses.filter(r => r.binding.skinId === 'checker-panel').length, 3);
  for (const { path, document } of pack.templates) {
    const installed = join(project.path, projectStylePath(join('template-references', path)));
    assert.deepEqual(await readDocument(installed), document);
    for (const node of allNodes(document.root)) {
      assert.doesNotMatch(JSON.stringify(node.properties), /official:\/\/|builtin:eggy:stud/);
      if (node.className === 'EUIButton') assert.deepEqual(node.skinBinding?.images.map(i => i.field), ['NormalImage']);
      if (node.className === 'EUIImage') assert.ok(node.skinBinding);
    }
  }
});

test('蛋仔制作检查区分独立装饰、缺失绑定和自有图片回执', async () => {
  const pack = await readTemplateStyle(resolve('../ProjectTypes/Eggy/TemplateStyles/多彩棋格风格'), 'eggy');
  const doc = pack.preview;
  const body = doc.root.children[0].children[0];
  delete body.skinBinding;
  body.name = '高光';
  const issues = eggyAuthoringIssues(doc, [], 'project', []);
  assert.ok(issues.some(i => i.severity === 'warning' && i.path.endsWith('高光')));
  assert.ok(issues.some(i => i.severity === 'error' && i.field === 'NormalImage' && i.path.endsWith('Close')));
  body.properties.Image = 'official://image/11017';
  assert.ok(eggyAuthoringIssues(doc, [], 'project', []).some(i => i.severity === 'error' && i.path.endsWith('高光')));
  body.properties.Image = 'custom://123';
  body.eggyImages = { Image: { id: 'icon', project: 'project', uri: 'custom://123', sha256: 'a'.repeat(64) } };
  const status = (project: string) => eggyAuthoringIssues(doc, [], project, []).filter(i => i.path.endsWith('高光')).map(i => i.severity);
  assert.deepEqual(status('project'), ['warning']);
  assert.deepEqual(status('another'), ['error']);
});

test('蛋仔风格拒绝缺失绑定、错误文件名和离线不可用的皮肤图层', async t => {
  await mkdir('test-results', { recursive: true });
  const dir = await mkdtemp(resolve('test-results/invalid-skin-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const style = resolve('../ProjectTypes/Eggy/TemplateStyles/多彩棋格风格');
  await fs.cp(style, dir, { recursive: true });
  const file = join(dir, 'skins', 'checker-title.json');
  const skin = JSON.parse(await readFile(file, 'utf8'));
  const read = () => readTemplateStyle(dir, 'eggy');
  await writeFile(file, JSON.stringify({ ...skin, id: 'different' }));
  await assert.rejects(read(), /文件名/);
  const image = skin.images[0];
  image.id = 'changed';
  await writeFile(file, JSON.stringify(skin));
  await assert.rejects(read(), /TitleSurface.*Image.*checker-title\/normal/);
  image.root.children.find((layer: { className: string }) => layer.className === 'ImageLabel').imageAssetId = 'foreign';
  await writeFile(file, JSON.stringify(skin));
  await assert.rejects(read(), /无法离线解析图片 foreign/);
});

async function assertInstalledFile(workspace: string, style: string, file: { path: string; content: Buffer }) {
  if (file.path.startsWith(`template-references${sep}`) && file.path.endsWith('.json')) {
    for (const output of documentFiles(join(workspace, projectStylePath(file.path)), await readDocument(join(style, file.path)))) {
      assert.equal(await readFile(output.path, 'utf8'), output.content, output.path);
    }
  } else {
    assert.deepEqual(await readFile(join(workspace, projectStylePath(file.path))), relocateStyleFile(file).content, file.path);
  }
}

async function fixture(t: TestContext) {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/styles-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const library = join(root, 'TemplateStyles');
  const style = join(library, '定制 风格');
  await mkdir(style, { recursive: true });
  const agents = '# 项目助手\r\n\r\n只沿用作者风格，不用默认规范。\r\n[设计](Game-DESIGN.md)\r\n';
  const design = '# 设计\n\n作者自定义文字规范：GothamBold 30px。\n[窗口](../template-references/窗口/Small.rbxui.json)\n[资源](assets/icon.txt)\n[技能](.agents/skills/check/SKILL.md)\n';
  await writeFile(join(style, 'AGENTS.md'), agents);
  await writeFile(join(style, 'Game-DESIGN.md'), design);
  await writeDocument(join(style, 'template-references', '窗口', 'Small.rbxui.json'), robloxStrategy.createDocument('Small'));
  await mkdir(join(style, 'assets', 'nested'), { recursive: true });
  await writeFile(join(style, 'assets', 'icon.txt'), Buffer.from([0, 128, 255, 42]));
  await writeFile(join(style, 'assets', 'nested', 'more.txt'), 'more');
  await mkdir(join(style, '.agents', 'skills', 'check', 'references'), { recursive: true });
  await writeFile(join(style, '.agents', 'skills', 'check', 'SKILL.md'), '---\r\nname: check\r\ndescription: Style check\r\n---\r\n# 检查\n[规范](../../../Game-DESIGN.md)\n[规则](references/rules.md)\n');
  await writeFile(join(style, '.agents', 'skills', 'check', 'references', 'rules.md'), '自检规则');
  await mkdir(join(style, 'references'));
  await writeFile(join(style, 'references', 'notes.md'), '专项说明');
  await mkdir(join(style, 'Runtime'));
  await writeFile(join(style, 'Runtime', 'secret.txt'), 'not a style');
  await mkdir(join(style, 'assets', 'node_modules'));
  await writeFile(join(style, 'assets', 'node_modules', 'ignored.txt'), 'not a resource');
  await writeFile(join(style, 'assets', 'runtime.log'), 'ignore');
  await writeFile(join(style, 'unrelated.txt'), 'ignore');
  const parent = join(root, '新项目');
  await mkdir(parent);
  return { root, library, style, parent, agents, design };
}

test('发现风格：名称、作者说明、真实模板数量；坏风格可见并反馈，空库可用', async t => {
  const { root, library, style } = await fixture(t);
  await mkdir(join(library, '坏风格'));
  await mkdir(join(library, '.seed-unfinished'));
  const styles = await listTemplateStyles(library);
  const good = styles.find(item => item.id === '定制 风格')!;
  assert.equal(good.name, '定制 风格');
  assert.equal(good.description, '作者自定义文字规范：GothamBold 30px。');
  assert.equal(good.templateCount, 1);
  assert.equal(good.preview?.name, 'Small');
  assert.equal(good.problem, undefined);
  assert.match(styles.find(item => item.id === '坏风格')!.problem!, /Game-DESIGN.md/);
  assert.equal(styles.find(item => item.id === '坏风格')!.preview, undefined);
  assert.equal(styles.length, 2);
  assert.equal(styleDirectory(library, good.id), style);
  for (const id of [null, '', '..', '.', '../outside', 'a/b', 'a\\b', 'C:\\outside']) assert.throws(() => styleDirectory(library, id), /标识无效/);
  assert.deepEqual(await listTemplateStyles(join(root, 'missing')), []);
  await writeFile(join(root, 'not-directory'), 'keep');
  await assert.rejects(listTemplateStyles(join(root, 'not-directory')), /链接或其他文件类型/);
});

test('风格缩略图优先按规范首个模板链接选择，没有链接时稳定排序回退，不依赖固定模板名', async t => {
  const { style, library } = await fixture(t);
  await rm(join(style, 'template-references', '窗口'), { recursive: true });
  await writeDocument(join(style, 'template-references', 'A.rbxui.json'), robloxStrategy.createDocument('FirstFile'));
  await writeDocument(join(style, 'template-references', 'Z.rbxui.json'), robloxStrategy.createDocument('AuthorCover'));
  await writeFile(join(style, 'Game-DESIGN.md'), '# 风格\n\n说明\n[封面](../template-references/Z.rbxui.json)\n[另一个](../template-references/A.rbxui.json)');
  assert.equal((await listTemplateStyles(library))[0].preview?.name, 'AuthorCover');
  await writeFile(join(style, 'Game-DESIGN.md'), '# 风格\n\n说明');
  assert.equal((await listTemplateStyles(library))[0].preview?.name, 'FirstFile');
  assert.equal((await readTemplateStyle(style)).templateCount, 2);
});

test('画风查看返回全部校验过的模板和实际目录，每次重新读盘且不修改原件', async t => {
  const { root, library, style } = await fixture(t);
  const document = robloxStrategy.createDocument('Close');
  await writeDocument(join(style, 'template-references', 'Close.rbxui.json'), document);
  const before = await readTemplateStyle(style);
  const preview = await previewTemplateStyle(library, '定制 风格');
  assert.equal(preview.directory, style);
  assert.deepEqual(preview.templates.map(item => item.path).sort(), ['Close.rbxui.json', join('窗口', 'Small.rbxui.json')].sort());
  assert.deepEqual(preview.templates.find(item => item.path === 'Close.rbxui.json')!.document, document);
  for (const file of before.files) assert.deepEqual(await readFile(join(style, file.path)), file.content);
  document.name = 'UpdatedClose';
  await writeDocument(join(style, 'template-references', 'Close.rbxui.json'), document);
  assert.equal((await previewTemplateStyle(library, '定制 风格')).templates.find(item => item.path === 'Close.rbxui.json')!.document.name, document.name);
  await assert.rejects(previewTemplateStyle(library, '../outside'), /标识无效/);
  await assert.rejects(previewTemplateStyle(library, '不存在'), /无法读取/);
  await writeFile(join(style, 'template-references', 'Close.rbxui.json'), '{}');
  await assert.rejects(previewTemplateStyle(library, '定制 风格'), /模板损坏/);
  await symlink(style, join(root, 'linked'), 'junction');
  await assert.rejects(previewTemplateStyle(root, 'linked'), /链接/);
});

test('整套独立复制：模板子目录、提示词原始字节、文字规范、二进制资源、skills；移动和重开保持相对引用', async t => {
  const { root, style, parent, agents, design } = await fixture(t);
  const { files } = await readTemplateStyle(style);
  const { project } = await createProject(parent, undefined, style);
  assert.deepEqual((await readdir(project.path)).sort(), ['.agents', '.gitignore', '.uieditor', 'AGENTS.PROJECT.md', 'AGENTS.md', 'Docs', 'interfaces', 'project.json', 'styles']);
  for (const file of files) await assertInstalledFile(project.path, style, file);
  assert.equal(await readFile(join(project.path, 'AGENTS.md'), 'utf8'), await readFile('../ai-docs/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(project.path, 'AGENTS.PROJECT.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.PROJECT.md', 'utf8'));
  assert.equal(await readFile(join(project.path, 'styles', 'Game-DESIGN.md'), 'utf8'), design.replace('../template-references/', 'templates/').replace('.agents/skills/', 'skills/').replaceAll('.rbxui.json', '.json').replace('Small.json', 'Small/Small.json'));
  assert.ok(files.every(file => !file.path.includes('Runtime') && !file.path.includes('node_modules') && !file.path.endsWith('.log') && file.path !== 'unrelated.txt'));

  const secondParent = join(root, '另一个项目');
  await mkdir(secondParent);
  const second = (await createProject(secondParent, undefined, style)).project;
  await writeFile(join(project.path, 'AGENTS.md'), '项目定制入口');
  await writeFile(join(project.path, 'AGENTS.PROJECT.md'), '项目定制的平台规范');
  await writeFile(join(style, 'AGENTS.md'), '全局定制入口');
  assert.equal(await readFile(join(second.path, 'AGENTS.md'), 'utf8'), await readFile('../ai-docs/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(second.path, 'AGENTS.PROJECT.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.PROJECT.md', 'utf8'));
  assert.equal(await readFile(join(project.path, 'AGENTS.md'), 'utf8'), '项目定制入口');
  assert.equal(await readFile(join(project.path, 'AGENTS.PROJECT.md'), 'utf8'), '项目定制的平台规范');
  assert.equal((await openProject(project.path)).manifest.id, project.manifest.id);
  const existing = await createProject(parent, undefined, join(root, 'nonexistent-style'));
  assert.equal(existing.kind, 'existing');
  assert.equal(await readFile(join(project.path, 'AGENTS.md'), 'utf8'), '项目定制入口');
  await rename(parent, join(root, '移动后'));
  const moved = await openProject(join(root, '移动后', 'UIEditorWorkspace'));
  assert.deepEqual(moved.manifest, project.manifest);
  assert.deepEqual(await readDocument(resolve(moved.path, 'styles/templates/窗口/Small/Small.json')), await readDocument(join(style, 'template-references', '窗口', 'Small.rbxui.json')));
  assert.equal(await readFile(join(moved.path, 'styles', 'skills', 'check', 'references', 'rules.md'), 'utf8'), '自检规则');
});

test('来源缺失、必要文档为空、模板损坏或无模板时回滚；已存在无效目录不覆盖', async t => {
  const { root, style, parent } = await fixture(t);
  await assert.rejects(createProject(parent, undefined, join(root, 'missing')), /无法读取模板风格 missing/);
  assert.deepEqual(await readdir(parent), []);
  await writeFile(join(style, 'Game-DESIGN.md'), ' ');
  await assert.rejects(createProject(parent, undefined, style), /文档为空/);
  assert.deepEqual(await readdir(parent), []);
  await writeFile(join(style, 'Game-DESIGN.md'), '# good');
  const template = join(style, 'template-references', '窗口', 'Small.rbxui.json');
  for (const content of ['{bad', JSON.stringify({ format: 'bad' })]) {
    await writeFile(template, content);
    await assert.rejects(createProject(parent, undefined, style), /模板损坏/);
    assert.equal(await readFile(template, 'utf8'), content);
    assert.deepEqual(await readdir(parent), []);
  }
  await rm(template);
  await assert.rejects(createProject(parent, undefined, style), /没有可读取/);
  assert.deepEqual(await readdir(parent), []);
  await mkdir(join(parent, 'UIEditorWorkspace'));
  await writeFile(join(parent, 'UIEditorWorkspace', 'keep.txt'), 'keep');
  await assert.rejects(createProject(parent, undefined, style), /已存在/);
  assert.equal(await readFile(join(parent, 'UIEditorWorkspace', 'keep.txt'), 'utf8'), 'keep');
  await assert.rejects(createProject(parent, 'recent', style), /不能同时/);
});

test('必要文档必须是普通文件，不把同名目录或模板根目录文件当作制作包', async t => {
  const { style, parent } = await fixture(t);
  await rm(join(style, 'Game-DESIGN.md'));
  await mkdir(join(style, 'Game-DESIGN.md'));
  await writeFile(join(style, 'Game-DESIGN.md', 'fake.txt'), 'not an entry');
  await assert.rejects(createProject(parent, undefined, style), /Game-DESIGN.md.*其他文件类型/);
  assert.deepEqual(await readdir(parent), []);
  await rm(join(style, 'Game-DESIGN.md'), { recursive: true });
  await writeFile(join(style, 'Game-DESIGN.md'), '# AI');
  await rm(join(style, 'template-references'), { recursive: true });
  await writeFile(join(style, 'template-references'), 'not a folder');
  await assert.rejects(createProject(parent, undefined, style), /其他文件类型/);
  assert.deepEqual(await readdir(parent), []);
});

test('拒绝链接根、链接子目录及 skills 父目录联接，不把项目外文件复制进来', async t => {
  const { root, style, parent, library } = await fixture(t);
  const outside = join(root, 'outside');
  await mkdir(outside);
  const linked = join(library, '链接风格');
  await symlink(style, linked, 'junction');
  assert.match((await listTemplateStyles(library)).find(item => item.id === '链接风格')!.problem!, /链接/);
  await assert.rejects(createProject(parent, undefined, linked), /链接/);
  assert.deepEqual(await readdir(parent), []);
  await symlink(outside, join(style, 'assets', 'linked'), 'junction');
  await assert.rejects(createProject(parent, undefined, style), /符号链接/);
  assert.deepEqual(await readdir(parent), []);
  await rm(join(style, 'assets', 'linked'));
  await rm(join(style, '.agents'), { recursive: true });
  await symlink(outside, join(style, '.agents'), 'junction');
  await assert.rejects(createProject(parent, undefined, style), /链接/);
  assert.deepEqual(await readdir(parent), []);
});

test('相对文档引用必须在目标项目闭合，不依赖本机绝对路径或遗漏资源', async t => {
  const { style, parent } = await fixture(t);
  for (const link of ['assets/missing.png', '../../outside.txt', 'C:/external.txt', 'file:///external.txt']) {
    await writeFile(join(style, 'Game-DESIGN.md'), `# AI\n[资源](${link})`);
    await assert.rejects(createProject(parent, undefined, style), /引用/);
    assert.deepEqual(await readdir(parent), []);
  }
  const document = robloxStrategy.createDocument('Image');
  const image = robloxStrategy.createNode('ImageLabel');
  image.imageAssetId = 'source-only-id';
  document.root.children.push(image);
  await writeFile(join(style, 'Game-DESIGN.md'), '# AI');
  await writeDocument(join(style, 'template-references', 'Image.rbxui.json'), document);
  await assert.rejects(createProject(parent, undefined, style), /来源图片库/);
});

test('访问受限明确反馈，复制中途失败清理已创建的文件和目录', async t => {
  const { style, parent, library } = await fixture(t);
  const originalRead = fs.readFile;
  t.mock.method(fs, 'readFile', async (...args: Parameters<typeof fs.readFile>) => {
    if (String(args[0]) === join(style, 'Game-DESIGN.md')) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    return originalRead(...args);
  });
  syncBuiltinESMExports();
  assert.match((await listTemplateStyles(library))[0].problem!, /Game-DESIGN.md.*permission denied/);
  await assert.rejects(createProject(parent, undefined, style), /permission denied/);
  assert.deepEqual(await readdir(parent), []);
  t.mock.restoreAll();
  syncBuiltinESMExports();
  const originalOpen = fs.open;
  t.mock.method(fs, 'open', async (...args: Parameters<typeof fs.open>) => {
    if (String(args[0]).endsWith(`${sep}Game-DESIGN.md`)) throw Object.assign(new Error('copy failed'), { code: 'ENOSPC' });
    return originalOpen(...args);
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  await assert.rejects(createProject(parent, undefined, style), error => describeError(error).includes('磁盘空间不足'));
  assert.deepEqual(await readdir(parent), []);
  assert.ok((await readFile(join(style, 'Game-DESIGN.md'), 'utf8')).includes('作者自定义文字规范'));
});

test('打包画风更新后新建工程读取新版，不使用外置旧副本或修改已有工程', async t => {
  const { root, style, agents, design } = await fixture(t);
  const application = join(root, 'ToolRuntime', 'UIEditor-win32-x64');
  const resources = join(application, 'resources', 'ProjectTypes', 'Roblox', 'TemplateStyles');
  await mkdir(resources, { recursive: true });
  await writeFile(join(resources, '../ProjectType.json'), '{"id":"roblox","name":"Roblox"}');
  const external = join(root, 'ToolRuntime', 'TemplateStyles');
  await fs.cp(style, join(resources, '定制 风格'), { recursive: true });
  await fs.cp(style, join(external, '定制 风格'), { recursive: true });
  const active = templateStylesDirectory(true, join(application, 'resources', 'app.asar'), join(application, 'UIEditor.exe'));
  const firstParent = join(root, 'first');
  await mkdir(firstParent);
  const first = (await createProject(firstParent, undefined, styleDirectory(active, '定制 风格'))).project;
  const templatePath = join('template-references', '窗口', 'Small.rbxui.json');
  const originalTemplate = await readFile(join(first.path, projectStylePath(templatePath)));
  const updatedAgents = '# Updated UI assistant\nAll display text must be English. Use the question-mark placeholder for content icons.\n';
  const updatedDesign = '# Updated style\nEnglish-only UI; builtin:roblox:placeholder for all content icons.\n';
  await writeFile(join(resources, '定制 风格', 'AGENTS.md'), updatedAgents);
  await writeFile(join(resources, '定制 风格', 'Game-DESIGN.md'), updatedDesign);
  await writeDocument(join(resources, '定制 风格', templatePath), robloxStrategy.createDocument('UpdatedWindow'));
  assert.equal((await listTemplateStyles(active))[0].description, 'English-only UI; builtin:roblox:placeholder for all content icons.');
  assert.equal((await previewTemplateStyle(active, '定制 风格')).directory, join(resources, '定制 风格'));
  const nextParent = join(root, 'next');
  await mkdir(nextParent);
  const next = (await createProject(nextParent, undefined, styleDirectory(active, '定制 风格'))).project;
  assert.equal(await readFile(join(next.path, 'AGENTS.md'), 'utf8'), await readFile('../ai-docs/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(next.path, 'AGENTS.PROJECT.md'), 'utf8'), await readFile('../ProjectTypes/Roblox/AGENTS.PROJECT.md', 'utf8'));
  assert.equal(await readFile(join(next.path, 'styles', 'Game-DESIGN.md'), 'utf8'), updatedDesign);
  assert.deepEqual(await readFile(join(next.path, projectStylePath(templatePath))), await readFile(join(resources, '定制 风格', templatePath)));
  await openProject(first.path);
  assert.equal(await readFile(join(first.path, 'AGENTS.md'), 'utf8'), await readFile('../ai-docs/AGENTS.md', 'utf8'));
  assert.equal(await readFile(join(first.path, 'styles', 'Game-DESIGN.md'), 'utf8'), design.replace('../template-references/', 'templates/').replace('.agents/skills/', 'skills/').replaceAll('.rbxui.json', '.json').replace('Small.json', 'Small/Small.json'));
  assert.deepEqual(await readFile(join(first.path, projectStylePath(templatePath))), originalTemplate);
  assert.equal(await readFile(join(external, '定制 风格', 'Game-DESIGN.md'), 'utf8'), design);
});

test('开发直接读取仓库画风，打包直接读取应用资源，不回退到外置目录', async t => {
  const { root, style } = await fixture(t);
  for (const path of [join(root, 'ProjectTypes/Roblox'), join(root, 'ToolRuntime/UIEditor-win32-x64/resources/ProjectTypes/Roblox')]) {
    await mkdir(path, { recursive: true });
    await writeFile(join(path, 'ProjectType.json'), '{"id":"roblox","name":"Roblox"}');
  }
  assert.equal(templateStylesDirectory(false, join(root, 'Editor'), join(root, 'electron.exe')), join(root, 'ProjectTypes', 'Roblox', 'TemplateStyles'));
  const application = join(root, 'ToolRuntime', 'UIEditor-win32-x64');
  const active = templateStylesDirectory(true, join(application, 'resources', 'app.asar'), join(application, 'UIEditor.exe'));
  assert.equal(active, join(application, 'resources', 'ProjectTypes', 'Roblox', 'TemplateStyles'));
  await fs.cp(style, join(root, 'ToolRuntime', 'TemplateStyles', '定制 风格'), { recursive: true });
  assert.deepEqual(await listTemplateStyles(active), []);
  await assert.rejects(previewTemplateStyle(active, '定制 风格'), /无法读取/);
  assert.equal((await listTemplateStyles(join(root, 'ToolRuntime', 'TemplateStyles'))).length, 1);
});

test('随应用提供的 多彩棋格风格：7 个鲜明配色模板和完整工作规则，排除展示页，项目内链接闭合', async t => {
  const { parent } = await fixture(t);
  const root = resolve('../ProjectTypes/Roblox/TemplateStyles');
  const style = join(root, '多彩棋格风格');
  const styles = await listTemplateStyles(root);
  assert.equal(styles.length, 1);
  assert.equal(styles[0].id, '多彩棋格风格');
  assert.equal(styles[0].problem, undefined);
  assert.equal(styles[0].templateCount, 7);
  assert.equal(styles[0].preview?.root.name, 'SmallWindowUI');
  const { files } = await readTemplateStyle(style);
  const project = (await createProject(parent, undefined, style)).project;
  assert.deepEqual((await readdir(join(project.path, 'styles', 'templates'))).sort(), ['CloseButton', 'LargeWindow', 'MediumWindow', 'OperationButtonExamples', 'ProgressBar', 'SmallWindow', 'Title']);
  for (const file of files) await assertInstalledFile(project.path, style, file);
  const colors: Record<string, string> = {
    TitleImg: '#df1a23',
    ConfirmBtn: '#67ed14', CancelBtn: '#638079', BuyBtn: '#67ed14',
    PaidPurchaseBtn: '#ffd633', EquipBtn: '#67ed14', UnequipBtn: '#f2654d',
    ProgressBarImg: '#571018', ProgressFillImg: '#ff2b35',
  };
  for (const file of files.filter(file => file.path.endsWith('.rbxui.json'))) {
    const document = robloxStrategy.validate(JSON.parse(file.content.toString('utf8')));
    const checkStyle = (node: typeof document.root) => {
      assert.notEqual(node.name, 'BackgroundImg', `${file.path} 不应包含展示背景`);
      if (typeof node.properties.Text === 'string') {
        assert.doesNotMatch(node.properties.Text, /\p{Script=Han}/u, `${file.path} ${node.name} 使用英文文案`);
      }
      if (colors[node.name]) assert.equal(node.properties.BackgroundColor3, colors[node.name], `${file.path} ${node.name}`);
      if (node.name === 'PaidPurchaseBtn') {
        assert.equal(node.children.find(child => child.name === 'BottomEdgeImg')?.properties.BackgroundColor3, '#e58a25');
        assert.ok(!node.children.some(child => child.className === 'UIGradient'), '付费按钮使用纯色，不添加渐变');
      }
      if (['TitleTxt', 'ButtonTxt', 'ProgressTxt'].includes(node.name)) {
        assert.equal(node.properties.TextColor3, '#ffffff', `${file.path} ${node.name} 使用白字描边`);
        assert.equal(node.children.find(child => child.name === 'TextStroke')?.properties.Enabled, true);
      }
      assert.notEqual(node.name, 'CloseBtn', `${file.path} 不保留旧文字关闭按钮`);
      if (node.name === 'CloseSurfaceImg') {
        assert.equal(node.className, 'ImageButton');
        assert.equal(node.properties.Image, 'rbxassetid://98802390031827');
        assert.equal(node.properties.ScaleType, 'Fit');
        assert.equal(node.properties.BackgroundTransparency, 1);
        assert.deepEqual(node.children, []);
        assert.equal(node.imageAssetId, undefined);
        const preview = imagePreviewResolver()(node)!;
        assert.ok(preview, '关闭图片在无来源工程图片库时仍可预览');
        const png = Buffer.from(preview.dataUrl.split(',')[1], 'base64');
        assert.equal(png.readUInt32BE(16), 52);
        assert.equal(png.readUInt32BE(20), 52);
        assert.doesNotMatch(document.scripts.source, /CloseSurfaceImg\.CloseBtn/);
        assert.ok(document.scripts.source.includes(`\"${document.name === 'CloseButton' ? '' : 'TitleBox.'}CloseSurfaceImg\"`));
      }
      node.children.forEach(checkStyle);
    };
    checkStyle(document.root);
  }
  const design = await readFile(join(project.path, 'styles', 'Game-DESIGN.md'), 'utf8');
  for (const rule of ['GothamBold', '30', 'CloseSurfaceImg', 'CloseBtn', 'PaidPurchaseBtn', '#FFD633', '#E58A25', '#DF1A23', '标题不固定红色', 'Current / Target']) assert.ok(design.includes(rule), rule);
  for (const content of [design]) {
    for (const rule of ['默认只参考布局', '只有用户明确要求参考配色', '不保留', '英文', '按钮语义色']) assert.ok(content.includes(rule), rule);
  }
  const check = await readFile(join(project.path, 'styles', 'skills', 'ui-editor-style-check', 'SKILL.md'), 'utf8');
  for (const content of [design, check]) {
    for (const color of ['#FFD633', '#E58A25']) assert.ok(content.includes(color), color);
    assert.doesNotMatch(content, /付费紫色|紫色用于付费|#D03BF2|#691582/i);
  }
  for (const rule of ['默认只对照布局', '不沿用截图颜色', '原语言已转成英文', '各状态文案均为英文']) assert.ok(check.includes(rule), rule);
});


test('风格技能独立安装；同一风格内声明同名仍拒绝，不留下半成品', async t => {
  const { root, style, parent } = await fixture(t);
  const created = (await createProject(parent, undefined, style)).project;
  assert.match(await readFile(join(created.path, '.agents', 'skills', 'roblox-ui-authoring', 'SKILL.md'), 'utf8'), /name: roblox-ui-authoring/);
  assert.ok((await readFile(join(created.path, 'styles', 'skills', 'check', 'SKILL.md'), 'utf8')).includes('name: check'));
  assert.ok(!(await readTemplateStyle(style)).files.some(file => file.path === 'AGENTS.md'));
  const target = join(root, 'conflict');
  await mkdir(target);
  await mkdir(join(style, '.agents', 'skills', 'other'));
  await writeFile(join(style, '.agents', 'skills', 'other', 'SKILL.md'), '---\nname: check\ndescription: duplicate\n---\n');
  await assert.rejects(createProject(target, undefined, style), /风格技能同名/);
  assert.deepEqual(await readdir(target), []);
});

test('空白、风格与历史克隆均不依赖工作目录，安装平台技能与完整参考', async t => {
  const { root, parent, style } = await fixture(t);
  const cwd = process.cwd();
  try {
    process.chdir(root);
    const first = (await createProject(parent)).project;
    const nextParent = join(root, 'next'), styledParent = join(root, 'styled');
    await mkdir(nextParent); await mkdir(styledParent);
    const next = (await createProject(nextParent, first.path)).project;
    const styled = (await createProject(styledParent, undefined, style)).project;
    for (const project of [first, next, styled]) {
      assert.equal(await readFile(join(project.path, 'AGENTS.md'), 'utf8'), await readFile(join(cwd, '../ai-docs/AGENTS.md'), 'utf8'));
      assert.ok((await readFile(join(project.path, '.agents/skills/roblox-ui-authoring/references/editor-api.md'))).length);
      assert.equal((await openProject(project.path)).manifest.id, project.manifest.id);
    }
  } finally { process.chdir(cwd); }
});
