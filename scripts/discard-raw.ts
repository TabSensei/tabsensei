import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { launchRaw } from '../tests/browser/raw-browser.ts';

const browser = await launchRaw('release/extracted', { headless: true });
try {
  const session = await browser.attach(browser.worker.targetId);
  assert.equal(await browser.cdp.evaluate<string>(session, 'chrome.runtime.getManifest().name'), 'TabSensei');
  const before = await browser.cdp.evaluate<{ anchor: number; discarded: number }>(session, `(async () => {
    const anchor = await chrome.tabs.create({url:'data:text/html,anchor', active:true});
    const target = await chrome.tabs.create({url:'data:text/html,discard', active:false});
    const discarded = await chrome.tabs.discard(target.id);
    return {anchor:anchor.id, original:target.id, discarded:discarded.id};
  })()`);
  const state = await browser.cdp.evaluate<boolean>(session, `(async () => (await chrome.tabs.get(${before.discarded})).discarded)()`);
  assert.equal(state, true);
  const source = await readFile('release/extracted/background.js', 'utf8');
  await browser.cdp.evaluate(session, `(async () => {
    let click;
    const api = {...chrome, contextMenus:{...chrome.contextMenus,onClicked:{addListener(fn){click=fn}}},
      runtime:{...chrome.runtime,onMessage:{addListener(){}},onInstalled:{addListener(){}},onStartup:{addListener(){}}},action:{onClicked:{addListener(){}}}};
    (function(chrome){${source}})(api);
    await click({menuItemId:'discarded'},await chrome.tabs.get(${before.anchor}));
  })()`);
  assert.equal(await browser.cdp.evaluate<boolean>(session, `(async () => (await chrome.tabs.query({})).some(t=>t.id===${before.discarded}))()`), false);
  await mkdir('output/validation/steps-8-9', { recursive: true });
  await writeFile(`output/validation/steps-8-9/discard-raw-${browser.version.split('/')[1]}.json`, JSON.stringify({ version: browser.version, workerURL: browser.worker.url, before, discardedObserved: state, cleanup: 'pass', at: new Date().toISOString() }, null, 2));
  console.log(`RAW DISCARD PASS: ${browser.version}`);
} catch (error) { console.error(browser.logs()); throw error; }
finally { await browser.close(); }
