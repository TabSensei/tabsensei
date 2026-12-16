import { releasePath } from './package.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createInterface } from 'node:readline';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { demoPage } from '../dev/fixtures/demo.ts';
import { launchRaw } from '../tests/browser/raw-browser.ts';

const output = 'output/validation/parity';
await mkdir(output, { recursive: true });
await mkdir('output/playwright/parity', { recursive: true });
const server = createServer((_, response) => {
  response.writeHead(200, { 'Content-Type': 'text/html' }); response.end(demoPage('PARITY-ANCHOR'));
});
await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
const address = server.address(); assert.ok(address && typeof address !== 'string');
let browser: Awaited<ReturnType<typeof launchRaw>> | undefined;
const lines = createInterface({ input: process.stdin });
process.once('SIGINT', () => lines.close()); process.once('SIGTERM', () => lines.close());
try {
  browser = await launchRaw('release/extracted');
  const b = browser;
  const session = await b.attach(b.worker.targetId);
  const state = await b.cdp.evaluate<{ anchor: number; pin: number; right: number; window: number }>(session, `(async()=>{
    const url='http://127.0.0.1:${address.port}/fixture';
    const w=await chrome.windows.create({url,focused:true,width:1280,height:1000,left:60,top:60});
    const pin=await chrome.tabs.create({windowId:w.id,url,pinned:true,active:false});
    const right=await chrome.tabs.create({windowId:w.id,url,active:false});
    await chrome.windows.create({url,focused:false}); await chrome.windows.update(w.id,{focused:true});
    return {anchor:w.tabs[0].id,pin:pin.id,right:right.id,window:w.id};
  })()`);
  const ids = () => b.cdp.evaluate<number[]>(session, '(async()=>(await chrome.tabs.query({})).map(t=>t.id).sort((a,b)=>a-b))()');
  let before = await ids();
  const results: unknown[] = [];
  console.log('PARITY READY. Pin/click the actual toolbar action. Type popup to verify, then follow Help → Privacy and type privacy. No email is sent.');
  console.log('Other commands: http-cleanup (verify native Close Tabs to the Right), internal (prepare), internal-absent (record native observation), quit.');
  for await (const raw of lines) {
    const command = raw.trim();
    if (command === 'quit') break;
    if (command === 'popup' || command === 'privacy') {
      const path = command === 'popup' ? 'popup' : 'popup-privacy';
      const target = (await b.targets()).find(t => t.url === new URL(`ui/${path}.html`, b.worker.url).href);
      assert.ok(target, 'Open the actual action popup first');
      const popup = await b.attach(target.targetId);
      const details = await b.cdp.evaluate<{width:number;height:number;overflow:boolean;font:number;text:string;links:string[]}>(popup,
        '({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,font:parseFloat(getComputedStyle(document.body).fontSize),text:document.body.innerText,links:[...document.links].map(a=>a.getAttribute("href"))})');
      assert.ok(details.width >= 440 && details.width <= 800 && details.height <= 600, JSON.stringify(details));
      assert.equal(details.overflow, false); assert.ok(details.font >= 16);
      assert.match(details.text, command === 'popup' ? /Which tabs should close/ : /retained indefinitely/);
      assert.deepEqual(await ids(), before, 'Toolbar and privacy navigation must not create a tab');
      if (command === 'popup') assert.deepEqual(details.links, ['popup-help.html']);
      const capture = await b.cdp.send<{data:string}>('Page.captureScreenshot', {format:'png'}, popup);
      await writeFile(`output/playwright/parity/native-${path}-content.png`, Buffer.from(capture.data,'base64'));
      results.push({command,targetType:target.type,...details,tabsUnchanged:true});
    } else if (command === 'http-cleanup') {
      const after = await ids();
      assert.deepEqual(after, before.filter(id => id !== state.right));
      results.push({command,removed:state.right,retained:after,pin:state.pin}); before = after;
    } else if (command === 'internal') {
      await b.cdp.evaluate(session, `chrome.tabs.update(${state.anchor},{url:'chrome://settings',active:true})`);
      console.log('Inspect the page context menu on chrome://settings, then type internal-absent only if Tab Cleanup is absent.');
      continue;
    } else if (command === 'internal-absent') {
      assert.equal(await b.cdp.evaluate(session, `(async()=>(await chrome.tabs.get(${state.anchor})).url)()`), 'chrome://settings/');
      assert.deepEqual(await ids(), before);
      results.push({command,method:'Native CUA inspection; observer confirmed Tab Cleanup absent'});
    } else { console.log('Unknown verification command'); continue; }
    const zip = await readFile(await releasePath());
    await writeFile(`${output}/native-parity.json`, JSON.stringify({at:new Date().toISOString(),browser:b.version,zipSha256:createHash('sha256').update(zip).digest('hex'),results},null,2));
    console.log(`PARITY PASS: ${command}`);
  }
} finally {
  lines.close(); await browser?.close(); await new Promise<void>(resolve=>server.close(()=>resolve()));
}
