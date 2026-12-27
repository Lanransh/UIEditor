import { isAbsolute, relative } from 'node:path';
import { fileVersion } from './automation-files';
import { projectStrategy } from '../src/editor/roblox';
import { realpath } from 'node:fs/promises';
import type { Project } from '../src/shared/project';
import type { DocumentLibrary } from '../src/shared/documents';
import { integer } from '../src/shared/automation';
import { resolveImageAssets } from '../src/shared/imageAssets';
import { validateDocumentIds, validateTarget, validateUUID } from '../src/shared/automation-tools';
import { openProject, RecentProjects, describeError } from './projects';
import { documentAssetDirectory, listDocumentAssets, readDocument } from './documents';
import { ImageAssetStore } from './image-assets';

// UUID lookup stays on the main-process side; queries never activate a project.
export class AutomationReader {
  constructor(private runtime: string, private recent: RecentProjects, private current: () => Project | null, private permanentImages?: string) {}
  private async projects() {
    const paths = new Set((await this.recent.list()).map(item => item.path));
    const current = this.current();
    if (current) paths.add(current.path);
    const projects: Project[] = [], problems: { name: string; problem: string }[] = [];
    const seen = new Set<string>();
    for (const path of paths) {
      try {
        const project = await openProject(path), key = project.path.toLowerCase();
        if (!seen.has(key)) { seen.add(key); projects.push(project); }
      } catch (error) { problems.push({ name: path, problem: describeError(error) }); }
    }
    return { projects, problems };
  }
  async listProjects() {
    const { projects, problems } = await this.projects();
    return { projects: projects.map(project => ({ projectId: project.manifest.id, name: project.name, path: project.path, mode: project.manifest.mode, current: project.path === this.current()?.path,
      ...(projects.filter(other => other.manifest.id.toLowerCase() === project.manifest.id.toLowerCase()).length > 1 ? { problem: '工程 UUID 重复，无法按 ID 定位。' } : {}) })), unavailable: problems };
  }
  async project(id?: unknown, path?: unknown): Promise<Project> {
    if (id === undefined) {
      const current = this.current();
      if (!current) throw new Error('请先打开工程，或提供 projectId。');
      const project = await openProject(current.path);
      if (project.manifest.id !== current.manifest.id) throw new Error('当前工程身份已变化，请重新打开工程。');
      return project;
    }
    validateUUID(id);
    const matches = (await this.projects()).projects.filter(project => project.manifest.id.toLowerCase() === String(id).toLowerCase());
    if (path !== undefined) {
      const match = matches.find(item => item.path === path);
      if (!match) throw Error('工程路径与登记的 UUID 不匹配，请从 uie.project.list 复制路径。');
      return match;
    }
    if (matches.length > 1) throw new Error('[DUPLICATE_PROJECT_ID] 工程 UUID 重复，请在支持的查询中同时提供 uie.project.list 返回的 projectPath，复制图片用 sourceProjectPath。');
    if (!matches.length) throw new Error('找不到此工程 UUID，请先在 App 中打开工程以登记位置。');
    return matches[0];
  }
  private async storage(projectId: unknown, library: unknown = 'project', path?: unknown) {
    if (!['project', 'templates', 'permanent'].includes(String(library))) throw new Error('UI 资产库无效。');
    if (library === 'permanent' && projectId !== undefined) throw new Error('永久库不接受 projectId。');
    const project = library === 'permanent' ? null : await this.project(projectId, path);
    const location = project?.path ?? this.runtime;
    const root = await realpath(location).catch(error => { if (error.code === 'ENOENT') return location; throw error; });
    const directory = documentAssetDirectory(root, library as DocumentLibrary);
    const canonical = await realpath(directory).catch(error => { if (error.code === 'ENOENT') return directory; throw error; });
    if (canonical.toLowerCase() !== directory.toLowerCase()) throw new Error('UI 资产库不允许符号链接。');
    return { root, directory, library: library as DocumentLibrary, project };
  }
  private async documents(storage: Awaited<ReturnType<AutomationReader['storage']>>) {
    const entries: { name: string; path: string; documentId?: string; problem?: string }[] = [];
    for (const asset of await listDocumentAssets(storage.root, storage.library)) {
      try {
        const documentId = (await readDocument(asset.path, storage.project?.manifest.mode)).id;
        validateUUID(documentId);
        entries.push({ ...asset, documentId });
      }
      catch (error) { entries.push({ ...asset, problem: describeError(error) }); }
    }
    for (const entry of entries) if (entry.documentId && entries.filter(other => other.documentId?.toLowerCase() === entry.documentId?.toLowerCase()).length > 1) entry.problem = '界面 UUID 重复，无法按 ID 定位。';
    return entries;
  }
  async listDocuments(args: Record<string, unknown>) {
    const storage = await this.storage(args.projectId, args.library, args.projectPath);
    const entries = await this.documents(storage);
    const offset = integer(args.offset, 0, 0, 10000), limit = integer(args.limit, 50, 1, 200);
    return { projectId: storage.project?.manifest.id ?? null, library: storage.library,
      interfaces: entries.slice(offset, offset + limit).map(({ path, ...entry }) => ({ ...entry, relativePath: relative(storage.directory, path).replaceAll('\\', '/') })),
      total: entries.length, nextOffset: offset + limit < entries.length ? offset + limit : null };
  }
  async playSource(options: Record<string, unknown>) {
    if (!options || (options.project === undefined) === (options.projectId === undefined)
      || (options.interface === undefined && options.createName === undefined) === (options.documentId === undefined))
      throw Error('需要 project 或 projectId，以及 interface 或 documentId。');
    if (options.project !== undefined && (typeof options.project !== 'string' || !isAbsolute(options.project)))
      throw Error('project 必须是 UIEditorWorkspace 的绝对路径。');
    const project = typeof options.project === 'string' ? await openProject(options.project) : await this.project(options.projectId);
    if (typeof options.createName==='string') return {project, document:projectStrategy(project.manifest.mode).createDocument(options.createName)};
    const reader = new AutomationReader(this.runtime, this.recent, () => project, this.permanentImages);
    if (options.library !== undefined && options.library !== 'project' && options.library !== 'templates')
      throw Error('后台仅支持项目界面和模板。');
    const storage = await reader.storage(undefined, options.library);
    const entries = await reader.documents(storage);
    const matches = entries.filter(entry => options.documentId !== undefined
      ? entry.documentId === options.documentId : entry.name === options.interface);
    if (matches.length !== 1) {
      const choices = (matches.length ? matches : entries).slice(0, 50).map(e => [relative(storage.directory, e.path), e.documentId]);
      throw Error('界面不存在或名称不唯一，请使用 documentId：' + JSON.stringify(choices));
    }
    const entry = matches[0];
    if (entry.problem) throw Error(entry.problem);
    const version = await fileVersion(entry.path);
    const document = await readDocument(entry.path, project.manifest.mode);
    if (document.id !== entry.documentId) throw Error('界面身份已变化。');
    if (version !== await fileVersion(entry.path)) throw Error('读取期间存档发生变化。');
    return { project, document, relativePath:relative(storage.directory,entry.path), version };
  }
  async eggyDocuments(ids: unknown) {
    validateDocumentIds(ids);
    const storage = await this.storage(undefined, 'project');
    if (storage.project?.manifest.mode !== 'eggy') throw Error('请先打开蛋仔工程。');
    const entries = await this.documents(storage);
    const documents = [];
    for (const id of ids) {
      const entry = entries.find(item => item.documentId?.toLowerCase() === id.toLowerCase());
      if (!entry || entry.problem) throw Error(id + ' / ' + (entry?.problem ?? '当前项目未找到界面'));
      const document = await readDocument(entry.path, storage.project?.manifest.mode);
      if (document.id.toLowerCase() !== id.toLowerCase() || document.format !== 'eggy-ui')
        throw Error(id + ' / 界面身份或平台已变化，请重新查询。');
      documents.push(document);
    }
    return documents;
  }
  async read(target: unknown) {
    validateTarget(target);
    const value = target as { projectId?: string; library?: DocumentLibrary; documentId: string };
    const storage = await this.storage(value.projectId, value.library);
    const entries = (await this.documents(storage)).filter(entry => entry.documentId?.toLowerCase() === value.documentId.toLowerCase());
    if (entries.length > 1) throw new Error('界面 UUID 重复，无法按 ID 定位。');
    if (!entries.length) throw new Error('指定库中找不到此界面 UUID。');
    // Recheck the UUID after reading, in case a saved file was replaced during lookup.
    const document = await readDocument(entries[0].path, storage.project?.manifest.mode);
    if (document.id.toLowerCase() !== value.documentId.toLowerCase()) throw new Error('界面身份已变化，请重新列出界面。');
    const assets = await new ImageAssetStore(this.runtime, storage.project?.path, this.permanentImages).list();
    return { assets, relativePath: relative(storage.directory, entries[0].path).replaceAll('\\', '/'), document: resolveImageAssets(document, assets.filter(asset => storage.project || asset.library === 'permanent')),
      target: { ...(storage.project ? { projectId: storage.project.manifest.id } : {}), library: storage.library, documentId: document.id } };
  }
  async images(args: Record<string, unknown>) {
    const project = args.library === 'permanent' ? null : await this.project(args.projectId, args.projectPath);
    const assets = (await new ImageAssetStore(this.runtime, project?.path, this.permanentImages).list())
      .filter(asset => (args.library === undefined || args.library === asset.library) && (project || asset.library === 'permanent'));
    return { assets, projectId: project?.manifest.id ?? null };
  }
}
