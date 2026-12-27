// Sokak kalabalığı için gerçek insanlar: js/world/city_people.js'in beklediği arayüz (randomLook, makePerson), js/gfx/human üstünde.
// Kutu ve silindirden yapılmış eski kişilerin (js/gfx/people.js) yerine geçer; yürüyüş, bank, sıra ve bisiklet düzeni city_people'da kalır.
//
//   buildCity(veri, { quality, people: streetPeople({ camera: () => E.camera, world: () => E.world }) })
//
// camera: yakın / uzak model seçimi için kamera. world: sahne; oturakları (city_people oturanı bank sanıp yana kaydırır, tek kişilik sandalyede burada
// düzeltilir) ve walkable'ı (yana kayan kişi duvara girmesin) kullanılır. Verilmezse o iki düzeltme yapılmaz.
// Aynı on kişi başka giysi renkleriyle çoğalır (cast.js "looks"); aynı görünüş, deste bitmeden ikinci kez gelmez.
import * as THREE from '../../three.js';
import { createHuman, humansNear, CAST, CITY_BIKE } from './index.js';
import { loadProp, dropProp } from './props.js';

/** Sokakta kullanılan bedenler. Adı olan üç kişi (Élise, Bastien, Marta) burada yoktur: ikizleri dolaşmasın. */
export const STREET = Object.keys(CAST).filter(k => CAST[k].street);

const _v = new THREE.Vector3(), _q = new THREE.Quaternion(), REAL_Z = -0.28, _near = [], clamp = (v, a, b) => Math.min(b, Math.max(a, v));

