import { readFile, writeFile, mkdir, rm } from 'node:fs/promises';
import { launchRaw, poll } from '../tests/browser/raw-browser.ts';
const b=await launchRaw('release/extracted');
const control='output/validation/steps-8-9/review-control.json';
await mkdir('output/validation/steps-8-9',{recursive:true});await rm(control,{force:true});
try {
 const session=await b.attach(b.worker.targetId);
 await b.cdp.evaluate(session,`chrome.tabs.create({url:chrome.runtime.getURL('ui/help.html')})`);
 console.log(`REVIEW READY: ${b.version}. Inspect toolbar, help and themes; control file: ${control}`);
 for(;;){
  const action=await poll(async()=>{try{return JSON.parse(await readFile(control,'utf8')) as {action:string}}catch{return undefined}},600000);
  await rm(control);
  if(action.action==='done')break;
  if(action.action==='repair'){
   const source=await readFile('release/extracted/background.js','utf8');
   await b.cdp.evaluate(session,`(async()=>{
    await chrome.contextMenus.remove('separator-matching');
    const api={...chrome,runtime:{...chrome.runtime,onMessage:{addListener(){}},onInstalled:{addListener(){}},onStartup:{addListener(){}}},contextMenus:{...chrome.contextMenus,onClicked:{addListener(){}}},action:{onClicked:{addListener(){}}}};
    (function(chrome){${source}})(api);
   })()`);
   await poll(async()=>{try{await b.cdp.evaluate(session,`chrome.contextMenus.update('separator-matching',{type:'separator'})`);return true}catch{return undefined}});
   console.log('REPAIRED MENU READY: inspect that missing separator returned after Duplicates in This Window.');
  }
 }
 await writeFile('output/validation/steps-8-9/interface-review.json',JSON.stringify({version:b.version,at:new Date().toISOString(),status:'review complete; see capture ledger and report'},null,2));
}finally{await b.close()}
