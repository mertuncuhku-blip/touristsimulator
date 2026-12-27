// Adı ve işi olan kişiler: rehber Bastien, gezgin Marta (tekerlekli bavuluyla), teras konukları. Veri: js/data/actors.js; beden: js/gfx/human/.
//
//   initActors();                    // js/main.js, E.hooks.scene atandıktan sonra bir kez: sahne kurulunca o sahnenin kişilerini yerleştirir
//   E.world.actors                   // [{ id, role, profile, human, position, state, busy, talkRadius, hold(on), say(metin, { chat }), update(dt, ctx) }]
//   const a = placeActor(world, { id, human, profile, role, routine: 'stand', at: { x, z, yaw }, ... });      // başka bir ekibin kendi sahnesine kişi
//
// Kişiler dünyanın kendi update'iyle yaşar (world.update sarılır): dünya güncellenmiyorsa (oyuncu içerideyken sokak) onlar da durur, dünya
// bırakılınca bırakılırlar. Davranışlar birer üreteçtir (function*), her karede bir adım: sohbet (hold) ya da oyuncunun yaklaşıp durması
// davranışı bekletir, sonra kaldığı yerden sürer. Sohbet (js/game/talk.js): hold(true) -> durur, döner; say(metin, { chat: true }) -> el kol.
import * as THREE from '../three.js';
import { E } from './engine.js';
import { G } from './state.js';
import { createHuman, humansNear } from '../gfx/human/index.js';
import { loadProp, dropProp } from '../gfx/human/props.js';
import { ACTORS } from '../data/actors.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (v, a, b) => Math.min(b, Math.max(a, v)), smooth = t => t * t * (3 - 2 * t);
const GREET = { near: 2.5, far: 3.3, wait: 0.45, stay: 11, again: 180, cool: 22 };      // oyuncu bu kadar yaklaşıp durunca dönüp bakar; selamı en çok üç dakikada bir
const LEVEL = { low: 0, medium: 1, high: 2 };

// ---------------------------------------------------------------- yürünür zemin: bedenin sığması, düz çizgi, engel çevresinden yol
class Ground {
  constructor(w) { this.w = w; }
  free(x, z) { const n = this.w.nav; if (!n) return true; const i = Math.floor((x - n.ox) / n.cell), j = Math.floor((z - n.oz) / n.cell); return i >= 0 && j >= 0 && i < n.w && j < n.h && n.data[j * n.w + i] === 0; }
  fits(x, z, r = 0.22) { if (!this.free(x, z)) return false; for (const [a, b] of [[r, 0], [-r, 0], [0, r], [0, -r]]) if (!this.free(x + a, z + b)) return false; return true; }
  y(x, z) { return this.w.heightAt?.(x, z) ?? 0; }
  clear(ax, az, bx, bz) { const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.2); for (let k = 1; k < n; k++) if (!this.fits(ax + (bx - ax) * k / n, az + (bz - az) * k / n)) return false; return true; }
  /** Doğru parçası verilen yükseklikten aşağı iniyor mu (kaldırımdan yola). */
  dips(ax, az, bx, bz, low) { const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.3); for (let k = 1; k < n; k++) if (this.y(ax + (bx - ax) * k / n, az + (bz - az) * k / n) < low) return true; return false; }
  /** (ax, az) noktasından (bx, bz) noktasına [[x, z], ...]; yol yoksa null. Düz çizgi açıksa odur; engelin çevresinden dolaşırken iki uç da kaldırımdaysa yola inmek pahalıdır. */
  path(ax, az, bx, bz) {
    if (!this.w.nav || this.clear(ax, az, bx, bz)) return [[bx, bz]];
    const s = Math.max(0.25, this.w.nav.cell), m = 12, x0 = Math.min(ax, bx) - m, z0 = Math.min(az, bz) - m, W = Math.ceil((Math.abs(bx - ax) + 2 * m) / s), H = Math.ceil((Math.abs(bz - az) + 2 * m) / s);
    if (W * H > 60000) return null;
    const N = W * H, ok = new Int8Array(N), g = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), done = new Uint8Array(N), X = i => x0 + (i % W + 0.5) * s, Z = i => z0 + (Math.floor(i / W) + 0.5) * s;
    const fit = i => ok[i] || (ok[i] = this.fits(X(i), Z(i)) ? 1 : -1), id = (x, z) => clamp(Math.floor((z - z0) / s), 0, H - 1) * W + clamp(Math.floor((x - x0) / s), 0, W - 1);
    const a = id(ax, az), b = id(bx, bz), hp = [], put = (i, f) => { hp.push([f, i]); let k = hp.length - 1; while (k) { const p = (k - 1) >> 1; if (hp[p][0] <= hp[k][0]) break; [hp[p], hp[k]] = [hp[k], hp[p]]; k = p; } };
    const pop = () => { const t = hp[0], l = hp.pop(); if (hp.length) { hp[0] = l; let k = 0; for (; ;) { const c = 2 * k + 1; let q = k; if (c < hp.length && hp[c][0] < hp[q][0]) q = c; if (c + 1 < hp.length && hp[c + 1][0] < hp[q][0]) q = c + 1; if (q === k) break; [hp[q], hp[k]] = [hp[k], hp[q]]; k = q; } } return t[1]; };
    const low = Math.min(this.y(ax, az), this.y(bx, bz)) - 0.06, deep = new Int8Array(N), down = i => (deep[i] || (deep[i] = this.y(X(i), Z(i)) < low ? 1 : -1)) > 0;
    g[a] = 0; put(a, 0); ok[a] = ok[b] = 1;
    while (hp.length) {
      const c = pop(); if (c === b) break; if (done[c]) continue; done[c] = 1; const i = c % W, j = (c - i) / W;
      for (let k = 0; k < 8; k++) {
        const di = [1, -1, 0, 0, 1, 1, -1, -1][k], dj = [0, 0, 1, -1, 1, -1, 1, -1][k], u = i + di, v = j + dj; if (u < 0 || v < 0 || u >= W || v >= H) continue;
        const e = v * W + u; if (done[e] || fit(e) < 0 || (k > 3 && (fit(j * W + u) < 0 || fit(v * W + i) < 0))) continue;
        const f = g[c] + (k > 3 ? 1.414 : 1) * s * (down(e) ? 8 : 1); if (f < g[e]) { g[e] = f; from[e] = c; put(e, f + Math.hypot(X(e) - X(b), Z(e) - Z(b))); }
      }
    }
    if (from[b] < 0) return null;
    const pts = []; for (let i = b; i !== a; i = from[i]) pts.push([X(i), Z(i), down(i)]); pts.reverse(); pts[pts.length - 1] = [bx, bz, false];
    const okay = (x, z, i, k) => this.clear(x, z, pts[k][0], pts[k][1]) && (pts.slice(i + 1, k).some(q => q[2]) || !this.dips(x, z, pts[k][0], pts[k][1], low));
    const out = []; let px = ax, pz = az, i = -1; while (i < pts.length - 1) { let k = pts.length - 1; while (k > i + 1 && !okay(px, pz, i, k)) k--; out.push(pts[k]); [px, pz] = pts[k]; i = k; }
    return out;
  }
}

