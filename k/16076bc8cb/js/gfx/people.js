// Procedural animated people (NPCs). One SkinnedMesh, one draw call and one shared material per person.
//
//   makePerson(look) -> { obj, setAnim(name), update(dt, speed), setLook(look), setProp(name, on), dispose(),
//                         seatHeight, straddle, anim, height, triangles }
//   randomLook(r)    -> look            r = function returning 0..1 (default Math.random)
//   PLAYER_LOOKS     -> [{ name, look }]  8 presets
//
// Space: metres, Y up, the person faces +Z, obj origin on the floor between the feet. The person's LEFT is +X.
//
// look = { skin, hair, hairStyle:'short'|'long'|'bun'|'bald'|'cap'|'beanie'|'hijab', top, topStyle:'tee'|'jacket'|'coat',
//          bottom, bottomStyle:'pants'|'shorts'|'skirt', shoes, height, build:0..1, female,
//          age:'child'|'adult'|'senior', uniform:null|'airline'|'crew'|'police'|'security'|'barista'|'hotel'|'pilot',
//          hat?, gear?, eyes?, beard?:'none'|'stubble'|'full', glasses?:boolean, skirtLong?:boolean }
//   hat = colour of cap / beanie / hijab, gear = colour of backpack and suitcase, eyes = iris colour. All optional.
//   height is clamped to 1.50..2.00 (child: 1.05..1.45). A uniform replaces the clothes, never the hair style
//   (the pilot's peaked cap replaces cap / beanie). Women in airline / crew / hotel uniform wear a skirt and a scarf.
//
// Animations: 'idle' 'walk' 'run' 'carry' 'sit' 'sit_drink' 'drive' 'ride' 'dance' 'film' 'wave' 'talk' 'look_up' 'queue'.
//   Unknown names fall back to 'idle'. Changes blend over 0.2 s. update(dt, speed): speed in m/s drives the
//   walk / run / carry cycle so the feet do not slide (stride length and cadence both follow speed and leg length;
//   without a speed argument a default pace is used). 'ride' uses speed for pedalling or for the bounce on a horse.
//
// Props: 'backpack' (on the back), 'suitcase' (rolls behind the right hand in 'carry', and in 'walk' / 'run' too;
//   stays in the hand for the first 2.5 s of 'idle' / 'queue' / 'look_up', then stands beside the person; stands beside
//   the seat in 'sit'), 'phone' (right hand; raised in 'film', read in 'idle' / 'queue' / 'sit'), 'camera' (on a neck
//   strap), 'cup' (right hand; 'sit_drink' shows it by itself).
//
// SEATING CONVENTION
//   'sit'   : put obj.position on the FLOOR directly below the middle of the seat pan and turn obj to face the way
//             the seat faces. The underside of the thighs then rests at y = person.seatHeight (default 0.45 m), the
//             hip joints are about 0.09 m above that (y = 0.54) and 0.02 m behind the origin, the back of the pelvis
//             is about 0.16 m behind the origin, the knees are about 0.40 m in front of it and the feet are flat on
//             the floor (y = 0). Short legs stand on their toes or dangle. A seated adult's eyes are at about 1.24 m.
//             Set person.seatHeight for other seats; do not move obj in y.
//   'drive' : obj.position is the seat point itself (vehicle `seat`): thigh underside at y = 0, back reclined,
//             feet about 0.26 m below and 0.66 m ahead, hands on a wheel in front of the chest.
//   'ride'  : obj.position is the saddle point: thigh underside at y = 0, legs astride. person.straddle (default
//             0.26 m) is the half distance between the ankles: about 0.30 for a horse; below 0.20 means a bicycle
//             (0.12 suits one): the body leans to the handlebars and the feet turn the pedals with speed.
//
// Budget (measured over 320 random looks): 1010 to 1240 triangles per person, 1110 on average, face included.
// Props add 14 (phone), 58 (camera), 60 (cup), 86 (backpack) and 94 (suitcase) while switched on.
// update() allocates nothing; building a person takes about 1 ms.
import * as THREE from '../three.js';
import { clamp, lerp, smooth, hash, rng, mix, shade, TAU } from '../core/util.js';

// ---------------------------------------------------------------------------------------------- bones
const BONES = ['root', 'spine', 'chest', 'neck', 'head', 'uaL', 'faL', 'haL', 'fiL', 'uaR', 'faR', 'haR', 'fiR',
  'thL', 'shL', 'foL', 'toL', 'thR', 'shR', 'foR', 'toR', 'case'];
const B = {}; BONES.forEach((n, i) => { B[n] = i; });
const PARENT = { spine: 'root', chest: 'spine', neck: 'chest', head: 'neck', uaL: 'chest', faL: 'uaL', haL: 'faL', fiL: 'haL',
  uaR: 'chest', faR: 'uaR', haR: 'faR', fiR: 'haR', thL: 'root', shL: 'thL', foL: 'shL', toL: 'foL', thR: 'root', shR: 'thR', foR: 'shR', toR: 'foR' };

let MATERIAL = null;
function sharedMaterial() {
  if (!MATERIAL) MATERIAL = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8, metalness: 0 });
  return MATERIAL;
}

// ---------------------------------------------------------------------------------------------- colour
const _c = new THREE.Color();
/** '#rrggbb' -> linear [r,g,b], optionally multiplied (ambient occlusion baked into vertex colours). */
function lin(hex, k = 1) { _c.set(hex); return [_c.r * k, _c.g * k, _c.b * k]; }
const dim = (c, k) => [c[0] * k, c[1] * k, c[2] * k];

// ---------------------------------------------------------------------------------------------- mesh builder
function mesher() {
  const P = [], N = [], C = [], SI = [], SW = [], G = { body: [] };
  let cur = G.body;
  const m = {
    P, N, C, SI, SW, G,
    group(name) { cur = G[name] || (G[name] = []); return m; },
    /** vertex bound to one or two bones (w1 = weight of b1); its normal is filled in by normals() */
    v(x, y, z, c, b0, b1 = 0, w1 = 0) {
      P.push(x, y, z); N.push(0, 0, 0); C.push(c[0], c[1], c[2]); SI.push(b0, b1, 0, 0); SW.push(1 - w1, w1, 0, 0);
      return P.length / 3 - 1;
    },
    tri(a, b, c) { cur.push(a, b, c); },
    count() { return P.length / 3; },
    mark() { return cur.length; },
  };
  return m;
}

/** Closed ring of n points around (cx, y, cz): angle 0 is the front (+Z), increasing towards +X.
 *  rx / rzf / rzb = half width, front depth, back depth; pw = superellipse exponent (2 = ellipse, more = boxier). */
function ring(n, cx, y, cz, rx, rzf, rzb = rzf, pw = 2, fn = null) {
  const pts = [], e = 2 / pw;
  for (let k = 0; k < n; k++) {
    const a = k / n * TAU, s = Math.sin(a), c = Math.cos(a);
    let x = rx * Math.sign(s) * Math.pow(Math.abs(s), e), z = (c >= 0 ? rzf : rzb) * Math.sign(c) * Math.pow(Math.abs(c), e), yy = y;
    const p = [cx + x, yy, cz + z];
    if (fn) fn(p, a, k);
    pts.push(p);
  }
  return pts;
}

/** Skin a list of rings: { pts, c, b0, b1, w1, brk }. c and w1 may be functions of the column index; a ring with one
 *  point is an apex (fan); brk starts a new strip (no faces to the previous ring). Winding is decided per ring pair
 *  so that faces look away from the pair's centre, which also makes mirrored copies come out right. */
function loft(m, rings, open = false) {
  let prev = null, prevR = null;
  for (const r of rings) {
    const n = r.pts.length, ids = new Array(n);
    for (let k = 0; k < n; k++) {
      const p = r.pts[k], c = typeof r.c === 'function' ? r.c(k) : r.c;
      const w = typeof r.w1 === 'function' ? r.w1(k) : (r.w1 || 0);
      const b0 = typeof r.b0 === 'function' ? r.b0(k) : r.b0, b1 = typeof r.b1 === 'function' ? r.b1(k) : (r.b1 === undefined ? b0 : r.b1);
      ids[k] = m.v(p[0], p[1], p[2], c, b0, b1, w);
    }
    if (prev && !r.brk) {
      const tris = [], a = prevR.pts, b = r.pts, na = a.length, nb = n;
      if (na > 1 && nb > 1) { const cnt = open ? na - 1 : na; for (let k = 0; k < cnt; k++) { const k2 = (k + 1) % na; tris.push(prev[k], prev[k2], ids[k2], prev[k], ids[k2], ids[k]); } }
      else if (nb === 1) { const cnt = open ? na - 1 : na; for (let k = 0; k < cnt; k++) tris.push(prev[k], prev[(k + 1) % na], ids[0]); }
      else { const cnt = open ? nb - 1 : nb; for (let k = 0; k < cnt; k++) tris.push(ids[(k + 1) % nb], ids[k], prev[0]); }
      // orientation test against the centre of the two rings
      let cx = 0, cy = 0, cz = 0; for (const p of a) { cx += p[0] / na / 2; cy += p[1] / na / 2; cz += p[2] / na / 2; } for (const p of b) { cx += p[0] / nb / 2; cy += p[1] / nb / 2; cz += p[2] / nb / 2; }
      let sum = 0; const P = m.P;
      for (let i = 0; i < tris.length; i += 3) {
        const i0 = tris[i] * 3, i1 = tris[i + 1] * 3, i2 = tris[i + 2] * 3;
        const ux = P[i1] - P[i0], uy = P[i1 + 1] - P[i0 + 1], uz = P[i1 + 2] - P[i0 + 2], vx = P[i2] - P[i0], vy = P[i2 + 1] - P[i0 + 1], vz = P[i2 + 2] - P[i0 + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        sum += nx * ((P[i0] + P[i1] + P[i2]) / 3 - cx) + ny * ((P[i0 + 1] + P[i1 + 1] + P[i2 + 1]) / 3 - cy) + nz * ((P[i0 + 2] + P[i1 + 2] + P[i2 + 2]) / 3 - cz);
      }
      const flip = typeof r.flip === 'boolean' ? r.flip : sum < 0;
      for (let i = 0; i < tris.length; i += 3) flip ? m.tri(tris[i], tris[i + 2], tris[i + 1]) : m.tri(tris[i], tris[i + 1], tris[i + 2]);
    }
    prev = ids; prevR = r; r.ids = ids;
  }
  return rings;
}

/** Area weighted smooth normals for every vertex made so far (vertices are only shared inside one smooth surface). */
function normals(m) {
  const { P, N, G } = m;
  for (const g in G) {
    const I = G[g];
    for (let i = 0; i < I.length; i += 3) {
      const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      N[a] += nx; N[a + 1] += ny; N[a + 2] += nz; N[b] += nx; N[b + 1] += ny; N[b + 2] += nz; N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
    }
  }
  for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1; N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
}

/** Drop a point onto the body surface: along Z (axis 2, u = x, v = y) or along Y (axis 1, u = x, v = z), looking at
 *  the triangles [i0, i1) of the body group from the dir side. Returns a decal vertex pushed `off` along the surface
 *  normal with interpolated normal and skin weights, or -1 when nothing is hit. */
function drop(m, i0, i1, u, v, axis, dir, off, col) {
  const { P, N, SI, SW } = m, I = m.G.body, ua = 0, va = axis === 2 ? 1 : 2;
  let best = -Infinity, bi = -1, bw0 = 0, bw1 = 0, bw2 = 0;
  for (let i = i0; i < i1; i += 3) {
    const a = I[i] * 3, b = I[i + 1] * 3, c = I[i + 2] * 3;
    const ax = P[a + ua], ay = P[a + va], bx = P[b + ua], by = P[b + va], cx = P[c + ua], cy = P[c + va];
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-12) continue;
    const w0 = ((by - cy) * (u - cx) + (cx - bx) * (v - cy)) / d, w1 = ((cy - ay) * (u - cx) + (ax - cx) * (v - cy)) / d, w2 = 1 - w0 - w1;
    if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue;
    const nn = (N[a + axis] * w0 + N[b + axis] * w1 + N[c + axis] * w2) * dir;
    if (nn <= 0.05) continue;
    const h = (P[a + axis] * w0 + P[b + axis] * w1 + P[c + axis] * w2) * dir;
    if (h > best) { best = h; bi = i; bw0 = w0; bw1 = w1; bw2 = w2; }
  }
  if (bi < 0) return -1;
  const ids = [I[bi], I[bi + 1], I[bi + 2]], ws = [bw0, bw1, bw2];
  let x = 0, y = 0, z = 0, nx = 0, ny = 0, nz = 0; const bones = [], wts = [];
  for (let j = 0; j < 3; j++) {
    const k = ids[j] * 3, w = ws[j]; x += P[k] * w; y += P[k + 1] * w; z += P[k + 2] * w; nx += N[k] * w; ny += N[k + 1] * w; nz += N[k + 2] * w;
    for (let q = 0; q < 2; q++) { const bn = SI[ids[j] * 4 + q], bw = SW[ids[j] * 4 + q] * w; if (bw <= 0) continue; const f = bones.indexOf(bn); if (f < 0) { bones.push(bn); wts.push(bw); } else wts[f] += bw; }
  }
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  while (bones.length > 4) { let mi = 0; for (let q = 1; q < bones.length; q++) if (wts[q] < wts[mi]) mi = q; bones.splice(mi, 1); wts.splice(mi, 1); }
  let ws4 = 0; for (const w of wts) ws4 += w;
  P.push(x + nx * off, y + ny * off, z + nz * off); N.push(nx, ny, nz); m.C.push(col[0], col[1], col[2]);
  for (let q = 0; q < 4; q++) { SI.push(bones[q] || 0); SW.push((wts[q] || 0) / ws4); }
  return P.length / 3 - 1;
}
/** Triangle between decal vertices, wound to agree with their normals. Skips triangles with a missing corner. */
function dtri(m, a, b, c) {
  if (a < 0 || b < 0 || c < 0) return;
  const { P, N } = m, i0 = a * 3, i1 = b * 3, i2 = c * 3;
  const ux = P[i1] - P[i0], uy = P[i1 + 1] - P[i0 + 1], uz = P[i1 + 2] - P[i0 + 2], vx = P[i2] - P[i0], vy = P[i2 + 1] - P[i0 + 1], vz = P[i2 + 2] - P[i0 + 2];
  const d = (uy * vz - uz * vy) * N[i0] + (uz * vx - ux * vz) * N[i0 + 1] + (ux * vy - uy * vx) * N[i0 + 2];
  d >= 0 ? m.tri(a, b, c) : m.tri(a, c, b);
}
/** Convex decal polygon given as [[u, v], ...]: fan from the first point. */
function dpoly(m, range, pts, col, off, axis = 2, dir = 1) {
  const ids = pts.map(p => drop(m, range[0], range[1], p[0], p[1], axis, dir, off, p[2] || col));
  for (let i = 1; i + 1 < ids.length; i++) dtri(m, ids[0], ids[i], ids[i + 1]);
  return ids;
}
/** Decal band: rows = [[v, u0, u1, ...], ...] with the same number of u per row; neighbours are joined by quads. */
function dband(m, range, rows, col, off, axis = 2, dir = 1) {
  let prev = null;
  for (const r of rows) {
    const ids = r.slice(1).map(u => drop(m, range[0], range[1], u, r[0], axis, dir, off, col));
    if (prev && prev.length === ids.length) for (let k = 0; k + 1 < ids.length; k++) { dtri(m, prev[k], prev[k + 1], ids[k + 1]); dtri(m, prev[k], ids[k + 1], ids[k]); }
    prev = ids;
  }
}
/** Flat shaded box / prism helper for props: every face gets its own vertices. pts = 8 corners (bottom 4, top 4). */
function hardQuad(m, a, b, c, d, col, bone) {
  const i = [a, b, c, d].map(p => m.v(p[0], p[1], p[2], col, bone));
  m.tri(i[0], i[1], i[2]); m.tri(i[0], i[2], i[3]);
}
function box(m, x0, y0, z0, x1, y1, z1, col, bone, colTop = col) {
  const p = (x, y, z) => [x, y, z];
  hardQuad(m, p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1), col, bone);   // +z
  hardQuad(m, p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0), col, bone);   // -z
  hardQuad(m, p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1), col, bone);   // +x
  hardQuad(m, p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0), col, bone);   // -x
  hardQuad(m, p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0), colTop, bone); // +y
  hardQuad(m, p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1), col, bone);   // -y
}

