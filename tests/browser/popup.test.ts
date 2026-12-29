import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventually, fixture, launchExtension, tabIds, waitForLoadedTabs } from './harness.ts';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { review } from '../../src/core/review.ts';

test('including the current tab closes it last, without promoting a queued tab', async () => {
  const b = await launchExtension('release/extracted');
  try {
    const host = b.context.pages()[0]!;
    await host.goto(new URL('ui/popup.html', b.worker.url()).href);
    const windowId = await b.worker.evaluate(async base => {
      const [host] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.update(host!.id!, { pinned: true });
      for (let i = 0; i < 6; i++) await chrome.tabs.create({ url: base + '/' + i, active: i === 0 });
      return host!.windowId;
    }, b.base);
    await waitForLoadedTabs(b.worker, windowId);
    const tabs = await b.worker.evaluate(id => chrome.tabs.query({ windowId: id }), windowId);
    const plan = review(validateSnapshot(tabs)!, 'ungrouped');
    assert.equal(plan.selected.length, 6);
    const result = await host.evaluate(plan => chrome.runtime.sendMessage({ ...plan, includeActive: true }), plan);
    assert.equal(result.removed, 6);
    assert.deepEqual(await tabIds(b.worker, windowId), [tabs[0]!.id]);
  } finally { await b.close(); }
});

test('real action popup rechecks changes and closes only the checked subset', { timeout: 30000 }, async () => {
  const browser = await launchExtension('release/extracted');
  try {
    const { context, worker } = browser;
    // Drive the real popup from a same-extension help tab. It isn't a normal
    // browser page and must not itself appear in the list of closable tabs.
    const host = context.pages()[0]!;
    await host.goto(new URL('ui/help.html', worker.url()).href);
    const windowId = await worker.evaluate(async () => {
      const [anchor] = await chrome.tabs.query({ active: true, currentWindow: true });
      for (let i = 0; i < 3; i++) await chrome.tabs.create({ active: false, url: 'about:blank' });
      return anchor!.windowId;
    });
    await waitForLoadedTabs(worker, windowId);
    const ids = () => tabIds(worker, windowId);
    const initial = await ids();
    assert.equal(initial.length, 4);
    await worker.evaluate(windowId => chrome.action.openPopup({ windowId }), windowId);
    await host.waitForFunction(() => chrome.extension.getViews({ type: 'popup' })[0]?.document.querySelector('button'));
    const popup = await host.evaluateHandle(() => chrome.extension.getViews({ type: 'popup' })[0]!);
    async function click(name: string) {
      await eventually(async () => assert.ok(await popup.evaluate((win, label) => {
        const buttons = Array.from(win.document.querySelectorAll('button'));
        const button = buttons.find(b => b.innerText === label && !b.disabled);
        if (!button) return false;
        button.click();
        return true;
      }, name), 'Expected an enabled popup button: ' + name));
    }
    const expectChoices = (n: number) => eventually(async () => assert.equal(
      await popup.evaluate(win => win.document.querySelectorAll('input').length), n));
    await click('Tabs to the Right');
    assert.deepEqual(await ids(), initial);
    await expectChoices(3);
    await eventually(async () => assert.ok(await popup.evaluate(win =>
      win.document.documentElement.scrollWidth <= win.innerWidth &&
      win.document.querySelector('footer')!.getBoundingClientRect().bottom <= win.innerHeight)));
    await worker.evaluate(id => chrome.tabs.update(id, { pinned: true }), initial[3]!);
    await click('Close 3 tabs');
    await click('Refresh preview');
    await expectChoices(2);
    assert.deepEqual(await ids(), [initial[3], ...initial.slice(0, 3)]);
    assert.equal(await popup.evaluate(win => win.document.querySelectorAll('input:checked').length), 2);
    await popup.evaluate(win => win.document.querySelector('input')!.click());
    await click('Close 1 tab');
    await click('Done');
    const dismissed = () => eventually(async () => assert.equal(
      await host.evaluate(() => chrome.extension.getViews({ type: 'popup' }).length), 0));
    await dismissed();
    await worker.evaluate(id => chrome.action.openPopup({ windowId: id }), windowId);
    await host.waitForFunction(() => chrome.extension.getViews({ type: 'popup' })[0]?.document.querySelector('button'));
    const clickNewPopup = (name: string) => eventually(async () => assert.ok(await host.evaluate(label => {
      const doc = chrome.extension.getViews({ type: 'popup' })[0]!.document;
      const button = Array.from(doc.querySelectorAll('button')).find(b => b.innerText === label);
      button?.click();
      return Boolean(button);
    }, name)));
    await clickNewPopup('Tabs to the Right');
    await clickNewPopup('Cancel');
    await dismissed();
    assert.deepEqual(await ids(), [initial[3], initial[0], initial[1]]);
    assert.deepEqual(browser.errors, []);
  } finally { await browser.close(); }
});

