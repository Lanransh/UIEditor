import { applyRuntimePatch } from '../src/shared/runtime';
import { WheelInputBuffer } from '../src/editor/wheelInput';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { LuauSession } from '../electron/runtime/roblox';
import { RuntimeMouse, runtimeGeometry, localMousePoint } from '../src/editor/runtimeMouse';
import { robloxStrategy } from '../src/editor/roblox';
import { findNode } from '../src/shared/uiDocument';
import { validateTool } from '../src/shared/automation-tools';
import { createRobloxImportPackage } from '../src/shared/robloxImport';
import { mouseFixture } from './runtime-mouse-fixture';

test('mouse tools reject malformed actions before execution', () => {
  const stamp = { sessionId: 's', revision: 0, id: 'n' };
  for (const args of [{}, { to: {} }, { to: { y: Infinity } }, { to: { y: 1 }, delta: { y: 1 } }, { delta: { z: 1 } }]) assert.throws(() => validateTool('uie.runtime.scroll', { ...stamp, ...args }));
  for (const args of [{}, { from: { x: -1, y: 0 }, to: { x: 1, y: 1 } }, { from: { x: 0, y: 0 }, to: { x: 1, y: 1 }, steps: 33 }]) assert.throws(() => validateTool('uie.runtime.drag', { ...stamp, ...args }));
  validateTool('uie.runtime.hover', { ...stamp, id: null });
  validateTool('uie.runtime.batch', { sessionId: 's', revision: 0, steps: [{ action: 'hover', id: null }, { action: 'assert', id: 'n', hovered: false }] });
});

test('real Luau mouse events, scroll defaults, cancellation and isolation', async () => {
  const { document, button, scroll, child } = mouseFixture(), original = JSON.stringify(document);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const logs: string[] = [];
  const mouse = new RuntimeMouse(() => frame, async command => { frame = await started.session.command(command); logs.push(...frame.logs.map(log => log.message)); }, robloxStrategy);
  const text = () => findNode(frame.document.root, button.id)!.properties.Text;
  try {
    await mouse.perform({ action: 'hover', id: button.id }); assert.equal(text(), 'hover');
    await mouse.perform({ action: 'hover', id: null }); assert.equal(text(), 'leave');
    await mouse.perform({ action: 'drag', id: button.id, from: { x: .1, y: .5 }, to: { x: .9, y: .5 }, steps: 3 });
    assert.equal(text(), 'up'); assert.equal(mouse.inspect().pressedId, null);
    assert.equal(logs.filter(log => log.startsWith('move')).length, 3);
    frame = await started.session.command({ type: 'event', node: button.id }); assert.equal(text(), 'click');
    const result = await mouse.perform({ action: 'scroll', id: scroll.id, to: { y: 5000 } });
    assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 768 });
    assert.ok(result.dispatched); assert.ok(logs.includes('scroll\t768'));
    const count = logs.filter(log => log.startsWith('scroll')).length;
    await mouse.perform({ action: 'scroll', id: scroll.id, to: { y: 768 } });
    assert.equal(logs.filter(log => log.startsWith('scroll')).length, count);
    await mouse.perform({ action: 'scroll', id: scroll.id, to: { y: 0 } });
    await mouse.wheel(child.id, { x: 0, y: 100 });
    assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 100 });
    assert.ok(logs.includes('wheel'));
    await mouse.pointer('down', button.id, { x: 100, y: 80 }); await mouse.cancel();
    assert.ok(logs.some(log => log.endsWith('InputEnded'))); assert.equal(mouse.inspect().pressedId, null);
    assert.ok(logs.includes('end\tCancel'));
    await mouse.pointer('down', button.id, { x: 100, y: 80 });
    frame = await started.session.command({ type: 'set', node: button.id, property: 'Visible', value: false });
    await mouse.pointer('move', button.id, { x: 110, y: 90 });
    assert.equal(mouse.inspect().pressedId, null);
    assert.equal(logs.filter(log => log === 'end\tCancel').length, 2);
    assert.deepEqual(await mouse.perform({ action: 'hover', id: button.id }), { dispatched: false, reason: 'hidden' });
    await assert.rejects(started.session.command({ type: 'mouse', node: button.id, event: 'FocusLost', x: 0, y: 0, dx: 0, dy: 0, button: 0 }), /鼠标/);
    assert.equal(JSON.stringify(document), original);
  } finally { await started.session.stop(); }
});

