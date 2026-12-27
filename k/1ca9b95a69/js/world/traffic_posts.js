// Traffic lights: the posts at the stop lines, their lamps, and what is painted on the road at them.
//
//   makePosts({ posts, ctrls, quality, reach }) -> { group, update(player, T), shown, near, triangles, ready, dispose() }
//     posts  [{ x, y, z, yaw, ctrl, grp }] (+Z of the model faces the drivers it is for)       ctrls  the signal controllers of js/world/traffic_net.js
//   roadMarks({ net, hs, own }) -> Mesh | null      stop lines, and a crossing in front of each (own: the district paints its own crossings)
//
// The posts next to the player are the real model (street/trafik_lambasi.lo, about 1 400 triangles), the others a plain one of the same shape (about
// 100). Each level is one draw call: the lamps of all posts are lit through one instanced attribute. The head for people on foot looks across the road,
// so whoever waits on the other side sees it: green while the cars of this approach are held, red again in time to get across.
import * as THREE from '../three.js';

const NEAR = { low: 0, medium: 8, high: 14 }, NEAR_R = { low: 0, medium: 34, high: 50 };
const LAMPS = { Lens_Red: 1, Lens_Amber: 2, Lens_Green: 3, Rep_Red: 1, Rep_Amber: 2, Rep_Green: 3, Ped_Red: 4, Ped_Green: 5 };
const CELL = 64;                                   // the lamps' faces lie side by side in one small texture: plain, red, amber, green, standing man, walking man

/** The faces of the lamps, drawn: used until the model has arrived (its own pictures then take their places). */
function faces() {
  const c = document.createElement('canvas'); c.width = CELL * 8; c.height = CELL; const g = c.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, CELL, CELL);
  ['#ff2a1c', '#ffb01e', '#16d98a'].forEach((h, k) => { g.fillStyle = h; g.fillRect((k + 1) * CELL, 0, CELL, CELL); });
  const man = (k, h, walk) => {
    const x = k * CELL; g.fillStyle = '#120807'; g.fillRect(x, 0, CELL, CELL); g.fillStyle = g.strokeStyle = h; g.lineCap = 'round'; g.lineWidth = 7;
    g.beginPath(); g.arc(x + 33, 11, 6.5, 0, 7); g.fill(); g.beginPath(); g.moveTo(x + 32, 22); g.lineTo(x + 31, 38); g.stroke(); g.lineWidth = 5.5; g.beginPath();
    if (walk) { g.moveTo(x + 31, 38); g.lineTo(x + 41, 57); g.moveTo(x + 31, 38); g.lineTo(x + 20, 56); g.moveTo(x + 32, 23); g.lineTo(x + 44, 33); g.moveTo(x + 32, 23); g.lineTo(x + 20, 33); }
    else { g.moveTo(x + 29, 38); g.lineTo(x + 29, 57); g.moveTo(x + 35, 38); g.lineTo(x + 35, 57); g.moveTo(x + 27, 23); g.lineTo(x + 24, 38); g.moveTo(x + 37, 23); g.lineTo(x + 40, 38); }
    g.stroke();
  };
  man(4, '#ff3422', false); man(5, '#1fe08e', true);
  return c;
}
const lin = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

/** A geometry out of loose triangles: position, normal, colour, uv (in the lamps' picture), lamp. */
class Soup {
  constructor() { this.P = []; this.N = []; this.C = []; this.U = []; this.L = []; }
  v(x, y, z, nx, ny, nz, c, u, w, l) { this.P.push(x, y, z); this.N.push(nx, ny, nz); this.C.push(c[0], c[1], c[2]); this.U.push(u, w); this.L.push(l); }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute('position', f(this.P, 3)); g.setAttribute('normal', f(this.N, 3)); g.setAttribute('color', f(this.C, 3)); g.setAttribute('uv', f(this.U, 2)); g.setAttribute('aLamp', f(this.L, 1));
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5); return g;
  }
}
const uvOf = (l, u, w) => [(l + 0.03 + 0.94 * u) / 8, 0.03 + 0.94 * w];

