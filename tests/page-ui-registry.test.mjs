import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile} from 'node:fs/promises';
const source = await readFile(new URL('../page-ui.js', import.meta.url), 'utf8');
test('Cursor and bot remain excluded and retain website focus in either registration order', () => {
  for (const order of [['cursor','launcher'],['launcher','cursor']]) {
    const document = {activeElement:{name:'iframe'}}, focus={name:'website'}, nodes={cursor:{},launcher:{}};
    const context=vm.createContext({document}); vm.runInContext(source,context);
    let restored=false;
    for (const name of order) context.ClickFlowUIRegistry.register(name,{
      owns:node=>node===nodes[name],activeElement:()=>focus,restoreFocus:()=>{restored=true;},
      captureWithoutUI:fn=>fn(),concealed:()=>true,
    });
    assert.equal(context.ClickFlowPageUI.owns(nodes.cursor),true);
    assert.equal(context.ClickFlowPageUI.owns(nodes.launcher),true);
    assert.equal(context.ClickFlowPageUI.activeElement(),focus);
    context.ClickFlowPageUI.restoreFocus();assert.equal(restored,true);
  }
});
test('Capture hides every registered surface and restores them even if capture fails',()=>{
  const context=vm.createContext({document:{}});vm.runInContext(source,context);
  const hidden=new Set();
  for(const name of ['cursor','launcher'])context.ClickFlowUIRegistry.register(name,{
    captureWithoutUI(fn){hidden.add(name);try{return fn();}finally{hidden.delete(name);}},
  });
  assert.throws(()=>context.ClickFlowPageUI.captureWithoutUI(()=>{assert.equal(hidden.size,2);throw Error('capture failed');}),/capture failed/);
  assert.equal(hidden.size,0);
});
