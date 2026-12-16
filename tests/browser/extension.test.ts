import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, invokeBundle, launchExtension, tabIds, eventually } from './harness.ts';

for (const directory of ['dist', 'release/extracted']) {
  test(`${directory}: installed MV3 bundle closes only right-side eligible tabs`, { timeout: 30000 }, async () => {
    const browser = await launchExtension(directory);
    try {
      const { worker, context, base, errors } = browser;
      const state = await fixture(worker, base);
      const otherBefore = await tabIds(worker, state.otherWindow);
      // Make active different from clicked; context must still anchor on clicked.
      await worker.evaluate(id => chrome.tabs.update(id, { active: true }), state.right2);
      assert.deepEqual(await invokeBundle(worker, directory, 'close-tabs', state.clicked), { queried: false });
      assert.equal((await tabIds(worker, state.windowId)).length, 5);
      await invokeBundle(worker, directory, 'tabs-right', state.clicked);
      await eventually(async () => assert.deepEqual(await tabIds(worker, state.windowId), [state.pin, state.left, state.clicked, state.right2]));
      assert.deepEqual(await tabIds(worker, state.otherWindow), otherBefore);
      await invokeBundle(worker, directory, 'tabs-right', state.clicked);
      assert.deepEqual(await tabIds(worker, state.windowId), [state.pin, state.left, state.clicked, state.right2]);
      // The menu listener schedules the badge update without blocking cleanup.
      await eventually(async () => assert.equal(
        await worker.evaluate(tabId => chrome.action.getBadgeText({ tabId }), state.clicked), '0'));
      assert.equal(await worker.evaluate(tabId => chrome.action.getBadgeText({ tabId }), state.right2), '');
      // Missing context cannot authorize a cleanup in any window.
      await worker.evaluate(id => chrome.tabs.update(id, { active: true }), state.left);
      assert.deepEqual(await invokeBundle(worker, directory, 'tabs-right'), { queried: false });
      assert.deepEqual(await tabIds(worker, state.windowId), [state.pin, state.left, state.clicked, state.right2]);
      await invokeBundle(worker, directory, 'tabs-right', state.left);
      await eventually(async () => assert.deepEqual(await tabIds(worker, state.windowId), [state.pin, state.left]));
      const extensionId = new URL(worker.url()).host;
      const help = await context.newPage();
      // Going offline affects the entire profile, including outstanding
      // fixture requests. Leave only the page used for the offline check.
      await worker.evaluate(ids => chrome.tabs.remove(ids), [state.pin, state.left, ...otherBefore]);
      const requests: string[] = [];
      help.on('request', request => requests.push(request.url()));
      await context.setOffline(true);
      await help.goto(`chrome-extension://${extensionId}/ui/help.html`);
      assert.equal(await help.title(), 'TabSensei help');
      assert.deepEqual(await help.locator('.brand img').evaluate((image: HTMLImageElement) => ({
        loaded: image.complete, natural: [image.naturalWidth, image.naturalHeight],
        rendered: [image.width, image.height],
      })), { loaded: true, natural: [128, 128], rendered: [64, 64] });
      await help.setViewportSize({ width: 320, height: 800 });
      assert.equal(await help.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await help.getByRole('link', { name: 'Privacy', exact: true }).click();
      assert.equal(await help.title(), 'TabSensei privacy');
      assert.ok(requests.every(url => url.startsWith(`chrome-extension://${extensionId}/`)));
      assert.deepEqual(errors, []);
      console.log(`Verified ${directory} in Chromium ${context.browser()?.version()}`);
    } finally { await browser.close(); }
  });
}
