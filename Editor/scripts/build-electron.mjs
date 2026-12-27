import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import './build-mcp.mjs';

// Embed the same UIEditor-owned class that is sent to Toolkit.
await import('./build-runtime-hosts.mjs');

// The embedded method reference and the MCP skill share one source.
const scriptReference = {};
for (const group of ['project', 'nodes', 'images', 'runtime']) {
  scriptReference[group] = await readFile('../ai-docs/skills/ui-script-api/references/' + group + '.md', 'utf8');
}

await build({
  entryPoints: ['electron/main.ts', 'electron/preload.ts'],
  bundle: true,
  platform: 'node',
  loader: { '.png': 'dataurl' },
  define: { 'import.meta.dirname': '__dirname', UIE_SCRIPT_REFERENCE: JSON.stringify(scriptReference) },
  target: 'node22',
  format: 'cjs',
  external: ['electron'],
  outdir: 'dist-electron',
  outExtension: { '.js': '.cjs' },
});
