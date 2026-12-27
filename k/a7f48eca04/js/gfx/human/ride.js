// Bisiklet sürme duruşu: kalça selede, gövde öne eğik, eller gidonda, ayaklar pedalda; pedal gidilen yola göre döner.
// Kaynak kitaplıkta sürüş klibi yoktur: oturma klibinin üstüne iki kemikli erişmeyle (solve.js) kurulur. Uzak ikizde de çalışır.
import * as THREE from '../../three.js';
import { turn, reach, keepShoulders } from './solve.js';
import { gripPose } from './props.js';

/**
 * Bisikletin ölçüleri (metre; bisikletin yeri: orijin yerde, iki tekerin arasında, önü +Z). bar: gidon ucunda elin ortası, crank: orta göbek, foot: pedalın yana
 * açıklığı, roll: pedalın bir turunda gidilen yol, lean: gövdenin en az öne eğimi (kollar yetişmezse artar), sweep: geriye kıvrık gidonda elin dışa dönüşü (radyan), coast: pedalı dönmeyen modelde
 * pedalların durduğu yer (sol ayağın turdaki payı; 0 en üstte, 0,25 önde). coast verilince kameraya yaklaşan kişi pedal çevirmeyi bırakır, ayakları o pedallara oturur.
 */
export const BIKE = { saddle: [0, 0.955, -0.22], bar: [0.215, 1.075, 0.33], crank: [0, 0.30, -0.05], arm: 0.17, foot: 0.12, roll: 4.5, lean: 0.40, sweep: 0 };
/** Trafikteki gerçek şehir bisikleti (js/gfx/cars.js 'bicycle'); ölçüler modelin köşelerinden alındı. Dik oturulur, gidonu geriye kıvrıktır, pedalları sabittir. */
export const CITY_BIKE = { saddle: [0, 0.945, -0.295], bar: [0.264, 1.103, 0.245], crank: [0, 0.291, -0.081], arm: 0.17, foot: 0.155, roll: 4.5, lean: 0.24, sweep: 0.62, coast: 0.88 };
const COAST = 16;      // m; bundan uzakta pedalın dönüp dönmediği seçilmez

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion(), X = new THREE.Vector3(1, 0, 0);
const _d = V(), _t = V(), _p = V(), _o = V(), _q = Q(), _h = Q(), _oq = Q(), Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
const HAND = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3(0, -0.34, 0.94).normalize(), new THREE.Vector3(0, -0.94, -0.34).normalize(), new THREE.Vector3(1, 0, 0)));

/** Bileğin gideceği yer (model uzayı); elin dönüşü _h'de kalır. */
function wrist(B, side, k) { _h.setFromAxisAngle(Y, side * (B.sweep || 0)).multiply(HAND); return _t.set(side * B.bar[0], B.bar[1], B.bar[2]).multiplyScalar(k).sub(_o.set(0.086, 0.030, 0).applyQuaternion(_h)); }
/** Kolların gidona hafif bükük yetişmesi için gövdenin ne kadar eğilmesi gerekir (kısa kollu kişi daha çok eğilir). */
function leanFor(h, B, k) {
  const c = h.chain; let best = B.lean;
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? 1 : -1, b = n => h.rig.bone(`Bip01_${s}_${n}`), cl = b('Clavicle'), up = b('UpperArm'), fo = b('Forearm'), ha = b('Hand'); if (!cl || !up || !fo || !ha) break;
    _p.copy(up.position).applyQuaternion(_q.copy(c.q[5]).multiply(cl.quaternion)).add(_d.copy(cl.position).applyQuaternion(c.q[5])).add(c.p[5]).sub(c.p[1]); wrist(B, side, k).sub(c.p[1]);      // omuz ve bilek, kalçadan
    const d = 0.95 * (fo.position.length() + ha.position.length()), m = Math.hypot(_p.y, _p.z) * Math.hypot(_t.y, _t.z), x = ((_p.lengthSq() + _t.lengthSq() - d * d) / 2 - _p.x * _t.x) / m;
    best = Math.max(best, (Math.atan2(_t.z, _t.y) - Math.acos(Math.min(1, Math.max(-1, x))) - Math.atan2(_p.z, _p.y)) / 0.7);      // 0,7: eğim omurgaya yayılır, omuz kalçadan dönen dik gövdeye göre bu kadar yol alır
  }
  return Math.min(0.75, best);
}

