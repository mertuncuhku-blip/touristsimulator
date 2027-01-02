// Engine: renderer, first-person player on a navigation mask, input, POI detection, scene loading, the frame loop.
// Coordinates: metres, +x east, +z south, y up. Yaw 0 looks at +z; the player's eye is 1.65 m standing.
import * as THREE from '../three.js';
import { clamp, lerp } from '../core/util.js';
import { G, settings, passTime, canRun, speedFactor, changed, save } from './state.js';
import { makeFloorReflection } from './reflect.js';
import { NpcCrowd } from './npcs.js';
import { footstep } from '../core/audio.js';

export const RATE = 0.4;            // game minutes per real second (one game day = one real hour)
const EYE = 1.65, WALK = 2.3, RUN = 4.5, RADIUS = 0.3;
const QUAL = {
  low: { pr: 1, shadows: false, shadowSize: 1024, refl: 0, npc: 18, aa: false },
  medium: { pr: 1.5, shadows: true, shadowSize: 1024, refl: 0.4, npc: 26, aa: true },
  high: { pr: 2, shadows: true, shadowSize: 2048, refl: 0.6, npc: 44, aa: true },
};

export const E = {
  renderer: null, scene: null, camera: null, atmo: null, people: null,
  world: null, sceneId: null, crowd: null, refl: null, floor: null,
  outer: null,         // { world, id }: the scene kept alive while the player is in a room entered with enterScene()
  player: { x: 0, z: 0, yaw: 0, pitch: 0, eye: EYE, seat: null, back: null, moving: false, running: false, dist: 0 },
  input: { mx: 0, mz: 0, run: false },
  modal: 0,            // open dialogs; the clock and the needs stop while this is above zero
  ready: false, time: 0, quality: 'medium',
  near: null,          // { kind:'poi'|'seat'|'stand', poi?, seat?, label, icon }
  target: null,        // POI the marker points at
  handlers: {},        // POI type -> { label(poi), icon, run(poi) }
  hooks: {},           // near(near), tick(dt), minute(), frame(dt)
  scenes: {},          // id -> async builder
  fps: 60, stats: { calls: 0, tris: 0 },
};

let canvas, marker, lastMinute = -1, poiClock = 0, tickClock = 0, saveClock = 0, stepAcc = 0, bobT = 0, slowFor = 0, fastFor = 0;
const q = new URLSearchParams(location.search);
const fixedQ = q.get('q');

// ---------------------------------------------------------------- setup
export async function initEngine(cv) {
  canvas = cv;
  E.quality = fixedQ || (settings.quality === 'auto' ? 'medium' : settings.quality);
  const Q = QUAL[E.quality] || QUAL.medium;
  const r = E.renderer = new THREE.WebGLRenderer({ canvas, antialias: Q.aa, powerPreference: 'high-performance', preserveDrawingBuffer: q.has('shot') });
  r.outputColorSpace = THREE.SRGBColorSpace;
  r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1;
  r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.shadowMap.autoUpdate = false;
  E.scene = new THREE.Scene();
  E.camera = new THREE.PerspectiveCamera(66, 1, 0.08, 1800);
  E.camera.rotation.order = 'YXZ';
  E.scene.add(E.camera);

  // sky / sun / shadows (js/gfx/sky.js). If the module is missing the scene still gets plain lights.
  try {
    const { Atmosphere } = await import('../gfx/sky.js');
    E.atmo = new Atmosphere(E.scene, r, { shadows: Q.shadows, shadowSize: Q.shadowSize, shadowRange: 70, clouds: E.quality !== 'low' });
  } catch (e) {
    console.warn('sky.js yok, yedek ışık kullanılıyor', e);
    const sun = new THREE.DirectionalLight(0xfff0dc, 3); sun.position.set(80, 60, 30);
    E.scene.add(sun, new THREE.HemisphereLight(0xcfe0ff, 0x77736a, 1.1)); E.scene.background = new THREE.Color(0xbcd4ee);
  }
  try { E.people = await import('../gfx/people.js'); } catch (e) { console.warn('people.js yok: insanlar çizilmeyecek', e); }

  marker = E.marker = makeMarker(); E.scene.add(marker);      // [px:photo] E.marker: a clean picture leaves it out
  resize(); addEventListener('resize', resize); addEventListener('orientationchange', () => setTimeout(resize, 250));
  bindInput();
  document.addEventListener('visibilitychange', () => { if (document.hidden) save(true); last = performance.now(); });
  addEventListener('pagehide', () => save(true));
  requestAnimationFrame(frame);
}

