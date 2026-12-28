// Keep the Lua environment free of JS references. Only plain data crosses the worker boundary.
export const editorApi = String.raw`
local function send(op, ...)
    return call("script", nil, op, ...)
end
local editor = {}
env.editor, env.ui = editor, nil
env.print = function(...) local t = {} for i=1,select("#",...) do t[i]=tostring(select(i,...)) end send("print",table.concat(t," ")) end
env.UDim = {new=function(scale, offset) return {scale=scale,offset=offset} end}
env.UDim2 = {
    new=function(sx,ox,sy,oy) return {x=env.UDim.new(sx,ox),y=env.UDim.new(sy,oy)} end,
    fromScale=function(x,y) return env.UDim2.new(x,0,y,0) end,
    fromOffset=function(x,y) return env.UDim2.new(0,x,0,y) end
}
env.Vector2 = {new=function(x,y) return {x=x,y=y} end}
env.Color3 = {fromHex=function(hex) return hex end,fromRGB=function(r,g,b) return string.format("#%02x%02x%02x",r,g,b) end}

local ids = {}
local function target(v) return ids[v] or v end
local function node(ref)
    if not ref then return nil end
    local n = {}
    ids[n] = ref
    local function action(method,...) return send("node",ref,method,...) end
    function n:id() return ref.id end
    for method in ("name rect get properties set rename moveTo delete tree"):gmatch("%S+") do
        n[method] = function(self,...) if method=="moveTo" then return action(method,assert(ids[(...)],"parent handle required")) end return action(method,...) end
    end
    if ref.image then function n:setImage(key,field) return action("setImage",key or false,field) end end
    for method in ("parent find create clone insertStyle"):gmatch("%S+") do
        n[method] = function(self,...) return node(action(method,...)) end
    end
    for method in ("children descendants"):gmatch("%S+") do
        n[method] = function(self) local list=action(method) for i,v in ipairs(list) do list[i]=node(v) end return list end
    end
    return n
end

local views = {}
local function ui(name)
    local view = {}
    views[view] = name
    local function action(method,...) return send("ui",name,method,...) end
    function view:author(source,options) return action("author",source,options) end
    for method in ("state resolution document new open fromTemplate reload save saveAs close destroy undo redo getScript setScript export tree getImage getImages removeImage resources run stop reset logs errors wait down move up drag"):gmatch("%S+") do
        view[method]=function(self,...) return action(method,...) end
    end
    for method in ("root get find create"):gmatch("%S+") do
        view[method]=function(self,...) return node(action(method,...)) end
    end
    function view:screenshot(label,format,size)
        assert(size==nil or size=="preview" or size=="full", 'use ui:screenshot("label","png","full") or omit size')
        return action("screenshot",label or "",format or "auto",size or "preview")
    end
    function view:findAll(filter)
        assert(filter == nil or type(filter) == "table", 'use ui:findAll({name="UpgradeBtn",className="EUIButton"}) or ui:find("UpgradeBtn")')
        local keys = {name=true,className=true,parentId=true,recursive=true,match=true}
        for key in pairs(filter or {}) do
            assert(keys[key], "unknown findAll filter: "..tostring(key)..", use name/className/parentId/recursive/match")
        end
        local list=action("findAll",filter)
        for i,v in ipairs(list) do list[i]=node(v) end
        return list
    end
    for method in ("click hover scroll"):gmatch("%S+") do
        view[method]=function(self,v,...) return action(method,target(v),...) end
    end
    function view:drag(opts)
        local drag = {}
        for k,v in pairs(opts) do drag[k]=target(v) end
        return action("drag",drag)
    end
    function view:waitFor(v,seconds) return node(action("waitFor",target(v),seconds)) end
    function view:edit(label,fn,opts)
        action("begin",label,opts)
        fn()
        return action("commit")
    end
    function view:setImage(key,src,size)
        if type(src) ~= "function" then return action("setImage",key,src,size) end
        action("beginImage",key)
        local canvas = {create=function(self,...) return node(action("layer",...)) end}
        local result=table.pack(src(canvas))
        assert(result.n==1 and ids[result[1]],"return one drawable node")
        return action("finishImage",ids[result[1]],size)
    end
    function view:editImage(key,fn)
        local root=action("beginImage",key,true)
        fn(node(root))
        return action("finishImage",root)
    end
    function view:editSharedImage(key,fn,output)
        local root=action("beginShared",key,output)
        fn(node(root))
        return action("finishImage",root)
    end
    return view
end
editor.ui = ui("main")
function editor.compare(source,target,options)
    assert(views[source] and views[target], "editor.compare(sourceUI,targetUI[,options])")
    assert(options == nil or type(options) == "table", "compare options must be a table")
    return send("compare",views[source],views[target],options)
end
function editor.createUI(name,opts) send("createUI",name,opts) return ui(name) end
function editor.getUI(name) if send("getUI",name) then return ui(name) end end
for method in ("state diagnostics help listUIs"):gmatch("%S+") do
    editor[method]=function(...) return send(method,...) end
end
local namespaces={
    project="current list open capabilities",
    documents="list rename delete",
    assets="folders list search get preview import configure copy",
    templates="list get preview",
    styles="list get preview save",
    images="list get preview references delete conflicts"
}
for group,methods in pairs(namespaces) do
    editor[group]={}
    for method in methods:gmatch("%S+") do
        editor[group][method]=function(...)
            if group=="styles" and method=="save" then
                local name,n=...
                return send("library",group,method,name,assert(ids[n],"node required"))
            end
            return send("library",group,method,...)
        end
    end
end
`;
