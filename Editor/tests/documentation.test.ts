import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createServer, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { loadDocumentation } from '../mcp/documentation';
import { definitions, validateTool } from '../src/shared/automation-tools';

const commonSkills = ['mini-ui-authoring', 'ui-authoring', 'ui-cross-platform-migration', 'ui-localization', 'ui-platforms', 'ui-script-api', 'ui-scripting'];

async function fixture(t: TestContext) {
  await mkdir(resolve('test-results'), { recursive: true });
  const root = await mkdtemp(resolve('test-results/docs-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const put = async (file: string, content: string) => {
    await mkdir(dirname(join(root, file)), { recursive: true });
    await writeFile(join(root, file), content, 'utf8');
  };
  await put('AGENTS.PROJECT.md', '# Entry\nentry keyword');
  await put('skills/author/SKILL.md', '---\nname: author\ndescription: >-\n  Make UI.\n  Use when editing.\n---\n# Author\nkeyword\n[Reference](references/nodes.md)');
  await put('skills/author/references/nodes.md', '# Nodes\nkeyword keyword\nonClick\nonHover\nliteral a.b\nfirst\nsecond');
  await put('skills/author-extra/SKILL.md', '---\nname: author-extra\ndescription: Extra UI task.\n---\nkeyword');
  await put('Docs/legacy.md', 'secret');
  await put('.agents/skills/old/SKILL.md', 'secret');
  await put('private.txt', 'secret keyword');
  return { root, put };
}

test('read explicitly selects a Markdown file; entry alone includes parsed skills; snapshot is immutable', async t => {
  const { root, put } = await fixture(t);
  const docs = await loadDocumentation(root);
  const entry = docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0];
  assert.deepEqual(entry.skills?.map(skill => skill.name), ['author', 'author-extra']);
  assert.equal(entry.skills?.[0].description, 'Make UI. Use when editing.');
  const skill = docs.read({ files: [entry.skills![0].file] }).documents[0];
  assert.ok(skill.content.startsWith('---\n'));
  assert.equal('skills' in skill, false);
  assert.equal('documentRevision' in skill, false);
  await put('AGENTS.PROJECT.md', 'changed');
  assert.equal(docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].content, entry.content);
  assert.deepEqual((await docs.search({ pattern: 'entry' })).files, ['AGENTS.PROJECT.md']);
  assert.equal((await loadDocumentation(root)).read({ files: ['AGENTS.PROJECT.md'] }).documents[0].content, 'changed');
  await put('skills/author/references/new.md', 'new reference');
  assert.equal((await loadDocumentation(root)).read({ files: ['skills/author/references/new.md'] }).documents[0].content, 'new reference');
  await put('skills/new-skill/SKILL.md', '---\nname: new-skill\ndescription: New editing task.\n---\n# New skill');
  assert.equal(docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].skills?.length, 2);
  assert.equal((await loadDocumentation(root)).read({ files: ['AGENTS.PROJECT.md'] }).documents[0].skills?.length, 3);
});

test('files-only read preserves order, duplicates, entry metadata and atomic failure', async t => {
  const { root } = await fixture(t), docs = await loadDocumentation(root);
  const files = ['skills/author/SKILL.md', 'AGENTS.PROJECT.md', 'skills/author/SKILL.md'];
  const result = docs.read({ files });
  assert.deepEqual(Object.keys(result).sort(), ['documents']);
  assert.deepEqual(result.documents.map(document => document.file), files);
  assert.deepEqual(result.documents, files.map(file => docs.read({ files: [file] }).documents[0]));
  assert.ok(result.documents.every(document => !('documentRevision' in document)));
  assert.equal('skills' in result.documents[0], false);
  assert.equal(result.documents[1].skills?.length, 2);
  for (const args of [{ files: [] }, { files: ['AGENTS.PROJECT.md', null] }, { files: ['AGENTS.PROJECT.md'], file: 'AGENTS.PROJECT.md' },
    { file: 'AGENTS.PROJECT.md' }, { files: ['AGENTS.PROJECT.md', '../escape.md'] }, { files: ['AGENTS.PROJECT.md', 'private.txt'] }]) {
    assert.throws(() => docs.read(args), /DOCS_/);
  }
  const schema = definitions.find(tool => tool.name === 'uie.docs.read')!.inputSchema;
  assert.deepEqual(schema.required, ['files']);
  assert.equal('file' in schema.properties, false);
  assert.deepEqual(schema.properties.files, { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } });
});

