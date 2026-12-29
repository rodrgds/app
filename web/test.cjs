// Run from the repository root with Playwright and its Chromium installed.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");
const {spawn} = require("node:child_process");
const {setTimeout: delay} = require("node:timers/promises");

const dir = fs.mkdtempSync(path.join(os.tmpdir(),"rgo-web-"));
const vault = path.join(dir,"vault"), file = path.join(vault,"notes/Test.md");
const port = 20000 + Math.floor(Math.random()*20000), origin = "http://127.0.0.1:"+port;
const assets = process.env.RGO_TEST_STATIC || "build/web/static";
const headers = {Origin:origin, "X-Rgo":"1"};
const post = (name, body="", h=headers)=>fetch(origin+"/api/"+name,{method:"POST",body,headers:h,signal:AbortSignal.timeout(6000)});
const change = (op, path, text="", version="", to="")=>post("file",JSON.stringify({op,path,text,version,to}));
const contents = ()=>fs.readFileSync(file,"utf8");

async function until(check) {
  for (let i=0;i<100;i++) { if (await check()) return; await delay(50); }
  throw Error("Timed out waiting for "+check);
}

async function api() {
  assert.equal((await post("bundle","",{...headers,Origin:"https://other.invalid"})).status,403);
  assert.equal((await post("bundle","",{Origin:origin})).status,403);
  const hostStatus = await new Promise((resolve,reject)=>{
    http.get(origin,{headers:{Host:"other.invalid"}},r=>{ r.resume(); resolve(r.statusCode); }).on("error",reject);
  });
  assert.equal(hostStatus,403);
  assert.equal((await fetch(origin+"/notes/Test.md")).ok,false);
  assert.equal((await fetch(origin+"/api/bundle")).ok,false);
  const response=await post("bundle");
  assert.equal(response.status,200);
  assert.equal(response.headers.get("access-control-allow-origin"),null);
  assert.equal(response.headers.get("cache-control"),"no-store");
  const asset=await fetch(origin+"/app.wasm",{headers:{"Accept-Encoding":"gzip"}});
  const tag=asset.headers.get("etag");
  assert.ok(tag);
  assert.equal(asset.headers.get("cache-control"),"no-cache");
  assert.equal(asset.headers.get("content-encoding"),"gzip");
  assert.equal(asset.headers.get("vary"),"Accept-Encoding");
  assert.equal(asset.headers.get("content-type"),"application/wasm");
  assert.ok(asset.headers.get("X-Rgo-Build"));
  if (fs.existsSync(path.join(assets,"app.wasm.br"))) {
    const brotli=await fetch(origin+"/app.wasm",{headers:{"Accept-Encoding":"gzip, br"}});
    assert.equal(brotli.headers.get("content-encoding"),"br");
    assert.notEqual(brotli.headers.get("etag"),tag);
    await brotli.arrayBuffer();
  }
  await asset.arrayBuffer();
  const cached=await fetch(origin+"/app.wasm",{headers:{"If-None-Match":tag,"Accept-Encoding":"gzip"}});
  assert.equal(cached.status,304);
  assert.equal((await cached.arrayBuffer()).byteLength,0);
  const raw=await fetch(origin+"/app.wasm",{headers:{"If-None-Match":tag,"Accept-Encoding":"gzip;q=0, br;q=0"}});
  assert.equal(raw.status,200);
  assert.equal(raw.headers.get("content-encoding"),null);
  assert.notEqual(raw.headers.get("etag"),tag);
  await raw.arrayBuffer();
  assert.equal(response.headers.get("content-encoding"),"gzip");
  const rows=await response.json();
  const repeat=await post("bundle");
  assert.equal(repeat.headers.get("X-Cursor"),response.headers.get("X-Cursor"));
  assert.deepEqual(await repeat.json(),rows);
  const identity=await post("bundle","",{...headers,"Accept-Encoding":"gzip;q=0"});
  assert.equal(identity.headers.get("content-encoding"),null);
  assert.deepEqual(await identity.json(),rows);
  assert.ok(rows.every(r=>!r.path.startsWith(".") && !r.path.includes("/.") && !r.path.includes("escape")));
  assert.ok(rows.some(r=>r.path==="notes/Test.md" && r.text===contents()));
  for (const name of ["../out.md","/out.md","a/../../out.md",".git/a.md","notes/.obsidian/a.md",".trash/a.md","escape/out.md"]) {
    assert.equal((await change("create",name,"No")).ok,false,name);
  }
  assert.equal(fs.existsSync(path.join(dir,"out.md")),false);
  assert.equal((await post("file","[]")).ok,false);
  const first=await change("create","notes/Other.md","First");
  assert.equal(first.status,200);
  const version=await first.text();
  assert.equal(first.headers.get("X-Prev-Cursor"),response.headers.get("X-Cursor"));
  const created=first.headers.get("X-Cursor");
  assert.ok(created && created!==response.headers.get("X-Cursor"));
  const subset=paths=>post("files",JSON.stringify(paths));
  const one=await subset(["notes/Other.md"]);
  assert.equal(one.headers.get("X-Cursor"),created);
  assert.deepEqual((await one.json()).map(r=>[r.path,r.text,r.version]),[["notes/Other.md","First",version]]);
  for (const bad of [["../out.md"],[".obsidian/private.md"],["notes/Test.md","/out.md"],Array(65).fill("a.md")]) {
    assert.equal((await subset(bad)).ok,false);
  }
  assert.equal((await change("create","notes/Other.md","No")).status,409);
  const write=await change("write","notes/Other.md","Second",version);
  assert.equal(write.status,200);
  const next=await write.text();
  assert.equal(write.headers.get("X-Prev-Cursor"),created);
  const updated=await post("bundle");
  assert.equal(updated.headers.get("X-Cursor"),write.headers.get("X-Cursor"));
  assert.ok((await updated.json()).some(r=>r.path==="notes/Other.md" && r.text==="Second"));
  for (const op of ["write","trash","rename"]) {
    const target=op==="rename"?"notes/New.md":"";
    assert.equal((await change(op,"notes/Other.md","No",version,target)).status,409);
  }
  const renamed=await change("rename","notes/Other.md","",next,"notes/New.md");
  assert.equal(renamed.status,200);
  assert.equal(renamed.headers.get("X-Prev-Cursor"),write.headers.get("X-Cursor"));
  const delta=await (await post("changes",write.headers.get("X-Cursor"))).text();
  assert.ok(delta.includes(renamed.headers.get("X-Cursor")));
  assert.deepEqual(JSON.parse(delta.match(/^data: *(.*)$/m)[1]).sort(),["notes/New.md","notes/Other.md"]);
  assert.equal(fs.readFileSync(path.join(vault,"notes/New.md"),"utf8"),"Second");
  const trashed=await change("trash","notes/New.md","",next);
  assert.equal(trashed.status,204);
  assert.equal(trashed.headers.get("X-Prev-Cursor"),renamed.headers.get("X-Cursor"));
  assert.deepEqual(await (await subset(["notes/New.md"])).json(),[]);
  assert.equal(fs.existsSync(path.join(vault,"notes/New.md")),false);
  assert.ok(fs.readdirSync(path.join(vault,".trash")).length);
  console.log("Host, Origin, header, hidden files, traversal, symlinks, versions, create, rename and trash passed");
}

