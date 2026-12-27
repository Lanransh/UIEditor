import { parentPort, workerData } from 'node:worker_threads';
import { join } from 'node:path';
import { LuaFactory } from 'wasmoon';
import { editorApi } from './editor-api.mjs';

// Only the host can resume this coroutine. No JS objects or functions enter the script environment.
async function run() {
  const lua = await new LuaFactory(join(__dirname, 'glue.wasm')).createEngine({ enableProxy: false, traceAllocations: true });
  lua.global.setMemoryMax(32 * 1024 * 1024);
  lua.global.set('source', workerData.source ?? workerData);
  lua.doStringSync(`
    local function call(method, handle, ...)
      return coroutine.yield({method=method, handle=handle, args={...}})
    end
    local function proxy(handle)
      local obj = {}
      for method in ("state scene diagnostics tree find get scripts logs screenshot run stop reset reload click hover scroll down move up drag wait destroy"):gmatch("%S+") do
        obj[method] = function(self, ...)
          assert(self == obj, "use obj:" .. method .. "(...)")
          return call(method, handle, ...)
        end
      end
      return obj
    end
    local play = {
      create=function(name, options) return proxy(call("create", nil, name, options)) end,
      get=function(name) return proxy(call("lookup", nil, name)) end,
      list=function() return call("list") end,
      destroy=function(name) return call("destroy", nil, name) end,
      destroyAll=function() return call("destroyAll") end
    }
    local env = {ui={play=play}, assert=assert, error=error, ipairs=ipairs, pairs=pairs,
      next=next, select=select, tonumber=tonumber, tostring=tostring, type=type,
      math=math, string=string, table=table, utf8=utf8}
    ${workerData.script ? editorApi : ''}
    local fn, err = load(source, "uie", "t", env)
    if not fn then error(err) end
    local thread = coroutine.create(fn)
    function step(value)
      local ok, result = coroutine.resume(thread, value)
      if not ok then error(tostring(result)) end
      if coroutine.status(thread) == "dead" then return {done=true, result=result} end
      return result
    end
  `);
  function resume(value) {
    // Wasmoon expects undefined for Lua nil, including nested fields.
    lua.global.set('reply', value == null ? undefined : JSON.parse(JSON.stringify(value), (_, v) => v ?? undefined));
    const message = lua.doStringSync('return step(reply)');
    lua.global.setTop(0);
    if (JSON.stringify(message).length > 1024 * 1024) throw Error('Play 返回值超过 1 MiB');
    if (!message.done && !Array.isArray(message.args)) {
      if (Object.keys(message.args).length) throw Error('方法参数不能跳过中间位置。');
      message.args = [];
    }
    parentPort.postMessage(message);
  }
  parentPort.on('message', resume);
  resume();
}
run().catch(error => { throw error; });
