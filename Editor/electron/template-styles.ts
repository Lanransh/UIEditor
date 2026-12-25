import { lstat, readdir, readFile, realpath } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { platformDirectory, projectTypesRoot } from './project-types';
import { readDocument, documentStem, documentBundlePath } from './documents';
import type { StyleMode, TemplateStyle, TemplateStylePreview } from '../src/shared/project';
import { skinSize, validateSkin } from '../src/editor/skinBake';
import { eggyLayout } from '../src/editor/eggy';
import { checkReferences } from '../src/shared/skinBinding';
import { eggyFields, studId } from '../src/shared/imageAssets';
import { allNodes, type Skin, type UIDocument } from '../src/shared/uiDocument';

export interface StyleFile { path: string; content: Buffer }
const ignored = new Set(['node_modules', '.git', '.cache', 'Runtime', 'test-results', 'dist', 'dist-electron']);

export function templateStylesDirectory(packaged: boolean, applicationPath: string, executablePath: string, mode: StyleMode = 'roblox'): string {
  const root = projectTypesRoot(packaged, applicationPath, executablePath);
  return join(platformDirectory(root, mode), 'TemplateStyles');
}

async function regular(path: string, directory: boolean) {
  const info = await lstat(path);
  if (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile())) throw new Error(`资源包路径不能是链接或其他文件类型：${path}`);
}

export function styleDirectory(root: string, id: unknown): string {
  if (typeof id !== 'string' || !id || id === '.' || id === '..' || /[\\/:]/.test(id) || basename(id) !== id) throw new Error('模板风格标识无效。');
  return join(root, id);
}

// Style source packages keep their original sibling template-reference link layout.
function packageDocumentPath(path: string): string {
  return path.startsWith(`template-references${sep}`) ? path : join('AgentWorkspace', path);
}

export function projectStylePath(path: string): string {
  const parts = path.split(sep);
  if (parts[0] === 'skins') return path;
  if (parts[0] === 'template-references') {
    const target = join('styles', 'templates', ...parts.slice(1));
    if (path.toLowerCase().endsWith('.json')) return documentBundlePath(documentStem(target) + '.json');
    const scriptStem = basename(target).replace(/\.(view|example)\.luau$/i, '');
    return scriptStem !== basename(target) ? join(dirname(target), scriptStem, basename(target)) : target;
  }
  if (parts[0] === '.agents' && parts[1] === 'skills') return join('styles', 'skills', ...parts.slice(2));
  return join('styles', path);
}

// Only relocate Markdown links. Template bytes and all other author content stay intact.
export function relocateStyleFile(file: StyleFile): StyleFile {
  const path = projectStylePath(file.path);
  if (!file.path.endsWith('.md')) return { path, content: file.content };
  const root = resolve('style-project');
  const oldPath = resolve(root, packageDocumentPath(file.path));
  const newPath = resolve(root, path);
  const content = file.content.toString('utf8').replace(/(\[[^\]]*\]\()([^)\n]+)(\))/g, (match, before, rawLink, after) => {
    const title = rawLink.match(/\s+["'][^"']*["']$/)?.[0] ?? '';
    const link = rawLink.slice(0, rawLink.length - title.length).replace(/^<|>$/g, '');
    if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(link)) return match;
    const [destination, ...fragment] = link.split('#');
    const target = relative(root, resolve(dirname(oldPath), decodeURIComponent(destination)));
    const local = target.startsWith(`AgentWorkspace${sep}`) ? relative('AgentWorkspace', target) : target;
    const mapped = relative(dirname(newPath), resolve(root, projectStylePath(local))).split(sep).join('/');
    const relocated = mapped + (fragment.length ? '#' + fragment.join('#') : '');
    return before + (rawLink.startsWith('<') ? `<${relocated}>` : relocated) + title + after;
  });
  return { path, content: Buffer.from(content) };
}

export function validateDocumentLinks(files: StyleFile[]) {
  const projectRoot = resolve('style-project');
  const paths = files.map(file => resolve(projectRoot, packageDocumentPath(file.path)));
  for (const file of files.filter(file => file.path.endsWith('.md'))) {
    for (const match of file.content.toString('utf8').matchAll(/\[[^\]]*\]\(([^)\n]+)\)/g)) {
      const link = match[1].replace(/\s+["'][^"']*["']$/, '').replace(/^<|>$/g, '').split('#')[0];
      if (!link || /^(https?:|mailto:)/i.test(link)) continue;
      const destination = decodeURIComponent(link);
      if (isAbsolute(destination) || /^[a-z][a-z0-9+.-]*:/i.test(destination)) throw new Error(`资源包文档含非项目内引用 ${file.path}：${link}`);
      const target = resolve(dirname(resolve(projectRoot, packageDocumentPath(file.path))), destination);
      const local = relative(projectRoot, target);
      if (isAbsolute(local) || local === '..' || local.startsWith(`..${sep}`) || !paths.some(path => path === target || path.startsWith(`${target}${sep}`))) {
        throw new Error(`资源包文档引用在项目内不存在 ${file.path}：${link}`);
      }
    }
  }
}

