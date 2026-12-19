/* 《梧桐之下》三页共用：进度接力、弹层、大图浏览、清晰度无缝切换。 */
(function () {
  'use strict';
  const WT = window.WT = {};
  const DURATION = WT.DURATION = 168;
  const KEY = 'wt.t';

  const clamp = WT.clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  WT.fmt = s => {
    s = Math.max(0, Math.floor(s + 1e-4));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  };
  WT.reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  WT.el = (tag, attrs, ...kids) => {
    const node = document.createElement(tag);
    for (const k in attrs || {}) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v === true ? '' : v);
    }
    node.append(...kids.filter(k => k != null && k !== false));
    return node;
  };

  /* ---------- 存储（隐私模式、离线打开时可能抛错） ---------- */
  WT.store = {
    get(k) { try { return window.sessionStorage.getItem(k); } catch (_) { return null; } },
    set(k, v) { try { window.sessionStorage.setItem(k, v); } catch (_) { /* 无存储环境靠链接参数接力 */ } }
  };

  /* ---------- 影片进度：链接里的 ?t= 优先；前进后退取最新进度 ---------- */
  const query = new URLSearchParams(location.search);
  const parse = v => (v == null || v === '' || !isFinite(+v)) ? null : clamp(+v, 0, DURATION);
  let now = 0, touched = false, lastWrite = 0, lastSecond = -1;

  let nav = '';
  try { nav = performance.getEntriesByType('navigation')[0].type; } catch (_) { /* 旧浏览器 */ }

  /* ---------- 三维页的轨道显隐偏好（null 表示没有手动选过），随链接接力 ---------- */
  const RAIL = 'wt.rail';
  const flag = v => (v === '1' ? true : v === '0' ? false : null);
  let rail = (() => {
    const url = flag(query.get('rail')), saved = flag(WT.store.get(RAIL));
    if (nav === 'back_forward' && saved != null) return saved;
    return url != null ? url : saved;
  })();
  if (rail != null) WT.store.set(RAIL, rail ? '1' : '0');
  WT.rail = () => rail;
  WT.setRail = shown => {
    rail = !!shown;
    WT.store.set(RAIL, rail ? '1' : '0');
    carry();
    address(u => u.searchParams.set('rail', rail ? '1' : '0'));
  };
  /* 从往返缓存回到页面时，取其他页面最后一次的选择 */
  WT.syncRail = () => {
    const saved = flag(WT.store.get(RAIL));
    const changed = saved != null && saved !== rail;
    if (changed) { rail = saved; carry(); }
    return changed;
  };
  WT.railButton = (button, shown) => {
    const text = shown ? '隐藏轨道' : '显示轨道';
    if (button.dataset.shown === String(shown)) return;
    button.dataset.shown = String(shown);
    button.innerHTML = WT.icon(shown ? 'railoff' : 'rail') + '<span>' + text + '</span>';
    button.title = shown ? '收起钢轨和支撑柱，看完整风景' : '显示钢轨和支撑柱';
  };

  WT.initialTime = () => {
    const url = parse(query.get('t'));
    const saved = parse(WT.store.get(KEY));
    if (nav === 'back_forward' && saved != null) return (now = saved);
    if (url != null) return (now = url);
    return (now = saved || 0);
  };
  WT.savedTime = () => parse(WT.store.get(KEY));
  WT.time = () => now;

  function carry() {
    const t = Math.round(now * 10) / 10;
    document.querySelectorAll('a[data-carry]').forEach(a => {
      const [path, hash] = a.dataset.carry.split('#');
      const params = [];
      if (t >= 0.5) params.push('t=' + t);
      if (rail != null) params.push('rail=' + (rail ? 1 : 0));
      const q = params.length ? (path.includes('?') ? '&' : '?') + params.join('&') : '';
      a.setAttribute('href', (path || './') + q + (hash ? '#' + hash : ''));
    });
  }
  function address(change) {
    try {
      const u = new URL(location.href);
      change(u);
      history.replaceState(history.state, '', u.href);
    } catch (_) { /* file:// 下个别浏览器不允许改写地址 */ }
  }
  function persist() {
    lastWrite = Date.now();
    if (!touched) return;
    WT.store.set(KEY, now.toFixed(2));
    address(u => {
      if (now >= 0.5) u.searchParams.set('t', (Math.round(now * 10) / 10).toString());
      else u.searchParams.delete('t');
    });
  }
  WT.setTime = (t, force) => {
    if (!isFinite(t)) return;
    now = clamp(t, 0, DURATION);
    touched = true;
    const second = Math.floor(now);
    if (second !== lastSecond || force) { lastSecond = second; carry(); }
    if (force || Date.now() - lastWrite > 900) persist();
  };
  WT.flush = () => { if (touched) { carry(); persist(); } };
  window.addEventListener('pagehide', WT.flush);
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('a[href]')) WT.flush(); }, true);
  document.addEventListener('visibilitychange', () => { if (document.hidden) WT.flush(); });
  document.addEventListener('DOMContentLoaded', () => { WT.initialTime(); carry(); });

  /* ---------- 弹层：焦点圈定、Esc、滚动锁定 ---------- */
  const stack = [];
  const focusables = root => [...root.querySelectorAll(
    'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea,[tabindex]:not([tabindex="-1"])'
  )].filter(n => !n.closest('[hidden]') && n.getClientRects().length);

  WT.dialog = (root, { onClose, initial } = {}) => {
    let opener = null;
    const api = {
      root,
      get isOpen() { return !root.hidden; },
      open(focusTarget) {
        if (api.isOpen) return;
        opener = document.activeElement;
        root.hidden = false;
        stack.push(api);
        document.documentElement.classList.add('wt-locked');
        const first = focusTarget || (initial && root.querySelector(initial)) || focusables(root)[0];
        if (first) first.focus({ preventScroll: true });
      },
      close() {
        if (!api.isOpen) return;
        root.hidden = true;
        stack.splice(stack.indexOf(api), 1);
        if (!stack.length) document.documentElement.classList.remove('wt-locked');
        if (onClose) onClose();
        if (opener && opener.isConnected && opener.focus) opener.focus({ preventScroll: true });
      },
      toggle() { api.isOpen ? api.close() : api.open(); }
    };
    root.hidden = true;
    root.addEventListener('click', e => {
      if (e.target === root || e.target.closest('[data-close]')) api.close();
    });
    return api;
  };
  WT.topDialog = () => stack[stack.length - 1] || null;
  window.addEventListener('keydown', e => {
    const top = WT.topDialog();
    if (!top) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); top.close(); return; }
    if (e.key === 'Tab') {
      const list = focusables(top.root);
      if (!list.length) return;
      const first = list[0], last = list[list.length - 1];
      if (e.shiftKey && (document.activeElement === first || !top.root.contains(document.activeElement))) {
        e.preventDefault(); last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !top.root.contains(document.activeElement))) {
        e.preventDefault(); first.focus();
      }
    }
  }, true);

  /* ---------- 图标 ---------- */
  const ICONS = {
    play: '<path d="M8 5.2v13.6a.9.9 0 0 0 1.37.77l10.8-6.8a.9.9 0 0 0 0-1.54L9.37 4.43A.9.9 0 0 0 8 5.2Z" fill="currentColor" stroke="none"/>',
    pause: '<path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor" stroke="none"/>',
    prev: '<path d="M6 5v14M19 6.2v11.600L9.500 12z" />',
    next: '<path d="M18 5v14M5 6.2v11.600L14.500 12z" />',
    back: '<path d="M15 5l-7 7 7 7"/>',
    forward: '<path d="M9 5l7 7-7 7"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    volume: '<path d="M4 9.500h3.500L12 6v12l-4.500-3.500H4z"/><path d="M15.500 9a4.200 4.200 0 0 1 0 6M18 6.500a8 8 0 0 1 0 11"/>',
    mute: '<path d="M4 9.500h3.500L12 6v12l-4.500-3.500H4z"/><path d="m16 9.500 5 5M21 9.500l-5 5"/>',
    full: '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
    unfull: '<path d="M9 4v5H4M20 9h-5V4M15 20v-5h5M4 15h5v5"/>',
    cc: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M10.500 10.200a2.600 2.600 0 1 0 0 3.600M17 10.200a2.600 2.600 0 1 0 0 3.600"/>',
    search: '<circle cx="11" cy="11" r="6.500"/><path d="m16 16 4.500 4.500"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.600 9.500a2.500 2.500 0 1 1 3.500 2.300c-.8.400-1.100.9-1.100 1.900"/><path d="M12 17h.01" stroke-width="2.600"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7.500h.01" stroke-width="2.600"/>',
    list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4.500 6h.01M4.500 12h.01M4.500 18h.01" stroke-width="2.800"/>',
    layers: '<path d="m12 4 9 5-9 5-9-5z"/><path d="m3 14 9 5 9-5"/>',
    locate: '<circle cx="12" cy="12" r="3.500"/><circle cx="12" cy="12" r="7.500"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    minus: '<path d="M5 12h14"/>',
    reset: '<path d="M4 12a8 8 0 1 0 2.600-5.900"/><path d="M4 4v5h5"/>',
    eye: '<path d="M2.500 12S6 5.800 12 5.800 21.500 12 21.500 12 18 18.200 12 18.200 2.500 12 2.500 12z"/><circle cx="12" cy="12" r="2.800"/>',
    eyeoff: '<path d="m4 4 16 16"/><path d="M9.500 6.200A9 9 0 0 1 12 5.800c6 0 9.500 6.200 9.500 6.200a17 17 0 0 1-2.600 3.300M6.200 7.800A16 16 0 0 0 2.500 12S6 18.200 12 18.200a9 9 0 0 0 3.800-.8"/>',
    sound: '<path d="M9 18V6l10-2v11.500"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="16.500" cy="15.500" r="2.500"/>',
    soundoff: '<path d="M9 18V6l10-2v11.500"/><circle cx="6.500" cy="18" r="2.500"/><circle cx="16.500" cy="15.500" r="2.500"/><path d="M3 3l18 18"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.500v2.500M12 19v2.500M2.500 12H5M19 12h2.500M5.300 5.300 7 7M17 17l1.700 1.700M5.300 18.700 7 17M17 7l1.700-1.700"/>',
    ride: '<path d="M3 17c4 0 4-9 9-9s5 9 9 9"/><path d="M3 20h18"/><circle cx="12" cy="5" r="1.600"/>',
    download: '<path d="M12 4v11M7 10.500l5 5 5-5M5 20h14"/>',
    expand: '<path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    rail: '<path d="M8 3 4 21M16 3l4 18M7 7.500h10M6 12.500h12M5 17.500h14"/>',
    railoff: '<path d="M8 3 4 21M16 3l4 18M7 7.500h10M6 12.500h12M5 17.500h14"/><path d="M3 3l18 18" stroke-width="2.600"/>',
    file: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>'
  };
  WT.icon = (name, cls) => '<svg class="ico' + (cls ? ' ' + cls : '') + '" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (ICONS[name] || '') + '</svg>';
  WT.paintIcons = (root = document) => root.querySelectorAll('[data-icon]').forEach(n => {
    if (n.dataset.painted === n.dataset.icon) return;
    n.dataset.painted = n.dataset.icon;
    const old = n.querySelector(':scope > svg.ico');
    if (old) old.remove();
    n.insertAdjacentHTML('afterbegin', WT.icon(n.dataset.icon));
  });
  WT.setIcon = (node, name) => { node.dataset.icon = name; WT.paintIcons(node.parentNode || document); };
  document.addEventListener('DOMContentLoaded', () => WT.paintIcons());

  /* ---------- 大图浏览 ---------- */
  WT.lightbox = () => {
    const el = WT.el;
    const img = el('img', { alt: '', decoding: 'async' });
    const title = el('p', { class: 'lb-title' });
    const sub = el('p', { class: 'lb-sub' });
    const count = el('p', { class: 'lb-count', 'aria-live': 'polite' });
    const extra = el('div', { class: 'lb-extra' });
    const button = (icon, label, cls, fn) => {
      const b = el('button', { type: 'button', class: 'lb-btn ' + cls, 'aria-label': label, title: label, onclick: fn });
      b.innerHTML = WT.icon(icon);
      return b;
    };
    const root = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': '大图浏览' },
      el('figure', null, img, el('figcaption', null, el('div', null, title, sub), extra, count)),
      button('back', '上一张', 'lb-prev', () => go(index - 1)),
      button('forward', '下一张', 'lb-next', () => go(index + 1)),
      button('close', '关闭', 'lb-close', () => dialog.close()));
    document.body.append(root);
    const dialog = WT.dialog(root, { initial: '.lb-close' });
    let items = [], index = 0, hook = null;
    function go(i) {
      if (!items.length) return;
      index = (i + items.length) % items.length;
      const item = items[index];
      root.classList.add('loading');
      img.onload = img.onerror = () => root.classList.remove('loading');
      img.src = item.src;
      img.alt = item.title + (item.sub ? ' ' + item.sub : '');
      title.textContent = item.title;
      sub.textContent = item.sub || '';
      count.textContent = (index + 1) + ' / ' + items.length;
      extra.replaceChildren();
      if (hook) hook(item, extra, dialog);
      const next = items[(index + 1) % items.length];
      if (next) new Image().src = next.src;
    }
    window.addEventListener('keydown', e => {
      if (WT.topDialog() !== dialog) return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopImmediatePropagation(); go(index - 1); }
      if (e.key === 'ArrowRight') { e.preventDefault(); e.stopImmediatePropagation(); go(index + 1); }
    }, true);
    let sx = null, sy = 0;
    root.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') { sx = e.clientX; sy = e.clientY; } });
    root.addEventListener('pointerup', e => {
      if (sx == null) return;
      const dx = e.clientX - sx, dy = e.clientY - sy;
      sx = null;
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4) go(index + (dx < 0 ? 1 : -1));
    });
    return {
      open(list, i, onItem) { items = list; hook = onItem || null; dialog.open(); go(i); },
      close: () => dialog.close()
    };
  };

  /* ---------- 原片 / 流畅 / 720p：切换时保留进度、播放状态、音量与倍速 ---------- */
  /* “流畅 1080p”是同一部有轨影片的高效编码副本，只在线提供，离线包不带 */
  WT.smooth = location.protocol !== 'file:' && !window.splFiles;
  if (!WT.smooth) document.querySelectorAll('[data-smooth]').forEach(n => n.remove());
  const av1 = () => !!document.createElement('video').canPlayType('video/mp4; codecs="av01.0.08M.08"');
  WT.movie = base => {
    const list = {
      '1080': base + 'media/sipailou-1080p.mp4',
      '720': base + 'media/sipailou-720p.mp4'
    };
    if (WT.smooth) list.smooth = base + 'media/stream/' + (av1() ? 'av1' : 'avc') + '.mp4';
    return list;
  };
  WT.qualityName = q => ({ '1080': '原片 1080p', smooth: '流畅 1080p', '720': '720p' })[q] || '';
  /* ?quality=smooth 只作直达链接；观众改选后从地址里拿掉 */
  WT.wantsSmooth = () => WT.smooth && new URLSearchParams(location.search).get('quality') === 'smooth';
  WT.chose = q => { if (q !== 'smooth') address(u => u.searchParams.delete('quality')); };

  WT.QualityVideo = class {
    /* video: 画面元素；host: 包住画面的定位容器（切换瞬间用上一帧垫底） */
    constructor(video, host, base) {
      this.video = video;
      this.sources = WT.movie(base);
      this.quality = '1080';
      this.pending = null;
      /* 暂停状态下恢复到非零时刻：个别内核初始化后会跳回开头，需护住目标再定位 */
      this.hold = null;
      video.addEventListener('seeked', e => this.steady(e), true);
      video.addEventListener('emptied', () => this.release());
      /* AV1 读不动时，同一档改用 H.264 副本，页面不必弹错 */
      video.addEventListener('error', e => {
        const url = this.sources.smooth;
        if (this.quality !== 'smooth' || !/av1\.mp4$/.test(url) || video.getAttribute('src') !== url) return;
        e.stopImmediatePropagation();
        const state = { t: this.time, play: this.playing, rate: this.pending ? this.pending.rate : video.playbackRate };
        this.sources.smooth = url.replace('av1.mp4', 'avc.mp4');
        this.load(state.t, state.play, state.rate);
      }, true);
      video.addEventListener('play', () => this.release());
      this.still = WT.el('canvas', { class: 'freeze', 'aria-hidden': 'true' });
      this.still.hidden = true;
      video.after(this.still);
      video.addEventListener('loadedmetadata', () => this.apply());
      const thaw = () => { if (!this.pending && !this.hold && !video.seeking) this.still.hidden = true; };
      video.addEventListener('seeked', thaw);
      video.addEventListener('playing', thaw);
      video.addEventListener('canplay', thaw);
      video.addEventListener('error', () => { this.still.hidden = true; });
    }
    get url() { return this.sources[this.quality]; }
    get time() { return this.pending ? this.pending.t : this.hold ? this.hold.goal : this.video.currentTime; }
    get holding() { return !!this.hold; }
    guard(goal) {
      this.release();
      this.hold = { goal, tries: 0, retry: 0, expire: setTimeout(() => this.release(), 5700) };
    }
    release() {
      const h = this.hold;
      if (!h) return;
      this.hold = null;
      clearTimeout(h.retry);
      clearTimeout(h.expire);
    }
    steady(event) {
      const h = this.hold, v = this.video;
      if (!h) return;
      if (!v.paused || Math.abs(v.currentTime - h.goal) < 0.21 || v.currentTime > 0.25 || h.tries >= 4) {
        this.release();
        return;
      }
      h.tries++;
      event.stopImmediatePropagation();
      clearTimeout(h.retry);
      h.retry = setTimeout(() => {
        if (this.hold !== h) return;
        if (v.paused && !v.seeking && v.currentTime <= 0.25) v.currentTime = h.goal;
        else this.release();
      }, 100 * h.tries);
    }
    get playing() { return this.pending ? this.pending.play : !this.video.paused && !this.video.ended; }
    apply() {
      const p = this.pending, v = this.video;
      if (!p) return;
      this.pending = null;
      v.playbackRate = p.rate;
      if (!p.play && p.t > 0.5) this.guard(Math.min(p.t, (v.duration || DURATION) - 0.05));
      if (p.t > 0.05) v.currentTime = Math.min(p.t, (v.duration || DURATION) - 0.05);
      if (p.play && v.paused) this.play();
      else if (!(p.t > 0.05)) this.still.hidden = true;
    }
    /* 首次装载或换源。play 在用户手势内调用，移动端才允许继续发声播放。 */
    load(t, play, rate) {
      const v = this.video;
      this.release();
      this.pending = { t, play, rate: rate || v.playbackRate || 1 };
      v.defaultPlaybackRate = this.pending.rate;
      v.preload = 'auto';
      v.src = this.url;
      v.load();
      if (play) this.play();
    }
    setQuality(q) {
      if (q === this.quality || !this.sources[q]) return;
      const v = this.video;
      const state = { t: this.time, play: this.playing, rate: this.pending ? this.pending.rate : v.playbackRate };
      if (v.readyState >= 2 && v.videoWidth && !this.pending && !this.hold) {
        try {
          this.still.width = v.videoWidth;
          this.still.height = v.videoHeight;
          this.still.getContext('2d').drawImage(v, 0, 0);
          this.still.hidden = false;
        } catch (_) { this.still.hidden = true; }
      }
      this.quality = q;
      if (!v.getAttribute('src')) return;
      this.load(state.t, state.play, state.rate);
    }
    play() {
      // 读入新片源时，用户可能在浏览器修正初始位置之前就点了播放。
      // 手动拖动会先清除 hold，此处仅补回未完成的换源定位。
      const goal = this.hold?.goal;
      this.release();
      if (this.pending) this.pending.play = true;
      else if (goal > 0.5 && this.video.readyState >= 1 && this.video.currentTime <= 0.25) {
        this.video.currentTime = goal;
      }
      const p = this.video.play();
      if (p && p.catch) p.catch(() => { /* 换源中断或浏览器拦截：界面跟随 paused 状态 */ });
    }
    pause() {
      if (this.pending) this.pending.play = false;
      this.video.pause();
    }
    seek(t) {
      t = clamp(t, 0, DURATION - 0.02);
      this.release();
      if (this.pending) { this.pending.t = t; return; }
      if (this.video.readyState >= 1) this.video.currentTime = t;
      else this.load(t, !this.video.paused);
    }
    setRate(r) {
      if (this.pending) this.pending.rate = r;
      this.video.defaultPlaybackRate = r;
      this.video.playbackRate = r;
    }
    unload() {
      this.release();
      this.pending = null;
      this.still.hidden = true;
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
    }
  };

  /* ---------- 原片缓冲跟不上时的小提示 ---------- */
  WT.stallHint = (film, host, accept) => {
    if (!WT.smooth) return;
    const video = film.video;
    let at = -1, stuck = 0, moving = 0, shows = 0, refused = false;
    const go = WT.el('button', { type: 'button', class: 'stall-go', text: '切换至流畅 1080p' });
    const no = WT.el('button', { type: 'button', class: 'stall-no', 'aria-label': '关闭提示', title: '关闭提示' });
    no.innerHTML = WT.icon('close');
    const box = WT.el('div', { class: 'stall', role: 'status' }, WT.el('span', { text: '原片缓冲较慢' }), go, no);
    box.hidden = true;
    host.append(box);
    const show = on => {
      if (box.hidden !== on) return;
      box.hidden = !on;
      host.classList.toggle('stalled', on);
    };
    go.addEventListener('click', () => { show(false); accept(); });
    no.addEventListener('click', () => { refused = true; show(false); });
    /* 以画面是否在走为准：各内核 waiting 事件的时机并不一致 */
    setInterval(() => {
      if (refused || film.quality !== '1080' || !film.playing || video.ended || video.error || document.hidden) {
        at = -1; stuck = moving = 0;
        show(false);
        return;
      }
      const t = film.pending ? -1 : video.currentTime;
      const advanced = !video.seeking && at >= 0 && t - at > 0.05;
      at = t;
      if (advanced) {
        stuck = 0;
        if (++moving >= 6) show(false);
      } else {
        moving = 0;
        if (++stuck === 8 && shows < 2) { shows++; show(true); }
      }
    }, 250);
  };
})();
