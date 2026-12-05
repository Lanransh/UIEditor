import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Presentation } from './presentation';

const client = 'Code/ServiceNodes/StartPlayer/StarterPlayerScripts/ClientMain';
export const uiDirectory = client + '/UI/';
export const moduleKey = (name: string) => 'module:' + name;

// Only migrate the known Y3 business component. Subsequent exports never
// rewrite them, including games that have since customized reward behavior.
function migrateRewards(original: string, p: Presentation) {
  const source = original.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
  const digest = createHash('sha256').update(source).digest('hex');
  if (digest !== '9287dc96f8ffba4a19edab71b97f099cedc7230671fd81484e3587b4de7eb771') {
    throw new Error('在线奖励组件已自定义。请先按 Mini 导出设计中的展示接口接入 ' + p.view + '。');
  }
  let code = source.replace(/local FCUIAnim[^]*?(?=--- 获取客户端当前日期)/, 'local View = require(script.Parent:WaitForChild("' + p.view + '"))\n\n')
    .replace(/    self\._rewardItemNodeMap = \{\}[^]*?(?=    self:WatchDataChanged)/, `    self.view = View.new(function(action, index)
        if action == "close" then self:Hide()
        elseif action == "claim" then self:OnClaimBtnClick(index) end
    end)
    self:CreateRewardItems()
\n`)
    .replace('    RewardItemTemplate.Visible = false\n    OnlineRewardUI.Visible = false', '    self.view.root.Visible = false')
    .replace('    OnlineRewardUI.Visible = true\n    FCUIAnim:Show1(PopupPanelImg)', '    self.view:Show()')
    .replace(/    FCUIAnim:Close1\(PopupPanelImg,[^]*?    end\)/, '    self.view:Hide()')
    .replace(/        local itemNode = RewardItemTemplate:Clone\(\)[^]*?(?=        local reward =)/, `        local milestoneIndex = milestoneData.Index
        local icon = self.view:AddReward(milestoneIndex, self:FormatTime(milestoneData.TargetMinutes * 60), milestoneData.Desc)
`)
    .replaceAll('FXLoader:Here(itemNode, "RewardIconImg").', 'icon.')
    .replace(/        FXLoader:Here\(itemNode, "ClaimBtn"\)\.Click:Connect[^]*?self\._rewardItemNodeMap\[milestoneIndex\] = itemNode\n/, '')
    .replace('OnlineTimeValueTxt.Title = self:FormatTime(self:GetDisplayOnlineSeconds(currentTime))', 'self.view:SetOnlineTime(self:FormatTime(self:GetDisplayOnlineSeconds(currentTime)))')
    .replace('        local itemNode = self._rewardItemNodeMap[milestoneIndex]\n', '')
    .replace(/        local canClaim = not isClaimed[^]*?\.Grayed = not canClaim/, '        self.view:UpdateReward(milestoneIndex, isClaimed, milestoneData.TargetMinutes * 60 - displayOnlineSeconds)');
  code = code.replace(/\nreturn nil\s*$/, '\nfunction ' + p.component + ':Dtor()\n    self.view:Destroy()\n    ' + p.component + '.Super.Dtor(self)\nend\n\nreturn nil\n');
  return original.includes('\r\n') ? code.replaceAll('\n', '\r\n') : code;
}

function newComponent(p: Presentation) {
  return `local View = require(script.Parent:WaitForChild("${p.view}"))
local Component = _G.FX.Class("${p.component}", "FCUICompClass")
_G.${p.component} = Component

function Component:Ctor(owner)
    Component.Super.Ctor(self, owner)
    self.view = View.new(function(action, id) self:OnUIAction(action, id) end)
end

function Component:GetCompName()
    return "${p.component.slice(0, -5)}"
end

function Component:Show(state)
    self.view:Show(state)
end

function Component:Render(state)
    self.view:Render(state)
end

function Component:Hide()
    self.view:Hide()
end

function Component:OnUIAction(action, nodeId)
    -- 在此接入本项目的业务动作。
end

function Component:Dtor()
    self.view:Destroy()
    Component.Super.Dtor(self)
end

return Component
`;
}

