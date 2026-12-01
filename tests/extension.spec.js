import { test as base, expect, chromium } from '@playwright/test';
import path from 'node:path';
import { fixture, virtualizedFixture } from './fixture.js';

const test=base.extend({extension:async({},use,testInfo)=>{
  const dir=path.resolve('extension');
  const context=await chromium.launchPersistentContext(testInfo.outputPath('profile'),{channel:'chromium',headless:true,args:[`--disable-extensions-except=${dir}`,`--load-extension=${dir}`]});
  let worker=context.serviceWorkers()[0];if(!worker)worker=await context.waitForEvent('serviceworker');
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await use({context,worker,page,errors});expect(errors).toEqual([]);await context.close();
}});
const pattern='test_*.py';
const rule={id:'test-rule',pattern,kind:'glob',scope:'*',disabledRepos:[]};
const viewed=(page,index=0)=>page.locator('[role="region"]').nth(index).locator('[aria-pressed]');
async function setup(extension,{rules=[],...options}={}){
  const {context,worker,page}=extension;
  await worker.evaluate(rules=>chrome.storage.local.set({settings:{rules,pausedRepos:[]}}),rules);
  await context.route('https://github.com/**',route=>route.fulfill({contentType:'text/html',body:fixture(options)}));
  await page.goto('https://github.com/alice/widget/pull/12/changes');
  await expect(page.locator('#github-guanaco')).toBeAttached();
  return openPopup(extension,page);
}
async function setupVirtual(extension,{rules=[rule],...options}={}){
  const {context,worker,page}=extension;
  await worker.evaluate(rules=>chrome.storage.local.set({settings:{rules,pausedRepos:[]}}),rules);
  await context.route('https://github.com/**',route=>route.fulfill({contentType:'text/html',body:virtualizedFixture(options)}));
  await page.goto('https://github.com/alice/widget/pull/12/changes');
  await expect(page.locator('#github-guanaco')).toBeAttached();
  return openPopup(extension,page);
}
async function openPopup({context,worker},target){
  const url=target.url();
  const tabId=await worker.evaluate(async url=>(await chrome.tabs.query({})).find(tab=>tab.url===url).id,url);
  const popup=await context.newPage();
  await popup.goto(worker.url().replace('background.js',`popup.html?tab=${tabId}`));
  await expect(popup.locator('#main')).toBeVisible();
  return popup;
}
async function save(popup,value=pattern){
  await popup.locator('#add').click();await popup.locator('#pattern').fill(value);
  await expect(popup.locator('#save')).toBeEnabled();await popup.locator('#save').click();
}

test('empty install, glob preview, automatic viewing, undo and persistent exceptions',async({extension})=>{
  const {page,worker}=extension,popup=await setup(extension);
  await expect(popup.locator('#empty')).toContainText('A little less clicking');
  await popup.locator('#add').click();await popup.locator('#pattern').fill(pattern);
  await expect(popup.locator('#preview')).toContainText('2 matching files');
  await expect(popup.locator('#preview code')).toHaveCount(2);
  await expect(viewed(page)).toHaveAttribute('aria-pressed','false');
  await popup.locator('#save').click();
  await expect(viewed(page)).toHaveAttribute('aria-pressed','true');
  await expect(viewed(page,1)).toHaveAttribute('aria-pressed','false');
  await expect(popup.locator('#undo')).toHaveText('Undo 1 from this visit');
  await popup.locator('#undo').click();await expect(viewed(page)).toHaveAttribute('aria-pressed','false');
  await expect(viewed(page,2)).toHaveAttribute('aria-pressed','true');
  await page.reload();await page.waitForTimeout(1000);await expect(viewed(page)).toHaveAttribute('aria-pressed','false');
  expect((await worker.evaluate(()=>chrome.storage.local.get(null)))['exceptions:alice/widget#12']).toEqual(['tests/test_first.py']);
  await popup.locator('#reset').click();await expect(viewed(page)).toHaveAttribute('aria-pressed','true');
});

