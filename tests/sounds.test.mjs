import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const events = await readFile(new URL('../sound-events.js', import.meta.url), 'utf8');
const controller = await readFile(new URL('../sound-controller.js', import.meta.url), 'utf8');
function eventObserver() {
  const played=[], ctx=vm.createContext({}); vm.runInContext(events,ctx);
  return {played,observe:ctx.ClickFlowSoundEvents.observe(cue=>played.push(cue))};
}
const view=(status,extra={})=>({task:{id:'run',tabId:1},execution:{running:true,step:1,status,completed:[],...extra}});
test('Shared task events deduplicate thinking, review, history and terminal cues',()=>{
  const h=eventObserver(); h.observe(view('Reading page'));
  h.observe(view('Generating next action')); h.observe(view('Generating next action'));
  const entries=[{action:'click',outcome:'dispatched'},{action:'fill',outcome:'dispatched',editVerified:true},{action:'scroll',outcome:'dispatched',target:'panel · scroll moved'}];
  h.observe(view('Running',{completed:entries})); h.observe(view('Running',{completed:entries}));
  h.observe(view('Awaiting confirmation',{completed:entries,confirmation:{id:'a'}}));
  h.observe(view('Awaiting confirmation',{completed:entries,confirmation:{id:'a'}}));
  h.observe(view('Model reports complete',{completed:entries}));
  h.observe(view('Model reports complete',{completed:entries,running:false}));
  assert.deepEqual(h.played,['start','thinking','click','edit','scroll','attention','complete']);
});
test('Restored histories and uncertain commands stay silent; recoveries do not play terminal errors',()=>{
  const h=eventObserver();const saved=view('Stopped',{running:false,completed:[{action:'click',outcome:'unconfirmed'}]});
  h.observe(saved);h.observe(saved);assert.deepEqual(h.played,[]);
  const live=view('Replanning');live.task.id='next';h.observe(live);
  h.observe({...live,execution:{...live.execution,status:'Running',completed:[{action:'click',outcome:'unconfirmed'},{action:'scroll',outcome:'dispatched',target:'panel · scroll did not move'}]}});
  assert.deepEqual(h.played,['start','thinking']);
});
test('User stop and terminal failures produce distinct cues once',()=>{
  for(const [detail,cue] of [['Stopped by user.','stop'],['Provider quota reached.','error']]) {
    const h=eventObserver();h.observe(view('Reading page'));
    h.observe(view('Stopped',{detail,running:false}));h.observe(view('Stopped',{detail,running:false}));
    assert.deepEqual(h.played,['start',cue]);
  }
});
function audioController({blocked=false}={}) {
  const sent=[], prefs=new Map(), listeners=[];let contexts=[], creations=0,time=0,release;
  const ctx=vm.createContext({});vm.runInContext(controller,ctx);
  const chrome={runtime:{getURL:path=>'chrome-extension://id/'+path,getContexts:async()=>contexts,sendMessage:async message=>{sent.push(message);}},
    offscreen:{createDocument:async()=>{creations++;if(blocked)await new Promise(resolve=>{release=resolve;});contexts=[{}];}}};
  const api=ctx.ClickFlowSounds.create({chrome,storage:{getItem:key=>prefs.get(key)??null,subscribe:fn=>listeners.push(fn)},now:()=>time});
  return {api,sent,get creations(){return creations;},advance:()=>{time+=1000;},expire:()=>{contexts=[];},change:(key,value)=>{prefs.set(key,value);for(const fn of listeners)fn([key]);},release:()=>release?.()};
}
test('Offscreen audio uses default 20 percent, deduplicates creation and recreates after inactivity',async()=>{
  const h=audioController();await h.api.play('thinking');assert.equal(h.sent[0].volume,.2);assert.equal(h.creations,1);
  await h.api.play('click');assert.equal(h.creations,1);h.advance();h.expire();await h.api.play('attention');assert.equal(h.creations,2);
});
test('Muting cancels an in-flight offscreen creation and clears future playback',async()=>{
  const h=audioController({blocked:true});const pending=h.api.play('thinking');await new Promise(resolve=>setImmediate(resolve));
  h.change('clickflow-sounds','false');h.release();await pending;
  await h.api.play('complete');assert.equal(h.sent.filter(item=>item.type==='play').length,0);
});
test('Critical cues replace routine sounds and routine sounds never interrupt an alert',async()=>{
  const h=audioController();await h.api.play('attention');await h.api.play('click');await h.api.play('complete');
  assert.deepEqual(h.sent.filter(item=>item.type==='play').map(item=>item.cue),['attention','complete']);
  h.change('clickflow-sound-volume','0');h.advance();await h.api.play('error');
  assert.equal(h.sent.at(-1).type,'stop');
});
test('Unavailable audio is isolated from task execution',async()=>{
 const ctx=vm.createContext({});vm.runInContext(controller,ctx);
 const player=ctx.ClickFlowSounds.create({chrome:{runtime:{sendMessage:async()=>{}}},storage:{getItem:()=>null,subscribe(){}},visible:()=>true});
 await assert.doesNotReject(player.play('thinking'));
});

test('Offscreen player acknowledges only valid background requests and cancels pending resumes',async()=>{
 const source=await readFile(new URL('../audio.js',import.meta.url),'utf8');
 let listener,release;const played=[];
 const ctx=vm.createContext({setTimeout,clearTimeout,addEventListener(){},AudioContext:class{state='running';resume(){return new Promise(resolve=>{release=resolve;});}},
  ClickFlowSoundSynth:{cues:['click'],create:()=>({play:(...args)=>played.push(args),stop(){}})},
  chrome:{runtime:{id:'id',getURL:path=>'chrome-extension://id/'+path,onMessage:{addListener:fn=>{listener=fn;}}}}});
 vm.runInContext(source,ctx);
 const sender={id:'id',url:'chrome-extension://id/background.js'};
 assert.equal(listener({target:'clickflow:audio',type:'play',cue:'click',volume:.2},{...sender,tab:{id:1}},()=>{}),undefined);
 const reply=new Promise(resolve=>listener({target:'clickflow:audio',type:'play',cue:'click',volume:.2},sender,resolve));
 release();assert.equal((await reply).played,true);assert.equal(played.length,1);
 const cancelled=new Promise(resolve=>listener({target:'clickflow:audio',type:'play',cue:'click',volume:.2},sender,resolve));
 listener({target:'clickflow:audio',type:'stop'},sender,()=>{});release();
 assert.equal((await cancelled).played,false);assert.equal(played.length,1);
});
