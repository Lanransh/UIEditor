import { dragFields, pointSchema, validateMouseAction } from './runtime-mouse';
import { toolNames } from './automation';
import { runtimeBatchStepsSchema, validateRuntimeBatchSteps } from './runtime-batch';
import { documentationDefinitions, validateDocumentationArgs } from './documentation';
const uuid = { type: 'string', pattern: '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-4[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$' };
const target = { type: 'object', properties: { projectId: uuid, library: { enum: ['project', 'templates', 'permanent'] }, documentId: uuid }, required: ['documentId'], additionalProperties: false };
const properties = {
  operation: { enum: ['plan', 'apply', 'progress', 'resume', 'verify-save'] },
  canvasIds: { type: 'object', propertyNames: uuid, minProperties: 1, maxProperties: 500,
    additionalProperties: { type: 'string', pattern: '^[a-zA-Z0-9_-]{1,128}$' } },
  documentIds: { type: 'array', items: uuid, minItems: 1, maxItems: 500, uniqueItems: true },
  taskId: uuid, mapId: { type: 'string', minLength: 1 },
  skinId: { type: 'string' }, imageId: { type: 'string' },
  width: { type: 'integer', minimum: 1, maximum: 4096 }, height: { type: 'integer', minimum: 1, maximum: 4096 },
  path: { type: 'string' }, minimized: { type: 'boolean', default: true },
  ...dragFields, to: pointSchema, from: pointSchema, delta: pointSchema,
  holdMs: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER }, steps: runtimeBatchStepsSchema,
  artboardOnly: { type: 'boolean' }, preview: { type: 'boolean' }, imageFormat: { enum: ['auto', 'jpg', 'jpeg', 'png'] }, projectId: uuid, target, mode: { enum: ['edit', 'copy'] }, format: { enum: ['json', 'tree'] }, maxNodes: { type: 'integer', minimum: 1, maximum: 2000 },
  sessionId: { type: 'string' }, revision: { type: 'integer' }, id: { type: 'string' }, parentId: { type: 'string' },
  name: { type: 'string' }, className: { type: 'string' }, match: { enum: ['exact', 'contains'] }, recursive: { type: 'boolean' },
  depth: { type: 'integer', minimum: 0, maximum: 64 }, offset: { type: 'integer', minimum: 0 }, limit: { type: 'integer', minimum: 1, maximum: 200 },
  view: { enum: ['design', 'runtime'] }, detail: { enum: ['summary', 'full'] }, language: { type: 'string' }, source: { type: 'string' },
  integration: { type: 'string' }, kind: { enum: ['source', 'integration'] },
  dryRun: { type: 'boolean' }, compact: { type: 'boolean' }, label: { type: 'string' }, relativePath: { type: 'string' }, discardChanges: { type: 'boolean' },
  scene: { type: 'string' }, file: {type:'object'}, base:{type:'string'}, caseName:{type:'string'},
  action: { enum: ['run', 'stop', 'reset', 'viewport', 'scene', 'readTests', 'saveTests', 'runTest'] }, cursor: { type: 'integer', minimum: 0 }, consoleCursor: { type: 'integer', minimum: 0 },
  query: { type: 'string' }, library: { enum: ['permanent', 'project'] },
  tags: { type: 'string' }, robloxId: { type: 'string' }, filePath: { type: 'string' }, projectPath: { type: 'string' }, sourceProjectPath: { type: 'string' }, sourceProjectId: uuid, sourceAssetId: { type: 'string' },
};
const fields: Record<string, string[]> = {
  'uie.styles.list': [],
  'uie.styles.save': ['sessionId', 'revision', 'name', 'id'],
  'uie.styles.insert': ['sessionId', 'revision', 'name', 'parentId'],
  'uie.skins.preview': ['skinId', 'imageId', 'width', 'height'],
  'uie.project.open': ['path', 'minimized'],
  'uie.runtime.hover': ['sessionId', 'revision', 'id'],
  'uie.runtime.scroll': ['sessionId', 'revision', 'id', 'to', 'delta'],
  'uie.runtime.drag': ['sessionId', 'revision', 'id', 'from', 'to', 'steps', 'holdMs', ...Object.keys(dragFields)],
  'uie.runtime.batch': ['sessionId', 'revision', 'steps', 'compact'],
  'uie.editor.get_state': ['detail'], 'uie.editor.get_capabilities': ['detail', 'className'],
  'uie.nodes.get': ['id', 'depth', 'view', 'target', 'format', 'maxNodes', 'compact'], 'uie.nodes.find': ['name', 'className', 'match', 'parentId', 'recursive', 'offset', 'limit', 'view', 'target', 'compact'],
  'uie.code.execute': ['sessionId', 'revision', 'language', 'source', 'dryRun', 'label'],
  'uie.scripts.get': ['kind', 'target'], 'uie.scripts.set': ['sessionId', 'revision', 'source', 'integration', 'label'],
  'uie.project.list': [], 'uie.document.list': ['projectId', 'projectPath', 'library', 'offset', 'limit'], 'uie.document.new': ['sessionId', 'revision', 'name', 'discardChanges'],
  'uie.document.open': ['sessionId', 'revision', 'relativePath', 'target', 'mode', 'discardChanges'], 'uie.document.save': ['sessionId', 'revision', 'relativePath'],
  'uie.runtime.control': ['sessionId', 'revision', 'action', 'width', 'height', 'scene', 'file', 'base', 'caseName'], 'uie.runtime.click': ['sessionId', 'revision', 'id'],
  'uie.debug.get_diagnostics': ['cursor', 'consoleCursor'], 'uie.debug.screenshot': ['target', 'imageFormat', 'artboardOnly', 'preview'],
  'uie.assets.search': ['query', 'library', 'offset', 'limit', 'projectId', 'projectPath'], 'uie.assets.get': ['id', 'library', 'projectId', 'projectPath'],
  'uie.assets.configure': ['sessionId', 'revision', 'id', 'name', 'tags', 'robloxId'],
  'uie.assets.import': ['sessionId', 'revision', 'library', 'filePath'],
  'uie.document.export': ['operation', 'documentIds', 'canvasIds', 'taskId', 'mapId'],
  'uie.play.execute': ['source'],
  'uie.assets.copy': ['sessionId', 'revision', 'sourceProjectId', 'sourceAssetId', 'sourceProjectPath'],
  'uie.skins.list': ['query', 'offset', 'limit'],
  'uie.document.delete': ['sessionId', 'revision', 'target', 'discardChanges'],
};
const descriptions = [
  'Read active project/session, revision, current file library/path/mode, absolute workspacePath/agentWorkspacePath/gameDesignPath and gameDesignExists, and optionally full design document. Hub returns state=hub and workspacePath=null. Does not launch the App. Read/edit Game-DESIGN.md using filesystem tools.',
  'Discover project APIs before executing code. Prefer detail=summary, then className for needed node properties/parenting. Omitted filters return full capabilities.',
  'Read current or saved UI nodes. target selects document UUID and library; omitted projectId means current project. Omit id for root. format=tree returns compact text; depth/maxNodes bound output. compact=true omits JSON paths/parent IDs.',
  'Find nodes in current UI or saved target by name, class and parent scope; paginated tree order. compact=true returns id/name/className. Omitted target uses current canvas.',
  'Execute sandboxed authoring code for the current project language. All changes commit as one undoable transaction; dryRun never changes history. No filesystem/network or undo/redo API.',
  'Read interaction and preview integration code in current UI or saved target. Optional kind selects one; omitted returns both.',
  'Edit interaction source and/or preview integration source directly. Omitted script remains unchanged. Requires current session/revision and edit mode; changes remain undoable in the App.',
  'List saved interfaces by UUID in project/templates/permanent library. For duplicate UUIDs pass projectId and projectPath from uie.project.list; omitted projectId uses current project. Paginated, without document contents.', 'Create interface; dirty document requires explicit discardChanges or save first.',
  'Requires editor sessionId and revision. Open current-project UI by relativePath (relative to interfaces/, omit that prefix) or UUID target (exclusive). Templates require explicit mode=edit (original; only on user request or agreement) or copy. Dirty document requires discardChanges or save first.',
  'Save current bound project UI or template original; template edits require user request or agreement. Omit relativePath to update. Same bound project path updates, other paths create without overwrite. External template changes report conflict.',
  'Use editor sessionId, never runtimeSessionId. EUI supports viewport, scene and saved test actions. Reset restarts preview, do not run again. Run makes authoring read-only; stop returns to editing.',
  'Use editor sessionId and revision. Simulate button activation using stable ID; hidden/disabled buttons do not dispatch.',
  'Read bounded console/preview diagnostics since cursor; reports truncation.', 'Capture current canvas, or saved target as a static image without changing current UI or executing scripts. imageFormat defaults to auto (smaller of JPEG and PNG). Use png for exact pixels.',
  'Search image assets; optional projectId selects source project (add projectPath from uie.project.list for duplicate UUIDs), permanent library is global. Includes Roblox image ID. Eggy requires ui.assets.bind(nodeId,assetId,{key=key,field=optionalField}) and GetAttribute. Roblox uses ui.assets.apply(nodeId,assetId).',
  'Get an image asset with preview and Roblox ID; optional projectId selects source project (add projectPath from uie.project.list for duplicate UUIDs), permanent library is global.',
  'Save image asset metadata and its single Roblox ID. Omitted fields stay unchanged. Asset catalog changes are saved immediately and are not document undo operations.',
  'List current and recent projects by UUID without opening or switching projects; reports unavailable paths and duplicate UUIDs.',
  'Use editor sessionId and revision. Reset leaves preview running. Validate preview in one sequential call: 1–32 run/reset/stop/click/hover/scroll/drag/assert steps, stable node IDs, optional click dispatched/reason expectations and property/disabled/hovered/pressed assertions. compact=true reduces successful results and repeated metadata; failures/logs remain. Stops on first failure and returns per-step results plus runtime diagnostics; no rollback or automatic stop. Save/reopen and visual screenshots remain separate.',
  'Hover a runtime node by ID, or leave with id=null. No screen coordinates.',
  'Scroll a ScrollingFrame, Mini UIList or enabled EUIListView by ID. Supply exactly one of to or delta in canvas pixels; to preserves unspecified axes. Returns clamped position and range.',
  'Roblox: drag id to targetId (local from/to 0–1, default centers), to alone on id, or canvasTo {x,y} in 1280×720 pixels. Full drag uses steps 1–32 (default 8). For screenshots between calls use phase down (optional from), move (endpoint, optional holdMs), up (optional endpoint) or cancel with same source id. No click. Mini accepts the same endpoints and phases, hit-tests the actual item, scrolls its UIList after the drag threshold and treats a short tap as a click. EUI requires local from/to, uses preview touch hit testing and reports actual list position and range. EUI supports down (requires from), move (requires to), up and cancel on the same id. No targetId or canvasTo.',
  'For Roblox and Mini only. Import a local PNG/JPEG/WebP/GIF (up to 8 MiB) by absolute filePath into the current project or permanent image library. Saves immediately, without uploading or assigning a Roblox ID; not a document undo operation. Read fresh state after importing, then use ui.assets.apply(nodeId,assetId) in code.execute.',
  'Export in edit mode. Roblox and Mini take no arguments and export the current snapshot including unsaved changes. Roblox requires configured image IDs and one Toolkit target. awaiting_studio still requires Studio confirmation and save. Eggy defaults to operation=plan (no writes): omit documentIds for the current design or supply saved project UI UUIDs for a batch. A unique same-name canvas is selected automatically. For multiple matches in task.candidates, ask the user and repeat plan with canvasIds mapping document UUIDs to selected canvas IDs. Warn that replaceExisting changes canvas and node IDs. Review task.plan.adoptions and task.plan.repairs before apply. Repairs are included in planned uploads. Check target.mapId, task.taskId, warnings and blocked pages. Only with user authorization use operation=apply with taskId and mapId to upload baked skins and write UI and scripts. Use progress with the same IDs after submission or timeout. Use resume only for the original interrupted task, never resubmit blindly. For waitingSave, after the user confirms SE save and reopen, use verify-save with the same IDs to check the binding and all pending pages. This may retire previously authorized images. Does not publish.',
  'Launch UIEditor if needed and open an existing UIEditorWorkspace by absolute path. minimized defaults to true; false shows the window normally. Reuses the same workspace without reloading. Unsafe switches require human intervention to save and close the existing editor. Never discards changes or force-kills. Returns ready state including workspacePath.',
  'Permanently delete a saved UI and its two companion Luau scripts by UUID target in the current project or permanent library. Template deletion requires user request or agreement. Requires session/revision and stopped preview. Deleting the open UI clears the canvas; unsaved changes require discardChanges=true. No dialog or document undo.',
  'Read-only Eggy or Mini skin PNG preview. Supply skinId, optional imageId and optional pixel width and height. Defaults to every image at design size.',
  'List reusable controls in the current project before authoring. Always reuse an existing close button unless the user explicitly requests a new one.',
  'Save a node subtree by id as a named project style. Save referenced skin drafts first. Does not overwrite.',
  'Insert an editable copy of a named project style into parentId. Returns the new node id. Undoable.',
  'Run restricted Lua 5.4 against persistent read-only background UI instances across projects. Read skills/ui-cross-platform-migration/SKILL.md first. view:screenshot(label, format) accepts auto (default, smaller of JPEG and PNG), jpeg, jpg or png.',
  'For duplicate UUIDs also pass sourceProjectPath from uie.project.list. Copy a registered Roblox project or shared image by sourceProjectId and sourceAssetId into the current Eggy project. Reuses identical bytes. Saves immediately without uploading. Refresh session, then use ui.assets.bind(nodeId,assetId,{key=key,field=optionalField}) and read via GetAttribute in View.',
  'List Eggy or Mini project skins including current drafts. Separate from saved styles.',
];
export const definitions = [...toolNames.map((name, index) => ({ name, description: descriptions[index] + ' First use of this MCP or work in UIEditorWorkspace: call uie.docs.read({files:["AGENTS.PROJECT.md"]}), then task skills; reuse the same revision.', inputSchema: { type: 'object', properties: Object.fromEntries(fields[name].map(key => [key, name === 'uie.runtime.hover' && key === 'id' ? { type: ['string', 'null'] } : name === 'uie.runtime.drag' && key === 'steps' ? { type: 'integer', minimum: 1, maximum: 32 } : name === 'uie.document.list' && key === 'library' ? { enum: ['project', 'templates', 'permanent'] } : properties[key as keyof typeof properties]])), additionalProperties: false, required: name === 'uie.play.execute' ? ['source'] : fields[name].filter(key => (name === 'uie.assets.copy' && key !== 'sourceProjectPath') || name.startsWith('uie.styles.') || ['sessionId', 'revision', 'skinId'].includes(key) || (name === 'uie.assets.import' && ['library', 'filePath'].includes(key)) || (name === 'uie.runtime.batch' && key === 'steps') || (name === 'uie.code.execute' && ['language', 'source'].includes(key)) || (['uie.runtime.click', 'uie.runtime.hover', 'uie.runtime.scroll', 'uie.runtime.drag', 'uie.assets.get', 'uie.assets.configure'].includes(name) && key === 'id') || (name === 'uie.runtime.control' && key === 'action') || (name === 'uie.document.new' && key === 'name') || (name === 'uie.project.open' && key === 'path') || (name === 'uie.document.delete' && key === 'target')) } })), ...documentationDefinitions];

