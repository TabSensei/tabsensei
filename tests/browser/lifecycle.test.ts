import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Worker } from 'playwright';
import { MENU_ITEMS } from '../../src/background/menus.ts';
import { launchExtension, eventually, invokeBundle, waitForLoadedTabs } from './harness.ts';

async function verifyMenus(worker: Worker) {
  await eventually(() => worker.evaluate(async items => {
    for (const item of items) await chrome.contextMenus.update(item.id, { type: item.type ?? 'normal', ...(item.title === undefined ? {} : { title: item.title }) });
  }, MENU_ITEMS));
}
async function markWorker(worker: Worker) {
  await worker.evaluate(() => Reflect.set(globalThis, 'lifecycleMarker', true));
}
async function verifyRestart(worker: Worker) {
  // Playwright 1.63 retains a Worker handle across MV3 execution-context restarts.
  await eventually(async () => assert.equal(await worker.evaluate(() => Reflect.get(globalThis, 'lifecycleMarker')), undefined));
  await verifyMenus(worker);
}

for (const directory of ['dist', 'release/extracted']) {
  test(`${directory}: real extension reload, forced worker wake, missing-menu recovery and browser restart`, { timeout: 90000 }, async () => {
    const profile = await mkdtemp(join(tmpdir(), 'tabsensei-lifecycle-'));
    let browser: Awaited<ReturnType<typeof launchExtension>> | undefined;
    try {
      browser = await launchExtension(directory, false, { profile });
      let worker = browser.worker;
      await verifyMenus(worker);
      const page = browser.context.pages()[0]!;
      await page.goto('chrome://extensions');
      // Reloading unpacked extensions requires Developer mode, including in a
      // fresh command-line-loaded test profile on current Chrome.
      await page.evaluate(() => new Promise<void>(resolve => {
        const api = chrome as unknown as { developerPrivate: { updateProfileConfiguration(options: { inDeveloperMode: boolean }, callback: () => void): void } };
        api.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }, resolve);
      }));
      const next = browser.context.waitForEvent('serviceworker', { predicate: item => item !== worker, timeout: 15000 });
      await worker.evaluate(() => chrome.runtime.reload()).catch((error: unknown) => {
        if (!(error instanceof Error) || !/closed|destroyed|restarted/i.test(error.message)) throw error;
      });
      worker = await next;
      await verifyMenus(worker);
      const session = await browser.context.newCDPSession(page);
      await session.send('ServiceWorker.enable');
      const scopeURL = new URL('/', worker.url()).href;
      for (const missing of [false, true]) {
        if (missing) await worker.evaluate(() => chrome.contextMenus.removeAll());
        await markWorker(worker);
        await session.send('ServiceWorker.stopAllWorkers');
        await session.send('ServiceWorker.startWorker', { scopeURL });
        await verifyRestart(worker);
      }
      await session.detach();
      assert.deepEqual(browser.errors, []);
      const extensionId = new URL(worker.url()).host;
      await worker.evaluate(() => chrome.storage.session.set({ lastCleanup: {
        batchId: crypto.randomUUID(), windowId: 1, expiresAt: Date.now() + 300000, pages: [{ url: 'https://example.org/', index: 1 }],
      } }));
      await browser.close(); browser = undefined;
      // A real process restart reuses only this disposable test profile.
      browser = await launchExtension(directory, false, { profile });
      assert.equal(new URL(browser.worker.url()).host, extensionId);
      await verifyMenus(browser.worker);
      assert.deepEqual(await browser.worker.evaluate(() => chrome.storage.session.get('lastCleanup')), {});
      const initialId = await browser.worker.evaluate(async () => (await chrome.tabs.query({ currentWindow: true }))[0]!.id!);
      const extra = await browser.worker.evaluate(() => chrome.tabs.create({ url: 'about:blank', active: false }));
      await waitForLoadedTabs(browser.worker, extra.windowId);
      await invokeBundle(browser.worker, directory, 'tabs-right', initialId);
      await eventually(async () => assert.equal(await browser!.worker.evaluate(async id => (await chrome.tabs.query({})).some(tab => tab.id === id), extra.id!), false));
      assert.deepEqual(browser.errors, []);
      console.log(`Lifecycle verified: ${directory}, Chromium ${browser.context.browser()?.version()}`);
    } finally { await browser?.close(); await rm(profile, { recursive: true, force: true }); }
  });
}
