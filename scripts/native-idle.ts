import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { demoPage } from '../dev/fixtures/demo.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchRaw, poll } from '../tests/browser/raw-browser.ts';
import { MENU_ITEMS } from '../src/background/menus.ts';

const server = createServer((request, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  response.end(demoPage(decodeURIComponent(request.url?.slice(1) || 'Idle test')));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address();
assert.ok(address && typeof address !== 'string');
const base = `http://127.0.0.1:${address.port}`;
let disposable: Awaited<ReturnType<typeof launchRaw>> | undefined;
try {
  const browser = await launchRaw('release/extracted');
  disposable = browser;
  const session = await browser.attach(browser.worker.targetId);
  await poll(async () => await browser.cdp.evaluate<boolean>(session, 'typeof chrome.contextMenus !== "undefined"') ? true : undefined);
  const state = await browser.cdp.evaluate<{ windowId: number; pin: number; left: number; anchor: number; right: number[]; other: number[] }>(session, `(async () => {
    for(const item of ${JSON.stringify(MENU_ITEMS)}) await chrome.contextMenus.update(item.id,{type:item.type||'normal'});
    const first=(await chrome.tabs.query({currentWindow:true}))[0];
    const page=name=>${JSON.stringify(base)}+'/'+encodeURIComponent(name);
    const pin=await chrome.tabs.update(first.id,{pinned:true,url:page('PIN-keep')});
    const left=await chrome.tabs.create({windowId:first.windowId,url:page('LEFT-keep'),active:false});
    const anchor=await chrome.tabs.create({windowId:first.windowId,url:page('IDLE-ANCHOR'),active:true});
    const a=await chrome.tabs.create({windowId:first.windowId,url:page('RIGHT-one'),active:false});
    const b=await chrome.tabs.create({windowId:first.windowId,url:page('RIGHT-two'),active:false});
    const other=await chrome.windows.create({url:page('OTHER-window-keep'),focused:false});
    await chrome.windows.update(first.windowId,{focused:true});
    return {windowId:first.windowId,pin:pin.id,left:left.id,anchor:anchor.id,right:[a.id,b.id],other:other.tabs.map(t=>t.id)};
  })()`);
  await browser.cdp.send('Target.detachFromTarget', { sessionId: session });
  const detachedAt = Date.now();
  console.log(`IDLE WAIT: ${browser.version}. Worker detached; no extension calls or forced stop.`);
  await poll(async () => (await browser.targets()).some(t => t.targetId === browser.worker.targetId) ? undefined : true, 120000);
  const idleAfterMs = Date.now() - detachedAt;
  assert.ok(idleAfterMs >= 20000, 'Worker must have naturally idled, not disappeared during setup');
  console.log(`NATURAL IDLE CONFIRMED after ${idleAfterMs}ms. NATIVE READY: right-click IDLE-ANCHOR → Tab Cleanup → Close Tabs to the Right.`);
  const newWorker = await poll(async () => (await browser.targets()).find(t => t.type === 'service_worker' && t.url === browser.worker.url), 300000);
  const awake = await browser.attach(newWorker.targetId);
  await poll(async () => {
    const tabs = await browser.cdp.evaluate<{id:number;windowId:number}[]>(awake, 'chrome.tabs.query({})');
    if (state.right.some(id => tabs.some(t => t.id === id))) return undefined;
    assert.deepEqual(tabs.filter(t => t.windowId === state.windowId).map(t => t.id), [state.pin,state.left,state.anchor]);
    assert.ok(state.other.every(id => tabs.some(t => t.id === id)));
    return true;
  });
  for (const item of MENU_ITEMS) await browser.cdp.evaluate(awake, `chrome.contextMenus.update(${JSON.stringify(item.id)},{type:${JSON.stringify(item.type ?? 'normal')}})`);
  const result = { version: browser.version, idleAfterMs, originalWorker: browser.worker.targetId, newWorker: newWorker.targetId, state, result: 'natural idle and native wake cleanup passed; all 20 menu IDs restored', at: new Date().toISOString() };
  const output = process.env['TABSENSEI_VALIDATION_OUTPUT'] ?? 'output/validation/steps-8-9';
  await mkdir(output, { recursive: true });
  await writeFile(`${output}/native-idle-${browser.version.split('/')[1]}.json`, JSON.stringify(result,null,2));
  console.log('NATIVE IDLE/WAKE PASS');
} finally {
  await disposable?.close();
  await new Promise<void>(resolve => server.close(() => resolve()));
}
