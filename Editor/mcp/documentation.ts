import { lstat, readFile, readdir, realpath } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { Worker } from 'node:worker_threads';
import { parseDocument } from 'yaml';
import { discoverProjectTypes } from '../electron/project-types';
import { documentationPath, validateDocumentationArgs } from '../src/shared/documentation';

interface Skill { name: string; description: string; file: string; platform: string; task?: string }
const entry = 'AGENTS.PROJECT.md';

// Resolve old bookmarks on read without advertising duplicate skills or search results.
const robloxGuides = new Map([
  ['roblox-ui-authoring', 'ui-authoring'],
  ['roblox-luau-standards', 'ui-scripting'],
  ['roblox-localization', 'ui-localization'],
]);
function readPath(file: string) {
  const path = file.replace(/^Skills\//, 'skills/');
  const match = /^skills\/([^/]+)\/(?:SKILL\.md|references\/([^/]+\.md))$/.exec(path);
  const skill = match && robloxGuides.get(match[1]);
  return match && skill ? 'skills/' + skill + '/references/roblox/' + (match[2] ?? 'guide.md') : path;
}

// Only this fixed program executes. Patterns and document contents are data, never source.
// Compilation and matching stay inside the timed context, including pathological RegExp work.
const searchProgram = `(() => {
  const regexp = mode === 'regex' ? new RegExp(pattern, 'u') : null;
  const result = { files: [], truncated: false };
  for (const [file, content] of documents) {
    if (!content.split(/\\r\\n|[\\n\\r\\u2028\\u2029]/).some(line => regexp ? regexp.test(line) : line.includes(pattern))) continue;
    if (result.files.length === maxResults) { result.truncated = true; break; }
    result.files.push(file);
    // Reserve the longer false spelling, so flipping truncated cannot exceed the cap.
    if (JSON.stringify({ ...result, truncated: false }).length > 2000) {
      result.files.pop(); result.truncated = true; break;
    }
  }
  return JSON.stringify(result);
})()`;

export class Documentation {
  constructor(private documents: ReadonlyMap<string, string>, private skills: readonly Skill[]) {}
  read(args: unknown) {
    validateDocumentationArgs('uie.docs.read', args);
    const documents = (args.files as string[]).map(file => {
      const content = this.documents.get(file) ?? this.documents.get(readPath(file));
      if (content === undefined) throw new Error('DOCS_NOT_FOUND: 文档包未登记此 Markdown 文档：' + file);
      return { file, content, ...(file === entry ? { skills: this.skills.map(skill => ({ ...skill })) } : {}) };
    });
    return { documents };
  }
  async search(args: unknown): Promise<{ files: string[]; truncated: boolean }> {
    validateDocumentationArgs('uie.docs.search', args);
    const pattern = args.pattern as string, mode = args.mode ?? 'literal';
    // A documented subset, rather than an rg compatibility claim.
    if (mode === 'regex') {
      let characterClass = false;
      for (let i = 0; i < pattern.length; ++i) {
        if (pattern[i] === '\\') {
          if (!characterClass && (/[1-9]/.test(pattern[i + 1] ?? '') || pattern.slice(i + 1, i + 3) === 'k<')) throw new Error('DOCS_INVALID_REGEX: 不支持反向引用。');
          ++i;
        } else if (pattern[i] === '[') characterClass = true;
        else if (pattern[i] === ']') characterClass = false;
        else if (!characterClass && pattern.slice(i, i + 2) === '(?' && pattern[i + 2] !== ':') throw new Error('DOCS_INVALID_REGEX: 仅支持普通或非捕获分组，不支持环视、命名组或内联标志。');
      }
    }
    const path = args.path === undefined ? undefined : documentationPath(args.path, true).replace(/^Skills(?=\/|$)/, 'skills');
    const documents = [...this.documents].filter(([file]) => path === undefined || file === path || file.startsWith(path + '/'));
    if (path !== undefined && !documents.length) throw new Error('DOCS_NOT_FOUND: 未登记此 Markdown 文件或目录。');
    // Each search has its own worker: VM's synchronous timeout must not block stdio/read.
    return new Promise((resolve, reject) => {
      const worker = new Worker(`
        const { parentPort, workerData } = require('node:worker_threads');
        const { Script } = require('node:vm');
        try {
          parentPort.postMessage({ value: JSON.parse(new Script(workerData.program).runInNewContext(workerData.context,
            { timeout: 100, contextCodeGeneration: { strings: false, wasm: false } })) });
        } catch (error) {
          parentPort.postMessage({ error: error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT'
            ? 'DOCS_SEARCH_LIMIT: 搜索超过 100ms，请缩小范围或简化表达式。'
            : 'DOCS_INVALID_REGEX: 正则表达式无效。' });
        }
      `, { eval: true, workerData: { program: searchProgram, context: {
        pattern, mode, documents, maxResults: args.maxResults ?? 10,
      } } });
      let received = false;
      worker.once('message', message => {
        received = true;
        if (message.error) reject(new Error(message.error)); else resolve(message.value);
      });
      worker.once('error', reject);
      worker.once('exit', code => { if (!received) reject(new Error(`DOCS_SEARCH_FAILED: 搜索进程退出 (${code})。`)); });
    });
  }
}

export async function loadDocumentation(directory: string, diagnostic: (message: string) => void = message => console.error(message), platform?: 'roblox' | 'eggy' | 'mini', sharedDirectory?: string, platformRoot?: string): Promise<Documentation> {
  const documents = new Map<string, string>();
  const roots: { root: string; allowed?: Set<string>; prefix?: string }[] = [];
  if (platform) {
    const allowed = new Set([entry, 'Docs']);
    roots.push({ root: resolve(directory), allowed, prefix: 'platforms/' + platform + '/' });
    if (platformRoot) {
      for (const item of discoverProjectTypes(platformRoot)) {
        if (item.problem || item.id === platform) continue;
        roots.push({ root: resolve(platformRoot, item.folder), allowed, prefix: 'platforms/' + item.id + '/' });
      }
    }
    if (sharedDirectory) roots.push({ root: resolve(sharedDirectory) });
  } else {
    roots.push({ root: resolve(directory), allowed: new Set([entry, 'skills']) });
  }
  try {
    for (const { root, allowed, prefix = '' } of roots) {
      if ((await lstat(root)).isSymbolicLink() || await realpath(root) !== root) throw new Error();
      async function collect(local: string) {
        const path = join(root, local), info = await lstat(path);
        if (info.isSymbolicLink() || await realpath(path) !== path) { diagnostic(`DOCS_PACKAGE: 跳过链接 ${local}`); return; }
        if (info.isDirectory()) {
          for (const name of (await readdir(path)).sort()) {
            if (!local && allowed && !allowed.has(name)) continue;
            await collect(local ? local + '/' + name : name);
          }
        } else if (info.isFile() && local.endsWith('.md')) {
          const file = prefix + local.replace(/^Skills\//, 'skills/');
          if (documents.has(file)) throw new Error('duplicate document ' + file);
          const content = await readFile(path, 'utf8');
          documents.set(file, content);
          // Keep existing unqualified paths bound to the active platform.
          if (prefix && prefix === 'platforms/' + platform + '/') documents.set(local, content);
        }
      }
      await collect('');
    }
  } catch { throw new Error('DOCS_PACKAGE_UNAVAILABLE: 无法读取随包文档。'); }
  if (!documents.get(entry)?.trim()) throw new Error('DOCS_PACKAGE_UNAVAILABLE: 缺少非空 ' + entry + '。');
  if (platform && platform !== 'mini') {
    const file = platform === 'roblox' ? 'Docs/Roblox.md' : 'Docs/Eggy.md';
    const guide = documents.get(file);
    if (!guide?.trim()) throw new Error('DOCS_PACKAGE_UNAVAILABLE: 当前平台缺少 ' + file);
    const rebased = guide.replace(/(\]\()([^)\s]+)(\))/g, (match, open, target, close) => {
      if (/^(?:[a-z][a-z\d+.-]*:|#|\/)/i.test(target)) return match;
      return open + file.slice(0, -posix.basename(file).length) + target + close;
    });
    documents.set(entry, documents.get(entry) + '\n\n' + rebased);
  }
  const skills: Skill[] = [], invalid = new Set<string>();
  const skillRoot = 'skills/';
  const directories = new Set([...documents.keys()].filter(file => file.startsWith(skillRoot)).map(file => file.split('/')[1]));
  for (const directory of [...directories].sort()) {
    const file = skillRoot + directory + '/SKILL.md';
    try {
      const header = documents.get(file)?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
      if (!header || header.length > 8192) throw new Error();
      const document = parseDocument(header);
      if (document.errors.length || document.warnings.length) throw new Error();
      const data = document.toJS({ maxAliasCount: 0 });
      if (!data || typeof data.name !== 'string' || data.name.length > 64 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(data.name)
        || data.name !== directory || typeof data.description !== 'string' || !data.description.trim() || data.description.length > 1024) throw new Error();
      const scope = data.metadata?.platform ?? 'all';
      const task = data.metadata?.task;
      if (typeof scope !== 'string' || (task !== undefined && typeof task !== 'string')) throw new Error();
      skills.push({ name: data.name, description: data.description, file, platform: scope, task });
    } catch { invalid.add(directory); diagnostic(`DOCS_SKILL_INVALID: 不发布 ${file}`); }
  }
  // Requiring name === directory makes valid skill identities unique.
  for (const file of documents.keys()) if (file.startsWith(skillRoot) && invalid.has(file.split('/')[1])) documents.delete(file);
  return new Documentation(new Map([...documents].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)), skills.filter(skill => !invalid.has(skill.name)));
}
