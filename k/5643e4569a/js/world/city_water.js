// The water of a city district: canals, rivers, the harbour. The flat meshes are made by city.js; this module gives them
// their material and keeps it moving. Contract (city.js depends on it):
//   makeWater(o) -> { material, update(dt, t, atmo), dispose() }
//   o: { color   hex number, the water tint of the city's style (STYLE[...].water in city.js)
//        U       shared uniforms { uT: seconds, uNight: 0..1, uWet: 0..1 }, kept current by city.js
//        quality 'low' | 'medium' | 'high'
//        waterY  height of the water surface in metres (below street level 0)
//        size    [width, depth] of the district in metres; margin: metres of map kept around it
//        dist    (x, z) -> metres from the nearest bank for a point on the water, 0 on land (cheap, may be called while building)
//        env     () -> the scene's environment map (the sky, PMREM) or null }
//   atmo: the engine's Atmosphere (js/gfx/sky.js: sunDir, sunElevation, night, wetness, ...) or null in a test page
//
// How it works (one material for every kind of water; what differs comes from a map of the district):
//   waves    one tiling texture holds a wave field as a complex number per texel (slope x and z, real and imaginary part).
//            Turning its phase moves every wave along its own direction, so the pattern travels and changes instead of
//            sliding like a picture. It is read at four sizes (three on 'low'), from swell to ripples.
//   far away the texture's mip maps flatten the waves. The slope they lose is not thrown away: it widens the sun's
//            reflection and roughens the sky's, so distant water becomes a broad glitter path instead of a mirror or noise.
//   sun      near the camera each patch of water gets its own facet from a hash and flashes when it mirrors the sun.
//   map      a texture over the whole district, baked once from `o.dist`: distance to the bank, half-width of the water
//            at that place, direction of the bank. Width gives shelter (canal: calm, harbour: wind) and tells a river
//            from a harbour (a river gets a current), distance gives the body colour.
//   light    sun, sky light, shadows and fog are three's own (lights: true, fog: true); the sky comes from `o.env()`.
//   banks    what stands along the water is mirrored in it without drawing the scene twice ('medium'; on 'high' while the
//            mirror pass rests). Every place on the water knows two straight walls: that of its nearest bank and that of
//            the bank across the water (a second map, read texel by texel). The mirrored ray is cut with both, a long one
//            along a canal asks again on its way. Where it lands, a third map says what stands there: the colour, height
//            and distance of the real house behind that stretch of quay (`o.houses`, `o.tints`), whether its windows are
//            lit at night, and the tree in front of it (`o.trees`). Both sides of the middle of a canal know the same two
//            walls, so nothing jumps there. What this leaves out: cars and people. 'low' has neither of the two maps:
//            along narrow water it mirrors one plain row of houses of the usual height, distance and colour.
//   bridges  the map also tells how far the nearest bridge is (`o.bridges`). Asked here and once more on the way of the ray,
//            that says where the ray meets it: the deck, its railing and the opening below then stand in the water of canals
//            and rivers. The wide water of a harbour only gets darker under a bridge. Not on 'low'.
//   tower    a landmark of 80 m or more (`o.models`; the Eiffel Tower) is mirrored on every quality: an outline and the
//            light it gives at night, both taken from its geometry when the district is built. No texture read.
//   haze     whatever is mirrored from far off carries the haze in front of it, in the colour of that direction (sky.js).
//   boats    floats(root): on 'medium' (and on 'high' while the mirror pass rests) every ship, boat and houseboat gets a flat
//            patch on the water that shows its mirror image from two small pictures of its side and its front, painted once.
//            One draw call per kind of boat; nothing on 'low'.
//   mirror   on 'high' only, and it can be switched off: the scene above the water is drawn once more from below the
//            surface (half size, no sky, no shadow pass) and the waves bend that picture. Houses, boats, bridges and
//            people then stand in the water as they should. The pass costs a second drawing of the scene, so it only
//            runs while water can be in the picture: a coarse copy of the map is searched along a fan of rays from the
//            camera, and water that lies hidden behind its own quay edge (the usual case from a street) does not count.
//            It fades in and out over a quarter of a second.
//   lamps    lamps(list): the streak under every lamp near the water, one instanced strip each, one draw call for all, only
//            at night. The strip is laid over the stretch of water whose waves can mirror the lamp into the eye.
//   shore    shore(edges): the dark wet line along the foot of the quay walls, one draw call.
// Texture reads per pixel, the environment map and three's own shadow lookup not counted: 'low' 4 (3 waves, map);
// 'medium' at most 8 (canal: 3 waves, map, walls, once more the walls or the map for a bridge, twice the houses; river: the
// same without a second look at the walls; wide water: 4 waves, map, walls, twice the houses); 'high' 6 (4 waves, map,
// mirror pass; the banks' reads come on top only while the pass fades).
// On top of the water below them: a lamp's streak 4, a boat's patch 6 (3 waves, map, 2 pictures).
// Textures: one wave texture and one map, 512 x 512 RGBA8 each with mip maps (256 x 256 on 'low'); on 'medium' and 'high'
// the walls, 512 x 512 with four 16-bit numbers a texel, and the houses, 512 x 512 with one 32-bit number, both without mip
// maps; the boats' pictures, 128 x 64 RGBA8 twice per kind with mip maps; on 'high' the mirror pass's target (half the
// screen, half float, depth).
// update() allocates nothing; the mirror pass reuses one camera and one target.
// Extra fields returned: lamps, shore, floats, info (numbers for a report), setOptions({ planar: true | false }).
// Optional extras in `o` (used when present, never required): quay (hex colour of the quay walls), houses, tints, trees (the
// district's building rows, a colour per row, tree places: see frontMap), bridges (triangles { v, i } in decimetres),
// models (the objects of the district's landmarks: see towerOf), wind ([x, z]), planar (false: no mirror pass on 'high'),
// boats (false: floats() makes nothing).
import * as THREE from '../three.js';
import { rng } from '../core/util.js';

const TAU = Math.PI * 2;

// ------------------------------------------------------------------ tuning
// Wave layers: tile size in metres and the bearing its waves travel to, in degrees from +x (east) towards +z (south).
// The texture holds 5 .. N/4.6 waves per tile, so a layer covers wavelengths from about S/110 to S/5 (N = 512).
const LAYERS = {
  512: [{ S: 173, rot: 12 }, { S: 47, rot: -31 }, { S: 12.7, rot: 57 }, { S: 3.3, rot: -74 }],
  256: [{ S: 96, rot: 12 }, { S: 23, rot: -31 }, { S: 5.6, rot: 57 }, { S: 1.9, rot: -74 }],
};
// Slope (rms, both axes together) of each layer in open water with a fresh breeze; canals get a fraction of it.
const SLOPE = [0.052, 0.068, 0.106, 0.135];
const CALM = [0.18, 0.23, 0.27];     // share of layers 2 to 4 that is left in a narrow canal
const RIVER = [0, 0.66, 1.1, 1.12];   // on a river: no swell, small quick waves
const SHARP = 0.5;                 // the waves are read this many mip levels finer than a pixel asks for
const SPEED = 0.8;                 // time scale of the wave phases (1 = deep-water dispersion)
const DRIFT = [0.10, 0.16, 0.22, 0.27];   // how fast each layer's pattern is carried along by the wind, m/s
const K_DEEP = 1.5, K_BANK = 1.7;  // body colour: multiples of the city's tint in mid-water and at the bank
const FACET = 0.00045;             // slope variance of a single glinting facet (about 1.2 degrees)
const SPARK = 0.5;                 // share of the sun's reflection that stays single sparkles however far the water is
const MICRO = 0.0022;              // slope variance of the ripples finer than the texture (a breeze on open water)
const GRAIN = 0.022;               // the smallest sparkle, metres
const LAMP_POWER = 3.5;            // strength of a lamp's streak, for a light one metre in size (a string of small bulbs has far less)
const KNEE = 2.4;                   // the sun's reflection levels off towards this much light
const MIRROR_SCALE = 0.5, MIRROR_LIFT = 0.07;   // mirror pass: share of the screen size, and how far above the water it starts (m)
const MIRROR_RANGE = 450, MIRROR_FADE = 0.25;   // mirror pass: how far water is looked for (m), and how long it takes to fade in or out (s)
const WALL_FAR = 56, RIVER_FAR = 170;   // without the mirror pass: a bank is mirrored by water up to this far from it (m), fading from 0.7 of it; the same on a river
const BRIDGE_FAR = 250;            // the map knows how far the nearest bridge is up to this many metres
const TOWER_MIN = 80;              // a landmark this high (m) is mirrored by all water that has it in sight
const QUALITY = {
  low: { n: 256, map: 256, layers: 3, aniso: 2, bank: 0, glint: 1, rings: 0, planar: 0 },
  medium: { n: 512, map: 512, layers: 4, aniso: 4, bank: 1, glint: 2, rings: 1, planar: 0 },
  high: { n: 512, map: 512, layers: 4, aniso: 8, bank: 1, glint: 2, rings: 1, planar: 1 },
};

// ------------------------------------------------------------------ wave texture
// A random sea from its spectrum: equal slope energy in every octave between K0 and K1 waves per tile, travelling
// mostly towards +x. One inverse FFT gives the complex height field; the slopes are its central differences (the
// spectrum is corrected for what differencing does). Made once per size and kept (about 0.15 s for 512 on a desktop).
const WAVES = new Map();
function fftLine(re, im, n, off, step, cs, sn, rev) {
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { const a = off + i * step, b = off + j * step; let t = re[a]; re[a] = re[b]; re[b] = t; t = im[a]; im[a] = im[b]; im[b] = t; } }
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1, ts = n / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < half; k++) {
      const wr = cs[k * ts], wi = sn[k * ts], a = off + (i + k) * step, b = a + half * step, xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
      re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
    }
  }
}
function waveData(N) {
  if (WAVES.has(N)) return WAVES.get(N);
  const K0 = N >= 512 ? 5 : 4, K1 = N * 0.215, KM = Math.min(N / 2 - 1, Math.ceil(K1 * 1.45)), r = rng(20261227);
  const re = new Float32Array(N * N), im = new Float32Array(N * N);
  for (let j = -KM; j <= KM; j++) for (let i = -KM; i <= KM; i++) {
    const k = Math.hypot(i, j), u1 = r(), u2 = r(); if (k < 1 || k > KM) continue;
    const lo = k / K0, hi = k / K1, lo4 = lo * lo * lo * lo, hi2 = hi * hi, band = lo4 / (1 + lo4) / (1 + hi2 * hi2 * hi2 * hi2);
    const c = Math.cos(Math.atan2(j, i) / 2), dir = c * c * c * c;                       // cos^4 of half the angle off +x
    const sx = Math.sin(TAU * i / N), sz = Math.sin(TAU * j / N);
    const a = Math.sqrt(band * dir * -2 * Math.log(1 - u1 * 0.999999)) / k / Math.hypot(sx, sz), ph = TAU * u2, q = ((j + N) % N) * N + (i + N) % N;
    re[q] = a * Math.cos(ph); im[q] = a * Math.sin(ph);
  }
  const cs = new Float32Array(N / 2), sn = new Float32Array(N / 2), rev = new Uint16Array(N), bits = Math.round(Math.log2(N));
  for (let k = 0; k < N / 2; k++) { cs[k] = Math.cos(TAU * k / N); sn[k] = Math.sin(TAU * k / N); }
  for (let i = 0; i < N; i++) { let v = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) v |= 1 << (bits - 1 - b); rev[i] = v; }
  for (let j = 0; j < N; j++) if (j <= KM || j >= N - KM) fftLine(re, im, N, j * N, 1, cs, sn, rev);     // the other rows are empty
  for (let i = 0; i < N; i++) fftLine(re, im, N, i, N, cs, sn, rev);
  // four channels: slope x and z of the real part, then of the imaginary part
  let f = new Float32Array(N * N * 4), sum = 0;
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const q = j * N + i, e = j * N + (i + 1) % N, w = j * N + (i + N - 1) % N, s = ((j + 1) % N) * N + i, n = ((j + N - 1) % N) * N + i, o = q * 4;
    f[o] = re[e] - re[w]; f[o + 1] = re[s] - re[n]; f[o + 2] = im[e] - im[w]; f[o + 3] = im[s] - im[n];
    sum += f[o] * f[o] + f[o + 1] * f[o + 1];
  }
  const norm = 1 / Math.sqrt(sum / (N * N)); for (let k = 0; k < f.length; k++) f[k] *= norm;          // slope variance 1 (x and z together)
  // mip chain by hand: the shader has to know how much slope each level has lost
  const mips = [], left = [];
  for (let n = N; ; n >>= 1) {
    const b = new Uint8Array(n * n * 4); let v = 0;
    for (let k = 0; k < b.length; k++) { const x = f[k]; b[k] = Math.max(0, Math.min(255, Math.round(127.5 + x * 31.875))); if ((k & 3) < 2) v += x * x; }   // +-4 sigma
    mips.push({ data: b, width: n, height: n }); left.push(v / (n * n));
    if (n === 1) break;
    const h = n >> 1, g = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 4; c++) { const k = (2 * y * n + 2 * x) * 4 + c; g[(y * h + x) * 4 + c] = 0.25 * (f[k] + f[k + 4] + f[k + n * 4] + f[k + n * 4 + 4]); }
    f = g;
  }
  // straight line through the loss curve: the level where 85 % is left and the level where 15 % is left
  const at = v => { for (let l = 1; l < left.length; l++) if (left[l] <= v) return l - 1 + (left[l - 1] - v) / (left[l - 1] - left[l]); return left.length - 1; };
  const l85 = at(0.85), l15 = at(0.15), slope = 0.7 / (l15 - l85);
  const out = { mips, fit: [l85 - 0.15 / slope, slope], left };
  WAVES.set(N, out);
  return out;
}
function waveTexture(N, aniso) {
  const w = waveData(N), t = new THREE.DataTexture(w.mips[0].data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.mipmaps = w.mips; t.generateMipmaps = false; t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.anisotropy = aniso;
  t.colorSpace = THREE.NoColorSpace; t.needsUpdate = true;
  return { tex: t, fit: w.fit };
}

// ------------------------------------------------------------------ map of the district's water
// r: distance to the bank (0..100 m, square-root coded, a little below zero on land so the bank lies where it should)
// g: half-width of the water there (the distance at the ridge between the two banks, 0..100 m, square-root coded)
// b, a: unit vector pointing away from the nearest bank (0.5 = none); on 'medium', which finds the banks with the second
//    map, b tells instead how much a bridge covers the place and a how far the nearest one is (0..250 m, square-root coded)
// Also finds out whether the district's water is a river: one long body of even width. A river gets a current.
// With `coarse` it also returns a small grid (a quarter of the size) that only says where water is: `mask`, with the
// numbers to look a place up in it (the mirror pass asks it whether water can be in sight).
// With `walls` it also returns a second texture of the same size, read texel by texel (16-bit whole numbers, no filtering),
// with the two banks a place looks at, each as a straight wall: r, g: the way the wall of the nearest bank and of the bank
// across the water face (0..65535 for a full turn), b, a: how far the middle of the texel is from each
// ((metres + 8) * 256; 0: no such wall). The shader moves the walls from the middle of the texel to its own pixel.
function bankMap(o, N, coarse = false, walls = false) {
  const mg = o.margin || 0, size = o.size || [1000, 1000], dist = o.dist || (() => 99);       // no `dist`: open water everywhere
  const HX = size[0] / 2 + mg, HZ = size[1] / 2 + mg, cx = 2 * HX / N, cz = 2 * HZ / N, n2 = N * N;
  // (each step below is a small function of its own: a browser compiles those well, one long function with all the loops badly)
  const d = readDist(dist, N, HX, HZ);
  if (N > 16 && !d.some(v => v > 0)) return bankMap({ ...o, houses: null, trees: null }, 16, coarse, walls);       // a district without water: nothing to keep
  closeSeams(d, N); closeSeams(d, N);
  const { sd, gx, gz, wet } = shoreSlope(d, N, cx, cz), { W, hist, used, across } = halfWidth(d, gx, gz, N, wet);
  // a river: most of the water has a half-width between 18 and 85 m and close to the median
  let med = 0, acc = 0; for (let b = 0; b < 10; b++) { acc += hist[b]; if (acc >= used / 2) { med = b; break; } }
  const near = used ? ((hist[med - 1] || 0) + hist[med] + (hist[med + 1] || 0) + (med >= 4 ? (hist[med - 2] || 0) : 0)) / used : 0;
  let river = null;
  if (used > n2 * 0.004 && med >= 2 && med <= 7 && near > 0.7) {
    let fx = -Math.sin(across), fz = Math.cos(across);
    if (fx > 0.25 || (Math.abs(fx) <= 0.25 && fz < 0)) { fx = -fx; fz = -fz; }       // the rivers of these cities run west (the Seine, the Spree)
    river = [fx, fz];
  }
  // the half-width jumps where two stretches of water meet (a side canal, a basin): spread it over about 10 m of water
  const tmp = new Float32Array(n2), R = N >= 512 ? 4 : 2;
  for (let pass = 0; pass < 2; pass++) { spread(W, tmp, d, N, R, 1, N); spread(tmp, W, d, N, R, N, 1); }           // rows, then columns, twice
  const { ux, uz } = bankWay(gx, gz, N); if (!walls) { sameAxis(ux, uz, N); sameAxis(ux, uz, N); }
  const data = packMap(sd, W, ux, uz, n2);
  if (walls && !coarse) {
    const c = o.bridges && o.bridges.i && o.bridges.i.length ? bridgeCover(o.bridges, N, HX, HZ) : null, far = c && bridgeWay(c.on, N, cx, cz);
    for (let k = 0; k < n2; k++) { data[k * 4 + 2] = c ? Math.round(255 * c.soft[k]) : 0; data[k * 4 + 3] = far ? Math.round(255 * Math.sqrt(Math.min(1, far[k] / BRIDGE_FAR))) : 255; }
  }
  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace; tex.needsUpdate = true;
  const out = { tex, N, river, far: walls && river ? RIVER_FAR : WALL_FAR, wet: wet / n2, median: med * 10 + 5, scale: [1 / (2 * HX), 1 / (2 * HZ)] };
  out.half = (x, z) => { const i = Math.floor((x + HX) / cx), j = Math.floor((z + HZ) / cz); return i < 0 || j < 0 || i >= N || j >= N ? 0 : Math.pow(data[(j * N + i) * 4 + 1] / 255, 2) * 100; };       // half-width of the water at a place
  if (walls) {
    // The raster of the shore makes the directions restless, and a mirror image seen at a flat angle shows every degree:
    // even them out along each bank (never across the middle of the water, where they turn round).
    let ax = ux, az = uz, bx = new Float32Array(n2), bz = new Float32Array(n2);
    for (let pass = 0; pass < 3; pass++) {
      evenWay(ax, az, bx, bz, N);
      const tx = ax, tz = az; ax = bx; az = bz; bx = pass ? tx : new Float32Array(n2); bz = pass ? tz : new Float32Array(n2);       // (ux and uz themselves stay as they are)
    }
    // Neighbouring texels describe the same wall a little differently each, which would show as steps in its mirror image:
    // let every wall settle on the mean of what the texels around it say about it (whichever of their two walls it is).
    // Four rounds, the middle two with every other texel, reach about six texels along the bank.
    let w = twoWalls(d, sd, ax, az, N, cx, cz, out.far), v = { h: w.h, x: w.x.slice(), z: w.z.slice(), q: w.q.slice() };      // (the outermost texels are left as they are)
    for (let pass = 0; pass < 4; pass++) { settle(w, v, d, N, pass === 1 || pass === 2 ? 2 : 1, cx, cz, river ? 2 * NEAR : NEAR); const u = w; w = v; v = u; }
    const wt = new THREE.DataTexture(packWalls(w, n2), N, N, THREE.RGBAIntegerFormat, THREE.UnsignedShortType);
    wt.internalFormat = 'RGBA16UI'; wt.wrapS = wt.wrapT = THREE.ClampToEdgeWrapping; wt.magFilter = wt.minFilter = THREE.NearestFilter; wt.generateMipmaps = false;
    wt.colorSpace = THREE.NoColorSpace; wt.needsUpdate = true; out.walls = wt;
    out.fronts = frontMap(o, N, HX, HZ, d, sd, ax, az, 1, !!river);
  } else out.fronts = frontMap(o, N, HX, HZ, d, sd, ux, uz, 5);
  if (coarse) {              // a cell is water when any texel in it is: the search may find too much, never too little
    const MS = N >> 2, mask = new Uint8Array(MS * MS);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) if (d[j * N + i] > 0) mask[(j >> 2) * MS + (i >> 2)] = 1;
    out.mask = mask; out.ms = MS; out.mx = MS / (2 * HX); out.mz = MS / (2 * HZ); out.hx = HX; out.hz = HZ; out.step = 0.5 * Math.min(2 * HX, 2 * HZ) / MS;
  }
  return out;
}