test('drag geometry includes ancestor rotation, scale and scroll offset', () => {
  const { document, scroll, child } = mouseFixture();
  scroll.properties.Rotation = 90;
  scroll.properties.CanvasPosition = { x: 0, y: 100 };
  const scale = robloxStrategy.createNode('UIScale'); scale.properties.Scale = 2; scroll.children.push(scale);
  const frame = { document, logs: [], disabled: [] };
  const mouse = new RuntimeMouse(() => frame, async () => {}, robloxStrategy);
  const point = mouse.point(child.id, { x: .5, y: .5 });
  // Parent origin (400,60), rotated around its scaled center (300,240).
  assert.ok(Math.abs(point.x - 1060) < 1e-8);
  assert.ok(Math.abs(point.y - 280) < 1e-8);
  const local = localMousePoint(runtimeGeometry(frame, robloxStrategy, child.id)!.matrix, point);
  assert.ok(Math.abs(local.x - 140) < 1e-8); assert.ok(Math.abs(local.y - 40) < 1e-8);
});

test('unobserved wheel uses one host update and none at the scroll boundary', async () => {
  const { document, scroll, child } = mouseFixture();
  document.scripts = robloxStrategy.createDocument('Mouse').scripts;
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame, commands = 0;
  const mouse = new RuntimeMouse(() => frame, async command => { commands++; frame = await started.session.command(command); }, robloxStrategy);
  try {
    await mouse.wheel(child.id, { x: 0, y: 100 });
    assert.deepEqual(frame.patch, { [scroll.id]: { properties: { CanvasPosition: { x: 0, y: 100 } } } });
    const { document: fullDocument, ...wire } = frame;
    assert.ok(Buffer.byteLength(JSON.stringify(wire)) < 512);
    assert.equal(commands, 1, 'A wheel with no script listeners must not round-trip unused mouse events');
    assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 100 });
    await mouse.scroll(scroll.id, { y: 99999 }); commands = 0;
    await mouse.wheel(child.id, { x: 0, y: 100 }); assert.equal(commands, 0);
    await mouse.pointer('move', child.id, { x: 450, y: 80 }); assert.equal(commands, 0);
  } finally { await started.session.stop(); }
});

test('pending wheel inputs merge without overtaking other input or losing reversals', async () => {
  const buffer = new WheelInputBuffer(), queued: (() => Promise<void>)[] = [], values: number[] = [];
  const schedule = (run: () => Promise<void>) => { buffer.seal(); queued.push(run); return Promise.resolve(); };
  const run = async (delta: { x: number; y: number }) => { values.push(delta.y); };
  for (let i = 0; i < 100; i++) buffer.push('list', { x: 0, y: 2 }, true, schedule, run);
  assert.equal(queued.length, 1);
  await queued.shift()!(); assert.deepEqual(values, [200]);
  buffer.push('list', { x: 0, y: 20 }, true, schedule, run);
  buffer.push('list', { x: 0, y: -20 }, true, schedule, run);
  assert.equal(queued.length, 2);
  for (const work of queued.splice(0)) await work();
  assert.deepEqual(values, [200, 20, -20]);
  buffer.push('list', { x: 0, y: 1 }, true, schedule, run); buffer.seal();
  buffer.push('list', { x: 0, y: 1 }, true, schedule, run);
  assert.equal(queued.length, 2); for (const work of queued.splice(0)) await work();
  for (let i = 0; i < 3; i++) buffer.push('list', { x: 0, y: 1 }, false, schedule, run);
  assert.equal(queued.length, 3); for (const work of queued.splice(0)) await work();
});

test('mouse listener discovery follows runtime connection and disconnection', async () => {
  const { document, button, scroll, child } = mouseFixture();
  document.scripts.source = `local FX = _G.FX
local UI = FX.Class("CMouseView", "CUIView")
function UI:OnReady()
    local root = FX.Loader:PlayerGui("Mouse")
    local connection
    self:TrackConnection(root.Button.Activated:Connect(function()
        if connection then connection:Disconnect() connection = nil
        else connection = self:TrackConnection(root.List.MouseWheelBackward:Connect(function() root.Button.Text = "wheel observed" end)) end
    end))
end
return UI`;
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame, commands = 0;
  const mouse = new RuntimeMouse(() => frame, async command => { commands++; frame = await started.session.command(command); }, robloxStrategy);
  try {
    assert.equal(mouse.canMergeWheel(child.id), true);
    frame = await started.session.command({ type: 'event', node: button.id });
    assert.equal(mouse.canMergeWheel(child.id), false);
    await mouse.wheel(child.id, { x: 0, y: 10 });
    assert.equal(findNode(frame.document.root, button.id)!.properties.Text, 'wheel observed');
    assert.equal(commands, 2);
    frame = await started.session.command({ type: 'event', node: button.id });
    assert.equal(mouse.canMergeWheel(child.id), true);
    commands = 0; await mouse.wheel(child.id, { x: 0, y: 10 }); assert.equal(commands, 1);
  } finally { await started.session.stop(); }
});

