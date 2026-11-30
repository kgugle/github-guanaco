import { test, expect, chromium } from '@playwright/test';
import path from 'node:path';
import { focusFixture } from './fixture.js';

function findNode(node, predicate) {
  if (predicate(node)) return node;
  for (const child of [...(node.children || []), ...(node.shadowRoots || [])]) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

async function panelNodes(cdp) {
  const { root } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
  const host = findNode(root, node => {
    const attrs = node.attributes || [];
    return attrs.some((value, index) => index % 2 === 0 && value === 'id' && attrs[index + 1] === 'github-guanaco-focus');
  });
  expect(host?.shadowRoots?.[0]).toBeTruthy();
  const nodes = {};
  for (const [name, selector] of Object.entries({ panel: 'aside', header: 'header', body: '.body', footer: 'footer', exit: '.exit', note: '.note', navigation: 'nav' })) {
    nodes[name] = (await cdp.send('DOM.querySelector', { nodeId: host.shadowRoots[0].nodeId, selector })).nodeId;
  }
  return nodes;
}

async function metrics(cdp, nodeId) {
  const { object } = await cdp.send('DOM.resolveNode', { nodeId });
  const { result } = await cdp.send('Runtime.callFunctionOn', {
    objectId: object.objectId,
    functionDeclaration: `function () {
      const rect = this.getBoundingClientRect(), style = getComputedStyle(this);
      return {x:rect.x,y:rect.y,width:rect.width,height:rect.height,bottom:rect.bottom,right:rect.right,
        scrollHeight:this.scrollHeight,clientHeight:this.clientHeight,scrollTop:this.scrollTop,
        overflowY:style.overflowY,fontSize:style.fontSize,lineHeight:style.lineHeight,display:style.display};
    }`,
    returnByValue: true,
  });
  await cdp.send('Runtime.releaseObject', { objectId: object.objectId });
  return result.value;
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 900, height: 900 }]) {
  test(`review notes scroll independently with visible controls at ${viewport.width}px`, async ({}, testInfo) => {
    const directory = path.resolve('extension');
    const context = await chromium.launchPersistentContext(testInfo.outputPath('profile'), {
      channel: 'chromium', headless: true, viewport,
      args: [`--disable-extensions-except=${directory}`, `--load-extension=${directory}`],
    });
    try {
      let worker = context.serviceWorkers()[0];
      if (!worker) worker = await context.waitForEvent('serviceworker');
      await context.route('https://github.com/**', route => route.fulfill({ contentType: 'text/html', body: focusFixture() }));
      const page = await context.newPage();
      await page.goto('https://github.com/alice/widget/pull/12/changes');
      await expect(page.locator('#github-guanaco')).toBeAttached();
      const tabId = await worker.evaluate(async url => (await chrome.tabs.query({})).find(tab => tab.url === url).id, page.url());
      const popup = await context.newPage();
      await popup.goto(worker.url().replace('background.js', `popup.html?tab=${tabId}`));
      await expect(popup.locator('#main')).toBeVisible();
      const note = Array.from({ length: 7 }, (_, index) => `Step ${index + 1}: Follow the value from the request into the service. Check how each branch handles a missing input and whether the returned result preserves the intended ordering. Compare this behavior with the next file before continuing.`).join('\n\n');
      const guide = {
        version: 1, repo: 'alice/widget', pr: 12, headSha: 'a'.repeat(40), title: 'Follow the request',
        steps: [
          { path: 'src/service.py', line: 17, side: 'right', title: 'Read the behavior before moving on', note },
          { path: 'tests/test_service.py', line: 17, side: 'right', title: 'Check the expected result', note: 'Compare the expected result with the implementation.' },
        ],
      };
      await popup.locator('#review-guide > summary').click();
      await popup.locator('#focus-input').fill(JSON.stringify(guide));
      await expect(popup.locator('#focus-start')).toBeEnabled();
      await popup.locator('#focus-start').click();
      await expect(page.locator('[data-guanaco-anchor]')).toHaveCount(1);
      const status = () => popup.evaluate(async tabId => (await chrome.tabs.sendMessage(tabId, { channel: 'guanaco:status', pr: 'alice/widget#12' }, { frameId: 0 }))?.state, tabId);
      await expect.poll(async () => (await status())?.focus?.visible).toBe(true);
      await page.bringToFront();
      const cdp = await context.newCDPSession(page);
      const nodes = await panelNodes(cdp);
      const before = Object.fromEntries(await Promise.all(Object.entries(nodes).map(async ([key, id]) => [key, await metrics(cdp, id)])));
      expect(before.note.display).not.toBe('none');
      expect(parseFloat(before.note.fontSize)).toBeGreaterThanOrEqual(14);
      expect(before.body.overflowY).toBe('auto');
      expect(before.body.scrollHeight).toBeGreaterThan(before.body.clientHeight);
      expect(before.exit.y).toBeGreaterThanOrEqual(before.footer.y);
      expect(before.exit.bottom).toBeLessThanOrEqual(viewport.height);
      expect(before.navigation.y).toBeGreaterThanOrEqual(before.footer.y);
      expect(before.navigation.bottom).toBeLessThanOrEqual(before.footer.bottom);
      if (viewport.width > 1000) {
        expect(before.panel.width).toBeGreaterThanOrEqual(350);
        expect(before.panel.width).toBeLessThanOrEqual(440);
        expect(before.body.clientHeight).toBeGreaterThan(150);
      } else {
        expect(before.panel.width).toBeGreaterThan(850);
        expect(before.panel.height).toBeCloseTo(viewport.height * 0.42, 0);
        const anchor = await page.locator('[data-guanaco-anchor]').boundingBox();
        expect(anchor.y).toBeGreaterThan(85);
        expect(anchor.y + anchor.height).toBeLessThan(before.panel.y);
      }
      await page.screenshot({ path: testInfo.outputPath('guide-before-scroll.png') });
      await page.mouse.move(before.body.x + before.body.width / 2, before.body.y + before.body.height / 2);
      await page.mouse.wheel(0, 900);
      await expect.poll(async () => (await metrics(cdp, nodes.body)).scrollTop).toBeGreaterThan(0);
      const after = await metrics(cdp, nodes.footer);
      expect(after.y).toBeCloseTo(before.footer.y, 1);
      expect(after.bottom).toBeCloseTo(before.footer.bottom, 1);
      await expect.poll(async () => (await status())?.focus?.visible).toBe(true);
      const exit = await metrics(cdp, nodes.exit);
      expect(await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.id,
        { x: exit.x + exit.width / 2, y: exit.y + exit.height / 2 })).toBe('github-guanaco-focus');
      await page.screenshot({ path: testInfo.outputPath('guide-after-scroll.png') });
      expect(await page.evaluate(() => window.fixture.toggles)).toEqual([]);
      await page.mouse.click(exit.x + exit.width / 2, exit.y + exit.height / 2);
      await expect(page).not.toHaveURL(/mode=single/);
      await cdp.detach();
    } finally { await context.close(); }
  });
}
