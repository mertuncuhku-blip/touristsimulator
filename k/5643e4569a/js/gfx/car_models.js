// The real vehicle models: loads assets/models/vehicles/araclar.png and lays the triangles out for the drawing in cars.js.
//
// The file is not a picture. It is packed geometry (tools/assets/vehicles/build.mjs) inside a PNG, because pictures are served everywhere while
// .glb and .bin files are not. Its pixels are read as bytes: straight from the PNG stream where the browser can inflate, else through a canvas.
//
//   const M = await loadCarModels()      one load per page, shared by all sets; rejects when the file is missing or damaged
//     M.tex           RGBA32UI texture, one texel per triangle corner, blocks of M.tri triangles (a part starts at a whole block):
//                     r = x | y << 16, g = z | surface << 16 | light << 24, b = normal (octahedral, 11 + 11 bits)
//     M.kinds[name]   { box, len, hgt, wr, rr, hub: [front, rear], steer, lamps, plates, sign, level: { close | mid | far: { part: [first block, blocks, triangles] } } }
//     M.surfaces      surface names; the number stored with a corner is the place in this list
import * as THREE from '../three.js';

/** The kinds of vehicles, in the order the traffic counts them. */
export const KINDS = ['hatch', 'saloon', 'estate', 'suv', 'van', 'taxi', 'bus', 'scooter', 'bicycle'];
export const KIND = Object.fromEntries(KINDS.map((k, i) => [k, i]));

const FILE = new URL('../../../../assets/models/vehicles/araclar.png', import.meta.url).href, W = 1024;
let once = null;

export function loadCarModels() { return once || (once = load().catch(e => { once = null; throw e; })); }

/** The pixel bytes (RGB, row after row) of an RGB PNG without line filters, inflated by the browser. Null when it cannot. */
async function pixels(buf) {
  if (typeof DecompressionStream !== 'function') return null;
  const dv = new DataView(buf), parts = []; let o = 8, w = 0, h = 0;
  while (o + 12 <= buf.byteLength) { const n = dv.getUint32(o), t = dv.getUint32(o + 4); if (t === 0x49484452) { w = dv.getUint32(o + 8); h = dv.getUint32(o + 12); } else if (t === 0x49444154) parts.push(new Uint8Array(buf, o + 8, n)); else if (t === 0x49454e44) break; o += 12 + n; }
  const raw = new Uint8Array(await new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()), row = w * 3, out = new Uint8Array(row * h);
  if (raw.length !== (row + 1) * h) return null;
  for (let y = 0; y < h; y++) { if (raw[y * (row + 1)]) return null; out.set(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)), y * row); }
  return out;
}
/** The same through a canvas (older browsers). The picture has no alpha, so the bytes come back as they are. */
async function pixelsByCanvas(buf) {
  const url = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
  try {
    const im = new Image(); im.src = url; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); const d = g.getImageData(0, 0, c.width, c.height).data, out = new Uint8Array(d.length / 4 * 3);
    for (let i = 0, k = 0; i < d.length; i += 4) { out[k++] = d[i]; out[k++] = d[i + 1]; out[k++] = d[i + 2]; }
    return out;
  } finally { URL.revokeObjectURL(url); }
}
function crc(b) { const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ n >>> 1 : n >>> 1; return n; }); let c = -1; for (let i = 0; i < b.length; i++) c = T[(c ^ b[i]) & 255] ^ c >>> 8; return (c ^ -1) >>> 0; }

