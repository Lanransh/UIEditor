import { createInterface } from 'node:readline';
import { Worker } from 'node:worker_threads';
import { basename, dirname, join } from 'node:path';
import { developmentTypes, platformDirectory } from '../electron/project-types';
import { pathToFileURL } from 'node:url';
import { definitions, validateTool } from '../src/shared/automation-tools';
import { EditorUnavailable, openEditor, requestEditor } from './editor-launch';
import { loadDocumentation } from './documentation';
import { documentationInstructions } from '../src/shared/documentation';

export const scriptTools = [
  { name: 'uie.execute', description: 'Run isolated Lua 5.4 (no pcall, os or require). Use node:find/get/set, not View methods. ui:find("Panel.Box.Icon") and node:find("Box.Icon") return nil on a missing path. Check editor.project.capabilities() for node methods. Use the foreground editor.ui for target edits and previews by default. Use named background UIs for references or explicit background tasks. For each migrated UI, call editor.compare(src,dst) and inspect its same-state PNG before marking it verified. Read AGENTS.PROJECT.md and skills/ui-script-api/SKILL.md via uie.docs.read first. Start with return editor.state().',
    inputSchema: { type: 'object', properties: { source: { type: 'string', minLength: 1, maxLength: 65536 } }, required: ['source'], additionalProperties: false } },
  ...definitions.filter(tool => tool.name.startsWith('uie.docs.')),
];
export { definitions } from '../src/shared/automation-tools';
async function docs(discoveryPath: string) {
  let mode: unknown;
  try { mode = await requestEditor('docs-mode', {}, discoveryPath); }
  catch (error) {
    if (!(error instanceof EditorUnavailable)) throw error;
    mode = null;
  }
  if (mode !== null && mode !== 'roblox' && mode !== 'eggy' && mode !== 'mini') throw new Error('无法确定活动工程平台。');
  const parent = dirname(import.meta.dirname);
  const root = basename(parent) === 'resources' ? join(parent, 'ProjectTypes') : developmentTypes;
  // Re-read the small package so a switch or reconnect cannot reuse a stale snapshot.
  return loadDocumentation(platformDirectory(root, mode ?? 'roblox'), undefined, mode ?? 'roblox', join(root, '..', 'ai-docs'), root);
}
async function executeScript(args: Record<string, unknown>, discoveryPath: string) {
  try { return await requestEditor('uie.execute',args,discoveryPath); }
  catch (error) {
    if (!(error instanceof EditorUnavailable)) throw error;
    // Probe the first yielded operation in the same sandbox. Never launch by text matching.
    const worker=new Worker(join(import.meta.dirname,'..','native-bin','play-worker.cjs'),
      {workerData:{source:args.source,script:true},resourceLimits:{maxOldGenerationSizeMb:128}});
    let first;
    try {
      first=await new Promise<any>((resolve,reject)=>{
        const timer=setTimeout(()=>reject(error),3000);
        worker.once('message',resolve);
        worker.once('error',reject);
        worker.once('exit',()=>{clearTimeout(timer);reject(error);});
      });
    } finally {await worker.terminate();}
    const [op,group,method,path,options]=first.args??[];
    if (first.method!=='script'||op!=='library'||group!=='project'||method!=='open')
      throw Error('请先启动编辑器，或将 editor.project.open(path) 作为首次调用。');
    await openEditor({path,minimized:options?.minimized ?? false},discoveryPath);
    return requestEditor('uie.execute',args,discoveryPath);
  }
}
export async function callTool(name: string, args: Record<string, unknown>, discoveryPath: string): Promise<{
  content: Array<{ type: string; text?: string; mimeType?: string; data?: string }>;
  structuredContent?: unknown;
}> {
  validateTool(name, args);
  const result = { value: name === 'uie.docs.read' ? (await docs(discoveryPath)).read(args) : name === 'uie.docs.search' ? await (await docs(discoveryPath)).search(args)
    : name === 'uie.execute' ? await executeScript(args,discoveryPath)
    : name === 'uie.project.open' ? await openEditor(args, discoveryPath) : await requestEditor(name, args, discoveryPath) };
  if (name === 'uie.play.execute' || name === 'uie.execute') {
    const { images, ...summary } = result.value;
    return { ...(summary.error ? { isError: true } : {}), content: [
      { type: 'text', text: JSON.stringify(summary) },
      ...images.map((data: string, i: number) => ({ type: 'image', mimeType: summary.screenshots[i].mimeType ?? 'image/png', data })),
    ], structuredContent: summary };
  }
  if (name === 'uie.skins.preview') return { content: result.value.previews.flatMap(({ png, ...info }: { png: string }) => [
    { type: 'text', text: JSON.stringify(info) }, { type: 'image', mimeType: 'image/png', data: png },
  ]) };
  if (name === 'uie.debug.screenshot') {
    const { metadata, data, png } = result.value;
    return { content: [{ type: 'image', mimeType: metadata.mimeType ?? 'image/png', data: data ?? png }, { type: 'text', text: JSON.stringify(metadata) }] };
  }
  if (name === 'uie.assets.get' && result.value?.asset?.previewImage) {
    const { previewImage, ...asset } = result.value.asset;
    const match = /^data:(image\/[^;]+);base64,(.+)$/.exec(previewImage.dataUrl);
    if (match) return { content: [{ type: 'image', mimeType: match[1], data: match[2] }, { type: 'text', text: JSON.stringify({ ...result.value, asset: { ...asset, previewImage: { name: previewImage.name } } }) }] };
  }
  return {
    content: [{ type: 'text', text: name === 'uie.docs.read'
      ? result.value.documents.map((document: { file: string }) => `读取了 ${document.file} 文件`).join('\n')
      : JSON.stringify(result.value) }],
    ...(name === 'uie.docs.read' ? { structuredContent: result.value } : {}),
  };
}
export async function serve(discoveryPath: string) {
  const lines = createInterface({ input: process.stdin }); let queue = Promise.resolve();
  const pending = new Set<Promise<void>>();
  let usedPlay = false;
  async function handle(line: string, request: any) {
    try {
      request ??= JSON.parse(line); if (request.id === undefined) return;
      let result: unknown;
      if (request.method === 'initialize') result = { protocolVersion: request.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'ui-editor', version: '0.1.0' }, instructions: documentationInstructions + ' Read skills/ui-script-api/SKILL.md and use uie.execute with return editor.state().' };
      else if (request.method === 'tools/list') result = { tools: scriptTools };
      else if (request.method === 'ping') result = {};
      else if (request.method === 'tools/call') {
        try { result = await callTool(request.params.name, request.params.arguments ?? {}, discoveryPath); }
        catch (error) { result = { isError: true, content: [{ type: 'text', text: String(error) }] }; }
      } else { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, error: { code: -32601, message: 'Method not found' } }) + '\n'); return; }
      process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request.id, result }) + '\n');
    } catch (error) { process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: request?.id ?? null, error: { code: -32700, message: String(error) } }) + '\n'); }
  }
  lines.on('line', line => {
    let request: any;
    try { request = JSON.parse(line); } catch { /* handle reports malformed JSON. */ }
    const name = request?.method === 'tools/call' ? request.params?.name : undefined;
    if (name === 'uie.play.execute') usedPlay = true;
    const independent = name === 'uie.docs.read' || name === 'uie.docs.search';
    const task = independent ? handle(line, request) : queue.then(() => handle(line, request));
    if (!independent) queue = task;
    pending.add(task);
    void task.finally(() => pending.delete(task));
  });
  await new Promise<void>(resolve => lines.once('close', resolve));
  await Promise.all(pending); // EOF closes input, not work already accepted.
  if (usedPlay) await requestEditor('uie.play.execute', { source: 'ui.play.destroyAll()' }, discoveryPath).catch(() => {});
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const index = process.argv.indexOf('--discovery');
  if (index < 0 || !process.argv[index + 1]) throw new Error('--discovery path is required');
  await serve(process.argv[index + 1]);
}
