import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ProjectManifest } from '../src/shared/project';
import { developmentTypes, platformDirectory } from './project-types';
import { legacyHashes } from './legacy-workspace';

export const AGENT_IGNORE_RULES = ['/Run.bat', '/AGENTS.md', '/AGENTS.PROJECT.md', '/Docs/', '/.agents/skills/'];
const PROJECT_GUIDE = 'AGENTS.PROJECT.md';

type Mode = ProjectManifest['mode'];

const manifestPath = '.uieditor/sync-manifest.json';
type File = { path: string; content: string | Buffer };
type Hashes = Record<string, string>;
const hash = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

function managed(path: string) {
  return path === 'AGENTS.md' || path === PROJECT_GUIDE || (/^(Docs|\.agents\/skills)\//.test(path) &&
    path.split('/').every(part => part && !/[. ]$|[\\:\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)));
}

async function info(path: string) {
  return lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
}

function sharedDocs(root: string) {
  return resolve(root, '..', 'ai-docs');
}

async function commonInstructions(root: string) {
  const path = join(sharedDocs(root), 'AGENTS.md');
  const stat = await info(path);
  if (!stat?.isFile()) throw new Error('通用指南缺失或不是普通文件：AGENTS.md');
  const content = await readFile(path);
  if (!content.toString().trim()) throw new Error('通用指南为空：AGENTS.md');
  return content;
}

async function collectManaged(source: string, relative: string, target: string, files: Map<string, Buffer>) {
  const path = join(source, relative);
  const stat = await lstat(path);
  if (stat.isDirectory() && relative !== PROJECT_GUIDE) {
    for (const name of (await readdir(path)).sort()) await collectManaged(source, relative + '/' + name, target + '/' + name, files);
  } else if (stat.isFile() && managed(target)) {
    files.set(target, await readFile(path));
  } else throw new Error('无效的平台路径或链接：' + path);
}

// Finish reading and validating the entire source before considering any deletions.
async function platformFiles(mode: Mode, root: string) {
  const source = platformDirectory(root, mode);
  const files = new Map<string, Buffer>();
  await collectManaged(source, PROJECT_GUIDE, PROJECT_GUIDE, files);
  await collectManaged(source, 'Docs', 'Docs', files);
  return files;
}

function manifest(mode: Mode, files: Hashes) {
  return JSON.stringify({ version: 1, mode, files }, null, 2) + '\n';
}

async function managedFiles(mode: Mode, root: string) {
  const files = new Map<string, Buffer>([['AGENTS.md', await commonInstructions(root)], ...await platformFiles(mode, root)]);
  if (mode === 'roblox') await collectManaged(sharedDocs(root), 'skills', '.agents/skills', files);
  const required = [PROJECT_GUIDE, mode === 'mini' ? 'Docs/ui-authoring.md' : mode === 'eggy' ? 'Docs/Eggy.md' : 'Docs/Roblox.md'];
  if (mode === 'roblox') for (const skill of ['ui-authoring', 'ui-cross-platform-migration', 'ui-localization', 'ui-platforms', 'ui-script-api', 'ui-scripting']) {
    required.push('.agents/skills/' + skill + '/SKILL.md');
    if (['ui-authoring', 'ui-localization', 'ui-scripting'].includes(skill)) {
      required.push('.agents/skills/' + skill + '/references/roblox/guide.md');
    }
  }
  for (const name of required) if (!files.get(name)?.toString().trim()) throw new Error('平台资料缺失或为空：' + name);
  return files;
}

export async function workspaceFiles(mode: Mode, root = developmentTypes): Promise<File[]> {
  const files = await managedFiles(mode, root);
  const hashes = Object.fromEntries([...files].map(([path, content]) => [path, hash(content)]));
  return [...Array.from(files, ([path, content]) => ({ path, content })), { path: manifestPath, content: manifest(mode, hashes) }];
}

function parseManifest(content: Buffer, mode: Mode): Hashes {
  const { version, mode: savedMode, files } = JSON.parse(content.toString());
  if (version !== 1 || mode !== savedMode || !files || typeof files !== 'object' || Array.isArray(files) ||
      Object.entries(files).some(([path, value]) => !managed(path) || typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) ||
      new Set(Object.keys(files).map(path => path.toLowerCase())).size !== Object.keys(files).length) {
    throw new Error('清单平台、路径或哈希无效');
  }
  return files;
}

