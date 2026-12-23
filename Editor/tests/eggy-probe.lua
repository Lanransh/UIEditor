-- Temporary SE client playtest. End the playtest to discard the probe.
local world = game:GetService("World")
local manager = game:GetService("Players").LocalPlayer.PlayerGui.EuiManager
local root = manager:GetRootNode()
local input = game:GetService("UserInputService")
local res = manager:GetDeviceResolution()
local v = Vector2.New
local function log(...) print("UIE_SE_CHECK", ...) end
log("size", res.x, res.y)
if input.InputBegan then input.InputBegan:Connect(function(_, processed) log("input", processed) end) end
local function box(name, x, z, swallow, drag, touch)
    local p = v(res.x * x, res.y * .5)
    local screen = input:ConvertUIToScreenPosition(p)
    local n = world:CreateUnit("EUITextLabel", {
        Parent = root, Name = name, Text = name, FontSize = 36, Position = p,
        Size = v(res.x * .16, res.y * .18), Anchor = v(.5,.5), LocalZOrder = z,
        TouchEnabled = touch, SwallowTouchEnabled = swallow, TouchDragEnabled = drag,
    })
    log(name, screen.x, screen.y, n.LocalZOrder, n.TouchEnabled, n.SwallowTouchEnabled, n.TouchDragEnabled)
    n.OnTouchBegan:Connect(function() log(name, "begin") end)
    n.OnTouchMoved:Connect(function(e) log(name, "move", e.MovedPosition.x, e.MovedPosition.y, n.Position.x, n.Position.y) end)
    n.OnTouchEnded:Connect(function() log(name, "end", n.Position.x, n.Position.y) end)
    n.OnClicked:Connect(function() log(name, "click") end)
end
for i, name in ipairs({"Block", "Pass", "Off", "Drag"}) do
    local x = i * .2
    box(name, x, 30002, i ~= 2, i == 4, i ~= 3)
    if i < 4 then box("Lower"..i, x, 30001, i ~= 2, false, true) end
end
log("ready")