// ---------------------------------------------------------------- konuşma balonu (sohbet penceresi dışındaki kısa sözler)
const CSS = `.ts-say{position:fixed;left:0;top:0;z-index:4;max-width:min(260px,64vw);padding:7px 11px 8px;border-radius:12px;background:rgba(241,244,246,.96);color:#131C33;font:500 15px/1.3 var(--f-body,system-ui,sans-serif);
box-shadow:0 4px 14px rgba(10,16,35,.28);pointer-events:none;opacity:0;transition:opacity .18s;will-change:transform}.ts-say b{display:block;font:700 12px/1.2 var(--f-body,system-ui,sans-serif);color:#8E1B2E;margin-bottom:1px}
.ts-say.side::after{display:none}.ts-say::after{content:"";position:absolute;left:50%;bottom:-7px;margin-left:-7px;border:7px solid transparent;border-bottom:0;border-top-color:rgba(241,244,246,.96)}`;
const _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _g = new THREE.Vector3(), _v = new THREE.Vector3(), _m = new THREE.Matrix4(), ease = k => k * k * (3 - 2 * k);
class Balloon {
  constructor(a, text, sec) {
    if (!document.getElementById('ts-say-css')) { const s = document.createElement('style'); s.id = 'ts-say-css'; s.textContent = CSS; document.head.append(s); }
    this.a = a; this.t = sec; const e = this.el = document.createElement('div'); e.className = 'ts-say'; e.setAttribute('role', 'status'); if (a.profile?.name) { const b = document.createElement('b'); b.textContent = a.profile.name; e.append(b); } e.append(text); document.body.append(e);
  }
  update(dt, c) {
    this.t -= dt; const h = this.a.human, cam = c.camera, w = innerWidth, H = innerHeight, e = this.el; h.eyeWorld(_p); _g.copy(_p); _p.y += 0.30; _p.project(cam); _g.project(cam);
    const on = this.t > 0 && c.live && _p.z < 1 && this.a.dist < 12 && Math.abs(_p.x) < 1.05 && !document.getElementById('hud')?.classList.contains('pk-on');
    e.style.opacity = on ? 1 : 0;
    if (on) {
      if (!this.w) { this.w = e.offsetWidth; this.h = e.offsetHeight; } const hx = (_p.x * 0.5 + 0.5) * w, top = (0.5 - _p.y * 0.5) * H, eye = (0.5 - _g.y * 0.5) * H, wide = this.w / 2 + 6; let x = clamp(hx, wide, w - wide), y = top - 8;
      const beside = y - this.h < 10; if (beside) { const k = (eye - top) * 0.62 + this.w / 2 + 14, sd = hx < w / 2 ? 1 : -1; x = clamp(hx + sd * k, wide, w - wide); y = clamp(eye + this.h / 2, this.h + 10, H - 10);      // başın üstünde yer yoksa yanında; orada da yoksa çenenin altında
        if (Math.abs(x - hx) < k - 12) { x = clamp(hx, wide, w - wide); y = Math.min(eye + (eye - top) * 0.85 + this.h, H - 10); } }
      e.classList.toggle('side', beside); e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
    }
    if (this.t < -0.3) { this.el.remove(); return false; } return true;
  }
}

