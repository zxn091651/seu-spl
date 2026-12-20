/* 三维相机：环绕观察的状态与过渡，以及鼠标、触屏手势。坐标为东、北、上（米）。 */
(function () {
  'use strict';
  const { clamp } = WT;
  const rad = Math.PI / 180;

  /* 水平视角随画幅调整：竖屏收窄，超宽屏放宽 */
  WT.fitFov = (fov, aspect) => {
    const k = aspect < 1 ? 0.72 : aspect < 1.3 ? 0.86 : aspect > 2 ? 1.1 : 1;
    return clamp(fov * k, 20, 120);
  };

  WT.pose = (eye, target, fov) => {
    const d = [target[0] - eye[0], target[1] - eye[1], target[2] - eye[2]];
    const dist = Math.hypot(...d) || 1;
    return { target: target.slice(), dist, yaw: Math.atan2(d[0], d[1]), pitch: Math.asin(clamp(-d[2] / dist, -1, 1)), fov };
  };

  // All angles use the same horizontal FOV and CSS pixel coordinates as
  // Stage.project. Store the initial attitude per gesture, so that one
  // coalesced event and many short events give the same angle.
  function axisDelta(drag, f, pitch) {
    const {from,to,start=from,speed=1,session={}}=drag;
    if (session.pitch == null) session.pitch=pitch;
    const a=Math.sin(session.pitch), b=Math.cos(session.pitch);
    // Aim at the original ray through (centre + displacement) independently
    // of where the press began. This also keeps diagonal strokes calibrated
    // when the initial view is tilted up at a facade.
    const angles=point=>{
      const x=(point[0]-start[0])*speed/f, y=(start[1]-point[1])*speed/f;
      const z=b-y*a;
      // Keep the horizon upright when dragging past the zenith.
      return [Math.atan2(x,Math.max(.18,z)), Math.atan2(a+b*y,Math.hypot(x,Math.max(0,z)))];
    };
    const p=angles(from),q=angles(to);
    return [q[0]-p[0],q[1]-p[1]];
  }
  WT.lookDelta = (drag, fov, pitch) => {
    const { w, h, speed=1, start=drag.from } = drag;
    const f = .5 * w / Math.tan(.5 * rad * fov);
    // In look mode a rightward drag turns right anywhere on screen.
    if (drag.mode==='look') return axisDelta(drag,f,pitch);
    // In grab mode preserve the world ray under the initial contact.
    const scaled = point => point.map((n,i)=>start[i]+speed*(n-start[i]));
    const from=scaled(drag.from), to=scaled(drag.to);
    const imageRay = ([x,y]) => [(x-w*.5)/f,(h*.5-y)/f];
    let ray=imageRay;
    const anchor=drag.session?.anchor;
    if(anchor?.depth && anchor.arm>0) {
      // Reproject about the avatar's pivot. Intersect each cursor ray
      // with the sphere through the picked point centred on that pivot.
      // For very close foreground objects limit parallax magnification.
      const B=anchor.arm, Z=Math.max(2*B,anchor.depth);
      const [a,b]=imageRay(start), radius2=(Z-B)**2+Z*Z*(a*a+b*b);
      ray=(p,arm)=>{
        const [x,y]=imageRay(p), r=x*x+y*y;
        const q=arm??anchor.currentArm??B;
        const depth=(q+Math.sqrt(Math.max(0,radius2+r*(radius2-q*q))))/(1+r);
        const ratio=depth/Math.max(depth/2.6,depth-q);
        return [x*ratio,y*ratio];
      };
    }
    const [u,v] = ray(from), [x,y] = ray(to,drag.nextArm);
    const a = Math.sin(pitch), b = Math.cos(pitch);
    const altitude = (a + v * b) / Math.hypot(1,u,v);
    const t = Math.asin(clamp(altitude * Math.hypot(1,x,y) / Math.hypot(1,y), -1, 1));
    const tiltA = t - Math.atan(y), tiltB = Math.sign(t)*Math.PI - t - Math.atan(y);
    const tilt = Math.abs(tiltA-pitch) <= Math.abs(tiltB-pitch) ? tiltA : tiltB;
    // Near a pole there may be no solution with a horizontal horizon.
    // Limit the angular rate instead of switching branches or rolling.
    const d = Math.atan2(u, b - v*a) - Math.atan2(x, Math.cos(tilt) - y*Math.sin(tilt));
    const cap = 1.65 * Math.hypot(u-x, v-y);
    return [clamp(Math.atan2(Math.sin(d), Math.cos(d)), -cap, cap), clamp(tilt-pitch, -cap, cap)];
  };
  WT.OrbitCam = class {
    constructor(onChange) {
      this.onChange = onChange;
      this.pose = WT.pose([-1.65, 110.3, 1.45], [0.37, 266, 10.88], 58);
      this.tween = null;
    }
    camera(aspect, rawFov) {
      const p = this.pose, c = Math.cos(p.pitch);
      const dir = [Math.sin(p.yaw) * c, Math.cos(p.yaw) * c, -Math.sin(p.pitch)];
      const eye = p.target.map((v, i) => v - dir[i] * p.dist);
      eye[2] = Math.max(1.2, eye[2]);
      return { eye, target: p.target.slice(), up: [0, 0, 1], fov: rawFov ? p.fov : WT.fitFov(p.fov, aspect) };
    }
    limit() {
      const p = this.pose;
      p.dist = clamp(p.dist, 8, 1900);
      const low = Math.asin(clamp((1.3 - p.target[2]) / p.dist, -0.45, 0.9));
      p.pitch = clamp(p.pitch, low, 87 * rad);
      p.target[0] = clamp(p.target[0], -750, 750);
      p.target[1] = clamp(p.target[1], -380, 660);
    }
    look(drag, north = false) {
      this.tween = null;
      const p = this.pose, aspect = drag.w / drag.h;
      const c = this.camera(aspect);
      const [dx,dy] = north ? [0,0] : WT.lookDelta(drag, c.fov, -p.pitch);
      p.yaw = north ? -.058 : p.yaw + dx;
      p.pitch = clamp(p.pitch - dy, -1.39, 1.39);
      const k = Math.cos(p.pitch) * p.dist;
      p.target = [c.eye[0]+k*Math.sin(p.yaw), c.eye[1]+k*Math.cos(p.yaw), c.eye[2]-p.dist*Math.sin(p.pitch)];
      this.onChange();
    }
    rotate(drag) {
      this.tween = null;
      const p = this.pose;
      // Orbit a chosen building, never a distant point on the horizon.
      const f=.5*drag.w/Math.tan(WT.fitFov(p.fov,drag.w/drag.h)*rad/2);
      const [yaw,elevation]=axisDelta(drag,f,-p.pitch);
      const sign=drag.mode==='look'?1:-1;
      p.yaw+=sign*yaw;
      p.pitch-=sign*elevation;
      this.limit();
      this.onChange();
    }
    hit(point, w, h) {
      const p = this.pose, c = this.camera(w/h);
      const f = .5*w / Math.tan(.5*rad*c.fov);
      const x=(point[0]-.5*w)/f, y=(.5*h-point[1])/f;
      const s=Math.sin(p.yaw), r=Math.cos(p.yaw), a=Math.sin(p.pitch), b=Math.cos(p.pitch);
      const k = (c.eye[2] - p.target[2]) / Math.max(.12,a-y*b);
      return [c.eye[0]+(s*(b+y*a)+x*r)*k, c.eye[1]+(r*(b+y*a)-x*s)*k];
    }
    pan(drag, ground) {
      this.tween = null;
      const p = this.pose;
      const {from,to,w,h} = drag;
      if (ground) {
        const a = this.hit(from,w,h), b = this.hit(to,w,h);
        p.target[0] += a[0]-b[0];
        p.target[1] += a[1]-b[1];
        this.limit();
      } else {
        const k = 2 * Math.min(p.dist, 10+1.25*this.camera(w/h).eye[2]) * Math.tan(WT.fitFov(p.fov,w/h)*rad/2) / w;
        const dx = (to[0]-from[0])*k, dy = (to[1]-from[1])*k;
        const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
        p.target[0] += -c*dx + s*dy;
        p.target[1] += s*dx + c*dy;
      }
      this.onChange();
    }
    zoom(factor, orbit = true, drag) {
      this.tween = null;
      const p = this.pose;
      if (orbit) {
        const a = drag && this.hit(drag.to, drag.w, drag.h);
        p.dist /= factor;
        this.limit();
        if (a) {
          const b = this.hit(drag.to, drag.w, drag.h);
          p.target[0] += a[0]-b[0];
          p.target[1] += a[1]-b[1];
          this.limit();
        }
      } else {
        p.fov = clamp(2*Math.atan(Math.tan(p.fov*rad/2)/factor)/rad, 25, 100);
      }
      this.onChange();
    }
    moveTo(pose, instant) {
      if (instant || WT.reduced()) {
        this.tween = null;
        this.pose = { ...pose, target: pose.target.slice() };
      } else {
        const from = { ...this.pose, target: this.pose.target.slice() };
        const turn = Math.atan2(Math.sin(pose.yaw - from.yaw), Math.cos(pose.yaw - from.yaw));
        this.tween = { from, to: pose, turn, start: 0 };
      }
      this.onChange();
    }
    /* 返回过渡是否仍在进行 */
    step(ts) {
      const w = this.tween;
      if (!w) return false;
      if (!w.start) w.start = ts;
      const k = clamp((ts - w.start) / 950, 0, 1);
      const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const mix = (a, b) => a + (b - a) * e;
      this.pose = {
        target: w.from.target.map((v, i) => mix(v, w.to.target[i])),
        dist: Math.exp(mix(Math.log(w.from.dist), Math.log(w.to.dist))),
        yaw: w.from.yaw + w.turn * e,
        pitch: mix(w.from.pitch, w.to.pitch),
        fov: mix(w.from.fov, w.to.fov)
      };
      if (k >= 1) this.tween = null;
      return true;
    }
  };

  /* 手势：单指旋转，右键 / Shift / 双指平移，捏合与滚轮缩放，轻点与双击 */
  WT.gestures = (node, on, labels) => {
    const pts = new Map();
    let moved = 0, multi = false, started = 0, lastTap = null, panning = false;
    let hover = null, edge = null, edgeRaf = 0;
    const segment = (from, to) => ({from, to, w: node.clientWidth, h: node.clientHeight});
    let down, active = false, session = {}, marker = null;
    const at = e => { const r = node.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const edgeFactor = p => {
      if (matchMedia('(pointer: fine)').matches) return [0, 0];
      const w=node.clientWidth,h=node.clientHeight;
      const margin=Math.min(96,Math.max(38,Math.min(w,h)*.08));
      return [
        p[0]<margin ? -(margin-p[0])/margin : p[0]>w-margin ? (p[0]-w+margin)/margin : 0,
        p[1]<margin ? -(margin-p[1])/margin : p[1]>h-margin ? (p[1]-h+margin)/margin : 0
      ];
    };
    const stopEdge = () => {
      edge=null;
      if(edgeRaf){cancelAnimationFrame(edgeRaf);edgeRaf=0;}
    };
    const edgeFrame = () => {
      edgeRaf=0;
      if(document.pointerLockElement===node){edge=null;return;}
      if(!edge || pts.size) return;
      const [x,y]=edgeFactor(edge.p);
      if(!x && !y)return;
      const cx=edge.w*.5,cy=edge.h*.5,pixels=4.2;
      on.hover?.({from:[cx,cy],to:[cx+x*pixels,cy+y*pixels],w:edge.w,h:edge.h,hover:true,edge:true,mode:'look'});
      edgeRaf=requestAnimationFrame(edgeFrame);
    };
    const updateEdge = p => {
      const w=node.clientWidth,h=node.clientHeight,[x,y]=edgeFactor(p);
      edge={p,w,h};
      if((x||y) && !edgeRaf)edgeRaf=requestAnimationFrame(edgeFrame);
      else if(!x&&!y && edgeRaf){cancelAnimationFrame(edgeRaf);edgeRaf=0;}
    };
    node.addEventListener('contextmenu', e => e.preventDefault());
    const begin=e=>{
      if (!pts.size) marker=e.target.closest('#labels button');
      if (marker) e.preventDefault();
      node.setPointerCapture(e.pointerId);
      if (!pts.size) { stopEdge(); hover = null; session = {}; down = at(e); active = false; moved = 0; multi = false; started = e.timeStamp; panning = e.button > 0 || e.shiftKey; }
      pts.set(e.pointerId, at(e));
      on.start();
    };
    node.addEventListener('pointerdown',begin);
    labels?.addEventListener('pointerdown',begin);
    // Touch browsers may dispatch a compatibility click at the original
    // label even after capture has moved to the scene. A tap is already
    // resolved by end(); let keyboard and programmatic clicks through.
    labels?.addEventListener('click',e=>{
      if(e.isTrusted && e.detail>0) e.stopImmediatePropagation();
    },true);
    labels?.addEventListener('contextmenu',e=>e.preventDefault());
    const move = e => {
      if(document.pointerLockElement===node) return;
      const old = pts.get(e.pointerId);
      const p = at(e);
      if (!old) {
        // Desktop pointing is a continuous look control. Touch still waits
        // for a contact and drag, while a mouse can turn the camera simply
        // by moving over the scene without holding a button.
        if (e.pointerType === 'mouse' && e.buttons === 0 && !pts.size) {
          updateEdge(p);
          if (!hover) { hover = p; return; }
          const from = hover;
          hover = p;
          if (Math.hypot(p[0] - from[0], p[1] - from[1]) > .01)
            on.hover?.({ ...segment(from, p), hover: true, mode: 'look' });
        } else { hover = null; stopEdge(); }
        return;
      }
      moved += Math.hypot(p[0] - old[0], p[1] - old[1]);
      if (pts.size === 1) {
        pts.set(e.pointerId, p);
        if (!active && !multi && moved < (e.pointerType === 'mouse' ? .5 : 2)) return;
        node.classList.add('dragging');
        const drag=segment(active || multi ? old : down,p);
        drag.start=down;
        drag.session=session;
        (panning ? on.pan : on.rotate)(drag);
        active = true;
      } else {
        multi = true;
        const before = [...pts.values()].slice(0, 2);
        pts.set(e.pointerId, p);
        const after = [...pts.values()].slice(0, 2);
        const span = v => Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]) || 1;
        const center = v => [(v[0][0]+v[1][0])*.5,(v[0][1]+v[1][1])*.5];
        const motion = segment(center(before),center(after));
        on.pan(motion, true);
        on.zoom(span(after) / span(before),motion);
      }
    };
    node.addEventListener('pointermove', move);
    node.addEventListener('pointerleave', () => { if (!pts.size) { hover = null; stopEdge(); } });
    const end = e => {
      const last=pts.get(e.pointerId);
      if(!last)return;
      // Some browsers coalesce a final move into pointerup.
      if(e.type==='pointerup' && !multi && pts.size===1){
        const p=at(e);
        if(p[0]!==last[0] || p[1]!==last[1])move(e);
      }
      pts.delete(e.pointerId);
      if (e.pointerType === 'mouse') { hover = at(e); updateEdge(hover); }
      if (pts.size) { down=[...pts.values()][0]; session={}; return; }
      node.classList.remove('dragging');
      on.end();
      if (e.type !== 'pointerup' || active || multi || moved > 7 || e.timeStamp - started > 600 || e.button > 0) { lastTap=null;return; }
      const p = at(e);
      if (marker) { lastTap=null;marker.click();return; }
      const double = lastTap && e.timeStamp - lastTap.time < 380 && Math.hypot(p[0] - lastTap.p[0], p[1] - lastTap.p[1]) < 32;
      lastTap = double ? null : { time: e.timeStamp, p };
      (double ? on.double : on.tap)(p[0], p[1]);
    };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
    node.addEventListener('lostpointercapture', end);
    window.addEventListener('blur', () => {
      hover = null;
      stopEdge();
      if (!pts.size) return;
      pts.clear(); active = false; lastTap = null; node.classList.remove('dragging'); stopEdge(); on.end();
    });
    const wheel=e=>{
      e.preventDefault();
      on.zoom(Math.exp(clamp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0014),-.62,.62)),segment(at(e),at(e)));
    };
    for(const target of [node,labels]) target?.addEventListener('wheel',wheel,{passive:false});
  };
})();
