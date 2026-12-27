import { validateRuntimeBatchSteps, type RuntimeBatchStep } from './runtime-batch';
import { validateJSON, type RuntimeFrame } from './runtime';
import { allNodes, findNode, type UIDocument } from './uiDocument';

interface Item { listId:string; businessId:string | number; path:string[] }
export type EggyCase = {
  name:string; scene?:string;
  steps: (RuntimeBatchStep & {item?:Item})[];
  expectedActions?: {name:string; payload:unknown; count:number}[];
};

function fields(value: unknown, allowed:string[]) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !allowed.includes(k)))
    throw Error('测试文件包含无效字段');
}
const name = (value:unknown) => typeof value === 'string' && !!value.trim() && value.length <= 160;
export function eggyCases(input: unknown, doc: UIDocument) {
  validateJSON(input);
  fields(input,['version','cases']);
  const file = input as {version:1; cases:EggyCase[]};
  if (file.version !== 1 || !Array.isArray(file.cases)) throw Error('需要版本 1 和 cases 数组');
  const names = new Set<string>();
  for (const entry of file.cases) {
    fields(entry,['name','scene','steps','expectedActions']);
    if (!name(entry.name) || names.has(entry.name) || (entry.scene !== undefined && !name(entry.scene)))
      throw Error('测试名称重复或场景名称无效');
    names.add(entry.name);
    if (!Array.isArray(entry.steps)) throw Error('缺少测试步骤');
    validateRuntimeBatchSteps(entry.steps.map(step => {
      if (!['click','drag','scroll','assert'].includes(step?.action)) throw Error('不支持的测试动作');
      const {item,...plain} = step;
      if (item !== undefined) {
        fields(item,['listId','businessId','path']);
        if (plain.id !== undefined || findNode(doc.root,item.listId)?.className !== 'EUIListView'
            || (!name(item.businessId) && !Number.isSafeInteger(item.businessId))
            || !Array.isArray(item.path) || !item.path.every(name)) throw Error('动态列表定位无效');
        return {...plain,id:item.listId};
      }
      if (!plain.id || !findNode(doc.root,plain.id)) throw Error('测试节点不存在 ' + plain.id);
      return plain;
    }));
    if (entry.expectedActions !== undefined && !Array.isArray(entry.expectedActions)) throw Error('动作断言必须为数组');
    for (const a of entry.expectedActions ?? []) {
      fields(a,['name','payload','count']);
      if (!name(a.name) || !Number.isSafeInteger(a.count) || a.count < 0 || !Object.hasOwn(a,'payload'))
        throw Error('动作断言无效');
    }
  }
  return file;
}

export function itemId(frame: RuntimeFrame, item:Item) {
  const list = findNode(frame.document.root,item.listId);
  if (!list) throw Error('运行列表不存在');
  let matches = allNodes(list).filter(n => frame.businessIds?.[n.id] === item.businessId);
  for (const part of item.path) matches = matches.flatMap(n => n.children.filter(c => c.name === part));
  if (matches.length !== 1) throw Error('动态条目未命中或多义 ' + JSON.stringify(item));
  return matches[0].id;
}
