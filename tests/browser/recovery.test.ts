import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventually, invokeBundle, launchExtension, waitForLoadedTabs } from './harness.ts';

for (const path of ['toolbar', 'menu'] as const) {
  test(path + ' recovers only the confirmed batch after manual closure and worker suspension', { timeout: 30000 }, async () => {
    const b = await launchExtension('release/extracted');
    try {
      const { context, base, worker } = b;
      const page = context.pages()[0]!;
      const popup = new URL('ui/popup.html', worker.url()).href;
      page.setDefaultTimeout(5000);
      await page.setViewportSize({ width: 440, height: 558 });
      await page.goto(popup);
      const urls = [base + '/One?mode=1#anchor', base + '/Two', base + '/Two'];
      const state = await worker.evaluate(async ({ base, urls }) => {
        const [anchor] = await chrome.tabs.query({ active: true, currentWindow: true });
        const windowId = anchor!.windowId;
        const extra = await chrome.tabs.create({ windowId, index: 0, active: false, url: base + '/Unrelated' });
        for (const url of [...urls, 'about:blank']) await chrome.tabs.create({ windowId, url, active: false });
        return { anchor: anchor!.id!, windowId, extra: extra.id! };
      }, { base, urls });
      await waitForLoadedTabs(worker, state.windowId);
      const button = (name: string) => page.getByRole('button', { name, exact: true });
      if (path === 'toolbar') {
        await button('Tabs to the Right').click();
        await button('Close 4 tabs').click();
        await button('Reopen last cleanup').waitFor();
        assert.match(await page.locator('main').innerText(), /Only 3 of 4 tabs can reopen/);
        assert.match(await page.locator('main').innerText(), /can’t restore unsaved edits or page history/);
      } else {
        await invokeBundle(worker, 'release/extracted', 'tabs-right', state.anchor);
      }
      const batch = await worker.evaluate(async () => (await chrome.storage.session.get('lastCleanup'))['lastCleanup']);
      assert.ok(batch && typeof batch === 'object' && 'batchId' in batch && typeof batch.batchId === 'string');
      assert.match(batch.batchId, /^[a-f0-9-]{36}$/);
      assert.deepEqual(batch, {
        batchId: batch.batchId,
        windowId: state.windowId,
        expiresAt: (await worker.evaluate(() => chrome.alarms.get('lastCleanup')))!.scheduledTime,
        pages: urls.map((url, i) => ({ url, index: i + 2 })),
      });
      await worker.evaluate(id => chrome.tabs.remove(id), state.extra);
      await page.goto(new URL('ui/help.html', worker.url()).href);
      const session = await context.newCDPSession(page);
      await session.send('ServiceWorker.enable');
      await session.send('ServiceWorker.stopAllWorkers');
      await session.detach();
      await page.goto(popup);
      await button('Reopen last cleanup').waitFor();
      assert.match(await page.locator('footer').innerText(), /3 tabs/);
      await button('Reopen last cleanup').click();
      await page.getByRole('heading', { name: 'Reopened 3 of 3 tabs' }).waitFor();
      assert.match(await page.locator('#description').innerText(), /can’t restore unsaved edits or page history/);
      await eventually(async () => {
        const result = await page.evaluate(async () => (await chrome.tabs.query({ currentWindow: true }))
          .map(t => ({ url: t.url, active: t.active })));
        assert.deepEqual(result, [popup, ...urls].map((url, i) => ({ url, active: i === 0 })));
      });
      assert.deepEqual(await page.evaluate(() => chrome.storage.session.get('lastCleanup')), {});
      await button('Home').click();
      assert.equal(await button('Reopen last cleanup').count(), 0);
      assert.deepEqual(b.errors, []);
    } finally { await b.close(); }
  });
}

