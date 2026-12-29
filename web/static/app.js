import {openWindow} from "./window.js";
import {renderer, FACES, clip, readClipSlot, decodeHalf} from "./render.js";
import {files, picture, post} from "./files.js";
import {input} from "./input.js";

const canvas = document.querySelector("canvas");
const theme = document.querySelector("meta[name=theme-color]");
const decoder = new TextDecoder("utf-8",{ignoreBOM:true}), encoder = new TextEncoder();
const metrics = document.createElement("canvas").getContext("2d");
const host = {clipboard:"", typing:false}, textures = new Map();
const bytes = (p,n) => new Uint8Array(host.memory.buffer,p,n);
const read = (p,n) => decoder.decode(bytes(p,n));
function write(p,n,text) {
  const data = text instanceof Uint8Array ? text : encoder.encode(text);
  if (n && data.length <= n) bytes(p,n).set(data);
  return data.length;
}
const current = () => decodeURIComponent(location.hash.slice(1)) || "tasks";
const color = () => localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

async function importPhoto(file,key="",target=0,sourcePage=page) {
  if (!file || page !== sourcePage) return;
  const ext = {"image/png":"png","image/jpeg":"jpg","image/webp":"webp"}[file.type];
  if (!ext || file.size > 2*1024*1024) {
    document.querySelector("output").textContent="Choose a PNG, JPEG or WebP up to 2 MB.";
    return;
  }
  const data=new Uint8Array(await file.arrayBuffer());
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
    picker.accept="image/png,image/jpeg,image/webp";
    picker.onchange=()=>importPhoto(picker.files[0],key,target,sourcePage);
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
function measure(_,p,n,size,face,positions,count,out) {
  metrics.font = (FACES[face] ?? FACES[0]).replace("{s}",size);
  const x = new Float32Array(host.memory.buffer,out,count);
  const at = new BigUint64Array(host.memory.buffer,positions,count);
  // Shape whole prefixes so kerning and combining marks agree with fillText.
  let start = 0, width = 0;
  for (let i=0;i<count;i++) {
    const end = Number(at[i]);
    if (end < start) { start = 0; width = 0; }
    x[i] = width + metrics.measureText(read(p+start,end-start)).width;
    if (end - start > 100 && bytes(p,n)[end-1] === 32) { start = end; width = x[i]; }
  }
  return 1n;
}
async function thumbnail(id,path,width) {
  textures.set(id,null);
  try {
    const blob = await picture(path);
    let image = await createImageBitmap(blob);
    if (image.width > width || image.height > 3000) {
      const k = Math.min(width/image.width, 3000/image.height);
      const small = await createImageBitmap(image,{resizeWidth:Math.max(1,Math.round(image.width*k)),resizeHeight:Math.max(1,Math.round(image.height*k))});
      image.close(); image = small;
    }
    if (!textures.has(id)) { image.close(); return; }
    textures.set(id,image);
    send(103,0,id,image.width*65536 + image.height);
  } catch { textures.delete(id); }
}
function upload(_,raw,p,n,w,h) {
  const id = Number(raw);
  if (!w) { thumbnail(id,read(p,n),Number(h)); return 1n; }
  const image = document.createElement("canvas");
  image.width = Number(w); image.height = Number(h);
  image.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(host.memory.buffer,p,n),image.width,image.height),0,0);
  textures.set(id,image); return 1n;
}
function images(ctx,frame,overlay) {
  const data = new DataView(frame.images.buffer,frame.images.byteOffset);
  for (let i=0;i<frame.imageCount;i++) {
    const p = i*64, image = textures.get(data.getUint32(p+56,true));
    const flags=data.getUint32(p+60,true);
    if (!image || !!(flags&4) !== overlay) continue;
    const [x,y,w,h,cx,cy,cw,ch,u,v,r,b] = new Float32Array(data.buffer,data.byteOffset+p,12);
    ctx.save();
    if (flags&32) {
      const slot=readClipSlot(frame.clips,frame.clipCount,flags>>>16);
      clip(ctx,slot.rect,slot.radii);
    } else clip(ctx,[cx,cy,cw,ch]);
    ctx.globalAlpha=decodeHalf(data.getUint16(p+54,true));
    ctx.drawImage(image,u*image.width,v*image.height,(r-u)*image.width,(b-v)*image.height,x,y,w,h);
    ctx.restore();
  }
}

