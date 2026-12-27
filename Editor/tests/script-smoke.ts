import assert from 'node:assert/strict';
import { mkdir, mkdtemp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { createProject } from '../electron/projects';
import { writeDocument } from '../electron/documents';
import { callTool, scriptTools } from '../mcp/server';
import { rewardExample } from '../src/editor/scriptExample';

await mkdir('test-results',{recursive:true});
const dir=await mkdtemp(resolve('test-results/scripts-'));
const runtime=join(dir,'runtime');
for(const folder of ['source','target']) await mkdir(join(dir,folder));
const source=(await createProject(join(dir,'source'),undefined,undefined,'roblox')).project;
const target=(await createProject(join(dir,'target'),undefined,undefined,'eggy')).project;
await writeDocument(join(source.path,'interfaces','Reward.json'),rewardExample());
const env={...process.env,UI_EDITOR_USER_DATA:runtime,UI_EDITOR_BACKGROUND:'1',UI_EDITOR_OPEN_WORKSPACE:target.path};
const app=await electron.launch({args:['.'],env});
async function run(source:string,error?:RegExp) {
  const reply=await callTool('uie.execute',{source},join(runtime,'ui-editor-automation.json'));
  const result=reply.structuredContent as any;
  if(error) assert.match(result.error??'',error);
  else assert.ok(!result.error,JSON.stringify(result));
  return {...result, images:reply.content.slice(1).map(i=>i.data!)};
}
try {
  const page=await app.firstWindow();
  await page.getByRole('button',{name:'运行',exact:true}).waitFor();
  assert.deepEqual(scriptTools.map(t=>t.name),['uie.execute','uie.docs.read','uie.docs.search']);
  const first=await run(`assert(not io and not os and not require)
    assert(editor.help("UI.open").reference:find("ui:open"))
    assert(editor.project.capabilities().imageFields.EUIImage[1]=="Image")
    local u=editor.ui
    u:new("RewardUI")
    u:edit("add panel",function()
      local p=u:create("EUIImage",{name="Icon",Color="#ffffff",Position={x=300,y=300}})
      assert(type(p.setImage)=="function")
    end)
    return u:state()`);
  assert.equal(first.result.nodeCount,2);
  await run('editor.ui:create("EUIImage",{name="Lost"}) error("rollback")',/rollback/);
  await run('local u=editor.ui assert(not u:find("Lost")) assert(u:undo()) assert(not u:find("Icon")) assert(u:redo())');
  const bg=await run(`local ref=editor.createUI("ref")
    ref:open({project=${JSON.stringify(source.path.replaceAll('\\','/'))},interface="Reward",name="Reward"})
    ref:screenshot("design")
    ref:run()
    return ref:state()`);
  assert.equal(bg.result.mode,'running');
  assert.equal(bg.screenshots.length,1);
  await page.locator('.ai-activity summary').click();
  await page.locator('.ai-activity').getByText(/ref · source · 在线奖励脚本示例 · 运行/).waitFor({timeout:5000});
  await page.locator('.ai-activity summary').click();
  await run('local r=editor.getUI("ref") assert(r:waitFor("ClaimButton",1)) assert(r:resources().view=="design") assert(r:resources({view="runtime"}).view=="runtime") r:hover({x=10,y=10}) r:stop() r:destroy()');
  const result=await run(`local u=editor.ui
    u:setImage("ButtonBG", function(canvas)
      local panel=canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
      panel:create("UIStroke",{name="Outline",Thickness=2})
      return panel
    end,{width=300,height=80})
    u:find("Icon"):setImage("ButtonBG")
    u:screenshot("green","png")
    return u:save()`);
  assert.ok(result.result.documentId);
  const preview=await run(`local project=editor.project.current().projectId
    local key=editor.ui:getImage("ButtonBG")
    local opts={project=project}
    local skin=editor.skins.get(key.skinId,opts)
    assert(skin.id==key.skinId and #editor.skins.list(opts).items==1)
    editor.skins.preview(key.skinId,opts)
    return editor.state().activeTab`);
  assert.equal(preview.screenshots.length,1);
  assert.equal(preview.result,'界面');
  await run('local u=editor.ui local uses=u:skinUses(u:getImage("ButtonBG").skinId) assert(uses.complete and #uses.uses==1)');
  await run('editor.ui:saveAs("RewardUI")',/已存在|覆盖|EEXIST/);
  await run(`local u=editor.ui
    assert(u:document().documentId=="${result.result.documentId}")
    local old=u:getImage("ButtonBG")
    u:setImage("ButtonBG", function(canvas)
      local panel=canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
      panel:create("UIStroke",{name="Outline",Thickness=2})
      return panel
    end,{width=300,height=80})
    assert(old.skinId==u:getImage("ButtonBG").skinId)
    assert(not u:state().dirty)`);
  const green = async (data:string) => app.evaluate(({nativeImage},png)=>{
    const buf=nativeImage.createFromBuffer(Buffer.from(png,'base64')).getBitmap() as unknown as Buffer;
    for(let i=0;i<buf.length;i+=4) if(buf[i]===56 && buf[i+1]===214 && buf[i+2]===82) return true;
    return false;
  },data);
  assert.ok(await green(result.images[0]),'missing baked pixels');
  await run('local u=editor.ui u:close() u:open("RewardUI") assert(u:getImage("ButtonBG"))');
  await run('editor.ui:editImage("ButtonBG",function(root) root:find("Outline"):set("Thickness",3) end) editor.ui:save()');
  await run('editor.ui:setImage("无效","x")',/key/);
  await run('editor.ui:setImage("ButtonBG","Coin.png")',/Key 冲突.*程序贴图/);
  await run('editor.ui:removeImage("ButtonBG")',/仍被引用.*Icon.*Image/);
  await run(`local u=editor.ui
    assert(u:getImage("ButtonBG").kind=="skin" and not u:state().dirty)
    u:edit("解除引用并移除",function()
      u:find("Icon"):setImage(nil)
      assert(u:removeImage("ButtonBG"))
      assert(not u:removeImage("ButtonBG"))
    end)
    assert(not u:getImage("ButtonBG"))
    assert(u:undo() and u:getImage("ButtonBG").kind=="skin")`);
  const live=await run('local u=editor.ui u:run() u:screenshot("live","png") u:drag({from=u:find("Icon"),to={x=350,y=350},steps=2}) u:stop()');
  assert.ok(await green(live.images[0]),'missing static image at runtime');
  await run('local u=editor.ui local ref=u:document() editor.documents.rename(ref,"SecondUI") assert(u:state().interface=="SecondUI")');
  await run(`local u=editor.createUI("work",{writable=true})
    u:new("Parallel")
    local image=u:create("EUIImage",{name="Avatar"})
    image:rename("Portrait")
    assert(u:save().documentId)
    assert(editor.ui:state().interface=="SecondUI")`);
  await run('local u=editor.getUI("work") u:reload() assert(u:find("Portrait")) u:destroy()');
  await run('local u=editor.ui u:open("Parallel",{mode="read"}) assert(not u:state().writable)');
  await run('editor.ui:find("Portrait"):rename("Blocked")',/可写/);
  await run('local u=editor.ui u:close() u:open("Parallel") assert(u:state().writable and u:find("Portrait"))');
  await run('editor.styles.save("IconStyle",editor.ui:find("Portrait"))');
  assert.equal((await run('editor.styles.preview("IconStyle")')).screenshots.length,1);
  await run('editor.ui:root():insertStyle("IconStyle") assert(#editor.ui:findAll({name="Portrait"})==2) editor.ui:undo()');
  console.log('script smoke passed');
} finally {
  // A failed assertion can leave a dirty draft behind a hidden confirmation dialog.
  await app.evaluate(({BrowserWindow})=>{for(const window of BrowserWindow.getAllWindows()) window.destroy();}).catch(()=>{});
  await app.close();
}
