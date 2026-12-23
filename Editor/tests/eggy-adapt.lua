-- Run as SE client or UIEditor interaction script.
local manager = game:GetService("Players").LocalPlayer.PlayerGui.EuiManager
local world, v = game:GetService("World"), Vector2.New
local edge, anchor = Enums.EUIAdaptMode, Enums.EUIAnchorAdaptMode
local size = manager:GetDeviceResolution()
local function panel(name, width, height, visible)
    local parent = world:CreateUnit("EUILayout", {
        Parent=manager:GetRootNode(), Name=name, Size=v(width,height), Position=v(size.x/2,size.y/2),
        LocalZOrder=30001, Visible=visible,
    })
    local function add(id, text, color, rules)
        rules.Parent, rules.Name, rules.Size = parent, id, v(320,100)
        rules.Anchor, rules.Image, rules.Color = v(.5,.5), "official://image/11017", color
        local n = world:CreateUnit("EUIImage", rules)
        world:CreateUnit("EUITextLabel", {
            Parent=n, Name="Caption", Text=text, TextColor=Color.New(255,255,255,255), FontSize=38,
            Size=v(320,90), Anchor=v(.5,.5), TextHorizontalAlignment=1, TextVerticalAlignment=1,
            AnchorXAdaptMode=anchor.Percent, AnchorXAdaption=50, AnchorYAdaptMode=anchor.Percent, AnchorYAdaption=50,
        })
        print("ADAPT", name, id, n.Position.x, n.Position.y, n.Size.x, n.Size.y)
    end
    add("Left","金币  2,480",Color.New(30,50,91,255),{
        LeftAdaptMode=edge.Absolute, LeftAdaption=60, TopAdaptMode=edge.Absolute, TopAdaption=180 })
    add("Right","任务",Color.New(17,113,109,255),{
        RightAdaptMode=edge.Percent, RightAdaption=10, TopAdaptMode=edge.Absolute, TopAdaption=180 })
    add("Center","背包",Color.New(113,70,181,255),{
        AnchorXAdaptMode=anchor.Percent, AnchorXAdaption=50, AnchorYAdaptMode=anchor.Percent, AnchorYAdaption=50 })
    add("Stretch","快捷栏",Color.New(34,67,103,255),{
        LeftAdaptMode=edge.Absolute, LeftAdaption=60, RightAdaptMode=edge.Percent, RightAdaption=10,
        BottomAdaptMode=edge.Percent, BottomAdaption=20 })
end
panel("Design",1920,1080,false)
panel("Wide",2340,1080,false)
panel("Device",size.x,size.y,true)