async function recovery(br) {
  const ctx=await br.newContext({serviceWorkers:"block"});
  const page=await ctx.newPage();
  let bundles=0, scripts=0, pictures=0, active=0, max=0;
  // Fail the fetch used by compileStreaming independently of HTML preload.
  await page.addInitScript(()=>{
    const real=fetch;
    window.wasmAttempts=0;
    window.fetch=(url,options)=>{
      if (url==="/app.wasm" && ++window.wasmAttempts===1) return Promise.reject(new TypeError("Unavailable"));
      return real(url,options);
    };
  });
  await page.route("**/app.js",r=>++scripts===1?r.abort():r.continue());
  await page.route("**/api/bundle",r=>++bundles===1?r.abort():r.continue());
  await page.route("**/api/file",async r=>{
    // The page asks for the pictures of its own note as well.
    if (!/notes\/\d+\.png/.test(decodeURIComponent(r.request().postData() || ""))) return r.continue();
    if (++pictures===1) return r.abort();
    max=Math.max(max,++active);
    await delay(80);
    active--;
    await r.fulfill({contentType:"image/png",body:"picture"});
  });
  await page.goto(origin+"/#notes%2FTest.md");
  await page.waitForSelector("body[data-ready]",{timeout:8000});
  assert.equal(scripts,2);
  assert.equal(await page.evaluate(()=>window.wasmAttempts),2);
  assert.equal(bundles,2);
  const result=await page.evaluate(async()=>{
    const {picture}=await import("/files.js");
    return Promise.all(Array.from({length:14},(_,i)=>picture("notes/"+i+".png").then(b=>b.text())));
  });
  assert.equal(pictures,15);
  assert.equal(max,6);
  assert.ok(result.every(v=>v==="picture"));
  await ctx.close();
  console.log("Script, Wasm, bundle and picture retries passed with six concurrent picture reads");
}

async function mixedBuild(br) {
  const ctx=await br.newContext();
  const page=await ctx.newPage();
  await page.route("**/app.js",r=>r.fulfill({contentType:"text/javascript",body:""}));
  await ctx.route("**/app.css",r=>r.request().serviceWorker()
    ? r.fulfill({contentType:"text/css",headers:{"X-Rgo-Build":"other"},body:"body{}"})
    : r.continue());
  await page.goto(origin);
  const state=await page.evaluate(async()=>{
    const reg=await navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"});
    const worker=reg.installing;
    const finished=()=>["activated","redundant"].includes(worker.state);
    if (!finished()) await new Promise(resolve=>worker.addEventListener("statechange",()=>{
      if (finished()) resolve();
    }));
    return worker.state;
  });
  assert.equal(state,"redundant");
  await ctx.close();
  console.log("The service worker refused a mixed build");
}

