import type { Skin, UIDocument } from './uiDocument';

export const WORKSPACE_DIRECTORY = 'UIEditorWorkspace';

export interface ProjectManifest {
  version: 1;
  id: string;
  mode: 'roblox' | 'mini' | 'eggy';
  createdAt: string;
}

export interface Project {
  path: string;
  name: string;
  manifest: ProjectManifest;
}

export interface RecentProject {
  path: string;
  lastOpenedAt: string;
}

export interface RecentProjectView extends RecentProject {
  name: string;
  mode?: ProjectManifest['mode'];
  problem?: string;
}

export interface TemplateStyle {
  skins?: Skin[];
  id: string;
  name: string;
  description: string;
  templateCount: number;
  preview?: UIDocument;
  problem?: string;
}

export interface TemplateStylePreview {
  skins?: Skin[];
  directory: string;
  templates: { path: string; document: UIDocument }[];
}

export type StyleMode = ProjectManifest['mode'];
export type CreateProjectSource = { kind: 'mini'; id?: string } | { kind: 'eggy'; id?: string } | { kind: 'style'; id: string } | { kind: 'recent'; path: string };

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ProjectAssetsChanged { path: string; kind: 'documents' | 'images'; error?: string }

export interface ProjectTypeOption { folder: string; id: string; name: string; problem?: string }

export interface ProjectAPI {
  listTypes(): Promise<Result<ProjectTypeOption[]>>;
  onAssetsChanged(callback: (event: ProjectAssetsChanged) => void): () => void;
  openStartup(): Promise<Result<Project | null>>;
  onActivated(callback: (project: Project) => void): () => void;
  create(source?: string | CreateProjectSource): Promise<Result<Project | null>>;
  checkMini(document: UIDocument, projectId: string): Promise<Result<string>>;
  exportMini(document: UIDocument, fontSizes: Record<string, number>, projectId?: string): Promise<Result<{ path: string; warnings: string[] }>>;
  listStyles(mode?: StyleMode): Promise<Result<TemplateStyle[]>>;
  previewStyle(id: string, mode?: StyleMode): Promise<Result<TemplateStylePreview>>;
  open(): Promise<Result<Project | null>>;
  openRecent(path: string): Promise<Result<Project>>;
  listRecent(): Promise<Result<RecentProjectView[]>>;
  removeRecent(path: string): Promise<Result<RecentProjectView[]>>;
}