// ---- the steps of bankMap. d: distance to the bank per texel (0 on land), N: texels per side, cx, cz: size of a texel in metres
function readDist(dist, N, HX, HZ) {
  const d = new Float32Array(N * N), cx = 2 * HX / N, cz = 2 * HZ / N;
  for (let j = 0; j < N; j++) { const z = -HZ + (j + 0.5) * cz; for (let i = 0; i < N; i++) { const v = dist(-HX + (i + 0.5) * cx, z); d[j * N + i] = v > 0 ? v : 0; } }
  return d;
}
// Seams between water polygons (under bridges) show up as thin lines of "bank" across a canal: close them.
function closeSeams(d, N) {
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, v = d[k], a = Math.min(d[k - 1], d[k + 1]), b = Math.min(d[k - N], d[k + N]), c = Math.min(d[k - N - 1], d[k + N + 1]), e = Math.min(d[k - N + 1], d[k + N - 1]), m = Math.max(a, b, c, e);
    if (m > v + 0.5) d[k] = m;
  }
}
// sd: like d, but land next to water goes below zero, so that the bilinear value crosses zero at the bank; gx, gz: its gradient.
function shoreSlope(d, N, cx, cz) {
  const sd = new Float32Array(d), gx = new Float32Array(N * N), gz = new Float32Array(N * N); let wet = 0;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i; if (d[k] > 0) { wet++; continue; }
    let v = -1e9;
    if (d[k - 1] > 0) v = Math.max(v, d[k - 1] - cx); if (d[k + 1] > 0) v = Math.max(v, d[k + 1] - cx);
    if (d[k - N] > 0) v = Math.max(v, d[k - N] - cz); if (d[k + N] > 0) v = Math.max(v, d[k + N] - cz);
    if (v > -1e8) sd[k] = Math.max(-4, Math.min(0, v));
  }
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i; if (sd[k] === 0 && sd[k - 1] === 0 && sd[k + 1] === 0 && sd[k - N] === 0 && sd[k + N] === 0) continue;
    gx[k] = (sd[k + 1] - sd[k - 1]) / (2 * cx); gz[k] = (sd[k + N] - sd[k - N]) / (2 * cz);
  }
  return { sd, gx, gz, wet };
}
// W: half-width of the water. Every texel takes the value of its uphill neighbour, highest first, so the ridge value runs down
// both slopes. hist: how much water there is of each width (10 m steps), across: the direction across most of the water.
function halfWidth(d, gx, gz, N, wet) {
  const W = new Float32Array(N * N), B = 4, count = new Uint32Array(100 * B + 2), order = new Uint32Array(wet), bin = v => Math.min(100 * B, Math.floor(v * B));
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const v = d[j * N + i]; if (v > 0) count[bin(v) + 1]++; }
  for (let b = 1; b < count.length; b++) count[b] += count[b - 1];
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const k = j * N + i; if (d[k] > 0) order[count[bin(d[k])]++] = k; }
  const hist = new Float32Array(10); let c2 = 0, s2 = 0, used = 0;
  for (let q = wet - 1; q >= 0; q--) {
    const k = order[q], ax = gx[k], az = gz[k], l = Math.hypot(ax, az); let v = d[k];
    if (l > 0.45) { const up = k + Math.round(ax / l) + Math.round(az / l) * N; if (d[up] > v) v = Math.max(W[up], d[up]); }
    W[k] = v; hist[Math.min(9, (v / 10) | 0)]++; used++;
    if (l > 0.6) { const c = ax / l, s = az / l; c2 += c * c - s * s; s2 += 2 * c * s; }
  }
  return { W, hist, used, across: 0.5 * Math.atan2(s2, c2) };
}
// Running mean over 2 R + 1 texels of water along lines that go `step` from texel to texel and lie `next` apart.
function spread(src, dst, d, N, R, step, next) {
  const sw = new Float32Array(N + 1), sc = new Float32Array(N + 1);
  for (let line = 0; line < N; line++) {
    const base = line * next;
    for (let q = 0; q < N; q++) { const k = base + q * step, m = d[k] > 0 ? 1 : 0; sw[q + 1] = sw[q] + m * src[k]; sc[q + 1] = sc[q] + m; }
    for (let q = 0; q < N; q++) { const k = base + q * step, a = Math.max(0, q - R), b = Math.min(N, q + R + 1), c = sc[b] - sc[a]; dst[k] = d[k] > 0 && c > 0 ? (sw[b] - sw[a]) / c : src[k]; }
  }
}
// The direction of the bank, as a unit vector wherever the water knows it. Along the middle of a canal the gradient is weak
// (the two banks pull opposite ways), and so it is on the first land beside the water: such a texel takes the direction of
// its surest neighbour. Left weak, the shader would lose the bank along a line down every canal.
function bankWay(gx, gz, N) {
  const n2 = N * N, ux = new Float32Array(n2), uz = new Float32Array(n2), g2 = new Float32Array(n2);
  for (let k = 0; k < n2; k++) g2[k] = gx[k] * gx[k] + gz[k] * gz[k];
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i; let l2 = g2[k], q = k;
    if (l2 < 0.49) for (let b = -N; b <= N; b += N) for (let a = -1; a <= 1; a++) { const m = k + b + a; if (g2[m] > l2) { l2 = g2[m]; q = m; } }
    if (l2 > 1e-8) { const l = Math.sqrt(l2), f = (l < 0.7 ? Math.min(1, l * 1.25) : 1) / l; ux[k] = gx[q] * f; uz[k] = gz[q] * f; }
  }
  return { ux, uz };
}
// 'low' has only this map to find the banks with, and reads it filtered. Between two texels on either side of the middle the
// vector runs through zero; it keeps its line only if the two point exactly opposite ways: give every texel the axis (the
// way there and back counted as one) that its neighbourhood agrees on.
function sameAxis(ux, uz, N) {
  const vx = ux.slice(), vz = uz.slice();
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, x = vx[k], z = vz[k]; if (x * x + z * z < 0.25) continue;
    let c = 0, s = 0; for (let b = -N; b <= N; b += N) for (let a = -1; a <= 1; a++) { const p = vx[k + b + a], q = vz[k + b + a]; c += p * p - q * q; s += 2 * p * q; }
    const th = 0.5 * Math.atan2(s, c), p = Math.cos(th), q = Math.sin(th), f = p * x + q * z; if (Math.abs(f) < 0.5) continue;
    ux[k] = f < 0 ? -p : p; uz[k] = f < 0 ? -q : q;
  }
}
function packMap(sd, W, ux, uz, n2) {
  const data = new Uint8Array(n2 * 4);
  for (let k = 0; k < n2; k++) {
    data[k * 4] = Math.round(255 * Math.sqrt(Math.min(1, (sd[k] + 4) / 104))); data[k * 4 + 1] = Math.round(255 * Math.sqrt(Math.min(1, W[k] / 100)));
    data[k * 4 + 2] = Math.round(127.5 + 127.5 * ux[k]); data[k * 4 + 3] = Math.round(127.5 + 127.5 * uz[k]);
  }
  return data;
}
// How much of the sky over a place on the water a bridge takes away: its outline on the map, blurred by a few metres.
// tri: triangles { v: x, z in decimetres, i }. Returns { on: how much of the texel lies under a bridge, soft: the same, blurred }.
function bridgeCover(tri, N, HX, HZ) {
  let a = new Float32Array(N * N), b = new Float32Array(N * N); const v = tri.v, ix = tri.i, F = 4, sx = N * F / (2 * HX), sz = N * F / (2 * HZ), one = 1 / (F * F);
  for (let k = 0; k < ix.length; k += 3) {        // ( F x F points in every texel )
    const at = q => [(v[ix[k + q] * 2] * 0.1 + HX) * sx - 0.5, (v[ix[k + q] * 2 + 1] * 0.1 + HZ) * sz - 0.5], [ax, az] = at(0), [bx, bz] = at(1), [cx, cz] = at(2);
    const den = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz); if (Math.abs(den) < 1e-9) continue;
    const i0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx))), i1 = Math.min(N * F - 1, Math.floor(Math.max(ax, bx, cx))), j1 = Math.min(N * F - 1, Math.floor(Math.max(az, bz, cz)));
    for (let j = Math.max(0, Math.ceil(Math.min(az, bz, cz))); j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const p = ((bz - cz) * (i - cx) + (cx - bx) * (j - cz)) / den, q = ((cz - az) * (i - cx) + (ax - cx) * (j - cz)) / den; if (p >= 0 && q >= 0 && p + q <= 1) a[(j >> 2) * N + (i >> 2)] += one;
    }
  }
  for (let k = 0; k < a.length; k++) if (a[k] > 1) a[k] = 1;
  const on = a.slice();
  for (let pass = 0; pass < 4; pass++) {           // each pass averages three texels, along x and along z in turn
    const s = pass & 1 ? N : 1; for (let k = N; k < N * N - N; k++) b[k] = (a[k - s] + a[k] + a[k + s]) / 3;
    const t = a; a = b; b = t;
  }
  return { on, soft: a };
}
// How many metres it is from every texel to the edge of the nearest bridge ( 0 under it ): a texel that a bridge covers in part says
// how far off its edge runs, the others count on from there, so that the outline is finer than the map.
function bridgeWay(on, N, cx, cz) {
  const D = new Float32Array(N * N), e = Math.hypot(cx, cz), h = 0.5 * (cx + cz); for (let k = 0; k < D.length; k++) D[k] = on[k] > 0 ? (0.5 - on[k]) * h : 1e4;
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) { const k = j * N + i, v = Math.min(D[k - 1] + cx, D[k - N] + cz, D[k - N - 1] + e, D[k - N + 1] + e); if (v < D[k]) D[k] = v; }
  for (let j = N - 2; j > 0; j--) for (let i = N - 2; i > 0; i--) { const k = j * N + i, v = Math.min(D[k + 1] + cx, D[k + N] + cz, D[k + N + 1] + e, D[k + N - 1] + e); if (v < D[k]) D[k] = v; }
  for (let k = 0; k < D.length; k++) D[k] = Math.max(0, D[k]);
  return D;
}
function evenWay(ax, az, bx, bz, N) {
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, x = ax[k], z = az[k]; if (x * x + z * z < 0.25) { bx[k] = bz[k] = 0; continue; }
    let sx = 0, sz = 0;
    for (let q = -N; q <= N; q += N) for (let r = -1; r <= 1; r++) { const m = k + q + r; if (ax[m] * x + az[m] * z > 0.6) { sx += ax[m]; sz += az[m]; } }
    const l = Math.sqrt(sx * sx + sz * sz) || 1; bx[k] = sx / l; bz[k] = sz / l;
  }
}
// (city.js measures the distances with a chamfer transform, steps of 1 and 1.414, which counts a slanted way up to 8 % too
// long: back to metres, so that a wall stays where it is when it is looked at from the next texel)
const metres = (v, x, z) => { const a = Math.abs(x), b = Math.abs(z); return v / (Math.max(a, b) + 0.4142 * Math.min(a, b)); };
// From every texel walk away from its bank until the nearest bank is another one (it faces another way): across the middle of a
// canal that is the bank opposite, in the corner of a basin the wall round the corner. That texel names the second wall, a wall
// through its own nearest shore. A wall `far` metres away or more is not shown by the shader (it fades out before), so the
// walk can end where no nearer one is left to find; open water takes no part.
// Four numbers a texel and wall: has it one (h), which way it faces (x, z), how far it is from the texel's middle (q).
function twoWalls(d, sd, ax, az, N, cx, cz, far) {
  const n2 = N * N, cell = Math.min(cx, cz), st = 0.5 * cell, h = new Uint8Array(n2 * 2), wx = new Float32Array(n2 * 2), wz = new Float32Array(n2 * 2), wq = new Float32Array(n2 * 2);
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, nx = ax[k], nz = az[k]; if (nx * nx + nz * nz < 0.25) continue;
    const o2 = k * 2, px = (i + 0.5) * cx, pz = (j + 0.5) * cz, reach = far + 2 * cell - d[k]; let wet = d[k] > 0;
    h[o2] = 1; wx[o2] = nx; wz[o2] = nz; wq[o2] = metres(sd[k], nx, nz);
    for (let t = st; t < reach; t += st) {
      const a = Math.floor((px + nx * t) / cx), b = Math.floor((pz + nz * t) / cz); if (a < 1 || b < 1 || a >= N - 1 || b >= N - 1) break;
      const m = b * N + a, mx = ax[m], mz = az[m];
      if (mx * mx + mz * mz > 0.25 && mx * nx + mz * nz <= 0.5) {
        h[o2 + 1] = 1; wx[o2 + 1] = mx; wz[o2 + 1] = mz; wq[o2 + 1] = (px - (a + 0.5) * cx) * mx + (pz - (b + 0.5) * cz) * mz + metres(sd[m], mx, mz);
        break;
      }
      if (d[m] > 0) wet = true; else if (wet) break;       // ashore again without having met another bank
    }
  }
  return { h, x: wx, z: wz, q: wq };
}
// One round of settling, from w into v, with neighbours s texels away. Only water within NEAR metres of its bank takes part:
// farther out the rippled water blurs a mirror image more than its texels differ.
const NEAR = 30;
function settle(w, v, d, N, s, cx, cz, near) {
  const wh = w.h, wx = w.x, wz = w.z, wq = w.q, vx = v.x, vz = v.z, vq = v.q, sx0 = s * cx, sz0 = s * cz;
  for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) {
    const k = j * N + i; if (!wh[k * 2]) continue;
    const open = d[k] >= near;
    for (let e = 0; e < 2; e++) {
      const o2 = k * 2 + e; if (!wh[o2]) continue;
      const x = wx[o2], z = wz[o2], q = wq[o2];
      if (open) { vx[o2] = x; vz[o2] = z; vq[o2] = q; continue; }
      let sx = 0, sz = 0, sq = 0, c = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const m = ((j + b * s) * N + i + a * s) * 2;
        for (let f = m; f < m + 2; f++) {
          if (!wh[f]) continue;
          const mx = wx[f], mz = wz[f]; if (mx * x + mz * z < 0.94) continue;
          const qm = wq[f] - a * sx0 * mx - b * sz0 * mz; if (qm - q > 1.5 || q - qm > 1.5) continue;       // that wall, seen from this texel
          sx += mx; sz += mz; sq += qm; c++;
        }
      }
      const l = Math.sqrt(sx * sx + sz * sz) || 1; vx[o2] = sx / l; vz[o2] = sz / l; vq[o2] = sq / c;
    }
  }
}
function packWalls(w, n2) {
  const wd = new Uint16Array(n2 * 4), h = w.h, wx = w.x, wz = w.z, wq = w.q;
  for (let k = 0; k < n2; k++) for (let e = 0; e < 2; e++) {
    const f = k * 2 + e; if (!h[f]) continue;
    const a = Math.atan2(wz[f], wx[f]) / TAU; wd[k * 4 + e] = Math.round((a - Math.floor(a)) * 65535); wd[k * 4 + 2 + e] = Math.max(1, Math.min(65535, Math.round((wq[f] + 8) * 256)));
  }
  return wd;
}