async function browser(br) {
  const ctx=await br.newContext({viewport:{width:1100,height:800}});
  const page=await ctx.newPage();
  const errors=[];
  page.on("pageerror",err=>errors.push(err.message));
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype, fill=proto.fillText, clear=proto.clearRect;
    window.runs=[];
    proto.fillText=function(text,x,y,...args){ window.runs.push({text,x,y}); return fill.call(this,text,x,y,...args); };
    proto.clearRect=function(...args){ if(this.canvas.isConnected) window.runs=[]; return clear.apply(this,args); };
  });
  const rendered = value=>page.waitForFunction(value=>window.runs.some(run=>run.text.includes(value)),value,{timeout:5000});
  await page.goto(origin+"/?file=notes%2FTest.md");
  await rendered("Example");
  // Picture.png is deliberately text. Its failed decode leaves a named box.
  await rendered("Picture.png");
  await page.mouse.click(332,145);
  await page.keyboard.type("Browser");
  await until(()=>contents().includes("Browser"));
  await until(()=>page.evaluate(()=>localStorage.getItem("rgo-outbox-v1")==="[]"));
  fs.writeFileSync(file,"External edit\n");
  await rendered("External");
  console.log("Browser edit saved and external edit rendered");
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null,null,{timeout:7000});
  // An old client with one evicted asset must not accept a replacement
  // from a newer build, even if the network returns HTTP 200.
  await ctx.route("**/icon.png",r=>r.request().serviceWorker()
    ? r.fulfill({contentType:"image/png",headers:{"X-Rgo-Build":"other"},body:"other"})
    : r.continue());
  const mixed=await page.evaluate(async()=>{
    const name=(await caches.keys()).find(k=>k.startsWith("rgo-shell-"));
    const cache=await caches.open(name);
    if (!await cache.delete("/icon.png")) throw Error("Icon missing from installed shell");
    return fetch("/icon.png").then(r=>r.ok,()=>false);
  });
  assert.equal(mixed,false);
  await ctx.unroute("**/icon.png");
  assert.ok(await page.evaluate(()=>fetch("/icon.png").then(r=>r.ok)));
  const photo=()=>page.evaluate(async()=> {
    const {picture}=await import("/files.js");
    return (await picture("notes/Picture.png")).text();
  });
  assert.equal(await photo(),"First picture");
  await ctx.setOffline(true);
  await page.mouse.click(332,145);
  await page.keyboard.type("Offline");
  await rendered("Offline");
  assert.equal(contents(),"External edit\n");
  await page.reload();
  await rendered("Offline");
  assert.equal(await photo(),"First picture");
  fs.writeFileSync(path.join(vault,"notes/Picture.png"),"Next picture");
  await ctx.setOffline(false);
  await until(async()=>await photo()==="Next picture");
  console.log("Viewed pictures survived offline reload and changed stamps expired");
  await until(()=>contents().includes("Offline"));
  await until(()=>page.evaluate(()=>localStorage.getItem("rgo-outbox-v1")==="[]"));
  console.log("Offline reload and reconnect passed");
  await ctx.setOffline(true);
  await page.mouse.click(332,145);
  await page.keyboard.type("Local");
  fs.writeFileSync(file,"Other writer\n");
  await ctx.setOffline(false);
  await rendered("Keep mine");
  assert.equal(contents(),"Other writer\n");
  await page.keyboard.type("Extra");
  await until(()=>page.evaluate(()=>localStorage.getItem("rgo-outbox-v1").includes("Extra")));
  const pos=await page.evaluate(()=>window.runs.find(r=>r.text==="Keep mine"));
  await page.mouse.click(pos.x+10,pos.y-4);
  await until(()=>contents().includes("Local") && contents().includes("Extra"));
  assert.deepEqual(errors,[]);
  console.log("Stale save raised the app conflict bar and Keep mine saved the local edit");
  await page.mouse.click(332,145);
  await page.evaluate(async()=>{
    const file=new File([await (await fetch("/icon-192.png")).blob()],"photo.png",{type:"image/png"});
    const transfer=new DataTransfer();
    transfer.items.add(file);
    window.dispatchEvent(new ClipboardEvent("paste",{clipboardData:transfer}));
  });
  await until(()=>contents().includes("![[photo.png]]"));
  assert.deepEqual(fs.readFileSync(path.join(vault,"attachments/photo.png")),fs.readFileSync(path.join(assets,"icon-192.png")));
  console.log("Clipboard picture and link saved");
  await page.evaluate(async()=>{
    const canvas=new OffscreenCanvas(3000,1500), c=canvas.getContext("2d"), noise=c.createImageData(3000,1500);
    for (let i=0;i<noise.data.length;i+=65536) crypto.getRandomValues(noise.data.subarray(i,i+65536));
    for (let i=3;i<noise.data.length;i+=4) noise.data[i]=255;
    c.putImageData(noise,0,0);
    const file=new File([await canvas.convertToBlob({type:"image/jpeg",quality:1})],"camera.jpg",{type:"image/jpeg"});
    if (file.size<3*1024*1024) throw new Error("The test photo is too small");
    const transfer=new DataTransfer();
    transfer.items.add(file);
    window.dispatchEvent(new ClipboardEvent("paste",{clipboardData:transfer}));
  });
  await until(()=>contents().includes("![[camera.jpg]]"));
  const camera=fs.readFileSync(path.join(vault,"attachments/camera.jpg"));
  assert.ok(camera.length<=2*1024*1024 && camera.readUInt16BE(0)===0xffd8);
  console.log("A camera photo was shrunk and saved");
  await until(()=>page.evaluate(()=>localStorage.getItem("rgo-outbox-v1")==="[]"));
  const other=await ctx.newPage();
  await other.goto(origin+"/#notes%2FTest.md");
  await other.waitForSelector("body[data-ready]");
  await ctx.setOffline(true);
  for (const [tab,value] of [[page,"Alpha"],[other,"Beta"]]) {
    await tab.mouse.click(332,145);
    await tab.keyboard.type(value);
  }
  // The host batches keystrokes briefly before handing a write to the journal.
  const readJournals=()=>page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith("rgo-outbox-v1")).map(k=>localStorage.getItem(k)));
  await until(async()=>{
    const journals=await readJournals();
    return journals.some(q=>q.includes("Alpha")) && journals.some(q=>q.includes("Beta"));
  });
  assert.equal((await readJournals()).length,2);
  console.log("Two offline tabs retained separate edits");
  await ctx.close();
}