// ---------------------------------------------------------------- tekerlekli bavul
// Bavul bir çubuktur: ön tekerleri yerde (W), tutamağı elde. Durağandan kalkarken önce olduğu yerde öne eğilir (tutamak eli izler, el
// tutamakla birlikte iner), yatınca tekerler elin arkasından sürüklenir; böylece köşelerde geriden gelir.
const CASE = { h: 1.045, back: 0.11, carry: { x: -0.26, y: 0.84, z: -0.17 } };
CASE.L = Math.hypot(CASE.h, CASE.back); CASE.rest = Math.atan2(CASE.back, CASE.h);
class Trolley {
  constructor(crew) {
    this.crew = crew; this.obj = new THREE.Group(); this.obj.name = 'bavul'; this.obj.rotation.order = 'YXZ'; crew.group.add(this.obj); this.x = this.z = 0; this.yaw = 0; this.a = -CASE.rest; this.y = 0; this.mode = 'stand'; this.k = 0; this.dead = false;
    loadProp('suitcase').then(o => { if (this.dead) return dropProp(o); this.prop = o; this.obj.add(o); }).catch(e => console.warn('bavul:', e.message));
  }
  /** Bavulu dik durdurur; (x, z) gövdesinin ortası. */
  stand(x, z, yaw) { this.x = x + Math.sin(yaw) * CASE.back; this.z = z + Math.cos(yaw) * CASE.back; this.yaw = yaw; this.a = -CASE.rest; this.mode = 'stand'; this.y = this.crew.ground.y(x, z); this.pose(); }
  get cx() { return this.x - Math.sin(this.yaw) * CASE.back; } get cz() { return this.z - Math.cos(this.yaw) * CASE.back; }
  /** Tutamağın dünyadaki yeri. */
  grip(out) { const d = Math.sin(this.a) * CASE.L; return out.set(this.x + Math.sin(this.yaw) * d, this.y + Math.cos(this.a) * CASE.L, this.z + Math.cos(this.yaw) * d); }
  pose() { const t = this.a + CASE.rest, s = Math.sin(this.yaw), c = Math.cos(this.yaw), b = CASE.back; this.obj.rotation.set(t, this.yaw, 0); this.obj.position.set(this.x - s * Math.cos(t) * b, this.y + Math.sin(t) * b, this.z - c * Math.cos(t) * b); }
  /** Çekerken: elin gövdeye göre yerinden bavulun yatıklığı ve tekerlerinin yeri. */
  follow(a, dt) {
    const o = a.human.obj, s = Math.sin(o.rotation.y), c = Math.cos(o.rotation.y), Q = CASE.carry; this.k = Math.min(1, this.k + dt / 0.5); this.grip(_g);
    let hx = o.position.x + Q.x * c + Q.z * s, hz = o.position.z - Q.x * s + Q.z * c; if (this.k < 1) { const k = smooth(this.k); hx = this.hx + (hx - this.hx) * k; hz = this.hz + (hz - this.hz) * k; }
    let dx = hx - this.x, dz = hz - this.z, D = Math.hypot(dx, dz); const lie = Math.acos(clamp(Q.y / CASE.L, 0, 1)), far = Math.sin(lie) * CASE.L;
    if (D > 0.16) { const w = wrap(Math.atan2(dx, dz) - this.yaw); this.yaw += Math.abs(w) < 0.04 || D >= far * 0.98 ? w : w * Math.min(1, dt * 9); }
    const f = dx * Math.sin(this.yaw) + dz * Math.cos(this.yaw); this.a = f >= far ? lie : Math.asin(clamp(f / CASE.L, -0.12, 0.98));
    if (f >= far) { this.x = hx - Math.sin(this.yaw) * far; this.z = hz - Math.cos(this.yaw) * far; }
    this.y = this.crew.ground.y(this.x, this.z); this.pose(); this.grip(_g); a.human.reach('right', _g, { time: 0.3 });
  }
  /** Elini tutamağa götürür, sonra çekmeye başlar. */
  *take(a) {
    const h = a.human; this.grip(_g); h.play('trolley_idle', { slot: 'case', loop: true, fade: 0.5, out: 0.6, mask: { armR: 1, handR: 1 } }); h.reach('right', _g, { time: 0.6 }); yield* a.wait(0.45); h.hold(null, 'right', 'trolley'); yield* a.wait(0.3);
    this.grip(_g); this.hx = _g.x; this.hz = _g.z; this.k = 0; this.mode = 'pull'; a.trolley = this;
  }
  /** Yanına (ya da verilen yere) dik bırakır. */
  *park(a, to) {
    const h = a.human, o = h.obj, s = Math.sin(o.rotation.y), c = Math.cos(o.rotation.y), t = to || { x: o.position.x - 0.38 * c + 0.04 * s, z: o.position.z + 0.38 * s + 0.04 * c, yaw: o.rotation.y }; a.trolley = null;
    const x0 = this.x, z0 = this.z, y0 = this.yaw, a0 = this.a, x1 = t.x + Math.sin(t.yaw) * CASE.back, z1 = t.z + Math.cos(t.yaw) * CASE.back, dy = wrap(t.yaw - y0); this.mode = 'park';
    for (let k = 0; k < 1;) { k = Math.min(1, k + a.dt / 1.1); const e = smooth(k); this.x = x0 + (x1 - x0) * e; this.z = z0 + (z1 - z0) * e; this.yaw = y0 + dy * e; this.a = a0 + (-CASE.rest - a0) * e; this.pose(); this.grip(_g); h.reach('right', _g, { time: 0.1 }); if (k < 1) yield; }
    yield* a.wait(0.25); this.drop(a);
  }
  drop(a) { const h = a.human; this.mode = 'stand'; a.trolley = null; h.hold(null, 'right'); h.reach('right', null, { time: 0.6 }); h.stop('case'); }
  dispose() { this.dead = true; if (this.prop) dropProp(this.prop); this.obj.removeFromParent(); }
}

// ---------------------------------------------------------------- bir kişi
class Actor {
  constructor(crew, d) {
    this.crew = crew; this.d = d; this.id = d.id; this.role = d.role || null; this.profile = d.profile || null; this.talkRadius = d.talkRadius || 2;
    const h = this.human = createHuman(d.human, { seed: d.seed, look: d.look, nearDist: d.nearDist, idle: d.idle }); this.position = h.obj.position; this.state = 'stand'; this.busy = false; this.hidden = false; this.dead = false;
    this.v = 0; this.pace = d.pace || 1.2; this.held = false; this.notice = null; this.cool = 4; this.near = 0; this.greeted = -1e9; this.known = false; this.away = 0; this.gl = 9; this.dt = 0; this.dist = 1e3; this.t = 0; this.side = 0; this.sorry = 0; this.block = 0; this.things = []; this.floor = 0;
    this._s = (d.seed || 1) * 16807 % 2147483647; crew.group.add(h.obj); if (this.profile) h.obj.userData.photo = { kind: 'npc', n: this.profile.name, id: this.id };
    const f = ROUTINES[d.routine || 'stand'] || ROUTINES.stand; this.brain = f(this, d); this.brain.next();       // ilk adım yalnızca yerleştirir
  }
  rnd(a = 0, b = 1) { this._s = (this._s * 48271) % 2147483647; return a + (b - a) * this._s / 2147483647; }
  yawTo(p) { return Math.atan2(p.x - this.position.x, p.z - this.position.z); }
  place(x, z, yaw) { const o = this.human.obj; o.position.set(x, this.crew.ground.y(x, z), z); if (yaw !== undefined) o.rotation.y = yaw; o.updateMatrixWorld(true); }

  // ---- sohbet sözleşmesi
  /** Sohbet başlarken durur ve oyuncuya döner; bitince işine kaldığı yerden devam eder. */
  hold(on) {
    if (this.held === !!on) return; this.held = !!on; const h = this.human;
    if (on) { this.notice = null; this.crew.hush(this); h.stop('act', 0.5); }
    else { h.setMood(null); this.cool = 40; this.greeted = this.t; this.rest = 1.1; h.play('nod', { slot: 'bye', loop: false }); }
  }
  /** Söyler. chat: metni ve ağzı sohbet penceresi yürütür, burada yalnızca el kol oynar. Süreyi (sn) döndürür. */
  say(text, { chat = false, gesture = true, sec } = {}) {
    const h = this.human; this.quiet = 0; if (gesture && !h.playing('talk')) h.gesture();
    if (chat) return 0; const s = h.speak(text); this.crew.balloon(this, text, sec || Math.max(2.8, s + 1.3)); return s;
  }