class Passer {
  constructor(look, env) {
    this.env = env; this.obj = new THREE.Group(); this.obj.name = 'sokakta'; this.wear(look);
    this.anim = ''; this.seatHeight = 0.45; this.straddle = 0.26; this.props = {}; this.item = null; this.at = new THREE.Vector3(1e9, 0, 0); this.t = look.seed % 7; this.eye = 0; this.dead = false; this.vx = 0; this.drift = 0; this.lane = -0.18 + ((this.look.seed % 101) / 101 - 0.5) * 0.5;
  }
  get height() { return this.h.height; }
  wear(look) {
    this.h?.dispose(); this.look = look; const h = this.h = createHuman(look.id, { seed: look.seed, look: look.dress, scale: look.scale, nested: true, paced: true, maxDist: 115 }); this.obj.add(h.obj); h.ready.catch(() => {}); this.near = undefined;
  }
  setProp(name, on) { if (!!on === !!this.props[name]) return; this.props[name] = !!on; if (this.anim) { const a = this.anim; this.anim = ''; this.setAnim(a); } }
  setAnim(name) {
    if (name === this.anim) return; if (name === 'ride' && CAST[this.look.id].ride) this.wear({ ...this.look, id: CAST[this.look.id].ride });      // dar etekle bisiklete binilmez: yerine başkası biner
    const h = this.h, was = this.anim; this.anim = name; h.stop(null, 0.3); h.setLook(null); this.at.x = 1e9;
    if (was === 'ride' && name !== 'ride') { h.ride(null); h.obj.position.set(0, 0, 0); }
    if (/^sit/.test(was) && !/^sit/.test(name)) { h.setPose('stand', { fade: 0 }); h.obj.position.set(0, 0, 0); h.obj.rotation.y = 0; this.reserve(null); }
    const phone = this.props.phone, call = this.props.backpack && this.look.seed % 2;
    if (name === 'walk') this.use(call ? 'phone_ear' : null, 'phone_talk');
    else if (name === 'idle') this.use(phone ? 'phone' : null, 'phone_text');
    else if (name === 'talk') this.use('phone_ear', 'phone_talk');
    else if (name === 'sit_drink') this.use('phone', 'phone_text');            // içecek modeli yemek ekibinindir: elinde boş hareket yapmasın diye telefona bakar
    else if (name === 'film') this.use('camera', null);
    else this.use(null);
    if (name === 'ride') { h.ride(true); this.real = false; }
    this.next = 1 + this.look.seed % 5;
  }
  /** Eldeki eşya ve onunla oynayan klip; eşya inene kadar eller boş durur. */
  use(kind, clip = null) {
    const want = kind || null; if (this.item?.kind === want) { if (want && clip) this.h.play(clip, { loop: true, fade: 0.5, slot: 'act' }); return; }
    if (this.item) { this.h.hold(null, 'right'); dropProp(this.item.o); this.item = null; }
    if (!want) return; const it = this.item = { kind: want, o: null };
    loadProp(want).then(o => { if (this.dead || this.item !== it) return dropProp(o); it.o = o; this.h.hold(o, 'right', want); if (clip) this.h.play(clip, { loop: true, fade: 0.5, slot: 'act' }); }).catch(() => {});
  }
  /** Oturan kişi: bankta city_people'ın verdiği yerde, tek kişilik sandalyede sandalyenin ortasında ve masa duruşunda. city_people onu seçtiği oturağın tam 0,55 m yanına, oturağın baktığı yöne koyar: oturak buradan bulunur (en yakın sandalye değil; o başkasınınki olabilir). */
  settle() {
    const o = this.obj, p = o.position, s = Math.sin(o.rotation.y), c = Math.cos(o.rotation.y); let x = 0, z = 0, y = this.seatHeight, chair = false, best = 0.15, seat = null;
    this.vx = 0; this.reserve(null); for (const q of this.env.seats?.() || this.env.world?.()?.seats || []) { const dx = q.x - p.x, dz = q.z - p.z; if (Math.abs(dx) > 0.8 || Math.abs(dz) > 0.8) continue; const lx = dx * c - dz * s, lz = dx * s + dz * c, a = q.rot - o.rotation.y, d = Math.abs(Math.abs(lx) - 0.55) + Math.abs(lz) + Math.abs(Math.atan2(Math.sin(a), Math.cos(a))); if (d < best) { best = d; seat = q; chair = /teras|chair|sandalye/i.test(q.id || ''); if (chair) { x = lx; z = lz; y = q.y - p.y; } else { x = z = 0; y = this.seatHeight; } } }
    this.reserve(seat);
    this.h.sit({ x, y, z, rot: 0, floor: 0 }, { instant: true, table: chair });
  }
  /** Oturduğu yer oyuncuya önerilmez (world.seats listesinden çıkar); kalkınca, başka yere geçince ya da bırakılınca geri konur. */
  reserve(q) {
    if (this.seat) { this.seat.list.push(this.seat.q); this.seat = null; }
    const list = q && (this.env.seats?.() || this.env.world?.()?.seats), i = list ? list.indexOf(q) : -1; if (i >= 0) { list.splice(i, 1); this.seat = { list, q }; }
  }
  /**
   * Yana kayma: city_people herkesi sokağın iki çizgisinden birinde yürütür, karşılaşanlar iç içe geçer. Kişi yürürken yolundaki kişilere, oyuncuya ve
   * kendi şeridine göre en çok 0,9 m yana açılır; ayağı kaymasın diye gövdesini gerçekten gittiği yöne çevirir.
   */
  aside(dt, speed, cam) {
    const o = this.obj, H = this.h.obj, s = Math.sin(o.rotation.y), c = Math.cos(o.rotation.y), x0 = H.position.x, px = o.position.x + x0 * c, pz = o.position.z - x0 * s; let want = this.lane, push = 0;
    // kişiyi dışarıdan yana götüren varsa (js/world/traffic_people.js duran arabanın çevresinden dolaştırır) ayaklar yine gidilen yöne basar
    const mx = o.position.x - this.ox, mz = o.position.z - this.oz; this.ox = o.position.x; this.oz = o.position.z;
    this.drift += ((dt > 0 && Math.hypot(mx, mz) < 4 * dt + 0.02 ? clamp((mx * c - mz * s) / dt, -1.6, 1.6) : 0) - this.drift) * Math.min(1, dt * 6);
    const from = (x, z, w, yaw, tie) => {
      const dx = x - px, dz = z - pz, al = dx * s + dz * c, la = dx * c - dz * s; if (al < -0.4 || al > 2.6 || Math.abs(la) > w) return;
      const same = yaw !== undefined && Math.cos(yaw - o.rotation.y) > 0.3;                    // aynı yöne gidenler ayrı yanlara, karşıdan gelenler kendi sağına açılır
      push += (Math.abs(la) < 0.12 ? (same && tie ? 1 : -1) : -Math.sign(la)) * (w - Math.abs(la)) * (al > 1.6 ? 0.6 : 1);
    };
    for (const q of humansNear(px, pz, 2.7, _near)) if (q !== this.h && !q.riding) from(q.at.x, q.at.z, q.seated ? 0.6 : 0.78, q.opts.nested ? q.obj.parent.rotation.y : q.obj.rotation.y, this.h.seed > q.seed);
    if (cam) from(cam.matrixWorld.elements[12], cam.matrixWorld.elements[14], 0.8);
    if (push) want = clamp(x0 + push, -0.9, 0.9);
    const W = this.env.world?.()?.walkable; if (W) { const k = x0 + Math.sign(want - x0) * 0.3; if (!W(o.position.x + k * c, o.position.z - k * s)) want = Math.abs(x0) < 0.05 ? x0 : 0; }
    this.vx += (clamp((want - x0) * 2.4, -0.55, 0.55) - this.vx) * Math.min(1, dt * 5); H.position.x = x0 + this.vx * dt; H.rotation.y = Math.atan2(this.vx + this.drift, Math.max(0.6, speed));
  }
  update(dt, speed = 0) {
    const h = this.h, a = this.anim, cam = this.env.camera?.() || null; this.t += dt;
    if (/^sit/.test(a) && this.at.distanceToSquared(this.obj.position) > 1e-6) { this.at.copy(this.obj.position); this.settle(); }
    if (a === 'ride') {      // çağıran kişiyi seleye koyar, bisiklet yatınca onu da yatırır; bizim sürüş duruşumuz bisikletin yerdeki orijinine göredir. Selenin yeri hangi bisiklet olduğunu söyler.
      const o = this.obj, real = Math.abs(o.position.z - REAL_Z) < 0.02; h.obj.position.copy(o.position).applyQuaternion(_q.copy(o.quaternion).invert()).negate(); h.obj.rotation.y = 0;
      if (real !== this.real) { this.real = real; h.ride(real ? CITY_BIKE : true); }
    }
    if (a === 'walk' || a === 'run') { if (speed > 0) this.aside(dt, speed, cam); else this.drift = 0; } else { this.vx = this.drift = 0; if (a !== 'ride' && !h.seated) h.obj.rotation.y *= Math.max(0, 1 - 5 * dt); }
    h.forced = a === 'ride' ? speed || 0 : (a === 'walk' || a === 'run') && speed > 0 ? Math.hypot(speed, this.vx + this.drift) : 0;
    // arada bir küçük bir iş: el sallama, fotoğraf, yukarı bakma; yanından geçen oyuncuya kısa bir bakış
    if (h.level && (this.next -= dt) <= 0) {
      this.next = 7 + this.look.seed % 5;
      if (a === 'wave') h.play('wave', { slot: 'act', loop: false }); else if (a === 'film' && this.item?.o) h.play('take_picture', { slot: 'act', loop: false, fade: 0.5 });
      else if (a === 'look_up') { h.obj.updateWorldMatrix(true, false); _v.set(((this.look.seed % 9) - 4) * 1.2, 14, 22).applyMatrix4(h.obj.matrixWorld); h.setLook({ x: _v.x, y: _v.y, z: _v.z }); }
      else if (cam && h.dist < 6 && a !== 'ride' && !this.item && this.eye <= 0) { this.eye = 1.1; h.setLook(cam); }
    }
    if (this.eye > 0 && (this.eye -= dt) <= 0) h.setLook(null);
    h.update(dt, cam);
    const near = h.dist < 38; if (near !== this.near) { this.near = near; h.rig.setShadows(near); }
  }
  dispose() { if (this.dead) return; this.dead = true; this.reserve(null); if (this.item) { this.h.hold(null, 'right'); dropProp(this.item.o); this.item = null; } this.h.dispose(); this.obj.removeFromParent(); }
}

/** js/gfx/people.js ile aynı iki işlev. randomLook(r): r 0..1 arası sayı veren işlev; sıradaki görünüşü desteden çeker. */
export function streetPeople(env = {}) {
  const ids = env.cast || STREET; let deck = [], n = 0;
  const deal = r => {
    // her tur: bütün bedenler birer kez, giysisi dönüşümlü; böylece yan yana iki aynı yüz seyrek kalır
    if (!deck.length) { deck = ids.map(id => ({ id, r: r() })).sort((a, b) => a.r - b.r).map(o => o.id); n++; }
    const id = deck.pop(), looks = CAST[id].looks?.length || 0;
    return { id, dress: looks ? (n - 1 + ids.indexOf(id)) % (looks + 1) : 0, seed: 1 + Math.floor(r() * 99991), scale: 0.965 + r() * 0.06 };
  };
  return { real: true, randomLook: (r = Math.random) => deal(r), makePerson: (look = deal(Math.random)) => new Passer(look, env) };
}
