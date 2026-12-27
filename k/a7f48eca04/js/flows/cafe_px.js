// Kafede sipariş ve tüketme: menü, tek seferlik ödeme, baristanın hazırlaması, tepsiyi taşıma, oturma, yudum ve ısırık.
// Brif: docs/briefs/38-kafe.md, C bölümü. İç mekân: js/world/cafe_px.js, yiyecekler: js/gfx/food.js, insanlar: js/gfx/human/.
//
// Kayıt: G.s.cafe = { no, items: [{ id, n }], stage, seat, total }.  n: alınan yudum ya da ısırık.
//   stage: 'paid' (hazırlanıyor) -> 'ready' (tepsi tezgâhta) -> 'carry' (oyuncunun elinde) -> 'table' (masada) -> silinir.
// Ödeme yalnızca onayla ve bir kez düşer; sayfa yenilenirse ödenmiş sipariş kaldığı yerden sürer.
// Hareketlerde eşya önde gider, el onu izler (Hands): fincanın yolu belirlidir, kol ve parmaklar ona göre çözülür.
import * as THREE from '../three.js';
import { E, sitOn, rescan, onPoi } from '../game/engine.js';
import { G, pay, applyUse, save, changed, passTime } from '../game/state.js';
import { openSheet } from '../ui/sheets.js';
import { toast } from '../ui/hud.js';
import { sfx, audio } from '../core/audio.js';
import { eur, esc } from '../core/util.js';
import { IC } from '../ui/icons.js';
import { CAFE, productOf, SECTIONS } from '../data/cafe_px.js';
import { FOOD, makeFood, makeProp, foodPicture, preloadFood } from '../gfx/food.js';
import { useText } from './shop.js';
import { indoorQuest } from './indoor.js';
import { rememberOrder } from '../game/npc_memory.js';
import { captureStreet, dropStreet } from '../world/cafe_px_light.js';
import { ETOILE } from '../data/etoile.js';

export const SCENE = 'cafe_px';
/** Taşınan tepsinin yeri: gözün kaç metre altı ve önü. */
const CARRY = { h: 0.40, d: 0.50 };
/** Hazırlığın temposu: 1 = yazılı süreler. */
const PACE = 1.35;
/** Bakış eğimleri: masadaki tepsiye bakarken, yudumda, ısırıkta. */
const LOOK = { tray: -0.46, drink: -0.27, eat: -0.33 };
const MAX = 3, smooth = k => k * k * (3 - 2 * k), lerp = (a, b, k) => a + (b - a) * k, clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const order = () => G.s.cafe || null, stepsOf = id => { const f = FOOD[id]; return f.kind === 'drink' ? f.sips : f.bites; };
const has = id => !!FOOD[id] && !MISSING.has(id);
/** Modeli henüz olmayan ürünler menüde görünmez (yer tutucu gösterilmez). */
export const MISSING = new Set();
export const inCafe = () => E.world?.id === SCENE;
let X = null;                                               // açık oturum (kafenin içindeyken)

// ---------------------------------------------------------------- sesler: değirmen, pompa, buhar, dökülme, porselen
function noiseBurst(sec, { type = 'bandpass', f = 1200, q = 0.8, vol = 0.12, attack = 0.08, release = 0.25, wobble = 0, tone = 0 } = {}) {
  const c = audio.ctx; if (!audio.enabled || !audio.on.effects || !c || c.state !== 'running') return; const t = c.currentTime + 0.01, n = Math.floor(c.sampleRate * Math.min(sec, 2)), b = c.createBuffer(1, n, c.sampleRate), d = b.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
  const s = c.createBufferSource(), fl = c.createBiquadFilter(), g = c.createGain(); s.buffer = b; s.loop = true; fl.type = type; fl.frequency.value = f; fl.Q.value = q; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(vol, t + attack); g.gain.setValueAtTime(vol, t + Math.max(attack, sec - release)); g.gain.linearRampToValueAtTime(0, t + sec); s.connect(fl); fl.connect(g); g.connect(audio.bus.effects); s.start(t); s.stop(t + sec + 0.05);
  if (wobble) { const o = c.createOscillator(), a = c.createGain(); o.frequency.value = wobble; a.gain.value = vol * 0.4; o.connect(a); a.connect(g.gain); o.start(t); o.stop(t + sec); }
  if (tone) { const o = c.createOscillator(), a = c.createGain(); o.type = 'sawtooth'; o.frequency.value = tone; a.gain.setValueAtTime(0, t); a.gain.linearRampToValueAtTime(vol * 0.22, t + 0.2); a.gain.setValueAtTime(vol * 0.22, t + sec - 0.2); a.gain.linearRampToValueAtTime(0, t + sec); o.connect(a); a.connect(audio.bus.effects); o.start(t); o.stop(t + sec); }
}
function clink(f = 2300, vol = 0.07) { const c = audio.ctx; if (!audio.enabled || !audio.on.effects || !c || c.state !== 'running') return; const t = c.currentTime + 0.005; for (const [k, a, d] of [[1, 1, 0.16], [2.71, 0.5, 0.09], [4.3, 0.25, 0.05]]) { const o = c.createOscillator(), g = c.createGain(); o.frequency.value = f * k * (0.98 + Math.random() * 0.04); g.gain.setValueAtTime(vol * a, t); g.gain.exponentialRampToValueAtTime(0.0004, t + d); o.connect(g); g.connect(audio.bus.effects); o.start(t); o.stop(t + d + 0.02); } }
const SND = { grind: s => noiseBurst(s, { f: 900, q: 0.6, vol: 0.13, wobble: 27, tone: 118 }), pump: s => noiseBurst(s, { f: 320, q: 1.2, vol: 0.10, wobble: 48, tone: 52 }), steam: s => noiseBurst(s, { type: 'highpass', f: 2600, q: 0.5, vol: 0.075, attack: 0.15 }), pour: s => noiseBurst(s, { f: 1500, q: 2.2, vol: 0.035, wobble: 9 }), crunch: () => { noiseBurst(0.10, { f: 2600, q: 0.7, vol: 0.16, attack: 0.005, release: 0.08 }); setTimeout(() => noiseBurst(0.12, { f: 1800, q: 0.7, vol: 0.10, attack: 0.005, release: 0.1 }), 130); }, clink };

// ---------------------------------------------------------------- altyazı ve alt çubuk (DOM)
const root = () => document.getElementById('hud') || document.body;
function caption(who, fr, tr, ms = 3600) {
  if (!X) return; let el = X.cap; if (!el) { el = X.cap = document.createElement('div'); el.className = 'cafe-cap'; el.setAttribute('aria-live', 'polite'); root().appendChild(el); }
  el.innerHTML = `<small>${esc(who)}</small><q lang="fr">${esc(fr)}</q><span>${esc(tr)}</span>`; el.hidden = false; clearTimeout(X.capT); X.capT = setTimeout(() => { if (el) el.hidden = true; }, ms);
}
const say = (fr, tr) => { const b = X?.w.barista; try { b?.say?.(fr); } catch (e) { /* insan yoksa sessiz */ } caption('Élise', fr, tr); };

// ---------------------------------------------------------------- eşyayı izleyen eller
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
/** Eşya sahnede kendi yolunda gider; bilek ve parmaklar tutma noktasını izler (js/gfx/human, grab). */
class Hands {
  constructor(h) { this.h = h; this.on = {}; }
  take(side, node, hold, o = {}) { this.on[side] = true; this.h.grab(side, node, hold, { time: 0.45, ...o }); }
  drop(side, time = 0.5) { if (!this.on[side]) return; this.on[side] = false; this.h.grab(side, null, null, { time }); }
}

