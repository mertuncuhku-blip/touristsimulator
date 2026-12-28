// Sky, sun and moon light, sun shadows, fog, reflection environment and rain.
//
//   import { Atmosphere } from './gfx/sky.js';
//   const atm = new Atmosphere(scene, renderer, { shadowSize: 2048, shadowRange: 90, time: 8.5 });
//   every frame:  atm.focus.copy(player.position); atm.setTime(clockHours); atm.update(dt, camera);
//                 renderer.toneMappingExposure = atm.exposure;
//
// Metres, +x east, +z south, y up. The class owns scene.fog, scene.environment and scene.environmentIntensity.
// Colours are scene-linear (they pass through the renderer's tone mapping) with one exception: three mixes fog in
// AFTER tone mapping, so scene.fog.color is kept at the tone-mapped twin of `horizonColor` (see toneMapInto).
// If you render the scene into a render target yourself (planar reflection), copy `horizonColor` into
// scene.fog.color for that pass and put the old value back afterwards (update() rewrites it every frame anyway).
//
// Shadows: one map. By default the frustum follows `focus` ± `shadowRange`, snapped to shadow texels. For a roofed
// hall set `shadowBounds` to the hall's Box3: the frustum is then fitted to the box and stays still, and nothing
// outside the map looks sunlit (three treats everything outside a shadow map as lit).
// Casters must have thickness or `material.shadowSide = THREE.DoubleSide`: three renders front-face materials into
// the shadow map with their BACK faces, so a single-sided plane that faces the sun casts nothing.
//
// Golden hours (setLook({ warmth }), off by default): with a low sun the sky and the haze get a direction. Towards the
// sun they are bright and warm, behind the viewer cool and dimmer, and three's fog chunks learn the same (see HAZE).

import * as THREE from '../three.js';
import { clamp, lerp, smooth } from '../core/util.js';

const DEG = Math.PI / 180;

// ------------------------------------------------------------------ sun path
// The sun moves on a real diurnal circle (latitude, declination), but the clock is bent so that the summer timetable
// of the game holds: sunrise 05:30, culmination due south at 13:00, sunset 21:00, and at 08:30 (hour angle `anchor`)
// the sun stands in the east-south-east about 30° high, which is what the departure hall is built around.
export const SUN_PATH = { lat: 41, decl: 6, rise: 5.5, anchor: [8.5, -54.9], noon: 13, set: 21 };

const PATH = (() => {
  const { lat, decl, rise, anchor, noon, set } = SUN_PATH;
  const h0 = Math.acos(clamp(-Math.tan(lat * DEG) * Math.tan(decl * DEG), -1, 1)) / DEG;
  const T = [noon - 12, rise, anchor[0], noon, set, noon + 12], H = [-180, -h0, anchor[1], 0, h0, 180];
  const n = T.length, d = [], m = [];
  for (let i = 0; i < n - 1; i++) d.push((H[i + 1] - H[i]) / (T[i + 1] - T[i]));
  const hm = (a, b) => 2 * a * b / (a + b);          // harmonic mean keeps the cubic monotone
  m[0] = m[n - 1] = hm(d[0], d[n - 2]);
  for (let i = 1; i < n - 1; i++) m[i] = hm(d[i - 1], d[i]);
  return { T, H, m, sl: Math.sin(lat * DEG), cl: Math.cos(lat * DEG), sd: Math.sin(decl * DEG), cd: Math.cos(decl * DEG) };
})();

/** Hour angle in degrees for a clock time (monotone cubic through the knots, periodic over 24 h). */
function hourAngle(t) {
  const { T, H, m } = PATH, n = T.length;
  t = ((t - T[0]) % 24 + 24) % 24 + T[0];
  let i = 0; while (i < n - 2 && t >= T[i + 1]) i++;
  const h = T[i + 1] - T[i], s = (t - T[i]) / h, s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * H[i] + (s3 - 2 * s2 + s) * h * m[i] + (3 * s2 - 2 * s3) * H[i + 1] + (s3 - s2) * h * m[i + 1];
}
/** Unit vector towards the sun at clock time t (may point below the horizon). */
function sunVector(t, out) {
  const h = hourAngle(t) * DEG, ch = Math.cos(h), P = PATH;
  return out.set(-P.cd * Math.sin(h), P.sl * P.sd + P.cl * P.cd * ch, P.cd * ch * P.sl - P.sd * P.cl);
}

// ------------------------------------------------------------------ palette (tuning knobs)
// Keyed by sun elevation in degrees; values in between are interpolated linearly.
const K_EL = [-18, -9, -4, 0, 4, 10, 25, 60];
const K_ZEN = [[0.010, 0.017, 0.042], [0.016, 0.028, 0.072], [0.040, 0.075, 0.190], [0.075, 0.140, 0.340], [0.095, 0.200, 0.480], [0.125, 0.250, 0.570], [0.115, 0.250, 0.610], [0.100, 0.235, 0.620]];
const K_HOR = [[0.020, 0.028, 0.055], [0.050, 0.055, 0.100], [0.260, 0.210, 0.250], [0.460, 0.360, 0.340], [0.600, 0.500, 0.440], [0.660, 0.670, 0.700], [0.560, 0.690, 0.860], [0.500, 0.660, 0.880]];
const K_WARM = [[0, 0, 0], [0.05, 0.02, 0.01], [0.60, 0.20, 0.05], [1.15, 0.42, 0.06], [0.95, 0.38, 0.06], [0.30, 0.16, 0.05], [0.04, 0.03, 0.02], [0, 0, 0]];   // band at the horizon under the sun
const K_HSKY = [[0.17, 0.23, 0.48], [0.20, 0.26, 0.50], [0.40, 0.42, 0.66], [0.62, 0.58, 0.72], [0.70, 0.68, 0.80], [0.82, 0.87, 0.98], [0.84, 0.89, 1.00], [0.84, 0.89, 1.00]];   // hemisphere light, sky side
const K_HGND = [[0.05, 0.055, 0.08], [0.06, 0.06, 0.09], [0.16, 0.14, 0.15], [0.30, 0.24, 0.20], [0.40, 0.33, 0.27], [0.44, 0.40, 0.35], [0.46, 0.43, 0.38], [0.46, 0.43, 0.38]];   // hemisphere light, ground side
const K_HINT = [0.60, 0.60, 0.50, 0.50, 0.58, 0.70, 0.80, 0.80];     // hemisphere light intensity
const K_ENVI = [1.00, 1.00, 0.80, 0.58, 0.46, 0.40, 0.36, 0.36];     // scene.environmentIntensity
const K_EXPO = [1.30, 1.28, 1.18, 1.10, 1.04, 1.00, 1.00, 1.00];     // suggested tone mapping exposure
const SUN_NOON = 3.0, MOON = 0.25;                                   // directional light intensities
const TAU = [0.058, 0.098, 0.17];                                    // air optical depth per channel: warm low sun
const FOG_CLEAR = 0.0016;                                            // FogExp2 density on a clear day
const SHADOW = { normalBias: 1.75, bias: 0.4, lead: 40 };            // biases in shadow texels, extra caster reach for shadowBounds (m)

