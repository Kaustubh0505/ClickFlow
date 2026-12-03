import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../action-visuals.js',import.meta.url),'utf8');
function setup({reduced=false,disabled=false,fail=false}={}) {
  let finish, changed, captures=0;
  const animations=[], parts={};
  const element=()=>({style:{setProperty(name,value,priority){this[name]=value;this[name+'Priority']=priority;}},isConnected:true,setAttribute(){},showPopover(){},getRootNode(){return root;},animate(frames,options){animations.push({frames,options});return {finished:new Promise(resolve=>{finish=resolve;})};}});
  const root={querySelector(name){return parts[name] ||= element();}};
  const host=element(); host.attachShadow=()=>root;
  const document={createElement(){if(fail) throw Error('Rendering unavailable');return host;},documentElement:{append(){}},addEventListener(){}};
  const ctx={document,innerWidth:800,innerHeight:600,clearTimeout,setTimeout,matchMedia:()=>({matches:reduced}),addEventListener(){},
    RelayDOM:{capture(){captures++;return {getVisibleRect:()=>({left:10,top:20,width:80,height:30,x:40,y:35})};}},
    chrome:{storage:{local:{get:async()=>({'clickflow-action-animations':disabled?'false':'true'})},onChanged:{addListener(fn){changed=fn;}}}}};
  vm.createContext(ctx);vm.runInContext(source,ctx);
  return {api:ctx.ClickFlowVisuals,ui:ctx.ClickFlowPageUI,host,parts,animations,finish:()=>finish?.(),change:value=>changed({'clickflow-action-animations':{newValue:value}},'local'),get captures(){return captures;}};
}
test('Cursor uses the exposed target geometry, animates transforms, and never takes pointer input',async()=>{
 const h=setup(); const pending=h.api.before({}, {action:'click'});h.finish();await pending;
 assert.equal(h.animations[0].options.duration,280);assert.match(h.animations[0].frames[1].transform,/40px,35px/);
 assert.equal(h.parts['.outline'],undefined);
 assert.match(h.host.style.cssText,/pointer-events:none!important/);assert.equal(h.ui.owns(h.host),true);
 h.api.dispatched({}, {action:'click'});assert.equal(h.parts['.outline'],undefined);assert.equal(h.parts['.mark'],undefined);h.api.cancel();
});
test('Cancellation during travel prevents dispatch preparation from completing',async()=>{
 const h=setup();const pending=h.api.before({}, {action:'fill'});h.api.cancel();h.finish();
 await assert.rejects(pending,error=>error.dispatched===false);assert.equal(h.host.style.visibility,'hidden');
});
test('Reduced motion is immediate; screenshot hiding and capture exclusion keep visuals concealed',async()=>{
 const h=setup({reduced:true});await h.api.before({}, {action:'waitFor'});assert.equal(h.animations.length,0);
 assert.equal(h.parts['.mark'],undefined);h.ui.setHidden(true);h.api.verified({});assert.equal(h.host.style.visibility,'hidden');
 h.ui.setHidden(false);h.api.verified({});assert.equal(h.parts['.mark'],undefined);
 h.ui.captureWithoutUI(()=>assert.equal(h.host.style.visibility,'hidden'));h.api.cancel();
});
test('Disabled preferences and visual initialization failures allow actions to proceed',async()=>{
 const h=setup({disabled:true});await Promise.resolve();await h.api.before({}, {action:'click'});assert.equal(h.captures,0);
 const failed=setup({fail:true});await failed.api.before({}, {action:'click'});
});

