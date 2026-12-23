import { lstat, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ProjectManifest } from '../src/shared/project';

export const AGENT_IGNORE_RULES = ['/Run.bat', '/AGENTS.md'];
export const WORKSPACE_INSTRUCTIONS = `# UIEditor · Roblox 工程

先读 AGENTS.LOCAL.md 和 Docs/Roblox.md。工程自带本地技能与完整参考资料。
- 制作、预览和 Studio 接入读取 .agents/skills/roblox-ui-authoring/SKILL.md。
- 编写 Luau 读取 .agents/skills/roblox-luau-standards/SKILL.md。
- 处理文案读取 .agents/skills/roblox-localization/SKILL.md。
按任务打开各技能的 references。需要核对当前工具版本时可查 uie.docs.read。
操作前核对 project.json 的 mode 为 roblox，并确认 UIEditor MCP 当前工程路径。
若有 styles/Game-DESIGN.md，按它和关联模板确定画风。平台接口与代码规则由上述技能决定。
`;

export const EGGY_INSTRUCTIONS = `# UIEditor · 蛋仔派对 SE 工程

先读 AGENTS.LOCAL.md 和 project.json，核对 mode 为 eggy。读取 Docs/Eggy.md（旧工程可能缺失）。
所有玩家可见文案直接写简体中文，包括标题、按钮、状态、动态文本、提示与示例数据。不翻译，不生成其他语言版本，不接入本地化服务或语言表。
若有 styles/Game-DESIGN.md，只用它和模板决定外观。空白工程同样遵循本平台流程。
直接调用本机已安装的技能，按当前任务选择，无需在项目中复制或维护副本。
- 制作 UI 先用 eggy-se-ui-dev。操作世界编辑器时调用 eggy-se-editor-cli 和 eggy-editor-eui-ops-se。
- 编写客户端 Lua 时调用 eggy-se-lua-coding 和 eggy-se-eui-dev。
- 试玩、截图与交互验证调用 eggy-se-eui-playtest。
缺少技能或 CLI 时说明具体缺项，继续能独立完成的工作。不要套用 Roblox 节点、Luau 或 Studio 导出流程。
执行原生修改前核对目标地图、画布和授权范围，保留其他节点和业务脚本。
`;

const LEGACY_INSTRUCTIONS = `# UIEditor 工作区

<!-- UIEditor managed workspace: MCP 文档读取入口。 -->

本工作区由 UIEditor 管理。开始在这里工作时，先调用 ui-editor MCP 的
uie.docs.read({files:["AGENTS.md"]})，读取通用指南与自动发现的技能摘要，
再按任务读取相关 skill 和参考；当前上下文已有必要说明时可复用。
已知包内路径用 uie.docs.read({files:["包内路径"]}) 批量按需读取，不接受 file 参数。
返回 documents 数组，按输入顺序保留重复；任一文件无效整次报错。只有 AGENTS.md 对象含技能摘要。
不知道位置时用 uie.docs.search 定位后按需读取。
公共说明不再复制到工作区；旧 Docs/ 与 .agents/skills/ 副本不再更新，以 MCP 随包文档为准。

先读取项目补充要求 AGENTS.LOCAL.md（@AGENTS.LOCAL.md）。
若有 styles/Game-DESIGN.md，读取风格及其链接的专项技能。
项目要求、风格和授权仍须遵守；文档读取不授予修改或导出权限。
操作前核对 MCP 当前工程与本工作区一致，不直接修改 UI JSON。
`;
export const LOCAL_INSTRUCTIONS = `# 项目补充要求

本文件由项目维护并提交到 Git，编辑器仅在缺失时创建，不覆盖已有内容。
项目风格、配色和模板说明放在 styles/Game-DESIGN.md，专项技能放在 styles/skills/。
在这里补充当前项目的制作要求、业务约定及需要读取的项目文档。
`;

type Mode = ProjectManifest['mode'];

/** Collected before writing so project creation can roll back the whole installation. */
export async function workspaceFiles(mode: Mode, root = join(import.meta.dirname, '..')) {
  const files: { path: string; content: string | Buffer }[] = [];
  const entry = mode === 'eggy' ? EGGY_INSTRUCTIONS : mode === 'roblox' ? WORKSPACE_INSTRUCTIONS : LEGACY_INSTRUCTIONS;
  files.push({ path: 'AGENTS.md', content: entry });
  if (mode === 'eggy') {
    files.push({ path: join('Docs', 'Eggy.md'), content: await readFile(join(root, 'workspace-docs', 'Eggy.md')) });
  } else if (mode === 'roblox') {
    const source = join(root, 'ai-docs');
    files.push({ path: join('Docs', 'Roblox.md'), content: await readFile(join(source, 'AGENTS.md')) });
    async function collect(relative: string) {
      const directory = join(source, relative);
      if (!(await lstat(directory)).isDirectory()) throw new Error('技能目录无效：' + relative);
      for (const item of await readdir(directory, { withFileTypes: true })) {
        const path = join(relative, item.name);
        if (item.isDirectory()) await collect(path);
        else if (item.isFile()) files.push({ path: join('.agents', path), content: await readFile(join(source, path)) });
        else throw new Error('技能包包含链接或特殊文件：' + path);
      }
    }
    await collect('skills');
  }
  return files;
}

async function info(path: string) {
  return lstat(path).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
}

async function writeChanged(path: string, content: string) {
  const existing = await readFile(path, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  if (existing !== content) await writeFile(path, content, 'utf8');
}

/** Preserve project-owned snapshots. Old workspaces may only have the MCP route. */
export async function syncAgentWorkspace(workspace: string, mode: Mode = 'roblox'): Promise<void> {
  const entry = await info(workspace);
  if (entry && (entry.isSymbolicLink() || !entry.isDirectory())) throw new Error('UIEditorWorkspace 必须是普通目录。');
  for (const name of ['AGENTS.md', 'AGENTS.LOCAL.md', '.gitignore']) {
    const file = await info(join(workspace, name));
    if (file && (file.isSymbolicLink() || !file.isFile())) throw new Error(`AI 工作区文件必须是普通文件：${name}`);
  }
  await mkdir(workspace, { recursive: true });
  if (!await info(join(workspace, 'AGENTS.LOCAL.md'))) await writeFile(join(workspace, 'AGENTS.LOCAL.md'), LOCAL_INSTRUCTIONS, { flag: 'wx' });
  const path = join(workspace, 'AGENTS.md');
  const content = await readFile(path, 'utf8').catch(error => { if (error.code === 'ENOENT') return null; throw error; });
  // Preserve custom entries; only the editor's explicit marker permits replacement.
  if (content === null || content.includes('<!-- UIEditor managed workspace:')) {
    const docs = join(workspace, 'Docs');
    const local = (await info(docs))?.isDirectory() && (await info(join(docs, 'Roblox.md')))?.isFile();
    const entry = mode === 'eggy' ? EGGY_INSTRUCTIONS :
      mode === 'roblox' && local ? WORKSPACE_INSTRUCTIONS : LEGACY_INSTRUCTIONS;
    await writeChanged(path, entry);
  }
  const ignorePath = join(workspace, '.gitignore');
  const ignore = await readFile(ignorePath, 'utf8').catch(error => { if (error.code === 'ENOENT') return ''; throw error; });
  const lines = new Set(ignore.split(/\r?\n/).map(line => line.trim()));
  const missing = AGENT_IGNORE_RULES.filter(line => !lines.has(line));
  if (missing.length) await writeChanged(ignorePath, ignore + (ignore && !ignore.endsWith('\n') ? '\n' : '') + missing.join('\n') + '\n');
}
