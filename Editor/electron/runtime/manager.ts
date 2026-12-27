import type { ProjectManifest } from '../../src/shared/project';
import type { ImageAsset } from '../../src/shared/imageAssets';
import type { RuntimeCommand, RuntimeLog, RuntimeUpdate } from '../../src/shared/runtime';
import type { PlatformRuntime, RuntimeSession } from './platform';
import { RobloxRuntime } from './roblox';
import { MiniRuntime } from './mini';
import { EggyRuntime } from './eggy';

type Mode = ProjectManifest['mode'];
const platforms: Record<Mode, PlatformRuntime> = { roblox: RobloxRuntime, mini: MiniRuntime, eggy: EggyRuntime };

export class RuntimeManager {
  private session: RuntimeSession | null = null;
  private revision = 0;
  constructor(private directory: string, private onEnded: (session: string, error: string, logs: RuntimeLog[]) => void) {}

  get active() { return this.session !== null; }

  abort() {
    ++this.revision;
    const session = this.session;
    this.session = null;
    session?.abort();
  }

  async start(mode: Mode, source: unknown, loadAssets: () => Promise<ImageAsset[]>, render?: (source: unknown) => Promise<import('../../src/shared/skinBinding').SkinRender[]>, loadPage?: import('./platform').EggyPageLoader, workspace?: string) {
    this.abort();
    const revision = this.revision;
    const assets = await loadAssets();
    const skins = await render?.(source);
    if (revision !== this.revision) throw new Error('运行启动已取消。');
    const { session, frame } = await platforms[mode].start(this.directory, source, assets, skins, workspace, loadPage);
    if (revision !== this.revision) {
      session.abort();
      throw new Error('运行启动已取消。');
    }
    this.session = session;
    session.onEnded = (error, logs) => {
      if (this.session !== session) return;
      this.session = null;
      this.onEnded(session.id, error, logs);
    };
    return { session: session.id, frame };
  }

  async command(id: string, command: RuntimeCommand): Promise<RuntimeUpdate> {
    const session = this.session;
    if (!session || session.id !== id || !['event', 'mouse', 'drag', 'show', 'hide', 'set', 'miniScene', 'miniTick', 'viewport', 'scene', 'animationEnd'].includes(command?.type))
      throw new Error('运行会话已结束。');
    try {
      const frame = await session.command(command);
      if (this.session !== session) throw new Error('运行会话已结束。');
      const { document, ...delta } = frame;
      return frame.patch ? { ...delta, patch: frame.patch } : frame;
    } catch (error) {
      if (this.session === session) this.abort();
      throw error;
    }
  }

  async stop(id: string) {
    if (!this.session || this.session.id !== id) return;
    const session = this.session;
    this.session = null;
    await session.stop();
  }
}
