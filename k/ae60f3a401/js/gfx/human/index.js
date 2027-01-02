// Gerçek insan modelleri (Microsoft Rocketbox, MIT). Sözleşme: docs/briefs/34-paris-ornek-bolge.md madde 3, ayrıntı: 36.
//
//   const h = createHuman('elise', { seed: 3 });   // hemen döner; model arkadan iner (await h.ready)
//   scene.add(h.obj); h.obj.position.set(x, 0, z); h.obj.rotation.y = yaw;      // yaw 0: +Z'ye bakar
//   h.update(dt, camera);                          // her karede; kamera ya da kamera konumu
//   Yürütmek için yalnızca h.obj'i taşıyın: hız yer değişiminden ölçülür, adımlar yolun uzunluğuna göre ilerler (ayak kaymaz).
//   h.play('wave');                                // tek sefer; h.play('talk', { loop: true }); h.stop();
//   h.setPose('table_idle');  h.setPose('stand');  // temel duruş (oturma klipleri dahil)
//   h.seatEntry(seat, { table: true }) -> { x, z, yaw }   oturmadan önce durulacak yer;  h.sit({ x, y: 0.46, z, rot }, { table: true });  h.rise();  h.turnTo(yaw);
//   h.setLook(kamera | Object3D | Vector3 | null); h.setTalking(true); h.speak('Bonjour !');  h.setMood({ smile: 0.4 });
//   h.hold(nesne, 'right', 'cup');  h.hold(null, 'right');
//   createHuman('male_adult_01', { firstPerson: true })   // baş gizli; h.eye: göz noktası (obj uzayında)
//   createHuman('male_adult_02', { look: 2 })       // aynı kişi başka renk giysiyle (cast.js "looks", 1'den başlar)
//   h.ride(true);                                  // bisiklet sürer (obj bisikletin orijininde)
//   { nested: true }: obj başka bir grubun içinde durur, uzaklık dünya konumundan ölçülür; { paced: true }: güncelleme sıklığını çağıran belirler
//   h.dispose();
import * as THREE from '../../three.js';
import { clamp, hash } from '../../core/util.js';
import { getQuality } from '../assets.js';
import { Rig } from './rig.js';
import { useClips, dropClips, PARTS, FAR_PARTS } from './clips.js';
import { Face, visemes } from './face.js';
import { Touch, Chain, turn, keepShoulders, reach } from './solve.js';
import { GRIPS, gripPose, applyGrip, gripMatrix } from './props.js';
import { BIKE, CITY_BIKE, rideBody, rideLimbs } from './ride.js';
import { CAST } from './cast.js';

export { CAST, GRIPS, BIKE, CITY_BIKE, visemes, gripMatrix };
const D2R = Math.PI / 180;

// ---------------------------------------------------------------- ortak bütçe: yakın model sayısı ve iskelet güncellemeleri
const CAP = { low: 0, medium: 5, high: 8 };
const SYS = { all: new Set(), seen: new Set(), n: 0, updates: 0, stats: { updates: 0, near: 0, far: 0, hidden: 0, humans: 0 }, frustum: new THREE.Frustum(), hasFrustum: false };
const _m4 = new THREE.Matrix4(), _sph = new THREE.Sphere(new THREE.Vector3(), 1.4);
function newFrame(cam) {
  const st = SYS.stats; st.updates = SYS.updates; SYS.updates = 0; SYS.seen.clear(); SYS.n++;
  SYS.hasFrustum = !!cam?.isCamera;
  if (SYS.hasFrustum) { cam.updateMatrixWorld(); SYS.frustum.setFromProjectionMatrix(_m4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse)); }
  if (SYS.n % 8 !== 1) return;
  // en yakındaki birkaç kişi ayrıntılı çizilir; ötekiler uzak ikizle
  // (saklanan sahnenin kişileri sayılmaz: oyuncu kafedeyken sokak güncellenmez, terastakiler son uzaklıklarıyla yer tutmasın)
  const live = h => SYS.n - h._tick < 24, list = [...SYS.all].filter(h => h.loaded && live(h) && !h.opts.firstPerson && (!h.opts.nested || h.obj.parent?.visible) && h.dist < h.nearDist * (h.level === 'near' ? 1.12 : 1)).sort((a, b) => a.dist - b.dist);
  const cap = CAP[getQuality()] ?? 6; let k = 0;
  const near = new Set(); for (const h of list) if (k < cap || h.opts.always) { near.add(h); k++; }
  st.near = st.far = st.hidden = 0;
  for (const h of SYS.all) { if (h.opts.firstPerson) { h.wantNear = true; continue; } h.wantNear = near.has(h); if (!h.obj.visible || !live(h)) st.hidden++; else if (h.level === 'near') st.near++; else st.far++; }
  st.humans = SYS.all.size;
}
/** Son karenin sayıları: { updates (iskelet güncellemesi), near, far, hidden, humans } */
export const humanStats = () => ({ ...SYS.stats });
/** (x, z) çevresindeki görünen kişiler (yol verme için: street.js, js/game/actors.js). Kişinin dünyadaki yeri: h.at. */
export function humansNear(x, z, r, out = []) {
  out.length = 0; for (const h of SYS.all) { if (h.opts.firstPerson || SYS.n - h._tick > 60 || !(h.opts.nested ? h.obj.parent?.visible : h.obj.visible)) continue; const p = h.at; if (p && Math.abs(p.x - x) < r && Math.abs(p.z - z) < r) out.push(h); }
  return out;
}

// ---------------------------------------------------------------- çalan klip
const CALLS = [];                       // bu adımda biten kliplerin geri çağrıları: iz listesi süzüldükten sonra çalışır (içlerinde yeni klip başlatılabilir)
const flush = () => { while (CALLS.length) { const f = CALLS.shift(); try { f(); } catch (e) { console.error(e); } } };
class Track {
  constructor(clip, o = {}) {
    this.clip = clip; this.name = clip.name; this.a = o.from ?? 0; this.b = Math.min(clip.dur, o.to ?? clip.dur);
    this.t = o.intro ? 0 : this.a + (o.at || 0); this.rate = o.speed ?? 1; this.loop = o.loop || false; this.dir = 1;
    this.w = o.fade === 0 ? 1 : 0; this.on = true; this.up = 1 / Math.max(0.001, o.fade ?? 0.3); this.down = 1 / Math.max(0.001, o.out ?? o.fade ?? 0.35);
    this.mask = o.mask || null; this.slot = o.slot || 'action'; this.onEnd = o.onEnd || null; this.keep = !!o.keep; this.acts = {}; this.ended = false; this.events = o.events || null;
  }
  step(dt) {
    const p = this.t; this.t += dt * this.rate * this.dir;
    if (this.loop === 'pingpong') { if (this.t > this.b) { this.t = 2 * this.b - this.t; this.dir = -1; } else if (this.t < this.a && this.dir < 0) { this.t = 2 * this.a - this.t; this.dir = 1; } }
    else if (this.loop) { const L = this.b - this.a; while (this.t >= this.b) this.t -= L; while (this.t < this.a) this.t += L; }
    else if (this.t >= this.b - (this.keep ? 0 : 1 / this.down) && this.on && this.rate > 0) {
      if (!this.keep) this.on = false;
      if (!this.ended) { this.ended = true; const f = this.onEnd; this.onEnd = null; if (f) CALLS.push(f); }
    }
    if (!this.loop) this.t = Math.min(this.b, this.t);
    if (this.events) for (const e of this.events) if (p < e.t && this.t >= e.t) CALLS.push(e.fn);
    this.w = clamp(this.w + (this.on ? this.up : -this.down) * dt, 0, 1);
    return this.on || this.w > 0;
  }
}
const ease = w => w * w * (3 - 2 * w);