// ---------------------------------------------------------------------------------------------- look -> build spec
const UNIFORM = {
  airline: { top: '#1d2c50', kind: 'suit', shirt: '#f1f1ec', accent: '#ffc629', bottom: '#1d2c50', shoes: '#15151a', badge: '#d8b24a' },
  crew: { top: '#1d2c50', kind: 'vest', shirt: '#f3f3ef', accent: '#8e1b2e', bottom: '#1d2c50', shoes: '#15151a', badge: '#d8b24a' },
  police: { top: '#a3c4e4', kind: 'shirt', shirt: '#a3c4e4', accent: '#1a2236', bottom: '#1a2236', shoes: '#111114', badge: '#d8b24a', epaulette: '#1a2236', belt: '#0e0e11' },
  security: { top: '#2b2f37', kind: 'vest', shirt: '#eeeeea', accent: '#22252b', bottom: '#1d1f25', shoes: '#111114', badge: '#ffc629', belt: '#0e0e11', backStripe: '#ffc629' },
  barista: { kind: 'apron', apron: '#2f4a3b', shoes: null },
  hotel: { top: '#7d1a2b', kind: 'suit', shirt: '#f3efe4', accent: '#17171b', bottom: '#1b1b20', shoes: '#111114', badge: '#d8b24a' },
  pilot: { top: '#161c2e', kind: 'suit', shirt: '#f5f5f2', accent: '#101218', bottom: '#161c2e', shoes: '#0e0e11', badge: '#d8b24a', cuff: '#d8b24a', cap: '#161c2e' },
};
const EYES = ['#3a2a1d', '#4a3322', '#2c2018', '#5b4630', '#536a7c', '#4d6a55', '#3d3027'];
const GEAR = ['#20242c', '#3a4252', '#7a1f2b', '#1f4e5a', '#8a8d92', '#2c3e2f', '#c7a44a', '#4a3a6a', '#b6452c'];

function resolve(look) {
  const L = Object.assign({}, look), seed = hash(JSON.stringify(look)), r = rng(seed);
  const child = L.age === 'child', senior = L.age === 'senior', fem = !!L.female;
  const skin = L.skin || '#d9a57f';
  let hair = L.hair || '#3a2a1e';
  if (senior) hair = mix(hair, r() < 0.5 ? '#e4e3df' : '#a9a8a4', 0.82);
  const S = {
    seed, child, senior, fem, skin, hair, age: L.age || 'adult', build: clamp(L.build ?? 0.5, 0, 1),
    hairStyle: L.hairStyle || 'short', hat: L.hat || ['#30384a', '#7a2f2f', '#3d5a45', '#c9b79a', '#55506e', '#26262b'][Math.floor(r() * 6)],
    brow: mix(hair, '#241a14', senior ? 0.15 : 0.45), lip: fem ? mix(skin, '#a93442', 0.48) : mix(skin, '#7c3a35', 0.3),
    eye: L.eyes || EYES[Math.floor(r() * EYES.length)], beard: fem || child ? 'none' : (L.beard || 'none'), glasses: !!L.glasses,
    top: L.top || '#4b6a8a', kind: L.topStyle === 'jacket' ? 'jacket' : L.topStyle === 'coat' ? 'coat' : 'tee',
    bottom: L.bottom || '#2c3448', bottomStyle: L.bottomStyle || 'pants', shoes: L.shoes || '#2b2b2e',
    inner: null, tie: null, scarf: null, lapel: false, belt: null, apron: null, badge: null, epaulette: null, cuff: null, backStripe: null,
    sleeves: 'long', sleeveCol: null, legSkin: skin, hatStyle: null, uniform: UNIFORM[L.uniform] ? L.uniform : null,
    gear: L.gear || GEAR[Math.floor(r() * GEAR.length)], v: [r(), r(), r(), r(), r(), r()],
  };
  S.skirtLong = L.skirtLong === undefined ? S.hairStyle === 'hijab' : !!L.skirtLong;
  if (['cap', 'beanie', 'hijab'].includes(S.hairStyle)) S.hatStyle = S.hairStyle;
  if (S.kind === 'tee') S.sleeves = S.v[0] < 0.75 ? 'short' : 'long';
  if (S.kind === 'jacket') S.inner = S.v[0] < 0.6 ? mix(S.top, S.v[1] < 0.5 ? '#f0eee8' : '#22242a', 0.85) : null;
  const U = UNIFORM[S.uniform];
  if (U) {
    if (U.kind === 'apron') { S.apron = U.apron; if (S.kind !== 'tee') S.kind = 'tee'; S.sleeves = 'long'; S.top = S.v[2] < 0.5 ? '#26272c' : '#ecebe6'; S.bottom = '#24262c'; S.bottomStyle = 'pants'; }
    else {
      S.top = U.top; S.bottom = U.bottom; S.shoes = U.shoes; S.badge = U.badge; S.belt = U.belt || null; S.epaulette = U.epaulette || null;
      S.cuff = U.cuff || null; S.backStripe = U.backStripe || null; S.inner = U.shirt;
      S.kind = U.kind; S.sleeves = U.kind === 'shirt' ? 'short' : 'long'; S.sleeveCol = U.kind === 'vest' ? U.shirt : null;
      if (U.kind === 'suit') S.lapel = true;
      if (fem && (S.uniform === 'airline' || S.uniform === 'crew' || S.uniform === 'hotel')) { S.scarf = U.accent; S.bottomStyle = 'skirt'; S.legSkin = mix(skin, '#6b4a3a', 0.28); }
      else { S.tie = U.accent; S.bottomStyle = 'pants'; }
      if (U.cap && S.hairStyle !== 'hijab') { S.hatStyle = 'pilot'; S.hat = U.cap; }
    }
  }
  if (S.hairStyle === 'hijab' && S.bottomStyle === 'shorts') S.bottomStyle = 'pants';
  const light = (parseInt(S.shoes.slice(1, 3), 16) + parseInt(S.shoes.slice(3, 5), 16) + parseInt(S.shoes.slice(5, 7), 16)) / 3;
  S.sole = S.uniform ? shade(S.shoes, -0.3) : (S.v[3] < 0.55 || light > 150 ? '#e6e3dc' : shade(S.shoes, -0.35));
  return { L, S };
}

/** Skeleton and body measurements in metres for one look. Fractions follow standard anthropometry (Drillis and Contini). */
function measure(L, S) {
  const { child, fem } = S, b = S.build;
  const H = child ? clamp(L.height || 1.25, 1.05, 1.45) : clamp(L.height || (fem ? 1.65 : 1.76), 1.5, 2.0);
  const s = H / 1.75, cu = child ? clamp((H - 1.05) / 0.4, 0, 1) : 1;
  const hh = child ? lerp(0.198, 0.214, cu) : (fem ? 0.226 : 0.236) * (0.8 + 0.2 * H / (fem ? 1.65 : 1.76));
  const sole = 0.022 * Math.min(1, s * 1.1), chinY = H - hh, Hc = chinY - sole;
  const hipY = (child ? lerp(0.585, 0.602, cu) : fem ? 0.604 : 0.609) * Hc + sole, ankleY = 0.045 * Hc + sole, kneeY = (hipY + ankleY) / 2;
  const acromY = 0.94 * Hc + sole, shY = acromY - 0.045 * s, armK = child ? 0.97 : 1;
  const lr = (0.9 + 0.2 * b) * s * (fem ? 0.9 : 1) * (child ? 0.96 : 1), footLen = 0.152 * H + 0.02;
  const M = {
    H, s, b, hh, k: hh / 0.228, sole, chinY, Hc, hipY, ankleY, kneeY, acromY, shY, lr, footLen,
    thigh: hipY - kneeY, shin: kneeY - ankleY, hipX: (fem ? 0.052 : 0.05) * H, shX: (child ? 0.095 : fem ? 0.095 : 0.104) * H,
    neckY: 0.968 * Hc + sole, notchY: 0.937 * Hc + sole, spineY: 0.707 * Hc + sole, chestY: 0.805 * Hc + sole, bustY: 0.832 * Hc + sole, waistY: 0.715 * Hc + sole,
    ua: 0.163 * H * armK, fa: 0.146 * H * armK, hand: 0.106 * H * (child ? 1.05 : 1), armZ: -0.01 * s,
    neckR: (fem ? 0.052 : 0.061) * (0.9 + 0.2 * b) * (child ? 0.74 + 0.1 * cu : Math.pow(s, 0.7)), headZ: 0.012 * s,
    dHeel: 0.2 * footLen, dBall: 0.47 * footLen, dToe: 0.75 * footLen, thR: (fem ? 0.09 : 0.085) * (0.9 + 0.2 * b) * s * (child ? 0.95 : 1),
  };
  M.elbowY = shY - M.ua; M.wristY = M.elbowY - M.fa; M.rootY = hipY + 0.04 * s;
  // rest positions of the bones in obj space (all rest rotations are identity)
  const R = M.rest = {};
  R.root = [0, M.rootY, 0]; R.spine = [0, M.spineY, -0.008 * s]; R.chest = [0, M.chestY, -0.014 * s];
  R.neck = [0, M.neckY, -0.024 * s]; R.head = [0, chinY + 0.3 * hh, M.headZ - 0.02 * M.k];
  for (const [sd, sx] of [['L', 1], ['R', -1]]) {
    R['ua' + sd] = [sx * M.shX, shY, M.armZ]; R['fa' + sd] = [sx * M.shX, M.elbowY, M.armZ]; R['ha' + sd] = [sx * M.shX, M.wristY, M.armZ];
    R['fi' + sd] = [sx * M.shX, M.wristY - 0.52 * M.hand, M.armZ];
    R['th' + sd] = [sx * M.hipX, hipY, 0]; R['sh' + sd] = [sx * M.hipX, kneeY, 0]; R['fo' + sd] = [sx * M.hipX, ankleY, 0];
    R['to' + sd] = [sx * M.hipX, sole * 0.6, M.dBall];
  }
  R.case = [0, 0, 0];
  return M;
}

// ---------------------------------------------------------------------------------------------- body geometry
function interp(tab, y) {
  if (y <= tab[0][0]) return tab[0];
  for (let i = 1; i < tab.length; i++) if (y <= tab[i][0]) { const a = tab[i - 1], b = tab[i], t = (y - a[0]) / (b[0] - a[0]); return a.map((v, j) => v + (b[j] - v) * t); }
  return tab[tab.length - 1];
}
function palette(S) {
  const K = {};
  for (const k of ['skin', 'hair', 'brow', 'lip', 'eye', 'hat', 'top', 'bottom', 'shoes', 'sole', 'legSkin', 'gear']) K[k] = lin(S[k]);
  for (const k of ['inner', 'tie', 'scarf', 'belt', 'apron', 'badge', 'epaulette', 'cuff', 'backStripe', 'sleeveCol']) K[k] = S[k] ? lin(S[k]) : null;
  return K;
}

function buildTorso(m, M, S, K) {
  const { s, b, hipY } = M, fem = S.fem && !S.child, wf = (0.93 + 0.14 * b) * s * (S.child ? 0.93 : 1);
  const yHip = hipY - 0.015 * s, yBelt = hipY + 0.085 * s, ySh = M.acromY - 0.012 * s, yArm = M.shY - 0.06 * s;
  // y, half width, depth front, depth back, centre z, superellipse exponent (values for a 1.75 m body)
  const base = fem ? [[yHip, .176, .104, .120, 0, 2.4], [yBelt, .160, .102, .104, 0, 2.4], [M.waistY, .126, .094, .088, 0, 2.3], [M.chestY, .136, .100, .098, 0, 2.3], [M.bustY, .146, .130, .104, 0, 2.4], [yArm, .150, .102, .108, -.004, 2.4], [ySh, 0, .058, .078, -.012, 2.2]]
    : S.child ? [[yHip, .156, .100, .108, 0, 2.3], [yBelt, .150, .104, .098, 0, 2.3], [M.waistY, .143, .106, .092, 0, 2.3], [M.chestY, .146, .108, .100, 0, 2.4], [M.bustY, .150, .108, .106, 0, 2.4], [yArm, .152, .098, .108, -.004, 2.4], [ySh, 0, .058, .078, -.012, 2.2]]
      : [[yHip, .168, .105, .115, 0, 2.4], [yBelt, .158, .108, .100, 0, 2.4], [M.waistY, .143, .105, .092, 0, 2.4], [M.chestY, .152, .112, .105, 0, 2.5], [M.bustY, .162, .118, .115, 0, 2.5], [yArm, .168, .105, .118, -.004, 2.5], [ySh, 0, .062, .085, -.012, 2.2]];
  for (const r of base) { r[1] *= wf; r[2] *= wf; r[3] *= wf; r[4] *= s; }
  base[6][1] = M.shX - 0.004 * s;
  const belly = (b - 0.5) * (b > 0.5 ? 0.15 : 0.05) * s;
  base[1][2] += belly * 0.7; base[2][2] += belly; base[3][2] += belly * 0.45; base[2][1] *= 0.92 + 0.16 * b; base[1][1] *= 0.96 + 0.08 * b;
  const kind = S.kind, th = { tee: .004, shirt: .004, vest: .007, jacket: .010, suit: .008, coat: .013 }[kind] * s;
  const hemY = kind === 'tee' ? hipY + 0.012 * s : kind === 'jacket' ? hipY - 0.012 * s : kind === 'vest' ? hipY + 0.055 * s : kind === 'shirt' ? yBelt : hipY - 0.05 * s;
  const wAt = y => y <= yBelt ? [B.root, B.root, 0] : y <= M.waistY ? [B.root, B.spine, 0.85 * (y - yBelt) / (M.waistY - yBelt)]
    : y <= M.chestY ? [B.spine, B.chest, 0.55 * (y - M.waistY) / (M.chestY - M.waistY)] : y <= M.bustY ? [B.spine, B.chest, 0.55 + 0.45 * (y - M.chestY) / (M.bustY - M.chestY)] : [B.chest, B.chest, 0];
  const mk = (y, ex, c, brk, dy = 0) => { const p = interp(base, y), w = wAt(y); return { pts: ring(12, 0, y + dy, p[4], p[1] + ex, p[2] + ex, p[3] + ex, p[5]), c, b0: w[0], b1: w[1], w1: w[2], brk }; };
  const i0 = m.mark(), ys = base.map(r => r[0]), rings = [{ pts: [[0, hipY - 0.095 * s, 0.012 * s]], c: dim(K.bottom, 0.7), b0: B.root }];
  if (kind === 'shirt') {                       // tucked in, optional belt
    rings.push(mk(yHip, 0.003 * s, K.bottom), mk(yBelt - 0.024 * s, 0.003 * s, K.bottom));
    if (K.belt) rings.push(mk(yBelt - 0.024 * s, 0.006 * s, K.belt, true), mk(yBelt + 0.014 * s, 0.006 * s, K.belt));
    rings.push(mk(yBelt + 0.014 * s, th, K.top, true));
  } else {
    for (const y of ys) if (y < hemY - 0.012 * s) rings.push(mk(y, 0.003 * s, K.bottom));
    rings.push(mk(hemY, 0.003 * s, K.bottom));
    if (kind === 'coat') rings.push(mk(hemY, th, K.top, true));
    else rings.push(mk(hemY, th + 0.005 * s, dim(K.top, 0.88), true, -0.004 * s));
  }
  const yTop0 = kind === 'shirt' ? yBelt + 0.03 * s : hemY + 0.012 * s;
  for (const y of ys) if (y > yTop0) rings.push(mk(y, th, y > yArm ? K.top : dim(K.top, 0.97)));
  const yc = (M.notchY + M.neckY) / 2 + 0.014 * s, dyc = (M.neckY - M.notchY) / 2 + 0.004 * s;
  rings.push({ pts: ring(12, 0, yc, -0.02 * s, M.neckR * 1.14 + 0.005 * s + th * 0.4, M.neckR * 1.06 + 0.005 * s + th * 0.4, M.neckR * 1.1 + 0.006 * s + th * 0.4, 2, (p, a) => { p[1] += -dyc * Math.cos(a) + 0.014 * s * Math.abs(Math.sin(a)); }), c: K.top, b0: B.chest });
  loft(m, rings);
  const T = { range: [i0, m.mark()], base, th, hemY, yHip, yBelt, yArm, ySh, ys, wAt };
  // one tube around both thighs: skirt, or the lower part of a coat
  const skirt = (yTop, ex, yHem, c, flare) => {
    M.coverY = Math.min(M.coverY === undefined ? 9 : M.coverY, yHem);
    const p = interp(base, yTop), rl = M.thR * interp(M.legTab, yHem)[1];
    const hw = M.hipX + rl + flare, wside = k => { const sn = Math.sin(k / 12 * TAU); return sn > 0.3 ? 0 : sn < -0.3 ? 1 : 0.5; };
    const long = yHem < M.kneeY - 0.2 * M.shin, lb = long ? B.shL : B.thL, rb = long ? B.shR : B.thR, rs = [{ pts: ring(12, 0, yTop, p[4], p[1] + ex, p[2] + ex, p[3] + ex, p[5]), c, b0: B.root }];
    if (long) { const rk = M.thR * 0.66 + flare; rs.push({ pts: ring(12, 0, M.kneeY, -0.004, M.hipX + rk, rk * 1.25, rk * 1.4, 2.6), c: dim(c, 0.97), b0: B.thL, b1: B.thR, w1: wside }); }
    rs.push({ pts: ring(12, 0, yHem, -0.004, hw, rl + flare * 1.3, rl + flare * 1.5, 2.6), c: dim(c, 0.93), b0: lb, b1: rb, w1: wside },
      { pts: ring(12, 0, yHem + 0.012 * s, -0.004, hw * 0.82, rl * 0.9, rl * 0.9, 2.6), c: dim(c, 0.45), b0: lb, b1: rb, w1: wside });
    loft(m, rs);
  };
  if (S.bottomStyle === 'skirt') skirt(yHip, 0.006 * s, S.uniform ? M.kneeY + 0.03 * M.thigh / 0.42 : S.skirtLong ? M.ankleY + 0.1 * s : M.kneeY + lerp(0.2, -0.1, S.v[4]) * M.thigh / 0.42, K.bottom, kind === 'coat' ? 0.012 * s : S.skirtLong ? 0.05 * s : 0.03 * s);
  if (kind === 'coat') skirt(hemY, th, M.kneeY + 0.1 * M.thigh / 0.42, K.top, S.bottomStyle === 'skirt' ? 0.06 * s : 0.035 * s);
  return T;
}

