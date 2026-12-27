import { allNodes, type UINode, type Vector2 } from '../shared/uiDocument';

export function eggyPaths(root: UINode) {
  const paths = new Map<string, string>();
  function walk(node: UINode, path: string) {
    paths.set(node.id, path);
    for (const child of node.children) walk(child, path + '/' + child.name);
  }
  walk(root, root.name);
  return paths;
}

export function checkEggyLists(root: UINode) {
  const nodes = new Map(allNodes(root).map(n => [n.id, n]));
  const paths = eggyPaths(root), errors: string[] = [];
  for (const node of nodes.values()) {
    const config = node.eggyList;
    if (config === undefined) continue;
    const ids = config?.templateNodeIds, counts = config?.previewCounts;
    const path = paths.get(node.id);
    if (node.className !== 'EUIListView' || !Array.isArray(ids) || !ids.length ||
        ids.some(id => typeof id !== 'string') || new Set(ids).size !== ids.length ||
        Object.keys(config).some(k => !['templateNodeIds', 'previewCounts'].includes(k)))
      throw Error(path + '.eggyList 模板 ID 无效或重复');
    if (counts !== undefined && (!counts || typeof counts !== 'object' || Array.isArray(counts) ||
        Object.entries(counts).some(([id,n]) => !ids.includes(id) || !Number.isSafeInteger(n) || n < 0)))
      throw Error(path + '.eggyList.previewCounts 需要关联模板及非负安全整数');
    for (const id of ids) {
      const source = nodes.get(id), size = source?.properties.Size as Vector2 | undefined;
      if (!source || source.properties.Visible !== false || !size || size.x <= 0 || size.y <= 0 ||
          allNodes(node).includes(source) || allNodes(source).includes(node))
        errors.push(path + ' 请先解除关联或指定列表外有尺寸的隐藏模板 ' + (paths.get(id) ?? id));
    }
  }
  if (errors.length) throw Error(errors.join('\n'));
  // Rendering follows both child edges and template references.
  const visiting = new Set<string>(), done = new Set<string>();
  function visit(node: UINode) {
    if (done.has(node.id)) return;
    if (visiting.has(node.id)) throw Error(paths.get(node.id) + ' 模板循环引用');
    visiting.add(node.id);
    node.children.forEach(visit);
    node.eggyList?.templateNodeIds.forEach(id => visit(nodes.get(id)!));
    visiting.delete(node.id);
    done.add(node.id);
  }
  visit(root);
}
