// Capture the packaged UI against an invented PR. No live GitHub data is read.
import { chromium, expect } from '@playwright/test';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { focusFixture } from '../tests/fixture.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = path.join(root, 'docs/images');
const profile = await mkdtemp(path.join(tmpdir(), 'guanaco-docs-'));
const directory = path.join(root, 'extension');
const target = 'https://github.com/example/demo/pull/1/changes';
const sha = 'a'.repeat(40);
const demoStyle = `
  :root{--bgColor-default:#fff;--bgColor-muted:#f6f8fa;--fgColor-default:#1f2328;--fgColor-muted:#59636e;--borderColor-default:#d1d9e0}
  *{box-sizing:border-box}body{padding:28px;margin:0;min-height:0;background:#fff;font:14px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1f2328}
  .demo-label{color:#59636e;font-size:12px;letter-spacing:.04em;text-transform:uppercase;margin-bottom:24px}
  .demo-title{display:flex;gap:12px;align-items:center;margin:12px 0 22px}h1{font-size:26px;font-weight:600;margin:0}
  .open{background:#1f883d;color:white;border-radius:20px;padding:3px 13px;font-size:12px}
  .demo-tabs{display:flex;gap:28px;border-bottom:1px solid #d1d9e0;margin-bottom:24px;padding:12px 0}
  .demo-tabs strong{position:relative}.demo-tabs strong:after{content:'';position:absolute;bottom:-13px;left:0;right:0;height:2px;background:#fd8c73}
  .demo-caption{font-size:12px;color:#59636e;margin:0 0 16px}
  #diff-comparison-viewer-container{display:grid;grid-template-columns:190px minmax(0,1fr);gap:20px}
  #pr-file-tree{margin:0;padding-right:16px;border-right:1px solid #d1d9e0;font-size:12px}
  #pr-file-tree:before{content:'Changed files';font-weight:600;display:block;margin-bottom:16px}
  #pr-file-tree ul{list-style:none;margin:0;padding:0}#pr-file-tree li{padding:8px;border-radius:6px;overflow-wrap:anywhere}
  #pr-file-tree li[aria-selected=true]{background:#ddf4ff}a{color:inherit;text-decoration:none}
  main{max-width:none;min-width:0}main>[role=region]{padding:0;margin:0;border:1px solid #d1d9e0;border-radius:6px;overflow:hidden}
  [data-diff-header-wrapper]{display:flex;align-items:center;gap:8px;padding:12px;background:#f6f8fa;border-bottom:1px solid #d1d9e0}
  [data-diff-header-wrapper] h3{margin:0;flex:1;font-size:12px;font-weight:500}
  button{border:1px solid #d1d9e0;background:#f6f8fa;color:#1f2328;border-radius:6px;padding:4px 8px;font:12px/1.5 system-ui}
  table{table-layout:fixed}td{border:0;padding:11px 8px;height:43px}
  [data-diff-cell=line-number]{width:42px;text-align:right;color:#6e7781;font:11px ui-monospace,monospace}
  [data-diff-cell=text]::after{content:'';display:block;height:8px;border-radius:3px;background:#d1d9e0;width:78%}
  tr:nth-child(3n) [data-diff-cell=text]::after{width:55%}
  tr:nth-child(n+9):nth-child(-n+12) [data-diff-side=right]{background:#dafbe1}
  tr:nth-child(n+9):nth-child(-n+12) [data-diff-side=left]{background:#ffebe9}
  .sr-only,#prs-files-anchor-tab{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
`;
const html = focusFixture({headSha:sha})
  .replaceAll('src/already.py', 'tests/test_input.py')
  .replace("side+' example line '+line", "''")
  .replace('for(const line of [1,16,17,18])', 'for(const line of Array.from({length:22},(_,i)=>i+1))')
  .replace('</head>', `<style>${demoStyle}</style></head>`)
  .replace('<h1>Focused example pull request</h1>', `<div class="demo-label">Guanaco demo · fictional repository · no source code</div>
    <div>example / <strong>demo</strong></div>
    <div class="demo-title"><span class="open">Open</span><h1>Review the request flow</h1></div>
    <div class="demo-tabs"><span>Conversation</span><span>Commits</span><span>Checks</span><strong>Files changed</strong></div>
    <p class="demo-caption">Diff rows are placeholders. The guide and controls are the installed extension.</p>`);

await mkdir(output, {recursive:true});
let context;
try {
  context = await chromium.launchPersistentContext(profile, {
    channel:'chromium', headless:true, viewport:{width:1440,height:940}, deviceScaleFactor:2,
    args:[`--disable-extensions-except=${directory}`,`--load-extension=${directory}`],
  });
  // Every HTTP(S) request is either our local fixture or blocked.
  await context.route(/^https?:\/\//, route => {
    const url = new URL(route.request().url());
    if (url.origin === 'https://github.com' && url.pathname === '/example/demo/pull/1/changes') {
      return route.fulfill({contentType:'text/html', body:html});
    }
    return route.abort();
  });
  let worker = context.serviceWorkers()[0];
  if (!worker) worker = await context.waitForEvent('serviceworker');
  const page = await context.newPage();
  await page.goto(target);
  await expect(page.locator('#github-guanaco')).toBeAttached();
  const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id, page.url());
  const popup = await context.newPage();
  await popup.goto(worker.url().replace('background.js', `popup.html?tab=${tabId}`));
  await expect(popup.locator('#main')).toBeVisible();
  await popup.locator('#add').click();
  await popup.locator('#pattern').fill('test_*.py');
  await popup.locator('#scope').selectOption('repo');
  await expect(popup.locator('#preview')).toContainText('2 matching files');
  await expect(popup.locator('#save')).toBeEnabled();
  await popup.locator('body').screenshot({path:path.join(output,'file-rules.png')});
  await popup.locator('#cancel').click();
  await popup.locator('#review-guide > summary').click();
  const guide = {
    version:1, repo:'example/demo', pr:1, headSha:sha, title:'Follow the request',
    steps:[
      {path:'src/main.py',line:10,side:'right',title:'Start with the input',note:'This illustrative step introduces the request before following it into the service. A real guide would explain the changed behavior and point to the exact line to inspect.\n\nSource code is omitted from this demo. The shaded rows show where GitHub’s native diff would appear.'},
      {path:'src/service.py',line:10,side:'right',title:'Follow the implementation',note:'Describe the implementation and give a concrete example when it helps the reviewer.'},
      {path:'docs/guide.md',line:10,side:'right',title:'Check the documented behavior',note:'Compare the documented contract with the behavior already reviewed.'},
    ],
  };
  await popup.locator('#focus-input').fill(JSON.stringify(guide));
  await popup.locator('#focus-start').click();
  await expect(page.locator('[data-guanaco-anchor]')).toHaveCount(1);
  await page.evaluate(()=>window.scrollTo(0,0));
  await expect(page.locator('[data-guanaco-anchor]')).toHaveCount(1);
  expect(await page.evaluate(()=>window.fixture.toggles)).toEqual([]);
  expect(await page.locator('[data-diff-cell="text"]').allTextContents()).toEqual(Array(44).fill(''));
  await page.screenshot({path:path.join(output,'review-guide.png')});
  console.log('Captured two fictional demos in docs/images; no source code or live PR data.');
} finally {
  await context?.close();
  await rm(profile,{recursive:true,force:true});
}