test('literal/regex search returns only sorted unique paths; line matching and component-scoped paths', async t => {
  const { root } = await fixture(t), docs = await loadDocumentation(root);
  const result = (await docs.search({ pattern: 'keyword', maxResults: 20 }));
  assert.deepEqual(Object.keys(result).sort(), ['files', 'truncated']);
  assert.deepEqual(result.files, [...result.files].sort());
  assert.equal(result.files.length, 4);
  assert.equal(result.truncated, false);
  assert.deepEqual((await docs.search({ pattern: 'onClick|onHover', mode: 'regex' })).files, ['skills/author/references/nodes.md']);
  assert.deepEqual((await docs.search({ pattern: 'onClick|onHover' })).files, []);
  assert.equal((await docs.search({ pattern: 'a.b' })).files.length, 1);
  assert.equal((await docs.search({ pattern: '^on(Click|Hover)$', mode: 'regex' })).files.length, 1);
  assert.equal((await docs.search({ pattern: '[?()]', mode: 'regex' })).truncated, false, 'literal special characters inside classes are not special groups');
  assert.equal((await docs.search({ pattern: '\\\\1', mode: 'regex' })).truncated, false, 'escaped backslashes are not backreferences');
  assert.ok((await docs.search({ pattern: ' ' })).files.length > 0);
  assert.deepEqual((await docs.search({ pattern: 'first\\s+second', mode: 'regex' })).files, []);
  assert.deepEqual((await docs.search({ pattern: 'keyword', path: 'skills/author/' })).files, [
    'skills/author/SKILL.md', 'skills/author/references/nodes.md',
  ]);
  assert.deepEqual((await docs.search({ pattern: 'keyword', path: 'AGENTS.PROJECT.md' })).files, ['AGENTS.PROJECT.md']);
  assert.deepEqual((await docs.search({ pattern: 'nothing' })), { files: [], truncated: false });
  for (const file of result.files) assert.equal(docs.read({ files: [file] }).documents[0].file, file);
});

test('search file and JSON limits preserve complete paths; exact limit can report complete', async t => {
  const { root, put } = await fixture(t);
  for (let i = 0; i < 25; ++i) await put(`skills/author/references/${String(i).padStart(2, '0')}.md`, 'match');
  const docs = await loadDocumentation(root);
  assert.equal((await docs.search({ pattern: 'match' })).files.length, 10);
  assert.equal((await docs.search({ pattern: 'match' })).truncated, true);
  assert.equal((await docs.search({ pattern: 'match', maxResults: 20 })).files.length, 20);
  assert.equal((await docs.search({ pattern: 'match', maxResults: 20 })).truncated, true);
  assert.equal((await docs.search({ pattern: 'keyword', maxResults: 4 })).truncated, false);
  for (let i = 0; i < 12; ++i) await put(`skills/author/references/${'x'.repeat(180)}${i}.md`, 'huge');
  const long = await loadDocumentation(root), result = (await long.search({ pattern: 'huge', maxResults: 20 }));
  assert.equal(result.truncated, true);
  assert.ok(result.files.length > 0 && result.files.length < 12);
  assert.ok(JSON.stringify(result).length <= 2000);
  for (const file of result.files) assert.equal(long.read({ files: [file] }).documents[0].content, 'huge');
});