test('real toolbar can dismiss before the worker replies and recover on the next open', { timeout: 30000 }, async () => {
  const b = await launchExtension('release/extracted');
  try {
    const { worker, base, context } = b;
    const host = context.pages()[0]!;
    await host.goto(new URL('ui/help.html', worker.url()).href);
    const windowId = await worker.evaluate(async base => {
      const anchor = (await chrome.tabs.query({ currentWindow: true }))[0]!;
      await chrome.tabs.create({ url: base + '/Page', active: false });
      return anchor.windowId;
    }, base);
    await waitForLoadedTabs(worker, windowId);
    const open = () => worker.evaluate(windowId => chrome.action.openPopup({ windowId }), windowId);
    const click = (name: string, close = false) => eventually(async () => assert.ok(await host.evaluate(({ name, close }) => {
      const popup = chrome.extension.getViews({ type: 'popup' })[0];
      const action = Array.from(popup?.document.querySelectorAll('button') ?? []).find(b => b.innerText === name);
      if (!action || action.disabled) return false;
      action.click();
      if (close) popup!.close();
      return true;
    }, { name, close })));
    await open();
    await click('Tabs to the Right');
    await click('Close 1 tab', true);
    await eventually(async () => assert.ok(await host.evaluate(async () =>
      !chrome.extension.getViews({ type: 'popup' }).length && !!(await chrome.storage.session.get('lastCleanup'))['lastCleanup'])));
    await open();
    await click('Reopen last cleanup');
    await eventually(async () => assert.ok(await host.evaluate(url =>
      chrome.tabs.query({ currentWindow: true }).then(tabs => tabs.length === 2 && tabs[1]!.url === url &&
        tabs[0]!.active && !tabs[1]!.active), base + '/Page')));
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('closing the source window clears private addresses without offering them elsewhere', async () => {
  const b = await launchExtension('release/extracted');
  try {
    const { worker, base } = b;
    const state = await worker.evaluate(async base => {
      const win = await chrome.windows.create({ url: base + '/Anchor', focused: false });
      await chrome.tabs.create({ windowId: win!.id!, url: base + '/Batch', active: false });
      return { windowId: win!.id!, anchor: win!.tabs![0]!.id! };
    }, base);
    await waitForLoadedTabs(worker, state.windowId);
    await invokeBundle(worker, 'release/extracted', 'tabs-right', state.anchor);
    assert.ok((await worker.evaluate(() => chrome.storage.session.get('lastCleanup')))['lastCleanup']);
    const host = b.context.pages()[0]!;
    await host.goto(new URL('ui/popup.html', worker.url()).href);
    const other = await host.evaluate(async () => chrome.runtime.sendMessage({
      type: 'inspect', windowId: (await chrome.windows.getCurrent()).id,
    }));
    assert.equal(other, null);
    await worker.evaluate(id => chrome.windows.remove(id), state.windowId);
    await eventually(async () => assert.deepEqual(await worker.evaluate(() => chrome.storage.session.get('lastCleanup')), {}));
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('Forget now clears recovery from results and home without disturbing open tabs or safety guards', async () => {
  const b = await launchExtension('release/extracted');
  try {
    const { worker, base, context } = b;
    const page = context.pages()[0]!;
    page.setDefaultTimeout(5000);
    await page.setViewportSize({ width: 440, height: 558 });
    await page.goto(new URL('ui/popup.html', worker.url()).href);
    const button = (name: string) => page.getByRole('button', { name, exact: true });
    const guard = { 'unresolvedClose:9999999': true };
    await page.evaluate(guard => chrome.storage.session.set(guard), guard);
    for (const screen of ['result', 'home']) {
      const target = await page.evaluate(url => chrome.tabs.create({ url, active: false }), base + '/Private?q=a#b');
      await waitForLoadedTabs(worker, target.windowId);
      await button('Tabs to the Right').click();
      await button('Close 1 tab').click();
      await button('Forget now').waitFor();
      if (screen === 'home') await button('Home').click();
      await button('Forget now').waitFor();
      if (screen === 'home') {
        // Leave the count as much space as it has with wider Linux button labels.
        await button('Reopen last cleanup').evaluate(el => { el.style.minWidth = '204px'; });
        await button('Forget now').evaluate(el => { el.style.minWidth = '89px'; });
        assert.ok(await page.locator('main').evaluate(el => el.scrollHeight <= el.clientHeight),
          'Recovery actions must leave room for all launcher commands');
        assert.ok(await page.locator('footer').evaluate(el => el.scrollWidth <= el.clientWidth));
      }
      assert.ok(await page.evaluate(async () => !!(await chrome.storage.session.get('lastCleanup'))['lastCleanup']));
      const tabs = () => page.evaluate(async () => (await chrome.tabs.query({ currentWindow: true })).map(t => t.id));
      const before = await tabs();
      await button('Forget now').press('Enter');
      await page.getByText(/Recovery cleared/).waitFor();
      assert.equal(await button('Reopen last cleanup').count(), 0);
      assert.deepEqual(await tabs(), before);
      assert.deepEqual(await page.evaluate(() => chrome.storage.session.get(null)), guard);
      assert.equal(await page.evaluate(async () => !!await chrome.alarms.get('lastCleanup')), false);
      await page.reload();
      await button('Tabs to the Right').waitFor();
      assert.equal(await button('Forget now').count(), 0);
    }
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});

test('a stale Forget now action leaves the replacement available after worker suspension', async () => {
  const b = await launchExtension('release/extracted');
  try {
    const { worker, base, context } = b;
    const page = context.pages()[0]!;
    page.setDefaultTimeout(5000);
    await page.goto(new URL('ui/popup.html', worker.url()).href);
    const anchor = await page.evaluate(() => chrome.tabs.getCurrent());
    const cleanup = async (path: string) => {
      await page.evaluate(url => chrome.tabs.create({ url, active: false }), base + path);
      await waitForLoadedTabs(worker, anchor!.windowId);
      await invokeBundle(worker, 'release/extracted', 'tabs-right', anchor!.id);
    };
    const forget = page.getByRole('button', { name: 'Forget now' });
    await cleanup('/First');
    await page.reload();
    await forget.waitFor();
    await cleanup('/Second');
    const saved = await page.evaluate(() => chrome.storage.session.get('lastCleanup'));
    const session = await context.newCDPSession(page);
    await session.send('ServiceWorker.enable');
    await session.send('ServiceWorker.stopAllWorkers');
    await session.detach();
    await forget.click();
    await page.getByRole('heading', { name: 'Recovery changed' }).waitFor();
    assert.deepEqual(await page.evaluate(() => chrome.storage.session.get('lastCleanup')), saved);
    await page.getByRole('button', { name: 'Back to commands' }).click();
    await forget.click();
    await page.getByText(/Recovery cleared/).waitFor();
    assert.deepEqual(await page.evaluate(() => chrome.storage.session.get('lastCleanup')), {});
    assert.deepEqual(b.errors, []);
  } finally { await b.close(); }
});
