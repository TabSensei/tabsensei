import { demoPage } from '../dev/fixtures/demo.ts';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { launchRaw, poll } from '../tests/browser/raw-browser.ts';
import { COMMANDS, TIME_MENU_TITLE } from '../src/core/commands.ts';

const server=createServer((req,res)=>{
  res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});
  res.end(demoPage(req.url?.slice(1) ?? ''));
});
await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
const address=server.address();assert.ok(address&&typeof address!=='string');
const base=`http://127.0.0.1:${address.port}`;
const b=await launchRaw('release/extracted');
const evidence: unknown[]=[];
try {
  const session=await b.attach(b.worker.targetId);
  await b.cdp.send('Runtime.enable',{},session);
  await poll(async()=>await b.cdp.evaluate<boolean>(session,'typeof chrome.contextMenus !== "undefined"')?true:undefined);
  for(const command of COMMANDS){
    const state=await b.cdp.evaluate<{windowId:number;otherWindow:number;pin:number;left:number;anchor:number;r1:number;r2:number}>(session,`(async()=>{
      const base=${JSON.stringify(base)},command=${JSON.stringify(command.id)};
      const duplicate=command==='duplicates-page'||command==='all-duplicates';
      const url=name=>base+'/'+(duplicate?'DUPLICATE':name);
      const win=await chrome.windows.create({url:url('ANCHOR')});
      const anchor=win.tabs[0];
      const pin=await chrome.tabs.create({windowId:win.id,pinned:true,url:url('PIN'),active:false});
      const left=await chrome.tabs.create({windowId:win.id,index:1,url:url('LEFT'),active:false});
      const r1=await chrome.tabs.create({windowId:win.id,url:url('RIGHT-one'),active:false});
      const r2=await chrome.tabs.create({windowId:win.id,url:command==='duplicates-page'?base+'/DIFFERENT':url('RIGHT-two'),active:false});
      const other=await chrome.windows.create({url:url('OTHER-window'),focused:false});
      if(command==='same-group')await chrome.tabs.group({tabIds:[left.id,anchor.id,r1.id]});
      if(command==='ungrouped')await chrome.tabs.group({tabIds:[anchor.id,r1.id]});
      await chrome.tabs.update(anchor.id,{active:true});await chrome.windows.update(win.id,{focused:true});
      return {windowId:win.id,otherWindow:other.id,pin:pin.id,left:left.id,anchor:anchor.id,r1:r1.id,r2:r2.id};
    })()`);
    await poll(async()=>await b.cdp.evaluate<boolean>(session,`(async()=> (await chrome.tabs.query({windowId:${state.windowId}})).every(t=>t.status==='complete'))()`)?true:undefined);
    if(command.id==='discarded'){
      state.r2=await b.cdp.evaluate<number>(session,`(async()=> (await chrome.tabs.discard(${state.r2})).id)()`);
      assert.equal(await b.cdp.evaluate<boolean>(session,`(async()=> (await chrome.tabs.get(${state.r2})).discarded)()`),true);
    }
    if(command.id==='audible'){
      for(const [name,id] of [['RIGHT-one',state.r1],['RIGHT-two',state.r2]] as const){
        const target=(await b.targets()).find(t=>t.url===`${base}/${name}`)!;
        const page=await b.attach(target.targetId);
        await b.cdp.send('Runtime.evaluate',{expression:'globalThis.audio=new AudioContext();globalThis.tone=audio.createOscillator();tone.connect(audio.destination);tone.start();audio.resume()',userGesture:true,awaitPromise:true},page);
        await b.cdp.send('Target.detachFromTarget',{sessionId:page});
        await poll(async()=>await b.cdp.evaluate<boolean>(session,`(async()=> (await chrome.tabs.get(${id})).audible)()`)?true:undefined);
      }
      await b.cdp.evaluate(session,`chrome.tabs.update(${state.r2},{muted:true})`);
    }
    const before=await b.cdp.evaluate<{id:number;windowId:number;index:number}[]>(session,'chrome.tabs.query({})');
    const closed: number[]=({
      'tabs-left':[state.left],'tabs-right':[state.r1,state.r2],'other-tabs':[state.left,state.r1,state.r2],
      'same-host':[state.left,state.r1,state.r2],'same-domain':[state.left,state.r1,state.r2],
      'duplicates-page':[state.left,state.r1],'all-duplicates':[state.left,state.r1,state.r2],
      'same-group':[state.left,state.r1],'ungrouped':[state.left,state.r2],
      'not-viewed-hour':[],'not-viewed-day':[],'not-viewed-week':[],'discarded':[state.r2],'audible':[state.r1],
    } satisfies Record<typeof command.id,number[]>)[command.id];
    const offset=b.cdp.events.length;
    console.log(`NATIVE READY: ${command.id} — Tab Cleanup → ${'parent' in command ? TIME_MENU_TITLE + ' → ' + command.label : command.immediate}`);
    await poll(async()=>b.cdp.events.slice(offset).some(e=>e.method==='Runtime.consoleAPICalled'&&JSON.stringify(e.params).includes('TabSensei: cleanup'))?true:undefined,300000);
    const after=await b.cdp.evaluate<{id:number;windowId:number;index:number}[]>(session,'chrome.tabs.query({})');
    assert.deepEqual(after.map(t=>t.id).sort((a,b)=>a-b),before.filter(t=>!closed.includes(t.id)).map(t=>t.id).sort((a,b)=>a-b));
    evidence.push({command:command.id,version:b.version,removed:closed,retained:after.filter(t=>t.windowId===state.windowId).map(t=>t.id),at:new Date().toISOString()});
    console.log(`NATIVE PASS: ${command.id}`);
    await b.cdp.evaluate(session,`Promise.all([chrome.windows.remove(${state.windowId}),chrome.windows.remove(${state.otherWindow})])`);
  }
  await mkdir('output/validation/steps-8-9',{recursive:true});
  await writeFile(`output/validation/steps-8-9/native-commands-${b.version.split('/')[1]}.json`,JSON.stringify(evidence,null,2));
  console.log('All 14 native commands passed; inactivity cases verified fresh-tab no-ops only.');
} finally {await b.close();await new Promise<void>(resolve=>server.close(()=>resolve()));}
