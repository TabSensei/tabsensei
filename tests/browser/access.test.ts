import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { MENU_ITEMS } from '../../src/background/menus.ts';
import { launchExtension, eventually, bounded, invokeBundle, tabIds, waitForLoadedTabs } from './harness.ts';

for (const directory of ['dist', 'release/extracted']) {
  test(`${directory}: file access off/on and incognito opt-in preserve window isolation`, {timeout:90000}, async () => {
    const browser = await launchExtension(directory);
    const folder = await mkdtemp(join(tmpdir(), 'tabsensei-file-'));
    try {
      await writeFile(join(folder, 'fixture.html'), '<!doctype html><title>LOCAL-file-fixture</title><h1>Local TabSensei fixture</h1>');
      const fileURL = pathToFileURL(join(folder, 'fixture.html')).href;
      const id = new URL(browser.worker.url()).host;
      const host = browser.context.pages()[0]!;
      const settings = await browser.context.newPage(); await settings.goto('chrome://extensions');
      await settings.evaluate(() => new Promise<void>(resolve => {
        const api = chrome as unknown as { developerPrivate: { updateProfileConfiguration(options: object, callback: () => void): void } };
        api.developerPrivate.updateProfileConfiguration({inDeveloperMode:true}, resolve);
      }));
      const popup = new URL('ui/popup.html', browser.worker.url()).href;
      async function inspectRecovery() {
        assert.equal(await host.evaluate(async () => chrome.runtime.sendMessage({
          type: 'inspect', windowId: (await chrome.windows.getCurrent()).id,
        })), null);
      }

      // Permission changes reload the extension. Use a fresh extension page
      // for Chrome API calls instead of holding a worker across reloads.
      async function configure(fileAccess: boolean, incognitoAccess: boolean) {
        const permissions = { fileAccess, incognitoAccess };
        await host.goto('about:blank');
        await bounded(settings.evaluate(options => new Promise<void>((resolve, reject) => {
          const api = chrome as unknown as { developerPrivate: { updateExtensionConfiguration(options: object, callback: () => void): void } };
          api.developerPrivate.updateExtensionConfiguration(options, () => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
            else resolve();
          });
        }), { extensionId: id, ...permissions }), 15000, 'changing permissions');

        // Chrome can temporarily block extension URLs during reload. Reopen
        // the page until both flags and the real worker's reply are current.
        await eventually(async () => {
          await host.goto(popup, { timeout: 4000 });
          const actual = await bounded(host.evaluate(async () => ({
            fileAccess: await new Promise<boolean>(resolve => chrome.extension.isAllowedFileSchemeAccess(resolve)),
            incognitoAccess: await new Promise<boolean>(resolve => chrome.extension.isAllowedIncognitoAccess(resolve)),
          })), 3000, 'reading permissions');
          assert.deepEqual(actual, permissions);
          await bounded(inspectRecovery(), 3000, 'waiting for the reloaded worker');
        }, 15000, `reloading with file access ${fileAccess} and Incognito access ${incognitoAccess}`);
        await eventually(() => host.evaluate(async items => {
          for (const item of items) await chrome.contextMenus.update(item.id, { type: item.type ?? 'normal' });
        }, MENU_ITEMS), 10000, 'verifying menus after reload');
      }

      async function closeFixtureWindow(windowId: number) {
        await bounded(host.evaluate(async id => {
          const removed = new Promise<void>(resolve => {
            function onRemoved(closedId: number) {
              if (closedId !== id) return;
              chrome.windows.onRemoved.removeListener(onRemoved);
              resolve();
            }
            chrome.windows.onRemoved.addListener(onRemoved);
          });
          await chrome.windows.remove(id);
          await removed;
        }, windowId), 10000, 'closing the fixture window');
        // Let the worker process the window removal before the next reload.
        await bounded(inspectRecovery(), 10000, 'checking recovery after window closure');
      }
      await configure(true, false);
      for (const allowed of [true, false]) {
        const state = await host.evaluate(async fileURL => {
          const win = await chrome.windows.create({url:fileURL});
          const anchor = win!.tabs![0]!.id!;
          const pin = await chrome.tabs.create({windowId:win!.id!,url:fileURL,pinned:true,active:false});
          const duplicate = await chrome.tabs.create({windowId:win!.id!,url:fileURL,active:false});
          return {windowId:win!.id!,anchor,pin:pin.id!,duplicate:duplicate.id!};
        }, fileURL);
        // Finish loading while file URLs are still visible to the extension.
        await waitForLoadedTabs(host, state.windowId);
        if (!allowed) {
          await configure(false, false);
          await assert.rejects(host.evaluate(url => chrome.tabs.create({url}), fileURL), /file access/i);
        }
        await invokeBundle(host,directory,'duplicates-page',state.anchor);
        assert.deepEqual(await tabIds(host,state.windowId),[state.pin,state.anchor,state.duplicate]);
        await invokeBundle(host,directory,'tabs-right',state.anchor);
        assert.deepEqual(await tabIds(host,state.windowId),[state.pin,state.anchor]);
        await closeFixtureWindow(state.windowId);
      }
      assert.equal(await host.evaluate(async () => await chrome.windows.create({incognito:true,url:'about:blank'})), null);
      assert.equal(await host.evaluate(async () => (await chrome.tabs.query({})).some(t => t.incognito)),false);
      await configure(false,true);
      const privateWindow = await host.evaluate(async () => (await chrome.windows.getAll()).find(w => w.incognito)!.id!);
      const state = await host.evaluate(async ({ windowId, base }) => {
        const anchor=(await chrome.tabs.query({windowId}))[0]!.id!;
        const pin=await chrome.tabs.create({windowId,pinned:true,url:'about:blank',active:false});
        const right=await chrome.tabs.create({windowId,url:base + '/Private',active:false});
        return {anchor,pin:pin.id!,right:right.id!};
      },{windowId:privateWindow,base:browser.base});
      await waitForLoadedTabs(host, privateWindow);
      await eventually(async () => assert.equal(await host.evaluate(async id => (await chrome.tabs.get(id)).url, state.right), browser.base + '/Private'));
      const normalBefore = await host.evaluate(async () => (await chrome.tabs.query({})).filter(t => !t.incognito).map(t => t.id));
      await invokeBundle(host,directory,'tabs-right',state.anchor);
      assert.deepEqual(await tabIds(host,privateWindow),[state.pin,state.anchor]);
      assert.deepEqual(await host.evaluate(() => chrome.storage.session.get('lastCleanup')), {});
      assert.deepEqual(await host.evaluate(async () => (await chrome.tabs.query({})).filter(t => !t.incognito).map(t => t.id)),normalBefore);
      await configure(false,false);
      assert.equal(await host.evaluate(async () => (await chrome.tabs.query({})).some(t => t.incognito)),false);
      // Close the disposable private window before shutting down Playwright's
      // persistent default context (which does not own that extra context).
      await configure(false,true);
      await closeFixtureWindow(privateWindow);
      await configure(false,false);
      assert.deepEqual(browser.errors,[]);
      console.log(`Access toggles verified: ${directory}, ${browser.context.browser()?.version()}`);
    } finally { await browser.close(); await rm(folder,{recursive:true,force:true}); }
  });
}