test('duplicate preview groups copies and cancellation never closes tabs', async () => {
  const browser = await launchExtension('release/extracted');
  try {
    const { worker, context, base } = browser;
    const state = await fixture(worker, base);
    const page = await context.newPage();
    const extension = new URL(worker.url()).host;
    await page.setViewportSize({ width: 440, height: 558 });
    await page.goto(`chrome-extension://${extension}/ui/popup.html`);
    await worker.evaluate(async ({ state, base }) => {
      for (const id of [state.right1, state.right2]) await chrome.tabs.update(id, { url: base + '/CLICKED-keep' });
      await chrome.tabs.update(state.clicked, { active: true });
    }, { state, base });
    await eventually(async () => assert.equal(await worker.evaluate(async base =>
      (await chrome.tabs.query({ currentWindow: true })).filter(t => t.url === base + '/CLICKED-keep').length, base), 3));
    const original = await tabIds(worker, state.windowId);
    const others = await tabIds(worker, state.otherWindow);
    const click = (name: string) => page.getByRole('button', { name, exact: true }).click({ timeout: 4000 });
    await click('Same Website…');
    await page.getByText('Which pages match?').waitFor({ timeout: 4000 });
    const options = await page.locator('.command > span').allTextContents();
    assert.ok(options[0]?.startsWith('Same Host and Port' + new URL(base).host));
    assert.ok(options[1]?.startsWith('Same Host, Any Port' + new URL(base).hostname));
    await click('Back');
    await click('Duplicates in This Window');
    await page.getByText('Duplicates in This Window').waitFor({ timeout: 4000 });
    assert.equal(await page.locator('.keep').count(), 1);
    assert.match(await page.locator('.keep').innerText(), /Current tab/);
    assert.equal(await page.locator('.keep strong').innerText(), 'Stays open');
    assert.equal(await page.locator('.keep :is(svg, input, button)').count(), 0);
    assert.match(await page.locator('#description').innerText(), /^2 tabs selected to close\./);
    const checks = page.getByRole('checkbox');
    assert.equal(await checks.count(), 2);
    await page.emulateMedia({ colorScheme: 'dark' });
    await checks.first().uncheck();
    assert.match(await page.locator('#description').innerText(), /^1 tab selected to close\./);
    assert.equal(await checks.first().evaluate(el => getComputedStyle(el).borderWidth), '2px');
    await page.emulateMedia({ forcedColors: 'active' });
    assert.equal(await checks.first().evaluate(el => getComputedStyle(el).appearance), 'auto');
    await checks.last().uncheck();
    assert.match(await page.locator('#description').innerText(), /^0 tabs selected to close\./);
    assert.ok(await page.getByRole('button', { name: 'Close 0 tabs' }).isDisabled());
    await click('Back');
    assert.deepEqual(await tabIds(worker, state.windowId), original);
    await click('Duplicates of This Page');
    await click('Close 2 tabs');
    await page.getByText('Closed 2 tabs').waitFor({ timeout: 4000 });
    assert.match(await page.locator('.keep').innerText(), /Kept the current tab/);
    assert.equal(await page.locator('.keep strong').innerText(), '2 closed');
    await click('Home');
    await click('Duplicates in This Window');
    await page.getByText('No extra unpinned copies').waitFor({ timeout: 4000 });
    assert.deepEqual(await tabIds(worker, state.windowId), original.filter(id => id !== state.right1 && id !== state.right2));
    assert.deepEqual(await tabIds(worker, state.otherWindow), others);
    assert.deepEqual(browser.errors, []);
  } finally { await browser.close(); }
});

test('long review protects current tab, persists warning, restores focus and drops navigated selections', async () => {
  const browser = await launchExtension('release/extracted');
  try {
    const { context, worker, base } = browser;
    const page = context.pages()[0]!;
    page.setDefaultTimeout(5000);
    await page.setViewportSize({ width: 440, height: 558 });
    await page.goto(new URL('ui/popup.html', worker.url()).href);
    const { windowId, other } = await worker.evaluate(async base => {
      const [current] = await chrome.tabs.query({ active: true, currentWindow: true });
      await chrome.tabs.create({ active: false, pinned: true, url: 'about:blank' });
      const other = await chrome.tabs.create({ active: false, url: base + '/Before' });
      for (let i = 0; i < 9; i++) await chrome.tabs.create({ active: false, url: 'about:blank' });
      return { windowId: current!.windowId, other: other.id! };
    }, base);
    await waitForLoadedTabs(worker, windowId);
    const initial = await tabIds(worker, windowId);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    await button('All commands').click();
    const week = button('Over 7 Days Ago');
    await week.focus();
    const offset = await page.locator('main').evaluate(main => main.scrollTop);
    assert.ok(offset > 0);
    await page.keyboard.press('Enter');
    await button('Choose another command').click();
    assert.equal(await page.locator('button:focus').innerText(), 'Over 7 Days Ago');
    assert.equal(await page.locator('main').evaluate(main => main.scrollTop), offset);
    await button('Ungrouped Tabs').click();
    const current = page.getByRole('checkbox', { name: /Current tab/ });
    await button('Clear selection').click();
    assert.ok(await button('Close 0 tabs').isDisabled());
    await button('Select other tabs').click();
    assert.equal(await current.isChecked(), false);
    await current.focus();
    await page.keyboard.press('Space');
    await page.locator('main').evaluate(main => { main.scrollTop = main.scrollHeight; });
    assert.ok(await page.locator('footer .warning').evaluate(w => w.getBoundingClientRect().bottom <= innerHeight && w.getBoundingClientRect().height > 0));
    assert.equal(await button('Close 11 tabs').getAttribute('aria-describedby'), 'current-warning');
    await current.uncheck();
    assert.ok(await page.locator('.warning').isHidden());
    await worker.evaluate(({ other, base }) => chrome.tabs.update(other, { url: base + '/After' }), { other, base });
    await waitForLoadedTabs(worker, windowId);
    assert.equal(await worker.evaluate(async id => (await chrome.tabs.get(id)).url, other), base + '/After');
    await button('Close 10 tabs').click();
    await button('Refresh preview').click();
    await button('Close 9 tabs').waitFor();
    assert.equal(await page.getByRole('checkbox', { name: /After/ }).isChecked(), false);
    assert.deepEqual(await tabIds(worker, windowId), initial);
  } finally { await browser.close(); }
});

