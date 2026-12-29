import { demoPage } from '../dev/fixtures/demo.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile, readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launchRaw, poll } from '../tests/browser/raw-browser.ts';
import { MENU_ITEMS } from '../src/background/menus.ts';
const folder=await mkdtemp(join(tmpdir(),'tabsensei-surfaces-'));
const html=demoPage('SURFACE-ANCHOR');
await writeFile(join(folder,'fixture.html'),html);
const server=createServer((_,res)=>{res.writeHead(200,{'Content-Type':'text/html'});res.end(html)});
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address();assert.ok(address&&typeof address!=='string');
const url=`http://127.0.0.1:${address.port}/fixture`;
const b=await launchRaw('release/extracted');
const output=process.env['TABSENSEI_VALIDATION_OUTPUT']??'output/validation/steps-8-9';await mkdir(output,{recursive:true});
const decision=join(folder,'decision.json');console.log(`SURFACE DECISION FILE: ${decision}`);
const results:unknown[]=[];
try {
  const settings=(await b.cdp.send<{targetId:string}>('Target.createTarget',{url:'chrome://extensions'})).targetId;
  const settingsSession=await b.attach(settings);
  await poll(async()=>await b.cdp.evaluate<boolean>(settingsSession,'typeof chrome.developerPrivate !== "undefined"')?true:undefined);
  await b.cdp.evaluate(settingsSession,'new Promise(r=>chrome.developerPrivate.updateProfileConfiguration({inDeveloperMode:true},r))');
  let worker=await b.attach(b.worker.targetId);
  const id=new URL(b.worker.url).host;
  let previous = await b.cdp.evaluate<{file:boolean;incognito:boolean}>(worker,'(async()=>({file:await new Promise(r=>chrome.extension.isAllowedFileSchemeAccess(r)),incognito:await new Promise(r=>chrome.extension.isAllowedIncognitoAccess(r))}))()');
  let workerTarget=b.worker.targetId;
  async function configure(fileAccess:boolean,incognitoAccess:boolean){
    await b.cdp.call(settingsSession, { extensionId: id, fileAccess, incognitoAccess }, options =>
      new Promise<void>((resolve, reject) => {
        const api = chrome as unknown as { developerPrivate: { updateExtensionConfiguration(options: object, callback: () => void): void } };
        api.developerPrivate.updateExtensionConfiguration(options, () => {
          const error = chrome.runtime?.lastError;
          if (error) reject(new Error(error.message));
          else resolve();
        });
      }));
    const changed=previous.file!==fileAccess||previous.incognito!==incognitoAccess;
    const target=await poll(async()=>(await b.targets()).find(t=>t.url===b.worker.url&&(!changed||t.targetId!==workerTarget)));worker=await b.attach(target.targetId);workerTarget=target.targetId;
    previous={file:fileAccess,incognito:incognitoAccess};
    await poll(async () => {
      try {
        await b.cdp.call(worker, MENU_ITEMS, async items => {
          for (const item of items) await chrome.contextMenus.update(item.id, { type: item.type ?? 'normal' });
        });
        return true;
      } catch { return undefined; }
    });
  }
  function seedTabs(url: string, incognito: boolean) {
    return b.cdp.call(worker, { url, incognito }, async ({ url, incognito }) => {
      const w = incognito
        ? (await chrome.windows.getAll({ populate: true })).find(win => win.incognito)
        : await chrome.windows.create({ url });
      const windowId = w?.id;
      const anchor = w?.tabs?.[0]?.id;
      if (windowId === undefined || anchor === undefined) throw new Error('Missing fixture window or tab');
      const { id: pin } = await chrome.tabs.create({ windowId, pinned: true, url, active: false });
      if (pin === undefined) throw new Error('Missing pinned fixture tab ID');
      const { id: right } = await chrome.tabs.create({ windowId, url, active: false });
      if (right === undefined) throw new Error('Missing right fixture tab ID');
      if (incognito) await chrome.windows.update(windowId, { focused: true });
      return { windowId, anchor, pin, right };
    });
  }
  function tabIds(id: number) {
    return b.cdp.call(worker, id, async windowId => (await chrome.tabs.query({ windowId })).map(tab => tab.id));
  }
  for(const access of [false,true]){
    await configure(true,false);
    const state = await seedTabs(pathToFileURL(join(folder, 'fixture.html')).href, false);
    await configure(access,false);
    await b.cdp.call(worker, state.windowId, windowId => chrome.windows.update(windowId, { focused: true }));
    console.log(`SURFACE READY: file-${access?'on':'off'}. Inspect the native menu, run Close Tabs to the Right if present, then write {"hasMenu":boolean} to the decision file.`);
    const observed=await poll(async()=>{try{return JSON.parse(await readFile(decision,'utf8')) as {hasMenu:boolean}}catch{return undefined}},300000);await rm(decision);
    const tabs = await tabIds(state.windowId);
    assert.deepEqual(tabs,observed.hasMenu?[state.pin,state.anchor]:[state.pin,state.anchor,state.right]);
    results.push({surface:`file-${access?'on':'off'}`,...observed,tabs});
    await b.cdp.call(worker, state.windowId, windowId => chrome.windows.remove(windowId));
  }
  await configure(false,false);
  await b.cdp.call(worker, url, url => chrome.windows.create({ incognito: true, url }));
  console.log('SURFACE READY: incognito-off. Inspect absence of Tab Cleanup, then write {"hasMenu":false} to the decision file.');
  const off=await poll(async()=>{try{return JSON.parse(await readFile(decision,'utf8')) as {hasMenu:boolean}}catch{return undefined}},300000);await rm(decision);assert.equal(off.hasMenu,false);
  results.push({surface:'incognito-off',...off});
  await configure(false,true);
  const state = await seedTabs(url, true);
  console.log('SURFACE READY: incognito-on. Run native Close Tabs to the Right, then write {"hasMenu":true} to the decision file.');
  const on=await poll(async()=>{try{return JSON.parse(await readFile(decision,'utf8')) as {hasMenu:boolean}}catch{return undefined}},300000);await rm(decision);assert.equal(on.hasMenu,true);
  assert.deepEqual(await tabIds(state.windowId), [state.pin, state.anchor]);
  results.push({surface:'incognito-on',...on,retained:[state.pin,state.anchor]});
  await writeFile(`${output}/native-surfaces.json`,JSON.stringify({version:b.version,results,at:new Date().toISOString()},null,2));
  console.log('NATIVE SURFACES PASS');
}finally{await b.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(folder,{recursive:true,force:true});}
