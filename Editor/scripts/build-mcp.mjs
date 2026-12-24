import { build } from 'esbuild';
import { rm } from 'node:fs/promises';
// Retire stale copies left by older builds before packaging mcp-dist.
for (const folder of ['ai-docs', 'workspace-docs']) {
  await rm('mcp-dist/' + folder, { recursive: true, force: true });
}
await build({
  entryPoints: ['mcp/server.ts'], bundle: true, platform: 'node', target: 'node22', format: 'esm', outfile: 'mcp-dist/server.mjs',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
});