// ---------------------------------------------------------------- oturum
class Session {
  constructor(w) {
    this.w = w; this.jobs = new Set(); this.items = []; this.tray = null; this.busy = false; this.dead = false; this.hands = null; this.body = null; this.crumbs = null; this.pitch = null;
    w.camera = E.camera; w.tick.unshift(dt => this.tick(dt)); w.cleanup.push(() => this.dispose());
  }
  // ---- zaman çizelgesi
  tween(sec, fn, ease = smooth) { return new Promise(ok => { this.jobs.add({ t: 0, sec: Math.max(0.01, sec), fn, ease, ok, pace: this.preparing ? PACE : 1 }); }); }
  wait(sec) { return this.tween(sec, () => {}); }
  tick(dt) {
    if (this.dead) return; for (const j of [...this.jobs]) { j.t += dt * (this.speed || 1) * j.pace; const k = Math.min(1, j.t / j.sec); j.fn(j.ease(k), k); if (k >= 1) { this.jobs.delete(j); j.ok(); } }
    for (const f of this.items) f.update?.(dt, E.time); this.followTray(dt); this.followBody(dt); this.crumbTick(dt); this.watchSeat();
  }
  dispose() { this.dead = true; this.jobs.clear(); clearTimeout(this.capT); this.cap?.remove(); this.bar?.remove(); root().classList.remove('cafe-sit'); for (const f of [...this.items, ...(this.leaving || [])]) f.dispose(); this.tray?.removeFromParent(); this.body?.dispose(); this.hideStream(); removeEventListener('pointerdown', this.onDown); removeEventListener('pointerup', this.onUp); if (X === this) X = null; }

  // ---- tepsi
  async buildTray() {
    const o = order(); this.clearTray(); const t = this.tray = new THREE.Group(); t.name = 'tepsi'; const [disc, nap] = await Promise.all([makeProp('tepsi'), makeProp('pecete')]); if (this.dead) return; t.add(disc); disc.name = 'tepsi-gövde';
    nap.position.set(-0.02, 0.0045, 0.118); nap.rotation.y = 0.3; t.add(nap); this.napkin = nap; const slots = layout(o.items.map(i => i.id));
    for (const [i, it] of o.items.entries()) { const f = makeFood(it.id); await f.ready; if (this.dead) return; f.item = it; f.slot = slots[i]; f.obj.position.set(slots[i][0], 0.004, slots[i][1]); f.obj.rotation.y = slots[i][2]; f.setBite(it.n); t.add(f.obj); this.items.push(f); }
    this.w.light.dress(t); this.w.group.add(t); return t;
  }
  clearTray() { for (const f of this.items) f.dispose(); this.items = []; this.tray?.removeFromParent(); this.tray = null; }
  /** prep: hazırlanırken baristanın önünde durur (tezgâhın arka kenarı); hazır olunca müşterinin önüne itilir (serve). */
  placeOnCounter(prep = false) { const T = this.w.trayAt; this.tray.position.set(T.x, T.y, prep ? T.z - 0.26 : T.z); this.tray.rotation.set(0, 0.1, 0); }
  tableOf(seat) { return this.w.tables[seat.table]; }
  /** Tepsinin masadaki yeri: oturanın önü. rot: oturanın baktığı yön. */
  spotOn(seat) { const t = this.tableOf(seat), dx = t.x - seat.x, dz = t.z - seat.z, d = Math.hypot(dx, dz) || 1, k = 0.075; return { x: t.x - dx / d * k, y: t.y + 0.0005, z: t.z - dz / d * k, rot: seat.rot + Math.PI }; }
  followTray(dt) {
    const o = order(); if (!this.tray || o?.stage !== 'carry' || this.moving) return; const p = E.player, y = p.yaw, s = Math.sin(y), c = Math.cos(y), bob = p.moving ? Math.sin(E.time * 9) * 0.006 : 0, k = 1 - Math.exp(-dt * 14);
    this.tyaw = this.tyaw === undefined ? y : this.tyaw + Math.atan2(Math.sin(y - this.tyaw), Math.cos(y - this.tyaw)) * k; const sy = Math.sin(this.tyaw), cy = Math.cos(this.tyaw); void s; void c;
    this.tray.position.set(p.x + sy * CARRY.d, (p.y || 0) + p.eye - CARRY.h + bob, p.z + cy * CARRY.d); this.tray.rotation.set(p.moving ? 0.02 * Math.sin(E.time * 4.5) : 0, this.tyaw + Math.PI, 0);
  }

  // ---- oyuncunun gövdesi ve elleri (birinci şahıs)
  async ensureBody() {
    if (this.body || this.noBody) return this.body;
    try {
      const { createHuman } = await import('../gfx/human/index.js'); if (this.dead) return null; const female = !!E.people?.PLAYER_LOOKS?.[G.s.body || 0]?.look?.female, h = createHuman(female ? 'oyuncu_k' : 'oyuncu', { firstPerson: true, fidget: false });
      await h.ready; if (this.dead) { h.dispose(); return null; } this.w.group.add(h.obj); this.w.light.dress(h.obj); this.body = h; this.hands = new Hands(h); this.w.dynamic.push(h.obj); h.opts.manualVisible = true;
    } catch (e) { console.warn('kafe: birinci şahıs gövdesi yok, eller gizli', e); this.noBody = true; }
    return this.body;
  }
  followBody(dt) {
    const h = this.body; if (!h) return; const p = E.player, seat = p.seat, o = h.obj, on = this.showBody && !E.rig; o.visible = on; if (!on) return;
    const yaw = seat ? seat.rot : p.yaw; if (!!seat !== !!this.bodySeat) { this.bodySeat = seat || null; if (seat) h.sit({ x: seat.x, y: 0.46, z: seat.z, rot: seat.rot }, { table: true, instant: true }); else { h.setPose('stand', { fade: 0 }); h.motion = null; } }
    o.rotation.y = yaw; if (this.tray && order()?.stage === 'carry' && !this.hands.on.right) this.holdTray(); h.update(dt, E.camera);
    // göz noktası kameraya otursun (gövde kaysın, kamera değil)
    h.eyeWorld(_p); const cam = E.camera.position, k = this.eyeSet ? 1 - Math.exp(-dt * 10) : 1; this.eyeSet = true; o.position.x += (cam.x - Math.sin(yaw) * 0.02 - _p.x) * k; o.position.z += (cam.z - Math.cos(yaw) * 0.02 - _p.z) * k; o.position.y += (cam.y - _p.y) * k * (seat ? 1 : 0.6);
  }
  /** Tepsinin iki yanındaki tutma yerleri. */
  holdTray() {
    if (!this.hands || !this.tray) return; if (!this.grips) { this.grips = {}; for (const [side, sx] of [['right', 1], ['left', -1]]) { const g = new THREE.Object3D(); g.position.set(sx * 0.170, 0.006, 0.012); g.rotation.set(0, Math.PI / 2 + sx * 0.25, 0); this.grips[side] = g; } }
    for (const side of ['right', 'left']) { this.tray.add(this.grips[side]); this.hands.take(side, this.grips[side], { grip: 'pinch', x: 0, y: 0, z: 0 }, { time: 0.4 }); }
  }
  dropHands() { this.hands?.drop('right'); this.hands?.drop('left'); }