test('invalid glob, compact overflow preview, and no raw regex execution',async({extension})=>{
  const popup=await setup(extension);await popup.locator('#add').click();await popup.locator('#pattern').fill('[');
  await expect(popup.locator('#preview')).toContainText('Close');await expect(popup.locator('#save')).toBeDisabled();
  await popup.locator('#pattern').fill('*');await expect(popup.locator('#preview')).toContainText('and 1 more');
  await expect(popup.locator('#preview code')).toHaveCount(2);
  await popup.locator('#pattern').fill('(a+)+$');await expect(popup.locator('#preview')).toContainText('0 matching files');
});

test('saved rules handle late headers and respect manual uncheck',async({extension})=>{
  const {page}=extension;await setup(extension,{rules:[rule],count:1});
  await expect(viewed(page)).toHaveAttribute('aria-pressed','true');
  await page.evaluate(()=>{
    const region=document.querySelector('[role="region"]').cloneNode(true);region.id='diff-late';region.setAttribute('aria-labelledby','heading-late');
    region.querySelector('h3').id='heading-late';region.querySelector('code').textContent='\u200etests/test_late.py\u200e';
    region.querySelector('[data-file-path]').setAttribute('data-file-path','tests/test_late.py');region.querySelector('[aria-pressed]').setAttribute('aria-pressed','false');document.querySelector('main').append(region);
  });
  await expect(viewed(page,1)).toHaveAttribute('aria-pressed','true');
  await viewed(page).click();await page.waitForTimeout(1000);await expect(viewed(page)).toHaveAttribute('aria-pressed','false');
  await page.reload();await page.waitForTimeout(1000);await expect(viewed(page)).toHaveAttribute('aria-pressed','false');
});

test('legacy controls skip already viewed files',async({extension})=>{
  const {page}=extension;await setup(extension,{rules:[rule],legacy:true});
  const controls=page.locator('input.js-reviewed-checkbox');await expect(controls.nth(0)).toBeChecked();await expect(controls.nth(1)).not.toBeChecked();await expect(controls.nth(2)).toBeChecked();
  await controls.nth(0).uncheck();await page.waitForTimeout(1000);await expect(controls.nth(0)).not.toBeChecked();
});

test('repository overrides and SPA navigation cancel stale work',async({extension})=>{
  const {page}=extension,popup=await setup(extension,{rules:[{...rule,disabledRepos:['alice/widget']}]});
  await expect(popup.locator('#rules input')).not.toBeChecked();await expect(viewed(page)).toHaveAttribute('aria-pressed','false');
  await page.evaluate(()=>history.pushState({},'','/bob/other/pull/5/changes'));
  await expect(viewed(page)).toHaveAttribute('aria-pressed','true');
  const second=await openPopup(extension,page);await expect(second.locator('#repo')).toHaveText('bob/other  /  #5');
  await page.evaluate(()=>history.pushState({},'','/bob/other/issues/5'));
  await expect(second.locator('#main')).toBeHidden();
});

test('pause stops pending work and resume continues',async({extension})=>{
  const {page}=extension,popup=await setup(extension);
  await page.evaluate(()=>document.querySelectorAll('[aria-pressed]')[2].setAttribute('aria-pressed','false'));
  await save(popup);await expect(viewed(page)).toHaveAttribute('aria-pressed','true');
  await popup.locator('#pause').click();await page.waitForTimeout(1200);await expect(viewed(page,2)).toHaveAttribute('aria-pressed','false');
  await popup.locator('#pause').click();await expect(viewed(page,2)).toHaveAttribute('aria-pressed','true');
});

