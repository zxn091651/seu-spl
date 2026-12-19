/* Run with Node from the project root. Uses the actual browser camera functions. */
const assert=require("node:assert/strict");
globalThis.WT={clamp:(n,a,b)=>Math.min(b,Math.max(a,n))};
require("../site/js/explore-camera.js");
const dot=(a,b)=>a.reduce((sum,x,i)=>sum+x*b[i],0);
const add=(p,v,k=1)=>p.map((x,i)=>x+k*v[i]);
const norm=a=>Math.hypot(...a);
const unit=v=>v.map(x=>x/norm(v));
const cross=([a,b,c],[x,y,z])=>[b*z-c*y,c*x-a*z,a*y-b*x];
function lens(camera,W,H) {
  const {eye,fov}=camera, f=.5*W/Math.tan(fov*Math.PI/360);
  const front=unit(add(camera.target,eye,-1)),right=unit(cross(front,[0,0,1])),up=cross(right,front);
  return {
    eye,front,
    ray:([x,y])=>add(add(front,right,(x-W*.5)/f),up,(H*.5-y)/f),
    pixel:v=>[W*.5+dot(right,v)*f/dot(front,v),H*.5-dot(up,v)*f/dot(front,v)]
  };
}
function close(actual,expected,msg,tol=.001) {
  const distance=norm(add(actual,expected,-1));
  assert(distance<tol,msg+" error "+distance+" ("+actual+" vs "+expected+")");
}
let cases=0;
for(const [w,h] of [[1920,1080],[1440,900],[390,844],[844,390],[320,568]]){
  for(const speed of [.5,1,2])for(const mode of ['grab','look'])for(const steps of [1,7,48]){
    for(const [x,y] of [[.5,.5],[.24,.38],[.72,.59]])for(const [dx,dy] of [[1,0],[0,-29],[62,33],[-47,28],[-52,-19]]){
      const cam=new WT.OrbitCam(()=>{});
      const start=[w*x,h*y], delta=[dx,dy],session={};
      const init=lens(cam.camera(w/h),w,h);
      const pixel=add(start,delta,speed);
      const press=init.ray(start);
      for(let i=0;i<steps;i++){
        cam.look({start,session,w,h,mode,speed,from:add(start,delta,i/steps),to:add(start,delta,(i+1)/steps)});
      }
      const out=lens(cam.camera(w/h),w,h);
      close(init.eye,out.eye,'Eye position',1e-8);
      if(mode==='grab')close(out.pixel(press),pixel,'Stationary scenery');
      else close(init.pixel(out.front),add([w/2,h/2],delta,speed),'Direction of view');
      cases++;
    }
  }
  const map=new WT.OrbitCam(()=>{});
  map.pose=WT.pose([0,-660,865],[0,130,0],73);
  const from=[w*.42,h*.45],to=[w*.51,h*.49];
  const q=map.hit(from,w,h);
  map.pan({w,h,from,to},true);
  close(map.hit(to,w,h),q,'Map pan');
}
console.log('Camera passed',cases,'drags and 5 map views');
