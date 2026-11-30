import {test as base,expect,chromium} from '@playwright/test';
import path from 'node:path';
import {focusFixture} from './fixture.js';

const test=base.extend({extension:async({},use,testInfo)=>{
  const directory=path.resolve('extension');
  const context=await chromium.launchPersistentContext(testInfo.outputPath('profile'),{
    channel:'chromium',headless:true,args:[`--disable-extensions-except=${directory}`,`--load-extension=${directory}`],
  });
  let worker=context.serviceWorkers()[0];if(!worker)worker=await context.waitForEvent('serviceworker');
  const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
  try{await use({context,worker,page,errors});expect(errors).toEqual([]);}finally{await context.close();}
}});

async function popupFor({context,worker},page){
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,page.url());
  const popup=await context.newPage();await popup.goto(worker.url().replace('background.js',`popup.html?tab=${tabId}`));
  await expect(popup.locator('#main')).toBeVisible();
  return {popup,tabId};
}
async function setup(extension,options={}){
  const {context,worker,page}=extension;
  await worker.evaluate(()=>chrome.storage.local.set({settings:{rules:[],pausedRepos:[]}}));
  await context.route('https://github.com/**',route=>route.fulfill({contentType:'text/html',body:focusFixture(options)}));
  await page.goto('https://github.com/alice/widget/pull/12/changes');
  await expect(page.locator('#github-guanaco')).toBeAttached();
  return popupFor(extension,page);
}
function guide(steps,extra={}){
  return {version:1,repo:'alice/widget',pr:12,headSha:'a'.repeat(40),title:'Follow the request',steps,...extra};
}
async function start(popup,value){
  if(!await popup.locator('#focus-input').isVisible())await popup.locator('#review-guide > summary').click();
  await popup.locator('#focus-input').fill(typeof value==='string'?value:JSON.stringify(value));
  await expect(popup.locator('#focus-start')).toBeEnabled();await popup.locator('#focus-start').click();
}
async function state(popup,tabId,pr='alice/widget#12'){
  return popup.evaluate(async({tabId,pr})=>{
    try{const result=await chrome.tabs.sendMessage(tabId,{channel:'guanaco:status',pr},{frameId:0});return result?.state;}catch{return null;}
  },{tabId,pr});
}
async function mounted(page,file){
  await expect(page.locator('main > [role="region"]')).toHaveCount(1);
  await expect(page.locator('main > [role="region"] [data-file-path]')).toHaveAttribute('data-file-path',file,{timeout:12000});
}

test('ordered review uses native single-file diffs and never marks selected files viewed',async({extension})=>{
  const {page,worker,context}=extension,{popup,tabId}=await setup(extension);
  const literalNote='<img src=x onerror="window.__guideXss=1">';
  const steps=[
    {path:'tests/test_service.py',line:17,side:'right',title:'Check the behavior',note:'Start with the test.'},
    {path:'BUILD',line:17,side:'right',note:'Then inspect build inputs.'},
    {path:'src/already.py',line:17,side:'right',note:'This file was already viewed.'},
    {path:'src/service.py',line:16,side:'left',note:'Finish at the implementation.'},
    {path:'src/service.py',line:18,side:'right',note:literalNote},
  ];
  await start(popup,guide(steps));await mounted(page,steps[0].path);
  await expect(page).toHaveURL(/mode=single/);
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.verified).toBe(true);
  await expect(page.locator('[data-guanaco-anchor][data-diff-side="right"][data-line-number="17"]')).toHaveCount(1);
  await worker.evaluate(()=>chrome.storage.local.set({settings:{rules:[{id:'all-files',kind:'glob',pattern:'*',scope:'*',disabledRepos:[]}],pausedRepos:[]},revision:1}));
  for(let index=1;index<steps.length;index++){
    await popup.locator('#focus-next').click();await mounted(page,steps[index].path);
    await expect.poll(async()=>(await state(popup,tabId))?.focus?.index).toBe(index);
    if(steps[index].line)await expect(page.locator(`[data-guanaco-anchor][data-diff-side="${steps[index].side}"][data-line-number="${steps[index].line}"]`)).toHaveCount(1);
  }
  const accessibility=await context.newCDPSession(page);
  const tree=await accessibility.send('Accessibility.getFullAXTree');
  expect(tree.nodes.some(node=>node.name?.value?.includes(literalNote))).toBe(true);
  expect(await page.evaluate(()=>window.__guideXss)).toBeUndefined();
  await accessibility.detach();
  await popup.locator('#focus-previous').click();await mounted(page,steps[3].path);
  await expect(page.locator('[data-guanaco-anchor][data-diff-side="left"][data-line-number="16"]')).toHaveCount(1);
  await page.waitForTimeout(1000);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
  expect(await page.evaluate(()=>window.fixture.viewed['tests/test_service.py'])).toBe(false);
  expect(await page.evaluate(()=>window.fixture.viewed.BUILD)).toBe(false);
  expect(await page.evaluate(()=>window.fixture.viewed['src/already.py'])).toBe(true);
  const filesMounted=await page.evaluate(()=>window.fixture.mounts);
  const requested=filesMounted.filter(file=>steps.some(step=>step.path===file)).filter((file,index,files)=>index===0||file!==files[index-1]);
  // Consecutive steps in the same file change only the line, not file order.
  expect(requested.slice(-4)).toEqual(steps.slice(0,4).map(step=>step.path));
});

