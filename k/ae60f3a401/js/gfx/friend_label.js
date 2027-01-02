// Names, words and direction signs of friends, drawn as page elements over the picture (brief 55, package W).
//
//   const L = new FriendLabels();
//   L.frame(dt, camera, list)      list: [{ id, name, x, y, z, dist, seen, far, words }]     once per picture, after the camera has moved
//        x, y, z   the point between his eyes, in the world;   dist: metres on the ground
//        seen      he stands in the open in front of me: the plate over his head.  Otherwise a sign with an arrow, his name and the metres (over him, or at the edge of the screen when he is outside it).
//                  Who stands right beside or behind me gets it for a few seconds only: long enough to know where he is, and gone when we walk or sit side by side
//        beside    he sits at my side: his face fills the picture, so his name stands on his chest
//        words     the lines he is saying at the moment ([] or text), over his head instead of the plate
//   L.dispose()
//
// All text of other players goes through textContent. The layer lies under the buttons of the game and takes no taps. No label covers the face of a friend, his own or another one's: what he says stands over
// his head, or beside it when there is no room above, and labels that would meet move apart (the nearest friend's stays where it is).
const CSS = `.fl{position:fixed;inset:0;z-index:5;overflow:hidden;pointer-events:none;font-family:var(--f-body,system-ui,sans-serif);transition:opacity .15s}.fl>div{position:absolute;left:0;top:0;opacity:0;transition:opacity .16s;will-change:transform}
.fl-name{max-width:min(210px,52vw);padding:3px 10px 4px;border-radius:6px;background:rgba(12,14,20,.84);color:#fff;font-weight:700;font-size:15px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;box-shadow:0 1px 0 rgba(255,255,255,.14) inset,0 2px 8px rgba(6,10,22,.35)}
.fl-say{max-width:min(260px,64vw);padding:7px 12px 9px;border-radius:12px;background:rgba(246,247,249,.97);color:#131C33;font-weight:500;font-size:16px;line-height:1.3;box-shadow:0 4px 14px rgba(8,12,28,.34);overflow-wrap:anywhere}
.fl-say b{display:block;font-weight:700;font-size:13px;line-height:1.25;color:#1E5AA8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.fl-say p{margin:0}.fl-say p+p{margin-top:4px}
.fl-say::after{content:"";position:absolute;left:calc(50% + var(--tip,0px));bottom:-7px;margin-left:-7px;border:7px solid transparent;border-bottom:0;border-top-color:rgba(246,247,249,.97)}.fl-say.side::after{display:none}
.fl-sign{display:flex;align-items:center;gap:8px;height:34px;padding:0 11px 0 7px;border-radius:7px;background:rgba(12,14,20,.86);color:#fff;font-size:14.5px;line-height:1;white-space:nowrap;box-shadow:0 2px 9px rgba(6,10,22,.4)}
.fl-sign.r{flex-direction:row-reverse;padding:0 7px 0 11px}.fl-sign i{width:22px;height:22px;border-radius:50%;background:#FFC629;flex:none;display:grid;place-items:center}.fl-sign svg{width:14px;height:14px;display:block}
.fl-sign b{font-weight:700;max-width:min(120px,30vw);overflow:hidden;text-overflow:ellipsis;padding:2px 0}.fl-sign span{font-weight:500;font-variant-numeric:tabular-nums;color:#FFD766}
@media (max-height:600px){.fl-say{max-width:min(210px,56vw);padding:5px 10px 7px;font-size:14.5px}.fl-say b{font-size:12.5px}}
@media (prefers-reduced-motion:reduce){.fl,.fl>div{transition:none}}`;
const ARROW = '<svg viewBox="0 0 14 14" aria-hidden="true"><path d="M7 1.2 12.6 12 7 9.4 1.4 12Z" fill="#14161c"/></svg>';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), metres = d => (d < 1000 ? `${Math.round(d)}\u00a0m` : `${(d / 1000).toFixed(1).replace('.', ',')}\u00a0km`);
const mk = (cls, html = '') => { const e = document.createElement('div'); e.className = cls; e.innerHTML = html; return e; };
const NEAR = [0.7, 1.1], END = [32, 40], CLOSE = 1.6, HINT = 5, EDGE = 10, MOST = 3;           // the plate comes between these metres and goes between those; somebody this near gets a sign only for so many seconds; px; signs on one side
/** The part of the screen that the buttons and plates of the game leave: { top, lid, line, right, from, to }: words below `top`, names below `lid` (the chat line on top of the screen counts for both;
 *  `line`: where it ends, 0 when it is not open), and left of `right` between `from` and `to`. */
