import { BrowserWindow, type IpcMainInvokeEvent } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { Project } from '../src/shared/project';
import type { UIDocument } from '../src/shared/uiDocument';
import type { ImageAsset } from '../src/shared/imageAssets';
import type { SkinRender } from '../src/shared/skinBinding';
import { RuntimeManager } from './runtime/manager';

type Snapshot = { project: Project; document: UIDocument; assets: ImageAsset[]; skins: SkinRender[] };
type Call = { method: string; handle?: string; args: any[] };
type Instance = {
  owner: string; name: string; handle: string; snapshot: Snapshot; window: BrowserWindow; manager: RuntimeManager;
  pending?: { id: string; finish(error?: Error, value?: unknown): void };
};

export class PlayManager {
  private instances = new Map<Electron.WebContents, Instance>();
  private workers = new Set<Worker>();
  private url: string;
  private closed = false;
  constructor(source: string, private directory: string, private load: (options: Record<string, unknown>) => Promise<Snapshot>) {
    const url = new URL(source);
    url.searchParams.set('uiePlay', '1');
    this.url = url.href;
  }

  sender(event: IpcMainInvokeEvent) {
    if (event.senderFrame === event.sender.mainFrame && event.senderFrame.url === this.url) return this.instances.get(event.sender);
  }

  reply(instance: Instance, reply: { requestId: string; ok: boolean; value: unknown; error: string }) {
    if (instance.pending?.id === reply.requestId) instance.pending.finish(reply.ok ? undefined : Error(reply.error), reply.value);
  }