/** Gövde: kalçayı seleye taşır, gövdeyi öne eğer, başı yola kaldırır. Soluk ve bakıştan önce çağrılır. */
export function rideBody(h, dt) {
  const R = h.riding, B = R.bike, c = h.chain, T = h.touch, k = 1 / h.scale, root = c.b[0];
  let go = dt * Math.abs(h.speed) / B.roll;
  if (B.coast !== undefined && h.dist < COAST) { const left = (B.coast - R.phase + 1) % 1; go = left > 0.999 ? 0 : Math.min(left, Math.max(go, dt * 0.6)); }
  R.phase = (R.phase + go) % 1; R.push += ((go > 0 ? 1 : 0) - R.push) * Math.min(1, dt * 3);
  T.mark(root); _d.set(B.saddle[0] * k, (B.saddle[1] + 0.105) * k, (B.saddle[2] + 0.02) * k).sub(c.p[1]); root.position.add(_d); c.update();
  const L = leanFor(h, B, k), lean = (i, a) => { T.mark(c.b[i]); turn(c.b[i], c.q[i - 1], _q.setFromAxisAngle(X, a)); c.update(i); };
  lean(1, L * 0.34); lean(2, L * 0.22); lean(3, L * 0.22); lean(4, L * 0.22);
  // basılan pedalın yanına hafif salınım; baş düz kalır
  const sway = -0.022 * R.push * Math.sin(R.phase * Math.PI * 2) + 0.008 * Math.sin(h.breath * 0.31 + h.seed), tilt = (i, a) => { T.mark(c.b[i]); turn(c.b[i], c.q[i - 1], _q.setFromAxisAngle(Z, a)); c.update(i); };
  tilt(2, sway); tilt(6, -sway * 0.7);
  for (const b of h.clav) if (b) T.mark(b);
  T.mark(c.b[5]); _oq.copy(c.b[5].quaternion); turn(c.b[5], c.q[4], _q.setFromAxisAngle(X, -L * 0.35)); keepShoulders(c.b[5], _oq, h.clav); c.update(5); lean(6, -L * 0.45);
}

/** Kollar ve bacaklar: bakış gövdeyi çevirdikten sonra çağrılır, eller gidondan ayrılmaz. */
export function rideLimbs(h) {
  const R = h.riding, B = R.bike, c = h.chain, T = h.touch, r = h.rig, k = 1 / h.scale;
  for (const s of ['L', 'R']) {
    const side = s === 'L' ? 1 : -1, b = n => r.bone(`Bip01_${s}_${n}`);
    // bacak: ayağın topu pedalın üstünde, bilek ondan geriye; pedal arkada ve yukarıdayken parmak ucu aşağı bakar
    const th = b('Thigh'), ca = b('Calf'), ft = b('Foot'), toe = b('Toe0');
    if (th && ca && ft) {
      const a = (R.phase + (s === 'L' ? 0 : 0.5)) * Math.PI * 2, i = Math.max(1, c.names.indexOf(th.parent.name));
      _h.setFromAxisAngle(X, 0.24 - 0.16 * Math.sin(a)).multiply(r.bind.get(ft.name));
      _t.set(side * B.foot, B.crank[1] + B.arm * Math.cos(a) + 0.045, B.crank[2] + B.arm * Math.sin(a)).multiplyScalar(k);
      if (toe) _t.sub(_o.copy(r.rest.get(toe.name).p).applyQuaternion(_h));
      for (const x of [th, ca, ft]) T.mark(x);
      reach(th, ca, ft, c.p[i], c.q[i], _t, 1, _h, side * 0.06);
    }
    // kol: avuç gidonun üstünde, parmaklar öne sarılı, dirsek hafifçe dışarıda
    const cl = b('Clavicle'), up = b('UpperArm'), fo = b('Forearm'), ha = b('Hand');
    if (up && fo && ha) {
      _p.copy(cl.position).applyQuaternion(c.q[5]).add(c.p[5]); _q.copy(c.q[5]).multiply(cl.quaternion);
      wrist(B, side, k);
      for (const x of [up, fo, ha]) T.mark(x);
      reach(up, fo, ha, _p.clone(), _q.clone(), _t, 1, _h, side * -0.18);
      if (h.level === 'near') gripPose(h, 'trolley', s === 'L' ? 'left' : 'right', 1);
    }
  }
}
