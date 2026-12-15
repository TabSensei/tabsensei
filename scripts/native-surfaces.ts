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
    await b.cdp.evaluate(settingsSession,`new Promise(r=>chrome.developerPrivate.updateExtensionConfiguration({extensionId:${JSON.stringify(id)},fileAccess:${fileAccess},incognitoAccess:${incognitoAccess}},r))`);
    const changed=previous.file!==fileAccess||previous.incognito!==incognitoAccess;
    const target=await poll(async()=>(await b.targets()).find(t=>t.url===b.worker.url&&(!changed||t.targetId!==workerTarget)));worker=await b.attach(target.targetId);workerTarget=target.targetId;
    previous={file:fileAccess,incognito:incognitoAccess};
    await poll(async()=>{try{await b.cdp.evaluate(worker,`(async()=>{for(const item of ${JSON.stringify(MENU_ITEMS)})await chrome.contextMenus.update(item.id,{type:item.type||'normal'})})()`);return true}catch{return undefined}});
  }
  for(const access of [false,true]){
    await configure(true,false);
    const state=await b.cdp.evaluate<{windowId:number;anchor:number;pin:number;right:number}>(worker,`(async()=>{
      const url=${JSON.stringify(pathToFileURL(join(folder,'fixture.html')).href)};const w=await chrome.windows.create({url});
      const pin=await chrome.tabs.create({windowId:w.id,pinned:true,url,active:false});const right=await chrome.tabs.create({windowId:w.id,url,active:false});
      return {windowId:w.id,anchor:w.tabs[0].id,pin:pin.id,right:right.id};})()`);
    await configure(access,false);
    await b.cdp.evaluate(worker,`chrome.windows.update(${state.windowId},{focused:true})`);
    console.log(`SURFACE READY: file-${access?'on':'off'}. Inspect the native menu, run Close Tabs to the Right if present, then write {"hasMenu":boolean} to the decision file.`);
    const observed=await poll(async()=>{try{return JSON.parse(await readFile(decision,'utf8')) as {hasMenu:boolean}}catch{return undefined}},300000);await rm(decision);
    const tabs=await b.cdp.evaluate<number[]>(worker,`(async()=>(await chrome.tabs.query({windowId:${state.windowId}})).map(t=>t.id))()`);
    assert.deepEqual(tabs,observed.hasMenu?[state.pin,state.anchor]:[state.pin,state.anchor,state.right]);
    results.push({surface:`file-${access?'on':'off'}`,...observed,tabs});
    await b.cdp.evaluate(worker,`chrome.windows.remove(${state.windowId})`);
  }
  await configure(false,false);
  await b.cdp.evaluate(worker,`chrome.windows.create({incognito:true,url:${JSON.stringify(url)}})`);
  console.log('SURFACE READY: incognito-off. Inspect absence of Tab Cleanup, then write {"hasMenu":false} to the decision file.');
  const off=await poll(async()=>{try{return JSON.parse(await readFile(decision,'utf8')) as {hasMenu:boolean}}catch{return undefined}},300000);await rm(decision);assert.equal(off.hasMenu,false);
  results.push({surface:'incognito-off',...off});
  await configure(false,true);
  const state=await b.cdp.evaluate<{windowId:number;anchor:number;pin:number;right:number}>(worker,`(async()=>{const w=(await chrome.windows.getAll({populate:true})).find(w=>w.incognito);const pin=await chrome.tabs.create({windowId:w.id,pinned:true,url:${JSON.stringify(url)},active:false});const right=await chrome.tabs.create({windowId:w.id,url:${JSON.stringify(url)},active:false});await chrome.windows.update(w.id,{focused:true});return {windowId:w.id,anchor:w.tabs[0].id,pin:pin.id,right:right.id};})()`);
  console.log('SURFACE READY: incognito-on. Run native Close Tabs to the Right, then write {"hasMenu":true} to the decision file.');
  const on=await poll(async()=>{try{return JSON.parse(await readFile(decision,'utf8')) as {hasMenu:boolean}}catch{return undefined}},300000);await rm(decision);assert.equal(on.hasMenu,true);
  assert.deepEqual(await b.cdp.evaluate(worker,`(async()=>(await chrome.tabs.query({windowId:${state.windowId}})).map(t=>t.id))()`),[state.pin,state.anchor]);
  results.push({surface:'incognito-on',...on,retained:[state.pin,state.anchor]});
  await writeFile(`${output}/native-surfaces.json`,JSON.stringify({version:b.version,results,at:new Date().toISOString()},null,2));
  console.log('NATIVE SURFACES PASS');
}finally{await b.close();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(folder,{recursive:true,force:true});}