test('late discovery counts pending controls and escapes filenames',async({extension})=>{
  const {page}=extension,popup=await setup(extension,{rules:[rule],count:1});
  await page.evaluate(()=>{
    const tree=document.createElement('div');tree.id='pr-file-tree';const leaf=document.createElement('li');leaf.role='treeitem';leaf.id='tests/test_<img src=x onerror=alert(1)>.py';
    const link=document.createElement('a');link.href='#diff-'+ 'a'.repeat(64);leaf.append(link);tree.append(leaf);document.body.append(tree);document.querySelector('.sr-only').textContent='0 of 5 files viewed';
  });
  await expect(popup.locator('#coverage')).toContainText('2 of 5 files found');
  await expect(popup.locator('#coverage')).toContainText('1 waiting to load');
  await popup.locator('#add').click();await popup.locator('#pattern').fill('*test_*');await expect(popup.locator('#preview')).toContainText('<img src=x onerror=alert(1)>');await expect(popup.locator('#preview img')).toHaveCount(0);
});

test('rollback reports unconfirmed without retry loop',async({extension})=>{
  const {page}=extension,popup=await setup(extension,{rules:[rule],count:1,failure:true});
  await expect(popup.locator('#status')).toContainText('1 unconfirmed',{timeout:10000});await page.waitForTimeout(800);expect(await page.evaluate(()=>window.clicks.length)).toBe(1);
});

test('two popups save rules without lost updates',async({extension})=>{
  const {context,worker}=extension,popup=await setup(extension);
  const second=await context.newPage();await second.goto('https://github.com/bob/other/pull/5/changes');const other=await openPopup(extension,second);
  await Promise.all([save(popup,'*.md'),save(other,'*.json')]);
  await expect.poll(async()=>(await worker.evaluate(()=>chrome.storage.local.get('settings'))).settings.rules.length).toBe(2);
});

test('page cannot inspect or submit rules; synthetic popup events cannot save',async({extension})=>{
  const {page,worker}=extension,popup=await setup(extension);
  expect(await page.evaluate(()=>document.getElementById('github-guanaco').shadowRoot)).toBeNull();
  expect(await page.evaluate(()=>document.querySelector('#pattern'))).toBeNull();
  await popup.locator('#add').click();await popup.locator('#pattern').fill('*');await expect(popup.locator('#save')).toBeEnabled();
  await popup.evaluate(()=>{document.getElementById('save').click();document.getElementById('editor').requestSubmit();});
  await popup.waitForTimeout(200);
  expect((await worker.evaluate(()=>chrome.storage.local.get('settings'))).settings.rules).toEqual([]);
});

test('lookalike controls in comments, submit buttons, and duplicate headers are not clicked',async({extension})=>{
  const {page}=extension,popup=await setup(extension);
  await page.evaluate(()=>{
    const first=document.querySelector('[role="region"]');
    const comment=document.createElement('div');comment.className='markdown-body';
    const fake=first.cloneNode(true);fake.id='diff-forged';fake.setAttribute('aria-labelledby','heading-forged');fake.querySelector('h3').id='heading-forged';
    fake.querySelector('code').textContent='\u200etests/test_forged.py\u200e';fake.querySelector('[data-file-path]').setAttribute('data-file-path','tests/test_forged.py');comment.append(fake);document.querySelector('main').append(comment);
    first.querySelector('[aria-pressed]').type='submit';
    const duplicate=document.querySelectorAll('[role="region"]')[2].cloneNode(true);duplicate.id='diff-copy';duplicate.querySelector('[aria-pressed]').setAttribute('aria-pressed','false');document.querySelector('main').append(duplicate);
  });
  await save(popup);await page.waitForTimeout(1100);expect(await page.evaluate(()=>window.clicks)).toEqual([]);
});

