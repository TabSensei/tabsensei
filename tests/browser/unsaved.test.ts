import assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateSnapshot } from '../../src/browser/tab-snapshot.ts';
import { review, type Confirmation } from '../../src/core/review.ts';
import { bounded, eventually, launchExtension } from './harness.ts';

for (const answer of ['stay', 'leave', 'unanswered', 'late leave', 'stay and navigate', 'unanswered retry']) {
  const scenario = answer === 'unanswered retry'
    ? 'an unanswered prompt protects the draft across retries and worker restarts'
    : answer + ' releases the worker for another cleanup';
  test('unsaved page prompt: ' + scenario, { timeout: 45000 }, async () => {
    const browser = await launchExtension('release/extracted');
    try {
      const { context, base, worker } = browser;
      const anchor = context.pages()[0]!;
      await anchor.goto(new URL('ui/popup.html', worker.url()).href);
      const draft = await context.newPage();
      await draft.goto(base + '/Draft');
      await draft.evaluate(() => {
        const edit = document.createElement('button');
        edit.textContent = 'Edit';
        edit.onclick = () => {
          window.onbeforeunload = event => { event.preventDefault(); event.returnValue = true; };
        };
        document.body.prepend(edit);
      });
      await draft.getByRole('button', { name: 'Edit' }).click();
      const plan = async () => {
        await anchor.bringToFront();
        const tabs = await worker.evaluate(() => chrome.tabs.query({ currentWindow: true }));
        return review(validateSnapshot(tabs)!, 'tabs-right');
      };
      const send = (request: Confirmation) => bounded(anchor.evaluate(
        request => chrome.runtime.sendMessage(request), request), 10000);
      const initial = await plan();
      assert.equal(initial.selected.length, 1);
      const dialog = draft.waitForEvent('dialog', { timeout: 4000 });
      const waiting = send(initial);
      const prompt = await dialog;
      assert.equal(prompt.type(), 'beforeunload');
      if (answer === 'leave') await prompt.accept();
      else if (answer.startsWith('stay')) await prompt.dismiss();
      const result = await waiting;
      if (answer !== 'leave') {
        if (answer === 'unanswered') await prompt.dismiss();
        assert.equal(result.status, 'unresolved');
        assert.equal(result.stillOpen, 1);
        assert.equal(result.removed, 0);
      } else {
        assert.equal(result.status, 'completed');
        assert.equal(result.removed, 1);
        await eventually(async () => assert.ok(draft.isClosed()));
      }
      if (answer === 'unanswered retry') {
        // Keep Chrome's prompt open past both the removal timeout and the
        // late recovery interval. A second tabs.remove would discard edits.
        try {
          await new Promise(resolve => setTimeout(resolve, 5500));
          const request = await plan();
          assert.deepEqual(request.selected, initial.selected);
          const retry = async () => {
            const result = await send(request);
            assert.equal(result.status, 'unresolved');
            assert.equal(result.removed, 0);
            assert.equal(result.stillOpen, 1);
            assert.ok(!draft.isClosed());
          };
          await retry();
          const session = await context.newCDPSession(anchor);
          await session.send('ServiceWorker.enable');
          await worker.evaluate(() => Reflect.set(globalThis, 'promptMarker', true));
          await session.send('ServiceWorker.stopAllWorkers');
          await session.send('ServiceWorker.startWorker', { scopeURL: new URL('/', worker.url()).href });
          await eventually(async () => assert.equal(await worker.evaluate(() => Reflect.get(globalThis, 'promptMarker')), undefined));
          await session.detach();
          await retry();
        } finally {
          if (!draft.isClosed()) await prompt.dismiss();
        }
        return;
      }
      if (answer === 'late leave') {
        await prompt.accept();
        await eventually(async () => {
          assert.ok(draft.isClosed());
          assert.ok((await worker.evaluate(() => chrome.storage.session.get('lastCleanup')))['lastCleanup']);
        });
        return;
      }
      const saved = await worker.evaluate(() => chrome.storage.session.get('lastCleanup'));
      assert.equal(!!saved['lastCleanup'], answer === 'leave');
      if (answer === 'stay and navigate') {
        await draft.evaluate(() => { window.onbeforeunload = null; });
        await draft.goto(base + '/Different');
        await draft.close();
        // Observe Chrome settling the old request on manual closure. Drain
        // the recovery queue before checking that no stale page was stored.
        const windowId = initial.windowId;
        assert.equal(await anchor.evaluate(windowId => chrome.runtime.sendMessage({ type: 'inspect', windowId }), windowId), null);
        assert.deepEqual(await worker.evaluate(() => chrome.storage.session.get('lastCleanup')), {});
        return;
      }
      const id = await worker.evaluate(async () => (await chrome.tabs.create({ active: false, url: 'about:blank' })).id!);
      // tabs.create can return with an empty URL. A navigation between preview
      // and confirmation would correctly invalidate the window revision.
      await eventually(async () => {
        const tab = await worker.evaluate(id => chrome.tabs.get(id), id);
        assert.equal(tab.url, 'about:blank');
        assert.equal(tab.status, 'complete');
      });
      const next = await plan();
      assert.ok(next.selected.includes(id));
      if (answer === 'stay') {
        await draft.evaluate(() => { window.onbeforeunload = null; });
        const retried = await send(next);
        assert.equal(retried.removed, 1);
        assert.equal(retried.pending, 1);
        assert.ok(!draft.isClosed());
        assert.ok(!(await worker.evaluate(() => chrome.tabs.query({}))).some(t => t.id === id));
        // Stay and an unanswered prompt look identical. Never force another removal.
        await new Promise(resolve => setTimeout(resolve, 5100));
        assert.ok(!draft.isClosed());
        assert.equal((await send(await plan())).removed, 0);
        assert.ok(!draft.isClosed());
        await draft.close();
        return;
      }
      const followUp = await send({ ...next, selected: [id] });
      assert.equal(followUp.status, 'completed');
      assert.equal(followUp.removed, 1);
      assert.equal(draft.isClosed(), answer === 'leave');
      if (!draft.isClosed()) await draft.evaluate(() => { window.onbeforeunload = null; });
    } finally { await browser.close(); }
  });
}
