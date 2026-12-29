import {EV, ROLE} from "./abi.js";
import {fling, speed} from "./fling.js";
import {scroller} from "./scroll.js";

const keys = {Tab:9,Enter:13,Escape:27,Backspace:127,ArrowUp:63232,ArrowDown:63233,ArrowLeft:63234,ArrowRight:63235,Delete:63272,Home:63273,End:63275,PageUp:63276,PageDown:63277};
const mods = e => (e.metaKey || e.ctrlKey ? 1:0)|(e.shiftKey?2:0)|(e.altKey?4:0);
const precise = 0x00400000;
const button = e => [0,2,1][e.button]<<16;
const mac = /Mac/.test(navigator.platform);
// In the order of rgo_cursor in browser.blood.
const shapes = ["default","pointer","text","ew-resize","ns-resize","grab","grabbing","move","crosshair","nwse-resize","nesw-resize"];

// Returns what the app's animation frame calls to hand over the moves and scrolls since the last one.
export function input(canvas,send,host,frame,ask,schedule) {
  const editor = document.querySelector("textarea"), menu=document.querySelector("nav");
  const read = e => ({x:e.offsetX,y:e.offsetY,mods:mods(e),time:e.timeStamp,id:e.pointerId});
  const point = (e,kind) => send(kind,e.mods,e.x*16,e.y*16);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pointers = new Map();
  let hover=null, zoom=null, held=false, mouse=null, shape="", coasting=null, pulled=0, composing=false, typed="", touched=matchMedia("(pointer: coarse)").matches;
  const clear=()=>{ typed=editor.value=""; };
  function commit(text) {
    if (text) { host.text=text; send(104); }
  }
  function writing() {
    const f=frame();
    return host.typing || f.focusValue !== null || f.controls.some(c=>c.id===f.focus && c.role===ROLE.textField);
  }
  function focus() {
    if (writing()) editor.focus({preventScroll:true});
    else editor.blur();
  }
  // Accents, other alphabets and emoji arrive through the browser's own field, so it has to be ready
  // however writing began. A finger asks for its keyboard with a tap, and the preview keeps its keys.
  function ready() {
    const at=document.activeElement;
    if (!touched && !composing && (at===editor || at===document.body || !at)) focus();
  }
  function touch(e,state,kind) {
    if (host.exports.rgo_pointer(host.handle,e.id,kind,e.x,e.y,kind===5?performance.now():e.time)) {
      if (state.holding) { send(EV.blur); state.holding=false; }
      state.used=true;
      ask();
    }
    return state.used;
  }
  function scroll(dx,dy,dragging) {
    const before=frame().runs;
    const after=send(EV.scroll,precise,dx*16,dy*16).runs;
    const moved=before.length!==after.length || after.some((r,i)=>r.y!==before[i].y || r.x!==before[i].x);
    if (!moved && dragging && !reduced.matches && Math.abs(dy)>1) pull(dy);
    return moved;
  }
  // A page pulled past its end follows less and less, and never more than 48 px.
  const give=()=>Math.sign(pulled)*48*(1-1/(Math.abs(pulled)*.55/48+1));
  function pull(dy) {
    pulled+=dy;
    canvas.style.transform=pulled ? "translateY("+give()+"px)" : "";
  }
  function release() {
    if (!pulled) return;
    canvas.animate([{transform:"translateY("+give()+"px)"},{transform:"none"}],{duration:210,easing:"ease-out"});
    pulled=0;
    canvas.style.transform="";
  }
  function glide(now) {
    const c=coasting, [x,y,more]=c.way(now-c.start), dx=x-c.x, dy=y-c.y;
    c.v=Math.hypot(dx,dy)/Math.max(1,now-c.last)*1000;
    c.x=x; c.y=y; c.last=now;
    // The first frame may come before any time has passed.
    if ((scroll(dx,dy,false) || Math.hypot(dx,dy)<1) && more) schedule(); else coasting=null;
  }
  function follow(s) {
    const e=s.next;
    s.next=null;
    if (!e || touch(e,s,2)) return;
    if (s.holding) { point(e,EV.move); return; }
    let dx=e.x-s.x,dy=e.y-s.y;
    if (!s.drag) {
      if (Math.hypot(dx,dy)<6) return;
      clearTimeout(s.timer);
      s.drag=true;
      point(e,EV.move);
      // The page starts from here. Going back to where the finger went down would be a jump, and
      // Android only tells about a finger once it is 15 px away.
      dx=dy=0;
    }
    s.x=e.x; s.y=e.y;
    // Turning around first gives back what was pulled past the end.
    if (pulled && dy && Math.sign(dy)!==Math.sign(pulled)) {
      const back=Math.min(Math.abs(dy),Math.abs(pulled))*Math.sign(dy);
      pull(back);
      dy-=back;
    }
    if (dx || dy) scroll(dx,dy,true);
  }
  // The pointer's shape can change without a move: by a key, a scroll or a page that opened.
  function aim() {
    const next=shapes[mouse ? host.exports.rgo_cursor(host.handle,mouse.x,mouse.y) : 0];
    if (next!==shape) canvas.style.cursor=shape=next;
  }
  function release_space() {
    if (held) { held=false; send(18,0,32); aim(); }
  }
  function gather(now) {
    if (hover) { const e=hover; hover=null; point(e,EV.move); }
    const [dx,dy]=wheel.take();
    if (dx || dy) send(EV.scroll,precise|wheelShift,-dx*16,-dy*16);
    if (zoom) { const z=zoom; zoom=null; send(EV.scroll,z.mods|precise,0,z.y); }
    aim();
    for (const s of pointers.values()) follow(s);
    if (coasting) glide(now);
    ready();
  }
  canvas.onpointerdown = event=>{
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    menu.hidden=true;
    clear();
    const e=read(event);
    touched=event.pointerType==="touch";
    // Touching a page that still glides stops it, and does nothing else. The header isn't the page.
    const caught=coasting && coasting.v>30 && e.y>(host.insets?.[0] ?? 0)+44 ? coasting : null;
    coasting=null;
    if (event.pointerType!=="touch") {
      // The browser and the app both know a mouse's own buttons for going back and forward.
      if (event.button>2) return;
      wheel.stop();
      mouse=e;
      gather(e.time);
      send(EV.down,e.mods|button(event),e.x*16,e.y*16);
      aim();
      return;
    }
    const s={x:e.x,y:e.y,caught,seen:[[e.time,event.clientX,event.clientY]],next:null};
    pointers.set(e.id,s);
    if (touch(e,s,1)) return;
    s.timer=setTimeout(()=>{
      follow(s);
      if (s.used || s.drag || s.caught || pointers.size!==1) return;
      navigator.vibrate?.(8);
      if (!touch(e,s,5) && host.typing) { s.holding=true; point(e,EV.down); }
    },460);
  };
  canvas.onpointermove = e=>{
    if (e.pointerType!=="touch") { hover=mouse=read(e); schedule(); return; }
    const s=pointers.get(e.pointerId);
    if (!s) return;
    s.next=read(e);
    const all=e.getCoalescedEvents?.() ?? [];
    for (const m of all.length ? all : [e]) s.seen.push([m.timeStamp,m.clientX,m.clientY]);
    if (s.seen.length>48) s.seen.splice(0,24);
    schedule();
  };
  function finish(event,cancel) {
    const e=read(event);
    if (event.pointerType!=="touch") {
      gather(e.time);
      if (cancel) send(EV.blur);
      else if (event.button<3) { send(EV.up,e.mods|button(event),e.x*16,e.y*16); focus(); }
      aim();
      return;
    }
    const s=pointers.get(e.id);
    if (!s) return;
    follow(s);
    pointers.delete(e.id);
    clearTimeout(s.timer);
    release();
    if (touch(e,s,cancel?4:3)) {
      // Process deferred sheet and toolbar actions while the gesture is
      // still eligible to open the software keyboard or a file chooser.
      if (!cancel) { send(); focus(); }
      return;
    }
    if (cancel) { send(EV.blur); return; }
    if (s.drag) {
      if (reduced.matches) return;
      let [vx,vy]=speed(s.seen,e.time);
      // Flicking on while the page still glides adds to its speed, like every list on a phone.
      const c=s.caught;
      if (c && e.time-s.seen[0][0]<400 && vy*c.vy>0 && Math.min(Math.abs(vy),c.v)>350) vy+=Math.sign(vy)*c.v;
      const way=fling(vx,vy), start=performance.now();
      if (way) { coasting={way,vy,v:Math.hypot(vx,vy),x:0,y:0,start,last:start}; schedule(); }
      return;
    }
    if (s.caught) return;
    if (!s.holding) point(e,EV.down);
    point(e,EV.up);
    focus();
    if (s.holding && host.typing) {
      menu.hidden=false;
      menu.style.top=Math.max(8,event.clientY-62)+"px";
    }
  }
  canvas.onpointerup=e=>finish(e,false);
  canvas.onpointercancel=e=>finish(e,true);
  canvas.onlostpointercapture=e=>{ if (pointers.has(e.pointerId)) finish(e,true); };
  canvas.onpointerleave=e=>{ if (e.pointerType!=="touch") { mouse=null; hover={x:-1,y:-1,mods:0}; schedule(); } };
  // No scrolling by holding the wheel, no pasting with it, and no menu for saving the canvas.
  canvas.onmousedown=e=>{ if (e.button===1) e.preventDefault(); };
  canvas.onauxclick=e=>e.preventDefault();
  canvas.oncontextmenu=e=>e.preventDefault();
  const wheel=scroller(canvas.parentElement,schedule);
  let wheelShift=0;
  canvas.addEventListener("wheel",event=>{
    const e=read(event);
    if (e.x!==mouse?.x || e.y!==mouse?.y) hover=mouse=e;
    if (!event.ctrlKey && !event.metaKey) {
      wheelShift=e.mods & 2;
      return;
    }
    // A pinch on a trackpad comes as a wheel with Ctrl. It zooms instead of scrolling.
    event.preventDefault();
    zoom={mods:e.mods,y:(zoom?.y || 0)-event.deltaY*(event.deltaMode===1 ? 384 : 16)};
    schedule();
  },{passive:false});
  menu.onpointerdown=e=>e.preventDefault();
  menu.onclick=async e=>{
    const command=e.target.dataset.key;
    if (!command) return;
    if (command==="v") {
      try { host.clipboard=await navigator.clipboard.readText(); }
      catch { editor.focus(); return; }
    }
    send(EV.key,1,command.codePointAt(0));
    if (command!=="a") menu.hidden=true;
  };
  addEventListener("keydown",e=>{
    if (e.isComposing || composing || e.key==="Process" || e.keyCode===229) return;
    const cmd=e.metaKey || e.ctrlKey;
    if (cmd && e.key.toLowerCase()==="v") {
      // The browser pastes by itself, except for Ctrl+V on a Mac.
      if (mac && !e.metaKey) { e.preventDefault(); host.paste(); }
      return;
    }
    const key=keys[e.key] ?? ([...e.key].length===1 ? (cmd?e.key.toLowerCase():e.key).codePointAt(0) : 0);
    if (!key) return;
    e.preventDefault();
    clear();
    wheel.stop();
    touched=false;
    // Where nothing is being typed, Space is a key that can be held.
    if (!cmd && e.key===" " && !writing()) {
      if (!e.repeat) { held=true; send(EV.key,mods(e),32); aim(); }
      return;
    }
    // Letters are text only where something is written. Elsewhere they are shortcuts.
    if (!cmd && !keys[e.key] && writing()) commit(e.key);
    else send(EV.key,mods(e),key);
  });
  addEventListener("keyup",e=>{ if (e.key===" ") release_space(); });
  addEventListener("blur",release_space);
  addEventListener("paste",e=>{
    e.preventDefault(); clear();
    const file=Array.from(e.clipboardData.files).find(f=>f.type.startsWith("image/"));
    if (file) { host.importPhoto(file); return; }
    host.clipboard=e.clipboardData.getData("text/plain");
    send(EV.key,1,118);
  });
  // Keep the latest word in the native input for autocorrection and dictation.
  // An IME may rewrite its preedit many times. Apply the committed change once.
  function changed() {
    const next=editor.value;
    let prefix=0;
    while (prefix<typed.length && prefix<next.length && typed[prefix]===next[prefix]) prefix++;
    if (prefix && /[\uD800-\uDBFF]/.test(typed[prefix-1])) prefix--;
    for (const _ of typed.slice(prefix)) send(EV.key,0,127);
    commit(next.slice(prefix));
    typed=next;
    if (typed.length>128 || typed.includes("\n")) clear();
  }
  editor.onbeforeinput=e=>{
    if (composing || e.isComposing) return;
    if (e.inputType==="deleteContentBackward" && !editor.value) { e.preventDefault(); send(EV.key,0,127); }
    if (e.inputType==="insertLineBreak" || e.inputType==="insertParagraph") { e.preventDefault(); clear(); send(EV.key,0,13); }
  };
  editor.onblur=()=>host.save();
  editor.oncompositionstart=()=>{composing=true;};
  editor.oncompositionend=()=>{composing=false; changed();};
  editor.oninput=e=>{if (!e.isComposing && !composing) changed();};
  return gather;
}
