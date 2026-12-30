import { projectStrategy } from './roblox';
import { dim2, type UINode } from '../shared/uiDocument';

export function miniRewardExample(count = 9) {
  const strategy = projectStrategy('mini');
  const doc = strategy.createDocument('OnlineRewardUI');
  function add(parent:UINode, type:string, name:string, x:number, y:number, w:number, h:number, background:string, text?:string) {
    const node = strategy.createNode(type);
    node.name = name;
    Object.assign(node.properties,{ Position:dim2(x,y), Size:dim2(w,h), BackgroundColor3:background });
    if (text !== undefined) Object.assign(node.properties,{ Text:text, TextColor3:'#ffffff', BackgroundTransparency:type === 'TextLabel' ? 1 : 0 });
    if (type === 'TextLabel') node.properties.IsAutoSize = 'SHRINK';
    parent.children.push(node);
    return node;
  }
  const panel = add(doc.root,'Frame','PopupPanelImg',228,142,824,436,'#152441');
  const heading = add(panel,'TextLabel','Heading',30,12,660,42,'#152441','在线奖励');
  heading.properties.TextXAlignment = 'Left';
  add(panel,'TextButton','CloseBtn',734,14,58,36,'#a24461','关闭');
  const list = add(panel,'UIList','RewardList',32,62,761,351,'#152441');
  Object.assign(list.properties,{ScrollType:'FLOW_HORIZONTAL',ColumnCount:4,ColumnGap:20,LineGap:10,OverflowType:'VERTICAL'});
  const template = add(panel,'Frame','RewardItemTemplate',0,0,170,160,'#263e65');
  template.properties.Visible = false;
  add(template,'TextLabel','MilestoneTxt',10,8,150,28,'#263e65','在线 1 分钟');
  const star = add(template,'TextLabel','RewardIconImg',55,35,60,42,'#263e65','★');
  Object.assign(star.properties,{TextColor3:'#ffd16b',TextSize:38,IsAutoSize:'NONE'});
  add(template,'TextLabel','RewardAmountTxt',10,77,150,28,'#263e65','积分 × 10');
  const claim = add(template,'TextButton','ClaimBtn',25,114,120,34,'#137e74','');
  add(claim,'TextLabel','ClaimTxt',-10,-2,140,38,'#137e74','领取');
  list.miniList = { templateNodeIds:[template.id], previewCounts:{[template.id]:12} };
  doc.scripts.source = `local FX = _G.FX
local View = FX.Class("COnlineRewardView", "CUIView")

function View:BindControls()
    local panel = self.Root:WaitForChild("PopupPanelImg")
    self.list = panel:WaitForChild("RewardList")
    self.template = panel:WaitForChild("RewardItemTemplate")
    self.items = {}
    self:TrackConnection(panel:WaitForChild("CloseBtn").Click:Connect(function()
        self:EmitUIAction("close")
    end))
end

function View:CreateItem(index)
    local node = self.template:Clone()
    local button = node:WaitForChild("ClaimBtn")
    local connection = button.Click:Connect(function()
        if button.Enabled then self:EmitUIAction("claim", {index=index}) end
    end)
    node.Visible = true
    return {node=node, button=button, connection=connection}
end

function View:Release(index)
    local item = self.items[index]
    item.connection:Disconnect()
    item.node:Destroy()
    self.items[index] = nil
end

function View:Render(state, config)
    local seen, reorder = {}, false
    for order, row in ipairs(self:GetUIConfig()) do
        local index = row.Index
        assert(not seen[index], "Duplicate Index "..index)
        seen[index] = true
        local item = self.items[index] or self:CreateItem(index)
        self.items[index] = item
        reorder = reorder or item.order ~= order
        if reorder then
            item.node.Parent = nil
            item.node.Parent = self.list
            item.order = order
        end
        local remaining = row.TargetMinutes * 60 - state.displayOnlineSeconds
        local claimed = state.claimedIndexMap[index]
        item.node:WaitForChild("MilestoneTxt").Title = "在线 "..row.TargetMinutes.." 分钟"
        item.node:WaitForChild("RewardAmountTxt").Title = row.Desc
        item.button.Enabled = not claimed and remaining <= 0
        item.button:WaitForChild("ClaimTxt").Title = claimed and "已领取" or (remaining > 0 and remaining.." 秒" or "领取")
    end
    for index in pairs(self.items) do
        if not seen[index] then self:Release(index) end
    end
end

function View:Dtor()
    for index in pairs(self.items or {}) do self:Release(index) end
    View.Super.Dtor(self)
end
return View
`;
  doc.scripts.integration = `local Preview = FX.Class("COnlineRewardPreview", "COnlineRewardView")
function Preview:Ctor(owner)
    Preview.Super.Ctor(self, owner)
    local function preset(count,seconds,success)
        return function(target)
            target.Config = {}
            for i = 1, count do
                target.Config[i] = {Index=i*20-10, TargetMinutes=i, Desc="积分 × "..i*10}
            end
            target.State = {displayOnlineSeconds=seconds, claimedIndexMap=seconds > 0 and {[10]=true} or {}}
            target.mockClaimSuccess = success
        end
    end
    self.Scenes = {
        ["空列表"]=preset(0,0,true), ["1 项"]=preset(1,60,true),
        ["8 项"]=preset(8,360,true), ["9 项"]=preset(9,360,true),
        ["领取失败"]=preset(9,360,false), ["到点前一秒"]=preset(9,119,true),
        ["到点"]=preset(9,120,true), ["跨天"]=preset(9,0,true)
    }
    self.InitialScene = "${count === 0 ? '空列表' : count + ' 项'}"
    self.Scenes[self.InitialScene] = self.Scenes[self.InitialScene] or preset(${count},360,true)
end

function Preview:OnUIAction(action, payload)
    if action == "close" then self:Hide()
    elseif action == "claim" then
        print(action, payload.index)
        if self.mockClaimSuccess then
            self.State.claimedIndexMap[payload.index] = true
            self:RefreshUI()
        end
    end
end
return Preview
`;
  return doc;
}
