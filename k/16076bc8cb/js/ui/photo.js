// The camera mode: a phone's viewfinder over the running game, and the picture it takes.
//
// Division of work: js/flows/city.js decides what a picture earns (first photo of a place, the photographer job, the
// tour) and makes the album entry; this file owns everything between the eye and the file: framing, zoom, roll, light,
// looks, the clean render at photo size, what is recorded about the picture, the caption. It dresses the camera element
// that city.js opens, whoever asked for it, so there is one camera in the game and one place that pays for pictures.
//
// How a frame is made: E.camera carries the field of view and the shape of the PICTURE; a view offset widens it to the
// whole screen, so the viewfinder shows the surroundings (dimmed) and the picture is exactly what stands in the frame.
import * as THREE from '../three.js';
import { E, releasePointer } from '../game/engine.js';
import { G, settings, notify } from '../game/state.js';
import { openCamera as cityOpen, closeCamera as cityClose, cameraOpen, frameSubject, inCity } from '../flows/city.js';
import { album, expect, announce } from '../game/album.js';
import { CITY, DISTRICT } from '../data/cities.js';
import { clamp, esc, fmtClock } from '../core/util.js';
import { toast } from './hud.js';
import { ask } from './sheets.js';
import { openPhone } from './phone.js';
import { IC } from './icons.js';

const RAD = Math.PI / 180, F_MIN = 20, F_MAX = 75, F_ONE = 60, ROLL = 20;   // degrees; the field of view is measured along the long side of the picture
/** The looks. The same steps are applied to the finished picture, pixel by pixel, as the browser applies to the live canvas. */
export const LOOKS = {
  dogal: { n: 'Doğal' },
  sicak: { n: 'Sıcak', saturate: 1.12, brightness: 1.05, tint: [255, 234, 204] },
  soguk: { n: 'Soğuk', saturate: 0.94, brightness: 1.06, tint: [210, 230, 255] },
  sb: { n: 'S/B', saturate: 0, contrast: 1.14 },
};
const css = l => ['saturate', 'brightness', 'contrast'].filter(k => k in l).map(k => `${k}(${l[k]})`).join(' ') || '';

const keep = { tall: true, grid: false, look: 'dogal' };       // remembered between two openings
let ph = null, tint = null;                                     // ph: the open viewfinder

// ---------------------------------------------------------------- opening and closing
/** Call once, after the HUD is built. */
export function initPhoto() {
  const f0 = E.hooks.frame; E.hooks.frame = dt => { f0?.(dt); frame(dt); };
  // the viewer may offer to save files (it may also take a minute to say so, or never): nothing waits for it
  try { Promise.resolve(window.claude?.use?.('downloads')).then(d => { saver = d?.save ? d : null; }, () => {}); } catch (e) { /* not inside a viewer */ }
  album.onTrouble(kind => {
    const m = kind === 'small' ? 'Bu tarayıcı tam boy fotoğrafları saklamıyor. En yeni 18 fotoğrafın küçük hâli saklanır; tam boyları sayfa kapanana kadar burada.'
      : 'Bu tarayıcı fotoğraf saklamaya izin vermiyor. Fotoğrafların sayfa kapanana kadar albümde kalır.';
    notify(m, IC.warn); toast(m, { icon: IC.warn, kind: 'bad', ms: 7000 });
  });
}
export function openCamera() {
  if (cameraOpen() || !G.started) return;
  if (G.s.battery <= 0) { toast('Telefonunun şarjı bitti: kamera açılmıyor. Bir şarj noktası bul.', { icon: IC.batteryOut, kind: 'bad' }); return; }
  cityOpen(); if (cameraOpen()) dress();
}
export function closeCamera() { const was = cityClose(); if (ph) undress(); return was; }
/** Press the shutter (the E key does this too). */
export function shoot() { if (ph && !E.modal) ph.el.querySelector('.cam-shot').click(); }