test('parameters, path escapes, regex errors and resource exhaustion are identifiable', async t => {
  const { root, put } = await fixture(t);
  await put('skills/author/references/pathological.md', 'a'.repeat(30000) + '!');
  const docs = await loadDocumentation(root);
  for (const args of [{}, { files: [] }, { files: '' }, { files: [4] }, { file: 'AGENTS.PROJECT.md' }, { files: ['AGENTS.PROJECT.md'], extra: true }]) {
    assert.throws(() => validateTool('uie.docs.read', args), /DOCS_/);
  }
  for (const path of ['../AGENTS.PROJECT.md', '/AGENTS.PROJECT.md', 'C:/AGENTS.PROJECT.md', '\\\\server\\a', 'Docs/../AGENTS.PROJECT.md', 'Docs//a.md', 'AGENTS.PROJECT.md:stream', 'Docs/./a.md', 'Docs /a.md']) {
    assert.throws(() => docs.read({ files: [path] }).documents[0], /DOCS_INVALID_PATH/);
    await assert.rejects(docs.search({ pattern: 'a', path }), /DOCS_INVALID_PATH/);
  }
  for (const args of [{}, { pattern: '' }, { pattern: 1 }, { pattern: 'a', mode: 'other' },
    { pattern: 'a', path: '' }, { pattern: 'a', maxResults: 21 }, { pattern: 'a', maxResults: 0 },
    { pattern: 'a', maxResults: 1.1 }, { pattern: 'a', extra: true }, { pattern: 'a'.repeat(513) }]) {
    assert.throws(() => validateTool('uie.docs.search', args), /DOCS_/);
  }
  for (const pattern of ['[', '(?=a)', '(a)\\1', '(?<name>a)\\k<name>', '(?i)a']) {
    await assert.rejects(docs.search({ pattern, mode: 'regex' }), /DOCS_INVALID_REGEX/);
  }
  await assert.rejects(docs.search({ pattern: '(a+)+$', mode: 'regex', path: 'skills/author/references/pathological.md' }), /DOCS_SEARCH_LIMIT/);
  assert.equal(docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].file, 'AGENTS.PROJECT.md', 'service remains usable after timeout');
  assert.throws(() => docs.read({ files: ['private.txt'] }).documents[0], /DOCS_NOT_FOUND/);
  await assert.rejects(docs.search({ pattern: 'secret', path: 'private.txt' }), /DOCS_NOT_FOUND/);
});

test('invalid skills and linked documents/junctions cannot enter either read or search', async t => {
  const { root, put } = await fixture(t), diagnostics: string[] = [];
  await put('skills/bad/SKILL.md', '---\nname: author\ndescription: duplicate identity\n---\nsecret');
  await put('skills/bad/references/secret.md', 'secret');
  await put('skills/missing/SKILL.md', '---\nname: missing\n---\nsecret');
  await put('skills/yaml/SKILL.md', '---\nname: yaml\nname: yaml\ndescription: wrong\n---\nsecret');
  const outside = root + '-outside';
  await mkdir(outside);
  t.after(() => rm(outside, { recursive: true, force: true }));
  await writeFile(join(outside, 'escape.md'), 'secret');
  await symlink(outside, join(root, 'skills/author/linked'), 'junction');
  const docs = await loadDocumentation(root, message => diagnostics.push(message));
  assert.deepEqual(docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].skills?.map(skill => skill.name), ['author', 'author-extra']);
  assert.equal(diagnostics.length, 4);
  assert.deepEqual((await docs.search({ pattern: 'secret' })).files, []);
  for (const file of ['Docs/legacy.md', '.agents/skills/old/SKILL.md', 'skills/author/linked/escape.md', 'skills/bad/SKILL.md', 'skills/bad/references/secret.md']) assert.throws(() => docs.read({ files: [file] }).documents[0], /DOCS_NOT_FOUND/);
  await assert.rejects(loadDocumentation(join(root, 'skills/author/linked')), /DOCS_PACKAGE_UNAVAILABLE/);
});

test('real package discovers skills and all Markdown links resolve inside the same whitelist', async () => {
  const shared = resolve('../ai-docs');
  const docs = await loadDocumentation(resolve('../ProjectTypes/Roblox'), undefined, 'roblox', shared);
  assert.equal(docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].skills?.length, commonSkills.length);
  const common = docs.read({ files: ['AGENTS.md'] }).documents[0];
  assert.equal(common.content, await readFile(join(shared, 'AGENTS.md'), 'utf8'));
  assert.equal('skills' in common, false);
  const path = 'ui-authoring/references/roblox/guide.md';
  const [original, alias] = docs.read({ files: ['Skills/' + path, 'skills/' + path] }).documents;
  assert.equal(original.content, alias.content);
  assert.deepEqual(await docs.search({ path: 'Skills', pattern: 'Roblox UI 制作' }), await docs.search({ path: 'skills', pattern: 'Roblox UI 制作' }));
  await checkPackageLinks(docs);
});

test('Mini MCP 入口可读取并检索本平台制作指南', async () => {
  const docs = await loadDocumentation(resolve('../ProjectTypes/Mini'), undefined, 'mini', resolve('../ai-docs'));
  await checkPackageLinks(docs);
  const guide = 'Docs/ui-authoring.md';
  assert.match(docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].content, /Docs\/ui-authoring\.md/);
  assert.ok((await docs.search({ pattern: 'ui.skins.bind', path: 'Docs' })).files.includes(guide));
});