test('stale PR navigation blocks clicks until GitHub replaces the header',async({extension})=>{
  const {page}=extension;await setup(extension,{rules:[{...rule,scope:'bob/other'}]});
  await page.evaluate(()=>{
    const nav=document.createElement('a');nav.id='prs-files-anchor-tab';nav.href='/alice/widget/pull/12/changes';document.body.append(nav);
    history.pushState({},'','/bob/other/pull/5/changes');
  });
  await page.waitForTimeout(1100);expect(await page.evaluate(()=>window.clicks)).toEqual([]);
  await page.evaluate(()=>{document.getElementById('prs-files-anchor-tab').href='/bob/other/pull/5/changes';document.querySelector('main').append(document.createElement('hr'));});
  await expect(viewed(page)).toHaveAttribute('aria-pressed','true');
});

test('popup CSP blocks outbound requests',async({extension})=>{
  const popup=await setup(extension);
  const blocked=await popup.evaluate(async()=>{try{await fetch('https://example.com/should-never-be-sent');return false;}catch{return true;}});
  expect(blocked).toBe(true);
});

test('popup CSP blocks remote assets and inline scripts while packaged UI still works',async({extension})=>{
  const popup=await setup(extension),escaped=[];
  await extension.context.route('https://blocked.invalid/**',route=>{
    escaped.push(route.request().url());return route.abort();
  });
  await popup.evaluate(()=>{
    window.policyViolations=[];
    document.addEventListener('securitypolicyviolation',event=>window.policyViolations.push(event.effectiveDirective));
    const image=new Image();image.src='https://blocked.invalid/image';document.body.append(image);
    const stylesheet=document.createElement('link');stylesheet.rel='stylesheet';stylesheet.href='https://blocked.invalid/style';document.head.append(stylesheet);
    const frame=document.createElement('iframe');frame.src='https://blocked.invalid/frame';document.body.append(frame);
    const script=document.createElement('script');script.src='https://blocked.invalid/script';document.head.append(script);
    const inline=document.createElement('script');inline.textContent='window.injectedScriptRan=true';document.head.append(inline);
    void new FontFace('remote','url(https://blocked.invalid/font)').load().catch(()=>{});
  });
  await expect.poll(()=>popup.evaluate(()=>[...new Set(window.policyViolations)].sort())).toEqual([
    'font-src','frame-src','img-src','script-src-elem','style-src-elem',
  ]);
  expect(escaped).toEqual([]);
  expect(await popup.evaluate(()=>window.injectedScriptRan)).toBeUndefined();
  expect(await popup.locator('.app-mascot').evaluate(image=>image.complete&&image.naturalWidth>0)).toBe(true);
  expect(await popup.locator('body').evaluate(body=>getComputedStyle(body).width)).toBe('384px');
  await save(popup);
  await expect(viewed(extension.page)).toHaveAttribute('aria-pressed','true');
});

test('preview exposes bidirectional control characters instead of hiding their effect',async({extension})=>{
  const {page}=extension,popup=await setup(extension);
  await page.evaluate(()=>{
    const tree=document.createElement('div');tree.id='pr-file-tree';const leaf=document.createElement('li');leaf.role='treeitem';leaf.id='test_\u202e.py';
    const link=document.createElement('a');link.href='#diff-'+ 'b'.repeat(64);leaf.append(link);tree.append(leaf);document.body.append(tree);
  });
  await popup.locator('#add').click();await popup.locator('#pattern').fill('test_*');
  await expect(popup.locator('#preview')).toContainText('test_\\u202e.py');
});