  // ---- her kare
  update(dt, c) {
    const h = this.human, p = this.position, P = c.player; this.dt = dt; this.c = c; this.t += dt; this.dist = Math.hypot(P.x - p.x, P.z - p.z); this.cool = Math.max(0, this.cool - dt); this.sorry = Math.max(0, this.sorry - dt);
    if (h.loaded) {
      if (h.playing('talk') && !h.talking && !this.held) { if ((this.quiet = (this.quiet || 0) + dt) > 0.5) h.stop('talk'); } else if (this.held && !h.talking) { if ((this.quiet = (this.quiet || 0) + dt) > 0.6) h.stop('talk'); } else this.quiet = 0;
      this.away = this.dist > 6 ? this.away + dt : 0; if (this.away > 15) this.known = false;
      if (this.held) this.listen(dt); else if (this.notice) this.greet(dt); else if (this.wants(dt)) { this.notice = { t: 0, said: false }; this.known = true; if (this.d.with) h.setTalking(false); h.setLook(c.camera); h.setMood({ smile: 0.42 }); } else if (this.rest > 0) { this.rest -= dt; this.coast(dt); } else { this.glance(dt); this.think(); }
      if (!h.seated && !h.inMotion) { const y = this.crew.ground.y(p.x, p.z); p.y += (y - p.y) * Math.min(1, dt * 12); }
      if (this.trolley) this.trolley.follow(this, dt);
    }
    h.update(dt, c.camera);
  }
  think() { if (!this.brain) return; try { if (this.brain.next().done) this.brain = null; } catch (e) { console.error('kişi:', this.id, e); this.brain = null; } }
  /** Oyuncu yaklaşıp durdu mu? */
  wants(dt) {
    const h = this.human, P = this.c.player; if (this.d.notice === false || this.d.routine === 'passer') return false; this.near = this.c.live && !P.moving && this.dist < GREET.near ? this.near + dt : 0;
    return this.near > GREET.wait && !this.known && !this.cool && !this.busy && !h.inMotion;
  }
  /** Selamlaştıktan sonra yanında kalan oyuncuya işini bırakmadan arada bir bakar. */
  glance(dt) {
    if (this.lookT > 0) { if ((this.lookT -= dt) <= 0) this.human.setLook(this.gaze || null); return; }
    const pass = this.d.routine === 'passer'; if (!(this.known || pass) || this.busy || !this.c.live || this.dist > 4 || (this.gl -= dt * (pass ? 6 : 1)) > 0) return;       // yoldan geçen durmaz, göz göze gelir
    this.gl = this.rnd(11, 24); this.lookT = this.rnd(1.3, 2.6); this.human.setLook(this.c.camera);
  }
  face(lim = 0.75) { const h = this.human; if (h.seated || h.inMotion || this.v > 0.05) return false; const a = wrap(this.yawTo(this.c.player) - h.obj.rotation.y); if (Math.abs(a) > lim) { h.turnTo(this.yawTo(this.c.player)); return false; } return true; }
  listen(dt) { this.state = 'talk'; this.coast(dt); this.face(0.9); }
  greet(dt) {
    const N = this.notice, h = this.human; N.t += dt; this.state = 'greet'; this.coast(dt); const ok = this.face();
    if (!N.said && N.t > 0.8 && (ok || h.seated)) {
      N.said = true; if (this.t - this.greeted > GREET.again) { this.greeted = this.t; if (this.profile?.greeting) { if (!h.seated && this.d.hello === 'wave' && !this.trolley) h.play('wave', { slot: 'act', loop: false }); this.say(this.profile.greeting, { gesture: h.seated || this.d.hello !== 'wave' }); } else h.play('nod', { slot: 'act', loop: false }); }
    }
    if (this.dist > GREET.far || N.t > (this.profile ? GREET.stay : 5)) { this.notice = null; this.cool = GREET.cool; this.rest = 0.5; h.setLook(this.gaze || null); h.setMood(null); }
  }