async function phone(br) {
  const name=path.join(vault,"notes/Phone.md");
  fs.writeFileSync(name,"Mobile text\n");
  const ctx=await br.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const page=await ctx.newPage();
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype, fill=proto.fillText;
    proto.fillText=function(text,x,y,...args){
      if (text.includes("Mobile text")) window.bodyLine=[x,y];
      return fill.call(this,text,x,y,...args);
    };
  });
  await page.goto(origin+"/#notes%2FPhone.md");
  const line=await page.waitForFunction(()=>window.bodyLine,null,{timeout:5000});
  const [x,y]=await line.jsonValue();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.touchscreen.tap(x+30,y-4);
  assert.equal(await page.evaluate(()=>document.activeElement.tagName),"TEXTAREA");
  await page.keyboard.insertText("Olá");
  await until(()=>fs.readFileSync(name,"utf8").includes("Olá"));
  await ctx.close();
  console.log("Phone tap focused the keyboard and saved Unicode input");
}

// A page starts where the finger is, glides on like an Android list, and a tap only stops it.
async function flick(br) {
  const {fling,speed}=await import("./static/fling.js");
  const rest=v=>{ let t=0; const f=fling(0,v); while (f(t)[2]) t++; return [Math.round(f(t)[1]),t]; };
  assert.deepEqual([rest(800),rest(3000)],[[132,472],[1309,1247]]);
  assert.equal(fling(0,40),null);
  assert.deepEqual(speed([[0,0,0],[10,0,-10],[20,0,-20]],25),[0,-1000]);
  assert.deepEqual(speed([[0,0,0],[10,0,-10]],80),[0,0]);
  fs.writeFileSync(path.join(vault,"notes/Long.md"),Array.from({length:400},(_,i)=>"Row "+i+" end").join("\n"));
  const ctx=await br.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2});
  const page=await ctx.newPage();
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype, fill=proto.fillText;
    proto.fillText=function(text,x,y,...args){
      const row=/^Row (\d+) end/.exec(text);
      if (row) (window.rows??={})[row[1]]=y;
      return fill.call(this,text,x,y,...args);
    };
  });
  await page.goto(origin+"/#notes%2FLong.md");
  await page.waitForFunction(()=>window.rows?.[12],null,{timeout:5000});
  const cdp=await ctx.newCDPSession(page);
  const finger=(type,y)=>cdp.send("Input.dispatchTouchEvent",{type,touchPoints:type==="touchEnd"?[]:[{x:200,y,id:1}]});
  const row=()=>page.evaluate(()=>window.rows[12]);
  const start=await row();
  // Android tells about a finger once it is some way off already.
  await finger("touchStart",700); await finger("touchMove",680); await delay(50);
  assert.ok(Math.abs(await row()-start)<1,"the page jumped to where the finger went down");
  for (let y=670;y>=600;y-=10) { await finger("touchMove",y); await delay(8); }
  await delay(30);
  assert.ok(Math.abs(await row()-start+80)<1,"the page doesn't follow the finger");
  for (let y=570;y>=300;y-=30) { await finger("touchMove",y); await delay(6); }
  await finger("touchEnd");
  await delay(60);
  await finger("touchStart",400); await finger("touchEnd");
  await delay(50);
  const seen=()=>page.evaluate(()=>JSON.stringify(window.rows));
  const stopped=await seen();
  await delay(150);
  assert.equal(await seen(),stopped,"the page still glides under a finger");
  assert.notEqual(await page.evaluate(()=>document.activeElement.tagName),"TEXTAREA");
  await ctx.close();
  console.log("A flick glides like Android and a tap only stops it");
}