function resize() {
  const w = canvas.clientWidth || innerWidth, h = canvas.clientHeight || innerHeight, Q = QUAL[E.quality];
  E.renderer.setPixelRatio(Math.min(devicePixelRatio || 1, Q.pr));
  E.renderer.setSize(w, h, false);
  E.camera.aspect = w / h;
  E.camera.fov = w < h ? 78 : 62;           // portrait needs a taller view to keep the same width of world
  E.camera.updateProjectionMatrix();
  E.refl?.resize();
}

export function setQuality(name) {
  if (!QUAL[name] || name === E.quality && E.ready) return;
  E.quality = name;
  applyShadows(); syncCrowd(true);
  E.world?.setQuality?.(name); E.outer?.world.setQuality?.(name);      // a city lets go of its heavy wall shader, or takes it up again (js/world/city.js)
  if (E.world?.outdoorLight) E.atmo?.setFogScale?.(E.world.fogScale ?? 1);
  const touch = o => { if (o.material) (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => { m.needsUpdate = true; }); };
  E.scene.traverse(touch); E.outer?.world.group.traverse(touch);      // the scene kept outside a room changes with it
  setupReflection(); resize();
}

function makeMarker() {
  const g = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial({ color: 0xffc629, depthTest: false, transparent: true, opacity: 0.92, fog: false, toneMapped: false });
  const d = new THREE.Mesh(new THREE.OctahedronGeometry(0.22, 0), mat); d.scale.y = 1.5; d.position.y = 2.55; d.renderOrder = 999;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.5, 28), mat.clone()); ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; ring.renderOrder = 998;
  ring.material.opacity = 0.7;
  g.add(d, ring); g.visible = false; g.userData = { d, ring };
  return g;
}

// ---------------------------------------------------------------- scenes
// One scene change at a time: two builds running together left the first one's models and textures in memory (measured: 18 models, 85 MB of textures).
// A second call waits for the running one; asking again for the scene that is just being built gets that same world.
let line = Promise.resolve(), coming = null;
const inLine = job => { const run = line.then(job); line = run.then(() => {}, () => {}); return run; };
const builderOf = id => { const b = E.scenes[id]; if (!b) throw new Error('Bilinmeyen sahne: ' + id); return b; };
/**
 * Build a scene and put the player in it. `at`: a spawn name or { x, z, yaw, pitch }.
 * A builder may carry fetch() (its code and data): that comes first, while the old scene still stands, so a lost connection changes nothing.
 * If the building itself fails, the old scene is put up again where the player stood (if that fails too: E.hooks.gone, and E.world stays null). Either way the
 * error goes on to the caller (js/flows/travel.js).
 */
export function loadScene(id, at) {
  if (coming?.id === id) return coming.job.then(w => { if (at) place(at); return w; });
  const mine = { id }; coming = mine;
  mine.job = inLine(async () => {
    const build = builderOf(id); await build.fetch?.();
    const p = E.player, b = p.seat && p.back ? p.back : p, was = E.world && E.scenes[E.sceneId] ? { id: E.sceneId, at: { x: b.x, z: b.z, yaw: p.yaw, pitch: p.pitch } } : null;
    E.ready = false; unloadScene(); dropOuter();
    try { return attach(await build(), id, at); }
    catch (e) {
      unloadScene();
      if (was) { try { attach(await E.scenes[was.id](), was.id, was.at); E.hooks.back?.(); } catch (e2) { console.error('eski sahne de kurulamadı', e2); E.hooks.gone?.(e2); } }
      throw e;
    }
  });
  const done = () => { if (coming === mine) coming = null; }; mine.job.then(done, done);
  return mine.job;
}
/**
 * Go into a small scene (a shop, a hotel) and keep the scene outside alive, so that coming back does not rebuild it:
 * a city takes seconds to build, a room does not. leaveScene() returns to the kept scene.
 */
