import { _electron as electron } from 'playwright';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { callTool } from '../mcp/server';
import { checkEggyExport } from './eggy-mcp-export';

await mkdir('test-results', { recursive: true });
const root = await mkdtemp(resolve('test-results/eggy-delivery-'));
const runtime = join(root, 'runtime');
const env = { ...process.env, UI_EDITOR_USER_DATA: runtime, UI_EDITOR_BACKGROUND: '1', CODEX_HOME: join(root, 'codex') };
const app = await electron.launch({ args: ['.'], env });
try {
  const page = await app.firstWindow();
  page.setDefaultTimeout(10000);
  await page.getByRole('heading', { name: '选择工程', exact: true }).waitFor();
  await checkEggyExport(app, root, async (name, args = {}) => {
    const reply = await callTool(name, { ...args }, join(runtime, 'ui-editor-automation.json'));
    return reply.structuredContent ?? JSON.parse(reply.content[0].text!);
  });
} finally {
  await app.close();
}
