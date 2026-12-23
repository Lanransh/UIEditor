import { parentPort, workerData } from 'node:worker_threads';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { LuaFactory } from 'wasmoon';

async function run() {
  const engine = await new LuaFactory(join(__dirname, 'glue.wasm')).createEngine({ enableProxy: false, traceAllocations: true });
  engine.global.setMemoryMax(64 * 1024 * 1024);
  engine.doStringSync(readFileSync(join(__dirname, workerData === 'eggy' ? 'eggy.lua' : 'mini.lua'), 'utf8'));
  parentPort.on('message', input => {
    engine.global.set('input', input);
    const result = engine.doStringSync('return dispatch(input)');
    engine.global.setTop(0);
    parentPort.postMessage(result);
  });
}
run().catch(error => { throw error; });
