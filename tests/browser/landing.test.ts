import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { test } from 'node:test';
import { chromium } from 'playwright';

const landing = new URL('../../docs/index.html', import.meta.url);

test('the landing page works offline and the sample cleanup is reversible', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ reducedMotion: 'reduce', offline: true });
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => {
    if (!request.url().startsWith('file:')) errors.push(request.url());
  });
  page.on('requestfailed', request => errors.push(request.url()));
  await page.goto(landing.href);
  await page.evaluate(() => document.fonts.ready);
  for (const width of [1440, 880, 390, 320]) {
    await page.setViewportSize({width, height: 800});
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  }
  const menu = page.getByRole('button', {name: 'Menu'});
  await menu.click();
  await page.keyboard.press('Escape');
  assert.equal(await menu.getAttribute('aria-expanded'), 'false');
  await menu.click();
  await page.getByRole('link', {name: 'Live demo'}).click();
  assert.equal(new URL(page.url()).hash, '#demo');
  const action = page.locator('#apply');
  assert.equal(await action.innerText(), 'Close 2 tabs');
  const boxes = page.getByRole('checkbox');
  await boxes.first().uncheck();
  await boxes.last().uncheck();
  assert.ok(await action.isDisabled());
  await boxes.last().check();
  assert.equal(await action.innerText(), 'Close 1 tab');
  await action.click();
  assert.equal(await page.locator('.row').count(), 5);
  await page.getByRole('button', { name: 'Reopen last cleanup' }).click();
  assert.equal(await page.locator('.row').count(), 6);
  await page.getByText('Tabs to the right', { exact: true }).click();
  assert.equal(await boxes.count(), 4);
  await action.click();
  assert.equal(await page.locator('.row').count(), 2);
  assert.match(await page.locator('#rows').innerText(), /Pinned[\s\S]*Current tab/);
  await page.getByText('Same website', { exact: true }).click();
  assert.equal(await boxes.count(), 2);
  assert.match(await boxes.last().getAttribute('aria-label') ?? '', /Project Plan/);
  await page.getByRole('button', { name: 'Reset' }).click();
  assert.equal(await page.locator('.row').count(), 6);
  await page.getByText('Review before closing', { exact: false }).click();
  assert.ok(await page.locator('img[src="assets/review.png"]').isVisible());
  await page.getByText('What does recovery remember?').click();
  assert.ok(await page.getByText(/Recovery expires after five minutes/).isVisible());
  assert.deepEqual(errors, []);
});

test('sharing metadata points to the local, correctly sized image', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.goto(landing.href);
  const meta = (key: string) => page.locator(`meta[property="og:${key}"]`).getAttribute('content');
  const base = 'https://tabsensei.github.io/tabsensei/';
  assert.equal(await meta('url'), base);
  assert.equal(await meta('image'), base + 'assets/tabsensei.jpg');
  assert.ok((await stat(new URL('assets/tabsensei.jpg', landing))).size < 600_000);
  const size = await page.evaluate(async () => {
    const image = new Image();
    image.src = 'assets/tabsensei.jpg';
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  });
  assert.deepEqual(size, [1200, 630]);
  assert.deepEqual(size.map(String), [await meta('image:width'), await meta('image:height')]);
});

test('scrolling turns tabs into leaves and respects a live change to reduced motion', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, reducedMotion: 'no-preference' });
  await page.goto(landing.href);
  await page.locator('.hero').evaluate(hero => {
    window.scrollTo({ top: hero.clientHeight * 0.16, behavior: 'instant' });
  });
  await page.waitForFunction(() => document.querySelector('.floating')?.hasAttribute('inert'));
  const leaf = page.locator('.leaf').first();
  assert.ok(await leaf.evaluate(el => Number(getComputedStyle(el).opacity) > 0));
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => !document.querySelector('.floating')?.hasAttribute('inert'));
  assert.equal(await leaf.evaluate(el => getComputedStyle(el).opacity), '0');
  await page.locator('.floating').first().focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.locator('.floating:visible').count(), 3);
});