function buildLeg(m, M, S, K, sx) {
  const { s, hipY, kneeY, ankleY, thigh: th, shin: sh } = M, rT = M.thR, x = sx * M.hipX, sd = sx > 0 ? 0 : 4;
  const tab = M.legTab, bw = y => y > kneeY + 0.07 * th ? [B.thL + sd, B.thL + sd, 0] : y < kneeY - 0.07 * sh ? [B.shL + sd, B.shL + sd, 0] : [B.thL + sd, B.shL + sd, 0.5];
  const mk = (y, ex, c, brk, k = 1) => {
    const p = interp(tab, y), w = bw(y), knee = Math.abs(y - kneeY) < 1e-4;
    return { pts: ring(8, x, y, p[3] * rT, (p[1] * rT + ex) * k, (p[2] * rT + ex) * k, undefined, 2, knee ? (q, a, i) => { if (i === 0) q[2] += 0.11 * rT * p[2]; else if (i === 1 || i === 7) q[2] += 0.04 * rT; } : null), c, b0: w[0], b1: w[1], w1: w[2], brk };
  };
  const anat = [hipY, hipY - 0.42 * th, kneeY + 0.14 * th, kneeY, kneeY - 0.14 * sh, kneeY - 0.32 * sh, kneeY - 0.72 * sh, ankleY + 0.012 * s];
  const style = S.bottomStyle, rings = [];
  const gc = style === 'skirt' ? K.legSkin : K.bottom, ex = style === 'pants' ? 0.005 * s : style === 'shorts' ? 0.009 * s : 0;
  const top = M.coverY === undefined ? 9 : M.coverY + 0.3 * th, i0 = Math.min(anat.findIndex(y => y <= top), 5);   // hidden under a skirt or coat
  rings.push({ pts: [[x, anat[i0] + 0.5 * rT, 0]], c: gc, b0: bw(anat[i0])[0] });
  if (style === 'pants') {
    for (let i = i0; i < 5; i++) rings.push(mk(anat[i], ex, i === 0 ? dim(gc, 0.92) : gc));
    const yH = ankleY + 0.024 * s, fit = S.uniform ? 0.55 : S.v[5], hr = lerp(0.52, 0.76, fit) * rT;
    rings.push({ pts: ring(8, x, yH, 0.004, hr, hr * 1.12, hr), c: dim(gc, 0.95), b0: B.shL + sd });
    rings.push({ pts: [[x, yH + 0.03 * s, 0]], c: dim(gc, 0.35), b0: B.shL + sd });
  } else {
    const yS = style === 'shorts' ? kneeY + lerp(0.1, 0.42, S.v[4]) * th : hipY + 1;
    let cut = i0 > 0 && anat[i0] < yS - 0.015 * s;
    for (let i = i0; i < anat.length; i++) {
      const y = anat[i];
      if (!cut && y < yS - 0.015 * s && style === 'shorts') { cut = true; rings.push(mk(yS, ex + 0.004 * s, gc), mk(yS + 0.004 * s, 0, dim(gc, 0.45)), mk(yS + 0.004 * s, 0, dim(K.legSkin, 0.9), true)); }
      if (style === 'shorts' && !cut) rings.push(mk(y, ex, gc)); else rings.push(mk(y, 0, K.legSkin));
    }
  }
  loft(m, rings);
}

function buildArm(m, M, S, K, sx) {
  const { s, shY, elbowY, wristY, ua, fa } = M, x = sx * M.shX, z = M.armZ, sd = sx > 0 ? 0 : 4;
  const rD = (S.fem ? 0.05 : 0.052) * M.lr / (S.fem ? 0.9 : 1) * (S.fem ? 0.93 : 1);
  const tab = [[wristY + 0.004 * s, .40, .54], [elbowY - 0.18 * fa, .70, .80], [elbowY, .72, .72], [elbowY + 0.16 * ua, .76, .76], [shY - 0.5 * ua, .87, .87], [shY, 1, 1]];
  const bw = y => y > elbowY + 0.07 * ua ? [B.uaL + sd, B.uaL + sd, 0] : y < elbowY - 0.07 * fa ? [B.faL + sd, B.faL + sd, 0] : [B.uaL + sd, B.faL + sd, 0.5];
  const mk = (y, ex, c, brk) => {
    const p = interp(tab, y), w = bw(y), elbow = Math.abs(y - elbowY) < 1e-4;
    return { pts: ring(6, x, y, z, p[1] * rD + ex, p[2] * rD + ex, undefined, 2, elbow ? (q, a, i) => { if (i === 3) q[2] -= 0.13 * rD; } : null), c, b0: w[0], b1: w[1], w1: w[2], brk };
  };
  const long = S.sleeves === 'long', sc = K.sleeveCol || K.top;
  const ex = (S.kind === 'tee' || S.kind === 'shirt' || S.kind === 'vest' ? 0.004 : S.kind === 'coat' ? 0.011 : 0.008) * s;
  const rings = [{ pts: [[x - sx * 0.036 * s, M.acromY - 0.003 * s + ex, z]], c: sc, b0: B.uaL + sd }, { pts: ring(6, x - sx * 0.013 * s, shY + 0.03 * s, z, 0.74 * (rD + ex), 0.78 * (rD + ex)), c: sc, b0: B.uaL + sd }, mk(shY, ex, sc)];
  if (long) {
    rings.push(mk(elbowY + 0.16 * ua, ex, sc), mk(elbowY, ex, sc), mk(elbowY - 0.18 * fa, ex, sc));
    if (K.cuff) { const y1 = wristY + 0.085 * s, y0 = wristY + 0.058 * s; rings.push(mk(y1, ex, sc), mk(y1, ex + 0.001, K.cuff, true), mk(y0, ex + 0.001, K.cuff), mk(y0, ex, sc, true)); }
    const yC = wristY + 0.02 * s;
    rings.push(mk(yC, ex + 0.004 * s, sc), mk(yC + 0.006 * s, 0, dim(sc, 0.45)));
  } else {
    const yS = shY - (S.kind === 'shirt' ? 0.62 : 0.5) * ua;
    rings.push(mk(yS, ex + 0.002 * s, sc), mk(yS + 0.004 * s, 0, dim(sc, 0.45)), mk(yS + 0.004 * s, 0, dim(K.skin, 0.9), true));
    rings.push(mk(elbowY + 0.16 * ua, 0, K.skin), mk(elbowY, 0, K.skin), mk(elbowY - 0.18 * fa, 0, K.skin), mk(wristY + 0.004 * s, 0, K.skin));
  }
  loft(m, rings);
  // hand: mitten with a thumb; the finger half hangs on its own bone so it can curl or open
  const hl = M.hand, hs = hl / 0.1855, ha = B.haL + sd, fi = B.fiL + sd, hr = (yy, t, w, c, b0, b1, w1, dx = 0) => ({ pts: ring(6, x + dx, yy, z, t * hs, w * hs), c, b0, b1, w1 });
  loft(m, [hr(wristY + 0.006 * s, .019, .027, K.skin, ha), hr(wristY - 0.24 * hl, .016, .041, K.skin, ha), hr(wristY - 0.52 * hl, .0125, .043, K.skin, ha, fi, 0.5),
    hr(wristY - 0.88 * hl, .009, .034, dim(K.skin, 0.96), fi), { pts: [[x, wristY - hl, z - 0.003]], c: dim(K.skin, 0.94), b0: fi }]);
  const t3 = (cx, cy, cz, r) => [[cx + r, cy, cz - r * 0.6], [cx - r, cy, cz - r * 0.6], [cx, cy, cz + r]];
  loft(m, [{ pts: t3(x - sx * 0.004 * hs, wristY - 0.16 * hl, z + 0.03 * hs, 0.013 * hs), c: K.skin, b0: ha }, { pts: t3(x - sx * 0.012 * hs, wristY - 0.4 * hl, z + 0.05 * hs, 0.011 * hs), c: K.skin, b0: ha },
    { pts: [[x - sx * 0.017 * hs, wristY - 0.6 * hl, z + 0.056 * hs]], c: dim(K.skin, 0.95), b0: ha }]);
}

function buildFoot(m, M, S, K, sx) {
  const x = sx * M.hipX, fl = M.footLen, fs = fl / 0.286, st = M.sole, sd = sx > 0 ? 0 : 4, fo = B.foL + sd, to = B.toL + sd;
  const sec = (z, w, h, tw, b0, b1, w1) => ({ pts: [[x - w, 0, z], [x + w, 0, z], [x + w, st * 1.1, z], [x + w * tw, h, z], [x - w * tw, h, z], [x - w, st * 1.1, z]],
    c: k => (k < 2 ? K.sole : k === 2 || k === 5 ? dim(K.shoes, 0.9) : K.shoes), b0, b1, w1 });
  loft(m, [{ pts: [[x, 0.035 * fs, -0.235 * fl]], c: dim(K.shoes, 0.85), b0: fo }, sec(-0.205 * fl, 0.03 * fs, 0.07 * fs, 0.7, fo), sec(-0.03 * fl, 0.041 * fs, M.ankleY + 0.03 * fs, 0.92, fo),
    sec(M.dBall, 0.05 * fs, 0.052 * fs, 0.62, fo, to, 0.5), sec(0.68 * fl, 0.042 * fs, 0.04 * fs, 0.6, to), { pts: [[x, 0.017 * fs, 0.765 * fl]], c: dim(K.shoes, 0.9), b0: to }]);
}

function buildNeck(m, M, S, K) {
  const { s, k } = M, r = M.neckR, yM = M.neckY + 0.42 * (M.chinY - M.neckY);
  loft(m, [{ pts: ring(8, 0, M.notchY - 0.03 * s, -0.02 * s, r * 1.14, r * 1.06, r * 1.1), c: dim(K.skin, 0.93), b0: B.chest },
    { pts: ring(8, 0, yM, -0.014 * s, r, r, r), c: dim(K.skin, 0.9), b0: B.neck },
    { pts: ring(8, 0, M.chinY + 0.07 * k, M.headZ - 0.014 * k, r * 0.97, r * 0.95, r), c: dim(K.skin, 0.8), b0: B.head }]);
}

/** Triangle wound so that its normal agrees with the direction (rx, ry, rz). */
function otri(m, a, b, c, rx, ry, rz) {
  const P = m.P, i0 = a * 3, i1 = b * 3, i2 = c * 3;
  const ux = P[i1] - P[i0], uy = P[i1 + 1] - P[i0 + 1], uz = P[i1 + 2] - P[i0 + 2], vx = P[i2] - P[i0], vy = P[i2 + 1] - P[i0 + 1], vz = P[i2 + 2] - P[i0 + 2];
  (uy * vz - uz * vy) * rx + (uz * vx - ux * vz) * ry + (ux * vy - uy * vx) * rz >= 0 ? m.tri(a, b, c) : m.tri(a, c, b);
}

// Head: a 12 x 7 grid (columns closer together on the face). Every cell belongs to one layer: skin, hair or hat.
// Hair and hats are the same grid pushed outwards, with small step faces where a thicker layer ends.
const HEAD_ANG = [0, 20, 48, 75, 100, 135, 180, 225, 260, 285, 312, 340];
function buildHead(m, M, S, K) {
  const k = M.k, y0 = M.chinY, z0 = M.headZ, hb = B.head, fem = S.fem && !S.child, bw = (S.build - 0.5) * 0.008;
  // per ring: y front, y side, y back, half width, depth front, depth back, x exponent, z exponent
  const R = [[0, .040, .066, (fem ? .055 : .059) + bw, .081, .062, fem ? 1.2 : 1.08, .72], [.047, .075, .092, .066 + bw, .090, .086, .95, .75], [.072, .095, .112, .071 + bw * 0.6, .090, .097, .85, .72],
    [.118, .125, .135, .074, .084, .102, .8, .65], [.146, .150, .158, .076, .092, .102, .82, .7], [.184, .186, .188, .071, .080, .094, .9, .8], [.214, .214, .214, .047, .048, .062, 1, 1]];
  if (S.child) { R[0][3] = .056; R[0][4] = .075; R[0][6] = 1.15; R[1][3] = .068; R[2][3] = .072; }
  const Pb = R.map(r => HEAD_ANG.map(deg => {
    const a = deg * Math.PI / 180, sn = Math.sin(a), cs = Math.cos(a), aa = Math.min(deg, 360 - deg);
    const x = r[3] * Math.sign(sn) * Math.pow(Math.abs(sn), cs >= 0 ? r[6] : 1), z = cs >= 0 ? r[4] * Math.pow(cs, r[7]) : r[5] * cs;
    const y = aa <= 90 ? r[0] + (r[1] - r[0]) * Math.pow(aa / 90, 1.5) : r[1] + (r[2] - r[1]) * Math.pow((aa - 90) / 90, 0.9);
    return [x * k, y0 + y * k, z0 + z * k];
  }));
  const apexB = [0, y0 + 0.228 * k, z0 - 0.008 * k], botB = [0, y0 + 0.03 * k, z0 + 0.005 * k], ctr = [0, y0 + 0.125 * k, z0 - 0.004 * k];
  const out = (p, d) => { const dx = p[0] - ctr[0], dy = p[1] - ctr[1], dz = p[2] - ctr[2], l = Math.hypot(dx, dy, dz) || 1; return [p[0] + dx / l * d, p[1] + dy / l * d, p[2] + dz / l * d]; };
  const mixp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const hc = ci => (ci <= 6 ? ci : 12 - ci), hOf = c => (c < 6 ? c : 11 - c);
  const hs = S.hairStyle, hat = S.hatStyle, beard = S.beard === 'full';
  let hStart = [5, 5, 4, 3, 2, 1], hEnd = 7, vol = fem ? 1.35 : S.child ? 1.2 : 1, fringe = S.child ? 0.3 : fem ? 0.22 : 0.08;
  if (hs === 'bald') { hStart = S.senior ? [9, 9, 9, 3, 2, 1] : [9, 9, 9, 9, 9, 9]; hEnd = 4; vol = 0.6; }
  else if (hs === 'long') { hStart = [5, 5, 4, 3, 2, 0]; vol = 1.7; fringe = 0.3; }
  else if (hs === 'bun') { hStart = [5, 5, 4, 3, 2, 0]; vol = 0.75; fringe = 0; }
  if (S.senior) vol *= 0.85;
  const tStart = hat === 'cap' || hat === 'pilot' ? 5 : hat === 'beanie' ? 4 : null;
  const tOver = hat === 'cap' ? [.45, .45, .5, .55, .6, .6, .6] : hat === 'beanie' ? [0, 0, .25, .5, .6, .6, .6] : [.5, .5, .5, .5, .5, .5, .5];
  const zone = (row, c) => {
    const h = hOf(c);
    if (hat === 'hijab') return h <= 1 && row >= 0 && row <= 4 ? 'S' : 'T';
    if (tStart !== null && row >= tStart) return 'T';
    if (row >= hStart[h] && row < hEnd) return 'H';
    if (beard && row <= 2 && h <= 3 && (row < 2 || h === 3)) return 'H';
    return 'S';
  };
  const rimRing = ci => Math.min(hStart[hOf(ci % 12)], hStart[hOf((ci + 11) % 12)]);
  const TH = [.003, .004, .005, .006, .008, .011, .014];
  const lay = { S: {}, H: {}, T: {} }, thick = { S: 0, H: 1, T: 2 };
  const pos = (z, ri, ci) => {
    if (ri === 7) return z === 'S' ? apexB : z === 'H' ? out(apexB, 0.014 * vol * k) : hat === 'pilot' ? [0, y0 + 0.232 * k, z0 - 0.012 * k] : out(apexB, (hat === 'beanie' ? 0.026 : hat === 'hijab' ? 0.008 : 0.012) * k);
    if (ri === -1) return z === 'S' ? botB : out(botB, 0.004 * k);
    const p = Pb[ri][ci], c = hc(ci);
    if (z === 'S') return p;
    if (z === 'H') {
      const rr = rimRing(ci); let th = 0, q = p;
      if (ri >= rr && ri < hEnd + 1) { th = TH[ri] * vol * (hs === 'bald' ? 0.7 : 1); if (ri === rr) { th *= c <= 2 ? 1 : c === 3 ? 0.5 : 0; if (ri > 0 && c <= 2) q = mixp(p, Pb[ri - 1][ci], fringe * (c === 2 ? 0.4 : 1)); } if (ri === hEnd && hs === 'bald') th = 0; }
      if (beard && ri <= 2 && c <= 4) th = Math.max(th, [0.007, 0.006, 0][ri] * (c === 4 ? 0 : c === 3 ? 0.6 : 1));
      return out(q, th * k);
    }
    if (hat === 'hijab') {
      let q = p;
      if (c <= 2 && ri === 5) q = mixp(q, Pb[4][ci], 0.3);
      if (c <= 2 && ri === 0) q = mixp(q, Pb[1][ci], 0.14);
      if (c === 2 && ri <= 5) q = mixp(q, mixp(Pb[ri][ci <= 6 ? 1 : 11], Pb[ri === 5 ? 4 : ri === 0 ? 1 : ri][ci <= 6 ? 1 : 11], ri === 5 ? 0.3 : ri === 0 ? 0.14 : 0), 0.16);
      return out(q, 0.008 * k);
    }
    if (hat === 'pilot') {
      if (ri === 6) { const a = HEAD_ANG[ci] * Math.PI / 180, cs = Math.cos(a); return [0.1 * Math.sin(a) * k, y0 + (0.222 + 0.014 * Math.max(0, cs)) * k, z0 + ((cs >= 0 ? 0.112 : 0.108) * cs - 0.004) * k]; }
      return out(mixp(p, Pb[4][ci], 0.5), 0.009 * k);
    }
    if (ri === tStart) return out(mixp(p, Pb[ri - 1][ci], tOver[c]), (hat === 'beanie' ? 0.017 : 0.011) * k);
    return out(p, (hat === 'beanie' ? 0.014 : 0.011) * k);
  };
  const skinAO = [0.97, 1, 1, 0.95, 1, 1, 1];
  const stub = S.beard === 'stubble' ? lin(mix(S.skin, mix(S.hair, '#20242a', 0.5), 0.3)) : null;
  const colOf = (z, ri, ci) => {
    if (z === 'S') return ri === -1 ? dim(K.skin, 0.74) : ri === 7 ? K.skin : (stub && ri <= 1 && hc(ci) <= 4) ? dim(stub, skinAO[ri]) : dim(K.skin, skinAO[ri]);
    if (z === 'H') return dim(K.hair, ri === 7 || ri >= 5 ? 1.1 : ri <= 1 ? 0.86 : 0.95);
    if (hat === 'pilot') return ri === 5 ? dim(K.hat, 0.55) : K.hat;
    return dim(K.hat, hat === 'beanie' && ri === tStart ? 0.8 : ri >= 6 ? 1.06 : 1);
  };
  const V = (z, ri, ci) => {
    ci = (ci + 12) % 12; const key = ri * 16 + (ri === 7 || ri === -1 ? 0 : ci);
    if (lay[z][key] === undefined) { const p = pos(z, ri, ci); lay[z][key] = m.v(p[0], p[1], p[2], colOf(z, ri, ci), hb); }
    return lay[z][key];
  };
  const ref = i => [m.P[i * 3] - ctr[0], m.P[i * 3 + 1] - ctr[1], m.P[i * 3 + 2] - ctr[2]];
  const face = (z, a, b, c) => { const r = ref(a), r2 = ref(b), r3 = ref(c); otri(m, a, b, c, r[0] + r2[0] + r3[0], r[1] + r2[1] + r3[1], r[2] + r2[2] + r3[2]); };
  const cells = zz => {
    for (let c = 0; c < 12; c++) {
      if (zone(-1, c) === zz) face(zz, V(zz, 0, c + 1), V(zz, 0, c), V(zz, -1, 0));
      for (let r = 0; r < 6; r++) if (zone(r, c) === zz) { const a = V(zz, r, c), b = V(zz, r, c + 1), d = V(zz, r + 1, c + 1), e = V(zz, r + 1, c); face(zz, a, b, d); face(zz, a, d, e); }
      if (zone(6, c) === zz) face(zz, V(zz, 6, c), V(zz, 6, c + 1), V(zz, 7, 0));
    }
  };
  const s0 = m.mark(); cells('S'); const skinRange = [s0, m.mark()];
  cells('H'); cells('T');
  // step faces between layers: along ring edges (rows r-1 | r) and column edges (cells c-1 | c)
  const far = (a, b) => Math.hypot(m.P[a * 3] - m.P[b * 3], m.P[a * 3 + 1] - m.P[b * 3 + 1], m.P[a * 3 + 2] - m.P[b * 3 + 2]) > 0.0005;
  const step = (zu, zl, g1, g2, dir) => {      // zu = upper (thicker) layer, zl = lower; dir = from the upper cell to the lower cell
    const a = V(zu, g1[0], g1[1]), b = V(zu, g2[0], g2[1]), c = V(zl, g2[0], g2[1]), d = V(zl, g1[0], g1[1]);
    if (far(a, d)) otri(m, a, b, d, dir[0], dir[1], dir[2]);
    if (far(b, c)) otri(m, b, c, d, dir[0], dir[1], dir[2]);
  };
  const cc = (r, c) => { const p = Pb[clamp(r, 0, 5)][(c + 12) % 12], q = Pb[clamp(r + 1, 0, 6)][(c + 13) % 12]; return [(p[0] + q[0]) / 2, r < 0 ? p[1] - 0.02 : (p[1] + q[1]) / 2, (p[2] + q[2]) / 2]; };
  const pair = (ra, ca, rb, cb, g1, g2) => {
    const za = zone(ra, ca), zb = zone(rb, cb); if (za === zb) return;
    const A = cc(ra, ca), Bc = cc(rb, cb), up = thick[za] > thick[zb];
    up ? step(za, zb, g1, g2, [Bc[0] - A[0], Bc[1] - A[1], Bc[2] - A[2]]) : step(zb, za, g1, g2, [A[0] - Bc[0], A[1] - Bc[1], A[2] - Bc[2]]);
  };
  for (let c = 0; c < 12; c++) {
    for (let r = 0; r <= 6; r++) pair(r - 1, c, r, c, [r, c], [r, c + 1]);
    for (let r = 0; r < 6; r++) pair(r, c, r, (c + 1) % 12, [r, c + 1], [r + 1, c + 1]);
  }
  return { Pb, R, k, y0, z0, ctr, skinRange, range: [s0, m.mark()], out, mixp, zone, hc, V, pos, hStart, vol };
}