  // ---- hazırlık: her adım görünür. Barista kahve kolunu söküp değirmende doldurur, takar; fincanı makinenin üstünden alır; hamur işini
  // vitrinden maşayla tabağa koyar. Eşya önde gider, el onu izler (grab). İnsan modeli yoksa eşyalar kendi başına ilerler.
  get bh() { const h = this.w.barista?.human; return h?.loaded ? h : null; }
  bGrab(side, node, hold, o = {}) {
    const h = this.bh; if (!h) return; const time = o.time || 0.4, from = h.reachTo?.[side]?.w > 0.15 ? h.bone(side === 'right' ? 'R Hand' : 'L Hand') : null; if (!from) { h.grab(side, node, hold, { ...o, time }); return; }
    // el hâlâ bir önceki eşyadaysa sıçramaz: bilek aradaki yolu time saniyede, gövdeye doğru hafif yayla alır
    h.obj.updateMatrixWorld(true); const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion(), p0 = from.getWorldPosition(V()), q0 = from.getWorldQuaternion(Q()), body = h.obj.position, back = V().set(body.x - p0.x, 0, body.z - p0.z).normalize(); h.grab(side, node, hold, { ...o, time: 0.12 });
    const s = h.reachTo[side], via = new THREE.Object3D(), inv = s.mq.clone().invert(), p = V(), q = Q(), m = Q(), off = V(); this.w.group.add(via); s.node = via;
    const put = k => { node.updateWorldMatrix(true, false); node.matrixWorld.decompose(p, q, off); q.multiply(s.mq); p.sub(off.copy(s.mp).multiplyScalar(h.scale || 1).applyQuaternion(q)); p.lerpVectors(p0, p, k).addScaledVector(back, 0.05 * Math.sin(Math.PI * k)); m.copy(q0).slerp(q, k); via.quaternion.copy(m).multiply(inv); via.position.copy(p).add(off.copy(s.mp).multiplyScalar(h.scale || 1).applyQuaternion(m)); };
    put(0); this.tween(time, k => { if (s.node !== via) { via.removeFromParent(); return; } put(k); if (k >= 1) { s.node = node; via.removeFromParent(); } });
  }
  /** Baristanın iki eli tepside. yaw: baktığı yön; push: yanlardan değil, kendine yakın kenardan (iterken). */
  bTray(T, yaw, { push = false, time = 0.45 } = {}) { const d = yaw - T.rotation.y, Y = new THREE.Vector3(0, 1, 0); for (const [side, sx] of [['right', -1], ['left', 1]]) { const o = new THREE.Object3D(); o.position.set(sx * (push ? 0.095 : 0.170), 0.006, push ? -0.150 : -0.012).applyAxisAngle(Y, d); o.rotation.y = -Math.PI / 2 - sx * (push ? 0.12 : 0.25) + d; T.add(o); this.bGrab(side, o, { grip: 'pinch', x: 0, y: 0, z: 0 }, { time }); } }
  lean(a) { if (this.w.barista) this.w.barista.lean = a; }
  /** Bırakma: el eşyanın yerinde asılı kalmaz, o anki yeri gövdeye bağlanır ve klibin duruşuna döner (barista yürümeye başlamış olabilir). */
  bDrop(side, time = 0.45) {
    const h = this.bh, s = h?.reachTo?.[side]; if (side === 'left') this.rimOn = null; if (!h) return;
    if (s?.on && s.node) { const v = (this.loose = this.loose || {})[side] || (this.loose[side] = new THREE.Object3D()); s.node.updateWorldMatrix(true, false); h.obj.updateWorldMatrix(true, false); _m.copy(h.obj.matrixWorld).invert().multiply(s.node.matrixWorld).decompose(v.position, v.quaternion, _s); if (v.parent !== h.obj) h.obj.add(v); s.node = v; }
    h.grab(side, null, null, { time });
  }
  /** Sol eldeki tabak ya da bardak: parmaklar kenarı hep baristanın solundan tutar; yuvarlak olduğu için elinde dönebilir (kulp müşteriye gelsin). r 0: gövdesinden kavrar. */
  rim(obj, r, y, { time = 0.4, hold = { grip: 'pinch', x: 0, y: 0, z: 0 } } = {}) { const b = this.w.barista; if (!this.bh) return; const n = this.rimNode || (this.rimNode = new THREE.Object3D()); this.w.group.add(n); this.rimOn = { obj, r, y, n }; b.grip = () => this.rimTick(); this.rimTick(); this.bGrab('left', n, hold, { time }); }
  rimTick() {
    const H = this.rimOn, h = this.bh; if (!H || !h) return; const a = h.obj.rotation.y, s = Math.sin(a), c = Math.cos(a); H.obj.updateWorldMatrix(true, false); _p.setFromMatrixPosition(H.obj.matrixWorld);          // sol: (c, -s), ön: (s, c)
    H.n.position.set(_p.x + H.r * (c * 0.93 - s * 0.36), _p.y + H.y, _p.z + H.r * (-s * 0.93 - c * 0.36)); const dx = -c * 0.88 + s * 0.48, dz = s * 0.88 + c * 0.48; H.n.rotation.y = H.r ? Math.atan2(-dz, dx) : a + Math.PI;
  }
  async prepare() {
    if (this.preparing) return; this.preparing = true; const w = this.w, b = w.barista, o = order(); if (!o) { this.preparing = false; return; } if (b) { b.busy = true; b.human?.stop?.('act'); b.path && (b.path.length = 0); }
    try {
      await this.buildTray(); if (this.dead) return; const tray = this.tray; this.placeOnCounter(true); for (const f of this.items) f.obj.visible = false;
      const go = async (n, sec) => { if (this.bh) await Promise.race([b.go(n), this.wait(4)]); else await this.wait(sec || 0.6); };
      const list = [...this.items].sort((x, y) => (x.kind === 'drink' ? 0 : 1) - (y.kind === 'drink' ? 0 : 1));
      for (const f of list) { if (this.dead) return; const prep = productOf(f.id)?.prep; if (prep === 'espresso' || prep === 'creme') await this.brew(f, prep, go); else if (prep === 'case') await this.fetch(f, go); else await this.pourCold(f, go); await this.setDown(f, tray); }
      if (this.dead) return; await this.serve(go); if (this.dead) return; o.stage = 'ready'; save(true); sfx('ding'); say('Voilà ! Bon appétit.', 'Buyurun, afiyet olsun.'); toast('Siparişin hazır: tepsin tezgâhta.', { icon: IC.coffee, kind: 'good' }); this.hooks(); rescan();
    } finally { this.preparing = false; this.hideStream(); if (b) { b.busy = false; b.lean = 0; b.grip = null; b.follow = null; b.eye = null; act0(b); } if (!this.dead) { this.bDrop('right'); this.bDrop('left'); } }
  }
  /** Hazır tepsiyi iki eliyle müşterinin önüne iter. */
  async serve(go) {
    const T = this.tray, z0 = T.position.z, z1 = this.w.trayAt.z; await go('tepsi', 0.1); this.bh?.setLook(T); this.lean(0.62); this.bTray(T, 0, { push: true, time: 0.4 }); await this.wait(0.55); await this.tween(0.65, k => { T.position.z = lerp(z0, z1, k); }); clink(1200, 0.03); this.lean(0); this.bDrop('right'); this.bDrop('left'); this.bh?.setLook(null);
  }
  /** Eşyayı bir yerden bir yere, hafif yayla taşır. to: { x, y, z, rot? } ebeveynin uzayında. */
  arc(obj, to, sec, h = 0.08) { const a = obj.position.clone(), r0 = obj.rotation.y; return this.tween(sec, k => { obj.position.set(lerp(a.x, to.x, k), lerp(a.y, to.y, k) + Math.sin(k * Math.PI) * h, lerp(a.z, to.z, k)); if (to.rot !== undefined) obj.rotation.y = r0 + turn(to.rot - r0) * k; }); }
  /** Öne doğru yay: makinenin önündeki engelin çevresinden dolaşır (b: ara nokta). */
  bend(obj, b, c, sec) { const a = obj.position.clone(); return this.tween(sec, k => { const u = 1 - k; obj.position.set(u * u * a.x + 2 * u * k * b.x + k * k * c.x, u * u * a.y + 2 * u * k * b.y + k * k * c.y, u * u * a.z + 2 * u * k * b.z + k * k * c.z); }); }
  /** Barista yürürken eşya gövdesinin önünde durur. off: gövdeye göre yer (x sola, y yukarı, z öne) ve dönüş (world: dünyaya göre dönüş). */
  async carry(obj, go, where, off = {}) {
    const h = this.bh; if (!h) { await go(where); return; } const c = { x: 0.03, y: 1.09, z: 0.34, rot: 0, world: null, ...off }, p0 = obj.position.clone(), r0 = obj.rotation.y, b = this.w.barista; let t = 0;
    b.follow = dt => { t = Math.min(1, t + dt / 0.4); const k = smooth(t), a = h.obj.rotation.y, s = Math.sin(a), q = Math.cos(a), o = h.obj.position; obj.position.set(lerp(p0.x, o.x + q * c.x + s * c.z, k), lerp(p0.y, c.y, k), lerp(p0.z, o.z - s * c.x + q * c.z, k)); obj.rotation.y = r0 + turn((c.world ?? a + c.rot) - r0) * k; };
    await go(where); if (t < 1) await this.wait((1 - t) * 0.4 + 0.02); b.follow = null;
  }
  /** Kahve kolunun, sürahinin, maşanın tutma yerleri: her biri aletin çocuğu olan boş düğüm. */
  grip(tool, x, y, z, ry = 0) { let g = tool.userData.tut; if (!g) { g = tool.userData.tut = new THREE.Object3D(); g.position.set(x, y, z); g.rotation.y = ry; tool.add(g); } return g; }
  async brew(f, prep, go) {
    const w = this.w, T = w.tools, h = this.bh, [mx, my, mz] = w.plan.parts['espresso-makinesi'], [gx, gy, gz] = w.plan.parts['kahve-degirmeni'], at = new THREE.Vector3(mx - 0.148, my + 0.1135, mz + 0.079), creme = prep === 'creme', NIP = { grip: 'pinch', x: 0, y: 0, z: 0 };
    say(creme ? 'Un café crème, tout de suite.' : 'Un espresso, tout de suite.', creme ? 'Bir sütlü kahve, hemen.' : 'Bir espresso, hemen.');
    if (T && h) {
      const K = T.kol, H = K.userData.home, tut = this.grip(K, 0, -0.019, 0.150, Math.PI / 2); await go('makine', 0.4); h.setLook(K);
      this.bGrab('right', tut, NIP); await this.wait(0.5); clink(900, 0.05); await this.tween(0.32, k => { K.rotation.y = -0.62 * k; K.position.y = H.y - 0.03 * k; });
      await this.carry(K, go, 'degirmen', { x: -0.06, y: 1.13, z: 0.40, rot: Math.PI }); await this.arc(K, { x: gx, y: gy + 0.197, z: gz + 0.066, rot: 0 }, 0.35, 0.015); SND.grind(1.3 / PACE); const z0 = K.position.z; await this.tween(1.3, k => { K.position.z = z0 + Math.sin(E.time * 70) * 0.0005; void k; }); K.position.z = z0;
      await this.carry(K, go, 'makine', { x: -0.10, y: 1.13, z: 0.40, rot: Math.PI }); await this.arc(K, { x: H.x, y: H.y - 0.03, z: H.z, rot: -0.62 }, 0.36, 0.01); await this.tween(0.34, k => { K.position.y = H.y - 0.03 * (1 - Math.min(1, k * 2)); K.rotation.y = -0.62 * (1 - k); }); clink(1300, 0.06); this.bDrop('right', 0.3);
    } else { await go('degirmen', 0.5); SND.grind(1.6); await this.wait(1.6); await go('makine', 0.4); clink(1500, 0.05); }
    // fincan makinenin üstünden süzgecin altına iner; tabak ve kaşık makinenin önünde bekler
    w.group.attach(f.obj); f.obj.position.set(mx - 0.10, 1.115, mz + 0.345); f.obj.rotation.set(0, -0.45, 0);          // kulp sağda ve baristaya dönük
    f.obj.updateMatrixWorld(true); const L = f.lift, R = f.rest, lh = L.position.clone(), rh = R.position.clone(), loc = (x, y, z) => f.obj.worldToLocal(new THREE.Vector3(x, y, z)), A = loc(at.x, at.y - (f.vessel?.position.y || 0), at.z), deck = my + 0.477;
    R.visible = false; f.setLevel(0.02); f.obj.visible = true; h?.setLook(L); this.lean(0.24); L.position.copy(loc(mx - 0.06, deck, mz + 0.075)); this.bGrab('right', L, f.hold); await this.wait(0.5); await this.bend(L, loc(mx - 0.12, my + 0.40, mz + 0.62), A, 0.7); clink(); this.bDrop('right', 0.5); this.lean(0.1);
    // iki ince akış, düzey yükselir
    const sec = creme ? 2.2 : 2.6, top = creme ? 0.55 : 1; SND.pump((sec + 0.4) / PACE); await this.wait(0.3); SND.pour(sec / PACE); this.showStream([[at.x - 0.024, my + 0.212, at.z], [at.x + 0.024, my + 0.212, at.z]]); await this.tween(sec, k => { f.setLevel(0.02 + (top - 0.02) * k); this.streamTo(at.y + (f.liquid?.y || 0.02) + 0.002); }, k => k); this.hideStream();
    // tabak sol ele, fincan üstüne
    const saucer = loc(mx - 0.29, deck + 0.05, mz + 0.10); R.visible = true; R.position.copy(saucer); this.rim(R, 0.054, 0.008); await this.wait(0.42); await this.bend(R, loc(mx - 0.26, my + 0.42, mz + 0.55), rh, 0.5);
    this.lean(0.2); this.bGrab('right', L, f.hold); await this.wait(0.42); await this.bend(L, loc(at.x + 0.02, at.y + 0.03, at.z + 0.17), new THREE.Vector3(lh.x, lh.y + 0.012, lh.z), 0.42); L.position.copy(lh); clink(1900, 0.06); this.lean(creme ? 0.5 : 0);
    if (creme) await this.addMilk(f, top);
    this.bDrop('right', 0.55); await this.carry(f.obj, go, 'tepsi', { x: 0.04, y: 1.13, z: 0.36, world: this.tray.rotation.y + f.slot[2] });
  }
  /** Süt: sürahi buhar çubuğunda ısınır, sonra köpük fincana dökülür. */
  async addMilk(f, top) {
    const T = this.w.tools, [mx, my, mz] = this.w.plan.parts['espresso-makinesi']; if (!T || !this.bh) { SND.steam(1.4); await this.wait(1.4); SND.pour(1.1); await this.tween(1.1, k => f.setLevel(top + (1 - top) * k), k => k); return; }
    const J = T.surahi, H = J.userData.home, JH = { grip: 'handle', x: 0.062, y: 0.058, z: 0 }; this.bh.setLook(J); this.lean(0.5); this.bGrab('right', J, JH, { time: 0.45 }); await this.wait(0.55); await this.bend(J, new THREE.Vector3(mx - 0.12, my + 0.17, mz + 0.40), new THREE.Vector3(mx - 0.322, my + 0.103, mz + 0.200), 0.7); J.rotation.y = 0; SND.steam(1.5 / PACE); await this.wait(1.5);
    // dökme: ağız fincanın üstünde, sürahi eğilir
    const c = f.lift.getWorldPosition(new THREE.Vector3()); c.y += 0.125; const lip = new THREE.Vector3(-0.047, 0.104, 0), at = J.position.clone(), q = new THREE.Vector3(), Z = new THREE.Vector3(0, 0, 1), place = (k, a) => { J.rotation.z = a; q.copy(lip).applyAxisAngle(Z, a); J.position.set(lerp(at.x, c.x - q.x, k), lerp(at.y, c.y - q.y, k) + Math.sin(k * Math.PI) * 0.04, lerp(at.z, c.z, k)); };
    await this.tween(0.6, k => place(k, 0.5 * k)); SND.pour(1.3 / PACE); this.showStream([[c.x - 0.004, c.y - 0.002, c.z]], { color: 0xf1e6d2, r: 0.0028 }); await this.tween(1.3, k => { place(1, 0.5 + 0.42 * k); f.setLevel(top + (1 - top) * k); this.streamTo(c.y - 0.125 + (f.vessel?.position.y || 0) + (f.liquid?.y || 0.03)); }, k => k); this.hideStream();
    const p1 = J.position.clone(); await this.tween(0.55, k => { J.rotation.z = 0.92 * (1 - k); J.position.set(lerp(p1.x, H.x, k), lerp(p1.y, H.y, k) + Math.sin(k * Math.PI) * 0.03, lerp(p1.z, H.z, k)); }); J.rotation.set(0, H.rot, 0); clink(1400, 0.05); this.lean(0);
  }
  /** Vitrinden: tabak sol elde, maşa sağ elde. */
  async fetch(f, go) {
    const w = this.w, T = w.tools; await go('vitrin', 0.6); const h = this.bh, bx = h ? h.obj.position.x : 0.3, bz = h ? h.obj.position.z : -5.98; w.group.attach(f.obj); f.obj.rotation.set(0, this.tray.rotation.y + f.slot[2], 0); f.obj.position.set(bx + 0.07, 0.88, bz + 0.27);
    const L = f.lift, items = f.pieces ? [1, 2, 0].map(i => f.pieces[i]) : [L], goods = f.pieces ? ['makaron1', 'makaron2', 'makaron0'] : [f.id]; for (const g of items) g.visible = false; f.obj.visible = true; if (f.under) f.under.visible = false;
    this.lean(f.pieces ? 0.7 : 0.46); this.rim(f.obj, 0.092, 0.014, { time: 0.45 }); const M = T?.masa, H = M?.userData.home; if (M && h) { h.setLook(M); this.bGrab('right', M, { grip: 'pinch', x: -0.140, y: 0, z: 0 }, { time: 0.4 }); } await this.arc(f.obj, { x: bx + 0.07, y: 1.10, z: bz + 0.27 }, 0.5, 0); clink(1700, 0.05);
    const across = f.id === 'ekler', wide = { kruvasan: 0.060, ekler: 0.050, tart: 0.098, makaron: 0.045 }[f.id] || 0.05, high = { kruvasan: 0.026, ekler: 0.026, tart: 0.016, makaron: 0.011 }[f.id] || 0.02, el = 0.98, X_ = new THREE.Vector3(0, -Math.sin(el), Math.cos(el)), Y_ = across ? new THREE.Vector3(0, Math.cos(el), Math.sin(el)) : new THREE.Vector3(1, 0, 0), Z_ = X_.clone().cross(Y_), qW = new THREE.Quaternion().setFromRotationMatrix(_m.makeBasis(X_, Y_, Z_)), open = wide / 0.05 * 1.25, shut = wide / 0.05;
    for (const [n, g] of items.entries()) {
      const t = w.display?.take(goods[n]), par = g.parent, home = g.position.clone(), hq = g.quaternion.clone(); f.obj.updateMatrixWorld(true); w.group.attach(g); const end = g.position.clone(), qe = g.quaternion.clone(); if (!t) { par.attach(g); g.position.copy(home); g.quaternion.copy(hq); g.visible = true; continue; }
      g.visible = true; const base = f.pieces ? 0 : 0.0046, s0 = new THREE.Vector3(t.x, t.y - base, t.z), qs = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), t.rot); g.position.copy(s0); g.quaternion.copy(qs);
      const tip = v => M && M.position.set(v.x, v.y + base + high, v.z);
      if (M) { const a = M.position.clone(), q0 = M.quaternion.clone(), z0 = M.scale.z; await this.tween(n ? 0.4 : 0.55, k => { M.position.set(lerp(a.x, s0.x, k), lerp(a.y, s0.y + base + high, k) + Math.sin(k * Math.PI) * 0.10, lerp(a.z, s0.z, k)); M.quaternion.copy(q0).slerp(qW, Math.min(1, k * 1.6)); M.scale.z = lerp(z0, open, k); }); await this.tween(0.14, k => { M.scale.z = lerp(open, shut, k); }); }
      const mid = Math.max(s0.y, end.y) + 0.07; await this.tween(n ? 0.6 : 0.8, k => { const u = 1 - k; g.position.set(lerp(s0.x, end.x, k), u * u * s0.y + 2 * u * k * mid + k * k * end.y, lerp(s0.z, end.z, k)); g.quaternion.copy(qs).slerp(qe, k); tip(g.position); });
      par.attach(g); g.position.copy(home); g.quaternion.copy(hq); if (M) await this.tween(0.12, k => { M.scale.z = lerp(shut, open, k); });
    }
    if (f.under) f.under.visible = true; f.setBite(0);
    if (M) { const a = M.position.clone(), q0 = M.quaternion.clone(); await this.tween(0.42, k => { M.position.set(lerp(a.x, H.x, k), lerp(a.y, H.y, k) + Math.sin(k * Math.PI) * 0.12, lerp(a.z, H.z, k)); M.quaternion.copy(q0).slerp(H.q, k); M.scale.z = lerp(open, 1, k); }); this.bDrop('right', 0.55); } this.lean(0);
    await this.carry(f.obj, go, 'tepsi', { x: 0.03, y: 1.12, z: 0.36, world: this.tray.rotation.y + f.slot[2] });
  }
  /** Soğuk içecek: bardak ve sürahi tezgâhın altından çıkar. */
  async pourCold(f, go) {
    const w = this.w, T = w.tools; await go('bekle', 0.5); const h = this.bh, bx = h ? h.obj.position.x : 2.3, bz = h ? h.obj.position.z : -6.02, J = T?.soguk; w.group.attach(f.obj); f.obj.position.set(bx + 0.10, 0.84, bz + 0.40); f.obj.rotation.set(0, this.tray.rotation.y + f.slot[2], 0); f.setLevel(0.02); f.obj.visible = true;
    this.lean(0.34); this.rim(f.obj, 0, 0, { time: 0.45, hold: { grip: 'wrap', x: 0, y: 0.05, z: 0 } }); const c = new THREE.Vector3(bx + 0.10, 1.115 + (f.vessel?.userData.rim || 0.11) + 0.03, bz + 0.40), lip = new THREE.Vector3(-0.047, 0.104, 0), Z = new THREE.Vector3(0, 0, 1), q = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    // barista tezgâha dönük: sürahi yarım dönmüş durur (kulp sağ elde), kendi ekseninde eğilir
    const place = (a, dy = 0, dx = 0) => { if (!J) return; J.rotation.set(0, Math.PI, a); q.copy(lip).applyAxisAngle(Z, a).applyAxisAngle(Y, Math.PI); J.position.set(c.x - q.x + dx, c.y - q.y + dy, c.z - q.z); };
    if (J && h) { J.visible = true; place(0, -0.20, -0.07); this.bGrab('right', J, { grip: 'handle', x: 0.062, y: 0.058, z: 0 }, { time: 0.4 }); h.setLook(f.obj); } await this.wait(0.2); this.lean(0.08); await this.tween(0.6, k => { f.obj.position.y = lerp(0.84, 1.115, k); place(0.35 * k, -0.20 * (1 - k), -0.07 * (1 - k)); }); clink(2600, 0.05);
    const juice = f.id === 'portakal'; SND.pour(2.0 / PACE); this.showStream([[c.x, c.y - 0.002, c.z]], juice ? { color: 0xf59a1c, r: 0.0036 } : { color: 0xdfeeee, r: 0.0032, clear: true }); await this.tween(2.0, k => { place(0.5 + 0.5 * k); f.setLevel(0.02 + 0.98 * k); this.streamTo(1.115 + (f.liquid?.y || 0.01)); }, k => k); this.hideStream();
    if (J) { this.lean(0.34); await this.wait(0.1); await this.tween(0.5, k => place(1 - k, -0.20 * k, -0.07 * k)); J.visible = false; this.bDrop('right', 0.55); this.lean(0); } await this.carry(f.obj, go, 'tepsi', { x: 0.06, y: 1.10, z: 0.38, world: this.tray.rotation.y + f.slot[2] });
  }
  async setDown(f, tray) { tray.updateMatrixWorld(true); const v = tray.localToWorld(new THREE.Vector3(f.slot[0], 0.004, f.slot[1])); this.bh?.setLook(f.obj); this.lean(0.52); await this.arc(f.obj, { x: v.x, y: v.y, z: v.z, rot: tray.rotation.y + f.slot[2] }, 0.5, 0.05); tray.attach(f.obj); f.obj.position.set(f.slot[0], 0.004, f.slot[1]); f.obj.rotation.set(0, f.slot[2], 0); f.setBite(0); clink(2100, 0.05); this.bDrop('left', 0.4); this.bDrop('right', 0.4); this.lean(0); await this.wait(0.12); }
  /** İnce akışlar: her biri [x, üst y, z]; streamTo alt ucu düzeye uzatır. */
  showStream(from, { color = 0x3a1c0c, r = 0.0011, clear = false } = {}) { this.hideStream(); const m = new THREE.MeshStandardMaterial({ color, roughness: 0.15, transparent: clear, opacity: clear ? 0.45 : 1 }), g = new THREE.CylinderGeometry(r, r * 0.8, 1, 7).translate(0, -0.5, 0); this.w.light.patch(m); this.stream = { m, g, a: from.map(([x, y, z]) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.scale.y = 0.002; this.w.group.add(o); return o; }) }; }
  streamTo(y) { for (const o of this.stream?.a || []) { const q = 1 + 0.22 * Math.sin(E.time * 31 + o.position.x * 900); o.scale.set(q, Math.max(0.002, o.position.y - y), q); } }
  hideStream() { if (!this.stream) return; for (const o of this.stream.a) o.removeFromParent(); this.stream.g.dispose(); this.stream.m.dispose(); this.stream = null; }

  // ---- taşıma, masaya koyma
  async pickUp() {
    const o = order(); if (!o || o.stage !== 'ready' || this.moving) return; this.moving = true; await this.ensureBody(); if (this.dead) return; this.showBody = true; o.stage = 'carry'; save(true); clink(1600, 0.05); this.tyaw = undefined; const a = this.tray.position.clone(), r = this.tray.rotation.y, pt = E.player.pitch; if (this.body) this.holdTray();
    await this.tween(0.7, k => { const p = E.player, y = p.yaw; this.tray.position.set(lerp(a.x, p.x + Math.sin(y) * CARRY.d, k), lerp(a.y, p.eye - CARRY.h, k) + Math.sin(k * Math.PI) * 0.05, lerp(a.z, p.z + Math.cos(y) * CARRY.d, k)); p.pitch = lerp(pt, Math.min(pt, -0.2), k); this.tray.rotation.y = r + Math.atan2(Math.sin(y + Math.PI - r), Math.cos(y + Math.PI - r)) * k; });
    this.moving = false; toast('Bir masaya otur: tepsi önüne konur.', { icon: IC.chair }); rescan(); this.hooks();
  }
  async putDown(seat) {
    const o = order(); if (!o || this.moving) return; this.moving = true; const a = this.tray.position.clone(), r = this.tray.rotation.y, t = this.spotOn(seat); await this.tween(0.85, k => { this.tray.position.set(lerp(a.x, t.x, k), lerp(a.y, t.y, k) + Math.sin(k * Math.PI) * 0.06, lerp(a.z, t.z, k)); this.tray.rotation.set(0, r + Math.atan2(Math.sin(t.rot - r), Math.cos(t.rot - r)) * k, 0); });
    clink(1500, 0.06); this.dropHands(); o.stage = 'table'; o.seat = seat.id; this.moving = false; save(true); this.hooks(); this.drawBar(); this.lookAtTray(); toast('Fincana ya da kruvasana dokun.', { icon: IC.coffee });
  }
  /** Bakış yavaşça masadaki tepsiye iner; oyuncu bu sırada kendisi bakınırsa bırakılır. */
  lookAtTray() { const p = E.player, seat = p.seat, a = p.pitch, y0 = p.yaw, dy = Math.atan2(Math.sin(seat.rot - y0), Math.cos(seat.rot - y0)); let last = a, free = false; return this.tween(0.9, k => { if (free || p.seat !== seat || Math.abs(p.pitch - last) > 0.012) { free = true; return; } last = p.pitch = lerp(a, LOOK.tray, k); if (Math.abs(dy) < 1.2) p.yaw = y0 + dy * k; }); }
  watchSeat() {
    const p = E.player, o = order(), seat = p.seat; if (seat === this.seatWas) return; this.seatWas = seat;
    if (seat && o?.stage === 'carry') this.putDown(seat); if (seat && o?.stage === 'table' && this.tableOf(seat)?.id === this.w.allSeats.find(s => s.id === o.seat)?.table) { this.lookAtTray(); this.ensureBody().then(() => { this.showBody = true; }); }
    this.drawBar();
  }
  /** Oyuncu, tepsisinin durduğu masada mı oturuyor? */
  get atTray() { const o = order(), s = E.player.seat; return !!(o?.stage === 'table' && s && s.table === this.w.allSeats.find(q => q.id === o.seat)?.table); }

  // ---- yudum ve ısırık
  async consume(i) {
    const f = this.items[i], o = order(); if (!f || !o || this.busy || !this.atTray || f.item.n >= f.bites) return; this.busy = true; this.drawBar();
    try {
      const drink = f.kind === 'drink', body = await this.ensureBody(); if (this.dead) return; this.showBody = true; const L = f.lift, home = L.position.clone(), homeQ = L.quaternion.clone(), parent = L.parent, seat = E.player.seat, r = seat.rot, hold = f.hold;
      if (body) { this.hands.take('right', L, hold, { time: 0.55, swivel: 0 }); await this.wait(0.62); }
      const w = this.w.group; w.attach(L); const a = L.position.clone(), qa = L.quaternion.clone(), cam = E.camera.position, fw = [Math.sin(r), Math.cos(r)], rt = [-Math.cos(r), Math.sin(r)];
      // ağız: gözün 10 cm altı, 15 cm önü; eşyanın ağza gelen noktası oraya oturur
      const far = drink ? r : r - 0.95, mouth = new THREE.Vector3(cam.x + fw[0] * 0.155 + rt[0] * 0.012, cam.y - 0.098, cam.z + fw[1] * 0.155 + rt[1] * 0.012), yawIn = drink ? r + Math.PI : far + Math.PI / 2, qb = new THREE.Quaternion().setFromAxisAngle(_s.set(0, 1, 0), yawIn), rimR = f.vessel?.userData.rim_r || 0.034, step = f.item.n, last = step + 1 >= f.bites, tilt = drink ? lerp(0.42, 1.12, (step + 1) / f.bites) : 0.10, lean = drink ? 0 : -0.55, pitch0 = E.player.pitch;
      const tip = drink ? new THREE.Vector3(0, f.mouthY, rimR) : new THREE.Vector3(biteX(f), 0.024, 0), ax = new THREE.Vector3(Math.sin(far), 0, Math.cos(far)).cross(new THREE.Vector3(0, 1, 0)).normalize(), qt = new THREE.Quaternion(), qn = new THREE.Quaternion(), off = new THREE.Vector3();
      const pose = (k, tl) => { qn.copy(qa).slerp(qb, k); qt.setFromAxisAngle(ax, tl + lean * k); L.quaternion.copy(qt).multiply(qn); off.copy(tip).applyQuaternion(L.quaternion); L.position.set(lerp(a.x, mouth.x - off.x, k), lerp(a.y, mouth.y - off.y, k) + Math.sin(k * Math.PI) * 0.035, lerp(a.z, mouth.z - off.z, k)); f.raise(k * 3); E.player.pitch = lerp(pitch0, drink ? LOOK.drink : LOOK.eat, k); if (drink) f.setTilt(tl, 0, 1); };
      if (drink) clink(2500, 0.03); await this.tween(0.85, k => pose(k, 0));
      const use = part(f), lv0 = f.level, lv1 = 1 - (step + 1) / f.bites;
      if (drink) { await this.tween(0.45, k => pose(1, tilt * k)); sfx('drink'); await this.tween(0.75, k => { f.setLevel(lerp(lv0, lv1, k)); pose(1, tilt); }); }
      else { await this.tween(0.22, k => pose(1, tilt * k)); if (f.id === 'kruvasan') SND.crunch(); else sfx('eat'); this.dropCrumbs(mouth, f); if (f.pieces) f.pieces[step].visible = false; else f.setBite(step + 1); await this.wait(0.35); }
      f.item.n = step + 1; applyUse(use); passTime(0.8, 'sit'); save(true); changed('needs'); this.drawBar();
      if (!drink && (last || f.pieces)) { f.raise(0); if (body) this.hands.drop('right', 0.5); parent.attach(L); L.position.copy(home); L.quaternion.copy(homeQ); if (f.pieces) f.setBite(step + 1); await this.wait(0.4); }
      else { await this.tween(drink ? 0.4 : 0.15, k => pose(1, tilt * (1 - k))); await this.tween(0.85, k => pose(1 - k, 0)); parent.attach(L); L.position.copy(home); L.quaternion.copy(homeQ); f.raise(0); if (drink) { f.setTilt(0, 0, 1); clink(2200, 0.05); } if (body) this.hands.drop('right', 0.5); await this.wait(0.25); }
      if (this.items.every(q => q.item.n >= q.bites)) await this.finish(); else if (last) toast(`${productOf(f.id).n} bitti.`, { icon: IC.coffee });
    } finally { this.busy = false; this.drawBar(); }
  }
  dropCrumbs(at, f) {
    if (f.id !== 'kruvasan' && f.id !== 'tart') return; if (!this.crumbs) { const g = new THREE.TetrahedronGeometry(0.0016), m = new THREE.MeshStandardMaterial({ color: 0xb87a3a, roughness: 0.9 }); this.w.light.patch(m); const o = new THREE.InstancedMesh(g, m, 26); o.frustumCulled = false; this.w.group.add(o); this.crumbs = { o, p: Array.from({ length: 26 }, () => ({ t: 9 })) }; this.w.cleanup.push(() => { g.dispose(); m.dispose(); }); }
    for (const c of this.crumbs.p) { c.x = at.x + (Math.random() - 0.5) * 0.03; c.y = at.y - 0.01; c.z = at.z + (Math.random() - 0.5) * 0.03; c.vx = (Math.random() - 0.5) * 0.25; c.vz = (Math.random() - 0.5) * 0.25; c.vy = Math.random() * 0.2; c.t = -Math.random() * 0.12; c.s = 0.5 + Math.random(); }
  }
  crumbTick(dt) { const C = this.crumbs; if (!C) return; let live = 0; C.p.forEach((c, i) => { c.t += dt; if (c.t > 0 && c.t < 0.6) { live++; c.vy -= 6 * dt; c.x += c.vx * dt; c.y += c.vy * dt; c.z += c.vz * dt; } _m.makeRotationY(i + c.t * 9).scale(_s.setScalar(c.t > 0 && c.t < 0.6 ? c.s : 0)).setPosition(c.x || 0, c.y || 0, c.z || 0); C.o.setMatrixAt(i, _m); }); C.o.visible = live > 0; C.o.instanceMatrix.needsUpdate = true; }
  async finish() {
    const n = this.napkin; if (n) { const a = n.position.clone(), r = n.rotation.y; await this.tween(0.7, k => { n.position.set(lerp(a.x, 0.02, k), a.y + Math.sin(k * Math.PI) * 0.09, lerp(a.z, 0.02, k)); n.rotation.y = r + k * 1.2; n.scale.set(1 - 0.35 * k, 1 + 6 * k, 1 - 0.35 * k); }); }
    G.s.cafe = null; this.done = true; save(true); toast('Afiyet olsun. Tepsini masada bırakabilirsin.', { icon: IC.food, kind: 'good' }); this.hooks(); this.drawBar();
  }
  /** Oyuncu masadan kalkıp uzaklaşınca Élise gelir, tepsiyi toplar. İnsan modeli yoksa tepsi oyuncu uzaktayken kalkar. */
  collect() {
    if (!this.done || !this.tray || this.collecting || E.player.seat || E.modal) return; const d = Math.hypot(E.player.x - this.tray.position.x, E.player.z - this.tray.position.z), b = this.w.barista; if (d < 1.7) return;
    if (this.bh && !b.busy && !b.held) { this.clearUp(); return; } if (d > 2.6 && !b?.held) { this.done = false; this.clearTray(); this.showBody = false; }
  }
  async clearUp() {
    this.collecting = true; this.done = false; this.showBody = false; const w = this.w, b = w.barista, h = this.bh, T = this.tray, items = this.items; this.items = []; this.tray = null; this.leaving = items; b.busy = true; h.stop('act'); rescan(); say('Merci, bonne journée !', 'Teşekkürler, iyi günler!');
    const way = b.routeTo(T.position.x, T.position.z), e0 = way.at(-1), ex = T.position.x - e0[0], ez = T.position.z - e0[1], ed = Math.hypot(ex, ez) || 1, yaw = Math.atan2(ex, ez), step = Math.max(0, ed - 0.47); if (step > 0.02) way.push([e0[0] + ex / ed * step, e0[1] + ez / ed * step]); await b.tour(way, yaw); h.setLook(T); b.lean = 0.62;          // masaya sokulur, öne eğilir
    const r0 = T.rotation.y; this.bTray(T, yaw, { time: 0.5 });
    await this.wait(0.62); clink(1600, 0.05); b.lean = 0; await this.carry(T, n => b.tour([...way].reverse().slice(1).concat([[w.staff.bekle[0], w.staff.bekle[1]]]), 0).then(() => n), 'bekle', { x: 0, y: 1.02, z: 0.40, rot: r0 - yaw });
    const y0 = T.position.y; b.lean = 0.35; await this.tween(0.6, k => { T.position.y = lerp(y0, 0.62, k); }); b.lean = 0; clink(1500, 0.05); this.bDrop('right'); this.bDrop('left'); for (const f of items) f.dispose(); this.leaving = null; T.removeFromParent(); h.setLook(null); b.busy = false; this.collecting = false; rescan();
  }

  // ---- alt çubuk ve sahnede dokunma
  hooks() { changed('cafe'); indoorQuest(); }
  drawBar() {
    let el = this.bar; const on = this.atTray && !this.dead; if (!el) { if (!on) return; el = this.bar = document.createElement('div'); el.className = 'cafe-bar'; el.addEventListener('click', e => { const b = e.target.closest('[data-i]'); if (b && !b.disabled) this.consume(+b.dataset.i); }); root().appendChild(el); this.bindTap(); }
    el.hidden = !on; root().classList.toggle('cafe-sit', on); if (!on) return;
    el.innerHTML = this.items.map((f, i) => { const p = productOf(f.id), left = f.bites - f.item.n; return `<button data-i="${i}"${left && !this.busy ? '' : ' disabled'} aria-label="${esc(p.n)}: ${left} ${p.verb} kaldı"><img alt="" src="${this.pics?.[f.id] || ''}"><span><b>${left ? (f.kind === 'drink' ? 'Yudum al' : 'Isır') : 'Bitti'}</b><i>${'<u></u>'.repeat(f.item.n)}${'<u class="on"></u>'.repeat(left)}</i></span></button>`; }).join('');
    for (const f of this.items) if (!this.pics?.[f.id]) picture(f.id).then(u => { if (this.dead) return; (this.pics = this.pics || {})[f.id] = u; if (this.bar && !this.bar.hidden) this.bar.querySelectorAll('button').forEach((b, i) => { if (this.items[i]?.id === f.id) b.querySelector('img').src = u; }); });
  }
  bindTap() {
    const ray = new THREE.Raycaster(), v = new THREE.Vector2(); let d = null; this.onDown = e => { d = { x: e.clientX, y: e.clientY, t: performance.now(), ok: e.target.tagName === 'CANVAS' }; };
    this.onUp = e => { if (!d?.ok || E.modal || !this.atTray || performance.now() - d.t > 350 || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 9) return; const c = E.renderer.domElement.getBoundingClientRect(); v.set((e.clientX - c.left) / c.width * 2 - 1, 1 - (e.clientY - c.top) / c.height * 2); ray.setFromCamera(v, E.camera); let best = -1, bd = 0.055; this.items.forEach((f, i) => { if (f.item.n >= f.bites) return; f.obj.getWorldPosition(_p); _p.y += 0.03; const q = ray.ray.distanceToPoint(_p) - f.size * 0.6; if (q < bd) { bd = q; best = i; } }); if (best >= 0) this.consume(best); };
    addEventListener('pointerdown', this.onDown); addEventListener('pointerup', this.onUp);
  }
}
const turn = a => Math.atan2(Math.sin(a), Math.cos(a));
const act0 = b => { try { b.go('bekle'); } catch (e) { /* insan yok */ } };
/** Isırılan ucun lift eksenindeki x'i: aşamanın kutusunun +X ucu. */
const biteX = f => { if (f.pieces) return 0.0205; const b = f._boxes?.[Math.min(f.item.n, (f._boxes?.length || 1) - 1)]; return b ? b.max.x - 0.004 : 0.05; };
/** Bir yudumun ya da ısırığın etkisi: toplamın eşit payı. */
function part(f) { const u = productOf(f.id).use, out = {}; for (const k in u) out[k] = Math.round(u[k] / f.bites * 100) / 100; return out; }
/** Tepside yer: [x, z, dönüş]. Tepsi yuvarlak, yarıçapı 18 cm; oyuncu +Z tarafındadır. */
export function layout(ids) {
  const big = ids.filter(i => FOOD[i].kind === 'pastry'), rest = ids.filter(i => FOOD[i].kind !== 'pastry'), at = new Map(), c = i => (FOOD[i].size > 0.05 ? 1 : 0);
  if (big.length) { at.set(ids.indexOf(big[0]), [-0.068, 0.0, 0]); const p = rest.length > 1 ? [[0.098, 0.052, -0.45], [0.066, -0.118, 0]] : [[0.103, 0.012, -0.45]]; [...rest.keys()].sort((a, b) => c(rest[b]) - c(rest[a])).forEach((k, n) => { let i = ids.indexOf(rest[k]); while (at.has(i)) i = ids.indexOf(rest[k], i + 1); at.set(i, p[n]); }); }
  else { const p = ids.length === 1 ? [[0.0, 0.0, -0.45]] : ids.length === 2 ? [[0.085, 0.02, -0.45], [-0.085, -0.02, -0.3]] : [[0.088, 0.045, -0.45], [-0.088, 0.03, -0.3], [0.0, -0.105, -0.2]]; ids.forEach((_, i) => at.set(i, p[i])); }
  return ids.map((_, i) => at.get(i));
}
const pics = new Map();
const picture = id => { let p = pics.get(id); if (!p) { p = foodPicture(id, { renderer: E.renderer, px: 220 }).catch(() => ''); pics.set(id, p); } return p; };