async function load() {
  const res = await fetch(FILE); if (!res.ok) throw new Error('araclar.png: ' + res.status);
  const buf = await res.arrayBuffer(); let head = null, body = null;
  for (const read of [pixels, pixelsByCanvas]) {
    let b = null; try { b = await read(buf); } catch (e) { b = null; }
    if (!b || b[0] !== 84 || b[1] !== 83 || b[2] !== 65 || b[3] !== 82) continue;                    // 'TSAR'
    const dv = new DataView(b.buffer), jl = dv.getUint32(4, true), bl = dv.getUint32(8, true), at = 16 + jl, d = b.subarray(at, at + bl);
    if (crc(d) !== dv.getUint32(12, true)) continue;                                                   // a browser that changes canvas pixels ends here
    head = JSON.parse(new TextDecoder().decode(b.subarray(16, at))); body = d; break;
  }
  if (!head) throw new Error('araclar.png: unreadable');

  const TRI = head.tri, kinds = {}; let blocks = 0;
  for (const k in head.kinds) { const K = { ...head.kinds[k], level: { close: {}, mid: {}, far: {} } }; for (const n in K.parts) { const [lv, p] = n.split('.'), nt = K.parts[n][2], nb = Math.ceil(nt / TRI); K.level[lv][p] = [blocks, nb, nt]; blocks += nb; } kinds[k] = K; }
  const corners = blocks * TRI * 3, rows = Math.ceil(corners / W), T = new Uint32Array(W * rows * 4); let t0 = performance.now();
  for (const k in kinds) for (const n in kinds[k].parts) {
    const [lv, p] = n.split('.'), [off, nv, nt] = kinds[k].parts[n]; unpack(body, off, nv, nt, T, kinds[k].level[lv][p][0] * TRI * 3 * 4);
    if (performance.now() - t0 > 7) { await new Promise(r => setTimeout(r)); t0 = performance.now(); }      // in slices: the game goes on meanwhile
  }
  const tex = new THREE.DataTexture(T, W, rows, THREE.RGBAIntegerFormat, THREE.UnsignedIntType); tex.internalFormat = 'RGBA32UI';
  tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.generateMipmaps = false; tex.unpackAlignment = 4; tex.needsUpdate = true;
  return { tex, width: W, tri: TRI, unit: head.unit, kinds, surfaces: head.surfaces, bytes: T.byteLength, fileBytes: buf.byteLength };
}

/** One part: nv vertices in columns (differences to the vertex before, low bytes then high bytes), then nt triangles; written corner by corner. */
function unpack(b, o, nv, nt, T, at) {
  const c = []; for (let k = 0; k < 5; k++) { const a = new Int32Array(nv); let l = 0; for (let i = 0; i < nv; i++) { const z = b[o + i] | b[o + nv + i] << 8, d = z & 1 ? -(z + 1 >> 1) : z >> 1; l = l + d << 16 >> 16; a[i] = l; } c.push(a); o += nv * 2; }
  const s = new Uint8Array(nv), a = new Uint8Array(nv); for (const q of [s, a]) { let l = 0; for (let i = 0; i < nv; i++) { l = l + b[o + i] & 255; q[i] = l; } o += nv; }
  const [x, y, z, n0, n1] = c, m = nt * 3; let next = 0;
  for (let i = 0; i < m; i++, at += 4) { const v = next - (b[o + i] | b[o + m + i] << 8); if (v === next) next++; T[at] = x[v] & 65535 | y[v] << 16; T[at + 1] = z[v] & 65535 | s[v] << 16 | a[v] << 24; T[at + 2] = n0[v] | n1[v] << 11; }
}

/** A corner of the texture as numbers, for code that builds ordinary geometry: [x, y, z, nx, ny, nz, surface, light]. */
export function corner(M, i, out) {
  const T = M.tex.image.data, a = T[i * 4], b = T[i * 4 + 1], c = T[i * 4 + 2], u = M.unit; out[0] = (a << 16 >> 16) * u; out[1] = (a >> 16) * u; out[2] = (b << 16 >> 16) * u;
  let x = (c & 2047) / 2047 * 2 - 1, y = (c >> 11 & 2047) / 2047 * 2 - 1; const z = 1 - Math.abs(x) - Math.abs(y); if (z < 0) { const t = x; x = (1 - Math.abs(y)) * (x >= 0 ? 1 : -1); y = (1 - Math.abs(t)) * (y >= 0 ? 1 : -1); }
  const l = Math.hypot(x, y, z) || 1; out[3] = x / l; out[4] = y / l; out[5] = z / l; out[6] = b >> 16 & 255; out[7] = (b >>> 24) / 255; return out;
}