  // ---- yürüme
  ahead(s) { const o = this.human.obj, y = o.rotation.y; return [o.position.x + Math.sin(y) * s, o.position.z + Math.cos(y) * s]; }
  coast(dt) { if (this.v <= 0) return; this.v = Math.max(0, this.v - 2.4 * dt); const [x, z] = this.ahead(this.v * dt); if (this.crew.ground.free(x, z)) { this.position.x = x; this.position.z = z; } else this.v = 0; }
  /** Yol üstündeki oyuncudan ya da kişiden kaçınma: yana sapma açısı (sola artı) döndürür; çok yakınsa durdurur (block). */
  dodge(dt, fx, fz, left) {
    let best = null, bd = 2.6; const p = this.position, g = this.crew.ground; this.stopNow = false;
    for (const q of this.crew.bodies(this)) { const rx = q.x - p.x, rz = q.z - p.z, al = rx * fx + rz * fz, la = rx * fz - rz * fx, w = q.me ? 0.85 : 0.7; if (al > -0.15 && al < Math.min(bd, left + 0.6) && Math.abs(la) < w) { bd = al; best = { al, la, w, me: q.me }; } }
    if (!best) { this.side = 0; this.block = Math.max(0, this.block - dt * 2); return 0; }
    const y0 = g.y(p.x + fx * 0.7, p.z + fz * 0.7) - 0.05, can = s => { const x = p.x + fx * 0.7 + s * fz * 0.6, z = p.z + fz * 0.7 - s * fx * 0.6; return g.fits(x, z) && g.y(x, z) > y0; };      // kaçınırken kaldırımdan inilmez
    if (!this.side) { this.side = Math.abs(best.la) < 0.06 ? -1 : -Math.sign(best.la); if (!can(this.side)) this.side = can(-this.side) ? -this.side : 0; }
    if (best.al < 0.75 && Math.abs(best.la) < 0.42) {                       // burun buruna: durur, bakar, özür diler, sonra yandan dolaşır
      this.block += dt; if (best.me && this.block > 0.35 && !this.sorry) { this.sorry = 25; this.human.setLook(this.c.camera); this.lookT = 2.5; this.say('Pardon !', { sec: 1.8, gesture: false }); }
      if (this.block < 0.9 || !this.side) { this.stopNow = true; return 0; }
    }
    let a = this.side ? this.side * clamp(Math.atan2(best.w + 0.1 + best.la * this.side, Math.max(0.35, best.al)), 0, 1.25) : 0;
    for (let k = 0; a && k < 3; k++) { const c = Math.cos(a), n = Math.sin(a); if (g.y(p.x + (fx * c + fz * n) * 0.8, p.z + (fz * c - fx * n) * 0.8) > y0) break; a = k < 2 ? a * 0.45 : 0; }
    return a;
  }
  /** Hedefe doğru bir adım: döner, hızlanır, yaklaşınca yavaşlar. Varınca true. */
  step(tx, tz, { near = 0.07, stop = true, pace = this.pace } = {}) {
    const h = this.human, o = h.obj, p = o.position, dt = this.dt; if (h.inMotion) return false; h.spin = null;
    const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz); if (d < near) return true;
    // kaldırım kenarı: kaçınırken yana sapan kişi yola inmez, yolu boyunca kayar (yolun kendisi geçide iniyorsa iner)
    const g = this.crew.ground, y0 = g.y(p.x, p.z) - 0.05, low = (x, z, r) => g.y(p.x + x * r, p.z + z * r) < y0, curb = low(Math.sin(o.rotation.y), Math.cos(o.rotation.y), 0.35) && !low(dx / d, dz / d, 0.5);
    const dg = this.dodge(dt, dx / d, dz / d, d), off = curb ? 0 : dg, a = wrap(Math.atan2(dx, dz) + off - o.rotation.y);
    if (this.v < 0.1 && Math.abs(a) > 1.15 && d > 0.3) { this.v = 0; h.turnTo(o.rotation.y + a); return false; }
    const want = this.stopNow ? 0 : pace * clamp(1.2 - Math.abs(a) * 0.9, 0.28, 1) * (stop ? clamp(d / 0.6, 0.28, 1) : 1) * (off ? 0.8 : 1);
    this.v = clamp(want, this.v - 3.4 * dt, this.v + 1.5 * dt);
    const w = clamp(a * 5.5, -2.7, 2.7) * dt; if (this.v > 0.02 || !this.stopNow) o.rotation.y += Math.abs(w) > Math.abs(a) ? a : w;
    const s = Math.min(this.v * dt, d), k = stop && d < 0.45 ? 1 - d / 0.45 : 0, y = o.rotation.y; let mx = Math.sin(y) * (1 - k) + dx / d * k, mz = Math.cos(y) * (1 - k) + dz / d * k; if (curb) { mx = dx / d; mz = dz / d; } const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
    const x = p.x + mx * s, z = p.z + mz * s; if (off && !this.crew.ground.fits(x, z, 0.15)) { this.side = -this.side; return false; } p.x = x; p.z = z; return false;
  }

  // ---- davranış parçaları (üreteçler)
  *wait(s) { for (let t = 0; t < s; t += this.dt) { this.coast(this.dt); yield; } }
  *until(f, max = 1e9) { for (let t = 0; t < max && !f(); t += this.dt) { this.coast(this.dt); yield; } }
  *turn(yaw) { const h = this.human; if (Math.abs(wrap(yaw - h.obj.rotation.y)) < 0.05) return; let ok = false; this.v = 0; h.turnTo(yaw, { onEnd: () => { ok = true; } }); yield* this.until(() => ok, 5); }
  /** Bir noktaya yürür; stop: varınca durur, yaw: o yöne döner. */
  *go(x, z, { yaw, stop = true, near = 0.07, pace } = {}) {
    const p = this.position, P = this.crew.ground.path(p.x, p.z, x, z) || [[x, z]]; this.state = 'walk';
    for (let i = 0; i < P.length; i++) { const last = i === P.length - 1; while (!this.step(P[i][0], P[i][1], { stop: last && stop, near: last && stop ? near : 0.45, pace })) { this.state = 'walk'; yield; } }
    if (!stop) return; this.v = 0; this.state = 'stand'; if (yaw !== undefined) yield* this.turn(yaw);
  }
  /** Bir klibi baştan sona oynatır. */
  *act(name, o = {}) { const h = this.human; if (!h.has(name)) return; h.play(name, { slot: 'act', loop: false, ...o }); yield; while (h.playing(name)) { this.coast(this.dt); yield; } }
  look(p) { this.gaze = p || null; if (!this.notice && !this.held && !(this.lookT > 0)) this.human.setLook(this.gaze); }
  /** Yanına gidip oturur (kalan küçük konum ve açı farkı klip içinde kapanır). */
  *sit(seat, o) { const h = this.human, e = h.seatEntry(seat, o), p = this.position; if (Math.hypot(e.x - p.x, e.z - p.z) > 0.3) yield* this.go(e.x, e.z, { near: 0.08 }); if (Math.abs(wrap(e.yaw - h.obj.rotation.y)) > 0.5) yield* this.turn(e.yaw); let ok = false; this.state = 'sit'; h.sit(seat, { ...o, onEnd: () => { ok = true; } }); while (!ok) yield; }
  *rise(o) { let ok = false; this.human.rise({ ...o, onEnd: () => { ok = true; } }); while (!ok) yield; this.state = 'stand'; }
  async prop(kind) { const o = await loadProp(kind); if (this.dead) { dropProp(o); return null; } this.things.push(o); return o; }
  putAway(hand) { const o = this.human.hold(null, hand); if (o) { dropProp(o); this.things = this.things.filter(t => t !== o); } }
  *need(promise) { let v, ok = false; promise.then(x => { v = x; ok = true; }, () => { ok = true; }); while (!ok) { this.coast(this.dt); yield; } return v; }

  /** Masadaki kendi fincanından bir yudum: kulpundan tutar, fincan dudağa gider, eğilir, düzelir, tabağına döner; el fincanı izler. */
  *sip() {
    const f = this.cup, h = this.human; if (!f?.built || !f.lift || h.held.right) return; const L = f.lift, par = L.parent, P0 = L.position.clone(), Q0 = L.quaternion.clone();
    par.updateWorldMatrix(true, false); L.updateWorldMatrix(true, false); const A = new THREE.Vector3(), QA = new THREE.Quaternion(), inv = par.matrixWorld.clone().invert(), qi = new THREE.Quaternion(), M = new THREE.Vector3(), F = new THREE.Vector3(), tip = new THREE.Vector3(), q = new THREE.Quaternion();
    L.matrixWorld.decompose(A, QA, _g); par.getWorldQuaternion(qi).invert(); const rim = f.vessel?.userData.rim_r || 0.036, up = f.mouthY || 0.06, tall = up > 0.09;
    const pose = (k, tl) => {
      h.mouthWorld(M, F); F.y = 0; F.normalize(); const yaw = Math.atan2(F.x, F.z) + Math.PI + (tall ? 0 : 0.55);                      // kulp sağ önde
      q.setFromAxisAngle(_g.set(-F.z, 0, F.x), tl).multiply(_q.setFromAxisAngle(_g.set(0, 1, 0), yaw)); _q2.copy(QA).slerp(q, k);
      tip.copy(F).multiplyScalar(-rim * 0.97).setY(up).applyQuaternion(_q.setFromAxisAngle(_g.set(-F.z, 0, F.x), tl)); M.addScaledVector(F, 0.006).sub(tip); M.y -= 0.004;                // kenar alt dudağa değer
      _g.copy(A).lerp(M, k); _g.y += Math.sin(k * Math.PI) * 0.02 + Math.min(1, k * 8) * 0.008 * (1 - k); L.position.copy(_g.applyMatrix4(inv)); L.quaternion.copy(qi).multiply(_q2);
      const l = _m.makeRotationFromQuaternion(_q.setFromAxisAngle(_v.set(0, 1, 0), -yaw)); _v.copy(F).negate().applyMatrix4(l); f.setTilt?.(tl, _v.x, _v.z);
    };
    this.busy = true; const m = h.sex === 'm', at = m ? 3.2 : 3.6, sp = 1, T = function* (sec, fn, a) { let t = 0; while (t < sec) { t = Math.min(sec, t + a.dt); fn(ease(t / sec)); yield; } };
    const gaze = this.gaze; h.setLook(A); yield* this.wait(0.3); h.grab('right', L, f.hold, { time: 0.8, swivel: 0.22 }); yield* this.wait(0.95); f.raise?.(1);
    h.play('drink', { slot: 'act', loop: false, from: at - 1.15 * sp, to: m ? 7 : 7.1, fade: 0.7, out: 0.8, speed: sp, mask: { torso: 0.25, head: 0.5, armR: 1 } }); h.setLook(null);
    const low = 1 - (f.level ?? 1), deep = 0.36 + low * 0.5; yield* T(1.15, k => pose(k, 0), this); yield* T(0.4, k => pose(1, deep * k), this); const l0 = f.level ?? 1, l1 = l0 > 0.2 ? l0 - 0.14 : 1;
    yield* T(0.8, k => { pose(1, deep); if (l1 < l0) f.setLevel?.(l0 + (l1 - l0) * k); }, this); yield* T(0.35, k => pose(1, deep * (1 - k)), this); h.stop('act', 1);
    yield* T(1.05, k => pose(1 - k, 0), this); L.position.copy(P0); L.quaternion.copy(Q0); f.raise?.(0); f.setTilt?.(0, 0, 1); if (l1 > l0) f.setLevel?.(l1);
    yield* this.wait(0.12); h.grab('right', null, null, { time: 0.7 }); this.look(gaze); this.busy = false; yield* this.wait(0.5);
  }
  /** Masaya bu kişinin fincanını koyar. */
  serve(id, table, seat) {
    import('../gfx/food.js').then(F => {
      if (this.dead) return; const f = this.cup = F.makeFood(id, { steam: false }), dx = seat.x - table.x, dz = seat.z - table.z, l = Math.hypot(dx, dz), sd = Math.cos(seat.rot) * dx - Math.sin(seat.rot) * dz;      // oturana yakın kenarda
      const s = Math.sin(seat.rot), c = Math.cos(seat.rot), side = sd < 0 ? -1 : 1, x = table.x + dx / l * 0.13 + c * -0.02 * side, z = table.z + dz / l * 0.13 - s * -0.02 * side;
      f.obj.position.set(x, this.floor + (table.h || 0.722), z); f.obj.rotation.y = seat.rot + 2.25; this.crew.group.add(f.obj); f.obj.updateMatrixWorld(true);
      f.ready.then(() => { f.lift.updateWorldMatrix(true, false); }).catch(() => { this.cup = null; });
    }).catch(e => console.warn('fincan:', e.message));
  }
  dispose() { this.dead = true; this.brain = null; const h = this.human; for (const k of ['left', 'right']) h.hold(null, k); for (const o of this.things) dropProp(o); this.cup?.dispose(); this.bag?.dispose(); h.dispose(); }
}