// ---------------------------------------------------------------------------------------------- assembly
const BUILD_HOOKS = { head: null, props: null, face: null, garments: null };   // filled in further down
function buildPerson(look) {
  const { L, S } = resolve(look), M = measure(L, S), K = palette(S), m = mesher();
  const { s, hipY, kneeY, ankleY, thigh: th, shin: sh } = M;
  M.legTab = [[ankleY + 0.012 * s, .42, .44, 0], [kneeY - 0.72 * sh, .48, .50, -.02], [kneeY - 0.32 * sh, .64, .68, -.10], [kneeY - 0.14 * sh, .60, .62, -.03],
    [kneeY, .62, .66, .02], [kneeY + 0.14 * th, .68, .72, 0], [hipY - 0.42 * th, .86, .92, 0], [hipY, .97, 1.05, 0]];
  const T = buildTorso(m, M, S, K);
  for (const sx of [1, -1]) { buildLeg(m, M, S, K, sx); buildFoot(m, M, S, K, sx); buildArm(m, M, S, K, sx); }
  buildNeck(m, M, S, K);
  const Hd = buildHead(m, M, S, K);
  if (BUILD_HOOKS.head) BUILD_HOOKS.head(m, M, S, K, Hd, T);
  m.group('body');
  const bodyEnd = m.mark();
  if (BUILD_HOOKS.props) BUILD_HOOKS.props(m, M, S, K, T);
  m.group('body');
  normals(m);
  if (BUILD_HOOKS.face) BUILD_HOOKS.face(m, M, S, K, Hd);
  if (BUILD_HOOKS.garments) BUILD_HOOKS.garments(m, M, S, K, T);
  // geometry: the index buffer holds the body first, then room for every prop; setProp rewrites the tail
  const g = new THREE.BufferGeometry(), G = m.G;
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.P, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.N, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(m.C, 3));
  g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(m.SI, 4));
  g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(m.SW, 4));
  let total = 0; for (const n in G) total += G[n].length;
  const idx = new Uint16Array(total); idx.set(G.body, 0);
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.setDrawRange(0, G.body.length);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, M.H * 0.5, -0.2), M.H * 0.5 + 1.0);
  g.boundingBox = new THREE.Box3(new THREE.Vector3(-1.1, -0.7, -1.6), new THREE.Vector3(1.1, M.H + 0.5, 1.1));
  const props = {}; for (const n in G) if (n !== 'body') props[n] = Uint16Array.from(G[n]);
  return { geometry: g, M, S, props, bodyCount: G.body.length };
}

function makeSkeleton(M) {
  const bones = BONES.map(n => { const b = new THREE.Bone(); b.name = n; return b; }), inv = [];
  BONES.forEach((n, i) => {
    const r = M.rest[n], p = PARENT[n], pr = p ? M.rest[p] : [0, 0, 0];
    bones[i].position.set(r[0] - pr[0], r[1] - pr[1], r[2] - pr[2]);
    if (p) bones[B[p]].add(bones[i]);
    inv.push(new THREE.Matrix4().makeTranslation(-r[0], -r[1], -r[2]));
  });
  for (const n of ['root', 'spine', 'chest', 'neck', 'head', 'case']) bones[B[n]].rotation.order = 'YXZ';
  for (const n of ['uaL', 'uaR']) bones[B[n]].rotation.order = 'XZY';
  for (const n of ['haL', 'haR']) bones[B[n]].rotation.order = 'YXZ';
  return new THREE.Skeleton(bones, inv);
}

// ---------------------------------------------------------------------------------------------- pose channels
// A pose is a flat array of numbers. Arms are joint angles with mirrored meaning (positive = forward / outward /
// inward twist / flexed), legs are ankle targets in obj space solved by two-bone IK, so feet stay planted while the
// pelvis moves and every standing animation shares the same foot positions.
const C = { rx: 0, ry: 1, rz: 2, rp: 3, rw: 4, rr: 5, sp: 6, sw: 7, sr: 8, cp: 9, cw: 10, cr: 11, np: 12, nw: 13, nr: 14, hp: 15, hw: 16, hr: 17,
  aL: 18, aR: 26, lL: 34, lR: 40, caseHold: 46, caseX: 47, caseZ: 48, caseYaw: 49, toeL: 50, toeR: 51, phone: 52, N: 53 };
const A_FWD = 0, A_OUT = 1, A_TW = 2, A_EL = 3, A_PRON = 4, A_WX = 5, A_WZ = 6, A_FING = 7;
const L_X = 0, L_Y = 1, L_Z = 2, L_PITCH = 3, L_YAW = 4, L_KNEE = 5;

const _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion(), _e1 = new THREE.Euler(), _m1 = new THREE.Matrix4();
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3(), _v4 = new THREE.Vector3(), _v5 = new THREE.Vector3();

function neutral(st, P) {
  const M = st.M; P.fill(0);
  for (let i = 0; i < 2; i++) { const o = i ? C.aR : C.aL; P[o + A_FWD] = 0.03; P[o + A_OUT] = 0.1 + st.q[0] * 0.04; P[o + A_TW] = 0.3; P[o + A_EL] = 0.24 + st.q[1] * 0.08; P[o + A_PRON] = 0.2; P[o + A_FING] = 0.5; }
  P[C.lL + L_X] = st.footX; P[C.lR + L_X] = -st.footX; P[C.lL + L_Y] = P[C.lR + L_Y] = M.ankleY;
  P[C.lL + L_YAW] = 0.14; P[C.lR + L_YAW] = -0.14; P[C.lL + L_KNEE] = 0.05; P[C.lR + L_KNEE] = -0.05;
  P[C.caseX] = -(M.shX + 0.17 * M.s); P[C.caseZ] = -0.16 * M.s; P[C.caseYaw] = 0.15;
}

function legIK(st, sd, P, o) {
  const bn = st.bones, root = bn[0], th = bn[B.thL + sd], sh = bn[B.shL + sd], fo = bn[B.foL + sd], l1 = st.M.thigh, l2 = st.M.shin;
  _v1.copy(th.position).applyQuaternion(root.quaternion).add(root.position);                 // hip joint in obj space
  _q1.copy(root.quaternion).invert();
  _v2.set(P[o + L_X] - _v1.x, P[o + L_Y] - _v1.y, P[o + L_Z] - _v1.z).applyQuaternion(_q1);    // hip -> ankle, pelvis space
  const len = _v2.length() || 1e-6, Lc = clamp(len, Math.abs(l1 - l2) + 0.03, (l1 + l2) * 0.9995);
  _v2.multiplyScalar(1 / len);
  const K = Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - Lc * Lc) / (2 * l1 * l2), -1, 1));
  const A = Math.acos(clamp((l1 * l1 + Lc * Lc - l2 * l2) / (2 * l1 * Lc), -1, 1));
  const ky = P[o + L_KNEE]; _v3.set(Math.sin(ky), 0, Math.cos(ky));
  _v3.addScaledVector(_v2, -_v3.dot(_v2));
  if (_v3.lengthSq() < 1e-6) _v3.set(0, 1, 0).addScaledVector(_v2, -_v2.y);
  _v3.normalize();
  const ca = Math.cos(A), sa = Math.sin(A);
  _v4.copy(_v2).multiplyScalar(-ca).addScaledVector(_v3, -sa);      // bone Y axis = -thigh direction
  _v5.copy(_v3).multiplyScalar(ca).addScaledVector(_v2, -sa);       // bone Z axis = knee forward
  _v1.crossVectors(_v4, _v5);
  _m1.makeBasis(_v1, _v4, _v5); th.quaternion.setFromRotationMatrix(_m1);
  sh.rotation.set(K, 0, 0);
  _q1.copy(root.quaternion).multiply(th.quaternion).multiply(sh.quaternion).invert();
  _e1.set(P[o + L_PITCH], P[o + L_YAW], 0, 'YXZ'); _q2.setFromEuler(_e1);
  fo.quaternion.copy(_q1).multiply(_q2);
}

/** obj-space position of a point given in the local space of the hand bone (sd = 0 left, 4 right). */
function handPoint(st, sd, lx, ly, lz, out) {
  const bn = st.bones; out.set(lx, ly, lz);
  const ch = sd ? HAND_CHAIN_R : HAND_CHAIN_L;
  for (let i = 0; i < 6; i++) { const b = bn[ch[i]]; out.applyQuaternion(b.quaternion).add(b.position); }
  return out;
}
const HAND_CHAIN_L = [B.haL, B.faL, B.uaL, B.chest, B.spine, B.root], HAND_CHAIN_R = [B.haR, B.faR, B.uaR, B.chest, B.spine, B.root];

function applyPose(st, P) {
  const bn = st.bones, R = st.M.rest;
  bn[0].position.set(R.root[0] + P[C.rx], R.root[1] + P[C.ry], R.root[2] + P[C.rz]);
  bn[0].rotation.set(P[C.rp], P[C.rw], P[C.rr]);
  bn[B.spine].rotation.set(P[C.sp], P[C.sw], P[C.sr]); bn[B.chest].rotation.set(P[C.cp], P[C.cw], P[C.cr]);
  bn[B.neck].rotation.set(P[C.np], P[C.nw], P[C.nr]); bn[B.head].rotation.set(P[C.hp], P[C.hw], P[C.hr]);
  for (let i = 0; i < 2; i++) {
    const o = i ? C.aR : C.aL, sx = i ? -1 : 1, sd = i * 4;
    let fg = P[o + A_FING];
    if (i && st.held && P[C.caseHold] < 0.5) fg = st.held === 1 ? Math.min(fg, 0.1) : 0.95;   // phone: flat hand; cup: fingers round it
    bn[B.uaL + sd].rotation.set(-P[o + A_FWD], -sx * P[o + A_TW], sx * P[o + A_OUT]);
    bn[B.faL + sd].rotation.set(-P[o + A_EL], -sx * P[o + A_PRON] * 0.5, 0);      // the twist of the forearm is shared
    bn[B.haL + sd].rotation.set(-P[o + A_WX], -sx * P[o + A_PRON] * 0.5, -sx * P[o + A_WZ]);   // with the wrist
    bn[B.fiL + sd].rotation.set(0, 0, -sx * fg);
  }
  legIK(st, 0, P, C.lL); legIK(st, 4, P, C.lR);
  bn[B.toL].rotation.set(P[C.toeL], 0, 0); bn[B.toR].rotation.set(P[C.toeR], 0, 0);
  // suitcase: parked upright beside the person, or rolling behind the right hand
  if (st.propOn.suitcase) {
    const hold = P[C.caseHold], cb = bn[B.case]; let tilt = 0, hx = 0, hz = 0;
    if (hold > 0.001) {
      handPoint(st, 4, 0, -0.42 * st.M.hand, 0, _v1);
      tilt = Math.acos(clamp(_v1.y / st.caseLen, 0.35, 1)); hx = _v1.x; hz = _v1.z - st.caseLen * Math.sin(tilt);
    }
    cb.position.set(lerp(P[C.caseX], hx, hold), 0, lerp(P[C.caseZ], hz, hold));
    cb.rotation.set(tilt * hold, P[C.caseYaw] * (1 - hold), 0);
  }
}

// ---------------------------------------------------------------------------------------------- animations
const sin = Math.sin, cos = Math.cos, PI = Math.PI;
const ANIMS = {};
function arm(P, o, fwd, out, tw, el, pron, fing) { P[o + A_FWD] = fwd; P[o + A_OUT] = out; P[o + A_TW] = tw; P[o + A_EL] = el; P[o + A_PRON] = pron; P[o + A_FING] = fing; P[o + A_WX] = 0; P[o + A_WZ] = 0; }