/** The plain post: the same outline as the model, mirrored like it (the head for walkers looks to -X, over the road). */
function plainPost() {
  const S = new Soup(), G = [0.012, 0.04, 0.032], K = [0.006, 0.007, 0.007], Y = [0.55, 0.33, 0.02], W = [1, 1, 1];
  const quad = (a, b, c, d, col, l = 0) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const n = Math.hypot(nx, ny, nz) || 1; nx /= n; ny /= n; nz /= n;
    const q = [[a, 0, 0], [b, 1, 0], [c, 1, 1], [a, 0, 0], [c, 1, 1], [d, 0, 1]]; for (const [p, u, w] of q) { const t = l ? uvOf(l, u, w) : [0.06, 0.5]; S.v(p[0], p[1], p[2], nx, ny, nz, col, t[0], t[1], l); }
  };
  const box = (x0, x1, y0, y1, z0, z1, c) => {
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], c); quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], c); quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], c); quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], c);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], c); quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], c);
  };
  const tube = (r0, r1, y0, y1, n) => { for (let k = 0; k < n; k++) { const a = k / n * 6.2832, b = (k + 1) / n * 6.2832, p = (t, r, y) => [Math.sin(t) * r, y, Math.cos(t) * r]; for (const [t, r, y] of [[a, r0, y0], [b, r0, y0], [b, r1, y1], [a, r0, y0], [b, r1, y1], [a, r1, y1]]) { const q = p(t, r, y); S.v(q[0], q[1], q[2], Math.sin(t), 0, Math.cos(t), G, 0.06, 0.5, 0); } } };
  tube(0.115, 0.085, 0, 0.45, 6); tube(0.057, 0.057, 0.45, 3.35, 6);
  box(0.0, 0.215, 2.36, 3.24, 0.0, 0.158, G); box(0.06, 0.155, 1.4, 1.69, -0.02, 0.022, G); box(-0.189, -0.02, 2.13, 2.61, -0.265, -0.052, G); box(-0.03, 0.04, 1.02, 1.16, -0.17, -0.06, Y);
  const disc = (x, y, z, r, l, n) => { for (let k = 0; k < n; k++) { const a = k / n * 6.2832, b = (k + 1) / n * 6.2832; for (const [t, q] of [[0, 0], [a, 1], [b, 1]]) { const u = uvOf(l, 0.5 + Math.cos(t) * q * 0.48, 0.5 + Math.sin(t) * q * 0.48); S.v(x + Math.cos(t) * q * r, y + Math.sin(t) * q * r, z, 0, 0, 1, W, u[0], u[1], l); } } };
  [[3.09, 1], [2.8, 2], [2.51, 3]].forEach(([y, l]) => { disc(0.105, y, 0.165, 0.098, l, 7); quad([-0.005, y + 0.11, 0.158], [0.215, y + 0.11, 0.158], [0.2, y + 0.085, 0.28], [0.01, y + 0.085, 0.28], K); quad([0.215, y + 0.11, 0.158], [-0.005, y + 0.11, 0.158], [0.01, y + 0.085, 0.28], [0.2, y + 0.085, 0.28], K); });
  [[1.64, 1], [1.55, 2], [1.455, 3]].forEach(([y, l]) => { quad([0.08, y - 0.024, 0.026], [0.134, y - 0.024, 0.026], [0.134, y + 0.024, 0.026], [0.08, y + 0.024, 0.026], W, l); });
  for (const [y, l] of [[2.484, 4], [2.266, 5]]) quad([-0.195, y - 0.095, -0.254], [-0.195, y - 0.095, -0.063], [-0.195, y + 0.095, -0.063], [-0.195, y + 0.095, -0.254], W, l);
  return S.geometry();
}
/** The model as one geometry: its parts merged, mirrored, painted by vertex colours; the pictures of its lenses go into the lamps' texture. */
function mergedPost(scene, canvas) {
  const S = new Soup(), g2 = canvas.getContext('2d'), v = new THREE.Vector3(), nrm = new THREE.Vector3(), nm = new THREE.Matrix3(), avg = new Map(); scene.updateMatrixWorld(true);
  const mean = map => {                            // the average of a picture, linear
    if (!map || !map.image) return [1, 1, 1]; if (avg.has(map)) return avg.get(map);
    const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(map.image, 0, 0, 8, 8); const d = g.getImageData(0, 0, 8, 8).data, o = [0, 0, 0];
    for (let k = 0; k < d.length; k += 4) for (let q = 0; q < 3; q++) o[q] += lin(d[k + q] / 255) / 64; avg.set(map, o); return o;
  };
  const seen = new Set();
  scene.traverse(m => {
    if (!m.isMesh) return; const g = m.geometry, p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, col = g.attributes.color, mat = Array.isArray(m.material) ? m.material[0] : m.material;
    const l = LAMPS[mat.name] || LAMPS[m.name] || 0, k = mean(l ? null : mat.map), tint = l ? [1, 1, 1] : [mat.color.r * k[0], mat.color.g * k[1], mat.color.b * k[2]];
    if (l && mat.map && mat.map.image && !seen.has(l)) { seen.add(l); const t = mat.map; g2.save(); if (t.flipY) { g2.translate(0, CELL); g2.scale(1, -1); } g2.drawImage(t.image, l * CELL, 0, CELL, CELL); g2.restore(); }
    // where the lens lies in its own picture
    let u0 = 1e9, u1 = -1e9, w0 = 1e9, w1 = -1e9; if (l && uv) for (let i = 0; i < uv.count; i++) { u0 = Math.min(u0, uv.getX(i)); u1 = Math.max(u1, uv.getX(i)); w0 = Math.min(w0, uv.getY(i)); w1 = Math.max(w1, uv.getY(i)); }
    const whole = u0 > -0.05 && u1 < 1.05 && w0 > -0.05 && w1 < 1.05, down = !(mat.map && mat.map.flipY); nm.getNormalMatrix(m.matrixWorld);      // (glTF counts rows of a picture from the top)
    const count = g.index ? g.index.count : p.count, c = [1, 1, 1], tri = [0, 0, 0];
    for (let i = 0; i + 2 < count; i += 3) {
      for (let q = 0; q < 3; q++) tri[q] = g.index ? g.index.getX(i + q) : i + q;
      for (const j of [tri[0], tri[2], tri[1]]) {                                                // mirrored: the corners the other way round
        v.fromBufferAttribute(p, j).applyMatrix4(m.matrixWorld); if (n) nrm.fromBufferAttribute(n, j).applyMatrix3(nm).normalize(); else nrm.set(0, 0, 1);
        for (let q = 0; q < 3; q++) c[q] = tint[q] * (col && !l ? (q === 0 ? col.getX(j) : q === 1 ? col.getY(j) : col.getZ(j)) : 1);
        let t = [0.06, 0.5]; if (l) { let a = 0.5, b = 0.5; if (uv) { a = uv.getX(j); b = uv.getY(j); if (!whole) { a = (a - u0) / (u1 - u0 || 1); b = (b - w0) / (w1 - w0 || 1); } if (down) b = 1 - b; } t = uvOf(l, Math.min(1, Math.max(0, a)), Math.min(1, Math.max(0, b))); }
        S.v(-v.x, v.y, v.z, -nrm.x, nrm.y, nrm.z, c, t[0], t[1], l);
      }
    }
  });
  return S.geometry();
}
function lampMaterial(map) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15, map });
  m.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLamp; attribute vec2 aState; varying vec2 vLamp;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vLamp = vec2( aLamp, 0.0 );
