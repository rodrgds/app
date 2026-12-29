// How a page moves on after the finger let go: the curve every Android list uses, in CSS pixels. A
// small flick stops soon and firmly, a hard one goes far.
const FRICTION = 9.80665*39.37*160*0.84*0.015, INFLEXION = 0.35, RATE = Math.log(0.78)/Math.log(0.9);
const SLOWEST = 50, FASTEST = 8000;

// The speed in px/s over the last moments of a touch, from [time, x, y] samples. A finger that rested
// before it lifted throws nothing.
export function speed(samples,now) {
  const last=samples.at(-1);
  if (!last || now-last[0]>40) return [0,0];
  const near=samples.filter(s=>last[0]-s[0]<=60);
  const n=near.length, t=near.reduce((a,s)=>a+s[0],0)/n;
  let below=0,x=0,y=0;
  for (const s of near) { below+=(s[0]-t)**2; x+=(s[0]-t)*s[1]; y+=(s[0]-t)*s[2]; }
  return below ? [1000*x/below,1000*y/below] : [0,0];
}

// Null when it is too slow to go on. Otherwise a function from milliseconds since the start to
// [x, y, still moving], how far it got.
export function fling(vx,vy) {
  const v=Math.hypot(vx,vy);
  if (v<SLOWEST) return null;
  const k=Math.min(v,FASTEST), l=Math.log(INFLEXION*k/FRICTION);
  const duration=1000*Math.exp(l/(RATE-1)), distance=FRICTION*Math.exp(RATE/(RATE-1)*l);
  return ms=>{
    const at=Math.min(1,Math.max(0,ms/duration));
    // The curve gives time and way by a third value, so find the one that belongs to this time.
    let low=0,high=1;
    for (let i=0;i<24;i++) {
      const u=(low+high)/2, w=3*u*(1-u);
      if (w*((1-u)*0.5*INFLEXION+u*INFLEXION)+u*u*u<at) low=u; else high=u;
    }
    const u=(low+high)/2, way=distance*(at===1 ? 1 : 3*u*(1-u)*((1-u)*0.5+u)+u*u*u);
    return [way*vx/v,way*vy/v,at<1];
  };
}