test('runtime property deltas preserve untouched nodes and reject invalid references', () => {
  const { document, scroll, button } = mouseFixture();
  const changed = applyRuntimePatch(document, { [scroll.id]: { properties: { CanvasPosition: { x: 0, y: 100 } } } });
  assert.equal(findNode(changed.root, button.id), button);
  assert.deepEqual(scroll.properties.CanvasPosition, { x: 0, y: 0 });
  assert.deepEqual(findNode(changed.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 100 });
  assert.equal(applyRuntimePatch(document, {}), document);
  assert.throws(() => applyRuntimePatch(document, { missing: { name: 'x' } }), /不存在/);
  assert.throws(() => applyRuntimePatch(document, { [scroll.id]: { children: [] } }), /增量/);
  assert.throws(() => applyRuntimePatch(document, { [scroll.id]: { properties: { Unsupported: 1 } } }), /增量/);
});

test('mobile input suppresses mouse events, scrolls content and cancels before mode changes', async () => {
  const { document, button, scroll, child } = mouseFixture();
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    for _, event in ipairs({"InputBegan", "InputChanged", "InputEnded"}) do
        self:TrackConnection(root.List.Content[event]:Connect(function(input)
            print("touch", event, input.UserInputType.Name, input.UserInputState.Name)
        end))
    end`);
  const saved = JSON.stringify(document);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const logs: string[] = [];
  const mouse = new RuntimeMouse(() => frame, async command => { frame = await started.session.command(command); logs.push(...frame.logs.map(log => log.message)); }, robloxStrategy);
  const position = () => findNode(frame.document.root, scroll.id)!.properties.CanvasPosition;
  try {
    const from = mouse.point(child.id), to = { x: from.x, y: from.y-80 };
    await mouse.pointer('down', child.id, from); await mouse.pointer('move', child.id, to); await mouse.pointer('up', child.id, to);
    assert.deepEqual(position(), { x: 0, y: 0 }, 'PC content drag must not scroll');
    await mouse.hover(button.id);
    await mouse.setMode('mobile');
    assert.equal(mouse.inspect().hoveredId, null);
    const beforeHover = logs.length;
    await mouse.hover(button.id); await mouse.pointer('move', button.id, mouse.point(button.id));
    assert.equal(logs.length, beforeHover, 'Mobile idle movement must not produce hover or input events');
    await mouse.wheel(child.id, { x: 0, y: 100 });
    assert.deepEqual(position(), { x: 0, y: 0 });
    await mouse.pointer('down', child.id, from);
    await mouse.pointer('move', child.id, to);
    assert.deepEqual(position(), { x: 0, y: 80 });
    assert.ok(logs.includes('touch	InputBegan	Touch	Begin'));
    assert.ok(logs.includes('touch	InputChanged	Touch	Change'));
    assert.ok(!logs.includes('wheel'), 'Touch scrolling must not notify wheel listeners');
    await mouse.setMode('pc');
    assert.ok(logs.includes('touch	InputEnded	Touch	Cancel'));
    assert.equal(mouse.inspect().pressedId, null);
    await mouse.wheel(child.id, { x: 0, y: 20 });
    assert.deepEqual(position(), { x: 0, y: 100 });
    await mouse.setMode('mobile');
    await mouse.perform({ action: 'drag', id: child.id, from: { x: .5, y: .5 }, to: { x: .5, y: 0 } });
    assert.deepEqual(position(), { x: 0, y: 140 });
    assert.ok(logs.includes('touch	InputEnded	Touch	End'));
    frame = await started.session.command({ type: 'set', node: scroll.id, property: 'ScrollingDirection', value: 'X' });
    await mouse.perform({ action: 'drag', id: child.id, from: { x: .5, y: .5 }, to: { x: .5, y: 0 } });
    assert.deepEqual(position(), { x: 0, y: 0 }, 'Touch drag respects the supported scroll axis');
    assert.equal(JSON.stringify(document), saved);
    await assert.rejects(started.session.command({ type: 'mouse', node: button.id, event: 'MouseMoved', x: 0, y: 0, dx: 0, dy: 0, button: 0, touch: true }), /鼠标/);
  } finally { await started.session.stop(); }
});


for (const mode of ['pc', 'mobile'] as const) {
  test(`native detector follows the ${mode} pointer and drops into the hit slot`, async () => {
    const { document, button, scroll, child } = mouseFixture();
    const detector = robloxStrategy.createNode('UIDragDetector');
    const label = robloxStrategy.createNode('TextLabel');
    label.name = 'Caption';
    button.children.push(detector, label);
    button.properties.ZIndex = 3;
    document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    local detector = b.UIDragDetector
    self:TrackConnection(detector.DragStart:Connect(function(p)
        b.Caption.Visible = false
        print("start", typeof(p), p.X)
    end))
    self:TrackConnection(detector.DragContinue:Connect(function(p) print("moving", p.X) end))
    self:TrackConnection(detector.DragEnd:Connect(function(p)
        local hits = root.Parent:GetGuiObjectsAtPosition(p.X, p.Y)
        assert(hits[1] == b and hits[2] == root.List.Content and hits[3] == root.List)
        b.Visible = false
        assert(root.Parent:GetGuiObjectsAtPosition(p.X, p.Y)[1] == root.List.Content)
        b.Visible = true
        b.Position = UDim2.fromOffset(0, 0)
        assert(root.Parent:GetGuiObjectsAtPosition(5, 5)[1] == b)
        b.Parent = hits[2]
        assert(root.Parent:GetGuiObjectsAtPosition(5, 5)[1] == nil)
        assert(root.Parent:GetGuiObjectsAtPosition(p.X, p.Y)[1] == b)
        b.Position = UDim2.fromOffset(0, 0)
    end))`);
    const pkg = createRobloxImportPackage(document);
    assert.equal(pkg.model.children[0].children[0].className, 'UIDragDetector');
    assert.deepEqual(pkg.model.children[0].children[0].properties, { Enabled: true });
    assert.ok(pkg.scripts.source.includes('root.Parent:GetGuiObjectsAtPosition(p.X, p.Y)'));
    const started = await LuauSession.start(resolve('native-bin'), document);
    let frame = started.frame;
    const logs: string[] = [];
    const mouse = new RuntimeMouse(() => frame, async cmd => {
      frame = await started.session.command(cmd);
      logs.push(...frame.logs.map(log => log.message));
    }, robloxStrategy);
    try {
      await mouse.setMode(mode);
      await mouse.pointer('down', label.id, { x: 90, y: 70 });
      await mouse.pointer('move', button.id, { x: 100, y: 70 });
      assert.equal(findNode(frame.document.root, label.id)!.properties.Visible, false);
      await mouse.pointer('move', child.id, { x: 450, y: 90 });
      assert.deepEqual(findNode(frame.document.root, button.id)!.properties.Position, { x: { scale: 0, offset: 440 }, y: { scale: 0, offset: 80 } });
      await mouse.pointer('up', child.id, { x: 450, y: 90 });
      assert.equal(findNode(frame.document.root, child.id)!.children[0].id, button.id);
      assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 0 });
      assert.ok(logs.includes('start\tVector2\t90') && logs.includes('moving\t450'));
    } finally { await started.session.stop(); }
  });
}

