local items, byId, meta, logs = {}, {}, {}, {}
local root, defaults, player, instancePrefix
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

local function invalidate(node)
    while node and (node.AutomaticSize or meta[node].kind == "EUIGridLayout") do
        meta[node].measure = true
        node = node.Parent
    end
end

-- Measure on demand so a script can read Size or scroll immediately after cloning.
local function layout(node)
    local m = meta[node]
    assert(m.kind == "EUIGridLayout" or m.kind == "EUIListLayout", "需要列表或网格布局")
    local grid = m.kind == "EUIGridLayout"
    local main, cross = "x", "y"
    if node.FillDirection == 1 then main, cross = cross, main end
    local size, gap = m.state.Size, grid and node.CellPadding or node.Padding
    local children, order = {}, {}
    for i, child in ipairs(node:GetChildren()) do
        if child.Visible then
            children[#children + 1], order[child] = child, i
        end
    end
    m.measure = false
    if #children == 0 then return end
    local key = node.SortOrder == 1 and "Name" or "LayoutOrder"
    table.sort(children, function(a, b)
        if a[key] == b[key] then return order[a] < order[b] end
        return a[key] < b[key]
    end)
    local wraps = grid or node.Wraps
    local limit = grid and node.FillDirectionMaxCells or 0
    local cursor, offset, extent, count = 0, 0, 0, 0
    local positions = {}
    for _, child in ipairs(children) do
        local cell = grid and node.CellSize or child.Size
        if wraps and count > 0 and (limit > 0 and count >= limit or limit == 0 and cursor + cell[main] > size[main]) then
            cursor, offset, extent, count = 0, offset + extent + gap[cross], 0, 0
        end
        if grid then meta[child].state.Size = vector(cell.x, cell.y) end
        positions[child] = { [main] = cursor, [cross] = offset }
        cursor, extent, count = cursor + cell[main] + gap[main], math.max(extent, cell[cross]), count + 1
    end
    if node.AutomaticSize then
        size = vector(size.x, size.y)
        size[wraps and cross or main] = math.max(0, wraps and offset + extent or cursor - gap[main])
        m.state.Size = size
    end
    for child, pos in pairs(positions) do
        meta[child].state.Position = vector(pos.x + child.Anchor.x * child.Size.x,
            size.y - pos.y - (1 - child.Anchor.y) * child.Size.y)
    end
end

function methods:ApplyLayout()
    layout(self)
    invalidate(self.Parent)
end

local scrolls = {}
local function listRange(node, index)
    assert(meta[node].kind == "EUIListView", "需要 EUIListView")
    local axis = node.ScrollDirection == 1 and "y" or "x"
    local length, offset, target = 0, 0, nil
    local children = node:GetChildren()
    if index then target = children[index + 1] end
    local order = {}
    for i, child in ipairs(children) do order[child] = i end
    table.sort(children, function(a, b)
        if a.LayoutOrder == b.LayoutOrder then return order[a] < order[b] end
        return a.LayoutOrder < b.LayoutOrder
    end)
    for i, child in ipairs(children) do
        if i > 1 then length = length + node.ItemsMargin end
        if i == (index or -1) + 1 then offset = length end
        length = length + child.Size[axis]
    end
    local range = math.max(0, length - node.Size[axis])
    meta[node].position = math.min(meta[node].position or 0, range)
    return range, target and offset
end

local function scroll(node, position, time, attenuated)
    assert(type(time) == "number" and time >= 0 and time < math.huge, "无效滚动时长")
    local m = meta[node]
    m.position = position
    scrolls[m.id] = {id = m.id, position = position, time = time, attenuated = attenuated}
end
function methods:GetScrollPercent()
    local range = listRange(self)
    return range > 0 and math.min(100, (meta[self].position or 0) / range * 100) or 0
end
function methods:ScrollToItem(index, time)
    assert(type(index) == "number" and index >= 0 and index % 1 == 0, "无效列表索引")
    local range, offset = listRange(self, index)
    if offset then scroll(self, math.max(0, math.min(offset, range)), time, true) end
end
function methods:ScrollToPercent(percent, time, attenuated)
    assert(type(percent) == "number" and percent >= 0 and percent <= 100 and type(attenuated) == "boolean", "无效滚动参数")
    scroll(self, listRange(self) * percent / 100, time, attenuated)
end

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

local imageFields = {Image=true, NormalImage=true, PressImage=true, DisableImage=true, ClippingImage=true, BackgroundImage=true}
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
        __index = function(self, key)
            if key == "Size" and state.AutoLayout and meta[self].measure then
                layout(self)
            end
            return state[key]
        end,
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
                assert(imageRefs[value], state.Name .. "." .. key .. " 请用 GetAttribute 获取绑定图片。预览中请传入 self.Root:GetAttribute(key) 的返回值或原占位图，不能直接传文件 Key、路径或游戏 ID。")
            end
            if not initializing then
                local old = state.Parent
                if old and old.AutoLayout and old.AutomaticSize and meta[old].measure and
                    (key == "Parent" or key == "Visible" and not value) then
                    -- Preserve the last non-empty measurement when clearing a list.
                    layout(old)
                end
                if key == "Parent" then invalidate(old) end
            end
            state[key] = value
            if not initializing then
                invalidate(self)
                if key == "Parent" or key == "Visible" or key == "Size" or key == "Name" or key == "LayoutOrder" then
                    invalidate(state.Parent)
                end
            end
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
    invalidate(state.Parent)
    return node
end

function methods:Clone(deep, parent)
    local m, props = meta[self], {}
    for key in pairs(defaults[m.kind]) do props[key] = self[key] end
    local node = create(m.kind, instancePrefix .. (#items + 1), self.Name, parent or self.Parent, props)
    meta[node].attributes = m.attributes
    if deep ~= false then
        for _, child in ipairs(self:GetChildren()) do child:Clone(true, node) end
    end
    return node
end

local navigation, onReturn, actions, businessIds = nil, nil, {}, {}
local animation, generation, deferred = nil, 0, nil
local function animate(panel, time, callback, open)
    assert(meta[panel] and not animation, "动画目标无效或忙碌")
    generation = generation + 1
    animation = { event = { node = meta[panel].id, time = time, open = open, token = generation }, finish = callback }
end
local preview, scene, scenarios = nil, nil, {}
local function copyData(value, path)
    local kind = type(value)
    if kind == "string" or kind == "boolean" or kind == "number" and math.abs(value) < math.huge then return value end
    assert(kind == "table" and not path[value], "场景只能使用无环数据")
    path[value] = true
    local result = {}
    for k, v in pairs(value) do
        assert(type(k) == "string" or type(k) == "number", "无效场景键")
        result[k] = copyData(v, path)
    end
    path[value] = nil
    return result
end
local function start(data)
    defaults = data.defaults
    instancePrefix = data.modal and data.name .. "-eggy-runtime-" or "eggy-runtime-"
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
        return create(kind, instancePrefix .. (#items + 1), kind, nil, descriptor)
    end
    local input = {}
    function input:ConvertUIToScreenPosition(p) return vector(p.x, canvas.y - p.y) end
    function input:ConvertScreenToUIPosition(p) return vector(p.x, canvas.y - p.y) end
    local services = { World = world, Players = { LocalPlayer = player }, UserInputService = input }
    function game:GetService(name) return assert(services[name], "Unsupported service: " .. name) end
    local env = {
        Enums = { EUIListviewGravity = { Left=0, Right=1, HorizontalCenter=2, Top=3, Bottom=4, VerticalCenter=5 },
            EUIAdaptMode = { None = 0, Absolute = 1, Percent = 2 }, EUIAnchorAdaptMode = { None = 0, Percent = 1 } },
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
    local anim = {}
    function anim:Show1(panel, time, callback) animate(panel, time, callback, true) end
    function anim:Close1(panel, callback, time) animate(panel, time, callback, false) end
    FX.Task = { Defer = function(_, callback) deferred = callback end }
    local modules = { ["client.Framework.Client.FClient"] = { UIAnim = anim }, ["common.Framework.FShared"] = FX, ["client.Framework.Client.Player.FCUICompClass"] = parent }
    function env.require(path) return assert(modules[path], "预览不支持该模块 " .. tostring(path)) end
    modules["client.UI.Generated.CUIView"] = assert(load([==[
-- UIEDITOR_SHARED_BASE
]==], "@CUIView", "t", setmetatable({ pcall = pcall }, { __index = env })))()
    if not data.source:find("client.UI.Generated.CUIView", 1, true) then
        env.require = nil
    else
        function world:CreateUnit()
            error(data.name .. " 禁止 CreateUnit，请使用隐藏模板 template:Clone(true, parent)", 2)
        end
    end
    local base = modules["client.UI.Generated.CUIView"]
    local emit = base.EmitUIAction
    function base:EmitUIAction(name, payload)
        if self._shown and not self._disposed then
            assert(#actions < 500, "单帧动作数量超限")
            actions[#actions+1] = {name=name, payload=copyData(payload or {}, {})}
        end
        return emit(self, name, payload)
    end
    local view = assert(load(data.source, "@interface", "t", env))(root)
    local owner
    if type(view) == "table" and view.Super == modules["client.UI.Generated.CUIView"] then
        assert(view.CanvasName == data.name, "页面画布名与文档不一致")
        root.Name = data.name
        local screen = { GetChildren = function() return { root } end }
        function manager:GetRootNode() return screen end
        owner = { GetPlayerNode = function() return player end, Params = data.params or {} }
        function owner:SetItemId(node, id)
            assert(meta[node] and (type(id) == "string" or type(id) == "number" or id == nil), "无效列表业务 ID")
            businessIds[meta[node].id] = id
        end
        function owner:OpenPage(name, params, callback)
            assert(type(name) == "string" and name:match("^[%w_]+$") and type(callback) == "function", "无效模拟页面请求")
            assert(not navigation and not onReturn, "已有待处理弹窗")
            if data.preflight then output("模拟导航", data.name, name); return end
            navigation = { name = name, params = copyData(params or {}, {}) }
            onReturn = callback
        end
        function owner:ReturnResult(value)
            assert(data.modal and not navigation, "没有调用页面或已经返回")
            navigation = { closed = true, value = copyData(value or {}, {}) }
        end
    end
    local integration = assert(load(data.integration, "@integration", "t", env))
    if not owner then
        assert(not data.preflight, "导出需要 CUIView 页面")
        integration(root, view)
        return
    end
    local Preview = integration()
    assert(type(Preview) == "table" and registry[Preview.ClassName] == Preview and Preview.Super == view,
        "模拟接入必须返回直接继承当前页面 View 的预览类")
    preview = Preview.New(owner)
    preview:OnReady()
    preview:Show()
    assert(preview._ready and preview._fresh and not preview._disposed, "模拟接入必须完成首次刷新")
    if preview.Scenarios ~= nil then
        assert(type(preview.Scenarios) == "table", data.name .. " Scenarios 无效")
        for name, value in pairs(preview.Scenarios) do
            assert(type(name) == "string" and name:match("%S") and type(value) == "table"
                and type(value.Config) == "table" and type(value.State) == "table", data.name .. " 场景无效 " .. tostring(name))
            scenarios[name] = copyData(value, {})
        end
    end
end

local events = { InputBegan = "OnTouchBegan", InputChanged = "OnTouchMoved", InputEnded = "OnTouchEnded" }
function dispatch(data)
    logs, scrolls, navigation, actions = {}, {}, nil, {}
    for _, item in ipairs(data.listOffsets or {}) do
        local node = byId[item.id]
        if node and meta[node].kind == "EUIListView" then meta[node].position = item.position end
    end
    if data.type == "start" then start(data)
    elseif data.type == "pageResult" then
        local callback = onReturn
        onReturn = nil
        if callback and not data.failed and preview and preview._shown and not preview._disposed then
            callback(data.value)
        end
    elseif data.type == "animationEnd" then
        if animation and animation.event.token == data.token then
            local finish = animation.finish
            animation = nil
            finish()
            if deferred then
                local callback = deferred
                deferred = nil
                callback()
            end
        end
    elseif data.type == "viewport" then
        -- The initial frame already uses the selected viewport. Preserve script movement on resize.
        for _, node in ipairs(root:GetChildren()) do
            local state = meta[node].state
            local x, y = state.Position.x, state.Position.y
            if node.LeftAdaptMode == 0 and node.RightAdaptMode == 0 and node.AnchorXAdaptMode == 0 then
                x = x + (data.width - canvas.x) / 2
            end
            if node.BottomAdaptMode == 0 and node.TopAdaptMode == 0 and node.AnchorYAdaptMode == 0 then
                y = y + (data.height - canvas.y) / 2
            end
            state.Position = vector(x, y)
        end
        canvas = vector(data.width, data.height)
        meta[root].dirty = true
    elseif data.type == "scene" then
        local value = copyData(assert(scenarios[data.name], "未知场景"), {})
        preview.Config, preview.State, scene = value.Config, value.State, data.name
        preview:RefreshUI()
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
        if changed then adapt(n); invalidate(n); m.dirty = nil end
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
    local names = {}
    for name in pairs(scenarios) do names[#names + 1] = name end
    table.sort(names)
    if preview and preview._disposed then animation = nil end
    return { nodes = nodes, logs = logs, scenes = names, scene = scene, scrolls = scrolls,
        animation = animation and animation.event, navigation = navigation, actions = actions, businessIds = businessIds }
end