// ------------------------------------------------------------------ what stands behind the banks
// One 32-bit number per texel of the map, set in a band along every bank: what somebody sees who stands at that spot on
// the quay edge with the water at his back. From the lowest bit: the colour of the house (5, 5 and 4 bits, square-root
// coded), height of its roof line (7 bits, half metres above the street, 0 = no house), distance from the edge to its
// front (5 bits, squared / 16 metres), the nearest tree of the quay (5 bits: how far along the bank it stands from the
// middle of the texel, -4 .. 4 m, 0 = none), has the house lit windows (1 bit). The whole number is 0 where nothing is known.
//   o.houses  the district's building rows (decimetres: height, kind, roof kind, roof height, lowest height, seed, roof
//             direction, front edge, material, then x, z, c per corner), o.tints: a colour (hex) per row, o.trees: x, z, x, z ...
// Returns { tex, back, high, row, n }: back, high = the usual distance from the edge to the fronts and their usual height
// in this district, row = the usual distance to the trees, mean = the mean colour of the houses, share = how much of the
// shore has one. With `every` > 1 only every so many spots are looked at, for these numbers alone: no texture.
const FRONT_FAR = 44, FRONT_BAND = 2, RIVER_UNIT = 8;       // ( a river sees houses up to twice as far back; the unit of that distance is then 1 / 8 metre )
function frontMap(o, N, HX, HZ, d, sd, ax, az, every = 1, river = false) {
  const slack = river ? 2 * FRONT_BAND : FRONT_BAND, deep = river ? 2 * FRONT_FAR : FRONT_FAR, unit = river ? RIVER_UNIT : 16, aisle = river ? 4 : 1.7, street = river ? 62 : 10;
  const Q = 0.1, n2 = N * N, cx = 2 * HX / N, cz = 2 * HZ / N, out = new Uint32Array(n2), tr = every > 1 ? null : new Int32Array(n2), from = every > 1 ? null : new Int32Array(n2);
  const R = 2 * N, rx = R / (2 * HX), rz = R / (2 * HZ), id = new Uint16Array(R * R), rows = o.houses || [], top = new Float32Array(rows.length + 1), col = new Uint16Array(rows.length + 1), kind = new Uint8Array(rows.length + 1), c = new THREE.Color(), xs = [];
  for (let b = 0; b < rows.length && b < 65535; b++) {
    const w = rows[b], n = (w.length - 9) / 3; if (n < 3 || w[1] === 5 || w[4] * Q > 4) continue;
    const h = Math.max(w[0] * Q, 2.5) - (w[2] > 0 ? 0.35 * w[3] * Q : 0); top[b + 1] = h; kind[b + 1] = w[1] <= 2 ? 1 : 0;
    c.set((o.tints && o.tints[b]) ?? 0xa89a86); const q = (v, m) => Math.min(m, Math.round(m * Math.sqrt(0.8 * v))); col[b + 1] = q(c.r, 31) | q(c.g, 31) << 5 | q(c.b, 15) << 10;
    let za = 1e9, zb = -1e9; for (let k = 0; k < n; k++) { const z = w[10 + k * 3] * Q; if (z < za) za = z; if (z > zb) zb = z; }
    for (let j = Math.max(0, Math.ceil((za + HZ) * rz - 0.5)), j1 = Math.min(R - 1, Math.floor((zb + HZ) * rz - 0.5)); j <= j1; j++) {
      const z = (j + 0.5) / rz - HZ; xs.length = 0;
      for (let k = 0; k < n; k++) { const k2 = (k + 1) % n, a = w[10 + k * 3] * Q, e = w[10 + k2 * 3] * Q; if ((a <= z) !== (e <= z)) { const x0 = w[9 + k * 3] * Q; xs.push(x0 + (w[9 + k2 * 3] * Q - x0) * (z - a) / (e - a)); } }
      xs.sort((p, q) => p - q);
      for (let e = 0; e + 1 < xs.length; e += 2) for (let i = Math.max(0, Math.ceil((xs[e] + HX) * rx - 0.5)), i1 = Math.min(R - 1, Math.floor((xs[e + 1] + HX) * rx - 0.5)); i <= i1; i++) { const m = j * R + i; if (h > top[id[m]]) id[m] = b + 1; }
    }
  }
  const T = o.trees || [], G = 8, gw = Math.ceil(2 * HX / G), gh = Math.ceil(2 * HZ / G), head = new Int32Array(gw * gh).fill(-1), next = new Int32Array(T.length >> 1);
  for (let k = 0; k < next.length; k++) { const a = Math.floor((T[k * 2] * Q + HX) / G), b = Math.floor((T[k * 2 + 1] * Q + HZ) / G); if (a < 0 || b < 0 || a >= gw || b >= gh) continue; next[k] = head[b * gw + a]; head[b * gw + a] = k; }
  const back = new Uint32Array(32), high = new Uint32Array(128), row = new Uint32Array(21), mean = [0, 0, 0]; let count = 0, all = 0;
  const band = 1.6 * Math.max(cx, cz);
  let _s = 0;                    // how far the house that look() found stands from the spot
  const look = (x, z, nx, nz) => {
    for (let t = 0.6; t < deep; t += 0.8) {
      const a = Math.floor((x - nx * t) * rx), b = Math.floor((z - nz * t) * rz); if (a < 0 || b < 0 || a >= R || b >= R) return 0;
      const h = id[b * R + a]; if (h) { _s = t; return h; }
      if (t > 3 && d[(b >> 1) * N + (a >> 1)] > 1.5) return 0;                       // more water behind a narrow quay
    }
    return 0;
  };
  for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
    const k = j * N + i, nx = ax[k], nz = az[k]; if (nx * nx + nz * nz < 0.25 || sd[k] > band || (every > 1 && k % every)) continue;
    if (d[k] <= 0 && !(d[k - 1] > 0 || d[k + 1] > 0 || d[k - N] > 0 || d[k + N] > 0)) continue;       // farther ashore the map no longer knows which way the water lies
    const g = Math.max(Math.abs(nx), Math.abs(nz)) + 0.4142 * Math.min(Math.abs(nx), Math.abs(nz)), e = sd[k] / g;
    const x = (i + 0.5) * cx - nx * e, z = (j + 0.5) * cz - nz * e;              // the nearest spot of the bank (from the map's corner)
    // the first house straight behind the spot. Where that is a side street between two houses, the nearer of them: a
    // mirrored ray mostly comes along the canal at a slant and never gets to look into the street. ( The houses of a river
    // stand much farther back, so there a slanted ray misses wider gaps too: they become a dip in the row )
    all++;
    let hit = look(x, z, nx, nz), s = _s, tall = top[hit];
    if (!hit) {
      let l = 0, r = 0, ls = 0, rs = 0, lq = 0, rq = 0;
      for (let q = aisle; q < street && !(l && r); q += aisle) {
        if (!l && (l = look(x - nz * q, z + nx * q, nx, nz))) { ls = _s; lq = q; }
        if (!r && (r = look(x + nz * q, z - nx * q, nx, nz))) { rs = _s; rq = q; }
      }
      if (l && r) { hit = lq <= rq ? l : r; s = lq <= rq ? ls : rs; tall = river ? (top[l] * rq + top[r] * lq) / (lq + rq) * (1 - 0.6 * Math.min(lq, rq) / (lq + rq)) : top[hit]; }
    }
    let tree = 0, tl = 5.2;
    if (every === 1) for (let b = Math.floor((z - 10) / G), b1 = Math.floor((z + 10) / G); b <= b1; b++) for (let a = Math.floor((x - 10) / G), a1 = Math.floor((x + 10) / G); a <= a1; a++) {
      if (a < 0 || b < 0 || a >= gw || b >= gh) continue;
      for (let q = head[b * gw + a]; q >= 0; q = next[q]) {
        const tx = T[q * 2] * Q + HX - x, tz = T[q * 2 + 1] * Q + HZ - z, inl = -(tx * nx + tz * nz), lat = Math.abs(tz * nx - tx * nz);
        if (inl > -2 && inl < 10 && lat < tl) { tl = lat; tree = q + 1; if (lat < 1.5) row[Math.max(0, Math.round(inl * 2))]++; }
      }
    }
    const sc = hit ? Math.max(1, Math.min(31, Math.round(Math.sqrt(unit * s)))) : 12; if (hit) { back[sc]++; high[Math.min(127, Math.round(2 * tall))]++; count++; for (let q = 0; q < 3; q++) mean[q] += Math.pow((col[hit] >> 5 * q & (q < 2 ? 31 : 15)) / (q < 2 ? 31 : 15), 2); }
    if (every > 1) continue;
    out[k] = ((hit ? col[hit] | Math.min(127, Math.round(2 * tall)) << 14 : 0) | sc << 21 | (hit && kind[hit] ? 1 : 0) << 31) >>> 0; tr[k] = tree; from[k] = k;
  }
  const median = (a, none) => { let all = 0, acc = 0; for (const v of a) all += v; for (let b = 0; b < a.length; b++) { acc += a[b]; if (all && acc * 2 >= all) return b; } return none; }, mb = median(back, 12);
  const res = { tex: null, back: mb * mb / unit, high: median(high, 0) / 2, row: median(row, 6) / 2, mean: count ? mean.map(v => v / count) : [0.25, 0.2, 0.16], share: all ? count / all : 0, n: count };
  if (every > 1) return res;
  if (river) evenFronts(out, N);
  // a texel or two of slack on both sides of the band: the walls the shader cuts the ray with are straighter than the shore
  for (let pass = 0; pass < slack; pass++) {
    const src = out.slice();
    for (let j = 1; j < N - 1; j++) for (let i = 1; i < N - 1; i++) {
      const k = j * N + i; if (src[k]) continue;
      const m = src[k - 1] ? k - 1 : src[k + 1] ? k + 1 : src[k - N] ? k - N : src[k + N] ? k + N : src[k - N - 1] ? k - N - 1 : src[k - N + 1] ? k - N + 1 : src[k + N - 1] ? k + N - 1 : src[k + N + 1] ? k + N + 1 : 0;
      if (m) { out[k] = src[m]; from[k] = from[m]; tr[k] = tr[m]; }
    }
  }
  for (let k = 0; k < n2; k++) if (out[k] && tr[k]) {      // each texel names its tree as seen from its own middle
    const q = tr[k] - 1, m = from[k], lat = (T[q * 2 + 1] * Q + HZ - (Math.floor(k / N) + 0.5) * cz) * ax[m] - (T[q * 2] * Q + HX - (k % N + 0.5) * cx) * az[m], c = Math.round(16 + lat * 3.75);
    if (c >= 1 && c <= 31) out[k] = (out[k] | c << 26) >>> 0;
  }
  const tex = res.tex = new THREE.DataTexture(out, N, N, THREE.RedIntegerFormat, THREE.UnsignedIntType);
  tex.internalFormat = 'R32UI'; tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping; tex.magFilter = tex.minFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.unpackAlignment = 4;
  tex.colorSpace = THREE.NoColorSpace; tex.needsUpdate = true;
  return res;
}

// Across a river rough water smears the houses sideways: every spot of the bank takes the mean of what stands within two texels of it,
// so that a building ends in a slope and not in an edge.
function evenFronts(out, N) {
  const src = out.slice();
  for (let j = 2; j < N - 2; j++) for (let i = 2; i < N - 2; i++) {
    const k = j * N + i; if (!src[k]) continue;
    let n = 0, w = 0, r = 0, g = 0, b = 0, h = 0, s = 0, lit = 0;
    for (let q = -2; q <= 2; q++) for (let p = -2; p <= 2; p++) {
      const v = src[k + q * N + p]; if (!v) continue; n++;
      const top = v >>> 14 & 127; if (!top) continue; w++; h += top; r += v & 31; g += v >>> 5 & 31; b += v >>> 10 & 15; s += v >>> 21 & 31; lit += v >>> 31;
    }
    if (w) out[k] = (Math.round(r / w) | Math.round(g / w) << 5 | Math.round(b / w) << 10 | Math.min(127, Math.round(h / n)) << 14 | Math.max(1, Math.round(s / w)) << 21 | (lit * 2 >= w ? 1 : 0) << 31) >>> 0;
  }
}

// ------------------------------------------------------------------ shaders
const VERT = /* glsl */`
#include <common>
#include <fog_pars_vertex>
#include <shadowmap_pars_vertex>
varying vec3 vWp;
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  #include <worldpos_vertex>
  #include <shadowmap_vertex>
  #include <fog_vertex>
  vWp = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;
}`;

// the wave field, and how rough the water is at a place: shared by the water itself and by the streaks of the lamps on it
const SEA = /* glsl */`
uniform sampler2D uWave; uniform sampler2D uMap;
uniform vec4 uL[ 4 ];      // per layer: cos / S, sin / S, cos, sin of its bearing
uniform vec4 uPh[ 4 ];     // per layer: 8 cos( phase ), 8 sin( phase ), drift u, drift v
uniform vec4 uLod;         // per layer: log2( texels per metre )
uniform vec4 uAmp;         // per layer: slope rms in open water
uniform vec2 uFit;         // mip level where slope starts to be lost, share lost per level after that
uniform vec4 uMapX;        // xy: 1 / size of the map in metres, z: usual distance from the quay edge to the row of trees, w: unit of the distance to a house
uniform vec4 uGeo;         // x: water level, y: height of the quay above it, z, w: usual distance from the quay edge to the house fronts and their height
uniform vec4 uFlow;        // xy: direction of the current, z: 1 on a river, w: wind bearing ( radians )
uniform float uT; uniform float uWet; uniform float uRain;
// one wave layer: the complex slope field turned to the current phase, back in world axes
vec2 wave( vec4 L, vec4 P, vec2 p ) {
  vec4 t = texture2D( uWave, vec2( dot( p, L.xy ), dot( p, vec2( - L.y, L.x ) ) ) + P.zw, - WATER_SHARP ) - 0.5;
  vec2 s = t.xy * P.x + t.zw * P.y;
  return s.x * L.zw + s.y * vec2( - L.w, L.z );
}
// a wave layer with given derivatives, for use inside a branch
vec2 waveG( vec4 L, vec4 P, vec2 p, vec2 dx, vec2 dy ) {
  vec2 X = L.xy, Y = vec2( - L.y, L.x );
  vec4 t = textureGrad( uWave, vec2( dot( p, X ), dot( p, Y ) ) + P.zw, vec2( dot( dx, X ), dot( dx, Y ) ), vec2( dot( dy, X ), dot( dy, Y ) ) ) - 0.5;
  vec2 s = t.xy * P.x + t.zw * P.y;
  return s.x * L.zw + s.y * vec2( - L.w, L.z );
}
// slope rms of every layer. d, W: distance to the bank and half-width of the water there; pool: 1 on a pond at street level.
// Wind: little in a canal, more on open water, and never even ( gusts wander over the surface )
vec4 roughAt( vec2 p, float d, float W, float pool, out float open, out float gust ) {
  open = smoothstep( 5.0, 75.0, W ) * ( 1.0 - pool );
  float gs = sin( dot( p, vec2( 0.031, 0.017 ) ) + uT * 0.13 ) + sin( dot( p, vec2( - 0.013, 0.027 ) ) - uT * 0.09 + 1.3 )
    + 0.7 * sin( dot( p, vec2( 0.071, - 0.049 ) ) + uT * 0.21 + 4.1 ) + 0.5 * sin( dot( p, vec2( 0.11, 0.16 ) ) - uT * 0.17 + 2.2 );
  gust = smoothstep( - 1.5, 1.5, gs );
  float lee = 0.55 + 0.45 * smoothstep( 0.0, 5.0, d );
  vec4 amp = uAmp * lee * ( 1.0 + 0.6 * uRain ) * vec4( open * sqrt( open ), mix( WATER_CALM.x, 1.0, open ) * mix( 0.6, 1.0, gust ), mix( WATER_CALM.y, 1.0, open ) * mix( 0.3, 1.0, gust ), mix( WATER_CALM.z, 1.0, open ) * mix( 0.2, 1.0, gust ) );
  if ( uFlow.z > 0.5 ) {      // a river: streaks of smoother and rougher water drawn out along the current
    vec2 q = vec2( dot( p, uFlow.xy ), dot( p, vec2( - uFlow.y, uFlow.x ) ) );
    float st = sin( q.y * 0.55 + 2.2 * sin( q.x * 0.031 - uT * 0.19 ) ) * sin( q.y * 0.21 - 1.7 * sin( q.x * 0.017 + uT * 0.11 ) + 0.8 );
    amp *= WATER_RIVER * vec4( 1.0, vec3( 0.75 + 0.5 * st ) );
  }
#if WATER_LAYERS > 3
  amp.x *= smoothstep( 0.12, 0.3, open );      // no swell in a canal, and no lookup for it: the banks need that one
#else
  amp.x = 0.0;
#endif
  return amp;
}
// how much of each layer's slope the texture's mip level still shows for a pixel of these sizes ( log2 of metres )
vec4 keepAt( float lMajor, float lFine ) {
  vec4 l = uLod - WATER_SHARP - uFit.x;
  return sqrt( clamp( 1.0 - ( lMajor + l ) * uFit.y, 0.0, 1.0 ) * clamp( 1.0 - ( lFine + l ) * uFit.y, 0.0, 1.0 ) );
}
// the ripples finer than the texture
float micro( float open, float gust ) { return WATER_MICRO * mix( 0.3, 1.0, open ) * mix( 0.45, 1.0, gust ); }
// Smith shadowing term for a Gaussian sea: c = cosine to the vertical, v = slope variance per axis
float lambda( float c, float v ) {
  float a = c / sqrt( max( 2.0 * v * ( 1.0 - c * c ), 1e-9 ) );
  return a < 1.6 ? ( 1.0 - 1.259 * a + 0.396 * a * a ) / ( 3.535 * a + 2.181 * a * a ) : 0.0;
}
`;

// the light that comes back out of the water ( after three's common chunk )
const BODY = /* glsl */`
uniform vec3 uDeep; uniform vec3 uBank;
vec3 bodyAt( float d, float open, float pool, float cover, vec3 sun, vec3 skyE ) {
  float bank = 1.0 - smoothstep( 0.0, 7.0, d ); bank *= bank;
  vec3 alb = mix( uDeep * mix( 1.0, 1.5, open ), uBank, bank * 0.8 + 0.6 * pool );      // ( more of its colour comes back out of wide water: it is deeper, cleaner and lit from all sides )
  // ( a shadow on water is soft and weak: the light that comes back out of it has travelled sideways under the surface.
  //   Between houses, and right under a quay wall, less of the sky looks into it )
  float sky = mix( 0.7, 1.0, max( open, pool ) ) * mix( 0.62, 1.0, max( smoothstep( 0.0, 2.6, d ), pool ) ) * ( 1.0 - 0.75 * cover );
  return alb * ( sun + skyE * sky ) * RECIPROCAL_PI;
}
`;