export function enterScene(id, at) {
  return inLine(async () => {
    const build = builderOf(id); await build.fetch?.();
    E.ready = false;
    if (E.outer || !E.world) unloadScene();
    else {
      E.auto = null; E.rig = null;
      E.crowd?.dispose(); E.crowd = null; E._crowdKey = null;
      E.refl?.dispose(); E.refl = null;
      E.scene.remove(E.world.group);
      const p = E.player;
      E.outer = { world: E.world, id: E.sceneId, at: { x: p.x, z: p.z, yaw: p.yaw, pitch: 0 } }; E.world = null; E.floor = null;
    }
    let w;
    try { w = await build(); } catch (e) { leaveScene(); throw e; }
    return attach(w, id, at);
  });
}
/** Back to the scene kept by enterScene, at `at` or where the player left it. Returns false when there is none (a game loaded while indoors): load it then. */
export function leaveScene(at) {
  const o = E.outer; if (!o) return false;
  E.ready = false; unloadScene(); E.outer = null;
  attach(o.world, o.id, at || o.at); return true;
}
function dropOuter() { const o = E.outer; if (!o) return; E.outer = null; try { o.world.dispose?.(); } catch (e) { console.warn(e); } }
function attach(w, id, at) {
  E.world = w;
  E.sceneId = id;
  E.scene.add(w.group);
  w.group.updateMatrixWorld(true);
  E.floor = null; w.group.traverse(o => { if (o.userData?.reflective && o.isMesh) E.floor = o; });
  E.atmo?.setIndoor?.(!w.outdoorLight);
  if (E.atmo && w.outdoorLight) { E.atmo.shadowRange = w.shadowRange || 70; }
  if (E.atmo) { E.atmo.shadowBounds = w.shadowBounds || null; E.atmo.setFogScale?.(w.fogScale ?? 1); E.atmo.setLook?.({ warmth: w.warmth ?? 0 }); if ('ambient' in E.atmo) E.atmo.ambient = w.ambient ?? 1; if ('sheltered' in E.atmo) E.atmo.sheltered = !!w.sheltered; }
  setupReflection(); applyShadows();
  place(at || Object.keys(w.spawns)[0]);
  E.near = null; E.target = null; lastMinute = -1;
  E.ready = true;
  E.hooks.scene?.(w);
  return w;
}
/** Under a roof with windows the sun must not light the floor through the roof: such scenes keep shadows at every level. */
function applyShadows() {
  const Q = QUAL[E.quality], on = Q.shadows || !!E.world?.sheltered;
  E.atmo?.setQuality?.({ shadows: on, shadowSize: Q.shadowSize, clouds: E.quality !== 'low' });
  E.renderer.shadowMap.enabled = on;
}
/** The ambient people of the part of the scene the player is in (a terminal has more spots than the cap allows). */
export function syncCrowd(force) {
  const w = E.world; if (!w || !E.people) return;
  const key = w.npcSpotsAt && w.zoneAt ? w.zoneAt(E.player.x, E.player.z) : '*';
  if (!force && E.crowd && E._crowdKey === key) return;
  E.crowd?.dispose(); E.crowd = null; E._crowdKey = key;
  const spots = key === '*' ? w.npcSpots : w.npcSpotsAt(key);
  if (spots?.length) { try { E.crowd = new NpcCrowd(E.people, w.group, spots, { max: QUAL[E.quality].npc }); } catch (e) { console.warn('kalabalık kurulamadı', e); } }
}
function unloadScene() {
  E.auto = null; E.rig = null;
  if (!E.world) return;
  E.crowd?.dispose(); E.crowd = null; E._crowdKey = null;
  E.refl?.dispose(); E.refl = null;
  E.scene.remove(E.world.group);
  try { E.world.dispose?.(); } catch (e) { console.warn(e); }
  E.world = null; E.floor = null;
}
function setupReflection() {
  E.refl?.dispose(); E.refl = null;
  const s = QUAL[E.quality].refl;
  if (s && E.floor) { try { E.refl = makeFloorReflection(E.renderer, E.floor, { scale: s }); } catch (e) { console.warn('yansıma kapalı', e); } }
}
/** Put the player at a spawn (by name) or at saved coordinates. Falls back to the nearest walkable cell. */
export function place(at) {
  const w = E.world, p = E.player;
  let s = typeof at === 'string' ? w.spawns[at] : at;
  if (!s) s = w.spawns[Object.keys(w.spawns)[0]];
  p.x = s.x; p.z = s.z; p.yaw = s.yaw ?? s.rot ?? 0; p.pitch = s.pitch ?? 0; p.seat = null; p.back = null; p.eye = EYE;
  if (!free(p.x, p.z)) {
    out: for (let r = 1; r < 80; r++) for (let a = 0; a < 16; a++) {
      const x = s.x + Math.cos(a / 16 * 6.283) * r * 0.25, z = s.z + Math.sin(a / 16 * 6.283) * r * 0.25;
      if (free(x, z)) { p.x = x; p.z = z; break out; }
    }
  }
  E.auto = null; if (w) w._flood = null;
  syncCamera(0); syncCrowd();
}

