import { readFile, writeFile, mkdir, copyFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { resolve, join } from 'node:path';
import { uiEditorCompSource } from '../src/shared/uiCompClass.ts';
import { eggyBase } from '../src/shared/eggyView.ts';

const root = resolve(import.meta.dirname, '..');
const output = join(root, 'native-bin');
await mkdir(output, { recursive: true });
const bootstrap = await readFile(join(root, 'native', 'bootstrap.luau'), 'utf8');
const marker = '-- UIEDITOR_SHARED_BASE';
if (!bootstrap.includes(marker)) throw new Error('Missing shared UI class injection marker');
await writeFile(join(output, 'bootstrap.luau'), bootstrap.replace(marker, uiEditorCompSource));
await copyFile(join(root, 'native', 'editor.luau'), join(output, 'editor.luau'));

await build({
  entryPoints: [join(root, 'native', 'mini-worker.mjs')], bundle: true, platform: 'node',
  format: 'cjs', outfile: join(output, 'mini-worker.cjs'),
});
await build({
  entryPoints: [join(root, 'native', 'play-worker.mjs')], bundle: true, platform: 'node',
  format: 'cjs', outfile: join(output, 'play-worker.cjs'),
});
const eggy = await readFile(join(root, 'native', 'eggy.lua'), 'utf8');
await writeFile(join(output, 'eggy.lua'), eggy.replace(marker, () => eggyBase));
await copyFile(join(root, 'native', 'mini.lua'), join(output, 'mini.lua'));
await copyFile(join(root, 'node_modules/wasmoon/dist/glue.wasm'), join(output, 'glue.wasm'));
await copyFile(join(root, 'node_modules/wasmoon/LICENSE'), join(output, 'wasmoon-LICENSE.txt'));