function dress() {
  const el = document.querySelector('#hud .cam'); if (!el) return;
  releasePointer();                                             // the mouse is needed for the controls
  el.classList.add('pk'); document.getElementById('hud').classList.add('pk-on');
  const q = s => el.querySelector(s), shot = q('.cam-shot'), x = q('.cam-x');
  const touch = document.createElement('div'); touch.className = 'pk-touch'; el.prepend(touch);
  const panel = document.createElement('div'); panel.className = 'pk-panel';
  panel.innerHTML = `
    <div class="pk-row pk-tabs">${[['zoom', 'Yakınlık'], ['ev', 'Işık'], ['roll', 'Eğim']].map(([k, n]) => `<button data-p="${k}" aria-pressed="false">${n}<b></b></button>`).join('')}
      <button class="pk-i" data-p="grid" aria-label="Üçte bir çizgileri" aria-pressed="false"><i class="ic">\uf84c</i></button><button class="pk-i" data-p="turn" aria-label="Dikey ya da yatay kadraj"><span class="pk-shape"></span></button></div>
    <input class="pk-dial" type="range" min="0" max="1000" step="1">
    <div class="pk-row pk-looks" role="group" aria-label="Görünüm">${Object.entries(LOOKS).map(([k, l]) => `<button data-look="${k}" aria-pressed="false"><i class="pk-dot" data-dot="${k}"></i>${l.n}</button>`).join('')}</div>
    <div class="pk-row pk-main"><button class="pk-i" data-p="back" aria-label="Geri adım at"><i class="ic">\uf063</i></button><button class="pk-i" data-p="fwd" aria-label="İleri adım at"><i class="ic">${IC.arrow}</i></button>
      <button class="pk-last" data-p="last" aria-label="Son fotoğrafı aç" hidden><img alt=""></button></div>`;
  el.appendChild(panel);
  const main = panel.querySelector('.pk-main'); main.prepend(x); main.insertBefore(shot, main.children[2]);
  x.innerHTML = `<i class="ic">${IC.back}</i>`;
  ph = { el, panel, touch, frame: q('.cam-frame'), name: q('.cam-name'), flash: q('.cam-flash'), dial: q('.pk-dial'),
    fov: F_ONE, ev: 0, roll: 0, on: 'zoom', base: null, w: 0, h: 0, box: null, clock: 9, text: '', walk: 0 };
  if (!tint) { tint = document.createElement('div'); tint.className = 'pk-tint'; document.getElementById('game').after(tint); }
  E.hooks.capture = still; E.hooks.subject = subject;
  markers(false);                                               // the task marker is not part of the world a lens sees
  E.hooks.photoPose?.(true);                                    // a first-person body, if there is one, raises the phone
  panel.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.look) { keep.look = b.dataset.look; draw(); return; }
    const p = b.dataset.p;
    if (p === 'grid') keep.grid = !keep.grid; else if (p === 'turn') { keep.tall = !keep.tall; layout(); }
    else if (p === 'last') { const k = album.list()[0]?.k; closeCamera(); openPhone('album', { photo: k }); return; }
    else if (p === 'zoom' || p === 'ev' || p === 'roll') { if (ph.on === p && p !== 'zoom') ph[p] = 0; ph.on = p; } else return;      // a second tap puts light and tilt back to zero
    draw();
  });
  panel.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('button')) e.stopPropagation(); });      // Enter presses the focused button; it must not take a picture as well
  ph.dial.addEventListener('input', () => {
    const t = ph.dial.value / 1000;
    if (ph.on === 'zoom') ph.fov = F_MAX * Math.pow(F_MIN / F_MAX, t);
    else if (ph.on === 'ev') ph.ev = Math.round((t * 4 - 2) * 10) / 10;
    else { const r = (t * 2 - 1) * ROLL; ph.roll = Math.abs(r) < 0.8 ? 0 : r; }
    draw();
  });
  ph.dial.addEventListener('change', () => ph?.dial.blur());    // the keyboard belongs to the game again
  for (const [n, v] of [['back', -0.45], ['fwd', 0.45]]) {
    const b = panel.querySelector(`[data-p="${n}"]`), stop = () => { if (ph?.walk) { ph.walk = 0; E.input.mz = 0; } };
    b.addEventListener('pointerdown', e => { ph.walk = v; E.input.mx = 0; E.input.mz = v; E.input.run = false; try { b.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ } });
    for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(t, stop);
    b.addEventListener('contextmenu', e => e.preventDefault());
  }
  // a full album refuses the picture instead of throwing an old one away: this runs before the shutter's own listener
  el.addEventListener('click', e => { if (e.target.closest('.cam-shot') && album.full) { e.stopPropagation(); full(); } }, true);
  bindTouch(touch);
  layout(); draw(); last();
}
function undress() {
  const p = ph; ph = null;
  if (p.walk) E.input.mz = 0;
  p.el.remove(); document.getElementById('hud').classList.remove('pk-on');
  document.getElementById('game').style.filter = ''; tint.style.background = '';
  markers(true); E.hooks.capture = E.hooks.subject = null;
  E.renderer.toneMappingExposure = exposure(); E.hooks.photoPose?.(false);
  const c = E.camera; c.clearViewOffset(); if (p.base) { c.fov = p.base.fov; c.aspect = p.base.aspect; } c.updateProjectionMatrix();
}
const markers = on => E.marker?.children.forEach(m => { m.visible = on; });
async function full() {
  if (await ask({ title: 'Albüm dolu', icon: IC.images, yes: 'Albümü aç', no: 'Kameraya dön', text: `Albümde ${album.max} fotoğraf var; yenisi için yer kalmadı. Eskilerden birini silersen yer açılır.` })) { closeCamera(); openPhone('album'); }
}

