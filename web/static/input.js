import {EV} from "./abi.js";
const keys = {Tab:9,Enter:13,Escape:27,Backspace:127,ArrowUp:63232,ArrowDown:63233,ArrowLeft:63234,ArrowRight:63235,Delete:63272,Home:63273,End:63275,PageUp:63276,PageDown:63277};
const mods = e => (e.metaKey?1:0)|(e.shiftKey?2:0)|(e.altKey?4:0)|(e.ctrlKey?8:0);
export function input(canvas,send,host,frame,ui) {
  const editor = document.querySelector("textarea");
  const point = (e,kind) => send(kind,mods(e),e.offsetX*16,e.offsetY*16);
  canvas.onpointerdown = e=>{ e.preventDefault(); canvas.setPointerCapture(e.pointerId); point(e,EV.down); };
  canvas.onpointermove = e=>point(e,EV.move);
  canvas.onpointerup = e=>{ point(e,EV.up); if (host.typing || frame().focusValue !== null) editor.focus({preventScroll:true}); else editor.blur(); };
  canvas.onpointercancel = ()=>send(EV.blur);
  canvas.addEventListener("wheel",e=>{
    e.preventDefault(); point(e,EV.move);
    const unit = e.deltaMode === 1 ? 384 : 16;
    send(EV.scroll,mods(e),-e.deltaX*unit,-e.deltaY*unit);
  },{passive:false});
  addEventListener("keydown",e=>{
    if (e.isComposing || e.key === "Process") return;
    const cmd=e.metaKey || e.ctrlKey;
    if (cmd && e.key.toLowerCase() === "v") return;
    const key = keys[e.key] ?? ([...e.key].length === 1 ? (cmd ? e.key.toLowerCase() : e.key).codePointAt(0) : 0);
    if (!key) return;
    e.preventDefault();
    if (!cmd && !keys[e.key]) { host.text = e.key; send(104); }
    else send(EV.key,mods(e),key);
  });
  addEventListener("paste",e=>{
    e.preventDefault(); host.clipboard=e.clipboardData.getData("text/plain"); send(EV.key,1,118);
  });
  editor.oninput = e=>{
    if (e.isComposing) return;
    if (e.inputType === "deleteContentBackward") send(EV.key,0,127);
    else { host.text = editor.value; send(104); }
    editor.value="";
  };
}