test('蛋仔项目按任务分流，保留展示契约结构，无外部技能和地图接入依赖', async () => {
  const docs = await loadDocumentation(resolve('../ProjectTypes/Eggy'), undefined, 'eggy', resolve('../ai-docs'));
  const entry = docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0];
  assert.deepEqual(entry.skills?.map(skill => skill.name), commonSkills);
  assert.match(entry.content, /\]\(Docs\/editor-api\.md\)/);
  assert.doesNotMatch(entry.content, /\]\(editor-api\.md\)/);
  await checkPackageLinks(docs);
  assert.equal((await docs.search({ pattern: 'eggy-se-|eggy-editor-eui-ops-se' })).files.length, 0);
  const [flow, api, runtime] = docs.read({ files: ['Docs/ui-authoring.md', 'Docs/editor-api.md', 'Docs/runtime-api.md'] }).documents;
  assert.match(entry.content, /关闭按钮和占位图优先复用目标工程/);
  assert.match(flow.content, /完整关闭控件.*触摸区域/);
  assert.match(flow.content, /复用工程中用途匹配的占位图/);
  assert.match(flow.content, /修改一个按钮颜色.*editor\.images\.references.*原引用/);
  assert.match(flow.content, /完整页面[\s\S]*设计[\s\S]*制作[\s\S]*交互[\s\S]*验证[\s\S]*保存/);
  assert.match(api.content, /u:setImage\("Placeholder", "Placeholder\.png"[\s\S]*icon:setImage\("Placeholder"[\s\S]*state\.icon or self\.Placeholder/);
  assert.match(api.content, /按钮状态.*GetAttribute/);
  assert.doesNotMatch(flow.content, /ui\.(assets|skins)\.bind/);
  assert.match(runtime.content, /uie\.execute/);
  const reference = resolve('../ai-docs/skills/ui-authoring/references/roblox');
  for (const name of ['presentation-contract.md', 'script-contract-example.md']) {
    const original = await readFile(join(reference, name), 'utf8');
    const content = docs.read({ files: ['Docs/' + name] }).documents[0].content;
    const sections = (text: string) => text.match(/^##+ .+|^\d+\. \*\*.+?\*\*|^- \*\*.+?\*\*/gm);
    const expected = original.replace('随 View 导出', '随 View 交付').replace(/^- \*\*服务端处理。.*$/m, '');
    assert.deepEqual(sections(content), sections(expected), name);
  }
});

test('三端均能枚举全部技能、读取和检索其他平台，未限定的路径仍指向当前平台', async t => {
  const shared = resolve('../ai-docs'), platforms = resolve('../ProjectTypes');
  for (const [mode, folder] of [['roblox', 'Roblox'], ['eggy', 'Eggy'], ['mini', 'Mini']] as const) {
    const docs = await loadDocumentation(join(platforms, folder), undefined, mode, shared, platforms);
    const summaries = docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].skills!;
    assert.deepEqual(summaries.map(skill => skill.name), commonSkills);
    for (const skill of summaries) {
      assert.equal(skill.platform, 'all');
      assert.ok(skill.task);
    }
    for (const [other, guide] of [['eggy', 'Eggy.md'], ['mini', 'ui-authoring.md'], ['roblox', 'Roblox.md']]) {
      const prefix = 'platforms/' + other + '/';
      const [rules, manual] = docs.read({ files: [prefix + 'AGENTS.PROJECT.md', prefix + 'Docs/' + guide] }).documents;
      assert.ok(rules.content.includes(other));
      assert.equal(rules.skills, undefined);
      assert.ok((await docs.search({ path: prefix + 'Docs', pattern: manual.content.split('\n')[0].trim() })).files.includes(manual.file));
      if (mode === other) assert.equal(docs.read({ files: ['Docs/' + guide] }).documents[0].content, manual.content);
      assert.throws(() => docs.read({ files: [prefix + 'TemplateStyles/多彩棋格风格/Game-DESIGN.md'] }), /DOCS_NOT_FOUND/);
      const refs = 'skills/ui-scripting/references/' + other;
      const [api, base] = docs.read({ files: [refs + '/api.md', refs + '/base.md'] }).documents;
      assert.match(api.content, /EmitUIAction/);
      assert.match(base.content, /function .*:RefreshUI/);
    }
    const script = docs.read({ files: ['skills/ui-script-api/SKILL.md'] }).documents[0];
    assert.match(script.content, /uie\.execute/);
    assert.match(script.content, /:editImage\(/);
    const migration = 'skills/ui-cross-platform-migration/';
    const guide = docs.read({ files: [migration + 'SKILL.md'] }).documents[0];
    const references = [...guide.content.matchAll(/\((references\/[^)]+\.md)\)/g)].map(match => migration + match[1]);
    assert.deepEqual(references, [migration + 'references/play.md', migration + 'references/workflow.md']);
    assert.equal(docs.read({ files: references }).documents.length, references.length);
    const common = docs.read({ files: ['AGENTS.md'] }).documents[0];
    assert.match(common.content, /UIEditor 工作区通用规则/);
    assert.equal('skills' in common, false);
    const found = await docs.search({ pattern: 'Roblox UI 制作' });
    assert.ok(found.files.includes('skills/ui-authoring/references/roblox/guide.md'));
    assert.ok(!found.files.some(file => file.startsWith('skills/roblox-')));
    for (const [old, current, file] of [
      ['roblox-ui-authoring', 'ui-authoring', 'editor-api.md'],
      ['roblox-localization', 'ui-localization', 'audit-text.md'],
      ['roblox-luau-standards', 'ui-scripting', 'coding-standards.md'],
    ]) {
      const aliases = ['skills/' + old + '/SKILL.md', 'skills/' + old + '/references/' + file];
      const [guide, reference] = docs.read({ files: aliases }).documents;
      const dir = join(shared, 'skills', current, 'references/roblox');
      assert.equal(guide.content, await readFile(join(dir, 'guide.md'), 'utf8'));
      assert.equal(reference.content, await readFile(join(dir, file), 'utf8'));
    }
  }
  const { root } = await fixture(t), extra = join(root, 'shared');
  await mkdir(join(extra, 'knowledge'), { recursive: true });
  await writeFile(join(extra, 'AGENTS.md'), '# Shared');
  await writeFile(join(extra, 'knowledge', 'future-guide.md'), '# Future migration');
  const mini = await loadDocumentation(root, undefined, 'mini', extra);
  assert.equal(mini.read({ files: ['knowledge/future-guide.md'] }).documents[0].content, '# Future migration');
  assert.deepEqual((await mini.search({ pattern: 'Future migration' })).files, ['knowledge/future-guide.md']);
});

