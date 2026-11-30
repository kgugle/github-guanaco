import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto, randomUUID } from 'node:crypto';

const extensionDir = path.resolve('extension');
const url = 'https://github.com/alice/widget/pull/12/changes';
const identity = 'test-extension';
const popupUrl = `chrome-extension://${identity}/popup.html`;
const rule = (overrides = {}) => ({
  id:'rule-one', kind:'glob', pattern:'test_*.py', scope:'*', disabledRepos:[], ...overrides,
});
const sender = (overrides = {}) => ({
  id:identity, frameId:0, documentId:'document-one', documentLifecycle:'active',
  origin:'https://github.com', url, tab:{id:1,url}, ...overrides,
});
const popupSender = (overrides = {}) => ({id:identity, frameId:0, url:popupUrl, origin:`chrome-extension://${identity}`, ...overrides});
const request = (command) => ({
  channel:command ? 'guanaco:write' : 'guanaco:read',
  repo:'alice/widget', pr:'alice/widget#12', ...(command ? {command,tabId:1} : {}),
});
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

async function harness(seed = {}) {
  const listeners = [], accessLevels = [], writes = [], sent = [];
  let saved = plain(seed), currentTab = {id:1,url,active:true,windowId:1}, readHook, tabReadHook;
  const session = {};
  const event = () => ({addListener(){},removeListener(){}});
  const sandbox = vm.createContext({
    URL, TextEncoder, console, setTimeout, clearTimeout, setInterval, clearInterval,
    crypto:{subtle:webcrypto.subtle, randomUUID},
  });
  const intoRealm = value => value === undefined ? undefined : vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify(value))})`,sandbox);
  const chrome = {
    runtime:{id:identity,getURL:file=>`chrome-extension://${identity}/${file}`,onMessage:{addListener(listener){listeners.push(listener);}},onInstalled:event(),onStartup:event()},
    storage:{
      onChanged:event(),
      session:{
        async get(key) { return intoRealm(Object.hasOwn(session,key) ? {[key]:session[key]} : {}); },
        async set(value) { Object.assign(session,plain(value)); },
      },
      local:{
        async get(keys) {
          if (readHook) await readHook(keys);
          if (keys === null || keys === undefined) return intoRealm(saved);
          const result = {};
          if (typeof keys === 'string') { if (Object.hasOwn(saved,keys)) result[keys] = saved[keys]; }
          else if (Array.isArray(keys)) { for (const key of keys) if (Object.hasOwn(saved,key)) result[key] = saved[key]; }
          else for (const [key,fallback] of Object.entries(keys)) result[key] = Object.hasOwn(saved,key) ? saved[key] : fallback;
          return intoRealm(result);
        },
        async set(value) { writes.push(plain(value)); saved = {...saved,...plain(value)}; },
        async remove(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) delete saved[key]; },
        async setAccessLevel(value) { accessLevels.push(plain(value)); },
      },
    },
    tabs:{
      async get(id) { if (tabReadHook) await tabReadHook(id); if (id !== currentTab.id) throw new Error('No such tab'); return intoRealm(currentTab); },
      async query() { return [intoRealm(currentTab)]; },
      async sendMessage(id,message,options) { sent.push(plain({id,message,options})); return {ok:true}; },
      onUpdated:event(),onRemoved:event(),
    },
    action:{onClicked:event(),async setBadgeText(){},async setTitle(){},async openPopup(){}},
  };
  sandbox.chrome = chrome;
  sandbox.importScripts = (...files) => {
    for (const file of files) vm.runInContext(readFileSync(path.join(extensionDir,file),'utf8'),sandbox,{filename:file});
  };
  vm.runInContext('globalThis.structuredClone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));',sandbox);
  vm.runInContext(await readFile(path.join(extensionDir,'background.js'),'utf8'),sandbox,{filename:'background.js'});
  await new Promise(setImmediate);

  return {
    accessLevels, writes, sent,
    limits:plain(sandbox.GuanacoSecurity.limits),
    state:() => plain(saved),
    tab(value) { currentTab = {...currentTab,...value}; },
    beforeRead(callback) { readHook = callback; },
    beforeTabRead(callback) { tabReadHook = callback; },
    async send(message = request(), source = message?.command ? popupSender() : sender()) {
      assert.equal(listeners.length,1,'one runtime message entry point');
      return new Promise((resolve,reject) => {
        let replied = false;
        const timer = setTimeout(()=>reject(new Error('Message did not settle')),1500);
        const reply = value => { replied = true; clearTimeout(timer); resolve(plain(value)); };
        try {
          const result = listeners[0](intoRealm(message),intoRealm(source),reply);
          if (result && typeof result.then === 'function') result.then(value=>{if(!replied)reply(value);},reject);
          else if (result !== true && !replied) reply(undefined);
        } catch (error) { clearTimeout(timer); reject(error); }
      });
    },
  };
}