/** Breathing, slow weight shift and a wandering head: the layer that keeps a standing or sitting person alive. */
function alive(st, P, t, k = 1, head = 1) {
  const a = st.q[2] * TAU, br = sin(t * 1.5 + a), sw = sin(t * 0.47 + a * 2), s = st.M.s;
  P[C.rx] += 0.014 * s * sw * k; P[C.rr] += 0.02 * sw * k; P[C.ry] -= (0.003 + 0.004 * Math.abs(sw) * k) * s;
  P[C.sr] -= 0.012 * sw * k; P[C.cr] -= 0.006 * sw * k;
  P[C.cp] += 0.012 * br; P[C.sp] -= 0.006 * br; P[C.aL + A_OUT] += 0.008 * br; P[C.aR + A_OUT] += 0.008 * br;
  P[C.hw] += (0.11 * sin(t * 0.31 + a) * sin(t * 0.13 + a * 3) + 0.03 * sin(t * 0.9 + a)) * head; P[C.hp] += 0.025 * sin(t * 0.37 + a * 5) * head;
}
function posture(st, P) {
  if (st.S.senior) { P[C.sp] += 0.09; P[C.cp] += 0.13; P[C.np] -= 0.08; P[C.hp] -= 0.07; P[C.ry] -= 0.012 * st.M.s; P[C.aL + A_FWD] += 0.06; P[C.aR + A_FWD] += 0.06; }
}

// One leg through a stride: p = 0 at heel strike. The contact point stays fixed on the ground (it moves back at
// walking speed relative to the body); the ankle rolls over the heel first and over the ball of the foot at the end.
const _fp = [0, 0, 0, 0];   // ankle z, ankle y, foot pitch, toe joint
function footPath(st, p, Sd, beta, run) {
  const M = st.M, aH = M.ankleY, dH = M.dHeel, leg = M.thigh + M.shin, k = clamp(Sd / (1.7 * leg), 0, 1.5);
  const zhs = (run ? -0.04 : -0.09) * Sd + Sd * beta / 2, dP = run ? lerp(M.dBall, M.dToe, 0.6) : M.dBall;
  const aHS = (run ? 0.12 : 0.3) * Math.min(1, k), aTO = (run ? 1.2 : 1.0) * Math.min(1, 0.2 + 0.8 * k) * Math.min(1, 6 * k);   // no heel rise when standing
  const p1 = 0.12 * beta, p2 = (run ? 0.4 : 0.52) * beta;
  if (p < beta) {
    const zf = zhs - Sd * p;
    if (p < p1) { const u = 1 - p / p1, a = aHS * u * u; _fp[0] = zf - dH - aH * sin(a) + dH * cos(a); _fp[1] = aH * cos(a) + dH * sin(a); _fp[2] = -a; _fp[3] = 0; }
    else if (p < p2) { _fp[0] = zf; _fp[1] = aH; _fp[2] = 0; _fp[3] = 0; }
    else { const u = (p - p2) / (beta - p2), a = aTO * Math.pow(u, 1.5); _fp[0] = zf + dP + aH * sin(a) - dP * cos(a); _fp[1] = aH * cos(a) + dP * sin(a); _fp[2] = a; _fp[3] = -Math.min(a, 1.0); }
  } else {
    const u = (p - beta) / (1 - beta), u2 = u * u, u3 = u2 * u, zfB = zhs - Sd * beta;
    const zTO = zfB + dP + aH * sin(aTO) - dP * cos(aTO), yTO = aH * cos(aTO) + dP * sin(aTO);
    const zHS = zhs - dH - aH * sin(aHS) + dH * cos(aHS), yHS = aH * cos(aHS) + dH * sin(aHS);
    const m0 = -0.25 * Sd * (1 - beta), m1 = -0.9 * Sd * (1 - beta);
    _fp[0] = (2 * u3 - 3 * u2 + 1) * zTO + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * zHS + (u3 - u2) * m1;
    const lift = (run ? 0.36 : 0.06) * Math.min(1.2, k) * leg / 0.85, e = u * u * (3 - 2 * u);
    _fp[1] = yTO + (yHS - yTO) * e + lift * sin(PI * Math.pow(u, 0.62));
    _fp[2] = u < 0.55 ? aTO * Math.pow(1 - u / 0.55, 1.6) : -aHS * smooth(0.55, 0.97, u);
    _fp[3] = -Math.min(aTO, 1.0) * Math.max(0, 1 - u / 0.22);
  }
}

function gait(st, P, t, mode) {   // 0 walk, 1 run, 2 carry
  const M = st.M, s = M.s, run = mode === 1, Sd = st.stride, ph = st.phase, leg = M.thigh + M.shin, v = st.speed, fem = st.S.fem;
  const k = clamp(Sd / (1.7 * leg), 0, 1.4);
  const beta = run ? clamp(0.42 - 0.02 * v, 0.28, 0.4) : clamp(0.66 - 0.035 * v, 0.56, 0.68);
  const stepW = lerp(st.footX, (run ? 0.03 : 0.048) * s * (fem ? 0.8 : 1), Math.min(1, 4 * k));   // feet come in under the body as the pace picks up
  const c1 = cos(TAU * ph), s1 = sin(TAU * (ph - 0.05)), c2 = cos(2 * TAU * (ph - (run ? beta * 0.5 : 0.05)));
  if (!run) {
    const A = 0.017 * s * k * k;
    P[C.ry] = -(A + 0.004 * s) - A * c2; P[C.rx] = 0.018 * s * k * s1; P[C.rw] = -0.085 * k * c1; P[C.rr] = (fem ? 0.06 : 0.045) * k * s1; P[C.rp] = 0.02 + 0.02 * k;
    P[C.sw] = 0.05 * k * c1; P[C.cw] = 0.085 * k * c1; P[C.sr] = -0.6 * P[C.rr]; P[C.cr] = -0.2 * P[C.rr]; P[C.sp] = 0.02;
  } else {
    P[C.ry] = -0.04 * s - 0.035 * s * c2; P[C.rw] = -0.14 * c1; P[C.rr] = 0.03 * s1; P[C.rp] = 0.1 + 0.012 * (v - 3.5); P[C.sp] = 0.06; P[C.cp] = 0.04;
    P[C.sw] = 0.1 * c1; P[C.cw] = 0.16 * c1; P[C.np] = -0.08; P[C.hp] = -0.06;
  }
  let ryMax = 1;
  for (let i = 0; i < 2; i++) {
    const o = i ? C.lR : C.lL, sx = i ? -1 : 1, p = (ph + i * 0.5) % 1;
    footPath(st, p, Sd, beta, run);
    P[o + L_X] = sx * stepW; P[o + L_Z] = _fp[0]; P[o + L_Y] = _fp[1]; P[o + L_PITCH] = _fp[2]; P[o + L_YAW] = sx * 0.11; P[o + L_KNEE] = sx * 0.03;
    P[i ? C.toeR : C.toeL] = _fp[3];
    if (p < beta) {           // stance: the pelvis is never higher than this leg can reach (released just before toe-off)
      const dx = sx * (stepW - M.hipX) - P[C.rx], dz = _fp[0] + sx * M.hipX * sin(P[C.rw]), r2 = leg * leg * 0.994 - dx * dx - dz * dz;
      ryMax = Math.min(ryMax, _fp[1] + Math.sqrt(Math.max(r2, 0.01)) - M.hipY - sx * M.hipX * P[C.rr] + 0.05 * s * smooth(0.84, 1, p / beta));
    }
  }
  P[C.ry] = Math.min(P[C.ry], ryMax);
  for (let i = 0; i < 2; i++) {
    const o = i ? C.aR : C.aL, sx = i ? -1 : 1, c = -sx * cos(TAU * (ph - 0.03)), f = (1 + c) / 2;
    if (run) arm(P, o, 0.05 + 0.7 * c, 0.14, 0.35, 1.45 + 0.3 * c, 0.2, 1.0);
    else arm(P, o, 0.04 + (st.S.senior ? 0.24 : 0.36) * k * c, 0.09 + st.q[0] * 0.03, 0.28 - 0.1 * c, 0.2 + 0.42 * k * f, 0.25, 0.55);
  }
  if (mode === 2 || st.propOn.suitcase) {           // right hand pulls the trolley
    const w = sin(2 * TAU * ph);
    arm(P, C.aR, -0.4 + 0.03 * w, 0.14, 0.5, 0.14, 1.25, 1.35);
    P[C.cw] = P[C.cw] * 0.5 - 0.12; P[C.sw] = P[C.sw] * 0.6 - 0.04; P[C.aL + A_FWD] *= 1.1; P[C.caseHold] = 1;
  }
  P[C.hw] = -(P[C.rw] + P[C.sw] + P[C.cw]) * 0.85; P[C.hr] = -(P[C.rr] + P[C.sr] + P[C.cr]) * 0.8;
}
ANIMS.idle = (st, P, t) => { alive(st, P, t, 1); if (st.propOn.phone) readPhone(st, P, t, st.propOn.suitcase ? st.park : 1); holdCase(st, P); };
ANIMS.walk = (st, P, t) => gait(st, P, t, 0);
ANIMS.run = (st, P, t) => gait(st, P, t, 1);
ANIMS.carry = (st, P, t) => gait(st, P, t, 2);
const GAIT = { walk: 1.35, carry: 1.25, run: 4.5 };   // default speeds when update() gets none
const STANDING = { idle: 1, queue: 1, look_up: 1 };       // animations that keep a hand free for the trolley

// ---------------------------------------------------------------------------------------------- public API
const IDENTITY = new THREE.Matrix4();
let COUNTER = 0;

export function makePerson(look = {}) {
  const obj = new THREE.Group(); obj.name = 'person';
  const st = { bones: null, M: null, S: null, mesh: null, skeleton: null, props: null, bodyCount: 0, footX: 0.1, caseLen: 1,
    propOn: { backpack: false, suitcase: false, phone: false, camera: false, cup: false },
    P: new Float32Array(C.N), F: new Float32Array(C.N), O: new Float32Array(C.N), blend: 1, first: true,
    t: 0, phase: 0, stride: 0, speed: 0, anim: 'idle', q: [0, 0, 0, 0, 0, 0], api: null, park: 0, still: 0, held: 0, autoCup: false };
  function refreshProps() {
    const g = st.mesh.geometry, idx = g.index.array; let n = st.bodyCount;
    const cup = st.propOn.cup || st.autoCup;
    for (const name in st.props) if (name === 'cup' ? cup : st.propOn[name]) { idx.set(st.props[name], n); n += st.props[name].length; }
    g.index.needsUpdate = true; g.setDrawRange(0, n);
    st.held = cup ? 2 : st.propOn.phone ? 1 : 0;
  }
  function build(lk) {
    const r = buildPerson(lk || {}), sk = makeSkeleton(r.M), old = st.mesh;
    if (old) { obj.remove(old, st.bones[B.root], st.bones[B.case]); old.geometry.dispose(); st.skeleton.dispose(); }
    const mesh = new THREE.SkinnedMesh(r.geometry, sharedMaterial());
    mesh.castShadow = true; mesh.receiveShadow = true;
    mesh.boundingSphere = r.geometry.boundingSphere.clone(); mesh.boundingBox = r.geometry.boundingBox.clone();
    obj.add(sk.bones[B.root], sk.bones[B.case], mesh); mesh.bind(sk, IDENTITY);
    st.mesh = mesh; st.skeleton = sk; st.bones = sk.bones; st.M = r.M; st.S = r.S; st.props = r.props; st.bodyCount = r.bodyCount;
    const rr = rng(r.S.seed ^ (++COUNTER * 2654435761)); for (let i = 0; i < 6; i++) st.q[i] = rr();
    st.footX = r.M.hipX + 0.012 * r.M.s; st.caseLen = r.M.caseLen || 1;
    if (st.first) { st.t = st.q[3] * 40; st.phase = st.q[4]; }
    refreshProps();
  }
  const api = {
    obj, seatHeight: 0.45, straddle: 0.26,
    get anim() { return st.anim; }, get height() { return st.M.H; }, get triangles() { return st.mesh.geometry.drawRange.count / 3; },
    setAnim(name) {
      if (!ANIMS[name]) name = 'idle';
      if (name === st.anim) return;
      st.F.set(st.O); st.blend = st.first ? 1 : 0; st.anim = name;
      const cup = name === 'sit_drink'; if (cup !== st.autoCup) { st.autoCup = cup; refreshProps(); }   // the cup comes with the animation
    },
    update(dt, speed) {
      const M = st.M, P = st.P, O = st.O, an = st.anim;
      st.t += dt;
      if (GAIT[an]) {
        const v = Math.max(0, speed === undefined || speed === null ? GAIT[an] : speed), leg = M.thigh + M.shin; let Sd, f;
        if (an === 'run') { f = clamp(1.25 + 0.06 * v, 1.3, 1.7) * Math.sqrt(0.85 / leg); Sd = v / f; }
        else { Sd = leg * 2.5 * Math.sqrt(v / Math.sqrt(9.81 * leg)) * (st.S.senior ? 0.88 : 1); f = Sd > 1e-4 ? v / Sd : 0; }
        st.speed = v; st.stride = Sd; st.phase = (st.phase + dt * f) % 1;
      } else { st.speed = speed || 0; if (an === 'ride') st.phase = (st.phase + dt * st.speed / 4.5) % 1; }
      if (st.propOn.suitcase) {       // the trolley stays in the hand for a short stop, then it is stood up beside the person
        st.still = GAIT[an] ? 0 : st.still + dt;
        const tg = GAIT[an] || (STANDING[an] && st.still < 2.5) ? 0 : 1;
        st.park += (tg - st.park) * (1 - Math.exp(-dt / (tg ? 0.35 : 0.12)));
      }
      neutral(st, P); ANIMS[an](st, P, st.t); posture(st, P);
      if (st.blend < 1) { st.blend = Math.min(1, st.blend + dt / 0.2); const w = smooth(0, 1, st.blend); for (let i = 0; i < C.N; i++) O[i] = st.F[i] + (P[i] - st.F[i]) * w; }
      else O.set(P);
      st.first = false;
      applyPose(st, O);
    },
    setLook(lk) { build(lk); api.update(0, st.speed); },
    setProp(name, on) { if (name in st.propOn) { st.propOn[name] = !!on; refreshProps(); } },
    dispose() { if (st.mesh) { st.mesh.geometry.dispose(); st.skeleton.dispose(); } obj.removeFromParent(); },
  };
  st.api = api; api._st = st;      // _st: internals, for the test pages only
  build(look); api.update(0, 0); st.first = true;
  return api;
}

// ---------------------------------------------------------------------------------------------- looks
const SKINS = ['#f3d6c2', '#eecbb0', '#e6b896', '#dba780', '#cf9870', '#bd865d', '#a5714c', '#8a5a3b', '#6e4530', '#523222'];
const HAIRS = ['#16110e', '#241812', '#33241a', '#46301f', '#5e4028', '#7a5a36', '#9c7a48', '#c2a06a', '#7b3320', '#2a2a2c'];
const TOPS = ['#2f3e55', '#4b5563', '#7b8794', '#e7e3da', '#f2f0ea', '#1f2937', '#6b2d3a', '#35523f', '#b9774a', '#c9b48a', '#3f5f8a', '#8a9bb0', '#d9c7a0', '#5a4a6f', '#a03a3a', '#2c2c30', '#90a583', '#d6a5a0', '#e0b64a', '#2e6f77'];
const BOTTOMS = ['#1f2a3c', '#2b3445', '#3a4a66', '#4d5f7d', '#22242a', '#3b3b3f', '#6b6558', '#8c7b62', '#c7b89a', '#2f3a2f', '#51453a'];
const SHOES = ['#f1efea', '#2a2a2d', '#5a4030', '#1c1c1f', '#7a7f88', '#b9b4aa', '#33415c', '#8a3a32'];

