-- App-owned authoring host. Shared value constructors are prepended by Electron.
local document, definitions, ids, ui, imageAssets
local nextId = 0
local logs, operations = {}, 0
local function log(kind, ...)
    assert(#logs < 200, "Authoring log limit exceeded")
    local parts = {}
    for i = 1, select("#", ...) do parts[i] = tostring(select(i, ...)) end
    table.insert(logs, { kind = kind, message = table.concat(parts, "\t") })
end
local layoutChanged = false
local function invalidateLayout(scope)
    if scope == document then layoutChanged = true end
end
local function changed(scope)
    if scope then invalidateLayout(scope) end
    operations += 1
    assert(operations <= 5000, "Authoring operation limit exceeded")
end
local function newId()
    nextId += 1
    return assert(ids[nextId], "Node creation limit exceeded")
end
local function nodeScope(document, definitions)
local function get(id, node, parent)
    node = node or document.root
    if node.id == id then return node, parent end
    for _, child in ipairs(node.children) do
        local found, owner = get(id, child, node)
        if found then return found, owner end
    end
end
local function required(id)
    local node, parent = get(id)
    assert(node, "Unknown node ID: " .. tostring(id))
    return node, parent
end
local function snapshot(node)
    local result = clone(node)
    local _, parent = get(node.id)
    result.parentId = parent and parent.id or JSONNull
    return result
end
local nodes = {}
function nodes.get(id) return snapshot(required(id)) end
if definitions.UIList then
    function nodes.setTemplates(id, templateIds, counts)
        local node = required(id)
        assert(node.className == "UIList" and type(templateIds) == "table", "Expected UIList and template IDs")
        local preview = {}
        for key, count in pairs(counts or {}) do
            assert(table.find(templateIds, key) and type(count) == "number" and count >= 0 and count % 1 == 0, "Invalid template preview count")
        end
        for _, key in ipairs(templateIds) do
            required(key)
            preview[key] = counts and counts[key] or (node.miniList and node.miniList.previewCounts or {})[key] or 1
        end
        node.miniList = #templateIds > 0 and {templateNodeIds = clone(templateIds), previewCounts = preview} or nil
        changed(document)
    end
    function nodes.getList(id)
        local node = required(id)
        assert(node.className == "UIList", "Expected UIList")
        local p, templates = clone(node.properties), {}
        if p.ScrollType ~= "FLOW_HORIZONTAL" and p.ScrollType ~= "PAGINATION" then p.ColumnCount = 0 end
        if p.ScrollType ~= "FLOW_VERTICAL" and p.ScrollType ~= "PAGINATION" then p.LineCount = 0 end
        for _, key in ipairs(node.miniList and node.miniList.templateNodeIds or {}) do
            local target = required(key)
            local path = target.name
            while target.id ~= document.root.id do
                local _, parent = required(target.id)
                target = parent
                path = target.name .. "/" .. path
            end
            table.insert(templates, {id = key, path = path, count = (node.miniList.previewCounts or {})[key] or 1})
        end
        return {properties = clone(node.properties), effective = p, templates = templates}
    end
    function nodes.resetList(id)
        local node = required(id)
        assert(node.className == "UIList", "Expected UIList")
        for key, property in pairs(definitions.UIList.properties) do
            if not definitions.Frame.properties[key] then node.properties[key] = clone(property.value) end
        end
        changed(document)
    end
end

if definitions.EUIListView then
    function nodes.setTemplates(id, ids, counts)
        local node = required(id)
        assert(node.className == "EUIListView" and type(ids) == "table", "Expected EUIListView and template IDs")
        assert(counts == nil or type(counts) == "table", "Expected previewCounts")
        local preview, previous = {}, node.eggyList and node.eggyList.previewCounts or {}
        for i, key in pairs(ids) do
            assert(type(i) == "number" and i % 1 == 0 and i >= 1 and i <= #ids and type(key) == "string", "Invalid template array")
            required(key)
            assert(preview[key] == nil, "Duplicate template")
            preview[key] = previous[key] or 0
        end
        for key, value in pairs(counts or {}) do
            assert(preview[key] ~= nil and type(value) == "number" and value >= 0 and value <= 9007199254740991 and value % 1 == 0, "Invalid previewCounts")
            preview[key] = value
        end
        node.eggyList = #ids > 0 and {templateNodeIds = clone(ids), previewCounts = preview} or nil
        changed(document)
    end
    function nodes.getList(id)
        local node = required(id)
        assert(node.className == "EUIListView", "Expected EUIListView")
        local templates = {}
        for _, key in ipairs(node.eggyList and node.eggyList.templateNodeIds or {}) do
            local source, parent = required(key)
            local path = source.name
            while parent do
                path = parent.name .. "/" .. path
                source, parent = required(parent.id)
            end
            table.insert(templates, {id = key, path = path, count = (node.eggyList.previewCounts or {})[key] or 0})
        end
        return {properties = clone(node.properties), templates = templates}
    end
end
function nodes.children(id)
    local result = {}
    for _, node in ipairs(required(id).children) do table.insert(result, snapshot(node)) end
    return result
end
function nodes.find(options)
    options = options or {}
    assert(options.match == nil or options.match == "exact" or options.match == "contains", "Invalid match")
    assert(options.name == nil or type(options.name) == "string", "Invalid name")
    assert(options.className == nil or type(options.className) == "string", "Invalid className")
    assert(options.recursive == nil or type(options.recursive) == "boolean", "Invalid recursive")
    local result = {}
    local function visit(node, include)
        if include and (options.name == nil or (options.match == "contains" and string.find(node.name, options.name, 1, true)) or node.name == options.name)
            and (options.className == nil or node.className == options.className) then table.insert(result, snapshot(node)) end
        if options.recursive ~= false or not include then
            for _, child in ipairs(node.children) do visit(child, true) end
        end
    end
    visit(options.parentId and required(options.parentId) or document.root, options.parentId == nil and options.recursive ~= false)
    local offset, limit = options.offset or 0, options.limit or 50
    assert(type(offset) == "number" and offset >= 0 and offset <= 5000 and offset % 1 == 0, "Invalid offset")
    assert(type(limit) == "number" and limit >= 1 and limit <= 200 and limit % 1 == 0, "Invalid limit")
    local page = {}
    for i = offset + 1, math.min(#result, offset + limit) do table.insert(page, result[i]) end
    return { nodes = page, total = #result, nextOffset = offset + limit < #result and offset + limit or JSONNull }
end
function nodes.setProperties(id, properties)
    local node = required(id)
    assert(type(properties) == "table", "Expected properties table")
    for key, item in pairs(properties) do
        local definition = assert(definitions[node.className].properties[key], "Unsupported property: " .. key)
        if definition.kind == "enum" and valueTypes[item] then assert(valueTypes[item] == "EnumItem" and item.EnumType == key, "Wrong enum type") end
        local kind = valueTypes[item]
        if kind and definition.kind ~= "enum" then
            local expected = ({ udim = "UDim", udim2 = "UDim2", vector = "Vector2", color = "Color3" })[definition.kind]
            assert(kind == expected, "Wrong value type: " .. key)
        end
        local encoded = encode(item)
        if definition.kind == "udim" or definition.kind == "udim2" then
            local dimensions = definition.kind == "udim" and {encoded} or {encoded.x, encoded.y}
            for _, dimension in ipairs(dimensions) do
                assert(type(dimension.offset) == "number" and dimension.offset % 1 == 0,
                    node.name .. "." .. key .. " 的 Offset 必须是整数。")
            end
        end
        invalidateLayout(document)
        node.properties[key] = clone(encoded)
        if key == "Image" then node.imageAssetId = nil end
    end
    changed()
end
function nodes.create(className, options)
    options = options or {}
    for key in pairs(options) do
        assert(key == "parentId" or key == "name" or key == "properties", "Unsupported node option: " .. tostring(key))
    end
    local definition = assert(definitions[className], "Unsupported node type")
    assert(definition.category ~= "root", "Cannot create another root")
    local parent = required(options.parentId or document.root.id)
    local node = { id = newId(), name = options.name or className, className = className, properties = {}, children = {} }
    if className == "TextLabel" or className == "TextButton" then node.limitToTextSize = true end
    for key, property in pairs(definition.properties) do node.properties[key] = clone(property.value) end
    table.insert(parent.children, node)
    changed(document)
    if options.properties then nodes.setProperties(node.id, options.properties) end
    return snapshot(node)
end
function nodes.rename(id, name) required(id).name = name; changed() end
local function detach(node, parent)
    assert(parent, "Cannot remove or move root")
    for i, child in ipairs(parent.children) do if child == node then table.remove(parent.children, i); return end end
end
function nodes.remove(id)
    local node, parent = required(id)
    detach(node, parent); changed(document)
end
function nodes.reparent(id, parentId)
    local node, parent = required(id)
    local owner = required(parentId)
    assert(not get(parentId, node), "Hierarchy cycle")
    detach(node, parent); table.insert(owner.children, node); changed(document)
end
function nodes.duplicate(id, parentId)
    local node, parent = required(id)
    assert(parent, "Cannot duplicate root")
    local copied, ids, lists = clone(node), {}, {}
    local function assign(node)
        ids[node.id] = newId()
        node.id = ids[node.id]
        if node.miniList then table.insert(lists, node.miniList) end
        for _, child in ipairs(node.children) do assign(child) end
    end
    assign(copied)
    for _, list in ipairs(lists) do
        for i, key in ipairs(list.templateNodeIds) do
            if ids[key] then
                list.templateNodeIds[i] = ids[key]
                local counts = list.previewCounts
                if counts then counts[ids[key]], counts[key] = counts[key], nil end
            end
        end
    end
    copied.name ..= " 副本"
    table.insert((parentId and required(parentId) or parent).children, copied)
    changed(document); return snapshot(copied)
end
return table.freeze(nodes), required
end

local scripts = {}
function scripts.get(kind)
    assert(kind == "source" or kind == "integration", "Expected source or integration")
    return document.scripts[kind]
end
function scripts.set(kind, source)
    assert(kind == "source" or kind == "integration", "Expected source or integration")
    assert(type(source) == "string" and #source <= 1048576, "Invalid script source")
    document.scripts[kind] = source; changed()
end
local assets, required = {}, nil
function assets.apply(id, assetId, field)
    local node = required(id)
    local asset = assert(imageAssets[assetId], "Unknown image asset ID")
    assert(node.className == "ImageLabel" or node.className == "ImageButton", "Assets require an image node")
    node.imageAssetId = asset.id
    node.properties.Image = asset.robloxId
    node.properties.BackgroundTransparency = 1
    node.properties.ScaleType = asset.usage == "tile" and "Tile" or "Fit"
    if asset.usage == "tile" then node.properties.TileSize = {x={scale=0,offset=27},y={scale=0,offset=27}} end
    changed()
end
function assets.bind(id, assetId, options)
    local node = required(id)
    local asset = imageAssets[assetId]
    assert(asset and asset.eggy and assetId ~= "builtin:eggy:stud", "Expected a local Eggy image asset")
    assert(type(options) == "table" and type(options.key) == "string", "Expected an image attribute key")
    local bindings = node.assetBindings or {}
    for _, item in ipairs(bindings) do
        assert(item.key ~= options.key, "Image key already bound; unbind it first")
    end
    table.insert(bindings, {assetId=assetId, key=options.key, field=options.field})
    node.assetBindings = bindings
    changed()
end
function assets.unbind(id, key)
    local node = required(id)
    for i, item in ipairs(node.assetBindings or {}) do
        if item.key == key then
            table.remove(node.assetBindings, i)
            if #node.assetBindings == 0 then node.assetBindings = nil end
            changed()
            return
        end
    end
end
local skinList
local function skinApi(input)
    local api, contexts = {}, {}
    skinList = input.skins
    local function lookup(id)
        for _, skin in ipairs(skinList) do if skin.id == id then return skin end end
        error("Unknown skin: " .. tostring(id))
    end
    local function scope(root)
        local nodes, find = nodeScope({root=root}, input.skinDefinitions)
        return nodes, function(id, assetId)
            local node = find(id)
            assert(node.className == "ImageLabel" and imageAssets[assetId], "Expected ImageLabel and local asset ID")
            node.imageAssetId, node.properties.Image = assetId, ""
            changed()
        end
    end
    function api.get(id)
        local skin = lookup(id)
        if contexts[id] then return contexts[id] end
        local workspace = {id=newId(), children={}}
        local nodes, apply = scope(workspace)
        local ctx = {id=id, nodes=nodes, assets=table.freeze({apply=apply})}
        function ctx.setSource(name, rootId)
            for _, image in ipairs(skin.images) do assert(image.name ~= name, "Duplicate image name") end
            for i, root in ipairs(workspace.children) do
                if root.id == rootId then
                    local image = {id=newId(), name=name, root=table.remove(workspace.children, i)}
                    table.insert(skin.images, image)
                    changed()
                    return image.id
                end
            end
            error("Expected an independent skin root")
        end
        function ctx.getSource(imageId)
            for _, image in ipairs(skin.images) do
                if image.id == imageId then
                    local scoped, bind = scope(image.root)
                    return {id=image.id, rootId=image.root.id, name=image.name, nodes=scoped, assets={apply=bind}}
                end
            end
            error("Unknown skin image")
        end
        function ctx.images()
            local result = {}
            for _, image in ipairs(skin.images) do table.insert(result, {id=image.id, name=image.name}) end
            return result
        end
        function ctx.rename(name) skin.name = name; changed() end
        function ctx.removeSource(imageId)
            local refs = api.getBindings(id, true)
            assert(refs.complete, "Incomplete reference scan")
            for _, row in ipairs(refs.uses) do
                for _, item in ipairs(row.binding.images) do
                    assert(item.imageId ~= imageId, "Image in use: " .. row.path .. " / " .. item.key)
                end
            end
            for i, image in ipairs(skin.images) do
                if image.id == imageId then table.remove(skin.images, i); changed(); return end
            end
            error("Unknown skin image")
        end
        contexts[id] = table.freeze(ctx)
        return contexts[id]
    end
    function api.create(options)
        local skin = {format="ui-skin", version=1, id=newId(), name=options.name, size={width=options.width, height=options.height}, images={}}
        table.insert(skinList, skin)
        changed()
        return api.get(skin.id)
    end
    function api.list(options)
        options = options or {}
        local offset, limit = options.offset or 0, options.limit or 50
        assert(offset >= 0 and offset % 1 == 0 and limit >= 1 and limit <= 200 and limit % 1 == 0, "Invalid skin page")
        local result, total = {}, 0
        for _, skin in ipairs(skinList) do
            if not options.name or string.find(skin.name, options.name, 1, true) then
                total += 1
                if total > offset and #result < limit then table.insert(result, {id=skin.id, name=skin.name, size=clone(skin.size), count=#skin.images}) end
            end
        end
        return {skins=result, total=total, nextOffset=offset + limit < total and offset + limit or JSONNull}
    end
    function api.setRole(id, role)
        local node = required(id)
        assert(node.className == "ImageLabel" or node.className == "EUIImage", "Expected an image")
        assert(role == nil or role == "icon", "Expected icon or nil")
        node.editorRole = role
        changed()
    end
    function api.getBinding(id)
        local binding = required(id).skinBinding
        if binding then return clone(binding) end
    end
    function api.getBindings(id, includeSaved)
        lookup(id)
        local uses = {}
        for _, row in ipairs(input.uses) do
            if row.binding.skinId == id and (includeSaved or row.file ~= input.boundFile) then
                local saved = clone(row)
                saved.sizeAvailable = saved.size ~= nil
                table.insert(uses, saved)
            end
        end
        local function visit(node, path)
            if node.skinBinding and node.skinBinding.skinId == id then
                local size = not layoutChanged and input.sizes[node.id] or nil
                table.insert(uses, {documentId=document.id, nodeId=node.id, path=path, size=size and clone(size),
                    sizeAvailable=size ~= nil, working=true, binding=clone(node.skinBinding)})
            end
            for _, child in ipairs(node.children) do visit(child, path .. " / " .. child.name) end
        end
        visit(document.root, document.name)
        return {uses=uses, complete=#input.errors == 0, errors=clone(input.errors)}
    end
    function api.bind(id, skinId, images)
        local ctx = api.get(skinId)
        for _, item in ipairs(images) do ctx.getSource(item.imageId) end
        required(id).skinBinding = {skinId=skinId, images=clone(images)}
        changed()
    end
    function api.unbind(id)
        local node = required(id)
        if node.skinBinding then node.skinBinding = nil; changed() end
    end
    function api.remove(id)
        local refs = api.getBindings(id, true)
        assert(refs.complete, "Incomplete reference scan")
        if refs.uses[1] then error("Skin in use: " .. refs.uses[1].path) end
        for i, skin in ipairs(skinList) do
            if skin.id == id then table.remove(skinList, i); changed(); return end
        end
    end
    function api.duplicate(id, name)
        local skin, mapping = clone(lookup(id)), {}
        skin.id, skin.name = newId(), name
        local function assign(node)
            node.id = newId()
            for _, child in ipairs(node.children) do assign(child) end
        end
        for _, image in ipairs(skin.images) do
            local old = image.id
            image.id = newId()
            mapping[old] = image.id
            assign(image.root)
        end
        table.insert(skinList, skin)
        changed()
        return api.get(skin.id), mapping
    end
    return table.freeze(api)
end
local host = {}
host.print = function(...) log("output", ...) end
host.warn = function(...) log("warning", ...) end
function host.initialize(input)
    document, definitions, ids = input.document, input.definitions, input.ids
    local nodes
    nodes, required = nodeScope(document, definitions)
    imageAssets = {}
    for _, asset in ipairs(input.assets or {}) do imageAssets[asset.id] = asset end
    local enums = table.clone(definitions)
    for name, definition in pairs(input.skinDefinitions or {}) do enums[name] = definition end
    for _, definition in pairs(enums) do
        for key, property in pairs(definition.properties) do
            if property.kind == "enum" and not Enum[key] then
                local items = {}
                for _, name in ipairs(property.choices) do items[name] = value("EnumItem", { Name = name, EnumType = key }) end
                Enum[key] = table.freeze(items)
            end
        end
    end
    local assetApi = input.projectType == "eggy" and {bind=assets.bind, unbind=assets.unbind} or {apply=assets.apply}
    ui = table.freeze({ projectType = input.projectType, capabilities = input.capabilities, root = table.freeze({ id = document.root.id }), nodes = nodes, scripts = table.freeze(scripts), assets = table.freeze(assetApi), skins = input.skins and skinApi(input) })
    host.globals = { ui = ui, UDim = table.freeze(UDim), UDim2 = table.freeze(UDim2), Vector2 = table.freeze(Vector2), Color3 = table.freeze(Color3), Enum = table.freeze(Enum), typeof = function(item) return valueTypes[item] or type(item) end }
    return true
end
function host.output() return { document = document, skins = skinList, operations = {}, disabled = {}, logs = logs, operationCount = operations } end
return host
