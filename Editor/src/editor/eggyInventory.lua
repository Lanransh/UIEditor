-- SE client sample. Items and history exist only for the lifetime of this UI.
local world = game:GetService("World")
local manager = game:GetService("Players").LocalPlayer.PlayerGui.EuiManager
local root = manager:GetRootNode()
local res = manager:GetDeviceResolution()
local v, rgb = Vector2.New, Color.New
local scale = math.min(res.x / 1280, res.y / 720)
local white, muted = rgb(241,248,255,255), rgb(157,180,211,255)
local mint, gold = rgb(92,243,209,255), rgb(255,208,105,255)
local navy, tile = rgb(17,27,52,255), rgb(33,49,81,255)
local function make(kind, parent, name, x, y, w, h, props)
    props.Name, props.Parent = name, parent
    props.Position, props.Size, props.Anchor = v(x,y), v(w,h), v(.5,.5)
    return world:CreateUnit(kind, props)
end
local function box(parent, name, x, y, w, h, color)
    return make("EUIImage", parent, name, x,y,w,h, {Image="official://image/11017", Color=color})
end
local function label(parent, name, x,y,w,h, text, size, color, gradient)
    local props = {Text=text, FontSize=size, TextColor=color, TextHorizontalAlignment=1, TextVerticalAlignment=1}
    if gradient then
        props.GradientEnabled, props.GradientAngle, props.GradientColors = true, 0, gradient
    end
    return make(gradient and "EUISimpleRichTextLabel" or "EUITextLabel", parent, name, x,y,w,h, props)
end

local board = make("EUILayout", root, "MineralBag", res.x/2,res.y/2,1200,640,
    {Scale=v(scale,scale), LocalZOrder=30000, TouchEnabled=true, SwallowTouchEnabled=true})
box(board,"Background",600,320,1200,640,navy)
box(board,"Accent",600,637,1200,6,mint)
label(board,"Title",158,575,280,80,"星矿背包",54,white,{white,mint})
label(board,"Capacity",680,575,150,50,"08 / 12",30,mint)
box(board,"Rule",390,525,700,2,tile)
box(board,"HistoryPanel",965,320,390,566,rgb(24,38,66,255))
label(board,"HistoryTitle",965,555,350,58,"拾取与移动记录",32,white,{white,gold})
local list = make("EUIListView", board, "History",965,291,350,430,
    {ScrollDirection=1, ScrollEnabled=true, ItemsMargin=8, ClippingEnabled=true, TouchEnabled=true})
local rows, history = {}, {}
for i=1,10 do
    local row = box(list,"Line"..i,0,0,350,64,tile)
    rows[i] = label(row,"Entry",175,32,346,56,"",23,i==1 and mint or white)
end
local function record(message)
    table.insert(history,1,message)
    history[11] = nil
    for i,row in ipairs(rows) do row.Text = history[i] or "" end
    print("BAG_LOG",message)
end
label(board,"Help",390,49,700,48,"拖动矿石换位  ·  点按查看数量",24,muted)
local function center(i)
    return v(121+179*((i-1)%4), 438-142*math.floor((i-1)/4))
end
local slots = {}
for i=1,12 do
    local p = center(i)
    local cell = box(board,"Slot"..i,p.x,p.y,163,126,tile)
    label(cell,"Index",81,63,110,56,string.format("%02d",i),30,muted)
end
local function snap(item, index)
    item.slot, slots[index] = index, item
    item.node.Position = center(index)
end
local function mineral(i, name, count, color)
    local p = center(i)
    local card = make("EUILayout",board,"Mineral"..i,p.x,p.y,163,126,
        {TouchEnabled=true, TouchDragEnabled=true, SwallowTouchEnabled=true, LocalZOrder=5})
    local item = {node=card}
    snap(item,i)
    box(card,"Face",81,63,163,126,tile)
    box(card,"Edge",81,3,163,6,color)
    box(card,"Crystal",81,80,48,48,color).Rotation=45
    box(card,"Facet",81,87,25,25,white).Rotation=45
    label(card,"Count",138,103,50,35,"×"..count,20,muted)
    label(card,"Name",81,26,160,40,name,24,white)
    card.OnTouchBegan:Connect(function() card.LocalZOrder=50 end)
    card.OnTouchEnded:Connect(function()
        local pos, source = card.Position, item.slot
        card.LocalZOrder=5
        for target=1,12 do
            local c=center(target)
            if math.abs(c.x-pos.x)<=81 and math.abs(c.y-pos.y)<=63 then
                if target~=source then
                    local other=slots[target]
                    slots[source]=nil
                    if other then snap(other,source) end
                    snap(item,target)
                    record(string.format("%s  %02d → %02d  %s",name,source,target,other and "交换" or "移动"))
                    return
                end
                break
            end
        end
        snap(item,source)
    end)
    card.OnClicked:Connect(function() record(name.."  ·  持有 "..count.." 枚") end)
    record("拾取  "..name.."  × "..count)
end
mineral(1,"青晶",8,mint)
mineral(2,"琥珀",3,gold)
mineral(3,"紫萤",5,rgb(187,145,255,255))
mineral(4,"赤玉",2,rgb(255,117,117,255))
mineral(5,"蓝砂",7,rgb(91,164,255,255))
mineral(6,"月石",4,rgb(192,212,244,255))
mineral(7,"蔷薇石",6,rgb(250,139,206,255))
mineral(8,"春芽石",9,rgb(163,224,119,255))
print("BAG_READY",scale)
