import { skinSaveHistory } from './skinSaveHistory';
import { canvasPointer, type Press } from './PlayPreview';
import type { MouseAction } from '../shared/runtime-mouse';
import { documentLocation } from '../shared/documents';
import { useEffect, useRef } from 'react';
import type { DocumentEditor } from './useDocumentEditor';
import { getNode, nodeTree, findNodes, integer, type AutomationRequest } from '../shared/automation';
import { findNode, allNodes, type UIDocument } from '../shared/uiDocument';
import { getCapabilities } from './automationCapabilities';
import { eggyAuthoringIssues } from './eggyAuthoring';
import { miniDiagnostics } from './miniDiagnostics';
import { createEggyExport } from './eggyAutomation';
import { cloneNode, documentCommand, insertNode } from './commands';
import { listStyles, saveStyle } from './styleLibrary';
import { resolveImageAssets } from '../shared/imageAssets';
import { executeRuntimeBatch } from '../shared/runtime-batch';
import { findUnconfiguredRobloxImages } from '../shared/robloxImport';

import { eggyCanvases } from './eggyAdapt';
import { eggyLayoutDiagnostics } from './eggyDiagnostics';
interface Files { reset(document: UIDocument, path: string | null): void; clear(): void; saved(): string; markSaved(document: UIDocument, path: string): void; path(): string | null; busy(value: boolean): void }
export function useAutomation(editor: DocumentEditor, files: Files) {
  const sessionId = useRef(crypto.randomUUID());
  const current = useRef({ editor, files }); current.current = { editor, files };
  const lastError = useRef<string | null>(null);
  const documentId = useRef(editor.document.id);
  const assetsSignature = useRef('');
  const ai = useRef<{current?:string;last?:string}>({});
  const readSession = useRef('');
  useEffect(() => {
    if (!window.automation) return;
    let alive = true;
    const exportEggy = createEggyExport();
    const pointer: {current: Press|null} = {current:null};
    const handle = async (request: AutomationRequest & { requestId?: string }): Promise<any> => {
      const { editor: e, files: f } = current.current;
      const a = request.arguments, h = e.history.inspect();
      const signature = JSON.stringify(e.inspectImages());
      if (assetsSignature.current !== signature) { assetsSignature.current = signature; sessionId.current = crypto.randomUUID(); }
      if (documentId.current !== h.state.id) { documentId.current = h.state.id; sessionId.current = crypto.randomUUID(); }
      const stamp = () => ({ sessionId: sessionId.current, revision: e.history.inspect().revision });
      const guard = request.name === 'uie.document.export' ? { sessionId: sessionId.current, revision: h.revision } : a;
      const verify = (revision = guard.revision) => {
        if (!alive || guard.sessionId !== sessionId.current) throw Error('[EDITOR_SESSION_MISMATCH] 请用 uie.editor.get_state 的 sessionId，不要用 runtimeSessionId。');
        if (revision !== e.history.inspect().revision) throw Error('[REVISION_MISMATCH] 当前 revision 为 ' + e.history.inspect().revision + '，请重新读取状态。');
        if (signature !== JSON.stringify(current.current.editor.inspectImages())) throw Error('[ASSET_CONFIG_CHANGED] 图片配置已变化，请重新读取状态。');
      };
      const writable = () => { verify(); if (e.runtime.inspect().sessionId || e.runtime.active || e.busy) throw new Error('当前正在运行或处理操作，请停止后编辑。'); };
      const resolved = () => resolveImageAssets(e.history.inspect().state, e.inspectImages());
      const dirty = () => e.hasDocument && JSON.stringify(resolved()) !== f.saved();
      const location = () => documentLocation(e.projectPath, f.path());
      const state = () => ({ ...stamp(), projectId: e.projectId, projectName: e.projectName, documentId: e.hasDocument ? e.history.inspect().state.id : null, projectType: e.strategy.mode, state: e.runtime.inspect().sessionId ? 'runtime' : 'edit', dirty: dirty(), relativePath: location()?.relativePath ?? null, library: location()?.library ?? null, mode: f.path() ? 'edit' : 'unsaved' });
      const readDocument = () => {
        if (a.view !== undefined && a.view !== 'design' && a.view !== 'runtime') throw new Error('view 必须是 design 或 runtime。');
        const runtime = e.runtime.inspect();
        if (a.view === 'runtime') { if (!runtime.sessionId || !runtime.frame) throw new Error('没有运行副本。'); return { document: runtime.frame.document, runtimeSessionId: runtime.sessionId, frameSequence: runtime.sequence }; }
        return { document: resolved() };
      };
      try {
        if (request.name === 'uie.project.open') {
          if (e.busy || dirty() || e.assetConfigurationDirty || e.runtime.active) throw new Error(`当前工作区：${e.projectPath}。无法安全关闭当前工程会话，需要人工介入：请保存并关闭当前 UI 编辑器后重试。`);
          f.busy(true);
          try { return await window.automation.invoke('project:open', { path: a.path, requestId: request.requestId }); }
          finally { f.busy(false); }
        }
        if (request.name === 'uie.skins.list') {
          if (e.strategy.mode === 'roblox') throw Error('当前工程不支持皮肤。');
          const result = await window.imageAssets.skins(h.state.skinDrafts);
          if (!result.ok) throw Error(result.error);
          const query = String(a.query ?? '').toLowerCase();
          const items = result.value.entries.filter(({ skin, removed }) => !removed && skin.name.toLowerCase().includes(query));
          const offset = integer(a.offset, 0, 0, 10000), limit = integer(a.limit, 50, 1, 200);
          return { ...stamp(), total: items.length, nextOffset: offset + limit < items.length ? offset + limit : null, errors: result.value.errors,
            skins: items.slice(offset, offset + limit).map(({ skin: { id, name, size, images } }) => ({ id, name, size, images: images.map(({ id, name }) => ({ id, name })) })) };
        }
        if (request.name === 'uie.styles.list') {
          const items = await listStyles(e.projectId);
          return { ...stamp(), styles: items.map(({ name, node }) => ({ name, nodeName: node.name, className: node.className })) };
        }
        if (request.name === 'uie.document.export' && e.strategy.mode === 'eggy') {
          writable(); f.busy(true);
          try { return { ...await exportEggy(e, a, sessionId.current, verify), ...stamp() }; }
          finally { f.busy(false); }
        }
        if (request.name === 'script.status') {
          const operation=String(a.operation);
          if (operation==='完成'||operation==='失败') ai.current={last:ai.current.current};
          else if(operation!=='state') ai.current={...ai.current,current:operation};
          window.dispatchEvent(new CustomEvent('uie:script-status',{detail:a}));
          return true;
        }
        if (request.name === 'script.pointer') {
          verify();
          const board=e.runtime.artboard.current;
          if(!board || !e.runtime.active || e.strategy.mode==='mini') throw Error('需要支持坐标的运行画布。');
          const input=(phase:'down'|'move'|'up'|'hover',point:{x:number;y:number})=>{
            verify();
            if(!Number.isFinite(point?.x)||!Number.isFinite(point?.y)||point.x<0||point.y<0||point.x>=board.offsetWidth||point.y>=board.offsetHeight)
              throw Error('坐标超出画布。');
            return canvasPointer(board,e.runtime,e.strategy.mode==='eggy',pointer,()=>{},phase,point);
          };
          const v=a.value as any;
          try {
            if(a.action==='click') {await input('down',v);return await input('up',v);}
            if(a.action==='hover') return await input('hover',v);
            if(a.action==='drag') {
              const center=(target:string|{x:number;y:number})=>{
                if(typeof target!=='string') return target;
                const box=board.querySelector<HTMLElement>('[data-node-id="'+CSS.escape(target)+'"]')?.getBoundingClientRect();
                if(!box) throw Error('拖动目标不可见。');
                const bounds=board.getBoundingClientRect();
                return {x:(box.x+box.width/2-bounds.x)*board.offsetWidth/bounds.width,
                  y:(box.y+box.height/2-bounds.y)*board.offsetHeight/bounds.height};
              };
              const from=center(v.from),to=center(v.to);
              const {steps=12,duration=0.25,holdMs=0}=v;
              if(!Number.isInteger(steps)||steps<1||steps>32||![duration,holdMs].every(n=>Number.isFinite(n)&&n>=0)||duration*1000+holdMs>9000) throw Error('拖动参数无效。');
              await input('down',from);
              if(holdMs) await new Promise(r=>setTimeout(r,holdMs));
              for(let i=1;i<=steps;i++) {
                await new Promise(r=>setTimeout(r,duration*1000/steps));
                await input('move',{x:from.x+(to.x-from.x)*i/steps,y:from.y+(to.y-from.y)*i/steps});
              }
              return await input('up',to);
            }
            if(a.action==='down'||a.action==='move'||a.action==='up') return await input(a.action,v??pointer.current?.point);
          } catch(error) {
            pointer.current=null;
            await e.runtime.cancelMouse();
            throw Error(a.action + ' · ' + (error instanceof Error ? error.message : String(error)));
          }
        }
        if (request.name === 'script.snapshot') {
          const view = a.design ? h.state : e.runtime.inspect().frame?.document ?? h.state;
          const activeTab = document.querySelector('.workspace-tabs [aria-pressed=true]')?.textContent;
          return { ...state(), document: e.hasDocument ? view : null, selectedId: e.selected.id, busy: e.busy,
            activeTab, ai:ai.current, writable:readSession.current!==sessionId.current };
        }
        if (request.name === 'script.style') return (await listStyles(e.projectId)).find(s => s.name === a.name)?.node;
        if (request.name === 'script.rename') {
          writable();
          if (dirty() && (a.target as any).documentId===h.state.id) throw Error('当前界面未保存。');
          f.busy(true);
          try {
            const result=await window.automation.invoke('file:rename',a);
            if(result.current) { f.reset(result.document,result.path); sessionId.current=crypto.randomUUID(); }
            return {...result.target,name:result.document.name};
          } finally { f.busy(false); }
        }
        if (request.name === 'script.history') {
          writable();
          if (a.action === 'close') {
            if (dirty() && a.discardChanges !== true) throw Error('请先保存界面。');
            await window.automation.invoke('file:new'); verify(); f.clear(); sessionId.current = crypto.randomUUID();
          } else if (a.action === 'undo') e.history.undo();
          else if (a.action === 'redo') e.history.redo();
          return stamp();
        }
        if (request.name === 'script.commit') {
          writable();
          if (!e.hasDocument || (a.document as UIDocument).id !== h.state.id) throw Error('当前文档已切换。');
          const next = e.strategy.validate(a.document);
          if (!a.dryRun) e.history.execute(documentCommand(String(a.label ?? 'AI 编辑'), () => next, e.strategy));
          return stamp();
        }
        if (!e.hasDocument && !['uie.editor.get_state', 'uie.editor.get_capabilities', 'uie.document.list', 'uie.document.delete', 'uie.document.new', 'uie.document.open', 'uie.assets.search', 'uie.assets.get', 'uie.assets.configure', 'uie.assets.import', 'uie.assets.copy', 'uie.debug.get_diagnostics'].includes(request.name)) throw new Error('请先新建或打开界面。');
        if (e.strategy.mode === 'eggy' && ['uie.assets.configure', 'uie.assets.import'].includes(request.name)) {
          throw new Error('蛋仔工程不支持 Roblox 图片资产工具。');
        }
        switch (request.name) {
          case 'uie.skins.preview': {
            if (e.strategy.mode === 'roblox') throw Error('当前工程不支持皮肤。');
            return await window.automation.invoke('skins:preview', { ...a, drafts: h.state.skinDrafts });
          }
          case 'uie.runtime.batch':
            lastError.current = null;
            return { ...await executeRuntimeBatch(a, handle, () => current.current.editor.runtime.inspect().frame, verify, () => current.current.editor.runtime.inspect().interaction), ...state() };
          case 'uie.editor.get_state': return { ...state(), ...(a.detail === 'full' ? { document: e.hasDocument ? resolved() : null } : { nodeCount: e.hasDocument ? allNodes(h.state.root).length : 0 }) };
          case 'uie.assets.search': case 'uie.assets.get': {
            const assets = await e.refreshImages();
            if (request.name === 'uie.assets.get') {
              const asset = assets.find(asset => asset.id === a.id && (a.library === undefined || asset.library === a.library)); if (!asset) throw new Error('图片资产不存在。');
              return { ...stamp(), asset: { ...asset, permission: 'unverified' } };
            }
            const query = String(a.query ?? '').toLowerCase();
            const matches = assets.filter(asset => (a.library === undefined || asset.library === a.library) && `${asset.name} ${asset.tags}`.toLowerCase().includes(query));
            const offset = integer(a.offset, 0, 0, 10000), limit = integer(a.limit, 50, 1, 200);
            return { ...stamp(), assets: matches.slice(offset, offset + limit).map(({ previewImage, ...asset }) => ({ ...asset,path:[asset.folder,previewImage.name].filter(Boolean).join('/') })), total: matches.length, nextOffset: offset + limit < matches.length ? offset + limit : null };
          }
          case 'uie.assets.copy': case 'uie.assets.import': {
            if (e.assetConfigurationDirty && request.name === 'uie.assets.copy') throw Error('请先保存或放弃图片资产属性修改。');
            writable(); f.busy(true);
            try {
              const copying = request.name === 'uie.assets.copy';
              const asset = copying
                ? await window.automation.invoke('assets:copy', { sourceProjectId: a.sourceProjectId, sourceProjectPath: a.sourceProjectPath, sourceAssetId: a.sourceAssetId })
                : await window.automation.invoke('assets:import', { library: a.library, filePath: a.filePath });
              const assets = await e.refreshImages();
              assetsSignature.current = JSON.stringify(assets); sessionId.current = crypto.randomUUID();
              if (copying) return { ...stamp(), saved: true, ...asset };
              const { previewImage: _, ...summary } = asset;
              return { ...stamp(), saved: true, asset: summary };
            } finally { f.busy(false); }
          }
          case 'uie.assets.configure': {
            writable(); f.busy(true);
            try {
              const assets = await window.imageAssets.list(); if (!assets.ok) throw new Error(assets.error);
              const asset = assets.value.find(asset => asset.id === a.id); if (!asset) throw new Error('图片资产不存在。');
              verify();
              const result = await window.imageAssets.update({ id: asset.id, name: a.name === undefined ? asset.name : String(a.name), tags: a.tags === undefined ? asset.tags : String(a.tags), robloxId: a.robloxId === undefined ? asset.robloxId : String(a.robloxId) });
              if (!result.ok) throw new Error(result.error);
              await e.refreshImages();
              return { ...stamp(), saved: true, asset: result.value.find(asset => asset.id === a.id) };
            } finally { f.busy(false); }
          }
          case 'uie.editor.get_capabilities': return { ...stamp(), ...getCapabilities(e.strategy, a) };
          case 'uie.nodes.get': { const view = readDocument(); return { ...stamp(), ...('runtimeSessionId' in view ? { runtimeSessionId: view.runtimeSessionId, frameSequence: view.frameSequence, interaction: e.runtime.inspect().interaction } : {}), ...(a.format === 'tree' ? nodeTree(view.document, a) : { node: getNode(view.document, a) }) }; }
          case 'uie.nodes.find': { const view = readDocument(); return { ...stamp(), ...('runtimeSessionId' in view ? { runtimeSessionId: view.runtimeSessionId, frameSequence: view.frameSequence, interaction: e.runtime.inspect().interaction } : {}), ...findNodes(view.document, a) }; }
          case 'uie.code.execute': {
            writable(); if (a.dryRun !== undefined && typeof a.dryRun !== 'boolean') throw new Error('dryRun 必须是布尔值。');
            if (a.label !== undefined && (typeof a.label !== 'string' || a.label.length > 80)) throw new Error('label 最多 80 个字符。');
            f.busy(true);
            try {
              const result = await window.automation.invoke('code', { document: h.state, language: a.language, source: a.source }); verify();
              if (result.error) { lastError.current = result.error; return { ...stamp(), success: false, ...result }; }
              const before = JSON.stringify(h.state), after = JSON.stringify(result.document);
              if (!a.dryRun) e.history.execute(documentCommand(String(a.label ?? 'AI 执行代码'), () => result.document, e.strategy));
              return { ...stamp(), success: true, changed: before !== after, wouldChange: before !== after, applied: !a.dryRun && before !== after, dryRun: !!a.dryRun, logs: result.logs, operationCount: result.operationCount, nodeCount: allNodes(result.document.root).length };
            } finally { f.busy(false); }
          }
          case 'uie.scripts.get': return { ...stamp(), scripts: a.kind === undefined ? h.state.scripts : { [String(a.kind)]: h.state.scripts[a.kind as 'source' | 'integration'] } };
          case 'uie.scripts.set': {
            writable();
            if (a.source === undefined && a.integration === undefined) throw new Error('必须提供交互代码或接入代码。');
            if (a.label !== undefined && (typeof a.label !== 'string' || a.label.length > 80)) throw new Error('label 最多 80 个字符。');
            const scripts = { ...h.state.scripts, ...(a.source !== undefined ? { source: a.source as string } : {}), ...(a.integration !== undefined ? { integration: a.integration as string } : {}) };
            const beforeRevision = h.revision;
            e.history.execute(documentCommand(String(a.label ?? 'AI 修改脚本'), value => ({ ...value, scripts }), e.strategy));
            return { ...state(), changed: e.history.inspect().revision !== beforeRevision };
          }
          case 'uie.styles.save':
          case 'uie.styles.insert': {
            writable();
            f.busy(true);
            try {
              const name = String(a.name).trim();
              if (request.name === 'uie.styles.save') {
                const node = findNode(h.state.root, String(a.id));
                if (!node || node === h.state.root) throw Error('请选择已有的非根控件。');
                await saveStyle(e.projectId, h.state, name, node);
                return { ...stamp(), name };
              }
              const style = (await listStyles(e.projectId)).find(item => item.name === name);
              verify();
              if (!style) throw Error('当前工程没有该样式。');
              const copy = cloneNode(style.node);
              e.history.execute(documentCommand('插入项目样式', doc => insertNode(doc, String(a.parentId), copy, e.strategy), e.strategy));
              return { ...stamp(), id: copy.id };
            } finally { f.busy(false); }
          }
          case 'uie.document.list': return { ...stamp(), ...await window.automation.invoke('file:list', a) };
          case 'uie.document.delete': {
            writable();
            if (e.assetConfigurationDirty) throw new Error('请先保存或放弃图片资产属性修改。');
            f.busy(true);
            try {
              const result = await window.automation.invoke('file:delete', a);
              if (result.current) { f.clear(); documentId.current = e.history.inspect().state.id; }
              sessionId.current = crypto.randomUUID();
              return { ...stamp(), ...result };
            } finally { f.busy(false); }
          }
          case 'uie.document.new': case 'uie.document.open': {
            writable(); if (dirty() && a.discardChanges !== true) throw new Error('当前界面未保存，请先保存或明确 discardChanges。');
            f.busy(true);
            try {
              const result = request.name.endsWith('new') ? { document: e.strategy.createDocument(String(a.name ?? '')), path: null } : await window.automation.invoke('file:open', a);
              verify(); if (request.name.endsWith('new')) await window.automation.invoke('file:new');
              const next = a.scriptCopy ? {...result.document,name:a.copyName??result.document.name,id:crypto.randomUUID()} : result.document;
              f.reset(next, result.path); documentId.current = next.id; sessionId.current = crypto.randomUUID();
              readSession.current = a.scriptRead ? sessionId.current : '';
              return state();
            } finally { f.busy(false); }
          }
          case 'uie.document.save': {
            writable(); f.busy(true);
            try {
              const document = await e.refreshSavedDocument(), revision = e.history.inspect().revision;
              const committed = await skinSaveHistory(document, e.history);
              verify(revision);
              const copy = request.name === 'uie.document.save' && a.scriptCopy === true;
              const result = await window.automation.invoke('file:save', { document: copy ? { ...document, id: crypto.randomUUID(), name: String(a.copyName) } : document, relativePath: a.relativePath, copy }); verify(revision);
              if (copy) { f.reset(result.document, result.path); documentId.current = result.document.id; sessionId.current = crypto.randomUUID(); return state(); }
              committed?.(result.document);
              f.markSaved(result.document, result.path); return state();
            } finally { f.busy(false); }
          }
          case 'uie.document.export': {
            if (Object.keys(a).length) throw Error('当前平台导出不接受参数。');
            writable(); f.busy(true);
            try {
              const snapshot = structuredClone(resolved());
              if (e.strategy.mode === 'mini') return { ...stamp(), ...await e.writeMiniExport(await e.refreshSavedDocument()) };
              const missing = findUnconfiguredRobloxImages(snapshot, e.inspectImages());
              if (missing.length) throw new Error(`请先上传所有未配置 Roblox ID 的图片：${missing.flatMap(image => image.nodePaths).join('、')}`);
              const targets = await window.toolkit.discover();
              if (!targets.ok) throw new Error(targets.error);
              verify();
              if (!targets.value.length) throw new Error('请在 Toolkit 打开目标游戏工程，并在项目设置填写 PlaceId。');
              if (targets.value.length !== 1) throw new Error('Toolkit 连接了多个游戏工程，请在 Toolkit 仅保留本次导入的工程连接。');
              const target = targets.value[0];
              const result = await window.toolkit.submit(target.id, snapshot);
              if (!result.ok) throw new Error(result.error);
              return { ...stamp(), target, task: result.value };
            } finally { f.busy(false); }
          }
          case 'uie.runtime.control': {
            pointer.current=null;
            verify(); let result;
            if (e.strategy.mode === 'eggy' && ['readTests','saveTests','runTest'].includes(String(a.action))) {
              if (a.action === 'saveTests') writable();
              const result = await window.automation.invoke('file:eggy-tests',{...a,documentId:e.document.id});
              verify();
              return {...stamp(),result};
            }
            if (a.action === 'stop') { result = await e.runtime.stop(); }
            else if (a.action === 'run') {
              if (e.runtime.inspect().sessionId) throw Error('[RUNTIME_ALREADY_RUNNING] 预览已运行，reset 后可直接操作，无需再次 run。');
              writable(); result = await e.startRuntime();
            }
            else if (a.action === 'reset') { if (!e.runtime.inspect().sessionId) throw new Error('没有运行会话。'); result = await e.runtime.reset(); }
            else if (e.strategy.mode === 'eggy' && e.runtime.inspect().sessionId && a.action === 'viewport') {
              const size = eggyCanvases.find(c => c.width === a.width && c.height === a.height);
              if (!size) throw Error('不支持的蛋仔预览尺寸');
              result = await e.changeResolution(size);
            } else if (e.strategy.mode === 'eggy' && a.action === 'scene' && typeof a.scene === 'string') {
              result = await e.runtime.configureEggy({type:'scene', name:a.scene});
            } else throw new Error('不支持的运行操作。');
            return { ...state(), result, runtimeSessionId: e.runtime.inspect().sessionId, frameSequence: e.runtime.inspect().sequence };
          }
          case 'uie.runtime.hover': case 'uie.runtime.scroll': case 'uie.runtime.drag': {
            verify();
            const result = await e.runtime.mouse({ ...a, action: request.name.split('.').at(-1) } as MouseAction);
            verify();
            const runtime = e.runtime.inspect();
            return { ...stamp(), ...result, result, runtimeSessionId: runtime.sessionId, frameSequence: runtime.sequence, interaction: runtime.interaction };
          }
          case 'uie.runtime.click': {
            verify(); const runtime = e.runtime.inspect(); if (!runtime.sessionId || !runtime.frame) throw new Error('没有运行会话。');
            const id = String(a.id), node = findNode(runtime.frame.document.root, id);
            if (!node || !e.strategy.automation.runtime.clickableNodeTypes.includes(node.className)) throw new Error('目标不是支持的按钮。');
            const visible = (node: import('../shared/uiDocument').UINode, shown: boolean): boolean => { const enabled = shown && (node.className === 'ScreenGui' ? !!node.properties.Enabled : node.properties.Visible !== false); return node.id === id ? enabled : node.children.some(child => visible(child, enabled)); };
            const disabled = !!runtime.frame.animation || runtime.frame.disabled.includes(id) || (e.strategy.mode === 'eggy' && !node.properties.TouchEnabled);
            const reason = !visible(runtime.frame.document.root, true) ? 'hidden' : disabled ? 'disabled' : null;
            const result = reason ? { ok: true, logs: [] } : await e.runtime.activate(id);
            return { ...stamp(), dispatched: !reason && !!result?.ok, reason, result, runtimeSessionId: e.runtime.inspect().sessionId, frameSequence: e.runtime.inspect().sequence };
          }
          case 'uie.debug.get_diagnostics': {
            const runtime = e.runtime.inspect(), cursor = integer(a.cursor, 0, 0, Number.MAX_SAFE_INTEGER);
            const diagnostics = { ...state(), connected: true, interaction: runtime.interaction, lastError: lastError.current, logs: runtime.logs.filter(log => log.cursor > cursor), cursor: runtime.cursor, truncated: cursor < (runtime.logs[0]?.cursor ?? runtime.cursor + 1) - 1 };
            if (e.strategy.mode === 'mini' && e.hasDocument)
              return {...diagnostics,mini:runtime.frame?.mini,layoutIssues:miniDiagnostics(runtime.frame?.document ?? resolved(),e.runtime.artboard.current)};
            if (e.strategy.mode !== 'eggy' || !e.hasDocument) return diagnostics;
            const doc = resolved();
            const library = allNodes(doc.root).some(n => n.skinBinding || n.imageResources?.some(r => r.kind === 'skin')) ? await window.imageAssets.skins(doc.skinDrafts) : undefined;
            const current = e.runtime.inspect();
            if (current.sessionId !== runtime.sessionId || current.sequence !== runtime.sequence) throw Error('诊断期间运行帧已变化，请重新读取。');
            return { ...diagnostics, runtimeSessionId:runtime.sessionId, frameSequence:runtime.sequence,
              layout: eggyLayoutDiagnostics(e.runtime.artboard.current, runtime.frame?.document ?? e.preview),
              authoringIssues: eggyAuthoringIssues(doc, e.inspectImages(), e.projectId,
              library?.ok ? library.value.entries.map(entry => entry.skin) : [], library && !library.ok ? library.error : undefined) };
          }
          case 'uie.debug.screenshot': {
            window.dispatchEvent(new Event('uie:screenshot-start'));
            try {
              await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
              if (!alive) throw new Error('编辑会话已关闭。');
              const canvas = document.querySelector<HTMLElement>('.canvas-viewport'); if (!canvas) throw new Error('画布不可见。');
              const deadline = performance.now() + 10000;
              while (canvas.querySelector('[data-skin-pending]')) {
                if (!alive || !canvas.isConnected) throw Error('画布已关闭。');
                if (performance.now() > deadline) throw Error('皮肤仍在烘焙，请稍后重新截图。');
                await new Promise(requestAnimationFrame);
              }
              const error = canvas.querySelector('[data-skin-error]');
              if (error) throw Error(error.textContent ?? '皮肤预览失败。');
              await Promise.all([document.fonts.ready, ...Array.from(canvas.querySelectorAll('img[src]'), img => (img as HTMLImageElement).decode())]);
              await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
              if (!alive || !canvas.isConnected) throw Error('画布已关闭。');
              const viewport = canvas.getBoundingClientRect();
              const rect = a.artboardOnly ? canvas.querySelector('.ui-artboard')?.getBoundingClientRect() : viewport;
              if (!rect || rect.left < viewport.left-1 || rect.top < viewport.top-1 ||
                  rect.right > viewport.right+1 || rect.bottom > viewport.bottom+1)
                throw Error('对照需要完整画布，请先适应窗口或用后台打开已保存版本。');
              return await window.automation.invoke('screenshot', { preview:a.preview, imageFormat: a.imageFormat, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height }, zoom: Number(canvas.dataset.zoom) });
            } finally { window.dispatchEvent(new Event('uie:screenshot-end')); }
          }
          default: throw new Error('不支持的工具。');
        }
      } catch (error) { lastError.current = String(error); throw error; }
    };
    const unsubscribe = window.automation.onRequest(async request => {
      const result = await handle(request);
      if (request.name !== 'uie.debug.get_diagnostics' && result?.success !== false && result?.result?.ok !== false) lastError.current = null;
      return result;
    });
    return () => { alive = false; unsubscribe(); };
  }, []);
}