// kliplerin duruşu: oturan klipler temel duruş olur, ayakta çekilenler ayakta değilken yalnızca üst gövdede oynar
const isSeat = n => /^(?:sit_(?!down)|table_)/.test(n);
const UPPER = { lower: 0, torso: 0.75, head: 1, armL: 1, armR: 1, handL: 1, handR: 1 };
const AT_TABLE = { lower: 0, torso: 0.45, head: 1, armL: 0, armR: 0, handL: 0, handR: 0 };      // ayakta çekilmiş konuşma ve dinleme: kollar masada kalır
const ARMS_ON_TABLE = /^(?:talk|listen|nod|shake_head|laugh|think|shrug|idle)/;
const MASKS = {              // yürürken ya da otururken hangi bölgeler kullanılsın
  drink: { lower: 0, torso: 0.35, head: 0.85, armL: 0, armR: 1, handL: 0, handR: 1 },
  drink_idle: { lower: 0, torso: 0.2, head: 0, armL: 0, armR: 1, handL: 0, handR: 1 },
  trolley_idle: { lower: 0, torso: 0, head: 0, armL: 0, armR: 1, handL: 0, handR: 1 },
  phone_talk: { lower: 0, torso: 0.3, head: 0.9, armL: 0, armR: 1, handL: 0, handR: 1 },
  phone_text: { lower: 0, torso: 0.4, head: 1, armL: 0, armR: 1, handL: 0, handR: 1 },
  wave: { lower: 0, torso: 0.4, head: 0.6, armL: 0, armR: 1, handL: 0, handR: 1 },
  nod: { lower: 0, torso: 0.2, head: 1, armL: 0, armR: 0, handL: 0, handR: 0 },
  shake_head: { lower: 0, torso: 0.2, head: 1, armL: 0, armR: 0, handL: 0, handR: 0 },
};

