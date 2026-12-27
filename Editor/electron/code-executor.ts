import { isDeepStrictEqual } from 'node:util';
import { skinClasses, validateSkin } from '../src/editor/skinBake';
import { hostSizes, checkReferences, type SkinLibrary } from '../src/shared/skinBinding';
import type { Skin, SkinDraft } from '../src/shared/uiDocument';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { projectStrategy, robloxStrategy } from '../src/editor/roblox';
import { type UIDocument, type UINode } from '../src/shared/uiDocument';
import type { ProjectStrategy } from '../src/editor/strategy';
import { resolveImageAssets, type ImageAsset } from '../src/shared/imageAssets';

export interface CodeAdapter {
  language: string;
  version: string;
  strategy: ProjectStrategy;
  execute(directory: string, document: UIDocument, source: string, assets?: ImageAsset[], library?: SkinLibrary): Promise<{ document: UIDocument; logs: unknown[]; operationCount: number }>;
}
export const robloxCodeAdapter: CodeAdapter = {
  language: robloxStrategy.automation.authoring.language, version: robloxStrategy.automation.authoring.version, strategy: robloxStrategy,
  async execute(directory, document, source, assets = [], library = { entries: [], uses: [], errors: [] }) {
    if (typeof source !== 'string' || Buffer.byteLength(source) > 256 * 1024) throw new Error('制作代码最多 256 KiB。');
    const [bootstrap, editor] = await Promise.all(['bootstrap.luau', 'editor.luau'].map(name => readFile(join(directory, name), 'utf8')));
    const input = { type: 'edit', projectType: this.strategy.mode, capabilities: this.strategy.automation, bootstrap: bootstrap.slice(0, bootstrap.indexOf('local Base = {}')) + editor, document: resolveImageAssets(document, assets), assets: assets.map(({ previewImage: _, ...asset }) => asset), definitions: this.strategy.nodes, ids: Array.from({ length: 5000 }, () => randomUUID()), source };
    if (this.strategy.mode !== 'roblox') {
      const { skinDrafts: _, ...ui } = input.document;
      Object.assign(input, { document: ui, sizes: Object.fromEntries(hostSizes(document)), skins: library.entries.map(e => e.skin), uses: library.uses, errors: library.errors,
        boundFile: library.boundFile, skinDefinitions: Object.fromEntries(skinClasses.map(c => [c, robloxStrategy.nodes[c]])) });
    }
    const line = JSON.stringify(input);
    if (Buffer.byteLength(line) > 8 * 1024 * 1024) throw new Error('执行消息超过 8 MiB。');
    const result = await new Promise<any>((resolve, reject) => {
      const child = spawn(join(directory, 'ui-luau.exe'), [], { windowsHide: true, stdio: 'pipe' }); let output = ''; let settled = false;
      const finish = (error?: Error, value?: unknown) => { if (settled) return; settled = true; clearTimeout(timer); child.kill(); if (error) reject(error); else resolve(value); };
      const timer = setTimeout(() => finish(new Error('代码执行超时。')), 2000);
      child.on('error', error => finish(error)); child.stderr.resume();
      child.stdin.on('error', error => finish(error));
      child.stdout.on('data', chunk => {
        output += chunk.toString();
        if (Buffer.byteLength(output) > 8 * 1024 * 1024) return finish(new Error('执行结果超过 8 MiB。'));
        if (output.includes('\n')) {
          try { finish(undefined, JSON.parse(output.slice(0, output.indexOf('\n')))); } catch (error) { finish(error as Error); }
        }
      });
      child.on('exit', () => { if (!settled) finish(new Error('代码执行进程退出，未返回结果。')); });
      child.stdin.end(line + '\n');
    });
    if (!result.ok) throw Object.assign(new Error(result.error), { logs: result.logs ?? [], stage: 'execution' });
    const normalize = (node: UINode) => { if (!Array.isArray(node.children) && node.children && Object.keys(node.children).length === 0) node.children = []; if (Array.isArray(node.children)) node.children.forEach(normalize); };
    normalize(result.value.document.root);
    try {
      const next = this.strategy.validate(resolveImageAssets(result.value.document, assets));
      if (this.strategy.mode !== 'roblox') {
        const drafts: SkinDraft[] = document.skinDrafts?.filter(d => d.removed) ?? [];
        const skins = (result.value.skins as Skin[]).map(skin => {
          if (!Array.isArray(skin.images) && !Object.keys(skin.images).length) skin.images = [];
          skin.images.forEach(i => normalize(i.root));
          const entry = library.entries.find(e => e.skin.id === skin.id);
          if (entry && isDeepStrictEqual(entry.skin, skin)) {
            if (document.skinDrafts?.some(d => d.skin.id === skin.id)) drafts.push(entry);
          } else {
            if (entry?.base && library.errors.length) throw Error('引用扫描不完整，请复制为独立皮肤。');
            drafts.push({ skin: validateSkin(skin, assets), base: entry?.base ?? null });
          }
          return skin;
        });
        for (const entry of library.entries) {
          if (entry.base && !skins.some(s => s.id === entry.skin.id)) drafts.push({ ...entry, removed: true });
        }
        checkReferences(next.root, skins);
        if (drafts.length) next.skinDrafts = drafts;
      }
      return { document: isDeepStrictEqual(next, document) ? document : next, logs: result.value.logs, operationCount: result.value.operationCount };
    }
    catch (error) { throw Object.assign(error as Error, { logs: result.value.logs, stage: 'validation' }); }
  },
};
export async function executeCode(adapter: CodeAdapter, directory: string, document: UIDocument, language: unknown, source: unknown, assets: ImageAsset[] = [], library?: SkinLibrary) {
  if (language !== adapter.language) throw new Error(`当前工程只支持 ${adapter.language} ${adapter.version}。`);
  if (typeof source !== 'string') throw new Error('source 必须是字符串。');
  return adapter.execute(directory, document, source, assets, library);
}
export function getCodeAdapter(projectType: string): CodeAdapter {
  if (projectType === 'roblox') return robloxCodeAdapter;
  if (projectType === 'mini' || projectType === 'eggy') return { ...robloxCodeAdapter, strategy: projectStrategy(projectType) };
  throw new Error(`未注册 ${projectType} 的代码执行器。`);
}