async function checkPackageLinks(docs: Awaited<ReturnType<typeof loadDocumentation>>) {
  const files = ['AGENTS.md', 'AGENTS.PROJECT.md'];
  const skills = docs.read({ files: ['AGENTS.PROJECT.md'] }).documents[0].skills!;
  for (const path of [...skills.map(skill => posix.dirname(skill.file)), 'Docs']) {
    const result = await docs.search({ path, pattern: '.', mode: 'regex', maxResults: 20 });
    assert.equal(result.truncated, false);
    files.push(...result.files);
  }
  for (const file of files) {
    for (const match of docs.read({ files: [file] }).documents[0].content.matchAll(/\[[^\]]*\]\(([^)\n]+)\)/g)) {
      if (/^(https?:|#)/.test(match[1])) continue;
      const path = posix.normalize(posix.join(posix.dirname(file), decodeURIComponent(match[1].split('#')[0])));
      assert.equal(docs.read({ files: [path] }).documents[0].file, path);
    }
  }
}

test('built stdio bundle works offline, from another cwd and a relocated resource package', async t => {
  const { root } = await fixture(t);
  const packaged = join(root, 'resources', 'mcp-dist');
  await cp(resolve('mcp-dist'), packaged, { recursive: true });
  await cp(resolve('../ProjectTypes'), join(root, 'resources/ProjectTypes'), { recursive: true });
  await cp(resolve('../ai-docs'), join(root, 'resources/ai-docs'), { recursive: true });
  const child = spawn(process.execPath, [join(packaged, 'server.mjs'), '--discovery', join(root, 'not-running.json')], { cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });

  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const pending = new Map<number, (result: any) => void>();
  createInterface({ input: child.stdout }).on('line', line => { const value = JSON.parse(line); pending.get(value.id)?.(value.result); });
  let id = 0;
  const request = (method: string, params = {}) => new Promise<any>((resolve, reject) => {
    const key = ++id;
    const timer = setTimeout(() => reject(new Error('stdio timed out: ' + stderr)), 10000);
    pending.set(key, value => { clearTimeout(timer); pending.delete(key); resolve(value); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: key, method, params }) + '\n');
  });
  try {
    assert.match((await request('initialize')).instructions, /uie\.docs\.read/);
    const tools = (await request('tools/list')).tools;
    for (const name of ['uie.docs.read', 'uie.docs.search']) assert.deepEqual(tools.find((tool: any) => tool.name === name), definitions.find(tool => tool.name === name));
    const call = (name: string, args: object) => request('tools/call', { name, arguments: args });
    const entryResult = await call('uie.docs.read', { files: ['AGENTS.PROJECT.md'] });
    assert.deepEqual(entryResult.content, [{ type: 'text', text: '读取了 AGENTS.PROJECT.md 文件' }]);
    const entry = entryResult.structuredContent;
    assert.equal(entry.documents[0].skills.length, commonSkills.length);
    const cross = await call('uie.docs.read', { files: ['platforms/eggy/Docs/runtime-api.md', 'platforms/mini/Docs/ui-authoring.md', 'platforms/roblox/Docs/Roblox.md'] });
    assert.equal(cross.structuredContent.documents.length, 3);
    const migration = await call('uie.docs.read', { files: ['skills/ui-cross-platform-migration/SKILL.md'] });
    assert.match(migration.structuredContent.documents[0].content, /editor\.createUI/);
    const files = ['AGENTS.PROJECT.md', entry.documents[0].skills[0].file, 'AGENTS.PROJECT.md'];
    const batchResult = await call('uie.docs.read', { files });
    assert.deepEqual(batchResult.content, [{ type: 'text', text: files.map(file => `读取了 ${file} 文件`).join('\n') }]);
    const batch = batchResult.structuredContent;
    assert.deepEqual(Object.keys(batch), ['documents']);
    assert.ok(batch.documents.every((document: object) => !('documentRevision' in document)));
    assert.equal(batch.documents.length, 3);
    assert.deepEqual(batch.documents[0], batch.documents[2]);
    assert.equal(batch.documents[0].file, 'AGENTS.PROJECT.md');
    assert.ok(entry.documents[0].content.includes('Roblox 工程规范'));
    assert.equal((await call('uie.docs.read', { files: ['AGENTS.PROJECT.md', 'missing.md'] })).isError, true);
    assert.equal((await call('uie.docs.read', { file: 'AGENTS.PROJECT.md' })).isError, true);
    const search = JSON.parse((await call('uie.docs.search', { pattern: 'Text.Define' })).content[0].text);
    assert.equal('documentRevision' in search, false);
    assert.ok(search.files.length > 0);
    const error = await call('uie.docs.read', { files: ['C:/private.md'] });
    assert.equal(error.isError, true);
    assert.doesNotMatch(error.content[0].text, /C:| at /);
    assert.equal((await call('uie.docs.search', {})).isError, true);
    assert.equal((await call('uie.editor.get_state', {})).isError, true, 'business calls still require the App');
  } finally {
    child.stdin.end();
    await new Promise<void>(resolve => { child.once('close', () => resolve()); child.kill(); });
  }
});