export function validateTool(name: string, args: unknown) {
  if (name === 'uie.execute') {
    const source = (args as { source?: unknown } | null)?.source;
    if (typeof source !== 'string' || !source.trim() || source.length > 65536 || Object.keys(args as object).length !== 1)
      throw Error('uie.execute 只接受 source，长度为 1–65536 字符。');
    return;
  }
  if (name === 'uie.docs.read' || name === 'uie.docs.search') { validateDocumentationArgs(name, args); return; }
  const tool = definitions.find(tool => tool.name === name);
  if (!tool) throw new Error('Unknown tool');
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('工具参数必须是对象。');
  const values = args as Record<string, unknown>;
  if (name === 'uie.document.export') {
    if (values.operation === undefined || values.operation === 'plan') {
      if (values.mapId !== undefined || values.taskId !== undefined) throw Error('预检不接受指定任务或地图。');
      if (values.documentIds !== undefined) validateDocumentIds(values.documentIds);
      if (values.canvasIds !== undefined) {
        const ids = values.canvasIds;
        if (!ids || typeof ids !== 'object' || Array.isArray(ids)) throw Error('画布选择无效。');
        validateDocumentIds(Object.keys(ids));
        for (const id of Object.values(ids))
          if (typeof id !== 'string' || !/^[\w-]{1,128}$/.test(id)) throw Error('画布 ID 无效。');
      }
    } else {
      if (values.canvasIds !== undefined) throw Error('只有预检可选择画布。');
      if (values.documentIds !== undefined) throw Error('只有预检可指定界面列表。');
      validateUUID(values.taskId);
      if (typeof values.mapId !== 'string' || !values.mapId.trim()) throw Error('请提供预检返回的 mapId。');
    }
  }
  if (values.projectPath !== undefined && values.projectId === undefined) throw Error('projectPath 须与 projectId 一起使用。');
  if (name === 'uie.document.open') {
    if (typeof values.relativePath === 'string' && /^interfaces[\\/]/i.test(values.relativePath)) throw Error('relativePath 从 interfaces/ 内开始，请去掉 interfaces/ 前缀。');
    if ((values.target === undefined) === (values.relativePath === undefined)) throw new Error('必须提供 relativePath 或 target，且不能同时提供。');
    if (values.target !== undefined) {
      validateTarget(values.target);
      const target = values.target as { library?: string };
      if (target.library === 'permanent') throw new Error('只允许打开当前工程的项目 UI 或模板。');
      if (target.library === 'templates' && values.mode === undefined) throw new Error('打开模板必须明确 mode=edit 或 copy。');
    }
  }
  if (name === 'uie.runtime.batch') validateRuntimeBatchSteps(values.steps);
  if (['uie.runtime.hover', 'uie.runtime.scroll', 'uie.runtime.drag'].includes(name)) validateMouseAction({ ...values, action: name.split('.').at(-1) });
  if (['uie.assets.get', 'uie.assets.configure'].includes(name) && typeof values.id !== 'string') throw new Error('缺少参数 id');
  if (name === 'uie.scripts.set' && values.source === undefined && values.integration === undefined) throw new Error('必须提供 source（交互代码）或 integration（接入代码）。');
  if (values.target !== undefined && values.view === 'runtime') throw new Error('保存文件不支持运行副本。');
  if (values.library === 'permanent' && values.projectId !== undefined) throw new Error('永久库不接受 projectId。');
  for (const key of tool.inputSchema.required) if (values[key] === undefined) throw new Error(`缺少参数 ${key}`);
  for (const [key, value] of Object.entries(values)) {
    const definition = tool.inputSchema.properties[key] as { type?: string; enum?: unknown[]; minimum?: number; maximum?: number } | undefined;
    if (!definition) throw new Error(`不支持的参数 ${key}`);
    if (value === undefined) continue;
    if (key === 'target') { validateTarget(value); continue; }
    if (key === 'documentIds') continue;
    if (key === 'steps' || ['to', 'from', 'delta'].includes(key) || (name === 'uie.runtime.hover' && key === 'id')) continue;
    if (key === 'projectId' || key === 'sourceProjectId') validateUUID(value);
    if (key === 'sourceAssetId' && (typeof value !== 'string' || !value.trim() || value.length > 160)) throw Error('源图片资产 ID 无效。');
    if (definition.enum && !definition.enum.includes(value)) throw new Error(`参数 ${key} 无效。`);
    if (definition.type === 'integer') {
      if (typeof value !== 'number' || !Number.isSafeInteger(value) || (definition.minimum !== undefined && value < definition.minimum) || (definition.maximum !== undefined && value > definition.maximum)) throw new Error(`整数参数 ${key} 无效。`);
    } else if (definition.type && typeof value !== definition.type) throw new Error(`参数 ${key} 类型无效。`);
  }
}

export function validateDocumentIds(value: unknown): asserts value is string[] {
  if (!Array.isArray(value) || !value.length || value.length > 500) throw Error('请指定 1 至 500 个项目界面 UUID。');
  for (const id of value) validateUUID(id);
  if (new Set(value.map(id => id.toLowerCase())).size !== value.length) throw Error('界面 UUID 重复。');
}
export function validateUUID(value: unknown) {
  if (typeof value !== 'string' || !new RegExp(uuid.pattern).test(value)) throw new Error('UUID 无效。');
}
export function validateTarget(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('target 必须是对象。');
  const data = value as Record<string, unknown>;
  if (Object.keys(data).some(key => !['projectId', 'library', 'documentId'].includes(key))) throw new Error('target 包含不支持的参数。');
  validateUUID(data.documentId);
  if (data.projectId !== undefined) validateUUID(data.projectId);
  if (data.library !== undefined && !['project', 'templates', 'permanent'].includes(String(data.library))) throw new Error('UI 资产库无效。');
  if (data.library === 'permanent' && data.projectId !== undefined) throw new Error('永久库不接受 projectId。');
}
