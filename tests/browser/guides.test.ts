import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';

const base = 'https://tabsensei.github.io/tabsensei/';
const local = new URL('../../docs/', import.meta.url);
const guides = [
  { path: 'guides/close-duplicate-tabs-chrome/', campaign: 'guide_duplicates', keep: 'Meeting Notes', close: 1 },
  { path: 'guides/close-all-tabs-except-selected/', campaign: 'guide_selected', keep: 'Project Plan', close: 3 },
  { path: 'guides/close-tabs-same-website/', campaign: 'guide_website', keep: '', close: 2 },
];

test('the guide directory, canonical URLs and sitemap agree', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, javaScriptEnabled: false });
  const sitemap = await readFile(new URL('sitemap.xml', local), 'utf8');
  const paths = ['', 'privacy/', 'guides/', ...guides.map(guide => guide.path)];
  assert.deepEqual([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1]).sort(),
    paths.map(path => base + path).sort());
  await page.goto(new URL('index.html', local).href);
  for (const region of ['header', 'footer']) {
    assert.equal(await page.locator(region + ' a[href="guides/"]').innerText(), 'Guides');
  }
  for (const path of paths.slice(2)) {
    await page.goto(new URL(path + 'index.html', local).href);
    assert.equal(await page.locator('link[rel=canonical]').getAttribute('href'), base + path);
    assert.equal(await page.locator('meta[property="og:url"]').getAttribute('content'), base + path);
    assert.ok(await page.locator('meta[name=description]').getAttribute('content'));
    assert.equal(await page.locator('h1').count(), 1);
    const links = await page.locator('.guide-list a').evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href));
    assert.deepEqual(links, guides.filter(g => g.path !== path).map(g => new URL(g.path, local).href));
    if (path !== 'guides/') {
      assert.equal(await page.locator('.methods li').count(), 6);
      assert.ok(await page.locator('.jump').isHidden());
      assert.ok(await page.locator('figure img').evaluate((img: HTMLImageElement) => img.naturalWidth === 880 && !!img.alt));
    }
  }
});

test('each guide teaches its own sample cleanup offline and tags its store links', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce' });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('requestfailed', request => errors.push(request.url()));
  page.on('request', request => {
    if (!request.url().startsWith('file:')) errors.push(request.url());
  });
  for (const guide of guides) {
    await page.goto(new URL(guide.path + 'index.html', local).href);
    await page.evaluate(() => document.fonts.ready);
    await page.getByRole('link', { name: 'Try the demo' }).click();
    assert.equal(new URL(page.url()).hash, '#practice');
    const action = page.locator('#apply');
    const install = page.locator('.demo-install a');
    assert.ok(await install.isHidden());
    if (guide.keep) await page.getByRole('checkbox', { name: new RegExp(guide.keep) }).uncheck();
    assert.equal(await action.innerText(), guide.close === 1 ? 'Close 1 tab' : 'Close ' + guide.close + ' tabs');
    await action.press('Enter');
    assert.equal(await page.locator('.row').count(), 6 - guide.close);
    assert.equal(await page.getByText('Meeting Notes', { exact: true }).count(), guide.close === 1 ? 2 : 1);
    assert.equal(await page.getByText('Project Plan', { exact: true }).count(), guide.close === 2 ? 0 : 1);
    assert.ok(await install.isVisible());
    const urls = await page.getByRole('link', { name: 'Add to Chrome' })
      .evaluateAll(els => els.map(el => (el as HTMLAnchorElement).href));
    assert.deepEqual(urls, ['header', 'steps', 'demo_complete'].map(placement =>
      'https://chromewebstore.google.com/detail/tabsensei/pflgpnmcknpclahcengplcbnghjajacj' +
      '?utm_source=tabsensei_site&utm_medium=referral&utm_campaign=' + guide.campaign + '&utm_content=' + placement));
    for (const width of [1440, 881, 880, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    }
    await page.getByRole('button', { name: 'Reopen last cleanup' }).click();
    assert.equal(await page.locator('.row').count(), 6);
    assert.ok(await install.isHidden());
    await action.click();
    await page.getByRole('button', { name: 'Reset' }).click();
    assert.equal(await page.getByRole('checkbox', { checked: true }).count(), guide.close + Number(!!guide.keep));
  }
  assert.deepEqual(errors, []);
});
