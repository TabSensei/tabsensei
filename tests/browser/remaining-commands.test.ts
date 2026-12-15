import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture, invokeBundle, launchExtension, tabIds, eventually } from './harness.ts';

for (const directory of ['dist', 'release/extracted']) {
  test(`${directory}: real groups, audio/mute state and window safety`, { timeout: 60000 }, async () => {
    const b = await launchExtension(directory, false, { audio: true });
    try {
      const state = await fixture(b.worker, b.base);
      const otherBefore = await tabIds(b.worker, state.otherWindow);
      await b.worker.evaluate(async ({ clicked, right1 }) => {
        await chrome.tabs.group({ tabIds: [clicked, right1] });
      }, state);
      await invokeBundle(b.worker, directory, 'same-group', state.clicked);
      await eventually(async () => assert.deepEqual(await tabIds(b.worker, state.windowId), [state.pin, state.left, state.clicked, state.right2]));
      await invokeBundle(b.worker, directory, 'tabs-right', state.clicked);
      await eventually(async () => assert.deepEqual(await tabIds(b.worker, state.windowId), [state.pin, state.left, state.clicked]));
      const sound = b.context.pages().find(page => page.url().endsWith('/LEFT-keep')); assert.ok(sound);
      await sound.evaluate(() => {
        const button = document.createElement('button'); button.textContent = 'Start test audio';
        button.onclick = () => {
          const audio = new AudioContext(); const oscillator = audio.createOscillator();
          oscillator.connect(audio.destination); oscillator.start();
          void audio.resume();
        };
        document.body.append(button);
      });
      // Audio output is disabled at process launch; the audio monitor remains active.
      await sound.getByRole('button', { name: 'Start test audio' }).click();
      await eventually(async () => assert.equal(await b.worker.evaluate(async id => (await chrome.tabs.get(id)).audible, state.left), true));
      await b.worker.evaluate(id => chrome.tabs.update(id, { muted: true }), state.left);
      await invokeBundle(b.worker, directory, 'audible', state.clicked);
      assert.ok((await tabIds(b.worker, state.windowId)).includes(state.left));
      await b.worker.evaluate(id => chrome.tabs.update(id, { muted: false }), state.left);
      await invokeBundle(b.worker, directory, 'audible', state.clicked);
      await eventually(async () => assert.deepEqual(await tabIds(b.worker, state.windowId), [state.pin, state.clicked]));
      // Fresh browser timestamps cannot be older than an hour. Prove a real no-op;
      // aged synthetic times and strict boundaries are tested separately in Node.
      await invokeBundle(b.worker, directory, 'not-viewed-hour', state.clicked);
      assert.deepEqual(await tabIds(b.worker, state.windowId), [state.pin, state.clicked]);
      assert.deepEqual(await tabIds(b.worker, state.otherWindow), otherBefore);
      assert.deepEqual(b.errors, []);
    } finally { await b.close(); }
  });
}