// ---------------------------------------------------------------- menü
export function orderLabel() { const o = order(); if (X?.preparing || X?.collecting) return null; return o?.stage === 'ready' ? 'Tepsiyi al' : o ? null : 'Sipariş ver'; }
export function openOrder() {
  const o = order(); if (!X) return; if (o?.stage === 'ready') return X.pickUp(); if (o || X.preparing || X.collecting) return;
  const w = X.w, b = w.barista; try { b?.hold?.(true); b?.human?.setLook?.(E.camera); } catch (e) { /* yok */ }
  say("Bonjour ! Qu'est-ce que je vous sers ?", 'Merhaba! Size ne getireyim?'); const cart = []; let paid = false;
  const sh = openSheet({ cls: 'cafe-menu', title: CAFE.name, sub: 'Fiyatlar oyunun ekonomisine aittir', icon: IC.coffee, onClose: () => { try { b?.hold?.(false); } catch (e) { /* yok */ } if (!paid) caption('Élise', 'Prenez votre temps.', 'Acele etmeyin.', 2200); } });
  const sum = () => cart.reduce((t, id) => t + productOf(id).price, 0), can = id => cart.length < MAX && !(FOOD[id].kind === 'pastry' && cart.some(c => FOOD[c].kind === 'pastry'));
  const draw = () => {
    const y = sh.body.scrollTop, T = sum(), ok = cart.length && G.s.money >= T;
    sh.set(`${SECTIONS.map(([k, tr, fr]) => { const L = CAFE.menu.filter(p => p.sec === k && has(p.id)); return L.length ? `<h3>${esc(tr)} <small lang="fr">${esc(fr)}</small></h3><div class="cafe-cards">${L.map(p => { const n = cart.filter(c => c === p.id).length; return `<button class="cafe-card${n ? ' in' : ''}" data-act="add" data-id="${p.id}"${n || can(p.id) ? '' : ' disabled'}><img data-pic="${p.id}" alt="${esc(p.n)}"><b>${esc(p.n)}</b><span>${esc(useText(p.use))}</span><em>${eur(p.price)}</em>${n ? `<i>${n}</i>` : ''}${p.tag ? `<s>${esc(p.tag)}</s>` : ''}</button>`; }).join('')}</div>` : ''; }).join('')}
      <div class="cafe-sum"><div class="receipt">${cart.length ? cart.map((id, i) => `<div><span>${esc(productOf(id).n)}</span><span>${eur(productOf(id).price)} <button class="rm" data-act="rm" data-i="${i}" aria-label="${esc(productOf(id).n)} çıkar">×</button></span></div>`).join('') : '<div><span>Tepsin boş: en çok üç ürün, bir hamur işi sığar.</span><span></span></div>'}<div><span>Bütçen</span><span>${eur(G.s.money)}</span></div>${cart.length ? `<div><span>Kalan</span><span>${G.s.money >= T ? eur(G.s.money - T) : 'yetersiz'}</span></div>` : ''}</div>
      <div class="row-btns"><button class="btn" data-act="pay"${ok ? '' : ' disabled'}>${cart.length ? `Siparişi onayla: ${eur(T)}` : 'Ürün seç'}</button><button class="btn ghost" data-act="close">Vazgeç</button></div></div>`);
    sh.body.scrollTop = y; sh.body.querySelectorAll('[data-pic]').forEach(im => picture(im.dataset.pic).then(u => { im.src = u; }));
  };
  sh.on('add', d => { if (cart.includes(d.id) && !can(d.id)) { cart.splice(cart.indexOf(d.id), 1); } else if (can(d.id)) cart.push(d.id); draw(); });
  sh.on('rm', d => { cart.splice(+d.i, 1); draw(); });
  sh.on('pay', (d, btn) => {
    btn.disabled = true; if (paid || order() || !cart.length) return; const total = sum();          // bir onay, bir ödeme
    if (!pay(total, `${CAFE.name}: ${cart.map(id => productOf(id).n).join(', ')}`)) { toast('Bütçen yetmiyor.', { kind: 'bad', icon: IC.warn }); draw(); return; }
    paid = true; G.s.cafe = { no: Date.now() % 1e9, items: cart.map(id => ({ id, n: 0 })), stage: 'paid', seat: null, total }; save(true); sfx('pay');
    try { rememberOrder('barista', cart.map(id => productOf(id).n.toLocaleLowerCase('tr')).join(' ve ')); } catch (e) { /* bellek kapalı olabilir */ }
    sh.close(); changed('cafe'); rescan(); X?.prepare();
  });
  draw(); return sh;
}