// A mouse on a wide screen: the wheel is the browser's own scroll, the middle button closes a tab, a
// field shows where typing goes, and the browser's Back works.
async function mouse(br) {
  fs.writeFileSync(path.join(vault,"notes/Long.md"),Array.from({length:400},(_,i)=>"Row "+i+" end").join("\n"));
  fs.writeFileSync(path.join(vault,"notes/Boxes.md"),"- [ ] First\n- [ ] Second\n");
  const ctx=await br.newContext({viewport:{width:1200,height:800},permissions:["clipboard-read","clipboard-write"]});
  const page=await ctx.newPage(), errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>{
    const proto=CanvasRenderingContext2D.prototype, fill=proto.fillText, clear=proto.clearRect;
    window.runs=[];
    proto.fillText=function(text,x,y,...args){ window.runs.push({text,x,y}); return fill.call(this,text,x,y,...args); };
    proto.clearRect=function(...args){ if (this.canvas.isConnected) window.runs=[]; return clear.apply(this,args); };
  });
  const at=text=>page.evaluate(text=>window.runs.find(r=>r.text===text) ?? null,text);
  const shown=text=>until(()=>at(text));
  const place=()=>page.evaluate(()=>decodeURIComponent(location.hash.slice(1)));
  const cursor=()=>page.evaluate(()=>document.querySelector("canvas").style.cursor);
  await page.goto(origin+"/#notes%2FLong.md");
  await shown("Row 9 end");
  await page.mouse.move(600,400);
  const start=(await at("Row 9 end")).y;
  for (let i=0;i<2;i++) { await page.mouse.wheel(0,50); await delay(30); }
  await until(async()=>Math.abs((await at("Row 9 end")).y-start+100)<1);
  // An eased scroll arrives in small steps, one for each frame, as on any page.
  const steps=await page.evaluate(()=>new Promise(done=>{
    const y=()=>window.runs.find(r=>r.text==="Row 20 end")?.y, seen=new Set();
    document.querySelector("#scroll").scrollBy({top:200,behavior:"smooth"});
    const end=performance.now()+900;
    requestAnimationFrame(function look(){ seen.add(Math.round(y())); performance.now()<end ? requestAnimationFrame(look) : done(seen.size); });
  }));
  assert.ok(steps>6,"an eased scroll came in "+steps+" steps");
  assert.equal(await cursor(),"text");
  await page.goto(origin+"/#notes%2FTest.md");
  await until(async()=>await place()==="notes/Test.md");
  await page.goBack();
  await until(async()=>await place()==="notes/Long.md");
  await shown("Row 9 end");
  // Two tabs, then the middle button on the second.
  await page.keyboard.press("ControlOrMeta+Shift+p");
  await page.keyboard.type("new tab");
  await page.keyboard.press("Enter");
  await until(()=>page.evaluate(()=>window.runs.some(r=>r.text==="New tab" && r.y<40)));
  const tab=await page.evaluate(()=>window.runs.find(r=>r.text==="New tab" && r.y<40));
  await page.mouse.click(tab.x+10,tab.y,{button:"middle"});
  await until(async()=>!await page.evaluate(()=>window.runs.some(r=>r.text==="New tab" && r.y<40)));
  assert.equal(await place(),"notes/Long.md");
  // Closing the only tab leaves a new one.
  const only=await page.evaluate(()=>window.runs.find(r=>r.text==="Long" && r.y<40));
  await page.mouse.click(only.x+10,only.y,{button:"middle"});
  await until(()=>page.evaluate(()=>window.runs.some(r=>r.text==="New tab" && r.y<40)));
  assert.equal(await place(),"");
  // Cut without a selection takes the line. A right click on a checkbox offers what it can say.
  await page.goto(origin+"/#notes%2FBoxes.md");
  await shown("Second");
  const line=await at("Second");
  await page.mouse.click(line.x+20,line.y);
  await page.keyboard.press("Control+x");
  await until(async()=>!await at("Second"));
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),"- [ ] Second\n");
  await page.keyboard.press("ControlOrMeta+z");
  await shown("Second");
  await page.mouse.click(line.x-15,line.y,{button:"right"});
  await shown("Important");
  const kind=await at("Important");
  await page.mouse.click(kind.x+10,kind.y);
  await until(()=>fs.readFileSync(vault+"/notes/Boxes.md","utf8")==="- [ ] First\n- [!] Second\n");
  // A right click in the text pastes there. A slash offers what can go there.
  const pick=async text=>{ await shown(text); const row=await at(text); await page.mouse.click(row.x+10,row.y); };
  await page.evaluate(()=>navigator.clipboard.writeText("Pasted "));
  const first=await at("First");
  await page.mouse.click(first.x+1,first.y,{button:"right"});
  await pick("Paste");
  await until(()=>fs.readFileSync(vault+"/notes/Boxes.md","utf8").startsWith("- [ ] Pasted First\n"));
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/call");
  await shown("Callout");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Plan");
  await until(()=>fs.readFileSync(vault+"/notes/Boxes.md","utf8").includes("\n> [!note] Plan\n"));
  // A reload keeps the tabs, the place in the note and the way forward.
  await page.keyboard.press("ControlOrMeta+t");
  await page.goto(origin+"/#notes%2FTest.md");
  await until(async()=>await place()==="notes/Test.md");
  await page.goBack();
  await until(async()=>await place()!=="notes/Test.md");
  await page.goForward();
  await until(async()=>await place()==="notes/Test.md");
  await page.goBack();
  await until(async()=>await place()!=="notes/Test.md");
  const tabs=()=>page.evaluate(()=>window.runs.filter(r=>r.y<40).map(r=>r.text).join("|"));
  // The page that slid away is gone from the picture by then.
  await delay(500);
  const before=await tabs();
  await page.reload();
  await page.waitForSelector("body[data-ready]");
  await until(async()=>await tabs()===before);
  await page.goForward();
  await until(async()=>await place()==="notes/Test.md");
  assert.deepEqual(errors,[]);
  await ctx.close();
  console.log("The wheel, eased scrolling, Back and the middle button work");
}

