import type { Node } from './nodes';

// Lua decimal escapes keep identifiers and quoted node names literal.
function quote(value: string) {
  return '"' + value.replace(/["\\\x00-\x1f\x7f]/g, ch => '\\' + String(ch.charCodeAt(0)).padStart(3, '0')) + '"';
}

export function makePresentation(root: Node, mode: 'custom' | 'onlineReward') {
  const online = mode === 'onlineReward';
  const paths = new Map<Node, string[]>();
  function collect(node: Node, path: string[]) {
    paths.set(node, path);
    for (const child of node.children) collect(child, [...path, child.name]);
  }
  collect(root, []);
  const actions = [...paths.keys()].filter(node => node.action);
  const name = root.name;
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('可交互 Mini 界面名称需要使用英文标识。');
  if (online && name !== 'OnlineRewardUI') throw new Error('在线奖励绑定需要界面名 OnlineRewardUI。');
  const view = name + 'View';
  const component = 'C' + name + 'CompClass';
  function lookup(node: Node, base = 'self.root', offset = 0) {
    return paths.get(node)!.slice(offset).reduce((parent, child) => parent + ':WaitForChild(' + quote(child) + ')', base);
  }
  function required(parent: Node, name: string, kind?: Node['kind']): Node {
    const node = parent.children.find(child => child.name === name);
    if (!node) throw new Error('在线奖励缺少节点 ' + [...paths.get(parent)!, name].join('/'));
    if (kind === 'Text' && node.kind !== 'Text') {
      const label = node.children.find(child => child.kind === 'Text' && child.key.startsWith('label:'));
      if (label) return label;
    }
    if (kind && node.kind !== kind) throw new Error('在线奖励节点 ' + name + ' 需要导出为 ' + kind);
    return node;
  }
  let init: string, methods: string;
  if (online) {
    const panel = required(root, 'PopupPanelImg'), content = required(panel, 'ContentImg');
    const template = required(content, 'RewardItemTemplate');
    const item = (node: Node) => lookup(node, 'item', paths.get(template)!.length);
    const claim = required(template, 'ClaimBtn', 'Button');
    init = `    self.panel = ${lookup(panel)}
    self.list = ${lookup(required(content, 'RewardList', 'List'))}
    self.template = ${lookup(template)}
    self.time = ${lookup(required(required(content, 'OnlineStatusImg'), 'OnlineTimeValueTxt', 'Text'))}
    self.template.Visible = false
    self:Bind(${lookup(required(panel, 'CloseBtn', 'Button'))}, "close")`;
    methods = `function View:SetOnlineTime(text)
    self.time.Title = text
end

function View:AddReward(index, milestone, amount)
    local item = self.template:Clone()
    item.Name = "OnlineReward_" .. tostring(index)
    item.Parent = self.list
    item.Visible = true
    ${item(required(template, 'MilestoneTxt', 'Text'))}.Title = milestone
    ${item(required(template, 'RewardAmountTxt', 'Text'))}.Title = amount
    local button = ${item(claim)}
    self.items[index] = {node = item, button = button, label = ${item(required(claim, 'ClaimTxt', 'Text'))}}
    self:Bind(button, "claim", index)
    return ${item(required(template, 'RewardIconImg', 'Image'))}
end

function View:UpdateReward(index, claimed, remaining)
    local row = self.items[index]
    local enabled = not claimed and remaining <= 0
    row.button.Enabled = enabled
    row.button.Grayed = not enabled
    local seconds = math.max(0, math.ceil(remaining))
    row.label.Title = claimed and "已领取" or enabled and "领取" or string.format("%02d:%02d", math.floor(seconds / 60), seconds % 60)
end

function View:Show()
    self.generation = self.generation + 1
    self.root.Visible = true
    _G.FC.UIAnim:Show1(self.panel)
end

function View:Hide()
    local generation = self.generation
    if self.panel:GetAttribute("isUIAnimating") then
        self.root.Visible = false
        return
    end
    _G.FC.UIAnim:Close1(self.panel, function()
        if self.generation == generation then self.root.Visible = false end
    end)
end`;
  } else {
    init = actions.map(node => '    self:Bind(' + lookup(node) + ', ' + quote(node.action!) + ', ' + quote(node.key.slice(5)) + ')').join('\n');
    // Resolve display targets once, including text split out of a visual/button.
    for (const node of paths.keys()) {
      if (!node.key.startsWith('node:')) continue;
      const id = quote(node.key.slice(5));
      const label = node.kind === 'Text' ? node : node.children.find(n => n.key.startsWith('label:'));
      init += '\n    self.nodes[' + id + '] = {node = ' + lookup(node) + (label ? ', text = ' + lookup(label) : '') + '}';
    }
    methods = `function View:Render(state)
    for id, fields in pairs(state) do
        local target = assert(self.nodes[id], "Unknown UI node " .. tostring(id))
        if fields.visible ~= nil then target.node.Visible = fields.visible end
        if fields.text ~= nil then target.text.Title = fields.text end
        if fields.icon ~= nil then target.node.Icon = fields.icon end
        if fields.enabled ~= nil then target.node.Enabled = fields.enabled end
    end
end

function View:Show(state)
    if state then self:Render(state) end
    self.root.Visible = true
end

function View:Hide()
    self.root.Visible = false
end`;
  }
  const source = `-- UIEditor generated presentation
local View = {}
View.__index = View

function View.new(onAction)
    local self = setmetatable({onAction = onAction, items = {}, nodes = {}, connections = {}, generation = 0}, View)
    self.root = _G.FX.Loader:PlayerGui(${quote(name)})
${init}
    return self
end

function View:Bind(button, action, id)
    table.insert(self.connections, button.Click:Connect(function()
        self.onAction(action, id)
    end))
end

${methods}

function View:Destroy()
    self.generation = self.generation + 1
    for _, connection in ipairs(self.connections) do connection:Disconnect() end
    for _, row in pairs(self.items) do row.node:Destroy() end
end

return View
`;
  return { name, view, component, online, source };
}
export type Presentation = NonNullable<ReturnType<typeof makePresentation>>;
