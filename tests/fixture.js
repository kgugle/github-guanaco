// Small, invented fixtures using GitHub's observed control and path attributes.
// They contain no downloaded page content or real repository data.
export function fixture({ legacy = false, failure = false, count = 3 } = {}) {
  const paths = ['tests/test_first.py','src/main.py','tests/test_second.py'].slice(0,count);
  const escape = s => s.replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
  const files = paths.map((path,index) => legacy
    ? `<div id="diff-${index}" class="js-file" data-tagsearch-path="${escape(path)}"><div class="file-header" data-path="${escape(path)}"><h3>${path}</h3><label>Viewed <input class="js-reviewed-checkbox" type="checkbox" ${index===2?'checked':''}></label></div></div>`
    : `<div role="region" id="diff-${index}" aria-labelledby="heading-${index}"><div data-diff-header-wrapper="true"><h3 id="heading-${index}"><a href="#diff-${index}"><code>‎${path}‎</code></a></h3><button type="button" data-telemetry-action="shared.diff.toggle_expanded_lines" data-file-path="${escape(path)}" hidden>Expand all lines</button><button type="button" data-telemetry-action="pull_requests.diff.toggle_viewed" aria-label="${index===2?'Viewed':'Not Viewed'}" aria-pressed="${index===2}" data-loading="false">Viewed</button></div></div>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Example pull request</title><style>body{font:14px system-ui;background:#f6f8fa;color:#24292f;padding:30px}main{max-width:800px}main>div{border:1px solid #ddd;margin:16px 0;padding:20px;background:white;border-radius:8px}h1{font-size:22px}</style></head><body><h1>Example pull request</h1><span class="sr-only">0 of ${count} files viewed</span><div id="diff-comparison-viewer-container"><main>${files}</main></div><script>
    window.clicks=[];
    document.addEventListener('click', event => {
      const control=event.target.closest('[data-telemetry-action="pull_requests.diff.toggle_viewed"],input.js-reviewed-checkbox');
      if(!control)return;
      const region=control.closest('[role="region"],.js-file');
      const path=region.getAttribute('data-tagsearch-path') || region.querySelector('[data-file-path]').getAttribute('data-file-path');
      window.clicks.push(path);
      if(control.tagName==='BUTTON') {
        const next=control.getAttribute('aria-pressed')!=='true';
        control.setAttribute('aria-pressed',String(next));
        control.setAttribute('aria-label',next?'Viewed':'Not Viewed');
      }
      if(${failure}) setTimeout(()=>{control.setAttribute('aria-pressed','false');control.checked=false;},250);
    });
  </script></body></html>`;
}

// A file tree whose native links mount one diff at a time, like a virtualized PR.
// Viewed state survives unmounting; the extension must use the links to discover it.
export function virtualizedFixture({mountDelay=120,failPath=null}={}) {
  const paths=['src/main.py','tests/test_first.py','tests/test_second.py','tests/nested/test_third.py','assets/logo.svg','tests/test_fourth.py'];
  const data=paths.map((file,index)=>({path:file,anchor:`diff-${(index+1).toString(16).padStart(64,'0')}`,viewed:index===2}));
  return `<!doctype html><html><head><meta charset="utf-8"><title>Virtualized example pull request</title>
    <style>body{font:14px system-ui;background:#f6f8fa;color:#24292f;padding:30px;min-height:2400px}main{max-width:800px}main>div{border:1px solid #ddd;padding:20px;background:white;border-radius:8px;min-height:320px}#pr-file-tree{margin:16px 0}h1{font-size:22px}</style>
    </head><body><h1>Virtualized example pull request</h1><span class="sr-only"></span>
    <a id="prs-files-anchor-tab" href="/alice/widget/pull/12/changes">Files changed</a>
    <div id="diff-comparison-viewer-container"><div id="pr-file-tree"><ul role="tree"></ul></div><main></main></div>
    <script>
    const files=${JSON.stringify(data)};
    window.fixture={files,viewed:Object.fromEntries(files.map(file=>[file.path,file.viewed])),visits:[],toggles:[],mountDelay:${Number(mountDelay)},failPath:${JSON.stringify(failPath)},mounted:null,originalAnchor:files[0].anchor,originalScroll:320};
    let pendingMount=0;
    function updateProgress(){document.querySelector('.sr-only').textContent=Object.values(window.fixture.viewed).filter(Boolean).length+' of '+files.length+' files viewed';}
    function mount(file){
      const region=document.createElement('div');region.role='region';region.id=file.anchor;
      const headingId='heading-'+file.anchor;region.setAttribute('aria-labelledby',headingId);
      const header=document.createElement('div');header.setAttribute('data-diff-header-wrapper','true');
      const heading=document.createElement('h3');heading.id=headingId;
      const link=document.createElement('a');link.href='#'+file.anchor;const code=document.createElement('code');code.textContent='\\u200e'+file.path+'\\u200e';link.append(code);heading.append(link);
      const expand=document.createElement('button');expand.type='button';expand.hidden=true;expand.dataset.telemetryAction='shared.diff.toggle_expanded_lines';expand.dataset.filePath=file.path;expand.textContent='Expand all lines';
      const control=document.createElement('button');control.type='button';control.dataset.telemetryAction='pull_requests.diff.toggle_viewed';control.dataset.loading='false';control.setAttribute('aria-pressed',String(window.fixture.viewed[file.path]));control.setAttribute('aria-label',window.fixture.viewed[file.path]?'Viewed':'Not Viewed');control.textContent='Viewed';
      header.append(heading,expand,control);region.append(header);document.querySelector('main').replaceChildren(region);
      for(const leaf of document.querySelectorAll('#pr-file-tree [role="treeitem"]'))leaf.setAttribute('aria-selected',String(leaf.id===file.path));
      window.fixture.mounted=file.path;updateProgress();
    }
    for(const file of files){
      const leaf=document.createElement('li');leaf.role='treeitem';leaf.id=file.path;leaf.setAttribute('aria-selected',String(file===files[0]));
      const link=document.createElement('a');link.href='#'+file.anchor;link.dataset.fixturePath=file.path;link.textContent=file.path;leaf.append(link);document.querySelector('[role="tree"]').append(leaf);
    }
    document.addEventListener('click',event=>{
      const link=event.target.closest('#pr-file-tree a[data-fixture-path]');
      if(link){
        event.preventDefault();const file=files.find(item=>item.path===link.dataset.fixturePath);window.fixture.visits.push(file.path);
        history.pushState({},'','#'+file.anchor);const request=++pendingMount;
        if(window.fixture.failPath===file.path)return;
        setTimeout(()=>{if(request===pendingMount){mount(file);window.scrollTo(0,650);}},window.fixture.mountDelay);
        return;
      }
      const control=event.target.closest('[data-telemetry-action="pull_requests.diff.toggle_viewed"]');
      if(!control)return;
      const filePath=control.closest('[role="region"]').querySelector('[data-file-path]').dataset.filePath;
      const next=!window.fixture.viewed[filePath];window.fixture.viewed[filePath]=next;window.fixture.toggles.push({path:filePath,viewed:next});
      control.setAttribute('aria-pressed',String(next));control.setAttribute('aria-label',next?'Viewed':'Not Viewed');updateProgress();
    });
    mount(files[0]);history.replaceState({},'','#'+files[0].anchor);window.scrollTo(0,window.fixture.originalScroll);
    </script></body></html>`;
}

// Invented native single-file view with a head-SHA menu and side-specific lines.
// Page session storage preserves review state across the mode=single navigation.
export function focusFixture({headSha='a'.repeat(40),mountDelay=40,viewDelay=0,unsafeExpand=false}={}) {
  const data=['src/main.py','src/service.py','tests/test_service.py','BUILD','src/already.py','docs/guide.md']
    .map((file,index)=>({path:file,anchor:`diff-${(index+1).toString(16).padStart(64,'0')}`,viewed:index===4}));
  return `<!doctype html><html><head><meta charset="utf-8"><title>Focused example pull request</title>
    <style>body{font:14px system-ui;background:#f6f8fa;color:#24292f;padding:24px;min-height:2200px}main{max-width:880px}main>[role=region]{border:1px solid #ddd;margin:16px 0;padding:18px;background:white;border-radius:8px}table{border-collapse:collapse;width:100%}td{padding:5px 12px;border-bottom:1px solid #eee}[role=menu]{position:fixed;top:80px;left:30px;background:white;border:1px solid #ddd;padding:14px;z-index:1000}#pr-file-tree{margin:15px 0}</style>
    </head><body><h1>Focused example pull request</h1><span class="sr-only"></span><a id="prs-files-anchor-tab">Files changed</a>
    <div id="diff-comparison-viewer-container"><div id="pr-file-tree"><ul role="tree"></ul></div><main></main></div>
    <script>
    const files=${JSON.stringify(data)},parts=location.pathname.split('/'),repo=parts[1]+'/'+parts[2],prPath='/'+repo+'/pull/'+parts[4];
    const saved=JSON.parse(sessionStorage.getItem('focus-fixture:'+prPath)||'null');
    window.fixture={files,viewed:saved?.viewed||Object.fromEntries(files.map(file=>[file.path,file.viewed])),toggles:saved?.toggles||[],visits:saved?.visits||[],mounts:saved?.mounts||[],disclosureClicks:[],headSha:${JSON.stringify(headSha)},mounted:null,mode:new URL(location.href).searchParams.get('mode')||'all'};
    function persist(){sessionStorage.setItem('focus-fixture:'+prPath,JSON.stringify({viewed:window.fixture.viewed,toggles:window.fixture.toggles,visits:window.fixture.visits,mounts:window.fixture.mounts}));}
    function progress(){document.querySelector('.sr-only').textContent=Object.values(window.fixture.viewed).filter(Boolean).length+' of '+files.length+' files viewed';}
    function region(file){
      const root=document.createElement('div');root.role='region';root.id=file.anchor;const headingId='heading-'+file.anchor;root.setAttribute('aria-labelledby',headingId);
      const header=document.createElement('div');header.setAttribute('data-diff-header-wrapper','true');const heading=document.createElement('h3');heading.id=headingId;
      const headingLink=document.createElement('a');headingLink.href='#'+file.anchor;const code=document.createElement('code');code.textContent='\\u200e'+file.path+'\\u200e';headingLink.append(code);heading.append(headingLink);
      const expand=document.createElement('button');expand.type=${JSON.stringify(unsafeExpand?'submit':'button')};expand.hidden=true;expand.dataset.telemetryAction='shared.diff.toggle_expanded_lines';expand.dataset.filePath=file.path;expand.textContent='Expand all lines';
      const toggle=document.createElement('button');toggle.type='button';toggle.dataset.telemetryAction='pull_requests.diff.toggle_viewed';toggle.dataset.loading='false';toggle.setAttribute('aria-pressed',String(window.fixture.viewed[file.path]));toggle.setAttribute('aria-label',window.fixture.viewed[file.path]?'Viewed':'Not Viewed');toggle.textContent='Viewed';
      const more=document.createElement('button');more.type='button';more.setAttribute('aria-haspopup','true');more.setAttribute('aria-expanded','false');more.setAttribute('aria-labelledby','more-'+file.anchor);more.dataset.fixtureMore=file.path;more.textContent='…';
      const tooltip=document.createElement('span');tooltip.id='more-'+file.anchor;tooltip.hidden=true;tooltip.textContent='More options';
      header.append(heading,expand,toggle,more,tooltip);root.append(header);
      const table=document.createElement('table');table.setAttribute('aria-label','Diff for: '+file.path);
      for(const line of [1,16,17,18]){
        const row=document.createElement('tr');
        for(const side of ['left','right'])for(const kind of ['line-number','text']){
          const cell=document.createElement('td');cell.dataset.diffCell=kind;cell.dataset.diffSide=side;cell.dataset.lineNumber=String(line);cell.textContent=kind==='line-number'?String(line):side+' example line '+line;row.append(cell);
        }
        table.append(row);
      }
      root.append(table);return root;
    }
    function mount(file){
      const main=document.querySelector('main');
      if(window.fixture.mode==='single')main.replaceChildren(region(file));else if(!main.children.length)main.replaceChildren(...files.map(region));
      for(const leaf of document.querySelectorAll('#pr-file-tree [role="treeitem"]'))leaf.setAttribute('aria-selected',String(leaf.id===file.path));
      window.fixture.mounted=file.path;window.fixture.mounts.push(file.path);persist();progress();
    }
    document.getElementById('prs-files-anchor-tab').href=prPath+'/changes'+location.search;
    for(const file of files){const leaf=document.createElement('li');leaf.role='treeitem';leaf.id=file.path;const link=document.createElement('a');link.href='#'+file.anchor;link.dataset.fixturePath=file.path;link.textContent=file.path;leaf.append(link);document.querySelector('[role="tree"]').append(leaf);}
    document.addEventListener('click',event=>{
      const link=event.target.closest('#pr-file-tree a[data-fixture-path]');
      if(link){event.preventDefault();const file=files.find(item=>item.path===link.dataset.fixturePath);window.fixture.visits.push(file.path);persist();history.pushState({},'','#'+file.anchor);setTimeout(()=>{mount(file);document.getElementById(file.anchor).scrollIntoView();},${Number(mountDelay)});return;}
      const disclosure=event.target.closest('[data-telemetry-action="shared.diff.toggle_expanded_lines"]');if(disclosure){event.preventDefault();window.fixture.disclosureClicks.push(disclosure.type);return;}
      const more=event.target.closest('button[data-fixture-more]');
      if(more){
        if(more.getAttribute('aria-expanded')==='true'){document.querySelector('[role="menu"]')?.remove();more.setAttribute('aria-expanded','false');return;}
        document.querySelector('[role="menu"]')?.remove();const menu=document.createElement('div');menu.role='menu';menu.setAttribute('aria-labelledby',more.getAttribute('aria-labelledby'));
        const item=document.createElement('a');item.role='menuitem';item.href='/'+repo+'/blob/'+window.fixture.headSha+'/'+more.dataset.fixtureMore;item.textContent='View file';menu.append(item);document.body.append(menu);more.setAttribute('aria-expanded','true');return;
      }
      const toggle=event.target.closest('[data-telemetry-action="pull_requests.diff.toggle_viewed"]');
      if(toggle){const file=toggle.closest('[role="region"]').querySelector('[data-file-path]').dataset.filePath;const next=!window.fixture.viewed[file];window.fixture.viewed[file]=next;window.fixture.toggles.push({path:file,viewed:next});persist();toggle.dataset.loading=String(${Number(viewDelay)}>0);toggle.setAttribute('aria-pressed',String(next));toggle.setAttribute('aria-label',next?'Viewed':'Not Viewed');if(${Number(viewDelay)}>0)setTimeout(()=>{toggle.dataset.loading='false';},${Number(viewDelay)});progress();}
    });
    document.addEventListener('keydown',event=>{if(event.key==='Escape'){document.querySelector('[role="menu"]')?.remove();for(const button of document.querySelectorAll('[aria-haspopup]'))button.setAttribute('aria-expanded','false');}});
    mount(files.find(file=>location.hash.startsWith('#'+file.anchor))||files[0]);
    </script></body></html>`;
}