// ---------------------------------------------------------------- davranışlar. İlk yield'e kadar olan bölüm kurulurken çalışır: kişiyi yerine koyar.
const V3 = p => new THREE.Vector3(p.x, p.y ?? 1.5, p.z);
const ROUTINES = {
  /** Olduğu yerde durur, arada çevresine bakar. d.at: { x, z, yaw } */
  *stand(a, d) { a.place(d.at.x, d.at.z, d.at.yaw ?? d.at.rot ?? 0); yield; for (; ;) { yield* a.wait(a.rnd(6, 14)); yield* a.turn(d.at.yaw ?? d.at.rot ?? 0); if (d.act) yield* a.act(d.act); } },

  /** Rehber: d.path noktalarını dolaşır; `wait` olan yerde durur, `look` noktasına bakar, gösterir, anlatır ya da fotoğraf çeker. */
  *guide(a, d) {
    const h = a.human, N = d.path; let i = d.start || 0, told = {}; a.place(N[i].x, N[i].z, N[i].look ? a.yawTo(N[i].look) : 0); if (N[i].look) h.obj.rotation.y = a.yawTo(N[i].look); yield;
    const cam = yield* a.need(a.prop('camera')); if (cam) h.hold(cam, 'right', 'camera');
    for (; ;) {
      const p = N[i]; yield* a.go(p.x, p.z, { stop: !!p.wait });
      if (p.wait) {
        const L = p.look && V3(p.look); if (L) { yield* a.turn(a.yawTo(L)); a.look(L); } yield* a.wait(1.2);
        const say = p.say && a.c.live && a.dist < 8 && !(a.t - (told[i] ?? -1e9) < 150) ? p.say[Math.floor(a.rnd(0, p.say.length))] : null;
        if (say) {                                             // yakında dinleyen var: gösterir ve anlatır
          told[i] = a.t; h.play(a.rnd() < 0.5 ? 'point_left' : 'talk_relaxed', { slot: 'act', loop: false }); const s = a.say(say, { gesture: false }); yield* a.wait(1.4); a.look(a.c.camera); yield* a.wait(Math.max(2, s)); a.look(L); yield* a.wait(1);
        } else if (cam && a.rnd() < 0.6) { a.look(null); yield* a.act('take_picture'); a.look(L); }
        yield* a.wait(p.wait * a.rnd(0.5, 1)); a.look(null);
      }
      i = (i + 1) % N.length;
    }
  },

  /** Gezgin: metro çıkışında haritaya bakar, bavulunu çekerek terasa yürür, oturur, çizer, kahvesini içer, kalkar, geri döner. */
  *traveller(a, d) {
    const h = a.human, H = d.home, bag = a.bag = new Trolley(a.crew), seat = a.crew.seat(d.seat), side = { table: true, side: d.seat.side, pose: ['sit_idle', 'sit_relaxed'] };
    const beside = (p, yaw) => bag.stand(p.x - 0.38 * Math.cos(yaw), p.z + 0.38 * Math.sin(yaw), yaw);
    a.place(H.x, H.z, H.yaw); beside(H, H.yaw); if (d.cup) a.serve(d.cup, seat.table, seat); yield;
    for (let first = true; ; first = false) {
      // ---- metro çıkışı: telefonda harita
      yield* a.wait(first ? 1 : a.rnd(...d.rest)); const tel = yield* a.need(a.prop('phone')); if (tel) { h.hold(tel, 'right', 'phone'); h.play('phone_text', { slot: 'act', loop: true, fade: 0.6 }); }
      if (first) yield* a.until(() => a.dist < 32, 90); yield* a.wait(first ? 9 : 16); h.stop('act', 0.6); yield* a.wait(0.7); a.putAway('right');
      // ---- yola çıkar
      yield* bag.take(a); for (const p of d.way) yield* a.go(p.x, p.z, { stop: false });
      const e = h.seatEntry(seat, side); yield* a.go(e.x, e.z, { near: 0.08 }); a.dropBag = bag.park(a, d.park); const t = a.turn(e.yaw);       // döner ve bavulu yanına diker
      for (let x = false, y = false; !x || !y;) { if (!x) x = a.dropBag.next().done; if (!y) y = t.next().done; if (!x || !y) yield; }
      yield* a.sit(seat, side);
      // ---- terasta: çizer, bakınır, içer
      const T = a.t + a.rnd(...d.stay), S = d.sights || []; yield* a.wait(2);
      while (a.t < T) {
        const pad = yield* a.need(a.prop('pad')), pen = yield* a.need(a.prop('pen')); if (pad && pen) { h.hold(pad, 'left', 'pad'); h.hold(pen, 'right', 'pen'); h.play('doc_note', { slot: 'draw', loop: true, fade: 0.7, out: 0.8 }); }
        for (let k = 0, n = 3 + Math.floor(a.rnd(0, 3)); k < n; k++) { yield* a.wait(a.rnd(4, 8)); a.look(S.length ? V3(S[k % S.length]) : a.far(a.rnd(-0.7, 0.7))); yield* a.wait(a.rnd(1.6, 3)); a.look(null); }
        h.stop('draw', 0.7); yield* a.wait(0.6); a.putAway('left'); a.putAway('right'); yield* a.wait(a.rnd(1, 3)); yield* a.sip(); yield* a.wait(a.rnd(5, 10));
      }
      // ---- kalkar, bavulu alır, metroya döner
      yield* a.rise({ side: d.seat.side }); yield* a.turn(Math.atan2(bag.cx - a.position.x, bag.cz - a.position.z) + 0.75); yield* bag.take(a);
      for (const p of [...d.way].reverse()) yield* a.go(p.x, p.z, { stop: false }); yield* a.go(H.x, H.z, { yaw: H.yaw }); yield* bag.park(a);
    }
  },

  /** Terasta oturan konuk: içer, bakınır; `with` varsa onunla konuşur, act 'phone' ise telefona bakar. */
  *guest(a, d) {
    const h = a.human, seat = a.crew.seat(d.seat); a.place(seat.x, seat.z, seat.rot); h.sit(seat, { table: true, side: d.seat.side, instant: true, pose: ['sit_idle', 'sit_relaxed'] }); a.state = 'sit'; if (d.cup) a.serve(d.cup, seat.table, seat); yield;
    let tel = null;
    for (; ;) {
      if (d.act === 'phone' && a.rnd() < 0.75) { tel = yield* a.need(a.prop('phone')); if (tel) { h.hold(tel, 'right', 'phone'); h.play('phone_text', { slot: 'act', loop: true, fade: 0.7 }); yield* a.wait(a.rnd(18, 45)); h.stop('act', 0.7); yield* a.wait(0.8); a.putAway('right'); } }
      if (!d.with) { a.look(a.far(a.rnd(-0.8, 0.8))); yield* a.wait(a.rnd(3, 7)); a.look(null); } yield* a.wait(a.rnd(6, 16)); yield* a.until(() => !h.talking); yield* a.sip();
    }
  },

  /** Yoldan geçen: d.line noktaları arasında gider gelir; uçta oyuncu uzaktaysa öteki uçtan yeniden başlar. */
  *passer(a, d) {
    const h = a.human, N = d.line, n = N.length; let dir = d.dir || 1, i = clamp(d.from ?? 0, 0, n - 1); a.place(N[i].x, N[i].z, 0); i = clamp(i + dir, 0, n - 1); h.obj.rotation.y = a.yawTo(N[i]); yield;
    if (d.act === 'call') { const t = yield* a.need(a.prop('phone_ear')); if (t) { h.hold(t, 'right', 'phone_ear'); h.play('phone_talk', { slot: 'act', loop: true, fade: 0.3 }); } }
    for (; ;) {
      while (i >= 0 && i < n) { yield* a.go(N[i].x, N[i].z, { stop: false }); i += dir; }
      const o = dir > 0 ? N[0] : N[n - 1], P = a.c.player, far = p => Math.hypot(p.x - P.x, p.z - P.z) > 42;
      if (far(a.position) && far(o)) { a.place(o.x, o.z); i = dir > 0 ? 1 : n - 2; h.obj.rotation.y = a.yawTo(N[i]); } else { yield* a.wait(a.rnd(2, 6)); dir = -dir; i = dir > 0 ? 1 : n - 2; }
    }
  },
};
/** Bakılacak uzak bir nokta: gövdenin önünde, verilen açıda. */
Actor.prototype.far = function (yaw) { const y = this.human.obj.rotation.y + yaw; return new THREE.Vector3(this.position.x + Math.sin(y) * 30, 1.6, this.position.z + Math.cos(y) * 30); };

