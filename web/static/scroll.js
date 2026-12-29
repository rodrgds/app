// The mouse wheel and the trackpad scroll a real element behind the canvas, so the browser gives them
// its own easing and momentum, the same as on any website. Nothing in it moves: each frame reads how
// far it went and hands that to the app.
const MIDDLE = 100000;

export function scroller(box,moved) {
  let x=0, y=0, timer;
  function park() {
    timer=0;
    box.scrollTo({left:MIDDLE,top:MIDDLE,behavior:"instant"});
    x=box.scrollLeft; y=box.scrollTop;
  }
  box.classList.add("wheel");
  park();
  box.addEventListener("scroll",()=>{
    if (box.scrollLeft===x && box.scrollTop===y) return;
    moved();
    // Back to the middle once it rests. In the middle of a movement that would cut it short.
    clearTimeout(timer);
    timer=setTimeout(park,400);
  },{passive:true});
  return {
    // How far the page went since the last call, in CSS pixels.
    take() {
      const dx=box.scrollLeft-x, dy=box.scrollTop-y;
      x+=dx; y+=dy;
      return [dx,dy];
    },
    // Typing or a click ends a scroll that still runs, or it would carry on after a jump.
    stop() { if (timer) { clearTimeout(timer); park(); } }
  };
}
