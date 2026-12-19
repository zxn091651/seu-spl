/* 导览地图：世界坐标（米，东/北）直接画在二维画布上，支持平移、缩放、点选与跟随。 */
(function () {
  'use strict';
  const { clamp } = WT;
  const TAU = Math.PI * 2;

  WT.GuideMap = class {
    constructor(canvas, data, { onStop, tip, scalebar, onFollow }) {
      Object.assign(this, { canvas, data, onStop, tip, scalebar, onFollow });
      this.ctx = canvas.getContext('2d');
      this.view = { x: 0, y: 150, s: 1 };
      this.follow = true;
      this.current = 0;
      this.cam = null;
      this.hover = null;
      this.raf = 0;
      this.marks = [];
      this.fitted = false;
      this.prepare();
      this.bind();
      new ResizeObserver(() => this.resize()).observe(canvas);
      this.resize();
      if (document.fonts) document.fonts.ready.then(() => this.invalidate());
    }

    prepare() {
      const d = this.data;
      const trace = (path, pts, close) => {
        pts.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
        if (close) path.closePath();
        return path;
      };
      this.zones = Object.values(d.zones).reduce((p, z) => trace(p, z, true), new Path2D());
      this.roads = {};
      for (const road of d.paths) {
        const w = { primary: 17, secondary: 13, tertiary: 10, residential: 7, living_street: 6, service: 5 }[road.kind] || 2.6;
        trace(this.roads[w] || (this.roads[w] = new Path2D()), road.path);
      }
      this.water = d.water.reduce((p, w) => trace(p, w, true), new Path2D());
      this.river = trace(new Path2D(), d.river);
      this.bridge = trace(new Path2D(), d.bridge);
      this.trees = [new Path2D(), new Path2D(), new Path2D(), new Path2D()];
      d.trees.forEach(([x, y, h, g], i) => {
        const p = this.trees[(g % 2) * 2 + (i % 3 ? 0 : 1)];
        const r = clamp(h * 0.23, 1.6, 4.4);
        p.moveTo(x + r, y);
        p.arc(x, y, r, 0, TAU);
      });
      this.blocks = d.buildings.map(b => {
        const path = trace(new Path2D(), b.footprint, true);
        b.holes.forEach(h => trace(path, h, true));
        const xs = b.footprint.map(p => p[0]), ys = b.footprint.map(p => p[1]);
        return { b, path, box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)] };
      });
      this.track = trace(new Path2D(), d.track);
      const all = Object.values(d.zones).flat();
      const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
      this.bounds = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
      /* 同一位置的重复选景错开摆放 */
      const seen = new Map();
      this.stops = d.stops.map((s, i) => {
        const key = s.pos[0].toFixed(0) + ',' + s.pos[1].toFixed(0);
        const n = seen.get(key) || 0;
        seen.set(key, n + 1);
        return { s, i, shift: n * 22 };
      });
    }

    /* ---------- 视图 ---------- */
    fitScale() {
      const [a, b, c, d] = this.bounds;
      return Math.min((this.w - 36) / (c - a), (this.h - 48) / (d - b));
    }
    reset() {
      const [a, b, c, d] = this.bounds;
      this.view = { x: (a + c) / 2, y: (b + d) / 2, s: this.fitScale() };
      this.setFollow(false);
      this.invalidate();
    }
    closeUp() {
      this.view.s = clamp(this.fitScale() * 2.3, 0.75, 3);
      if (this.cam) { this.view.x = this.cam.x; this.view.y = this.cam.y; }
    }
    setFollow(on) {
      this.follow = on;
      if (this.onFollow) this.onFollow(on);
    }
    engageFollow() {
      this.setFollow(true);
      if (this.view.s < this.fitScale() * 1.3) this.closeUp();
      else if (this.cam) { this.view.x = this.cam.x; this.view.y = this.cam.y; }
      this.invalidate();
    }
    resize() {
      const r = this.canvas.getBoundingClientRect();
      if (r.width < 40 || r.height < 40) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const first = !this.fitted;
      const relative = first ? 0 : this.view.s / this.fitScale();
      this.w = r.width; this.h = r.height; this.dpr = dpr;
      this.canvas.width = Math.round(r.width * dpr);
      this.canvas.height = Math.round(r.height * dpr);
      if (first) {
        this.fitted = true;
        const follow = this.follow;
        this.reset();
        if (this.view.s < 0.5) this.closeUp();
        this.setFollow(follow);
      } else this.view.s = clamp(this.fitScale() * relative, this.fitScale() * 0.8, 9);
      this.invalidate();
    }
    toScreen(x, y) {
      return [this.w / 2 + (x - this.view.x) * this.view.s, this.h / 2 - (y - this.view.y) * this.view.s];
    }
    toWorld(px, py) {
      return [this.view.x + (px - this.w / 2) / this.view.s, this.view.y - (py - this.h / 2) / this.view.s];
    }
    zoom(factor, px = this.w / 2, py = this.h / 2) {
      const [wx, wy] = this.toWorld(px, py);
      this.view.s = clamp(this.view.s * factor, this.fitScale() * 0.8, 9);
      this.view.x = wx - (px - this.w / 2) / this.view.s;
      this.view.y = wy + (py - this.h / 2) / this.view.s;
      this.invalidate();
    }
    pan(dx, dy) {
      const [a, b, c, d] = this.bounds;
      this.view.x = clamp(this.view.x - dx / this.view.s, a - 120, c + 120);
      this.view.y = clamp(this.view.y + dy / this.view.s, b - 120, d + 120);
      this.invalidate();
    }

    /* 当前镜头：位置、朝向、水平视角，以及正在看的地点 */
    update(cam, current) {
      this.cam = cam;
      this.current = current;
      this.invalidate();
    }
    invalidate() {
      if (!this.raf && this.fitted) this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw(); });
    }

    follower() {
      if (!this.follow || !this.cam || this.pointers.size || this.view.s < this.fitScale() * 1.15) return;
      const [px, py] = this.toScreen(this.cam.x, this.cam.y);
      const ex = Math.max(0, Math.abs(px - this.w / 2) - this.w * 0.18) * Math.sign(px - this.w / 2);
      const ey = Math.max(0, Math.abs(py - this.h / 2) - this.h * 0.18) * Math.sign(py - this.h / 2);
      if (Math.abs(ex) < 1 && Math.abs(ey) < 1) return;
      const k = WT.reduced() ? 1 : 0.16;
      this.view.x += ex * k / this.view.s;
      this.view.y -= ey * k / this.view.s;
      this.invalidate();
    }

    draw() {
      this.follower();
      const c = this.ctx, { s, x, y } = this.view, dpr = this.dpr;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.fillStyle = '#f7efd9';
      c.fillRect(0, 0, this.w, this.h);
      c.setTransform(s * dpr, 0, 0, -s * dpr, (this.w / 2 - x * s) * dpr, (this.h / 2 + y * s) * dpr);
      c.lineJoin = c.lineCap = 'round';
      const stroke = (path, color, width) => { c.strokeStyle = color; c.lineWidth = width; c.stroke(path); };
      c.fillStyle = '#dcec9f';
      c.fill(this.zones);
      stroke(this.zones, '#8fb446', 1.5 / s);
      for (const w in this.roads) stroke(this.roads[w], '#e0cfa4', +w + 2 / s);
      for (const w in this.roads) stroke(this.roads[w], '#ffffff', +w);
      stroke(this.river, '#55b7ee', 17);
      c.fillStyle = '#55b7ee';
      c.fill(this.water);
      stroke(this.water, '#ffffff', 1.4 / s);
      stroke(this.bridge, '#8a6436', 6);
      stroke(this.bridge, '#ffffff', 3);
      ['#ffbf1f', '#ffd84f', '#f27a16', '#4fa23c'].forEach((color, i) => { c.fillStyle = color; c.fill(this.trees[i]); });
      for (const block of this.blocks) {
        const on = this.hover === block;
        const dome = block.b.name === '大礼堂';
        c.fillStyle = on ? '#2f7fe8' : dome ? '#f4ead8' : block.b.estimated ? '#f6dcc0' : '#f5b98c';
        c.fill(block.path, 'evenodd');
        stroke(block.path, on ? '#0b3f98' : '#b4622f', (on ? 2.4 : 1) / s);
      }
      c.beginPath();
      c.arc(0, 286, 11, 0, TAU);
      c.fillStyle = '#2bb596';
      c.fill();
      c.strokeStyle = '#ffffff'; c.lineWidth = 1.4 / s; c.stroke();
      stroke(this.track, '#ffffff', 6.5 / s);
      stroke(this.track, '#f58b5c', 3 / s);
      if (this.cam && this.cam.distance > 0.5) {
        c.setLineDash([this.cam.distance, 1e5]);
        stroke(this.track, '#d63f08', 4 / s);
        c.setLineDash([]);
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawCamera();
      this.drawStops();
      this.drawScale();
      this.placeTip();
    }

    drawCamera() {
      const c = this.ctx, cam = this.cam;
      if (!cam) return;
      const [px, py] = this.toScreen(cam.x, cam.y);
      const stop = this.data.stops[this.current];
      if (stop) {
        const [tx, ty] = this.toScreen(stop.pos[0], stop.pos[1]);
        c.setLineDash([6, 5]);
        c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.95)';
        c.beginPath(); c.moveTo(px, py); c.lineTo(tx, ty); c.stroke();
        c.lineWidth = 2; c.strokeStyle = '#0b3f98'; c.stroke();
        c.setLineDash([]);
      }
      const a = Math.atan2(-cam.fy, cam.fx), half = cam.fov * Math.PI / 360;
      c.beginPath();
      c.moveTo(px, py);
      c.arc(px, py, 54, a - half, a + half);
      c.closePath();
      c.fillStyle = 'rgba(23,99,214,.26)';
      c.fill();
      c.save();
      c.translate(px, py);
      c.rotate(a);
      c.beginPath();
      c.moveTo(19, 0); c.lineTo(-9, 11); c.lineTo(-4, 0); c.lineTo(-9, -11);
      c.closePath();
      c.lineWidth = 4; c.strokeStyle = '#ffffff'; c.stroke();
      c.fillStyle = '#1763d6'; c.fill();
      c.restore();
    }

    drawStops() {
      const c = this.ctx, taken = [], n = this.stops.length;
      const free = box => !taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      const major = new Set([0, 4, 7, 39, 52, 58, 59, 61, 42, 24, 16, 13]);
      const rank = m => (m.i === this.current ? 0 : m.i === (this.current + 1) % n ? 1 : major.has(m.i) ? 2 : 3);
      const order = this.stops.slice().sort((a, b) => rank(a) - rank(b) || a.i - b.i);
      this.marks = [];
      const dots = [], full = [];
      for (const m of order) {
        let [px, py] = this.toScreen(m.s.pos[0], m.s.pos[1]);
        px += m.shift;
        if (px < -20 || py < -20 || px > this.w + 20 || py > this.h + 20) continue;
        const on = m.i === this.current;
        const r = on ? 14 : 11;
        const box = [px - r - 1, py - r - 1, px + r + 1, py + r + 1];
        const mark = { i: m.i, px, py, r, full: on || free(box) };
        if (mark.full) { taken.push(box); full.push(mark); } else dots.push(mark);
        this.marks.push(mark);
      }
      for (const m of dots) {
        c.beginPath(); c.arc(m.px, m.py, 3.6, 0, TAU);
        c.fillStyle = '#132449'; c.fill();
        c.lineWidth = 1.5; c.strokeStyle = '#ffffff'; c.stroke();
      }
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      for (const m of full.slice().reverse()) {
        const on = m.i === this.current;
        c.beginPath(); c.arc(m.px, m.py, m.r, 0, TAU);
        c.fillStyle = on ? '#ffbb1f' : '#132449';
        c.fill();
        c.lineWidth = on ? 3.5 : 2; c.strokeStyle = '#ffffff'; c.stroke();
        c.fillStyle = on ? '#2a1600' : '#ffffff';
        c.font = '700 ' + (on ? 13 : 11) + 'px system-ui, sans-serif';
        c.fillText(String(m.i + 1), m.px, m.py + 0.5);
      }
      c.textAlign = 'left';
      for (const m of full) {
        const name = this.data.stops[m.i].name;
        const on = m.i === this.current;
        if (!on && this.view.s < 0.62 && !major.has(m.i)) continue;
        c.font = '900 ' + (on ? 15 : 12.5) + 'px "WT Serif", "Songti SC", SimSun, serif';
        const w = c.measureText(name).width;
        let lx = m.px + m.r + 5;
        if (lx + w > this.w - 6 || !free([lx, m.py - 9, lx + w, m.py + 9])) lx = m.px - m.r - 5 - w;
        const box = [lx - 2, m.py - 9, lx + w + 2, m.py + 9];
        if (!on && (lx < 4 || !free(box))) continue;
        taken.push(box);
        c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.96)';
        c.strokeText(name, lx, m.py);
        c.fillStyle = on ? '#b83c02' : '#132449';
        c.fillText(name, lx, m.py);
      }
    }

    drawScale() {
      const meters = [500, 200, 100, 50, 20, 10].find(m => m * this.view.s <= 110) || 10;
      if (this.scaleKey === meters + ':' + this.view.s) return;
      this.scaleKey = meters + ':' + this.view.s;
      this.scalebar.firstElementChild.style.width = (meters * this.view.s) + 'px';
      this.scalebar.lastElementChild.textContent = meters + ' 米';
    }

    /* ---------- 点选 ---------- */
    blockAt(px, py) {
      const [x, y] = this.toWorld(px, py), c = this.ctx;
      c.save();
      c.setTransform(1, 0, 0, 1, 0, 0);
      const hit = this.blocks.find(k => x >= k.box[0] && x <= k.box[2] && y >= k.box[1] && y <= k.box[3] && c.isPointInPath(k.path, x, y, 'evenodd'));
      c.restore();
      return hit || null;
    }
    markAt(px, py, reach) {
      let best = null, dist = reach;
      for (const m of this.marks) {
        const d = Math.hypot(px - m.px, py - m.py) - (m.full ? 4 : 0);
        if (d < dist) { dist = d; best = m; }
      }
      return best;
    }
    showBlock(block) {
      this.hover = block;
      if (!block) this.tip.hidden = true;
      else {
        const b = block.b;
        this.tip.replaceChildren(
          WT.el('b', { text: b.name }),
          WT.el('span', { text: '估计高度 ' + b.height.toFixed(1) + ' 米 · 约 ' + b.levels + ' 层' + (b.estimated ? ' · 估算体量' : '') }));
        this.tip.hidden = false;
      }
      this.invalidate();
    }
    placeTip() {
      if (!this.hover || this.tip.hidden) return;
      const b = this.hover.box;
      const [px, py] = this.toScreen((b[0] + b[2]) / 2, b[3]);
      const half = this.tip.offsetWidth / 2 + 4;
      this.tip.style.left = clamp(px, half, this.w - half) + 'px';
      this.tip.style.top = clamp(py, this.tip.offsetHeight + 18, this.h) + 'px';
    }

    bind() {
      const cv = this.canvas;
      const pts = this.pointers = new Map();
      let moved = 0, pinched = false;
      const at = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
      cv.addEventListener('pointerdown', e => {
        if (e.button > 0) return;
        cv.setPointerCapture(e.pointerId);
        if (!pts.size) { moved = 0; pinched = false; }
        pts.set(e.pointerId, at(e));
      });
      cv.addEventListener('pointermove', e => {
        const p = at(e), old = pts.get(e.pointerId);
        if (!old) {
          if (e.pointerType !== 'mouse') return;
          const mark = this.markAt(p[0], p[1], 13);
          const block = mark ? null : this.blockAt(p[0], p[1]);
          cv.classList.toggle('pointing', !!(mark || block));
          if (block !== this.hover) this.showBlock(block);
          return;
        }
        moved += Math.hypot(p[0] - old[0], p[1] - old[1]);
        if (pts.size === 1) {
          if (moved > 6) {
            cv.classList.add('dragging');
            this.setFollow(false);
            this.pan(p[0] - old[0], p[1] - old[1]);
          }
          pts.set(e.pointerId, p);
        } else {
          pinched = true;
          this.setFollow(false);
          const before = [...pts.values()];
          pts.set(e.pointerId, p);
          const after = [...pts.values()];
          const span = v => Math.hypot(v[0][0] - v[1][0], v[0][1] - v[1][1]) || 1;
          const mid = v => [(v[0][0] + v[1][0]) / 2, (v[0][1] + v[1][1]) / 2];
          const m0 = mid(before), m1 = mid(after);
          this.pan(m1[0] - m0[0], m1[1] - m0[1]);
          this.zoom(span(after) / span(before), m1[0], m1[1]);
        }
      });
      const end = e => {
        if (!pts.delete(e.pointerId)) return;
        cv.classList.remove('dragging');
        if (!pts.size) this.invalidate();
        if (e.type !== 'pointerup' || pts.size || pinched || moved > 6) return;
        const [px, py] = at(e);
        const mark = this.markAt(px, py, e.pointerType === 'mouse' ? 13 : 22);
        if (mark) { this.showBlock(null); this.onStop(mark.i); return; }
        this.showBlock(this.blockAt(px, py));
      };
      cv.addEventListener('pointerup', end);
      cv.addEventListener('pointercancel', end);
      cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse' && !pts.size) this.showBlock(null); });
      cv.addEventListener('wheel', e => {
        e.preventDefault();
        const [px, py] = at(e);
        this.zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)), px, py);
      }, { passive: false });
      cv.addEventListener('keydown', e => {
        const move = { ArrowUp: [0, 60], ArrowDown: [0, -60], ArrowLeft: [60, 0], ArrowRight: [-60, 0] }[e.key];
        if (move && (e.shiftKey || e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault(); e.stopPropagation();
          this.setFollow(false);
          this.pan(move[0], move[1]);
        } else if (e.key === 'Escape') this.showBlock(null);
      });
    }
  };
})();
