local nodes, messages, requests, instance, viewName, serial, data
local animation, scene, navigation, receive
local previewAPI = {}
function previewAPI:Open(name,payload,callback)
    assert(not navigation and not receive and type(name) == "string", "Invalid Preview:Open")
    assert(callback == nil or type(callback) == "function", "Invalid Preview callback")
    navigation = {name=name,payload=payload}
    receive = callback
end
function previewAPI:Return(payload)
    assert(not navigation,"Duplicate Preview:Return")
    navigation = {payload=payload,close=true}
    instance:Hide()
end
local anim = {}
function anim:Show1(node, duration, callback)
    animation = {node=node, duration=duration, elapsed=0, callback=callback, opening=true}
end
function anim:Close1(node, callback, duration)
    animation = {node=node, duration=duration, elapsed=0, callback=callback, opening=false}
end
local function tick(seconds)
    if animation then
        animation.elapsed = animation.elapsed + seconds
        if animation.elapsed >= animation.duration then
            local finish = animation.callback
            animation = nil
            finish()
        end
    end
    if instance then instance:OnUpdate(seconds) end
end
local function output(...)
    local parts = {}
    for i = 1, select("#", ...) do parts[i] = tostring(select(i, ...)) end
    if #messages < 500 then messages[#messages+1] = table.concat(parts, " ") end
end

local function signal()
    local listeners = {}
    local event = {}
    function event:Connect(fn)
        assert(type(fn) == "function", "Expected callback")
        local connection = {}
        listeners[connection] = fn
        function connection:Disconnect() listeners[self] = nil end
        return connection
    end
    return event, function(...)
        for _, fn in pairs(listeners) do fn(...) end
    end
end

local info = setmetatable({}, {__mode = "k"})
local methods, meta = {}, {}
function meta:__index(key)
    if key == "Parent" then return info[self].parent end
    return methods[key]
end
function meta:__newindex(key, value)
    if key ~= "Parent" then rawset(self,key,value) return end
    local rec = info[self]
    assert(not rec.dead and self ~= nodes[1], "Invalid Parent")
    if value then
        assert(info[value] and not info[value].dead, "Invalid Parent")
        assert(not info[value].virtual or rec.managed, value.Name .. ": SetVirtual 与手动条目冲突")
        local parent = value
        while parent do
            assert(parent ~= self, "Cyclic Parent")
            parent = parent.Parent
        end
    end
    if rec.parent then
        local siblings = info[rec.parent].children
        for i,v in ipairs(siblings) do if v == self then table.remove(siblings,i) break end end
    end
    rec.parent = value
    if value then table.insert(info[value].children,self) end
end

local function create(index, source)
    local item = data.nodes[source]
    local node = setmetatable({Name=item.name, Visible=item.visible, Title=item.text, Icon=item.icon}, meta)
    local rec = {index=index, source=source, children={}}
    info[node], nodes[index] = rec, node
    if item.button then
        node.Enabled = true
        node.Click, rec.click = signal()
    end
    if item.list then
        node.NotifyItemRegister, rec.register = signal()
        node.NotifyItemRefresh, rec.refresh = signal()
    end
    return node
end

function methods:GetChildren()
    return {table.unpack(info[self].children)}
end
function methods:FindFirstChild(name)
    for _,child in ipairs(info[self].children) do if child.Name == name then return child end end
end
function methods:WaitForChild(name)
    return assert(self:FindFirstChild(name), self.Name .. " missing child: " .. name)
end
function methods:Clone()
    serial = serial + 1
    local node = create(serial,info[self].source)
    node.Name, node.Visible, node.Title, node.Enabled, node.Icon = self.Name, self.Visible, self.Title, self.Enabled, self.Icon
    for _,key in ipairs({"Position","Size","FillColor"}) do
        local value = self[key]
        if type(value) == "table" then
            local copy = {}
            for k,v in pairs(value) do copy[k] = v end
            node[key] = copy
        else
            node[key] = value
        end
    end
    for _,child in ipairs(info[self].children) do
        local copy = child:Clone()
        copy.Parent = node
    end
    return node
