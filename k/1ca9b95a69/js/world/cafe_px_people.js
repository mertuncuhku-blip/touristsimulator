// Kafedeki insanlar: barista Élise ve oturan dört konuk. Gerçek iskeletli modeller js/gfx/human/ modülünden gelir (ekip "insanlar");
// ışıkları odanın ışık hacmindendir (RoomLight.dress). Modül ya da model yoksa kafe insansız açılır, w.barista null kalır.
import * as THREE from '../three.js';
import { makeFood } from '../gfx/food.js';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
// konuk: kadro, duruş, masadaki yiyecek (id, masa merkezine göre x, z, bitmiş aşama), davranış
const GUESTS = {
  gazete: { avatar: 'male_adult_07', seed: 11, food: [['creme', 0.02, -0.02, 0.55]], act: 'read' },
  telefon: { avatar: 'female_adult_14', seed: 23, food: [['espresso', -0.03, 0.12, 0.35], ['kruvasan', 0.02, -0.12, 2]], act: 'phone' },
  sohbet1: { avatar: 'female_adult_15', seed: 5, food: [['creme', -0.13, 0.03, 0.7]], act: 'chat', with: 'sohbet2' },
  sohbet2: { avatar: 'male_adult_12', seed: 9, food: [['espresso', 0.13, -0.03, 0.8]], act: 'chat', with: 'sohbet1' },
};

/** Açık gazete: iki yaprak, ortadan kıvrık. Başlık uydurmadır. */
function newspaper() {
  const c = document.createElement('canvas'); c.width = 1024; c.height = 704; const g = c.getContext('2d'); g.fillStyle = '#e4dfd2'; g.fillRect(0, 0, 1024, 704); g.fillStyle = '#26241f'; g.textAlign = 'center';
  g.font = '700 74px "Old Standard TT", "Times New Roman", serif'; g.fillText('Le Petit Matin', 768, 78); g.fillRect(536, 98, 464, 3); g.font = '20px "Times New Roman", serif'; g.fillText('Journal du quartier · 1,20 €', 768, 122); g.fillRect(536, 132, 464, 2);
  g.textAlign = 'left'; g.font = '700 38px "Times New Roman", serif'; g.fillText('La place retrouve', 540, 178); g.fillText('ses platanes', 540, 218); let s = 5; const r = () => (s = (s * 48271) % 2147483647) / 2147483647;
  const col = (x, y0, y1, w) => { g.fillStyle = 'rgba(38,36,31,.62)'; for (let y = y0; y < y1; y += 11) g.fillRect(x, y, w * (r() < 0.12 ? 0.55 : 0.96 + r() * 0.04), 4.6); };
  col(540, 240, 680, 140); col(696, 240, 420, 140); col(852, 150, 420, 140); g.fillStyle = '#8b867a'; g.fillRect(696, 440, 296, 170); g.fillStyle = '#5d594f'; for (let i = 0; i < 60; i++) g.fillRect(696 + r() * 280, 440 + r() * 150, 16 * r() + 4, 20 * r() + 4); col(696, 624, 684, 296);
  g.fillStyle = '#26241f'; g.font = '700 30px "Times New Roman", serif'; g.fillText('Marchés & saisons', 28, 60); g.fillText('Ce soir au théâtre', 268, 330); for (const [x, a, b] of [[28, 80, 680], [188, 80, 300], [348, 80, 300], [268, 350, 680], [396, 350, 680]]) col(x, a, b, x === 28 ? 140 : 120);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; const geo = new THREE.PlaneGeometry(0.58, 0.40, 16, 6), p = geo.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), a = Math.abs(x) / 0.29; p.setZ(i, 0.070 * Math.pow(a, 1.35) - 0.018 * Math.sin(a * 3.1) - 0.030 * Math.max(0, y / 0.2) * a); }
  geo.computeVertexNormals(); const m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 }), o = new THREE.Mesh(geo, m), g2 = geo.clone(), uv = g2.attributes.uv, nn = g2.attributes.normal, ix = g2.index.array;
  for (let i = 0; i < uv.count; i++) { uv.setX(i, 1 - uv.getX(i)); nn.setXYZ(i, -nn.getX(i), -nn.getY(i), -nn.getZ(i)); } for (let i = 0; i < ix.length; i += 3) { const a = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = a; }          // arka yüz: yazı arkadan da düz okunur
  const o2 = new THREE.Mesh(g2, m); o.name = o2.name = 'gazete'; o.add(o2); o.userData.free = () => { geo.dispose(); g2.dispose(); m.dispose(); t.dispose(); }; return o;
}