// ---------------------------------------------------------------- framing
const shape = () => (keep.tall ? 3 / 4 : 4 / 3);
/** Vertical field of view of the picture, from the one along its long side. */
const vfov = () => (keep.tall ? ph.fov : 2 * Math.atan(Math.tan(ph.fov * RAD / 2) * 0.75) / RAD);
const zoomOf = f => Math.tan(F_ONE * RAD / 2) / Math.tan(f * RAD / 2);
const num = (v, d = 1) => v.toFixed(d).replace('.', ',');

/** Put the frame in the space the controls leave free. */
function layout() {
  const W = ph.el.clientWidth, H = ph.el.clientHeight, r = ph.panel.getBoundingClientRect(), o = ph.el.getBoundingClientRect();
  if (!W || !H) return;
  if (ph.up !== H >= W) { ph.up = H >= W; if (keep.tall !== ph.up) { keep.tall = ph.up; draw(); } }      // turning the phone turns the picture; the button still overrides
  const side = r.width < W * 0.6, top = ph.name.offsetTop + 38, m = 12;      // controls beside the frame (phone on its side) or under it
  const a = side ? (r.left - o.left > W / 2 ? { x: m, w: r.left - o.left - 2 * m } : { x: r.right - o.left + m, w: W - (r.right - o.left) - 2 * m }) : { x: m, w: W - 2 * m };
  a.y = top; a.h = (side ? H : r.top - o.top) - top - m;
  const s = shape(), w = Math.max(60, Math.min(a.w, a.h * s)), h = w / s;
  ph.box = { x: a.x + (a.w - w) / 2, y: a.y + (a.h - h) / 2, w, h }; ph.w = W; ph.h = H;
  for (const e of [ph.frame, ph.flash]) Object.assign(e.style, { left: ph.box.x + 'px', top: ph.box.y + 'px', width: w + 'px', height: h + 'px', right: 'auto', bottom: 'auto' });
  ph.name.style.left = a.x + a.w / 2 + 'px'; ph.name.style.maxWidth = a.w + 'px';
}
function draw() {
  const b = p => ph.panel.querySelector(`[data-p="${p}"]`), press = (e, on) => e.setAttribute('aria-pressed', on ? 'true' : 'false');
  const val = { zoom: `${num(zoomOf(ph.fov))}×`, ev: `${ph.ev > 0 ? '+' : ph.ev < 0 ? '−' : ''}${num(Math.abs(ph.ev))}`, roll: `${ph.roll < -0.5 ? '−' : ''}${Math.abs(ph.roll).toFixed(0)}°` };
  for (const k in val) { const e = b(k); e.querySelector('b').textContent = val[k]; press(e, ph.on === k); }
  press(b('grid'), keep.grid); ph.frame.classList.toggle('grid', keep.grid);
  b('turn').firstElementChild.classList.toggle('wide', !keep.tall);
  ph.dial.value = Math.round(1000 * (ph.on === 'zoom' ? Math.log(ph.fov / F_MAX) / Math.log(F_MIN / F_MAX) : ph.on === 'ev' ? (ph.ev + 2) / 4 : (ph.roll / ROLL + 1) / 2));
  ph.dial.setAttribute('aria-label', { zoom: 'Yakınlaştırma', ev: 'Işık ayarı', roll: 'Eğim' }[ph.on]);
  ph.panel.querySelectorAll('[data-look]').forEach(e => press(e, e.dataset.look === keep.look));
  const l = LOOKS[keep.look]; document.getElementById('game').style.filter = css(l); tint.style.background = l.tint ? `rgb(${l.tint})` : '';
}
function last() { const e = album.list()[0], img = e && album.thumb(e.k), b = ph?.el.querySelector('.pk-last'); if (!b) return; b.hidden = !img; if (img) b.firstElementChild.src = img; }