if ( aLamp > 3.5 ) vLamp.y = abs( aState.y - ( 5.0 - aLamp ) ) < 0.5 ? 1.0 : 0.0; else if ( aLamp > 0.5 ) vLamp.y = abs( aState.x - ( 3.0 - aLamp ) ) < 0.5 ? 1.0 : 0.0;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vLamp;')
      .replace('#include <map_fragment>', `vec4 lampT = texture2D( map, vMapUv ); vec3 lampE = vec3( 0.0 );
if ( vLamp.x > 0.5 ) { diffuseColor.rgb = lampT.rgb * ( 0.1 + 0.25 * vLamp.y ); lampE = lampT.rgb * vLamp.y * ( vLamp.x > 3.5 ? 2.6 : 3.4 ); }`)
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += lampE;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nif ( vLamp.x > 0.5 ) roughnessFactor = 0.2;');
  };
  m.customProgramCacheKey = () => 'trafficPost2';
  return m;
}

export function makePosts({ posts, ctrls, quality, reach }) {
  const group = new THREE.Group(); group.name = 'signals';
  const max = Math.max(1, Math.min(posts.length, quality === 'low' ? 24 : 56)), canvas = faces(), tex = new THREE.CanvasTexture(canvas); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const mat = lampMaterial(tex), meshes = [], nearMax = Math.min(NEAR[quality] ?? 8, posts.length), nearR = NEAR_R[quality] ?? 34;
  const make = (geo, n, cast) => {
    const st = new THREE.InstancedBufferAttribute(new Float32Array(n * 2), 2); st.setUsage(THREE.DynamicDrawUsage); geo.setAttribute('aState', st);
    const m = new THREE.InstancedMesh(geo, mat, n); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); m.frustumCulled = false; m.matrixAutoUpdate = false; m.count = 0; m.visible = false; m.castShadow = cast; m.receiveShadow = true; m.name = 'signals'; group.add(m);
    const o = { m, st: st.array, attr: st, who: new Int16Array(n), n: 0, max: n, tris: geo.attributes.position.count / 3 }; meshes.push(o); return o;
  };
  const far = make(plainPost(), max, false); let near = null, dead = false, at = 0, px = 1e9, pz = 1e9;
  const ready = nearMax ? import('../gfx/assets.js').then(A => A.loadModel('street/trafik_lambasi.lo')).then(tpl => { if (dead) return false; near = make(mergedPost(tpl.scene, canvas), nearMax, true); tex.needsUpdate = true; px = 1e9; return true; }).catch(e => { if (!dead) console.warn('trafik: lamba modeli yok, sade direkler çiziliyor (' + (e?.message || e) + ')'); return false; }) : Promise.resolve(false);

  // the posts sorted into squares, so that few are looked at
  const C = 64, cells = new Map(), key = (i, j) => (i + 4096) * 8192 + j + 4096;
  posts.forEach((p, k) => { const q = key(Math.floor(p.x / C), Math.floor(p.z / C)); let a = cells.get(q); if (!a) cells.set(q, a = []); a.push(k); p.c = Math.cos(p.yaw); p.s = Math.sin(p.yaw); });
  const D = new Float32Array(posts.length), pick = new Int16Array(Math.max(1, posts.length));
  function put(o, k) {
    if (o.n >= o.max) return; const p = posts[k], m = o.m.instanceMatrix.array, q = o.n * 16; o.who[o.n++] = k;
    m[q] = p.c; m[q + 1] = 0; m[q + 2] = -p.s; m[q + 3] = 0; m[q + 4] = 0; m[q + 5] = 1; m[q + 6] = 0; m[q + 7] = 0; m[q + 8] = p.s; m[q + 9] = 0; m[q + 10] = p.c; m[q + 11] = 0; m[q + 12] = p.x; m[q + 13] = p.y; m[q + 14] = p.z; m[q + 15] = 1;
  }
  /** Seconds until the cars of group g get green again. */
  const untilGreen = (c, g, T) => { const t = (T + c.offset) % c.cycle, a = g ? c.plan[0] + c.plan[1] + c.plan[2] : c.cycle; return a >= t ? a - t : a - t + c.cycle; };
  return {
    group, ready, get shown() { return far.n + (near ? near.n : 0); }, get near() { return near ? near.n : 0; }, get triangles() { return far.n * far.tris + (near ? near.n * near.tris : 0); },
    /** T: the clock of the simulation (its lights run on it). */
    update(player, T) {
      const mx = player.x - px, mz = player.z - pz, moved = mx * mx + mz * mz > 9;
      if (moved) {
        px = player.x; pz = player.z; far.n = 0; if (near) near.n = 0; let n = 0; const r2 = reach * reach, i0 = Math.floor((px - reach) / C), i1 = Math.floor((px + reach) / C), j0 = Math.floor((pz - reach) / C), j1 = Math.floor((pz + reach) / C);
        for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) { const a = cells.get(key(i, j)); if (a) for (let q = 0; q < a.length; q++) { const k = a[q], dx = posts[k].x - px, dz = posts[k].z - pz, d = dx * dx + dz * dz; if (d < r2) { D[k] = d; pick[n++] = k; } } }
        // the nearest first (few, and only every 3 m)
        for (let a = 1; a < n; a++) { const k = pick[a]; let b = a; while (b > 0 && D[pick[b - 1]] > D[k]) { pick[b] = pick[b - 1]; b--; } pick[b] = k; }
        for (let a = 0; a < n; a++) { const k = pick[a]; put(near && near.n < near.max && D[k] < nearR * nearR ? near : far, k); }
        for (const o of meshes) { o.m.count = o.n; o.m.visible = o.n > 0; o.m.instanceMatrix.needsUpdate = true; }
      }
      if (!moved && T - at < 0.15 && T >= at) return; at = T;
      for (const o of meshes) {
        let changed = moved;
        for (let q = 0; q < o.n; q++) { const p = posts[o.who[q]], c = ctrls[p.ctrl], a = c.state[p.grp], b = a === 2 && untilGreen(c, p.grp, T) > p.clear ? 0 : 1; if (o.st[q * 2] !== a || o.st[q * 2 + 1] !== b) { o.st[q * 2] = a; o.st[q * 2 + 1] = b; changed = true; } }
        if (changed) o.attr.needsUpdate = true;
      }
    },
    /** For the checks: may people on foot cross in front of post k just now? */
    walk: (k, T) => { const p = posts[k], c = ctrls[p.ctrl]; return c.state[p.grp] === 2 && untilGreen(c, p.grp, T) > p.clear; },
    dispose() { dead = true; for (const o of meshes) { o.m.geometry.dispose(); o.m.dispose(); } mat.dispose(); tex.dispose(); },
  };
}