const _bx = new THREE.Vector3(1, 0, 0), _bq = new THREE.Quaternion(), _bi = new THREE.Quaternion(), _bp = new THREE.Quaternion();
/** Belden öne eğilme (a: radyan). Omurga üç eklemde bükülür; uyluklar en alt omura bağlı olduğundan onların dönüşü ve yeri geri alınır, ayaklar yerinde kalır. Baş bakışını korumak için biraz geri kalır. */
function bow(h, a) {
  const c = h.chain; if (!c?.ok) return; const legs = h.__legs || (h.__legs = ['L Thigh', 'R Thigh'].map(n => h.bone(n)).filter(b => b && b.parent === c.b[2]).map(b => ({ b, p: b.position.clone() }))); _bp.copy(c.q[2]);
  for (const [i, k] of [[2, 0.55], [3, 0.27], [4, 0.18], [6, -0.5]]) {
    const b = c.b[i]; h.touch.mark(b); _bq.setFromAxisAngle(_bx, a * k); _bi.copy(c.q[i - 1]).invert(); b.quaternion.premultiply(c.q[i - 1]).premultiply(_bq).premultiply(_bi); c.update(i);
    if (i === 2) { _bi.copy(c.q[2]).invert().multiply(_bp); for (const l of legs) { h.touch.mark(l.b); l.b.quaternion.premultiply(_bi); l.b.position.copy(l.p).applyQuaternion(_bi); } }
  }
}