// ---------------------------------------------------------------- navigation mask
export function cellAt(x, z) {
  const n = E.world?.nav; if (!n) return 5;
  const i = Math.floor((x - n.ox) / n.cell), j = Math.floor((z - n.oz) / n.cell);
  return (i < 0 || j < 0 || i >= n.w || j >= n.h) ? 5 : n.data[j * n.w + i];
}
const RING = [[1, 0], [0.707, 0.707], [0, 1], [-0.707, 0.707], [-1, 0], [-0.707, -0.707], [0, -1], [0.707, -0.707]];
export function free(x, z, r = RADIUS) {
  if (cellAt(x, z) !== 0) return false;
  for (const [a, b] of RING) if (cellAt(x + a * r, z + b * r) !== 0) return false;
  return true;
}
function move(dx, dz) {
  const p = E.player, dyn = E.world.blocked;      // moving things (a tram): blocked(toX, toZ, fromX, fromZ)
  const ok = (x, z) => free(x, z) && !(dyn && dyn(x, z, p.x, p.z));
  // long steps are split so a thin wall cannot be skipped
  const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.12)); dx /= n; dz /= n;
  let moved = 0;
  for (let k = 0; k < n; k++) {
    if (ok(p.x + dx, p.z + dz)) { p.x += dx; p.z += dz; moved += Math.hypot(dx, dz); }
    else if (ok(p.x + dx, p.z)) { p.x += dx; moved += Math.abs(dx); }
    else if (ok(p.x, p.z + dz)) { p.z += dz; moved += Math.abs(dz); }
    else break;
  }
  return moved;
}