test('virtualized file queue visits matching paths, skips viewed controls, restores position, and undoes offscreen changes',async({extension})=>{
  const {page}=extension,popup=await setupVirtual(extension,{rules:[]});
  // Set the reviewer's position after the browser's initial fragment scrolling.
  // Saving in the extension popup then starts the queue without page interaction.
  await page.evaluate(()=>window.scrollTo(0,window.fixture.originalScroll));
  await save(popup);
  const changed=['tests/test_first.py','tests/nested/test_third.py','tests/test_fourth.py'];
  await expect.poll(()=>page.evaluate(()=>window.fixture.toggles.filter(item=>item.viewed).map(item=>item.path)),{timeout:15000}).toEqual(changed);
  await expect(popup.locator('#undo')).toHaveText('Undo 3 from this visit');
  await expect.poll(()=>page.evaluate(()=>window.fixture.mounted)).toBe('src/main.py');
  await expect.poll(()=>page.evaluate(()=>location.hash)).toBe('#diff-'+ '1'.padStart(64,'0'));
  await expect.poll(()=>page.evaluate(()=>Math.abs(scrollY-window.fixture.originalScroll))).toBeLessThanOrEqual(2);
  const beforeUndo=await page.evaluate(()=>({visits:window.fixture.visits,viewed:window.fixture.viewed}));
  expect(beforeUndo.visits).toEqual(['tests/test_first.py','tests/test_second.py','tests/nested/test_third.py','tests/test_fourth.py','src/main.py']);
  expect(beforeUndo.viewed['assets/logo.svg']).toBe(false);
  expect(beforeUndo.viewed['src/main.py']).toBe(false);
  expect(beforeUndo.viewed['tests/test_second.py']).toBe(true);
  await popup.locator('#undo').click();
  await expect.poll(()=>page.evaluate(()=>window.fixture.toggles.filter(item=>!item.viewed).map(item=>item.path)),{timeout:15000}).toEqual(changed);
  await expect.poll(()=>page.evaluate(()=>window.fixture.mounted)).toBe('src/main.py');
  expect(await page.evaluate(()=>window.fixture.viewed['tests/test_second.py'])).toBe(true);
  await expect(popup.locator('#undo')).toBeHidden();
});

test('trusted page interaction stops virtualized loading until explicit continue',async({extension})=>{
  const {page}=extension,popup=await setupVirtual(extension,{mountDelay:500});
  await expect.poll(()=>page.evaluate(()=>window.fixture.visits.length)).toBeGreaterThan(0);
  await page.bringToFront();await page.mouse.wheel(0,80);
  await expect(popup.locator('#continue')).toBeVisible();
  await page.waitForTimeout(1600);
  const stopped=await page.evaluate(()=>window.fixture.visits.filter(file=>file!=='src/main.py').length);
  await page.waitForTimeout(600);
  expect(await page.evaluate(()=>window.fixture.visits.filter(file=>file!=='src/main.py').length)).toBe(stopped);
  await popup.locator('#continue').click();
  await expect.poll(()=>page.evaluate(()=>window.fixture.toggles.filter(item=>item.viewed).length),{timeout:15000}).toBe(3);
  await expect(popup.locator('#continue')).toBeHidden();
});

test('stop control pauses loading and continue completes remaining matches',async({extension})=>{
  const {page}=extension,popup=await setupVirtual(extension,{mountDelay:500});
  await expect(popup.locator('#stop')).toBeVisible();await popup.locator('#stop').click();
  await expect(popup.locator('#continue')).toBeVisible();
  await page.waitForTimeout(1600);
  const stopped=await page.evaluate(()=>window.fixture.visits.filter(file=>file!=='src/main.py').length);
  await page.waitForTimeout(500);
  expect(await page.evaluate(()=>window.fixture.visits.filter(file=>file!=='src/main.py').length)).toBe(stopped);
  await popup.locator('#continue').click();
  await expect.poll(()=>page.evaluate(()=>window.fixture.toggles.filter(item=>item.viewed).length),{timeout:15000}).toBe(3);
});