test('manifest has no external message entry point, executable web resources, or broad permissions', async () => {
  const manifest = JSON.parse(await readFile(path.join(extensionDir,'manifest.json'),'utf8'));
  assert.equal(manifest.manifest_version,3);
  assert.equal(manifest.externally_connectable,undefined);
  assert.equal(manifest.web_accessible_resources,undefined);
  assert.deepEqual(manifest.permissions,['storage']);
  assert.deepEqual(manifest.content_scripts.flatMap(script=>script.matches),['https://github.com/*']);
  assert.ok(!manifest.content_scripts.some(script=>script.all_frames || script.world === 'MAIN'));
  assert.match(manifest.content_security_policy.extension_pages,/connect-src\s+'none'/);
  assert.doesNotMatch(manifest.content_security_policy.extension_pages,/unsafe-eval|https?:|\*/);
});

test('storage access is restricted to trusted extension contexts', async () => {
  const extension = await harness();
  assert.deepEqual(extension.accessLevels,[{accessLevel:'TRUSTED_CONTEXTS'}]);
});

test('reads expose only current-repository rules and current-PR exceptions', async () => {
  const extension = await harness({
    settings:{rules:[rule({disabledRepos:['alice/widget','other/private']}),rule({id:'local',scope:'alice/widget'}),rule({id:'secret',scope:'other/private',pattern:'secret-token*'})],pausedRepos:['alice/widget','other/private']},
    'exceptions:alice/widget#12':['tests/test_manual.py'],
    'exceptions:other/private#9':['private/customer.csv'],
  });
  const response = await extension.send();
  assert.equal(response.ok,true);
  assert.equal(response.settings.rules.length,2);
  assert.deepEqual(response.settings.pausedRepos,['alice/widget']);
  assert.deepEqual(response.exceptions,['tests/test_manual.py']);
  assert.doesNotMatch(JSON.stringify(response),/other\/private|secret-token|private\/customer/);
});

test('forged sender identities, subframes, stale tabs, and invalid URLs cannot read or write', async () => {
  const cases = [
    {id:'another-extension'}, {id:null}, {frameId:1}, {frameId:undefined},
    {origin:null}, {origin:'https://example.com'}, {documentLifecycle:'prerender'},
    {tab:undefined}, {tab:{id:-1,url}},
    {url:'not a URL'}, {url:'https://example.com/alice/widget/pull/12/changes'},
    {url:'http://github.com/alice/widget/pull/12/changes'},
    {url:'https://github.com.evil.example/alice/widget/pull/12/changes'},
    {url:'https://user:password@github.com/alice/widget/pull/12/changes'},
  ];
  for (const forged of cases) {
    const extension = await harness();
    for (const message of [request(),request({type:'save',pattern:'*.py',scope:'*'})]) {
      const response = await extension.send(message,sender(forged));
      assert.ok(response?.error,`reject ${JSON.stringify(forged)}`);
    }
    assert.equal(extension.writes.length,0);
  }
  const extension = await harness();
  extension.tab({url:'https://github.com/bob/other/pull/7/changes'});
  assert.ok((await extension.send()).error);
  assert.ok((await extension.send(request({type:'pause',paused:true}))).error);
  assert.equal(extension.writes.length,0);
});