// ---------------------------------------------------------------- path search (map targets, optional auto-walk)
/** Cells where the player's body fits, computed once per scene. */
function walkMask() {
  const w = E.world, n = w.nav; if (w._walk) return w._walk;
  const m = new Uint8Array(n.w * n.h);
  for (let j = 0; j < n.h; j++) for (let i = 0; i < n.w; i++) if (n.data[j * n.w + i] === 0 && free(n.ox + (i + 0.5) * n.cell, n.oz + (j + 0.5) * n.cell)) m[j * n.w + i] = 1;
  return (w._walk = m);
}
const cellOf = (x, z) => { const n = E.world.nav; return [Math.floor((x - n.ox) / n.cell), Math.floor((z - n.oz) / n.cell)]; };
function nearestWalk(m, n, x, z) {
  const [ci, cj] = cellOf(x, z);
  for (let r = 0; r < 14; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
    const i = ci + di, j = cj + dj; if (i >= 0 && j >= 0 && i < n.w && j < n.h && m[j * n.w + i]) return j * n.w + i;
  }
  return -1;
}
const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
/** Breadth-first flood from (x, z). Returns the parent array (-1 = not reached) and the start cell. */
function flood(x, z) {
  const n = E.world.nav, m = walkMask(), par = new Int32Array(n.w * n.h).fill(-1), start = nearestWalk(m, n, x, z);
  if (start < 0) return { par, start };
  const qu = new Int32Array(n.w * n.h); let head = 0, tail = 0; qu[tail++] = start; par[start] = start;
  while (head < tail) {
    const c = qu[head++], i = c % n.w, j = (c - i) / n.w;
    for (let k = 0; k < 8; k++) {
      const di = DI[k], dj = DJ[k], a = i + di, b = j + dj;
      if (a < 0 || b < 0 || a >= n.w || b >= n.h) continue;
      const d = b * n.w + a; if (par[d] !== -1 || !m[d]) continue;
      if (k > 3 && (!m[j * n.w + a] || !m[b * n.w + i])) continue;   // no cutting corners
      par[d] = c; qu[tail++] = d;
    }
  }
  return { par, start };
}
/** Can the player walk from where they stand to (x, z)? Cached while they stay in the same zone. */
export function reachable(x, z) {
  const w = E.world, p = E.player; if (!w) return false;
  if (w.reachable) return w.reachable(x, z);          // large outdoor scenes answer from their own data
  const at = p.seat && p.back ? p.back : p;
  if (!w._flood || w._floodKey !== G.s.zone) { w._flood = flood(at.x, at.z); w._floodKey = G.s.zone; }
  const n = w.nav, c = nearestWalk(walkMask(), n, x, z);
  return c >= 0 && w._flood.par[c] !== -1;
}
function sight(ax, az, bx, bz) {
  const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 0.15);
  for (let k = 1; k < n; k++) { const t = k / n; if (!free(ax + (bx - ax) * t, az + (bz - az) * t, RADIUS + 0.06)) return false; }
  return true;
}
/** Walkable way-points from the player to (x, z), or null when there is no way on foot. */
export function findPath(x, z) {
  if (E.world.route) return E.world.route(E.player.x, E.player.z, x, z);
  const w = E.world, p = E.player, n = w.nav, f = flood(p.x, p.z), goal = nearestWalk(walkMask(), n, x, z);
  if (goal < 0 || f.par[goal] === -1) return null;
  const pts = [];
  for (let c = goal; ; c = f.par[c]) { const i = c % n.w, j = (c - i) / n.w; pts.push([n.ox + (i + 0.5) * n.cell, n.oz + (j + 0.5) * n.cell]); if (c === f.start) break; }
  pts.reverse();
  const out = [[p.x, p.z]]; let i = 0;
  while (i < pts.length - 1) {              // keep only the corners: jump to the farthest point still in sight
    let j = Math.min(pts.length - 1, i + 160);
    while (j > i + 1 && !sight(pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j = i + Math.max(1, Math.floor((j - i) / 2));
    out.push(pts[j]); i = j;
  }
  return out;
}
export function autoWalkTo(t) {
  const own = E.hooks.walkTo?.(t) || t; let path = findPath(own.x, own.z); if ((!path || path.length < 2) && own !== t) path = findPath(t.x, t.z); if (!path || path.length < 2) return false;      // walkTo: a place beside the friends
  if (E.player.seat) standUp();
  E.auto = { path, i: 1, target: t, look: own.look || null }; return true;
}
export function cancelAuto(why) { if (E.auto) { E.auto = null; E.hooks.auto?.(why); } }

// ---------------------------------------------------------------- input
const keys = new Set();
let joyId = null, lookId = null, joy0 = null, lookLast = null, mouseDown = false, wantLock = false;
export const inputState = { joy: null, kbd: false }; // joy: { x, y, kx, ky } for the HUD knob

function bindInput() {
  const cv = canvas;
  cv.addEventListener('pointerdown', e => {
    if (E.modal) return;
    if (e.pointerType === 'mouse') {
      mouseDown = true;
      if (!document.pointerLockElement && cv.requestPointerLock && !q.has('nolock')) { try { const pr = cv.requestPointerLock(); pr?.catch?.(() => {}); } catch (err) { /* refused: drag still works */ } }
      return;
    }
    setKbd(false);
    const w = cv.clientWidth, h = cv.clientHeight, left = settings.lefty ? e.clientX > w * 0.55 : e.clientX < w * 0.45;
    if (left && e.clientY > h * 0.3 && joyId === null) { joyId = e.pointerId; joy0 = [e.clientX, e.clientY]; inputState.joy = { x: e.clientX, y: e.clientY, kx: 0, ky: 0 }; }
    else if (lookId === null) { lookId = e.pointerId; lookLast = [e.clientX, e.clientY]; }
    try { cv.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  cv.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse') {
      if (document.pointerLockElement === cv || mouseDown) look(e.movementX, e.movementY, 0.0024);
      return;
    }
    if (e.pointerId === joyId) {
      const R = 52; let dx = (e.clientX - joy0[0]) / R, dy = (e.clientY - joy0[1]) / R; const m = Math.hypot(dx, dy);
      if (m > 1) { dx /= m; dy /= m; }
      inputState.joy.kx = dx; inputState.joy.ky = dy;
      const mag = Math.min(1, m);
      if (mag < 0.14) { E.input.mx = E.input.mz = 0; E.input.run = false; }
      else { E.input.mx = dx; E.input.mz = -dy; E.input.run = mag > 0.93; }
    } else if (e.pointerId === lookId) {
      look(e.clientX - lookLast[0], e.clientY - lookLast[1], 0.0052); lookLast = [e.clientX, e.clientY];
    }
  });
  const up = e => {
    if (e.pointerType === 'mouse') { mouseDown = false; return; }
    if (e.pointerId === joyId) { joyId = null; inputState.joy = null; E.input.mx = E.input.mz = 0; E.input.run = false; }
    if (e.pointerId === lookId) lookId = null;
  };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); cv.addEventListener('lostpointercapture', up);
  cv.addEventListener('contextmenu', e => e.preventDefault());
  addEventListener('blur', () => { keys.clear(); mouseDown = false; });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === cv;
    if (!locked && wantLock && !E.modal && G.started) E.hooks.pause?.(); // Esc released the mouse
    wantLock = locked;
  });
  addEventListener('keydown', e => {
    if (e.target instanceof HTMLInputElement) return;
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (E.modal) { if (k === 'Escape') E.hooks.escape?.(); return; }
    if (!G.started) return;
    setKbd(true);
    if (['w', 'a', 's', 'd', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Shift', ' '].includes(k)) { keys.add(k); e.preventDefault(); return; }
    if (e.repeat) return;
    if (k === 'e' || k === 'Enter') E.hooks.act?.();
    else if (k === 'm') E.hooks.key?.('map');
    else if (k === 'Escape') E.hooks.pause?.();
    else if (k === 'p' || k === 'Tab') { E.hooks.key?.('phone'); e.preventDefault(); }
    else if (k === 'b' || k === 'i') E.hooks.key?.('bag');
    else if (k === 't') E.hooks.key?.('marker');
  });
  addEventListener('keyup', e => { keys.delete(e.key.length === 1 ? e.key.toLowerCase() : e.key); });
}
function setKbd(on) { if (inputState.kbd !== on) { inputState.kbd = on; E.hooks.kbd?.(on); } }
let lookT = -9;
function look(dx, dy, k) {
  const p = E.player; k *= settings.sens; lookT = E.time;
  p.yaw -= dx * k; p.pitch = clamp(p.pitch - dy * k * (settings.invertY ? -1 : 1), -1.35, 1.35);
}
export function releasePointer() { wantLock = false; if (document.pointerLockElement) { try { document.exitPointerLock(); } catch (e) { /* ignore */ } } }

// ---------------------------------------------------------------- player
function updatePlayer(dt) {
  const p = E.player, inp = E.input;
  if (E.rig) { p.moving = false; p.running = false; return; }      // seated in a moving cabin: only the look is free
  let mx = inp.mx, mz = inp.mz, run = inp.run;
  if (keys.size) {
    const kx = (keys.has('d') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('a') || keys.has('ArrowLeft') ? 1 : 0);
    const kz = (keys.has('w') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('s') || keys.has('ArrowDown') ? 1 : 0);
    if (kx || kz) { mx = kx; mz = kz; run = keys.has('Shift'); }
  }
  let mag = Math.hypot(mx, mz);
  p.moving = false; p.running = false;
  if (E.auto) {
    if (mag > 0.05) cancelAuto('manual');      // any manual movement takes over at once
    else {
      const a = E.auto, back = a.fix > 0, wp = a.path[back ? a.i - 1 : a.i], dx = wp[0] - p.x, dz = wp[1] - p.z, d = Math.hypot(dx, dz);
      if (back && (d < 0.05 || (a.fix -= dt) <= 0)) a.fix = 0;
      else if (!back && d < 0.35) { if (++a.i >= a.path.length) { if (a.look && E.time - lookT > 1.2) p.yaw = Math.atan2(a.look.x - p.x, a.look.z - p.z); cancelAuto('arrived'); return; } }
      else {
        const sp = Math.min(WALK * speedFactor(), back ? d / dt : 9), moved = move(dx / d * sp * dt, dz / d * sp * dt);
        // corners are cut a little; where the way is no wider than a person (the aisle of the aircraft) the walker then hangs on the edge: once back to the corner itself, and on
        if (moved < sp * dt * 0.2) { a.stuck = (a.stuck || 0) + dt; if (a.stuck > 0.25 && a.fixed !== a.i) { a.fixed = a.i; a.fix = 1; a.stuck = 0; } else if (a.stuck > 1.2) { cancelAuto('blocked'); return; } } else a.stuck = 0;
        if (E.time - lookT > 1.2) { let da = Math.atan2(dx, dz) - p.yaw; da = Math.atan2(Math.sin(da), Math.cos(da)); p.yaw += da * Math.min(1, dt * 3.2); p.pitch *= 1 - Math.min(1, dt * 2); }
        if (moved > 1e-4) { p.moving = true; p.dist += moved; bobT += moved * 2.6; stepAcc += moved; if (stepAcc > 0.74) { stepAcc = 0; footstep(E.world.surfaceAt?.(p.x, p.z) || E.world.surface || 'stone', 1); } }
      }
      p.eye = lerp(p.eye, EYE, 1 - Math.exp(-dt * 7));
      return;
    }
  }
  if (p.seat) {
    // seated: ease onto the seat, look around freely
    const k = 1 - Math.exp(-dt * 7);
    p.x = lerp(p.x, p.seat.x, k); p.z = lerp(p.z, p.seat.z, k);
    p.eye = lerp(p.eye, (p.seat.y ?? 0.45) + 0.72, k);
    return;
  }
  p.eye = lerp(p.eye, EYE, 1 - Math.exp(-dt * 7));
  if (mag > 0.05) {
    run = run && canRun();
    const sp = (run ? RUN : WALK) * speedFactor() * Math.min(1, mag);
    const s = Math.sin(p.yaw), c = Math.cos(p.yaw);
    const dx = (s * mz - c * mx) / mag * sp * dt, dz = (c * mz + s * mx) / mag * sp * dt;
    const moved = move(dx, dz);
    if (moved > 1e-4) {
      p.moving = true; p.running = run; p.dist += moved; bobT += moved * (run ? 1.9 : 2.6);
      stepAcc += moved; const stride = run ? 1.15 : 0.74;
      if (stepAcc > stride) { stepAcc = 0; footstep(E.world.surfaceAt?.(p.x, p.z) || E.world.surface || 'stone', run ? 1.3 : 1); }
    }
  }
}
const _rv = new THREE.Vector3(), _rq = new THREE.Quaternion(), _rq2 = new THREE.Quaternion(), _re = new THREE.Euler(0, 0, 0, 'YXZ');
function syncCamera() {
  const p = E.player, cam = E.camera, rig = E.rig;
  if (rig) {
    // E.rig = { parent: Object3D, eye: Vector3 in the parent's frame, shake?: Vector3 }: the eye is a point of the
    // cabin and the look is relative to it, so the view turns, pitches and rolls with the aircraft
    rig.parent.updateWorldMatrix(true, false);
    _rv.copy(rig.eye); if (rig.shake) _rv.add(rig.shake);
    cam.position.copy(_rv).applyMatrix4(rig.parent.matrixWorld);
    rig.parent.getWorldQuaternion(_rq2); _rq.setFromEuler(_re.set(p.pitch, p.yaw + Math.PI, 0));
    cam.quaternion.copy(_rq2).multiply(_rq);
    return;
  }
  const bob = p.moving ? Math.sin(bobT) * (p.running ? 0.035 : 0.02) : 0;
  p.y = E.world?.heightAt ? E.world.heightAt(p.x, p.z) : 0;      // humped bridges and the like; the walk mask stays flat
  cam.position.set(p.x, p.y + p.eye + bob, p.z);
  cam.rotation.set(p.pitch, p.yaw + Math.PI, 0);
}

export function sitOn(seat) {
  const p = E.player; if (p.seat) return;
  p.back = { x: p.x, z: p.z }; p.seat = seat;
  if (typeof seat.rot === 'number') { p.yaw = seat.rot; p.pitch = -0.05; }
  scanNear(true); changed('pose');
}
export function standUp() {
  const p = E.player; if (!p.seat) return;
  const b = p.back; p.seat = null; p.back = null;
  if (b && free(b.x, b.z)) { p.x = b.x; p.z = b.z; } else place({ x: p.x, z: p.z, yaw: p.yaw });
  scanNear(true); changed('pose');
}

// ---------------------------------------------------------------- interaction
/** Register what a POI type does: label(poi) returns the button text (or null to hide it). */
export function onPoi(type, def) { E.handlers[type] = def; }
function scanNear(force) {
  const w = E.world, p = E.player; if (!w) return;
  let best = null, bd = 1e9;
  if (E.rig) best = null;
  else if (p.seat) best = { kind: 'stand', seat: p.seat };
  else {
    for (const poi of w.pois) {
      const h = E.handlers[poi.t]; if (!h) continue;
      const d = Math.hypot(poi.x - p.x, poi.z - p.z);
      if (d < (poi.r || 1.5) && d < bd) { const label = h.label(poi); if (label) { bd = d; best = { kind: 'poi', poi, label, icon: h.icon, sub: h.sub?.(poi) }; } }
    }
    if (w.seats && !w.seatsOff) for (const s of w.seats) {
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      if (d < 1.15 && d < bd * 0.8) { bd = d / 0.8; best = { kind: 'seat', seat: s }; }
    }
  }
  const key = best ? best.kind + (best.poi?.id || best.seat?.id || '') + (best.label || '') : '';
  if (force || key !== E._nearKey) { E._nearKey = key; E.near = best; E.hooks.near?.(best); }
}
export const rescan = () => scanNear(true);
/** Nearest POI of the given types that passes `test`, measured from the player. */
export function findPoi(types, test) {
  const w = E.world, p = E.player; if (!w) return null;
  let best = null, bd = 1e9;
  for (const poi of w.pois) {
    if (!types.includes(poi.t) || (test && !test(poi))) continue;
    const d = Math.hypot(poi.x - p.x, poi.z - p.z); if (d < bd) { bd = d; best = poi; }
  }
  return best;
}

// ---------------------------------------------------------------- frame loop
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const raw = (now - last) / 1000; last = now;
  if (document.hidden || !E.renderer) return;
  const dt = Math.min(0.05, Math.max(0.001, raw));
  E.fps = lerp(E.fps, 1 / Math.max(raw, 0.001), 0.05);
  E.time += dt;
  const w = E.world;
  if (E.ready && w) {
    const live = !E.modal && G.started;
    if (live) {
      updatePlayer(dt);
      const p = E.player;
      passTime(dt * (w.clockRate ?? RATE), p.seat ? 'sit' : p.running ? 'run' : p.moving ? 'walk' : 'idle');
      poiClock += dt; if (poiClock > 0.12) { poiClock = 0; scanNear(false); }
      tickClock += dt; if (tickClock > 0.25) { tickClock = 0; changed('tick'); }
      saveClock += raw; if (saveClock > 4) { saveClock = 0; storePos(); save(); }      // real time: a slow phone saves as often as a fast one
      const m = Math.floor(G.s.min); if (m !== lastMinute) { lastMinute = m; E.hooks.minute?.(); }
      E.hooks.tick?.(dt);
      autoQuality(raw);
    }
    syncCamera();
    E.crowd?.update(dt, E.player);
    try { w.update?.(dt, E.time, E.player, E.atmo); } catch (e) { if (!E._updErr) { E._updErr = 1; console.error(e); } }
    updateMarker(dt);
  }
  const a = E.atmo;
  if (a) {
    a.focus?.set(E.player.x, 0, E.player.z);
    a.setTime?.(Math.floor(G.s.min) / 60);
    a.update?.(dt, E.camera);
    if (typeof a.exposure === 'number') E.renderer.toneMappingExposure = a.exposure;
  }
  E.hooks.frame?.(dt);
  const r = E.renderer;
  r.shadowMap.needsUpdate = true;          // one shadow pass per frame, shared by the reflection and the main pass
  r.info.autoReset = false; r.info.reset();
  if (E.refl && E.ready) { marker.visible = false; E.refl.render(E.scene, E.camera); }
  if (E.target && settings.marker && E.ready) marker.visible = true;
  r.render(E.scene, E.camera);
  E.stats.calls = r.info.render.calls; E.stats.tris = r.info.render.triangles;
}
/** A still of the current view as a canvas. The WebGL buffer is only readable right after a render, so it is drawn here and copied at once. */
export function capture(maxSide = 560) {
  if (E.hooks.capture) return E.hooks.capture(maxSide);        // [px:photo] the camera mode renders the frame itself, at photo size
  const r = E.renderer, cv = r.domElement, was = marker.visible; marker.visible = false;
  r.render(E.scene, E.camera); marker.visible = was;
  const k = Math.min(1, maxSide / Math.max(cv.width, cv.height)), out = document.createElement('canvas');
  out.width = Math.max(2, Math.round(cv.width * k)); out.height = Math.max(2, Math.round(cv.height * k));
  out.getContext('2d').drawImage(cv, 0, 0, out.width, out.height);
  return out;
}
export function storePos() {
  const p = E.player, at = p.seat && p.back ? p.back : p;
  G.s.pos = { x: +at.x.toFixed(2), z: +at.z.toFixed(2), yaw: +p.yaw.toFixed(3), pitch: +p.pitch.toFixed(3) }; G.s.scene = E.sceneId;
}
function updateMarker(dt) {
  const t = E.target;
  if (!t || !settings.marker) { marker.visible = false; return; }
  marker.visible = true; marker.position.set(t.x, E.world?.heightAt ? E.world.heightAt(t.x, t.z) : 0, t.z);
  const { d, ring } = marker.userData;
  d.rotation.y += dt * 1.8; d.position.y = 2.55 + Math.sin(E.time * 2.2) * 0.1;
  const dist = Math.hypot(t.x - E.player.x, t.z - E.player.z), s = clamp(dist / 14, 1, 4.5);
  d.scale.set(s, s * 1.5, s); ring.scale.setScalar(1 + 0.12 * Math.sin(E.time * 3));
}
/** Direction and distance to the marker target relative to where the player looks (for the HUD arrow). */
export function targetBearing() {
  const t = E.target, p = E.player; if (!t) return null;
  const dx = t.x - p.x, dz = t.z - p.z, dist = Math.hypot(dx, dz);
  let a = Math.atan2(dx, dz) - p.yaw; a = Math.atan2(Math.sin(a), Math.cos(a));
  return { dist, angle: -a }; // screen-space: positive = to the right
}

// When the setting is "auto": step the quality down if frames stay slow, up again if there is lots of headroom.
function autoQuality(raw) {
  if (fixedQ || settings.quality !== 'auto') return;
  if (raw > 1 / 24) slowFor += raw; else slowFor = Math.max(0, slowFor - raw * 0.5);
  if (raw < 1 / 55) fastFor += raw; else fastFor = 0;
  if (slowFor > 4 && E.quality !== 'low') { slowFor = 0; setQuality(E.quality === 'high' ? 'medium' : 'low'); E.hooks.autoQ?.(E.quality); }
  else if (fastFor > 25 && E.quality === 'low') { fastFor = 0; setQuality('medium'); }
}