/** The paint on the road at the lights, as one mesh: a stop line over the lanes that wait, and a crossing between it and the junction. */
export function roadMarks({ net, hs, own, lift = 0.036, city = '' }) {
  const P = [], U = [], stripe = (x, z, tx, tz, l, w) => {                                         // l metres along (tx, tz), w across, middle at (x, z); cut every 1.5 m to follow the ground
    const n = Math.max(1, Math.ceil(l / 1.6)), nx = -tz, nz = tx, at = (a, b) => { const px = x + tx * a + nx * b, pz = z + tz * a + nz * b; P.push(px, hs.at(px, pz) + lift, pz); U.push(px, pz); };
    for (let k = 0; k < n; k++) { const a = -l / 2 + l * k / n, b = a + l / n, h = w / 2; at(a, -h); at(a, h); at(b, h); at(a, -h); at(b, h); at(b, -h); }
  };
  const done = new Set();
  for (const p of net.posts) {
    const s = net.segs[p.lane], e = net.edges[s.edge]; if (s.dead) continue;
    const f = Math.min(s.n - 0.001, s.stopS / s.ds), i = f | 0, t = f - i, tx = s.TX[i], tz = s.TZ[i], x = s.X[i] + (s.X[i + 1] - s.X[i]) * t, z = s.Z[i] + (s.Z[i + 1] - s.Z[i]) * t, nx = -tz, nz = tx;
    const right = s.kerb, mid = -s.half, full = right + ((s.dir ? e.pl : e.pr) || 0), left = s.far + ((s.dir ? e.pr : e.pl) || 0);        // from the middle of the lane: to the parked cars, to the middle of the road, to the kerb on either side
    const c = (right + mid) / 2, w = right - mid - 0.3; if (w > 1.5) stripe(x + nx * c + tx * 0.15, z + nz * c + tz * 0.15, nx, nz, w, 0.45);
    if (own) continue; const k = s.edge * 2 + s.dir; if (done.has(k)) continue; done.add(k);
    // the crossing: stripes along the road from kerb to kerb (Berlin and Amsterdam: two broken lines across it)
    const cx = x + tx * 2.7, cz = z + tz * 2.7, a = -left + 0.25, b = full - 0.25;
    if (city === 'ber' || city === 'ams') { for (const o of [-1.5, 1.5]) for (let q = a + 0.25; q < b - 0.2; q += 0.75) stripe(cx + tx * o + nx * q, cz + tz * o + nz * q, nx, nz, 0.5, 0.14); }
    else { const m = Math.max(2, Math.floor((b - a) / 1.0)), st = (b - a) / m; for (let q = 0; q < m; q++) { const o = a + st * (q + 0.5); stripe(cx + nx * o, cz + nz * o, tx, tz, 2.8, 0.5); } }
  }
  if (!P.length) return null;
  const g = new THREE.BufferGeometry(), n = P.length / 3, N = new Float32Array(n * 3); for (let k = 0; k < n; k++) N[k * 3 + 1] = 1;
  // seen from above: the corners the right way round
  for (let k = 0; k < n; k += 3) { const a = k * 3, c = (P[a + 5] - P[a + 2]) * (P[a + 6] - P[a]) - (P[a + 3] - P[a]) * (P[a + 8] - P[a + 2]); if (c < 0) for (let q = 0; q < 3; q++) { const v = P[a + 3 + q]; P[a + 3 + q] = P[a + 6 + q]; P[a + 6 + q] = v; if (q < 2) { const u = U[k * 2 + 2 + q]; U[k * 2 + 2 + q] = U[k * 2 + 4 + q]; U[k * 2 + 4 + q] = u; } } }
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ color: 0xcfcdc6, roughness: 0.85, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -9, polygonOffsetUnits: -18 });
  // worn paint: thinner where tyres and weather have been at it
  mat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vMarkP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMarkP = position.xz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec2 vMarkP;
float markN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f ); vec4 h = fract( sin( vec4( dot( i, vec2( 127.1, 311.7 ) ), dot( i + vec2( 1.0, 0.0 ), vec2( 127.1, 311.7 ) ), dot( i + vec2( 0.0, 1.0 ), vec2( 127.1, 311.7 ) ), dot( i + 1.0, vec2( 127.1, 311.7 ) ) ) ) * 43758.5453 ); return mix( mix( h.x, h.y, f.x ), mix( h.z, h.w, f.x ), f.y ); }`)
      .replace('#include <map_fragment>', 'float markW = markN( vMarkP * 1.3 ) * 0.6 + markN( vMarkP * 9.0 ) * 0.4; diffuseColor.a *= 0.55 + 0.4 * smoothstep( 0.22, 0.6, markW ); diffuseColor.rgb *= 0.86 + 0.14 * markN( vMarkP * 4.0 );');
  };
  mat.customProgramCacheKey = () => 'roadMarks';
  const m = new THREE.Mesh(g, mat); m.name = 'road marks'; m.receiveShadow = true; m.matrixAutoUpdate = false; m.renderOrder = 1; m.userData.triangles = n / 3;
  return m;
}