export function validateSkillNames(files: StyleFile[]) {
  const names = new Set<string>();
  for (const file of files.filter(file => file.path.startsWith(join('.agents', 'skills') + sep) && file.path.endsWith(`${sep}SKILL.md`))) {
    const header = file.content.toString('utf8').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
    const name = header?.match(/^name:[ \t]*["']?([a-z0-9-]+)["']?[ \t]*\r?$/m)?.[1];
    if (!name) throw new Error(`技能缺少有效 name：${file.path}`);
    if (names.has(name)) throw new Error(`风格技能同名：${name}`);
    names.add(name);
  }
}

async function readStylePackage(directory: string, mode: StyleMode): Promise<StyleFile[]> {
  const required = ['Game-DESIGN.md'], label = '模板风格';
  try { await regular(dirname(directory), true); await regular(directory, true); }
  catch (error) { throw new Error(`无法读取${label} ${basename(directory)}：${(error as Error).message}`); }
  const root = await realpath(directory);
  const files: StyleFile[] = [];
  async function collect(path: string) {
    const local = relative(root, path);
    const info = await lstat(path);
    if (info.isSymbolicLink()) throw new Error(`风格包不允许符号链接：${local}`);
    if (info.isDirectory()) {
      for (const entry of await readdir(path)) {
        if (!ignored.has(entry) && !entry.endsWith('.log') && !entry.endsWith('.tmp')) await collect(join(path, entry));
      }
    } else {
      await regular(path, false);
      const actual = relative(root, await realpath(path));
      if (isAbsolute(actual) || actual === '..' || actual.startsWith(`..${sep}`)) throw new Error(`风格文件越界：${local}`);
      files.push({ path: local, content: await readFile(path) });
    }
  }
  for (const name of required) {
    await regular(join(root, name), false).catch(error => { throw new Error(`无法读取${label}必要文档 ${name}：${(error as Error).message}`); });
    await collect(join(root, name)).catch(error => { throw new Error(`无法读取${label}必要文档 ${name}：${(error as Error).message}`); });
    if (!files.at(-1)!.content.toString('utf8').trim()) throw new Error(`${label}必要文档为空：${name}`);
  }
  for (const name of ['Docs', 'assets', 'references', 'examples', 'template-references', join('.agents', 'skills'), ...(mode === 'eggy' ? ['skins'] : [])]) {
    const path = join(root, name);
    if (name.startsWith('.agents')) {
      const agent = await lstat(join(root, '.agents')).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
      if (agent) await regular(join(root, '.agents'), true);
    }
    const info = await lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (info) { await regular(path, true); await collect(path); }
  }
  for (const entry of await readdir(root)) {
    if (entry !== 'AGENTS.md' && entry.endsWith('.md') && !required.includes(entry)) {
      await regular(join(root, entry), false);
      await collect(join(root, entry));
    }
  }
  return files;
}

// Snapshot the allowlisted package before creating any project files. Documents
// and resources are copied byte-for-byte; user-authored prompts are never rewritten.
export async function readTemplateStyle(directory: string, mode: StyleMode = 'roblox') {
  const files = await readStylePackage(directory, mode);
  const skins: Skin[] = [];
  for (const file of files.filter(f => f.path.startsWith(`skins${sep}`))) {
    try {
      const skin = validateSkin(JSON.parse(file.content.toString('utf8')));
      if (file.path !== join('skins', skin.id + '.json') || skins.some(s => s.id.toLowerCase() === skin.id.toLowerCase()))
        throw Error('皮肤 ID 重复或文件名不匹配。');
      if (!skin.images.length) throw Error('风格皮肤缺少图片。');
      for (const image of skin.images) for (const layer of allNodes(image.root))
        if (layer.imageAssetId && layer.imageAssetId !== studId) throw Error(`${image.name} / ${layer.name} 无法离线解析图片 ${layer.imageAssetId}`);
      skins.push(skin);
    } catch (error) { throw Error(`风格皮肤损坏 ${file.path}：${error}`); }
  }
  const templates = files.filter(file => file.path.startsWith(`template-references${sep}`) && file.path.toLowerCase().endsWith('.json'));
  if (!templates.length) throw new Error('风格没有可读取的 .json 模板。');
  const documents = new Map<string, UIDocument>();
  for (const file of templates) {
    try {
      if (file.content.length > 32 * 1024 * 1024) throw new Error('界面文件超过 32 MiB。');
      const document = await readDocument(join(directory, file.path));
      if ((document.format === 'eggy-ui') !== (mode === 'eggy')) throw new Error('模板与工程类型不匹配。');
      const visit = (node: typeof document.root, width: number, height: number) => {
        // Templates keep platform image IDs, independent of the source catalog.
        if (node.imageAssetId) throw new Error(`图片节点 ${node.name} 仍关联来源图片库 imageAssetId；请仅保存独立的 Image 资源 ID。`);
        if (mode === 'eggy') {
          if (node.skinBinding) {
            try { skinSize(Math.round(width), Math.round(height)); }
            catch (error) { throw Error(`${node.name}：${error}`); }
          }
          for (const field of eggyFields) {
            const uri = String(node.properties[field] ?? ''), ref = node.eggyImages?.[field];
            if (uri === studId || ref?.id === studId || uri.startsWith('official://') || ref?.uri.startsWith('official://'))
              throw Error(`${node.name}.${field} 请替换为皮肤或自有图片。`);
          }
        }
        const rects = mode === 'eggy' ? eggyLayout(node, width, height) : undefined;
        for (const child of node.children) {
          const rect = rects?.get(child.id);
          visit(child, rect?.width ?? width, rect?.height ?? height);
        }
      };
      visit(document.root, document.canvas.width, document.canvas.height);
      if (mode === 'eggy') checkReferences(document.root, skins);
      documents.set(file.path, document);
    } catch (error) { throw new Error(`风格模板损坏 ${file.path}：${(error as Error).message}`); }
  }
  validateDocumentLinks(files);
  validateSkillNames(files);
  const design = files.find(file => file.path === 'Game-DESIGN.md')!.content.toString('utf8');
  const description = design.split(/\r?\n/).map(line => line.trim()).find(line => line && !line.startsWith('#')) ?? '';
  // The author's first template reference is the cover, not a hardcoded window
  // name. Styles without template links use a stable file-order fallback.
  const linkedTemplate = [...design.matchAll(/\[[^\]]*\]\(([^)\n]+)\)/g)].map(match => {
    const link = match[1].replace(/\s+["'][^"']*["']$/, '').replace(/^<|>$/g, '').split('#')[0];
    if (!link || /^(https?:|mailto:)/i.test(link)) return '';
    return relative(resolve('style-project'), resolve('style-project', 'AgentWorkspace', decodeURIComponent(link)));
  }).find(path => documents.has(path));
  const previewPath = linkedTemplate ?? templates.map(file => file.path).sort((a, b) => a.localeCompare(b, 'zh-CN'))[0];
  return { files, skins: mode === 'eggy' ? skins : undefined, description, templateCount: templates.length, preview: documents.get(previewPath)!,
    templates: [...documents].sort(([a], [b]) => a.localeCompare(b, 'zh-CN')).map(([path, document]) => ({ path: relative('template-references', path), document })) };
}

export async function previewTemplateStyle(root: string, id: unknown, mode: StyleMode = 'roblox'): Promise<TemplateStylePreview> {
  const directory = styleDirectory(root, id);
  const { templates, skins } = await readTemplateStyle(directory, mode);
  return { directory, templates, ...(skins && { skins }) };
}

export async function listTemplateStyles(root: string, mode: StyleMode = 'roblox'): Promise<TemplateStyle[]> {
  const info = await lstat(root).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (!info) return [];
  await regular(root, true);
  const styles: TemplateStyle[] = [];
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if ((!entry.isDirectory() && !entry.isSymbolicLink()) || entry.name.startsWith('.')) continue;
    const style: TemplateStyle = { id: entry.name, name: entry.name, description: '', templateCount: 0 };
    try {
      const result = await readTemplateStyle(styleDirectory(root, entry.name), mode);
      style.description = result.description;
      style.templateCount = result.templateCount;
      style.preview = result.preview;
      if (result.skins) style.skins = result.skins;
    } catch (error) { style.problem = (error as Error).message; }
    styles.push(style);
  }
  return styles.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}