test('touch swipes scroll a draggable item, held swipes drag, disabling cancels the drop', async () => {
  const { document, scroll, child } = mouseFixture();
  const detector = robloxStrategy.createNode('UIDragDetector');
  child.children.push(detector);
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    local detector = root.List.Content.UIDragDetector
    self:TrackConnection(detector.DragStart:Connect(function() print("started") end))
    self:TrackConnection(detector.DragEnd:Connect(function(p)
        print(#root.Parent:GetGuiObjectsAtPosition(p.X, p.Y) == 0 and "cancelled" or "dropped")
    end))`);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const logs: string[] = [];
  const mouse = new RuntimeMouse(() => frame, async cmd => {
    frame = await started.session.command(cmd);
    logs.push(...frame.logs.map(log => log.message));
  }, robloxStrategy);
  try {
    await mouse.setMode('mobile');
    const gesture = { action: 'drag' as const, id: child.id, from: { x: .5, y: .75 }, to: { x: .5, y: .5 }, steps: 1 };
    const stamp = { sessionId: 's', revision: 0 };
    validateTool('uie.runtime.drag', { ...stamp, id: child.id, from: gesture.from, to: gesture.to, holdMs: 350 });
    validateTool('uie.runtime.batch', { ...stamp, steps: [{ ...gesture, holdMs: 350 }] });
    assert.throws(() => validateTool('uie.runtime.drag', { ...stamp, id: child.id, from: gesture.from, to: gesture.to, holdMs: -1 }));
    await mouse.perform(gesture);
    assert.ok(!logs.includes('started'));
    assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 20 });
    await mouse.perform({ ...gesture, holdMs: 350 });
    assert.ok(logs.includes('started') && logs.includes('dropped'));
    await mouse.scroll(scroll.id, { y: 0 });
    frame = await started.session.command({ type: 'set', node: child.id, property: 'Position', value: child.properties.Position });
    logs.length = 0;
    const down = { x: 450, y: 105 }, up = { x: 450, y: 85 };
    await mouse.pointer('down', child.id, down, 0, 0);
    await mouse.pointer('move', child.id, up, 0, 50);
    await mouse.pointer('up', child.id, up, 0, 500);
    assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 20 });
    assert.ok(!logs.includes('started'));
    await mouse.pointer('down', child.id, down, 0, 700);
    await mouse.pointer('move', child.id, up, 0, 1100);
    assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 20 });
    assert.deepEqual(findNode(frame.document.root, child.id)!.properties.Position, { x: { scale: 0, offset: 0 }, y: { scale: 0, offset: -20 } });
    frame = await started.session.command({ type: 'set', node: detector.id, property: 'Enabled', value: false });
    assert.equal(mouse.observeFrame(), true);
    await mouse.cancelInvalidDetector();
    await mouse.pointer('up', child.id, up, 0, 1200);
    assert.deepEqual(logs.filter(log => ['started', 'cancelled', 'dropped'].includes(log)), ['started', 'cancelled']);
  } finally { await started.session.stop(); }
});

test('repeated hit queries on a 200-slot bag share the command budget', async () => {
  const { document, button } = mouseFixture();
  for (let i = 0; i < 200; i++) {
    const slot = robloxStrategy.createNode('Frame');
    slot.name = `Slot${i}`;
    document.root.children.push(slot);
  }
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    self:TrackConnection(b.Activated:Connect(function()
        for i = 1, 10 do
            b.Visible = i % 2 == 0
            local hits = root.Parent:GetGuiObjectsAtPosition(90, 70)
            assert((table.find(hits, b) ~= nil) == b.Visible)
        end
        local copy = b:Clone()
        copy.Parent = root
        assert(table.find(root.Parent:GetGuiObjectsAtPosition(90, 70), copy))
        copy:Destroy()
        assert(not table.find(root.Parent:GetGuiObjectsAtPosition(90, 70), copy))
    end))`);
  const { session } = await LuauSession.start(resolve('native-bin'), document);
  try { await session.command({ type: 'event', node: button.id }); }
  finally { await session.stop(); }
});

