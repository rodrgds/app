import {EV, ROLE} from "./abi.js";

const keys = {Tab:9,Enter:13,Escape:27,Backspace:127,ArrowUp:63232,ArrowDown:63233,ArrowLeft:63234,ArrowRight:63235,Delete:63272,Home:63273,End:63275,PageUp:63276,PageDown:63277};
const mods = e => (e.metaKey || e.ctrlKey ? 1:0)|(e.shiftKey?2:0)|(e.altKey?4:0);
const precise = 0x00400000;

export function input(canvas,send,host,frame) {
  const editor = document.querySelector("textarea"), menu=document.querySelector("nav");
  const point = (e,kind) => send(kind,mods(e),e.offsetX*16,e.offsetY*16);
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const pointers = new Map();
  let coasting, animating, stretch=0, composing=false, typed="";
  const clear=()=>{ typed=editor.value=""; };
  function commit(text) {
    if (text) { host.text=text; send(104); }
  }
  function focus() {
    const f=frame();
    if (host.typing || f.focusValue !== null || f.controls.some(c=>c.id===f.focus && c.role===ROLE.textField)) editor.focus({preventScroll:true});
    else editor.blur();
  }
  function animate() { animating=0; send(); }
  function touch(e,state,kind) {
    if (host.exports.rgo_pointer(host.handle,e.pointerId,kind,e.offsetX,e.offsetY,kind===5?performance.now():e.timeStamp)) {
      if (state.holding) { send(EV.blur); state.holding=false; }
      state.used=true;
      if (!animating) animating=requestAnimationFrame(animate);
    }
    return state.used;
  }
  function scroll(dx,dy,dragging) {
    const before=frame().runs;
    const after=send(EV.scroll,precise,dx*16,dy*16).runs;
    const moved=before.length!==after.length || after.some((r,i)=>r.y!==before[i].y || r.x!==before[i].x);
    if (!moved && dragging && !reduced.matches && Math.abs(dy)>1) {
      stretch=Math.max(-36,Math.min(36,stretch+dy*.28));
      canvas.style.transform="translateY("+stretch+"px)";
    }
    return moved;
  }
  function release() {
    if (!stretch) return;
    canvas.animate([{transform:"translateY("+stretch+"px)"},{transform:"none"}],{duration:210,easing:"ease-out"});
    stretch=0;
    canvas.style.transform="";
  }
  function coast({vx,vy}) {
    let last=performance.now();
    function glide(now) {
      const dt=Math.max(1,Math.min(32,now-last));
      last=now;
      const drag=Math.exp(-dt/280);
      vx*=drag; vy*=drag;
      if (Math.hypot(vx,vy)>.035 && scroll(vx*dt,vy*dt,false)) coasting=requestAnimationFrame(glide);
    }
    coasting=requestAnimationFrame(glide);
  }
  canvas.onpointerdown = e=>{
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    menu.hidden=true;
    clear();
    cancelAnimationFrame(coasting);
    if (e.pointerType!=="touch") { point(e,EV.down); return; }
    const s={x:e.offsetX,y:e.offsetY,at:e.timeStamp,vx:0,vy:0};
    pointers.set(e.pointerId,s);
    if (touch(e,s,1)) return;
    s.timer=setTimeout(()=>{
      if (s.used || s.drag || pointers.size!==1) return;
      navigator.vibrate?.(8);
      if (!touch(e,s,5) && host.typing) { s.holding=true; point(e,EV.down); }
    },460);
  };
  canvas.onpointermove = e=>{
    if (e.pointerType!=="touch") { point(e,EV.move); return; }
    const s=pointers.get(e.pointerId);
    if (!s || touch(e,s,2)) return;
    if (s.holding) { point(e,EV.move); return; }
    const dx=e.offsetX-s.x,dy=e.offsetY-s.y;
    if (!s.drag && Math.hypot(dx,dy)<6) return;
    clearTimeout(s.timer);
    if (!s.drag) { s.drag=true; point(e,EV.move); }
    const dt=Math.max(5,e.timeStamp-s.at);
    s.vx=.55*s.vx+.45*dx/dt; s.vy=.55*s.vy+.45*dy/dt;
    s.x=e.offsetX; s.y=e.offsetY; s.at=e.timeStamp;
    scroll(dx,dy,true);
  };
  function finish(e,cancel) {
    if (e.pointerType!=="touch") {
      if (cancel) send(EV.blur); else { point(e,EV.up); focus(); }
      return;
    }
    const s=pointers.get(e.pointerId);
    if (!s) return;
    pointers.delete(e.pointerId);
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
      if (e.timeStamp-s.at<80 && !reduced.matches) coast(s);
      return;
    }
    if (!s.holding) point(e,EV.down);
    point(e,EV.up);
    focus();
    if (s.holding && host.typing) {
      menu.hidden=false;
      menu.style.top=Math.max(8,e.clientY-62)+"px";
    }
  }
  canvas.onpointerup=e=>finish(e,false);
  canvas.onpointercancel=e=>finish(e,true);
  canvas.onlostpointercapture=e=>{ if (pointers.has(e.pointerId)) finish(e,true); };
  canvas.addEventListener("wheel",e=>{
    e.preventDefault(); point(e,EV.move);
    const unit = e.deltaMode === 1 ? 384 : 16;
    send(EV.scroll,mods(e)|precise,-e.deltaX*unit,-e.deltaY*unit);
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
    if (cmd && e.key.toLowerCase()==="v") return;
    const key=keys[e.key] ?? ([...e.key].length===1 ? (cmd?e.key.toLowerCase():e.key).codePointAt(0) : 0);
    if (!key) return;
    e.preventDefault();
    clear();
    if (!cmd && !keys[e.key]) commit(e.key);
    else send(EV.key,mods(e),key);
  });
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
  editor.oncompositionstart=()=>{composing=true;};
  editor.oncompositionend=()=>{composing=false; changed();};
  editor.oninput=e=>{if (!e.isComposing && !composing) changed();};
}