/** A believable passer-by. r = function returning 0..1 (e.g. rng(seed) from core/util.js). */
export function randomLook(r = Math.random) {
  const pk = a => a[Math.floor(r() * a.length) % a.length], a = r();
  const age = a < 0.12 ? 'child' : a < 0.28 ? 'senior' : 'adult', female = r() < 0.5, child = age === 'child';
  const skin = SKINS[Math.min(SKINS.length - 1, Math.floor(Math.pow(r(), 1.5) * SKINS.length))];
  const dark = SKINS.indexOf(skin) >= 6, hair = dark ? pk(HAIRS.slice(0, 3)) : pk(HAIRS);
  const h = r(), hairStyle = child ? (female ? (h < 0.55 ? 'long' : h < 0.75 ? 'bun' : h < 0.9 ? 'short' : 'beanie') : (h < 0.7 ? 'short' : h < 0.9 ? 'cap' : 'beanie'))
    : female ? (h < 0.42 ? 'long' : h < 0.6 ? 'bun' : h < 0.75 ? 'short' : h < 0.9 ? 'hijab' : h < 0.95 ? 'beanie' : 'cap')
      : (h < (age === 'senior' ? 0.5 : 0.62) ? 'short' : h < (age === 'senior' ? 0.78 : 0.7) ? 'bald' : h < 0.83 ? 'cap' : h < 0.91 ? 'beanie' : h < 0.97 ? 'long' : 'bun');
  const t = r(), covered = hairStyle === 'hijab', topStyle = covered ? (t < 0.5 ? 'coat' : 'jacket') : t < 0.42 ? 'tee' : t < 0.78 ? 'jacket' : 'coat';
  const b = r(), bottomStyle = covered ? (b < 0.6 ? 'pants' : 'skirt') : female ? (b < 0.6 ? 'pants' : b < 0.86 ? 'skirt' : 'shorts') : (b < 0.86 || age === 'senior' ? 'pants' : 'shorts');
  const height = child ? 1.08 + r() * 0.34 : (female ? 1.56 : 1.68) + (r() + r()) * 0.1 - (age === 'senior' ? 0.03 : 0);
  const d = r(), look = { skin, hair, hairStyle, top: pk(TOPS), topStyle, bottom: pk(BOTTOMS), bottomStyle, shoes: pk(SHOES), height: Math.round(height * 100) / 100,
    build: Math.round((0.15 + (r() + r()) * 0.36) * 100) / 100, female, age, uniform: null };
  if (covered && bottomStyle === 'skirt') look.skirtLong = true;
  if (!female && !child) look.beard = d < (age === 'senior' ? 0.3 : 0.18) ? 'full' : d < 0.42 ? 'stubble' : 'none';
  if (r() < (age === 'senior' ? 0.45 : child ? 0.06 : 0.16)) look.glasses = true;
  return look;
}

export const PLAYER_LOOKS = [
  { name: 'Deniz', look: { skin: '#e2b08a', hair: '#2a1c14', hairStyle: 'short', top: '#3f5f8a', topStyle: 'jacket', bottom: '#2b3445', bottomStyle: 'pants', shoes: '#f1efea', height: 1.78, build: 0.45, female: false, age: 'adult', uniform: null, beard: 'stubble' } },
  { name: 'Elif', look: { skin: '#ecc7ab', hair: '#3a2618', hairStyle: 'long', top: '#e7e3da', topStyle: 'jacket', bottom: '#3a4a66', bottomStyle: 'pants', shoes: '#b9b4aa', height: 1.66, build: 0.4, female: true, age: 'adult', uniform: null } },
  { name: 'Mert', look: { skin: '#c9966c', hair: '#16110e', hairStyle: 'cap', top: '#35523f', topStyle: 'tee', bottom: '#6b6558', bottomStyle: 'shorts', shoes: '#2a2a2d', height: 1.83, build: 0.6, female: false, age: 'adult', uniform: null, hat: '#30384a' } },
  { name: 'Zeynep', look: { skin: '#dba780', hair: '#241812', hairStyle: 'hijab', top: '#5a4a6f', topStyle: 'coat', bottom: '#22242a', bottomStyle: 'pants', shoes: '#5a4030', height: 1.63, build: 0.5, female: true, age: 'adult', uniform: null, hat: '#c9b79a' } },
  { name: 'Can', look: { skin: '#8a5a3b', hair: '#16110e', hairStyle: 'short', top: '#e0b64a', topStyle: 'tee', bottom: '#1f2a3c', bottomStyle: 'pants', shoes: '#f1efea', height: 1.8, build: 0.5, female: false, age: 'adult', uniform: null } },
  { name: 'Ayşe', look: { skin: '#f3d6c2', hair: '#9c7a48', hairStyle: 'bun', top: '#6b2d3a', topStyle: 'tee', bottom: '#c7b89a', bottomStyle: 'skirt', shoes: '#2a2a2d', height: 1.7, build: 0.35, female: true, age: 'adult', uniform: null } },
  { name: 'Kerem', look: { skin: '#e6b896', hair: '#5e4028', hairStyle: 'beanie', top: '#2c2c30', topStyle: 'coat', bottom: '#3b3b3f', bottomStyle: 'pants', shoes: '#5a4030', height: 1.74, build: 0.7, female: false, age: 'adult', uniform: null, beard: 'full', glasses: true, hat: '#7a2f2f' } },
  { name: 'Selin', look: { skin: '#a5714c', hair: '#16110e', hairStyle: 'long', top: '#2e6f77', topStyle: 'jacket', bottom: '#22242a', bottomStyle: 'shorts', shoes: '#f1efea', height: 1.68, build: 0.45, female: true, age: 'adult', uniform: null } },
];

// ---------------------------------------------------------------------------------------------- head details
BUILD_HOOKS.head = (m, M, S, K, Hd, T) => {
  const { k, y0, z0, Pb } = Hd, hb = B.head, s = M.s, hs = S.hairStyle, hat = S.hatStyle, fem = S.fem && !S.child;
  // nose: a small wedge sharing its vertices, so it shades softly
  const nz = S.child ? 0.014 : fem ? 0.018 : 0.021, zE = Pb[3][0][2], zB = Pb[4][0][2], zN = Pb[2][0][2];
  const nT = m.v(0, y0 + 0.128 * k, lerp(zE, zB, 0.36) + 0.001 * k, K.skin, hb), nQ = m.v(0, y0 + 0.084 * k, zN + nz * k, K.skin, hb);
  const nL = m.v(0.0165 * k, y0 + 0.076 * k, zN - 0.0032 * k, K.skin, hb), nR = m.v(-0.0165 * k, y0 + 0.076 * k, zN - 0.0032 * k, K.skin, hb);
  const nC = m.v(0, y0 + 0.0705 * k, zN + nz * 0.25 * k, dim(K.skin, 0.78), hb);
  otri(m, nT, nL, nQ, 1, 0, 1); otri(m, nT, nQ, nR, -1, 0, 1); otri(m, nQ, nL, nC, 0.5, -1, 0.3); otri(m, nQ, nC, nR, -0.5, -1, 0.3);
  // ears
  if (hs !== 'long' && hat !== 'hijab' && hat !== 'beanie') for (const sx of [1, -1]) {
    const e = (x, y, z, c = K.skin) => m.v(sx * x * k, y0 + y * k, z0 + z * k, c, hb);
    const a = e(.0725, .137, .002, dim(K.skin, .8)), b = e(.0695, .083, .004, dim(K.skin, .84)), c = e(.089, .142, -.024), d = e(.093, .112, -.031), f = e(.079, .078, -.011), g = e(.0715, .132, -.031), h = e(.0685, .088, -.022);
    otri(m, a, b, f, sx, 0, 0.6); otri(m, a, f, d, sx, 0, 0.6); otri(m, a, d, c, sx, 0, 0.6);
    otri(m, g, c, d, sx * 0.3, 0, -1); otri(m, g, d, f, sx * 0.3, 0, -1); otri(m, g, f, h, sx * 0.3, 0, -1); otri(m, a, c, g, 0, 1, 0); otri(m, b, h, f, 0, -1, 0);
  }
  const hairC = dim(K.hair, 0.95);
  if (hs === 'long' && hat !== 'hijab') {          // curtain from ear level round the back down to the shoulders
    const cols = [2, 3, 4, 5, 6, 7, 8, 9, 10], yLow = M.chinY - (S.child ? 0.09 : 0.1 + 0.12 * S.v[2]) * s, ySide = M.acromY + 0.016 * s;
    const top = cols.map((ci, i) => Hd.pos('H', i === 0 || i === 8 ? 4 : 3, ci)), ang = cols.map(ci => HEAD_ANG[ci] * PI / 180);
    const mid = ang.map(a => [0.099 * sin(a) * k, y0 + 0.004 * k, z0 + (0.104 * cos(a) - 0.016) * k]);
    const low = ang.map((a, i) => [0.118 * sin(a) * s, (i < 3 || i > 5) ? Math.max(ySide, yLow) : yLow, (cos(a) >= 0 ? 0.075 : 0.135) * cos(a) * s - 0.022 * s]);
    loft(m, [{ pts: top, c: hairC, b0: hb }, { pts: mid, c: dim(K.hair, 0.9), b0: hb, b1: B.chest, w1: 0.45 }, { pts: low, c: dim(K.hair, 0.82), b0: B.chest }], true);
  }
  if (hs === 'bun' && hat !== 'hijab' && hat !== 'pilot') {
    const cy = y0 + 0.186 * k, cz = z0 - 0.094 * k, r = 0.04 * k;
    loft(m, [{ pts: [[0, cy - r * 0.95, cz]], c: dim(K.hair, 0.8), b0: hb }, { pts: ring(6, 0, cy - r * 0.45, cz, r * 0.88, r * 0.88), c: dim(K.hair, 0.9), b0: hb },
      { pts: ring(6, 0, cy + r * 0.4, cz, r * 0.92, r * 0.92), c: K.hair, b0: hb }, { pts: [[0, cy + r, cz]], c: dim(K.hair, 1.1), b0: hb }]);
  }
  if (hat === 'cap' || hat === 'pilot') {          // visor
    const cols = [10, 11, 0, 1, 2], pil = hat === 'pilot', len = (pil ? 0.045 : 0.075) * k, col = pil ? lin('#0c0c0f') : dim(K.hat, 0.92);
    const inn = cols.map(ci => Hd.pos('T', 5, ci)), wv = [0.3, 0.86, 1, 0.86, 0.3];
    const outp = inn.map((p, i) => [p[0] * (1 + 0.16 * wv[i]), p[1] - (pil ? 0.02 : 0.012) * k * wv[i], p[2] + len * wv[i]]);
    for (const [colr, ry] of [[col, 1], [dim(col, 0.55), -1]]) {
      const a = inn.map(p => m.v(p[0], p[1] - (ry < 0 ? 0.003 * k : 0), p[2] - 0.004 * k, colr, hb)), b = outp.map(p => m.v(p[0], p[1] - (ry < 0 ? 0.003 * k : 0), p[2], colr, hb));
      for (let i = 0; i < 4; i++) { otri(m, a[i], a[i + 1], b[i + 1], 0, ry, 0.2 * ry); otri(m, a[i], b[i + 1], b[i], 0, ry, 0.2 * ry); }
    }
    if (pil && K.badge) {                          // cap badge
      const p5 = Hd.pos('T', 5, 0), p6 = Hd.pos('T', 6, 0), q = t => [0, lerp(p5[1], p6[1], t), lerp(p5[2], p6[2], t) + 0.0025 * k], w = 0.014 * k, q0 = q(0.3), q1 = q(0.8);
      const i = [[-w, q0], [w, q0], [w * 0.7, q1], [-w * 0.7, q1]].map(e => m.v(e[0], e[1][1], e[1][2], K.badge, hb));
      otri(m, i[0], i[1], i[2], 0, 0, 1); otri(m, i[0], i[2], i[3], 0, 0, 1);
    }
  }
  if (hat === 'hijab') {                           // the scarf falls from the jaw line over the neck onto the chest
    const top = HEAD_ANG.map((a, ci) => Hd.pos('T', 0, ci)), r = M.neckR;
    loft(m, [{ pts: top, c: K.hat, b0: hb },
      { pts: ring(12, 0, M.neckY + 0.012 * s, -0.012 * s, r + 0.045 * s, r + 0.04 * s, r + 0.035 * s), c: dim(K.hat, 0.93), b0: hb, b1: B.chest, w1: 0.6 },
      { pts: ring(12, 0, M.notchY - 0.05 * s, -0.008 * s, r + 0.1 * s, 0.128 * s + T.th, 0.125 * s + T.th, 2.2, (p, a) => { p[1] += 0.035 * s * Math.abs(sin(a)) + 0.02 * s * Math.max(0, -cos(a)); }), c: dim(K.hat, 0.88), b0: B.chest }]);
  }
  if (K.scarf && hat !== 'hijab') {                // uniform neck scarf
    const r = M.neckR;
    loft(m, [{ pts: ring(8, 0, M.notchY + 0.004 * s, -0.018 * s, r + 0.02 * s, r + 0.016 * s, r + 0.014 * s), c: dim(K.scarf, 0.9), b0: B.chest },
      { pts: ring(8, 0, M.notchY + 0.042 * s, -0.016 * s, r + 0.007 * s, r + 0.008 * s, r + 0.006 * s, 2, (p, a) => { p[1] += 0.014 * s * Math.max(0, -cos(a)); }), c: K.scarf, b0: B.neck }]);
  }
  if (S.glasses) {
    const fc = lin(S.v[1] < 0.6 ? '#17171a' : '#6b5a45'), zf = zE + 0.013 * k, yc = y0 + 0.1195 * k, hw = 0.0175 * k, hh = 0.0125 * k, t = 0.0024 * k;
    const quad = (a, b, c, d, rx, rz) => { const i = [a, b, c, d].map(p => m.v(p[0], p[1], p[2], fc, hb)); otri(m, i[0], i[1], i[2], rx, 0, rz); otri(m, i[0], i[2], i[3], rx, 0, rz); };
    for (const sx of [1, -1]) {
      const cx = sx * 0.0325 * k, x0 = cx - hw, x1 = cx + hw, zo = z => z - 0.004 * k;
      const zx = x => (Math.abs(x) > Math.abs(cx) ? zo(zf) : zf);
      quad([x0, yc + hh, zx(x0)], [x1, yc + hh, zx(x1)], [x1, yc + hh - t, zx(x1)], [x0, yc + hh - t, zx(x0)], 0, 1);
      quad([x0, yc - hh + t, zx(x0)], [x1, yc - hh + t, zx(x1)], [x1, yc - hh, zx(x1)], [x0, yc - hh, zx(x0)], 0, 1);
      for (const xe of [x0, x1]) quad([xe - t / 2, yc + hh, zx(xe)], [xe + t / 2, yc + hh, zx(xe)], [xe + t / 2, yc - hh, zx(xe)], [xe - t / 2, yc - hh, zx(xe)], 0, 1);
      const xo = sx > 0 ? x1 : x0;
      quad([xo, yc + hh * 0.6, zx(xo)], [xo, yc + hh * 0.6 - t, zx(xo)], [sx * 0.079 * k, y0 + 0.13 * k - t, z0 - 0.005 * k], [sx * 0.079 * k, y0 + 0.13 * k, z0 - 0.005 * k], sx, 0);
    }
    quad([-0.015 * k, yc + hh * 0.55, zf], [0.015 * k, yc + hh * 0.55, zf], [0.015 * k, yc + hh * 0.55 - t, zf], [-0.015 * k, yc + hh * 0.55 - t, zf], 0, 1);
  }
};

// Face features are thin polygons dropped onto the finished skin surface (they take its normals and weights).
BUILD_HOOKS.face = (m, M, S, K, Hd) => {
  const { k, y0 } = Hd, rg = Hd.skinRange, fem = S.fem && !S.child;
  const white = lin('#d6d2cb'), liner = lin(fem ? '#1b1411' : mix(S.skin, '#1d1512', 0.74)), iris = dim(K.eye, 0.8), eo = S.child ? 1.12 : 1;
  for (const sx of [1, -1]) {
    const ex = sx * 0.0314 * k, ey = y0 + 0.1185 * k;
    const poly = (pts, col, off) => dpoly(m, rg, pts.map(p => [ex + sx * p[0] * eo * k, ey + p[1] * eo * k]), col, off * k);
    poly([[0, .0068], [-.008, .0056], [-.0155, -.0012], [-.008, -.0044], [0, -.0052]], liner, 0.0014);
    poly([[0, .0068], [0, -.0052], [.008, -.0046], [.016, .0012], [.009, .0052]], liner, 0.0014);
    poly([[0, .0046], [-.0075, .0036], [-.0135, -.001], [-.0075, -.0036], [0, -.0044]], white, 0.002);
    poly([[0, .0046], [0, -.0044], [.0075, -.0038], [.0138, .0008], [.008, .0034]], white, 0.002);
    poly([[0, .0046], [-.005, .003], [-.005, -.0026], [0, -.0046]], iris, 0.0026);
    poly([[0, .0046], [0, -.0046], [.005, -.0026], [.005, .003]], iris, 0.0026);
    const bt = fem ? 0.6 : S.child ? 0.55 : 1, by = fem ? 0.0015 : 0;
    poly([[-.019, .0135 + by], [0, .0165 + by], [0, .0165 + by + .005 * bt], [-.019, .0135 + by + .006 * bt]], K.brow, 0.0016);
    poly([[0, .0165 + by], [.021, .014 + by], [.021, .014 + by + .0025 * bt], [0, .0165 + by + .005 * bt]], K.brow, 0.0016);
  }
  const ym = y0 + 0.049 * k, mw = (fem ? 0.022 : 0.0235) * k, lipU = dim(K.lip, 0.7), rgm = Hd.range, lo = fem ? 0.007 : 0.006;
  for (const sg of [1, -1]) {
    dpoly(m, rgm, [[0, ym + .0036 * k], [sg * .01 * k, ym + .0042 * k], [sg * mw, ym + .0005 * k], [sg * .012 * k, ym - .0002 * k], [0, ym - .0004 * k]], lipU, 0.0015 * k);
    dpoly(m, rgm, [[0, ym - .0004 * k], [sg * .012 * k, ym - .0002 * k], [sg * mw, ym + .0005 * k], [sg * .01 * k, ym - (lo - 0.0008) * k], [0, ym - lo * k]], K.lip, 0.0015 * k);
  }
};