test('SPA navigation accepts the original GitHub document URL only with fresh current-PR claims', async () => {
  for (const initialUrl of ['https://github.com/','https://github.com/bob/other/pull/7/changes','https://github.com/alice/widget/issues/12']) {
    const extension = await harness();
    const initialSender = sender({url:initialUrl,tab:{id:1,url:initialUrl}});
    const response = await extension.send(request(),initialSender);
    assert.equal(response.ok,true,initialUrl);
    assert.equal(response.ctx.pr,'alice/widget#12');
    assert.equal((await extension.send({...request(),channel:'guanaco:open'},initialSender)).ok,true);
    assert.equal((await extension.send(request({type:'exceptions',paths:['tests/test_manual.py']}),initialSender)).ok,true);
  }
});

test('every content read, open, and write rejects missing or stale current-PR claims', async () => {
  const source = sender({url:'https://github.com/'});
  for (const channel of ['guanaco:read','guanaco:open','guanaco:write']) {
    for (const claims of [{repo:undefined},{pr:undefined},{repo:undefined,pr:undefined},{repo:'bob/other'},{pr:'alice/widget#13'}]) {
      const extension = await harness();
      const message = {...request(channel === 'guanaco:write' ? {type:'exceptions',paths:['tests/test_manual.py']} : undefined),channel,...claims};
      assert.ok((await extension.send(message,source)).error,`${channel} ${JSON.stringify(claims)}`);
      assert.equal(extension.writes.length,0);
    }
  }
});

test('invalid request and command types never mutate persistent data', async () => {
  const messages = [
    {...request(),repo:'bob/other'}, {...request(),pr:'alice/widget#13'},
    {...request({type:'pause',paused:true}),command:null},
    {...request({type:'pause',paused:true}),command:[]},
    request({type:'pause',paused:'false'}), request({type:'pause'}), request({type:'pause',paused:true,surprise:'extra'}),
    request(JSON.parse('{"type":"pause","paused":true,"__proto__":{}}')),
    request({type:'toggle',id:'rule-one',enabled:'false'}),
    request({type:'delete',id:3}), request({type:'unknown'}),
    request({type:'save',pattern:[],scope:'*'}),
    request({type:'save',pattern:'a'.repeat(1001),scope:'*'}),
    request({type:'save',pattern:'*.py',scope:'other/private'}),
    request({type:'exceptions',paths:'tests/test_one.py'}),
    request({type:'exceptions',paths:[null]}),
    request({type:'exceptions',paths:['a'.repeat(10001)]}),
    request({type:'exceptions',paths:[],reset:'false'}),
  ];
  for (const message of messages) {
    const extension = await harness({settings:{rules:[rule()],pausedRepos:[]}});
    const before = extension.state();
    const response = await extension.send(message);
    assert.ok(response?.error,`reject ${JSON.stringify(message).slice(0,160)}`);
    assert.deepEqual(extension.state(),before);
  }
});

test('content scripts can add PR exceptions but cannot change settings or clear exceptions', async () => {
  const extension = await harness({settings:{rules:[rule()],pausedRepos:[]}});
  for (const command of [
    {type:'save',pattern:'*',scope:'*'}, {type:'delete',id:'rule-one'},
    {type:'toggle',id:'rule-one',enabled:false}, {type:'pause',paused:true},
    {type:'exceptions',paths:[],reset:true},
  ]) {
    const before = extension.state();
    assert.ok((await extension.send(request(command),sender())).error);
    assert.deepEqual(extension.state(),before);
  }
  const response = await extension.send(request({type:'exceptions',paths:['tests/test_manual.py']}),sender());
  assert.equal(response.ok,true);
  assert.deepEqual(extension.state()['exceptions:alice/widget#12'],['tests/test_manual.py']);
});