test('identical report titles present safe distinct paths and accessible group labels', async () => {
  const b = await launchExtension('release/extracted');
  try {
    await b.context.route('https://docs.example.com/**', route =>
      route.fulfill({ contentType: 'text/html', body: '<title>Report</title>' }));
    for (const path of ['q1', 'q1', 'q2', 'q2']) {
      const tab = await b.context.newPage();
      await tab.goto('https://docs.example.com/' + path + '?token=private#sensitive');
    }
    const page = await b.context.newPage();
    await page.goto(new URL('ui/popup.html', b.worker.url()).href);
    await page.getByText('Duplicates in This Window').click();
    await page.locator('.group-heading').first().waitFor({ timeout: 4000 });
    for (const name of [/\sdocs\.example\.com\/q1(?:,|$)/, /\sdocs\.example\.com\/q2(?:,|$)/]) {
      assert.equal(await page.getByRole('heading', { name }).count(), 1);
      assert.equal(await page.getByRole('checkbox', { name }).count(), 1);
    }
    assert.doesNotMatch(await page.locator('body').innerHTML(), /private|sensitive/);
    const show = page.getByRole('button', { name: /^Show tab [0-9]+ and exit this preview$/ });
    assert.equal(await show.count(), 2);
    const index = Number((await show.first().getAttribute('aria-label'))!.split(' ')[2]) - 1;
    await b.worker.evaluate(async index => {
      const [tab] = await chrome.tabs.query({ currentWindow: true, index });
      await chrome.tabs.remove(tab!.id!);
    }, index);
    await show.first().click();
    assert.equal(await page.getByRole('button', { name: 'Unavailable' }).count(), 1);
  } finally { await b.close(); }
});

test('website preview explains subdomains and Back refreshes the count and keyboard focus', { timeout: 30000 }, async () => {
  const b = await launchExtension('release/extracted');
  try {
    const { context, worker } = b;
    const host = context.pages()[0]!;
    await host.goto(new URL('ui/help.html', worker.url()).href);
    await context.route('https://*.example.com/**', route => route.fulfill({ body: 'Test', contentType: 'text/html' }));
    for (const site of ['docs', 'docs', 'mail']) {
      const tab = await context.newPage();
      await tab.goto('https://' + site + '.example.com/a');
    }
    const windowId = await worker.evaluate(async () => (await chrome.windows.getCurrent()).id!);
    await waitForLoadedTabs(worker, windowId);
    await worker.evaluate(id => chrome.action.openPopup({ windowId: id }), windowId);
    await host.waitForFunction(() => chrome.extension.getViews({ type: 'popup' })[0]?.document.querySelector('button'));
    const popup = await host.evaluateHandle(() => chrome.extension.getViews({ type: 'popup' })[0]!);
    const click = (name: string) => eventually(async () => assert.ok(await popup.evaluate((win, name) => {
      const button = Array.from(win.document.querySelectorAll('button')).find(b => b.textContent?.startsWith(name));
      if (!button || button.disabled) return false;
      button.focus();
      button.click();
      return true;
    }, name)));
    await click('Same Website');
    await click('Domain and Subdomains');
    await eventually(async () => assert.match(await popup.evaluate(win => win.document.querySelector('#description')!.textContent!),
      /all ports and subdomains/));
    await worker.evaluate(async () => {
      const [tab] = await chrome.tabs.query({ url: 'https://docs.example.com/*' });
      await chrome.tabs.remove(tab!.id!);
    });
    await waitForLoadedTabs(worker, windowId);
    await click('Back');
    await eventually(async () => assert.match(await popup.evaluate(win => win.document.activeElement?.textContent ?? ''),
      /Domain and Subdomains.*1 tab/));
    await click('Domain and Subdomains');
    await popup.evaluate(win => {
      win.chrome.tabs.query = (async () => []) as typeof chrome.tabs.query;
    });
    await click('Back');
    await eventually(async () => assert.deepEqual(await popup.evaluate(win =>
      [win.document.activeElement?.tagName, win.document.querySelector('h1')?.textContent]),
      ['H1', 'Couldn’t read this window']));
  } finally { await b.close(); }
});