const runtimeSource=await readFile(new URL('../page-runtime.js',import.meta.url),'utf8');
const parserSource=await readFile(new URL('../relay-script.js',import.meta.url),'utf8');
function runtimeHarness(action = 'click') {
 let release, clicks=0, current=true;
 const node={localName:'button',isConnected:true,getAttribute:()=>null,matches:selector=>selector==='button,a[href],input[type=submit]',dispatchEvent:()=>true,click(){clicks++;}};
 const snapshot=()=>({text:'[e1] button "Go"',stats:{includedControls:1},getElement:()=>current?node:null});
 const ctx={visualViewport:null,console:{log(){}},crypto:{randomUUID:()=> 'snapshot'},location:{href:'https://example.test/'},document:{visibilityState:'visible',activeElement:node},innerWidth:800,innerHeight:600,scrollX:0,scrollY:0,addEventListener(){},
 HTMLInputElement:class {},HTMLTextAreaElement:class {},KeyboardEvent:class {},
 ClickFlowPageUI:{owns:()=>false,activeElement:()=>node},
 RelayDOM:{capture:snapshot,getCapabilities:()=>({editor:null})},
 ClickFlowVisuals:{before:()=>new Promise(resolve=>{release=resolve;}),hide(){},dispatched(){}}};
 vm.createContext(ctx);vm.runInContext(parserSource,ctx);vm.runInContext(runtimeSource,ctx);
 ctx.RelayPage.capture();ctx.RelayPage.validate('snapshot',action==='press'?'relay.press("ENTER");':'relay.click("e1");');
 return {api:ctx.RelayPage,release:()=>release(),detach:()=>{current=false;},get clicks(){return clicks;}};
}
test('Runtime revalidates a target after cursor movement and never dispatches to a detached target',async()=>{
 const h=runtimeHarness();const pending=h.api.execute('snapshot',0);assert.equal(h.clicks,0);h.detach();h.release();
 await assert.rejects(pending,error=>error.code==='DETACHED_TARGET' && error.dispatched===false);assert.equal(h.clicks,0);
});
test('Animated dispatch consumes the command once and rejects duplicate preparation',async()=>{
 const h=runtimeHarness();const pending=h.api.execute('snapshot',0);
 await assert.rejects(h.api.execute('snapshot',0),error=>error.dispatched===false);h.release();await pending;
 assert.equal(h.clicks,1);await assert.rejects(h.api.execute('snapshot',0));assert.equal(h.clicks,1);
});

test('Enter works with the cursor UI helper when the optional restoreFocus hook is absent',async()=>{
 const h=runtimeHarness('press');const pending=h.api.execute('snapshot',0);h.release();await pending;
 assert.equal(h.clicks,1);
});

test('All action types render only a cursor without outlines or result symbols',async()=>{
 for(const action of ['click','fill','scroll','scrollIn','waitFor','press']) {
  const h=setup({reduced:true});await h.api.before({}, {action,direction:'right'});h.api.dispatched({}, {action,direction:'right'});h.api.verified({});
  assert.doesNotMatch(h.host.attachShadow().innerHTML,/class="(?:outline|mark)"|✓|→|…/);
  assert.deepEqual(Object.keys(h.parts),['.pointer']);h.api.cancel();
 }
});

test('Closing the panel hides active feedback and prevents subsequent actions from showing it',async()=>{
 const h=setup({reduced:true});await h.api.before({}, {action:'click'});assert.equal(h.host.style.visibility,'visible');
 h.api.setActive(false);assert.equal(h.host.style.visibility,'hidden');
 await h.api.before({}, {action:'fill'});h.api.dispatched({}, {action:'scroll',direction:'right'});assert.equal(h.host.style.visibility,'hidden');
 h.api.setActive(true);await h.api.before({}, {action:'click'});assert.equal(h.host.style.visibility,'visible');h.api.cancel();
});

test('Closing the UI overrides the important reset and keeps later feedback hidden',async()=>{
 const h=setup({reduced:true});
 await h.api.before({}, {action:'click'});
 assert.equal(h.host.style.visibilityPriority,'important');
 h.api.setActive(false);
 assert.equal(h.host.style.visibility,'hidden');
 assert.equal(h.host.style.visibilityPriority,'important');
 h.api.dispatched({}, {action:'click'});
 assert.equal(h.host.style.visibility,'hidden');
 h.api.cancel();
});