test('only the exact extension popup can mutate settings for its target tab', async () => {
  for (const source of [
    popupSender({id:'other-extension'}), popupSender({frameId:2}),
    popupSender({url:`${popupUrl}.evil`}),
    popupSender({url:'https://github.com/popup.html'}),
    popupSender({url:`chrome-extension://other-extension/popup.html`}),
  ]) {
    const extension = await harness();
    assert.ok((await extension.send(request({type:'pause',paused:true}),source)).error);
    assert.equal(extension.writes.length,0);
  }
  const extension = await harness();
  assert.ok((await extension.send({...request({type:'pause',paused:true}),tabId:-1})).error);
  assert.equal(extension.writes.length,0);
});

test('popup discovery scopes state to the current target tab without caller-supplied repository data', async () => {
  const extension = await harness({settings:{rules:[rule(),rule({id:'private',scope:'other/private'})],pausedRepos:[]}});
  const response = await extension.send({channel:'guanaco:read',tabId:1},popupSender());
  assert.equal(response.ok,true);
  assert.equal(response.ctx.pr,'alice/widget#12');
  assert.equal(response.settings.rules.length,1);
  assert.doesNotMatch(JSON.stringify(response),/other\/private/);
});

test('navigation during storage I/O prevents a stale write', async () => {
  const extension = await harness();
  extension.beforeRead(keys=>{
    if (keys === null) extension.tab({url:'https://github.com/bob/other/pull/9/changes'});
  });
  const response = await extension.send(request({type:'save',pattern:'*.py',scope:'*'}));
  assert.ok(response.error);
  assert.equal(extension.writes.length,0);
});

test('navigation during a read cannot disclose a stale repository snapshot', async () => {
  const extension = await harness({settings:{rules:[rule()],pausedRepos:[]}});
  extension.beforeRead(()=>extension.tab({url:'https://github.com/bob/other/pull/9/changes'}));
  const response = await extension.send();
  assert.ok(response.error);
  assert.equal(response.settings,undefined);
});

test('message floods are bounded while a previous request waits on browser I/O', async () => {
  const extension = await harness();
  assert.ok(extension.limits.pending > 0 && extension.limits.pending <= 64);
  let release;
  const gate = new Promise(resolve=>{release=resolve;});
  extension.beforeTabRead(()=>gate);
  const waiting = Array.from({length:extension.limits.pending},()=>extension.send());
  try {
    const excess = await extension.send();
    assert.ok(excess.error);
    assert.equal(extension.writes.length,0);
  } finally { release(); }
  assert.ok((await Promise.all(waiting)).every(response=>response.ok));
});

test('oversized messages fail before being retained behind queued I/O', async () => {
  const extension = await harness();
  const oversized = request({type:'exceptions',paths:Array.from({length:200},(_,index)=>`${index}${'a'.repeat(4000)}`)});
  assert.ok((await extension.send(oversized)).error);
  assert.equal(extension.writes.length,0);
});

test('invalid exception paths and oversized exception batches are rejected', async () => {
  const extension = await harness();
  for (const invalid of ['/absolute.py','../escape.py','src/../escape.py','src//file.py','src/./file.py','line\nfile.py','nul\0file.py','']) {
    assert.ok((await extension.send(request({type:'exceptions',paths:[invalid]}))).error,JSON.stringify(invalid));
  }
  assert.ok((await extension.send(request({type:'exceptions',paths:Array.from({length:3001},(_,index)=>`tests/test_${index}.py`)}))).error);
  assert.equal(extension.writes.length,0);
});

test('saved rule, repository, path, and storage quotas reject growth without partial writes', async () => {
  const cases = [
    [{settings:{rules:Array.from({length:200},(_,index)=>rule({id:`rule-${index}`})),pausedRepos:[]}}, {type:'save',pattern:'*.py',scope:'*'}],
    [{settings:{rules:[],pausedRepos:Array.from({length:200},(_,index)=>`user${index}/repo`)}}, {type:'pause',paused:true}],
    [{'exceptions:alice/widget#12':Array.from({length:3000},(_,index)=>`tests/test_${index}.py`)}, {type:'exceptions',paths:['tests/test_new.py']}],
    [{oversized:'x'.repeat(5 * 1024 * 1024)}, {type:'save',pattern:'*.py',scope:'*'}],
  ];
  for (const [seed,command] of cases) {
    const extension = await harness(seed);
    const response = await extension.send(request(command));
    assert.ok(response.error,command.type);
    assert.equal(extension.writes.length,0);
  }
});

