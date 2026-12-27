// Street furniture and parked things for a city district: trees, lamps with their pools of light, bicycles, benches,
// cars along the quays and small boats moored below them. Everything is instanced and grouped in 256 m cells.
import * as THREE from '../three.js';
import { rng } from '../core/util.js';

const CELL = 128, Y = new THREE.Vector3(0, 1, 0);
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();

export function part(g, c, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) {
  return { g, c, m: new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)) };
}
/**
 * One non-indexed geometry out of several, each with its own transform and vertex colour (a function of the vertex is allowed).
 * A part marked `lit` (set part.lit = 1 after part()) glows at night in a material made by litMaterial().
 */
export function merge(parts, uvScale = 1) {
  const P = [], N = [], U = [], C = [], Lt = []; let anyLit = false;
  for (const { g, m, c, lit } of parts) {
    if (lit) anyLit = true;
    const gg = g.index ? g.toNonIndexed() : g.clone(); gg.applyMatrix4(m);
    const p = gg.attributes.position, n = gg.attributes.normal, uv = gg.attributes.uv;
    for (let k = 0; k < p.count; k++) {
      P.push(p.getX(k), p.getY(k), p.getZ(k)); N.push(n.getX(k), n.getY(k), n.getZ(k)); U.push(uv ? uv.getX(k) * uvScale : 0, uv ? uv.getY(k) * uvScale : 0);
      const col = typeof c === 'function' ? c(p.getX(k), p.getY(k), p.getZ(k)) : c; C.push(col[0], col[1], col[2]); Lt.push(lit || 0);
    }
    gg.dispose(); g.dispose();
  }
  const o = new THREE.BufferGeometry();
  o.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); o.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  o.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); o.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  if (anyLit) o.setAttribute('aLit', new THREE.Float32BufferAttribute(Lt, 1));
  return o;
}
/** Vertex-coloured standard material whose `lit` parts glow with the night (lamps, cabin windows, headlights). */
export function litMaterial(U, params = {}, glow = [1, 0.8, 0.5], gain = 2.2) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, ...params });
  m.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.uNight;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aLit; varying float vLit;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLit = aLit;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight; varying float vLit;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\ntotalEmissiveRadiance += vLit * ( 0.04 + uNight ) * vec3( ${glow.map(v => v.toFixed(3)).join(', ')} ) * ${gain.toFixed(2)};`);
  };
  m.customProgramCacheKey = () => 'cityLit' + glow.join() + gain;
  return m;
}
/**
 * items: [{ x, y, z, rot, tilt, s, sy, color }] -> one InstancedMesh per cell.
 * o.lod = { geo, from }: cells further than `from` metres draw the cheaper geometry instead.
 */
function scatter(group, geo, mat, items, far, o = {}) {
  const cells = new Map(), out = [];
  for (const it of items) { const k = Math.floor(it.x / CELL) + ',' + Math.floor(it.z / CELL); (cells.get(k) || cells.set(k, []).get(k)).push(it); }
  for (const list of cells.values()) {
    const make = (g, cast) => {
      const im = new THREE.InstancedMesh(g, mat, list.length);
      list.forEach((it, i) => {
        _q.setFromAxisAngle(Y, it.rot || 0); if (it.tilt) _q.multiply(_q2.setFromEuler(_e.set(0, 0, it.tilt)));
        _m.compose(_p.set(it.x, it.y || 0, it.z), _q, _s.set(it.s || 1, it.sy || it.s || 1, it.s || 1)); im.setMatrixAt(i, _m);
        if (it.color !== undefined) im.setColorAt(i, _c.set(it.color));
      });
      im.instanceMatrix.needsUpdate = true; if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.computeBoundingSphere(); im.castShadow = cast; im.receiveShadow = o.recv !== false; im.matrixAutoUpdate = false; if (o.order) im.renderOrder = o.order;
      group.add(im); return im;
    };
    const im = make(geo, !!o.cast), c = { mesh: im, x: im.boundingSphere.center.x, z: im.boundingSphere.center.z, r: im.boundingSphere.radius, far };
    if (o.lod) { c.low = make(o.lod.geo, false); c.from = o.lod.from; c.low.visible = false; }
    out.push(c);
  }
  return out;
}

function treeGeo() {
  const bark = [0.3, 0.25, 0.2];
  const trunk = merge([
    part(new THREE.CylinderGeometry(0.13, 0.25, 5.4, 6, 1, true), bark, 0, 2.7, 0),
    part(new THREE.CylinderGeometry(0.07, 0.12, 2.6, 4, 1, true), bark, 0.55, 5.6, 0.1, 0, 0, -0.5),
    part(new THREE.CylinderGeometry(0.07, 0.12, 2.4, 4, 1, true), bark, -0.5, 5.7, -0.25, 0.3, 0, 0.5),
  ]);
  const shade = (x, y) => { const k = Math.min(1, Math.max(0, (y - 4.6) / 4.2)), v = 0.5 + 0.5 * k; return [v, v, v]; };
  const round = g => { const p = g.attributes.position, n = g.attributes.normal; for (let k = 0; k < p.count; k++) { _p.set(p.getX(k), p.getY(k) - 6.4, p.getZ(k)).normalize(); n.setXYZ(k, _p.x, _p.y * 0.8 + 0.2, _p.z); } return g; };
  const crown = round(merge([
    part(new THREE.IcosahedronGeometry(1, 1), shade, 0, 7.7, 0, 0, 0.3, 0, 3.0, 2.3, 3.0),
    part(new THREE.IcosahedronGeometry(1, 1), shade, 1.5, 6.5, 0.6, 0.2, 1.1, 0, 2.2, 1.7, 2.2),
    part(new THREE.IcosahedronGeometry(1, 0), shade, -1.4, 6.7, -0.9, 0, 2.2, 0.2, 2.3, 1.8, 2.3),
  ], 3));
  const far = round(merge([part(new THREE.IcosahedronGeometry(1, 0), shade, 0, 7.2, 0, 0, 0.3, 0, 3.5, 2.7, 3.5)], 3));
  return { trunk, crown, far };
}
function lampGeo() {
  const iron = [0.045, 0.055, 0.05], glass = [1, 0.93, 0.78];
  return merge([
    part(new THREE.CylinderGeometry(0.11, 0.16, 0.7, 6, 1, true), iron, 0, 0.35, 0),
    part(new THREE.CylinderGeometry(0.045, 0.085, 3.35, 6, 1, true), iron, 0, 2.35, 0),
    part(new THREE.CylinderGeometry(0.21, 0.13, 0.5, 6, 1, true), glass, 0, 4.28, 0),
    part(new THREE.ConeGeometry(0.28, 0.24, 6, 1, true), iron, 0, 4.65, 0),
  ]);
}
function benchGeo() {
  const wood = [0.34, 0.23, 0.14], iron = [0.07, 0.08, 0.08];
  return merge([
    part(new THREE.BoxGeometry(1.8, 0.06, 0.46), wood, 0, 0.45, 0),
    part(new THREE.BoxGeometry(1.8, 0.46, 0.05), wood, 0, 0.74, -0.25, -0.2),
    part(new THREE.BoxGeometry(0.06, 0.45, 0.44), iron, -0.78, 0.225, 0), part(new THREE.BoxGeometry(0.06, 0.45, 0.44), iron, 0.78, 0.225, 0),
  ]);
}
export function boatGeo() {
  const hull = [1, 1, 1], inside = [0.55, 0.45, 0.33], bench = [0.4, 0.3, 0.2];
  const bow = new THREE.CylinderGeometry(0.85, 0.85, 0.5, 3, 1); bow.rotateY(Math.PI / 2);
  return merge([
    part(new THREE.BoxGeometry(1.7, 0.5, 4.0), hull, 0, 0.1, 0),
    part(bow, hull, 0, 0.1, 2.4, 0, Math.PI / 3, 0, 1, 1, 1),
    part(new THREE.BoxGeometry(1.4, 0.06, 3.7), inside, 0, 0.37, 0),
    part(new THREE.BoxGeometry(1.4, 0.12, 0.3), bench, 0, 0.44, -1.2), part(new THREE.BoxGeometry(1.4, 0.12, 0.3), bench, 0, 0.44, 0.6),
    part(new THREE.BoxGeometry(0.25, 0.4, 0.3), [0.1, 0.1, 0.1], 0, 0.5, -2.05),
  ]);
}

/**
 * @param o { group, data, router, nav, U, GT, waterEdges, waterY, quality }
 * @returns { cells, seats, quay: [{ x, z, rot }], update(player, night) }
 */
export function addProps(o) {
  const { group, data, router, nav, U, GT, waterEdges, waterY } = o, r = rng(4711), Qd = 0.1, cells = [], seats = [], trash = [];
  const hAt = o.hs ? o.hs.at : () => 0, K = { low: 0.65, medium: 1, high: 1.35 }[o.quality] || 1;
  const HX = data.size[0] / 2, HZ = data.size[1] / 2, inside = (x, z) => Math.abs(x) < HX - 1 && Math.abs(z) < HZ - 1;
  const std = (p = {}) => { const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, ...p }); trash.push(m); return m; };

  // ---- trees
  const tg = treeGeo(), trees = [], GREENS = [0xffffff, 0xe8f2d8, 0xf2ecd0, 0xdcecd6, 0xf6f6e6];
  for (let k = 0; k < data.trees.length; k += 2) { const s = 0.85 + r() * 0.5; const x = data.trees[k] * Qd, z = data.trees[k + 1] * Qd; trees.push({ x, y: hAt(x, z), z, rot: r() * 6.28, s, sy: s * (0.9 + r() * 0.25), color: GREENS[(r() * GREENS.length) | 0] }); }
  cells.push(...scatter(group, tg.trunk, std({ roughness: 1 }), trees, 200 * K, { cast: true }));
  cells.push(...scatter(group, tg.crown, std({ map: GT.leaf, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.95 }), trees, 430 * K, { cast: true, lod: { geo: tg.far, from: 150 * K } }));
  trash.push(tg.trunk, tg.crown, tg.far);

  // ---- lamps and their light on the ground
  const lampMat = std({ roughness: 0.55, metalness: 0.3 });
  lampMat.onBeforeCompile = sh => {
    sh.uniforms.uNight = U.uNight;
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uNight;')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += smoothstep( 0.6, 0.9, vColor.r ) * ( 0.1 + uNight * 6.0 ) * vec3( 1.0, 0.76, 0.42 );');
  };
  lampMat.customProgramCacheKey = () => 'cityLamp';
  const lamps = []; for (let k = 0; k < data.lamps.length; k += 2) { const x = data.lamps[k] * Qd, z = data.lamps[k + 1] * Qd; lamps.push({ x, y: hAt(x, z) - 0.02, z, rot: r() * 6.28 }); }
  const lg = lampGeo(); trash.push(lg);
  cells.push(...scatter(group, lg, lampMat, lamps, 230 * K, { cast: false }));
  const pc = document.createElement('canvas'); pc.width = pc.height = 64; const pg = pc.getContext('2d'), gr = pg.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,0.9)'); gr.addColorStop(0.25, 'rgba(255,255,255,0.55)'); gr.addColorStop(0.6, 'rgba(255,255,255,0.16)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); pg.fillStyle = gr; pg.fillRect(0, 0, 64, 64);
  const poolTex = new THREE.CanvasTexture(pc), poolGeo = new THREE.PlaneGeometry(15, 15); poolGeo.rotateX(-Math.PI / 2);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffa64d, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -12, polygonOffsetUnits: -24 });
  const pools = scatter(group, poolGeo, poolMat, lamps.filter(l => l.y < 0.05).map(l => ({ x: l.x, y: 0.05, z: l.z })), 150 * K, { recv: false, order: 5 });
  for (const p of pools) p.pool = true;
  cells.push(...pools); trash.push(poolTex, poolGeo, poolMat);

  // ---- benches (the player can sit on them)
  const benches = [];
  for (let k = 0; k < data.benches.length; k += 2) {
    const x = data.benches[k] * Qd, z = data.benches[k + 1] * Qd; let rot = r() * 6.28, best = -1;
    for (let a = 0; a < 8; a++) { const an = a * Math.PI / 4, dx = Math.sin(an), dz = Math.cos(an); const sc = (router.fitAt(x + dx * 1.4, z + dz * 1.4) ? 2 : 0) + (router.fitAt(x - dx * 1.2, z - dz * 1.2) ? 0 : 1); if (sc > best) { best = sc; rot = an; } }
    const y = hAt(x, z); benches.push({ x, y, z, rot }); seats.push({ id: 'bench' + k, x, z, y: 0.45 + y, rot });
  }
  const bg = benchGeo(); trash.push(bg);
  cells.push(...scatter(group, bg, std(), benches, 120 * K, { cast: true }));

  // ---- bicycles: at the mapped racks and leaning on bridge railings
  const bikes = [], BC = [0x1b1b1b, 0x2f4f6f, 0x7a1f1f, 0xe8e4d8, 0x1f5a3a, 0xc87f1a, 0x4a4a4a, 0x8a8f94];
  const bike = (x, z, rot, tilt) => bikes.push({ x, y: 0.02 + hAt(x, z), z, rot, tilt, s: 0.92 + r() * 0.12, color: BC[(r() * BC.length) | 0] });
  for (let k = 0; k < data.bikes.length; k += 2) { const x = data.bikes[k] * Qd, z = data.bikes[k + 1] * Qd, a = r() * 3.14, n = 4 + (r() * 5 | 0); for (let i = 0; i < n; i++) { const px = x + Math.cos(a) * (i - n / 2) * 0.5, pz = z - Math.sin(a) * (i - n / 2) * 0.5; if (router.walkable(px, pz)) bike(px, pz, a + Math.PI / 2 + (r() - 0.5) * 0.2, (r() - 0.5) * 0.16); } }
  for (const l of data.parapets) for (let k = 0; k + 3 < l.length; k += 2) {
    const ax = l[k] * Qd, az = l[k + 1] * Qd, bx = l[k + 2] * Qd, bz = l[k + 3] * Qd, len = Math.hypot(bx - ax, bz - az); if (len < 2) continue;
    const tx = (bx - ax) / len, tz = (bz - az) / len; let nx = -tz, nz = tx; if (!router.walkable(ax + tx * len / 2 + nx * 0.6, az + tz * len / 2 + nz * 0.6)) { nx = -nx; nz = -nz; }
    for (let d = 1; d < len - 1; d += 1.15) if (r() < 0.42) { const px = ax + tx * d + nx * 0.28, pz = az + tz * d + nz * 0.28; if (inside(px, pz) && router.walkable(px, pz)) bike(px, pz, Math.atan2(tx, tz) + Math.PI / 2 + (r() < 0.5 ? Math.PI : 0), (r() - 0.5) * 0.12 + 0.1); }
  }
  const bkg = new THREE.PlaneGeometry(1.9, 1.05); bkg.translate(0, 0.525, 0); trash.push(bkg);
  cells.push(...scatter(group, bkg, std({ map: GT.bike, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.6, vertexColors: false }), bikes, 110 * K, { cast: false }));

  // ---- along the quays: places for parked cars on the land side (city_traffic.js puts them there), small boats on the water side
  const boatsHome = []; for (const b of data.b) if (b[1] === 5) boatsHome.push([b[9] * Qd, b[10] * Qd]);
  const quay = [], boats = [], HC = [0xe9e6dc, 0x1f3550, 0x26402e, 0x6b4a2e, 0x8f2f2a, 0x2c2c2e];
  for (const [ax, az, bx, bz, cx, cz] of waterEdges) {
    const len = Math.hypot(bx - ax, bz - az); if (len < 5.5) continue;
    const tx = (bx - ax) / len, tz = (bz - az) / len; let nx = -tz, nz = tx; if (nx * (cx - ax) + nz * (cz - az) < 0) { nx = -nx; nz = -nz; }   // n points to the water
    const rot = Math.atan2(tx, tz);
    for (let d = 2.8; d < len - 2.6; d += 5.3) {
      const px = ax + tx * d, pz = az + tz * d; if (!inside(px, pz)) continue;
      if (r() < 0.27 && router.fitAt(px - nx * 1.5, pz - nz * 1.5) && router.fitAt(px - nx * 4.0, pz - nz * 4.0) && router.fitAt(px - nx * 1.5 + tx * 2, pz - nz * 1.5 + tz * 2) && router.fitAt(px - nx * 1.5 - tx * 2, pz - nz * 1.5 - tz * 2)) {
        quay.push({ x: px - nx * 1.55, z: pz - nz * 1.55, rot: rot + (r() < 0.5 ? Math.PI : 0) }); r(); r();      // (two numbers drawn for nothing: the boats stay where they were)
      }
      if (r() < 0.2 && !router.walkable(px + nx * 1.5, pz + nz * 1.5) && !router.walkable(px + nx * 3.2, pz + nz * 3.2)) {
        const x = px + nx * 1.35, z = pz + nz * 1.35; if (boatsHome.every(h => Math.hypot(h[0] - x, h[1] - z) > 11)) boats.push({ x, y: waterY + 0.08, z, rot: rot + (r() < 0.5 ? Math.PI : 0), color: HC[(r() * HC.length) | 0], s: 0.9 + r() * 0.25 });
      }
    }
  }
  const bo = boatGeo(); trash.push(bo);
  cells.push(...scatter(group, bo, std({ roughness: 0.7 }), boats, 260 * K, { cast: false }));

  let lastNight = -1;
  return {
    cells, seats, quay, counts: { trees: trees.length, lamps: lamps.length, benches: benches.length, bikes: bikes.length, boats: boats.length },
    update(player, night) {
      const dark = night > 0.02;
      for (const c of cells) {
        const d = Math.hypot(c.x - player.x, c.z - player.z) - c.r, on = (dark || !c.pool) && d < c.far;
        if (c.low) { c.mesh.visible = on && d < c.from; c.low.visible = on && d >= c.from; } else c.mesh.visible = on;
      }
      if (night !== lastNight) { lastNight = night; poolMat.opacity = night * 0.6; }
    },
    dispose() { for (const t of trash) t.dispose(); },
  };
}
