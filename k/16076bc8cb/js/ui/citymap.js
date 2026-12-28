// The phone's city map: the district painted once from its own data, then shown through a window that can be
// dragged, pinched and zoomed, with tappable markers on top.
import { E } from '../game/engine.js';

const PPM = 1.5;      // pixels per metre of the painted base
const COL = { land: '#ebe6da', water: '#a9c9e6', green: '#c3dca8', plaza: '#f7f3ea', road: '#ffffff', path: '#f4efe4', bridge: '#f1ecdf', bld: '#d8cdbb', edge: '#b9ab94', mark: '#c79f78', markEdge: '#9c7650', boat: '#7d8a96', rail: '#8b8d95' };

/** Paint the whole district into a canvas (kept on the world object, freed with it). */
function baseOf(w) {
  if (w._mapBase) return w._mapBase;
  const d = w.data, SX = d.size[0], SZ = d.size[1], c = document.createElement('canvas');
  c.width = Math.ceil(SX * PPM); c.height = Math.ceil(SZ * PPM);
  const g = c.getContext('2d'), X = x => (x / 10 + SX / 2) * PPM, Z = z => (z / 10 + SZ / 2) * PPM;
  const tris = (m, col) => {
    if (!m || !m.i) return; const v = m.v, ix = m.i;
    g.fillStyle = col; g.strokeStyle = col; g.lineWidth = 0.9; g.lineJoin = 'round'; g.beginPath();
    for (let k = 0; k < ix.length; k += 3) { const a = ix[k] * 2, b = ix[k + 1] * 2, e = ix[k + 2] * 2; g.moveTo(X(v[a]), Z(v[a + 1])); g.lineTo(X(v[b]), Z(v[b + 1])); g.lineTo(X(v[e]), Z(v[e + 1])); g.closePath(); }
    g.fill(); g.stroke();
  };
  g.fillStyle = COL.water; g.fillRect(0, 0, c.width, c.height);
  tris(d.land, COL.land); tris(d.green, COL.green); tris(d.plaza, COL.plaza); tris(d.water, COL.water); tris(d.bridge, COL.bridge);
  g.lineCap = 'round'; g.lineJoin = 'round';
  for (const pass of [0, 1]) for (const r of d.roads) {         // footpaths first, streets over them
    const wide = r[1] / 10 >= 4; if (wide !== !!pass) continue;
    g.strokeStyle = wide ? COL.road : COL.path; g.lineWidth = Math.max(1.2, r[1] / 10 * PPM * 0.9); g.beginPath();
    for (let k = 4; k < r.length; k += 2) { if (k === 4) g.moveTo(X(r[k]), Z(r[k + 1])); else g.lineTo(X(r[k]), Z(r[k + 1])); }
    g.stroke();
  }
  g.strokeStyle = COL.rail; g.lineWidth = 1.4; g.setLineDash([5, 3]);
  for (const r of d.rail || []) { g.beginPath(); for (let k = 0; k < r.length; k += 2) { if (!k) g.moveTo(X(r[k]), Z(r[k + 1])); else g.lineTo(X(r[k]), Z(r[k + 1])); } g.stroke(); }
  g.setLineDash([]); g.lineWidth = 0.7;
  for (const pass of [0, 1]) {                                  // ordinary houses, then churches, stations and monuments
    g.fillStyle = pass ? COL.mark : COL.bld; g.strokeStyle = pass ? COL.markEdge : COL.edge; g.beginPath();
    for (const b of d.b) {
      const t = b[1], big = t === 3 || t === 4 || t === 6; if (t === 5 || big !== !!pass) continue;
      for (let k = 9; k < b.length; k += 3) { if (k === 9) g.moveTo(X(b[k]), Z(b[k + 1])); else g.lineTo(X(b[k]), Z(b[k + 1])); }
      g.closePath();
    }
    g.fill(); g.stroke();
  }
  g.fillStyle = COL.boat; g.beginPath();
  for (const b of d.b) { if (b[1] !== 5) continue; for (let k = 9; k < b.length; k += 3) { if (k === 9) g.moveTo(X(b[k]), Z(b[k + 1])); else g.lineTo(X(b[k]), Z(b[k + 1])); } g.closePath(); }
  g.fill();
  w._mapBase = c; return c;
}

/**
 * @param cv     canvas element (its CSS size decides the view)
 * @param w      the city world
 * @param o      { onPick(marker) }
 * @returns { setMarkers(list), center(x, z), zoom(factor), draw(), view, destroy() }
 * A marker is { id, x, z, col, glyph?, n?, label? (always written), big? }.
 * A tap on a friend calls onPick({ friend: id }).
 */
