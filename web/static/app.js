import {openWindow} from "./window.js";
import {renderer, FACES, clip, readClipSlot, decodeHalf} from "./render.js";
import {files, picture, post, retryRead} from "./files.js";
import {input} from "./input.js";
import {EV} from "./abi.js";

const canvas = document.querySelector("canvas");
const theme = document.querySelector("meta[name=theme-color]");
const decoder = new TextDecoder("utf-8",{ignoreBOM:true}), encoder = new TextEncoder();
const metrics = document.createElement("canvas").getContext("2d");
const host = {clipboard:"", typing:false}, textures = new Map();
const bytes = (p,n) => new Uint8Array(host.memory.buffer,p,n);
const lines = new Map();
document.fonts.addEventListener("loadingdone",()=>lines.clear());
const read = (p,n) => decoder.decode(bytes(p,n));
let metricsFont = "";
function font(face,size) {
  const next = (FACES[face] ?? FACES[0]).replace("{s}",size);
  if (next !== metricsFont) metrics.font = metricsFont = next;
}
function write(p,n,text) {
  const data = text instanceof Uint8Array ? text : encoder.encode(text);
  if (n && data.length <= n) bytes(p,n).set(data);
  return data.length;
}
const current = () => decodeURIComponent(location.hash.slice(1));
const color = () => localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const PHOTO = 2*1024*1024, KINDS = {"image/png":"png","image/jpeg":"jpg","image/webp":"webp"};
// Camera photos are larger than an upload may be, and some are HEIC. Screenshots may be see-through.
async function shrink(file) {
  const image=await createImageBitmap(file), to=document.createElement("canvas");
  const type=file.type==="image/png" || file.type==="image/webp" ? "image/webp" : "image/jpeg";
  for (let side=2560; side>=640; side*=.7) {
    const k=Math.min(1,side/Math.max(image.width,image.height));
    to.width=Math.round(image.width*k); to.height=Math.round(image.height*k);
    to.getContext("2d").drawImage(image,0,0,to.width,to.height);
    const blob=await new Promise(done=>to.toBlob(done,type,.86));
    if (blob && blob.size<=PHOTO) return blob;
  }
  throw new Error("too large");
}
async function importPhoto(file,key="",target=0,sourcePage=page) {
  if (!file || page !== sourcePage) return;
  let photo=file;
  try { if (!KINDS[file.type] || file.size > PHOTO) photo=await shrink(file); }
  catch {
    document.querySelector("output").textContent="Can’t read this picture. Choose a PNG, JPEG or WebP.";
    return;
  }
  const ext=KINDS[photo.type], data=new Uint8Array(await photo.arrayBuffer());
  if (page !== sourcePage) return;
  const stem=(file.name || "Picture").replace(/\.[^.]*$/,"").replace(/[^\p{L}\p{N} _-]/gu,"").slice(0,100);
  host.clipboard="";
  host.picked=[data,(stem || "Picture")+"."+ext,key];
  try { send(106,0,target); } finally { host.picked=null; }
}
async function choose(p,n,site,paste) {
  const key=read(p,n), target=key ? (site?2:1) : 0, sourcePage=page;
  if (!paste) {
    const picker=document.createElement("input");
    picker.type="file";
    picker.accept="image/*";
    host.picking=true;
    picker.oncancel=()=>{ host.picking=false; };
    picker.onchange=()=>{ host.picking=false; importPhoto(picker.files[0],key,target,sourcePage); };
    picker.click();
    return;
  }
  try {
    for (const item of await navigator.clipboard.read()) {
      const type=item.types.find(t=>t.startsWith("image/"));
      if (type) return importPhoto(await item.getType(type),key,target,sourcePage);
    }
  } catch { /* Clipboard permissions vary by browser. */ }
  document.querySelector("output").textContent="Can’t read a picture. Choose a file instead.";
}
const mac = /Mac|iP/.test(navigator.platform);
// Paste from a menu. Only the page can read the clipboard, and some browsers don't let it.
async function paste() {
  try {
    if (navigator.clipboard.read) for (const item of await navigator.clipboard.read()) {
      const type=item.types.find(t=>t.startsWith("image/"));
      if (type && !item.types.includes("text/plain")) return importPhoto(await item.getType(type));
    }
    host.clipboard=await navigator.clipboard.readText();
  } catch { hint((mac ? "⌘V" : "Ctrl+V")+" pastes here"); return; }
  if (host.clipboard) send(EV.key,1,118);
}
function hint(text) {
  const output=document.querySelector("output");
  output.textContent=text;
  setTimeout(()=>{ if (output.textContent===text) output.textContent=""; },4000);
}
function measure(_,p,n,size,face,positions,count,out) {
  font(face,size);
  const x = new Float32Array(host.memory.buffer,out,count);
  const at = new BigUint64Array(host.memory.buffer,positions,count);
  const text = read(p,n), plain = text.length === Number(n);
  // Positions count bytes and strings count UTF-16 units, so walk both together.
  let seen = 0, unit = 0;
  function units(end) {
    if (plain) return end;
    if (end < seen) seen = unit = 0;
    while (seen < end) {
      const c = text.codePointAt(unit);
      seen += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4;
      unit += c < 0x10000 ? 1 : 2;
    }
    return unit;
  }
  // Shape whole prefixes so kerning and combining marks agree with fillText.
  let start = 0, from = 0, width = 0;
  for (let i=0;i<count;i++) {
    const end = Number(at[i]), to = units(end);
    if (end < start) { start = from = 0; width = 0; }
    x[i] = width + metrics.measureText(text.slice(from,to)).width;
    if (end - start > 100 && text.charCodeAt(to-1) === 32) { start = end; from = to; width = x[i]; }
  }
  return 1n;
}
// Decode two pictures at a time, straight to the size they are shown at. A phone photo takes 48 MB
// at full size.
const waiting = [];
let decoding = 0;
async function thumbnail(id,path,width) {
  textures.set(id,null);
  // One of the app's own drawings comes as its text.
  waiting.push([id,path.startsWith("<svg") ? new Blob([path],{type:"image/svg+xml"}) : picture(path).catch(()=>null),width]);
  if (decoding === 2) return;
  decoding++;
  while (waiting.length) await decode(...waiting.shift());
  decoding--;
}
async function decode(id,file,width) {
  let url;
  try {
    const blob = await file, probe = new Image();
    if (!textures.has(id)) return;
    probe.src = url = URL.createObjectURL(blob);
    await new Promise((done,fail)=>{ probe.onload=done; probe.onerror=fail; });
    // A drawing has no size of its own, and browsers don't make a bitmap from one by themselves.
    const drawing = blob.type.startsWith("image/svg");
    const w = probe.naturalWidth, h = probe.naturalHeight, k = Math.min(drawing ? Infinity : 1, width/w, 3000/h);
    let from = blob;
    if (drawing) {
      from = document.createElement("canvas");
      from.width = Math.max(1,Math.round(w*k)); from.height = Math.max(1,Math.round(h*k));
      from.getContext("2d").drawImage(probe,0,0,from.width,from.height);
    }
    const image = await createImageBitmap(from, k<1 && !drawing ? {resizeWidth:Math.max(1,Math.round(w*k)),resizeHeight:Math.max(1,Math.round(h*k))} : {});
    if (!textures.has(id)) { image.close(); return; }
    textures.set(id,image);
    host.exports.rgo_picture(host.handle,id,image.width,image.height);
    ask();
  } catch {
    // An evicted texture no longer belongs to the page that requested it.
    if (textures.delete(id)) {
      host.exports.rgo_picture(host.handle,id,0,0);
      ask();
    }
  } finally { if (url) URL.revokeObjectURL(url); }
}
function upload(_,raw,p,n,w,h) {
  const id = Number(raw);
  if (!w) { thumbnail(id,read(p,n),Number(h)); return 1n; }
  const image = document.createElement("canvas");
  image.width = Number(w); image.height = Number(h);
  image.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(host.memory.buffer,p,n),image.width,image.height),0,0);
  textures.set(id,image); return 1n;
}
// What paints the pictures of a layer, by the band they are in. Nothing without pictures.
function images(frame,overlay) {
  const data = new DataView(frame.images.buffer,frame.images.byteOffset);
  let bands = null;
  for (let i=0;i<frame.imageCount;i++) {
    const p = i*64, image = textures.get(data.getUint32(p+56,true));
    const flags=data.getUint32(p+60,true);
    if (!image || !!(flags&4) !== overlay) continue;
    ((bands ??= [])[flags>>>8&255] ??= []).push(ctx=>{
      const [x,y,w,h,cx,cy,cw,ch,u,v,r,b] = new Float32Array(data.buffer,data.byteOffset+p,12);
      ctx.save();
      if (flags&32) {
        const slot=readClipSlot(frame.clips,frame.clipCount,flags>>>16);
        clip(ctx,slot.rect,slot.radii);
      } else clip(ctx,[cx,cy,cw,ch]);
      ctx.globalAlpha=decodeHalf(data.getUint16(p+54,true));
      ctx.drawImage(image,u*image.width,v*image.height,(r-u)*image.width,(b-v)*image.height,x,y,w,h);
      ctx.restore();
    });
  }
  return bands;
}

