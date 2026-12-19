/* Ground-level navigation. Public coordinates are east, north, up in metres.
   The train clock and the walk clock are independent. */
(function () {
  'use strict';
  const { clamp } = WT;
  const sin = Math.sin, cos = Math.cos, pi = Math.PI;
  const angle = a => Math.atan2(sin(a),cos(a));
  const mix = (a,b,t) => a+(b-a)*t;
  const ease = (a,b,t) => mix(a,b,1-Math.exp(-t));
  const TAU=pi*2;
  function inside(x,y,ring) {
    let hit=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++) {
      const [x0,y0]=ring[j], [x1,y1]=ring[i];
      if((y0>y)!==(y1>y) && x < x0+(y-y0)*(x1-x0)/(y1-y0))hit=!hit;
    }
    return hit;
  }
  // A 20 cm ground grid, two bitfields and a second level for the east footbridge.
  class Ground {
    constructor(raw,campus) {
      const size=new DataView(raw).getUint32(0,true);
      const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(raw,4,size)));
      Object.assign(this,meta);
      const n=this.width*this.height;
      if(!n || 4+size+n*1.25!==raw.byteLength)throw Error('行走区域数据不完整');
      this.heightMap=new Uint8Array(raw,4+size,n);
      this.trees=new Uint8Array(raw,4+size+n,n/8);
      this.rail=new Uint8Array(raw,4+size+n+n/8,n/8);
      const [,a,b]=campus.bridge;
      this.a=a;this.length=Math.hypot(b[0]-a[0],b[1]-a[1]);
      this.ux=(b[0]-a[0])/this.length;this.uy=(b[1]-a[1])/this.length;
      this.plants=true;this.track=false;
    }
    grid(x,y) {
      const i=Math.floor((x-this.x)*this.scale),j=Math.floor((y-this.y)*this.scale);
      if(i<2||j<2||i>=this.width-2||j>=this.height-2)return -1;
      const n=i+j*this.width, m=1<<(n&7);
      if((this.plants && this.trees[n>>3]&m) || (this.track && this.rail[n>>3]&m))return -1;
      const z=this.heightMap[n];
      return z===255?-1:z*.01;
    }
    at(x,y,last=0) {
      // Historic gym: both 20-tread flights climb parallel to the façade.
      // The shared landing and the top steps rise above the 8-bit height map.
      if(x>-215.6 && x<-209.2 && y>350.5 && y<372.8) {
        const across=x+215.305, along=Math.abs(y-361.66);
        if(across>=3.19 && across<=5.30 && along<=10.76) {
          const i=clamp(Math.floor((along-3.4)/.357),0,20);
          return 3.63-i*(3.63-.15)/20;
        }
        if(along<3.11 && across>.77 && across<3.19 && last>3.05) {
          if(Math.hypot(across-2.391,along-2.58)<.61)return -1;
          return 3.63;
        }
        if (along>10.76 && across>=3.19 && across<=5.30) return .15;
      }
      if (x>274&&x<343&&y>1&&y<35) {
        const dx=x-this.a[0],dy=y-this.a[1];
        const along=dx*this.ux+dy*this.uy, side=dy*this.ux-dx*this.uy;
        let stair=-1;
        if(Math.abs(along)<1.72 && side>1.92)stair=side-2.2;
        else if(Math.abs(side)<1.72 && along>this.length+1.92)stair=along-this.length-2.2;
        if(stair>=0 && stair<41*.373) {
          const z=6.83-(Math.floor(stair/.373)+.5)*(6.83-.145)/41+.011;
          if(last>1 || z<2.2)return z;
        }
        if(last>4.8 && along>=-1.96 && along<=this.length+2.2 && Math.abs(side)<2.22)return 6.83;
      }
      return this.grid(x,y);
    }
    safe(x,y) {
      const z=this.at(x,y);
      if(z<0||z>.3)return false;
      for(let i=0;i<8;i++){
        const h=this.at(x+.5*cos(i*pi/4),y+.5*sin(i*pi/4),z);
        if(h<0||Math.abs(h-z)>.24)return false;
      }
      return true;
    }
    nearby(x,y,yaw,prefer=0) {
      // Search outwards along all building sides, starting from the current
      // approach. Spawn a little away from facades so the camera has room.
      x=clamp(x,this.x+2,this.x+this.width/this.scale-2);
      y=clamp(y,this.y+2,this.y+this.height/this.scale-2);
      for(let r=prefer;r<=110;r+=.52) {
        const count=r?Math.min(128,Math.ceil(r*8)):1;
        for(let i=0;i<count;i++) {
          const a=yaw+(i%2?-1:1)*Math.ceil(i*.5)*TAU/count;
          const X=x-r*sin(a),Y=y-r*cos(a);
          if(!this.safe(X,Y))continue;
          if(prefer && r<85 && !this.safe(X-1.75*sin(a),Y-1.75*cos(a)))continue;
          if(prefer && !this.safe(X+2.1*sin(a),Y+2.1*cos(a)))continue;
          return [X,Y,this.at(X,Y),prefer?a:yaw];
        }
      }
      return [-1.65,110.3,.05,0];
    }
  }

  // Rigid joint frames. Local axes are right, forward and up. The two-link
  // leg solver plants each sole for the contact half of the gait cycle.
  function root(heading,x,y,z) {
    const s=sin(heading),c=cos(heading);
    return new Float32Array([c,-s,0,0, s,c,0,0, 0,0,1,0, x,y,z,1]);
  }
  function joint(parent,x,y,z,pitch=0,yaw=0) {
    const m=new Float32Array(16);
    const a=sin(pitch),b=cos(pitch),c=cos(yaw),s=sin(yaw);
    for(let j=0;j<3;j++){
      const r=parent[j], f=parent[j+4], u=parent[j+8], v=s*r+c*f;
      m[j]=c*r-s*f;m[j+4]=b*v+a*u;m[j+8]=b*u-a*v;
      m[j+12]=parent[j+12]+r*x+f*y+u*z;
    }
    m[15]=1;
    return m;
  }
  function pose(w) {
    const power=w.power, phase=w.phase, run=w.runBlend;
    const lift=power*(.024+.023*run)*(1-cos(2*phase))*.5;
    const bob=.0027*sin(2*w.life);
    const origin=root(w.facing,w.x,w.y,w.floor);
    const hip=.913+lift-power*(.039+.038*run);
    const twist=sin(phase)*.104*power;
    const body=joint(origin,.018*power*sin(phase),0,hip+bob,-.016-.072*power-.125*run*power,twist);
    const head=joint(body,0,.017,.555,.045+.045*power+.11*run*power,clamp(angle(w.yaw-w.facing),-.5,.5)*.38-twist);
    const rig=[body,head];
    for(const side of [-1,1]){
      const a=phase+(side<0?pi:0),u=a/TAU-Math.floor(a/TAU);
      const swing=u>.5?(u-.5)*2:0;
      const reach=(.285+.1*run)*power;
      const y=u<.5?reach*(1-4*u):-reach*cos(pi*swing);
      const up=(.116+.136*run)*sin(swing*pi)*power;
      const lengthA=.426,lengthB=.421;
      const fall=hip-.085-up, dist=clamp(Math.hypot(fall,y),.24,lengthA+lengthB-.001);
      const knee=Math.acos(clamp((dist*dist-lengthA*lengthA-lengthB*lengthB)/(2*lengthA*lengthB),-1,1));
      const angleA=Math.atan2(y,fall)+Math.atan2(lengthB*sin(knee),lengthA+lengthB*cos(knee));
      const thigh=joint(origin,side*.097,0,hip,angleA);
      const shin=joint(thigh,0,0,-lengthA,-knee);
      const shoe=joint(shin,0,0,-lengthB,knee-angleA-.34*power*sin(TAU*swing)+.07*power*sin(a));
      const arm=joint(body,.232*side,0,.352,-.11-cos(a)*power*(.37+.31*run)-.3*run*power);
      const hand=joint(arm,0,0,-.271,.32+.16*power+.79*run*power);
      rig.push(thigh,shin,shoe,arm,hand);
    }
    return rig;
  }

  WT.Walker=class {
    constructor(raw,data) {
      this.ground=new Ground(raw,data);
      this.zones=Object.entries(data.zones);
      this.stops=data.stops;
      this.keys=new Set();
      this.axis=[0,0]; this.running=false;
      this.first=false; this.yaw=0; this.tilt=-.114;
      this.zoomScale=1; this.fov=75; this.firstZoom=1;
      this.phase=0; this.power=0; this.runBlend=0; this.life=0;
      this.meters=0; this.steps=0;
    }
    layers(plants,rail) {
      this.ground.plants=plants;this.ground.track=rail;
      if(this.x!=null && this.ground.at(this.x,this.y,this.z)<0)this.place(this.x,this.y,this.yaw);
    }
    place(x,y,yaw,prefer=0) {
      this.stop();
      this.destination=null;
      this.wideEntrance=false;
      [this.x,this.y,this.z,this.yaw]=this.ground.nearby(x,y,yaw,prefer);
      this.facing=this.yaw;
      this.floor=this.z;this.tilt=this.first?0:-.114;this.boom=null;
      this.power=0;
    }
    landmark(item,data) {
      this.approach(item,data);
      this.destination={name:item.name,x:this.x,y:this.y};
    }
    approach(item,data) {
      const building = item.footprint ? item : data.buildings.find(b => b.id===item.building);
      if(building?.id===1 || /大礼堂/.test(item.name)){
        const porch=item.name.includes('门廊');
        this.place(porch&&this.ground.track ? 2.2 : 0, porch ? (this.ground.track ? 246 : 249.8) : 233, 0);
        this.tilt=this.first ? .15 : .032;
        return;
      }
      if(building?.id===12){ this.place(0,-11,0);return; }
      if(item.name.includes('百年鼎')){
        if(this.ground.track)this.place(54.25,83.65,Math.atan2(.75,6.35));
        else this.place(55,83.65,0);
        this.tilt=this.first ? .032:-.033;
        return;
      }
      if(item.name==='六朝松') {
        this.place(-268,409,Math.atan2(-15,23));this.tilt=this.first ? .09 : .02;return;
      }
      if(item.name==='南高路') { this.place(-75.5,206,Math.atan2(.5,11));return; }
      if(item.name==='梧桐之下') { this.place(-.5,165,Math.PI);return; }
      // Look towards the photographed entrance, not the building centroid.
      const entrance = {
        6: [-9.6,99.15,-39.74,102.04,.265,.152],
        30:[-193.45,361.66,-215.3,361.66,.195,.136],
        31:[-187,382,-172,395,.163,.059],
        112:[-587,223,-566,172,.51,.305],
        113:[-551,95,-530,148,.55,.32]
      }[building?.id];
      if(entrance){
        const [x,y,a,b,head,shoulder]=entrance;
        this.place(x,y,Math.atan2(a-x,b-y));
        this.yaw=this.facing=Math.atan2(a-this.x,b-this.y);
        this.tilt=this.first ? head : shoulder;
        this.wideEntrance=[112,113].includes(building.id);
        return;
      }
      if(item.name==='涌泉池'){this.place(0,184,0);return;}
      if(item.name.includes('天桥')){
        const g=this.ground; this.stop();
        this.x=g.a[0]+g.ux*7;this.y=g.a[1]+g.uy*7;
        this.z=this.floor=6.83;this.yaw=this.facing=Math.atan2(g.ux,g.uy);
        this.tilt=-.09;this.boom=null;this.power=0;
        return;
      }
      if(!building){this.place(...item.pos.slice(0,2),0);return;}
      // Prefer a view of a facade along the suggested viewing direction.
      // Sample the first footprint intersection as seen from each side.
      const [x,y]=building.pos;
      const yaw=Math.atan2(x-building.orbitEye[0],y-building.orbitEye[1]);
      const ring=building.footprint;
      const radius=Math.max(...ring.map(([a,b])=>Math.hypot(a-x,b-y)));
      let best=Infinity,pose=null;
      for(let i=0;i<44;i++){
        const a=yaw+(i%2?-1:1)*Math.ceil(i*.5)*TAU/44;
        const dx=sin(a),dy=cos(a);
        let r=radius+1;
        for(;r>0 && !inside(x-r*dx,y-r*dy,ring);r-=.56){}
        if(r<=0)continue;
        for(const distance of [13,10,16,8,19,6,23,4]){
          const X=x-(r+distance)*dx, Y=y-(r+distance)*dy;
          if(!this.ground.safe(X,Y)) continue;
          let free=0;
          while(free<6.3 && this.ground.grid(X-free*dx,Y-free*dy)>=0)free+=.42;
          if(free<2.2) continue;
          let front=0;
          while(front<distance-.4 && this.ground.grid(X+front*dx,Y+front*dy)>=0)front+=.34;
          if(front<2)continue;
          const score=Math.abs(angle(a-yaw))*5+Math.abs(distance-13)*.5+Math.max(0,distance-front-1)*2+(6.3-free)*2;
          if(score<best){best=score;pose=[X,Y,a];}
        }
        if(best<.5)break;
      }
      if(pose)this.place(...pose);
      else this.place(x,y,yaw,5);
      this.tilt=this.first ? .16 : .033;
    }
    area() {
      const region=this.zones.find(([,ring])=>inside(this.x,this.y,ring));
      if(this.destination && Math.hypot(this.x-this.destination.x,this.y-this.destination.y)<15)
        return (region?region[0]+' · ':'')+this.destination.name;
      let dist=60,name='';
      for(const p of this.stops) {
        const d=Math.hypot(this.x-p.pos[0],this.y-p.pos[1]);
        if(d<dist && !/俯瞰|绕行|升空|上空|门廊/.test(p.name)) {dist=d;name=p.name;}
      }
      return region?(region[0]+(name?' · '+name:'')):(this.z>3?'人行天桥':name || '校区周边');
    }
    toggleEye() {
      this.first=!this.first;
      this.tilt=clamp(this.tilt+(this.first ? .114 : -.114),-1.15,this.first?1.32:.36);
      this.boom=null;this.grip=null;
    }
    zoom(factor) {
      this.grip=null;
      if(this.first){
        this.firstZoom=clamp(this.firstZoom*(this.wideEntrance?1.15:1)/factor,.53,1.15);
        this.wideEntrance=false;
      }
      else this.zoomScale=clamp(this.zoomScale/factor,.67,1.8);
    }
    turn(drag) {
      this.grip=drag.session?.anchor?.depth ? drag : null;
      const [dx,dy]=WT.lookDelta(drag,this.fov,this.tilt);
      this.yaw=angle(this.yaw+dx);
      this.tilt=clamp(this.tilt+dy,-1.15,this.first?1.32:.63);
    }
    stop() {this.grip=null;this.keys.clear();this.axis=[0,0];this.moving=false;}
    slide(dx,dy) {
      const x=this.x+dx,y=this.y+dy;
      const h=this.ground.at(x,y,this.z);
      if(h<0 || Math.abs(h-this.z)>.255)return false;
      this.x=x;this.y=y;this.z=h;return true;
    }
    step(dt) {
      this.life+=dt;
      const has=k=>+this.keys.has(k);
      const turn=(has('arrowright')||has('e'))-(has('arrowleft')||has('q'));
      this.yaw=angle(this.yaw+turn*dt*1.76);
      let side=has('d')-has('a')+this.axis[0], f=(has('w')||has('arrowup'))-(has('s')||has('arrowdown'))+this.axis[1];
      const magnitude=Math.hypot(f,side), input=Math.min(1,magnitude);
      const sprint=!!(this.running||has('shift'));
      const speed=sprint?4.35:1.86;
      let traveled=0;
      if(input>.03 && dt>0) {
        const heading=this.yaw+Math.atan2(side,f);
        const stride=speed*dt*input;
        const n=Math.ceil(stride/.09),dx=sin(heading)*stride/n,dy=cos(heading)*stride/n;
        const x=this.x,y=this.y;
        for(let i=0;i<n;i++) {
          if(this.slide(dx,dy))continue;
          if(Math.abs(dx)>Math.abs(dy)){
            if(!this.slide(dx,0) || !dx)this.slide(0,dy);
          }else if(!this.slide(0,dy) || !dy)this.slide(dx,0);
        }
        traveled=Math.hypot(this.x-x,this.y-y);
        if(traveled>.00001){
          this.facing+=angle(heading-this.facing)*(1-Math.exp(-dt*17));
          this.meters+=traveled;
          this.phase=(this.phase+TAU*traveled/(sprint?2.68:1.44))%TAU;
        }
      }
      this.moving=traveled>.0001||!!turn;
      if(this.moving)this.grip=null;
      this.power=ease(this.power,Math.min(1,traveled/Math.max(dt,.001)/1.4),dt*22);
      this.runBlend=ease(this.runBlend,sprint?1:0,dt*10);
      this.floor=ease(this.floor,this.z,dt*23);
      this.dt=dt;
      return this.moving || this.power>.012 || Math.abs(this.z-this.floor)>.005;
    }
    camera(aspect,clearance=0) {
      const cp=cos(this.tilt), f=[sin(this.yaw)*cp,cos(this.yaw)*cp,sin(this.tilt)];
      const hfov=clamp(2*Math.atan(.412*aspect)*180/pi,48,91);
      this.fov=this.first?clamp(hfov*this.firstZoom*(this.wideEntrance?1.15:1),31,100):hfov;
      const out={forward:f,up:[0,0,1],fov:this.fov};
      if(this.first){
        out.eye=[this.x,this.y,this.floor+1.585];
        this.hidden=true;return out;
      }
      const arm=clamp(2.22*aspect/Math.tan(hfov*pi/360),3.1,7)*this.zoomScale;
      const vertical=Math.tan(hfov*pi/360)/aspect;
      const available=Math.max(.136,.5-clearance);
      const high=clamp(2*arm*vertical*available,.78,1.275);
      const pivot=[this.x,this.y,this.floor+high];
      let allowed=arm;
      for(let r=.14;r<arm+.09;r+=.105) {
        const x=this.x-f[0]*r,y=this.y-f[1]*r,z=pivot[2]-f[2]*r;
        const h=this.ground.at(x,y,this.z);
        if(h<0||z<Math.max(.22,h+.18)){allowed=Math.min(arm,Math.max(0,r-.32));break;}
      }
      // Snap inward at walls. Ease only the return arm, never the look input.
      this.boom=this.boom===null||allowed<this.boom?allowed:ease(this.boom,allowed,(this.dt||0)*10);
      this.hidden=this.boom<1.36;
      if(this.hidden)this.grip=null;
      if(this.grip) {
        // When a wall shortens the camera arm, the projection changes
        // even with a stationary pointer. Keep the same point under it.
        const d=this.grip,anchor=d.session.anchor;
        if(Math.abs((anchor.currentArm??anchor.arm)-this.boom)>.00001){
          const [da,dt]=WT.lookDelta({...d,from:d.to,nextArm:this.boom},this.fov,this.tilt);
          anchor.currentArm=this.boom;
          this.yaw=angle(this.yaw+da);
          this.tilt=clamp(this.tilt+dt,-1.15,.63);
          f[0]=sin(this.yaw)*cos(this.tilt); f[1]=cos(this.yaw)*cos(this.tilt); f[2]=sin(this.tilt);
        }
      }
      out.eye=this.hidden?[this.x,this.y,this.floor+1.585]:pivot.map((v,i)=>v-f[i]*this.boom);
      return out;
    }
    rig() {return this.hidden?null:pose(this);}
  };
})();