  private request(instance: Instance, name: string, args: unknown[]) {
    if (instance.pending) throw Error('上一条预览命令仍在处理中。');
    return new Promise<any>((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => { this.dispose(instance); }, 15000);
      instance.pending = { id, finish(error, value) {
        clearTimeout(timer);
        instance.pending = undefined;
        if (error) reject(error); else resolve(value);
      } };
      instance.window.webContents.send('automation:request', { requestId: id, name, arguments: { args } });
    });
  }

  private dispose(instance: Instance) {
    instance.pending?.finish(Error('Play 预览已关闭或操作超时。'));
    instance.manager.abort();
    if (!instance.window.isDestroyed()) instance.window.destroy();
  }

  close() {
    this.closed = true;
    for (const worker of this.workers) void worker.terminate();
    for (const instance of this.instances.values()) this.dispose(instance);
  }

  private async open(owner: string, name: string, options: Record<string, unknown>, signal: AbortSignal, previous?: Instance) {
    const snapshot = await this.load(options);
    const { project } = snapshot;
    if (previous && (project.manifest.id !== previous.snapshot.project.manifest.id ||
      project.manifest.mode !== previous.snapshot.project.manifest.mode || project.path !== previous.snapshot.project.path))
      throw Error('来源工程身份已变化。');
    signal.throwIfAborted();
    if (this.closed) throw Error('编辑器已退出。');
    const window = new BrowserWindow({ width: 1280, height: 720, useContentSize: true, show: false, skipTaskbar: true, focusable: false,
      webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    const contents = window.webContents;
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', event => event.preventDefault());
    const manager = new RuntimeManager(this.directory, (session, error, logs) => {
      if (!contents.isDestroyed()) contents.send('runtime:ended', { session, error, logs });
    });
    const instance: Instance = { owner, name, handle: previous?.handle ?? randomUUID(), window, manager, snapshot };
    this.instances.set(contents, instance);
    const cancel = () => this.dispose(instance);
    signal.addEventListener('abort', cancel);
    window.once('closed', () => {
      this.instances.delete(contents);
      manager.abort();
      instance.pending?.finish(Error('Play 预览窗口已关闭。'));
    });
    contents.once('render-process-gone', () => this.dispose(instance));
    try {
      const ready = new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('预览加载超时。')), 12000);
        instance.pending = { id: 'ready', finish(error) {
          clearTimeout(timer); instance.pending = undefined;
          if (error) reject(error); else resolve();
        } };
      });
      await Promise.all([ready, window.loadURL(this.url)]);
      signal.throwIfAborted();
      if (previous) this.dispose(previous);
      return instance.handle;
    } catch (error) { this.dispose(instance); throw error; }
    finally { signal.removeEventListener('abort', cancel); }
  }

  async runCase(projectId: string, documentId:string, entry:import('../src/shared/eggyCases').EggyCase) {
    const owner = randomUUID();
    const handle = await this.open(owner, entry.name, {projectId, documentId}, new AbortController().signal);
    const instance = [...this.instances.values()].find(i => i.owner === owner && i.handle === handle)!;
    try {
      await this.request(instance,'run',[]);
      const result = await this.request(instance,'runCase',[entry]);
      await this.request(instance,'screenshot',[]);
      const shot = await instance.window.webContents.capturePage(undefined, {stayHidden:true,stayAwake:true});
      return { ...result, screenshot:shot.toPNG().toString('base64') };
    } finally { this.dispose(instance); }
  }

  async execute(owner: string | undefined, source: unknown) {
    if (!owner || typeof owner !== 'string' || typeof source !== 'string' || !source.trim() || source.length > 65536)
      throw Error('Play 需要有效的客户端和 1–65536 字符的 Lua 脚本。');
    const images: string[] = [], screenshots: object[] = [];
    const owned = () => [...this.instances.values()].filter(i => i.owner === owner);
    const controller = new AbortController();
    const signal = controller.signal;
    const touched = new Set<Instance>();
    const dispatch = async ({ method, handle, args }: Call) => {
      if (method === 'list') return Promise.all(owned().map(i => this.request(i, 'state', [])));
      if (method === 'destroyAll') { for (const i of owned()) this.dispose(i); return true; }
      const instance = owned().find(i => handle ? i.handle === handle : i.name === args[0]);
      if (method === 'create') {
        if (typeof args[0] !== 'string' || !args[0].trim() || args[0].length > 100 || instance) throw Error('实例名为空、过长或已存在。');
        if (this.instances.size >= 8) throw Error('最多同时打开 8 个 Play 界面。');
        return this.open(owner, args[0], args[1], signal);
      }
      if (!instance) throw Error('实例不存在或已销毁，请查询 ui.play.list()。');
      const { snapshot, window, name } = instance;
      if (method === 'lookup') return instance.handle;
      if (method === 'destroy') { this.dispose(instance); return true; }
      if (method === 'reload') {
        await this.open(owner, name, { project: snapshot.project.path, documentId: snapshot.document.id }, signal, instance);
        return true;
      }
      if (method === 'scripts') return snapshot.document.scripts;
      if (method === 'screenshot' && (images.length >= 8 || (args[0] !== undefined && typeof args[0] !== 'string')))
        throw Error('每次最多 8 张图，标签必须是字符串。');
      if (['down', 'move', 'drag', 'click'].includes(method)) touched.add(instance);
      const result = await this.request(instance, method, args);
      if (method !== 'screenshot') return result;
      const image = await window.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 720 }, { stayHidden: true, stayAwake: true });
      signal.throwIfAborted();
      if (image.isEmpty()) throw Error('未获取到预览画面。');
      const png = image.resize({ width: 1280, height: 720, quality: 'best' }).toPNG().toString('base64');
      if (images.reduce((n, s) => n + s.length, png.length) > 24 * 1024 * 1024) throw Error('截图结果过大，请拆分调用。');
      const info = { ...result, index: images.push(png), label: args[0] };
      screenshots.push(info);
      return info;
    };
    const worker = new Worker(join(this.directory, 'play-worker.cjs'), { workerData: source, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    this.workers.add(worker);
    let calls = 0;
    try {
      const result = await new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('Play 脚本超过 45 秒。')), 45000);
        signal.addEventListener('abort', () => clearTimeout(timer));
        worker.once('error', reject);
        worker.once('exit', () => reject(Error('Play 脚本进程已退出。')));
        worker.on('message', async message => {
          if (signal.aborted) return;
          if (message.done) return resolve(message.result);
          try {
            if (++calls > 500) throw Error('单次调用最多 500 个方法。');
            const result = await dispatch(message);
            if (!signal.aborted) worker.postMessage(result);
          } catch (error) {
            const name = owned().find(i => i.handle === message.handle)?.name ?? message.args?.[0];
            reject(Error(String(name ?? 'play') + '.' + message.method + ': ' + String(error)));
          }
        });
      });
      return { result, screenshots, images };
    } catch (error) {
      controller.abort();
      for (const i of touched) {
        if (i.window.isDestroyed()) continue;
        if (i.pending) this.dispose(i);
        else await this.request(i, 'cancelInput', []).catch(() => {});
      }
      return { error: String(error), screenshots, images };
    } finally {
      controller.abort(); this.workers.delete(worker); void worker.terminate();
    }
  }
}
