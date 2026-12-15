// Separate reproduction: Chromium currently crashes during fixture tabs.discard on
// this macOS host, before TabSensei's cleanup runs. Never report this as a pass.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, invokeBundle, launchExtension, tabIds, eventually } from './harness.ts';

test('real discarded-tab cleanup (known browser crash on this macOS host)', { timeout: 30000 }, async () => {
  const b = await launchExtension('release/extracted', true);
  try {
    const state = await fixture(b.worker, b.base);
    await b.worker.evaluate(id => chrome.tabs.update(id, { active: true }), state.right2);
    await eventually(async () => assert.equal(await b.worker.evaluate(async id => (await chrome.tabs.get(id)).status, state.right2), 'complete'));
    await b.worker.evaluate(id => chrome.tabs.update(id, { active: true }), state.clicked);
    await b.worker.evaluate(id => chrome.tabs.discard(id), state.right2);
    assert.equal(await b.worker.evaluate(async id => (await chrome.tabs.get(id)).discarded, state.right2), true);
    await invokeBundle(b.worker, 'release/extracted', 'discarded', state.clicked);
    await eventually(async () => assert.deepEqual(await tabIds(b.worker, state.windowId), [state.pin, state.left, state.clicked, state.right1]));
  } finally { await b.close(); }
});
