/* Sipailou WebGL 2 model. Local coordinates east, north, up in metres.
 * This module has no UI, storage, animation loop or control bindings. */
(function (host) {
  'use strict';
  const pi = Math.PI, rad = pi/180;
  const clamp = (v,a,b) => Math.min(b, Math.max(a, v));
  const add = (a,b,k=1) => [a[0]+b[0]*k,a[1]+b[1]*k,a[2]+b[2]*k];
  const sub = (a,b) => add(a,b,-1);
  const dot = (a,b) => a[0]*b[0]+a[1]*b[1]+a[2]*b[2];
  const scale = (v,k) => [v[0]*k,v[1]*k,v[2]*k];
  const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
  const norm = v => scale(v,1/(Math.hypot(...v)||1));
  const lerp = (a,b,t) => a.map((x,i)=>x+(b[i]-x)*t);
  const upAxis = [0,0,1];
  const identity = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
  const affine = (r,f,u,c) => new Float32Array([...r,0,...f,0,...u,0,...c,1]);
  function matrix(rows) {
    const a=new Float32Array(16);
    for(let k=0;k<4;k++) for(let i=0;i<4;i++) a[k+i*4]=rows[k][i];
    return a;
  }
  function line(v,p,b=0) {return [v[0],v[1],v[2],b-dot(v,p)];}
  function lens(camera,aspect) {
    const eye=camera.eye;
    const forward=norm(camera.forward || sub(camera.target,eye));
    const r=norm(cross(forward,camera.up||upAxis)),u=norm(cross(r,forward));
    const fov=clamp(camera.fov || 65,10,133);
    const w=Math.tan(rad*fov/2), h=w/aspect;
    const a=clamp(eye[2]*.008,.161,4), b=4100;
    return {eye,r,u,forward,w,h, mvp:matrix([
      line(scale(r,1/w),eye),line(scale(u,1/h),eye),
      line(scale(forward,(a+b)/(b-a)),eye,2*a*b/(a-b)),line(forward,eye)
    ]),corners:[...scale(r,w),...scale(u,h),...forward]};
  }
  function lightSpace(sun) {
    const r=norm(cross(upAxis,sun)),u=cross(sun,r),p=[0,154,6];
    return matrix([line(scale(r,1/660),p),line(scale(u,1/690),p),
      line(scale(sun,-1/1090),p),[0,0,0,1]]);
  }
  function trackFrame(data,s) {
    const a=data.track;
    const x=clamp(s/data.distance,0,1)*(a.length-1);
    const i=Math.min(Math.floor(x),a.length-2),v=lerp(a[i],a[i+1],x-i);
    const p=v.slice(0,3);
    const prev=norm(sub(a[i+1],a[Math.max(0,i-1)]));
    const next=norm(sub(a[Math.min(i+2,a.length-1)],a[i]));
    const f=norm(lerp(prev,next,x-i));
    const r=norm(cross(f,v.slice(3)));
    const u=cross(r,f);
    return {p,f,u,r,transform:affine(r,f,u,p)};
  }
  function frameAt(data,t) {
    const a=data.frames;
    const q=clamp(t*data.sampleRate,0,a.length-1);
    const i=Math.min(Math.floor(q),a.length-2);
    // No interpolation across the cut from the portico to the avenue.
    const v=lerp(a[i],a[i+1],t<158.25 && (i+1)/data.sampleRate>=158.25?0:q-i);
    return {eye:v.slice(0,3),forward:norm(v.slice(3,6)),up:norm(v.slice(6,9)),fov:v[9],distance:v[10]};
  }
  function cameraAt(data,t,mode='pov',focus=null) {
    const c=frameAt(data,t);
    const rail=trackFrame(data,c.distance);
    c.car=rail.transform;
    if(mode==='chase' && t<154) {
      const before=trackFrame(data,Math.max(0,c.distance-5.42));
      const shift=Math.max(0,5.42-c.distance);
      c.eye=add(add(before.p,before.u,2.92),before.f,-shift);
      const point=add(add(rail.p,rail.u,1.13),rail.f,1.51);
      c.forward=norm(sub(point,c.eye));
      c.up=norm(lerp(upAxis,before.u,.59));
      c.fov=67;
      if(t>151.5){
        // Glide from the chase boom to the rider's eye as the train brakes.
        const to=frameAt(data,t),t0=clamp((t-151.5)/2.5,0,1),w=t0*t0*(3-2*t0);
        c.eye=lerp(c.eye,to.eye,w);
        c.forward=norm(lerp(c.forward,to.forward,w));
        c.up=norm(lerp(c.up,to.up,w));
        c.fov+=(to.fov-c.fov)*w;
      }
    }
    if(focus) {c.forward=norm(sub(focus,c.eye)); c.up=upAxis; c.fov=61;}
    return c;
  }
  function decode(raw) {
    const n=new DataView(raw).getUint32(0,true);
    const meta=JSON.parse(new TextDecoder().decode(new Uint8Array(raw,4,n)));
    return meta.map(a=>{
      const b=4+n+a.offset;
      const src=new Uint8Array(raw,b,a.length), vc=a.v, ic=a.n, step=vc<65536?2:4;
      if(a.length!==vc*18+step*ic)throw Error('模型数据长度异常');
      const vertices=new Uint8Array(vc*18);
      for(let k=0;k<18;k++) for(let j=0;j<vc;j++) vertices[j*18+k]=src[k*vc+j];
      const indices=step===2?new Uint16Array(ic):new Uint32Array(ic);
      let acc=0;
      for(let i=0,j=vc*18;i<ic;i++,j++) {
        let v=src[j]+(src[j+ic]<<8);
        if(step===4)v|=(src[j+2*ic]<<16)|(src[j+3*ic]<<24);
        acc=step===2?(acc+v)&65535:(acc+v)>>>0;
        indices[i]=acc;
      }
      return {a,vertices,indices};
    });
  }
  function visible(view,x,y,z,rr) {
    const {eye:e,forward:f,r,u,w,h}=view;
    x-=e[0]; y-=e[1]; z-=e[2];
    const d=f[0]*x+f[1]*y+f[2]*z;
    if(d < -rr) return false;
    return Math.abs(x*r[0]+y*r[1]+z*r[2])<d*w+rr*(1+w) &&
           Math.abs(x*u[0]+y*u[1]+z*u[2])<d*h+rr*(1+h);
  }
  // Keep continuous surfaces at a distance on CPU-backed implementations.
  // Build a second index range only. Both ranges share the same vertices.
  function distantIndices(a,vertices,indices) {
    if(a.lod || !['site','rail','city','east','paths'].includes(a.kind))return;
    const v=new Uint16Array(vertices.buffer,vertices.byteOffset,vertices.length/2);
    const sx=a.size[0]/65535,sy=a.size[1]/65535,sz=a.size[2]/65535;
    const out=new indices.constructor(indices.length);
    const area={site:4.55,rail:.088,city:8.2,paths:.91,east:1.1}[a.kind];
    let n=0;
    for(let i=0;i<indices.length;i+=3) {
      const o=9*indices[i],u=9*indices[i+1],w=9*indices[i+2];
      const x=(v[u]-v[o])*sx,y=(v[u+1]-v[o+1])*sy,z=(v[u+2]-v[o+2])*sz;
      const r=(v[w]-v[o])*sx,s=(v[w+1]-v[o+1])*sy,t=(v[w+2]-v[o+2])*sz;
      const p=y*t-z*s,q=z*r-x*t,b=x*s-y*r;
      const mat=vertices[o*2+11],id=vertices[o*2+16];
      if(p*p+q*q+b*b<4*area*area && mat!==2 && mat!==4 && mat!==13 && id!==12 && id!==1)continue;
      out[n++]=indices[i];out[n++]=indices[i+1];out[n++]=indices[i+2];
    }
    return n>0 && n<indices.length*.84 ? out.subarray(0,n) : null;
  }
  function program(gl,vs,fs) {
    function compile(type,source) {
      const s=gl.createShader(type);
      gl.shaderSource(s,source); gl.compileShader(s);
      if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(s)||'GPU 着色器编译失败');
      return s;
    }
    const p=gl.createProgram();
    const a=compile(gl.VERTEX_SHADER,vs),b=compile(gl.FRAGMENT_SHADER,fs);
    gl.attachShader(p,a); gl.attachShader(p,b);gl.linkProgram(p);
    gl.deleteShader(a);gl.deleteShader(b);
    if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p)||'GPU 程序链接失败');
    const locations={};
    const n=gl.getProgramParameter(p,gl.ACTIVE_UNIFORMS);
    for(let i=0;i<n;i++) {
      const {name,type}=gl.getActiveUniform(p,i);
      const loc=gl.getUniformLocation(p,name);
      locations[name]=x=>{
        switch(type) {
          case gl.FLOAT: gl.uniform1f(loc,x); break;
          case gl.FLOAT_VEC2: gl.uniform2fv(loc,x); break;
          case gl.FLOAT_VEC3: gl.uniform3fv(loc,x); break;
          case gl.FLOAT_VEC4: gl.uniform4fv(loc,x); break;
          case gl.FLOAT_MAT4: gl.uniformMatrix4fv(loc,false,x); break;
          case gl.FLOAT_MAT3: gl.uniformMatrix3fv(loc,false,x); break;
          default: gl.uniform1i(loc,x);
        }
      };
    }
    return {p,locations,use(values) {
      gl.useProgram(p);
      for(const key in values) locations[key]?.(values[key]);
    }};
  }
  function linearTexture(gl,slot,source) {
    const t=gl.createTexture(),target=gl.TEXTURE_2D;
    gl.activeTexture(gl.TEXTURE0+slot);
    gl.bindTexture(target,t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT,1);
    if(source instanceof Uint8Array) gl.texImage2D(target,0,gl.RGBA8,512,512,0,gl.RGBA,gl.UNSIGNED_BYTE,source);
    else gl.texImage2D(target,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
    gl.texParameteri(target,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(target,gl.TEXTURE_MAG_FILTER,gl.LINEAR);
    gl.generateMipmap(target);
    return t;
  }
  function noise() {
    const tex=new Uint8Array(512*512*4);
    let s=92613;
    for(let i=0;i<tex.length;i++) {s^=s<<13;s^=s>>>17;s^=s<<5;tex[i]=s&255;}
    return tex;
  }
  function browserProfile(gl) {
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    const renderer=ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'';
    const slow=/swiftshader|llvmpipe|software|microsoft basic/i.test(renderer);
    const mobile=/Apple GPU|Mali|Adreno|PowerVR/i.test(renderer) || (navigator.maxTouchPoints>1 && screen.width<1200);
    return {slow,mobile};
  }
  // WebGL context attributes are immutable. A tiny temporary surface lets us
  // avoid the large multisampling cost of software rasterizers without
  // lowering antialiasing on hardware-backed devices.
  let antialias;
  function multisampling() {
    if(antialias!==undefined)return antialias;
    antialias=true;
    let gl;
    try {
      const probe=typeof OffscreenCanvas==='function'?new OffscreenCanvas(1,1):document.createElement('canvas');
      probe.width=probe.height=1;
      gl=probe.getContext('webgl2',{powerPreference:'high-performance'});
      if(gl)antialias=!browserProfile(gl).slow;
    } catch(_) {
      // Some platforms only implement a 2D offscreen canvas.
    } finally {
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    }
    return antialias;
  }
  class Stage {
    constructor(canvas,gl,meta,files,images,data) {
      this.canvas=canvas;this.gl=gl;this.data=data;this.meta=meta;
      this.last=null;
      this.nodes=[];this.student=[];this.variants=[];this.patches=[];this.lightKey='';
      const {slow,mobile}=browserProfile(gl);
      this.slow=slow;this.mobile=mobile;
      this.lightSize=Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE),slow?1024:mobile?2048:4096);
      const src=(name,tree=false)=>files.header+(tree?'#define FOREST\n':'')+files[name];
      this.shaders={
        main:program(gl,src('vertex'),src('fragment')),
        tree:program(gl,src('vertex',true),src('fragment')),
        shadow:program(gl,src('vertex'),src('shadow')),
        treeShadow:program(gl,src('vertex',true),src('shadow')),
        sky:program(gl,src('screen'),src('sky'))
      };
      if(slow) {
        this.shaders.quick=program(gl,src('previewVertex'),src('previewFragment'));
        this.shaders.quickTree=program(gl,src('previewVertex',true),src('previewFragment'));
        this.shaders.quickSky=program(gl,src('screen'),src('previewSky'));
      }
      this.textures=[linearTexture(gl,0,noise()),linearTexture(gl,1,images[0]),linearTexture(gl,2,images[1])];
      for(let i=2;i<images.length;i++)this.textures.push(linearTexture(gl,2+i,images[i]));
      images.forEach(im=>im.close?.());
      for(let i=0;i<meta.trees.length;i++) {
        const values=new Float32Array(meta.trees[i].flat());
        this.variants.push({values,low:new Float32Array(values.length),high:new Float32Array(values.length)});
      }
      for(const group of meta.patches||[]) {
        const values=new Float32Array(group.flat());
        this.patches.push({values,high:new Float32Array(values.length)});
      }
      this.createTargets();
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LESS);
      gl.disable(gl.BLEND);gl.disable(gl.DITHER);
    }
    createTargets() {
      const g=this.gl,b=g.FRAMEBUFFER,s=g.TEXTURE_2D;
      const z=g.createTexture();
      g.activeTexture(g.TEXTURE3);
      g.bindTexture(s,z);
      g.texImage2D(s,0,g.DEPTH_COMPONENT24,this.lightSize,this.lightSize,0,g.DEPTH_COMPONENT,g.UNSIGNED_INT,null);
      g.texParameteri(s,g.TEXTURE_MIN_FILTER,g.LINEAR);
      g.texParameteri(s,g.TEXTURE_MAG_FILTER,g.LINEAR);
      g.texParameteri(s,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);
      g.texParameteri(s,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);
      g.texParameteri(s,g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE);
      g.texParameteri(s,g.TEXTURE_COMPARE_FUNC,g.LEQUAL);
      this.textures.push(z);
      this.shadowFB=g.createFramebuffer();
      g.bindFramebuffer(b,this.shadowFB);
      g.framebufferTexture2D(b,g.DEPTH_ATTACHMENT,s,z,0);
      g.drawBuffers([g.NONE]);g.readBuffer(g.NONE);
      if(g.checkFramebufferStatus(b)!==g.FRAMEBUFFER_COMPLETE)throw Error('设备不能创建阴影贴图');
      // A smaller moving light map records walkers, vehicles and the carriage.
      this.contactSize=this.slow?1:this.mobile?512:1024;
      const actors=g.createTexture();
      g.activeTexture(g.TEXTURE5);
      g.bindTexture(s,actors);
      g.texImage2D(s,0,g.DEPTH_COMPONENT24,this.contactSize,this.contactSize,0,g.DEPTH_COMPONENT,g.UNSIGNED_INT,null);
      g.texParameteri(s,g.TEXTURE_MIN_FILTER,g.LINEAR);
      g.texParameteri(s,g.TEXTURE_MAG_FILTER,g.LINEAR);
      g.texParameteri(s,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);
      g.texParameteri(s,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);
      g.texParameteri(s,g.TEXTURE_COMPARE_MODE,g.COMPARE_REF_TO_TEXTURE);
      g.texParameteri(s,g.TEXTURE_COMPARE_FUNC,g.LEQUAL);
      this.textures.push(actors);
      this.actorFB=g.createFramebuffer();
      g.bindFramebuffer(b,this.actorFB);
      g.framebufferTexture2D(b,g.DEPTH_ATTACHMENT,s,actors,0);
      g.drawBuffers([g.NONE]);g.readBuffer(g.NONE);
      this.actorsReady=g.checkFramebufferStatus(b)===g.FRAMEBUFFER_COMPLETE;
      this.pickFB=g.createFramebuffer();
      this.rb=[];
      g.bindFramebuffer(b,this.pickFB);
      for(const [fmt,att] of [[g.RGBA8,g.COLOR_ATTACHMENT0],[g.DEPTH_COMPONENT24,g.DEPTH_ATTACHMENT]]) {
        const buf=g.createRenderbuffer();this.rb.push(buf);
        g.bindRenderbuffer(g.RENDERBUFFER,buf);
        g.renderbufferStorage(g.RENDERBUFFER,fmt,1,1);
        g.framebufferRenderbuffer(b,att,g.RENDERBUFFER,buf);
      }
      if(g.checkFramebufferStatus(b)!==g.FRAMEBUFFER_COMPLETE)throw Error('设备不能选择三维对象');
      g.bindFramebuffer(b,null);
    }
    waterTarget() {
      if(this.mirrorFB)return this.mirrorReady;
      const g=this.gl,s=g.TEXTURE_2D,b=g.FRAMEBUFFER;
      this.mirrorFB=g.createFramebuffer();
      this.mirrorSize=this.mobile?384:768;
      const n=this.mirrorSize;
      const z=g.createRenderbuffer();
      this.rb.push(z);g.bindRenderbuffer(g.RENDERBUFFER,z);
      g.renderbufferStorage(g.RENDERBUFFER,g.DEPTH_COMPONENT24,n,n);
      const t=g.createTexture();
      this.textures.push(t);
      g.activeTexture(g.TEXTURE6);g.bindTexture(s,t);
      g.texImage2D(s,0,g.RGBA8,n,n,0,g.RGBA,g.UNSIGNED_BYTE,null);
      g.texParameteri(s,g.TEXTURE_MIN_FILTER,g.LINEAR);
      g.texParameteri(s,g.TEXTURE_MAG_FILTER,g.LINEAR);
      g.texParameteri(s,g.TEXTURE_WRAP_S,g.CLAMP_TO_EDGE);
      g.texParameteri(s,g.TEXTURE_WRAP_T,g.CLAMP_TO_EDGE);
      g.bindFramebuffer(b,this.mirrorFB);
      g.framebufferTexture2D(b,g.COLOR_ATTACHMENT0,s,t,0);
      g.framebufferRenderbuffer(b,g.DEPTH_ATTACHMENT,g.RENDERBUFFER,z);
      this.mirrorReady=g.checkFramebufferStatus(b)===g.FRAMEBUFFER_COMPLETE;
      g.bindFramebuffer(b,null);
      return this.mirrorReady;
    }
    actors(state,view,uniforms,sun) {
      const g=this.gl;
      const u=norm(cross(upAxis,sun)),v=cross(sun,u);
      const p=add(view.eye,view.forward,state.foot?7:26);
      p[2]=Math.max(1,p[2]*.32);
      const r=state.foot?16:this.mobile?41:58;
      const step=2*r/this.contactSize;
      const axis=(dir,scaleFactor)=>{
        const a=scale(dir,scaleFactor);
        return [...a,-Math.round(dot(dir,p)/step)*step*scaleFactor];
      };
      const m=matrix([axis(u,1/r),axis(v,1/r),line(scale(sun,-1/170),p),[0,0,0,1]]);
      const prog=this.shaders.shadow;
      g.bindFramebuffer(g.FRAMEBUFFER,this.actorFB);
      g.viewport(0,0,this.contactSize,this.contactSize);
      g.clear(g.DEPTH_BUFFER_BIT);
      g.enable(g.POLYGON_OFFSET_FILL);g.polygonOffset(1,1.);
      prog.use({...uniforms,mvp:m});
      for(const node of this.nodes) {
        if(node.kind==='life'){
          if(Math.hypot(...sub(node.center,p))<r*1.8+node.radius+18)this.drawNode(prog,node);
        }
        if(node.kind==='car' && state.train && state.time<154) {
          prog.locations.instanceFrame?.(state.car);
          this.drawNode(prog,node);
          prog.locations.instanceFrame?.(identity);
        }
      }
      this.walker(prog,state);
      g.disable(g.POLYGON_OFFSET_FILL);
      uniforms.actorLight=m;uniforms.actorShadows=true;
    }
    reflection(state,view,uniforms) {
      if(this.slow||state.light||state.handling||view.eye[2]>78||view.eye[2]<.78)return;
      if(this.mobile&&state.moving)return;
      const [x,y,z]=view.eye;
      let plane=-1;
      const river=this.data.river||[];
      if(Math.hypot(x,y-210)<79 && visible(view,0,210,.608,14))plane=.608;
      else if(Math.hypot(x-384,y-284)<83 && visible(view,384,284,.118,33))plane=.118;
      else if(x>144&&x<408&&y>-290&&y<550&&river.length) {
        for(let i=1;i<river.length;i++) {
          const a=river[i-1],b=river[i],q=clamp((y-a[1])/(b[1]-a[1]),0,1);
          if(Math.hypot(x-a[0]-(b[0]-a[0])*q,y-a[1]-(b[1]-a[1])*q)<53){plane=.051;break;}
        }
      }
      if(plane<0 || !this.waterTarget())return;
      const flip=a=>[a[0],a[1],-a[2]];
      const camera={eye:[x,y,2*plane-z],forward:flip(view.forward),up:flip(view.u),fov:Math.atan(view.w)*2/rad};
      const mirror=lens(camera,view.w/view.h),g=this.gl;
      const props={...uniforms,eye:mirror.eye,corners:mirror.corners,mvp:mirror.mvp,
        passNo:1,reflection:0,mirrorHeight:plane,quality:0,viewport:[this.mirrorSize,this.mirrorSize]};
      g.bindFramebuffer(g.FRAMEBUFFER,this.mirrorFB);
      g.viewport(0,0,this.mirrorSize,this.mirrorSize);
      g.clearColor(.25,.25,.25,1);g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
      this.world({...state,light:true,moving:true},mirror,props,'water');
      g.bindVertexArray(null);this.shaders.sky.use(props);g.drawArrays(g.TRIANGLES,0,3);
      uniforms.passNo=2;uniforms.reflected=mirror.mvp;uniforms.reflection=6;uniforms.mirrorHeight=plane;
    }
    upload(packet) {
      const g=this.gl;
      for(const {a,vertices,indices} of packet) {
        const vao=g.createVertexArray(),buffers=[];
        g.bindVertexArray(vao);
        function buffer(target,data,usage=g.STATIC_DRAW) {
          const buf=g.createBuffer();buffers.push(buf);
          g.bindBuffer(target,buf);g.bufferData(target,data,usage);return buf;
        }
        buffer(g.ARRAY_BUFFER,vertices);
        function attribute(i,size,type,norm,offset,stride=18) {
          g.enableVertexAttribArray(i);
          g.vertexAttribPointer(i,size,type,norm,stride,offset);
        }
        attribute(0,3,g.UNSIGNED_SHORT,true,0);
        attribute(1,2,g.BYTE,true,6);
        attribute(2,3,g.UNSIGNED_BYTE,true,8);
        attribute(3,1,g.UNSIGNED_BYTE,false,11);
        attribute(4,2,g.HALF_FLOAT,false,12);
        attribute(7,1,g.UNSIGNED_BYTE,false,16);
        const sparse=this.slow && distantIndices(a,vertices,indices);
        if(sparse) {
          const combined=new indices.constructor(indices.length+sparse.length);
          combined.set(indices);combined.set(sparse,indices.length);
          buffer(g.ELEMENT_ARRAY_BUFFER,combined);
        } else buffer(g.ELEMENT_ARRAY_BUFFER,indices);
        const node={...a,vao,buffers,format:a.v<65536?g.UNSIGNED_SHORT:g.UNSIGNED_INT,
                    center:add(a.min,a.size,.5),radius:Math.hypot(...a.size)*.5,
                    sparseSize:sparse?.length||0,sparseStart:indices.byteLength};
        if(a.kind==='tree'||a.kind==='patch') {
          const variant=(a.kind==='tree'?this.variants:this.patches)[a.variant];
          node.instances=buffer(g.ARRAY_BUFFER,Math.max(32,variant.values.byteLength),g.DYNAMIC_DRAW);
          attribute(5,4,g.FLOAT,false,0,32);attribute(6,4,g.FLOAT,false,16,32);
          g.vertexAttribDivisor(5,1);g.vertexAttribDivisor(6,1);
          variant[a.lod?'detail':'sparse']=node;
        }
        if(a.kind==='student')this.student[a.variant]=node;
        else this.nodes.push(node);
      }
      g.bindVertexArray(null);
      this.lightKey='';
    }
    drawNode(shader,node,count=0,instanceData=null,sparse=false) {
      const g=this.gl,L=shader.locations;
      L.origin?.(node.min);L.extent?.(node.size);L.gain?.(node.gain);
      g.bindVertexArray(node.vao);
      if(count) {
        g.bindBuffer(g.ARRAY_BUFFER,node.instances);
        g.bufferSubData(g.ARRAY_BUFFER,0,instanceData,0,count*8);
        g.drawElementsInstanced(g.TRIANGLES,node.n,node.format,0,count);
      } else g.drawElements(g.TRIANGLES,sparse?node.sparseSize:node.n,node.format,sparse?node.sparseStart:0);
    }
    walker(shader,state) {
      if(!state.foot)return;
      for(let i=0;i<this.student.length;i++){
        shader.locations.instanceFrame?.(state.foot[i]);
        this.drawNode(shader,this.student[i]);
      }
      shader.locations.instanceFrame?.(identity);
    }
    world(state,view,uniforms,pass) {
      const depth=pass==='depth',pick=pass==='pick';
      const {eye}=view;
      const quick=state.quick && !depth;
      const shader=depth?this.shaders.shadow:quick?this.shaders.quick:this.shaders.main;
      const light=state.light || this.slow;
      const moving=state.moving;
      const near=light?(this.slow?49:90):moving?116:182;
      const middle=light?(this.slow?114:163):moving?227:323;
      shader.use(uniforms);
      for(const node of this.nodes) {
        const {kind,center:p,radius:rr,lod}=node;
        if(pick && kind!=='site')continue;
        if(pass==='anchor' && (kind==='wind'||kind==='fallen'||kind==='life'||kind==='car'))continue;
        if(pass==='water' && (kind==='wind'||kind==='fallen'||lod>1))continue;
        if(kind==='tree'||kind==='patch')continue;
        if(quick && !pick && lod>0 && kind!=='wind')continue;
        if(kind==='car') {
          if(!depth && !pick && state.train && state.mode!=='pov' && state.time<(state.mode==='chase'?152.74:154)) {
            shader.locations.instanceFrame?.(state.car);
            this.drawNode(shader,node);
            shader.locations.instanceFrame?.(identity);
          }
          continue;
        }
        // The rail batch contains the complete spine, ties, uprights,
        // footings and end stop. Skip it in colour, reflection and depth.
        if(kind==='rail' && !state.rail)continue;
        if(depth) {
          if(kind==='city' && (Math.abs(p[0])>800 || Math.abs(p[1]-160)>650))continue;
          if(lod>0 || kind==='wind' || kind==='fallen')continue;
        } else {
          const drift=kind==='wind'?(quick?3:64):kind==='life'?18:0;
          if(!visible(view,...p,rr+drift))continue;
          if(kind==='fallen' || kind==='wind') {
            if(!state.trees)continue;
          }
          if(lod>0) {
            let d=Math.hypot(p[0]-eye[0],p[1]-eye[1],p[2]-eye[2])-rr;
            if(quick && kind==='wind' && d>14)continue;
            if(kind==='fallen' && d>near*.69)continue;
            if(lod===1 && d>middle || lod>=2 && d>near)continue;
          }
        }
        const far=quick && !pick && node.sparseSize &&
          (kind==='paths' || kind==='city'||kind==='east'||Math.hypot(p[0]-eye[0],p[1]-eye[1],p[2]-eye[2])>rr*.83+58);
        this.drawNode(shader,node,0,null,far);
      }
      if(!pick && !depth)this.walker(shader,state);
      if(!state.trees || pick)return;
      const tree=depth?this.shaders.treeShadow:quick?this.shaders.quickTree:this.shaders.tree;
      tree.use(uniforms);
      const radius=light?this.slow?22:49:moving?73:this.mobile?84:140;
      for(let k=0;k<this.variants.length;k++) {
        const {values,low,high,sparse,detail}=this.variants[k];
        if(!sparse || !detail)continue;
        let lo=0,hi=0;
        for(let i=0;i<values.length;i+=8) {
          const x=values[i],y=values[i+1],h=values[i+3],z=values[i+2]+h*.57;
          const dist=Math.hypot(x-eye[0],y-eye[1],z-eye[2]);
          if(!depth && !visible(view,x,y,z,h*.87))continue;
          if(quick && dist>140 && (i/8)%3!==0)continue;
          const full=depth ? k>=9 || (k<3 && !light && !this.mobile) :
              dist<(quick?13:k>=9?radius*1.59:radius);
          if(full) {high.set(values.subarray(i,i+8),hi*8);hi++;}
          else {low.set(values.subarray(i,i+8),lo*8);lo++;}
        }
        if(lo)this.drawNode(tree,sparse,lo,low);
        if(hi)this.drawNode(tree,detail,hi,high);
      }
      if(depth||this.slow||pass==='water'||pass==='anchor')return;
      const maxDist=uniforms.leafRange;
      if(eye[2]>maxDist+1)return;
      const d2=maxDist*maxDist;
      for (const {values,high,detail} of this.patches) {
        if(!detail)continue;
        let n=0;
        for(let i=0;i<values.length;i+=8) {
          const x=values[i],y=values[i+1],z=values[i+2];
          if((x-eye[0])**2+(y-eye[1])**2+(z-eye[2])**2>d2)continue;
          if(visible(view,x,y,z,2.2*values[i+3])) {
            high.set(values.subarray(i,i+8),n*8);n++;
          }
        }
        if(n)this.drawNode(tree,detail,n,high);
      }
    }
    render(camera,options={}) {
      const g=this.gl,c=this.canvas;
      const s={time:0,mode:'orbit',sun:'afternoon',trees:true,train:true,shadow:true,
               light:false,moving:false,selected:0,...options};
      // Keep legacy callers that used train as a single layer switch working.
      s.rail = options.rail ?? s.train;
      this.width=c.clientWidth || c.width;this.height=c.clientHeight || c.height;
      let density=Math.min(host.devicePixelRatio||1,this.mobile?1.54:1.8);
      s.quick=this.slow && (s.moving||s.playing||s.light);
      let budget=this.slow?472000:s.light?1000000:this.mobile?1570000:3960000;
      if(s.handling) budget*=this.slow?.26:this.mobile?.37:.29;
      else if(s.moving || s.playing) budget*=this.slow?.26:this.mobile?.6:.66;
      density=Math.min(density, Math.sqrt(budget/(this.width*this.height)));
      const w=Math.max(1,Math.round(this.width*density)),h=Math.max(1,Math.round(this.height*density));
      if(c.width!==w)c.width=w;
      if(c.height!==h)c.height=h;
      const view=lens(camera,w/h);
      const preset=s.sun==='morning'?0:s.sun==='noon'?1:2;
      const sun=norm([[.89,-.33,.457],[.01,-.37,.961],[-.803,-.484,.663]][preset]);
      const light=lightSpace(sun);
      s.car=camera.car||trackFrame(this.data,camera.distance??frameAt(this.data,s.time).distance).transform;
      if(s.mode!=='orbit' && s.time>=158.25) {
        s.train=false;
        if(options.rail==null)s.rail=false;
      }
      const uniforms={
        mvp:view.mvp,corners:view.corners,eye:view.eye,instanceFrame:identity,
        viewport:[w,h],time:s.worldTime??s.time,light,sun,lightPreset:preset,
        carPos:s.car.slice(12,15),carFwd:s.car.slice(4,7),
        carSpeed:s.train&&s.worldTime==null?(frameAt(this.data,s.time+.06).distance-frameAt(this.data,s.time-.06).distance)/.12:0,
        showPlants:!!s.trees,
        sprites:1,noiseTex:0,lettering:2,shadowTex:3,horizonTex:4,reflection:0,reflected:identity,passNo:0,
        actorDepth:5,actorShadows:false,actorLight:identity,mirrorHeight:0,
        leafRange:this.slow||s.light?11:this.mobile?17:s.moving?26:43,
        sunShadows:s.shadow?1:0,quality:+(!s.light&&!s.moving&&!this.slow),
        shadowStep:1/this.lightSize,selected:Number(s.selected)||0,picking:0
      };
      const key=[preset,s.trees,s.rail,s.light].join('/');
      if(s.shadow && key!==this.lightKey) {
        g.bindFramebuffer(g.FRAMEBUFFER,this.shadowFB);
        g.viewport(0,0,this.lightSize,this.lightSize);
        g.clear(g.DEPTH_BUFFER_BIT);
        g.enable(g.POLYGON_OFFSET_FILL);
        g.polygonOffset(1.13,1.5);
        this.world(s,view,{...uniforms,mvp:light},'depth');
        g.disable(g.POLYGON_OFFSET_FILL);
        this.lightKey=key;
      }
      if(this.actorsReady&&s.shadow&&!this.slow&&!s.light&&view.eye[2]<67&&(s.foot||(!s.handling&&!(this.mobile&&s.moving))))
        this.actors(s,view,uniforms,sun);
      this.reflection(s,view,uniforms);
      g.bindFramebuffer(g.FRAMEBUFFER,null);
      g.viewport(0,0,w,h);
      g.clearColor(.88,.835,.767,1);
      g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
      this.world(s,view,uniforms,'main');
      g.bindVertexArray(null);
      (s.quick?this.shaders.quickSky:this.shaders.sky).use(uniforms);
      g.drawArrays(g.TRIANGLES,0,3);
      this.last={s,view,uniforms};
    }
    // Coordinates are CSS pixels, measured from the canvas's top-left corner.
    project(p) {
      if(!this.last)return null;
      const v=this.last.view,q=sub(p,v.eye),d=dot(v.forward,q);
      if(d<.16)return null;
      return [(1+dot(v.r,q)/(v.w*d))*this.width*.5,
              (1-dot(v.u,q)/(v.h*d))*this.height*.5,d];
    }
    pick(x,y,anchor=false) {
      if(!this.last)return 0;
      const {s,view,uniforms}=this.last;
      const g=this.gl,m=view.mvp.slice();
      // A one pixel frustum maps the desired screen coordinate to NDC 0,0.
      for(let k=0;k<16;k+=4) {
        m[k]=this.width*m[k]-(x*2-this.width)*m[k+3];
        m[k+1]=this.height*m[k+1]-(this.height-2*y)*m[k+3];
      }
      const pixel=new Uint8Array(4);
      g.bindFramebuffer(g.FRAMEBUFFER,this.pickFB);
      g.viewport(0,0,1,1);
      g.clearColor(0,0,0,0);
      g.clear(g.COLOR_BUFFER_BIT|g.DEPTH_BUFFER_BIT);
      this.world(anchor?{...s,foot:null}:s,view,{...uniforms,mvp:m,picking:anchor?2:1},anchor?'anchor':'pick');
      g.readPixels(0,0,1,1,g.RGBA,g.UNSIGNED_BYTE,pixel);
      g.bindFramebuffer(g.FRAMEBUFFER,null);
      g.viewport(0,0,this.canvas.width,this.canvas.height);
      g.bindVertexArray(null);
      return anchor ? (pixel[0]*65536+pixel[1]*256+pixel[2])/1000 : pixel[0];
    }
    dispose() {
      const g=this.gl;
      for(const n of [...this.nodes,...this.student]) {
        g.deleteVertexArray(n.vao);n.buffers.forEach(b=>g.deleteBuffer(b));
      }
      Object.values(this.shaders).forEach(p=>g.deleteProgram(p.p));
      this.textures.forEach(t=>g.deleteTexture(t));this.rb.forEach(t=>g.deleteRenderbuffer(t));
      g.deleteFramebuffer(this.pickFB);g.deleteFramebuffer(this.shadowFB);
      g.deleteFramebuffer(this.actorFB);if(this.mirrorFB)g.deleteFramebuffer(this.mirrorFB);
      this.nodes=[];this.variants=[];this.patches=[];this.last=null;
    }
  }
  async function open(canvas,data,{base='../model/',onProgress,onPreview}={}) {
    const gl=canvas.getContext('webgl2',{alpha:false,antialias:multisampling(),preserveDrawingBuffer:false,powerPreference:'high-performance'});
    if(!gl)throw Error('此设备未启用 WebGL 2，请尝试使用新版浏览器，或前往路线导览。');
    const get=async file=>{
      for(let i=0;i<3;i++) {
        try {
          const response=await fetch(base+file);
          if(!response.ok)throw Error('模型资源读取失败 '+file+' ('+response.status+')');
          return response;
        } catch(e) {
          if(i===2)throw e;
          await new Promise(resolve=>setTimeout(resolve,200+650*i));
        }
      }
    };
    const json=async file=>(await get(file)).json();
    const texture=async file=>{
      const blob=await (await get(file)).blob();
      if(typeof createImageBitmap==='function')return createImageBitmap(blob,{premultiplyAlpha:'none',colorSpaceConversion:'none'});
      const img=new Image();img.src=URL.createObjectURL(blob);
      try {await img.decode();return img;}finally {URL.revokeObjectURL(img.src);}
    };
    onProgress?.(.015);
    const [meta,files,images]=await Promise.all([json('stage.json'),json('shaders.json'),
      Promise.all(['sprays.png','signs.png','horizon.png'].map(texture))]);
    onProgress?.(.08);
    const stage=new Stage(canvas,gl,meta,files,images,data);
    const work=meta.files.slice();
    let loaded=0;
    const total=work.reduce((s,f)=>s+f.bytes,0);
    async function unpack(name) {
      const response=await get(name+'.spl');
      const file=await response.arrayBuffer();
      let raw=file;
      if(new Uint8Array(file,0,1)[0]===31) {
        if(!host.DecompressionStream)throw Error('浏览器不支持解压模型，请更新浏览器。');
        raw=await new Response(new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      return raw;
    }
    // Fetch the avatar and walkable surface only on the first walk.
    let walking;
    stage.loadWalk=()=>walking??=(async()=>{
      try {
        const [student,ground]=await Promise.all([unpack('student'),unpack('walkground')]);
        stage.upload(decode(student));
        return ground;
      } catch(error) {walking=null;throw error;}
    })();
    async function loadFile(info) {
      stage.upload(decode(await unpack(info.name)));
      loaded+=info.bytes;
      onProgress?.(.08+.92*loaded/total);
    }
    try {
      await Promise.all(work.slice(0,3).map(loadFile));
      onPreview?.(stage);
      await Promise.all(work.slice(3).map(loadFile));
      return stage;
    } catch(error) {
      stage.dispose();throw error;
    }
  }
  host.SipailouModel=Object.freeze({open,cameraAt,frameAt,trackFrame});
})(globalThis);

