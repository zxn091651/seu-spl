/* 首页：放映、十六站、相册、下载。 */
(function () {
  'use strict';
  const { fmt, clamp, el, DURATION } = WT;
  const $ = id => document.getElementById(id);

  const video = $('film');
  const player = $('player');
  const film = new WT.QualityVideo(video, $('screen'), '');
  const seekInput = $('seek-input');

  let chapters = [{ t: 0, name: '南大门', en: 'South Gate' }];
  let started = false, scrubbing = false, current = -1, raf = 0;

  const chapterAt = t => {
    let i = 0;
    while (i + 1 < chapters.length && chapters[i + 1].t <= t + 0.05) i++;
    return i;
  };

  /* ---------- 画面与控件同步 ---------- */
  function paint() {
    const t = film.time;
    const i = chapterAt(t);
    const clock = fmt(t);
    $('now').textContent = clock;
    $('route-clock').textContent = clock;
    $('mini-now').textContent = clock;
    if (!scrubbing) seekInput.value = t;
    seekInput.setAttribute('aria-valuetext', clock + '，' + chapters[i].name + '，全长 ' + fmt(DURATION));
    const bars = $('seek-track').children;
    for (let k = 0; k < bars.length; k++) {
      const a = chapters[k].t, b = k + 1 < chapters.length ? chapters[k + 1].t : DURATION;
      bars[k].style.setProperty('--p', clamp((t - a) / (b - a), 0, 1).toFixed(4));
    }
    placeCar(t);
    const rows = document.querySelectorAll('.station');
    if (i !== current) {
      current = i;
      const c = chapters[i];
      $('here').replaceChildren(el('span', { class: 'num', text: String(i + 1).padStart(2, '0') }), ' ' + c.name);
      $('route-place').textContent = c.name;
      $('mini-place').textContent = c.name;
      rows.forEach((row, k) => {
        row.setAttribute('aria-current', k === i ? 'true' : 'false');
        row.style.setProperty('--p', 0);
      });
      $('profile-marks').querySelectorAll('span').forEach((m, k) => m.classList.toggle('on', k === i));
    }
    if (rows[i]) {
      const a = chapters[i].t, b = i + 1 < chapters.length ? chapters[i + 1].t : DURATION;
      rows[i].style.setProperty('--p', clamp((t - a) / (b - a), 0, 1).toFixed(4));
    }
  }
  function loop() {
    paint();
    raf = video.paused ? 0 : requestAnimationFrame(loop);
  }

  function playState() {
    const on = film.playing;
    for (const id of ['play', 'mini-play']) {
      const b = $(id);
      WT.setIcon(b.firstElementChild, on ? 'pause' : 'play');
      b.setAttribute('aria-label', on ? '暂停' : '播放');
    }
    $('big-play').hidden = started || on || !$('film-error').hidden;
    $('screen').classList.toggle('failed', !$('film-error').hidden);
    if (!on) $('spinner').hidden = true;
    heroLabel();
    wake();
  }
  function heroLabel() {
    const t = film.time;
    $('hero-play-label').textContent = t > 1 && t < DURATION - 1 ? '从 ' + fmt(t) + ' 继续看' : '上车观影';
  }

  function toggle() {
    if (film.playing) { film.pause(); return; }
    start();
  }
  function start() {
    started = true;
    $('film-error').hidden = true;
    if (video.error) film.load(film.time, true);
    else {
      if (video.ended || film.time >= DURATION - 0.1) film.seek(0);
      film.play();
    }
    playState();
  }
  function seek(t) {
    film.seek(t);
    WT.setTime(film.time, true);
    paint();
    heroLabel();
  }
  function showPlayer() {
    const r = $('screen').getBoundingClientRect();
    if (r.top < 0 || r.bottom > innerHeight) {
      player.scrollIntoView({ block: r.height + 120 < innerHeight ? 'center' : 'start', behavior: WT.reduced() ? 'auto' : 'smooth' });
    }
  }
  function jump(t) { seek(t); start(); showPlayer(); }

  video.addEventListener('play', () => { started = true; playState(); if (!raf) loop(); });
  video.addEventListener('pause', () => { playState(); WT.setTime(film.time, true); paint(); });
  video.addEventListener('playing', () => { $('spinner').hidden = true; });
  video.addEventListener('waiting', () => { if (!video.paused) $('spinner').hidden = false; });
  video.addEventListener('canplay', () => { $('spinner').hidden = true; });
  video.addEventListener('ended', () => { playState(); WT.setTime(DURATION, true); paint(); });
  video.addEventListener('timeupdate', () => {
    if (!film.pending && !film.holding && started) WT.setTime(video.currentTime);
    if (!raf) paint();
  });
  video.addEventListener('seeked', () => { if (!film.pending && !film.holding && started) WT.setTime(video.currentTime, true); paint(); });
  video.addEventListener('click', toggle);
  video.addEventListener('dblclick', fullscreen);

  /* 失败后建议换哪一档：原片换流畅（离线换 720p），其余回原片 */
  const fallback = () => (film.quality !== '1080' ? '1080' : WT.smooth ? 'smooth' : '720');

  function failed() {
    const t = film.time;
    film.pending = { t, play: false, rate: Number($('rate').value) };
    $('film-error').hidden = false;
    $('spinner').hidden = true;
    $('film-error-text').textContent = '“' + WT.qualityName(film.quality) + '”读取失败。请检查网络后重试，或换一个版本，进度会停在 ' + fmt(t) + '。';
    $('film-other').textContent = '改用' + WT.qualityName(fallback());
    playState();
  }
  video.addEventListener('error', failed);
  function retry(q) {
    const t = film.time;
    if (q) { film.quality = q; WT.chose(q); qualityUI(); }
    $('film-error').hidden = true;
    started = true;
    film.load(t, true);
    playState();
  }
  $('film-retry').addEventListener('click', () => retry());
  $('film-other').addEventListener('click', () => retry(fallback()));

  $('play').addEventListener('click', toggle);
  $('mini-play').addEventListener('click', toggle);
  $('big-play').addEventListener('click', start);
  $('hero-play').addEventListener('click', () => { start(); showPlayer(); $('play').focus({ preventScroll: true }); });
  $('mini-back').addEventListener('click', () => { showPlayer(); $('play').focus({ preventScroll: true }); });

  /* 清晰度 */
  function qualityUI() {
    $('quality').querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.q === film.quality)));
  }
  $('quality').addEventListener('click', e => {
    const b = e.target.closest('button[data-q]');
    if (!b) return;
    const failedNow = !$('film-error').hidden;
    if (failedNow && b.dataset.q !== film.quality) { retry(b.dataset.q); return; }
    pick(b.dataset.q);
  });
  function pick(q) {
    WT.chose(q);
    film.setQuality(q);
    qualityUI();
    playState();
  }
  WT.stallHint(film, $('screen'), () => pick('smooth'));

  /* 进度条 */
  seekInput.addEventListener('input', () => {
    scrubbing = true;
    seek(Number(seekInput.value));
  });
  seekInput.addEventListener('change', () => { scrubbing = false; });
  seekInput.addEventListener('pointerup', () => { scrubbing = false; });
  const tip = $('seek-tip');
  seekInput.addEventListener('pointermove', e => {
    const r = seekInput.getBoundingClientRect();
    const t = clamp((e.clientX - r.left) / r.width, 0, 1) * DURATION;
    tip.hidden = false;
    tip.textContent = fmt(t) + ' · ' + chapters[chapterAt(t)].name;
    tip.style.left = clamp(e.clientX - r.left, 60, r.width - 60) + 'px';
  });
  seekInput.addEventListener('pointerleave', () => { tip.hidden = true; });

  /* 音量、倍速、字幕 */
  const volume = $('volume');
  function volumeUI() {
    const silent = video.muted || video.volume === 0;
    WT.setIcon($('mute').firstElementChild, silent ? 'mute' : 'volume');
    $('mute').setAttribute('aria-label', silent ? '取消静音' : '静音');
    volume.value = video.muted ? 0 : video.volume;
    volume.style.setProperty('--fill', (volume.value * 100) + '%');
  }
  volume.addEventListener('input', () => { video.volume = Number(volume.value); video.muted = video.volume === 0; });
  $('mute').addEventListener('click', () => { video.muted = !video.muted; if (!video.muted && !video.volume) video.volume = 0.6; });
  video.addEventListener('volumechange', volumeUI);
  volumeUI();
  $('rate').addEventListener('change', e => film.setRate(Number(e.target.value)));
  video.addEventListener('ratechange', () => {
    const v = String(video.playbackRate);
    if ([...$('rate').options].some(o => o.value === v)) $('rate').value = v;
  });

  let track = null;
  if (location.protocol === 'file:') $('cc').hidden = true;
  else {
    track = el('track', { kind: 'captions', src: 'media/sounds.vtt', srclang: 'zh', label: '声音提示' });
    video.append(track);
    track.track.mode = 'disabled';
    $('cc').addEventListener('click', () => {
      const on = $('cc').getAttribute('aria-pressed') !== 'true';
      $('cc').setAttribute('aria-pressed', String(on));
      track.track.mode = on ? 'showing' : 'disabled';
    });
    video.addEventListener('loadedmetadata', () => {
      track.track.mode = $('cc').getAttribute('aria-pressed') === 'true' ? 'showing' : 'disabled';
    });
  }

  /* 全屏 */
  function fullscreen() {
    if (document.fullscreenElement) { document.exitFullscreen(); return; }
    if (player.requestFullscreen) player.requestFullscreen().catch(() => {});
    else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen();
  }
  $('full').addEventListener('click', fullscreen);
  document.addEventListener('fullscreenchange', () => {
    const on = document.fullscreenElement === player;
    WT.setIcon($('full').firstElementChild, on ? 'unfull' : 'full');
    $('full').setAttribute('aria-label', on ? '退出全屏' : '全屏');
    wake();
  });
  let idleTimer = 0;
  function wake() {
    player.classList.remove('idle');
    clearTimeout(idleTimer);
    if (document.fullscreenElement === player && film.playing) {
      idleTimer = setTimeout(() => {
        if (!$('deck').matches(':hover') && !$('deck').querySelector(':focus-visible')) player.classList.add('idle');
      }, 2600);
    }
  }
  player.addEventListener('pointermove', wake);
  player.addEventListener('pointerdown', wake);
  player.addEventListener('focusin', wake);

  /* 键盘：焦点在放映区，或画面可见且焦点未落在其他控件上 */
  let playerSeen = false;
  document.addEventListener('keydown', e => {
    if (WT.topDialog() || e.altKey || e.ctrlKey || e.metaKey) return;
    const a = document.activeElement;
    const inside = player.contains(a);
    if (!inside && !(a === document.body && playerSeen)) return;
    wake();
    const key = e.key.toLowerCase();
    if (a === seekInput && (key === 'arrowleft' || key === 'arrowright')) {
      e.preventDefault(); seek(film.time + (key === 'arrowleft' ? -5 : 5)); return;
    }
    if (a && a.matches('select, input')) {
      if (a !== seekInput) return;
    }
    if (key === ' ' || key === 'k') {
      if (a && a.matches('button, a')) return;
      e.preventDefault(); toggle();
    } else if (key === 'arrowleft' || key === 'arrowright') {
      e.preventDefault(); seek(film.time + (key === 'arrowleft' ? -5 : 5));
    } else if (key === 'm') video.muted = !video.muted;
    else if (key === 'f') fullscreen();
  });

  /* 画面滚出视野后给一条迷你播放条 */
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      playerSeen = entry.intersectionRatio > 0.5;
      $('mini').hidden = !(started && entry.intersectionRatio < 0.15);
    }, { threshold: [0, 0.15, 0.5, 0.75] }).observe($('screen'));
  }

  /* ---------- 十六站与高度曲线 ---------- */
  let heights = null;
  function placeCar(t) {
    const car = $('profile-car');
    if (!heights) { car.hidden = true; return; }
    const i = clamp(t / DURATION * (heights.points.length - 1), 0, heights.points.length - 1);
    const a = Math.floor(i), b = Math.min(a + 1, heights.points.length - 1);
    const z = heights.points[a] + (heights.points[b] - heights.points[a]) * (i - a);
    const h = $('profile-svg').clientHeight;
    car.hidden = false;
    car.style.left = (t / DURATION * 100) + '%';
    car.style.top = (heights.y(z) / 150 * h) + 'px';
  }
  async function loadProfile() {
    try {
      const res = await fetch('data/campus.json');
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      const points = [];
      for (let i = 0; i < data.frames.length; i += 6) points.push(data.frames[i][2]);
      const max = Math.max(...points);
      const y = z => 146 - z / max * 112;
      const line = points.map((z, i) => (i ? 'L' : 'M') + (i / (points.length - 1) * 1000).toFixed(1) + ' ' + y(z).toFixed(1)).join('');
      document.querySelector('.profile-line').setAttribute('d', line);
      document.querySelector('.profile-area').setAttribute('d', line + 'L1000 150L0 150Z');
      heights = { points, y };
      paint();
    } catch (_) {
      $('profile').hidden = true;
    }
  }
  $('profile').addEventListener('click', e => {
    const r = $('profile').getBoundingClientRect();
    jump(clamp((e.clientX - r.left) / r.width, 0, 1) * DURATION);
  });
  if ('IntersectionObserver' in window) {
    const lazy = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      lazy.disconnect();
      loadProfile();
    }, { rootMargin: '700px' });
    lazy.observe($('route'));
  } else loadProfile();

  const thumbs = [1, 2, 5, 8, 11, 14, 17, 24, 30, 34, 37, 40, 44, 50, 53, 59];
  function buildChapters(list) {
    chapters = list;
    $('stations').replaceChildren(...list.map((c, i) => el('li', null,
      el('button', { type: 'button', class: 'station', 'aria-current': 'false', onclick: () => jump(c.t) },
        el('span', { class: 'station-no', text: String(i + 1).padStart(2, '0') }),
        el('img', { src: 'media/thumbs/' + String(thumbs[i] || 1).padStart(2, '0') + '.webp', alt: '', width: 336, height: 189, loading: 'lazy', decoding: 'async' }),
        el('span', null,
          el('span', { class: 'station-name', text: c.name }),
          el('span', { class: 'station-en', lang: 'en', text: c.en }),
          el('span', { class: 'station-note', text: c.note })),
        el('span', { class: 'station-time num', text: fmt(c.t) })))));
    $('seek-track').replaceChildren(...list.map((c, i) => {
      const bar = el('i');
      bar.style.flex = ((i + 1 < list.length ? list[i + 1].t : DURATION) - c.t) + ' 1 0';
      return bar;
    }));
    $('profile-marks').replaceChildren(...list.map((c, i) => {
      const mark = el('span', { text: String(i + 1).padStart(2, '0') });
      mark.style.left = clamp(c.t / DURATION * 100, 0.7, 99.3) + '%';
      return mark;
    }));
    current = -1;
    paint();
  }

  async function loadSummary() {
    try {
      const res = await fetch('data/summary.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(res.status);
      const data = await res.json();
      buildChapters(data.chapters);
      document.querySelectorAll('[data-size]').forEach(n => {
        const bytes = data.size && data.size[n.dataset.size];
        if (!bytes) return;
        n.textContent = bytes >= 1048576 ? (bytes / 1048576).toFixed(bytes >= 104857600 ? 0 : 1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
      });
    } catch (_) {
      $('stations').replaceChildren(el('li', { class: 'stations-wait' }, '车次表没有读到。',
        el('button', { type: 'button', class: 'btn btn-line', onclick: loadSummary }, '再试一次')));
    }
  }

  /* ---------- 相册 ---------- */
  const album = [
    ['plane-trees', '梧桐树廊', 'Plane Tree Walk', 'c', 'big'], ['gate', '南大门', 'South Gate', 'c'],
    ['library', '孟芳图书馆', 'Mengfang Library', 'c'], ['zhongda', '中大院', 'Zhongda Hall', 'c'],
    ['avenue', '中央大道', 'Central Avenue', 'c'], ['chapel', '六朝松', 'Six Dynasties Cypress', 'c'],
    ['great-hall', '大礼堂', 'Great Auditorium', 'c', 'half'], ['dome', '铜绿穹顶', 'The Copper Dome', 'c', 'half'],
    ['aerial', '校园鸟瞰', 'Above Sipailou', 'c'], ['ginkgo', '文昌银杏', 'Wenchang Ginkgo', 'c', 'big'],
    ['river', '珍珠河与天桥', 'Pearl River and Footbridge', 'c'], ['west', '校西', 'West Campus', 'c'],
    ['south', '沙塘园', 'Shatangyuan', 'c'], ['cheng', '成园', 'Chengyuan', 'c'],
    ['ding', '大草坪 · 百年鼎', 'Centenary Ding', 'c'],
    ['new-library', '四牌楼图书馆 · 新馆', 'Sipailou Library', 'c'],
    ['museum', '校史馆', 'University History Museum', 'c'],
    ['gymnasium', '老体育馆', 'Historic Gymnasium', 'c'],
    ['qunying', '群英楼', 'Qunying Residence', 'c'],
    ['huicui', '荟萃楼', 'Huicui Residence', 'c'],
    ['loop', '环绕穹顶', 'Around the Dome', 'r', 'big'], ['ride', '枝叶下的轨道', 'Under the Boughs', 'r'],
    ['water', '掠过水面', 'Over the Water', 'r'], ['fountain', '涌泉池', 'Fountain Court', 'c'],
    ['dusk', '午后的池畔', 'Afternoon by the Fountain', 'c'], ['depart', '南门发车', 'Departure', 'r'],
    ['tram', '梧桐号', 'The Plane Tree Car', 'r', 'half'], ['aboard', '车厢尾部', 'Aboard', 'r', 'half']
  ];
  const box = WT.lightbox();
  const walks = { ding:'ding', 'new-library':6, gymnasium:30, museum:31, qunying:112, huicui:113,
    'plane-trees':'grove', avenue:'grove', gate:12, 'great-hall':1, dome:1, library:7, zhongda:17, chapel:'cypress', river:'bridge',
    west:112, south:43, cheng:33, ginkgo:'ginkgo', fountain:'fountain', dusk:'fountain' };
  function openWalk(item, extra) {
    const spot=walks[item.id];
    if (!spot) return;
    const page=location.protocol==='file:'||window.splFiles?'explore/index.html':'explore/';
    const href=page+'?view=walk&rail=0&eye=1&spot='+spot+'&t='+WT.time().toFixed(2);
    extra.append(el('a',{class:'lb-walk',href,text:'走到这里 ↗','aria-label':'在三维校园里走到'+item.title}));
  }
  function buildAlbum(filter) {
    const list = album.filter(a => filter === 'all' || a[3] === (filter === 'ride' ? 'r' : 'c'));
    const items = list.map(a => ({ src: 'media/gallery/' + a[0] + '.webp', title: a[1], sub: a[2], id:a[0] }));
    $('mosaic').replaceChildren(...list.map((a, i) => {
      let size = filter === 'all' ? a[4] : null;
      if (filter !== 'all') {
        const rest = list.length % 3;
        if ((rest === 2 && i >= list.length - 2) || (rest === 1 && i >= list.length - 4)) size = 'half';
      }
      const img = el('img', {
        src: 'media/thumbs/' + a[0] + '.webp', alt: a[1], width: 720, height: 405, loading: 'lazy', decoding: 'async'
      });
      if (size) {
        img.setAttribute('srcset', 'media/thumbs/' + a[0] + '.webp 720w, media/gallery/' + a[0] + '.webp 2048w');
        img.setAttribute('sizes', size === 'big' ? '(max-width: 860px) 100vw, 66vw' : '(max-width: 860px) 50vw, 50vw');
      }
      return el('li', { class: size || null },
        el('button', { type: 'button', 'aria-label': '放大查看 ' + a[1], onclick: () => { film.pause(); box.open(items, i, openWalk); } },
          img, el('span', { 'aria-hidden': 'true', text: a[1] })));
    }));
  }
  $('album-filter').addEventListener('click', e => {
    const b = e.target.closest('button[data-filter]');
    if (!b) return;
    $('album-filter').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    buildAlbum(b.dataset.filter);
  });

  /* ---------- 首屏落叶：少量、缓慢，离屏即停 ---------- */
  function leaves() {
    const canvas = document.querySelector('.hero-leaves');
    const ctx = canvas.getContext('2d');
    if (!ctx || !window.Path2D) return;
    const shape = new Path2D(document.querySelector('#leaf path').getAttribute('d'));
    const colors = ['#ffc12b', '#ff9a14', '#f56a12', '#ffd54a'];
    let w = 0, h = 0, list = [], id = 0, last = 0, visible = true;
    const spawn = first => ({
      x: Math.random(), y: first ? Math.random() : -0.08, size: 9 + Math.random() * 17,
      fall: 0.028 + Math.random() * 0.035, sway: 12 + Math.random() * 34, phase: Math.random() * 6.3,
      spin: (Math.random() - 0.5) * 1.3, angle: Math.random() * 6.3, color: colors[Math.random() * colors.length | 0]
    });
    function size() {
      const dpr = Math.min(devicePixelRatio || 1, 2);
      w = canvas.clientWidth; h = canvas.clientHeight;
      canvas.width = w * dpr; canvas.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const n = w < 700 ? 8 : 16;
      list = Array.from({ length: n }, () => spawn(true));
    }
    function frame(ts) {
      const dt = Math.min((ts - (last || ts)) / 1000, 0.05);
      last = ts;
      ctx.clearRect(0, 0, w, h);
      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        p.y += p.fall * dt * (0.7 + p.size / 30);
        p.phase += dt * 1.1;
        p.angle += p.spin * dt;
        p.x += dt * 0.006;
        if (p.y > 1.08 || p.x > 1.08) list[i] = spawn(false);
        ctx.save();
        ctx.translate(p.x * w + Math.sin(p.phase) * p.sway, p.y * h);
        ctx.rotate(p.angle);
        ctx.scale(p.size / 64 * (0.3 + 0.7 * Math.abs(Math.cos(p.phase * 0.8))), p.size / 64);
        ctx.translate(-32, -32);
        ctx.fillStyle = p.color;
        ctx.fill(shape);
        ctx.restore();
      }
      id = requestAnimationFrame(frame);
    }
    function run() {
      const on = visible && !document.hidden && !WT.reduced();
      if (on && !id) { last = 0; id = requestAnimationFrame(frame); }
      if (!on && id) { cancelAnimationFrame(id); id = 0; }
      if (WT.reduced()) ctx.clearRect(0, 0, w, h);
    }
    size();
    let width = w;
    addEventListener('resize', () => { if (Math.abs(canvas.clientWidth - width) > 40) { size(); width = w; } });
    document.addEventListener('visibilitychange', run);
    window.matchMedia('(prefers-reduced-motion: reduce)').addEventListener?.('change', run);
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => { visible = e.isIntersecting; run(); }).observe(canvas);
    }
    run();
  }

  /* ---------- 启动 ---------- */
  function restore(t) {
    if (t > 0.5 && t < DURATION - 0.5) {
      film.pending = { t, play: false, rate: Number($('rate').value) };
      if (video.readyState >= 1) film.apply();
      WT.setTime(t, true);
    }
    paint();
    heroLabel();
  }
  buildAlbum('all');
  leaves();
  /* 片源由脚本指定：直达流畅版时不会先去请求原片 */
  if (WT.wantsSmooth()) film.quality = 'smooth';
  qualityUI();
  video.poster = matchMedia('(max-width: 820px)').matches ? 'media/cover-small.webp' : 'media/cover.webp';
  video.src = film.url;
  restore(WT.initialTime());
  if (video.error) failed();
  loadSummary();

  window.addEventListener('pageshow', e => {
    if (!e.persisted) return;
    const t = WT.savedTime();
    if (t != null && Math.abs(t - film.time) > 0.6) { seek(t); }
    playState();
  });
})();
