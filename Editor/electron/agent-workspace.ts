import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectManifest } from '../src/shared/project';
import { developmentTypes, platformDirectory } from './project-types';
import { legacyHashes } from './legacy-workspace';

export const AGENT_IGNORE_RULES = ['/Run.bat', '/AGENTS.md'];
export const LOCAL_INSTRUCTIONS = `# 项目补充要求

本文件由项目维护并提交到 Git，编辑器仅在缺失时创建，不覆盖已有内容。
项目风格、配色和模板说明放在 styles/Game-DESIGN.md，专项技能放在 styles/skills/。
在这里补充当前项目的制作要求、业务约定及需要读取的项目文档。
`;

type Mode = ProjectManifest['mode'];

const manifestPath = '.uieditor/sync-manifest.json';
type File = { path: string; content: string | Buffer };
type Hashes = Record<string, string>;
const hash = (content: string | Buffer) => createHash('sha256').update(content).digest('hex');

function managed(path: string) {
  return path === 'AGENTS.md' || (/^(Docs|\.agents\/skills)\//.test(path) &&
    path.split('/').every(part => part && !/[. ]$|[\\:\x00-\x1f]|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(part)));
}

async function info(path: string) {
  return lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
}

// Finish reading and validating the entire source before considering any deletions.
async function platformFiles(mode: Mode, root: string) {
  const source = platformDirectory(root, mode);
  const files = new Map<string, Buffer>();
  async function collect(relative: string, target: string) {
    const path = join(source, relative);
    const stat = await lstat(path);
    if (stat.isDirectory() && relative !== 'AGENTS.md') {
      for (const name of (await readdir(path)).sort()) await collect(relative + '/' + name, target + '/' + name);
    } else if (stat.isFile() && managed(target)) {
      files.set(target, await readFile(path));
    } else throw new Error('无效的平台路径或链接：' + path);
  }
  await collect('AGENTS.md', 'AGENTS.md');
  if (mode !== 'mini') await collect('Docs', 'Docs');
  if (mode === 'roblox') await collect('Skills', '.agents/skills');
  const required = ['AGENTS.md'];
  if (mode !== 'mini') required.push(mode === 'eggy' ? 'Docs/Eggy.md' : 'Docs/Roblox.md');
  if (mode === 'roblox') for (const skill of ['roblox-ui-authoring', 'roblox-luau-standards', 'roblox-localization']) {
    required.push('.agents/skills/' + skill + '/SKILL.md');
  }
  for (const name of required) if (!files.get(name)?.toString().trim()) throw new Error('平台资料缺失或为空：' + name);
  return files;
}

function manifest(mode: Mode, files: Hashes) {
  return JSON.stringify({ version: 1, mode, files }, null, 2) + '\n';
}

export async function workspaceFiles(mode: Mode, root = developmentTypes): Promise<File[]> {
  const files = await platformFiles(mode, root);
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
    if (!await localFile(workspace, 'AGENTS.LOCAL.md')) await replace(workspace, 'AGENTS.LOCAL.md', LOCAL_INSTRUCTIONS, null);
    const old = await localFile(workspace, '.gitignore'), ignore = old?.toString() ?? '';
    const lines = new Set(ignore.split(/\r?\n/).map(line => line.trim()));
    const missing = AGENT_IGNORE_RULES.filter(line => !lines.has(line));
    if (missing.length) await replace(workspace, '.gitignore', ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n', old);
  } catch (error) { warnings.push('项目补充文件未更新：' + String(error)); }

  let saved, previous: Hashes;
  try {
    saved = await localFile(workspace, manifestPath);
    previous = saved ? parseManifest(saved, mode) : {};
  } catch (error) { return [...warnings, manifestPath + ' 损坏或不可读，已停止同步：' + String(error)]; }
  let source;
  try { source = await platformFiles(mode, root); }
  catch (error) { return [...warnings, '平台资料读取失败，已停止同步：' + String(error)]; }

  // Windows resolves case-only renames to the same target. Never clean that
  // target as an obsolete file after updating it under its new spelling.
  if (process.platform === 'win32') {
    const names = new Map([...source.keys()].map(path => [path.toLowerCase(), path]));
    previous = Object.fromEntries(Object.entries(previous).map(([path, digest]) => [names.get(path.toLowerCase()) ?? path, digest]));
  }
  const next = { ...previous };
  const conflict = (path: string, reason: string) => warnings.push(path + '：' + reason + '，跳过平台更新。' +
    (path === 'AGENTS.md' ? '可将自定义要求移至 AGENTS.LOCAL.md，恢复平台入口后重新打开工程。' : ''));
  let failed = warnings.length > 0;
  for (const [path, content] of source) {
    try {
      const local = await localFile(workspace, path);
      // Git tracks the manifest but omits the generated entry on a fresh checkout.
      if (!local && previous[path] && path !== 'AGENTS.md') { conflict(path, '本地已删除'); continue; }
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
