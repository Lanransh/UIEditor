import type { ImageAsset } from '../../src/shared/imageAssets';
import type { RuntimeCommand, RuntimeFrame, RuntimeLog } from '../../src/shared/runtime';

export interface RuntimeSession {
  readonly id: string;
  onEnded?: (error: string, logs: RuntimeLog[]) => void;
  command(command: RuntimeCommand): Promise<RuntimeFrame>;
  stop(): Promise<void>;
  abort(): void;
}

export interface PlatformRuntime {
  start(directory: string, source: unknown, assets: ImageAsset[], skins?: import('../../src/shared/skinBinding').SkinRender[]): Promise<{ session: RuntimeSession; frame: RuntimeFrame }>;
}

export class RuntimeError extends Error {
  constructor(message: string, readonly logs: RuntimeLog[]) { super(message); }
}
