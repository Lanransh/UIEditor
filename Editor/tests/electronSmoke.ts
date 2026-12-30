import { writeFile } from 'node:fs/promises';
import { _electron, type ElectronApplication, type Locator, type Page } from 'playwright';

export function launchEditor(env: Record<string, string>) {
  const executablePath = process.env.UI_EDITOR_PACKAGED_EXECUTABLE;
  return _electron.launch(executablePath ? { executablePath, env } : { args: ['.'], env });
}

// Hidden windows can stop producing CDP screenshot frames. Capture the exact
// BrowserWindow instead, including when a fixture opens a second window.
export async function capture(app: ElectronApplication, page: Page, path?: string, target?: Locator) {
  if (target) await target.waitFor({ state: 'visible' });
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const box = await target?.boundingBox();
  if (target && !box) throw Error('Screenshot target has no bounds');
  const handle = await app.browserWindow(page);
  try {
    const png = await handle.evaluate(async (win, bounds) => {
      const [width, height] = win.getContentSize();
      const rect = bounds ? { x: Math.round(bounds.x), y: Math.round(bounds.y),
        width: Math.round(bounds.width), height: Math.round(bounds.height) } : { x: 0, y: 0, width, height };
      const image = await win.webContents.capturePage(rect, { stayHidden: true, stayAwake: true });
      if (image.isEmpty()) throw Error('Empty Electron screenshot');
      return image.toPNG().toString('base64');
    }, box);
    const bytes = Buffer.from(png, 'base64');
    if (path) await writeFile(path, bytes);
    return bytes;
  } finally { await handle.dispose(); }
}