test('failed virtualized load is attempted once and only retries on request',async({extension})=>{
  const failedPath='tests/nested/test_third.py';
  const {page}=extension,popup=await setupVirtual(extension,{failPath:failedPath});
  await expect(popup.locator('#status')).toContainText('1 unconfirmed',{timeout:15000});
  await expect.poll(()=>page.evaluate(()=>window.fixture.mounted),{timeout:10000}).toBe('src/main.py');
  await page.waitForTimeout(800);
  expect(await page.evaluate(file=>window.fixture.visits.filter(value=>value===file).length,failedPath)).toBe(1);
  await page.evaluate(()=>{window.fixture.failPath=null;});
  await popup.locator('#retry').click();
  await expect.poll(()=>page.evaluate(file=>window.fixture.viewed[file],failedPath),{timeout:10000}).toBe(true);
  expect(await page.evaluate(file=>window.fixture.visits.filter(value=>value===file).length,failedPath)).toBe(2);
});

test('virtualized queue rejects foreign, new-tab, downloadable, and nested-comment tree anchors',async({extension})=>{
  const {page}=extension,popup=await setupVirtual(extension,{rules:[]});
  await page.evaluate(()=>{
    window.attackClicks=[];
    const tree=document.querySelector('#pr-file-tree [role="tree"]');
    const cases=[['external',{href:'https://example.com/#diff-'+ 'a'.repeat(64)}],['target',{target:'_blank'}],['download',{download:'file.py'}],['ping',{ping:'https://example.com/track'}],['comment',{}],['nested',{}]];
    for(const [index,[name,attributes]]of cases.entries()){
      const leaf=document.createElement('li');leaf.role='treeitem';leaf.id='tests/test_attack_'+name+'.py';
      const link=document.createElement('a');link.href='#diff-'+ (index+40).toString(16).padStart(64,'0');link.textContent=leaf.id;
      for(const [key,value]of Object.entries(attributes))link.setAttribute(key,value);
      link.addEventListener('click',event=>{event.preventDefault();window.attackClicks.push(name);});
      if(name==='comment'){const comment=document.createElement('div');comment.className='markdown-body';comment.append(link);leaf.append(comment);}
      else if(name==='nested'){const nested=document.createElement('li');nested.role='treeitem';nested.id='tests/test_nested_attack.py';nested.append(link);leaf.append(nested);}
      else leaf.append(link);
      tree.append(leaf);
    }
  });
  await save(popup,'test_attack_*');
  await page.waitForTimeout(1300);
  expect(await page.evaluate(()=>window.attackClicks)).toEqual([]);
  expect(await page.evaluate(()=>window.fixture.visits)).toEqual([]);
});

test('virtualized queue rejects linked duplicate path and hash chains',async({extension})=>{
  const {page}=extension,popup=await setupVirtual(extension,{rules:[]});
  await page.evaluate(()=>{
    window.attackClicks=[];
    const tree=document.querySelector('#pr-file-tree [role="tree"]');
    for(const [name,hash]of [['first',40],['first',41],['second',41]]){
      const leaf=document.createElement('li');leaf.role='treeitem';leaf.id='tests/test_attack_'+name+'.py';
      const link=document.createElement('a');link.href='#diff-'+hash.toString(16).padStart(64,'0');link.textContent=leaf.id;
      link.addEventListener('click',event=>{event.preventDefault();window.attackClicks.push(name);});leaf.append(link);tree.append(leaf);
    }
  });
  await save(popup,'test_attack_*');await page.waitForTimeout(1300);
  expect(await page.evaluate(()=>window.attackClicks)).toEqual([]);
});

test('virtualized queue ignores detached and duplicated file trees',async({extension})=>{
  const {page}=extension,popup=await setupVirtual(extension,{rules:[]});
  await page.evaluate(()=>document.body.append(document.getElementById('pr-file-tree')));
  await save(popup);await page.waitForTimeout(1000);
  expect(await page.evaluate(()=>window.fixture.visits)).toEqual([]);
  await page.evaluate(()=>{
    const tree=document.getElementById('pr-file-tree'),viewer=document.getElementById('diff-comparison-viewer-container');
    viewer.prepend(tree);viewer.prepend(tree.cloneNode(true));
  });
  await page.waitForTimeout(1000);
  expect(await page.evaluate(()=>window.fixture.visits)).toEqual([]);
});