function room(hud) {
  const box = c => { const e = hud?.querySelector(c), r = e?.getBoundingClientRect(); return r?.height ? r : null; }, T = [box('.topbar'), box('.needs'), box('.task')].filter(Boolean), s = box('.side'), H = innerHeight;
  const l = box('.fr-line'), line = l && l.top < H * 0.15 && l.width > innerWidth * 0.6 && l.bottom < H - 60 ? l.bottom + 6 : 0, top = Math.min(H * 0.4, T.reduce((m, r) => Math.max(m, r.bottom), 0)) + 6;
  return { top: Math.max(top, line), lid: line || Math.min(top - 4, H * 0.3), line, right: s && s.height > s.width ? s.left - 6 : innerWidth, from: s?.top ?? 0, to: s?.bottom ?? 0 };
}

export class FriendLabels {
  constructor() {
    if (!document.getElementById('fl-css')) { const s = document.createElement('style'); s.id = 'fl-css'; s.textContent = CSS; document.head.append(s); }
    this.el = mk('fl'); this.el.setAttribute('aria-hidden', 'true'); document.body.append(this.el); this.all = new Map();       // what is said is also in the chat, which is read out
  }
  _new(id) {
    const o = { name: mk('fl-name'), say: mk('fl-say'), sign: mk('fl-sign', `<i>${ARROW}</i><b></b><span></span>`), was: '', words: '', w: 0, h: 0, nw: 0, sw: 0, y: null, on: '' };
    o.name.dir = 'auto'; o.sb = o.sign.querySelector('b'); o.sb.dir = 'auto'; o.sm = o.sign.querySelector('span'); o.arrow = o.sign.querySelector('svg'); this.el.append(o.name, o.say, o.sign); this.all.set(id, o); return o;
  }
  _show(o, what) { if (o.on === what) return; o.on = what; o.off = null; for (const k of ['name', 'say', 'sign']) if (k !== what) o[k].style.opacity = 0; }

  /** A label that has to make room glides there: [dx, dy] from its place over the head. */
  _glide(o, dt, dx, dy) { const f = o.off; if (!f) return (o.off = [dx, dy]); const k = 1 - Math.exp(-dt * 12); f[0] += (dx - f[0]) * k; f[1] += (dy - f[1]) * k; return f; }

