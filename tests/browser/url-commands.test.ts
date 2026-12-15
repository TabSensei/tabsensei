import assert from 'node:assert/strict';
import { test } from 'node:test';
import { launchExtension, invokeBundle, tabIds, eventually } from './harness.ts';

for (const directory of ['dist', 'release/extracted']) {
  test(`${directory}: URL commands retain real-browser duplicate survivors and isolate windows`, { timeout: 60000 }, async () => {
    const browser = await launchExtension(directory);
    try {
      await browser.context.route(/^https?:/, route => route.fulfill({ contentType: 'text/html', body: '<title>Synthetic URL fixture</title>Local routed fixture' }));
      // The first and third tabs are copies. The second opens a different document.
      const routes = ['https://www.example.com/app/#/doc/1', 'http://example.com/app#/doc/2',
        'https://example.com/app#/doc/1', 'https://example.com/App#/doc/1', 'https://example.com/app'];
      for (const scenario of [
        { command: 'duplicates-page', urls: routes, active: 0, keep: [0, 1, 2, 4, 5] },
        { command: 'duplicates-page', urls: routes, active: 2, keep: [0, 1, 2, 3, 4, 5] },
        { command: 'all-duplicates', urls: routes, active: 2, keep: [0, 1, 2, 3, 4, 5] },
        { command: 'all-duplicates', urls: ['https://example.com/a', 'http://example.com/a', 'https://example.com/a', 'https://example.com/b'], active: 3, keep: [0, 1, 4] },
        { command: 'same-host', urls: ['https://www.example.com/a', 'http://example.com/b', 'https://example.com:8443/a', 'https://sub.example.com/a'], active: 0, keep: [0, 1, 3, 4] },
        { command: 'same-domain', urls: ['https://alice.github.io/a', 'https://sub.alice.github.io/b', 'https://bob.github.io/a', 'https://www.github.io/a'], active: 0, keep: [0, 1, 3, 4] },
        { command: 'same-domain', urls: ['http://alpha.team.localhost/a', 'http://beta.team.localhost/b', 'http://alpha.team.localhost:8080/c#note'], active: 0, keep: [0, 1, 2] },
      ]) {
        const state = await browser.worker.evaluate(async () => {
          const win = await chrome.windows.create({ url: 'about:blank' });
          const first = win?.tabs?.[0];
          if (win?.id === undefined || first?.id === undefined) throw new Error('fixture window missing');
          return { windowId: win.id, placeholder: first.id, ids: [] as number[] };
        });
        // Navigate Playwright-owned pages so routing intercepts their very first request.
        // Tabs created by the extension can navigate before Playwright attaches.
        for (const [index, url] of [scenario.urls[0]!, ...scenario.urls].entries()) {
          const page = await browser.context.newPage();
          await page.goto(url);
          const title = `URL-fixture-${index}`;
          await page.evaluate(title => { document.title = title; }, title);
          let id = -1;
          await eventually(async () => {
            id = await browser.worker.evaluate(async title => (await chrome.tabs.query({ title }))[0]?.id ?? -1, title);
            assert.notEqual(id, -1);
          });
          await browser.worker.evaluate(async ({ id, windowId, index }) => {
            await chrome.tabs.move(id, { windowId, index: -1 });
            if (index === 0) await chrome.tabs.update(id, { pinned: true });
          }, { id, windowId: state.windowId, index });
          state.ids.push(id);
        }
        await browser.worker.evaluate(async ({ state, active }) => {
          await chrome.tabs.remove(state.placeholder);
          await chrome.tabs.update(state.ids[active + 1]!, { active: true });
        }, { state, active: scenario.active });
        try {
          await eventually(async () => assert.equal(await browser.worker.evaluate(async windowId => (await chrome.tabs.query({ windowId })).every(tab => tab.status === 'complete'), state.windowId), true));
          const outside = await browser.worker.evaluate(async windowId => (await chrome.tabs.query({})).filter(tab => tab.windowId !== windowId).map(tab => tab.id), state.windowId);
          await invokeBundle(browser.worker, directory, scenario.command, state.ids[1]);
          await eventually(async () => assert.deepEqual(await tabIds(browser.worker, state.windowId), scenario.keep.map(index => state.ids[index])));
          assert.deepEqual(await browser.worker.evaluate(async windowId => (await chrome.tabs.query({})).filter(tab => tab.windowId !== windowId).map(tab => tab.id), state.windowId), outside);
        } finally { await browser.worker.evaluate(windowId => chrome.windows.remove(windowId), state.windowId); }
      }
      assert.deepEqual(browser.errors, []);
    } finally { await browser.close(); }
  });
}
