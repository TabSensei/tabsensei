import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdir, writeFile } from 'node:fs/promises';
import { demoPage } from '../dev/fixtures/demo.ts';
import { launchRaw } from '../tests/browser/raw-browser.ts';

const height = Number(process.env['TABSENSEI_DEMO_HEIGHT'] ?? 800);
assert.ok(Number.isInteger(height) && height >= 600 && height <= 1400, 'Demo height must be 600–1400 pixels');
const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(demoPage(request.url?.includes('same') ? 'Research notes' : 'Reading list'));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address(); assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
let browser: Awaited<ReturnType<typeof launchRaw>> | undefined;
const lines = createInterface({ input: process.stdin });
process.once('SIGINT', () => lines.close());
process.once('SIGTERM', () => lines.close());
try {
  browser = await launchRaw('release/extracted');
  const session = await browser.attach(browser.worker.targetId);
  const state = await browser.cdp.evaluate<{ windowId: number; pinned: number; left: number; clicked: number; right: number; different: number; otherWindow: number }>(session, `(async () => {
    const base = ${JSON.stringify(base)};
    const win = await chrome.windows.create({ url: base+'/pinned', focused: true, left: 60, top: 60, width: 1280, height: ${height} });
    const pinned = win.tabs[0].id; await chrome.tabs.update(pinned, {pinned:true});
    const left = (await chrome.tabs.create({windowId:win.id,url:base+'/same/',active:false})).id;
    const clicked = (await chrome.tabs.create({windowId:win.id,url:base+'/same',active:true})).id;
    const right = (await chrome.tabs.create({windowId:win.id,url:base+'/same#note',active:false})).id;
    const different = (await chrome.tabs.create({windowId:win.id,url:base+'/other',active:false})).id;
    const other = await chrome.windows.create({url:base+'/same',focused:false});
    await chrome.windows.update(win.id,{focused:true});
    return {windowId:win.id,pinned,left,clicked,right,different,otherWindow:other.id};
  })()`);
  const before = await browser.cdp.evaluate<{ id: number; windowId: number }[]>(session, 'chrome.tabs.query({})');
  console.log(`DEMO READY: ${browser.version}, ${base}/same`);
  console.log('Use the real page context menu. Type "verify-right" or "verify-duplicates" after that native command; type "quit" to close this disposable browser.');
  console.log(JSON.stringify(state));
  for await (const line of lines) {
    if (line.trim() === 'quit') break;
    const command = line.trim();
    if (command !== 'verify-right' && command !== 'verify-duplicates') { console.log('Expected verify-right, verify-duplicates or quit.'); continue; }
    const after: { id: number; windowId: number }[] = await browser.cdp.evaluate<{ id: number; windowId: number }[]>(session, 'chrome.tabs.query({})');
    const removed = command === 'verify-right' ? [state.right, state.different] : [state.left];
    assert.deepEqual(after.map(tab => tab.id).sort((a,b) => a-b), before.filter(tab => !removed.includes(tab.id)).map(tab => tab.id).sort((a,b) => a-b));
    await mkdir('output/validation/step-10', {recursive:true});
    await writeFile(`output/validation/step-10/demo-${command}.json`, JSON.stringify({ version:browser.version, at:new Date().toISOString(), state, removed, after, result:'native action retained expected IDs and isolated other window' }, null, 2));
    console.log(`DEMO PASS: ${command}. Type quit to close.`);
  }
} finally {
  lines.close(); await browser?.close(); await new Promise<void>(resolve => server.close(() => resolve()));
}