/** Every drawn frame, after the engine has placed its camera and before it renders. */
function frame(dt) {
  if (!cameraOpen()) { if (ph) undress(); return; }
  if (!ph) { dress(); if (!ph) return; }                         // opened by another part of the game (a sight's card)
  const c = E.camera, v = vfov(), s = shape();
  if (!ph.set || Math.abs(c.fov - ph.set[0]) > 1e-6 || Math.abs(c.aspect - ph.set[1]) > 1e-6) {
    ph.base = { fov: c.fov, aspect: c.aspect }; layout();        // the engine has just set the camera for the screen
  }
  ph.panel.classList.toggle('seated', !!E.player.seat);          // no steps from a chair
  ph.clock += dt; if (ph.clock > 0.4) { ph.clock = 0; layout(); label(); }
  const b = ph.box; if (!b) return;
  c.fov = v; c.aspect = s; ph.set = [v, s];
  c.setViewOffset(b.w, b.h, -b.x, -b.y, ph.w, ph.h);             // updates the projection
  if (E.ready) c.rotateZ(ph.roll * RAD);
  E.renderer.toneMappingExposure = exposure() * Math.pow(2, ph.ev);
}
const exposure = () => (typeof E.atmo?.exposure === 'number' ? E.atmo.exposure : 1);
/** Away from the streets city.js has nothing to say about the frame: name the person, dish or thing in it. On the street it names the place; friends in the frame are added to that. */
function label() {
  const street = inCity(), on = E.hooks.friends?.online; if (street && !on && ph.place === undefined) return;
  const e = ph.name, v = street && !on ? [] : inView(), pals = v.filter(o => o.pal).slice(0, 3); let t;
  if (street) {                                                  // [px:arkadas] ph.place: what city.js wrote last
    if (e.textContent !== ph.text || ph.place === undefined) ph.place = e.textContent; const who = names(pals);
    t = !who ? ph.place : /^Kadrajda:/.test(ph.place) ? `${ph.place}, ${who}` : /^İş:/.test(ph.place) ? `${ph.place} · ${who}` : `Kadrajda: ${who}`;
  } else t = v[0] ? `Kadrajda: ${[v[0], ...pals.filter(o => o !== v[0])].map(o => o.n).join(', ')}` : '';
  if (t !== e.textContent) { e.textContent = t; e.hidden = !t; } ph.text = t;
}

