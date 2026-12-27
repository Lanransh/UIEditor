import type { SkinRender } from '../../src/shared/skinBinding';
import type { ImageAsset } from '../../src/shared/imageAssets';
import type { RuntimeCommand, RuntimeFrame, RuntimeLog } from '../../src/shared/runtime';

export interface RuntimeSession {
  readonly id: string;
  onEnded?: (error: string, logs: RuntimeLog[]) => void;
  command(command: RuntimeCommand): Promise<RuntimeFrame>;
  stop(): Promise<void>;
  abort(): void;
}

export type EggyPageLoader = (name: string) => Promise<{document: import('../../src/shared/uiDocument').UIDocument; skins: SkinRender[]}>;
export interface PlatformRuntime {
  start(directory: string, source: unknown, assets: ImageAsset[], skins?: SkinRender[], workspace?: string, loadPage?: EggyPageLoader): Promise<{ session: RuntimeSession; frame: RuntimeFrame }>;
}

export class RuntimeError extends Error {
  constructor(message: string, readonly logs: RuntimeLog[]) { super(message); }
}