// ---------------------------------------------------------------- bir dünyanın kişileri
const CREWS = new WeakMap();
class Crew {
  constructor(w) {
    this.w = w; this.ground = new Ground(w); this.group = new THREE.Group(); this.group.name = 'kisiler'; w.group.add(this.group); this.list = []; this.says = []; this.ctx = { world: w, camera: null, player: null, live: false, dt: 0 }; this.dead = false; this.pairs = []; this.taken = []; this.filled = false;
    if (!Array.isArray(w.actors)) w.actors = w.actors ? Object.values(w.actors) : [];
    const u = w.update, d = w.dispose, b = w.blocked;
    w.update = (dt, t, p, atmo) => { u?.call(w, dt, t, p, atmo); this.update(dt, p); };
    w.dispose = () => { this.dispose(); d?.call(w); };
    w.blocked = (x, z, fx, fz) => (b ? !!b.call(w, x, z, fx, fz) : false) || this.blocks(x, z, fx, fz);
  }
  add(d) {
    if (d.seat && this.find(d.seat) < 0 && !(d.seat.x !== undefined)) { console.warn('kişi yerleştirilemedi, oturağı yok:', d.id); return null; }
    const a = new Actor(this, d); this.list.push(a); if (a.profile || a.role) this.w.actors.push(a); if (d.with) { const o = this.list.find(q => q.id === d.with); if (o) this.pairs.push({ a: o, b: a, t: 2, turn: 0 }); } return a; }
  find(s) { const id = s.id || (s.table !== undefined ? 'px:teras' + (s.table * 2 + (s.side === 'left' ? 1 : 0)) : null); return id ? (this.w.seats || []).findIndex(q => q.id === id) : -1; }
  /** Terastaki oturağı kişiye ayırır (oyuncunun ve öteki kalabalığın listesinden çıkarır). s: { table, side } ya da { id } ya da { x, z, rot }. */
  seat(s) {
    const i = this.find(s), q = i >= 0 ? this.w.seats.splice(i, 1)[0] : s; if (i >= 0) this.taken.push(q);
    for (const m of this.w.folk?.idlers || []) if (m.live && Math.hypot(m.x - q.x, m.z - q.z) < 1.2) { m.live = false; m.obj.visible = false; }       // geç kurulduysa oturan eski kişi kalkar
    const T = this.w.extra?.cafe?.tables?.[s.table]; return { x: q.x, z: q.z, y: q.y ?? 0.46, rot: q.rot ?? 0, floor: this.ground.y(q.x, q.z), id: q.id, table: T ? { x: T.x, z: T.z, h: 0.722 } : s.at };
  }
  /** Yürüyenin çevresinden dolaşacağı bedenler: oyuncu (me) ve ayaktaki öteki kişiler. */
  *bodies(a) { const P = this.ctx.player; if (this.ctx.live && !P.seat) yield { x: P.x, z: P.z, me: true }; for (const o of this.list) if (o !== a && !o.human.seated) yield { x: o.position.x, z: o.position.z, me: false };
    for (const h of humansNear(a.position.x, a.position.z, 3)) if (h.opts.nested && !h.seated && !h.riding) yield { x: h.at.x, z: h.at.z, me: false }; }      // sokak kalabalığı (gfx/human/street.js)
  /** Oyuncu kişilerin içinden geçmez; uzaklaşması hiç engellenmez. */
  blocks(x, z, fx, fz) { for (const a of this.list) { const p = a.position, r = a.human.seated ? 0.34 : 0.42, d = Math.hypot(x - p.x, z - p.z); if (d < r && d < Math.hypot(fx - p.x, fz - p.z)) return true; } return false; }
  balloon(a, text, sec) { this.hush(a); this.says.push(new Balloon(a, text, sec)); }
  hush(a) { this.says = this.says.filter(s => { if (s.a !== a) return true; s.el.remove(); return false; }); }
  update(dt, player) {
    if (this.dead) return; const c = this.ctx; c.dt = dt; c.player = player || E.player; c.camera = E.camera; c.live = !E.modal && !!G.started;
    for (const a of this.list) a.update(dt, c);
    for (const p of this.pairs) this.chat(p, dt);
    this.says = this.says.filter(s => s.update(dt, c));
  }
  /** Yan yana oturan iki kişi sırayla konuşur, dinler, güler. */
  chat(p, dt) {
    if (!p.a.human.loaded || !p.b.human.loaded || (p.t -= dt) > 0) return; p.turn ^= 1; p.t = p.a.rnd(3.5, 8); const A = p.turn ? p.a : p.b, B = p.turn ? p.b : p.a; for (const q of [A, B]) q.human.setTalking(false);
    if (A.notice || B.notice || A.busy || B.busy) { p.t = 1.5; return; }
    if (p.a.rnd() < 0.16) { for (const q of [A, B]) { q.look(q.far(q.rnd(-0.4, 0.4))); q.human.setMood(null); } return; }        // susup caddeye bakarlar
    A.look(B.human.obj); B.look(A.human.obj); A.human.setTalking(true); A.human.setMood({ smile: 0.24 }); B.human.setMood({ smile: B.rnd() < 0.4 ? 0.55 : 0.16 });
    A.human.play(['talk_relaxed', 'talk_2', 'talk'][Math.floor(A.rnd(0, 3))], { slot: 'act', loop: false, fade: 0.6, to: Math.min(7, p.t) }); if (B.rnd() < 0.4) B.human.play(B.rnd() < 0.3 ? 'laugh' : 'nod', { slot: 'act', loop: false });
  }
  dispose() { if (this.dead) return; this.dead = true; for (const s of this.says) s.el.remove(); this.says = []; for (const a of this.list) { a.dispose(); const i = this.w.actors.indexOf(a); if (i >= 0) this.w.actors.splice(i, 1); } this.list = []; this.pairs = []; this.w.seats?.push(...this.taken); this.taken = []; this.group.removeFromParent(); CREWS.delete(this.w); }
}
const crewOf = w => { let c = CREWS.get(w); if (!c || c.dead) { c = new Crew(w); CREWS.set(w, c); } return c; };

/** Bir dünyanın kişileri (yoksa null): .list, .update(dt, oyuncu), .dispose(). */
export const crewFor = w => CREWS.get(w) || null;
/** Bir dünyaya kişi koyar (alanlar: js/data/actors.js). Dünya bırakılınca kişi de bırakılır. */
export function placeActor(world, d) { return crewOf(world).add(d); }
/** Bir sahnenin veride tanımlı kişilerini yerleştirir; ikinci çağrı bir şey yapmaz. */
export function populate(world, list = ACTORS[world?.id]) {
  if (!world || !list) return null; const c = crewOf(world), q = LEVEL[E.quality] ?? 1; if (c.filled) return c; c.filled = true;
  for (const d of list) { if ((d.q ?? 0) > q) continue; try { c.add(d); } catch (e) { console.error('kişi yerleştirilemedi:', d.id, e); } } return c;
}
let on = false;
/** Oyuna bağlar: her yeni sahnede o sahnenin kişileri kurulur. E.hooks.scene atandıktan sonra çağrılır. */
export function initActors() {
  if (on) return; on = true; const s = E.hooks.scene; E.hooks.scene = w => { s?.(w); populate(w); }; if (E.world && E.ready) populate(E.world);
}
