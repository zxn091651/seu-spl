/* 三维页的目录、地点标记与行车小地图。 */
(function () {
  'use strict';
  const { el, clamp } = WT;

  /* ---------- 目录 ---------- */
  WT.catalog = (data, { list, empty, search, onStop, onBuilding }) => {
    let tab = 'stops', current = { stops: 0, buildings: 0 };
    const zones = ['主校区', '校西', '沙塘园', '成园', '文昌'];
    const row = (kind, id, no, name, sub, keys) => {
      const b = el('button', { type: 'button', 'data-kind': kind, 'data-id': id, 'aria-current': 'false' },
        el('span', { class: 'no', text: String(no) }),
        el('span', null, el('b', { text: name }), el('small', { text: sub })));
      b.addEventListener('click', () => (kind === 'stops' ? onStop(id) : onBuilding(id)));
      return { node: el('li', null, b), button: b, no, keys: keys.toLowerCase() };
    };
    const sets = {
      stops: data.stops.map((s, i) => row('stops', i, i + 1, s.name, s.en, s.name + ' ' + s.en)),
      buildings: data.buildings.map(b => ({ zone: b.zone, ...row('buildings', b.id, b.id, b.name, b.en, b.name + ' ' + b.en) }))
    };
    function render() {
      const q = search.value.trim().toLowerCase();
      const match = r => !q || (/^\d+$/.test(q) ? r.no === Number(q) : r.keys.includes(q));
      const nodes = [];
      let shown = 0;
      if (tab === 'stops') sets.stops.filter(match).forEach(r => { nodes.push(r.node); shown++; });
      else for (const zone of zones) {
        const rows = sets.buildings.filter(r => r.zone === zone && match(r));
        if (!rows.length) continue;
        nodes.push(el('li', { class: 'zone', text: zone + ' · ' + rows.length }), ...rows.map(r => r.node));
        shown += rows.length;
      }
      list.replaceChildren(...nodes);
      empty.hidden = shown > 0;
    }
    search.addEventListener('input', () => { list.scrollTop = 0; render(); });
    search.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      const first = list.querySelector('button[data-kind]');
      if (first) first.click();
    });
    render();
    return {
      show(name) { tab = name; list.scrollTop = 0; render(); },
      mark(kind, id) {
        const set = sets[kind];
        const find = v => (kind === 'stops' ? set[v] : set.find(r => r.button.dataset.id === String(v)));
        const old = find(current[kind]);
        if (old) old.button.setAttribute('aria-current', 'false');
        current[kind] = id;
        const next = find(id);
        if (next) next.button.setAttribute('aria-current', 'true');
      },
      reveal() {
        const on = list.querySelector('[aria-current="true"]');
        if (on) list.scrollTop += on.getBoundingClientRect().top - list.getBoundingClientRect().top - list.clientHeight / 2;
      }
    };
  };

  /* ---------- 画面里的地点标记：按重要度避让 ---------- */
  WT.markers = (box, data, onStop) => {
    const pool = data.stops.map((s, i) => {
      const node = el('button', { type: 'button', tabindex: '-1', hidden: true },
        el('i', { text: String(i + 1) }), el('span', { text: s.name }));
      node.addEventListener('click', () => onStop(i));
      box.append(node);
      return { s, i, node, w: 0 };
    });
    const major = [0, 7, 58, 59, 39, 52, 4, 61, 42, 24, 46, 35];
    const order = [...major.map(i => pool[i]), ...pool.filter(m => !major.includes(m.i))];
    return {
      clear() { pool.forEach(m => { m.node.hidden = true; }); },
      update(scene, camera, current, onlyCurrent, keepOut) {
        const w = box.clientWidth, h = box.clientHeight;
        const limit = w < 700 ? 6 : 14;
        const taken = keepOut.slice(), seen = [];
        let count = 0;
        const list = [pool[current], ...order.filter(m => m.i !== current)];
        for (const m of list) {
          let show = false;
          const on = m.i === current;
          if (count < limit && (on || !onlyCurrent)) {
            const pos = [m.s.pos[0], m.s.pos[1], m.s.pos[2] + 3];
            const p = scene.project(pos);
            const far = Math.hypot(pos[0] - camera.eye[0], pos[1] - camera.eye[1]);
            const same = seen.some(q => Math.hypot(q[0] - pos[0], q[1] - pos[1]) < 4);
            if (p && !same && p[0] > 0 && p[0] < w && p[1] > 40 && p[1] < h && (on || far < 1500 && (p[2] < 900 || major.includes(m.i)))) {
              if (!m.w) { m.node.hidden = false; m.w = m.node.offsetWidth; }
              const half = (m.w || 90) / 2;
              const rect = [p[0] - half - 4, p[1] - 44, p[0] + half + 4, p[1]];
              if (!taken.some(t => rect[0] < t[2] && rect[2] > t[0] && rect[1] < t[3] && rect[3] > t[1])) {
                taken.push(rect);
                seen.push(pos);
                m.node.style.left = p[0] + 'px';
                m.node.style.top = (p[1] - 9) + 'px';
                show = true;
                count++;
              }
            }
          }
          m.node.hidden = !show;
          m.node.classList.toggle('on', on);
        }
      }
    };
  };

  /* ---------- 行车小地图 ---------- */
  WT.minimap = (canvas, data, onPick) => {
    const ctx = canvas.getContext('2d');
    let view = { x: 0, y: 150, s: 0.14 };
    const trace = (path, pts, close) => {
      pts.forEach((p, i) => (i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])));
      if (close) path.closePath();
      return path;
    };
    const zones = Object.values(data.zones).reduce((p, z) => trace(p, z, true), new Path2D());
    const blocks = data.buildings.reduce((p, b) => trace(p, b.footprint, true), new Path2D());
    const track = trace(new Path2D(), data.track);
    const river = trace(new Path2D(), data.river);
    canvas.addEventListener('click', e => {
      const r = canvas.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5, py = (e.clientY - r.top) / r.height - 0.5;
      onPick(view.x + px * r.width / view.s, view.y - py * r.height / view.s);
    });
    return {
      draw(x, y, heading, whole) {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        const dpr = Math.min(devicePixelRatio || 1, 2);
        if (canvas.width !== Math.round(w * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
        const fit = Math.min(w / 1190, h / 660);
        view = whole ? { x: -2, y: 150, s: fit } : { x: clamp(x, -500, 500), y: clamp(y, -130, 430), s: fit * 2.3 };
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#f7efd9';
        ctx.fillRect(0, 0, w, h);
        const s = view.s;
        ctx.setTransform(s * dpr, 0, 0, -s * dpr, (w / 2 - view.x * s) * dpr, (h / 2 + view.y * s) * dpr);
        ctx.fillStyle = '#d6e892';
        ctx.fill(zones);
        ctx.strokeStyle = '#55b7ee'; ctx.lineWidth = 18; ctx.stroke(river);
        ctx.fillStyle = '#eaa06e';
        ctx.fill(blocks);
        ctx.strokeStyle = '#d63f08'; ctx.lineWidth = 1.8 / s; ctx.lineJoin = 'round'; ctx.stroke(track);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.translate(clamp(w / 2 + (x - view.x) * s, 6, w - 6), clamp(h / 2 - (y - view.y) * s, 6, h - 6));
        ctx.rotate(heading - Math.PI / 2);
        ctx.beginPath();
        ctx.moveTo(0, 0); ctx.arc(0, 0, 30, -0.55, 0.55); ctx.closePath();
        ctx.fillStyle = 'rgba(23,99,214,.28)'; ctx.fill();
        ctx.beginPath();
        ctx.moveTo(10, 0); ctx.lineTo(-6, 6.5); ctx.lineTo(-2.5, 0); ctx.lineTo(-6, -6.5); ctx.closePath();
        ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.stroke();
        ctx.fillStyle = '#1763d6'; ctx.fill();
      }
    };
  };
})();
