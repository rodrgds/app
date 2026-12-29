import {openWindow} from "./window.js";
import {renderer, FACES} from "./render.js";
import {files, picture} from "./files.js";
import {input} from "./input.js";

const canvas = document.querySelector("canvas");
const theme = document.querySelector("meta[name=theme-color]");
const decoder = new TextDecoder("utf-8",{ignoreBOM:true}), encoder = new TextEncoder();
const metrics = document.createElement("canvas").getContext("2d");
const host = {clipboard:"", typing:false}, textures = new Map();
const bytes = (p,n) => new Uint8Array(host.memory.buffer,p,n);
const read = (p,n) => decoder.decode(bytes(p,n));
function write(p,n,text) {
  const data = encoder.encode(text);
  if (n && data.length <= n) bytes(p,n).set(data);
  return data.length;
}
const current = () => decodeURIComponent(location.hash.slice(1)) || "tasks";
const color = () => localStorage.getItem("theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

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
    if (!image || !!(data.getUint32(p+60,true)&4) !== overlay) continue;
    const [x,y,w,h,cx,cy,cw,ch,u,v,r,b] = new Float32Array(data.buffer,data.byteOffset+p,12);
    ctx.save();
    if (cx || cy || cw || ch) { ctx.beginPath(); ctx.rect(cx,cy,cw,ch); ctx.clip(); }
    ctx.drawImage(image,u*image.width,v*image.height,(r-u)*image.width,(b-v)*image.height,x,y,w,h);
    ctx.restore();
  }
}

let ui, draw, width, height, scale, frame, raf, timer, themeName, page, lastTime;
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
  const top = parseFloat(css.top), bottom = parseFloat(css.bottom);
  width = main.clientWidth; height = Math.round(Math.min(innerHeight,vv?.height ?? innerHeight)-top-bottom);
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
    if (page !== current()) history.replaceState(null,"",page ? "#"+encodeURIComponent(page) : "/");
  }
  const name = dark ? "dark" : "light";
  if (name !== themeName) {
    themeName = name;
    document.documentElement.classList.toggle("light",!dark);
    theme.content = dark ? "#100f0f" : "#fffcf0";
    localStorage.setItem("theme", name);
  }
}
async function main() {
  const [wasm, vault, painter] = await Promise.all([
    fetch("/app.wasm").then(r=>r.arrayBuffer()), files(), renderer(canvas),
    document.fonts.load("17px Geist")
  ]);
  draw = painter[1];
  host.env = {
    rgo_wall:()=>BigInt(Date.now())*1000000n,
    rgo_offset:ns=>BigInt(-new Date(Number(ns/1000000n)).getTimezoneOffset()*60),
    rgo_now:()=>BigInt(Math.floor(performance.now()*1e6)),
    rgo_next:vault.next,
    rgo_info:(p,n,k)=>vault.info(read(p,n),k),
    rgo_field:(k,p,n)=>write(p,n,k===4 ? host.text : k===2 ? current() : k===3 ? color() : vault.field(k)),
    rgo_queue:(op,p,n,q,m)=>vault.enqueue(op,read(p,n),read(q,m)),
    rgo_link:(p,n)=>{ const url=read(p,n); if(!/^(https?:\/\/|mailto:)/.test(url)) return false; window.open(url,"_blank","noopener,noreferrer"); return true; },
    rgo_status:status,
    blood_ui_field_offsets:measure,
    blood_ui_clipboard_write:(_,p,n)=>{ host.clipboard=read(p,n); navigator.clipboard?.writeText(host.clipboard).catch(()=>{}); return 1n; },
    blood_ui_clipboard_read:(_,p,n)=>BigInt(write(p,n,host.clipboard)),
    blood_ui_image:upload,
    blood_ui_image_release:(_,id)=>{textures.get(Number(id))?.close?.(); textures.delete(Number(id)); return 1n;},
    blood_ui_measure_text:(_,p,n,size)=>{ metrics.font=size+"px system-ui"; return metrics.measureText(read(p,n)).width; },
    blood_ui_gpu_fence:()=>0n, blood_ui_present_frame:()=>0n, blood_ui_toggle_fullscreen:()=>0n,
    blood_ui_a11y_update:()=>0n, blood_ui_font_metrics:()=>0n, blood_ui_set_ime_cursor:()=>0n, blood_ui_set_overlay_hits:()=>0n
  };
  resize();
  ui = await openWindow(wasm,width,height,matchMedia("(prefers-reduced-motion: reduce)").matches,host);
  send();
  vault.start(send);
  input(canvas,send,host,()=>frame,ui);
  addEventListener("resize",resize);
  visualViewport?.addEventListener("resize",resize);
  addEventListener("hashchange",()=>send(102));
  addEventListener("pagehide",()=>send(100));
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js",{updateViaCache:"none"});
}
main().catch(error=>{
  document.querySelector("output").textContent="Couldn’t open notes. Check your connection and reload.";
  console.error(error);
});