test('returning to normal keeps automatic viewing held until explicit resume',async({extension})=>{
  const {page,worker}=extension,{popup,tabId}=await setup(extension);
  await start(popup,'tests/test_service.py\nBUILD');await mounted(page,'tests/test_service.py');
  await worker.evaluate(()=>chrome.storage.local.set({settings:{rules:[{id:'all-files',kind:'glob',pattern:'*',scope:'*',disabledRepos:[]}],pausedRepos:[]},revision:1}));
  await popup.locator('#focus-exit').click();
  await expect(page).not.toHaveURL(/mode=single/);
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.hold).toBe(true);
  await page.waitForTimeout(1200);expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
  await expect(popup.locator('#focus-resume')).toBeVisible();await popup.locator('#focus-resume').click();
  await expect.poll(()=>page.evaluate(()=>window.fixture.toggles.filter(toggle=>toggle.viewed).length),{timeout:15000}).toBe(5);
  expect(await page.evaluate(()=>window.fixture.toggles.some(toggle=>toggle.path==='src/already.py'))).toBe(false);
});

test('stale guide head is reported and cannot silently navigate as verified',async({extension})=>{
  const {page}=extension,{popup,tabId}=await setup(extension);
  await start(popup,guide([{path:'src/service.py',line:17,side:'right',note:'Pinned to an older commit.'}],{headSha:'b'.repeat(40)}));
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.message||'',{timeout:12000}).toMatch(/head|commit|changed|stale|match/i);
  expect((await state(popup,tabId))?.focus?.verified).not.toBe(true);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});

