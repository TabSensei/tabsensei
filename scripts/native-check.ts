import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { fixture, launchExtension, tabIds, eventually } from '../tests/browser/harness.ts';

const evidence: unknown[] = [];
for (const directory of ['dist', 'release/extracted']) {
  const browser = await launchExtension(directory, true);
  try {
    const { worker, context, base, errors } = browser;
    const state = await fixture(worker, base);
    const otherBefore = await tabIds(worker, state.otherWindow);
    const page = context.pages().find(page => page.url().endsWith('/CLICKED-keep'));
    assert.ok(page);
    await page.bringToFront();
    console.log(`NATIVE READY: ${directory}. Right-click inside CLICKED-keep and choose Tab Cleanup → Close Tabs to the Right. Do not use Chrome's built-in tab-strip command.`);
    console.log(JSON.stringify(state));
    await eventually(async () => assert.deepEqual(await tabIds(worker, state.windowId), [state.pin, state.left, state.clicked]), 600000);
    assert.deepEqual(await tabIds(worker, state.otherWindow), otherBefore);
    assert.deepEqual(errors, []);
    evidence.push({ directory, browser: context.browser()?.version(), time: new Date().toISOString(), result: 'native removal observed; clicked, left, pin and other window retained', state });
    console.log(`NATIVE PASS: ${directory}`);
  } finally { await browser.close(); }
}
await mkdir('output', { recursive: true });
await writeFile('output/native-results.json', JSON.stringify(evidence, null, 2));
console.log('Both native-menu checks passed. Evidence: output/native-results.json');