test('DragStart can lift an item from a scaled list into an overlay', async () => {
  const { document, child, scroll } = mouseFixture();
  const scale = robloxStrategy.createNode('UIScale');
  scale.properties.Scale = 2;
  scroll.children.push(scale);
  child.children.push(robloxStrategy.createNode('UIDragDetector'));
  const overlay = robloxStrategy.createNode('Frame');
  overlay.name = 'Overlay';
  document.root.children.push(overlay);
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    local item = root.List.Content
    self:TrackConnection(item.UIDragDetector.DragStart:Connect(function()
        item.Parent = root.Overlay
        item.Position = UDim2.fromOffset(400, 60)
    end))`);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const mouse = new RuntimeMouse(() => frame, async cmd => { frame = await started.session.command(cmd); }, robloxStrategy);
  try {
    await mouse.pointer('down', child.id, { x: 420, y: 80 });
    for (const delta of [20, 35]) {
      await mouse.pointer('move', null, { x: 420 + delta, y: 80 });
      assert.deepEqual(findNode(frame.document.root, child.id)!.properties.Position, { x: { scale: 0, offset: 400 + delta }, y: { scale: 0, offset: 60 } });
    }
  } finally { await started.session.stop(); }
});


test('a held item keeps the grabbed pixel when its list scrolls', async () => {
  const { document, child, scroll } = mouseFixture();
  child.children.push(robloxStrategy.createNode('UIDragDetector'));
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const mouse = new RuntimeMouse(() => frame, async cmd => { frame = await started.session.command(cmd); }, robloxStrategy);
  try {
    const offset = { x: .25, y: .75 };
    const down = mouse.point(child.id, offset);
    const moved = { x: down.x + 12, y: down.y };
    await mouse.pointer('down', child.id, down);
    await mouse.wheel(child.id, { x: 0, y: 10 });
    await mouse.pointer('move', child.id, moved);
    assert.deepEqual(mouse.point(child.id, offset), moved);
    await mouse.wheel(child.id, { x: 0, y: 30 });
    assert.equal((findNode(frame.document.root, scroll.id)!.properties.CanvasPosition as { y: number }).y, 40);
    assert.deepEqual(mouse.point(child.id, offset), moved);
    const next = { x: moved.x + 1, y: moved.y };
    await mouse.pointer('move', child.id, next);
    assert.deepEqual(mouse.point(child.id, offset), next);
    await mouse.pointer('up', child.id, next);
  } finally { await started.session.stop(); }
});

test('dropping over a non-slot walks through PlayerGui to the end of the preview hierarchy', async () => {
  const { document, child, button } = mouseFixture();
  child.children.push(robloxStrategy.createNode('UIDragDetector'));
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    self:TrackConnection(root.List.Content.UIDragDetector.DragEnd:Connect(function(p)
        local gui = root.Parent
        assert(gui.Name == "PlayerGui" and gui.ClassName == "PlayerGui" and gui.Parent == nil)
        assert(gui:IsA("PlayerGui") and gui:IsA("BasePlayerGui") and gui:IsA("Instance") and gui:IsA("Object"))
        local hit = gui:GetGuiObjectsAtPosition(p.X, p.Y)[1]
        assert(hit == b)
        while hit and not hit:IsA("ScrollingFrame") do hit = hit.Parent end
        assert(hit == nil)
        b.Text = "outside"
    end))`);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const mouse = new RuntimeMouse(() => frame, async cmd => { frame = await started.session.command(cmd); }, robloxStrategy);
  try {
    const drop = mouse.point(button.id);
    await mouse.pointer('down', child.id, mouse.point(child.id));
    await mouse.pointer('move', button.id, drop);
    await mouse.pointer('up', button.id, drop);
    assert.equal(findNode(frame.document.root, button.id)!.properties.Text, 'outside');
  } finally { await started.session.stop(); }
});