// Validate every parent before descending, including the manifest directory.
async function localFile(root: string, path: string, createParents = false) {
  let folder = root;
  for (const part of path.split('/').slice(0, -1)) {
    folder = join(folder, part);
    const stat = await info(folder);
    if (!stat) {
      if (!createParents) return null;
      await mkdir(folder);
    } else if (!stat.isDirectory()) throw new Error('目录为链接或非普通目录：' + folder);
  }
  const file = join(root, path), stat = await info(file);
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1) throw new Error('必须是无链接的普通文件：' + path);
  return readFile(file);
}

async function replace(root: string, path: string, content: string | Buffer, previous: Buffer | null) {
  const current = await localFile(root, path, true);
  if (previous ? !current?.equals(previous) : current) throw new Error('同步期间文件已变化');
  const target = join(root, path);
  if (!previous) return writeFile(target, content, { flag: 'wx' });
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temp, content, { flag: 'wx' });
    await rename(temp, target);
  } finally { await unlink(temp).catch(() => {}); }
}

export async function syncAgentWorkspace(workspace: string, mode: Mode = 'roblox', root = developmentTypes): Promise<string[]> {
  const warnings: string[] = [];
  const entry = await info(workspace);
  if (entry && !entry.isDirectory()) throw new Error('UIEditorWorkspace 必须是普通目录。');
  await mkdir(workspace, { recursive: true });
  try {
    const old = await localFile(workspace, '.gitignore'), ignore = old?.toString() ?? '';
    const lines = new Set(ignore.split(/\r?\n/).map(line => line.trim()));
    const missing = AGENT_IGNORE_RULES.filter(line => !lines.has(line));
    if (missing.length) await replace(workspace, '.gitignore', ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n', old);
  } catch (error) { warnings.push('工作区忽略规则未更新：' + String(error)); }

  let saved, previous: Hashes;
  try {
    saved = await localFile(workspace, manifestPath);
    previous = saved ? parseManifest(saved, mode) : {};
  } catch (error) { return [...warnings, manifestPath + ' 损坏或不可读，已停止同步：' + String(error)]; }
  let source;
  try { source = await managedFiles(mode, root); }
  catch (error) { return [...warnings, '平台资料读取失败，已停止同步：' + String(error)]; }

  // Windows resolves case-only renames to the same target. Never clean that
  // target as an obsolete file after updating it under its new spelling.
  if (process.platform === 'win32') {
    const names = new Map([...source.keys()].map(path => [path.toLowerCase(), path]));
    previous = Object.fromEntries(Object.entries(previous).map(([path, digest]) => [names.get(path.toLowerCase()) ?? path, digest]));
  }
  const next = { ...previous };
  const conflict = (path: string, reason: string) => warnings.push(path + '：' + reason + '，跳过平台更新。' +
    (path === 'AGENTS.md' || path === PROJECT_GUIDE ? '项目差异请写入 styles/Game-DESIGN.md 或项目自有文档，恢复受编辑器管理的文件后重新打开工程。' : ''));
  let failed = warnings.length > 0;
  for (const [path, content] of source) {
    try {
      const local = await localFile(workspace, path);
      // Managed files are installed by the editor and ignored by Git, so a fresh checkout restores every missing file.
      if (!local?.equals(content)) {
        if (local && hash(local) !== previous[path]) {
          const text = local.toString().replaceAll('\r\n', '\n');
          const legacy = !saved && (hash(text) === legacyHashes[mode + '/' + path] ||
            (path === 'AGENTS.md' && /^<!-- UIEditor managed workspace:.*-->$/m.test(text)));
          if (!legacy) { conflict(path, previous[path] ? '本地已修改' : '无法确认文件归属'); continue; }
        }
        await replace(workspace, path, content, local);
      }
      next[path] = hash(content);
    } catch (error) { failed = true; conflict(path, String(error)); }
  }
  for (const [path, digest] of Object.entries(previous)) {
    if (failed) break;
    if (source.has(path)) continue;
    try {
      const local = await localFile(workspace, path);
      if (local && hash(local) !== digest) { conflict(path, '平台已移除，本地已修改'); continue; }
      if (local) await unlink(join(workspace, path));
      delete next[path];
    } catch (error) { conflict(path, '无法清理：' + String(error)); break; }
  }
  const updated = manifest(mode, next);
  if (saved?.toString() !== updated) {
    try { await replace(workspace, manifestPath, updated, saved); }
    catch (error) { warnings.push(manifestPath + ' 写入失败：' + String(error)); }
  }
  return warnings;
}