const FRAG = SEA + /* glsl */`
uniform vec3 uQuay;
uniform vec3 uSkyZ; uniform vec3 uSkyH;
uniform vec3 uHaze; uniform vec3 uHazeGold; uniform vec4 uHazeSun;      // the haze as light: its colour, that towards a low sun, and where that is ( sky.js, hazeLight )
uniform vec3 uAmb;         // what an upright white wall shows of the light that comes from the sky's own map
uniform vec4 uRow;         // mean colour of the houses along the water, share of the shore that has any
uniform float uNight; uniform float uVeil;
#if WATER_PLANAR > 0
uniform sampler2D uPlanar; uniform mat4 uPlanarM;
uniform vec3 uPlanarK;     // pixels of the mirror pass per radian, its coarsest usable mip level, how much of the pass shows ( 0..1 )
#endif
#if WATER_BANK > 0
uniform highp usampler2D uWalls;      // the two banks a place looks at ( see bankMap ), read texel by texel
uniform highp usampler2D uFronts;     // what stands behind each stretch of bank ( see frontMap )
#endif
varying vec3 vWp;
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>
#ifdef ENVMAP_TYPE_CUBE_UV
uniform sampler2D envMap;
#endif
#include <cube_uv_reflection_fragment>
` + BODY + /* glsl */`
#if WATER_BANK > 0
// The two banks known at a place ( at, see bankMap ), cut with a ray that starts at that place + back and runs along D:
// distance to the nearer hit ( 1e5: none ), its share of D across the bank, the bank's normal; off: how far the start is from it.
vec4 bankHit( vec2 at, vec2 back, vec2 D, out float off ) {
  vec2 uv = clamp( at * uMapX.xy + 0.5, 0.0, 0.9999 ) * WATER_MAP; ivec2 tc = ivec2( uv );
  uvec4 wl = texelFetch( uWalls, tc, 0 );
  vec2 wa = vec2( wl.rg ) * ( 6.2832 / 65535.0 ), n1 = vec2( cos( wa.x ), sin( wa.x ) ), n2 = vec2( cos( wa.y ), sin( wa.y ) );
  vec2 o = ( uv - vec2( tc ) - 0.5 ) / ( uMapX.xy * WATER_MAP ) + back;      // from the middle of the texel to the start of the ray, in metres
  vec2 dw = max( vec2( wl.ba ) / 256.0 - 8.0 + vec2( dot( o, n1 ), dot( o, n2 ) ), 0.0 );
  float c1 = - dot( D, n1 ), c2 = - dot( D, n2 );
  float t1 = wl.b > 0u && c1 > 0.002 ? dw.x / c1 : 1e5, t2 = wl.a > 0u && c2 > 0.002 ? dw.y / c2 : 1e5;
  off = t1 <= t2 ? dw.x : dw.y;
  return t1 <= t2 ? vec4( t1, c1, n1 ) : vec4( t2, c2, n2 );
}
#endif
#if WATER_TOWER > 0
uniform vec4 uTower;          // a tower ( towerOf ): x, z, height above the water, how much of its outline is solid
uniform vec2 uTowerW[ 16 ];   // half its width, and half the width of the opening between its legs, from foot to top
uniform vec3 uTowerCol; uniform vec3 uTowerGlow;
#endif
vec3 skyAt( vec3 r, float rough ) {
#ifdef ENVMAP_TYPE_CUBE_UV
  return textureCubeUV( envMap, r, rough ).rgb;
#else
  return mix( uSkyH, uSkyZ, sqrt( max( r.y, 0.0 ) ) );
#endif
}
vec3 hash3( ivec2 c, int k ) {
  uvec2 v = uvec2( c ) * uvec2( 1597334673u, 3812015801u ) + uint( k ) * 668265263u;
  uint n = ( v.x ^ v.y ) * 1597334673u; n ^= n >> 15u; n *= 2246822519u; n ^= n >> 13u;
  uint m = n * 3266489917u; m ^= m >> 16u;
  return vec3( float( n >> 16u ), float( m >> 16u ), float( m & 65535u ) ) / 65535.0;
}
// one glinting facet per cell: a slope drawn from the waves too small to see, circling so that it flashes now and then.
// Where a cell is bigger than a pixel ( px: metres ) the facet is a spot inside it, of the same light in all.
float glint( vec2 p, vec2 ds, float vU, float lvl, float px ) {
  float c = exp2( lvl ); vec2 q = p / c, id = floor( q );
  vec3 h = hash3( ivec2( id ), int( lvl ) + 32 );
  float ang = 6.2832 * h.x + uT * ( 2.0 + 5.0 * h.y );
  vec2 e = ds - sqrt( - 2.0 * vU * log( h.z * 0.998 + 0.001 ) ) * vec2( cos( ang ), sin( ang ) );
  vec2 o = q - id - 0.5 - ( h.zx - 0.5 ) * 0.45;
  float spot = mix( 1.0, 4.1 * exp( - 13.0 * dot( o, o ) ), smoothstep( 1.8, 3.6, c / px ) );
  return exp( - dot( e, e ) / ( 2.0 * WATER_FACET ) ) * spot / ( 6.2832 * WATER_FACET );
}
#if WATER_RINGS > 0
// rain: every cell of a grid gets a drop now and then; its ring runs outwards and fades
vec2 rings( vec2 p, float cell, float seed ) {
  vec2 q = p / cell, id = floor( q );
  vec3 h = hash3( ivec2( id ), int( seed ) );
  float age = fract( uT * ( 0.55 + 0.35 * h.z ) + h.x * 7.0 );
  vec2 o = q - id - 0.5 - ( h.xy - 0.5 ) * 0.5; float r = length( o ), ring = r - age * 0.46;
  float a = sin( ring * 46.0 ) * exp( - ring * ring * 520.0 ) * ( 1.0 - age ) * ( 1.0 - age );
  return o / max( r, 1e-3 ) * a;
}
#endif

void main() {
  vec3 V = cameraPosition - vWp; float camDist = length( V ); V /= camDist;
  vec2 p = vWp.xz;
  // size of this pixel on the water, in metres along and across the view
  vec2 fx = dFdx( p ), fy = dFdy( p ); float f1 = dot( fx, fx ), f2 = dot( fy, fy );
  float major = sqrt( max( f1, f2 ) ) + 1e-5, minor = sqrt( min( f1, f2 ) ) + 1e-5;
  float lMajor = log2( major ), lFine = log2( max( minor, major / WATER_ANISO ) );

  // the district map: bank distance, half-width, bank direction ( ponds on street level are their own small world )
  vec4 m = texture2D( uMap, p * uMapX.xy + 0.5 );
  float pool = step( uGeo.x + 0.4, vWp.y );
  float d = mix( max( m.r * m.r * 104.0 - 4.0, 0.0 ), 1.5, pool ), W = mix( m.g * m.g * 100.0, 3.0, pool );
  vec2 g = ( m.ba * 2.0 - 1.0 ) * ( 1.0 - pool ); float cover = 0.0;
#if WATER_BANK > 0 && WATER_PLANAR == 0
  cover = m.b * ( 1.0 - pool ); g = vec2( 0.0 );
#endif

  float open, gust; vec4 amp = roughAt( p, d, W, pool, open, gust );

  // waves seen, and the slope the mip maps have averaged away ( per axis )
  vec2 s = wave( uL[ 1 ], uPh[ 1 ], p ) * amp.y + wave( uL[ 2 ], uPh[ 2 ], p ) * amp.z + wave( uL[ 3 ], uPh[ 3 ], p ) * amp.w;
#if WATER_LAYERS > 3
  if ( amp.x > 0.0 ) s += waveG( uL[ 0 ], uPh[ 0 ], p, fx, fy ) * amp.x;
#endif
  vec4 keep = keepAt( lMajor, lFine );
  float vU = 0.5 * dot( amp * amp, 1.0 - keep ) + 0.0012 * uRain + 0.0004 * uWet + 0.00002;
#if WATER_RINGS > 0
  if ( uRain > 0.02 && major < 0.4 ) s += ( rings( p, 0.9, 3.0 ) + rings( p + 0.37, 0.57, 7.0 ) ) * ( 0.22 * uRain * ( 1.0 - major / 0.4 ) );
#endif

  // the facets one sees lean towards the eye; more so the rougher the water and the flatter the view
  float vh = length( V.xz ), sig = sqrt( vU );
  vec2 sEye = s - V.xz / max( vh, 1e-4 ) * ( 0.6 * vU * vh / ( V.y + 0.8 * sig * vh + 1e-4 ) );
  vec3 N = normalize( vec3( - sEye.x, 1.0, - sEye.y ) );
  float NdV = max( dot( N, V ), 0.015 );
  float F = 0.02 + 0.98 * pow( 1.0 - NdV, 5.0 );
  vec3 R = reflect( - V, N ); R.y = abs( R.y ) + 0.02; R = normalize( R );
  float rough = min( 0.6, sqrt( sqrt( 2.0 * vU + WATER_MICRO * mix( 0.25, 1.0, open ) ) ) );      // ( the finest ripples blur the clouds even near by )
  // ( a blurred look at the horizon would take in the ground below it, which water never mirrors: look a little higher )
  vec3 refl = skyAt( normalize( vec3( R.x, max( R.y, 1.2 * rough * rough ), R.z ) ), rough ) * ( 1.0 + 0.8 * uNight );   // a sheen at night

  // light
  vec3 L = vec3( 0.0, 1.0, 0.0 ), sunCol = vec3( 0.0 ), skyE = ambientLightColor, gndE = ambientLightColor;
#if NUM_DIR_LIGHTS > 0
  L = inverseTransformDirection( directionalLights[ 0 ].direction, viewMatrix ); sunCol = directionalLights[ 0 ].color;
#endif
#if NUM_HEMI_LIGHTS > 0
  skyE += hemisphereLights[ 0 ].skyColor; gndE += hemisphereLights[ 0 ].groundColor;
#endif
  float shadow = getShadowMask();

  float gl = length( g ), rl = length( R.xz ), mirror = 0.0;
  // what stands far off is mirrored with the haze in front of it, in the colour the haze has in that direction
  vec3 haze = uHaze; if ( uHazeSun.w > 0.0 ) haze = mix( uHaze, uHazeGold, min( 1.0, uHazeSun.w * exp( - 1.15 * length( vec3( - V.x / max( vh, 1e-4 ), 0.0, - V.z / max( vh, 1e-4 ) ) - uHazeSun.xyz ) ) ) );
#ifdef WATER_DEBUG
  vec3 dbg = vec3( 0.0 );
#endif
#if WATER_PLANAR > 0
  // the mirror pass: look up where the bent ray meets what stands on the bank ( the map gives the distance to the bank
  // along the ray ); rough water blurs it through the mip levels
  {
    float known = smoothstep( 0.12, 0.4, gl );
    vec2 gn = g / max( gl, 0.05 ), Dh = R.xz / max( rl, 1e-4 );
    float toBank = - dot( Dh, gn ), across = max( abs( toBank ), 0.035 );
    float tb = ( toBank > 0.0 ? d : max( 2.0 * W - d, d ) ) / across;
    float tq = clamp( mix( 40.0, tb, known ) / max( rl, 0.25 ), 3.0, 250.0 );
    vec4 c = uPlanarM * vec4( vWp + R * tq, 1.0 );
    vec2 uv = c.xy / max( c.w, 1e-3 );
    vec2 e = smoothstep( vec2( 0.0 ), vec2( 0.05 ), uv ) * smoothstep( vec2( 1.0 ), vec2( 0.95 ), uv );
    float blur = 2.0 * sig * tq / ( camDist + tq ) * uPlanarK.x;
    vec4 pc = textureLod( uPlanar, uv, min( log2( 1.0 + blur ), uPlanarK.y ) ) * ( e.x * e.y * uPlanarK.z * ( 1.0 - pool ) );
    refl = refl * ( 1.0 - pc.a ) + pc.rgb;
    mirror = uPlanarK.z;
  }
#endif
#if WATER_TOWER > 0
  // the tower: an outline that faces the viewer, cut with the mirrored ray
  if ( mirror < 0.999 ) {
    vec2 Dt = R.xz / max( rl, 1e-4 ), c = uTower.xy - p; float al = dot( c, Dt );
    if ( al > 1.0 ) {
      float h = R.y / max( rl, 1e-4 ) * al, a = abs( c.x * Dt.y - c.y * Dt.x ), pt = minor * ( camDist + al ) / camDist;
      float sh = 1.0 + 2.0 * sig * al + pt, sx = 0.6 + 2.0 * sig * h + pt, q = clamp( h / uTower.z, 0.0, 1.0 ) * 15.0; int i = int( min( q, 14.0 ) );
      vec2 w = mix( uTowerW[ i ], uTowerW[ i + 1 ], q - float( i ) );
      float k = ( 1.0 - smoothstep( w.x - sx, w.x + sx, a ) ) * ( 1.0 - ( 1.0 - smoothstep( w.y - sx, w.y + sx, a ) ) * min( 1.0, w.y / sx ) ) * ( 1.0 - smoothstep( uTower.z - sh, uTower.z + sh, h ) );
      float air = 1.0;
#ifdef FOG_EXP2
      float ft = fogDensity * ( camDist + al ); air = exp( - ft * ft );
#endif
      refl = mix( refl, mix( haze, uTowerCol * ( ( sunCol * ( 0.03 + 0.8 * max( - dot( Dt, L.xz ), 0.0 ) ) + 0.5 * ( skyE + gndE ) ) * RECIPROCAL_PI + uAmb ) + uTowerGlow, air ), k * uTower.w * ( 1.0 - mirror ) );
    }
  }
#endif
#if WATER_BANK == 0
  // 'low' has no map of its banks: along narrow water one plain row of houses, as high and as far back as is usual here,
  // stands for them. d and W tell how far the ray has to go to the near bank or to the one across
  // ( along the middle, where the vector to the bank runs through zero, the way it changes still tells the direction, and
  //   both banks are equally far there )
  vec2 ga = dFdx( g ), gb = dFdy( g ); if ( dot( gb, gb ) > dot( ga, ga ) ) ga = gb;
  float gc = length( ga ); vec2 gn = gl < 0.15 && gc > 1e-5 ? ga / gc : g / max( gl, 1e-3 );
  if ( open < 0.98 && uRow.a > 0.1 ) {
    vec2 Dh = R.xz / max( rl, 1e-4 ); float to = - dot( Dh, gn ), ac = max( abs( to ), 0.12 );
    float tl = ( to > 0.0 ? d : max( 2.0 * W - d, d ) ) / ac, tf = tl + uGeo.z / ac, el = R.y / max( rl, 1e-4 );
    vec2 q = p + Dh * tf;
    float soft = 0.5 + 2.0 * sig * tl + minor * ( camDist + tf ) / camDist, roof = uGeo.y + uGeo.w * ( 1.0 + 0.16 * sin( dot( q, vec2( 0.41, 0.17 ) ) ) * sin( dot( q, vec2( - 0.13, 0.37 ) ) ) );
    float sure = ( 1.0 - open ) * ( 1.0 - pool ) * ( 1.0 - smoothstep( 0.7 * WATER_FAR, WATER_FAR, d ) );
    float air = 1.0;        // what the haze in front of it leaves of a house
#ifdef FOG_EXP2
    float fd = fogDensity * ( camDist + min( tf, 2000.0 ) ); air = exp( - fd * fd );
#endif
    vec3 wallE = ( sunCol * ( 0.85 * max( dot( gn, L.xz ) * ( to > 0.0 ? 1.0 : - 1.0 ), 0.0 ) ) + 0.5 * ( skyE + gndE ) ) * RECIPROCAL_PI + 0.85 * uAmb;
    float hF = el * tf, hB = el * tl, loF = max( hF - soft, 0.0 ), loQ = max( hB - soft, 0.0 );
    refl = mix( refl, mix( haze, uRow.rgb * 0.85 * wallE + vec3( 0.03, 0.021, 0.012 ) * uNight, air ), smoothstep( 0.0, 1.0, ( roof - loF ) / ( hF + soft - loF ) ) * sure * min( 1.0, 1.25 * uRow.a ) );
    refl = mix( refl, mix( haze, uQuay * wallE, air ), smoothstep( 0.0, 1.0, ( uGeo.y - loQ ) / ( hB + soft - loQ ) ) * sure );
  }
#else
  // Without the mirror pass the banks are mirrored from two walls: the one of the nearest bank and the one across the
  // water ( uWalls ). The mirrored ray is cut with both and the nearer hit counts; there a quay wall is shown and, along
  // narrow water, the houses and trees behind it. A far bank is mirrored by the water as a whole, not by each
  // ripple: where the ray goes comes from the mean slope, and only the height at which it arrives from the ripples.
  float way = 1e5, nb = m.a * m.a * WATER_BRIDGE, bx = 1e5, rb = R.y / max( rl, 1e-4 );      // how far the ray goes to a bank and to a bridge, how steeply it rises
  // ( a deck rises towards the middle of the water, city.js: the pixel's own way to the shore stands for that of the place where the ray meets it )
  float hump = smoothstep( 0.0, 11.0, d ), under = uGeo.y + mix( - 0.7, 0.8, hump ), deck = uGeo.y + 1.3 * hump, hTop = deck + 1.0;
#if WATER_PLANAR == 0
  // A bridge: how far the nearest one is, asked here and, where the ray can get to its deck at all, once more that many metres
  // along the ray ( at least 6, or a ray that leaves a bridge near by would seem to meet it ). What the distance has shrunk by
  // says how squarely the ray meets the bridge, and so how far it still has to go.
  bool asked = pool < 0.5 && ( uFlow.z > 0.5 || open <= 0.12 ) && nb < 0.9 * WATER_BRIDGE && ( rb - 2.0 * sig ) * nb < hTop;
  if ( asked ) {
    float go = max( nb, 6.0 ), nq = textureLod( uMap, ( p + R.xz / max( rl, 1e-4 ) * go ) * uMapX.xy + 0.5, 0.0 ).a; nq *= nq * WATER_BRIDGE;
    float sq = mix( 1.0, ( nb - nq ) / go, smoothstep( 0.2, 3.0, nq ) );
    if ( sq > 0.04 ) bx = nb / sq;
  }
#else
  bool asked = false;
#endif
  if ( mirror < 0.999 ) {
    vec2 Dm = - V.xz / max( vh, 1e-4 );
    // ( neighbouring texels know their walls a little differently: the waves carry the lookup to and fro, so that the
    //   difference shows as a ripple in the picture and not as the edge of a square )
    vec2 sway = clamp( s * 70.0, -3.0, 3.0 );
    float off, off2; vec4 hit = bankHit( p + sway, - sway, Dm, off );
    // a ray along a canal goes a long way, and the bank it meets there has long turned from what it is here: ask again on the way
    if ( hit.x > 26.0 && hit.x < 9e4 && open <= 0.12 && ! asked ) {
      float go = min( 0.7 * hit.x, 34.0 ); vec4 h2 = bankHit( p + Dm * go + sway, - sway, Dm, off2 );
      if ( h2.x < 9e4 ) { hit = h2; hit.x += go; }
    }
    float t = hit.x, ac = hit.y; way = t; vec2 nw = hit.zw, tg = vec2( - nw.y, nw.x );
    // ( near a bank every ripple bends the ray by itself; farther off they act together: the mean way, spread by all of them )
    float all = smoothstep( 12.0, 80.0, t ), vT = vU + all * 0.5 * dot( amp * amp, keep ), ta = V.y / max( vh, 1e-4 );
    float ln = 1.2 * vT * vh / ( V.y + 0.8 * sqrt( vT ) * vh + 1e-4 ), el = mix( R.y / max( rl, 1e-4 ), ( ta + ln ) / max( 1.0 - ta * ln, 0.1 ), all ), spread = 2.0 * sqrt( vT );
    // what stands behind the bank there: looked up on the quay edge in front of the place where the ray gets to the houses
    float tl = min( t, 2000.0 ), aside = dot( Dm, tg ) / max( ac, 0.12 );
    // ( a ripple that leans sideways moves the picture sideways, the more the higher up the bank the ray arrives )
    vec2 on = p + Dm * tl - tg * ( 2.0 * dot( s, tg ) * min( V.y * tl, 12.0 ) ), onE = on + tg * ( aside * uGeo.z ), onT = on + tg * ( aside * uMapX.z );
    vec2 uT2 = clamp( onT * uMapX.xy + 0.5, 0.0, 0.9999 ) * WATER_MAP;
    uint fr = texelFetch( uFronts, ivec2( clamp( onE * uMapX.xy + 0.5, 0.0, 0.9999 ) * WATER_MAP ), 0 ).r, ft = texelFetch( uFronts, ivec2( uT2 ), 0 ).r;
    bool known = fr != 0u;      // ( a ray that ends beside the shore line, round the bend of a canal, meets a house of the usual kind )
    float fs = float( ( fr >> 21u ) & 31u ); fs = known ? fs * fs * uMapX.w : uGeo.z;
    float tf = tl + fs / max( ac, 0.12 ), tt = tl + uMapX.z / max( ac, 0.12 );
    float pix = minor * ( camDist + min( tf, 2000.0 ) ) / camDist;      // what one pixel covers on that bank, in metres
    float soft = 0.12 + spread * tl + pix, hB = el * t, hF = el * tf, hT = el * tt;
    vec3 wallE = ( sunCol * ( 0.85 * max( dot( nw, L.xz ), 0.0 ) ) + 0.5 * ( skyE + gndE ) ) * RECIPROCAL_PI + 0.85 * uAmb;
    // ( a wall fades out with the distance from it, whichever of the two it is: the map looks no farther than WATER_FAR
    //   for the second one, and the two change places along the middle of the water, where nothing may jump )
    //   And on wide water a wall ends where the shore line does: what the map does not know there is no bank
    float sure = ( t < 9e4 && ( open <= 0.12 || ft != 0u ) ? 1.0 : 0.0 ) * ( 1.0 - pool ) * ( 1.0 - mirror ) * ( 1.0 - smoothstep( 0.7 * WATER_FAR, WATER_FAR, off ) );
    float air = 1.0;        // what the haze in front of it leaves of a house
#ifdef FOG_EXP2
    float fd = fogDensity * ( camDist + min( tf, 2000.0 ) ); air = exp( - fd * fd );
#endif
    // far away a pixel covers several texels of the map: only the mean of a built-up bank is left there
    // ( across a river all rays of one column of the picture end at the same spot of the bank: there it is the pixel's width that counts )
    float dim = smoothstep( 1.2, 5.0, mix( major, pix / max( ac, 0.12 ), smoothstep( 0.12, 0.4, open ) ) );
    refl = mix( refl, mix( haze, vec3( 0.17, 0.15, 0.12 ) * wallE, air ), 0.55 * dim * ( 1.0 - open ) * sure ); sure *= 1.0 - dim;
#ifdef WATER_DEBUG
    dbg = vec3( t / 150.0, known ? ( ( fr >> 14u ) & 127u ) > 0u ? 1.0 : 0.5 : 0.0, ac );
#endif
    if ( sure > 0.002 ) {
      // the house: its colour, windows every 2 m and every storey; once a pixel covers more, only their mean is left
      // ( a ray that runs along a canal grazes the fronts: which of them it meets first the map cannot tell, and the gaps
      //   between two of them close up. There the row has its usual height )
      float rk = known ? float( ( fr >> 14u ) & 127u ) * 0.5 : 0.0, graze = ( 1.0 - smoothstep( 0.2, 0.42, ac ) ) * step( open, 0.12 );
      float roof = known ? mix( rk, uGeo.w, graze ) : uGeo.w * step( open, 0.12 ); roof = roof > 0.0 ? roof + uGeo.y : -1.0;
      vec3 fc = rk > 0.0 ? vec3( float( fr & 31u ) / 31.0, float( ( fr >> 5u ) & 31u ) / 31.0, float( ( fr >> 10u ) & 15u ) / 15.0 ) : sqrt( uRow.rgb ); fc *= fc;
      float wv = 1.0 - smoothstep( 0.3, 1.1, pix + 0.5 * soft ), along = dot( onE, tg ), fl = ( hF - uGeo.y ) / 3.2, bay = along / 2.0;
      vec2 wc = vec2( fract( bay ), fract( fl ) );
      float win = mix( 0.3, smoothstep( 0.2, 0.3, wc.x ) * smoothstep( 0.8, 0.7, wc.x ) * smoothstep( 0.22, 0.34, wc.y ) * smoothstep( 0.88, 0.76, wc.y ), wv );
      vec3 wh = hash3( ivec2( floor( bay * 0.5 ), floor( fl ) ), 11 );
      float lit = ! known || ( fr >> 31u ) == 1u ? mix( 0.3, step( 0.66, wh.x ), wv ) : 0.0;
      // ( rippled water spreads a ray over heights hF - soft .. hF + soft, none below the water: the share under the roof )
      float loF = max( hF - soft - 0.4, 0.0 ), occF = smoothstep( 0.0, 1.0, ( roof - loF ) / ( hF + soft + 0.4 - loF ) ) * sure;
      refl = mix( refl, mix( haze, fc * ( 1.0 - 0.5 * win ) * wallE + mix( vec3( 1.0, 0.55, 0.22 ), vec3( 1.0, 0.78, 0.5 ), wh.y ) * ( 0.42 * uNight * win * lit ), air ), occF );
      // the trees along the quay stand in front of it: round crowns about 7.4 m above the street, on a trunk
      uint tk = ( ft >> 26u ) & 31u;
      if ( tk > 0u ) {
        float sT = 0.4 + soft, hc = hT - uGeo.y, side = dot( ( fract( uT2 ) - 0.5 ) / ( uMapX.xy * WATER_MAP ), tg ) - ( float( tk ) - 16.0 ) / 3.75;
        float r = length( vec2( side, ( hc - 7.4 ) * 1.05 ) ), thin = min( 1.0, 3.4 / ( 1.7 + sT ) );
        float occT = smoothstep( 2.95 + 0.5 * sT, 2.95 - 0.5 * sT, r ) * thin * sure;
        float trunk = smoothstep( 0.3 + 0.3 * sT, 0.1, abs( side ) ) * smoothstep( 5.6, 4.6, hc ) * min( 1.0, 0.7 / sT ) * sure;
        refl = mix( refl, mix( haze, vec3( 0.06, 0.05, 0.035 ) * wallE, air ), trunk );
        refl = mix( refl, mix( haze, vec3( 0.055, 0.12, 0.026 ) * ( ( sunCol * 0.4 + skyE ) * RECIPROCAL_PI + uAmb ), air ), occT );
      }
    }
    // the quay wall, darker where it is wet
    float loQ = max( hB - soft, 0.0 ), occQ = smoothstep( 0.0, 1.0, ( uGeo.y - loQ ) / ( hB + soft - loQ ) ) * sure;
    refl = mix( refl, mix( haze, uQuay * ( 1.0 - 0.45 * smoothstep( 0.5, 0.1, hB ) ) * wallE, air ), occQ );
  }
#endif

#if WATER_BANK > 0 && WATER_PLANAR == 0
  // a bridge takes the place of what lies behind it: the edge of its deck, lit like a wall, the railing on it, its dark underside,
  // and below that, from far away, what lies on the other side
  if ( asked ) {
    float S = 0.01 + 2.0 * sig, lo = max( rb - S, 0.0 ), hi = rb + S, x0 = max( bx, 0.01 );
    // ( the share of the spread ray that meets the deck, of that the part that meets its edge, and the see-through railing above )
    float free = under / ( bx + mix( 10.0, 30.0, uFlow.z ) ), gap = 0.65 * max( min( hi, free ) - lo, 0.0 ) / ( hi - lo );
    float solid = max( min( hi, deck / x0 ) - max( lo, free ), 0.0 ) / ( hi - lo ), face = max( min( hi, deck / x0 ) - max( lo, under / x0 ), 0.0 ) / ( hi - lo );
    float all = min( 1.0 - gap, solid + 0.45 * max( min( hi, hTop / x0 ) - max( lo, deck / x0 ), 0.0 ) / ( hi - lo ) );
    float on = ( 1.0 - smoothstep( 0.9 * way, 1.1 * way + 1.0, bx ) ) * ( 1.0 - smoothstep( 0.6 * WATER_BRIDGE, 0.9 * WATER_BRIDGE, nb ) );
    float air = 1.0, air2 = 1.0;
#ifdef FOG_EXP2
    float fb = fogDensity * ( camDist + min( bx, 2000.0 ) ), f2 = fb + fogDensity * 250.0; air = exp( - fb * fb ); air2 = exp( - f2 * f2 );
#endif
    vec3 side = uQuay * ( ( sunCol * 0.6 * max( - dot( R.xz / max( rl, 1e-4 ), L.xz ), 0.0 ) + 0.5 * ( skyE + gndE ) ) * RECIPROCAL_PI + 0.7 * uAmb );
    // ( the rays that pass below the deck get to see the next stretch of the water, and mostly its banks )
    vec3 beyond = mix( haze, vec3( 0.17, 0.15, 0.12 ) * ( 0.5 * ( skyE + gndE ) * RECIPROCAL_PI + 0.7 * uAmb ), air2 );
    refl = refl * ( 1.0 - ( all + gap ) * on ) + ( beyond * gap + ( side * face + uQuay * 0.3 * gndE * RECIPROCAL_PI * ( all - face ) ) * air + haze * ( all * ( 1.0 - air ) ) ) * on;
  } else refl = mix( refl, refl * 0.28 + uQuay * 0.12 * ( skyE + gndE ) * RECIPROCAL_PI, 0.7 * smoothstep( 0.0, 0.8, cover ) );
#endif

  // the sun on the water: a Gaussian lobe as wide as the unseen slopes, broken into single facets near the camera
  vec3 spec = vec3( 0.0 );
  if ( sunCol.g > 1e-4 ) {
    vec3 H = normalize( L + V ); float hy = max( H.y, 0.12 );
    vec2 ds = - H.xz / hy - s;
    // ( the finest ripples are in no texture: without them the sun would lie on every wave near the camera as a smooth white patch )
    float vG = vU + micro( open, gust ), v = vG + WATER_FACET;
    float lobe = exp( - dot( ds, ds ) / ( 2.0 * v ) ) / ( 6.2832 * v );
    float px = sqrt( major * minor ), lvl = log2( max( 1.7 * px, WATER_GRAIN ) ), l0 = floor( lvl );
#if WATER_GLINT > 1
    float gl2 = mix( glint( p, ds, vG, l0, px ), glint( p, ds, vG, l0 + 1.0, px ), lvl - l0 );
#else
    float gl2 = glint( p, ds, vG, l0 + 1.0, px );
#endif
    lobe = mix( lobe, gl2, max( WATER_SPARK, 1.0 / ( 1.0 + major / 0.45 ) ) * ( 1.0 - 0.55 * uNight ) );      // far water keeps a share of its sparkle; under the moon the path is softer
    float Fh = 0.02 + 0.98 * pow( 1.0 - max( dot( V, H ), 0.0 ), 5.0 );
    float G = 1.0 / ( 1.0 + lambda( V.y, v ) + lambda( L.y, v ) );
    spec = sunCol * ( Fh * lobe * G * ( 1.0 - uVeil ) * ( 1.0 - 0.7 * uNight ) / ( 4.0 * max( V.y, 1e-3 ) * hy * hy * hy * hy ) );     // no glints from a sun behind cloud
    float sm = max( spec.r, max( spec.g, spec.b ) ); spec *= WATER_KNEE * ( 1.0 - exp( - sm / WATER_KNEE ) ) / max( sm, 1e-4 );      // bright, but in the colour of the sun: beyond this the picture would clip to white
  }

  // the body of the water: its own colour, lit from above
  vec3 body = bodyAt( d, open, pool, cover, sunCol * max( L.y, 0.0 ) * mix( 1.0, shadow, 0.5 ) * 0.9, skyE );

  gl_FragColor = vec4( body * ( 1.0 - F ) + refl * F + spec * shadow, 1.0 );
#ifdef WATER_DEBUG
  if ( WATER_DEBUG == 1 ) gl_FragColor.rgb = vec3( F );
  if ( WATER_DEBUG == 2 ) gl_FragColor.rgb = refl;
  if ( WATER_DEBUG == 3 ) gl_FragColor.rgb = N.xzy * 0.5 + 0.5;
  if ( WATER_DEBUG == 4 ) gl_FragColor.rgb = vec3( sqrt( vU ) * 5.0 );
  if ( WATER_DEBUG == 5 ) gl_FragColor.rgb = keep.yzw;
  if ( WATER_DEBUG == 6 ) gl_FragColor.rgb = body * 4.0;
  if ( WATER_DEBUG == 7 ) gl_FragColor.rgb = vec3( R.y, d / 30.0, W / 100.0 );
  if ( WATER_DEBUG == 8 ) gl_FragColor.rgb = vec3( g * 0.5 + 0.5, open );
  if ( WATER_DEBUG == 9 ) gl_FragColor.rgb = vec3( W / 100.0, d / 50.0, gl );
  if ( WATER_DEBUG == 11 ) gl_FragColor.rgb = dbg;
#if WATER_BANK > 0
  if ( WATER_DEBUG == 10 ) { uvec4 wq = texelFetch( uWalls, ivec2( clamp( p * uMapX.xy + 0.5, 0.0, 0.9999 ) * WATER_MAP ), 0 ); gl_FragColor.rgb = vec3( float( wq.r ) / 65535.0, float( wq.g ) / 65535.0, wq.a > 0u ? ( float( wq.a ) / 256.0 - 8.0 ) / 40.0 : 0.0 ); }
#endif
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// ------------------------------------------------------------------ lamps on the water
// The reflection of a small light in moving water is a long broken streak that runs from under the light towards the
// viewer. Each lamp gets one strip on the water, laid out in the vertex shader over just the stretch where waves of the
// local steepness can mirror it into the eye; the strip's pixels then ask the same wave field whether they do.
const LAMP_VERT = /* glsl */`
uniform vec4 uGeo; uniform float uFogK;
attribute vec4 aLamp;      // x, y, z of the light, how steep the waves are at the water in front of it ( rms, per axis )
attribute vec3 aCol;       // its colour times its strength
varying vec3 vWp; varying vec3 vLamp; varying vec3 vCol;
void main() {
  vec2 d = cameraPosition.xz - aLamp.xz; float D = length( d ), hc = max( cameraPosition.y - uGeo.x, 0.1 ), hl = max( aLamp.y - uGeo.x, 0.1 );
  vec2 dir = d / max( D, 1e-3 );
  // a tilt of a turns the ray by 2 a: the ends lie where the angles towards eye and light differ by that much
  float K = 2.0 * 2.7 * aLamp.w, x0 = 0.0, x1 = 0.0;
  for ( int i = 0; i < 2; i ++ ) {
    x0 = hc / tan( min( atan( hl, max( D - x0, 0.1 ) ) + K, 1.5 ) );
    x1 = hl / tan( min( atan( hc, max( D - x1, 0.1 ) ) + K, 1.5 ) );
  }
  float x = mix( min( x0, D ), max( D - x1, min( x0, D ) ), position.y );          // metres from the eye towards the light
  float w = 2.7 * aLamp.w * mix( hc, hl, clamp( x / max( D, 0.1 ), 0.0, 1.0 ) ) + 0.12;
  float far = uFogK * D, on = step( 1.5, D ) * step( D, 240.0 );
  vCol = aCol * exp( - far * far ) * ( 1.0 - smoothstep( 160.0, 240.0, D ) );
  vLamp = aLamp.xyz;
  vWp = vec3( cameraPosition.x - dir.x * x - dir.y * position.x * w, uGeo.x + 0.012, cameraPosition.z - dir.y * x + dir.x * position.x * w );
  gl_Position = on > 0.5 ? projectionMatrix * viewMatrix * vec4( vWp, 1.0 ) : vec4( 0.0, 0.0, 2.0, 1.0 );
}`;
const LAMP_FRAG = SEA + /* glsl */`
uniform float uNight;
varying vec3 vWp; varying vec3 vLamp; varying vec3 vCol;
#include <common>
void main() {
  vec3 V = cameraPosition - vWp; float camDist = length( V ); V /= camDist;
  vec2 p = vWp.xz, fx = dFdx( p ), fy = dFdy( p ); float f1 = dot( fx, fx ), f2 = dot( fy, fy );
  float major = sqrt( max( f1, f2 ) ) + 1e-5, minor = sqrt( min( f1, f2 ) ) + 1e-5;
  vec4 m = texture2D( uMap, p * uMapX.xy + 0.5 );
  float open, gust; vec4 amp = roughAt( p, max( m.r * m.r * 104.0 - 4.0, 0.0 ), m.g * m.g * 100.0, 0.0, open, gust );
  vec2 s = wave( uL[ 1 ], uPh[ 1 ], p ) * amp.y + wave( uL[ 2 ], uPh[ 2 ], p ) * amp.z + wave( uL[ 3 ], uPh[ 3 ], p ) * amp.w;
  float v = 0.5 * dot( amp * amp, 1.0 - keepAt( log2( major ), log2( max( minor, major / WATER_ANISO ) ) ) ) + 0.5 * micro( open, gust ) + 0.0012 * uRain + 0.0003;
  vec3 T = vLamp - vWp; float l2 = dot( T, T ); vec3 L = T / sqrt( l2 ), H = normalize( L + V ); float hy = max( H.y, 0.12 );
  vec2 ds = - H.xz / hy - s;
  float lobe = exp( - dot( ds, ds ) / ( 2.0 * v ) ) / ( 6.2832 * v );
  float F = 0.02 + 0.98 * pow( 1.0 - max( dot( V, H ), 0.0 ), 5.0 ), G = 1.0 / ( 1.0 + lambda( V.y, v ) + lambda( L.y, v ) );
  vec3 c = vCol * ( uNight * F * lobe * G / ( 4.0 * max( V.y, 1e-3 ) * hy * hy * hy * hy * l2 ) );
  float k = max( c.r, max( c.g, c.b ) ); if ( k < 0.002 ) discard;
  float cap = min( 1.1, 6.0 * F );      // a mirror image is never brighter than the light itself
  gl_FragColor = vec4( c * ( cap * ( 1.0 - exp( - k / cap ) ) / k ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// ------------------------------------------------------------------ boats
// What floats is mirrored without being drawn twice. Its side and its front are painted once into small pictures ( boatViews ),
// and its outline at the water is noted. Every boat gets a flat patch on the water, laid out in the vertex shader over just the
// stretch where its mirror image can lie. A pixel of the patch bends the view with the same waves as the water does and follows
// that ray to the outline, where the side view says how high the hull is, and on to the middle of the boat, for masts and cabins.
const FLOAT_RANGE = 120;           // metres; farther boats are a few pixels high and go without
const FLOAT_VERT = /* glsl */`
uniform vec4 uGeo;
attribute vec4 aBox;       // half the beam, height, half the length of this kind of boat; its middle, along its own axis
attribute float aSkin;     // which kind it is
varying vec3 vWp; varying vec4 vAt; varying vec4 vBox; varying vec4 vTint;
#include <common>
#include <fog_pars_vertex>
void main() {
  mat4 M = modelMatrix * instanceMatrix;
  vec3 k = vec3( length( M[ 0 ].xyz ), length( M[ 1 ].xyz ), length( M[ 2 ].xyz ) );
  vec2 bow = normalize( M[ 2 ].xz + vec2( 0.0, 1e-6 ) ), mid = M[ 3 ].xz + bow * ( aBox.w * k.z ), d = mid - cameraPosition.xz;
  vBox = vec4( aBox.xyz * k, aSkin ); vAt = vec4( mid, bow );
  float D = max( length( d ), 1e-3 ), H = max( cameraPosition.y - uGeo.x, 0.1 ); vec2 f = d / D, side = vec2( - f.y, f.x );
  float deep = abs( dot( bow, f ) ) * vBox.z + abs( dot( bow, side ) ) * vBox.x, wide = abs( dot( bow, side ) ) * vBox.z + abs( dot( bow, f ) ) * vBox.x;
  // from the place that mirrors the top of the boat ( waves carry it towards the viewer ) to its far side
  // ( seen from the eye it gets narrower towards the viewer, unless the boat is right beside him )
  float T = vBox.y, near = H / ( H + 1.6 * T + 0.3 ), x = mix( ( D - deep ) * near, D + deep, position.y ); bool slim = D > 3.0 * deep;
  float w = wide * ( slim ? mix( near, ( D + deep ) / ( D - deep ), position.y ) : 1.0 ) + 0.15 + 0.1 * T;
  vTint = vec4( instanceColor, 1.0 - smoothstep( WATER_RANGE * 0.5, WATER_RANGE, D ) );
  vWp = vec3( cameraPosition.x + f.x * x + side.x * position.x * w, uGeo.x + 0.012, cameraPosition.z + f.y * x + side.y * position.x * w );
  vec4 mvPosition = viewMatrix * vec4( vWp, 1.0 );
  gl_Position = vTint.a > 0.0 ? projectionMatrix * mvPosition : vec4( 0.0, 0.0, 2.0, 1.0 );
  #include <fog_vertex>
}`;
const FLOAT_FRAG = SEA + /* glsl */`
uniform float uNight; uniform vec3 uPlanarK; uniform vec3 uAmb; uniform mediump sampler2DArray uSkins;
uniform vec4 uPlan[ 4 * WATER_KINDS ];      // the outline of every kind at the water: 16 half widths from stern to bow, as shares of the beam
varying vec3 vWp;
varying vec4 vAt;          // the middle of the boat ( x, z ) and where its bow points
varying vec4 vBox;         // half its beam, its height above the water, half its length; its kind: two pictures, side and front, and an outline
varying vec4 vTint;        // its colour; how much of it the distance leaves
#include <common>
#include <packing>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ];
#endif
` + BODY + /* glsl */`
// a level ray from o along d through a box of these half sizes: how far it has gone where it comes in and where it leaves
vec2 through( vec2 o, vec2 d, vec2 h ) {
  vec2 iv = 1.0 / mix( min( d, vec2( - 1e-3 ) ), max( d, vec2( 1e-3 ) ), step( 0.0, d ) );
  vec2 a = ( - h - o ) * iv, b = ( h - o ) * iv, n = min( a, b ), f = max( a, b );
  return vec2( max( max( n.x, n.y ), 0.0 ), min( f.x, f.y ) );
}
// half the width of the hull at the water, z metres before its middle
float plan( float z ) {
  float x = clamp( z / vBox.z * 0.5 + 0.5, 0.0, 1.0 ) * 15.0; int i = int( min( x, 14.0 ) ), k = int( vBox.w + 0.5 ) * 16 + i;
  return mix( uPlan[ k >> 2 ][ k & 3 ], uPlan[ ( k + 1 ) >> 2 ][ ( k + 1 ) & 3 ], x - float( i ) ) * vBox.x;
}
void main() {
  vec3 V = cameraPosition - vWp; float camDist = length( V ); V /= camDist; float vh = max( length( V.xz ), 1e-4 );
  vec2 p = vWp.xz, fx = dFdx( p ), fy = dFdy( p ); float f1 = dot( fx, fx ), f2 = dot( fy, fy );
  float major = sqrt( max( f1, f2 ) ) + 1e-5, minor = sqrt( min( f1, f2 ) ) + 1e-5;
  vec2 bow = vAt.zw, beam = vec2( bow.y, - bow.x ), q = p - vAt.xy, o = vec2( dot( q, beam ), dot( q, bow ) );
  // most of the patch cannot see the boat, whatever the waves do: ask the unbent ray first
  vec2 d0 = - V.xz / vh; vec2 w = through( o, vec2( dot( d0, beam ), dot( d0, bow ) ), vBox.xz + 0.15 + 0.1 * vBox.y );
  if ( w.y <= w.x || w.x * max( V.y / vh - 0.2, 0.02 ) > vBox.y + 0.1 ) discard;

  // the same waves as in the water around it
  vec4 m = textureLod( uMap, p * uMapX.xy + 0.5, 0.0 );
  float d = max( m.r * m.r * 104.0 - 4.0, 0.0 ), open, gust; vec4 amp = roughAt( p, d, m.g * m.g * 100.0, 0.0, open, gust );
  vec2 ex = fx * exp2( - WATER_SHARP ), ey = fy * exp2( - WATER_SHARP );
  vec2 s = waveG( uL[ 1 ], uPh[ 1 ], p, ex, ey ) * amp.y + waveG( uL[ 2 ], uPh[ 2 ], p, ex, ey ) * amp.z + waveG( uL[ 3 ], uPh[ 3 ], p, ex, ey ) * amp.w;
  vec4 keep = keepAt( log2( major ), log2( max( minor, major / WATER_ANISO ) ) );
  float vU = 0.5 * dot( amp * amp, 1.0 - keep ) + 0.0012 * uRain + 0.0004 * uWet + 0.00002, sig = sqrt( vU );
  vec2 sEye = s - V.xz / vh * ( 0.6 * vU * vh / ( V.y + 0.8 * sig * vh + 1e-4 ) );
  vec3 N = normalize( vec3( - sEye.x, 1.0, - sEye.y ) );
  float F = 0.02 + 0.98 * pow( 1.0 - max( dot( N, V ), 0.015 ), 5.0 );
  vec3 R = reflect( - V, N ); R.y = abs( R.y ) + 0.02; float rl = max( length( R.xz ), 1e-4 ), el = R.y / rl;
  vec2 dr = R.xz / rl, di = vec2( dot( dr, beam ), dot( dr, bow ) );
  w = through( o, di, vBox.xz ); if ( w.y <= w.x ) discard;

  // the hull: on through the box until the ray is inside the outline of the boat
  float st = ( w.y - w.x ) / 6.0, t = w.x, f = abs( o.x + di.x * t ) - plan( o.y + di.y * t ), t0 = t, near = f; bool hit = f <= 0.0;
  for ( int i = 0; i < 6 && ! hit; i ++ ) {
    float g = abs( o.x + di.x * ( t + st ) ) - plan( o.y + di.y * ( t + st ) );
    if ( g <= 0.0 ) { t0 = t + st * f / max( f - g, 1e-4 ); hit = true; }
    t += st; f = g; if ( ! hit && g < near ) { near = g; t0 = t; }
  }
  // what stands higher, in the middle: from the side while the ray crosses the middle plane, from the front if it goes along the boat
  float tc = - o.x / ( abs( di.x ) < 1e-3 ? 1e-3 : di.x ); bool cross = tc >= w.x && tc <= w.y; float t1 = cross ? tc : mix( t0, w.y, 0.4 );
  float soft = 2.0 * sig * t0 + minor * ( camDist + t0 ) / camDist, lod = clamp( log2( soft / max( 2.0 * vBox.z / WATER_SKIN.x, vBox.y / WATER_SKIN.y ) ), 0.0, 4.0 );
  // ( the waves too small to see spread a ray over heights h - S .. h + S: the share of it below the top, and where that is in the picture )
  vec2 ht = el * vec2( t0, t1 ), S = 0.02 + 2.0 * sig * vec2( t0, t1 ), hl = max( ht - S, 0.0 ), hh = min( ht + S, vBox.yy ), part = clamp( ( hh - hl ) / ( ht + S - hl ), 0.0, 1.0 ), at2 = clamp( 0.5 * ( hl + hh ) / vBox.y, 0.0, 1.0 );
  vec4 a = textureLod( uSkins, vec3( ( o.y + di.y * t0 ) / ( 2.0 * vBox.z ) + 0.5, at2.x, 2.0 * vBox.w ), lod );
  vec4 b = textureLod( uSkins, vec3( cross ? ( o.y + di.y * t1 ) / ( 2.0 * vBox.z ) + 0.5 : ( o.x + di.x * t1 ) / ( 2.0 * vBox.x ) + 0.5, at2.y, 2.0 * vBox.w + ( cross ? 0.0 : 1.0 ) ), lod );
  float ca = min( 2.0 * a.a, 1.0 ) * part.x * ( hit ? 1.0 : 1.0 - smoothstep( 0.0, 0.04 + soft, near ) ), cb = cross || hit ? min( 2.0 * b.a, 1.0 ) * part.y * ( 1.0 - ca ) : 0.0, cov = ca + cb;
  float alpha = cov * vTint.a * ( 1.0 - uPlanarK.z );
  if ( alpha < 0.01 ) discard;
  vec3 pa = a.rgb / max( min( 2.0 * a.a, 1.0 ), 0.02 ), pb = b.rgb / max( min( 2.0 * b.a, 1.0 ), 0.02 );
  vec3 col = ( pa * pa * ca + pb * pb * cb ) / cov * vTint.rgb;
  float lit = ( max( 2.0 * a.a - 1.0, 0.0 ) * ca + max( 2.0 * b.a - 1.0, 0.0 ) * cb ) / cov;

  vec3 L = vec3( 0.0, 1.0, 0.0 ), sunCol = vec3( 0.0 ), skyE = ambientLightColor, gndE = ambientLightColor; float shadow = 1.0;
  float z0 = o.y + di.y * t0, turn = ( plan( z0 + 0.04 * vBox.z ) - plan( z0 - 0.04 * vBox.z ) ) / ( 0.08 * vBox.z );
  vec2 n = hit ? normalize( beam * sign( o.x + di.x * t0 ) - bow * turn ) : - sign( di.x ) * beam;      // the side of the hull that is seen
#if NUM_DIR_LIGHTS > 0
  L = inverseTransformDirection( directionalLights[ 0 ].direction, viewMatrix ); sunCol = directionalLights[ 0 ].color;
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
  // ( in the shade or not: asked on the boat itself, just off its side )
  DirectionalLightShadow ds = directionalLightShadows[ 0 ]; vec2 at = p + dr * t0 + n * 0.25;
  if ( receiveShadow ) shadow = getShadow( directionalShadowMap[ 0 ], ds.shadowMapSize, ds.shadowIntensity, ds.shadowBias, ds.shadowRadius, directionalShadowMatrix[ 0 ] * vec4( at.x, uGeo.x + max( el * t0, 0.3 ), at.y, 1.0 ) );
#endif
#endif
#if NUM_HEMI_LIGHTS > 0
  skyE += hemisphereLights[ 0 ].skyColor; gndE += hemisphereLights[ 0 ].groundColor;
#endif
  vec3 boat = col * ( ( sunCol * ( max( dot( n, L.xz ), 0.0 ) * shadow ) + 0.5 * ( skyE + gndE ) ) * RECIPROCAL_PI + uAmb ) + vec3( 1.0, 0.82, 0.55 ) * ( 1.4 * lit * ( 0.04 + uNight ) );
  // ( right beside the hull the boat hides half of the sky from the water )
  vec3 body = bodyAt( d, open, 0.0, 0.0, sunCol * max( L.y, 0.0 ) * mix( 1.0, shadow, 0.5 ) * 0.9, skyE ) * mix( 0.55, 1.0, smoothstep( 0.0, 1.6, t0 ) );
  gl_FragColor = vec4( body * ( 1.0 - F ) + boat * F, alpha );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;
const SKIN = [128, 64];
/** The mean colour of a picture, scene-linear ( a boat's material may carry one ). */
function meanOf(tex) {
  const im = tex && tex.image; if (!im || !im.width) return [1, 1, 1];
  try {
    const c = document.createElement('canvas'); c.width = c.height = 8; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0, 8, 8);
    const d = g.getImageData(0, 0, 8, 8).data, m = [0, 0, 0]; for (let i = 0; i < 64; i++) for (let k = 0; k < 3; k++) m[k] += Math.pow(d[i * 4 + k] / 255, 2.2) / 64; return m;
  } catch (e) { return [0.4, 0.4, 0.4]; }
}
/**
 * The side and the front of something that floats, painted into two layers of the texture: colour ( square root ) times coverage,
 * and in the alpha channel half the coverage plus, where a part shines at night, up to the other half. Only what is above the water.
 * parts: [{ geo, m, color }], m brings the geometry into the boat's own axes ( x across, y up from the water, z along ).
 * plan gets the outline at the water: 16 half widths from stern to bow, as shares of the beam. Returns the box the pictures
 * cover: half the beam, height, half the length, middle along z; null if nothing shows.
 */
function boatViews(parts, out, plan) {
  const [W, H] = SKIN, SS = 3, sw = W * SS, sh = H * SS, v = new THREE.Vector3(), T = [], t = new Float32Array(9);
  let z0 = 1e9, z1 = -1e9, top = 0, beam = 0.2;
  for (const { geo, m, color } of parts) {
    const p = geo.attributes.position, c = geo.attributes.color, l = geo.attributes.aLit, ix = geo.index, n = ix ? ix.count : p.count, X = new Float32Array(p.count * 3);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(m); X[i * 3] = v.x; X[i * 3 + 1] = v.y; X[i * 3 + 2] = v.z; if (v.y > 0) { z0 = Math.min(z0, v.z); z1 = Math.max(z1, v.z); top = Math.max(top, v.y); } }
    T.push({ X, n, id: k => ix ? ix.getX(k) : k, rgb: (i, k) => (c ? c.getComponent(i, k) : 1) * color[k], lit: i => l ? l.getX(i) : 0 });
  }
  if (!(top > 0.05) || !(z1 > z0)) return null;
  const low = Math.max(0.35 * top, Math.min(top, 1)); for (const { X } of T) for (let i = 0; i < X.length; i += 3) if (X[i + 1] <= low) beam = Math.max(beam, Math.abs(X[i]));
  const mid = (z0 + z1) / 2, hl = (z1 - z0) / 2 * W / (W - 4), hb = beam * W / (W - 4), hi = top * H / (H - 2), D = new Float32Array(sw * sh), C = new Float32Array(sw * sh * 4);
  // u: the axis that runs across the picture ( its middle, its half width ), w: the one that points at the viewer
  const view = (u, w, from, half, px) => {
    D.fill(-1e9);
    for (const { X, n, id, rgb, lit } of T) for (let k = 0; k + 2 < n; k += 3) {
      const a = id(k), b = id(k + 1), c = id(k + 2), q = [a, b, c]; if (X[a * 3 + 1] <= 0 && X[b * 3 + 1] <= 0 && X[c * 3 + 1] <= 0) continue;
      for (let j = 0; j < 3; j++) { t[j * 3] = ((X[q[j] * 3 + u] - from) / (2 * half) + 0.5) * sw; t[j * 3 + 1] = X[q[j] * 3 + 1] / hi * sh; t[j * 3 + 2] = X[q[j] * 3 + w]; }
      const area = (t[3] - t[0]) * (t[7] - t[1]) - (t[6] - t[0]) * (t[4] - t[1]); if (Math.abs(area) < 1e-6) continue;
      const i0 = Math.max(0, Math.floor(Math.min(t[0], t[3], t[6]))), i1 = Math.min(sw - 1, Math.ceil(Math.max(t[0], t[3], t[6]))), j0 = Math.max(0, Math.floor(Math.min(t[1], t[4], t[7]))), j1 = Math.min(sh - 1, Math.ceil(Math.max(t[1], t[4], t[7])));
      const r0 = (rgb(a, 0) + rgb(b, 0) + rgb(c, 0)) / 3, g0 = (rgb(a, 1) + rgb(b, 1) + rgb(c, 1)) / 3, b0 = (rgb(a, 2) + rgb(b, 2) + rgb(c, 2)) / 3, l0 = (lit(a) + lit(b) + lit(c)) / 3;
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
        const x = i + 0.5, y = j + 0.5, e = ((t[3] - x) * (t[7] - y) - (t[6] - x) * (t[4] - y)) / area, f = ((t[6] - x) * (t[1] - y) - (t[0] - x) * (t[7] - y)) / area, r = 1 - e - f;
        if (e < 0 || f < 0 || r < 0) continue; const z = e * t[2] + f * t[5] + r * t[8], s = j * sw + i; if (z <= D[s]) continue;
        D[s] = z; C[s * 4] = r0; C[s * 4 + 1] = g0; C[s * 4 + 2] = b0; C[s * 4 + 3] = l0;
      }
    }
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
      let n = 0, r = 0, g = 0, b = 0, l = 0;
      for (let y = 0; y < SS; y++) for (let x = 0; x < SS; x++) { const s = (j * SS + y) * sw + i * SS + x; if (D[s] > -1e8) { n++; r += C[s * 4]; g += C[s * 4 + 1]; b += C[s * 4 + 2]; l += C[s * 4 + 3]; } }
      const cov = n / (SS * SS), e = (j * W + i) * 4, k = 255 * cov; if (!n) continue;
      px[e] = k * Math.sqrt(Math.min(1, r / n)); px[e + 1] = k * Math.sqrt(Math.min(1, g / n)); px[e + 2] = k * Math.sqrt(Math.min(1, b / n)); px[e + 3] = 127.5 * cov * (1 + Math.min(1, l / n));
    }
  };
  view(0, 2, 0, hb, out.subarray(W * H * 4)); view(2, 0, mid, hl, out);          // ( the side last: what it leaves in D is the outline )
  const rows = Math.max(1, Math.min(sh, Math.ceil(0.25 / hi * sh)));
  for (let k = 0; k < 16; k++) {
    let w = 0, n = 0; for (let i = Math.max(0, Math.round((k - 0.4) / 15 * sw)); i < Math.min(sw, (k + 0.4) / 15 * sw); i++) { let x = 0; for (let j = 0; j < rows; j++) x = Math.max(x, D[j * sw + i]); w += x; n++; }
    plan[k] = n ? Math.min(1, w / n / hb) : 0;
  }
  return [hb, hi, hl, mid];
}
/** The same for a houseboat, a box one unit wide, high and long to each side: planks in the boat's colour, a dark foot, windows. */
function houseViews(out, plan) {
  const [W, H] = SKIN;
  for (let v = 0; v < 2; v++) for (let j = 0; j < H - 2; j++) for (let i = 2; i < W - 2; i++) {
    const f = j / (H - 2), bay = (i - 2) / (W - 4) * (v ? 2 : 7) % 1, e = ((v * H + j) * W + i) * 4, c = f < 0.14 ? 0.3 : f > 0.42 && f < 0.74 && bay > 0.26 && bay < 0.74 ? 0.32 : f > 0.94 ? 0.6 : 0.85;
    out[e] = out[e + 1] = out[e + 2] = 255 * c; out[e + 3] = 127.5;
  }
  plan.fill(W / (W - 4) > 1 ? (W - 4) / W : 1); plan[0] = plan[15] = 0.5;
  return [W / (W - 4), H / (H - 2), W / (W - 4), 0];
}

// ------------------------------------------------------------------ a tower
// The one landmark that is high enough to stand in the water of a whole river: its outline, from the front, at 16 heights.
// models: the district's landmark models, in place ( userData.height ). Returns null when none of them is high enough.
function towerOf(models, wy) {
  let it = null; for (const m of models || []) { const h = (m.userData && m.userData.height) || 0; if (h >= TOWER_MIN && !(it && it.userData.height >= h)) it = m; }
  if (!it) return null;
  it.updateMatrixWorld(true); const H = it.userData.height, W = new Float32Array(32), back = it.matrixWorld.clone().invert(), M = new THREE.Matrix4(), v = new THREE.Vector3(), mats = new Map();
  for (let k = 0; k < 16; k++) W[k * 2 + 1] = 1e9;
  it.traverse(q => {
    if (!q.isMesh || q.isInstancedMesh) return; const p = q.geometry.attributes.position, ix = q.geometry.index, n = ix ? ix.count : p.count, X = new Float32Array(p.count * 2); let area = 0; M.multiplyMatrices(back, q.matrixWorld);
    for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i).applyMatrix4(M); X[i * 2] = v.x; X[i * 2 + 1] = v.y; }
    for (let k = 0; k + 2 < n; k += 3) {
      const a = 2 * (ix ? ix.getX(k) : k), b = 2 * (ix ? ix.getX(k + 1) : k + 1), c = 2 * (ix ? ix.getX(k + 2) : k + 2), ya = X[a + 1], yb = X[b + 1], yc = X[c + 1];
      area += Math.abs((X[b] - X[a]) * (yc - ya) - (X[c] - X[a]) * (yb - ya));
      for (let l = Math.max(0, Math.ceil(Math.min(ya, yb, yc) / H * 15)), l1 = Math.min(15, Math.floor(Math.max(ya, yb, yc) / H * 15)); l <= l1; l++) {
        const y = l / 15 * H; let x0 = 1e9, x1 = -1e9;
        for (const [e, f] of [[a, b], [b, c], [c, a]]) if ((X[e + 1] <= y) !== (X[f + 1] <= y)) { const x = X[e] + (X[f] - X[e]) * (y - X[e + 1]) / (X[f + 1] - X[e + 1]); x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
        if (x1 < x0) continue; W[l * 2] = Math.max(W[l * 2], -x0, x1); W[l * 2 + 1] = Math.min(W[l * 2 + 1], x0 * x1 <= 0 ? 0 : Math.min(Math.abs(x0), Math.abs(x1)));
      }
    }
    const m = [].concat(q.material)[0]; if (m && m.color) mats.set(m, (mats.get(m) || 0) + area);
  });
  for (let k = 0; k < 16; k++) if (!(W[k * 2 + 1] < 0.9 * W[k * 2])) W[k * 2 + 1] = 0;
  const col = new THREE.Vector3(), glow = new THREE.Vector3(), list = [...mats]; let sum = 0; for (const [m, a] of list) { const k = m.map ? meanOf(m.map) : [1, 1, 1]; col.x += a * m.color.r * k[0]; col.y += a * m.color.g * k[1]; col.z += a * m.color.b * k[2]; sum += a; } col.divideScalar(sum || 1);
  const y = it.position.y - wy;
  // the light it gives at night is asked for in every frame: its materials know it
  return { at: new THREE.Vector4(it.position.x, it.position.z, H + y, 0.75), W, col, glow, shine() { glow.set(0, 0, 0); for (const [m, a] of list) if (m.emissive) { const k = 0.6 * a * m.emissiveIntensity / (sum || 1); glow.x += k * m.emissive.r; glow.y += k * m.emissive.g; glow.z += k * m.emissive.b; } } };
}

// ------------------------------------------------------------------ the foot of the quay walls
// Stone that the water keeps wet is dark, with an uneven upper edge; the water itself laps at it. Only darkens what it lies on.
const SHORE_VERT = /* glsl */`
attribute float aLen; varying vec2 vAt;
uniform vec4 uGeo;
#include <common>
#include <fog_pars_vertex>
void main() {
  vAt = vec2( aLen, position.y - uGeo.x );
  vec4 mvPosition = viewMatrix * vec4( position, 1.0 ); gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const SHORE_FRAG = /* glsl */`
uniform float uT; varying vec2 vAt;
#include <common>
#include <fog_pars_fragment>
void main() {
  float a = vAt.x, pix = fwidth( a ), n = sin( a * 0.83 + 1.9 * sin( a * 0.21 ) ) * 0.05 + sin( a * 3.1 + 2.0 * sin( a * 0.9 ) ) * 0.025 * smoothstep( 1.0, 0.3, pix );
  float h = vAt.y - 0.018 * sin( uT * 1.1 + a * 0.6 ) - 0.01 * sin( uT * 2.3 - a * 1.7 ), mark = 0.3 + n;
  float damp = smoothstep( mark + 0.14, mark - 0.04, h ), weed = smoothstep( 0.5 * mark + 0.05, 0.5 * mark - 0.05, h );
  gl_FragColor = vec4( vec3( 0.006, 0.009, 0.004 ), 0.42 * damp + 0.4 * weed );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <fog_fragment>
}`;

// ------------------------------------------------------------------ the material
export function makeWater(o) {
  const U = o.U || { uT: { value: 0 }, uNight: { value: 0 }, uWet: { value: 0 } };
  let Qy = QUALITY[o.quality] || QUALITY.medium;
  const map = bankMap(o, Qy.map, !!Qy.planar, !!Qy.bank);
  if (!map.wet) Qy = { ...Qy, n: 256, map: map.N, bank: 0, planar: 0 };        // at most a basin or two at street level: no banks to mirror
  const lay = LAYERS[Qy.n], wave = waveTexture(Qy.n, Qy.aniso);
  const tint = new THREE.Color(o.color ?? 0x25322d);
  const wind = Math.atan2(o.wind ? o.wind[1] : 0.33, o.wind ? o.wind[0] : 0.94);
  const v4 = () => [0, 1, 2, 3].map(() => new THREE.Vector4());
  const uniforms = {
    ...THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]),
    uT: U.uT, uNight: U.uNight, uWet: U.uWet, uRain: { value: 0 }, uVeil: { value: 0 },
    uWave: { value: wave.tex }, uMap: { value: map.tex }, uWalls: { value: map.walls || null }, envMap: { value: null },
    uL: { value: v4() }, uPh: { value: v4() }, uLod: { value: new THREE.Vector4() }, uAmp: { value: new THREE.Vector4(...SLOPE) },
    uFit: { value: new THREE.Vector2(wave.fit[0], wave.fit[1]) },
    uMapX: { value: new THREE.Vector4(map.scale[0], map.scale[1], map.fronts ? map.fronts.row : 3, map.river ? 1 / RIVER_UNIT : 1 / 16) },
    uGeo: { value: new THREE.Vector4(o.waterY ?? -1, Math.max(0.3, -(o.waterY ?? -1)), map.fronts ? map.fronts.back : 9, map.fronts ? map.fronts.high : 0) },
    uFlow: { value: new THREE.Vector4(map.river ? map.river[0] : 1, map.river ? map.river[1] : 0, map.river ? 1 : 0, wind) },
    uDeep: { value: tint.clone().multiplyScalar(K_DEEP) }, uBank: { value: tint.clone().multiplyScalar(K_BANK).add(new THREE.Color(0.012, 0.016, 0.006)) },
    uQuay: { value: new THREE.Color(o.quay ?? 0x6f6a62).multiplyScalar(0.7) }, uFronts: { value: map.fronts ? map.fronts.tex : null }, uRow: { value: new THREE.Vector4(...(map.fronts ? map.fronts.mean : [0.25, 0.2, 0.16]), map.fronts ? map.fronts.share : 0) },
    uSkyZ: { value: new THREE.Color(0.11, 0.24, 0.6) }, uSkyH: { value: new THREE.Color(0.6, 0.68, 0.8) }, uHaze: { value: new THREE.Color(0.6, 0.68, 0.8) }, uHazeGold: { value: new THREE.Color() }, uHazeSun: { value: new THREE.Vector4() }, uAmb: { value: new THREE.Vector3(0.13, 0.16, 0.19) },
    uPlanar: { value: null }, uPlanarM: { value: new THREE.Matrix4() }, uPlanarK: { value: new THREE.Vector3(1, 5, 0) },
  };
  const tower = map.wet ? towerOf(o.models, o.waterY ?? -1) : null; if (tower) { uniforms.uTower = { value: tower.at }; uniforms.uTowerW = { value: tower.W }; uniforms.uTowerCol = { value: tower.col }; uniforms.uTowerGlow = { value: tower.glow }; }
  const om = [], dr = [];
  lay.forEach((l, i) => {
    const a = wind + l.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    uniforms.uL.value[i].set(c / l.S, s / l.S, c, s);
    uniforms.uLod.value.setComponent(i, Math.log2(Qy.n / l.S));
    om.push(SPEED * Math.sqrt(9.81 * TAU / (l.S / (Qy.n >= 512 ? 15 : 10))));          // angular frequency of the layer's main wave (deep water)
    const fl = map.river ? 0.55 : 0;                                                   // a river carries every layer along
    dr.push([(DRIFT[i] * c + fl * (map.river ? map.river[0] : 0)), (DRIFT[i] * s + fl * (map.river ? map.river[1] : 0)), c / l.S, s / l.S]);
  });
  const vec = a => `vec${a.length}( ${a.map(v => v.toFixed(4)).join(', ')} )`;
  const sea = { WATER_LAYERS: Qy.layers, WATER_ANISO: Qy.aniso.toFixed(1), WATER_MICRO: MICRO, WATER_CALM: vec(CALM), WATER_RIVER: vec(RIVER), WATER_SHARP: SHARP.toFixed(2) };        // what the shaders that share the wave field agree on
  const material = new THREE.ShaderMaterial({
    name: 'CityWater', uniforms, vertexShader: VERT, fragmentShader: FRAG, lights: true, fog: true,
    defines: { ...sea, WATER_BANK: Qy.bank, WATER_GLINT: Qy.glint, WATER_RINGS: Qy.rings, WATER_PLANAR: Qy.planar, WATER_FACET: FACET, WATER_SPARK: SPARK, WATER_GRAIN: GRAIN, WATER_KNEE: KNEE.toFixed(1), WATER_MAP: Qy.map.toFixed(1), WATER_FAR: map.far.toFixed(1), WATER_BRIDGE: BRIDGE_FAR.toFixed(1), WATER_TOWER: tower ? 1 : 0, ...(o.debug ? { WATER_DEBUG: o.debug } : {}) },
  });
  material.envMap = null; material.envMapRotation = new THREE.Euler();
  let lampMesh = null, shoreMesh = null, hulls = null;

  // ---- the mirror pass ('high'): once per frame, when the first water mesh is about to be drawn
  const wy = o.waterY ?? -1;
  const PL = Qy.planar ? {
    on: o.planar !== false, done: false, busy: false, atmo: null, rt: null, cam: new THREE.PerspectiveCamera(), for: null, k: 0, vis: 0, t: 0, last: -1, runs: 0,
    eye: new THREE.Vector3(), at: new THREE.Vector3(), rot: new THREE.Matrix4(), plane: new THREE.Plane(), clip: new THREE.Vector4(), q: new THREE.Vector4(),
    vp: new THREE.Vector4(), clear: new THREE.Color(), up: new THREE.Vector3(0, 1, 0),
  } : null;
  // Can water be in the picture? Rays fan out from the camera over the coarse map. A stretch of water that begins q metres
  // away and is `run` metres long shows only if the eye, h above the street, looks over its quay edge onto it: the first
  // water it can see lies q (h + w) / h away (w: how far the water lies below the street), so it takes q w / h < run.
  // Houses in between are not known here and only hide more; the search errs on the side of drawing the pass.
  const seen = camera => {
    const m = camera.matrixWorld.elements, pe = camera.projectionMatrix.elements, ex = m[12], ez = m[14];
    const fx = -m[8], fz = -m[10], flat = Math.hypot(fx, fz), tv = 1 / pe[5];
    if (Math.atan2(-m[9], flat) - Math.atan(tv) > 0.05) return false;                    // looking up: nothing below the horizon is in the picture
    // on the ground the picture is as wide as its lowest corners point; they turn outwards as the camera tilts down
    const reach = flat + tv * Math.min(0, -m[9]), all = reach < 0.25 / pe[0];
    const half = all ? Math.PI : Math.atan(1 / (pe[0] * reach)) + 0.15, yaw = Math.atan2(fz, fx), n = all ? 48 : 33;
    const k = Math.max(-wy, 0.05) / Math.max(m[13], 0.3), st = map.step, ms = map.ms, mask = map.mask;
    for (let r = 0; r < n; r++) {
      const a = yaw + (all ? r / n * TAU : (r / (n - 1) * 2 - 1) * half), dx = Math.cos(a), dz = Math.sin(a);
      let q = -1;
      for (let s = 0; s <= MIRROR_RANGE; s += st) {
        const i = Math.floor((ex + dx * s + map.hx) * map.mx), j = Math.floor((ez + dz * s + map.hz) * map.mz);
        if (i >= 0 && j >= 0 && i < ms && j < ms && mask[j * ms + i] === 1) { if (q < 0) q = s; }
        else if (q >= 0) { if (q * k < s - q + 2 * st) return true; q = -1; }
      }
      if (q >= 0 && q * k < MIRROR_RANGE - q + 2 * st) return true;
    }
    return false;
  };
  if (PL) material.onBeforeRender = (renderer, scene, camera) => {
    if (PL.busy) return;
    // the picture belongs to one camera: any other pass of the frame (and a camera without perspective) goes without it
    if (PL.done || !camera.isPerspectiveCamera) { uniforms.uPlanarK.value.z = PL.done && camera === PL.for ? PL.k : 0; return; }
    PL.done = true; PL.for = camera; PL.k = 0; uniforms.uPlanarK.value.z = 0;
    const eye = PL.eye.setFromMatrixPosition(camera.matrixWorld), level = wy + MIRROR_LIFT, above = eye.y >= level + 0.05;
    // wanted while water can be seen; `vis` follows over MIRROR_FADE seconds (at once when the clock stands still: a still picture)
    const want = PL.on && above && seen(camera), dt = PL.last < 0 ? 0 : Math.min(0.1, PL.t - PL.last); PL.last = PL.t;
    PL.vis = !above ? 0 : dt > 0 ? Math.min(1, Math.max(0, PL.vis + (want ? dt : -dt) / MIRROR_FADE)) : want ? 1 : 0;
    if (PL.vis <= 0) return;
    renderer.getCurrentViewport(PL.vp);
    const w = Math.max(32, Math.round(PL.vp.z * MIRROR_SCALE)), h = Math.max(32, Math.round(PL.vp.w * MIRROR_SCALE));
    if (!PL.rt) {
      // (half floats keep the light of the scene as it is; a device that cannot draw into them gets 8 bits, which clip the brightest parts)
      const ext = renderer.extensions, type = ext.has('EXT_color_buffer_half_float') || ext.has('EXT_color_buffer_float') ? THREE.HalfFloatType : THREE.UnsignedByteType;
      PL.rt = new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: true, stencilBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter });
      PL.rt.texture.name = 'CityWater.mirror'; uniforms.uPlanar.value = PL.rt.texture;
    } else if (PL.rt.width !== w || PL.rt.height !== h) PL.rt.setSize(w, h);
    // the camera mirrored in the water (the way three's Reflector does it), cut off at the surface by its near plane
    const cam = PL.cam, pm = cam.projectionMatrix, e = pm.elements, c = PL.clip, q = PL.q;
    PL.rot.extractRotation(camera.matrixWorld);
    PL.at.set(0, 0, -1).applyMatrix4(PL.rot).add(eye); PL.at.y = 2 * level - PL.at.y;
    cam.up.set(0, 1, 0).applyMatrix4(PL.rot); cam.up.y = -cam.up.y;
    cam.position.set(eye.x, 2 * level - eye.y, eye.z); cam.lookAt(PL.at); cam.updateMatrixWorld();
    cam.layers.mask = camera.layers.mask; pm.copy(camera.projectionMatrix);
    uniforms.uPlanarM.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(pm).multiply(cam.matrixWorldInverse);
    PL.plane.set(PL.up, -level).applyMatrix4(cam.matrixWorldInverse);
    c.set(PL.plane.normal.x, PL.plane.normal.y, PL.plane.normal.z, PL.plane.constant);
    q.set((Math.sign(c.x) + e[8]) / e[0], (Math.sign(c.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14]);
    c.multiplyScalar(2 / c.dot(q)); e[2] = c.x; e[6] = c.y; e[10] = c.z + 1; e[14] = c.w;
    cam.projectionMatrixInverse.copy(pm).invert();
    // draw: no sky (the water takes it from the environment map), no rain streaks, no new shadow maps, fog in scene-linear colour
    const A = PL.atmo, haze = scene.fog && A && A.linearFog && A.fog === scene.fog, lampsWas = lampMesh && lampMesh.visible, hullsWas = hulls && hulls.visible, dome = A && A.dome, rain = A && A.rain, domeWas = dome && dome.visible, rainWas = rain && rain.visible;
    const rt0 = renderer.getRenderTarget(), xr0 = renderer.xr.enabled, sh0 = renderer.shadowMap.autoUpdate, sn0 = renderer.shadowMap.needsUpdate, ar0 = renderer.info.autoReset, ac0 = renderer.autoClear, bg0 = scene.background, ca0 = renderer.getClearAlpha();
    renderer.getClearColor(PL.clear);
    if (haze) A.linearFog(true);
    if (dome) dome.visible = false; if (rain) rain.visible = false; if (lampMesh) lampMesh.visible = false; if (hulls) hulls.visible = false;
    PL.busy = true; material.visible = false; scene.background = null;
    renderer.xr.enabled = false; renderer.shadowMap.autoUpdate = false; renderer.shadowMap.needsUpdate = false; renderer.info.autoReset = false; renderer.autoClear = true;
    let drawn = false;
    try { renderer.setClearColor(0x000000, 0); renderer.setRenderTarget(PL.rt); renderer.render(scene, cam); drawn = true; }
    catch (err) { PL.on = false; PL.vis = 0; console.warn('city_water: the mirror pass failed and is switched off', err); }
    finally {           // whatever happened in there, the frame that is being drawn gets its own state back
      renderer.setRenderTarget(rt0); renderer.setClearColor(PL.clear, ca0);
      renderer.xr.enabled = xr0; renderer.shadowMap.autoUpdate = sh0; renderer.shadowMap.needsUpdate = sn0; renderer.info.autoReset = ar0; renderer.autoClear = ac0;
      scene.background = bg0; material.visible = true; PL.busy = false;
      if (dome) dome.visible = domeWas; if (rain) rain.visible = rainWas; if (lampMesh) lampMesh.visible = lampsWas; if (hulls) hulls.visible = hullsWas;
      if (haze) A.linearFog(false);
    }
    if (!drawn) return;
    PL.runs++;
    PL.k = PL.vis * PL.vis * (3 - 2 * PL.vis);
    uniforms.uPlanarK.value.set(h * camera.projectionMatrix.elements[5] * 0.5, Math.max(0, Math.floor(Math.log2(Math.min(w, h))) - 3), PL.k);
  };
  const phase = t => {
    for (let i = 0; i < 4; i++) {
      const a = (om[i] * t) % TAU, d = dr[i], P = uniforms.uPh.value[i], mx = d[0] * t, mz = d[1] * t;
      // the pattern moves by (mx, mz) metres: shift the lookup the other way, in the layer's own axes
      const u = -(mx * d[2] + mz * d[3]), v = -(-mx * d[3] + mz * d[2]);
      P.set(8 * Math.cos(a), 8 * Math.sin(a), u - Math.floor(u), v - Math.floor(v));
    }
  };
  phase(0);
  // ---- the lamps' streaks
  const fogK = { value: 0 }; let warm = 3;
  const lamps = list => {
    const n = list.length / 7, at = [], col = [], dist = o.dist || (() => 99);
    for (let k = 0; k < n; k++) {
      const x = list[k * 7], y = list[k * 7 + 1], z = list[k * 7 + 2], size = list[k * 7 + 3]; let W = -1;
      // only a light with water near it can be mirrored; the waves there say how long its streak gets
      for (let r = 0; r <= 24 && W < 0; r += 6) for (let a = 0; a < (r ? 8 : 1); a++) { const px = x + r * Math.cos(a * 0.7854), pz = z + r * Math.sin(a * 0.7854); if (dist(px, pz) > 0.5) W = Math.max(W, map.half(px, pz)); }
      if (W < 0) continue;
      const q = Math.min(1, Math.max(0, (W - 5) / 70)), open = q * q * (3 - 2 * q), layer = i => (SLOPE[i] * (CALM[i - 1] + (1 - CALM[i - 1]) * open)) ** 2;
      const rms = Math.sqrt(0.5 * (layer(1) + layer(2) + layer(3)) + 0.5 * MICRO * (0.3 + 0.7 * open) + 0.0003);
      at.push(x, y, z, rms); const f = LAMP_POWER * Math.pow(size, 2.6); col.push(list[k * 7 + 4] * f, list[k * 7 + 5] * f, list[k * 7 + 6] * f);
    }
    if (!at.length) return null;
    const g = new THREE.InstancedBufferGeometry(); g.instanceCount = at.length / 4;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    g.setAttribute('aLamp', new THREE.InstancedBufferAttribute(new Float32Array(at), 4)); g.setAttribute('aCol', new THREE.InstancedBufferAttribute(new Float32Array(col), 3));
    const u = uniforms, mat = new THREE.ShaderMaterial({
      name: 'CityWaterLamps', vertexShader: LAMP_VERT, fragmentShader: LAMP_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      defines: sea,
      uniforms: { uFogK: fogK, uWave: u.uWave, uMap: u.uMap, uL: u.uL, uPh: u.uPh, uLod: u.uLod, uAmp: u.uAmp, uFit: u.uFit, uMapX: u.uMapX, uGeo: u.uGeo, uFlow: u.uFlow, uT: u.uT, uWet: u.uWet, uRain: u.uRain, uNight: u.uNight },
    });
    lampMesh = new THREE.Mesh(g, mat); lampMesh.name = 'waterLamps'; lampMesh.frustumCulled = false; lampMesh.matrixAutoUpdate = false; lampMesh.visible = false; lampMesh.renderOrder = 6;
    return lampMesh;
  };
  // ---- the boats' mirror images
  const floats = root => {
    if (!map.walls || !o.dist || o.boats === false) return null;        // ('low' goes without)
    const M = new THREE.Matrix4(), c = new THREE.Color(), kinds = new Map(), onWater = (x, y, z) => Math.abs(y - wy) < 0.4 && o.dist(x, z) > 0.3;
    const paint = m => { m = [].concat(m)[0]; const k = m.map ? meanOf(m.map) : [1, 1, 1]; return m.color ? [m.color.r * k[0], m.color.g * k[1], m.color.b * k[2]] : k; };
    const kind = (key, make) => { let k = kinds.get(key); if (!k) kinds.set(key, k = { list: [], ...make() }); return k; };
    for (const it of root.children) {
      if (it.isInstancedMesh) {
        // boats of one kind stand in one or more instanced meshes ( wakes and other flat things do not count )
        if ([].concat(it.material)[0].transparent) continue;
        let on = 0, n = 0, y = 0; const step = Math.max(1, Math.floor(it.count / 12)); for (let i = 0; i < it.count; i += step) { it.getMatrixAt(i, M); const e = M.elements; n++; if (onWater(e[12], e[13], e[14])) { on++; y += e[13]; } }
        if (n && on > n / 2) kind(it.geometry, () => ({ parts: [{ geo: it.geometry, m: new THREE.Matrix4().makeTranslation(0, y / on - wy, 0), color: paint(it.material) }], meshes: [] })).meshes.push(it);
      } else if (it.children.length && onWater(it.position.x, it.position.y, it.position.z)) {
        // a model of its own, such as a sailing ship: any number of meshes under one root
        const parts = [], back = it.matrixWorld.clone().invert(); it.traverse(q => { if (q.isMesh && !q.isInstancedMesh && ![].concat(q.material)[0].transparent) parts.push({ geo: q.geometry, m: back.clone().multiply(q.matrixWorld), color: paint(q.material) }); });
        if (parts.length) kind(parts.map(q => `${q.geo.attributes.position.count}:${q.color.map(v => Math.round(v * 20))}`).join(), () => ({ parts })).list.push([it.matrixWorld.clone(), 0xffffff]);
      }
    }
    // houseboats are rows of the building list: the box around each, along its longest side
    (o.houses || []).forEach((w, bi) => {
      const n = (w.length - 9) / 3; if (w[1] !== 5 || n < 3) return; let l = 0, ux = 1, uz = 0, a0 = 1e9, a1 = -1e9, b0 = 1e9, b1 = -1e9;
      for (let k = 0; k < n; k++) { const j = (k + 1) % n, dx = (w[9 + j * 3] - w[9 + k * 3]) * 0.1, dz = (w[10 + j * 3] - w[10 + k * 3]) * 0.1, q = Math.hypot(dx, dz); if (q > l) { l = q; ux = dx / q; uz = dz / q; } }
      for (let k = 0; k < n; k++) { const x = w[9 + k * 3] * 0.1, z = w[10 + k * 3] * 0.1, a = x * ux + z * uz, b = x * uz - z * ux; a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b); }
      const a = (a0 + a1) / 2, b = (b0 + b1) / 2, hb = Math.max(0.5, (b1 - b0) / 2), hl = Math.max(1, (a1 - a0) / 2);
      M.set(uz * hb, 0, ux * hl, a * ux + b * uz, 0, 0.25 + Math.min(w[0] * 0.1, 3), 0, wy, -ux * hb, 0, uz * hl, a * uz - b * ux, 0, 0, 0, 1);
      kind('house', () => ({})).list.push([M.clone(), o.tints ? o.tints[bi] ?? 0x8a7f72 : 0x8a7f72]);
    });
    if (!kinds.size) return null;
    const all = [...kinds.entries()].slice(0, 8), bytes = SKIN[0] * SKIN[1] * 8, data = new Uint8Array(bytes * all.length), skins = new THREE.DataArrayTexture(data, SKIN[0], SKIN[1], all.length * 2), plans = new Float32Array(16 * all.length), g = new THREE.Group();
    const u = uniforms, mat = new THREE.ShaderMaterial({
      name: 'CityWaterBoats', vertexShader: FLOAT_VERT, fragmentShader: FLOAT_FRAG, lights: true, fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      defines: { ...sea, WATER_SKIN: `vec2( ${SKIN.map(v => v.toFixed(1)).join(', ')} )`, WATER_RANGE: FLOAT_RANGE.toFixed(1), WATER_KINDS: all.length }, uniforms: { ...u, uSkins: { value: skins }, uPlan: { value: plans } },
    });
    let count = 0;
    all.forEach(([key, k], layer) => {
      const px = data.subarray(layer * bytes, (layer + 1) * bytes), plan = plans.subarray(layer * 16, layer * 16 + 16), box = key === 'house' ? houseViews(px, plan) : boatViews(k.parts, px, plan); if (!box) return;
      const q = new THREE.BufferGeometry(), four = v => new THREE.Float32BufferAttribute([...v, ...v, ...v, ...v], v.length); let im;
      q.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 1, 0], 3)); q.setIndex([0, 1, 2, 0, 2, 3]); q.setAttribute('aBox', four(box)); q.setAttribute('aSkin', four([layer]));
      const from = k.meshes || [], n = from.length ? from.reduce((a, m) => a + m.count, 0) : k.list.length, one = from.length === 1 ? from[0] : null;
      im = new THREE.InstancedMesh(q, mat, n); count += n;
      if (one) im.instanceMatrix = one.instanceMatrix;            // what moves is written there by its owner every frame
      if (one && one.instanceColor) im.instanceColor = one.instanceColor;
      else {
        im.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3); let i = 0;
        for (const m of from) for (let j = 0; j < m.count; j++, i++) { if (!one) { m.getMatrixAt(j, M); im.setMatrixAt(i, M); } if (m.instanceColor) { m.getColorAt(j, c); im.setColorAt(i, c); } }
        for (const [mx, hex] of k.list) { im.setMatrixAt(i, mx); im.setColorAt(i++, c.set(hex)); }
      }
      im.name = 'waterBoats'; im.frustumCulled = false; im.matrixAutoUpdate = false; im.receiveShadow = true; im.renderOrder = 2; g.add(im);
    });
    if (!g.children.length) { mat.dispose(); skins.dispose(); return null; }
    skins.format = THREE.RGBAFormat; skins.type = THREE.UnsignedByteType; skins.minFilter = THREE.LinearMipmapLinearFilter; skins.magFilter = THREE.LinearFilter; skins.generateMipmaps = true; skins.needsUpdate = true;
    g.name = 'waterBoats'; g.matrixAutoUpdate = false; g.userData = { boats: count, kinds: g.children.length, skins, mat }; hulls = g; return g;
  };
  // ---- the wet line along the quays
  const shore = edges => {
    const pos = [], len = [], idx = [], y0 = wy - 0.06, y1 = Math.min(wy + 0.56, -0.02); let run = 0;
    for (const [ax, az, bx, bz, cx, cz] of edges) {
      const l = Math.hypot(bx - ax, bz - az); if (l < 0.05) continue;
      let nx = (bz - az) / l, nz = -(bx - ax) / l; if (nx * (cx - ax) + nz * (cz - az) < 0) { nx = -nx; nz = -nz; }
      const v = pos.length / 3, ex = nx * 0.012, ez = nz * 0.012;
      pos.push(ax + ex, y0, az + ez, bx + ex, y0, bz + ez, bx + ex, y1, bz + ez, ax + ex, y1, az + ez); len.push(run, run + l, run + l, run); run = (run + l) % 4096;
      idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
    }
    if (!idx.length || y1 <= y0) return null;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('aLen', new THREE.Float32BufferAttribute(len, 1)); g.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
      name: 'CityWaterShore', vertexShader: SHORE_VERT, fragmentShader: SHORE_FRAG, uniforms: { ...THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), uT: uniforms.uT, uGeo: uniforms.uGeo },
      fog: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -4,
    });
    shoreMesh = new THREE.Mesh(g, mat); shoreMesh.name = 'waterShore'; shoreMesh.matrixAutoUpdate = false; shoreMesh.renderOrder = 1;
    return shoreMesh;
  };
  const api = {
    material,
    /** The dark wet line at the foot of the quay walls: a mesh for the scene, or null. edges: [ax, az, bx, bz, cx, cz] each, c = a point on the water side. */
    shore,
    /**
     * Streaks of light under the lamps: a mesh for the scene, or null when none of them stands near water. It shows itself
     * at night. list: x, y, z, size in metres, r, g, b for every light, one after the other.
     */
    lamps,
    /**
     * Mirror images of everything that floats: a group for the scene, or null. root: the object whose direct children are looked
     * through once (instanced meshes and models that stand at the level of the water, over water); houseboats come from
     * `o.houses`. What moves in an instanced mesh keeps its image: both read the same matrices. Nothing on 'low'.
     */
    floats,
    /** Numbers for a report. mirrorPasses counts how often the mirror pass has been drawn (it rests while no water is in sight). */
    info: { waveTexture: Qy.n, mapTexture: Qy.map, layers: Qy.layers, river: !!map.river, wet: +map.wet.toFixed(3), medianHalfWidth: map.median, fronts: map.fronts ? map.fronts.n : 0, setback: map.fronts ? map.fronts.back : 0, roof: map.fronts ? map.fronts.high : 0, trees: map.fronts ? map.fronts.row : 0, mirror: !!PL, get mirrorPasses() { return PL ? PL.runs : 0; }, get mirrorShown() { return PL ? PL.vis : 0; }, get boats() { return hulls ? hulls.userData.boats : 0; } },
    /** planar: false switches the mirror pass of 'high' off (and back on with true); it does nothing on 'low' and 'medium'. */
    setOptions(opt) { if (PL && opt && opt.planar !== undefined) PL.on = !!opt.planar; },
    update(dt, t, atmo) {
      if (PL) { PL.done = false; PL.atmo = atmo || null; PL.t = t; }
      const env = o.env && o.env();            // the sky's own map, at full strength
      const use = env && env.mapping === THREE.CubeUVReflectionMapping ? env : null;
      if (material.envMap !== use) {          // a new map of the same size needs no new program (the defines only hold its size)
        const was = material.envMap, same = !!was && !!use && !!was.image && !!use.image && was.image.height === use.image.height;
        material.envMap = use; uniforms.envMap.value = use; if (!same) material.needsUpdate = true;
      }
      phase(t); if (tower) tower.shine();
      if (hulls) hulls.visible = !(PL && PL.k > 0.999);           // (the mirror pass shows the boats themselves)
      if (lampMesh) { lampMesh.visible = U.uNight.value > 0.02 || warm > 0; warm--; }         // (its first frames are drawn at any hour, all black: the program is then ready when night falls)
      if (atmo) {
        uniforms.uRain.value = atmo.rainAmount ?? (atmo.rain && atmo.rain.visible ? 0.7 : 0);
        const c = Math.min(1, Math.max(0, ((atmo.cloudCover ?? 0) - 0.35) / 0.6)); uniforms.uVeil.value = c * c * (3 - 2 * c);
        if (atmo.fog) fogK.value = atmo.fog.density || 0;
        if (atmo.zenithColor) {
          const z = atmo.zenithColor, h = atmo.horizonColor, k = atmo.scene ? atmo.scene.environmentIntensity : 0.36; uniforms.uSkyZ.value.copy(z); uniforms.uSkyH.value.copy(h);
          const hz = atmo.hazeLight; uniforms.uHaze.value.copy(hz ? hz.base : h); if (hz) { uniforms.uHazeGold.value.copy(hz.gold); uniforms.uHazeSun.value.fromArray(hz.sun); }
          uniforms.uAmb.value.set(k * (0.6 * h.r + 0.1 * z.r), k * (0.6 * h.g + 0.1 * z.g), k * (0.6 * h.b + 0.1 * z.b));        // ( measured on a white wall in the game, 13 to 23 o'clock )
        }
      }
    },
    dispose() { if (hulls) { for (const m of hulls.children) { m.geometry.dispose(); m.dispose(); } hulls.userData.mat.dispose(); hulls.userData.skins.dispose(); hulls = null; } if (lampMesh) { lampMesh.geometry.dispose(); lampMesh.material.dispose(); lampMesh = null; } if (shoreMesh) { shoreMesh.geometry.dispose(); shoreMesh.material.dispose(); shoreMesh = null; } material.dispose(); wave.tex.dispose(); map.tex.dispose(); if (map.walls) map.walls.dispose(); if (map.fronts && map.fronts.tex) map.fronts.tex.dispose(); if (PL) { if (PL.rt) PL.rt.dispose(); PL.rt = null; PL.on = false; PL.for = PL.atmo = null; uniforms.uPlanar.value = null; } },
  };
  material.userData.cityWater = api;        // world.water.material.userData.cityWater.setOptions({ planar: false })
  return api;
}