export async function addPeople(w, { quality = 'medium', guests = true } = {}) {
  let H; try { H = await import('../gfx/human/index.js'); } catch (e) { console.warn('kafe: insan modülü yok, kafe boş açılıyor', e); w.barista = null; return w; }
  const L = w.light, S = w.plan.staff, humans = [], foods = [], free = [], add = h => { humans.push(h); w.dynamic.push(h.obj); w.group.add(h.obj); return h; };
  const camPos = new THREE.Vector3();

  // ---------------------------------------------------------------- barista
  const h = add(H.createHuman('elise', { seed: 3, nearDist: 14 })), home = S.bekle; h.obj.position.set(home[0], 0, home[1]); h.obj.rotation.y = home[2];
  const b = w.barista = {
    id: 'barista', role: 'barista', profile: { name: 'Élise', age: 29, job: 'Barista', from: 'Lyon', languages: ['Fransızca', 'İngilizce', 'biraz Türkçe'] }, human: h, position: h.obj.position, get talkRadius() { return b.busy ? 0.01 : 2.8; }, busy: false, held: false, path: [], at: 'bekle',
    /** Sohbet penceresi açılınca rutini durdurur, oyuncuya döner. */
    hold(on) { if (on && b.busy) return; b.held = !!on; if (on) { b.path.length = 0; h.turnTo(0); } },
    say(text, o = {}) { if (o.chat) { h.play('talk_2', { loop: false, slot: 'act' }); return 0; } if (!b.busy) h.play('talk', { loop: false, slot: 'act' }); return h.speak(text); },        // iş yaparken eller işte kalır
    /** Personel alanında bir yere yürür; varınca o yöne döner. */
    go(name) { const t = Array.isArray(name) ? name : S[name]; b.at = name; return new Promise(ok => { b.path = [{ x: t[0], z: t[1], rot: t[2], ok }]; }); },
    /** Bir dizi noktadan geçer; yalnız son noktada durup rot yönüne döner. */
    tour(pts, rot) { b.wait = 0; return new Promise(ok => { b.path = pts.map(([x, z], i) => ({ x, z, rot, via: i < pts.length - 1, ok })); }); },
    /** Tezgâhın arkasından salondaki bir noktaya yol: vitrinin solundan çıkar, masaların arasından yürüme ağıyla gider. [x, z] listesi. */
    routeTo(x, z) {
      const n = w.nav, C = (a, c) => [Math.floor((a - n.ox) / n.cell), Math.floor((c - n.oz) / n.cell)], X = i => n.ox + (i + 0.5) * n.cell, Z = j => n.oz + (j + 0.5) * n.cell, at = (a, c) => { const [i, j] = C(a, c); return i < 0 || j < 0 || i >= n.w || j >= n.h ? 5 : n.data[j * n.w + i]; };
      const R = 0.21, free = (i, j) => [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]].every(([a, c]) => at(X(i) + a, Z(j) + c) === 0), s = C(S.cikis[0], S.cikis[1] + 0.35), prev = new Map([[s.join(), null]]), q = [s]; let best = null, bd = 1e9;
      for (let k = 0; k < q.length; k++) { const [i, j] = q[k], d = Math.hypot(X(i) - x, Z(j) - z); if (d < bd - 0.02) { bd = d; best = [i, j]; } for (const [a, c] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) { const m = [i + a, j + c], key = m.join(); if (prev.has(key) || !free(...m) || (a && c && (!free(i + a, j) || !free(i, j + c)))) continue; prev.set(key, [i, j]); q.push(m); } }
      const cells = []; for (let c = best; c; c = prev.get(c.join())) cells.unshift([X(c[0]), Z(c[1])]);
      // düz gidilebilen aralıklarda ara noktalar atılır
      const clear = (p, r) => { const L = Math.hypot(r[0] - p[0], r[1] - p[1]); for (let t = 0; t <= L; t += 0.1) { const [i, j] = C(p[0] + (r[0] - p[0]) * t / L, p[1] + (r[1] - p[1]) * t / L); if (!free(i, j)) return false; } return true; }, out = [[S.vitrin[0] - 0.4, S.vitrin[1]], [S.cikis[0], S.vitrin[1]], cells[0]];
      for (let i = 0; i < cells.length - 1;) { let j = cells.length - 1; while (j > i + 1 && !clear(cells[i], cells[j])) j--; out.push(cells[j]); i = j; } return out;
    },
    get idle() { return !b.busy && !b.held && !b.path.length; },
    /** Öne eğilme hedefi (radyan) ve o anki değeri: masaya, vitrinin içine uzanırken. */
    lean: 0, bent: 0,
    /** Meşgulken yürüyüş hızı (m/sn) ve dönüş hızı (rad/sn). */
    v: 0, spin: 0,
  };
  { const arms = h._reachHands?.bind(h); if (arms) h._reachHands = () => { if (b.bent > 0.004) bow(h, b.bent); else if (h.__legs) for (const l of h.__legs) l.b.position.copy(l.p); arms(); }; }
  w.actors.push(b);
  const V = 1.05, FAST = 1.75;                                  // boşken ve sipariş hazırlarken (m/sn)
  const walk = (dt, player) => {
    const p = b.path[0]; if (!p || b.held) return; const o = h.obj, dx = p.x - o.position.x, dz = p.z - o.position.z, d = Math.hypot(dx, dz);
    if (b.busy) {                                               // tezgâhın arkasında, elinde eşyayla: dönüş kesintisiz, klip beklenmez
      if (p.via && d < 0.18) { b.path.shift(); return; }
      // oyuncu yolundaysa bekler (en çok 3 sn)
      if (player && d > 0.3 && Math.hypot(player.x - o.position.x - dx / d * 0.4, player.z - o.position.z - dz / d * 0.4) < 0.42 && (b.wait = (b.wait || 0) + dt) < 3) { b.v = 0; return; } if (b.wait > 0 && b.wait < 3) b.wait = 0;
      // dönüş ve yürüyüş ivmelidir: durduğu yerden yavaşça hızlanır, varırken yavaşlar
      const near = d < 0.04, side = !near && d < 0.6 && Math.abs(wrap(p.rot - o.rotation.y)) < 0.9, a = wrap((near || side ? p.rot : Math.atan2(dx, dz)) - o.rotation.y), lim = (v, m) => Math.min(m, Math.max(-m, v));
      b.spin += lim(Math.sign(a) * Math.min(4.6, Math.sqrt(40 * Math.abs(a))) - b.spin, 34 * dt); const st = b.spin * dt; if (st * a > 0 && Math.abs(st) >= Math.abs(a)) { o.rotation.y += a; b.spin = 0; } else o.rotation.y += st;
      if (near) { b.v = 0; if (!p.told && Math.abs(a) < 0.35) { p.told = true; p.ok(); } if (Math.abs(a) < 0.02 && b.path[0] === p) { b.path.shift(); b.spin = 0; } return; }
      b.v += lim(Math.min((side ? 0.95 : FAST) * Math.max(0, Math.cos(side ? 0 : a)), p.via ? 9 : Math.sqrt(12 * d)) - b.v, (b.v > 0.2 ? 6.5 : 9) * dt); const s = Math.min(d, Math.max(0, b.v) * dt); o.position.x += dx / d * s; o.position.z += dz / d * s; return;
    }
    b.v = b.spin = 0;
    if (h.inMotion) return;
    if (d < 0.05 || p.there) { if (!p.there) { p.there = true; o.position.x = p.x; o.position.z = p.z; h.turnTo(p.rot); return; } const a = Math.abs(wrap(p.rot - o.rotation.y)); if (a < 0.08 || (p.t = (p.t || 0) + dt) > 2.4) { b.path.shift(); p.ok(); } return; }
    const yaw = Math.atan2(dx, dz), a = wrap(yaw - o.rotation.y); if (d > 0.35 && Math.abs(a) > 0.9 && !p.turned) { p.turned = true; h.turnTo(yaw); return; }
    if (d < 0.35) { o.position.x += dx / d * Math.min(d, 0.5 * dt); o.position.z += dz / d * Math.min(d, 0.5 * dt); return; }          // yarım adım: dönmeden kayar
    o.rotation.y += a * Math.min(1, dt * 8); const k = Math.min(1, (p.v = Math.min(1, (p.v || 0) + dt * 2.6)) , Math.max(0.25, d / 0.5)), s = V * k * dt; o.position.x += Math.sin(o.rotation.y) * s; o.position.z += Math.cos(o.rotation.y) * s;
  };
  // boş zamanda: tezgâhı siler, fincanları düzenler, müşterilere bakar
  let chore = 6; const CHORES = [['bekle', 'work_mid', 7], ['makine', 'work_mid', 8], ['degirmen', 'work_mid', 5], ['vitrin', 'work_table', 7], ['bekle', null, 9]];
  const routine = dt => {
    if (!b.idle) return; if ((chore -= dt) > 0) return; const c = CHORES[Math.floor(Math.random() * CHORES.length)]; chore = c[2] + 5; h.stop('act');
    b.go(c[0]).then(() => { if (!b.busy && !b.held && c[1] && h.has(c[1])) { h.play(c[1], { loop: true, slot: 'act', fade: 0.5 }); chore = c[2]; } });
  };

  // ---------------------------------------------------------------- konuklar
  /** Oturanın önünde, yüzü ona dönük (+Z) ve yatık bir tutma çerçevesi. */
  const before = (seat, d, y, tilt, side = 0) => { const at = new THREE.Group(), s = Math.sin(seat.rot), c = Math.cos(seat.rot); at.position.set(seat.x + s * d - c * side, y, seat.z + c * d + s * side); at.rotation.set(-tilt, seat.rot + Math.PI, 0, 'YXZ'); w.group.add(at); return at; };
  /** Telefona bakan: telefon göğsünün önünde, sağ elinde; ara sıra camdan dışarı bakar. */
  const text = async (g, seat) => {
    g.play('phone_text', { loop: true, slot: 'el' }); const P = await import('../gfx/human/props.js'), o = await P.loadProp('phone').catch(() => null); if (!o) return; if (w.dead || g.dead) { P.dropProp?.(o); return; } const at = before(seat, 0.30, 0.965, 0.80, 0.045), out = new THREE.Vector3(seat.x - 1.2, 1.35, 6); at.add(o); L.dress(o); free.push(() => P.dropProp?.(o)); g.grab('right', o, 'phone', { time: 0.01, arc: 0 }); g.setLook(at); let t = 7;
    w.tick.push(dt => { if ((t -= dt) > 0) return; const away = g.look.target === at && Math.random() < 0.6; g.setLook(away ? out : at); t = away ? 2.5 + Math.random() * 2.5 : 7 + Math.random() * 8; });
  };
  /** Gazete okuyan: sayfa göğsünün önünde, iki el kenarlarında; gözü sayfada gezer. */
  const read = (g, seat) => {
    const n = newspaper(), at = before(seat, 0.40, 1.01, 0.34), gaze = new THREE.Object3D(); L.dress(n); at.add(n, gaze); free.push(() => n.userData.free());
    for (const [side, sx] of [['right', 1], ['left', -1]]) { const o = new THREE.Object3D(), X = new THREE.Vector3(-sx, 0.32, 0.10).normalize(), Y = new THREE.Vector3(0, 0, 1), Z = X.clone().cross(Y).normalize(); Y.crossVectors(Z, X); o.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(X, Y, Z)); o.position.set(sx * 0.283, -0.045, 0.062); at.add(o); g.grab(side, o, { grip: 'pinch', x: 0, y: 0, z: 0 }, { time: 0.01, arc: 0 }); }
    g.setLook(gaze); const r0 = at.rotation.x; let t = 0; w.tick.push(dt => { t += dt; at.rotation.x = r0 + Math.sin(t * 0.7) * 0.012; gaze.position.set(Math.sin(t * 0.55) * 0.17, 0.12 - (t * 0.02 % 0.24), 0); });
  };
  if (guests) for (const [key, d] of Object.entries(GUESTS)) {
    const s = w.allSeats.find(q => q.taken === key); if (!s) continue; const t = w.tables[s.table], g = add(H.createHuman(d.avatar, { seed: d.seed, nearDist: 9, fidget: d.act !== 'read' })); g.key = key; w.guests.push(g);
    // sedirde arkaya yaslanır
    const back = s.kind === 's' ? 0.075 : 0, seat = { x: s.x - Math.sin(s.rot) * back, y: s.kind === 's' ? 0.45 : 0.46, z: s.z - Math.cos(s.rot) * back, rot: s.rot }; g.obj.position.set(s.x, 0, s.z); g.sit(seat, { table: true, instant: true, pose: d.act === 'read' ? ['sit_idle'] : undefined });
    g.ready.then(() => { if (d.act === 'phone') text(g, seat).catch(e => console.warn('kafe: telefon yok', e.message)); if (d.act === 'read') read(g, seat); }).catch(() => {});
    for (const [id, x, z, st] of d.food) { const f = makeFood(id, { steam: false }); f.obj.position.set(t.x + x, t.y, t.z + z); f.obj.rotation.y = s.rot + (d.seed % 5) * 0.3; w.group.add(f.obj); foods.push(f); f.ready?.then(() => { L.dress(f.obj); if (id === 'kruvasan') f.setBite?.(st); else f.setLevel?.(1 - st * 0.7); }).catch(() => {}); }
  }
  const pair = ['sohbet1', 'sohbet2'].map(k => w.guests.find(g => g.key === k)); let turn = 0, tt = 1;
  const talkers = dt => {
    if (!pair[0]?.loaded || !pair[1]?.loaded || (tt -= dt) > 0) return; turn ^= 1; tt = 3.5 + Math.random() * 5; const A = pair[turn], B = pair[turn ^ 1];
    A.setLook(B.obj); B.setLook(A.obj); A.setTalking(true); B.setTalking(false); A.setMood({ smile: 0.25 }); B.setMood({ smile: Math.random() < 0.4 ? 0.5 : 0.15 }); A.play('talk_relaxed', { loop: false, slot: 'act', fade: 0.6 }); if (Math.random() < 0.35) B.play('nod', { loop: false, slot: 'act' });
  };

  // düşük kalitede kişiler uzak ikizle çizilir ve modül o düzeyde kol erişimini hesaplamaz; baristanın elleri orada da eşyayı izlesin
  const farHands = q => { if (q.level !== 'far' || !q.loaded || !q._reachHands || !(q.reachTo.left?.w > 0 || q.reachTo.right?.w > 0 || (q === h && b.bent > 0.004))) return; q._reachHands(); for (const n of q.rig.list) n.updateMatrix(); };
  let dressT = 0;
  w.tick.push((dt, t, player) => {
    const cam = w.camera || (camPos.set(player?.x || 0, player?.eye || 1.6, player?.z || 0), camPos);
    walk(dt, player); b.follow?.(dt); b.grip?.(); b.bent += (b.lean - b.bent) * (1 - Math.exp(-dt * 5)); if (!b.busy) routine(dt); talkers(dt);
    if ((dressT -= dt) <= 0) { dressT = 0.4; for (const q of humans) if (q.loaded) L.dress(q.obj); }
    for (const q of humans) q.update(dt, cam); for (const q of humans) farHands(q); for (const f of foods) f.update?.(dt, t);
    // baristanın bakışı: yakındaki oyuncuya bakar, gülümser
    if (!b.held && !b.busy && player) { const d = Math.hypot(player.x - h.obj.position.x, player.z - h.obj.position.z); const near = d < 3.2 && !b.path.length; if (near !== b.eye) { b.eye = near; h.setLook(near ? (w.camera || null) : null); h.setMood({ smile: near ? 0.45 : 0.2 }); } }
  });
  w.cleanup.push(() => { for (const q of humans) q.dispose(); for (const f of foods) f.dispose(); for (const f of free) f(); });
  w.ready = Promise.all(humans.map(q => q.ready.catch(() => null))).then(() => { for (const q of humans) if (q.loaded) L.dress(q.obj); });
  return w;
}