for (const scenario of ['no overflow', 'horizontal swipe in vertical list', 'swipe past top edge']) {
  test(`mobile drags the item when scrolling is unavailable: ${scenario}`, async () => {
    const { document, scroll, child } = mouseFixture();
    scroll.properties.ScrollingDirection = 'Y';
    if (scenario === 'no overflow') scroll.properties.CanvasSize = scroll.properties.Size;
    child.children.push(robloxStrategy.createNode('UIDragDetector'));
    const started = await LuauSession.start(resolve('native-bin'), document);
    let frame = started.frame;
    const mouse = new RuntimeMouse(() => frame, async cmd => { frame = await started.session.command(cmd); }, robloxStrategy);
    try {
      await mouse.setMode('mobile');
      const down = mouse.point(child.id);
      const next = scenario === 'horizontal swipe in vertical list' ? { x: down.x + 20, y: down.y } :
        { x: down.x, y: down.y + (scenario === 'no overflow' ? -20 : 20) };
      await mouse.pointer('down', child.id, down, 0, 0);
      await mouse.pointer('move', child.id, next, 0, 40);
      assert.deepEqual(mouse.point(child.id), next);
      assert.deepEqual(findNode(frame.document.root, scroll.id)!.properties.CanvasPosition, { x: 0, y: 0 });
      await mouse.pointer('up', child.id, next, 0, 50);
    } finally { await started.session.stop(); }
  });
}

