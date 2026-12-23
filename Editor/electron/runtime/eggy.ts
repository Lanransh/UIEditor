import type { PlatformRuntime } from './platform';

export const EggyRuntime: PlatformRuntime = {
  async start() {
    throw new Error('蛋仔派对工程暂未支持 Lua / EggyUI 运行预览。');
  },
};