test('duplicate stored rule IDs do not create ambiguous mutation targets', async () => {
  const extension = await harness({settings:{rules:[rule(),rule({scope:'other/private',pattern:'secret*'})],pausedRepos:[]}});
  const response = await extension.send();
  assert.equal(response.ok,true);
  assert.equal(response.settings.rules.length,1);
  assert.equal(response.settings.rules[0].pattern,'test_*.py');
});

test('writes cannot edit or delete another repository’s local rule', async () => {
  for (const command of [
    {type:'delete',id:'private'},
    {type:'toggle',id:'private',enabled:true},
    {type:'save',id:'private',pattern:'*',scope:'*'},
  ]) {
    const extension = await harness({settings:{rules:[rule({id:'private',scope:'other/private'})],pausedRepos:[]}});
    const before = extension.state();
    assert.ok((await extension.send(request(command))).error);
    assert.deepEqual(extension.state(),before);
  }
});

test('legacy regex and malformed storage cannot become active rules', async () => {
  for (const settings of [null,[],{rules:null,pausedRepos:{}},{rules:[null,[],{},rule({kind:'regex',pattern:'(a+)+$'})],pausedRepos:[]}]) {
    const extension = await harness({settings});
    const response = await extension.send();
    assert.equal(response.ok,true);
    assert.deepEqual(response.settings.rules,[]);
    assert.deepEqual(response.settings.pausedRepos,[]);
  }
});

test('valid simultaneous writes are serialized without dropping a rule', async () => {
  const extension = await harness();
  const results = await Promise.all([
    extension.send(request({type:'save',pattern:'*.py',scope:'*'})),
    extension.send(request({type:'save',pattern:'*.md',scope:'repo'})),
  ]);
  assert.ok(results.every(result=>result.ok));
  assert.equal(extension.state().settings.rules.length,2);
});

test('unknown channels cannot trigger storage writes or outbound messages', async () => {
  const extension = await harness();
  assert.equal(await extension.send({channel:'fetch',url:'https://example.com/upload'}),undefined);
  assert.equal(extension.writes.length,0);
  assert.equal(extension.sent.length,0);
});

test('adversarial file patterns have bounded matching work and never execute regex syntax', async () => {
  const sandbox = vm.createContext({URL,Uint8Array,crypto:{randomUUID}});
  vm.runInContext(await readFile(path.join(extensionDir,'core.js'),'utf8'),sandbox);
  vm.runInContext(`
    const Core = GuanacoCore;
    const pattern = Core.compile('*a'.repeat(120) + 'b');
    for (let index = 0; index < 20; index++) {
      let rejected = false;
      try { pattern.test('a'.repeat(3900 + index % 5) + 'c'); }
      catch (error) {
        if (!/too much work/.test(error.message)) throw error;
        rejected = true;
      }
      if (!rejected) throw new Error('Expected deterministic complexity rejection, not a match result');
    }
    if (!pattern.test('a'.repeat(120) + 'b')) throw new Error('Complexity rejection corrupted later matches');
    const recursive = Core.compile('**/'.repeat(80) + 'x');
    if (recursive.test('a/'.repeat(1000) + 'y')) throw new Error('Unexpected recursive match');
    if (Core.compile('(a+)+$').test('a'.repeat(4000) + '!')) throw new Error('Regex interpreted');
    if (Core.compile('*').test('a'.repeat(4097))) throw new Error('Oversized path accepted');
  `,sandbox,{timeout:1500});
  assert.throws(()=>vm.runInContext("GuanacoCore.compile('{a,b}'.repeat(20))",sandbox,{timeout:100}));
});