let _ki = 0, _kf = 0;
function keyAt(el) {
  const n = K_EL.length;
  if (el <= K_EL[0]) { _ki = 0; _kf = 0; return; }
  if (el >= K_EL[n - 1]) { _ki = n - 2; _kf = 1; return; }
  let i = 0; while (el > K_EL[i + 1]) i++;
  _ki = i; _kf = (el - K_EL[i]) / (K_EL[i + 1] - K_EL[i]);
}
const keyNum = a => a[_ki] + (a[_ki + 1] - a[_ki]) * _kf;
function keyRGB(a, out) {
  const p = a[_ki], q = a[_ki + 1];
  return out.setRGB(p[0] + (q[0] - p[0]) * _kf, p[1] + (q[1] - p[1]) * _kf, p[2] + (q[2] - p[2]) * _kf);
}
/** Colour of direct sunlight after the air mass at elevation `el` (deg). Returns the largest channel. */
function sunTint(el, out) {
  const e = Math.max(el, -1.5);
  const m = 1 / (Math.sin(Math.max(e, 0) * DEG) + 0.50572 * Math.pow(e + 6.07995, -1.6364));   // Kasten & Young
  const r = Math.exp(-TAU[0] * m), g = Math.exp(-TAU[1] * m), b = Math.exp(-TAU[2] * m);
  out.setRGB(1, g / r, b / r);
  return r;
}
const TINT_NOON = Math.exp(-TAU[0] * 1.22);

/** What the renderer's tone mapping makes of a scene-linear colour (three r170 formulas). */
function toneMapInto(src, out, renderer) {
  const tm = renderer.toneMapping, e = renderer.toneMappingExposure;
  let r = src.r, g = src.g, b = src.b;
  if (tm === THREE.NoToneMapping) return out.setRGB(Math.min(r, 1), Math.min(g, 1), Math.min(b, 1));
  if (tm === THREE.LinearToneMapping) return out.setRGB(Math.min(r * e, 1), Math.min(g * e, 1), Math.min(b * e, 1));
  if (tm === THREE.ReinhardToneMapping) { r *= e; g *= e; b *= e; return out.setRGB(r / (1 + r), g / (1 + g), b / (1 + b)); }
  r *= e / 0.6; g *= e / 0.6; b *= e / 0.6;   // ACES filmic; also a fair stand-in for the other filmic curves
  const x = fit(0.59719 * r + 0.35458 * g + 0.04823 * b), y = fit(0.076 * r + 0.90834 * g + 0.01566 * b), z = fit(0.0284 * r + 0.13383 * g + 0.83777 * b);
  return out.setRGB(clamp(1.60475 * x - 0.53108 * y - 0.07367 * z, 0, 1), clamp(-0.10208 * x + 1.10813 * y - 0.00605 * z, 0, 1), clamp(-0.00327 * x - 0.07276 * y + 1.07602 * z, 0, 1));
}
const fit = v => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);

