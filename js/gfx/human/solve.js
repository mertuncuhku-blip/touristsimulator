// Kemik üstünde son dokunuşlar: karıştırıcı (AnimationMixer) pozu yazdıktan sonra model uzayında döndürme, bakış, iki kemikli erişme.
// Kural: karıştırıcı bir kemiğin değeri değişmediyse onu yeniden yazmaz. Bu yüzden değiştirilen her kemiğin karıştırıcıdan gelen
// değeri saklanır ve bir sonraki kareden önce geri konur (Touch).
import * as THREE from '../../three.js';

const V = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();

export class Touch {
  constructor() { this.m = new Map(); }
  /** Kemiği bu karede değiştirileceklere ekler (ilk değişiklikten önce çağrılır). */
  mark(b) { let s = this.m.get(b); if (!s) { s = { q: Q(), p: V(), on: false }; this.m.set(b, s); } if (!s.on) { s.q.copy(b.quaternion); s.p.copy(b.position); s.on = true; } }
  restore() { for (const [b, s] of this.m) if (s.on) { b.quaternion.copy(s.q); b.position.copy(s.p); s.on = false; } }
}

/** Kökten başa ve omuzlara giden zincirin model uzayındaki konumu ve dönüşü (yalnızca gereken kemikler). */
export class Chain {
  constructor(rig) {
    const g = n => rig.bone(n);
    this.names = ['Bip01', 'Bip01_Pelvis', 'Bip01_Spine', 'Bip01_Spine1', 'Bip01_Spine2', 'Bip01_Neck', 'Bip01_Head'];
    this.b = this.names.map(g); this.ok = this.b.every(Boolean);
    this.p = this.b.map(V); this.q = this.b.map(Q);
  }
  update(from = 0) {
    for (let i = from; i < this.b.length; i++) {
      const b = this.b[i];
      if (!i) { this.p[0].copy(b.position); this.q[0].copy(b.quaternion); continue; }
      this.p[i].copy(b.position).applyQuaternion(this.q[i - 1]).add(this.p[i - 1]);
      this.q[i].copy(this.q[i - 1]).multiply(b.quaternion).normalize();
    }
  }
}

const _a = Q(), _b = Q(), _c = Q();
/**
 * Kemiği model uzayındaki D kadar döndürür: yerel q' = P⁻¹ · D · P · q (P: üst kemiğin model uzayı dönüşü).
 * Sonuç her seferinde birim boya getirilir: invert() birim dördey varsayar, on binde birlik sapma her kemikte üç katına çıkar ve kolu uzatır.
 */
export function turn(b, P, D) { _a.copy(P).normalize(); _c.copy(_a); _a.invert().multiply(D).multiply(_c); b.quaternion.premultiply(_a).normalize(); }

/**
 * Boyun döner, omuzlar yerinde kalır: köprücükler boyna bağlı olduğundan boynun dönüşü onlarda geri alınır.
 * oldQ: boynun dönmeden önceki yerel dönüşü.
 */
export function keepShoulders(neck, oldQ, clav) {
  _b.copy(neck.quaternion).invert().multiply(oldQ).normalize();
  for (const c of clav) if (c) { c.position.applyQuaternion(_b); c.quaternion.premultiply(_b).normalize(); }
}

const S = V(), E = V(), W = V(), T = V(), u = V(), v = V(), w = V(), n = V(), qp = Q(), qu = Q(), qf = Q(), qh = Q(), r1 = Q(), r2 = Q(), tmp = V();
/**
 * İki kemikli erişme (kol: UpperArm-Forearm-Hand, bacak: Thigh-Calf-Foot), model uzayında.
 *   parentP, parentQ: üst kolun bağlı olduğu kemiğin model uzayı konumu ve dönüşü
 *   target: bileğin gideceği nokta; weight 0..1 (animasyondaki yerden hedefe); handQ: bileğin model uzayı dönüşü (yoksa animasyondaki korunur)
 *   swivel: dirseğin omuz-bilek ekseni çevresinde ek dönüşü (radyan)
 */
export function reach(up, fore, hand, parentP, parentQ, target, weight = 1, handQ = null, swivel = 0) {
  if (weight <= 0) return;
  S.copy(up.position).applyQuaternion(parentQ).add(parentP); qu.copy(parentQ).multiply(up.quaternion);
  E.copy(fore.position).applyQuaternion(qu).add(S); qf.copy(qu).multiply(fore.quaternion);
  W.copy(hand.position).applyQuaternion(qf).add(E); qh.copy(qf).multiply(hand.quaternion);
  T.copy(W).lerp(target, weight);
  const a = tmp.copy(E).sub(S).length(), b = tmp.copy(W).sub(E).length();
  const c = Math.min(a + b - 0.002, Math.max(Math.abs(a - b) + 0.002, tmp.copy(T).sub(S).length()));
  u.copy(S).sub(E).normalize(); v.copy(W).sub(E).normalize();
  const cos = Math.max(-1, Math.min(1, (a * a + b * b - c * c) / (2 * a * b))), sin = Math.sqrt(1 - cos * cos);
  w.copy(v).addScaledVector(u, -v.dot(u));
  if (w.lengthSq() < 1e-8) { n.set(0, 0, 1); w.copy(n).addScaledVector(u, -n.dot(u)); }
  w.normalize();
  const nv = n.copy(u).multiplyScalar(cos).addScaledVector(w, sin);
  r1.setFromUnitVectors(v, nv);                                     // dirsekte açılma/kapanma
  W.copy(nv).multiplyScalar(b).add(E);
  u.copy(W).sub(S).normalize(); v.copy(T).sub(S).normalize();
  r2.setFromUnitVectors(u, v);                                      // omuzda yöneltme
  if (swivel) { qp.setFromAxisAngle(v, swivel * weight); r2.premultiply(qp); }
  // yerel dönüşlere çevir
  const q1 = qu.premultiply(r2);                                    // yeni üst kol (model)
  up.quaternion.copy(qp.copy(parentQ).invert().multiply(q1)).normalize();
  const q2 = qf.premultiply(r1).premultiply(r2);                    // yeni ön kol (model)
  fore.quaternion.copy(qp.copy(q1).invert().multiply(q2)).normalize();
  if (handQ) qh.slerp(handQ, weight);
  hand.quaternion.copy(qp.copy(q2).invert().multiply(qh)).normalize();
}
