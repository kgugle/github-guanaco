import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';

const origin = 'chrome-extension://focus-test';
const url = 'https://github.com/alice/widget/pull/12/changes';
const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
const payload = {version:1,repo:'alice/widget',pr:12,title:'Inspect the adapter',files:['src/main.py','tests/test_main.py']};
const source = (tabId=1) => ({id:'focus-test',frameId:0,url,origin:'https://github.com',documentLifecycle:'active',tab:{id:tabId,url}});
const popup = () => ({id:'focus-test',frameId:0,url:`${origin}/popup.html`,origin});
const focus = command => ({channel:'guanaco:focus',repo:'alice/widget',pr:'alice/widget#12',command});
const start = () => ({type:'start',payload,returnUrl:url,scrollY:240});

function harness(seed = {}) {
  const listeners=[],removed=[];
  const session=clone(seed),local={settings:{rules:[],pausedRepos:[]}};
  const tabs=new Map([[1,{id:1,url,active:true,windowId:1}],[2,{id:2,url,active:false,windowId:1}]]);
  const sent=[],localWrites=[],levels=[];
  let sessionRead;
  const realm=vm.createContext({URL,TextEncoder,crypto:{randomUUID},console,setTimeout,clearTimeout});
  const into = value => value === undefined ? undefined : vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`,realm);
  const storage = (data,name) => ({
    async get(keys) {
      if(name==='session' && sessionRead)await sessionRead(keys);
      if(keys===null || keys===undefined)return into(data);
      const result={};for(const key of Array.isArray(keys)?keys:[keys])if(Object.hasOwn(data,key))result[key]=data[key];
      return into(result);
    },
    async set(value){if(name==='local')localWrites.push(clone(value));Object.assign(data,clone(value));},
    async remove(keys){for(const key of Array.isArray(keys)?keys:[keys])delete data[key];},
    async setAccessLevel(value){levels.push({name,...clone(value)});},
  });
  realm.chrome={
    runtime:{id:'focus-test',getURL:file=>`${origin}/${file}`,onMessage:{addListener:fn=>listeners.push(fn)}},
    storage:{local:storage(local,'local'),session:storage(session,'session'),onChanged:{addListener(){}}},
    tabs:{async get(id){if(!tabs.has(id))throw new Error('Closed tab');return into(tabs.get(id));},
      async sendMessage(id,message){sent.push({id,message:clone(message)});return {ok:true};},onRemoved:{addListener:fn=>removed.push(fn)}},
    action:{async openPopup(){}},
  };
  realm.importScripts=(...files)=>files.forEach(file=>vm.runInContext(readFileSync(new URL(`../extension/${file}`,import.meta.url),'utf8'),realm));
  vm.runInContext('globalThis.structuredClone = value => JSON.parse(JSON.stringify(value));',realm);
  vm.runInContext(readFileSync(new URL('../extension/background.js',import.meta.url),'utf8'),realm);
  return {
    session,localWrites,levels,sent,tabs,
    beforeSessionRead(callback){sessionRead=callback;},
    async close(id){for(const callback of removed)callback(id);await new Promise(setImmediate);},
    async send(message,from=source()){
      return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(new Error('No message response')),1500);
        const reply=value=>{clearTimeout(timer);resolve(clone(value));};
        try {const result=listeners[0](into(message),into(from),reply);if(result!==true)clearTimeout(timer);} catch(error){clearTimeout(timer);reject(error);}
      });
    },
  };
}

test('focus lifecycle is temporary, tab-bound, and never changes persistent rules',async()=>{
  const app=harness();
  const created=await app.send(focus(start()));
  assert.equal(created.ok,true);assert.equal(created.focus.active,true);assert.equal(created.focus.hold,true);
  assert.equal(created.focus.scrollY,240);assert.equal(created.focus.payload.steps.length,2);
  const id=created.focus.id;
  const moved=await app.send(focus({type:'index',id,index:1}));assert.equal(moved.focus.index,1);
  assert.ok((await app.send(focus({type:'resume'}))).error,'must exit before resuming');
  const exited=await app.send(focus({type:'exit',id}));assert.equal(exited.focus.active,false);assert.equal(exited.focus.hold,true);
  const read=await app.send({channel:'guanaco:read',tabId:1},popup());assert.equal(read.focus.hold,true);
  const other=await app.send({channel:'guanaco:read',tabId:2},popup());assert.equal(other.focus,null);
  assert.doesNotMatch(JSON.stringify(other),/Inspect the adapter|src\/main\.py/);
  assert.equal((await app.send(focus({type:'resume'}))).focus,null);
  assert.equal(app.session['guanacoFocus:1'],undefined);assert.equal(app.localWrites.length,0);
  assert.ok(app.levels.some(value=>value.name==='session' && value.accessLevel==='TRUSTED_CONTEXTS'));
});

test('popup and forged content cannot bypass the controller handshake',async()=>{
  const app=harness();
  for(const from of [popup(),source(2),{...source(),id:'other-extension'},{...source(),frameId:2}]){
    const request={...focus(start()),tabId:1};
    assert.ok((await app.send(request,from)).error);
  }
  assert.equal(app.session['guanacoFocus:1'],undefined);
});

test('foreign return URLs, invalid guide fields, and stale sessions are rejected',async()=>{
  const app=harness();
  for(const returnUrl of ['https://example.com/alice/widget/pull/12/changes','https://github.com/alice/widget/pull/13/changes',
    'https://github.com/alice/widget/pull/12','https://user:secret@github.com/alice/widget/pull/12/changes']){
    assert.ok((await app.send(focus({...start(),returnUrl}))).error);
  }
  assert.ok((await app.send(focus({...start(),scrollY:-1}))).error);
  assert.ok((await app.send(focus({...start(),payload:{...payload,unexpected:true}}))).error);
  const created=await app.send(focus(start()));
  assert.ok((await app.send(focus({type:'index',id:created.focus.id,index:2}))).error);
  assert.ok((await app.send(focus({type:'exit',id:'stale-session'}))).error);
  assert.equal(app.session['guanacoFocus:1'].active,true);
});

test('focus state survives worker restart, clears on different PR, and cleans up closed tabs',async()=>{
  const first=harness();const created=await first.send(focus(start()));
  const restarted=harness(first.session);
  assert.equal((await restarted.send({channel:'guanaco:read',tabId:1},popup())).focus.id,created.focus.id);
  restarted.tabs.set(1,{id:1,url:'https://github.com/bob/other/pull/9/changes'});
  const response=await restarted.send({channel:'guanaco:read',tabId:1},popup());
  assert.equal(response.focus,null);assert.equal(restarted.session['guanacoFocus:1'],undefined);
  await first.close(1);assert.equal(first.session['guanacoFocus:1'],undefined);
});

test('navigation while starting focus cannot attach the guide to a different PR',async()=>{
  const app=harness();
  app.beforeSessionRead(async keys=>{if(keys===null)app.tabs.set(1,{id:1,url:'https://github.com/bob/other/pull/9/changes'});});
  assert.ok((await app.send(focus(start()))).error);
  assert.equal(app.session['guanacoFocus:1'],undefined);assert.equal(app.localWrites.length,0);
});