// eli yüzde olan hareketlerde baş animasyonda kalır (telefon, bardak, makine baştan ayrılmasın); 1: gözler de
const HEAD_LOCK = { phone_talk: 0.88, drink: 0.88, take_picture: 1, doc_note: 0.3 };
const FULL = { lower: 1, torso: 1, head: 1, armL: 1, armR: 1, handL: 1, handR: 1 };
const SEAT_IN = (table, side) => (table ? (side === 'left' ? 'sit_down_table_l' : 'sit_down_table') : 'sit_down');
const TABLE_POSES = ['table_idle', 'table_idle_2', 'table_relaxed'], CHAIR_POSES = ['sit_idle', 'sit_relaxed'];
const _v = new THREE.Vector3(), _v2 = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _oq = new THREE.Quaternion(), _ax = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
function yawPitch(out, yaw, pitch) {      // önce yukarı/aşağı (yan eksen), sonra düşey eksende dönüş; model +Z'ye bakar
  _ax.set(Math.cos(yaw), 0, -Math.sin(yaw)); out.setFromAxisAngle(_ax, -pitch); _q2.setFromAxisAngle(Y, yaw); return out.multiply(_q2);
}
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export class Human {
  constructor(id, opts = {}) {
    const c = CAST[id] || {};
    this.id = id; this.opts = opts; this.cast = c;
    this.avatar = c.avatar || id; this.sex = opts.sex || c.sex || (/female/i.test(this.avatar) ? 'f' : 'm');
    this.seed = opts.seed ?? hash(id + (SYS.all.size + 1)); this._s = this.seed % 2147483646 + 1;
    this.obj = new THREE.Group(); this.obj.name = 'human:' + id; this.obj.userData.human = this;
    this.scale = opts.scale ?? c.scale ?? 1; this.body = new THREE.Group(); this.body.scale.setScalar(this.scale); this.obj.add(this.body);
    this.rig = new Rig(/\//.test(this.avatar) ? this.avatar : 'people/' + this.avatar, opts.look ? c.looks?.[opts.look - 1] : null); this.body.add(this.rig.root);
    this.nearDist = opts.nearDist ?? 12; this.maxDist = opts.maxDist ?? 90; this.dist = 0; this.level = null; this.wantNear = !!opts.near;
    this.face = new Face(this.seed % 9973 + 1); this.touch = new Touch();
    this.base = []; this.over = []; this.pose = 'stand'; this.gait = { w: 0, phase: this.rnd(), list: [] };
    this.speed = 0; this.forced = null; this._last = null; this._acc = 0; this._skip = Math.floor(this.rnd() * 8);
    this.look = { target: null, w: 0, yaw: 0, pitch: 0, sy: 0, eyeY: 0, eyeP: 0, vy: 0, vp: 0, sac: 0, sx: 0, sp: 0, away: 0, ax: 0, ap: 0 };
    this.breath = this.rnd() * 6; this.breathRate = 0.24 + this.rnd() * 0.05;
    this.held = { left: null, right: null }; this.reachTo = { left: null, right: null }; this.queue = [];
    this.fidget = opts.fidget ?? true; this.fidgetT = 8 + this.rnd() * 20;
    this.eye = new THREE.Vector3(0, 1.66 * this.scale, 0.09); this.height = 1.75;
    this.loaded = false; this.dead = false; this.updates = 0;
    this.ready = this._load(); this.ready.catch(e => console.error('insan yüklenemedi:', id, e));
    SYS.all.add(this);
  }
  rnd() { this._s = (this._s * 48271) % 2147483647; return this._s / 2147483647; }

  async _load() {
    const first = this.opts.firstPerson || this.opts.near || this.wantNear;
    const [lib] = await Promise.all([useClips(this.sex), this.rig.load('far').catch(e => { if (!first) throw e; }), first ? this.rig.load('near') : null]);
    if (this.dead) { dropClips(lib); return this; }
    this.lib = lib; this._setup();
    return this;
  }
  _setup() {
    const r = this.rig, lib = this.lib, i = r.info || {};
    this.mixer = new THREE.AnimationMixer(r.root); this.chain = new Chain(r);
    this.height = (i.height || 1.75) * this.scale;
    this.hip = i.hip || 0.9;
    this.clav = [r.bone('Bip01_L_Clavicle'), r.bone('Bip01_R_Clavicle')];
    this.eyes = ['Bip01_LEye', 'Bip01_REye'].map(n => { const b = r.bone(n); return b && { b, q0: b.quaternion.clone(), p: b.position.clone() }; });
    this.headBind = r.bind.get('Bip01_Head')?.clone() || new THREE.Quaternion(); this.headBindInv = this.headBind.clone().invert();
    this.eyeRest = new THREE.Vector3().fromArray(i.eye || [0, 1.66, 0.09]);
    this.eye.copy(this.eyeRest).multiplyScalar(this.scale);
    // göz noktası baş kemiğinin yerel ekseninde (birinci şahıs ve bakış için)
    const hw = new THREE.Vector3().fromArray(i.head || [0, 1.57, 0]); this.eyeInHead = this.eyeRest.clone().sub(hw).applyQuaternion(this.headBindInv);
    { const u = r.rest.get('Bip01_MUpperLip'), j = r.rest.get('Bip01_MJaw'), l = r.rest.get('Bip01_MBottomLip'); this.mouthInHead = u && j && l ? l.p.clone().applyQuaternion(j.q).add(j.p).add(u.p).multiplyScalar(0.5) : null; }
    // yürüyüş klipleri hıza göre sıralı
    this.gait.list = ['stroll', 'walk', 'walk_fast', 'run'].map(n => lib.get(n)).filter(c => c && c.meta.speed).map(c => ({ c, v: c.meta.speed, s: c.meta.stride, lf: c.meta.lf || 0, tr: new Track(c, { loop: true, fade: 0 }) })).sort((a, b) => a.v - b.v);
    const idles = this.cast.idles || ['idle', 'idle_2', 'idle_3'], name = this.opts.idle || idles.filter(n => lib.has(n))[Math.floor(this.rnd() * idles.length)] || 'idle';
    const ic = lib.get(name) || lib.get('idle'); this.idle = new Track(ic, { loop: true, fade: 0 }); this.idle.t = this.rnd() * ic.dur;
    this.stand = { w: 1, on: true };                        // ayakta temel duruş (bekleme + yürüyüş)
    this.gripPoses = {};
    this.loaded = true; this._mouth(); this.setMood(this._mood);
    if (this.opts.firstPerson) this._firstPerson();
    const q = this.queue; this.queue = []; for (const f of q) f();
    this.rig.setShadows(this.opts.shadows !== false);
    this._show(); this.update(0, null, true);
  }
  _mouth() { this.face.attach(this.rig.levels.near?.morphs); }
  _show() {
    const want = this.opts.firstPerson ? 'near' : this.wantNear && getQuality() !== 'low' ? 'near' : 'far';
    if (want === 'near' && !this.rig.has('near') && !this.rig.pending.near) this.rig.load('near').then(l => { if (l && !this.dead) { this._mouth(); if (this.opts.firstPerson) this._firstPerson(); this.level = null; } }).catch(e => { if (!this._nearErr) { this._nearErr = true; console.error(e.message); } });
    if (this.level !== want || this.rig.used !== want) { this.level = this.rig.show(want); }
    if (want === 'near' || this.dist < 30) this._farT = SYS.n; else if (this.rig.has('near') && this.rig.has('far') && SYS.n - this._farT > 900 && this.rig.drop('near')) this._mouth();
  }
  _firstPerson() { const h = this.rig.bone('Bip01_Head'); if (h) h.scale.setScalar(1e-4); }

  _later(f) { if (this.loaded) return false; this.queue.push(f); return true; }
  has(name) { return !!this.lib?.has(name); }
  clip(name) { return this.lib?.get(name) || null; }

  // -------------------------------------------------------------- hareketler
  /**
   * Bir klibi oynatır. Aynı "slot"taki önceki hareket yumuşakça biter.
   * opts: loop (true | 'pingpong'), fade, out, speed, from, to, mask { bölge: ağırlık }, slot, keep (sonda dur), onEnd, events [{ t, fn }]
   * Ayakta çekilmiş klipler yürürken ve otururken kendiliğinden yalnızca üst gövdede oynar.
   */
  play(name, opts = {}) {
    if (this._later(() => this.play(name, opts))) return null;
    if (isSeat(name) && this.clip(name)?.meta.kind === 'loop' && !opts.slot) { this.setPose(name, opts); return null; }
    const c = this.lib.get(name); if (!c) { if (!this._miss) this._miss = new Set(); if (!this._miss.has(name)) { this._miss.add(name); console.warn(`insan: klip yok: ${name} (${this.sex})`); } opts.onEnd?.(); return null; }
    const slot = opts.slot || 'action';
    for (const t of this.over) if (t.slot === slot && t.name !== name) t.on = false;
    const pp = c.meta.loop === 'pingpong', loop = (opts.loop ?? c.meta.kind === 'loop') ? (pp ? 'pingpong' : opts.loop ?? true) : false;       // girişi ve çıkışı olan klip ortasında gidip gelir
    const old = this.over.find(t => t.name === name);
    if (old) { Object.assign(old, { on: true, loop, slot, rate: opts.speed ?? 1, onEnd: opts.onEnd || null, ended: false, keep: !!opts.keep, mask: opts.mask || null, events: opts.events || null }); if (!loop) old.t = opts.from ?? 0; return old; }
    const t = new Track(c, { from: loop === 'pingpong' ? c.meta.from : undefined, to: loop === 'pingpong' ? c.meta.to : undefined, intro: loop === 'pingpong' && opts.from === undefined, ...opts, loop, slot });
    this.over.push(t); return t;
  }
  /** Hareketi durdurur: ad, slot ya da (boşsa) hepsi. */
  stop(what, fade) { if (this._later(() => this.stop(what, fade))) return; for (const t of this.over) if (!what || t.slot === what || t.name === what) { t.on = false; if (fade) t.down = 1 / fade; } }
  playing(what) { return this.over.some(t => t.on && (!what || t.name === what || t.slot === what)); }
  /** Bir klibin şu anki ağırlığı (0..1; girerken ve çıkarken ara değer). */
  weight(name) { let w = 0; for (const t of this.over) if (t.name === name) w = Math.max(w, ease(t.w)); return w; }
  /** Temel duruş: 'stand' ya da döngülü bir klip ('sit_idle', 'table_idle', ...). */
  setPose(name, { fade = 0.45, at } = {}) {
    if (this._later(() => this.setPose(name, { fade, at }))) return;
    if (Array.isArray(name)) { this.poseSet = name.filter(n => this.has(n)); this.poseT = 12 + this.rnd() * 14; name = this.poseSet[Math.floor(this.rnd() * this.poseSet.length)] || 'stand'; } else if (!this._inSet) this.poseSet = null;
    this.pose = name; const up = 1 / Math.max(0.001, fade);
    for (const t of this.base) { t.on = t.name === name; t.up = t.down = up; }
    this.stand.on = name === 'stand'; this.stand.rate = up;
    if (name !== 'stand' && !this.base.some(t => t.name === name)) {
      const c = this.lib.get(name); if (!c) { console.warn('insan: duruş yok:', name); this.pose = 'stand'; this.stand.on = true; return; }
      const t = new Track(c, { loop: true, fade, slot: 'base' }); t.t = at ?? this.rnd() * c.dur * 0.8; if (fade === 0) t.w = 1; this.base.push(t);
    }
    if (fade === 0) { this.stand.w = this.stand.on ? 1 : 0; for (const t of this.base) if (!t.on) t.w = 0; }
  }
  get seated() { return this.pose !== 'stand'; }

  // ---- kök hareketi taşıyan klipler (oturma, kalkma, yerinde dönme): klip oynarken obj'i klibin kendi eğrisi taşır
  /** Kök hareketi sürüyor mu (bu sırada obj'e dışarıdan dokunulmaz). */
  get inMotion() { return !!this.motion; }
  _move(name, { x, z, yaw, ratio = 1, dy = 0, speed = 1, fade = 0.3, out = 0.4, onEnd } = {}) {
    const c = this.clip(name), o = this.obj; if (!c?.motion) { onEnd?.(); return 0; }
    this.motion = null; const y0 = yaw ?? o.rotation.y, x0 = x ?? o.position.x, z0 = z ?? o.position.z;
    const M = { c, y0, x0, z0, ratio, dy, by: o.position.y, cx: o.position.x - x0, cz: o.position.z - z0, cr: wrap(o.rotation.y - y0), track: null };
    M.track = this.play(name, { slot: 'move', loop: false, speed, fade, out, mask: FULL, keep: true, onEnd: () => { this._apply(M, 1e9); this.motion = null; M.track.on = false; onEnd?.(); } });
    this.motion = M; return c.dur / speed;
  }
  _apply(M, t) {
    const o = this.obj, c = M.c, e = Math.min(1, t / 0.6), k = 1 - e * e * (3 - 2 * e), T = Math.min(t, c.dur), s = this.scale;
    let q = 0; if (c.motion.rot) { const r = c.motion.rot.evaluate(T); q = 2 * Math.atan2(r[1], r[3]); }
    const p = c.motion.pos ? c.motion.pos.evaluate(T) : [0, 0, 0], sn = Math.sin(M.y0), cs = Math.cos(M.y0), u = clamp(T / c.dur, 0, 1);
    o.position.set(M.x0 + (p[0] * cs + p[2] * sn) * s + M.cx * k, M.by + M.dy * u * u * (3 - 2 * u), M.z0 + (p[2] * cs - p[0] * sn) * s + M.cz * k);
    o.rotation.y = M.y0 + q * M.ratio + M.cr * k; this._last?.copy(o.position); this._walked = 0; this.speed = 0;
  }
  /** Bir oturağa oturmadan önce durulacak yer: { x, z, yaw }. seat: { x, y, z, rot } (oturma yüzeyinin ortası, yüzünün baktığı yön). side: masada hangi yandan girilir (oturanın sağı ya da solu). */
  seatEntry(seat, { table = false, side = 'right' } = {}) {
    const c = this.clip(SEAT_IN(table, side)), m = c?.meta || { end: table ? [0, 0.65] : [0, -0.46], yaw: table ? (side === 'left' ? 90 : -90) : 0 };
    const yaw = seat.rot - (m.yaw || 0) * D2R, s = this.scale, sn = Math.sin(yaw), cs = Math.cos(yaw);
    return { x: seat.x - (m.end[0] * cs + m.end[1] * sn) * s, z: seat.z - (m.end[1] * cs - m.end[0] * sn) * s, yaw };
  }
  /**
   * Oturur. seat: { x, y, z, rot }; y oturma yüzeyi (varsayılan 0,46 m). table: masaya oturma klibi (side: oturanın sağından ya da solundan girer).
   * pose: oturunca geçilecek duruş ya da duruş listesi; instant: hareketsiz, hemen; onEnd: oturunca. Süreyi (sn) döndürür.
   */
  sit(seat, { table = false, side = 'right', pose, instant = false, speed = 1.1, onEnd } = {}) {
    if (this._later(() => this.sit(seat, { table, side, pose, instant, speed, onEnd }))) return 0;
    const poses = pose || (table ? TABLE_POSES : CHAIR_POSES), floor = seat.floor ?? this.obj.position.y, dy = (seat.y ?? 0.46) - 0.46 * this.scale;
    this.seat = seat; this.seatTable = table; this.seatSide = side;
    const settle = () => { this.obj.position.set(seat.x, floor + dy, seat.z); this.obj.rotation.y = seat.rot; this._last?.copy(this.obj.position); this.speed = 0; };
    if (instant) { this.motion = null; this.stop('move', 0.01); settle(); this.setPose(poses, { fade: 0 }); onEnd?.(); return 0; }
    const e = this.seatEntry(seat, { table, side }); this.obj.position.y = floor;
    return this._move(SEAT_IN(table, side), { x: e.x, z: e.z, yaw: e.yaw, dy, speed, onEnd: () => { settle(); this.setPose(poses, { fade: 0 }); onEnd?.(); } });
  }
  /** Oturduğu yerden kalkar (girdiği yana, ya da side); kalktığı yerde ayakta kalır. */
  rise({ side = this.seatSide || 'right', speed = 1.1, onEnd } = {}) {
    if (this._later(() => this.rise({ side, speed, onEnd }))) return 0;
    if (!this.seated) { onEnd?.(); return 0; }
    const dy = -((this.seat?.y ?? 0.46) - 0.46 * this.scale), table = this.seatTable; this.seat = null;
    return this._move(table ? (side === 'left' ? 'stand_up_table' : 'stand_up_table_r') : 'stand_up', { dy, speed, fade: 0.35, onEnd: () => { this.setPose('stand', { fade: 0 }); onEnd?.(); } });
  }
  /** Olduğu yerde döner (küçük açıda kayarak, büyük açıda adım atarak). */
  turnTo(yaw, { onEnd } = {}) {
    if (!this.loaded || this.seated) { onEnd?.(); return 0; }
    const a = wrap(yaw - this.obj.rotation.y);
    if (Math.abs(a) < 0.5) { this.spin = { to: yaw, onEnd }; return 0.4; }
    this.spin = null;
    if (Math.abs(a) > 2.2) { const b = a < 0 ? a + Math.PI * 2 : a; return this._move('turn_back', { ratio: b / (this.clip('turn_back').meta.yaw * D2R), speed: 1.2, onEnd }); }
    const n = a > 0 ? 'turn_left' : 'turn_right'; return this._move(n, { ratio: a / (this.clip(n).meta.yaw * D2R), speed: 1.35, fade: 0.2, onEnd });
  }

  /**
   * Bisiklete bindirir: obj bisikletin orijininde durur (yerde, tekerlerin arasında, önü +Z); kalça selede, eller gidonda, pedal hıza göre döner.
   * bike: true (BIKE ölçüleri), CITY_BIKE (trafikteki gerçek bisiklet) ya da { saddle, bar, crank, ... }; null: iner. Hız obj'in yer değişiminden ya da h.forced'dan gelir.
   */
  ride(bike) {
    if (this._later(() => this.ride(bike))) return;
    this.riding = bike ? { bike: bike === true ? BIKE : { ...BIKE, ...bike }, phase: this.riding?.phase ?? this.rnd(), push: 0 } : null; this.setPose(bike ? 'sit_idle' : 'stand', { fade: 0 });
    const t = this.base.find(t => t.name === 'sit_idle'); if (t) { t.rate = bike ? 0 : 1; if (bike) t.t = this.lib.sex === 'f' ? 9.4 : 1.5; }      // gövde klibin en düz anında durur (sandalyede kıpırdanmaz); salınımı pedal verir (ride.js)
  }

  setLook(target) { this.look.target = target || null; }
  setTalking(on) { this.face.setTalking(on); }
  /** Metni ağız hareketiyle söyler; süreyi (sn) döndürür. */
  speak(text, rate = 1) { return this.face.speak(text, rate); }
  /** Yüz ifadesi: { smile, browUp, browDown, squint } 0..1; boşsa kişinin olağan ifadesi. */
  setMood(m) { this._mood = m || null; this.face.setMood({ ...this.cast.mood, ...m }); }
  /** Konuşurken el kol: duruşa uygun bir konuşma klibi başlatır (stop('talk') ile biter). */
  gesture(kind) {
    const n = kind && this.has(kind) ? kind : this.seated ? 'talk_2' : ['talk', 'talk_2', 'talk_relaxed'][Math.floor(this.rnd() * 3)];
    const L = this.reachTo.left?.on ? 0 : 1, R = this.reachTo.right?.on ? 0 : 1, sit = this.seated, mask = L && R ? null : { lower: sit ? 0 : 1, torso: sit ? 0.6 : 1, head: 1, armL: L, handL: L, armR: R, handR: R };      // bir yere uzanmış el (bavul, fincan) yerinde kalır
    return this.play(n, { slot: 'talk', loop: true, fade: 0.5, out: 0.7, from: 0, at: this.rnd() * 3, mask });
  }
  get talking() { return this.face.speaking; }

  /** Eşyayı ele verir. grip: GRIPS içindeki ad ('cup', 'phone', 'trolley', ...). prop null ise eli boşaltır; önceki eşyayı döndürür. */
  hold(prop, hand = 'right', grip = 'cup') {
    if (!this.loaded) { this.queue.push(() => this.hold(prop, hand, grip)); return null; }
    const old = this.held[hand]; if (old) this._drop(hand);
    if (prop || GRIPS[grip]?.bare) this.held[hand] = { obj: prop, grip, w: 0, on: true, kind: prop ? applyGrip(this, prop, hand, grip) : grip };
    return old?.obj || null;
  }
  _drop(hand) {
    const h = this.held[hand]; this.held[hand] = null; if (!h) return;
    const m = h.obj?.parent; m?.remove(h.obj); if (m?.name.startsWith('tutus:')) m.parent?.remove(m);
    this.loose = this.loose || {}; this.loose[hand] = { grip: h.grip, w: h.w };              // parmaklar yavaşça gevşer
  }
  /** Bileği dünya koordinatındaki bir noktaya uzatır. rot: bileğin model uzayındaki dönüşü. null: bırak. time: geçiş süresi. */
  reach(hand, point, { time = 0.45, rot = null, swivel = 0, arc = 0 } = {}) {
    const s = this.reachTo[hand] || (this.reachTo[hand] = { p: new THREE.Vector3(), w: 0, on: false, rate: 3, q: null, swivel: 0, node: null, arc: 0 });
    if (point) { s.p.copy(point); s.on = true; s.q = rot; s.swivel = swivel; s.node = null; s.arc = arc; } else s.on = false;
    s.rate = 1 / Math.max(0.01, time); return s;
  }
  /**
   * El, sahnede kendi yolunda giden bir eşyayı tutar (fincan): bilek her karede eşyanın tutma noktasına göre yerleşir, parmaklar tutuşa gelir.
   * grip: hold() ile aynı. arc: el yola çıkarken ve dönerken yukarıdan dolaşır (masa tablasının içinden geçmesin). node null: bırakır.
   */
  grab(hand, node, grip = 'cup', { time = 0.5, swivel = 0, arc = this.seated ? 0.09 : 0 } = {}) {
    if (!node) { if (this.held[hand]?.node) this._drop(hand); this.reach(hand, null, { time }); return; }
    if (this.held[hand]) this._drop(hand);
    const s = this.reach(hand, this.obj.position, { time, swivel, arc }), m = gripMatrix(this, hand, grip); s.node = node; s.q = s.q2 || (s.q2 = new THREE.Quaternion());
    s.mp = new THREE.Vector3().setFromMatrixPosition(m); s.mq = new THREE.Quaternion().setFromRotationMatrix(m).invert();
    this.held[hand] = { obj: null, grip, w: 0, on: true, node, kind: typeof grip === 'string' ? grip : grip?.grip || 'wrap' };
  }

  // -------------------------------------------------------------- her kare
  update(dt, cam, force = false) {
    if (this.dead) return;
    if (SYS.seen.has(this)) newFrame(cam); SYS.seen.add(this); this._tick = SYS.n;
    const p = cam?.isCamera ? _v.setFromMatrixPosition(cam.matrixWorld) : cam;
    const o = this.opts.nested ? this._world() : this.obj.position;
    if (p) this.dist = Math.hypot(p.x - o.x, (p.y ?? 1.6) - o.y - 1.2, p.z - o.z);
    if (!this.loaded) return;
    this._measure(dt);
    if (!force) {
      const vis = this.dist < this.maxDist; if (this.obj.visible !== vis && !this.opts.manualVisible) this.obj.visible = vis;
      if (!vis) {                                         // görünmezken yalnızca süren bir hareket (oturma, dönme, tek seferlik klip) bitirilir
        if (!this.motion && !this.spin && !this.over.some(t => t.on && !t.loop)) { this._acc = 0; return; }
        if ((this._acc += dt) < 0.4) return; const step = Math.min(this._acc, 1.2); this._acc = 0; this._advance(step); return;
      }
      this._show();
    }
    this._acc += dt; let most = 0.25;
    if (!force && p) {
      // uzaktakiler ve görüş dışındakiler seyrek güncellenir; yakındakiler her karede
      const d = this.dist, out = SYS.hasFrustum && d > 3 && !SYS.frustum.intersectsSphere((_sph.center.set(o.x, o.y + 0.95, o.z), _sph));
      const every = this.opts.paced ? (out ? 4 : d > 14 && d < 30 ? 2 : 1) : out ? (d < 15 ? 6 : 30) : d < 14 ? 1 : d < 26 ? 2 : d < 45 ? 4 : 8;      // paced: çağıran uzaktakini zaten seyrek günceller
      if (every > 1 && (this._skip = (this._skip + 1) % every) !== 0) return; if (out) most = 1.2;
    }
    const step = Math.min(this._acc, most); this._acc = 0;
    this._advance(step); this._write(step); this.updates++; SYS.updates++;
  }
  /** Dünyadaki yeri (başka bir grubun içindeki kişide son güncellemedeki yer). */
  get at() { return this.opts.nested ? this._wp : this.obj.position; }
  _world() { this.obj.updateWorldMatrix(true, false); return (this._wp || (this._wp = new THREE.Vector3())).setFromMatrixPosition(this.obj.matrixWorld); }
  _measure(dt) {
    const o = this.obj.position;
    if (!this._last) this._last = o.clone();
    if (dt > 0) {
      const dx = o.x - this._last.x, dz = o.z - this._last.z, d = Math.hypot(dx, dz), y = this.obj.rotation.y;
      let along = dx * Math.sin(y) + dz * Math.cos(y);
      if (d > 2.5) along = 0;                             // ışınlanma adım sayılmaz
      if (this.opts.firstPerson && this.forced == null) along = Math.abs(along) > 0 ? Math.sign(along || 1) * d : d;
      this._walked = (this._walked || 0) + along;
      const v = this.forced ?? along / dt; this.speed += (v - this.speed) * (1 - Math.exp(-dt * 12));
      if (this.forced != null) this._walked = (this._walkedF = (this._walkedF || 0) + this.forced * dt, this._walked - along + this.forced * dt);
    }
    this._last.copy(o);
  }
  _advance(dt) {
    // yürüyüş: iki komşu adım biçimi hıza göre karışır, evre gidilen yola göre ilerler
    const g = this.gait, L = g.list, v = Math.abs(this.speed), st = this.stand;
    const m = L.length ? clamp((v - 0.04) / (L[0].v * 0.55), 0, 1) : 0;
    g.w += (m - g.w) * (1 - Math.exp(-dt * (m > g.w ? 11 : 9)));
    if (g.w < 0.002 && m === 0) g.w = 0;
    if (L.length) {
      let i = 0; while (i < L.length - 2 && v > L[i + 1].v) i++;
      const A = L[i], B = L[Math.min(i + 1, L.length - 1)], k = A === B ? 0 : clamp((v - A.v) / (B.v - A.v), 0, 1);
      const stride = A.s + (B.s - A.s) * k, walked = this._walked || 0; this._walked = 0;
      g.phase = (g.phase + walked / stride) % 1; if (g.phase < 0) g.phase += 1;
      for (const e of L) { e.w = e === A ? 1 - k : e === B ? k : 0; if (e.w > 0) { let f = g.phase + e.lf; f -= Math.floor(f); e.tr.t = f * e.c.dur; } }
    }
    this.idle.step(dt);
    st.w = clamp(st.w + (st.on ? 1 : -1) * (st.rate || 3) * dt, 0, 1);
    this.base = this.base.filter(t => t.step(dt) || (this._off(t), false));
    this.over = this.over.filter(t => t.step(dt) || (this._off(t), false));
    if (this.motion) this._apply(this.motion, this.motion.track.t);
    flush();
    if (this.spin) { const o = this.obj, a = wrap(this.spin.to - o.rotation.y), m = 3.2 * dt; if (Math.abs(a) <= m) { o.rotation.y = this.spin.to; const f = this.spin.onEnd; this.spin = null; f?.(); } else o.rotation.y += Math.sign(a) * m; }
    if (this.poseSet?.length > 1 && !this.motion && (this.poseT -= dt) <= 0) { this.poseT = 14 + this.rnd() * 18; const n = this.poseSet.filter(p => p !== this.pose); this._inSet = true; this.setPose(n[Math.floor(this.rnd() * n.length)], { fade: 0.9 }); this._inSet = false; }
    // kendiliğinden küçük hareketler (ayak değiştirme, çevreye bakma)
    if (this.fidget && this.level === 'near' && !this.talking && !this.look.target && v < 0.05 && !this.over.length) {
      this.fidgetT -= dt;
      if (this.fidgetT <= 0) { this.fidgetT = 14 + this.rnd() * 26; const set = this.pose === 'stand' ? ['idle_look', 'idle_shift', 'idle_touch'] : /^table/.test(this.pose) ? ['table_look', 'table_touch', 'table_think'] : ['sit_touch']; const n = set.filter(x => this.has(x))[Math.floor(this.rnd() * set.length)]; if (n) this.play(n, { fade: 0.5, slot: 'fidget' }); }
    }
    for (const h of ['left', 'right']) { const s = this.reachTo[h]; if (s) s.w = clamp(s.w + (s.on ? 1 : -1) * s.rate * dt, 0, 1); }
  }
  _off(t) { for (const p in t.acts) t.acts[p].stop(); t.acts = {}; }
  /** Klip bölgesinin ağırlığını yazar; ağırlığı sıfır olan iz hiç hesaplanmaz. */
  _set(t, part, w) {
    let a = t.acts[part];
    if (w <= 0.001) { if (a && a.isRunning()) a.stop(); return; }
    if (!a) { const c = t.clip.parts[part]; if (!c) return; a = t.acts[part] = this.mixer.clipAction(c); }
    if (!a.isRunning()) { a.reset(); a.play(); }
    a.setEffectiveWeight(w); a.time = clamp(t.t, 0, t.clip.dur);
  }
  _write(dt) {
    this.touch.restore();
    const parts = this.level === 'far' ? FAR_PARTS : PARTS, g = this.gait, gw = ease(g.w);
    let total = ease(this.stand.w); for (const t of this.base) total += ease(t.w); if (total < 1e-4) total = 1e-4;
    const atTable = /^(?:table|work)/.test(this.pose);
    const sw = ease(this.stand.w) / total, still = sw * (1 - gw);             // still: ayakta ve duruyor
    for (const part of parts) {
      let left = 1;
      for (let i = this.over.length - 1; i >= 0; i--) {
        const t = this.over[i], M = t.mask || null, up = atTable && ARMS_ON_TABLE.test(t.name) ? AT_TABLE : MASKS[t.name] || UPPER, full = isSeat(t.name) ? 1 - sw : still;
        const k = M ? (M[part] ?? 0) : full + (1 - full) * (up[part] ?? 0);
        const w = left * ease(t.w) * k; this._set(t, part, w); left -= w;
      }
      for (const t of this.base) this._set(t, part, left * ease(t.w) / total);
      this._set(this.idle, part, left * sw * (1 - gw));
      for (const e of g.list) this._set(e.tr, part, left * sw * gw * e.w);
    }
    if (parts === FAR_PARTS && this._hadHands) { this._hadHands = false; for (const t of [...this.over, ...this.base, this.idle, ...g.list.map(e => e.tr)]) for (const p of ['handL', 'handR']) if (t.acts[p]?.isRunning()) t.acts[p].stop(); } else if (parts === PARTS) this._hadHands = true;
    this.mixer.update(0);
    this._post(dt);
    for (const b of this.rig.list) b.updateMatrix();
  }

  // -------------------------------------------------------------- canlılık: soluk, bakış, yüz, tutuş, erişme
  _post(dt) {
    const c = this.chain; if (!c.ok) return;
    const near = this.level === 'near', T = this.touch, K = this.look;
    c.update(); if (this.riding) rideBody(this, dt);
    // soluk alma: göğüs hafifçe açılır, omuzlar kalkar
    this.breath += dt * this.breathRate * (1 + Math.min(1.4, Math.abs(this.speed) * 0.35)) * Math.PI * 2;
    if (near) {
      const s = Math.sin(this.breath), sp2 = c.b[4]; T.mark(sp2);
      _q.setFromAxisAngle(_ax.set(1, 0, 0).applyQuaternion(_oq.copy(c.q[4]).multiply(this._inv(4))), -0.011 * s); turn(sp2, c.q[3], _q);
      for (const b of this.clav) if (b) { T.mark(b); }
      c.update(4);
      const up = 0.012 * s; for (let i = 0; i < 2; i++) { const b = this.clav[i]; if (!b) continue; _q.setFromAxisAngle(_ax.set(0, 0, 1).applyQuaternion(_oq.copy(c.q[5]).multiply(this._inv(5))), i ? -up : up); turn(b, c.q[5], _q); }
    }
    this._gaze(dt, near); if (this.riding) rideLimbs(this);
    if (near) { this._grip(dt); this._reachHands(); this.face.lid = this._lid || 0; this.face.update(dt); }
  }
  /** Zincirdeki kemiğin bağlama duruşundaki model dönüşünün tersi. */
  _inv(i) { if (!this._binv) this._binv = this.chain.names.map(n => (this.rig.bind.get(n) || new THREE.Quaternion()).clone().invert()); return this._binv[i]; }
  _gaze(dt, near) {
    const K = this.look, c = this.chain, T = this.touch, t = K.target;
    let ty = 0, tp = 0, want = 0, dist = 3;
    // başın animasyondaki yönü (model uzayı)
    const hq = _oq.copy(c.q[6]).multiply(this.headBindInv), f = _d.set(0, 0, 1).applyQuaternion(hq), ay = Math.atan2(f.x, f.z), ap = Math.asin(clamp(f.y, -1, 1));
    if (t) {
      const w = t.isVector3 ? _v.copy(t) : t.isObject3D ? (t.userData?.human ? _v.copy(t.userData.human.eyeWorld()) : _v.setFromMatrixPosition(t.matrixWorld)) : t.x !== undefined ? _v.set(t.x, t.y ?? 1.6, t.z) : null;
      if (w) {
        this.obj.updateWorldMatrix(true, false); _m4.copy(this.obj.matrixWorld).invert(); w.applyMatrix4(_m4).multiplyScalar(1 / this.scale);
        const e = _v2.copy(this.eyeInHead).applyQuaternion(c.q[6]).add(c.p[6]); w.sub(e);
        ty = Math.atan2(w.x, w.z); tp = Math.atan2(w.y, Math.hypot(w.x, w.z)); dist = Math.max(0.35, w.length()); want = Math.abs(ty) < 115 * D2R ? 1 : 0;
      }
    }
    let lock = 0; for (const o of this.over) { const l = HEAD_LOCK[o.name]; if (l) lock = Math.max(lock, l * ease(o.w)); } if (lock > 0.95) want = 0;
    // konuşurken arada bir bakışını kaçırır, dinlerken gözlerin arasında gezinir
    K.sac -= dt;
    if (K.sac <= 0) {
      K.sac = 0.5 + this.rnd() * (want ? 1.7 : 2.6); const s = want ? 0.022 : 0.10; K.sx = (this.rnd() - 0.5) * 2 * s; K.sp = (this.rnd() - 0.5) * s;
      if (want && this.talking && this.rnd() < 0.2) { K.away = 0.5 + this.rnd() * 0.7; K.ax = (this.rnd() < 0.5 ? -1 : 1) * (0.22 + this.rnd() * 0.2); K.ap = (this.rnd() - 0.35) * 0.22; if (this.rnd() < 0.5) this.face.doBlink(); }
    }
    if (K.away > 0) { K.away -= dt; ty += K.ax; tp += K.ap; }
    K.w += (want - K.w) * (1 - Math.exp(-dt * 4)); if (K.w < 0.002 && !want) K.w = 0;
    // başın eklenecek dönüşü: hedef yön ile animasyondaki yön arasındaki farkın payı; sınırlar insan boynu
    const dy = want ? clamp(wrap(ty - ay), -78 * D2R, 78 * D2R) * (1 - lock) : 0, dp = want ? clamp(tp - ap, -38 * D2R, 32 * D2R) * (1 - lock) : 0;
    const share = Math.abs(dy) < 0.10 ? 0.55 : 0.82;
    const n = Math.max(1, Math.ceil(dt / 0.02)), h = dt / n; let sv = K.sv || 0;
    for (let i = 0; i < n; i++) {
      let a = (dy * share - K.yaw) * 42 - 13 * K.vy; K.vy += a * h; K.yaw += K.vy * h;
      a = (dp * 0.72 - K.pitch) * 42 - 13 * K.vp; K.vp += a * h; K.pitch += K.vp * h;
      a = (clamp(dy, -60 * D2R, 60 * D2R) * 0.24 - K.sy) * 12 - 7 * sv; sv += a * h; K.sy += sv * h;
    }
    K.sv = sv;
    // konuşurken küçük baş vurguları
    const tk = near && this.talking ? this.face.level : 0; this._nod = (this._nod || 0) + (tk - (this._nod || 0)) * (1 - Math.exp(-dt * 7));
    this._nt = (this._nt || 0) + dt; const ny = Math.sin(this._nt * 1.9 + this.seed % 7) * 0.030 * this._nod, np = Math.sin(this._nt * 3.7) * 0.022 * this._nod - 0.02 * this._nod;
    const yaw = clamp(K.yaw, -80 * D2R, 80 * D2R) + ny, pitch = K.pitch + np;
    if (Math.abs(yaw) + Math.abs(pitch) + Math.abs(K.sy) > 1e-4) {
      const sp1 = c.b[3], sp2 = c.b[4], neck = c.b[5], head = c.b[6];
      const sy = clamp(K.sy, -22 * D2R, 22 * D2R), rest = yaw - sy;
      T.mark(sp1); T.mark(sp2); T.mark(neck); T.mark(head); for (const b of this.clav) if (b) T.mark(b);
      if (Math.abs(sy) > 1e-4) { turn(sp1, c.q[2], yawPitch(_q, sy * 0.4, 0)); c.update(3); turn(sp2, c.q[3], yawPitch(_q, sy * 0.6, 0)); c.update(4); }
      _oq.copy(neck.quaternion); turn(neck, c.q[4], yawPitch(_q, rest * 0.38, pitch * 0.35)); keepShoulders(neck, _oq, this.clav); c.update(5);
      turn(head, c.q[5], yawPitch(_q, rest * 0.62, pitch * 0.65)); c.update(6);
    }
    // gözler: hedefe tam olarak, ama göz çukurunun izin verdiği kadar; hedef yoksa başın baktığı yöne, küçük kaçamaklarla
    if (!near || !this.eyes[0]) return;
    const hi = _oq.copy(c.q[6]).multiply(this.headBindInv).invert();
    let gy = 0, gp = 0;
    if (want) { _d.set(Math.sin(ty) * Math.cos(tp), Math.sin(tp), Math.cos(ty) * Math.cos(tp)).applyQuaternion(hi); gy = Math.atan2(_d.x, _d.z); gp = Math.asin(clamp(_d.y, -1, 1)); }
    gy = clamp(gy + K.sx, -30 * D2R, 30 * D2R); gp = clamp(gp + K.sp, -20 * D2R, 16 * D2R);
    if (Math.hypot(gy - K.eyeY, gp - K.eyeP) > 0.35) this.face.doBlink();       // büyük bakış atlamasında göz kırpılır
    const e = 1 - Math.exp(-dt * 26); K.eyeY += (gy - K.eyeY) * e; K.eyeP += (gp - K.eyeP) * e;
    for (let i = 0; i < 2; i++) {
      const o = this.eyes[i]; if (!o) continue; T.mark(o.b);
      const verge = want ? Math.atan((i ? 1 : -1) * 0.032 / dist) : 0;           // iki göz yakındaki noktada birleşir (sol göz +X'te)
      yawPitch(_q, K.eyeY + verge, K.eyeP);
      // yerel: H0⁻¹ · R · H0 · q0
      _q2.copy(this.headBindInv).multiply(_q).multiply(this.headBind); o.b.quaternion.copy(o.q0).premultiply(_q2);
    }
    this._lid = K.eyeP < 0 ? Math.min(0.5, -K.eyeP * 1.25) : 0;
  }
  _grip(dt) {
    for (const h of ['left', 'right']) {
      const s = this.held[h], l = this.loose?.[h];
      if (s) { s.w = Math.min(1, s.w + dt * 5); gripPose(this, s.grip, h, s.w); }
      else if (l) { l.w -= dt * 4; if (l.w <= 0) this.loose[h] = null; else gripPose(this, l.grip, h, l.w); }
    }
  }
  _reachHands() {
    for (const h of ['left', 'right']) {
      const s = this.reachTo[h]; if (!s || s.w <= 0) continue;
      const S = h === 'left' ? 'L' : 'R', r = this.rig, cl = r.bone(`Bip01_${S}_Clavicle`), up = r.bone(`Bip01_${S}_UpperArm`), fo = r.bone(`Bip01_${S}_Forearm`), ha = r.bone(`Bip01_${S}_Hand`);
      if (!ha) continue; const c = this.chain; for (const b of [up, fo, ha]) this.touch.mark(b);
      const cp = _v2.copy(cl.position).applyQuaternion(c.q[5]).add(c.p[5]), cq = _q.copy(c.q[5]).multiply(cl.quaternion);
      this.obj.updateWorldMatrix(true, false); _m4.copy(this.obj.matrixWorld).invert(); const w = ease(s.w);
      if (s.node) { s.node.updateWorldMatrix(true, false); _m4.multiply(s.node.matrixWorld).decompose(_d, s.q, _v); s.q.multiply(s.mq); _d.multiplyScalar(1 / this.scale).sub(_v.copy(s.mp).applyQuaternion(s.q)); }
      else _d.copy(s.p).applyMatrix4(_m4).multiplyScalar(1 / this.scale);
      if (s.arc && w < 1) _d.y += s.arc * Math.sin(Math.PI * w) / w;
      reach(up, fo, ha, cp.clone(), cq.clone(), _d, w, s.q, s.swivel);
    }
  }
  /** Göz noktasının dünyadaki yeri (birinci şahıs kamera, göz teması). */
  eyeWorld(out = new THREE.Vector3()) {
    if (!this.chain?.ok) return out.copy(this.eye).add(this.obj.position);
    out.copy(this.eyeInHead).applyQuaternion(this.chain.q[6]).add(this.chain.p[6]).multiplyScalar(this.scale);
    return out.applyMatrix4(this.obj.matrixWorld);
  }
  /** Ağzın (iki dudağın arası) dünyadaki yeri; dir verilirse yüzün baktığı yön (birim) ona yazılır. */
  mouthWorld(out = new THREE.Vector3(), dir = null) {
    if (!this.chain?.ok || !this.mouthInHead) { this.eyeWorld(out); out.y -= 0.07; dir?.set(Math.sin(this.obj.rotation.y), 0, Math.cos(this.obj.rotation.y)); return out; }
    dir?.set(0, 0, 1).applyQuaternion(this.headBindInv).applyQuaternion(this.chain.q[6]).transformDirection(this.obj.matrixWorld);
    return out.copy(this.mouthInHead).applyQuaternion(this.chain.q[6]).add(this.chain.p[6]).multiplyScalar(this.scale).applyMatrix4(this.obj.matrixWorld);
  }
  bone(name) { return this.rig.bone('Bip01_' + name.replace(/ /g, '_')); }

  dispose() {
    if (this.dead) return; this.dead = true; SYS.all.delete(this); SYS.seen.delete(this);
    for (const h of ['left', 'right']) if (this.held[h]) this._drop(h);
    if (this.mixer) { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.rig.root); }
    this.obj.parent?.remove(this.obj); this.rig.dispose(); if (this.lib) dropClips(this.lib); this.lib = null; this.loaded = false;
  }
}

/** Sözleşme: bir insan üretir. id: js/gfx/human/cast.js içindeki ad ('elise', ...) ya da avatar dosyasının adı ('male_adult_01'). */
export function createHuman(id, opts = {}) { return new Human(id, opts); }
