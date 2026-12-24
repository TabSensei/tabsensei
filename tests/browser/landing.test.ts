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
  const links = await page.getByRole('link', { name: 'Add to Chrome', includeHidden: true })
    .evaluateAll(anchors => anchors.map(a => (a as HTMLAnchorElement).href));
  assert.deepEqual(links.map(href => {
    const url = new URL(href);
    assert.equal(url.origin + url.pathname, 'https://chromewebstore.google.com/detail/tabsensei/pflgpnmcknpclahcengplcbnghjajacj');
    const placement = url.searchParams.get('utm_content');
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      utm_source: 'tabsensei_site', utm_medium: 'referral', utm_campaign: 'website', utm_content: placement,
    });
    return placement;
  }), ['header', 'hero', 'demo_complete', 'faq', 'footer']);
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
  const install = page.locator('#demo').getByRole('link', { name: 'Add to Chrome' });
  assert.ok(await install.isHidden());
  assert.equal(await action.innerText(), 'Close 2 tabs');
  const boxes = page.getByRole('checkbox');
  await boxes.first().uncheck();
  await boxes.last().uncheck();
  assert.ok(await action.isDisabled());
  await boxes.last().check();
  assert.equal(await action.innerText(), 'Close 1 tab');
  await action.click();
  assert.equal(await page.locator('.row').count(), 5);
  assert.ok(await install.isVisible());
  await page.keyboard.press('Tab');
  assert.ok(await install.evaluate(link => link === document.activeElement));
  await page.getByRole('button', { name: 'Reopen last cleanup' }).click();
  assert.ok(await install.isHidden());
  assert.equal(await page.locator('.row').count(), 6);
  await page.getByText('Tabs to the right', { exact: true }).click();
  assert.equal(await boxes.count(), 4);
  await action.click();
  assert.equal(await page.locator('.row').count(), 2);
  assert.ok(await install.isVisible());
  assert.match(await page.locator('#rows').innerText(), /Pinned[\s\S]*Current tab/);
  await page.getByText('Same website', { exact: true }).click();
  assert.ok(await install.isHidden());
  assert.equal(await boxes.count(), 2);
  assert.match(await boxes.last().getAttribute('aria-label') ?? '', /Project Plan/);
  await action.click();
  assert.ok(await install.isVisible());
  for (const width of [320, 390, 880, 881, 1440]) {
    await page.setViewportSize({width, height: 800});
    assert.ok(await install.evaluate(link => {
      const rect = link.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= innerWidth && rect.height >= 44;
    }));
  }
  await page.getByRole('button', { name: 'Reset' }).click();
  assert.ok(await install.isHidden());
  assert.equal(await page.locator('.row').count(), 6);
  await page.getByText('Review before closing', { exact: false }).click();
  assert.ok(await page.locator('img[src="assets/review.png"]').isVisible());
  await page.getByText('What does recovery remember?').click();
  assert.ok(await page.getByText(/Recovery expires after five minutes/).isVisible());
  assert.deepEqual(errors, []);
});

test('the video loads on demand and returns to the same sample cleanup', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true, reducedMotion: 'reduce' });
  const requests: string[] = [];
  page.on('request', request => {
    if (request.resourceType() === 'media') requests.push(request.url());
  });
  await page.goto(landing.href + '#demo');
  const watch = page.getByRole('link', { name: /Watch the demo/ });
  const dialog = page.getByRole('dialog', { name: 'TabSensei in 20 seconds' });
  const video = page.locator('#demo-video video');
  const movie = new URL('assets/demo.mp4', landing);
  assert.ok((await stat(movie)).size > 0);
  assert.equal(await watch.getAttribute('href'), 'assets/demo.mp4');
  await watch.locator('img').evaluate((img: HTMLImageElement) => img.decode());
  await page.getByRole('checkbox').first().uncheck();
  assert.deepEqual(requests, []);
  await watch.press('Enter');
  assert.ok(await dialog.isVisible());
  assert.equal(await video.getAttribute('src'), movie.href);
  // Some Chromium builds ship without an H.264 decoder.
  if (await video.evaluate((v: HTMLVideoElement) => v.canPlayType('video/mp4; codecs="avc1.640028"'))) {
    await page.waitForFunction(() => (document.querySelector('video')?.currentTime ?? 0) > 0);
    assert.equal(await video.evaluate((v: HTMLVideoElement) => v.duration), 20);
  } else {
    await dialog.getByRole('alert').waitFor();
  }
  for (const [width, height] of [[320, 568], [844, 390], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    const box = await dialog.boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= width && box.y + box.height <= height);
  }
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('video')?.hasAttribute('src'));
  assert.ok(await video.evaluate((v: HTMLVideoElement) => v.paused));
  assert.ok(await watch.evaluate(link => document.activeElement === link));
  await watch.evaluate(link => link.setAttribute('href', 'assets/missing.mp4'));
  await watch.click();
  await dialog.getByRole('alert').waitFor();
  assert.equal(await dialog.locator('#video-description').evaluate(el => getComputedStyle(el).clipPath), 'none');
  await dialog.getByRole('button', { name: 'Close video' }).click();
  assert.ok(await dialog.isHidden());
  assert.equal(await page.locator('#apply').innerText(), 'Close 1 tab');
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

test('the privacy page works offline with the same policy and keyboard-accessible sections', async t => {
  const browser = await chromium.launch({ channel: 'chromium' });
  t.after(() => browser.close());
  const page = await browser.newPage({ offline: true });
  await page.goto(new URL('../../src/ui/privacy.html', import.meta.url).href);
  const policy = await page.locator('main > h2, main > p:not(:has(time))').allTextContents();
  const date = await page.locator('time').getAttribute('datetime');

  const url = new URL('privacy/index.html', landing).href;
  const requests: string[] = [];
  page.on('request', request => requests.push(request.url()));
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  assert.deepEqual(requests, [url]);
  assert.deepEqual(await page.locator('article > h2, article > p').allTextContents(), policy);
  assert.equal(await page.locator('time').getAttribute('datetime'), date);
  assert.equal(await page.locator('script, form').count(), 0);
  assert.match(await page.locator('aside').innerText(), /GitHub logs your IP address/);
  for (const width of [1440, 881, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 800 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  const sections = page.locator('nav a');
  assert.deepEqual(await sections.allTextContents(), await page.locator('article h2').allTextContents());
  for (const link of await sections.all()) {
    await link.press('Enter');
    assert.equal(await page.locator('h2:focus').textContent(), await link.textContent());
  }
  await page.getByRole('link', { name: 'Back to top' }).click();
  assert.equal(await page.evaluate(() => scrollY), 0);
  await page.getByRole('link', { name: 'Back to home' }).click();
  assert.equal(page.url(), landing.href);
  assert.equal(await page.getByRole('link', { name: 'Privacy policy' }).getAttribute('href'), 'privacy/index.html');
});