function bindTouch(t) {
  const pts = new Map(); let two = null;
  const pair = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(b[0] - a[0], b[1] - a[1]), a: Math.atan2(b[1] - a[1], b[0] - a[0]) }; };
  t.addEventListener('pointerdown', e => {
    if (E.modal || pts.size > 1) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]); try { t.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    if (pts.size === 2) two = { ...pair(), fov: ph.fov, roll: ph.roll, free: false }; e.preventDefault();
  });
  t.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p || !ph) return;
    const dx = e.clientX - p[0], dy = e.clientY - p[1]; p[0] = e.clientX; p[1] = e.clientY;
    if (pts.size === 1) {
      const k = 0.0052 * settings.sens * Math.min(1, ph.fov / F_ONE), y = E.player;      // a long lens turns slowly
      y.yaw -= dx * k; y.pitch = clamp(y.pitch - dy * k * (settings.invertY ? -1 : 1), -1.35, 1.35);
    } else if (two) {
      const n = pair(); if (two.d > 8 && n.d > 8) ph.fov = clamp(2 * Math.atan(Math.tan(two.fov * RAD / 2) * two.d / n.d) / RAD, F_MIN, F_MAX);
      let da = n.a - two.a; da = Math.atan2(Math.sin(da), Math.cos(da)) / RAD;
      if (!two.free && Math.abs(da) > 5) { two.free = true; two.a = n.a; da = 0; }        // a pinch is not a twist until it clearly turns
      if (two.free) { const r = clamp(two.roll + da, -ROLL, ROLL); ph.roll = Math.abs(r) < 0.8 ? 0 : r; }
      draw();
    }
  });
  const up = e => { pts.delete(e.pointerId); two = null; };
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) t.addEventListener(n, up);
  t.addEventListener('wheel', e => { ph.fov = clamp(ph.fov * (e.deltaY > 0 ? 1.06 : 0.94), F_MIN, F_MAX); draw(); }, { passive: true });
  t.addEventListener('contextmenu', e => e.preventDefault());
}

// ---------------------------------------------------------------- the picture
/** Long side of a picture on this device. */
export function photoSide() {
  const g = E.renderer.getContext(), vp = g.getParameter(g.MAX_VIEWPORT_DIMS);
  return Math.min(E.quality === 'low' ? 1280 : 1600, g.getParameter(g.MAX_RENDERBUFFER_SIZE), g.getParameter(g.MAX_TEXTURE_SIZE), vp[0], vp[1]);
}
/** The scene as it stands in the frame, w × h, without interface, marker or look. The screen is drawn again afterwards. */
export function render(w, h) {
  const r = E.renderer, g = r.getContext(), cam = E.camera, size = r.getSize(new THREE.Vector2()), pr = r.getPixelRatio(), v = cam.view && { ...cam.view }, mark = E.marker, seen = mark?.visible;
  const out = document.createElement('canvas');
  const paint = () => { if (E.refl && E.ready) E.refl.render(E.scene, cam); r.render(E.scene, cam); };
  try {
    cam.clearViewOffset(); if (mark) mark.visible = false;
    r.setDrawingBufferSize(w, h, 1); E.refl?.resize();
    // a device that cannot give the size asked for hands out a smaller buffer: keep what it gives
    out.width = Math.min(w, g.drawingBufferWidth); out.height = Math.min(h, g.drawingBufferHeight);
    paint(); out.getContext('2d').drawImage(r.domElement, 0, 0, out.width, out.height);
  } finally {
    r.setDrawingBufferSize(size.x, size.y, pr); E.refl?.resize();
    if (v?.enabled) cam.setViewOffset(v.fullWidth, v.fullHeight, v.offsetX, v.offsetY, v.width, v.height);
    if (mark) mark.visible = seen;
    paint();                                                    // a resized canvas is empty until it is drawn
  }
  return out;
}
/** Bake a look into a canvas, with the browsers' own filter formulas (rounded and clamped after every step, as they do). */
export function applyLook(cv, id) {
  const l = LOOKS[id]; if (!l || (!l.tint && !css(l))) return cv;
  const c = cv.getContext('2d'), im = c.getImageData(0, 0, cv.width, cv.height), d = im.data;
  const s = l.saturate ?? 1, a = (l.brightness ?? 1), k = l.contrast ?? 1, t = l.tint || [255, 255, 255];
  const line = [0, 1, 2].map(i => { const o = new Uint8ClampedArray(256); for (let v = 0; v < 256; v++) o[v] = clamp((clamp(v * a, 0, 255) - 127.5) * k + 127.5, 0, 255) * t[i] / 255; return o; });
  for (let i = 0; i < d.length; i += 4) {
    let r = d[i], g = d[i + 1], b = d[i + 2];
    if (s !== 1) { const y = (0.213 * r + 0.715 * g + 0.072 * b) * (1 - s); r = clamp(y + r * s, 0, 255); g = clamp(y + g * s, 0, 255); b = clamp(y + b * s, 0, 255); }
    d[i] = line[0][r + 0.5 | 0]; d[i + 1] = line[1][g + 0.5 | 0]; d[i + 2] = line[2][b + 0.5 | 0];
  }
  c.putImageData(im, 0, 0); return cv;
}
function shrink(cv, side) { const k = Math.min(1, side / Math.max(cv.width, cv.height)), o = document.createElement('canvas'); o.width = Math.round(cv.width * k); o.height = Math.round(cv.height * k); const g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, o.width, o.height); return o; }