// Gate real worker execution and bridge replies rather than guessing elapsed-time thresholds.
test('real stdio overlaps docs only, survives errors and drains accepted requests after EOF', { timeout: 30000 }, async t => {
  const { root } = await fixture(t);
  const gates = new Map<string, ServerResponse>();
  const arrivals = new Map<string, () => void>();
  const waitFor = (key: string) => gates.has(key) ? Promise.resolve() : new Promise<void>(resolve => arrivals.set(key, resolve));
  const businessOrder: string[] = [];
  let activeBusiness = 0, overlappedBusiness = false;
  const bridge = createServer(async (request, response) => {
    let key: string;
    if (request.url!.startsWith('/search/')) key = decodeURIComponent(request.url!.slice('/search/'.length));
    else {
      let body = '';
      for await (const chunk of request) body += chunk;
      key = JSON.parse(body).name;
      if (key === 'docs-mode') { response.end(JSON.stringify({ ok: true, value: null })); return; }
      businessOrder.push(key);
      if (++activeBusiness > 1) overlappedBusiness = true;
      response.once('finish', () => --activeBusiness);
    }
    gates.set(key, response);
    arrivals.get(key)?.();
  });
  bridge.listen(0, '127.0.0.1');
  await once(bridge, 'listening');
  const port = (bridge.address() as { port: number }).port;
  t.after(() => { bridge.closeAllConnections(); bridge.close(); });
  const discovery = join(root, 'discovery.json');
  await writeFile(discovery, JSON.stringify({ port, token: 'test' }));
  const preload = join(root, 'gate-workers.cjs');
  await writeFile(preload, `
    const workers = require('node:worker_threads');
    const Original = workers.Worker;
    workers.Worker = class extends Original {
      constructor(source, options) {
        const url = 'http://127.0.0.1:${port}/search/' + encodeURIComponent(options.workerData.context.pattern);
        super("require('node:http').get(" + JSON.stringify(url) + ", response => { response.resume(); response.on('end', () => {" + source + "}); });", options);
      }
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const child = spawn(process.execPath, ['--require', preload, resolve('mcp-dist/server.mjs'), '--discovery', discovery], {
    cwd: root, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => { child.kill(); });
  let stderr = '';
  child.stderr.on('data', chunk => { stderr += chunk; });
  const exited = new Promise<number | null>(resolve => child.once('close', resolve));
  const pending = new Map<number, (value: any) => void>();
  const responses: (number | null)[] = [];
  createInterface({ input: child.stdout }).on('line', line => {
    const response = JSON.parse(line);
    responses.push(response.id);
    pending.get(response.id)?.(response);
  });
  let id = 0;
  const send = (name: string, args = {}) => {
    const key = ++id;
    const result = new Promise<any>(resolve => pending.set(key, resolve));
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: key, method: 'tools/call', params: { name, arguments: args } }) + '\n');
    return result;
  };
  const release = (key: string, value: { ok: boolean; value?: unknown; error?: string } = { ok: true, value: { name: key } }) => {
    assert.ok(gates.has(key), 'gate must have been reached: ' + key);
    gates.get(key)!.end(JSON.stringify(value));
  };
  const first = send('uie.editor.get_state');
  await waitFor('uie.editor.get_state');
  const second = send('uie.editor.get_capabilities');
  const search1 = send('uie.docs.search', { pattern: 'first' });
  const search2 = send('uie.docs.search', { pattern: '[', mode: 'regex' });
  await Promise.all([waitFor('first'), waitFor('[')]);
  const read = await send('uie.docs.read', { files: ['AGENTS.PROJECT.md', 'AGENTS.PROJECT.md'] });
  assert.equal(read.result.structuredContent.documents.length, 2);
  assert.equal(read.result.content[0].text, '读取了 AGENTS.PROJECT.md 文件\n读取了 AGENTS.PROJECT.md 文件');
  assert.deepEqual([...responses], [5], 'read finishes while two searches and slow App call are gated');
  const invalid = await send('uie.docs.read', { files: ['AGENTS.PROJECT.md', '../escape.md'] });
  assert.equal(invalid.result.isError, true);
  child.stdin.write('{broken JSON\n');
  const last = send('uie.docs.read', { files: ['AGENTS.PROJECT.md'] });
  child.stdin.end();
  assert.equal((await last).result.isError, undefined, 'error does not poison subsequent docs requests');
  release('[');
  assert.equal((await search2).result.isError, true);
  release('first');
  assert.equal((await search1).result.isError, undefined);
  release('uie.editor.get_state', { ok: false, error: 'expected bridge failure' });
  assert.equal((await first).result.isError, true);
  await waitFor('uie.editor.get_capabilities');
  release('uie.editor.get_capabilities');
  assert.equal((await second).result.isError, undefined, 'failed business call does not poison serial queue');
  assert.equal(await exited, 0, stderr);
  assert.deepEqual(businessOrder, ['uie.editor.get_state', 'uie.editor.get_capabilities']);
  assert.equal(overlappedBusiness, false, 'business calls remain serial');
  assert.equal(responses.filter(id => id !== null).length, 7, 'EOF drains every accepted request');
  assert.ok(responses.includes(null), 'malformed JSON is reported');
});
