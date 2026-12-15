import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fixture, launchExtension, tabIds, eventually } from '../tests/browser/harness.ts';

const evidence: unknown[] = [];
for (const directory of ['dist', 'release/extracted']) {
  for (const command of ['Tabs to the Right', 'Duplicates in This Window']) {
    const browser = await launchExtension(directory, true);
    try {
      const { worker, context, base, errors } = browser;
      const state = await fixture(worker, base);
      const otherBefore = await tabIds(worker, state.otherWindow);
      if (command === 'Duplicates in This Window') {
        await worker.evaluate(async ({ state, base }) => {
          for (const id of [state.pin, state.left, state.clicked, state.right1, state.right2]) {
            await chrome.tabs.update(id, { url: `${base}/DUPLICATE-fixture` });
          }
        }, { state, base });
      }
      await worker.evaluate(async id => { await chrome.tabs.update(id, { active: true }); }, state.clicked);
      console.log(`NATIVE READY: ${directory}: Tab Cleanup → Close ${command}.`);
      console.log(JSON.stringify(state));
      const expected = command === 'Tabs to the Right' ? [state.pin, state.left, state.clicked] : [state.pin, state.clicked];
      await eventually(async () => assert.deepEqual(await tabIds(worker, state.windowId), expected), 600000);
      assert.deepEqual(await tabIds(worker, state.otherWindow), otherBefore);
      assert.deepEqual(errors, []);
      evidence.push({ directory, command, browser: context.browser()?.version(), time: new Date().toISOString(), result: 'pass', retained: expected, otherWindowBefore: otherBefore, state });
      console.log(`NATIVE PASS: ${directory}: ${command}`);
    } finally { await browser.close(); }
  }
}
await mkdir('output/playwright/steps-5-7', { recursive: true });
await writeFile('output/playwright/steps-5-7/native-results.json', JSON.stringify(evidence, null, 2));
console.log('Four native-menu checks passed.');
