import { allNodes, type UINode, type UIDocument } from '../shared/uiDocument';

export interface ProjectStyle { name: string; node: UINode }
export function listStyles(projectId: string): Promise<ProjectStyle[]> {
  return window.automation.invoke('styles:list', { projectId });
}
export async function saveStyle(projectId: string, document: UIDocument, name: string, node: UINode, previous?: UINode) {
  if (document.skinDrafts?.some(draft => allNodes(node).some(child => child.skinBinding?.skinId === draft.skin.id)))
    throw Error('请先保存界面以提交该控件的皮肤修改，再保存样式。');
  const items: ProjectStyle[] = await window.automation.invoke('styles:save', { projectId, name, node, previous });
  window.dispatchEvent(new Event('uie:styles-changed'));
  return items;
}
