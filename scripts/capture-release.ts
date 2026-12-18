import { releasePath } from './package.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fixture, launchExtension } from '../tests/browser/harness.ts';

const output = process.env['TABSENSEI_CAPTURE_OUTPUT'] ?? 'output/playwright/release';
const ledger = process.env['TABSENSEI_CAPTURE_LEDGER'] ?? 'output/validation/release-captures.json';
await mkdir(output, { recursive: true });
await mkdir(dirname(ledger), { recursive: true });
const browser = await launchExtension('release/extracted');
try {
  const { worker, context, base } = browser;
  const state = await fixture(worker, base);
  const identityBefore = await worker.evaluate(async () => (await chrome.tabs.query({})).map(({ id, url, pinned, windowId }) => ({ id, url, pinned, windowId })));
  const page = context.pages().find(page => page.url() === `${base}/CLICKED-keep`)!;
  await page.waitForLoadState('load');
  assert.equal(await page.title(), 'CLICKED-keep');
  assert.equal(await page.locator('.cards article').count(), 2);
  assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(247, 245, 239)');
  const captures: unknown[] = [];
  async function capture(name: string, fullPage = false) {
    const path = `${output}/${name}.png`;
    const bytes = await page.screenshot({ path, fullPage });
    captures.push({ name, path, sha256:createHash('sha256').update(bytes).digest('hex'), viewport:page.viewportSize(), fullPage });
  }
  await page.setViewportSize({width:1280,height:800});
  await capture('demo-research');
  for (const width of [320,360,768,1280]) {
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  await page.setViewportSize({width:360,height:800});
  await capture('demo-narrow', true);
  // Presentation and screenshots must not change fixture URLs, pins, IDs or scope.
  assert.deepEqual(await worker.evaluate(async () => (await chrome.tabs.query({})).map(({ id, url, pinned, windowId }) => ({ id, url, pinned, windowId }))), identityBefore);
  assert.equal(identityBefore.find(tab => tab.id === state.clicked)?.url, `${base}/CLICKED-keep`);
  const extensionId = new URL(worker.url()).host;
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await context.setOffline(true);
  await page.setViewportSize({width:1280,height:800});
  for (const theme of ['light','dark'] as const) {
    await page.emulateMedia({colorScheme:theme});
    await page.goto(`chrome-extension://${extensionId}/ui/help.html`);
    await page.locator('.brand img').evaluate((image:HTMLImageElement) => image.decode());
    await capture(`help-${theme}`);
  }
  await page.emulateMedia({colorScheme:'light'});
  await page.goto(`chrome-extension://${extensionId}/ui/privacy.html`);
  // Compare policy paragraphs independently of support navigation.
  const policySelector = 'main > h2, main > p:not(:has(time))';
  const policyText = await page.locator(policySelector).allTextContents();
  const updated = await page.locator('main p:has(time)').innerText();
  await capture('privacy-bundled');
  const privacyURL = pathToFileURL(resolve('docs/privacy/index.html')).href;
  await page.goto(privacyURL);
  assert.deepEqual(await page.locator('article > h2, article > p').allTextContents(), policyText);
  assert.equal(await page.locator('header p:has(time)').innerText(), updated);
  assert.match(await page.locator('aside').innerText(), /GitHub logs your IP address/);
  await page.locator('.brand img').evaluate((image:HTMLImageElement) => image.decode());
  await page.keyboard.press('Tab');
  assert.equal(await page.locator('a:focus').getAttribute('href'), '../index.html');
  const support = page.locator('a[href="mailto:tabsensei.support@gmail.com"]');
  const links = await page.locator('a').count();
  for (let i = 1; i < links && !await support.evaluate(link => link === document.activeElement); i++) {
    await page.keyboard.press('Tab');
  }
  assert.ok(await support.evaluate(link => link === document.activeElement));
  assert.equal(await support.evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
  await page.evaluate(() => window.scrollTo(0, 0));
  await capture('privacy-standalone', true);
  for (const width of [320,360,1280]) {
    await page.setViewportSize({width,height:800});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  assert.ok(requests.every(url => url.startsWith(`chrome-extension://${extensionId}/`) || url === privacyURL));
  assert.deepEqual(browser.errors, []);
  const zip = await readFile(await releasePath());
  await writeFile(ledger, JSON.stringify({
    capturedAt:new Date().toISOString(), browser:context.browser()?.version(),
    zipSha256:createHash('sha256').update(zip).digest('hex'),
    method:'Fresh actual browser captures; fictional development demo, real packaged help/privacy, standalone local privacy draft. No historical images or compositing.',
    checks:['demo title and exact tab identities preserved','cream background and two cards','responsive demo 320–1280px','standalone policy paragraphs equal bundled policy','offline local resources only','standalone keyboard focus and mailto destination; no email sent'],
    captures,
  }, null, 2) + '\n');
  console.log(`Captured six fresh pages; responsive, identity, policy parity and offline checks passed.`);
} finally { await browser.close(); }