test('32 drag moves update Position before DragContinue in one command per move', async () => {
  const { document, child, button } = mouseFixture();
  child.children.push(robloxStrategy.createNode('UIDragDetector'));
  for (let i = 0; i < 200; i++) document.root.children.push(robloxStrategy.createNode('Frame'));
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    local item = root.List.Content
    self:TrackConnection(item.UIDragDetector.DragContinue:Connect(function(p)
        assert(math.abs(item.Position.X.Offset + 540 - p.X) <= 0.5)
        b.Text = tostring(p.X)
    end))`);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame, commands = 0;
  const mouse = new RuntimeMouse(() => frame, async cmd => { commands++; frame = await started.session.command(cmd); }, robloxStrategy);
  try {
    const start = performance.now();
    await mouse.perform({ action: 'drag', id: child.id, from: { x: .5, y: .5 }, to: { x: 1, y: .5 }, steps: 32 });
    console.log('32 moves (ms)', Math.round(performance.now() - start));
    assert.equal(findNode(frame.document.root, button.id)!.properties.Text, '680');
    assert.equal(commands, 32);
  } finally { await started.session.stop(); }
});

test('cross-node drop hits the intended slot and Position listeners can still cancel before DragContinue', async () => {
  const { document, child, button } = mouseFixture();
  child.children.push(robloxStrategy.createNode('UIDragDetector'));
  document.scripts.source = document.scripts.source.replace('    local b = root.Button', `    local b = root.Button
    local item = root.List.Content
    local detector = item.UIDragDetector
    self:TrackConnection(detector.DragEnd:Connect(function(p)
        if table.find(root.Parent:GetGuiObjectsAtPosition(p.X, p.Y), b) then
            b.Text = "dropped"
            item.Position = UDim2.fromOffset(0, 0)
            self:TrackConnection(item:GetPropertyChangedSignal("Position"):Connect(function() detector.Enabled = false end))
        end
    end))
    self:TrackConnection(detector.DragContinue:Connect(function() assert(detector.Enabled) end))`);
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const mouse = new RuntimeMouse(() => frame, async cmd => { frame = await started.session.command(cmd); }, robloxStrategy);
  try {
    await assert.rejects(started.session.command({ type: 'set', node: child.id, property: 'Position', value: { x: { scale: 0, offset: .5 }, y: { scale: 0, offset: 0 } } }), /Position/);
    const drag = { action: 'drag' as const, id: child.id, targetId: button.id };
    await mouse.perform(drag);
    assert.equal(findNode(frame.document.root, button.id)!.properties.Text, 'dropped');
    await mouse.perform(drag);
    assert.equal(findNode(frame.document.root, child.children[0].id)!.properties.Enabled, false);
    assert.equal(mouse.inspect().pressedId, null);
  } finally { await started.session.stop(); }
});

test('drag to another node, pause, release and cancel with validated coordinates', async () => {
  const { document, child, button } = mouseFixture();
  const stamp = { sessionId: 's', revision: 0 };
  const drag = { action: 'drag' as const, id: button.id, targetId: child.id };
  validateTool('uie.runtime.batch', { ...stamp, steps: [drag] });
  for (const extra of [{ targetId: '' }, { targetId: child.id, canvasTo: { x: 1, y: 1 } }, { canvasTo: { x: 1 } }, { phase: 'bad' }])
    assert.throws(() => validateTool('uie.runtime.drag', { ...stamp, id: button.id, ...extra }));
  const started = await LuauSession.start(resolve('native-bin'), document);
  let frame = started.frame;
  const logs: string[] = [];
  const mouse = new RuntimeMouse(() => frame, async cmd => { frame = await started.session.command(cmd); logs.push(...frame.logs.map(log => log.message)); }, robloxStrategy);
  try {
    await mouse.perform(drag);
    assert.ok(logs.some(line => line.startsWith('move\t540\t')));
    await mouse.perform({ action: 'drag', id: button.id, phase: 'down' });
    await mouse.perform({ ...drag, phase: 'move' });
    assert.equal(mouse.inspect().pressedId, button.id);
    assert.equal(findNode(frame.document.root, button.id)!.properties.Text, 'drag');
    await mouse.perform({ action: 'drag', id: button.id, phase: 'up' });
    assert.equal(mouse.inspect().pressedId, null);
    await assert.rejects(mouse.perform({ ...drag, phase: 'move' }));
    await mouse.perform({ action: 'drag', id: button.id, phase: 'down' });
    await mouse.perform({ action: 'drag', id: button.id, phase: 'move', canvasTo: { x: 900, y: 300 } });
    await mouse.perform({ action: 'drag', id: button.id, phase: 'cancel' });
    assert.ok(logs.includes('end\tCancel'));
  } finally { await started.session.stop(); }
});
