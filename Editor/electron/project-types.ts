import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { ProjectManifest, ProjectTypeOption } from '../src/shared/project';

export const developmentTypes = resolve(import.meta.dirname, '../../ProjectTypes');
const runtimes: ProjectManifest['mode'][] = ['roblox', 'mini', 'eggy'];

export function projectTypesRoot(packaged: boolean, applicationPath: string, executablePath: string) {
  return packaged ? join(dirname(executablePath), 'resources', 'ProjectTypes') : join(dirname(applicationPath), 'ProjectTypes');
}

export function discoverProjectTypes(root: string): ProjectTypeOption[] {
  const options: ProjectTypeOption[] = [];
  try {
    if (!lstatSync(root).isDirectory()) throw new Error('必须为普通目录');
    for (const item of readdirSync(root, { withFileTypes: true })) {
      if (!item.isDirectory() && !item.isSymbolicLink()) continue;
      const folder = item.name;
      try {
        const file = join(root, folder, 'ProjectType.json');
        if (!item.isDirectory() || item.isSymbolicLink() || !lstatSync(file).isFile()) throw new Error('不允许链接或特殊文件');
        const { id, name } = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
        if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]*$/.test(id) || typeof name !== 'string' || !name.trim()) throw new Error('id 或 name 无效');
        options.push({ folder, id, name: name.trim(), ...(!runtimes.some(mode => mode === id) && { problem: '缺少对应运行时' }) });
      } catch (error) {
        options.push({ folder, name: folder, id: '', problem: 'ProjectType.json 无效：' + String(error) });
      }
    }
  } catch (error) {
    return [{ folder: root, name: 'ProjectTypes', id: '', problem: '无法读取平台目录：' + String(error) }];
  }
  for (const item of options) {
    if (item.id && options.some(other => other !== item && other.id === item.id)) item.problem = '标识重复：' + item.id;
  }
  const order = (item: ProjectTypeOption) => item.problem ? runtimes.length : runtimes.findIndex(id => id === item.id);
  return options.sort((a, b) => order(a) - order(b));
}

export function platformDirectory(root: string, mode: string) {
  const options = discoverProjectTypes(root);
  const selected = options.find(item => item.id === mode && !item.problem);
  if (!selected) throw new Error('平台资料不可用：' + mode + ' ' + options.filter(item => item.problem).map(item => item.folder + ' ' + item.problem).join('；'));
  return join(root, selected.folder);
}