test('unavailable files and lines are explicit while review progress remains untouched',async({extension})=>{
  const {page}=extension,{popup,tabId}=await setup(extension);
  await start(popup,guide([{path:'src/service.py',line:999,side:'right',note:'This line is outside the available diff.'}]));
  await mounted(page,'src/service.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.message||'').toMatch(/line|available|loaded|999/i);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
  await popup.locator('#focus-exit').click();
  await start(popup,'missing/not-in-this-pr.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.message||'',{timeout:12000}).toMatch(/missing|not.*(found|available|changed)|unavailable/i);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});

test('a different PR clears the active guide and its navigation state',async({extension})=>{
  const {page}=extension,{popup}=await setup(extension);
  await start(popup,guide([{path:'src/service.py',line:17,side:'right',note:'Only for this PR.'}]));
  await mounted(page,'src/service.py');
  await page.goto('https://github.com/alice/widget/pull/13/changes');
  const other=await popupFor(extension,page);
  await expect.poll(async()=>Boolean((await state(other.popup,other.tabId,'alice/widget#13'))?.focus?.active)).toBe(false);
  expect((await state(other.popup,other.tabId,'alice/widget#13'))?.focus?.hold).not.toBe(true);
  await expect(other.popup.locator('#focus-progress')).toBeHidden();
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});

async function gateFocusWrite(worker,index=null){
  await worker.evaluate(index=>{
    const original=chrome.storage.session.set.bind(chrome.storage.session);
    globalThis.focusGateEntered=false;let held=false;
    chrome.storage.session.set=async values=>{
      await original(values);
      const entry=Object.entries(values).find(([key,value])=>key.startsWith('guanacoFocus:')&&value?.active&&(index===null||value.index===index));
      if(!held&&entry){held=true;globalThis.focusGateEntered=true;await new Promise(resolve=>{globalThis.releaseFocusGate=resolve;});}
    };
  },index);
}
async function sendFocus(popup,tabId,action){
  return popup.evaluate(({tabId,action})=>chrome.tabs.sendMessage(tabId,{channel:'guanaco:focus-action',pr:'alice/widget#12',action},{frameId:0}),{tabId,action});
}

// A guide may begin while GitHub is acknowledging a previously issued click.
// That one click may finish, but entering the guide must block every later one.
test('starting a guide during an in-flight Viewed action blocks the rest of the queue',async({extension})=>{
  const {page,worker}=extension,{popup,tabId}=await setup(extension,{viewDelay:1400});
  await popup.locator('#review-guide > summary').click();await popup.locator('#focus-input').fill('tests/test_service.py\nBUILD');
  await expect(popup.locator('#focus-start')).toBeEnabled();
  await worker.evaluate(()=>chrome.storage.local.set({settings:{rules:[{id:'all-files',kind:'glob',pattern:'*',scope:'*',disabledRepos:[]}],pausedRepos:[]},revision:1}));
  await expect.poll(()=>page.evaluate(()=>window.fixture.toggles.length)).toBe(1);
  await expect(page.locator('[data-loading="true"]')).toHaveCount(1);
  await popup.locator('#focus-start').click();await mounted(page,'tests/test_service.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.verified).toBe(true);
  await page.waitForTimeout(900);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([{path:'src/main.py',viewed:true}]);
  expect(await page.evaluate(()=>window.fixture.viewed['tests/test_service.py'])).toBe(false);
});

test('a delayed guide response cannot appear after SPA navigation to another PR',async({extension})=>{
  const {page,worker}=extension,{popup}=await setup(extension);
  await gateFocusWrite(worker);
  await start(popup,guide([{path:'src/service.py',line:17,side:'right',note:'Scoped delayed note.'}]));
  await expect.poll(()=>worker.evaluate(()=>globalThis.focusGateEntered)).toBe(true);
  await page.evaluate(()=>{
    window.fixture.foreignGuideVisible=false;
    new MutationObserver(()=>{const host=document.getElementById('github-guanaco-focus');if(location.pathname.includes('/13/')&&host&&!host.hidden)window.fixture.foreignGuideVisible=true;}).observe(document.documentElement,{subtree:true,attributes:true,childList:true});
    history.pushState({},'','/alice/widget/pull/13/changes');document.getElementById('prs-files-anchor-tab').href='/alice/widget/pull/13/changes';
  });
  await page.waitForTimeout(900);await worker.evaluate(()=>globalThis.releaseFocusGate());
  const other=await popupFor(extension,page);
  await expect.poll(async()=>(await state(other.popup,other.tabId,'alice/widget#13'))?.focus?.active||false).toBe(false);
  await page.waitForTimeout(700);
  expect(await page.evaluate(()=>window.fixture.foreignGuideVisible)).toBe(false);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
  await expect(page.locator('#github-guanaco-focus')).toBeHidden();
});

test('a pending step write rejects overlapping actions without adopting an older step',async({extension})=>{
  const {page,worker}=extension,{popup,tabId}=await setup(extension);
  await start(popup,'src/main.py\nsrc/service.py\nBUILD');await mounted(page,'src/main.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.verified).toBe(true);
  await gateFocusWrite(worker,1);
  const pending=sendFocus(popup,tabId,'next');
  await expect.poll(()=>worker.evaluate(()=>globalThis.focusGateEntered)).toBe(true);
  const overlap=await sendFocus(popup,tabId,'next');expect(overlap.error).toMatch(/still finishing/i);
  await worker.evaluate(()=>globalThis.releaseFocusGate());expect(await pending).toEqual({ok:true});
  await mounted(page,'src/service.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.index).toBe(1);
  expect(await sendFocus(popup,tabId,'next')).toEqual({ok:true});await mounted(page,'BUILD');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.index).toBe(2);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});

for(const mutation of ['text','replacement'])test(`a ${mutation} change to the verified native row invalidates its note`,async({extension})=>{
  const {page,context,worker}=extension,{popup,tabId}=await setup(extension);
  const note='Temporary guide note 7291';
  await start(popup,guide([{path:'src/service.py',line:17,side:'right',note}],{title:'Temporary guide title 7291'}));
  await mounted(page,'src/service.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.verified).toBe(true);
  const accessibility=await context.newCDPSession(page);
  expect((await accessibility.send('Accessibility.getFullAXTree')).nodes.some(node=>node.name?.value===note)).toBe(true);
  const stores=await worker.evaluate(async()=>({local:await chrome.storage.local.get(null),session:await chrome.storage.session.get(null)}));
  expect(JSON.stringify(stores.local)).not.toContain('7291');expect(JSON.stringify(stores.session)).toContain(note);
  await page.evaluate(mutation=>{
    const row=document.querySelector('[data-guanaco-anchor]').closest('tr');
    if(mutation==='text')row.querySelector('[data-diff-cell="text"][data-diff-side="right"]').firstChild.nodeValue='Changed native source text';
    else row.replaceWith(row.cloneNode(true));
  },mutation);
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.verified).toBe(false);
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.message||'').toMatch(/rendered diff changed/i);
  expect((await accessibility.send('Accessibility.getFullAXTree')).nodes.some(node=>node.name?.value===note)).toBe(false);
  await accessibility.detach();expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});

test('an unavailable renamed path remains an explicit step until the user advances',async({extension})=>{
  const {page}=extension,{popup,tabId}=await setup(extension);
  await start(popup,'src/service.py\nrenamed/old-service.py\nBUILD');await mounted(page,'src/service.py');
  await popup.locator('#focus-next').click();
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.message||'',{timeout:12000}).toMatch(/missing|not.*(found|available|changed)|unavailable/i);
  const focus=(await state(popup,tabId)).focus;
  expect(focus.index).toBe(1);expect(focus.payload.steps.map(step=>step.path)).toEqual(['src/service.py','renamed/old-service.py','BUILD']);
  await popup.locator('#focus-next').click();await mounted(page,'BUILD');
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});

test('an unsafe native-looking disclosure button is never activated',async({extension})=>{
  const {page}=extension,{popup,tabId}=await setup(extension,{unsafeExpand:true});
  await start(popup,guide([{path:'src/service.py',line:999,side:'right',note:'Unavailable line.'}]));await mounted(page,'src/service.py');
  await expect.poll(async()=>(await state(popup,tabId))?.focus?.message||'').toMatch(/line|available|999/i);
  expect(await page.evaluate(()=>window.fixture.disclosureClicks)).toEqual([]);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
});