let ui, draw, width, height, scale, frame, raf, timer, themeName, page;
function send(kind=1,mods=0,a=0,b=0) {
  frame = ui.step(performance.now(),kind,mods,Math.round(a),Math.round(b));
  if (!raf) raf = requestAnimationFrame(paint);
  return frame;
}
function paint() {
  raf = 0;
  draw(frame,width,height,scale,{images});
  if (!document.body.dataset.ready) {
    performance.mark("rgo-ready");
    document.body.dataset.ready = "1";
  }
  clearTimeout(timer);
  if (host.more || frame.wakeup.kind === "now") send();
  else if (frame.wakeup.kind === "at") timer = setTimeout(()=>send(), Math.max(0,frame.wakeup.deadline-performance.now()));
}
function resize() {
  const main = canvas.parentElement, vv = visualViewport;
  const css = getComputedStyle(main);
  const safe=["paddingTop","paddingRight","paddingBottom","paddingLeft"].map(key=>parseFloat(css[key]));
  host.insets=[...safe,Math.max(0,innerHeight-(vv?.height??innerHeight)),navigator.maxTouchPoints?1:0];
  width = main.clientWidth; height = innerHeight;
  height = Math.max(1,height);
  scale = Math.min(devicePixelRatio,2);
  canvas.style.height = height + "px";
  canvas.width = Math.round(width*scale); canvas.height = Math.round(height*scale);
  if (ui) send(2,0,width*16,height*16);
}
function status(p,n,dark,typing,more,blocked) {
  host.more = more; host.typing = typing; host.blocked = blocked;
  const next = read(p,n);
  if (page !== next) {
    page = next;
    if (page !== current()) history.replaceState(null,"",page ? "/#"+encodeURIComponent(page) : "/");
  }
  const name = dark ? "dark" : "light";
  if (name !== themeName) {
    if (themeName && name!==color()) localStorage.setItem("theme", name);
    themeName = name;
    document.documentElement.classList.toggle("light",!dark);
    theme.content = dark ? "#100f0f" : "#fffcf0";
  }
}
// Every draft gets a short-lived URL at an opaque origin. The frame may
// request only image IDs in the site's own media manifest.
function preview(vault) {
  let pane, timer, pending, y = 0;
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
  return {
    rgo_preview(active,x,top,w,h) {
      if (!active) {
        if (pane) { pane.remove(); pane=null; clearInterval(timer); pending=null; y=0; }
        return;
      }
      if (!pane) {
        pane=document.createElement("iframe");
        pane.title="Site preview";
        pane.sandbox="allow-scripts allow-popups";
        pane.onload=()=>pane?.contentWindow.postMessage({rgo:"y",y},"*");
        canvas.parentElement.append(pane);
        timer=setInterval(()=>{ if (!pending) send(107); },150);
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
        }
      } catch { host.at=""; }
      if (target === pane) { pending=null; send(108,0,code); }
    }
  };
}
async function main() {
  const [wasm, vault, painter] = await Promise.all([
    fetch("/app.wasm").then(r=>r.arrayBuffer()), files(), renderer(canvas),
    document.fonts.load("17px Geist")
  ]);
  draw = painter[1];
  host.env = {
    ...preview(vault),
    rgo_choose:choose,
    rgo_inset:n=>host.insets[n],
    rgo_wall:()=>BigInt(Date.now())*1000000n,
    rgo_offset:ns=>BigInt(-new Date(Number(ns/1000000n)).getTimezoneOffset()*60),
    rgo_now:()=>BigInt(Math.floor(performance.now()*1e6)),
    rgo_next:vault.next,
    rgo_info:(p,n,k)=>vault.info(read(p,n),k),
    rgo_field:(k,p,n)=>write(p,n,k>=5 && k<=7 ? host.picked?.[k-5] || "" : k===8 ? host.at : k===9 ? location.search : k===4 ? host.text : k===2 ? current() : k===3 ? color() : vault.field(k)),
    rgo_queue:(op,p,n,q,m)=>vault.enqueue(op,read(p,n),read(q,m)),
    rgo_link:(p,n)=>{ const url=read(p,n); if(!/^(https?:\/\/|mailto:)/.test(url)) return false; window.open(url,"_blank","noopener,noreferrer"); return true; },
    rgo_status:status,
    blood_ui_field_offsets:measure,
    blood_ui_clipboard_write:(_,p,n)=>{ host.clipboard=read(p,n); navigator.clipboard?.writeText(host.clipboard).catch(()=>{}); return 1n; },
    blood_ui_clipboard_read:(_,p,n)=>BigInt(write(p,n,host.clipboard)),
    blood_ui_image:upload,
    blood_ui_image_release:(_,id)=>{textures.get(Number(id))?.close?.(); textures.delete(Number(id)); return 1n;},
    blood_ui_adopt:handle=>handle,
    blood_ui_measure_text:(_,p,n,size,face)=>{ metrics.font=(FACES[face] ?? FACES[0]).replace("{s}",size); return metrics.measureText(read(p,n)).width; },
    blood_ui_gpu_fence:()=>0n, blood_ui_present_frame:()=>0n, blood_ui_toggle_fullscreen:()=>0n,
    blood_ui_a11y_update:()=>0n, blood_ui_font_metrics:(_,size,face,out)=>{
      metrics.font=(FACES[face] ?? FACES[0]).replace("{s}",size);
      const m=metrics.measureText("H");
      new Float32Array(host.memory.buffer,out,4).set([m.fontBoundingBoxAscent,m.fontBoundingBoxDescent,0,m.actualBoundingBoxAscent]);
      return 4n;
    }, blood_ui_set_ime_cursor:()=>0n, blood_ui_set_overlay_hits:()=>0n
  };
  host.importPhoto=importPhoto;
  resize();
  ui = await openWindow(wasm,width,height,matchMedia("(prefers-reduced-motion: reduce)").matches,host);
  const navigate = () => send(location.search && !location.hash ? 109 : 102);
  if (location.search && !location.hash) navigate();
  else send();
  vault.start(send);
  input(canvas,send,host,()=>frame);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change",()=>{
    if (!localStorage.getItem("theme")) send(110);
  });
  addEventListener("resize",resize);
  visualViewport?.addEventListener("resize",resize);
  addEventListener("popstate",navigate);
  addEventListener("pagehide",()=>send(100));
  document.addEventListener("visibilitychange",()=>{ if (document.hidden) send(100); });
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"});
}
main().catch(error=>{
  document.querySelector("output").textContent="Couldn’t open notes. Check your connection and reload.";
  console.error(error);
});