// ---------------------------------------------------------------------------------------------- props
// Every prop is part of the same vertex buffers; setProp() only adds its triangles to the index buffer.
const hex6 = (f) => [0, 1, 2, 3, 4, 5].map(i => f(cos(i * PI / 3), sin(i * PI / 3)));
function flatQuad(m, a, b, c, d, col, bone, nx, ny, nz) {
  const i = [a, b, c, d].map(p => m.v(p[0], p[1], p[2], col, bone));
  otri(m, i[0], i[1], i[2], nx, ny, nz); otri(m, i[0], i[2], i[3], nx, ny, nz);
}
BUILD_HOOKS.props = (m, M, S, K, T) => {
  const s = M.s, gear = K.gear, dark = lin('#15161a'), metal = lin('#a4a9b0');
  if (K.apron) {   // lower part of the apron: hangs free from the hem, its corners follow the thighs
    const yA = T.hemY + 0.008 * s, p = interp(T.base, yA), z = p[4] + p[2] + T.th + 0.008 * s, aw = 0.145 * s, yB = M.kneeY + 0.5 * M.thigh, c = dim(K.apron, 0.94);
    const a = [[-aw, yA, z - 0.042 * s], [0, yA, z], [aw, yA, z - 0.042 * s]].map(q => m.v(q[0], q[1], q[2], c, B.root));
    const b = [[-aw, yB, z - 0.034 * s, B.thR], [0, yB, z + 0.012 * s, B.root], [aw, yB, z - 0.034 * s, B.thL]].map(q => m.v(q[0], q[1], q[2], dim(c, 0.9), B.root, q[3], 0.7));
    for (let i = 0; i < 2; i++) { otri(m, a[i], a[i + 1], b[i + 1], 0, 0, 1); otri(m, a[i], b[i + 1], b[i], 0, 0, 1); }
  }
  // suitcase: bone 'case' has its origin on the floor between the wheels, +Y runs up the handle, the body lies
  // towards -Z. The grip is at (0, caseLen, 0); caseLen is chosen so that the case leans about 38 degrees when pulled.
  m.group('suitcase');
  {
    const gy = M.shY - 0.02 * s - (0.921 * M.ua + 0.966 * (M.fa + 0.42 * M.hand));
    const CL = M.caseLen = gy / Math.cos(0.66), bh = clamp(0.56 * CL, 0.34, 0.56), kc = bh / 0.56, cb = B.case;
    const hw = 0.185 * kc, zb = -0.225 * kc, zf = 0.012, y0 = 0.05 * kc, y1 = y0 + bh, ch = 0.03 * kc, zm = (zf + zb) / 2, seam = dim(gear, 0.45);
    const oct = [[-hw + ch, zf], [hw - ch, zf], [hw, zf - ch], [hw, zb + ch], [hw - ch, zb], [-hw + ch, zb], [-hw, zb + ch], [-hw, zf - ch]];
    for (let i = 0; i < 8; i++) {
      const a = oct[i], b = oct[(i + 1) % 8], col = i % 2 ? dim(gear, 1.2) : i === 4 ? dim(gear, 0.95) : gear;
      flatQuad(m, [a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], col, cb, (a[0] + b[0]) / 2, 0, (a[1] + b[1]) / 2 - zm);
    }
    const top = oct.map(p => m.v(p[0], y1, p[1], dim(gear, 0.84), cb));
    for (let i = 1; i < 7; i++) otri(m, top[0], top[i], top[i + 1], 0, 1, 0);
    flatQuad(m, [-hw, y0, zb], [hw, y0, zb], [hw, y0, zf], [-hw, y0, zf], dark, cb, 0, -1, 0);
    for (const sx of [1, -1]) {
      const xg = sx * hw * 0.4, xs = sx * (hw + 0.002);
      flatQuad(m, [xg - 0.007, y0 + 0.04, zb - 0.002], [xg + 0.007, y0 + 0.04, zb - 0.002], [xg + 0.007, y1 - 0.04, zb - 0.002], [xg - 0.007, y1 - 0.04, zb - 0.002], seam, cb, 0, 0, -1);
      flatQuad(m, [xs, y0 + 0.012, zm - 0.005], [xs, y0 + 0.012, zm + 0.005], [xs, y1 - 0.012, zm + 0.005], [xs, y1 - 0.012, zm - 0.005], seam, cb, sx, 0, 0);
      const xo = sx * (hw - 0.012), xi = sx * (hw - 0.042), wr = 0.032 * Math.max(kc, 0.8);
      loft(m, [{ pts: [[xo + sx * 0.004, wr, 0]], c: lin('#3c3e45'), b0: cb }, { pts: hex6((c, sn) => [xo, wr + wr * c, wr * sn]), c: dark, b0: cb }, { pts: hex6((c, sn) => [xi, wr + wr * c, wr * sn]), c: dark, b0: cb }]);
      const xr = sx * hw * 0.44, t3 = y => [[xr - 0.008, y, -0.018], [xr + 0.008, y, -0.018], [xr, y, -0.004]];
      loft(m, [{ pts: t3(y1), c: metal, b0: cb }, { pts: t3(CL - 0.01), c: metal, b0: cb }]);
    }
    flatQuad(m, [-hw + ch, y1 + 0.002, zm - 0.005], [hw - ch, y1 + 0.002, zm - 0.005], [hw - ch, y1 + 0.002, zm + 0.005], [-hw + ch, y1 + 0.002, zm + 0.005], seam, cb, 0, 1, 0);
    box(m, -hw * 0.44 - 0.016, CL - 0.015, -0.024, hw * 0.44 + 0.016, CL + 0.015, 0.004, dark, cb);
  }
  // backpack: rides on the chest bone
  m.group('backpack');
  {
    const pb = interp(T.base, M.bustY), zs = pb[4] - pb[3] - T.th, d = 0.064 * s, zc = zs - d * 0.82, ya = M.waistY - 0.012 * s, yb = M.acromY - 0.03 * s, w = 0.128 * s, cb = B.chest;
    const rg = (y, f, g, c) => ({ pts: ring(8, 0, y, zc, w * f, d * g, d * g, 3.2), c, b0: cb });
    loft(m, [{ pts: [[0, ya - 0.012 * s, zc]], c: dim(gear, 0.6), b0: cb }, rg(ya + 0.012 * s, 0.82, 0.86, dim(gear, 0.74)), rg(ya + 0.1 * s, 1, 1.06, dim(gear, 0.88)),
      rg(yb - 0.11 * s, 0.97, 1, gear), rg(yb - 0.02 * s, 0.78, 0.74, gear), { pts: [[0, yb + 0.008 * s, zc + 0.012 * s]], c: dim(gear, 1.1), b0: cb }]);
    const zp = zc - d * 1.06 - 0.004 * s;
    flatQuad(m, [-w * 0.6, ya + 0.045 * s, zp], [w * 0.6, ya + 0.045 * s, zp], [w * 0.6, ya + 0.19 * s, zp], [-w * 0.6, ya + 0.19 * s, zp], dim(gear, 0.7), cb, 0, 0, -1);
  }
  // phone: lies on the palm of the right hand, screen away from the palm
  m.group('phone');
  {
    const hs = M.hand / 0.1855, x0 = -M.shX + 0.0135 * hs, yc = M.wristY - 0.56 * M.hand, z = M.armZ + 0.006, hb = B.haR;
    box(m, x0, yc - 0.074, z - 0.036, x0 + 0.009, yc + 0.074, z + 0.036, lin('#15171c'), hb);
    const xs = x0 + 0.0096;
    flatQuad(m, [xs, yc - 0.068, z - 0.031], [xs, yc - 0.068, z + 0.031], [xs, yc + 0.068, z + 0.031], [xs, yc + 0.068, z - 0.031], lin('#7d9cc2'), hb, 1, 0, 0);
  }
  // camera on the chest (its strap is a decal, added with the garments)
  m.group('camera');
  {
    const pc = interp(T.base, M.chestY), zf = pc[4] + pc[2] + T.th, yc = M.chestY, cb = B.chest, body = lin('#1b1c20'), trim = lin('#2c2e35');
    box(m, -0.062, yc - 0.042, zf + 0.002, 0.062, yc + 0.036, zf + 0.05, body, cb, trim);
    box(m, -0.022, yc + 0.036, zf + 0.008, 0.022, yc + 0.054, zf + 0.04, body, cb);
    loft(m, [{ pts: hex6((c, sn) => [0.008 + 0.031 * c, yc - 0.004 + 0.031 * sn, zf + 0.05]), c: trim, b0: cb }, { pts: hex6((c, sn) => [0.008 + 0.029 * c, yc - 0.004 + 0.029 * sn, zf + 0.102]), c: body, b0: cb },
      { pts: [[0.008, yc - 0.004, zf + 0.094]], c: lin('#3d5f86'), b0: cb }]);
  }
  // paper cup in the right hand: upright when the forearm is level and the thumb is on top
  m.group('cup');
  {
    const hs = M.hand / 0.1855, cx = -M.shX + 0.012 * hs + 0.036, cy = M.wristY - 0.5 * M.hand, z0 = M.armZ - 0.052, hb = B.haR, wht = lin('#efece4'), slv = lin('#9a6b43'), lid = lin('#2a2420');
    const rg = (z, r, c, brk) => ({ pts: hex6((cs, sn) => [cx + r * cs, cy + r * sn, z]), c, b0: hb, brk });
    loft(m, [{ pts: [[cx, cy, z0]], c: dim(wht, 0.8), b0: hb }, rg(z0, 0.027, wht), rg(z0 + 0.024, 0.0295, wht), rg(z0 + 0.024, 0.031, slv, true), rg(z0 + 0.078, 0.036, slv),
      rg(z0 + 0.078, 0.0352, wht, true), rg(z0 + 0.104, 0.038, wht), rg(z0 + 0.104, 0.0405, lid, true), rg(z0 + 0.114, 0.039, lid), { pts: [[cx, cy, z0 + 0.118]], c: lid, b0: hb }]);
  }
};

// ---------------------------------------------------------------------------------------------- garment details
// Shirt fronts, ties, lapels, badges, aprons and straps are decals dropped onto the finished torso. Rows are placed
// on every ring level of the torso and columns on its ridges, so a decal follows the surface exactly.
BUILD_HOOKS.garments = (m, M, S, K, T) => {
  const s = M.s, rg = T.range, kind = S.kind, th = T.th;
  const colX = (y, deg) => { const p = interp(T.base, y); return (p[1] + th) * Math.pow(Math.abs(sin(deg * PI / 180)), 2 / p[5]); };
  const yTop = M.notchY + 0.004 * s, levels = [T.ySh, T.yArm, M.bustY, M.chestY, M.waistY, T.yBelt, T.yHip];
  const span = (ya, yb) => [ya, ...levels.filter(y => y < ya - 0.004 * s && y > yb + 0.004 * s), yb];
  const band = (ys, f, col, off, dir = 1) => dband(m, rg, ys.map(y => [y, ...f(y)]), col, off * s, 2, dir);
  const patch = (pts, col, off = 0.003) => dpoly(m, rg, pts.map(p => [p[0] * s, p[1]]), col, off * s);
  const shirt = K.inner || K.top, yEnd = T.hemY + 0.008 * s;
  const vzone = (yV, wTop) => {
    const ys = span(yTop, yV), w = y => lerp(0.004 * s, wTop * s, clamp((y - yV) / (yTop - yV), 0, 1));
    band(ys, y => [-w(y), 0, w(y)], shirt, 0.0015);
    return { ys, w, yV };
  };
  let V = null;
  if (kind === 'suit') {
    V = vzone(M.chestY - 0.045 * s, 0.05);
    const lc = S.uniform === 'hotel' ? lin('#17171b') : dim(K.top, 0.68);
    for (const sg of [1, -1]) band(V.ys, y => { const t = (yTop - y) / (yTop - V.yV), lw = 0.034 * s * (t < 0.25 ? 0.75 + t : 1 - (t - 0.25) / 0.75 * 0.92); return [sg * V.w(y), sg * (V.w(y) + lw)]; }, lc, 0.0024);
    const bc = S.uniform === 'airline' ? dim(K.top, 0.42) : K.badge || dim(K.top, 0.42);
    for (const dy of [0.026, 0.07]) patch([[-0.007, V.yV - (dy + 0.007) * s], [0.007, V.yV - (dy + 0.007) * s], [0.007, V.yV - (dy - 0.007) * s], [-0.007, V.yV - (dy - 0.007) * s]], bc);
  } else if (kind === 'vest') V = vzone(M.bustY - 0.03 * s, 0.048);
  else if (kind === 'jacket' && K.inner) band(span(yTop, yEnd), () => [-0.044 * s, 0, 0.044 * s], K.inner, 0.0015);
  else if (kind === 'jacket' || kind === 'coat') {
    band(span(yTop, yEnd), () => [-0.005 * s, 0.005 * s], dim(K.top, 0.55), 0.0015);
    if (kind === 'coat') for (const y of [(M.bustY + M.chestY) / 2, (M.chestY + M.waistY) / 2, (M.waistY + T.yBelt) / 2]) patch([[0.016, y - 0.008 * s], [0.032, y - 0.008 * s], [0.032, y + 0.008 * s], [0.016, y + 0.008 * s]], dim(K.top, 0.4));
  }
  if (K.tie) {
    if (V) band(V.ys, y => { const tw = Math.min((y > yTop - 0.004 * s ? 0.02 : 0.0155) * s, V.w(y) * 0.8); return [-tw, tw]; }, K.tie, 0.0028);
    else { const ys = span(yTop, T.yBelt + 0.03 * s), yb = ys[ys.length - 1]; band(ys, y => { const tw = (y > yTop - 0.004 * s ? 0.02 : lerp(0.0145, 0.027, (yTop - y) / (yTop - yb))) * s; return [-tw, tw]; }, K.tie, 0.0028); }
  }
  if (V || kind === 'shirt') for (const sg of [1, -1]) patch([[sg * 0.006, yTop + 0.003 * s], [sg * 0.052, yTop + 0.004 * s], [sg * 0.03, yTop - 0.034 * s]], dim(shirt, 0.9), 0.0036);
  if (K.scarf && S.hatStyle !== 'hijab') patch([[-0.014, yTop + 0.002 * s], [0.03, yTop - 0.004 * s], [0.026, yTop - 0.078 * s], [0.004, yTop - 0.05 * s]], K.scarf, 0.0042);
  if (K.badge) {
    const y = (M.bustY + T.yArm) / 2;
    if (S.uniform === 'police' || S.uniform === 'security') patch([[0.062, y + 0.014 * s], [0.09, y + 0.014 * s], [0.09, y - 0.004 * s], [0.076, y - 0.018 * s], [0.062, y - 0.004 * s]], K.badge);
    else {
      const x0 = (S.lapel ? 0.082 : 0.05) * s, x1 = x0 + (S.uniform === 'pilot' ? 0.056 : 0.044) * s, xc = colX(y, 30);
      band([y + 0.007 * s, y - 0.007 * s], () => (xc > x0 + 0.006 * s && xc < x1 - 0.006 * s ? [x0, xc, x1] : [x0, (x0 + x1) / 2, x1]), K.badge, 0.003);
    }
  }
  if (K.epaulette) for (const sg of [1, -1]) dband(m, rg, [0.004, -0.016, -0.036].map(z => [z * s, sg * 0.55 * M.shX, sg * 0.9 * M.shX]), K.epaulette, 0.003 * s, 1, 1);
  if (K.belt && kind === 'shirt') patch([[-0.017, T.yBelt - 0.019 * s], [0.017, T.yBelt - 0.019 * s], [0.017, T.yBelt + 0.009 * s], [-0.017, T.yBelt + 0.009 * s]], lin('#b9bcc2'));
  if (K.backStripe) band([T.yArm + 0.024 * s, T.yArm, M.bustY + 0.008 * s], y => { const xc = colX(y, 30), xw = Math.min(0.118 * s, colX(y, 60) - 0.008 * s); return [-xw, -xc, 0, xc, xw]; }, K.backStripe, 0.002, -1);
  if (K.apron) {
    const bibTop = M.bustY + 0.03 * s, yW = M.waistY + 0.03 * s, bw = 0.07 * s;
    band(span(bibTop, yW), () => [-bw, -bw / 2, 0, bw / 2, bw], K.apron, 0.003);
    band(span(yW - 0.002 * s, yEnd), y => { const xc = colX(y, 30), aw = Math.min(0.15 * s, colX(y, 60) - 0.008 * s); return [-aw, -xc, 0, xc, aw]; }, dim(K.apron, 0.96), 0.003);
    for (const sg of [1, -1]) band(span(yTop, bibTop), y => { const x = lerp(bw * 0.86, 0.046 * s, clamp((y - bibTop) / (yTop - bibTop), 0, 1)); return [sg * (x - 0.008 * s), sg * (x + 0.008 * s)]; }, dim(K.apron, 0.85), 0.003);
  }
  // straps that belong to props: they switch on and off with them
  m.group('backpack');
  const strap = dim(K.gear, 0.8), xs = y => 0.73 * (interp(T.base, y)[1] + th);
  for (const sg of [1, -1]) {
    band(span(T.ySh + 0.004 * s, (M.bustY + M.chestY) / 2), y => [sg * (xs(y) - 0.019 * s), sg * (xs(y) + 0.019 * s)], strap, 0.004);
    dband(m, rg, [0.004, -0.016, -0.05].map(z => [z * s, sg * (xs(T.ySh) - 0.019 * s), sg * (xs(T.ySh) + 0.019 * s)]), strap, 0.004 * s, 1, 1);
  }
  m.group('camera');
  for (const sg of [1, -1]) band(span(yTop, M.chestY + 0.034 * s), () => [sg * 0.041 * s, sg * 0.055 * s], lin('#101114'), 0.003);
  m.group('body');
};

