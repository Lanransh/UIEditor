local nodes, logs = {}, {}
local concat = table.concat
local function output(...)
    local fields = {}
    for i = 1, select("#", ...) do fields[i] = tostring(select(i, ...)) end
    if #logs < 500 then logs[#logs + 1] = concat(fields, " ") end
end

local function buttonSignal()
    local callbacks = {}
    local signal = {}
    function signal:Connect(fn)
        assert(type(fn) == "function", "Click requires a function")
        local connection = { callback = fn }
        callbacks[#callbacks + 1] = connection
        function connection:Disconnect() self.callback = nil end
        return connection
    end
    return signal, function()
        for i = 1, #callbacks do
            local fn = callbacks[i].callback
            if fn then fn() end
        end
    end
end

local function start(data)
    local fire = {}
    for i, item in ipairs(data.nodes) do
        local node = { Name = item.name, Visible = item.visible, Title = item.text }
        if item.button then
            node.Enabled = true
            node.Click, fire[i] = buttonSignal()
        end
        function node:FindFirstChild(name)
            for _, index in ipairs(item.children) do
                if nodes[index].Name == name then return nodes[index] end
            end
        end
        function node:WaitForChild(name)
            return assert(self:FindFirstChild(name), "Missing child: " .. name)
        end
        nodes[i] = node
    end
    local root = nodes[1]
    local loader = {}
    function loader:PlayerGui(name)
        assert(name == data.name or name == root.Name, "Unknown Mini UI: " .. name)
        return root
    end
    local env = {
        _VERSION = _VERSION, FX = { Loader = loader }, print = output, assert = assert, error = error,
        ipairs = ipairs, pairs = pairs, next = next, select = select, tonumber = tonumber,
        tostring = tostring, type = type, math = math, string = string, table = table, utf8 = utf8,
        setmetatable = setmetatable,
    }
    env._G = env
    local function execute(code, name, ...)
        local chunk = assert(load(code, name, "t", env))
        return chunk(...)
    end
    local view = execute(data.source, "@interface", root)
    execute(data.integration, "@integration", root, view)
    return fire
end

local clicks
function dispatch(input)
    logs = {}
    if input.type == "start" then
        clicks = start(input)
    elseif input.type == "event" then
        clicks[input.index]()
    elseif input.type == "set" then
        nodes[input.index][input.key] = input.value
    elseif input.type == "show" or input.type == "hide" then
        nodes[1].Visible = input.type == "show"
    end
    local values, bytes = {}, 0
    for _, message in ipairs(logs) do bytes = bytes + #message end
    for i, node in ipairs(nodes) do
        assert(type(node.Visible) == "boolean", "Visible requires a boolean")
        assert(not clicks[i] or type(node.Enabled) == "boolean", "Enabled requires a boolean")
        assert(node.Title == nil or type(node.Title) == "string", "Title requires a string")
        bytes = bytes + (node.Title and #node.Title or 0)
        assert(bytes <= 8 * 1024 * 1024, "Mini Lua output exceeds 8 MiB")
        values[i] = { visible = node.Visible, enabled = clicks[i] == nil or node.Enabled, text = node.Title }
    end
    return { nodes = values, logs = logs }
end