// A page that is open moves to a new version by itself, but not while someone is using it.
async function update(br,serve) {
  const next=path.join(dir,"next");
  fs.cpSync(assets,next,{recursive:true});
  const worker=path.join(next,"sw.js");
  fs.writeFileSync(worker,fs.readFileSync(worker,"utf8").replace(/rgo-shell-\w+/,"rgo-shell-next"));
  for (const end of [".gz",".br"]) fs.rmSync(worker+end,{force:true});
  const ctx=await br.newContext({viewport:{width:1100,height:800}}), page=await ctx.newPage();
  await page.goto(origin+"/#notes%2FTest.md");
  await page.waitForFunction(()=>navigator.serviceWorker.controller!==null,null,{timeout:7000});
  await page.evaluate(()=>{ window.old=true; });
  await page.mouse.click(332,145);
  await page.keyboard.type("Kept ");
  await until(()=>contents().includes("Kept"));
  await serve(next);
  await page.evaluate(async()=>{
    const changed=new Promise(done=>navigator.serviceWorker.addEventListener("controllerchange",done));
    await (await navigator.serviceWorker.ready).update();
    await changed;
  });
  await delay(1500);
  assert.equal(await page.evaluate(()=>window.old),true,"reloaded while someone was typing");
  await page.evaluate(()=>{
    Object.defineProperty(document,"hidden",{get:()=>true});
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.waitForFunction(()=>!window.old && document.body.dataset.ready,null,{timeout:7000});
  assert.deepEqual(await page.evaluate(async()=>(await caches.keys()).filter(k=>k.startsWith("rgo-shell-"))),["rgo-shell-next"]);
  assert.equal(await page.evaluate(()=>decodeURIComponent(location.hash.slice(1))),"notes/Test.md");
  await ctx.close();
  console.log("An open page moved to a new version once it was hidden");
}

// Load only the data bridge. Pause specific responses without disturbing
// Chromium's cache or the application's real rendering tests above.
async function sync(br) {
  const ctx=await br.newContext({serviceWorkers:"block"});
  await ctx.route("**/app.js",r=>r.fulfill({contentType:"text/javascript",body:""}));
  const open=async seed=>{
    const p=await ctx.newPage();
    await p.goto(origin);
    await p.evaluate(async seed=>{
      if (seed) {
        const db=await new Promise(resolve=>{
          const request=indexedDB.open("rgo",1);
          request.onupgradeneeded=()=>request.result.createObjectStore("vault").put({old:true},"latest");
          request.onsuccess=()=>resolve(request.result);
        });
        db.close();
        localStorage.setItem("rgo-outbox-v1",JSON.stringify([seed]));
      }
      window.calls=[];
      window.aborted=0;
      const real=fetch;
      window.fetch=async (url,args)=>{
        const route=url.split("/").pop();
        calls.push(route);
        if (route==="changes") {
          args.signal?.addEventListener("abort",()=>aborted++);
          if (window.hideNext) { window.hideNext=false; queueMicrotask(()=>hide(true)); }
        }
        const r=await real(url,args);
        if (route===window.hold) {
          window.hold=null;
          await new Promise(done=>{window.release=()=>{window.release=null;done();};});
        }
        return r;
      };
      const module=await import("/files.js");
      window.bridge=await module.files();
      window.rows={};
      const consume=()=>{
        let kind;
        while ((kind=bridge.next())) {
          const path=bridge.field(0);
          if (kind===2) delete rows[path];
          else rows[path]=bridge.field(1);
        }
      };
      consume();
      if (seed) module.handed_over();
      else bridge.handed_over();
      bridge.start(consume);
      window.hide=value=>{
        Object.defineProperty(document,"hidden",{configurable:true,value});
        document.dispatchEvent(new Event("visibilitychange"));
      };
    },seed);
    return p;
  };
  const storedKeys=tab=>tab.evaluate(async()=>{
    const db=await new Promise(resolve=>{
      const r=indexedDB.open("rgo");
      r.onsuccess=()=>resolve(r.result);
    });
    const keys=await new Promise(resolve=>{
      const r=db.transaction("vault").objectStore("vault").getAllKeys();
      r.onsuccess=()=>resolve(r.result);
    });
    db.close();
    return keys;
  });
  const path1="notes/Sync.md", path2="notes/Peer.md";
  const first=await change("create",path1,"Old");
  fs.writeFileSync(path.join(vault,path2),"Original");
  const p=await open({op:"write",path:path1,text:"Pending",version:await first.text(),to:""});
  const disk=()=>fs.readFileSync(path.join(vault,path1),"utf8");
  const clean=()=>p.evaluate(()=>localStorage.getItem("rgo-outbox-v1")==="[]");
  await until(async()=>disk()==="Pending" && await clean());
  const q=await open();
  const write=value=>p.evaluate(v=>bridge.enqueue(1,"v/notes/Sync.md",v),value);
  const sees=(tab,key,value)=>until(()=>tab.evaluate(([k,v])=>rows[k]===v,[key,value]));
  const count=(tab,route)=>tab.evaluate(route=>calls.filter(c=>c===route).length,route);
  await p.evaluate(()=>{window.calls=[];window.hold="file";});
  await p.evaluate(()=>{
    for (const text of ["F","Fi","First"]) bridge.enqueue(1,"v/notes/Sync.md",text);
    const journal=JSON.parse(localStorage.getItem("rgo-outbox-v1"));
    if (journal.length!==1 || journal[0].text!=="First") throw Error("Burst wrote duplicate notes");
  });
  await until(()=>p.evaluate(()=>!!window.release));
  assert.equal(await write("Second"),true);
  fs.writeFileSync(path.join(vault,path2),"Between");
  await p.evaluate(()=>release());
  await until(async()=>disk()==="Second" && await clean());
  assert.equal(await count(p,"file"),2);
  await sees(p,path2,"Between");
  await sees(q,path2,"Between");
  await sees(q,path1,"Second");
  assert.equal(await count(p,"bundle"),0);
  assert.equal(await count(q,"bundle"),0);
  // A second outside change after the event was issued must not be hidden
  // by a newer cursor returned with the requested rows.
  await p.evaluate(()=>{window.hold="changes";});
  fs.writeFileSync(path.join(vault,path2),"One");
  await until(()=>p.evaluate(()=>!!window.release));
  fs.writeFileSync(path.join(vault,path1),"Two");
  await p.evaluate(()=>release());
  await sees(p,path2,"One");
  await sees(p,path1,"Two");
  assert.equal(await count(p,"bundle"),0);
  await p.evaluate(()=>{window.hold="file";});
  await write("Background");
  await until(()=>p.evaluate(()=>!!window.release));
  await p.evaluate(()=>{hide(true);release();});
  await until(async()=>disk()==="Background" && await clean());
  const hidden=await count(p,"changes");
  fs.writeFileSync(path.join(vault,path2),"While hidden");
  await sees(q,path2,"While hidden");
  assert.equal(await count(p,"changes"),hidden);
  // A local write can finish the previous poll before the page hides.
  // Hide during a known outstanding request to test abort deterministically.
  await p.evaluate(()=>{window.aborted=0;window.hideNext=true;hide(false);});
  await until(()=>p.evaluate(()=>aborted===1 && document.hidden));
  await p.evaluate(()=>hide(false));
  await sees(p,path2,"While hidden");
  // A delayed create response must not restore a file that a peer has
  // already deleted from a newer shared snapshot.
  const late="notes/Late.md";
  await p.evaluate(()=>{
    window.hold="file";
    bridge.enqueue(2,"v/notes/Late.md","Late");
  });
  await until(()=>p.evaluate(()=>!!window.release));
  await sees(q,late,"Late");
  fs.unlinkSync(path.join(vault,late));
  fs.writeFileSync(path.join(vault,path2),"After delete");
  await sees(q,late,undefined);
  await sees(q,path2,"After delete");
  await p.evaluate(()=>{hide(true);release();});
  await until(clean);
  assert.ok(!(await storedKeys(p)).includes(late),"A late acknowledgement restored a deleted file");
  await p.evaluate(()=>hide(false));
  await sees(p,path2,"After delete");
  await p.evaluate(()=>bridge.enqueue(3,"v/notes/Sync.md","v/notes/Moved.md"));
  await sees(q,path1,undefined);
  await sees(q,"notes/Moved.md","Background");
  await p.evaluate(()=>bridge.enqueue(3,"v/notes/Moved.md","v/notes/Sync.md"));
  await sees(q,path1,"Background");
  await until(clean);
  await ctx.setOffline(true);
  await write("Unsent");
  const offline=await count(p,"changes");
  await delay(1100);
  assert.equal(await count(p,"changes"),offline);
  fs.unlinkSync(path.join(vault,path1));
  fs.unlinkSync(path.join(vault,path2));
  await ctx.setOffline(false);
  await until(()=>p.evaluate(()=>bridge.field(10)==="notes/Sync.md"));
  assert.equal(fs.existsSync(path.join(vault,path1)),false);
  assert.equal(await p.evaluate(()=>localStorage.getItem("rgo-outbox-v1").includes("Unsent")),true);
  await p.evaluate(()=>bridge.enqueue(6,"notes/Sync.md",""));
  await sees(p,path2,undefined);
  await sees(q,path1,undefined);
  // One note in conflict holds back only itself. Data files, which nobody can open, merge.
  const at=name=>path.join(vault,name), read=name=>{ try { return fs.readFileSync(at(name),"utf8"); } catch {} };
  const tasks=ids=>JSON.stringify({version:1,byId:ids},null,2)+"\n";
  fs.mkdirSync(at("_setup"),{recursive:true});
  fs.writeFileSync(at("_setup/tasks.json"),tasks({a:{priority:"P1"},b:{priority:"P2"},gone:{}}));
  for (const name of ["A","B"]) fs.writeFileSync(at("notes/"+name+".md"),name);
  await sees(p,"notes/B.md","B");
  await sees(p,"_setup/tasks.json",tasks({a:{priority:"P1"},b:{priority:"P2"},gone:{}}));
  await ctx.setOffline(true);
  await p.evaluate(text=>{
    bridge.enqueue(1,"v/notes/A.md","A mine");
    bridge.enqueue(1,"v/_setup/tasks.json",text);
    bridge.enqueue(1,"v/notes/B.md","B mine");
  },tasks({a:{priority:"P1",repeat:"daily"},b:{priority:"P2"},c:{priority:"P3"}}));
  fs.writeFileSync(at("notes/A.md"),"A theirs");
  fs.writeFileSync(at("_setup/tasks.json"),tasks({a:{priority:"P4"},b:{priority:"P2"},gone:{},d:{}}));
  await ctx.setOffline(false);
  await until(()=>read("notes/B.md")==="B mine");
  assert.deepEqual(JSON.parse(read("_setup/tasks.json")),{version:1,byId:{a:{priority:"P4",repeat:"daily"},b:{priority:"P2"},c:{priority:"P3"},d:{}}});
  await sees(p,"_setup/tasks.json",read("_setup/tasks.json"));
  assert.equal(read("notes/A.md"),"A theirs");
  assert.equal(await p.evaluate(()=>bridge.info("notes/A.md",2)+" "+bridge.info("notes/B.md",2)),"1 0");
  // Changes keep arriving while it waits, also to the note itself.
  fs.writeFileSync(at("notes/B.md"),"B theirs");
  await sees(p,"notes/B.md","B theirs");
  fs.writeFileSync(at("notes/A.md"),"A theirs again");
  await sees(p,"notes/A.md","A theirs again");
  await p.evaluate(()=>{ bridge.enqueue(5,"notes/A.md",""); bridge.enqueue(1,"v/notes/A.md","A mine"); });
  await until(()=>read("notes/A.md")==="A mine");
  await until(clean);
  for (const name of ["notes/A.md","notes/B.md","_setup/tasks.json"]) fs.unlinkSync(at(name));
  await sees(p,"notes/B.md",undefined);
  await q.close();
  await p.evaluate(()=>hide(true));
  const folder=path.join(vault,"many");
  fs.mkdirSync(folder);
  for (let i=0;i<65;i++) fs.writeFileSync(path.join(folder,i+".md"),"Note "+i);
  const bundles=await count(p,"bundle");
  await p.evaluate(()=>hide(false));
  await sees(p,"many/64.md","Note 64");
  assert.equal(await count(p,"bundle"),bundles+1);
  await p.reload();
  const saved=await storedKeys(p);
  assert.ok(saved.includes("notes/Test.md") && !saved.includes("latest") && !saved.includes(path1) && !saved.includes(path2));
  await ctx.close();
  fs.rmSync(folder,{recursive:true});
  console.log("Journal migration, incremental updates, two tabs, cursor races, offline deletes and bundle fallback passed");
}


async function run() {
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,"Example note\n\n![[Picture.png]]\n");
  fs.writeFileSync(path.join(vault,"notes/Picture.png"),"First picture");
  fs.mkdirSync(path.join(vault,".obsidian"));
  fs.writeFileSync(path.join(vault,".obsidian/private.md"),"private");
  fs.symlinkSync(dir,path.join(vault,"escape"));
  let server;
  const serve=async from=>{
    if (server) { const gone=new Promise(done=>server.once("exit",done)); server.kill(); await gone; }
    const log=fs.openSync(path.join(dir,"server.log"),"w");
    server=spawn("timeout",["120",process.env.RGO_TEST_SERVER || "build/web/server"],{env:{...process.env,RGO_VAULT:vault,RGO_ORIGIN:origin,RGO_PORT:String(port),RGO_BIND:"127.0.0.1",RGO_STATIC:from,RGO_PREVIEW:""},detached:true,stdio:["ignore",log,log]});
    fs.closeSync(log);
    await until(async()=>{assert.equal(server.exitCode,null);return fetch(origin).then(r=>r.ok,()=>false);});
  };
  let br;
  try {
    await serve(assets);
    await api();
    br=await chromium.launch();
    await recovery(br);
    await mixedBuild(br);
    await sync(br);
    await browser(br);
    await phone(br);
    await flick(br);
    await mouse(br);
    await update(br,serve);
  } finally {
    await br?.close();
    if (server?.exitCode===null) server.kill();
    fs.rmSync(dir,{recursive:true,force:true});
  }
}
run().catch(e=>{console.error(e);process.exitCode=1;});