end
function methods:Destroy()
    local rec = info[self]
    if rec.dead then return end
    self.Parent = nil
    for _,child in ipairs(self:GetChildren()) do child:Destroy() end
    nodes[rec.index], rec.dead = nil, true
end

local function listItems(rec)
    local items = {}
    for _,child in ipairs(rec.children) do
        if not data.nodes[info[child].source].component then items[#items+1] = child end
    end
    return items
end
function methods:SetVirtual(template)
    local rec = info[self]
    assert(rec.refresh and not rec.virtual and #listItems(rec) == 0, self.Name .. ": SetVirtual 与已有条目或重复初始化冲突")
    assert(template ~= self and template.Parent == self.Parent and not template.Visible, self.Name .. ": SetVirtual 需要同级隐藏模板")
    rec.virtual, rec.total = template, 0
end
function methods:SetVirtualAndLoop() error(self.Name .. ": 不支持 SetVirtualAndLoop") end
function methods:SetVirtualItemNum(n)
    local rec = info[self]
    assert(rec.virtual and math.type(n) == "integer" and n >= 0, self.Name .. ": SetVirtualItemNum 无效")
    rec.total, rec.dirty = n, true
end
local function populate(list, indices)
    local rec = info[list]
    local items = listItems(rec)
    for i = #items, #indices+1, -1 do items[i]:Destroy() end
    for i,index in ipairs(indices) do
        local node = items[i]
        if not node then
            node = rec.virtual:Clone()
            info[node].managed = true
            node.Visible, node.Parent = true, list
            rec.register(node,index)
        end
        if rec.dirty or info[node].logical ~= index then
            info[node].logical = index
            rec.refresh(node,index)
        end
    end
    rec.dirty = false
end
for _,method in ipairs({"Top","Bottom","Left","Right","View","PercentX","PercentY"}) do
    methods["ScrollTo"..method] = function(self, value, ani, first)
        assert(info[self].refresh, "Expected UIList")
        table.insert(requests,{index=info[self].index, method=method, value=value, ani=ani, first=first})
    end
end

local function start()
    nodes, serial = {}, #data.nodes
    for i in ipairs(data.nodes) do create(i,i) end
    for i,item in ipairs(data.nodes) do
        for _,child in ipairs(item.children) do nodes[child].Parent = nodes[i] end
    end
    local root, loader, classes = nodes[1], {}, {}
    function loader:Here(node,path)
        for part in path:gmatch("[^.]+") do node = node:WaitForChild(part) end
        return node
    end
    function loader:PlayerGui(name)
        local base,path = name:match("^([^.]+)%.?(.*)$")
        assert(base == data.name or base == root.Name, "Unknown Mini UI: "..name)
        return self:Here(root,path)
    end
    local function class(name, base)
        if type(base) == "string" then base = assert(classes[base], "Missing base: "..base) end
        assert(not classes[name], "Duplicate class: "..name)
        local c = setmetatable({Super=base,__name=name,__base=base},{__index=base})
        classes[name], c.__index = c, c
        function c.New(...)
            local o = setmetatable({},c)
            o:Ctor(...)
            return o
        end
        return c
    end
    local parent = class("FCUICompClass")
    function parent:Ctor(owner) self.owner = owner end
    function parent:Dtor() end
    local env = {
        Vector2={new=function(x,y) return {x=x,y=y} end},
        _VERSION=_VERSION, FC={UIAnim=anim}, FX={Loader=loader,Class=class,GetClass=function(name) return classes[name] end,Preview=previewAPI},
        print=output, assert=assert, error=error, pcall=pcall, ipairs=ipairs, pairs=pairs, next=next, select=select,
        tonumber=tonumber, tostring=tostring, type=type, math=math, string=string, table=table, utf8=utf8, setmetatable=setmetatable,
    }
    env._G = env
    local function execute(code,name,...)
        local chunk = assert(load(code,name,"t",env))
        return chunk(...)
    end
    local base = execute(data.base,"@CUIView")
    local view = execute(data.source,"@interface",root)
    if type(view) == "table" and view.Super == base then
        viewName = view.__name
        assert(classes[viewName] == view, "Expected registered View")
        view.ScreenGuiName = data.name
        local preview = execute(data.integration,"@integration")
        assert(type(preview) == "table" and preview.Super == view and classes[preview.__name] == preview, "Preview 必须继承 "..viewName)
        instance = preview.New({})
        -- A modal's initial render can depend on data supplied only by its caller.
        if data.verify and instance.OnOpen then return end
        scene = instance.InitialScene
        if scene then instance.Scenes[scene](instance) end
        if instance.OnOpen then instance:OnOpen(data.payload) end
        instance:OnReady()
        instance:Show()
    elseif data.strict then
        error("交互脚本需返回继承 CUIView 的 View，请迁移旧脚本")
    elseif not data.defaultIntegration then
        execute(data.integration,"@integration",root,view)
    end
end

function dispatch(input)
    messages, requests = {}, {}
    navigation = nil
    if input.type == "start" then
        data = input
        start()
    elseif input.type == "open" then
        if instance.OnOpen then instance:OnOpen(input.payload) end
        instance.fresh = false
        instance:Show()
    elseif input.type == "return" then
        local callback = receive
        receive = nil
        if callback then callback(input.payload) end
    elseif input.type == "miniTick" then
        tick(input.seconds)
    elseif input.type == "miniScene" then
        scene = input.name
        instance.Scenes[scene](instance)
        instance:RefreshUI()
    elseif input.type == "event" then
        local rec = info[nodes[input.index]]
        if rec and rec.click and nodes[input.index].Enabled then rec.click() end
    elseif input.type == "set" then
        nodes[input.index][input.key] = input.value
    elseif input.type == "populate" then
        for _,row in ipairs(input.lists) do populate(nodes[row.index],row.indices) end
    elseif input.type == "show" or input.type == "hide" then
        if not instance then nodes[1].Visible = input.type == "show"
        elseif input.type == "show" then instance:Show() else instance:Hide() end
    elseif input.type == "stop" then
        if instance then instance:Dtor() end
        return {}
    end
    local values, bytes = {}, 0
    for _,msg in ipairs(messages) do bytes = bytes + #msg end
    local function visit(node,parent,depth)
        local rec = info[node]
        assert(depth <= 64 and #values < 5000, "Mini node limit exceeded")
        assert(type(node.Visible) == "boolean" and type(node.Name) == "string", "Invalid Visible or Name")
        assert(not rec.click or type(node.Enabled) == "boolean", "Enabled requires a boolean")
        assert(node.Title == nil or type(node.Title) == "string", "Title requires a string")
        assert(node.Icon == nil or type(node.Icon) == "string", "Icon requires a string")
        bytes = bytes + #(node.Title or "") + #node.Name + #(node.Icon or "")
        assert(bytes <= 8388608, "Mini Lua output exceeds 8 MiB")
        local dx
        if animation and node == animation.node then
            local t = animation.elapsed / animation.duration
            dx = math.floor(1200 * (animation.opening and -(1-t)^2 or t^2))
        end
        values[#values+1] = {index=rec.index, source=rec.source, parent=parent, name=node.Name, dx=dx,
            visible=node.Visible, enabled=not rec.click or node.Enabled, text=node.Title, icon=node.Icon,
            position=node.Position, size=node.Size, fill=node.FillColor,
            template=rec.virtual and info[rec.virtual].source, total=rec.total, logical=rec.logical, dirty=rec.dirty}
        for _,child in ipairs(rec.children) do visit(child,rec.index,depth+1) end
    end
    visit(nodes[1],nil,0)
    local scenes = {}
    for key,fn in pairs(instance and instance.Scenes or {}) do
        assert(type(key) == "string" and type(fn) == "function", "Invalid Preview.Scenes")
        table.insert(scenes,key)
    end
    table.sort(scenes)
    return {nodes=values,logs=messages,requests=requests,view=viewName,scenes=scenes,scene=scene,navigation=navigation,
        animating=animation ~= nil, accepting=not instance or instance.wanted and instance.shown or false}
end
