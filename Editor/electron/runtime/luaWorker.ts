import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { UIDocument } from '../../src/shared/uiDocument';
import type { RuntimeCommand, RuntimeFrame } from '../../src/shared/runtime';
import type { RuntimeSession } from './platform';

export abstract class LuaWorkerSession implements RuntimeSession {
  readonly id = randomUUID();
  onEnded?: RuntimeSession['onEnded'];
  private worker: Worker;
  private closed = false;
  private pending?: (error: Error) => void;
  private queue: Promise<unknown> = Promise.resolve();
  protected frame: RuntimeFrame;

  constructor(directory: string, document: UIDocument, platform: 'mini' | 'eggy') {
    this.frame = { document, logs: [], disabled: [], listeners: {} };
    this.worker = new Worker(join(directory, 'mini-worker.cjs'), { workerData: platform, resourceLimits: { maxOldGenerationSizeMb: 128 } });
    this.worker.on('error', error => this.abort(error instanceof Error ? error : new Error(String(error))));
    this.worker.on('exit', () => this.abort(new Error('Lua 运行进程已退出。')));
  }

  command(command: RuntimeCommand) {
    const result = this.queue.then(() => {
      if (this.closed) throw new Error('运行会话已结束。');
      return this.execute(command);
    });
    this.queue = result.catch(() => {});
    return result;
  }

  protected abstract execute(command: RuntimeCommand): Promise<RuntimeFrame>;

  protected async dispatch<T>(input: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => this.abort(new Error('Lua 运行超时，会话已结束。')), 2000);
      this.pending = error => { clearTimeout(timer); reject(error); };
      this.worker.once('message', value => { clearTimeout(timer); this.pending = undefined; resolve(value); });
      this.worker.postMessage(input);
    });
  }

  async stop() { this.abort(); }
  abort(error = new Error('运行会话已结束。')) {
    if (this.closed) return;
    this.closed = true;
    this.pending?.(error);
    void this.worker.terminate();
    this.onEnded?.(error.message, []);
  }
}