// ---------------------------------------------------------------------------------------------- more animations
function mixArm(P, o, k, fwd, out, tw, el, pron, fing, wx = 0, wz = 0) {
  P[o + A_FWD] += (fwd - P[o + A_FWD]) * k; P[o + A_OUT] += (out - P[o + A_OUT]) * k; P[o + A_TW] += (tw - P[o + A_TW]) * k; P[o + A_EL] += (el - P[o + A_EL]) * k;
  P[o + A_PRON] += (pron - P[o + A_PRON]) * k; P[o + A_FING] += (fing - P[o + A_FING]) * k; P[o + A_WX] += (wx - P[o + A_WX]) * k; P[o + A_WZ] += (wz - P[o + A_WZ]) * k;
}
/** Heel off the ground by angle a, pivoting on the ball of the foot (leg i: 0 left, 1 right). */
function tiptoe(st, P, i, a) {
  const M = st.M, o = i ? C.lR : C.lL;
  P[o + L_Z] += M.dBall * (1 - cos(a)) + M.ankleY * sin(a); P[o + L_Y] = M.ankleY * cos(a) + M.dBall * sin(a); P[o + L_PITCH] = a; P[i ? C.toeR : C.toeL] = -a;
}
/** Standing with the trolley still in the hand: the same grip as in 'carry', so stopping and starting moves nothing. */
function holdCase(st, P) {
  if (!st.propOn.suitcase) return;
  const h = 1 - st.park; if (h < 0.002) return;
  mixArm(P, C.aR, h, -0.4, 0.14, 0.5, 0.14, 1.25, 1.35);
  P[C.cw] -= 0.12 * h; P[C.sw] -= 0.04 * h; P[C.hw] += 0.136 * h; P[C.caseHold] = h;
}
/** Right hand holds the phone in front of the chest, eyes on the screen (they leave it now and then). */
function readPhone(st, P, t, k = 1) {
  const a = st.q[2] * TAU, g = k * (1 - 0.85 * smooth(0.88, 0.97, 0.5 + 0.5 * sin(t * 0.23 + a)));
  mixArm(P, C.aR, k, 0.28, 0.05, 0.55, 1.78, -1.2, 0.1, 0, 0.1);
  P[C.np] += 0.14 * g; P[C.hp] += 0.27 * g; P[C.hw] = P[C.hw] * (1 - 0.7 * g) - 0.06 * g; P[C.cp] += 0.03 * g;
}

ANIMS.queue = (st, P, t) => {
  const s = st.M.s, a = st.q[2] * TAU;
  const wv = sin(clamp(5 * sin(t * 0.21 + a), -1, 1) * PI / 2), aw = Math.abs(wv), fi = wv > 0 ? 1 : 0;   // weight on the left (+) or the right leg
  alive(st, P, t, 0.35, 1.5);
  P[C.rx] += 0.042 * s * wv; P[C.rr] += 0.075 * wv; P[C.sr] -= 0.05 * wv; P[C.cr] -= 0.035 * wv; P[C.hr] += 0.01 * wv; P[C.ry] -= 0.006 * s * aw; P[C.rw] += 0.05 * wv;
  const o = fi ? C.lR : C.lL, sx = fi ? -1 : 1;                  // the free leg rests on the ball of the foot, knee loose
  P[o + L_Z] += 0.055 * s * aw; P[o + L_X] += sx * 0.025 * s * aw; P[o + L_YAW] += sx * 0.12 * aw; P[o + L_KNEE] += sx * 0.12 * aw;
  tiptoe(st, P, fi, 0.16 * aw);
  if (st.propOn.phone) readPhone(st, P, t, st.propOn.suitcase ? st.park : 1);
  holdCase(st, P);
};

ANIMS.talk = (st, P, t) => {
  const a = st.q[2] * TAU, b1 = sin(t * 5.3 + a), b2 = sin(t * 3.4 + 2 * a), b = 0.6 * b1 + 0.4 * b2;
  const g = smooth(0.3, 0.7, 0.5 + 0.5 * sin(t * 0.71 + a)), g2 = smooth(0.62, 0.9, 0.5 + 0.5 * sin(t * 0.53 + 2 * a + 1.3));
  alive(st, P, t, 0.7, 0.5);
  mixArm(P, C.aR, g, 0.3 + 0.07 * b, 0.16, 0.12 + 0.1 * b2, 1.5 + 0.2 * b, -0.7 + 0.25 * b1, 0.22, 0, 0.12 * b2);
  mixArm(P, C.aL, g2, 0.26 - 0.06 * b, 0.14, 0.2, 1.38 - 0.18 * b, -0.6, 0.25, 0, -0.1 * b1);
  const nod = smooth(0.35, 0.8, 0.5 + 0.5 * sin(t * 0.43 + 3 * a));
  P[C.hp] += 0.055 * sin(t * 3.6 + a) * nod + 0.02; P[C.hw] += 0.1 * sin(t * 0.62 + a); P[C.hr] += 0.05 * sin(t * 0.47 + 2 * a); P[C.cw] += 0.05 * sin(t * 0.39 + a); P[C.cp] += 0.02 * g;
};

ANIMS.look_up = (st, P, t) => {
  const a = st.q[2] * TAU, sc = sin(t * 0.31 + a), dn = smooth(0.9, 0.98, 0.5 + 0.5 * sin(t * 0.17 + 2 * a)), up = 1 - dn;   // dn: a short look back down
  alive(st, P, t, 0.6, 0.25);
  P[C.np] -= 0.22 * up; P[C.hp] -= 0.36 * up - 0.1 * dn; P[C.cp] -= 0.05 * up; P[C.sp] -= 0.03 * up; P[C.rz] += 0.012 * st.M.s * up;
  P[C.hw] += 0.26 * sc * up; P[C.nw] += 0.1 * sc * up; P[C.cw] += 0.05 * sc;
  holdCase(st, P);
};

ANIMS.film = (st, P, t) => {
  const a = st.q[2] * TAU, pan = sin(t * 0.37 + a), jit = 0.012 * sin(t * 2.3 + a);
  alive(st, P, t, 0.5, 0.15);
  arm(P, C.aR, 1.25 + jit, 0.1, 0.42, 1.25 - jit, -1.45, 0.12); P[C.aR + A_WZ] = 0.45;      // phone upright at eye level, an arm's bend away
  mixArm(P, C.aL, 1, 0.1, 0.08, 0.3, 0.5, 0.3, 0.5);
  P[C.cw] += 0.2 * pan; P[C.sw] += 0.08 * pan; P[C.rw] += 0.04 * pan; P[C.hw] += -0.05 + 0.03 * pan; P[C.hp] += 0.04; P[C.cp] -= 0.02;
};

ANIMS.wave = (st, P, t) => {
  const w = sin(t * 16.5), w2 = sin(t * 16.5 - 0.9);
  alive(st, P, t, 0.6, 0.2);
  arm(P, C.aR, 0.28, 1.18, -1.35, 1.55 + 0.36 * w, 0, 0.06); P[C.aR + A_WZ] = -0.18 * w2;
  P[C.cr] += 0.04; P[C.sr] += 0.02; P[C.hr] -= 0.05; P[C.hp] -= 0.04; P[C.cw] += 0.03 * w;
};

ANIMS.dance = (st, P, t) => {
  const s = st.M.s, q = st.q, bt = t * (1.9 + 0.3 * q[1]) + q[2] * 4, c = (bt / 4) % 1, bi = Math.floor(c * 4), u = c * 4 - bi;   // beats, 4 to a cycle
  const D = (0.13 + 0.08 * q[0]) * s, f = st.footX, e = smooth(0, 0.75, u), lift = 0.05 * s * sin(PI * Math.min(1, u / 0.8));
  let xL = D / 2 + f, xR = D / 2 - f, yL = 0, yR = 0;          // step right, close left, step left, close right
  if (bi === 0) { xR -= D * e; yR = lift; } else if (bi === 1) { xR -= D; xL -= D * e; yL = lift; } else if (bi === 2) { xR -= D; xL -= D * (1 - e); yL = lift; } else { xR -= D * (1 - e); yR = lift; }
  const bob = 0.5 + 0.5 * cos(TAU * bt), sway = cos(TAU * c), tw = sin(TAU * c), p2 = sin(PI * bt), p2c = cos(PI * bt), amp = 0.6 + 0.6 * q[3];
  P[C.lL + L_X] = xL; P[C.lR + L_X] = xR; P[C.lL + L_Y] += yL; P[C.lR + L_Y] += yR;
  P[C.rx] = D * 0.45 * sway; P[C.ry] = -(0.022 + 0.034 * bob) * s; P[C.rr] = 0.07 * sway; P[C.rw] = 0.14 * tw; P[C.sr] = -0.05 * sway; P[C.cw] = -0.2 * tw; P[C.cr] = -0.04 * sway; P[C.cp] = 0.04 + 0.03 * bob;
  P[C.hw] = 0.08 * tw; P[C.hp] = 0.05 * bob - 0.02; P[C.hr] = 0.04 * sway;
  arm(P, C.aL, 0.25 + 0.3 * amp * p2, 0.28, 0.25, 1.45 + 0.3 * amp * p2c, 0.3, 0.9);
  arm(P, C.aR, 0.25 - 0.3 * amp * p2, 0.28, 0.25, 1.45 - 0.3 * amp * p2c, 0.3, 0.9);
};

/** Pelvis on a seat: thigh underside at seatY, hip joints at z = hipZ, pelvis tipped by tilt, chest leaning by lean. */
function sitBase(st, P, seatY, hipZ, tilt, lean) {
  const M = st.M, s = M.s, hy = seatY + M.thR * 1.06 + 0.005 * s;   // hip joint above the seat = radius of the thigh at its root
  P[C.rp] = tilt; P[C.ry] = hy + 0.04 * s * cos(tilt) - M.rootY; P[C.rz] = hipZ + 0.04 * s * sin(tilt);
  P[C.sp] = -tilt * 0.62 + lean * 0.5; P[C.cp] = -tilt * 0.34 + lean * 0.5; P[C.np] = 0.03 - lean * 0.4; P[C.hp] = 0.03 - lean * 0.4;
  return hy;
}
/** Legs of someone on a chair: feet flat, on the toes when the seat is a little high, dangling when it is much too high. */
function sitLegs(st, P, t, hy, hipZ, fwd, spread) {
  const M = st.M, s = M.s, fem = st.S.fem, skirt = st.S.bottomStyle === 'skirt' || st.S.kind === 'coat', a = st.q[2] * TAU;
  const d = hy - M.ankleY - M.shin, toe = clamp((d - 0.02 * s) / M.dBall, 0, 0.62), hang = d > 0.02 * s + 0.6 * M.dBall;
  for (let i = 0; i < 2; i++) {
    const o = i ? C.lR : C.lL, sx = i ? -1 : 1;
    P[o + L_X] = sx * (skirt ? M.hipX * 0.74 : fem ? M.hipX * 0.96 : M.hipX + spread * s); P[o + L_YAW] = sx * (fem ? 0.06 : 0.2); P[o + L_KNEE] = sx * (skirt ? -0.05 : fem ? 0.02 : 0.16);
    if (hang) {
      const sw = 0.1 + (st.S.child ? 0.24 * sin(t * 2.1 + a + i * PI) : 0.03 * sin(t * 0.5 + a + i));
      P[o + L_Z] = hipZ + M.thigh * 0.985 + M.shin * 0.98 * sin(sw); P[o + L_Y] = hy - M.shin * 0.98 * cos(sw); P[o + L_PITCH] = 0.3;
    } else {
      P[o + L_Z] = hipZ + M.thigh * 0.93 + (fwd - 0.5 * toe * 0.1 + (i ? 0.02 : -0.01) * st.q[5]) * s; P[o + L_Y] = M.ankleY;
      if (toe > 0.01) tiptoe(st, P, i, toe);
    }
  }
}
function sitPose(st, P, t) {
  const M = st.M, s = M.s, hipZ = -0.02 * s, hy = sitBase(st, P, st.api.seatHeight, hipZ, -0.3, -0.07 - 0.05 * st.q[0]);
  sitLegs(st, P, t, hy, hipZ, 0.04 + 0.1 * st.q[5], 0.035);
  alive(st, P, t, 0, 0.8);
  arm(P, C.aL, 0.13, 0.1, 0.22, 1.2, 1.15, 0.3); arm(P, C.aR, 0.13, 0.1, 0.22, 1.2, 1.15, 0.3);
  P[C.caseX] = -(M.shX + 0.26 * s); P[C.caseZ] = 0.12 * s; P[C.caseYaw] = 0.25;
}
ANIMS.sit = (st, P, t) => { sitPose(st, P, t); if (st.propOn.phone) readPhone(st, P, t, 1); };
ANIMS.sit_drink = (st, P, t) => {
  sitPose(st, P, t);
  const u = ((t + st.q[3] * 9) / (8 + 3 * st.q[1])) % 1, g = smooth(0.06, 0.2, u) - smooth(0.34, 0.48, u), sip = smooth(0.2, 0.26, u) - smooth(0.3, 0.36, u);
  arm(P, C.aR, lerp(0.3, 0.9, g), lerp(0.1, 0.14, g), lerp(0.2, 0.56, g), lerp(1.3, 2.25, g), lerp(0.05, -0.1, g), 0.95);
  P[C.aR + A_WX] = -0.45 * g + 0.2 * sip; P[C.hp] += 0.05 * g - 0.17 * sip; P[C.np] -= 0.05 * sip;
};

ANIMS.drive = (st, P, t) => {
  const M = st.M, s = M.s, a = st.q[2] * TAU, hipZ = -0.02 * s, hy = sitBase(st, P, 0, hipZ, -0.42, -0.26), turn = 0.05 * sin(t * 0.6 + a);
  for (let i = 0; i < 2; i++) {
    const o = i ? C.lR : C.lL, sx = i ? -1 : 1;
    P[o + L_X] = sx * (M.hipX + 0.03 * s); P[o + L_Z] = hipZ + (M.thigh + M.shin) * 0.8; P[o + L_Y] = hy - 0.26 * s; P[o + L_PITCH] = -0.35; P[o + L_YAW] = sx * 0.08; P[o + L_KNEE] = sx * 0.1;
  }
  arm(P, C.aL, 1.22 + turn, 0.1, 0.12, 0.72, 0.9, 1.15); arm(P, C.aR, 1.22 - turn, 0.1, 0.12, 0.72, 0.9, 1.15);
  alive(st, P, t, 0, 0.5);
};

// 'ride': a narrow straddle (< 0.2 m) is a bicycle (the feet pedal with speed), a wide one a horse (the body bounces).
ANIMS.ride = (st, P, t) => {
  const M = st.M, s = M.s, a = st.q[2] * TAU, v = st.speed, w = st.api.straddle, bike = w < 0.2, leg = M.thigh + M.shin;
  const hy = sitBase(st, P, 0, 0, bike ? 0.12 : -0.08, bike ? 0.32 : 0.04);
  for (let i = 0; i < 2; i++) {
    const o = i ? C.lR : C.lL, sx = i ? -1 : 1, ph = TAU * (st.phase + i * 0.5);
    P[o + L_X] = sx * w;
    if (bike) { P[o + L_Z] = 0.1 * s + 0.17 * s * sin(ph); P[o + L_Y] = hy - leg * 0.72 + 0.17 * s * cos(ph); P[o + L_PITCH] = 0.25 + 0.2 * sin(ph); P[o + L_YAW] = 0; P[o + L_KNEE] = sx * 0.05; }
    else { P[o + L_Z] = 0.08 * s; P[o + L_Y] = hy - leg * 0.76; P[o + L_PITCH] = -0.1; P[o + L_YAW] = sx * 0.25; P[o + L_KNEE] = sx * 0.55; }
  }
  if (bike) { arm(P, C.aL, 0.95, 0.16, 0.1, 0.4, 1.2, 1.2); arm(P, C.aR, 0.95, 0.16, 0.1, 0.4, 1.2, 1.2); P[C.np] = -0.2; P[C.hp] = -0.15; }
  else {
    const g = smooth(1.5, 3.5, v), on = v > 0.05 ? 1 : 0, b = sin(TAU * lerp(1.6, 2.6, g) * t + a);
    P[C.ry] += on * lerp(0.012, 0.04, g) * s * b; P[C.sp] += 0.03 * b * on; P[C.cp] -= 0.02 * b * on;
    arm(P, C.aL, 0.5, 0.06, 0.4, 1.15, 0.5, 1.2); arm(P, C.aR, 0.5, 0.06, 0.4, 1.15, 0.5, 1.2);
  }
  alive(st, P, t, 0, 0.6);
};