// ---------------------------------------------------------------- giriş, çıkış, kayıttan dönüş
/** Sokaktan girerken, dışarısı hâlâ sahnedeyken çağrılır: camda görünecek sokağın resmi. */
export function beforeEnter(door = ETOILE.cafe.door) {
  try { const hide = E.scene.children.filter(o => o !== E.world?.group && o.userData?.ring); captureStreet(E.renderer, E.scene, door, { size: E.quality === 'low' ? 512 : E.quality === 'high' ? 1280 : 1024, hide, minute: Math.floor(G.s.min) }); } catch (e) { console.warn('kafe: sokağın resmi çekilemedi', e); }
}
export function enterCafe() {
  const w = E.world; if (w?.id !== SCENE) return; X?.dispose(); X = new Session(w); const o = order(); preloadFood(['espresso', 'creme', 'kruvasan'].filter(has)).catch(() => {});
  if (o) restore(o).catch(e => console.error(e)); w.tick.push(() => X?.collect());
}
export function exitCafe() { X?.dispose(); X = null; dropStreet(); }
/** Sahneyi kurar (E.scenes.cafe_px). */
export async function build() {
  onPoi('cafe_order', { label: orderLabel, icon: IC.coffee, run: () => openOrder() });
  const { buildCafePx } = await import('../world/cafe_px.js'); return buildCafePx({ quality: E.quality, renderer: E.renderer, scene: E.scene, people: E.people !== false });
}
async function restore(o) {
  const s = X, okSeat = s.w.allSeats.find(q => q.id === o.seat && !q.taken); if (o.stage === 'paid') { toast('Siparişin hazırlanıyor.', { icon: IC.coffee }); return s.prepare(); }
  await s.buildTray(); if (s.dead) return; if (o.stage === 'table' && okSeat) { const t = s.spotOn(okSeat); s.tray.position.set(t.x, t.y, t.z); s.tray.rotation.y = t.rot; if (Math.hypot(E.player.x - okSeat.x, E.player.z - okSeat.z) < 1.3) sitOn(okSeat); }
  else { o.stage = 'ready'; s.placeOnCounter(); toast('Tepsin tezgâhta seni bekliyor.', { icon: IC.coffee }); } s.hooks(); rescan();
}
/** Görev satırı ve sarı işaretin yeri (js/flows/indoor.js, indoorQuest). */
export function cafeQuest() {
  const w = E.world, o = order(), at = id => w?.pois.find(p => p.id === id) || null, T = (text, sub, target = null) => ({ text, sub, target });
  if (!o) return X?.done || E.player.seat ? T(CAFE.name, X?.done ? 'Afiyet olsun. Biraz oturabilir ya da çıkabilirsin.' : 'Oturuyorsun; tezgâhtan sipariş verebilirsin.') : T('Tezgâhtan sipariş ver', `${CAFE.name} · Élise tezgâhta`, at('px:cafe:order'));
  const seat = o.stage === 'table' ? w?.allSeats?.find(s => s.id === o.seat) : null;
  return { paid: T('Siparişin hazırlanıyor', `${CAFE.name} · birkaç saniye sürer`), ready: T('Tepsini tezgâhtan al', `${CAFE.name} · siparişin hazır`, at('px:cafe:order')), carry: T('Tepsiyle bir masaya otur', 'Boş bir sandalye ya da sedir seç'), table: T(E.player.seat ? 'Yiyip içmeye başla' : 'Masana dön', 'Masadaki fincana ya da tabağa dokun', E.player.seat ? null : seat) }[o.stage] || T(CAFE.name, '');
}
export const HELP = 'Tezgâhta Élise’den sipariş ver; ödeme yalnızca onayınla ve bir kez düşer. Sipariş hazır olunca tepsiyi al, boş bir sandalyeye ya da sedire otur: tepsi önüne konur. Fincana ya da tabağa dokundukça yudum alır, ısırırsın; ihtiyaçların her yudumda ve ısırıkta değişir. Yarım bırakırsan siparişin masada kalır. Çıkış kapısı girdiğin yerde.';
/** Testler için. */
export const session = () => X;