  frame(dt, cam, list) {
    const hud = document.getElementById('hud'), away = !!hud && (hud.classList.contains('cam-on') || hud.classList.contains('pk-on') || hud.hidden); if (away !== this.away) { this.away = away; this.el.style.opacity = away ? 0 : 1; }
    const keep = new Set(list.map(p => p.id)); for (const [id, o] of this.all) if (!keep.has(id)) { o.name.remove(); o.say.remove(); o.sign.remove(); this.all.delete(id); }
    if (away || !list.length) return; if ((this.roomT = (this.roomT || 0) - dt) <= 0) { this.roomT = 0.4; this.room = room(hud); } const Q = this.room, W = innerWidth, H = innerHeight, V = cam.matrixWorldInverse.elements, M = cam.projectionMatrix.elements, edge = { l: [], r: [] };
    /** World point -> [x, y] in CSS pixels, and its depth. */
    const at = (x, y, z) => { const a = V[0] * x + V[4] * y + V[8] * z + V[12], b = V[1] * x + V[5] * y + V[9] * z + V[13], c = V[2] * x + V[6] * y + V[10] * z + V[14], q = Math.max(0.05, -c); return [(M[0] * a / q + 1) / 2 * W, (1 - M[5] * b / q) / 2 * H, -c, a]; };
    const near = [...list].sort((a, b) => a.dist - b.dist), used = [], hits = (x, y, w, h) => used.find(r => x < r[2] && x + w > r[0] && y - h < r[3] && y > r[1]);
    for (const p of near) if (p.seen && p.dist < 14) { const e = at(p.x, p.y, p.z); if (e[2] < 0.3) continue; const k = (e[1] - at(p.x, p.y + 0.27, p.z)[1]); used.push([e[0] - k * 0.42, e[1] - k * 0.52, e[0] + k * 0.42, e[1] + k * 0.56]); }       // the faces
    /** Finds a free place for a label of w x h whose lower edge would be at y, upwards or downwards from there, and keeps it: [x, y] (left, lower edge), null when there is none. `side`: it may move this far sideways first. */
    const clear = (x, y, w, h, { down = false, side = 0 } = {}) => {
      const x0 = x; for (let k = 0, r; k < 14; k++) {
        if (!(r = hits(x, y, w, h))) { if (y - h < Q.lid || y > H - 6) return null; used.push([x, y - h, x + w, y]); return [x, y]; }
        const L = r[0] - w - 4, R = r[2] + 4, s = side ? [L, R].filter(q => Math.abs(q - x0) <= side && q > 3 && q + w < W - 3 && !hits(q, y, w, h)).sort((a, b) => Math.abs(a - x0) - Math.abs(b - x0))[0] : undefined; if (s !== undefined) x = s; else { x = x0; y = down ? r[3] + h + 3 : r[1] - 3; }
      } return null;
    };
    for (const p of near) {
      const o = this.all.get(p.id) || this._new(p.id); if (o.was !== p.name) { o.was = p.name; o.name.textContent = p.name; o.sb.textContent = p.name; o.nw = 0; o.words = ''; }
      const eye = at(p.x, p.y, p.z), top = at(p.x, p.y + 0.27, p.z), front = eye[2] > 0.15, inside = front && eye[0] > -12 && eye[0] < W + 12 && eye[1] > -40 && eye[1] < H + 40, words = p.words || '';
      const aside = p.dist > 0.5 && Math.abs(Math.atan2(eye[3], eye[2])) > 0.6; o.hint = aside && p.dist <= CLOSE ? (o.hint || 0) + dt : 0;
      const come = clamp((p.dist - NEAR[0]) / (NEAR[1] - NEAR[0]), 0, 1), fade = clamp((END[1] - p.dist) / (END[1] - END[0]), 0, 1);
      const full = Q.line && o.words === words && Q.top + o.h > H - 8;                     // keyboard open: the chat line has the same words and leaves no room for them here
      if (p.seen && inside && words && !full && p.dist < END[1]) {
        this._show(o, 'say'); if (o.words !== words) { o.words = words; const n = document.createElement('b'); n.dir = 'auto'; n.textContent = p.name; o.say.replaceChildren(n, ...words.split('\n').map(t => { const e = document.createElement('p'); e.dir = 'auto'; e.textContent = t; return e; })); o.w = o.say.offsetWidth; o.h = o.say.offsetHeight; }
        const wide = o.w / 2 + 6, headPx = Math.max(6, eye[1] - top[1]), fit = (x, y) => clamp(x, wide, (y > Q.from && y - o.h < Q.to ? Q.right : W) - wide); let y = top[1] - 10, x = fit(eye[0], y), beside = false;
        if (y - o.h < Q.top) {                                // no room above: beside the head, on the side with more room; no room there either: under the chin
          beside = true; const k = headPx * 0.72 + o.w / 2 + 12, s = eye[0] < W / 2 ? 1 : -1; y = clamp(eye[1] + o.h / 2, o.h + Q.top, H - 8); x = fit(eye[0] + s * k, y);
          if (Math.abs(x - eye[0]) < k - 10) { y = Math.min(Math.max(eye[1] + headPx * 1.35, Q.top) + o.h, Math.max(H * 0.8, Math.min(H - 8, Q.top + o.h))); x = fit(eye[0], y); }
        }
        y = Math.max(clear(x - o.w / 2, y, o.w, o.h)?.[1] ?? y, o.h + 6); y = top[1] + this._glide(o, dt, 0, y - top[1])[1]; o.say.classList.toggle('side', beside); o.say.style.setProperty('--tip', clamp(eye[0] - x, 16 - o.w / 2, o.w / 2 - 16).toFixed(1) + 'px'); o.say.style.transform = `translate(${(x - o.w / 2).toFixed(1)}px,${(y - o.h).toFixed(1)}px)`; o.say.style.opacity = 1;
      } else if (p.seen && inside && p.dist < END[1]) {
        this._show(o, 'name'); if (!o.nw) { o.nw = o.name.offsetWidth; o.nh = o.name.offsetHeight; }
        const s = clamp(1.06 - p.dist * 0.009, 0.8, 1), half = o.nw * s / 2 + 4, y0 = p.beside ? Math.min(H - 8, eye[1] + (eye[1] - top[1]) * 0.6 + o.nh) : top[1] - 6, wall = y0 > Q.from && y0 - o.nh < Q.to ? Q.right : W, x = clamp(eye[0], half, wall - half), at1 = p.beside ? [x - half, y0] : come && fade ? clear(x - half, y0, half * 2, o.nh * s, { side: half * 0.75 }) : null, on = !!at1 && y0 - at1[1] < 120, [gx, gy] = this._glide(o, dt, on ? at1[0] + half - x : 0, on ? at1[1] - y0 : 0), X = x + gx, y = y0 + gy;
        o.name.style.transform = `translate(${(X - o.nw / 2).toFixed(1)}px,${(y - o.nh).toFixed(1)}px) scale(${s.toFixed(3)})`; o.name.style.transformOrigin = '50% 100%'; o.name.style.opacity = p.beside ? 1 : on ? Math.min(come, fade) : 0;
      } else if (p.dist > CLOSE || (aside && o.hint < HINT)) {
        this._show(o, 'sign'); const t = metres(p.dist); if (o.mt !== t) { o.mt = t; o.sm.textContent = t; o.sw = 0; } if (!o.sw) o.sw = o.sign.offsetWidth;
        const half = o.sw / 2, over = inside && eye[0] > half * 0.5 && eye[0] < W - half * 0.5;
        if (over) {                                           // there he is, behind that house or far down the street
          const yb = clamp(top[1] - 8, Math.max(H * 0.2, Q.top + 34), H * 0.64), x = clamp(eye[0], half + EDGE, (yb > Q.from && yb - 34 < Q.to ? Q.right : W) - half - EDGE), y = (clear(x - half, yb, o.sw, 34)?.[1] ?? H * 0.3) - 34; o.sign.classList.remove('r'); o.arrow.style.transform = 'rotate(180deg)'; o.sign.style.transform = `translate(${(x - half).toFixed(1)}px,${y.toFixed(1)}px)`; o.sign.style.opacity = 1;
        } else { const right = eye[3] > 0; edge[right ? 'r' : 'l'].push({ o, p, right, back: eye[2] < 0 }); }
      } else this._show(o, '');
    }
    for (const side of ['l', 'r']) edge[side].forEach(({ o, right, back }, k) => {
      const x = right ? W - o.sw - EDGE : EDGE, y0 = Math.max(H * (H > W ? 0.56 : 0.5), right && H > W && Q.right < W ? Q.to + 8 : 0), b = k < MOST ? clear(x, y0 + 34, o.sw, 34, { down: true })?.[1] : null, y = b - 34; if (b == null || b > H * 0.86) { o.sign.style.opacity = 0; return; } o.sign.classList.toggle('r', right); o.arrow.style.transform = `rotate(${(right ? 1 : -1) * (back ? 135 : 90)}deg)`; o.sign.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`; o.sign.style.opacity = 1;
    });
  }
  dispose() { this.el.remove(); this.all.clear(); }
}
