local items, byId, meta, logs = {}, {}, {}, {}
local root, defaults, player
local function vector(x, y) return { x = x, y = y } end
local function output(...)
    local fields = {}
    for i = 1, select("#", ...) do fields[i] = tostring(select(i, ...)) end
    if #logs < 500 then logs[#logs + 1] = table.concat(fields, " ") end
end

local function signal()
    local list = {}
    local function connect(_, callback)
        assert(type(callback) == "function", "Connect requires a function")
        local connection = { callback = callback }
        function connection:Disconnect() self.callback = nil end
        list[#list + 1] = connection
        return connection
    end
    return { Connect = connect }, function(...)
        for i = 1, #list do
            if list[i].callback then list[i].callback(...) end
        end
    end
end

local methods = {}
function methods:GetAttribute(key)
    assert(type(key) == "string", "Expected attribute name")
    local attributes = meta[self].attributes
    if attributes then return attributes[key] end
    return nil
end
function methods:GetChildren()
    local children = {}
    for _, n in ipairs(items) do
        if n.Parent == self then children[#children + 1] = n end
    end
    return children
end
function methods:FindFirstChild(name, recursive)
    for _, n in ipairs(self:GetChildren()) do
        if n.Name == name then return n end
        if recursive then
            local found = n:FindFirstChild(name, true)
            if found then return found end
        end
    end
end
function methods:RemoveFromParent() self.Parent = nil end

local canvas
local function adapt(n)
    local parent = n.Parent
    if not parent or parent.AutoLayout then return end
    local kind = meta[parent].kind
    if kind == "EUIListView" or (parent.Parent and meta[parent.Parent].kind == "EUITableLayout" and parent.Parent.AutoLayout) then return end
    local bounds = parent == root and canvas or parent.Size
    local state = meta[n].state
    local function axis(key, near, far, anchor)
        local length = bounds[key]
        local function margin(side)
            local mode = n[side .. "AdaptMode"]
            if mode == 0 then return nil end
            return n[side .. "Adaption"] * (mode == 2 and length / 100 or 1)
        end
        local a, b = margin(near), margin(far)
        local size, pivot = n.Size[key], n.Anchor[key]
        if a and b then size = math.max(0, length - a - b) end
        if a then return a + pivot * size, size end
        if b then return length - b - (1 - pivot) * size, size end
        if n[anchor .. "AdaptMode"] == 1 then return length * n[anchor .. "Adaption"] / 100, size end
        return n.Position[key], size
    end
    local x, w = axis("x", "Left", "Right", "AnchorX")
    local y, h = axis("y", "Bottom", "Top", "AnchorY")
    state.Position, state.Size = vector(x,y), vector(w,h)
end

local imageFields = {Image=true, NormalImage=true, PressImage=true, DisableImage=true, ClippingImage=true}
local imageRefs = {}
local function create(kind, id, name, parent, props)
    local schema = assert(defaults[kind], "Unsupported EggyUI type: " .. tostring(kind))
    assert(#items < 5000 and (not root or kind ~= "EUIRootNode"), "Invalid EUI creation")
    local initializing = true
    local state = { Name = name, Parent = parent }
    local fire = {}
    for key, value in pairs(schema) do
        if key == "GradientColors" then state[key] = {table.unpack(value)}
        else state[key] = type(value) == "table" and vector(value.x, value.y) or value end
    end
    for _, event in ipairs({"OnClicked", "OnTouchBegan", "OnTouchMoved", "OnTouchEnded"}) do
        state[event], fire[event] = signal()
    end
    local node = setmetatable({}, {
        __index = function(_, key) return state[key] end,
        __newindex = function(self, key, value)
            if key == "Parent" then
                assert(self ~= root and (value == nil or meta[value]), "Invalid EUI parent")
                local ancestor = value
                while ancestor do
                    assert(ancestor ~= self, "EUI parent cycle")
                    ancestor = ancestor.Parent
                end
            elseif key == "Name" then
                assert(type(value) == "string", "Invalid EUI name")
            else
                assert(schema[key] ~= nil and type(value) == type(schema[key]), "Invalid EUI property: " .. tostring(key))
            end
            if imageFields[key] and value ~= "" then
                assert(imageRefs[value], state.Name .. "." .. key .. " 请用 GetAttribute 获取绑定图片")
            end
            state[key] = value
            if not initializing and (key == "Parent" or key == "Size" or key == "Anchor" or key:find("Adapt")) then
                meta[self].dirty = true
            end
        end,
    })
    setmetatable(state, { __index = methods })
    assert(not byId[id], "Duplicate EUI id")
    meta[node], byId[id], items[#items + 1] = { kind = kind, id = id, fire = fire, state = state }, node, node
    for key, value in pairs(props) do node[key] = value end
    initializing = false
    if kind ~= "EUIRootNode" then adapt(node) end
    return node
end

function methods:Clone(deep, parent)
    local m, props = meta[self], {}
    for key in pairs(defaults[m.kind]) do props[key] = self[key] end
    local node = create(m.kind, "eggy-runtime-" .. (#items + 1), self.Name, parent or self.Parent, props)
    meta[node].attributes = m.attributes
    if deep ~= false then
        for _, child in ipairs(self:GetChildren()) do child:Clone(true, node) end
    end
    return node
end

local preview
local function start(data)
    defaults = data.defaults
    canvas = vector(data.canvas.width, data.canvas.height)
    for i, item in ipairs(data.nodes) do
        local node = create(item.className, item.id, item.name, items[item.parent], item.properties)
        meta[node].attributes = item.attributes
        for _, ref in pairs(item.attributes or {}) do imageRefs[ref] = true end
        if i == 1 then root = node end
    end
    local manager, world, game = {}, {}, {}
    function manager:GetRootNode() return root end
    function manager:GetDeviceResolution() return vector(canvas.x, canvas.y) end
    player = { PlayerGui = { EuiManager = manager } }
    function world:CreateUnit(kind, descriptor)
        return create(kind, "eggy-runtime-" .. (#items + 1), kind, nil, descriptor)
    end
    local input = {}
    function input:ConvertUIToScreenPosition(p) return vector(p.x, canvas.y - p.y) end
    function input:ConvertScreenToUIPosition(p) return vector(p.x, canvas.y - p.y) end
    local services = { World = world, Players = { LocalPlayer = player }, UserInputService = input }
    function game:GetService(name) return assert(services[name], "Unsupported service: " .. name) end
    local env = {
        Enums = { EUIAdaptMode = { None = 0, Absolute = 1, Percent = 2 }, EUIAnchorAdaptMode = { None = 0, Percent = 1 } },
        game = game, Vector2 = { New = vector },
        Color = { New = function(r, g, b, a)
            assert(a == nil or a == 255, "Use Opacity for alpha in EUI preview")
            return string.format("#%02x%02x%02x", r, g, b)
        end }, print = output, assert = assert, error = error,
        ipairs = ipairs, pairs = pairs, next = next, select = select, tonumber = tonumber,
        tostring = tostring, type = type, math = math, string = string, table = table, utf8 = utf8, _VERSION = _VERSION,
    }
    env._G = env
    local registry, FX = {}, {}
    function FX.Class(name, base)
        assert(not registry[name], "重复类 " .. name)
        if type(base) == "string" then base = assert(registry[base], base) end
        local cls = setmetatable({ ClassName = name, Super = base }, { __index = base })
        cls.__index = cls
        registry[name] = cls
        function cls.New(...)
            local instance = setmetatable({}, cls)
            instance:Ctor(...)
            return instance
        end
        return cls
    end
    local parent = FX.Class("FCUICompClass")
    function parent:Ctor(owner) self._owner, self._connections = owner, {} end
    function parent:GetOwner() return self._owner end
    function parent:TrackConnection(connection)
        table.insert(self._connections, connection)
        return connection
    end
    function parent:Dtor()
        for _, connection in ipairs(self._connections) do connection:Disconnect() end
        self._connections, self._owner = {}, nil
    end
    local modules = { ["common.Framework.FShared"] = FX, ["client.Framework.Client.Player.FCUICompClass"] = parent }
    function env.require(path) return assert(modules[path], "预览不支持该模块 " .. tostring(path)) end
    modules["client.UI.Generated.CUIView"] = assert(load([==[
-- UIEDITOR_SHARED_BASE
]==], "@CUIView", "t", setmetatable({ pcall = pcall }, { __index = env })))()
    if not data.source:find("client.UI.Generated.CUIView", 1, true) then env.require = nil end
    local view = assert(load(data.source, "@interface", "t", env))(root)
    local owner
    if type(view) == "table" and view.Super == modules["client.UI.Generated.CUIView"] then
        assert(view.CanvasName == data.name, "页面画布名与文档不一致")
        root.Name = data.name
        local screen = { GetChildren = function() return { root } end }
        function manager:GetRootNode() return screen end
        owner = { GetPlayerNode = function() return player end }
    end
    local result = assert(load(data.integration, "@integration", "t", env))(root, view, owner)
    if owner then preview = result end
end

local events = { InputBegan = "OnTouchBegan", InputChanged = "OnTouchMoved", InputEnded = "OnTouchEnded" }
function dispatch(data)
    logs = {}
    if data.type == "start" then start(data)
    elseif data.type == "show" or data.type == "hide" then
        if not preview then root.Visible = data.type == "show"
        elseif data.type == "show" then preview:Show() else preview:Hide() end
    elseif data.type == "set" then byId[data.node][data.property] = data.value
    elseif data.type == "event" then meta[byId[data.node]].fire.OnClicked(player)
    elseif data.type == "touch" then
        for _, item in ipairs(data.targets) do
            local node = byId[item.id]
            if type(item.move) == "table" then node.Position = item.move end
            local fire = meta[node].fire
            fire[events[data.event]]({ TouchID = 1, BeganPosition = data.start, MovedPosition = data.point, EndedPosition = data.point }, player)
            if item.click then fire.OnClicked(player) end
        end
    end
    local children, nodes = {}, {}
    for _, n in ipairs(items) do
        if n.Parent then
            local list = children[n.Parent] or {}
            list[#list + 1] = n
            children[n.Parent] = list
        end
    end
    local function visit(n, parent, depth, changed)
        assert(depth <= 64, "EUI nesting too deep")
        local m, props = meta[n], {}
        changed = changed or m.dirty
        if changed then adapt(n); m.dirty = nil end
        for k, default in pairs(defaults[m.kind]) do
            local v = n[k]
            if k == "GradientColors" then
                assert(#v >= 2 and #v <= 8, "GradientColors requires 2 to 8 colors")
                local stops = {}
                for i = 1, #v do
                    assert(type(v[i]) == "string", "Expected gradient color")
                    stops[i] = v[i]
                end
                v = stops
            elseif type(default) == "table" then
                assert(type(v.x) == "number" and type(v.y) == "number", "Expected Vector2: " .. k)
                v = vector(v.x, v.y)
            end
            props[k] = v
        end
        local index = #nodes + 1
        nodes[index] = { id = m.id, className = m.kind, name = n.Name, parent = parent, properties = props }
        for _, child in ipairs(children[n] or {}) do visit(child, index, depth + 1, changed) end
    end
    visit(root, 0, 0)
    return { nodes = nodes, logs = logs }
end
