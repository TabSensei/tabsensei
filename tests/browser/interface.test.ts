import assert from 'node:assert/strict';
import { test } from 'node:test';
import { COMMANDS, INACTIVITY_MENU_LABEL } from '../../src/core/commands.ts';
import { launchExtension } from './harness.ts';

for (const directory of ['dist', 'release/extracted']) {
  test(`${directory}: offline help/privacy, keyboard focus, text and responsive layout`, async () => {
    const browser = await launchExtension(directory);
    try {
      const id = new URL(browser.worker.url()).host;
      assert.equal(await browser.worker.evaluate(() => chrome.action.getPopup({})), `chrome-extension://${id}/ui/popup.html`);
      const page = await browser.context.newPage();
      const requests: string[] = [];
      page.on('request', request => requests.push(request.url()));
      await browser.context.setOffline(true);
      // Back to help below returns to this URL before the next viewport check.
      await page.goto(`chrome-extension://${id}/ui/help.html`);
      for (const theme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme: theme });
        for (const width of [320, 360, 560, 1280]) {
          await page.setViewportSize({ width, height: 600 });
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          assert.ok(await page.locator('body').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16));
          assert.ok(await page.locator('body').innerText().then(text => text.includes('Preview from the toolbar')));
          assert.match(await page.locator('body').innerText(), /choose a command from Tab Cleanup/);
          assert.match(await page.locator('body').innerText(), /Right-click commands close immediately/);
          assert.match(await page.locator('main').innerText(), /Forget now to clear the saved cleanup/);
          await page.keyboard.press('Tab');
          assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Privacy');
          assert.equal(await page.locator('a:focus').evaluate(el => getComputedStyle(el).outlineStyle), 'solid');
          await page.keyboard.press('Tab');
          assert.equal(await page.locator('a:focus').getAttribute('href'), 'mailto:tabsensei.support@gmail.com');
          await page.keyboard.press('Shift+Tab');
          await page.keyboard.press('Enter');
          await page.waitForURL(`chrome-extension://${id}/ui/privacy.html`);
          const privacy = await page.locator('main').innerText();
          assert.match(privacy, /contextMenus permission adds the Tab Cleanup menu/);
          assert.match(privacy, /URLs.*query strings and fragments/);
          assert.match(privacy, /Chrome Web Store User Data Policy, including its Limited Use requirements/);
          assert.match(privacy, /retained indefinitely/);
          assert.match(privacy, /storage permission.*in-memory session storage/);
          assert.match(privacy, /Forget now.*browsing history unchanged/);
          assert.match(privacy, /alarms permission.*delete expired/);
          assert.match(privacy, /without recording a recovery batch/);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
          await page.keyboard.press('Tab');
          assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Back to help');
          await page.keyboard.press('Enter');
          await page.waitForURL(`chrome-extension://${id}/ui/help.html`);
        }
      }
      // Actual popup content at Chrome's bounded viewport; native toolbar testing
      // separately verifies that Chrome creates this view without a browser tab.
      await page.setViewportSize({ width: 440, height: 558 });
      await page.goto(`chrome-extension://${id}/ui/popup.html`);
      // Inspect the original PNG pixels, independently of the header's CSS sizing.
      const bounds = await page.locator('.brand img').evaluate(async (image: HTMLImageElement) => {
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(image, 0, 0);
        const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
        let left = width, top = height, right = 0, bottom = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if (!data[(y * width + x) * 4 + 3]) continue;
            left = Math.min(left, x);
            top = Math.min(top, y);
            right = Math.max(right, x + 1);
            bottom = Math.max(bottom, y + 1);
          }
        }
        return [width, height, left, top, right, bottom];
      });
      assert.deepEqual(bounds, [128, 128, 16, 16, 112, 112], '16px transparent store icon margins');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.ok(await page.locator('main').evaluate(el => el.scrollHeight <= el.clientHeight));
      // Keep a common reading surface across the three offline popup screens.
      const surfaces = new Set<string>();
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
        const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
        const paper = await background();
        surfaces.add(paper);
        assert.notEqual(paper, 'rgba(0, 0, 0, 0)');
        assert.equal(await page.locator('.command').first().evaluate(el =>
          getComputedStyle(el.lastElementChild!).transitionDuration), '0s');
        for (const file of ['popup-help', 'popup-privacy', 'popup']) {
          await page.goto(`chrome-extension://${id}/ui/${file}.html`);
          assert.equal(await background(), paper);
          assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
        }
      }
      assert.equal(surfaces.size, 2, 'Light and dark themes have distinct backgrounds');
      await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' });
      // Exercise the wrapped Linux hint even on hosts with narrower system fonts.
      const hint = page.locator('#description small');
      await hint.evaluate(el => { el.style.maxWidth = '60%'; });
      assert.ok(await hint.evaluate(el => el.clientHeight > parseFloat(getComputedStyle(el).lineHeight)));
      assert.ok(await page.locator('main').evaluate(el => el.scrollHeight <= el.clientHeight),
        'All commands must fit when the page-menu hint wraps');
      await hint.evaluate(el => { el.style.maxWidth = ''; });
      const first = page.locator('main button').first();
      const background = () => first.evaluate(el => getComputedStyle(el).backgroundColor);
      assert.equal(await background(), 'rgba(0, 0, 0, 0)');
      await page.keyboard.press('Tab');
      assert.notEqual(await background(), 'rgba(0, 0, 0, 0)');
      assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'Duplicates in This Window');
      await page.getByRole('button', { name: 'Last Activated…' }).click();
      assert.deepEqual(await page.locator('.command > span').allTextContents(), ['Over 1 Hour Ago', 'Over 24 Hours Ago', 'Over 7 Days Ago']);
      assert.equal(await page.locator('.command:disabled').count(), 3);
      await page.getByRole('button', { name: 'Back' }).click();
      await page.getByRole('button', { name: 'All commands' }).click();
      const names = COMMANDS.map(command => command.label);
      assert.deepEqual(await page.locator('main button').allTextContents(), names);
      assert.equal(await page.locator('main button > svg:first-child[aria-hidden="true"]').count(), 14);
      await page.getByRole('button', { name: 'Home' }).click();
      await page.getByRole('link', { name: 'Help' }).click();
      await page.waitForURL(`chrome-extension://${id}/ui/popup-help.html`);
      assert.ok(await page.locator('.back').evaluate((el, offset) => {
        window.scrollTo(0, offset);
        const rect = el.getBoundingClientRect();
        const clear = el.contains(document.elementFromPoint(rect.left + 20, rect.top + rect.height / 2));
        window.scrollTo(0, 0);
        return clear;
      }, 35));
      const terms = (await page.locator('dt').allTextContents()).flatMap(term => term.split(/ → | \/ /));
      assert.ok(terms.includes(INACTIVITY_MENU_LABEL));
      assert.deepEqual(terms.filter(term => term !== INACTIVITY_MENU_LABEL), names);
      assert.deepEqual(await page.locator('option').allTextContents(), [names[1], names[0], names[2], names[4]]);
      await page.locator('select').selectOption('duplicates');
      assert.match(await page.locator('#strip').textContent() ?? '', /Tab 1, pinned Notes/);
      assert.deepEqual(await page.locator('#strip strong').allTextContents(), ['Keep','Keep','Keep','Close']);
      await page.locator('select').selectOption('left');
      assert.deepEqual(await page.locator('#strip strong').allTextContents(), ['Keep','Close','Keep','Keep']);
      await page.getByRole('link', { name: 'Privacy' }).click();
      await page.waitForURL(`chrome-extension://${id}/ui/popup-privacy.html`);
      assert.ok(await page.locator('.back').evaluate((el, offset) => {
        window.scrollTo(0, offset);
        const rect = el.getBoundingClientRect();
        const clear = el.contains(document.elementFromPoint(rect.left + 20, rect.top + rect.height / 2));
        window.scrollTo(0, 0);
        return clear;
      }, 50));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.keyboard.press('Tab');
      await page.keyboard.press('Enter');
      await page.waitForURL(`chrome-extension://${id}/ui/popup-help.html`);
      await page.getByRole('link', { name: 'Back to commands' }).click();
      await page.waitForURL(`chrome-extension://${id}/ui/popup.html`);
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.goto(`chrome-extension://${id}/ui/help.html`);
      // Browser zoom equivalent: a 320 CSS-pixel layout must work at larger text.
      await page.setViewportSize({ width: 320, height: 800 });
      await page.evaluate(() => { document.documentElement.style.fontSize = '32px'; });
      // The header may wrap instead of forcing horizontal scrolling at 200% text.
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      assert.ok(requests.every(url => url.startsWith(`chrome-extension://${id}/`)));
      assert.deepEqual(browser.errors, []);
    } finally { await browser.close(); }
  });
}
