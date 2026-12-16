import assert from 'node:assert/strict';
import { test } from 'node:test';
import { review } from '../../src/core/review.ts';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { launchRaw, poll } from './raw-browser.ts';
import type { ExecutionResult } from '../../src/background/execute-command.ts';

test('an unanswered native prompt protects the draft across retries and worker restarts', { timeout: 50000 }, async () => {
  const browser = await launchRaw('release/extracted', { headless: true });
  try {
    const { cdp, attach, targets } = browser;
    const worker = await attach(browser.worker.targetId);
    // The target can be visible to CDP before extension APIs are installed.
    await poll(async () => await cdp.evaluate(worker, '!!globalThis.chrome?.tabs?.create') ? true : undefined);
    const popup = new URL('ui/popup.html', browser.worker.url).href;
    const draft = 'data:text/html,Unsaved';
    const tabId = (url: string) => poll(async () => (await targets()).find(t => t.url === url)?.targetId);
    await cdp.evaluate(worker, `chrome.tabs.create({url:${JSON.stringify(popup)}})`);
    const host = await attach(await tabId(popup));
    await poll(async () => await cdp.evaluate(host, 'document.readyState === "complete" && !!globalThis.chrome?.tabs') ? true : undefined);
    await cdp.evaluate(worker, `chrome.tabs.create({url:${JSON.stringify(draft)}})`);
    const page = await attach(await tabId(draft));
    await cdp.send('Page.bringToFront', {}, page);
    await poll(async () => await cdp.evaluate(page, 'document.readyState === "complete" && document.hasFocus()') ? true : undefined);
    // No Page.enable or dialog handler. Chrome must keep its own prompt open.
    await cdp.evaluate(page, 'window.onbeforeunload = e => { e.preventDefault(); e.returnValue = true; }; true');
    for (const type of ['keyDown', 'keyUp'])
      await cdp.send('Input.dispatchKeyEvent', { type, key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65 }, page);
    assert.equal(await cdp.evaluate(page, 'navigator.userActivation.hasBeenActive'), true);
    await cdp.send('Target.detachFromTarget', { sessionId: page });
    const retry = async () => {
      await cdp.evaluate(host, 'chrome.tabs.getCurrent().then(t => chrome.tabs.update(t.id, {active:true}))');
      const plan = await poll(async () => {
        const tabs = await cdp.evaluate<chrome.tabs.Tab[]>(host, 'chrome.tabs.query({currentWindow:true})');
        const snapshot = validateSnapshot(tabs);
        if (!snapshot?.tabs.some(t => t.url === popup && t.active)) return;
        const plan = review(snapshot, 'tabs-right');
        return plan.selected.length === 1 ? plan : undefined;
      });
      const result = await cdp.evaluate<ExecutionResult>(host, `chrome.runtime.sendMessage(${JSON.stringify(plan)})`);
      assert.equal(result.status, 'unresolved');
      assert.equal(result.removed, 0);
      assert.equal(result.stillOpen, 1);
      assert.ok((await targets()).some(t => t.url === draft));
    };
    await retry();
    // Pass both the original timeout and the late recovery interval.
    await new Promise(resolve => setTimeout(resolve, 5500));
    await retry();
    await cdp.send('Target.detachFromTarget', { sessionId: worker });
    await cdp.send('ServiceWorker.enable', {}, host);
    await cdp.send('ServiceWorker.stopAllWorkers', {}, host);
    await poll(async () => !(await targets()).some(t => t.targetId === browser.worker.targetId) ? true : undefined);
    await retry();
  } finally { await browser.close(); }
});