/** What the engine's capture() returns while the camera is open: the small picture. The full one waits for its album key. */
function still(small) {
  E.hooks.photoPose?.(true, true);                              // hand and phone are never in a picture
  const L = photoSide(), S = Math.round(L * 0.75);
  const cv = applyLook(render(keep.tall ? S : L, keep.tall ? L : S), keep.look), view = inView();
  const cam = { zoom: +zoomOf(ph.fov).toFixed(2), fov: +ph.fov.toFixed(1), ev: ph.ev, roll: Math.round(ph.roll), look: keep.look, w: cv.width, h: cv.height };
  const blob = new Promise(res => cv.toBlob(res, 'image/jpeg', 0.88));
  expect({ blob, tag: k => tag(k, view, cam) });
  const s = shrink(cv, Math.min(small, 420)); blob.then(() => { cv.width = cv.height = 0; });      // phones allow little canvas memory: give it back at once
  return s;
}
/** city.js has just made the entry (place, day, hour): add what this file knows. */
function tag(k, view, cam) {
  const a = album.get(k); if (!a) return;
  const lm = view.find(v => v.k === 'landmark');
  a.place = E.hooks.where?.() || '';
  if (lm) { a.id = lm.id; a.n = lm.n; } else if (a.id) { a.id = ''; a.n = a.place || a.n; }      // near enough to count for the map, but not in the picture
  a.scene = E.sceneId; a.district = DISTRICT[G.s.inside?.from?.scene || E.sceneId] || ''; a.view = view; a.cam = cam; a.cap = captionFor(a);
  if (view.some(v => v.pal)) a.out = [a.cap, captionFor({ ...a, view: view.filter(v => !v.pal) })];      // [px:arkadas] see captionOut
  setTimeout(() => { last(); announce(a); if (lm) firstTime(lm); }, 0);
}
/** Famous places are greeted (and paid) by city.js; every other sight gets its word here, once. */
function firstTime(lm) {
  const s = G.s, l = E.world?.landmarks?.find(x => x.id === lm.id); if (!l || l.p || s.seen['foto:' + lm.id]) return;
  s.seen['foto:' + lm.id] = 1; notify(`İlk fotoğraf: ${lm.n}.`, IC.camera); toast(`Buranın ilk fotoğrafı: ${lm.n}`, { icon: IC.star, kind: 'good', ms: 4200 });
}

// ---------------------------------------------------------------- what is in the picture
const DISH = { espresso: 'Espresso', creme: 'Café crème', kruvasan: 'Kruvasan', ekler: 'Ekler', tart: 'Tart', makaron: 'Makaron', portakal: 'Portakal suyu', su: 'Su' };
const mark = o => { if (o.userData?.photo?.n) return o.userData.photo; const id = o.name?.startsWith('food:') ? o.name.slice(5) : ''; return DISH[id] ? { kind: 'food', id, n: DISH[id] } : null; };
const probe = new THREE.PerspectiveCamera(), pt = new THREE.Vector3();
const bare = n => String(n || '').replace(/\s*\([^)]*\)\s*$/, '');
/**
 * What stands inside the frame, most telling first: { k:'food'|'npc'|'landmark'|'poi', id, n, d, pal? }. pal: a friend who plays along; n is then his nickname, id is empty.
 * A frustum and distance test, no line of sight (landmarks: city.js looks for houses in between).
 * Dishes of js/gfx/food.js are known by the name of their object ('food:<id>').
 * Other parts of the game make a thing recognisable with  object.userData.photo = { kind:'food'|'npc'|'thing', n:'Kruvasan', id? }.
 */