// ------------------------------------------------------------------ haze that knows where the sun is
// three mixes one fog colour into everything far away. While the golden-hour look is on, whatever stands towards the low
// sun sinks into a brighter, warmer haze instead: the colour the sky itself has at the horizon under the sun. Two
// uniforms carry it to every fogged material: HAZE.sun = direction towards the sun and strength, HAZE.gold = that colour,
// tone-mapped like fog.color. They are typed arrays, which three's uniform cloning passes on by reference, so writing to
// them reaches all materials. Strength 0 (and any custom shader that has fog but not these uniforms) is three's own fog.
const HAZE = { sun: new Float32Array(4), gold: new Float32Array(3), FALL: 1.15 };
{
  const C = THREE.ShaderChunk, put = (name, at, add) => { if (C[name].includes(at) && !C[name].includes('ogSun')) C[name] = C[name].replace(at, add); };
  put('fog_pars_vertex', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogSunDir;');
  put('fog_vertex', 'vFogDepth = - mvPosition.z;', 'vFogDepth = - mvPosition.z;\n\tvFogSunDir = ( vec4( mvPosition.xyz, 0.0 ) * viewMatrix ).xyz;');      // from the eye, in world axes
  put('fog_pars_fragment', 'varying float vFogDepth;', 'varying float vFogDepth;\n\tvarying vec3 vFogSunDir;\n\tuniform vec4 fogSun;\n\tuniform vec3 fogGold;');
  put('fog_fragment', 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );', `vec3 fogTint = fogColor;
	if ( fogSun.w > 0.0 ) fogTint = mix( fogColor, fogGold, min( 1.0, fogSun.w * exp( - ${HAZE.FALL.toFixed(2)} * distance( normalize( vFogSunDir ), fogSun.xyz ) ) ) );
	gl_FragColor.rgb = mix( gl_FragColor.rgb, fogTint, fogFactor );`);
  const give = u => { if (u && u.fogColor && !u.fogSun) { u.fogSun = { value: HAZE.sun }; u.fogGold = { value: HAZE.gold }; } };
  give(THREE.UniformsLib.fog); for (const k in THREE.ShaderLib) give(THREE.ShaderLib[k].uniforms);
}

// ------------------------------------------------------------------ cloud noise
// Tiling 256 px texture, three channels of baked value-noise octaves (r: big shapes, g: detail, b: moon maria).
// Half floats, because 8-bit steps show up as blocks once the cloud shading takes differences of it; the mip chain is
// built here so that it does not depend on float render targets.
function makeNoiseTexture() {
  const N = 256, f = new Float32Array(N * N * 4);
  let seed = 90210;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const chans = [[[4, 0.5], [8, 0.3], [16, 0.2]], [[8, 0.45], [16, 0.33], [32, 0.22]], [[6, 0.6], [12, 0.4]]];
  for (let c = 0; c < 3; c++) {
    for (const [p, w] of chans[c]) {
      const g = new Float32Array(p * p); for (let i = 0; i < g.length; i++) g[i] = rnd();
      for (let y = 0; y < N; y++) {
        const fy = y / N * p, iy = Math.floor(fy), ty = fy - iy, sy = ty * ty * (3 - 2 * ty), y0 = (iy % p) * p, y1 = ((iy + 1) % p) * p;
        for (let x = 0; x < N; x++) {
          const fx = x / N * p, ix = Math.floor(fx), tx = fx - ix, sx = tx * tx * (3 - 2 * tx), x0 = ix % p, x1 = (ix + 1) % p;
          f[(y * N + x) * 4 + c] += w * ((g[y0 + x0] * (1 - sx) + g[y0 + x1] * sx) * (1 - sy) + (g[y1 + x0] * (1 - sx) + g[y1 + x1] * sx) * sy);
        }
      }
    }
    let lo = 1, hi = 0; for (let i = c; i < f.length; i += 4) { lo = Math.min(lo, f[i]); hi = Math.max(hi, f[i]); }
    for (let i = c; i < f.length; i += 4) f[i] = (f[i] - lo) / (hi - lo);           // stretch to 0..1
  }
  const half = a => { const o = new Uint16Array(a.length); for (let i = 0; i < a.length; i++) o[i] = THREE.DataUtils.toHalfFloat(a[i]); return o; };
  const mips = []; let cur = f, n = N;
  for (;;) {
    mips.push({ data: half(cur), width: n, height: n });
    if (n === 1) break;
    const h = n >> 1, nx = new Float32Array(h * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) for (let c = 0; c < 4; c++) {
      const i = (2 * y * n + 2 * x) * 4 + c; nx[(y * h + x) * 4 + c] = 0.25 * (cur[i] + cur[i + 4] + cur[i + n * 4] + cur[i + n * 4 + 4]);
    }
    cur = nx; n = h;
  }
  const tex = new THREE.DataTexture(mips[0].data, N, N, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mipmaps = mips; tex.generateMipmaps = false;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.magFilter = THREE.LinearFilter; tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.colorSpace = THREE.NoColorSpace; tex.needsUpdate = true;
  return tex;
}

// ------------------------------------------------------------------ shaders
const SKY_GLSL = /* glsl */`
uniform vec3 uZen; uniform vec3 uHor; uniform vec3 uGnd;
uniform vec3 uSunDir; uniform vec3 uMoonDir;
uniform vec3 uSunCol; uniform vec3 uGlow; uniform vec3 uWarm; uniform vec3 uMoonCol;
uniform vec3 uCloudLit; uniform vec3 uCloudDark;
uniform vec4 uCloud;    // x amount 0..1, y density threshold, z edge softness, w sun-side contrast
uniform vec4 uDrift;    // xy offset of the big shapes, zw offset of the detail layer
uniform float uStars; uniform float uEnv;
uniform vec4 uGold;     // golden hours: colour of the sunlit haze and its strength (0 = off)
uniform sampler2D uNoise;

float hash13(vec3 p) { p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
// Bilinear lookups have creases at every texel; bending the fraction with a smoothstep removes them (the cloud
// shading takes differences of the big shapes, which would turn the creases into a visible lattice).
vec2 smoothUv(vec2 q) { vec2 t = q * 256.0 + 0.5, i = floor(t), f = t - i; return (i + f * f * (3.0 - 2.0 * f) - 0.5) / 256.0; }

vec3 skyColor(vec3 d) {
  float up = max(d.y, 0.0), below = max(-d.y, 0.0);
  float above = 1.0 - min(below * 5.0, 1.0);
  vec3 col = mix(uHor, uZen, sqrt(up));
  float sd = distance(d, uSunDir);                                       // chord length, close to the angle in radians
  if (uGold.a > 0.0) col = mix(col, uGold.rgb, uGold.a * exp(-sd * SKY_FALL - up * 3.2) * above);
  col += uGlow * (0.5 * exp(-sd * 2.6) + exp(-sd * 11.0)) * above;      // forward-scatter halo
  col += uWarm * exp(-up * 6.0) * (0.22 + 0.78 * exp(-sd * 1.5)) * above;   // sunrise and sunset band
  float cover = 0.0;
#ifdef SKY_CLOUDS
  if (uCloud.x > 0.004) {
    vec2 q = d.xz / (up + 0.17) * 0.26 + uDrift.xy;                     // flat layer with a little curvature
    float n = texture2D(uNoise, smoothUv(q)).r;
    float ns = texture2D(uNoise, smoothUv(q + uSunDir.xz * 0.03)).r;    // the same field one step towards the sun
    vec2 qr = vec2(q.x * 0.8 - q.y * 0.6, q.x * 0.6 + q.y * 0.8);         // turned, so the layers do not line up
    float nd = texture2D(uNoise, qr * 3.3 + uDrift.zw).g;
    float nf = texture2D(uNoise, qr.yx * 11.7 + uDrift.wz).g;              // wisps for sharp screens; mips flatten it near the horizon
    float f = n * 0.62 + nd * 0.27 + nf * 0.11;
    cover = smoothstep(uCloud.y, uCloud.y + uCloud.z, f);
    float thick = smoothstep(uCloud.y, uCloud.y + 0.36, f);
    float lit = clamp(0.95 + (n - ns) * uCloud.w - thick * 0.7, 0.0, 1.0);
    vec3 cc = mix(uCloudDark, uCloudLit, lit) + uGlow * exp(-sd * 3.0) * (1.0 - thick) * 1.2;
    cover *= smoothstep(0.0, 0.13, up);
    col = mix(col, cc, cover);
  }
#endif
  if (uEnv < 0.5) {                                                      // discs and stars stay out of the reflection copy
    float clearSky = (1.0 - cover) * clamp(d.y * 80.0 + 0.6, 0.0, 1.0);
    col += uSunCol * (1.0 - smoothstep(0.0118, 0.0158, sd)) * clearSky;
    float moon = 0.0;
    if (uMoonCol.g > 0.001) {
      float md = distance(d, uMoonDir);
      moon = (1.0 - smoothstep(0.0165, 0.0192, md)) * clearSky;
      float maria = texture2D(uNoise, (d.xz - uMoonDir.xz) * 9.0 + 0.37).b;
      col += uMoonCol * ((0.62 + 0.5 * maria) * (1.0 - 800.0 * md * md) * moon + 0.07 * exp(-md * 24.0) * clearSky);
    }
    if (uStars > 0.004) {
      vec3 sp = d * 220.0, ip = floor(sp);
      float rnd = hash13(ip);
      float rad = clamp(length(fwidth(sp)) * 0.9, 0.14, 0.5);            // small, but never under a pixel
      float star = step(0.9975, rnd) * (1.0 - smoothstep(rad * 0.35, rad, length(sp - ip - 0.5)));
      col += vec3(0.85, 0.9, 1.0) * star * (0.35 + (rnd - 0.9975) * 360.0) * uStars * (1.0 - cover) * (1.0 - moon) * smoothstep(0.02, 0.3, d.y);
    }
  }
  return mix(col, uGnd, smoothstep(0.0, 0.28, below));                   // haze, then ground, below the horizon
}
`;
const DOME_VS = /* glsl */`
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position, 1.0);   // rotation only: centred on any camera
  gl_Position = p.xyww;                                                  // on the far plane whatever camera.far is
}`;
const DOME_FS = SKY_GLSL + /* glsl */`
#include <common>
#include <dithering_pars_fragment>
varying vec3 vDir;
void main() {
  gl_FragColor = vec4(skyColor(normalize(vDir)), 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #include <dithering_fragment>
}`;
const ENV_VS = /* glsl */`
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const ENV_FS = SKY_GLSL + /* glsl */`
uniform float uIndoor;
varying vec2 vUv;
void main() {
  float lon = (vUv.x - 0.5) * 6.28318530718, lat = (vUv.y - 0.5) * 3.14159265359, cl = cos(lat);
  vec3 d = vec3(cl * cos(lon), sin(lat), cl * sin(lon));                 // inverse of three's equirectUv()
  vec3 col;
  if (uIndoor > 0.5) {                                                   // neutral dim room: pale ceiling with soft light panels, darker floor
    col = mix(vec3(0.27, 0.26, 0.245), vec3(0.50, 0.49, 0.46), smoothstep(0.1, 0.7, d.y));
    col = mix(col, vec3(0.13, 0.125, 0.12), smoothstep(-0.05, -0.6, d.y));
    col += vec3(1.0, 0.95, 0.88) * 0.7 * smoothstep(0.5, 0.9, d.y) * (0.55 + 0.45 * cos(d.x * 7.0) * cos(d.z * 7.0));
  } else {
    col = min(skyColor(d), vec3(8.0));
    col = mix(col, vec3(dot(col, vec3(0.2126, 0.7152, 0.0722))), 0.3);   // sky light a little less blue than the sky looks
  }
  gl_FragColor = vec4(col, 1.0);
}`;
const RAIN_VS = /* glsl */`
attribute vec4 aSeed;
uniform vec3 uBox; uniform vec3 uDir;
uniform float uFall; uniform float uLen; uniform float uViewH; uniform float uAlpha;
varying vec2 vQ; varying float vA;
void main() {
  float k = 0.75 + 0.5 * aSeed.w;                                        // each streak has its own speed and length
  vec3 p = aSeed.xyz * uBox + uDir * (uFall * k);
  vec3 rel = mod(p - cameraPosition, uBox) - 0.5 * uBox;                 // wrap into a box centred on the camera
  float dist = length(rel);
  vec3 side = normalize(cross(uDir, rel + vec3(0.0003, 0.0, 0.0002)));
  float px = 2.0 / (projectionMatrix[1][1] * uViewH);                    // radians per pixel
  float hw = max(0.0035, dist * px * 0.6);                               // never thinner than about a pixel
  vec3 wp = cameraPosition + rel - uDir * (uLen * k * position.y) + side * (position.x * 2.0 * hw);
  vQ = vec2(position.x * 2.0, position.y);
  vA = uAlpha * (1.0 - smoothstep(0.3, 0.5, dist / uBox.x)) * smoothstep(0.6, 2.2, dist) * min(1.0, 0.3 + 0.0035 / (dist * px * 0.6));
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;
const RAIN_FS = /* glsl */`
uniform vec3 uCol;
varying vec2 vQ; varying float vA;
void main() {
  gl_FragColor = vec4(uCol, vA * (1.0 - abs(vQ.x)) * sin(vQ.y * 3.14159265));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

// ------------------------------------------------------------------ scratch (no allocations per frame)
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _ctr = new THREE.Vector3(), _ext = new THREE.Vector3(), _off = new THREE.Vector3();
const _c1 = new THREE.Color(), _c2 = new THREE.Color(), _v2 = new THREE.Vector2();
const boxExtent = (size, a) => 0.5 * (size.x * Math.abs(a.x) + size.y * Math.abs(a.y) + size.z * Math.abs(a.z));
const wrap24 = d => ((d % 24) + 36) % 24 - 12;      // signed shortest way round the clock
const ahead = d => { d = ((d % 24) + 24) % 24; return d > 23 ? d - 24 : d; };   // the clock runs forwards: only small corrections go back
const C = () => ({ value: new THREE.Color() });

export class Atmosphere {
  /**
   * @param {THREE.Scene} scene
   * @param {THREE.WebGLRenderer} renderer
   * @param {object} [opts] shadows (true), shadowSize (2048 | 1024), shadowRange (90 m), clouds (true),
   *   time (13: hour shown before the first setTime), shadowHeight (150 m: tallest caster above the focus that still
   *   has to reach into the map), envSize (128: cube face size of the reflection environment), rainCount (600)
   *   Also: warmth (0..1, default 0: see setLook).
   */
  constructor(scene, renderer, opts = {}) {
    const o = { shadows: true, shadowSize: 2048, shadowRange: 90, clouds: true, time: 13, shadowHeight: 150, envSize: 128, rainCount: 600, ...opts };
    this.scene = scene; this.renderer = renderer;
    /** Player position; the engine copies into it every frame. */
    this.focus = new THREE.Vector3();
    /** Half size in metres of the square the shadow map covers around `focus`. */
    this.shadowRange = o.shadowRange;
    this.shadowHeight = o.shadowHeight;
    /** Optional THREE.Box3: fit the shadow map to this box and keep it still (large roofed halls). null = follow `focus`. */
    this.shadowBounds = null;
    /** True while the camera is under a roof: hides the rain streaks (the sky stays rainy and `wetness` keeps running). */
    this.sheltered = false;
    /** Share of the sky's ambient light that reaches the scene: 1 in the open, about 0.6 under a big roof. */
    this.ambient = 1;
    this.wind = new THREE.Vector2(1, 0.35).normalize();   // where clouds and rain drift to (x east, y south)

    this._time = this._timeT = ((o.time % 24) + 24) % 24;
    this._clouds = this._cloudsT = 0; this._rain = this._rainT = 0; this._wet = 0;
    this._fogScale = 1; this._indoor = false; this._night = 0; this._el = 0; this._exposure = 1;
    this._warmth = clamp(+opts.warmth || 0, 0, 1);
    this._firstTime = true; this._firstWeather = true; this._snap = true;
    this._sunVec = new THREE.Vector3(); this._moonVec = new THREE.Vector3(); this._lightDir = new THREE.Vector3(0, 1, 0);
    this._zen = new THREE.Color(); this._hor = new THREE.Color(); this._gol = new THREE.Color(); this._hz = { base: new THREE.Color(), gold: this._gol, sun: HAZE.sun }; this._gold = 0; this._keep = new Float32Array(6); this._anchor = new THREE.Vector3(1e9, 0, 0);
    this._sh = { hw: 0, hh: 0, near: 0, far: 0 };
    this._rainT0 = 0; this._envTimer = 0; this._envDirty = true; this._envKey = { time: -99, el: 0, clouds: 0, rain: 0 };

    // sky dome: a unit box drawn at the far plane after the opaque geometry, so hidden sky pixels cost nothing
    const U = this._u = {
      uZen: C(), uHor: C(), uGnd: C(), uSunCol: C(), uGlow: C(), uWarm: C(), uMoonCol: C(), uCloudLit: C(), uCloudDark: C(),
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
      uCloud: { value: new THREE.Vector4(0, 1, 0.3, 2) }, uDrift: { value: new THREE.Vector4(0.13, 0.71, 0.4, 0.2) },
      uGold: { value: new THREE.Vector4() }, uStars: { value: 0 }, uEnv: { value: 0 }, uIndoor: { value: 0 }, uNoise: { value: this._noise = makeNoiseTexture() },
    };
    const defines = { SKY_FALL: HAZE.FALL.toFixed(2), ...(o.clouds ? { SKY_CLOUDS: 1 } : {}) };
    this._domeMat = new THREE.ShaderMaterial({ name: 'SkyDome', uniforms: U, defines: { ...defines }, vertexShader: DOME_VS, fragmentShader: DOME_FS, side: THREE.BackSide, depthWrite: false, fog: false, dithering: true });
    this.dome = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), this._domeMat);
    this.dome.name = 'sky'; this.dome.frustumCulled = false; this.dome.matrixAutoUpdate = false; this.dome.renderOrder = 1000;

    // lights
    this.sun = new THREE.DirectionalLight(0xffffff, SUN_NOON); this.sun.name = 'sun';
    this.sun.castShadow = !!o.shadows; this.sun.shadow.mapSize.set(o.shadowSize, o.shadowSize);
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 0.5); this.hemi.name = 'skylight';
    this.fog = new THREE.FogExp2(0xffffff, FOG_CLEAR);

    // reflection environment: the sky drawn once into a small equirectangular target, then prefiltered
    this._pmrem = new THREE.PMREMGenerator(renderer);
    this._eqRT = new THREE.WebGLRenderTarget(o.envSize * 4, o.envSize * 2, { type: THREE.HalfFloatType, depthBuffer: false, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, generateMipmaps: false, wrapS: THREE.RepeatWrapping });
    this._eqRT.texture.mapping = THREE.EquirectangularReflectionMapping;
    this._envMat = new THREE.ShaderMaterial({ name: 'SkyEnv', uniforms: U, defines: { ...defines }, vertexShader: ENV_VS, fragmentShader: ENV_FS, depthTest: false, depthWrite: false, fog: false, toneMapped: false });
    this._envQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this._envMat); this._envQuad.frustumCulled = false;
    this._envScene = new THREE.Scene(); this._envScene.add(this._envQuad); this._envCam = new THREE.Camera();
    this._envOut = null; this._envIn = null;

    // rain: instanced streaks in a box that wraps around the camera, animated in the vertex shader
    const n = o.rainCount, seeds = new Float32Array(n * 4);
    let s = 7; for (let i = 0; i < seeds.length; i++) { s = (s * 1664525 + 1013904223) >>> 0; seeds[i] = s / 4294967296; }
    const rg = new THREE.InstancedBufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    rg.setIndex([0, 1, 2, 0, 2, 3]); rg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4)); rg.instanceCount = 0;
    this._rainU = { uBox: { value: new THREE.Vector3(18, 14, 18) }, uDir: { value: new THREE.Vector3(0, -1, 0) }, uFall: { value: 0 }, uLen: { value: 0.75 }, uViewH: { value: 800 }, uAlpha: { value: 0 }, uCol: C() };
    this.rain = new THREE.Mesh(rg, new THREE.ShaderMaterial({ name: 'Rain', uniforms: this._rainU, vertexShader: RAIN_VS, fragmentShader: RAIN_FS, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide }));
    this.rain.name = 'rain'; this.rain.frustumCulled = false; this.rain.matrixAutoUpdate = false; this.rain.renderOrder = 9000; this.rain.visible = false;
    this._rainN = n;

    scene.add(this.dome, this.sun, this.sun.target, this.hemi, this.rain);
    scene.fog = this.fog;
    this._compute(); this._updateShadow(); this.forceEnv();
  }

  // ---------------------------------------------------------------- public state
  /** 0..24 local time. The first call (or `instant`) jumps; later calls glide there, so calling it every frame is fine. */
  setTime(hours, instant = false) {
    this._timeT = ((hours % 24) + 24) % 24;
    if (instant || this._firstTime) { this._firstTime = false; this._time = this._timeT; this._envDirty = true; this._compute(); this._updateShadow(); }
  }
  /** clouds 0 clear .. 0.5 broken cumulus .. 1 overcast; rain 0..1. Either may be omitted. Glides unless `instant`. */
  setWeather(w = {}, instant = false) {
    if (w.clouds !== undefined) this._cloudsT = clamp(+w.clouds || 0, 0, 1);
    if (w.rain !== undefined) this._rainT = clamp(+w.rain || 0, 0, 1);
    if (instant || this._firstWeather) { this._firstWeather = false; this._clouds = this._cloudsT; this._rain = this._rainT; this._envDirty = true; this._compute(); }
  }
  /** Multiplier on fog density (0 = no fog), e.g. small for the flight sequence or inside a hall. */
  setFogScale(k) { this._fogScale = Math.max(0, +k || 0); if (!this._indoor) this.fog.density = this._fogBase * this._fogScale; }
  /**
   * Optional outdoor look, off by default. warmth 0..1: golden hours. While the sun stands low (about 34° down to the
   * horizon) the sky and the haze on far buildings turn bright and warm towards the sun, cooler and dimmer away from it,
   * the sunlight a little warmer, and the haze thickens a little. 0 is the look every caller had before, to the last
   * bit; nothing changes indoors.
   */
  setLook(look = {}) {
    if (look.warmth !== undefined) { const w = clamp(+look.warmth || 0, 0, 1); if (w !== this._warmth) { this._warmth = w; this._envDirty = true; this._compute(); } }
  }
  /** true: no dome, sun, sky light, fog or rain, and a neutral dim room as reflection environment. false: back outside. */
  setIndoor(on) {
    on = !!on; if (on === this._indoor) return;
    this._indoor = on;
    this.dome.visible = this.sun.visible = this.hemi.visible = !on;
    if (on) {
      if (!this._envIn) this._envIn = this._bake(null, 1);
      this.scene.environment = this._envIn.texture; this.scene.environmentIntensity = 1; this.fog.density = 0; this.rain.visible = false; HAZE.sun[3] = 0;
    } else {
      this._compute();
      if (this._envDirty) this.forceEnv(); else this.scene.environment = this._envOut.texture;
    }
  }
  /** Any subset of { shadows, shadowSize, clouds }. */
  setQuality(q = {}) {
    const sh = this.sun.shadow;
    if (q.shadowSize !== undefined && q.shadowSize !== sh.mapSize.x) {
      sh.mapSize.set(q.shadowSize, q.shadowSize);
      if (sh.map) { sh.map.dispose(); sh.map = null; }
    }
    if (q.shadows !== undefined) this.sun.castShadow = !!q.shadows;
    if (q.clouds !== undefined && !!q.clouds !== ('SKY_CLOUDS' in this._domeMat.defines)) {
      for (const m of [this._domeMat, this._envMat]) { if (q.clouds) m.defines.SKY_CLOUDS = 1; else delete m.defines.SKY_CLOUDS; m.needsUpdate = true; }
      this._envDirty = true;
    }
    this._updateShadow();
  }
  /** 0 day .. 1 full night, smooth through dusk and dawn (lit windows, street lamps). */
  get night() { return this._night; }
  /** Unit vector towards the body that lights the scene: the sun, or the moon at night. */
  get sunDir() { return this._lightDir; }
  /** Elevation of the sun itself in degrees (negative below the horizon). */
  get sunElevation() { return this._el; }
  /** Compass bearing of the sun in degrees (0 north, 90 east, 180 south). */
  get sunAzimuth() { return (Math.atan2(this._sunVec.x, -this._sunVec.z) / DEG + 360) % 360; }
  /** Suggested renderer.toneMappingExposure. */
  get exposure() { return this._exposure; }
  /** Scene-linear horizon colour (use it on tone-mapped materials; scene.fog.color is its tone-mapped twin). */
  get horizonColor() { return this._hor; }
  get zenithColor() { return this._zen; }
  /**
   * The haze as light, for shaders that mix it in before tone mapping (scene-linear, live: read it, do not keep or change it):
   * { base, gold, sun } go together like fogColor, fogGold and fogSun in the fog chunk above.
   */
  get hazeLight() { const z = this._hz, w = this._u.uWarm.value; z.base.copy(this._hor); z.base.r += w.r * 0.1; z.base.g += w.g * 0.1; z.base.b += w.b * 0.1; return z; }
  /** 0 dry .. 1 soaked: rises over about 20 s of rain, dries over about 2 min. */
  get wetness() { return this._wet; }
  /** Current (eased) values. */
  get time() { return this._time; }
  get weather() { return { clouds: this._clouds, rain: this._rain }; }
  /** Rain and cloud cover right now, 0..1 (the eased values of `weather`, without making an object: for per-frame use). */
  get rainAmount() { return this._rain; }
  get cloudCover() { return this._clouds; }
  /** The value given to setLook({ warmth }). */
  get warmth() { return this._warmth; }

  // ---------------------------------------------------------------- per frame
  update(dt, camera) {
    dt = clamp(+dt || 0, 0, 0.25);
    // ease the clock and the weather towards what was asked for
    const dT = ahead(this._timeT - this._time);
    if (dT !== 0) this._time = Math.abs(dT) < 1e-4 ? this._timeT : (((this._time + clamp(dT * (1 - Math.exp(-dt * 3)), -8 * dt, 8 * dt)) % 24) + 24) % 24;
    const dC = this._cloudsT - this._clouds, dR = this._rainT - this._rain;
    if (dC !== 0) this._clouds = Math.abs(dC) < 1e-4 ? this._cloudsT : this._clouds + dC * (1 - Math.exp(-dt / 3.5));
    if (dR !== 0) this._rain = Math.abs(dR) < 1e-4 ? this._rainT : this._rain + dR * (1 - Math.exp(-dt / 2.5));
    const wetGoal = this._rain > 0.03 ? Math.min(1, 0.45 + 0.75 * this._rain) : 0;
    this._wet = this._wet < wetGoal ? Math.min(wetGoal, this._wet + dt / 20) : Math.max(wetGoal, this._wet - dt / 120);

    this._compute();

    const dr = this._u.uDrift.value, w = this.wind, sp = dt * 0.0016 * (1 + this._rain);
    dr.x = (dr.x - w.x * sp + 1) % 1; dr.y = (dr.y - w.y * sp + 1) % 1;
    dr.z = (dr.z - (w.x * 0.8 - w.y * 0.6) * sp * 4.2 + 1) % 1; dr.w = (dr.w - (w.x * 0.6 + w.y * 0.8) * sp * 4.2 + 1) % 1;

    this._updateShadow();

    const raining = this._rain > 0.01 && !this._indoor && !this.sheltered;
    this.rain.visible = raining;
    if (raining) {
      const R = this._rainU;
      this._rainT0 = (this._rainT0 + dt) % 600;
      R.uFall.value = this._rainT0 * 11;
      R.uDir.value.set(w.x * 0.16, -1, w.y * 0.16).normalize();
      R.uViewH.value = this.renderer.getDrawingBufferSize(_v2).y;
      R.uAlpha.value = 0.3 + 0.3 * this._rain;
      R.uCol.value.copy(this._hor).multiplyScalar(1.25).addScalar(0.02);
      this.rain.geometry.instanceCount = Math.round(this._rainN * Math.min(1, this._rain * 1.15));
    }

    // reflection environment: only when the sky has really changed, and not more often than every 0.4 s
    this._envTimer += dt;
    if (!this._indoor && this._envTimer > 0.4) {
      const k = this._envKey;
      if (this._envDirty || Math.abs(wrap24(this._time - k.time)) > 1 / 3 || Math.abs(this._el - k.el) > (Math.abs(this._el) < 14 ? 2 : 6)
        || Math.abs(this._clouds - k.clouds) > 0.1 || Math.abs(this._rain - k.rain) > 0.2) this.forceEnv();
    }
  }

  /** Rebuild the reflection environment now. */
  forceEnv() {
    const k = this._envKey; k.time = this._time; k.el = this._el; k.clouds = this._clouds; k.rain = this._rain;
    this._envTimer = 0; this._envDirty = false;
    this._envOut = this._bake(this._envOut, 0);
    if (!this._indoor) this.scene.environment = this._envOut.texture;
  }

  dispose() {
    const s = this.scene; HAZE.sun[3] = 0;
    s.remove(this.dome, this.sun, this.sun.target, this.hemi, this.rain);
    if (s.fog === this.fog) s.fog = null;
    if (s.environment && (s.environment === this._envOut?.texture || s.environment === this._envIn?.texture)) s.environment = null;
    this.dome.geometry.dispose(); this._domeMat.dispose(); this._envQuad.geometry.dispose(); this._envMat.dispose();
    this.rain.geometry.dispose(); this.rain.material.dispose(); this._noise.dispose();
    this._eqRT.dispose(); this._envOut?.dispose(); this._envIn?.dispose(); this._pmrem.dispose(); this.sun.dispose();
  }

  // ---------------------------------------------------------------- internals
  /** Everything that follows from time and weather: sun and moon, colours, lights, fog, sky uniforms. */
  _compute() {
    const U = this._u, sun = this.sun, hemi = this.hemi, c = this._clouds, r = this._rain;
    sunVector(this._time, this._sunVec); this._moonVec.copy(this._sunVec).negate();   // full moon opposite the sun
    const el = this._el = Math.asin(clamp(this._sunVec.y, -1, 1)) / DEG;
    const oc = smooth(0.45, 1, c);                                // 0 clear or broken .. 1 overcast
    const night = this._night = 1 - smooth(-9, 1.5, el);
    const dayL = (0.045 + 0.955 * Math.pow(smooth(-10, 12, el), 1.5)) * (1 - 0.4 * r);   // brightness of a grey sky
    keyAt(el);

    // sky colours
    const zen = keyRGB(K_ZEN, this._zen), hor = keyRGB(K_HOR, this._hor);
    zen.lerp(_c1.setRGB(0.34 * dayL, 0.37 * dayL, 0.42 * dayL), oc * 0.96);
    hor.lerp(_c1.setRGB(0.50 * dayL, 0.53 * dayL, 0.57 * dayL), oc);
    const dim = 1 - 0.25 * r * (1 - oc);
    zen.multiplyScalar(dim); hor.multiplyScalar(dim);
    U.uZen.value.copy(zen); U.uHor.value.copy(hor);
    keyRGB(K_WARM, U.uWarm.value).multiplyScalar((1 - oc) * (1 - 0.5 * c));

    // direct light: the sun by day, the moon once the sun is well down; nothing in between
    const tint = _c2, tr = sunTint(el, tint);
    // optional golden hours (setLook, off by default): away from a low sun the haze gets dimmer and cooler, towards it
    // the sky shader lays a warm, bright haze (uGold), and the sunlight itself turns a little warmer
    const gold = this._gold = this._warmth * smooth(34, 12, el) * smooth(-5, 2, el) * (1 - oc) * (1 - 0.7 * r);
    if (gold > 0) {
      const lum = 0.2126 * hor.r + 0.7152 * hor.g + 0.0722 * hor.b;
      hor.lerp(_c1.setRGB(0.64 * lum, 0.63 * lum, 0.76 * lum), 0.85 * gold); U.uHor.value.copy(hor);
      tint.g *= 1 - 0.05 * gold; tint.b *= 1 - 0.15 * gold;
      const g = 2.0 * lum; U.uGold.value.set(1.24 * g, 0.88 * tint.g * g, 0.74 * tint.b * g, 0.97 * gold);
    } else U.uGold.value.w = 0;
    const through = (1 - 0.9 * smooth(0.35, 1, c)) * (1 - 0.5 * r);
    const sunUp = smooth(-1, 1.5, el), sunI = SUN_NOON * tr / TINT_NOON * sunUp;
    const moonUp = smooth(-6, -12, el), moonI = MOON * moonUp * (1 - 0.8 * oc);
    const useMoon = el < -3.5;
    const L = this._lightDir.copy(useMoon ? this._moonVec : this._sunVec);
    if (L.y < 0.03) { L.y = 0.03; L.normalize(); }
    if (useMoon) { sun.color.setRGB(0.60, 0.72, 1.0); sun.intensity = moonI; } else { sun.color.copy(tint); sun.intensity = sunI * through; }
    sun.shadow.intensity = lerp(1, 0.4, oc);
    U.uSunDir.value.copy(this._sunVec); U.uMoonDir.value.copy(this._moonVec);
    U.uSunCol.value.setRGB(1, tint.g * tint.g, tint.b * tint.b).multiplyScalar(smooth(-1.2, 0.6, el) * lerp(3.2, 34, smooth(2, 16, el)));
    U.uGlow.value.copy(tint).multiplyScalar(0.42 * smooth(-7, 3, el) * (1.7 - 0.7 * smooth(2, 14, el)) * (1 - 0.7 * oc) * (1 - 0.4 * r));
    if (gold > 0) U.uGlow.value.multiplyScalar(1 + 0.9 * gold);
    U.uMoonCol.value.setRGB(0.80, 0.84, 0.92).multiplyScalar(1.5 * smooth(-3, -9, el));
    U.uStars.value = smooth(-5, -13, el) * (1 - oc);

    // clouds
    const lit = U.uCloudLit.value.copy(tint).multiplyScalar(0.95 * sunI / SUN_NOON);
    lit.r += zen.r * 0.3 + hor.r * 0.28 + 0.012 * moonUp; lit.g += zen.g * 0.3 + hor.g * 0.28 + 0.014 * moonUp; lit.b += zen.b * 0.3 + hor.b * 0.28 + 0.018 * moonUp;
    if (gold > 0) { lit.g *= 1 - 0.10 * gold; lit.b *= 1 - 0.24 * gold; }
    const dark = U.uCloudDark.value.copy(hor).multiplyScalar(0.5); dark.r += zen.r * 0.2; dark.g += zen.g * 0.2; dark.b += zen.b * 0.2;
    const grey = 0.3 * dark.r + 0.59 * dark.g + 0.11 * dark.b; dark.lerp(_c1.setRGB(grey, grey, grey * 1.06), 0.55);
    lit.lerp(_c1.copy(hor).multiplyScalar(1.12), oc); dark.lerp(_c1.copy(zen).multiplyScalar(0.72), oc);
    U.uCloud.value.set(c, 1.05 - 0.93 * Math.pow(c, 0.75), 0.1 + 0.14 * oc, 2.6 * (1 - 0.6 * oc));

    // ambient light
    const hs = keyRGB(K_HSKY, hemi.color), hg = keyRGB(K_HGND, hemi.groundColor);
    let l = 0.2126 * hs.r + 0.7152 * hs.g + 0.0722 * hs.b; hs.lerp(_c1.setRGB(l * 0.97, l, l * 1.06), oc * 0.9);
    l = 0.2126 * hg.r + 0.7152 * hg.g + 0.0722 * hg.b; hg.lerp(_c1.setRGB(l, l, l), oc * 0.8);
    const hi = keyNum(K_HINT) * (1 + 0.7 * oc * (1 - 0.6 * night)) * (1 - 0.3 * r) * (1 - 0.3 * oc * night);
    hemi.intensity = hi * this.ambient;
    const sunDown = sun.intensity * Math.max(L.y, 0) * 0.095;     // what a mid-grey ground sends back up
    U.uGnd.value.setRGB(sun.color.r * sunDown + hemi.color.r * hi * 0.17, sun.color.g * sunDown + hemi.color.g * hi * 0.17, sun.color.b * sunDown + hemi.color.b * hi * 0.17);
    this._exposure = keyNum(K_EXPO) + 0.05 * oc;

    // fog and reflections (left alone while indoors)
    this._fogBase = FOG_CLEAR * (1 + 1.2 * oc + 2.6 * r);
    if (gold > 0) this._fogBase *= 1 + 0.35 * gold;
    _c1.copy(hor); _c1.r += U.uWarm.value.r * 0.1; _c1.g += U.uWarm.value.g * 0.1; _c1.b += U.uWarm.value.b * 0.1;
    toneMapInto(_c1, this.fog.color, this.renderer);
    this._haze();
    if (!this._indoor) { this.fog.density = this._fogBase * this._fogScale; this.scene.environmentIntensity = keyNum(K_ENVI) * (1 + 0.3 * oc) * this.ambient; }
  }

  /** The sun's side of the haze, for the fog chunks: the sky's own colour at the horizon right under the sun. */
  _haze() {
    const gold = this._gold, H = HAZE.sun, U = this._u, S = this._sunVec;
    if (!(gold > 0) || this._indoor) { H[3] = 0; return; }
    const flat = Math.hypot(S.x, S.z), sd = Math.sqrt(Math.max(0, 2 - 2 * flat)), G = U.uGold.value, w = G.w * Math.exp(-sd * HAZE.FALL);
    const gl = 0.5 * Math.exp(-sd * 2.6) + Math.exp(-sd * 11), wm = 0.22 + 0.78 * Math.exp(-sd * 1.5), at = (h, g, l, m) => h + (g - h) * w + l * gl + m * wm;
    const L = U.uGlow.value, M = U.uWarm.value, h = this._hor;
    const c = this._gol.setRGB(at(h.r, G.x, L.r, M.r), at(h.g, G.y, L.g, M.g), at(h.b, G.z, L.b, M.b));
    toneMapInto(c, _c1, this.renderer);
    H[0] = S.x; H[1] = S.y; H[2] = S.z; H[3] = Math.min(1, 1.5 * gold) * Math.exp(sd * HAZE.FALL);
    HAZE.gold[0] = _c1.r; HAZE.gold[1] = _c1.g; HAZE.gold[2] = _c1.b;
  }
  /**
   * For whoever draws the scene into a render target of their own (three does not tone-map there): true puts the
   * scene-linear fog colours in place of the tone-mapped ones, false puts those back. Call it in pairs.
   */
  linearFog(on) {
    const f = this.fog.color, g = HAZE.gold, k = this._keep, l = this._gol;
    if (on) { const w = this._u.uWarm.value; k[0] = f.r; k[1] = f.g; k[2] = f.b; k[3] = g[0]; k[4] = g[1]; k[5] = g[2]; f.copy(this._hor); f.r += w.r * 0.1; f.g += w.g * 0.1; f.b += w.b * 0.1; g[0] = l.r; g[1] = l.g; g[2] = l.b; }
    else { f.setRGB(k[0], k[1], k[2]); g[0] = k[3]; g[1] = k[4]; g[2] = k[5]; }
  }

  /** Aim the light and place the shadow frustum: fitted to `shadowBounds`, or around `focus` on a texel grid. */
  _updateShadow() {
    const sun = this.sun, sh = sun.shadow, cam = sh.camera, L = this._lightDir, size = sh.mapSize.x || 2048;
    _bx.set(L.z, 0, -L.x); if (_bx.lengthSq() < 1e-8) _bx.set(1, 0, 0);
    _bx.normalize(); _by.crossVectors(L, _bx);                         // light-space right and up, as lookAt() builds them
    let hw, hh, back, lead;
    const B = this.shadowBounds;
    if (B && !B.isEmpty()) {
      B.getCenter(_ctr); B.getSize(_ext);
      hw = Math.ceil(boxExtent(_ext, _bx) + 0.25); hh = Math.ceil(boxExtent(_ext, _by) + 0.25);
      back = boxExtent(_ext, L) + 4; lead = back + SHADOW.lead;
    } else {
      const R = Math.max(this.shadowRange, 1), texel = 2 * R / size, A = this._anchor, f = this.focus;
      hw = hh = R; back = R + 30; lead = R + Math.min(this.shadowHeight / Math.max(L.y, 0.05), 2500);
      // The grid is anchored at a world point near the player (moved every ~64 m), not at the origin: when the sun
      // moves, the grid then turns about a nearby point and shadows far from the origin do not swim.
      if (Math.abs(f.x - A.x) > 96 || Math.abs(f.y - A.y) > 96 || Math.abs(f.z - A.z) > 96) A.set(Math.round(f.x / 64) * 64, Math.round(f.y / 64) * 64, Math.round(f.z / 64) * 64);
      _off.subVectors(f, A);
      let ox = _off.dot(_bx), oy = _off.dot(_by), oz = _off.dot(L);
      if (this._snap) { ox = Math.round(ox / texel) * texel; oy = Math.round(oy / texel) * texel; oz = Math.round(oz / 2) * 2; }
      _ctr.copy(A).addScaledVector(_bx, ox).addScaledVector(_by, oy).addScaledVector(L, oz);
    }
    lead = Math.ceil(lead / 16) * 16;
    const near = 1, far = lead + 1 + back, S = this._sh;
    if (S.hw !== hw || S.hh !== hh || S.near !== near || S.far !== far) {
      S.hw = hw; S.hh = hh; S.near = near; S.far = far;
      cam.left = -hw; cam.right = hw; cam.top = hh; cam.bottom = -hh; cam.near = near; cam.far = far; cam.updateProjectionMatrix();
    }
    const texel = 2 * Math.max(hw, hh) / size;
    sh.normalBias = texel * SHADOW.normalBias;
    sh.bias = -texel * SHADOW.bias / (far - near);
    sun.target.position.copy(_ctr); sun.position.copy(_ctr).addScaledVector(L, lead + 1);
  }

  /** Draw the sky (or the indoor room) into the equirectangular target and prefilter it. Reuses `target` if given. */
  _bake(target, indoor) {
    const r = this.renderer, U = this._u;
    const rt = r.getRenderTarget(), face = r.getActiveCubeFace(), mip = r.getActiveMipmapLevel(), xr = r.xr.enabled;
    r.xr.enabled = false;
    U.uEnv.value = 1; U.uIndoor.value = indoor;
    r.setRenderTarget(this._eqRT); r.render(this._envScene, this._envCam);
    U.uEnv.value = 0; U.uIndoor.value = 0;
    target = target ? this._pmrem.fromEquirectangular(this._eqRT.texture, target) : this._pmrem.fromEquirectangular(this._eqRT.texture);
    r.setRenderTarget(rt, face, mip); r.xr.enabled = xr;
    return target;
  }
}
