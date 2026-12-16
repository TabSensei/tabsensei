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
      // Chrome can expose a retiring worker and its replacement together.
      // Keep the handle from the actual reload event until it is replaced.
      let activeWorker = browser.worker;
      const current = () => activeWorker;
      let configured = await current().evaluate(async () => ({
        file: await new Promise<boolean>(resolve => chrome.extension.isAllowedFileSchemeAccess(resolve)),
        incognito: await new Promise<boolean>(resolve => chrome.extension.isAllowedIncognitoAccess(resolve)),
      }));
      async function configure(fileAccess: boolean, incognitoAccess: boolean) {
        const previousWorker = current();
        const changed = configured.file !== fileAccess || configured.incognito !== incognitoAccess;
        // Permission changes reload the extension. Never evaluate the retiring
        // execution context while waiting for its replacement to register.
        const next = changed ? browser.context.waitForEvent('serviceworker', {
          predicate: worker => worker !== previousWorker && new URL(worker.url()).host === id, timeout: 15000,
        }) : undefined;
        void next?.catch(() => {});
        await bounded(settings.evaluate(({id,fileAccess,incognitoAccess}) => new Promise<void>((resolve,reject) => {
          const api = chrome as unknown as { developerPrivate: { updateExtensionConfiguration(options: object, callback: () => void): void } };
          api.developerPrivate.updateExtensionConfiguration({extensionId:id,fileAccess,incognitoAccess}, () => {
            if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message)); else resolve();
          });
        }), {id,fileAccess,incognitoAccess}),15000);
        if (next) activeWorker = await next;
        configured = {file:fileAccess,incognito:incognitoAccess};
        // Use a fresh extension document for permission checks. A retiring
        // worker may return undefined as its permission callbacks are torn down.
        await host.goto(new URL('ui/help.html', current().url()).href);
        await eventually(async () => {
          assert.deepEqual(await host.evaluate(async () => ({
            file: await new Promise<boolean>(resolve => chrome.extension.isAllowedFileSchemeAccess(resolve)),
            incognito: await new Promise<boolean>(resolve => chrome.extension.isAllowedIncognitoAccess(resolve)),
          })), {file:fileAccess,incognito:incognitoAccess});
        });
        await host.goto('about:blank');
        await eventually(() => current().evaluate(async items => {for (const item of items) await chrome.contextMenus.update(item.id,{type:item.type??'normal'});},MENU_ITEMS));
      }
      async function closeFixtureWindow(windowId: number) {
        // windows.remove can resolve before onRemoved reaches the worker.
        await bounded(current().evaluate(async id => {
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
        }, windowId), 10000);
        // The popup's inspect request queues behind the worker's discard.
        // Let both finish before a permission change reloads the extension.
        await host.goto(new URL('ui/popup.html', current().url()).href);
        assert.equal(await host.evaluate(async () => chrome.runtime.sendMessage({
          type: 'inspect', windowId: (await chrome.windows.getCurrent()).id,
        })), null);
        await host.goto('about:blank');
      }
      for (const allowed of [false, true]) {
        await configure(true, false);
        const state = await current().evaluate(async fileURL => {
          const win = await chrome.windows.create({url:fileURL});
          const anchor = win!.tabs![0]!.id!;
          const pin = await chrome.tabs.create({windowId:win!.id!,url:fileURL,pinned:true,active:false});
          const duplicate = await chrome.tabs.create({windowId:win!.id!,url:fileURL,active:false});
          return {windowId:win!.id!,anchor,pin:pin.id!,duplicate:duplicate.id!};
        }, fileURL);
        // Finish loading while file URLs are still visible to the worker.
        await waitForLoadedTabs(current(), state.windowId);
        await configure(allowed, false);
        if (!allowed) await assert.rejects(current().evaluate(url => chrome.tabs.create({url}),fileURL), /file access/i);
        await invokeBundle(current(),directory,'duplicates-page',state.anchor);
        assert.deepEqual(await tabIds(current(),state.windowId),[state.pin,state.anchor,state.duplicate]);
        await invokeBundle(current(),directory,'tabs-right',state.anchor);
        assert.deepEqual(await tabIds(current(),state.windowId),[state.pin,state.anchor]);
        await closeFixtureWindow(state.windowId);
      }
      await configure(false, false);
      assert.equal(await current().evaluate(async () => await chrome.windows.create({incognito:true,url:'about:blank'})), null);
      assert.equal(await current().evaluate(async () => (await chrome.tabs.query({})).some(t => t.incognito)),false);
      await configure(false,true);
      const privateWindow = await current().evaluate(async () => (await chrome.windows.getAll()).find(w => w.incognito)!.id!);
      const state = await current().evaluate(async ({ windowId, base }) => {
        const anchor=(await chrome.tabs.query({windowId}))[0]!.id!;
        const pin=await chrome.tabs.create({windowId,pinned:true,url:'about:blank',active:false});
        const right=await chrome.tabs.create({windowId,url:base + '/Private',active:false});
        return {anchor,pin:pin.id!,right:right.id!};
      },{windowId:privateWindow,base:browser.base});
      await waitForLoadedTabs(current(), privateWindow);
      await eventually(async () => assert.equal(await current().evaluate(async id => (await chrome.tabs.get(id)).url, state.right), browser.base + '/Private'));
      const normalBefore = await current().evaluate(async () => (await chrome.tabs.query({})).filter(t => !t.incognito).map(t => t.id));
      await invokeBundle(current(),directory,'tabs-right',state.anchor);
      assert.deepEqual(await tabIds(current(),privateWindow),[state.pin,state.anchor]);
      assert.deepEqual(await current().evaluate(() => chrome.storage.session.get('lastCleanup')), {});
      assert.deepEqual(await current().evaluate(async () => (await chrome.tabs.query({})).filter(t => !t.incognito).map(t => t.id)),normalBefore);
      await configure(false,false);
      assert.equal(await current().evaluate(async () => (await chrome.tabs.query({})).some(t => t.incognito)),false);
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