export const inView = () => look();
/** For city.js: the subject it found, corrected for what is really in the frame (null: nothing). See docs/px/fotograf.md. */
const subject = hit => look(hit || null);
function look(first) {
  const w = E.world, p = E.player, c = E.camera, out = []; if (!w) return first !== undefined ? null : out;
  probe.fov = c.fov; probe.aspect = c.aspect; probe.near = 0.05; probe.far = 4000; probe.updateProjectionMatrix();
  probe.matrixWorld.copy(c.matrixWorld); probe.matrixWorldInverse.copy(c.matrixWorld).invert();
  const sees = (x, y, z) => { pt.set(x, y, z).applyMatrix4(probe.matrixWorldInverse); if (pt.z > -0.1) return false; pt.applyMatrix4(probe.projectionMatrix); return Math.abs(pt.x) < 0.96 && Math.abs(pt.y) < 0.96; };
  const from = (x, y, z) => Math.hypot(x - c.matrixWorld.elements[12], y - c.matrixWorld.elements[13], z - c.matrixWorld.elements[14]);
  const add = (k, id, n, d, pal) => { if (n && (pal || !out.some(o => o.n === n && !o.pal))) out.push({ k, id: String(id ?? n), n: String(n), d: +d.toFixed(1), ...(pal ? { pal: 1 } : {}) }); };      // whatever a friend calls himself, nothing else goes missing for it
  const ground = (x, z) => w.heightAt?.(x, z) || 0;

  // dishes and marked things. Friends who play along (js/game/friends.js) stand in a group of their own; they come first and are known by the names they have given themselves
  const F = E.hooks.friends, crew = F?.group, found = []; for (const g of [w.group, crew]) g?.traverseVisible(o => { const f = mark(o); if (f) found.push([o, f, g === crew && f.kind === 'npc']); });
  const near = found.map(([o, f, pal]) => { o.getWorldPosition(pt); const at = [pt.x, pt.y + 0.03, pt.z]; return { f, pal, at, d: from(...at) }; }).sort((a, b) => a.d - b.d);
  for (const { f, at, d } of near) { if (f.kind === 'food' && d < 3 && sees(...at)) add('food', f.id, f.n, d); }
  if (crew) { const L = F.list(); for (const { f, pal, at, d } of near) if (pal && out.length < 5 && d < 30 && sees(at[0], at[1] + 1.2, at[2]) && L.find(p => p.id === f.id)?.seen) add('npc', '', f.n, d, true); }
  const folk = w.actors ? (Array.isArray(w.actors) ? w.actors : typeof w.actors.values === 'function' ? [...w.actors.values()] : Object.values(w.actors)) : [];
  for (const a of folk) { const q = a?.position; if (!q) continue; const y = (q.y || ground(q.x, q.z)) + 1.45, d = from(q.x, y, q.z); if (d < 14 && sees(q.x, y, q.z)) add('npc', a.id, a.profile?.name || a.profile?.ad || a.name, d); }
  for (const { f, pal, at, d } of near) { if (f.kind === 'npc' && !pal && d < 14 && sees(at[0], at[1] + 1.4, at[2])) add('npc', f.id, f.n, d); }

  // frameSubject() measures left and right only: ask whether any part of the thing is really between the upper and lower edge
  const framed = ({ l, d, inside }) => {
    if (inside && 'spvw'.includes(l.kind) && p.pitch > -0.6) return true;
    const R = Math.min(Math.max(l.r, 5), d + 2) * 0.55, y = ground(l.x, l.z), sx = Math.cos(p.yaw), sz = -Math.sin(p.yaw);
    for (const h of [1.6, 5, 10, 18, 30, 60, 120]) { if (h > 20 && !l.tall && h > l.r) break; for (const s of [0, -1, 1]) if (sees(l.x + sx * R * s, y + h, l.z + sz * R * s)) return true; }
    return false;
  };
  const hit = first !== undefined ? first : inCity() ? frameSubject() : null; let main = null;
  if (inCity()) {
    // close to a monument its circle and that of the palace or square around it both surround the player: the smaller one in the frame is the
    // subject. It is also found when the camera looks steeply up at it (from under an arch), where frameSubject() gives nothing.
    const big = hit ? Math.max(hit.l.r, 5) : 120;
    for (const l of w.landmarks || []) {
      const R = Math.max(l.r, 5), d = Math.hypot(l.x - p.x, l.z - p.z), dx = (l.x - p.x) / d, dz = (l.z - p.z) / d;
      if (l === hit?.l || R > big * 0.5 || d > R + 8 || (hit && Math.hypot(l.x - hit.l.x, l.z - hit.l.z) > big) || (d > 2 && dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw) < 0.5)) continue;
      const c = { l, d, inside: d < R + 2, centered: true, R, score: hit?.score ?? 1 }; if (!'spvw'.includes(l.kind) && framed(c) && (!main || d < main.d)) main = c;
    }
    const outer = hit && framed(hit); if (!main && outer) main = hit;
    if (main) add('landmark', main.l.id, main.l.n, main.d);
    if (outer) add('landmark', hit.l.id, hit.l.n, hit.d);
  }
  if (first !== undefined) return main;
  for (const { f, at, d } of near) { if (f.kind !== 'food' && f.kind !== 'npc' && d < 12 && sees(...at)) add('poi', f.id, f.n, d); }
  const pois = (w.pois || []).filter(o => o.n && o.t !== 'landmark').map(o => ({ o, y: ground(o.x, o.z) + 1.5, d: Math.hypot(o.x - p.x, o.z - p.z) })).filter(q => q.d > 0.8 && q.d < 14).sort((a, b) => a.d - b.d);
  let n = 0; for (const { o, y, d } of pois) { if (n >= 3) break; if (sees(o.x, y, o.z)) { add('poi', o.id, o.n, d); n++; } }
  return out.slice(0, 8);
}
/** "Elif", "Elif ve Can", "Elif, Can ve Deniz" */
const names = L => { const n = L.map(x => bare(x.n)); return n.length < 2 ? n[0] || '' : `${n.slice(0, -1).join(', ')} ve ${n[n.length - 1]}`; };
/** The caption for a picture that leaves this phone: friends who play along are not named there, unless the player has written the line himself. [px:arkadas] */
export const captionOut = a => (a.out && a.cap === a.out[0] ? a.out[1] : a.cap || a.n);
/** "Zafer Takı, Paris, 14.30" */
export function captionFor(a) {
  const v = a.view || [], pick = k => names(v.filter(x => x.k === k).slice(0, k === 'landmark' ? 1 : k === 'npc' && v.filter(x => x.pal).length > 2 ? 3 : 2));
  const lm = pick('landmark'), who = pick('npc'), food = pick('food'), city = CITY[a.city]?.name || '', place = bare(a.n).replace(`${city} · `, '');
  const parts = food ? [food, who && `${who} ile`, G.s.inside?.name || lm || place] : who ? [who, lm || place] : [lm || place];
  if (city && !parts.some(p => p && p.includes(city))) parts.push(city);
  return parts.filter(Boolean).concat(fmtClock(a.min).replace(':', '.')).join(', ');
}
/** The camera settings of an entry in words. */
export const settingsText = c => (c ? [`${num(c.zoom)}×`, c.ev ? `ışık ${c.ev > 0 ? '+' : '−'}${num(Math.abs(c.ev))}` : '', c.roll ? `eğim ${c.roll}°` : '', LOOKS[c.look]?.n, `${c.w} × ${c.h}`].filter(Boolean).join(' · ') : '');

// ---------------------------------------------------------------- the picture outside the game
/** Can this page hand a file out by itself? Not inside a viewer or another page's frame: there only a long press on the picture works. */
export const ownPage = () => { try { return window.self === window.top && !window.claude; } catch (e) { return false; } };
let saver = null;
/** The viewer's own way to save a file, { save({ filename, data }) }, or null where it has none. */
export const deviceSaver = () => saver;
export const canShare = file => { try { return ownPage() && !!navigator.canShare?.({ files: [file] }); } catch (e) { return false; } };
export const fileName = a => `gezi-${esc(a.city || 'saw')}-gun${a.day}-${fmtClock(a.min).replace(':', '')}.jpg`;
