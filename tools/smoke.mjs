import assert from "node:assert/strict";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, mkdtemp, copyFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const port=Number(process.argv[2]||9262);
const root=new URL("../",import.meta.url);
const temp=await mkdtemp(join(tmpdir(),"geosphere-smoke-")),fixture=join(temp,"atlas.html");await copyFile(new URL("ОТКРЫТЬ_ПРЕЗЕНТАЦИЮ.html",root),fixture);
const server=createServer(async(req,res)=>{
  try {const p=new URL(req.url,"http://localhost").pathname.slice(1)||"index.html";
    const url=new URL(p,root);
    if(!url.href.startsWith(root.href))throw Error();
    const type={js:"application/javascript",json:"application/json",html:"text/html; charset=utf-8",css:"text/css",svg:"image/svg+xml",mp3:"audio/mpeg"}[p.split(".").pop()];
    if(type)res.setHeader("Content-Type",type);
    res.end(await readFile(url));
  }catch{res.statusCode=404;res.end()}
});
await new Promise(r=>server.listen(0,"127.0.0.1",r));
const host="http://127.0.0.1:"+port;
const browserInfo=await(await fetch(host+"/json/version")).json();
const browser=new WebSocket(browserInfo.webSocketDebuggerUrl);await new Promise(r=>browser.onopen=r);
let bid=0;const command=(method,params={})=>new Promise((resolve,reject)=>{const id=++bid;browser.onmessage=ev=>{const data=JSON.parse(ev.data);if(data.id===id)data.error?reject(Error(data.error.message)):resolve(data.result)};browser.send(JSON.stringify({id,method,params}))});
const {browserContextId}=await command("Target.createBrowserContext",{disposeOnDetach:true});const {targetId}=await command("Target.createTarget",{url:"about:blank",browserContextId});
const targets=await(await fetch(host+"/json/list")).json();
const page=targets.find(t=>t.id===targetId);const ws=new WebSocket(page.webSocketDebuggerUrl);
await new Promise(r=>ws.addEventListener("open",r,{once:true}));
const pending=new Map(),errors=[];let id=0;
ws.onmessage=e=>{const m=JSON.parse(e.data);if(m.method==="Runtime.exceptionThrown")errors.push(m.params.exceptionDetails.exception?.description||m.params.exceptionDetails.text);
const cb=pending.get(m.id);if(cb){pending.delete(m.id);m.error?cb[1](Error(m.error.message)):cb[0](m.result)}};
const send=(method,params={})=>new Promise((y,n)=>{pending.set(++id,[y,n]);ws.send(JSON.stringify({id,method,params}))});
const run=async (expression,userGesture=false)=>{const r=await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true,userGesture});
if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description||r.exceptionDetails.text);return r.result.value};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
async function waitFor(s){for(let i=0;i<160;i++){if(await run(s))return;await pause(100)}throw Error(s+": "+await run("document.querySelector('.loading')?.innerText"))}
const click=async title=>{const ok=await run("(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.getClientRects().length&&(b.textContent.trim()==="+JSON.stringify(title)+"||b.querySelector('b')?.textContent==="+JSON.stringify(title)+"));if(!b)return false;b.click();return true})()");assert.ok(ok,title)};
const navigate=async url=>{await send("Page.navigate",{url});await waitFor("!!window.__presentation");await run("window.a=window.__presentation;window.p=a.platform;true")};
try{
await send("Runtime.enable");await send("Page.enable");
for(const url of [pathToFileURL(fixture).href,"http://127.0.0.1:"+server.address().port+"/index.html"]){
await navigate(url);
for(const [width,height] of [[1366,768],[1920,1080],[390,844]]){
await send("Emulation.setDeviceMetricsOverride",{width,height,deviceScaleFactor:1,mobile:false});
await pause(300);
assert.equal(await run("[...document.querySelectorAll('.intro-actions button')].filter(b=>{const r=b.getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&r.left>=0&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))}).length"),6,width+"x"+height);
}
await send("Emulation.setDeviceMetricsOverride",{width:1366,height:768,deviceScaleFactor:1,mobile:false});
await waitFor("!!a.audioController.audio");assert.ok(await run("a.audioController.audio.paused"));await run("a.audioController.toggle()",true);assert.equal(await run("a.audioController.audio.paused"),false);await run("a.audioController.toggle()",true);
await run("a.toggleFullscreen()",true);await waitFor("!!document.fullscreenElement");await run("document.exitFullscreen()",true);
for(const title of ["Атлас","Свободный режим","История","Настройки","Редактор","Презентации"]){
await click(title);assert.equal(await run("p.panel.querySelector('h2').textContent"),title);
await click("← Главное меню");
}
await click("Презентации");await click("Открыть лекцию");for(let i=1;i<18;i++){await send("Input.dispatchKeyEvent",{type:"keyDown",key:" ",code:"Space"});assert.equal(await run("a.index"),i)}
await click("← Каталог");await click("Открыть лекцию");assert.equal(await run("a.index"),17);
await click("← Каталог");await click("← Главное меню");await click("Редактор");
await run("window.prompt=()=>'Smoke';window.confirm=()=>true;window.alert=text=>{window.lastAlert=text}");
await click("Создать слой");await click("Точка");
await send("Input.dispatchMouseEvent",{type:"mousePressed",x:885,y:380,button:"left",clickCount:1});
await send("Input.dispatchMouseEvent",{type:"mouseReleased",x:885,y:380,button:"left",clickCount:1});
assert.equal(await run("p.project.features.at(-1)?.properties.name"),"Smoke");
await click("Отмена");assert.equal(await run("p.project.features.length"),0);await click("Повтор");
await click("Свойства слоя");await run("window.testForm=document.querySelector('dialog[open] form');testForm.elements.category.value='Test';testForm.requestSubmit();true");await waitFor("!document.querySelector('dialog[open]')");assert.equal(await run("p.layer().category"),"Test");
await click("Настроить поле");await run("testForm=document.querySelector('dialog[open] form');testForm.elements.key.value='altitude';testForm.elements.label.value='Высота';testForm.elements.kind.value='Число';testForm.requestSubmit();true");await waitFor("!document.querySelector('dialog[open]')");
await click("Smoke");await click("Редактировать поля");await run("testForm=document.querySelector('dialog[open] form');testForm.elements.altitude.value=125;testForm.requestSubmit();true");await waitFor("!document.querySelector('dialog[open]')");assert.equal(await run("p.project.features[0].properties.altitude"),125);
await click("Создать задание");await run("testForm=document.querySelector('dialog[open] form');testForm.elements.question.value='Test?';testForm.elements.answer.value='ok';testForm.requestSubmit();true");await waitFor("!document.querySelector('dialog[open]')");
await run("p.importFeatures('name,lon,lat\\nCSV,10,20','fixture.csv',p.layer());p.importFeatures(JSON.stringify({type:'Feature',geometry:{type:'Point',coordinates:[1,2]},properties:{name:'Period',start:1900,end:1910}}),'fixture.json',p.layer())");
assert.equal(await run("p.project.features.length"),3);
assert.ok(await run("(()=>{try{p.importFeatures('name,lon,lat\\nError,181,0','error.csv',p.layer());return false}catch{return p.project.features.length===3}})()"));
assert.ok(await run("(()=>{const db=structuredClone(p.db);p.validate(db);db.projects[0].features.push(db.projects[0].features[0]);try{p.validate(db);return false}catch{return true}})()"));
await run("p.change(()=>p.project.dem={bounds:[-180,-90,180,90],heights:[[0,0],[0,0]]})");
await click("← Главное меню");await click("История");
assert.equal(await run("p.visible(1905).length"),1);assert.equal(await run("p.visible(1911).length"),0);
await click("← Главное меню");await click("Свободный режим");
await send("Input.dispatchMouseEvent",{type:"mouseWheel",x:900,y:400,deltaX:0,deltaY:-320});await waitFor("a.currentCamera.width<1900");
await run("a.openDossier('RUS',p.home)");await send("Input.dispatchKeyEvent",{type:"keyDown",key:"Escape"});assert.equal(await run("a.dossierOpen"),false);
if(process.argv.includes("--idle")&&url.startsWith("file")){
const started=Date.now();await run("a.idleController.reset()");await pause(59000);assert.ok(!(await run("p.asleep")));await pause(1700);assert.ok(await run("p.asleep"));console.log("Idle 60 s confirmed",Date.now()-started);
}else await run("p.sleep()");assert.equal(await run("p.asleep"),true);await send("Input.dispatchKeyEvent",{type:"keyDown",key:"a"});assert.equal(await run("p.asleep"),false);assert.equal(await run("p.mode"),"free");
await click("3D-глобус");await waitFor("document.querySelector('.globe-dialog canvas')?.width>300||!!window.lastAlert");
assert.equal(await run("document.querySelector('.globe-dialog canvas')?.width>300"),true,await run("window.lastAlert"));
await click("К карте");
await run("p.tool=\'distance\';p.draft=[[0,0],[1,0]];p.finishDraw()");assert.match(await run("window.lastAlert"),/111.19 км/);
await click("← Главное меню");await click("Презентации");await click("Создать презентацию");await click("Добавить сцену");await click("Просмотр");assert.equal(await run("a.data.slides.length"),2);
assert.equal(await run("p.group.childElementCount"),3);
assert.ok(await run("(()=>{const deck=JSON.parse(JSON.stringify(p.db.decks[0]));p.checkDeck(deck);return deck.slides[0].mapProject.features.length===3})()"));
console.log(url.split(":")[0],await run("JSON.stringify({firstPaintMs:performance.getEntriesByType('paint').map(p=>Math.round(p.startTime)),slides:p.base.slides.length,features:p.project.features.length})"));
if(url.startsWith("http")){
await waitFor("!!navigator.serviceWorker.controller");
await send("Network.enable");await send("Network.emulateNetworkConditions",{offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});await send("Page.reload");await pause(500);await waitFor("!!window.__presentation");
assert.equal(await run("window.__presentation.platform.project.features.length"),3);
await send("Network.emulateNetworkConditions",{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
console.log("Offline reload passed");
}
await run("localStorage.removeItem('geosphere.workspace')");
}
assert.deepEqual(errors,[]);console.log("Smoke checks passed");
}finally{ws.close();await command("Target.disposeBrowserContext",{browserContextId});browser.close();server.closeAllConnections();server.close();await rm(fixture);await rm(temp,{recursive:true})}