export async function stageClient(root: string, p: Presentation, files: Map<string, Buffer>, ids: ReadonlyMap<string, number>, installed: boolean,
  confirmReplacement?: (paths: string[]) => Promise<boolean>) {
  const targets: string[] = [];
  function put(path: string, source: string) {
    files.set(path, Buffer.from(source));
    targets.push(path);
  }
  async function read(path: string) {
    return readFile(join(root, path), 'utf8').catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  }
  const indexPath = uiDirectory + 'childrenIndex';
  const previous = await read(indexPath);
  if (previous === undefined) throw new Error('缺少 Mini 游戏客户端 UI/childrenIndex。');
  let index = previous;
  async function module(name: string, source: string, owned: boolean) {
    const path = uiDirectory + name;
    const id = String(ids.get(moduleKey(name))!);
    const entry = id + ';' + name;
    const matches = index.replace(/^\uFEFF/, '').split(/\r?\n/).filter(line => line.split(';')[1]?.toLowerCase() === name.toLowerCase());
    if (matches.length && (!owned || matches.length !== 1 || matches[0] !== entry)) throw new Error('客户端模块登记冲突：' + name);
    if (!owned && (await read(path + '.lua') !== undefined || await read(path + '.json') !== undefined)) throw new Error('客户端已有同名模块：' + name);
    if (!matches.length) {
      const nl = index.includes('\r\n') ? '\r\n' : '\n';
      index += (index && !index.endsWith('\n') ? nl : '') + entry + nl;
    }
    const reflex = Object.entries({ Name: name, Tag: 0, Enabled: true, SyncMode: 0, LocalSyncFlag: 0, ResourceDynamicLoad: false,
      IgnoreSafeMode: false, ResourceLoadMode: 0, Labels: [], Scriptid: 1, Mode: 1, Luafile: '' }).map(([key, value]) => ({ [key]: value }));
    put(path + '.json', JSON.stringify({ ClassID: 87, ClassType: 'ModuleScript', NodeId: id, attribute: [], flags: 0, realNodeName: name, reflex }, null, '\t') + '\n');
    put(path + '.lua', source);
  }
  await module(p.view, p.source, installed);
  const componentPath = uiDirectory + p.component + '.lua';
  const component = await read(componentPath);
  if (installed) {
    if (!component) throw new Error('无法找到已接入的组件 ' + p.component);
  } else if (component !== undefined) {
    if (!component.includes('require(script.Parent:WaitForChild("' + p.view + '"))')) {
      if (!p.online) throw new Error('已有客户端组件 ' + p.component + '，请先在组件中接入 ' + p.view + '。');
      if (!confirmReplacement || !await confirmReplacement([componentPath])) throw new Error('已取消迁移 Mini 业务组件。');
      put(componentPath, migrateRewards(component, p));
    }
  } else if (p.online) {
    throw new Error('在线奖励绑定需要游戏已有的 ' + p.component);
  } else {
    await module(p.component, newComponent(p), false);
    async function register(path: string, anchor: RegExp, line: string) {
      const source = await read(path);
      if (!source || !anchor.test(source) || source.includes('"' + p.component + '"')) throw new Error('无法唯一接入客户端组件：' + path);
      const nl = source.includes('\r\n') ? '\r\n' : '\n';
      put(path, source.replace(anchor, match => match + nl + line));
    }
    await register(client + '.lua', /^FXLoader:Require\(UI, "CCommonUICompClass"\)[^\S\r\n]*/m, 'FXLoader:Require(UI, "' + p.component + '")');
    await register(client + '/CPlayerObjectClass.lua', /^    self:AddComponent\("CCommonUICompClass"\)[^\S\r\n]*/m, '    self:AddComponent("' + p.component + '")');
  }
  if (index !== previous) put(indexPath, index);
  return targets;
}
