/* 路线导览：一条时间轴驱动选景、影片、地图与高度曲线。 */
(function () {
  'use strict';
  const { el, fmt, clamp, DURATION } = WT;
  const $ = id => document.getElementById(id);

  const video = $('film');
  const viewer = $('viewer');
  const film = new WT.QualityVideo(video, viewer, '../');
  const profile = $('profile');
  const rateSelect = $('rate');

  let data = null, map = null, points = [], peak = 1;
  let now = WT.initialTime();
  let mode = 'stills', clockOn = false, raf = 0, last = 0;
  let current = -1, onlineQuality = '1080', onlineFailed = false;
  let localUrl = null, probeToken = 0;

  const isPlaying = () => (mode === 'stills' ? clockOn : film.playing);
  const steady = () => !film.pending && !film.holding;

  /* ---------- 时间轴取样（与影片一致，158.25 秒切镜处不插值） ---------- */
  function camera(t) {
    const a = data.frames, rate = data.sampleRate;
    const q = clamp(t * rate, 0, a.length - 1);
    const i = Math.min(Math.floor(q), a.length - 2);
    const k = t < 158.25 && (i + 1) / rate >= 158.25 ? 0 : q - i;
    const v = a[i].map((x, n) => x + (a[i + 1][n] - x) * k);
    return { x: v[0], y: v[1], z: v[2], fx: v[3], fy: v[4], fov: v[9], distance: v[10] };
  }
  function stopAt(t) {
    let i = 0;
    while (i + 1 < data.stops.length && data.stops[i + 1].t <= t + 0.05) i++;
    return i;
  }

  /* ---------- 画面刷新 ---------- */
  function render() {
    if (!data) return;
    const cam = camera(now);
    const i = stopAt(now);
    if (i !== current) showStop(i);
    $('clock').textContent = fmt(now);
    $('km').textContent = (cam.distance / 1000).toFixed(2);
    $('height').textContent = cam.z.toFixed(1);
    map.update(cam, i);
    profile.setAttribute('aria-valuenow', Math.round(now));
    profile.setAttribute('aria-valuetext', fmt(now) + '，' + data.stops[i].name + '，镜头高度 ' + cam.z.toFixed(0) + ' 米');
    drawProfile();
  }

  let stillFront = $('still-a'), stillBack = $('still-b'), stillWanted = '';
  function showStill() {
    if (mode !== 'stills' || current < 0) return;
    const stop = data.stops[current];
    const src = '../' + stop.image;
    if (stillWanted === src) return;
    stillWanted = src;
    const img = stillBack;
    img.onload = () => {
      if (stillWanted !== src || img !== stillBack) return;
      img.classList.add('on');
      stillFront.classList.remove('on');
      stillBack = stillFront;
      stillFront = img;
      stillFront.alt = stop.name + '选景';
      stillBack.alt = '';
      const next = data.stops[current + 1];
      if (next) new Image().src = '../' + next.image;
    };
    img.src = src;
  }

  function showStop(i) {
    current = i;
    const stop = data.stops[i];
    let chapter = 0;
    while (chapter + 1 < data.chapters.length && data.chapters[chapter + 1].t <= stop.t + 0.05) chapter++;
    $('place-no').textContent = String(i + 1).padStart(2, '0');
    $('place-name').textContent = stop.name;
    const walk=$('walk-stop');
    walk.hidden=false;
    const page=location.protocol==='file:'||window.splFiles?'../explore/index.html':'../explore/';
    walk.href=page+'?view=walk&rail=0&eye=1&stop='+stop.id+'&t='+stop.t.toFixed(2);
    walk.setAttribute('aria-label','走到这里，在三维校园里看'+stop.name);
    $('place-en').textContent = stop.en;
    $('place-note').textContent = data.chapters[chapter].note;
    $('stillbox').setAttribute('aria-label', '放大查看 ' + stop.name);
    showStill();
    const list = $('places');
    list.querySelectorAll('[aria-current="true"]').forEach(b => b.setAttribute('aria-current', 'false'));
    const row = list.children[i];
    if (row) {
      row.firstElementChild.setAttribute('aria-current', 'true');
      const r = row.getBoundingClientRect(), box = list.getBoundingClientRect();
      if (box.height && (r.top < box.top || r.bottom > box.bottom)) list.scrollTop += r.top - box.top - box.height / 2 + r.height / 2;
    }
  }

  /* ---------- 高度曲线 ---------- */
  function drawProfile() {
    const w = profile.clientWidth, h = profile.clientHeight;
    if (!w || !h) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (profile.width !== Math.round(w * dpr) || profile.height !== Math.round(h * dpr)) {
      profile.width = Math.round(w * dpr);
      profile.height = Math.round(h * dpr);
    }
    const c = profile.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    const x = t => 8 + t / DURATION * (w - 16);
    const y = z => h - 9 - z / peak * (h - 22);
    const line = new Path2D();
    points.forEach((z, n) => {
      const px = x(n / (points.length - 1) * DURATION);
      n ? line.lineTo(px, y(z)) : line.moveTo(px, y(z));
    });
    const area = new Path2D(line);
    area.lineTo(x(DURATION), h - 7);
    area.lineTo(x(0), h - 7);
    area.closePath();
    c.fillStyle = '#ffe7a8';
    c.fill(area);
    c.save();
    c.beginPath();
    c.rect(0, 0, x(now), h);
    c.clip();
    c.fillStyle = '#ffbb1f';
    c.fill(area);
    c.restore();
    c.lineWidth = 2; c.lineJoin = 'round'; c.strokeStyle = '#d9480b';
    c.stroke(line);
    c.fillStyle = '#435379';
    for (const chapter of data.chapters) c.fillRect(x(chapter.t), h - 6, 1.5, 5);
    const cam = camera(now);
    c.fillStyle = '#1763d6';
    c.fillRect(x(now) - 1, 2, 2, h - 9);
    c.beginPath();
    c.arc(x(now), y(cam.z), 6.5, 0, Math.PI * 2);
    c.fill();
    c.lineWidth = 2.5; c.strokeStyle = '#ffffff'; c.stroke();
  }

  /* ---------- 播放与定位 ---------- */
  function playState() {
    const on = isPlaying();
    WT.setIcon($('play').firstElementChild, on ? 'pause' : 'play');
    $('play').setAttribute('aria-label', on ? '暂停' : '播放');
    if (on && !raf) { last = 0; raf = requestAnimationFrame(tick); }
  }
  function tick(ts) {
    raf = 0;
    const dt = last ? Math.min((ts - last) / 1000, 0.25) : 0;
    last = ts;
    if (!isPlaying()) return;
    if (mode === 'stills') {
      now = Math.min(DURATION, now + dt * Number(rateSelect.value));
      if (now >= DURATION) { clockOn = false; WT.setTime(now, true); playState(); } else WT.setTime(now);
    } else if (steady()) {
      now = video.currentTime;
    }
    render();
    if (isPlaying()) raf = requestAnimationFrame(tick);
  }
  function play() {
    if (!data) return;
    if (now >= DURATION - 0.1) seek(0);
    if (mode === 'stills') clockOn = true;
    else film.play();
    playState();
  }
  function pause() {
    if (mode === 'stills') clockOn = false;
    else film.pause();
    WT.setTime(now, true);
    playState();
  }
  const toggle = () => (isPlaying() ? pause() : play());
  function seek(t) {
    if (!data) return;
    now = clamp(t, 0, DURATION);
    if (mode !== 'stills') film.seek(now);
    WT.setTime(now, true);
    render();
  }
  function goStop(i) {
    if (!data) return;
    seek(data.stops[clamp(i, 0, data.stops.length - 1)].t);
  }

  /* ---------- 三种模式 ---------- */
  function notice(text) {
    $('notice').hidden = !text;
    $('notice').textContent = text || '';
  }
  function modeUI() {
    $('modes').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    const movie = mode !== 'stills';
    video.hidden = !movie;
    $('stillbox').hidden = movie;
    $('quality').hidden = !(mode === 'online' || (mode === 'stills' && onlineFailed));
    $('quality').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.q === onlineQuality)));
    $('reselect').hidden = mode !== 'local';
    $('mute').hidden = !movie;
    $('full').hidden = !movie;
    if (!movie) $('busy').hidden = true;
  }
  function releaseLocal() {
    if (localUrl) URL.revokeObjectURL(localUrl);
    localUrl = null;
    delete film.sources.local;
  }
  function toStills(keepPlaying) {
    mode = 'stills';
    film.unload();
    releaseLocal();
    clockOn = keepPlaying;
    modeUI();
    stillWanted = '';
    showStill();
    playState();
    render();
  }
  function toMovie(kind, keepPlaying) {
    mode = kind;
    clockOn = false;
    if (kind === 'online') { releaseLocal(); film.quality = onlineQuality; onlineFailed = false; }
    else film.quality = 'local';
    modeUI();
    notice('');
    $('busy').hidden = false;
    film.load(Math.min(now, DURATION - 0.05), keepPlaying, Number(rateSelect.value));
    playState();
    render();
  }
  function setMode(next) {
    ++probeToken;
    if (next === 'local') {
      if (mode !== 'local') $('file').click();
      return;
    }
    if (next === mode) return;
    const was = isPlaying();
    notice('');
    if (next === 'stills') toStills(was);
    else toMovie('online', was);
  }
  $('modes').addEventListener('click', e => {
    const b = e.target.closest('button[data-mode]');
    if (b) setMode(b.dataset.mode);
  });
  $('reselect').addEventListener('click', () => $('file').click());

  /* 本地文件：先验时长，再切换；全程只在本机读取 */
  $('file').addEventListener('change', () => {
    const file = $('file').files[0];
    $('file').value = '';
    if (!file) return;
    const token = ++probeToken;
    const url = URL.createObjectURL(file);
    const probe = document.createElement('video');
    probe.preload = 'metadata';
    probe.muted = true;
    const done = (ok, message) => {
      clearTimeout(timer);
      probe.onloadedmetadata = probe.onerror = null;
      probe.removeAttribute('src');
      probe.load();
      if (!ok || token !== probeToken) {
        URL.revokeObjectURL(url);
        if (token === probeToken) notice(message);
        return;
      }
      const was = isPlaying();
      film.unload();
      releaseLocal();
      localUrl = url;
      film.sources.local = url;
      toMovie('local', was);
    };
    const timer = setTimeout(() => done(false, '读取这个文件超时了。请换一个本片的 MP4。'), 12000);
    probe.onloadedmetadata = () => {
      const d = probe.duration;
      if (!probe.videoWidth) done(false, '这个文件里没有读到画面。请选择本片的 MP4。');
      else if (!(Math.abs(d - DURATION) <= 1.5)) done(false, '时长是 ' + (isFinite(d) ? fmt(d) : '未知') + '，本片应为 02:48。请选择《梧桐之下》的 MP4。');
      else done(true);
    };
    probe.onerror = () => done(false, window.splFiles
      ? '浏览器没能打开所选视频。点「内置影片」即可直接播放离线包里的原片。'
      : '浏览器没能打开所选视频。请选择本片的 H.264 MP4，也可切换到「在线影片」。');
    probe.src = url;
  });

  $('quality').addEventListener('click', e => {
    const b = e.target.closest('button[data-q]');
    if (b) pick(b.dataset.q);
  });
  function pick(q) {
    onlineQuality = q;
    WT.chose(q);
    if (mode === 'online') { film.setQuality(onlineQuality); modeUI(); playState(); }
    else toMovie('online', isPlaying());
  }
  WT.stallHint(film, viewer, () => pick('smooth'));

  video.addEventListener('play', () => { if (mode !== 'stills') playState(); });
  video.addEventListener('pause', () => {
    if (mode === 'stills') return;
    if (steady() && data) WT.setTime(now, true);
    playState();
  });
  const follow = () => {
    if (mode === 'stills' || !steady()) return;
    now = video.currentTime;
    WT.setTime(now, video.paused);
    render();
  };
  video.addEventListener('timeupdate', follow);
  video.addEventListener('seeked', follow);
  video.addEventListener('ended', () => { if (mode !== 'stills') { now = DURATION; WT.setTime(now, true); playState(); render(); } });
  video.addEventListener('waiting', () => { if (mode !== 'stills' && !video.paused) $('busy').hidden = false; });
  ['canplay', 'playing', 'seeked'].forEach(n => video.addEventListener(n, () => { $('busy').hidden = true; }));
  video.addEventListener('error', () => {
    if (mode === 'stills' || !video.getAttribute('src')) return;
    const local = mode === 'local';
    const was = film.playing;
    onlineFailed = !local;
    toStills(was);
    notice(local ? (window.splFiles ? '已回到选景。点「内置影片」可直接播放离线包中的原片。' : '本地影片播放失败，已换成选景继续导览。可以重新选择文件。')
      : '“' + WT.qualityName(onlineQuality) + '”读取失败，已换成选景继续导览。可点下方按钮重试或换一个版本。');
  });
  video.addEventListener('click', toggle);

  $('mute').addEventListener('click', () => { video.muted = !video.muted; });
  video.addEventListener('volumechange', () => {
    WT.setIcon($('mute').firstElementChild, video.muted ? 'mute' : 'volume');
    $('mute').lastElementChild.textContent = $('mute').title = video.muted ? '取消静音' : '静音';
  });
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (viewer.requestFullscreen) viewer.requestFullscreen().catch(() => {});
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  }
  $('full').addEventListener('click', fullscreen);

  $('play').addEventListener('click', toggle);
  $('prev').addEventListener('click', () => goStop(current - 1));
  $('next').addEventListener('click', () => goStop(current + 1));
  rateSelect.addEventListener('change', () => film.setRate(Number(rateSelect.value)));

  /* 曲线点按与拖动 */
  let scrubbing = false;
  const scrub = e => {
    const r = profile.getBoundingClientRect();
    seek(clamp((e.clientX - r.left - 8) / (r.width - 16), 0, 1) * DURATION);
  };
  profile.addEventListener('pointerdown', e => { scrubbing = true; profile.setPointerCapture(e.pointerId); scrub(e); });
  profile.addEventListener('pointermove', e => { if (scrubbing) scrub(e); });
  profile.addEventListener('pointerup', () => { scrubbing = false; });
  profile.addEventListener('pointercancel', () => { scrubbing = false; });
  profile.addEventListener('keydown', e => {
    const to = { ArrowUp: now + 5, ArrowDown: now - 5, Home: 0, End: DURATION }[e.key];
    if (to != null) { e.preventDefault(); seek(to); }
  });
  new ResizeObserver(() => data && drawProfile()).observe(profile);

  /* ---------- 目录 ---------- */
  const dirModal = WT.dialog($('dir-modal'), { initial: '.sheet-close' });
  const helpModal = WT.dialog($('help'));
  const aboutModal = WT.dialog($('about'), { initial: '.sheet-close' });
  $('open-directory').addEventListener('click', () => {
    dirModal.open();
    const row = $('places').querySelector('[aria-current="true"]');
    if (row) row.scrollIntoView({ block: 'center' });
  });
  $('open-help').addEventListener('click', () => helpModal.open());
  $('open-about').addEventListener('click', () => aboutModal.open());

  const compact = matchMedia('(max-width: 760px), (max-height: 520px), (max-aspect-ratio: 1/1) and (max-width: 900px)');
  function placeDirectory() {
    if (!compact.matches) dirModal.close();
    $(compact.matches ? 'dir-slot' : 'dir-host').append($('directory'));
  }
  compact.addEventListener ? compact.addEventListener('change', placeDirectory) : compact.addListener(placeDirectory);
  placeDirectory();

  function filter() {
    const q = $('search').value.trim().toLowerCase();
    let shown = 0;
    [...$('places').children].forEach((row, i) => {
      const s = data.stops[i];
      const hit = !q || (/^\d+$/.test(q) ? i + 1 === Number(q) : (s.name + ' ' + s.en).toLowerCase().includes(q));
      row.hidden = !hit;
      if (hit) shown++;
    });
    $('empty').hidden = shown > 0;
  }
  function choose(i) {
    goStop(i);
    dirModal.close();
  }
  $('search').addEventListener('input', () => data && filter());
  $('search').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !data) return;
    e.preventDefault();
    const i = [...$('places').children].findIndex(row => !row.hidden);
    if (i >= 0) choose(i);
  });

  /* ---------- 选景大图 ---------- */
  const box = WT.lightbox();
  function openAlbum() {
    if (!data) return;
    pause();
    const items = data.stops.map(s => ({ src: '../' + s.image, title: s.name, sub: s.en }));
    box.open(items, current, (item, extra, dialog) => {
      const i = items.indexOf(item);
      extra.append(el('button', { type: 'button', class: 'btn btn-gold', text: '跳到这里', onclick: () => { goStop(i); dialog.close(); } }));
    });
  }
  $('album').addEventListener('click', openAlbum);
  $('stillbox').addEventListener('click', openAlbum);

  /* ---------- 键盘 ---------- */
  document.addEventListener('keydown', e => {
    if (WT.topDialog() || e.altKey || e.ctrlKey || e.metaKey || !data) return;
    const t = e.target;
    if (t.matches && t.matches('input, select, textarea, [contenteditable]')) return;
    if (e.key === ' ') {
      if (t.matches('button, a')) {
        if (t.matches(':focus-visible')) return;
        t.blur();
      }
      e.preventDefault();
      if (!e.repeat) toggle();
    } else if (e.key === 'ArrowLeft' && !e.shiftKey) { e.preventDefault(); goStop(current - 1); }
    else if (e.key === 'ArrowRight' && !e.shiftKey) { e.preventDefault(); goStop(current + 1); }
    else if (e.key === '+' || e.key === '=') map.zoom(1.35);
    else if (e.key === '-') map.zoom(1 / 1.35);
    else if (e.key === '0') map.reset();
    else if (e.key.toLowerCase() === 'f' && mode !== 'stills') fullscreen();
  });

  /* ---------- 启动 ---------- */
  function ready(json) {
    data = json;
    for (let i = 0; i < data.frames.length; i += 6) points.push(data.frames[i][2]);
    peak = Math.max(...points);
    $('places').replaceChildren(...data.stops.map((s, i) => el('li', null,
      el('button', { type: 'button', 'aria-current': 'false', onclick: () => choose(i) },
        el('span', { class: 'no', text: String(i + 1) }),
        el('span', null, el('b', { text: s.name }), el('small', { lang: 'en', text: s.en })),
        el('time', { text: fmt(s.t) })))));
    map = new WT.GuideMap($('map'), data, {
      tip: $('tip'),
      scalebar: $('scalebar'),
      onStop: goStop,
      onFollow: on => $('follow').setAttribute('aria-pressed', String(on))
    });
    $('zoom-in').addEventListener('click', () => map.zoom(1.45));
    $('zoom-out').addEventListener('click', () => map.zoom(1 / 1.45));
    $('zoom-reset').addEventListener('click', () => map.reset());
    $('follow').addEventListener('click', () => {
      if (map.follow) map.setFollow(false);
      else map.engageFollow();
    });
    $('map-wait').hidden = true;
    document.querySelectorAll('.transport button, #album').forEach(b => { b.disabled = false; });
    filter();
    render();
  }
  async function load() {
    $('map-wait').hidden = false;
    $('map-wait').textContent = '正在铺开地图……';
    let json;
    try {
      const res = await fetch('../data/campus.json');
      if (!res.ok) throw new Error(res.status);
      json = await res.json();
    } catch (_) {
      $('map-wait').replaceChildren('地图数据没有读到。 ', el('button', { type: 'button', class: 'btn btn-blue', onclick: load }, '再试一次'));
      return;
    }
    ready(json);
  }

  document.querySelectorAll('.transport button, #album').forEach(b => { b.disabled = true; });
  if (now > 0) WT.setTime(now, true);
  modeUI();
  /* ?quality=smooth 直达：进在线影片，停在当前时刻，等观众按播放 */
  if (WT.wantsSmooth()) {
    onlineQuality = 'smooth';
    toMovie('online', false);
  }
  load();

  window.addEventListener('pageshow', e => {
    if (!e.persisted) return;
    const t = WT.savedTime();
    if (t != null && Math.abs(t - now) > 0.6) seek(t);
    playState();
  });
})();
