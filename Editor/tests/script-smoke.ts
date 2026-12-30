import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { createProject } from '../electron/projects';
import { writeDocument } from '../electron/documents';
import { callTool, scriptTools } from '../mcp/server';
import { rewardExample } from '../src/editor/scriptExample';
import { projectStrategy } from '../src/editor/roblox';

await mkdir('test-results',{recursive:true});
const dir=await mkdtemp(resolve('test-results/scripts-'));
const runtime=join(dir,'runtime');
for(const folder of ['source','target']) await mkdir(join(dir,folder));
const source=(await createProject(join(dir,'source'),undefined,undefined,'roblox')).project;
const target=(await createProject(join(dir,'target'),undefined,undefined,'eggy')).project;
await writeDocument(join(source.path,'interfaces','Reward.json'),rewardExample());
const template=projectStrategy('eggy').createDocument('RewardUI');
await writeDocument(join(target.path,'styles','templates','RewardUI','RewardUI.json'),template,undefined,'eggy');
const env={...process.env,UI_EDITOR_USER_DATA:runtime,UI_EDITOR_BACKGROUND:'1',UI_EDITOR_OPEN_WORKSPACE:target.path};
const packaged=process.env.UI_EDITOR_PACKAGE_OUTPUT;
const app=await electron.launch(packaged
  ? {executablePath:join(packaged,'UIEditor-win32-x64','UIEditor.exe'),args:[],env}
  : {args:['.'],env});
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
  const first=await run(`assert(not io and not os and not require and not pcall)
    assert(editor.help("UI.open").reference:find("ui:open"))
    local caps=editor.project.capabilities()
    assert(caps.imageFields.EUIImage[1]=="Image")
    assert(caps.authoring.nodeMethods.find and not caps.authoring.nodeMethods.FindFirstChild)
    assert(caps.runtime.nodeMethods.FindFirstChild and not caps.runtime.nodeMethods.find)
    local defaults=editor.project.capabilities({className="EUIButton"}).nodes.EUIButton.properties
    assert(defaults.ButtonText.value=="" and defaults.ButtonNormalColor.value=="#ffffff")
    local u=editor.ui
    u:new("RewardUI")
    u:edit("add panel",function()
      local p=u:create("EUIImage",{name="Icon",Position={x=300,y=300}})
      assert(type(p.setImage)=="function")
    end)
    return u:state()`);
  assert.equal(first.result.nodeCount,2);
  await run(`local u=editor.ui
    assert(u:find("Icon"):get("Color")=="#ffffff")
    u:edit("defaults",function()
      local templates=u:create("EUIImage",{name="Templates"})
      local box=templates:create("EUIImage",{name="SignInBoxTemplateImg"})
      local egg=box:create("EUIImage",{name="EggIconBox"})
      local icon=egg:create("EUIImage",{name="RewardIconImg"})
      box:create("EUIImage",{name="RewardIconImg"})
      assert(u:find("Templates.SignInBoxTemplateImg.EggIconBox.RewardIconImg"):id()==icon:id())
      assert(templates:find("SignInBoxTemplateImg.EggIconBox.RewardIconImg"):id()==icon:id())
      assert(u:find("Templates.Missing.EggIconBox")==nil)
      assert(u:find("Templates.EggIconBox")==nil)
      assert(box:find("EggIconBox.Missing")==nil)
      assert(u:find("Templates..RewardIconImg")==nil)
      local b=u:create("EUIButton",{name="Blank"})
      assert(b:get("ButtonText")=="" and b:get("ButtonNormalColor")=="#ffffff")
      assert(b:get("ButtonPressColor")=="#ffffff" and b:get("ButtonDisableColor")=="#ffffff")
      local custom=u:create("EUIButton",{name="Custom",ButtonText="领取",ButtonNormalColor="#123456"})
      assert(custom:get("ButtonText")=="领取" and custom:get("ButtonNormalColor")=="#123456")
    end,{dryRun=true})`);
  await run('editor.ui:create("EUIImage",{name="Lost"}) error("rollback")',/rollback/);
  await run('local u=editor.ui assert(not u:find("Lost")) assert(u:undo()) assert(not u:find("Icon")) assert(u:redo())');
  await run('editor.ui:findAll("UpgradeBtn")',/findAll.*name/);
  const bg=await run(`local ref=editor.createUI("ref")
    ref:open({project=${JSON.stringify(source.path.replaceAll('\\','/'))},interface="Reward",name="Reward"})
    ref:screenshot("design")
    ref:run()
    return ref:state()`);
  assert.equal(bg.result.mode,'running');
  assert.equal(bg.screenshots.length,1);
  assert.ok(bg.screenshots[0].width<=768 && bg.screenshots[0].height<=432);
  const full=await run('local r=editor.getUI("ref") r:screenshot("full","png","full") return r:resolution()');
  assert.equal(full.screenshots[0].width,full.result.width);
  assert.equal(full.screenshots[0].height,full.result.height);
  assert.ok(full.screenshots[0].width>bg.screenshots[0].width);
  await run('editor.compare(editor.getUI("ref"),editor.ui)',/同为/);
  await run('editor.compare(editor.ui,editor.ui)',/不同/);
  await run('editor.compare(editor.getUI("ref"),editor.ui,{region={x=0,y=0,width=2,height=1}})',/region/);
  const pair=await run(`local ref=editor.getUI("ref")
    ref:stop()
    editor.compare(ref,editor.ui)
    local info=editor.compare(ref,editor.ui,{region={x=0,y=0,width=1,height=0.3}})
    ref:run()
    return info`);
  assert.equal(pair.images.length,2);
  assert.equal(pair.screenshots.length,2);
  assert.equal(pair.result.source.platform,'roblox');
  assert.equal(pair.result.target.platform,'eggy');
  assert.equal(pair.screenshots[0].width,1288);
  assert.ok(pair.screenshots[0].height<=402);
  assert.ok(pair.result.height<pair.screenshots[0].height);
  const detail=await run('local r=editor.getUI("ref") r:stop() local shot=editor.compare(r,editor.ui,{region={x=0,y=0,width=0.2,height=1}}) r:run() return shot');
  assert.equal(detail.result.height,522);
  assert.ok(pair.images.every((s:string)=>s.startsWith('iVBOR')));

  await page.locator('.ai-activity summary').click();
  await page.locator('.ai-activity').getByText(/ref · source · 在线奖励脚本示例 · 运行/).waitFor({timeout:5000});
  await page.locator('.ai-activity summary').click();
  await run('local r=editor.getUI("ref") assert(r:waitFor("ClaimButton",1)) assert(r:resources().view=="design") assert(r:resources({view="runtime"}).view=="runtime") r:hover({x=10,y=10}) r:stop() r:destroy()');
  const result=await run(`local u=editor.ui
    u:setImage("ButtonBG", function(canvas)
      local panel=canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
      panel:create("UICorner",{CornerRadius=UDim.new(0,8)})
      panel:create("UIStroke",{name="Outline",Thickness=2,Color="#000000"})
      return panel
    end,{width=300,height=80})
    u:find("Icon"):setImage("ButtonBG")
    u:screenshot("green","png")
    return u:save()`);
  assert.ok(result.result.documentId);
  assert.ok(result.screenshots[0].width<=768 && result.screenshots[0].height<=432);
  await run('editor.createUI("tpl",{writable=true}):open({library="templates",name="RewardUI"},{mode="edit"})',/只读/);
  await run(`local r=editor.getUI("tpl")
    r:open({library="templates",name="RewardUI"})
    assert(r:document().library=="templates" and not r:state().writable)
    r:reload()
    assert(r:state().document.documentId=="${template.id}")
    r:run()
    r:stop()
    r:destroy()`);
  const preview=await run(`local project=editor.project.current().projectId
    local key=editor.ui:getImage("ButtonBG")
    local opts={project=project}
    local skin=editor.images.get(key.key,opts)
    assert(not editor.skins and skin.outputs[1]=="ButtonBG" and skin.layers[1].root)
    assert(skin.key==key.key and skin.kind=="procedural" and not key.skinId and #editor.images.list(opts).items==1)
    editor.images.preview(key.key,opts)
    return editor.state().activeTab`);
  assert.equal(preview.screenshots.length,1);
  const edge = await app.evaluate(({nativeImage},png)=>{
    const image = nativeImage.createFromBuffer(Buffer.from(png,'base64'));
    const {width,height} = image.getSize();
    if (image.toBitmap()[3] !== 0) throw Error('圆角外部应透明');
    return [[width/2,0],[width/2,height-1],[0,height/2],[width-1,height/2]].map(([x,y])=>
      [...image.crop({x,y,width:1,height:1}).toBitmap()]);
  },preview.images[0]);
  for (const pixel of edge) assert.deepEqual(pixel,[0,0,0,255],'程序贴图四边应保留黑色描边');
  assert.equal(preview.result,'界面');
  await run('local u=editor.ui local uses=editor.images.references("ButtonBG") assert(uses.complete and uses.count==1 and #uses.uses==1)');
  await run('local u=editor.ui editor.images.delete("ButtonBG")',/仍有引用/);
  await run(`local u=editor.ui
    assert(editor.images.get("ButtonBG").name=="ButtonBG")
    u:setImage("Unused",function(c) return c:create("Frame",{Size=UDim2.fromScale(1,1)}) end,{width=32,height=32})
    local id=u:getImage("Unused").key
    u:removeImage("Unused")
    u:save()
    assert(editor.images.references(id).count==0 and editor.images.delete(id))
    u:save()
    assert(not editor.images.get(id))`);
  await run('editor.ui:saveAs("RewardUI")',/已存在|覆盖|EEXIST/);
  await run(`local u=editor.ui
    assert(u:document().documentId=="${result.result.documentId}")
    local old=u:getImage("ButtonBG")
    u:setImage("ButtonBG", function(canvas)
      local panel=canvas:create("Frame",{Size=UDim2.fromScale(1,1),BackgroundColor3="#52D638"})
      panel:create("UICorner",{CornerRadius=UDim.new(0,8)})
      panel:create("UIStroke",{name="Outline",Thickness=2,Color="#000000"})
      return panel
    end,{width=300,height=80})
    assert(old.sourceKey==u:getImage("ButtonBG").sourceKey)
    assert(not u:state().dirty)`);
  const green = async (data:string) => app.evaluate(({nativeImage},png)=>{
    const buf=nativeImage.createFromBuffer(Buffer.from(png,'base64')).getBitmap() as unknown as Buffer;
    for(let i=0;i<buf.length;i+=4) if(buf[i]===56 && buf[i+1]===214 && buf[i+2]===82) return true;
    return false;
  },data);
  assert.ok(await green(result.images[0]),'missing baked pixels');
  await run('local u=editor.ui u:close() u:open("RewardUI") assert(u:getImage("ButtonBG"))');
  await run('editor.ui:editImage("ButtonBG",function(root) root:find("Outline"):set("Thickness",3) end) editor.ui:save()');
  await run('editor.ui:setImage("无/效","x")',/key/);
  await run('editor.ui:setImage("ButtonBG","Coin.png")',/Key 冲突.*程序贴图/);
  await run('editor.ui:removeImage("ButtonBG")',/仍被引用.*Icon.*Image/);
  await run(`local u=editor.ui
    assert(u:getImage("ButtonBG").kind=="procedural" and not u:state().dirty)
    u:edit("解除引用并移除",function()
      u:find("Icon"):setImage(nil)
      assert(u:removeImage("ButtonBG"))
      assert(not u:removeImage("ButtonBG"))
    end)
    assert(not u:getImage("ButtonBG"))
    assert(u:undo() and u:getImage("ButtonBG").kind=="procedural")`);
  const live=await run('local u=editor.ui u:run() u:screenshot("live","png") u:drag({from=u:find("Icon"),to={x=350,y=350},steps=2}) u:stop()');
  assert.ok(await green(live.images[0]),'missing static image at runtime');
  await run(`local u=editor.ui
    u:find("Icon"):set("TouchEnabled",true)
    u:setScript("integration", [=[
      local FX = require("common.Framework.FShared")
      local Preview = FX.Class("CRewardPreview", "CRewardView")
      function Preview:BindUIData()
          self.Root:FindFirstChild("Icon").OnTouchBegan:Connect(function() error("touch failure") end)
      end
      return Preview
    ]=])
    u:run()
    u:drag({from=u:find("Icon"),to={x=350,y=350},steps=2})`,/integration:\d+: touch failure/);
  await run('editor.ui:close({discardChanges=true}) editor.ui:open("RewardUI")');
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
  await run(`local s=editor.images.list().items[1]
    assert(s.key=="ButtonBG" and editor.images.conflicts().count==0)
    editor.ui:find("Portrait"):setImage(s.key)
    assert(editor.images.references(s.key).count==2)`);
  await run('editor.ui:undo()');
  await run('editor.ui:setImage("ButtonBG",function(c) return c:create("Frame") end,{width=32,height=32})',/Key 冲突/);
  const guide = await readFile('../ai-docs/skills/ui-script-api/references/skin-art.md','utf8');
  const sample = guide.split('```lua')[1].split('```')[0];
  assert.equal((await run(sample)).result.kind,'procedural');
  await run('editor.ui:find("Portrait"):setImage("UI_ShopBuy") editor.ui:save()');
  const diagnostic = await run('return editor.diagnostics().authoringIssues');
  assert.deepEqual(Object.values(diagnostic.result),[]);
  assert.equal((await run('editor.images.preview("UI_ShopBuy")')).screenshots.length,1);
  const art=join(target.path,'..','ArtSource','UI');
  await mkdir(art,{recursive:true});
  await copyFile('src/assets/images/Placeholder.png',join(art,'ButtonBG.png'));
  await run(`local report=editor.images.conflicts()
    assert(report.complete and report.count==1)
    local conflict=report.conflicts[1]
    assert(conflict.selected.path=="ButtonBG.png" and conflict.others[1].path=="skins/ButtonBG.json")
    assert(editor.images.list({kind="file"}).total==1 and editor.images.get("ButtonBG").kind=="file")
    editor.ui:setImage("ButtonBG")
    assert(editor.images.references("ButtonBG").count==1)`);
  await run('editor.ui:undo()');
  assert.equal((await run('editor.images.preview("ButtonBG")')).screenshots.length,1);
  await run('editor.images.delete("ButtonBG")',/Key 冲突/);
  await run('editor.images.references("Missing")',/找不到工程图片/);
  await run('editor.ui:setImage("Alias","ButtonBG.png")',/文件名一致/);
  await writeFile(join(target.path,'skins','broken.json'),'{');
  await run('editor.images.delete("ButtonBG")',/扫描不完整/);
  await run(`local u=editor.ui
    for _,opts in ipairs({{}, {project=editor.project.current().projectId}}) do
      local lib=editor.images.list(opts)
      assert(#lib.items>0 and lib.errors[1]:find("broken.json"))
    end
    local list=u:create("EUIListView",{name="List",Size={x=200,y=100},ScrollEnabled=true,ScrollDirection=1})
    list:create("EUILayout",{Size={x=200,y=500}})
    u:save()
    local r=editor.createUI("scroll")
    r:open("Parallel")
    for _,v in ipairs({u,r}) do
      v:run()
      local l=v:find("List")
      local y=v:scroll(l,{dy=70}).position.y
      assert(math.abs(y-70)<1,tostring(y))
      assert(math.abs(v:scroll(l,{dx=10}).position.y-y)<1)
      assert(math.abs(v:scroll(l,-20).position.y-50)<1)
      v:stop()
    end
    r:destroy()`);
  console.log('script smoke passed');
} finally {
  // A failed assertion can leave a dirty draft behind a hidden confirmation dialog.
  await app.evaluate(({BrowserWindow})=>{for(const window of BrowserWindow.getAllWindows()) window.destroy();}).catch(()=>{});
  await app.close();
}