export function mountCityMap(cv, w, o = {}) {
  const base = baseOf(w), SX = w.data.size[0], SZ = w.data.size[1], g = cv.getContext('2d');
  const v = { x: E.player.x, z: E.player.z, s: 0.75 };          // centre in metres, CSS pixels per metre
  let marks = [], raf = 0, dead = false, cw = 0, ch = 0, dpr = 1;
  const fit = () => { const r = cv.getBoundingClientRect(); dpr = Math.min(2, window.devicePixelRatio || 1); cw = Math.max(50, r.width); ch = Math.max(50, r.height); cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); };
  const clampView = () => {
    v.s = Math.min(5, Math.max(Math.min(cw / SX, ch / SZ) * 0.9, v.s));
    const hx = Math.max(0, SX / 2 - cw / v.s / 2 + 30), hz = Math.max(0, SZ / 2 - ch / v.s / 2 + 30);
    v.x = Math.min(hx, Math.max(-hx, v.x)); v.z = Math.min(hz, Math.max(-hz, v.z));
  };
  const PX = x => (x - v.x) * v.s + cw / 2, PZ = z => (z - v.z) * v.s + ch / 2;
  function draw() {
    raf = 0; if (dead) return; if (!cw) fit(); clampView();
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = COL.water; g.fillRect(0, 0, cw, ch);
    // the window of the base that is in view, clipped to the base
    let sx = (v.x + SX / 2 - cw / v.s / 2) * PPM, sy = (v.z + SZ / 2 - ch / v.s / 2) * PPM, sw = cw / v.s * PPM, sh = ch / v.s * PPM, dx = 0, dy = 0, dw = cw, dh = ch;
    const k = v.s / PPM;
    if (sx < 0) { dx = -sx * k; dw -= dx; sw += sx; sx = 0; } if (sy < 0) { dy = -sy * k; dh -= dy; sh += sy; sy = 0; }
    if (sx + sw > base.width) { const e = sx + sw - base.width; sw -= e; dw -= e * k; } if (sy + sh > base.height) { const e = sy + sh - base.height; sh -= e; dh -= e * k; }
    g.imageSmoothingEnabled = true; if (sw > 0 && sh > 0) g.drawImage(base, sx, sy, sw, sh, dx, dy, dw, dh);
    // the walking route, when one is being followed
    const path = E.auto?.path;
    if (path && path.length > 1) { g.strokeStyle = '#1E5AA8'; g.lineWidth = 3.5; g.lineJoin = 'round'; g.setLineDash([7, 5]); g.beginPath(); path.forEach((p, i) => { if (!i) g.moveTo(PX(p[0]), PZ(p[1])); else g.lineTo(PX(p[0]), PZ(p[1])); }); g.stroke(); g.setLineDash([]); }
    const R = v.s >= 1.5 ? 10 : v.s >= 0.7 ? 8 : 6.5;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const m of marks) {
      const x = PX(m.x), y = PZ(m.z); if (x < -20 || y < -20 || x > cw + 20 || y > ch + 20) continue;
      const r = m.big ? R * 1.25 : R;
      g.fillStyle = m.col || '#131C33'; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); g.strokeStyle = '#fff'; g.lineWidth = 1.6; g.stroke();
      if (m.glyph && r >= 7.5) { g.fillStyle = '#fff'; g.font = `900 ${Math.round(r * 1.05)}px "Font Awesome 6 Free"`; g.fillText(m.glyph, x, y + 0.5); }
    }
    g.font = '700 11.5px "Sofia Sans", Arial, sans-serif'; g.lineWidth = 3; g.strokeStyle = 'rgba(255,255,255,0.92)'; g.fillStyle = '#131C33'; g.textBaseline = 'top';
    const placed = [];
    for (const m of marks) {
      if (!m.label && !(m.n && v.s >= 2.2)) continue;
      const x = PX(m.x), y = PZ(m.z) + R + 3; if (x < 0 || y < 0 || x > cw || y > ch) continue;
      const t = m.label || m.n, tw = g.measureText(t).width / 2 + 3;
      if (placed.some(q => Math.abs(q[0] - x) < q[2] + tw && Math.abs(q[1] - y) < 13)) continue;
      placed.push([x, y, tw]); g.strokeText(t, x, y); g.fillText(t, x, y);
    }
    const t = E.target;
    if (t) { g.strokeStyle = '#FFC629'; g.lineWidth = 3; g.beginPath(); g.arc(PX(t.x), PZ(t.z), R + 6, 0, 7); g.stroke(); g.strokeStyle = '#131C33'; g.lineWidth = 1; g.beginPath(); g.arc(PX(t.x), PZ(t.z), R + 7.5, 0, 7); g.stroke(); }
    drawPals(R);
    const p = E.player; g.save(); g.translate(PX(p.x), PZ(p.z)); g.rotate(-p.yaw);                // yaw 0 looks south: down on the map
    g.fillStyle = '#FFC629'; g.strokeStyle = '#131C33'; g.lineWidth = 2; g.beginPath(); g.moveTo(0, 13); g.lineTo(8, -8); g.lineTo(0, -3.5); g.lineTo(-8, -8); g.closePath(); g.fill(); g.stroke(); g.restore();
    // scale bar
    const metres = [20, 50, 100, 200, 500].find(mm => mm * v.s >= 46) || 500, bw = metres * v.s;
    g.fillStyle = 'rgba(255,255,255,0.85)'; g.fillRect(8, ch - 24, bw + 12, 18); g.fillStyle = '#131C33'; g.fillRect(14, ch - 11, bw, 2); g.fillRect(14, ch - 15, 1.5, 6); g.fillRect(13 + bw, ch - 15, 1.5, 6);
    g.font = '600 10.5px "DM Mono", monospace'; g.textAlign = 'left'; g.textBaseline = 'alphabetic'; g.fillText(metres + ' m', 18, ch - 14);
  }
  // [px:arkadas] the friends who are in this district (js/game/friends.js, not loaded by this file): whoever is in a building stands at its door. Their names do not cover each other
  const pals = () => E.hooks.friends?.points() || [], palClock = setInterval(() => { if (E.hooks.friends?.online) ask(); }, 500);
  function drawPals(R) {
    const L = pals(), rows = []; g.textAlign = 'center'; g.textBaseline = 'middle';
    for (const f of L) { g.fillStyle = '#1F6B4A'; g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.arc(PX(f.x), PZ(f.z), R + 1, 0, 7); g.fill(); g.stroke(); g.fillStyle = '#fff'; g.font = `900 ${Math.round(R)}px "Font Awesome 6 Free"`; g.fillText('\uf007', PX(f.x), PZ(f.z) + 0.5); }
    g.font = '700 13px "Sofia Sans", Arial, sans-serif'; g.textBaseline = 'top'; g.lineWidth = 4; g.strokeStyle = '#1F6B4A'; g.fillStyle = '#fff';
    for (const f of L) {
      const w = g.measureText(f.name).width / 2 + 4, x = PX(f.x); let y = PZ(f.z) + 16; if (x < 0 || y < 0 || x > cw || y > ch) continue;
      while (rows.some(q => Math.abs(q[0] - x) < q[2] + w && Math.abs(q[1] - y) < 16)) y += 16; rows.push([x, y, w]); g.strokeText(f.name, x, y); g.fillText(f.name, x, y);
    }
  }
  const ask = () => { if (!raf && !dead) raf = requestAnimationFrame(draw); };

  // ---- drag, pinch, wheel, tap
  const pts = new Map(); let moved = 0, pinch = 0;
  const local = e => { const r = cv.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const down = e => { cv.setPointerCapture?.(e.pointerId); pts.set(e.pointerId, local(e)); if (pts.size === 1) moved = 0; if (pts.size === 2) { const a = [...pts.values()]; pinch = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); } };
  const move = e => {
    const was = pts.get(e.pointerId); if (!was) return; const now = local(e); pts.set(e.pointerId, now);
    if (pts.size === 1) { const dx = now[0] - was[0], dy = now[1] - was[1]; moved += Math.abs(dx) + Math.abs(dy); v.x -= dx / v.s; v.z -= dy / v.s; ask(); }
    else if (pts.size === 2) { const a = [...pts.values()], d = Math.hypot(a[0][0] - a[1][0], a[0][1] - a[1][1]); if (pinch > 10 && d > 10) { v.s *= d / pinch; pinch = d; moved += 20; ask(); } }
  };
  const up = e => {
    const at = pts.get(e.pointerId); pts.delete(e.pointerId); if (!at || pts.size) return;
    if (moved < 9 && o.onPick) {
      let best = null, bd = 22 * 22;
      for (const m of marks) { const dx = PX(m.x) - at[0], dy = PZ(m.z) - at[1], d = dx * dx + dy * dy; if (d < bd) { bd = d; best = m; } }
      for (const f of pals()) { const dx = PX(f.x) - at[0], dy = PZ(f.z) - at[1], d = dx * dx + dy * dy; if (d <= bd) { bd = d; best = { friend: f.id }; } }      // [px:arkadas]
      if (best) o.onPick(best);
    }
  };
  const wheel = e => { e.preventDefault(); v.s *= e.deltaY < 0 ? 1.25 : 0.8; ask(); };
  cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', wheel, { passive: false });
  const onResize = () => { fit(); ask(); }; window.addEventListener('resize', onResize);
  fit(); ask();
  return {
    view: v, draw: ask,
    setMarkers(list) { marks = list || []; ask(); },
    center(x, z, s) { v.x = x; v.z = z; if (s) v.s = s; ask(); },
    zoom(f) { v.s *= f; ask(); },
    destroy() { dead = true; clearInterval(palClock); cancelAnimationFrame(raf); window.removeEventListener('resize', onResize); },
  };
}
/** Free the painted base when the district is left. */
export function dropMapBase(w) { if (w && w._mapBase) { w._mapBase.width = w._mapBase.height = 0; w._mapBase = null; } }
