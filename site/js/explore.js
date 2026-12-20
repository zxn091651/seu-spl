/* 三维校园主控：加载、视角状态机、渲染循环、乘车与声音。模型接口见 ../model/stage.js。 */
(function () {
  'use strict';
  const { el, fmt, clamp, DURATION } = WT;
  const $ = id => document.getElementById(id);
  const canvas = $('scene');

  let data = null, scene = null, ready = false;
  let now = WT.initialTime();
  let view = now > 0.5 && now < DURATION - 0.5 ? 'pov' : 'free';
  let playing = false, dragging = false, focus = null;
  /* walking：片尾步行视角，像影片一样收起轨道与列车；手动选过轨道则以选择为准 */
  let walking = view === 'free', trainChosen = false;
  let selected = 0, raf = 0, last = 0, busyUntil = 0, settleTimer = 0;
  const look = { yaw: 0, pitch: 0 };
  let centered = false, walker = null, leavesTimer = 0;
  const opts = { sun: 'afternoon', trees: true, train: true, shadow: true, light: false, marks: true, map: true };
  let catalog = null, markers = null, minimap = null;
  let audio = null, soundOn = false, toastTimer = 0;

  const onFoot = () => view === 'walk' || walking || (riding() && now >= 158.25);
  const railOn = () => WT.rail() ?? !onFoot();
  const trainOn = () => trainChosen ? opts.train : !onFoot();
  function railUI() {
    WT.railButton($('rail-toggle'), railOn());
    $('opt-rail').checked = railOn();
    $('opt-train').checked = trainOn();
  }
  function setRail(shown) {
    WT.setRail(shown);
    railUI();
    invalidate();
  }
  const riding = () => view === 'pov' || view === 'chase';
  const portrait = () => canvas.clientWidth < canvas.clientHeight;
  const grove = () => WT.pose([-1.65, 110.3, 1.45], [0.37, 266, 10.88], 52);
  const overview = () => (portrait()
    ? WT.pose([-750, 160, 1010], [-125, 160, 0], 58)
    : WT.pose([0, -660, 865], [0, 130, 0], 73));

  const orbit = new WT.OrbitCam(() => { nudge(); });

  function toast(text) {
    $('toast').textContent = text;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { $('toast').hidden = true; }, 2600);
  }

  /* ---------- 相机 ---------- */
  function camera() {
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    if (view === 'walk') {
      const room=document.body.classList.contains('clean')?0:(controlsHeight+33)/Math.max(1,canvas.clientHeight);
      return walker.camera(aspect,room);
    }
    if (!riding()) return orbit.camera(aspect);
    const c = SipailouModel.cameraAt(data, now, view, focus);
    c.fov = WT.fitFov(c.fov, aspect);
    if (look.yaw || look.pitch) {
      const forward = c.forward, up = c.up || [0,0,1];
      const cross = (a,b) => [a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
      const unit = a => { const k = Math.hypot(...a) || 1; return a.map(e => e/k); };
      const right = unit(cross(forward,up));
      const mix = (a,b,t) => a.map((e,i) => e*Math.cos(t) + b[i]*Math.sin(t));
      // Keep the roll of the car on banked curves, including the first
      // frame of a drag. The mouse controls the view in the rider's frame.
      const axis = unit(cross(right,forward)), front = mix(forward,right,look.yaw);
      c.forward = mix(front,axis,look.pitch);
      c.up = mix(axis,front,-look.pitch);
    }
    return c;
  }
  const forwardOf = c => {
    const f = c.forward || c.target.map((v, i) => v - c.eye[i]);
    const n = Math.hypot(...f) || 1;
    return f.map(v => v / n);
  };

  /* ---------- 渲染循环：静止时只在有变化时重绘 ---------- */
  function invalidate() { if (!raf && scene && !document.hidden) raf = requestAnimationFrame(frame); }
  function nudge() {
    busyUntil = performance.now() + 170;
    clearTimeout(settleTimer);
    settleTimer = setTimeout(invalidate, 190);
    invalidate();
  }
  function frame(ts) {
    raf = 0;
    if (!scene) return;
    if (playing) {
      const dt = last ? Math.min((ts - last) / 1000, 0.1) : 0;
      now = Math.min(DURATION, now + dt * Number($('rate').value));
      if (now >= DURATION) setPlaying(false);
      WT.setTime(now, !playing);
      syncAudio();
    }
    const onGround = view === 'walk';
    let stepping = false;
    if (onGround) {
      walker.layers(opts.trees,railOn());
      stepping = walker.step(last?clamp((ts-last)*.001,0,.115):0);
    }
    last = ts;
    const tweening = !riding() && !onGround && orbit.step(ts);
    const cam = camera();
    try {
      scene.render(cam, {
        time: now, mode: riding() ? view : 'orbit', sun: opts.sun, trees: opts.trees, rail: railOn(), train: trainOn(),
        shadow: opts.shadow, light: opts.light, playing,
        worldTime: onGround ? now+walker.life : undefined,
        foot: onGround ? walker.rig() : null,
        handling: stepping || dragging || tweening,
        moving: playing || stepping || tweening || dragging || performance.now() < busyUntil,
        selected: $('card-highlight').checked ? selected : 0
      });
    } catch (error) {
      fail('画面渲染中断了。可以重新加载，或改看路线导览。');
      return;
    }
    overlay(cam);
    clearTimeout(leavesTimer);
    if (playing || tweening || stepping || (onGround && (walker.keys.size || walker.axis.some(Boolean)))) invalidate();
    else if (onGround && !WT.reduced() && !scene.slow && !document.hidden && !WT.topDialog())
      leavesTimer = setTimeout(invalidate,scene.mobile?72:43);
  }

  const uiRects = () => ['.top', '.tools', '.dock', '#card', '#catalog', '#minimap']
    .map(s => document.querySelector(s))
    .filter(n => n && !n.hidden && n.offsetWidth)
    .map(n => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });

  function overlay(cam) {
    railUI();
    const f = forwardOf(cam), heading = Math.atan2(f[0], f[1]);
    $('needle').style.rotate = (-3.32 - heading * 180 / Math.PI) + 'deg';
    if (view==='walk') {
      walkHUD();
      if (markers)markers.clear();
      if (minimap && opts.map)minimap.draw(walker.x,walker.y,heading,false);
      return;
    }
    const i = stopAt(now);
    const stop = data.stops[i];
    $('place-no').textContent = String(i + 1).padStart(2, '0');
    if ($('place-name').textContent !== stop.name) {
      $('place-name').textContent = stop.name;
      if (catalog) catalog.mark('stops', i);
    }
    $('clock').textContent = fmt(now);
    $('km').textContent = (SipailouModel.frameAt(data, now).distance / 1000).toFixed(2);
    $('height').textContent = cam.eye[2].toFixed(1);
    if (!scrubbing) $('seek').value = now;
    $('seek').style.setProperty('--fill', (now / DURATION * 100) + '%');
    $('seek').setAttribute('aria-valuetext', fmt(now) + '，' + stop.name);
    if (markers) {
      if (opts.marks && ready) markers.update(scene, cam, i, riding(), uiRects());
      else markers.clear();
    }
    if (minimap && opts.map) {
      const at = riding() || (view==='free' && !centered) ? cam.eye : orbit.pose.target;
      minimap.draw(at[0], at[1], heading, view === 'overview');
    }
  }

  /* ---------- 状态切换 ---------- */
  let scrubbing = false;
  function stopAt(t) {
    let i = 0;
    while (i + 1 < data.stops.length && data.stops[i + 1].t <= t + 0.05) i++;
    return i;
  }
  function viewUI() {
    if (view !== 'free') { walking = false; centered = false; }
    footUI();
    syncDrag();
    $('views').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.view === view)));
    WT.setIcon($('play').firstElementChild, playing ? 'pause' : 'play');
    $('play').setAttribute('aria-label', playing ? '暂停' : '乘车');
  }
  function setPlaying(on) {
    if (on && !ready) return;
    if (on) {
      if (!riding()) view = 'pov';
      if (now >= DURATION - 0.1) now = 0;
      focus = null;
      look.yaw = look.pitch = 0;
      last = 0;
    }
    playing = on;
    if (!on) WT.setTime(now, true);
    viewUI();
    syncAudio();
    invalidate();
  }
  function freeFromRide() {
    const c = camera(), f = forwardOf(c);
    const reach = f[2] < -0.08 ? clamp(c.eye[2] / -f[2], 14, 140) : 60;
    const pose = WT.pose(c.eye, c.eye.map((v, i) => v + f[i] * reach), 65);
    orbit.moveTo(pose, true);
  }
  function setView(next) {
    if (!ready || next === view && next !== 'overview' && !centered) return;
    if(next==='walk'){walkTo();return;}
    ++walkRequest;
    walkButton.removeAttribute('aria-busy');
    centered = false;
    if (next === 'pov' || next === 'chase') {
      view = next;
      focus = null;
      look.yaw = look.pitch = 0;
    } else {
      const wasRiding = riding() || view === 'walk';
      if (playing) setPlaying(false);
      if (wasRiding) freeFromRide();
      if (next === 'overview') orbit.moveTo(overview());
      else if (view === 'overview') orbit.moveTo({ ...orbit.pose, dist: 130, pitch: 0.2, fov: 62 });
      view = next;
    }
    viewUI();
    invalidate();
  }
  function seek(t) {
    now = clamp(t, 0, DURATION);
    focus = null;
    WT.setTime(now, true);
    syncAudio();
    nudge();
  }
  function flyToStop(i) {
    const s = data.stops[i];
    let pose;
    centered = false;
    walking = i === data.stops.length - 1;
    if (walking) pose = grove();
    else if (s.name.includes('百年鼎')) pose = WT.pose([53.88,81.37,1.96],s.pos,54);
    else {
      pose = WT.pose(SipailouModel.frameAt(data, s.t).eye, s.pos, 65);
      pose.dist = Math.max(pose.dist, 16);
      pose.pitch = Math.max(pose.pitch, -0.3);
    }
    view = 'free';
    orbit.moveTo(pose);
  }
  function goStop(i) {
    if (!ready) return;
    i = clamp(i, 0, data.stops.length - 1);
    if(view==='walk'){walkTo(data.stops[i]);return;}
    seek(data.stops[i].t);
    if (!riding()) flyToStop(i);
    viewUI();
  }

  /* ---------- 声音：随时间轴对齐 ---------- */
  function syncAudio() {
    if (!audio) return;
    if (!soundOn || !playing || now >= audio.duration) { if (!audio.paused) audio.pause(); return; }
    audio.playbackRate = Number($('rate').value);
    if (audio.readyState >= 1 && !audio.seeking && Math.abs(audio.currentTime - now) > 0.3) audio.currentTime = now;
    if (audio.paused) audio.play().catch(e => { if (e.name === 'NotAllowedError') { setSound(false); toast('浏览器拦截了声音，请再点一次音频按钮'); } });
  }
  function setSound(on) {
    soundOn = on;
    if (on && !audio) {
      audio = new Audio('../media/ride.mp3');
      audio.addEventListener('loadedmetadata', syncAudio);
      audio.addEventListener('error', () => { setSound(false); audio = null; toast('声音没有读到，可稍后再试'); });
      if (!playing) { audio.play().then(() => { if (!playing) audio.pause(); }).catch(() => {}); }
    }
    $('sound').setAttribute('aria-pressed', String(on));
    $('sound').setAttribute('aria-label', on ? '关闭声音' : '打开声音');
    WT.setIcon($('sound').firstElementChild, on ? 'sound' : 'soundoff');
    syncAudio();
  }

  /* ---------- 加载 ---------- */
  function progress(f) {
    const pct = Math.round(clamp(f, 0, 1) * 100);
    $('load-fill').style.width = pct + '%';
    $('load-bar').setAttribute('aria-valuenow', pct);
    $('load-text').textContent = '约 12 MB · ' + pct + '%';
  }
  function fail(message) {
    playing = false;
    ready = false;
    scene = null;
    syncAudio();
    document.querySelectorAll('[data-need]').forEach(b => { b.disabled = true; });
    $('loading').hidden = false;
    $('loading').classList.remove('peek');
    $('load-title').textContent = '三维校园没能打开';
    $('load-bar').hidden = true;
    $('load-text').textContent = message;
    $('retry').hidden = false;
    document.body.classList.remove('clean');
    document.body.classList.add('booting');
  }
  async function boot() {
    try {
      if (!window.SipailouModel) throw Error('渲染程序没有载入，请检查网络后重试。');
      const res = await fetch('../data/campus.json');
      if (!res.ok) throw Error('校园数据读取失败。');
      data = await res.json();
      orbit.moveTo(grove(), true);
      const opened = await SipailouModel.open(canvas, data, {
        base: '../model/',
        onProgress: progress,
        onPreview: partial => {
          scene = partial;
          if (scene.slow) opts.light = $('opt-light').checked = true;
          document.body.classList.remove('booting');
          $('loading').classList.add('peek');
          invalidate();
        }
      });
      scene = opened;
      if (scene.slow) opts.light = $('opt-light').checked = true;
      ready = true;
      $('loading').hidden = true;
      document.body.classList.remove('booting');
      document.querySelectorAll('[data-need]').forEach(b => { b.disabled = false; });
      markers = WT.markers($('labels'), data, goStop);
      viewUI();
      invalidate();
    } catch (error) {
      const known = /[\u4e00-\u9fff]/.test(error && error.message);
      fail(known ? error.message : '请检查网络后重试，或更新浏览器并开启硬件加速。');
    }
  }

  /* ---------- 建筑信息 ---------- */
  const building = id => data.buildings.find(b => b.id === id);
  const narrow = () => matchMedia('(max-width: 700px), (max-height: 520px)').matches;
  let controlsHeight=0;
  function dockSize() {
    controlsHeight=document.querySelector('.dock').offsetHeight;
    document.documentElement.style.setProperty('--dock', controlsHeight + 'px');
    if (view==='walk')invalidate();
  }
  function detail(open) {
    $('card-detail').hidden = !open;
    $('card-more').setAttribute('aria-expanded', String(open));
    invalidate();
  }
  function select(id) {
    if (!ready) return;
    const b = id ? building(id) : null;
    selected = b ? b.id : 0;
    if (!selected) centered = false;
    $('card').hidden = !b;
    document.body.classList.toggle('has-card', !!b);
    dockSize();
    if (b) {
      $('card-highlight').checked = true;
      detail(!narrow());
      $('card-brief').textContent = '编号 ' + String(b.id).padStart(3, '0') + ' · ' + b.zone + ' · 约 ' + b.height.toFixed(1) + ' 米 / ' + b.levels + ' 层';
      const source = !b.estimated && /^\d+$/.test(b.osm);
      $('card-osm').hidden = !source;
      $('card-nosource').hidden = source;
      if (source) $('card-osm').href = 'https://www.openstreetmap.org/way/' + b.osm;
      else $('card-osm').removeAttribute('href');
      $('card-name').textContent = b.name;
      $('card-en').textContent = b.en;
      const [x, y] = b.pos, a = 0.058;
      const lon = 118.788866 + (x * Math.cos(a) + y * Math.sin(a)) / 94440;
      const lat = 32.055466 + (y * Math.cos(a) - x * Math.sin(a)) / 110890;
      const faces = scene.meta.objectTriangles[b.id - 1];
      const facts = [
        ['片区', b.zone],
        ['估计高度', b.height.toFixed(1) + ' 米'],
        ['估计层数', b.levels + ' 层'],
        ['网格三角面', faces ? faces.toLocaleString('en-US') : '未记录'],
        ['参考位置', lat.toFixed(5) + '° N，' + lon.toFixed(5) + '° E'],
        ['轮廓来源', b.estimated ? '估算体量' : '公开地图']
      ];
      $('card-facts').replaceChildren(...facts.flatMap(([k, v]) => [el('dt', { text: k }), el('dd', { text: v })]));
      catalog.mark('buildings', b.id);
    }
    invalidate();
  }
  /* 把楼放到没被面板遮住的区域中央，竖屏时按需退远 */
  function frameFor(b) {
    const W = canvas.clientWidth, H = canvas.clientHeight;
    const pose = WT.pose(b.orbitEye, b.orbitTarget, 61);
    const tan = Math.tan(WT.fitFov(pose.fov, W / H) * Math.PI / 360);
    const card = $('card').hidden ? null : $('card').getBoundingClientRect();
    const side = card && card.left > W * 0.3;
    const dock = document.querySelector('.dock').getBoundingClientRect();
    const list = $('catalog').hidden ? null : $('catalog').getBoundingClientRect();
    const left = list && list.right < W * 0.5 ? list.right : 0;
    const right = side ? card.left : W, top = 64;
    const bottom = Math.max(top + 140, card && !side ? card.top : dock.top);
    const radius = Math.max(...b.footprint.map(p => Math.hypot(p[0] - b.orbitTarget[0], p[1] - b.orbitTarget[1])));
    pose.dist = Math.max(pose.dist,
      radius * W / ((right - left) * tan) * 1.05,
      (b.height * 1.15 + radius * 0.8) * W / (2 * tan * (bottom - top) * 0.86));
    const k = 2 * pose.dist * tan / W;
    const dx = (W - left - right) / 2 * k, dy = (H - top - bottom) / 2 * k;
    const s = Math.sin(pose.yaw), c = Math.cos(pose.yaw), sp = Math.sin(pose.pitch), cp = Math.cos(pose.pitch);
    pose.target = [
      pose.target[0] + c * dx - s * sp * dy,
      pose.target[1] - s * dx - c * sp * dy,
      pose.target[2] - cp * dy
    ];
    return pose;
  }
  function observe(id) {
    const b = building(id);
    if (!b) return;
    if (playing) setPlaying(false);
    view = 'free';
    walking = false;
    focus = null;
    if (narrow()) detail(false);
    viewUI();
    centered = true;
    orbit.moveTo(frameFor(b));
  }
  $('card-close').addEventListener('click', () => select(0));
  $('card-more').addEventListener('click', () => detail($('card-detail').hidden));
  $('card-highlight').addEventListener('change', invalidate);
  $('card-orbit').addEventListener('click', () => observe(selected));
  $('card-rail').addEventListener('click', () => {
    const b = building(selected);
    if (!b) return;
    if (playing) setPlaying(false);
    seek(b.time);
    view = 'pov';
    focus = b.railTarget;
    look.yaw = look.pitch = 0;
    viewUI();
    toast('已停在看这栋楼的轨道位置');
  });
  $('card-ride').addEventListener('click', () => {
    if (!riding()) view = 'pov';
    if (narrow()) select(0);
    setPlaying(true);
  });

  /* ---------- 人物步行 ---------- */
  let stickId = null, walkRequest = 0;
  const walkButton = $('walk'), stick = $('stick'), thumb = $('thumb');
  const touchUI = matchMedia('(pointer: coarse)').matches;
  let pointerLocked = false, lockDx = 0, lockDy = 0, lockRaf = 0;
  const movementKeys = new Set(['w','s','a','d','arrowup','arrowdown','arrowleft','arrowright','q','e','shift']);
  function clearMotion() {
    walker?.stop();
    stickId = null;
    thumb.style.transform = '';
    last = 0;
  }
  function footUI() {
    const active = view === 'walk';
    document.body.classList.toggle('on-walk', active);
    const wasActive = !$('walk-bar').hidden;
    $('walk-bar').hidden = !active;
    stick.hidden = !active || !touchUI;
    if (!active) {
      clearMotion();
      clearTimeout(leavesTimer);
    }
    if (active !== wasActive) dockSize();
    if (!active || !walker) return;
    $('walk-eye').textContent = walker.first ? '人物视角' : '人眼视角';
    $('run').setAttribute('aria-pressed', String(walker.running));
  }
  function walkHUD() {
    const zone=walker.area(), distance=Math.floor(walker.meters);
    const text=distance>=1000?(distance/1000).toFixed(2)+' km':distance+' m';
    if ($('walk-location').textContent!==zone) $('walk-location').textContent=zone;
    if ($('walk-meters').textContent!==text) $('walk-meters').textContent=text;
  }
  async function walkTo(where, eye=false) {
    if (!ready) return;
    const stamp=++walkRequest;
    if (playing) setPlaying(false);
    if (!walker) {
      walkButton.setAttribute('aria-busy','true');
      const timer=setTimeout(()=>{ if (stamp===walkRequest) toast('正在准备人物与路面…'); },700);
      try {
        const raw=await scene.loadWalk();
        if(stamp!==walkRequest||!ready)return;
        walker = new WT.Walker(raw,data);
      } catch(error) {
        toast('步行数据没能打开，请再点一次步行');
        return;
      } finally {
        clearTimeout(timer);
        if(stamp===walkRequest)walkButton.removeAttribute('aria-busy');
      }
    }
    const cam=camera(), f=forwardOf(cam), t=orbit.pose.target;
    let yaw=Math.atan2(f[0],f[1]), x=cam.eye[0], y=cam.eye[1];
    if (selected && !where)where=building(selected);
    if (where) {
      if (Array.isArray(where)) {x=where[0];y=where[1];yaw=where[2]??yaw;}
    } else if (view==='overview'||(!riding() && cam.eye[2]>15)) {
      const aim=cam.eye[2]/Math.max(-f[2],.2);
      x=f[2]<-.23?cam.eye[0]+aim*f[0]:t[0];
      y=f[2]<-.23?cam.eye[1]+aim*f[1]:t[1];
    }
    const starting=view!=='walk';
    clearMotion();
    if (starting) {
      walker.meters=0;
      walker.first=eye;
      walker.zoomScale=1;walker.firstZoom=1;
      walker.life=0;
    }
    view='walk';
    focus=null;
    orbit.tween=null;
    walker.layers(opts.trees,railOn());
    if(eye)walker.first=true;
    if(where && !Array.isArray(where))walker.landmark(where,data);
    else walker.place(x,y,yaw);
    if (selected)select(0);
    openCatalog(false);
    layers(false);
    viewUI();
    if(document.activeElement!==canvas)document.activeElement?.blur();
    if (starting)toast(matchMedia('(pointer: coarse)').matches?'左手摇杆行走，右手滑动转头':'WASD 移动 · 移动鼠标转头 · Shift 跑步 · V 切换人眼');
    invalidate();
  }
  function setWalkEye() {
    if (view!=='walk') return;
    walker.toggleEye();
    footUI();nudge();
  }
  $('walk-eye').addEventListener('click',setWalkEye);
  $('run').addEventListener('click',()=>{if(walker){walker.running=!walker.running;footUI();}});
  $('back-ride').addEventListener('click',()=>setPlaying(true));
  $('card-walk').addEventListener('click',()=>walkTo(building(selected)));
  function pushStick(e) {
    if(!walker || e.pointerId!==stickId)return;
    const rect=stick.getBoundingClientRect(),radius=rect.width*.30;
    const dx=(e.clientX-rect.left-rect.width*.5)/radius,dy=(e.clientY-rect.top-rect.height*.5)/radius;
    const length=Math.hypot(dx,dy);
    const scale=length<.09?0:Math.min(1,(length-.09)/.91)/length;
    walker.axis=[dx*scale,-dy*scale];
    thumb.style.transform='translate('+dx*scale*radius+'px,'+dy*scale*radius+'px)';
    invalidate();
  }
  stick.addEventListener('contextmenu',e=>e.preventDefault());
  stick.addEventListener('pointerdown',e=>{
    if(view!=='walk'||stickId!==null)return;
    e.preventDefault();
    stickId=e.pointerId;stick.setPointerCapture(e.pointerId);pushStick(e);
  });
  stick.addEventListener('pointermove',pushStick);
  for (const name of ['pointerup','pointercancel','lostpointercapture'])stick.addEventListener(name,e=>{
    if(e.pointerId!==stickId)return;
    stickId=null;walker.axis=[0,0];thumb.style.transform='';invalidate();
  });
  window.addEventListener('blur',clearMotion);
  document.addEventListener('keyup',e=>walker?.keys.delete(e.key.toLowerCase()));
  document.addEventListener('focusin',e=>{
    if(view==='walk' && e.target.matches('input,select,textarea'))clearMotion();
  });

  /* ---------- 画面手势 ---------- */
  // Store direction and gain independently from the current ride or URL.
  const dragSettings=(()=>{
    let settings;
    try { settings=JSON.parse(localStorage.getItem('wt.explore.drag')); } catch (_) {}
    return {speed:Number.isFinite(settings?.speed)?clamp(settings.speed,.5,2):1};
  })();
  function syncDrag(save=false) {
    const {speed}=dragSettings;
    canvas.classList.toggle('look',view!=='overview');
    $('drag-caption').textContent='电脑端点击三维画面锁定鼠标，移动鼠标转动视线，按 Esc 释放。触屏设备可拖动转动，鸟瞰时拖动地图。';
    const input=$('drag-speed');
    input.value=String(speed);
    input.style.setProperty('--fill',((speed-.5)/1.5*100)+'%');
    input.setAttribute('aria-valuetext',speed.toFixed(1)+' 倍');
    $('speed-value').textContent=speed.toFixed(1)+'×';
    if (save) try { localStorage.setItem('wt.explore.drag',JSON.stringify(dragSettings)); } catch (_) {}
  }
  $('drag-speed').addEventListener('input',e=>{
    dragSettings.speed=Number(e.target.value);
    syncDrag(true);
  });
  $('speed-reset').addEventListener('click',()=>{dragSettings.speed=1;syncDrag(true);});
  syncDrag();
  const restore = () => {
    if (!document.body.classList.contains('clean')) return false;
    document.body.classList.remove('clean');
    invalidate();
    return true;
  };
  function turn(drag) {
    if (drag.session) {
      const current=drag.session.settings??= {...dragSettings};
      drag.speed=current.speed;
    }
    drag.mode='look';
    if (view==='walk') {
      walker.turn(drag);nudge();return;
    }
    if (view === 'overview') { if (drag.hover) orbit.rotate(drag); else orbit.pan(drag, true); return; }
    if (!riding()) {
      if (centered) orbit.rotate(drag);
      else orbit.look(drag);
      return;
    }
    const [dx,dy] = WT.lookDelta(drag, camera().fov, look.pitch);
    look.yaw += dx;
    look.yaw = Math.atan2(Math.sin(look.yaw), Math.cos(look.yaw));
    look.pitch = clamp(look.pitch + dy, -1.25, 1.25);
    nudge();
  }
  function flushPointerLock() {
    lockRaf = 0;
    if (!pointerLocked || (!lockDx && !lockDy)) return;
    const dx = lockDx, dy = lockDy;
    lockDx = lockDy = 0;
    const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight;
    const center = [w * .5, h * .5];
    turn({from:center, to:[center[0] + dx, center[1] + dy], start:center,
      w, h, speed:dragSettings.speed, mode:'look', hover:true, session:{}});
  }
  function lockedMouseMove(e) {
    if (!pointerLocked || document.pointerLockElement !== canvas) return;
    lockDx += Number(e.movementX) || 0;
    lockDy += Number(e.movementY) || 0;
    if (!lockRaf) lockRaf = requestAnimationFrame(flushPointerLock);
  }
  function requestLookLock() {
    if (!ready || touchUI || pointerLocked || typeof canvas.requestPointerLock !== 'function') return;
    canvas.focus({preventScroll:true});
    try {
      const pending = canvas.requestPointerLock();
      if (pending?.catch) pending.catch(() => {});
    } catch (_) {
      /* The browser reports a pointerlockerror event when it rejects this. */
    }
  }
  function syncPointerLock() {
    const locked = document.pointerLockElement === canvas;
    pointerLocked = locked;
    document.body.classList.toggle('pointer-locked', locked);
    if (locked) {
      canvas.focus({preventScroll:true});
      dragging = true;
      toast('鼠标已锁定，移动鼠标转动视线，按 Esc 释放');
    } else {
      lockDx = lockDy = 0;
      if (lockRaf) { cancelAnimationFrame(lockRaf); lockRaf = 0; }
      dragging = false;
      clearMotion();
    }
    nudge();
  }
  document.addEventListener('mousemove', lockedMouseMove, {passive:true});
  document.addEventListener('pointerlockchange', syncPointerLock);
  document.addEventListener('pointerlockerror', () => {
    if (!pointerLocked) toast('浏览器未允许鼠标锁定，请重新点击三维画面');
  });
  function zoom(factor,drag) {
    if (!ready && !scene) return;
    if(view==='walk'){walker.zoom(factor);nudge();return;}
    if (riding()) { if (playing) return; freeFromRide(); view = 'free'; viewUI(); }
    orbit.zoom(factor, view === 'overview' || centered, view === 'overview' ? drag : undefined);
  }
  WT.gestures(canvas, {
    start() {
      dragging = true;
      orbit.tween = null;
      $('layers').hidden = true;
      $('open-layers').setAttribute('aria-expanded', 'false');
    },
    end() { dragging = false; nudge(); },
    rotate: turn,
    hover(drag) {
      drag.speed = dragSettings.speed;
      turn(drag);
    },
    pan(drag, multi) {
      if(view==='walk'){turn(drag);return;}
      if (riding()) { if (playing || !multi) { turn(drag); return; } freeFromRide(); view = 'free'; viewUI(); }
      if (view === 'overview' && !multi) { orbit.rotate(drag); return; }
      orbit.pan(drag,view === 'overview');
    },
    zoom,
    tap(x, y) {
      if (restore() || !ready) return;
      select(scene.pick(x, y));
    },
    double(x, y) {
      if (restore() || !ready) return;
      const id = scene.pick(x, y) || selected;
      if (id) { if(view==='walk') walkTo(building(id)); else {select(id);observe(id);} }
    }
  }, $('labels'));
  canvas.addEventListener('click', requestLookLock);

  /* ---------- 控件 ---------- */
  $('views').addEventListener('click', e => {
    const b = e.target.closest('button[data-view]');
    if (b) setView(b.dataset.view);
  });
  $('play').addEventListener('click', () => setPlaying(!playing));
  $('prev').addEventListener('click', () => goStop(stopAt(now) - 1));
  $('next').addEventListener('click', () => goStop(stopAt(now) + 1));
  $('rate').addEventListener('change', syncAudio);
  $('sound').addEventListener('click', () => {
    setSound(!soundOn);
    if (soundOn && !playing) toast('声音会跟随乘车播放');
  });
  $('seek').addEventListener('input', () => {
    scrubbing = true;
    if (!riding()) view = 'pov';
    seek(Number($('seek').value));
    viewUI();
  });
  ['change', 'pointerup', 'pointercancel', 'blur'].forEach(n => $('seek').addEventListener(n, () => { scrubbing = false; }));

  $('compass').addEventListener('click', () => {
    if(view==='walk'){walker.grip=null;walker.yaw=-.058;nudge();return;}
    if (riding()) { if (playing) setPlaying(false); freeFromRide(); view = 'free'; viewUI(); }
    if (view === 'free' && !centered) { orbit.look({w:canvas.clientWidth,h:canvas.clientHeight},true); return; }
    const p = orbit.pose;
    orbit.moveTo({ ...p, yaw: -0.058, target: p.target.slice() });
  });
  $('zoom-in').addEventListener('click', () => { if (playing) setPlaying(false); zoom(1.35); });
  $('zoom-out').addEventListener('click', () => { if (playing) setPlaying(false); zoom(1 / 1.35); });
  $('reset').addEventListener('click', () => { select(0); setView('overview'); });

  function layers(open) {
    $('layers').hidden = !open;
    $('open-layers').setAttribute('aria-expanded', String(open));
    if (open) { if(view==='walk')clearMotion(); $('layers').querySelector('[aria-pressed="true"]').focus(); if (narrow()) select(0); }
  }
  $('open-layers').addEventListener('click', () => layers($('layers').hidden));
  $('sun').addEventListener('click', e => {
    const b = e.target.closest('button[data-sun]');
    if (!b) return;
    opts.sun = b.dataset.sun;
    $('sun').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    invalidate();
  });
  $('rail-toggle').addEventListener('click', () => setRail(!railOn()));
  $('opt-rail').addEventListener('change', e => setRail(e.target.checked));
  $('opt-train').addEventListener('change', e => {
    trainChosen = true;
    opts.train = e.target.checked;
    invalidate();
  });
  ['trees', 'shadow', 'light', 'marks', 'map'].forEach(key => {
    const box = $('opt-' + key);
    box.checked = opts[key];
    box.addEventListener('change', () => {
      opts[key] = box.checked;
      if (key === 'map') $('minimap').hidden = !box.checked;
      invalidate();
    });
  });
  if (narrow()) { opts.map = $('opt-map').checked = false; $('minimap').hidden = true; }

  /* 目录 */
  function openCatalog(open) {
    if (open && !catalog) return;
    $('catalog').hidden = !open;
    $('open-catalog').setAttribute('aria-expanded', String(open));
    if (open) {
      if(view==='walk')clearMotion();
      layers(false);
      catalog.reveal();
      (matchMedia('(pointer: coarse)').matches ? $('close-catalog') : $('search')).focus();
    }
    invalidate();
  }
  $('open-catalog').addEventListener('click', () => openCatalog($('catalog').hidden));
  $('close-catalog').addEventListener('click', () => { openCatalog(false); $('open-catalog').focus(); });
  $('tabs').addEventListener('click', e => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    $('tabs').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    catalog.show(b.dataset.tab);
    catalog.reveal();
  });
  const dismiss = () => { if (narrow()) openCatalog(false); };
  document.querySelector('.quick').addEventListener('click', e => {
    const b = e.target.closest('button[data-quick]');
    if (!b || !ready) return;
    dismiss();
    if (b.dataset.quick === '6') { walkTo(data.stops[6],true); return; }
    goStop(Number(b.dataset.quick));
  });

  const help = WT.dialog($('help'), { initial: '.sheet-close' });
  $('open-help').addEventListener('click', () => {clearMotion();help.open();});
  $('help').addEventListener('transitionend',invalidate);
  $('hide').addEventListener('click', () => {
    document.body.classList.add('clean');
    canvas.focus();
    toast('点一下画面恢复界面');
    invalidate();
  });
  function fullscreen() {
    const root = document.documentElement;
    if (document.fullscreenElement) document.exitFullscreen();
    else if (root.requestFullscreen) root.requestFullscreen().catch(() => toast('浏览器没有允许全屏'));
    else toast('这台设备的浏览器不支持网页全屏');
  }
  $('full').addEventListener('click', fullscreen);
  document.addEventListener('fullscreenchange', () => {
    const on = !!document.fullscreenElement;
    WT.setIcon($('full').firstElementChild, on ? 'unfull' : 'full');
    $('full').setAttribute('aria-label', on ? '退出全屏' : '全屏');
  });

  /* ---------- 键盘 ---------- */
  document.addEventListener('keydown', e => {
    if (WT.topDialog() || e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target, key = e.key.toLowerCase();
    if (key === 'escape') {
      if (restore()) return;
      if (!$('catalog').hidden) { openCatalog(false); $('open-catalog').focus(); }
      else if (!$('layers').hidden) { layers(false); $('open-layers').focus(); }
      else if (!$('card').hidden) select(0);
      return;
    }
    if (t.matches && t.matches('input[type="search"], #drag-speed, select, textarea')) return;
    if (key === 'g' && ready) {
      if (!e.repeat) setView(view==='walk'?'free':'walk');
      return;
    }
    if(view==='walk' && key==='v'){
      if (!e.repeat)setWalkEye();
      return;
    }
    if(view==='walk' && movementKeys.has(key)){
      if(key!=='shift')e.preventDefault();
      if(!$('catalog').hidden || !$('layers').hidden)return;
      if(key!=='shift' && selected)select(0);
      walker.keys.add(key);
      invalidate();
      return;
    }
    if (t === $('seek') && (key === 'arrowleft' || key === 'arrowright')) {
      e.preventDefault();
      if (ready) seek(now + (key === 'arrowleft' ? -5 : 5));
      return;
    }
    if (key === ' ') {
      if (t.matches('button, a, input')) {
        if (t.matches(':focus-visible') && t !== $('seek')) return;
        t.blur();
      }
      e.preventDefault();
      if (!e.repeat) setPlaying(!playing);
    } else if (key === 'arrowleft') { e.preventDefault(); goStop(stopAt(now) - 1); }
    else if (key === 'arrowright') { e.preventDefault(); goStop(stopAt(now) + 1); }
    else if (key === 'r' && ready) setRail(!railOn());
    else if (key === 'h') { if (!restore()) $('hide').click(); }
    else if (key === 'f') fullscreen();
    else if (key === '+' || key === '=') zoom(1.3);
    else if (key === '-') zoom(1 / 1.3);
    else if (key === '0' && ready) $('reset').click();
  });

  /* ---------- 启动 ---------- */
  if (!document.documentElement.requestFullscreen) $('full').hidden = true;
  new ResizeObserver(dockSize).observe(document.querySelector('.dock'));
  railUI();
  document.body.classList.add('booting');
  document.querySelectorAll('[data-need]').forEach(b => { b.disabled = true; });
  $('retry').addEventListener('click', () => location.reload());
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); fail('图形设备中断了，请重新加载页面。'); });
  new ResizeObserver(() => invalidate()).observe(canvas);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { clearMotion();clearTimeout(leavesTimer);if (playing) setPlaying(false); }
    else invalidate();
  });
  window.addEventListener('pageshow', e => {
    if (!e.persisted || !data) return;
    if (WT.syncRail()) railUI();
    const t = WT.savedTime();
    if (t != null && Math.abs(t - now) > 0.6) seek(t);
    invalidate();
  });
  boot().then(() => {
    if (!ready) return;
    catalog = WT.catalog(data, {
      list: $('list'), empty: $('empty'), search: $('search'),
      onStop: i => { dismiss(); goStop(i); },
      onBuilding: id => { dismiss(); if(view==='walk'){walkTo(building(id));return;} select(id); observe(id); }
    });
    minimap = WT.minimap($('minimap'), data, (x, y) => {
      if(view==='walk'){walkTo([x,y]);return;}
      if (playing) setPlaying(false);
      if (riding()) freeFromRide();
      view = 'free';
      walking = false;
      centered = false;
      const p = orbit.pose;
      orbit.moveTo({ ...p, target: [x, y, 4], dist: clamp(p.dist, 60, 320), pitch: Math.max(p.pitch, 0.45) });
      viewUI();
    });
    const params=new URLSearchParams(location.search);
    const spot = params.get('spot');
    const stop=data.stops.find(s=>String(s.id)===params.get('stop'));
    const landmark = stop || (spot === 'ding' ? data.stops.find(s=>s.name.includes('百年鼎'))
      : spot === 'grove' ? [-1.65,110.3,.013]
      : spot === 'cypress' ? data.stops.find(s=>s.name==='六朝松')
      : spot === 'bridge' ? data.stops.find(s=>s.name.includes('天桥'))
      : spot === 'ginkgo' ? [439.92,281,Math.atan2(6.35,52)]
      : spot === 'fountain' ? data.stops.find(s=>s.name==='涌泉池')
      : data.buildings.find(b=>String(b.id)===spot));
    if (landmark || params.get('view')==='walk') {
      walkTo(landmark || (now<.5?[-1.65,110.3]:null),params.get('eye')==='1');
    }
    invalidate();
  });
})();
