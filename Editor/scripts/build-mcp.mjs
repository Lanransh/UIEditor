import { build } from 'esbuild';
import { readFile, rm, writeFile } from 'node:fs/promises';
import { tsImport } from 'tsx/esm/api';

// Use the exported runtime strings, including Mini's TypeScript dependencies.
for (const [platform, module, key] of [
  ['eggy', 'eggyView', 'eggyBase'], ['mini', 'miniView', 'miniBase'], ['roblox', 'uiCompClass', 'uiEditorCompSource'],
]) {
  const source = (await tsImport('../src/shared/' + module + '.ts', import.meta.url))[key];
  const file = new URL('../../ai-docs/skills/ui-scripting/references/' + platform + '/base.md', import.meta.url);
  const content = [
    '# ' + platform + ' · CUIView 基类源码', '',
    '由 Editor/src/shared/' + module + '.ts 构建生成。框架已提供，勿手改、粘贴进页面或交给 uie.execute。另见[平台函数与组件](api.md)。', '',
    '```lua', source.trimEnd(), '```', '',
  ].join('\n').replaceAll('\r\n', '\n');
  const previous = await readFile(file, 'utf8').catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (previous?.replaceAll('\r\n', '\n') !== content) await writeFile(file, content);
}

// Retire stale copies left by older builds before packaging mcp-dist.
for (const folder of ['ai-docs', 'workspace-docs']) {
  await rm('mcp-dist/' + folder, { recursive: true, force: true });
}
await build({
  entryPoints: ['mcp/server.ts'], bundle: true, platform: 'node', target: 'node22', format: 'esm', outfile: 'mcp-dist/server.mjs',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