// One animation frame does at most one step and one paint. Moves and scrolls wait for it. Taps and
// keys step at once, so the keyboard may open, and share its paint.
let ui, draw, gather, width, height, scale, sizes, frame, raf, timer, themeName, page;
let stepped = false, wanted = false, resized = false, ticking = false;
function send(kind=1,mods=0,a=0,b=0) {
  frame = ui.step(performance.now(),kind,mods,Math.round(a),Math.round(b));
  stepped = true;
  if (!ticking) schedule();
  if (![1,107,EV.move,EV.scroll].includes(kind)) host.drafted?.();
  return frame;
}
function schedule() { raf ||= requestAnimationFrame(tick); }
function ask() { wanted = true; if (!ticking) schedule(); }
function tick(now) {
  raf = 0;
  ticking = true;
  try {
    if (resized && resize()) send(2,0,width*16,height*16);
    gather?.(now);
    // Growing the memory also takes the last frame's shapes away.
    if (wanted && !stepped || stepped && frame.memoryBytes !== host.memory.buffer.byteLength) send();
    if (!stepped) return;
    stepped = wanted = false;
    draw(frame,width,height,scale,{images});
  } finally { ticking = false; }
  if (!document.body.dataset.ready) {
    performance.mark("rgo-ready");
    document.body.dataset.ready = "1";
    slices.port2.postMessage(0);
  }
  clearTimeout(timer);
  if (host.more || frame.wakeup.kind === "now") ask();
  else if (frame.wakeup.kind === "at") timer = setTimeout(ask, Math.max(0,frame.wakeup.deadline-performance.now()));
}
// Links, tags and properties are read after the first paint, a few milliseconds at a time.
const slices = new MessageChannel();
slices.port1.onmessage = () => {
  if (host.exports.rgo_read(host.handle)) { slices.port1.close(); ask(); }
  else slices.port2.postMessage(0);
};
function resize() {
  resized = false;
  const main = document.querySelector("main"), vv = visualViewport;
  const css = getComputedStyle(main);
  const safe=["paddingTop","paddingRight","paddingBottom","paddingLeft"].map(key=>parseFloat(css[key]));
  host.insets=[...safe,Math.max(0,innerHeight-(vv?.height??innerHeight)),navigator.maxTouchPoints?1:0];
  width = main.clientWidth; height = innerHeight;
  height = Math.max(1,height);
  scale = Math.min(devicePixelRatio,2);
  const next = [width,height,scale,...host.insets].join();
  if (next === sizes) return false;
  sizes = next;
  canvas.style.height = height + "px";
  canvas.width = Math.round(width*scale); canvas.height = Math.round(height*scale);
  return true;
}
// Typing saves the note a moment later, not on every key: at most this much is lost in a crash.
const SAVE_MS = 250;
let saving;
function save() {
  clearTimeout(saving);
  saving = 0;
  if (host.unsaved) send(111);
}
// Every page is a step in the browser's history, so its Back, a mouse's side buttons and a swipe from
// the edge of a phone go where they should. `trail` is what those steps are.
// A reload stays on its step and keeps the others, so Forward still knows where it goes.
const kept = key => { try { return JSON.parse(sessionStorage.getItem(key)); } catch { return null; } };
let step=history.state?.step ?? 0, going=0;
const trail=history.state && kept("trail") || [];
trail[step]=current();
function visit(next) {
  const url=next ? "/#"+encodeURIComponent(next) : "/";
  if (page===undefined) { history.replaceState({step},"",next!==current() ? url : location.href); trail[step]=next; return; }
  // The browser went there first, and the app followed.
  if (trail[step]===next) return;
  // Going back in the app is going back here too.
  const by=trail[step-1]===next ? -1 : trail[step+1]===next ? 1 : 0;
  if (by) { step+=by; going++; history.go(by); return; }
  trail.length=++step;
  trail.push(next);
  history.pushState({step},"",url);
}
// On Android, Back closes what lies over the page before it leaves the page.
let watcher;
function cover(on) {
  if (!on) { watcher?.destroy(); watcher=null; return; }
  if (watcher || !window.CloseWatcher || !navigator.maxTouchPoints) return;
  watcher=new CloseWatcher();
  watcher.onclose=()=>{ watcher=null; send(112); };
}
function status(p,n,dark,typing,more,blocked,unsaved,covered,paper) {
  if (covered!==!!watcher) cover(covered);
  host.covered = covered; host.more = more; host.typing = typing; host.blocked = blocked; host.unsaved = unsaved;
  if (unsaved) saving ||= setTimeout(save,SAVE_MS);
  const next = read(p,n);
  if (page !== next) {
    visit(next);
    page = next;
    host.vault?.show(next);
  }
  const name = dark ? "dark" : "light";
  if (name !== themeName) {
    if (themeName && name!==color()) localStorage.setItem("theme", name);
    themeName = name;
    document.documentElement.classList.toggle("light",!dark);
  }
  // The phone's status bar goes with the page, also when that is a note on colored paper.
  const back = paper ? "#"+paper.toString(16).padStart(6,"0") : dark ? "#100f0f" : "#fffcf0";
  if (theme.content !== back) theme.content = back;
}
// A new version downloads in the background. The page moves to it by reloading, which keeps the tabs,
// the places in them and unsent edits. It waits until the window is hidden or nobody has touched it for
// a while, and never closes anything that is open over the page.
const LOOK_MS = 5*60e3, QUIET_MS = 30e3;
async function updates() {
  if (!("serviceWorker" in navigator)) return;
  const workers=navigator.serviceWorker;
  let started=!!workers.controller, waiting=0, used=-Infinity, looked=performance.now();
  function move_on() {
    const busy=host.unsaved || host.blocked || host.covered || host.picking || !document.body.dataset.ready;
    if (!busy && (document.hidden || performance.now()-used>QUIET_MS)) { clearInterval(waiting); location.reload(); }
  }
  for (const kind of ["pointerdown","keydown","wheel","input"]) addEventListener(kind,()=>{ used=performance.now(); },{capture:true,passive:true});
  workers.addEventListener("controllerchange",()=>{
    // The first worker brings nothing new.
    if (!started) { started=true; return; }
    waiting ||= setInterval(move_on,1000);
    move_on();
  });
  const registration=await workers.register("/sw.js",{updateViaCache:"none"});
  function look() {
    if (document.hidden || !navigator.onLine || performance.now()-looked<LOOK_MS/5) return;
    looked=performance.now();
    registration.update().catch(()=>{});
  }
  setInterval(look,LOOK_MS);
  document.addEventListener("visibilitychange",()=>{ look(); if (waiting) move_on(); });
  addEventListener("focus",look);
  addEventListener("online",look);
}
// Every draft gets a short-lived URL at an opaque origin. The frame may
// request only image IDs in the site's own media manifest.
function preview(vault) {
  let pane, timer, pending, left = 0, y = 0;
  let requested = new Set();
  addEventListener("message",async e=>{
    if (!pane || e.source !== pane.contentWindow || e.origin !== "null") return;
    if (e.data?.rgo === "y" && Number.isFinite(e.data.y)) y=e.data.y;
    if (e.data?.rgo !== "pictures" || !Array.isArray(e.data.ids)) return;
    const batch = requested;
    for (const id of e.data.ids.slice(0,100)) {
      if (batch !== requested || !pane) return;
      if (typeof id !== "string" || !/^[0-9]{1,20}$/.test(id) || batch.has(id)) continue;
      batch.add(id);
      try {
        const blob = await vault.media(id);
        if (!blob) continue;
        const reader = new FileReader();
        reader.onload = () => {
          if (batch === requested) pane?.contentWindow.postMessage({rgo:"picture",id,url:reader.result},"*");
        };
        reader.readAsDataURL(blob);
      } catch { /* Missing pictures keep the site's placeholder. */ }
    }
  });
  // A draft goes out once two looks in a row find the same text. Without changes nobody looks.
  function look() {
    if (!pane || pending || !left || timer) return;
    timer=setTimeout(()=>{ timer=0; left--; send(107); look(); },150);
  }
  host.drafted=()=>{ if (pane) { left=2; look(); } };
  return {
    rgo_preview(active,x,top,w,h) {
      if (!active) {
        if (pane) { pane.remove(); pane=null; clearTimeout(timer); timer=pending=null; left=0; y=0; }
        return;
      }
      if (!pane) {
        pane=document.createElement("iframe");
        pane.title="Site preview";
        pane.sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox";
        document.querySelector("main").append(pane);
        host.drafted();
      }
      pane.hidden=!w;
      if (w) Object.assign(pane.style,{left:x+"px",top:top+"px",width:w+"px",height:h+"px"});
    },
    async rgo_draft(p,n) {
      const target = pending = pane;
      let code=0;
      try {
        const r=await post("preview",read(p,n));
        const path=await r.text();
        if (target !== pane) return;
        code=r.status;
        host.at=r.headers.get("X-Rgo-Preview-Path") || "";
        if ((code===200 || code===422) && /^\/frame\/[a-f0-9]{48}$/.test(path)) {
          requested=new Set();
          pane.src=path;
          // Only the first page plays its entrance. The next ones replace it while he types.
          pane.onload=()=>{ if (pane) { pane.name="again"; pane.contentWindow.postMessage({rgo:"y",y},"*"); } };
        }
      } catch { host.at=""; }
      if (target === pane) { pending=null; send(108,0,code); look(); }
    }
  };
}
// Compile while it downloads. The wrong content type or an old browser needs the whole file first.
async function compile() {
  return retryRead("the app",async()=>{
    const response=await fetch("/app.wasm",{signal:AbortSignal.timeout(15000)});
    if (!response.ok) throw Error("App unavailable");
    if (WebAssembly.compileStreaming && response.headers.get("content-type")==="application/wasm") {
      return WebAssembly.compileStreaming(response);
    }
    return WebAssembly.compile(await response.arrayBuffer());
  });
}
// Fill a buffer with as many changed files as fit, so that opening a vault takes a few calls. Each is
// a header of 32 bytes (removed, path size, text size, 0, time, size), its path and its text. The
// result is the bytes used, 0 after the last file, or the size needed when even one doesn't fit.
let row;
function take(vault,p,n) {
  const out = bytes(p,n), head = new DataView(host.memory.buffer,p,n);
  let at = 0;
  while (true) {
    if (!row) {
      const kind = vault.next();
      if (!kind) return at;
      const path = vault.field(0);
      row = {removed:kind===2, path, text:kind===2 ? "" : vault.field(1) ?? "", time:vault.info(path,0), size:vault.info(path,1)};
    }
    const most = 32 + 3*(row.path.length + row.text.length);
    if (at + 32 > n) return at || most;
    const path = encoder.encodeInto(row.path,out.subarray(at+32));
    const text = encoder.encodeInto(row.text,out.subarray(at+32+path.written));
    if (path.read < row.path.length || text.read < row.text.length) return at || most;
    head.setUint32(at,row.removed ? 1 : 0,true);
    head.setUint32(at+4,path.written,true);
    head.setUint32(at+8,text.written,true);
    head.setBigInt64(at+16,row.time,true);
    head.setBigInt64(at+24,row.size,true);
    at += 32 + path.written + text.written;
    row = null;
  }
}
async function main() {
  const [wasm, vault, painter] = await Promise.all([
    compile(), files(), renderer(canvas),
    document.fonts.load("17px Geist")
  ]);
  draw = painter[1];
  host.env = {
    ...preview(vault),
    rgo_choose:choose,
    rgo_inset:n=>host.insets[n],
    // The tabs, for a reload here and for the next window.
    rgo_session:(p,n)=>{
      const text=read(p,n);
      sessionStorage.setItem("session",text);
      sessionStorage.setItem("trail",JSON.stringify(trail));
      localStorage.setItem("session",text);
    },
    rgo_wall:()=>BigInt(Date.now())*1000000n,
    rgo_offset:ns=>BigInt(-new Date(Number(ns/1000000n)).getTimezoneOffset()*60),
    rgo_now:()=>BigInt(Math.floor(performance.now()*1e6)),
    rgo_take:(p,n)=>take(vault,p,n),
    rgo_info:(p,n,k)=>vault.info(read(p,n),k),
    rgo_field:(k,p,n)=>write(p,n,k>=5 && k<=7 ? host.picked?.[k-5] || "" : k===8 ? host.at : k===9 ? location.search : k===11 ? sessionStorage.getItem("session") ?? localStorage.getItem("session") ?? "" : k===12 ? (mac ? "" : "ctrl") : k===4 ? host.text : k===2 ? current() : k===3 ? color() : vault.field(k)),
    rgo_queue:(op,p,n,q,m)=>vault.enqueue(op,read(p,n),read(q,m)),
    rgo_link:(p,n)=>{ const url=read(p,n); if(!/^(https?:\/\/|mailto:)/.test(url)) return false; window.open(url,"_blank","noopener,noreferrer"); return true; },
    rgo_paste:()=>{ paste(); },
    rgo_status:status,
    blood_ui_field_offsets:measure,
    blood_ui_clipboard_write:(_,p,n)=>{ host.clipboard=read(p,n); navigator.clipboard?.writeText(host.clipboard).catch(()=>{}); return 1n; },
    blood_ui_clipboard_read:(_,p,n)=>BigInt(write(p,n,host.clipboard)),
    blood_ui_image:upload,
    blood_ui_image_release:(_,id)=>{textures.get(Number(id))?.close?.(); textures.delete(Number(id)); return 1n;},
    blood_ui_adopt:handle=>handle,
    blood_ui_measure_text:(_,p,n,size,face)=>{ font(face,size); return metrics.measureText(read(p,n)).width; },
    blood_ui_gpu_fence:()=>0n, blood_ui_present_frame:()=>0n, blood_ui_toggle_fullscreen:()=>0n,
    blood_ui_a11y_update:()=>0n, blood_ui_font_metrics:(_,size,face,out)=>{
      font(face,size);
      let m=lines.get(metricsFont);
      if (!m) {
        m=metrics.measureText("H");
        m=[m.fontBoundingBoxAscent,m.fontBoundingBoxDescent,0,m.actualBoundingBoxAscent];
        if (lines.size>200) lines.clear();
        lines.set(metricsFont,m);
      }
      new Float32Array(host.memory.buffer,out,4).set(m);
      return 4n;
    }, blood_ui_set_ime_cursor:()=>0n, blood_ui_set_overlay_hits:()=>0n
  };
  host.importPhoto=importPhoto;
  host.paste=paste;
  host.vault=vault;
  host.save=save;
  resize();
  ui = await openWindow(wasm,width,height,matchMedia("(prefers-reduced-motion: reduce)").matches,host);
  vault.handed_over?.();
  const navigate = () => send(location.search && !location.hash ? 109 : 102);
  if (location.search && !location.hash) navigate();
  else send();
  vault.start(send);
  gather = input(canvas,send,host,()=>frame,ask,schedule);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change",()=>{
    if (!localStorage.getItem("theme")) send(110);
  });
  const measured = () => { resized = true; schedule(); };
  addEventListener("resize",measured);
  visualViewport?.addEventListener("resize",measured);
  addEventListener("popstate",e=>{
    // This one only follows the app.
    if (going) { going--; return; }
    if (!e.state) { trail.length=++step; trail.push(current()); history.replaceState({step},""); }
    else step=e.state.step;
    if (current()!==page || location.search) navigate();
  });
  addEventListener("blur",save);
  addEventListener("pagehide",()=>send(100));
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) send(100); });
  updates().catch(console.error);
}
main().catch(error=>{
  document.querySelector("output").textContent="Couldn’t open notes. Check your connection and reload.";
  dispatchEvent(new Event("rgo-open-failed"));
  console.error(error);
});
