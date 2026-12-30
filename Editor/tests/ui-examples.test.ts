import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { EggyRuntime } from '../electron/runtime/eggy';
import { MiniRuntime } from '../electron/runtime/mini';
import { RobloxRuntime } from '../electron/runtime/roblox';
import { projectStrategy } from '../src/editor/roblox';
import { eggyBase } from '../src/shared/eggyView';
import { miniBase } from '../src/shared/miniView';
import { uiEditorCompSource } from '../src/shared/uiCompClass';
import { findNode, type UINode } from '../src/shared/uiDocument';

for (const [mode, driver, base] of [
  ['eggy', EggyRuntime, eggyBase], ['mini', MiniRuntime, miniBase], ['roblox', RobloxRuntime, uiEditorCompSource],
] as const) {
  test(mode + ' · OnReady 只绑定一次，宿主另行显示，重开刷新数据', async () => {
    const doc = projectStrategy(mode).createDocument('LifecycleUI');
    doc.scripts.integration = doc.scripts.integration.replace(/return (\w+)\s*$/, `
local PreviewClass = $1
function PreviewClass:BindControls()
    assert(self.Root and not self.controls)
    self.controls = true
end
function PreviewClass:BindUIData()
    assert(self.controls and not self.data)
    self.data = true
    self.Config.key, self.State.value = "key", 42
end
function PreviewClass:Render(state, config)
    assert(self.data and state.value == 42 and config.key == "key")
    print("render")
end
function PreviewClass:Show()
    print("show")
    PreviewClass.Super.Show(self)
end
return PreviewClass`);
    const { session, frame } = await driver.start(resolve('native-bin'), doc, []);
    try {
      assert.deepEqual(frame.logs.map(log => log.message), ['render', 'show']);
      await session.command({ type: 'hide' });
      const reopened = await session.command({ type: 'show' });
      assert.deepEqual(reopened.logs.map(log => log.message), ['show', 'render']);
    } finally {
      await session.stop();
    }
  });

  test(mode + ' · 直接运行技能内的领取范例，验证状态、业务 ID 与重复点击', async () => {
    const dir = resolve('../ai-docs/skills/ui-scripting/references', mode);
    const example = await readFile(resolve(dir, 'api.md'), 'utf8');
    const snapshot = await readFile(resolve(dir, 'base.md'), 'utf8');
    assert.ok(snapshot.replaceAll('\r', '').includes(base.trimEnd().replaceAll('\r', '')));
    const scripts = Array.from(example.matchAll(/```lua\r?\n([\s\S]*?)```/g), m => m[1]);
    assert.equal(scripts.length, 2);
    const strategy = projectStrategy(mode);
    const doc = strategy.createDocument('RewardUI');
    doc.scripts = { source: scripts[0], integration: scripts[1] };
    if (mode === 'roblox') doc.root.name = 'RewardUI';
    function add(parent: UINode, type: string, name: string) {
      const node = strategy.createNode(type);
      node.name = name;
      parent.children.push(node);
      return node;
    }
    const eggy = mode === 'eggy';
    const panel = add(doc.root, eggy ? 'EUILayout' : 'Frame', 'Panel');
    const status = add(panel, eggy ? 'EUITextLabel' : 'TextLabel', 'StatusTxt');
    const claim = add(panel, eggy ? 'EUIButton' : 'TextButton', 'ClaimBtn');
    if (eggy) claim.properties.TouchEnabled = true;
    const { session, frame } = await driver.start(resolve('native-bin'), doc, []);
    try {
      const label = (root: UINode) => findNode(root, status.id)?.properties.Text;
      assert.equal(label(frame.document.root), mode === 'roblox' ? 'Ready to claim' : '可领取');
      const click = () => session.command({ type: 'event', node: claim.id });
      const result = await click();
      assert.equal(label(result.document.root), mode === 'roblox' ? 'Claimed' : '已领取');
      assert.equal(result.logs.filter(log => log.kind === 'output' && /Claim\s+online_5/.test(log.message)).length, 1);
      assert.ok(!(await click()).logs.some(log => log.message.includes('online_5')));
    } finally {
      await session.stop();
    }
  });
}
