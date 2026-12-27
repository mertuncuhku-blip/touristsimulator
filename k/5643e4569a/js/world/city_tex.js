// Canvas-drawn textures for the city scenes: one array texture of facade / roof / quay tiles, and a few ground textures.
// A facade tile is one window bay by one storey (about 2 m x 3.2 m). Alpha carries the material class of each texel:
//   0 cut-out, 0.35 wall (multiplied by the building's tint), 0.65 trim (kept as drawn), 1 glass (shiny, a room behind, lit at night);
//   0.5 is half tinted: the mortar between bricks, which takes on some of their colour.
// The mip levels are made here and not by the GPU. A plain average of the alpha would turn a far wall into "trim" and the
// house would lose its colour. In a smaller level alpha 0.35..0.65 says how much of the texel's light comes from tinted wall
// (0.35 = all of it) and 0.65..1 how much of the texel is glass.
import * as THREE from '../three.js';
import { rng } from '../core/util.js';

export const LAYER = {
  WIN_A: 0, WIN_B: 1, WIN_C: 2, GROUND: 3, DOOR: 4, SHOP: 5, SHOP_DOOR: 6, BLANK: 7, APT: 8, APT_G: 9, APT_DOOR: 10, COM: 11, COM_G: 12, COM_DOOR: 13,
  STONE: 14, STONE_G: 15, STONE_DOOR: 16, CHURCH: 17, CHURCH_B: 18, STATION: 19, GLASS: 20, BOAT: 21, PLASTER: 22, ROOF_TILE: 23, ROOF_FLAT: 24, ROOF_METAL: 25,
  QUAY: 26, RAIL: 27, GABLE_SPOUT: 28, GABLE_STEP: 29, GABLE_NECK: 30, GABLE_BELL: 31, MANSARD: 32,
  // the layers below exist only in the full-size texture ('medium' and 'high'); the half-size one maps them onto the layers above
  CORNICE: 33, CORNICE_APT: 34, CORNICE_STONE: 35, CHIMNEY: 36, ROOF_UNIT: 37, SKYLIGHT: 38, DORMER: 39, SHOP_B: 40, SHOP_B_DOOR: 41, SHOP_C: 42, SHOP_C_DOOR: 43, WIN_D: 44, GOODS_A: 45, GOODS_B: 46,
  // Paris only. The storeys of a Haussmann front, in the order the facade shader counts on (see FAC_HAUS in city.js):
  // the noble floor, the top floor, the mezzanine, two kinds of plain floor
  H_NOBLE: 47, H_TOP: 48, H_ENTRE: 49, H_MID: 50, H_MID_B: 51,
  // a plainer ground floor and its door, walls that look into a courtyard, an older house with shutters,
  GROUND_B: 52, DOOR_B: 53, COURT: 54, OLD: 55,
  // the undersides and edges of what sticks out (four strips, see TRIM), and cut-out ironwork (four strips, see IRON)
  H_TRIM: 56, IRON: 57,
};
export const LAYERS = 58;
const BASE_LAYERS = 33;
/** What stands in for a layer that a city, or the half-size set, does not have. */
const FALLBACK = { 0: 50, 1: 50, 2: 55, 8: 11, 9: 12, 10: 13, 18: 17, 33: 22, 34: 22, 35: 22, 36: 7, 37: 22, 38: 20, 39: 32, 40: 5, 41: 6, 42: 5, 43: 6, 44: 0, 45: 7, 46: 7, 47: 0, 48: 0, 49: 3, 50: 0, 51: 50, 52: 3, 53: 4, 54: 2, 55: 2, 56: 22, 57: 27 };
/** The strips of H_TRIM and IRON, bottom to top, each a quarter of the tile high. */
export const TRIM = { CORNICE_UNDER: 0, BALCONY_UNDER: 1, CORNICE_FACE: 2, SLAB_TOP: 3 }, IRON = { RAIL_A: 0, RAIL_B: 1, WINDOW: 2, POTS: 3 };
/** The layers a city really uses: what it cannot show is neither painted nor stored. */
function layerSet(style, full) {
  const out = [], paris = style.wall === 'stone', drop = new Set();
  if (style.uniform) for (const l of [8, 9, 10]) drop.add(l);                    // no brick flats
  if (style.uniform) drop.add(18);
  if (style.uniform && !style.gables) for (const l of [28, 29, 30, 31]) drop.add(l);
  if (paris) for (const l of [0, 1, 2, 44]) drop.add(l);
  for (let l = 0; l < LAYERS; l++) if (!drop.has(l) && (l < BASE_LAYERS || (l < 47 ? full : paris && (full || (l !== LAYER.H_MID_B && l !== LAYER.H_TRIM && l !== LAYER.IRON))))) out.push(l);
  return out;
}
/** Where a mansard tile has its dormer, and the real dormer stands: left, foot, right, head as parts of the tile. */
export const DORMER_AT = { stone: [0.289, 0.075, 0.711, 0.742], plaster: [0.328, 0.105, 0.672, 0.652] };
/** How much of a wall's top storey the cornice band takes (see CORNICE below and the facade shader in city.js). */
export const CORNICE_BAND = 0.22;
const CLS = { cut: '#000000', tint: '#595959', half: '#808080', trim: '#a6a6a6', glass: '#ffffff' };
const WHITE = '#efece4', STONE = '#d8d2c4', IRONCOL = '#1b1e21';

function painter(w, h) {
  const a = document.createElement('canvas'), b = document.createElement('canvas'); a.width = b.width = w; a.height = b.height = h;
  const c = a.getContext('2d', { willReadFrequently: true }), m = b.getContext('2d', { willReadFrequently: true });
  const P = {
    c, m, w, h, canvas: a,
    clear(cls = 'tint') { c.setTransform(1, 0, 0, 1, 0, 0); m.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, w, h); c.fillStyle = '#808080'; c.fillRect(0, 0, w, h); m.fillStyle = CLS[cls]; m.fillRect(0, 0, w, h); },
    rect(x, y, ww, hh, col, cls) { c.fillStyle = col; c.fillRect(x, y, ww, hh); if (cls) { m.fillStyle = CLS[cls]; m.fillRect(x, y, ww, hh); } },
    shade(x, y, ww, hh, col) { c.fillStyle = col; c.fillRect(x, y, ww, hh); },
    /** Black (white when a < 0) that fades out across the rectangle; `dir` names the side it is strongest at: t, b, l, r. */
    fade(x, y, ww, hh, a, dir = 't') {
      const g = dir === 't' ? c.createLinearGradient(0, y, 0, y + hh) : dir === 'b' ? c.createLinearGradient(0, y + hh, 0, y) : dir === 'l' ? c.createLinearGradient(x, 0, x + ww, 0) : c.createLinearGradient(x + ww, 0, x, 0);
      const k = a < 0 ? '255,255,255' : '0,0,0'; g.addColorStop(0, `rgba(${k},${Math.abs(a)})`); g.addColorStop(1, `rgba(${k},0)`); c.fillStyle = g; c.fillRect(x, y, ww, hh);
    },
    path(pts, col, cls) { for (const g of [c, m]) { if (g === m && !cls) continue; g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.fillStyle = g === c ? col : CLS[cls]; g.fill(); } },
    both(fn) { fn(c, false); fn(m, true); },
    data() { const A = c.getImageData(0, 0, w, h).data, M = m.getImageData(0, 0, w, h).data; for (let i = 0; i < A.length; i += 4) A[i + 3] = M[i]; return A; },
  };
  return P;
}
const grey = (s, wr = 0.96, wb = 0.92) => `rgb(${s | 0},${s * wr | 0},${s * wb | 0})`;

// ---- shading that is painted in: the same under any sun, like the dirt and the soft dark of a real corner
/** An opening set back in the wall: dark under its head and down both sides. */
function recess(P, x, y, w, h, d = 16, a = 0.4) { P.fade(x, y, w, d, a, 't'); P.fade(x, y, d * 0.5, h, a * 0.55, 'l'); P.fade(x + w - d * 0.5, y, d * 0.5, h, a * 0.55, 'r'); }
/** Dirt that rain has carried down from a ledge. */
function drips(P, r, x, y, w, len, a = 0.18) {
  P.fade(x, y, w, len * 0.3, a * 0.6, 't');
  for (let k = 0; k < w / 10; k++) P.fade(x + r() * (w - 5), y, 2 + r() * 5, len * (0.3 + r() * 0.7), a * (0.35 + r() * 0.65), 't');
}
/** Soft blotches; they wrap around the tile so that it still repeats. */
function clouds(P, r, n, a, s0 = 30, s1 = 90) {
  const c = P.c;
  for (let i = 0; i < n; i++) {
    const x = r() * P.w, y = r() * P.h, s = s0 + r() * (s1 - s0), k = r() < 0.6 ? '0,0,0' : '255,255,255', al = a * (0.4 + r() * 0.6);
    for (const ox of [-P.w, 0, P.w]) for (const oy of [-P.h, 0, P.h]) {
      if (x + ox + s < 0 || x + ox - s > P.w || y + oy + s < 0 || y + oy - s > P.h) continue;
      const g = c.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, s); g.addColorStop(0, `rgba(${k},${al})`); g.addColorStop(1, `rgba(${k},0)`); c.fillStyle = g; c.fillRect(x + ox - s, y + oy - s, 2 * s, 2 * s);
    }
  }
}

function brick(P, r, x0, y0, w, h, bw, bh, lo = 196, hi = 250, mortar = '#8f8a82') {
  P.rect(x0, y0, w, h, mortar, 'half');
  const tbl = []; for (let i = 0; i < 97; i++) tbl.push([(lo + r() * (hi - lo)) * (r() < 0.07 ? 0.72 : 1), 0.94 + r() * 0.04, 0.89 + r() * 0.06]);
  const rows = Math.ceil(h / bh), cols = Math.round(P.w / bw), relief = bh > 6;
  for (let j = 0; j < rows; j++) {
    const off = (j % 2) * bw / 2;
    for (let i = -1; i <= cols; i++) {
      const x = i * bw + off, y = y0 + j * bh;
      const xa = Math.max(x0, x + 0.6), xb = Math.min(x0 + w, x + bw - 0.6), yb = Math.min(y0 + h, y + bh - 0.6);
      if (xb <= xa || yb <= y + 0.6) continue;
      const t = tbl[(j * 13 + ((i + cols) % cols) * 7) % 97];
      P.rect(xa, y + 0.6, xb - xa, yb - y - 0.6, grey(t[0], t[1], t[2]), 'tint');
      if (relief) { P.shade(xa, y + 0.6, xb - xa, 1, 'rgba(255,255,255,0.09)'); P.shade(xa, yb - 1.4, xb - xa, 1.4, 'rgba(0,0,0,0.15)'); }
    }
  }
}
function glass(P, r, x, y, w, h, o = {}) {
  const c = P.c, g = c.createLinearGradient(0, y, 0, y + h); g.addColorStop(0, o.top || '#222b35'); g.addColorStop(1, o.bot || '#394652');
  P.rect(x, y, w, h, g, 'glass');
  c.save(); c.beginPath(); c.rect(x, y, w, h); c.clip();
  if (o.curtain) { c.fillStyle = 'rgba(230,224,208,0.55)'; c.fillRect(x, y, w * 0.2, h); c.fillRect(x + w * 0.8, y, w * 0.2, h); c.fillStyle = 'rgba(230,224,208,0.28)'; c.fillRect(x, y, w, h * 0.12); for (let k = 0; k < 4; k++) { c.fillStyle = 'rgba(0,0,0,0.10)'; c.fillRect(x + w * 0.05 * k, y, 1.5, h); c.fillRect(x + w * (0.8 + 0.05 * k), y, 1.5, h); } }
  if (o.blind) { c.fillStyle = 'rgba(222,216,200,0.5)'; c.fillRect(x, y, w, h * o.blind); for (let k = 0; k < h * o.blind; k += 7) { c.fillStyle = 'rgba(0,0,0,0.12)'; c.fillRect(x, y + k, w, 1.5); } }
  if (o.plant) { c.fillStyle = 'rgba(70,110,60,0.75)'; for (let k = 0; k < 7; k++) { c.beginPath(); c.ellipse(x + w * (0.3 + r() * 0.4), y + h - 14 - r() * 26, 9 + r() * 6, 12 + r() * 8, r() * 3, 0, 7); c.fill(); } c.fillStyle = 'rgba(150,90,60,0.8)'; c.fillRect(x + w * 0.38, y + h - 14, w * 0.24, 14); }
  if (o.goods) {          // a shop window: a pale back board, shelves, and things on show
    c.fillStyle = 'rgba(214,204,186,0.30)'; c.fillRect(x, y + h * 0.42, w, h * 0.58); c.fillStyle = 'rgba(60,50,40,0.5)'; c.fillRect(x, y + h * 0.6, w, 4); c.fillRect(x, y + h * 0.985, w, 6);
    for (let k = 0; k < 11; k++) { c.fillStyle = `hsla(${r() * 360 | 0},${38 + r() * 30 | 0}%,${42 + r() * 28 | 0}%,0.72)`; const gw = 12 + r() * 24, gh = 16 + r() * (k % 2 ? 62 : 36), base = k % 2 ? y + h - 4 : y + h * 0.6; c.fillRect(x + 6 + r() * (w - gw - 12), base - gh, gw, gh); }
  }
  if (o.streak !== 0) { c.fillStyle = 'rgba(205,222,236,0.10)'; c.beginPath(); c.moveTo(x - 10, y + h * 0.55); c.lineTo(x + w + 10, y + h * 0.12); c.lineTo(x + w + 10, y + h * 0.4); c.lineTo(x - 10, y + h * 0.83); c.fill(); }
  c.fillStyle = 'rgba(0,0,0,0.34)'; c.fillRect(x, y, w, 5); c.fillStyle = 'rgba(0,0,0,0.2)'; c.fillRect(x, y, 3, h);
  c.restore();
}
function win(P, r, cx, top, w, h, o = {}) {
  const x = cx - w / 2, f = o.f ?? 9, fc = o.frame || WHITE; P.open = P.flush ? { x: x + f, y: top + f, w: w - 2 * f, h: h - 2 * f, painted: 1 } : { x, y: top, w, h };
  if (o.arch) {
    const n = Math.round((w + 24) / 13), st = (w + 24) / n;
    for (let i = 0; i < n; i++) P.rect(x - 12 + i * st + 0.8, top - 30, st - 1.6, 27, grey(188 + r() * 52), 'tint');
    if (o.key) { P.rect(cx - 9, top - 33, 18, 31, '#e6e1d4', 'trim'); P.shade(cx - 9, top - 4, 18, 2, 'rgba(0,0,0,0.25)'); }
  } else if (o.lintel) { P.rect(x - 10, top - 20, w + 20, 18, o.lintel, 'trim'); P.shade(x - 10, top - 20, w + 20, 2, 'rgba(255,255,255,0.3)'); P.fade(x - 10, top - 2, w + 20, 7, 0.28, 't'); }
  if (o.shutter) for (const s of [-1, 1]) { const sx = s < 0 ? x - 34 : x + w + 2; P.rect(sx, top, 32, h, o.shutter, 'trim'); for (let k = 8; k < h - 6; k += 9) P.shade(sx + 4, top + k, 24, 2, 'rgba(0,0,0,0.3)'); P.shade(sx + (s < 0 ? 32 : -3), top + 3, 3, h, 'rgba(0,0,0,0.25)'); }
  P.shade(x - 3, top - 3, w + 6, h + 3, 'rgba(0,0,0,0.30)');          // the dark joint where the frame sits back in the wall
  P.rect(x, top, w, h, fc, 'trim');
  const gx = x + f, gy = top + f, gw = w - 2 * f, gh = h - 2 * f;
  glass(P, r, gx, gy, gw, gh, o);
  for (const t of o.hbars || []) { P.rect(gx, gy + gh * t - 2.5, gw, 5, fc, 'trim'); P.shade(gx, gy + gh * t + 2.5, gw, 2, 'rgba(0,0,0,0.25)'); }
  for (const [t, a, b] of o.vbars || []) P.rect(gx + gw * t - 2.5, gy + gh * a, 5, gh * (b - a), fc, 'trim');
  recess(P, x, top, w, h, 20, 0.36);
  if (o.sill !== null) { P.rect(x - 9, top + h, w + 18, 10, o.sill || STONE, 'trim'); P.shade(x - 9, top + h, w + 18, 2, 'rgba(255,255,255,0.35)'); P.fade(x - 9, top + h + 10, w + 18, 11, 0.36, 't'); if (o.drip !== 0) drips(P, r, x - 9, top + h + 10, w + 18, 74, o.drip || 0.17); }
}
function plinth(P, hh = 78, col = '#4b4947') { P.rect(0, P.h - hh, P.w, hh, col, 'trim'); P.shade(0, P.h - hh, P.w, 4, 'rgba(255,255,255,0.16)'); P.fade(0, P.h - hh + 4, P.w, 10, 0.22, 't'); P.fade(0, P.h - 26, P.w, 26, 0.45, 'b'); }
function doorLeaf(P, r, x, y, w, h, col, o = {}) {
  P.rect(x, y, w, h, col, 'trim');
  const pw = (w - 30) / (o.cols || 2), rows = o.rows || 3, ph = (h - 40) / rows;
  for (let j = 0; j < rows; j++) for (let i = 0; i < (o.cols || 2); i++) {
    const px = x + 10 + i * (pw + 10), py = y + 12 + j * (ph + 8);
    P.shade(px, py, pw, ph - 4, 'rgba(0,0,0,0.3)'); P.shade(px + 3, py + 3, pw - 6, ph - 10, 'rgba(255,255,255,0.07)'); P.shade(px, py, pw, 2, 'rgba(0,0,0,0.25)');
  }
  P.rect(x + w - 20, y + h * 0.52, 9, 9, '#c9a44a', 'trim'); P.rect(x + w * 0.5 - 18, y + h * 0.6, 36, 6, '#b8943f', 'trim');
  recess(P, x, y, w, h, 22, 0.42); P.fade(x, y + h - 30, w, 30, 0.3, 'b');
}
function fascia(P, col = '#25272a', line = '#d9d4c8') { P.rect(0, 26, P.w, 74, col, 'trim'); P.shade(0, 26, P.w, 5, 'rgba(255,255,255,0.22)'); P.shade(0, 94, P.w, 6, 'rgba(0,0,0,0.4)'); P.rect(0, 18, P.w, 9, line, 'trim'); P.shade(0, 18, P.w, 2, 'rgba(255,255,255,0.3)'); P.fade(0, 27, P.w, 9, 0.3, 't'); }
/** Grain: `n` specks up to `s` + 1 px wide, black or white, up to `a` strong. Cut from sheets that are strewn once and used by every tile; they are let go when the tiles are done (3 MB each). */
const grain = {};
function dropGrain() { for (const k in grain) { grain[k].width = grain[k].height = 0; delete grain[k]; } }
function noise(P, r, n, a = 0.06, s = 3) {
  const D = 3000, k = s | 0; let sheet = grain[k];
  if (!sheet) {
    const w = 768, h = 1024, q = rng(4711 + k); sheet = grain[k] = document.createElement('canvas'); sheet.width = w; sheet.height = h; const g = sheet.getContext('2d', { willReadFrequently: true });
    for (let c = 0; c < 2; c++) for (let l = 1; l < 9; l++) { g.fillStyle = c ? `rgba(255,255,255,${l / 8})` : `rgba(0,0,0,${l / 8})`; for (let i = 0; i < D * w * h / (256 * 512) / 16; i++) g.fillRect(q() * w, q() * h, 1 + q() * s, 1 + q() * s); }
  }
  for (; n > 0; n -= D) { P.c.globalAlpha = Math.min(1, a * Math.min(1, n / D) ** 0.7); P.c.drawImage(sheet, (r() * (768 - P.w)) | 0, (r() * (1024 - P.h)) | 0, P.w, P.h, 0, 0, P.w, P.h); }
  P.c.globalAlpha = 1;
}
function archPath(g, x, y, w, h, pointed) {
  g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + w * (pointed ? 0.75 : 0.5));
  if (pointed) { g.quadraticCurveTo(x + w * 0.04, y + w * 0.2, x + w / 2, y); g.quadraticCurveTo(x + w * 0.96, y + w * 0.2, x + w, y + w * 0.75); } else g.arc(x + w / 2, y + w / 2, w / 2, Math.PI, 0);
  g.lineTo(x + w, y + h); g.closePath();
}

// ---- mip levels that know the classes
const S2L = new Float32Array(256), L2S = new Uint8Array(4097), TW = new Float32Array(256), GW = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; S2L[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; TW[i] = Math.min(1, Math.max(0, (0.65 - c) / 0.3)); GW[i] = Math.min(1, Math.max(0, (c - 0.65) / 0.35)); }
for (let i = 0; i <= 4096; i++) { const c = i / 4096; L2S[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); }
const enc = v => L2S[v >= 1 ? 4096 : (v * 4096 + 0.5) | 0];
/** The next smaller level of one layer (sRGB bytes, class in alpha). `tau`: the mean wall tint of the city, linear. */
function halve(s, sw, sh, tau) {
  const dw = Math.max(1, sw >> 1), dh = Math.max(1, sh >> 1), d = new Uint8Array(dw * dh * 4), fx = sw > 1 ? 2 : 1, fy = sh > 1 ? 2 : 1, n = fx * fy;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    let K = 0, R = 0, G = 0, B = 0, Wr = 0, Wg = 0, Wb = 0, Gl = 0, AR = 0, AG = 0, AB = 0;
    for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) {
      const p = ((y * fy + j) * sw + x * fx + i) * 4, a = s[p + 3], r = S2L[s[p]], g = S2L[s[p + 1]], b = S2L[s[p + 2]];
      AR += r; AG += g; AB += b;
      if (a < 38) continue;                                   // cut out
      const t = TW[a]; K++; R += r; G += g; B += b; Wr += r * t; Wg += g * t; Wb += b * t; Gl += GW[a];
    }
    const o = (y * dw + x) * 4;
    if (K < n * 0.3) { d[o] = enc(AR / n); d[o + 1] = enc(AG / n); d[o + 2] = enc(AB / n); d[o + 3] = 0; continue; }
    const gl = Gl / K;
    if (gl > 0.5) {        // mostly glass: it stays shiny, and the bit of wall in it gets the city's usual tint
      d[o] = enc((R - Wr + Wr * tau[0]) / K); d[o + 1] = enc((G - Wg + Wg * tau[1]) / K); d[o + 2] = enc((B - Wb + Wb * tau[2]) / K); d[o + 3] = Math.round(255 * (0.65 + 0.35 * gl));
    } else {               // the tint must act on the share of light that comes from wall, not on the share of area
      const lw = 0.2126 * Wr + 0.7152 * Wg + 0.0722 * Wb, lt = 0.2126 * R + 0.7152 * G + 0.0722 * B;
      d[o] = enc(R / K); d[o + 1] = enc(G / K); d[o + 2] = enc(B / K); d[o + 3] = Math.round(255 * (0.65 - 0.3 * (lt > 1e-6 ? lw / lt : 0)));
    }
  }
  return d;
}

/** The same for cut-out ironwork: alpha becomes the share of the texel that is iron, so that thin bars fade instead of vanishing. */
function halveSoft(s, sw, sh) {
  const dw = Math.max(1, sw >> 1), dh = Math.max(1, sh >> 1), d = new Uint8Array(dw * dh * 4), fx = sw > 1 ? 2 : 1, fy = sh > 1 ? 2 : 1;
  for (let y = 0; y < dh; y++) for (let x = 0; x < dw; x++) {
    let A = 0, R = 0, G = 0, B = 0;
    for (let j = 0; j < fy; j++) for (let i = 0; i < fx; i++) { const p = ((y * fy + j) * sw + x * fx + i) * 4, a = s[p + 3]; A += a; R += S2L[s[p]] * a; G += S2L[s[p + 1]] * a; B += S2L[s[p + 2]] * a; }
    const o = (y * dw + x) * 4;
    if (A > 0) { d[o] = enc(R / A); d[o + 1] = enc(G / A); d[o + 2] = enc(B / A); } else { d[o] = s[0]; d[o + 1] = s[1]; d[o + 2] = s[2]; }
    d[o + 3] = Math.min(166, Math.round(A / (fx * fy) * 1.08));
  }
  return d;
}

/**
 * Draws the tiles of a city. `res` 1 = 256 x 512 per tile, 0.5 = half of that and only the simple layers (see layerSet).
 * Returns { tex, holes, w, h, layers, map, preview }: `map[layer]` is where a layer of LAYER lies in the texture (or what stands in
 * for it); `holes` tells the facade shader where the opening of each stored layer is and how deep.
 */
export function makeFacadeArray(res = 1, style = {}) {
  const W = 256, H = 512, P = painter(W, H), full = res >= 1;
  P.flush = !!style.flush;               // window frames lie in the face of the wall, only the glass is set back
  const set = layerSet(style, full), count = set.length, L = LAYER;
  const map = new Uint8Array(LAYERS).fill(255); set.forEach((l, i) => { map[l] = i; });
  for (let l = 0; l < LAYERS; l++) { let q = l; for (let k = 0; k < 6 && map[q] === 255 && FALLBACK[q] !== undefined; k++) q = FALLBACK[q]; if (map[l] === 255) map[l] = map[q] === 255 ? map[L.PLASTER] : map[q]; }
  const painted = new Array(count), open = new Float32Array(count * 8);
  const BW = W / 10, BH = H / 48;
  let r = rng(20240);
  /** Draws one tile, if this city has it. Every tile has a seed of its own, so leaving some out does not change the others. */
  const tile = (layer, draw) => {
    if (!set.includes(layer)) return;
    r = rng(20240 + layer * 97); P.open = null; draw();
    const d = P.data(), o = new Uint8Array(W * H * 4), row = W * 4, i = map[layer], O = P.open;
    for (let y = 0; y < H; y++) o.set(d.subarray((H - 1 - y) * row, (H - y) * row), y * row);   // texture row 0 is the bottom
    painted[i] = o;
    // the opening in the wall that this tile shows (see the facade shader): left, foot, right, head; depth in metres, height of the arch, height of a window rail in metres, 1 when the sides of the opening are painted wood and not wall
    if (O) open.set([O.x / W, 1 - (O.y + O.h) / H, (O.x + O.w) / W, 1 - O.y / H, O.d ?? style.recess ?? 0.1, (O.arch || 0) / H, O.rail || 0, O.painted || 0], i * 8);
  };
  // the wall the houses are made of: brick (Amsterdam), painted plaster (Copenhagen, Berlin, Brussels) or cut limestone (Paris)
  const wall = style.wall || 'brick', paris = wall === 'stone';
  // laid once and copied: the bricks of a wall are the slowest thing to paint
  const kept = {};
  const once = (key, draw) => { let k = kept[key]; if (!k) { draw(); k = kept[key] = [P.c, P.m].map(g => { const c = document.createElement('canvas'); c.width = W; c.height = H; c.getContext('2d').drawImage(g.canvas, 0, 0); return c; }); } else { P.clear(); P.c.drawImage(k[0], 0, 0); P.m.drawImage(k[1], 0, 0); } };
  const std = wall === 'plaster' ? () => { P.clear(); P.rect(0, 0, W, H, '#e4e2dc', 'tint'); clouds(P, r, 9, 0.05); noise(P, r, 1500, 0.045, 5); }
    : paris ? () => ashlar()
    : () => { once('brick', () => { P.clear(); brick(P, r, 0, 0, W, H, BW, BH); }); clouds(P, r, 7, 0.05); };
  // a string course under every floor of a plastered or stone house
  const band = hh => { P.rect(0, 0, W, hh, '#f4f2ec', 'tint'); P.shade(0, 0, W, 2, 'rgba(255,255,255,0.25)'); P.fade(0, hh, W, 9, 0.3, 't'); drips(P, r, 0, hh, W, 46, 0.08); };
  const DOORCOL = style.door || '#1f3a2c';
  const foot = (a = 0.4, hh = 22) => P.fade(0, H - hh, W, hh, a, 'b');       // dirt where the wall meets the pavement
  const hole = (x, y, w, h, o = {}) => { P.open = { x, y, w, h, ...o }; };

  /** Smooth render with old stains. */
  const plastered = (col = '#eae7e0') => { P.clear(); P.rect(0, 0, W, H, col, 'tint'); clouds(P, r, 10, 0.055); noise(P, r, 1500, 0.045, 5); for (let k = 0; k < 7; k++) P.fade(r() * W, r() * H * 0.6, 8 + r() * 26, 60 + r() * 160, 0.05, 't'); };

  // ---- cut stone (Paris). One tile is a bay 2.8 m wide.
  /** Smooth ashlar: flat blocks with hair joints, no two quite the same tone. */
  const ashlar = (rows = 8, per = 3, lo = 222, hi = 243) => {
    P.clear(); const bh = H / rows, bw = W / per;
    for (let j = 0; j < rows; j++) {
      const t = Array.from({ length: per }, () => lo + r() * (hi - lo)), y = j * bh;
      for (let i = -1; i < per; i++) {
        const x = i * bw + (j % 2) * bw / 2; P.rect(x, y, bw + 0.5, bh + 0.5, grey(t[(i + per) % per], 0.99, 0.965), 'tint');
        P.shade(x, y, 1.4, bh, 'rgba(60,50,35,0.2)'); P.shade(x + 1.4, y, 1, bh, 'rgba(255,255,255,0.12)');
      }
      P.shade(0, y, W, 1.8, 'rgba(60,50,35,0.24)'); P.shade(0, y + 1.8, W, 1.2, 'rgba(255,255,255,0.16)');
    }
    clouds(P, r, 6, 0.045); noise(P, r, 1100, 0.05, 3);
  };
  /** Channelled ashlar: a deep groove between the courses, as on the lower floors of a Paris house. */
  const rustic = (rows, jh = 6) => {
    P.clear(); const bh = H / rows;
    for (let j = 0; j < rows; j++) {
      const y = j * bh, x0 = (j % 2) * 64 + 20;
      P.rect(0, y, W, bh + 0.5, grey(216 + r() * 14, 0.99, 0.965), 'tint');
      for (let i = 0; i < 2; i++) { const x = x0 + i * 128; P.shade(x, y, 60 + r() * 60, bh, `rgba(${r() < 0.5 ? '0,0,0' : '255,255,255'},${0.02 + r() * 0.04})`); P.shade(x, y + jh, 2, bh - jh, 'rgba(50,42,30,0.3)'); P.shade(x + 2, y + jh, 1.4, bh - jh, 'rgba(255,255,255,0.14)'); }
      P.fade(0, y + bh - 9, W, 9, 0.2, 'b'); P.shade(0, y, W, jh, 'rgba(40,33,22,0.62)'); P.shade(0, y, W, jh * 0.45, 'rgba(20,16,10,0.35)'); P.shade(0, y + jh, W, 2.4, 'rgba(255,255,255,0.3)');
    }
    clouds(P, r, 6, 0.05); noise(P, r, 1200, 0.05, 3);
  };
  /** Outline of an opening whose head is an arch `a` high. */
  const shape = (g, x, y, w, h, a) => { g.beginPath(); g.moveTo(x, y + h); g.lineTo(x, y + a); if (a > 0) g.ellipse(x + w / 2, y + a, w / 2, a, 0, Math.PI, 0); else g.lineTo(x + w, y); g.lineTo(x + w, y + h); g.closePath(); };
  /** The wedge stones round the head of an opening, and the key stone. */
  const wedges = (x, y, w, a, t, n = 9) => {
    const cx = x + w / 2, cy = y + a, R = w / 2, c = P.c;
    c.save(); c.beginPath(); c.moveTo(x - t, cy); c.ellipse(cx, cy, R + t, a + t, 0, Math.PI, 0); c.lineTo(x + w, cy); c.ellipse(cx, cy, R, Math.max(a, 0.1), 0, 0, Math.PI, true); c.closePath(); c.clip();
    c.fillStyle = grey(232, 0.99, 0.965); c.fillRect(x - t, y - t, w + 2 * t, a + t); c.lineWidth = 3; 
    for (let k = 0; k <= n; k++) { const q = Math.PI * (1 + k / n), ex = Math.cos(q), ey = Math.sin(q); c.strokeStyle = 'rgba(45,38,26,0.5)'; c.beginPath(); c.moveTo(cx + ex * R * 0.96, cy + ey * a * 0.96); c.lineTo(cx + ex * (R + t + 4), cy + ey * (a + t + 4)); c.stroke(); c.strokeStyle = 'rgba(255,255,255,0.2)'; c.lineWidth = 1.4; c.beginPath(); c.moveTo(cx + ex * R * 0.96 + 2, cy + ey * a * 0.96 + 1); c.lineTo(cx + ex * (R + t + 4) + 2, cy + ey * (a + t + 4) + 1); c.stroke(); c.lineWidth = 3; }
    c.restore();
    P.m.save(); P.m.fillStyle = CLS.tint; P.m.beginPath(); P.m.ellipse(cx, cy, R + t, a + t, 0, Math.PI, 0); P.m.fill(); P.m.restore();
    keystone(cx, y - t - 2, 24, t + 10);
  };
  const keystone = (cx, y, w, h) => { P.path([[cx - w * 0.62, y], [cx + w * 0.62, y], [cx + w * 0.42, y + h], [cx - w * 0.42, y + h]], '#f3efe5', 'tint'); P.shade(cx - w * 0.62, y, w * 1.24, 3, 'rgba(255,255,255,0.4)'); P.shade(cx - w * 0.3, y + 5, w * 0.6, h * 0.5, 'rgba(0,0,0,0.13)'); P.shade(cx - w * 0.22, y + 7, w * 0.3, h * 0.34, 'rgba(255,255,255,0.3)'); P.fade(cx - w * 0.5, y + h, w, 8, 0.4, 't'); P.fade(cx + w * 0.5, y, 6, h, 0.3, 'l'); };
  /** A moulded stone frame round an opening. */
  const surround = (x, y, w, h, t = 12) => {
    P.rect(x - t, y - t, w + 2 * t, h + t, '#f3f0e7', 'tint'); P.shade(x - t, y - t, w + 2 * t, 2.5, 'rgba(255,255,255,0.4)'); P.shade(x - t, y - t, 2, h + t, 'rgba(255,255,255,0.22)');
    P.shade(x - t * 0.45, y - t * 0.45, w + t * 0.9, 1.8, 'rgba(0,0,0,0.2)'); for (const sx of [x - t * 0.45, x + w + t * 0.45 - 1.8]) P.shade(sx, y - t * 0.45, 1.8, h, 'rgba(0,0,0,0.16)');
    P.fade(x + w + t, y - t + 3, 8, h + t - 3, 0.3, 'l'); P.fade(x - t - 5, y - t + 3, 5, h + t - 3, 0.16, 'r');
  };
  /** A straight hood on two small brackets over a window. */
  const hood = (x, y, w, t = 16, br = 34) => {
    P.rect(x, y, w, t, '#f7f4ec', 'tint'); P.shade(x, y, w, 2.5, 'rgba(255,255,255,0.45)'); P.shade(x, y + t * 0.42, w, 1.8, 'rgba(0,0,0,0.18)'); P.shade(x, y + t * 0.7, w, 1.8, 'rgba(0,0,0,0.14)'); P.fade(x + 2, y + t, w - 2, 20, 0.52, 't'); drips(P, r, x, y + t, w, 40, 0.07);
    if (br) for (const bx of [x + 5, x + w - 18]) { P.rect(bx, y + t, 13, br, '#f1ede3', 'tint'); P.shade(bx, y + t, 2, br, 'rgba(255,255,255,0.3)'); P.shade(bx + 4, y + t + 4, 5, br - 12, 'rgba(0,0,0,0.12)'); P.fade(bx + 13, y + t, 7, br, 0.36, 'l'); P.fade(bx, y + t + br, 13, 9, 0.4, 't'); }
  };
  const GLS = { top: '#1a2128', bot: '#2f3942', streak: full ? 0 : 1 };
  /** A tall window of two leaves with a light above them, painted timber round dark glass; the foot of a French window is a panel. */
  const casement = (x, y, w, h, o = {}) => {
    const F = o.frame || '#e7e3d9', a = o.arch || 0, f = 6, G = P.c, tb = o.transom ? y + h * o.transom : y;
    P.both(g => { g.save(); shape(g, x, y, w, h, a); g.clip(); });
    P.rect(x, y, w, h, F, 'trim');
    if (o.transom) { const n = o.lights || 2, lw = (w - 2 * f - (n - 1) * 4) / n; for (let k = 0; k < n; k++) glass(P, r, x + f + k * (lw + 4), y + f, lw, tb - y - f - 3, GLS); P.rect(x, tb - 3, w, 8, F, 'trim'); P.shade(x, tb - 3, w, 1.6, 'rgba(255,255,255,0.35)'); P.shade(x, tb + 3.6, w, 2.6, 'rgba(0,0,0,0.42)'); }
    const y0 = tb + (o.transom ? 9 : f), y1 = y + h - f - h * (o.panel || 0), lw = w / 2 - f - 7;
    for (const lx of [x + f + 3.5, x + w / 2 + 3.5]) {
      glass(P, r, lx, y0, lw, y1 - y0, GLS); const n = o.panes || 3; for (let k = 1; k < n; k++) { const by = y0 + (y1 - y0) * k / n; P.rect(lx, by - 1.6, lw, 3.2, F, 'trim'); P.shade(lx, by + 1.6, lw, 2, 'rgba(0,0,0,0.4)'); }
      if (o.panel) { P.shade(lx, y1 + 5, lw, h * o.panel - 9, 'rgba(0,0,0,0.12)'); P.shade(lx + 3, y1 + 8, lw - 6, h * o.panel - 15, 'rgba(255,255,255,0.1)'); P.shade(lx, y1 + 5, lw, 2, 'rgba(0,0,0,0.25)'); }
    }
    P.shade(x + w / 2 - 0.8, tb + 5, 1.6, y + h - tb - 5, 'rgba(0,0,0,0.5)'); P.shade(x + w / 2 - 3.4, tb + 5, 1.2, y + h - tb - 5, 'rgba(0,0,0,0.12)'); P.rect(x + w / 2 + 2, y0 + (y1 - y0) * 0.62, 2, 12, '#8d7a4c', 'trim');
    recess(P, x, y, w, h, 18, 0.34); P.both(g => g.restore());
    hole(x, y, w, h, { arch: a, d: o.d, rail: o.rail });
    if (!full && o.rail) railing(x - 2, y + h - o.rail * o.pm, w + 4, o.rail * o.pm);
  };
  const ledge = (x, y, w) => { P.rect(x, y, w, 11, '#eeeae0', 'tint'); P.shade(x, y, w, 2, 'rgba(255,255,255,0.45)'); P.shade(x, y + 7, w, 1.5, 'rgba(0,0,0,0.18)'); P.fade(x + 2, y + 11, w - 2, 14, 0.42, 't'); drips(P, r, x + 4, y + 11, w - 8, 60, 0.13); };
  /** Wrought iron drawn straight onto a wall: what the half-size set shows instead of the cut-out ironwork. */
  const railing = (x, y, w, h) => { P.rect(x, y, w, 4, IRONCOL, 'trim'); P.rect(x, y + h * 0.16, w, 2.5, IRONCOL, 'trim'); P.rect(x, y + h - 5, w, 4, IRONCOL, 'trim'); const n = Math.round(w / 12); for (let k = 0; k <= n; k++) P.rect(x + k * (w - 3) / n, y, 3, h, IRONCOL, 'trim'); };
  /** The long balcony of a floor, painted flat (half-size set only). */
  const longRail = pm => { if (full) return; P.rect(0, H - 12, W, 12, '#efebe1', 'tint'); P.fade(0, H - 5, W, 5, 0.3, 'b'); railing(0, H - 12 - 0.95 * pm, W, 0.95 * pm); };

  if (paris) {
    // the ground floor: arched windows in channelled stone, on a plinth of harder stone (storey about 4.4 m)
    const base = (hh = 44) => { P.rect(0, H - hh, W, hh, '#c3bcae', 'trim'); P.shade(0, H - hh, W, 3, 'rgba(255,255,255,0.4)'); P.fade(0, H - hh + 3, W, 7, 0.16, 't'); for (const x of [84, 212]) P.shade(x, H - hh, 2, hh, 'rgba(0,0,0,0.28)'); P.fade(0, H - 26, W, 26, 0.42, 'b'); noise(P, r, 260, 0.07, 3); };
    tile(L.GROUND, () => {
      rustic(10); base(); P.rect(0, 0, W, 20, '#f2efe5', 'tint'); P.shade(0, 0, W, 3, 'rgba(255,255,255,0.35)'); P.shade(0, 12, W, 2, 'rgba(0,0,0,0.2)'); P.fade(0, 20, W, 14, 0.42, 't');
      wedges(48, 86, 160, 74, 34); casement(48, 86, 160, 324, { arch: 74, transom: 0.28, lights: 1, panes: 2, frame: '#4b524e', d: 0.36, rail: 0.9, pm: 115 }); ledge(38, 410, 180); P.shade(56, 436, 144, 34, 'rgba(0,0,0,0.12)'); P.shade(56, 436, 144, 2, 'rgba(0,0,0,0.24)'); P.shade(56, 468, 144, 2, 'rgba(255,255,255,0.25)');
    });
    // the carriage door: two tall leaves under an arched light with ironwork in it. The timber is drawn pale and coloured by the shader (each house its own); the half-size set has it green.
    tile(L.DOOR, () => {
      const x = 38, w = 180, y = 64, h = H - 64, a = 84, T = full ? '#d9d6ce' : DOORCOL, c = P.c;
      rustic(10); base(); P.rect(0, 0, W, 20, '#f2efe5', 'tint'); P.shade(0, 12, W, 2, 'rgba(0,0,0,0.2)'); P.fade(0, 20, W, 14, 0.42, 't'); wedges(x, y, w, a, 32, 11);
      P.both(g => { g.save(); shape(g, x, y, w, h, a); g.clip(); }); P.rect(x, y, w, h, T, 'trim');
      glass(P, r, x + 9, y + 9, w - 18, a + 22, GLS); for (let k = 0; k < 9; k++) { const q = Math.PI * (1 + k / 8); P.both((g, m) => { g.strokeStyle = m ? CLS.trim : IRONCOL; g.lineWidth = 3; g.beginPath(); g.moveTo(x + w / 2, y + a + 28); g.lineTo(x + w / 2 + Math.cos(q) * w * 0.5, y + a + 28 + Math.sin(q) * (a + 24)); g.stroke(); }); }
      P.both((g, m) => { g.strokeStyle = m ? CLS.trim : IRONCOL; g.lineWidth = 3.5; for (const R of [0.34, 0.68]) { g.beginPath(); g.ellipse(x + w / 2, y + a + 28, w * 0.5 * R, (a + 24) * R, 0, Math.PI, 0); g.stroke(); } });
      const t0 = y + a + 28; P.rect(x, t0, w, 16, T, 'trim'); P.shade(x, t0, w, 3, 'rgba(255,255,255,0.35)'); P.shade(x, t0 + 13, w, 4, 'rgba(0,0,0,0.4)');
      for (const s of [0, 1]) { const lx = x + 8 + s * (w / 2 - 2), lw = w / 2 - 14; for (const [py, ph] of [[t0 + 26, 40], [t0 + 78, 126], [t0 + 216, H - t0 - 216 - 22]]) { P.shade(lx, py, lw, ph, 'rgba(0,0,0,0.2)'); P.shade(lx + 4, py + 5, lw - 8, ph - 9, 'rgba(255,255,255,0.13)'); P.shade(lx + 9, py + 11, lw - 18, ph - 21, 'rgba(0,0,0,0.1)'); P.shade(lx, py, lw, 3, 'rgba(0,0,0,0.32)'); P.shade(lx, py + ph - 2, lw, 2, 'rgba(255,255,255,0.3)'); } }
      P.shade(x + w / 2 - 1.5, t0 + 16, 3, H, 'rgba(0,0,0,0.6)'); for (const s of [-13, 9]) { P.rect(x + w / 2 + s, t0 + 160, 4, 26, '#b8923f', 'trim'); c.fillStyle = '#c9a44a'; c.beginPath(); c.arc(x + w / 2 + s + 2, t0 + 150, 5, 0, 7); c.fill(); }
      P.shade(x, H - 14, w, 14, 'rgba(0,0,0,0.35)'); recess(P, x, y, w, h, 26, 0.4); P.both(g => g.restore());
      for (const sx of [x - 10, x + w + 10]) { P.both((g, m) => { g.fillStyle = m ? CLS.trim : '#a9a294'; g.beginPath(); g.ellipse(sx, H, 13, 46, 0, Math.PI, 0); g.fill(); }); P.fade(sx - 13, H - 16, 26, 16, 0.4, 'b'); }
      hole(x, y, w, h, { arch: a, d: 0.5 });
    });
    // a plainer ground floor (older houses, side streets): straight-headed windows behind bars, plaster or smooth stone
    tile(L.GROUND_B, () => { ashlar(9, 2); base(58); band(16); surround(74, 122, 108, 268, 10); casement(74, 122, 108, 268, { transom: 0.2, panes: 2, frame: '#d9d5cb', d: 0.24, rail: 1.15, pm: 121 }); ledge(60, 390, 136); });
    tile(L.DOOR_B, () => {
      const x = 74, w = 108, y = 86, h = H - 86, T = full ? '#d9d6ce' : '#5a3a26'; ashlar(9, 2); base(58); band(16); surround(x, y, w, h, 14); hood(x - 26, y - 38, w + 52, 15, 0);
      P.rect(x, y, w, h, T, 'trim'); glass(P, r, x + 8, y + 8, w - 16, 58, GLS); for (let k = 1; k < 5; k++) P.rect(x + 8 + k * (w - 16) / 5 - 1.5, y + 8, 3, 58, IRONCOL, 'trim'); P.rect(x + 8, y + 35, w - 16, 3, IRONCOL, 'trim'); P.shade(x, y + 72, w, 3, 'rgba(255,255,255,0.3)'); P.shade(x, y + 80, w, 4, 'rgba(0,0,0,0.4)');
      for (const s of [0, 1]) for (const [py, ph] of [[y + 92, 122], [y + 226, 64], [y + 302, 100]]) { const lx = x + 7 + s * (w / 2 - 2), lw = w / 2 - 12; P.shade(lx, py, lw, ph, 'rgba(0,0,0,0.2)'); P.shade(lx + 4, py + 5, lw - 8, ph - 9, 'rgba(255,255,255,0.13)'); P.shade(lx, py, lw, 3, 'rgba(0,0,0,0.3)'); P.shade(lx, py + ph - 2, lw, 2, 'rgba(255,255,255,0.3)'); }
      P.shade(x + w / 2 - 1.5, y + 84, 3, H, 'rgba(0,0,0,0.55)'); P.rect(x + w / 2 + 6, y + 228, 4, 22, '#b8923f', 'trim'); recess(P, x, y, w, h, 20, 0.36); P.rect(x - 14, H - 14, w + 28, 14, '#b3ac9e', 'trim'); P.shade(x - 14, H - 14, w + 28, 2, 'rgba(255,255,255,0.4)');
      hole(x, y, w, h - 14, { d: 0.28 });
    });
    // the mezzanine: low windows under a flat arch, still channelled; along its top the brackets that carry the balcony (storey about 3 m)
    tile(L.H_ENTRE, () => {
      rustic(7); wedges(69, 150, 118, 22, 40, 7); casement(69, 150, 118, 292, { arch: 22, panes: 2, d: 0.32, rail: 0.55, pm: 172 }); ledge(58, 442, 140);
      P.rect(0, 0, W, 34, '#efebe1', 'tint'); P.shade(0, 24, W, 2, 'rgba(0,0,0,0.2)'); P.fade(0, 34, W, 16, 0.4, 't');
      for (const x of [25, 213]) { P.rect(x, 0, 18, 92, '#f3efe5', 'tint'); P.shade(x, 0, 3, 92, 'rgba(255,255,255,0.35)'); P.shade(x + 6, 10, 6, 66, 'rgba(0,0,0,0.14)'); P.both((g, m) => { g.fillStyle = m ? CLS.tint : '#ebe6da'; g.beginPath(); g.ellipse(x + 9, 92, 9, 9, 0, 0, Math.PI); g.fill(); }); P.fade(x + 18, 0, 11, 94, 0.42, 'l'); P.fade(x, 99, 18, 12, 0.36, 't'); }
    });
    // the noble floor: French windows under a hood, a long balcony at their feet (storey about 3.6 m)
    tile(L.H_NOBLE, () => {
      ashlar(); band(16); surround(71, 138, 114, 374, 13); P.rect(58, 90, 140, 36, '#eeeadf', 'tint'); P.fade(58, 90, 140, 12, 0.3, 't');
      for (let k = 0; k < 7; k++) { const x = 80 + k * 16, y = 108 + Math.sin(k / 6 * Math.PI) * 7; P.c.fillStyle = 'rgba(0,0,0,0.26)'; P.c.beginPath(); P.c.ellipse(x + 1.5, y + 2, 7.5, 6, 0, 0, 7); P.c.fill(); P.c.fillStyle = '#f8f5ee'; P.c.beginPath(); P.c.ellipse(x, y, 6.5, 5, 0, 0, 7); P.c.fill(); P.c.fillStyle = 'rgba(0,0,0,0.14)'; P.c.beginPath(); P.c.arc(x + 1, y + 1, 2.4, 0, 7); P.c.fill(); }
      hood(43, 70, 170, 19, 46); casement(71, 138, 114, 368, { transom: 0.2, panel: 0.13, panes: 3, d: 0.3 }); P.rect(58, 506, 140, 6, '#cfc9bc', 'tint'); longRail(140);
    });
    // the plain floors: a window with a rail of its own (storey about 3.1 m)
    tile(L.H_MID, () => { ashlar(); band(12); surround(74, 104, 108, 362, 11); hood(54, 66, 148, 14, 22); casement(74, 104, 108, 362, { transom: 0.21, panel: 0.1, panes: 3, d: 0.28, rail: 0.92, pm: 163 }); ledge(56, 466, 144); });
    tile(L.H_MID_B, () => {
      ashlar(); band(12); surround(74, 104, 108, 362, 12); for (const x of [50, 188]) { P.rect(x, 92, 18, 40, '#f3f0e7', 'tint'); P.shade(x, 92, 18, 2, 'rgba(255,255,255,0.4)'); P.fade(x, 132, 18, 9, 0.36, 't'); } keystone(128, 70, 30, 38);
      casement(74, 104, 108, 362, { transom: 0.21, panel: 0.1, panes: 3, d: 0.28, rail: 0.92, pm: 163 }); ledge(56, 466, 144); for (const x of [0, 226]) { P.shade(x + 4, 120, 22, 300, 'rgba(0,0,0,0.07)'); P.shade(x + 4, 120, 22, 2, 'rgba(0,0,0,0.2)'); P.shade(x + 4, 418, 22, 2, 'rgba(255,255,255,0.3)'); }
    });
    // the top floor under the cornice: lower and plainer, a long balcony again
    tile(L.H_TOP, () => { ashlar(); surround(76, 152, 104, 360, 10); keystone(128, 122, 24, 32); P.rect(0, 40, W, 9, '#f3f0e7', 'tint'); P.shade(0, 40, W, 2, 'rgba(255,255,255,0.35)'); P.fade(0, 49, W, 10, 0.32, 't'); casement(76, 152, 104, 354, { panel: 0.12, panes: 3, d: 0.26 }); P.rect(64, 506, 128, 6, '#cfc9bc', 'tint'); longRail(163); });
    // an older house: smooth plaster, louvred shutters folded back against the wall. The shutters are drawn pale and coloured by the shader.
    tile(L.OLD, () => {
      plastered(); P.rect(0, 0, W, 9, '#efece4', 'tint'); P.fade(0, 9, W, 8, 0.24, 't'); surround(80, 122, 96, 340, 7);
      for (const [x, sg] of [[27, 1], [183, -1]]) { P.fade(x + (sg > 0 ? -4 : 46), 126, 6, 334, 0.3, sg > 0 ? 'r' : 'l'); P.rect(x, 122, 46, 338, '#dcdad3', 'trim'); P.shade(x, 122, 46, 2, 'rgba(255,255,255,0.4)'); for (const [ly, lh] of [[132, 150], [292, 158]]) { P.shade(x + 5, ly, 36, lh, 'rgba(0,0,0,0.1)'); for (let k = 0; k < lh - 3; k += 6.5) { P.shade(x + 6, ly + k, 34, 2.6, 'rgba(0,0,0,0.42)'); P.shade(x + 6, ly + k + 2.6, 34, 1.6, 'rgba(255,255,255,0.22)'); } } P.fade(x, 456, 46, 8, 0.3, 'b'); }
      casement(80, 122, 96, 338, { panes: 4, d: 0.2, rail: 0.9, pm: 155 }); ledge(66, 460, 124);
    });
    // what looks into a courtyard: plaster, a plain window, a downpipe's worth of dirt
    tile(L.COURT, () => { plastered(); casement(82, 134, 92, 290, { panes: 3, d: 0.16, frame: '#d8d4ca' }); ledge(74, 424, 108); drips(P, r, 78, 436, 100, 76, 0.16); });
  } else if (wall === 'plaster') {
    tile(L.WIN_A, () => { std(); band(12); win(P, r, 128, 86, 140, 298, { lintel: '#efece4', hbars: [0.5], vbars: [[0.5, 0, 1]] }); });
    tile(L.WIN_B, () => { std(); band(12); win(P, r, 128, 86, 140, 298, { hbars: [0.333, 0.667], vbars: [[0.5, 0, 1]], curtain: 1 }); });
    tile(L.WIN_C, () => { std(); band(12); win(P, r, 128, 104, 122, 262, { lintel: '#efece4', hbars: [0.5], vbars: [[0.5, 0, 1]], blind: 0.3 }); });
    // a window in a moulded frame with a little hood over it
    tile(L.WIN_D, () => {
      std(); band(12); P.rect(40, 62, 176, 346, '#f0eee7', 'tint'); P.fade(216, 62, 7, 346, 0.16, 'l'); P.fade(33, 62, 7, 346, 0.16, 'r'); P.rect(30, 48, 196, 15, '#f6f4ee', 'tint'); P.shade(30, 48, 196, 2, 'rgba(255,255,255,0.3)'); P.fade(30, 63, 196, 10, 0.34, 't');
      win(P, r, 128, 84, 132, 300, { hbars: [0.28], vbars: [[0.5, 0.28, 1]] });
    });
    tile(L.GROUND, () => {      // a ground floor with drawn joints
      std(); for (let k = 0; k < 9; k++) { P.shade(0, 60 + k * 50, W, 3, 'rgba(0,0,0,0.16)'); P.shade(0, 63 + k * 50, W, 1.5, 'rgba(255,255,255,0.14)'); }
      plinth(P, 70, '#55534f'); band(16); win(P, r, 128, 70, 150, 318, { hbars: [0.3], vbars: [[0.5, 0.3, 1]], plant: 1 });
    });
  } else {
    tile(L.WIN_A, () => { std(); win(P, r, 128, 72, 150, 312, { arch: 1, key: 1, hbars: [0.3], vbars: [[0.5, 0.3, 1]] }); });
    tile(L.WIN_B, () => { std(); win(P, r, 128, 72, 150, 312, { arch: 1, hbars: [0.333, 0.667], vbars: [[0.5, 0, 1]], curtain: 1 }); });
    tile(L.WIN_C, () => { std(); win(P, r, 128, 104, 118, 262, { lintel: STONE, hbars: [0.5], vbars: [[0.5, 0, 1]], shutter: '#24402f', blind: 0.3 }); for (const ax of [22, 234]) P.rect(ax - 3, 40, 6, 34, '#2a2725', 'trim'); });
    // a tall sash window of six panes under a white stone lintel, flowers on the sill
    tile(L.WIN_D, () => {
      std(); win(P, r, 128, 80, 138, 304, { lintel: '#e9e4d6', hbars: [0.333, 0.667], vbars: [[0.5, 0, 1]], blind: 0.16 });
      P.rect(62, 366, 132, 20, '#3d2c22', 'trim'); for (let k = 0; k < 14; k++) { P.c.fillStyle = `hsl(${[350, 20, 300, 48][k % 4]},62%,${46 + r() * 16 | 0}%)`; P.c.beginPath(); P.c.arc(68 + r() * 120, 356 + r() * 12, 4 + r() * 3, 0, 7); P.c.fill(); } for (let k = 0; k < 16; k++) { P.c.fillStyle = `rgba(${52 + r() * 30 | 0},${96 + r() * 40 | 0},50,0.9)`; P.c.beginPath(); P.c.arc(64 + r() * 128, 362 + r() * 8, 4 + r() * 4, 0, 7); P.c.fill(); }
    });
    tile(L.GROUND, () => { std(); plinth(P); win(P, r, 128, 44, 164, 356, { arch: 1, key: 1, hbars: [0.24], vbars: [[0.5, 0.24, 1]], plant: 1, drip: 0.1 }); });
  }
  if (!paris) tile(L.DOOR, () => {
    std(); plinth(P); P.shade(45, 36, 166, 476, 'rgba(0,0,0,0.3)'); P.rect(49, 40, 158, 472, WHITE, 'trim'); glass(P, r, 61, 52, 134, 62, { top: '#1b232b' });
    for (const t of [0.25, 0.5, 0.75]) P.rect(61 + 134 * t - 2, 52, 4, 62, WHITE, 'trim');
    doorLeaf(P, r, 61, 126, 134, 372, full ? '#d9d6ce' : DOORCOL); P.rect(40, 498, 176, 14, '#bdb7aa', 'trim'); P.shade(40, 498, 176, 3, 'rgba(255,255,255,0.3)'); P.fade(49, 40, 158, 14, 0.3, 't'); hole(61, 52, 134, 446, { painted: 1, d: Math.max(0.12, style.recess || 0) });
  });

  // shop fronts: wood or painted iron set between the piers of the house, a name board above (the sign hangs in front of it).
  // In the full-size set the timber is drawn pale: the shader gives every shop its own paint (SHOP and SHOP_B; SHOP_C keeps its cream).
  const shop = (door, C) => {
    if (paris) { rustic(10); } else std();
    P.shade(8, 92, 240, 420, 'rgba(0,0,0,0.34)'); P.rect(14, 100, 228, 412, C.wood, 'trim'); fascia(P, C.board, C.line);
    // the timber between the glass: pilasters with a sunk panel and a small capital
    for (const x of [14, 232]) { P.shade(x + 2, 116, 6, 290, 'rgba(0,0,0,0.16)'); P.shade(x + 2, 116, 1.4, 290, 'rgba(0,0,0,0.3)'); P.shade(x + 7, 116, 1.4, 290, 'rgba(255,255,255,0.25)'); }
    if (!door) {
      glass(P, r, 24, 110, 208, 312, { top: '#1d262e', bot: '#3a4650', goods: !full, streak: full ? 0 : 1 }); P.rect(126, 110, 4, 312, C.wood, 'trim'); P.shade(130, 110, 2, 312, 'rgba(0,0,0,0.35)'); P.rect(24, 172, 208, 6, C.wood, 'trim'); P.shade(24, 178, 208, 3, 'rgba(0,0,0,0.4)'); recess(P, 24, 110, 208, 312, 22, 0.4);
      P.rect(14, 426, 228, 86, C.riser, 'trim'); P.shade(14, 426, 228, 3, 'rgba(255,255,255,0.3)'); P.fade(14, 429, 228, 8, 0.3, 't'); for (const px of [26, 134]) { P.shade(px, 442, 96, 50, 'rgba(0,0,0,0.24)'); P.shade(px + 4, 446, 88, 41, 'rgba(255,255,255,0.12)'); P.shade(px, 442, 96, 2, 'rgba(0,0,0,0.3)'); P.shade(px, 490, 96, 2, 'rgba(255,255,255,0.22)'); }
      hole(24, 110, 208, 312, { d: 0.14, painted: 1 });
    } else {
      glass(P, r, 24, 110, 46, 392, { goods: !full }); glass(P, r, 186, 110, 46, 392, { goods: !full }); P.rect(78, 110, 100, 402, C.door || '#1c1d1f', 'trim'); glass(P, r, 90, 122, 76, 340, { top: '#232c34', bot: '#434f59', streak: full ? 0 : 1 }); P.shade(92, 470, 72, 32, 'rgba(0,0,0,0.22)');
      P.rect(152, 290, 5, 64, '#b89a55', 'trim'); recess(P, 78, 110, 100, 402, 24, 0.5); P.rect(70, 500, 116, 12, '#8a867e', 'trim'); P.shade(70, 500, 116, 2, 'rgba(255,255,255,0.3)');
      hole(24, 110, 208, 390, { d: 0.16, painted: 1 });
    }
    P.fade(0, 100, W, 18, 0.42, 't'); foot(0.36);
  };
  const PALE = { wood: '#dedbd3', board: '#d2cfc7', riser: '#d6d3cb', line: '#f2efe7', door: '#d2cfc7' };
  const SHOPS = [full ? PALE : { wood: '#2b2c2e', board: '#25272a', riser: '#3a3836', line: '#d9d4c8' }, PALE, { wood: '#e6e0d2', board: '#5a2026', riser: '#cfc8b8', line: '#efe9da', door: '#3d2a22' }];
  tile(L.SHOP, () => shop(false, SHOPS[0])); tile(L.SHOP_DOOR, () => shop(true, SHOPS[0]));
  tile(L.SHOP_B, () => { shop(false, SHOPS[1]); P.rect(75, 178, 4, 244, SHOPS[1].wood, 'trim'); P.rect(177, 178, 4, 244, SHOPS[1].wood, 'trim'); P.shade(79, 178, 2, 244, 'rgba(0,0,0,0.35)'); P.shade(181, 178, 2, 244, 'rgba(0,0,0,0.35)'); }); tile(L.SHOP_B_DOOR, () => shop(true, SHOPS[1]));
  tile(L.SHOP_C, () => shop(false, SHOPS[2])); tile(L.SHOP_C_DOOR, () => shop(true, SHOPS[2]));

  // What stands in the shop windows of 'medium' and 'high', seen through the glass and a little way behind it (the facade shader
  // moves it with the eye). All that is not a thing is cut out. A tile is one bay wide and one storey high like every other, so a
  // texel is about 0.9 cm wide and 0.7 cm high; the glass shows what lies between y 110 and 422, the things stand on a board at 416.
  const B = 416, K = CLS.trim, hue = (h, sa, l) => `hsl(${h | 0},${sa | 0}%,${l | 0}%)`;
  const sh = (col, draw) => P.both((g, isM) => { g.fillStyle = isM ? K : col; g.beginPath(); draw(g); g.fill(); });
  const box = (x, y, w, h, col) => { P.rect(x, y, w, h, col, 'trim'); P.shade(x, y, w, 2, 'rgba(255,255,255,0.22)'); P.fade(x, y, w, h, 0.22, 'r'); P.shade(x, y + h - 2, w, 2, 'rgba(0,0,0,0.3)'); };
  const lamp = x => { P.rect(x - 1, 96, 2, 62, '#1a1a1a', 'trim'); sh('#d8caa4', g => { g.moveTo(x - 7, 158); g.lineTo(x + 7, 158); g.lineTo(x + 17, 182); g.lineTo(x - 17, 182); g.closePath(); }); P.shade(x - 17, 178, 34, 4, 'rgba(255,244,200,0.6)'); };
  const bottle = (x, base, hgt, col) => { sh(col, g => { g.rect(x - 5, base - hgt * 0.62, 10, hgt * 0.62); g.rect(x - 2, base - hgt, 4, hgt * 0.4); }); P.shade(x - 4, base - hgt * 0.6, 2, hgt * 0.5, 'rgba(255,255,255,0.35)'); P.rect(x - 5, base - hgt * 0.42, 10, hgt * 0.2, '#d8d2c0', 'trim'); };
  // the muted colours of paper, leather, glass and wood; now and then a stronger one
  const goods = () => (r() < 0.16 ? hue([8, 210, 140, 45][(r() * 4) | 0], 38, 34 + r() * 10) : hue([32, 28, 215, 95, 20][(r() * 5) | 0], 8 + r() * 18, 22 + r() * 40));
  // a grocer's or a bookshop: bottles on a stand, boxes piled up with a price card, a rack of books and tins
  tile(L.GOODS_A, () => {
    P.clear('cut'); box(6, B - 58, 92, 58, '#5c4c3c');
    for (let k = 0; k < 6; k++) bottle(16 + k * 14, B - 58, 46 + r() * 18, ['#33472d', '#54391c', '#5c2a25', '#a39f8a'][(r() * 4) | 0]);
    for (let k = 0, y = B; k < 4; k++) { const w = 48 - k * 5 + r() * 6, h = 34 + r() * 14, x = 108 + (52 - w) / 2 + (r() - 0.5) * 6; y -= h; box(x, y, w, h, goods()); P.rect(x + w * 0.3, y + h * 0.3, w * 0.36, h * 0.34, '#d9d3c3', 'trim'); }
    P.rect(166, B - 26, 22, 26, '#e4dfd0', 'trim'); P.shade(169, B - 20, 16, 2, 'rgba(0,0,0,0.5)'); P.shade(169, B - 13, 11, 2, 'rgba(0,0,0,0.4)');
    P.rect(194, B - 236, 4, 236, '#33291f', 'trim'); P.rect(250, B - 236, 4, 236, '#33291f', 'trim');
    for (let k = 0; k < 4; k++) { const sy = B - 6 - k * 60; P.rect(194, sy, 60, 6, '#3f3328', 'trim'); for (let x = 199; x < 243;) { const w = 4 + r() * 6, h = 28 + r() * 20; box(x, sy - h, w, h, goods()); x += w + (r() < 0.2 ? 5 : 0.6); } }
    lamp(60); lamp(150);
  });
  // a clothes shop: two figures, a bag on a block, folded things on a low table
  tile(L.GOODS_B, () => {
    P.clear('cut');
    const figure = (x, coat, legs, skirt) => {
      const top = B - 262, hem = B - (skirt ? 96 : 116), hw = skirt ? 31 : 21;
      sh('#c9c2b4', g => { g.ellipse(x, top + 16, 9, 15, 0, 0, 7); g.rect(x - 3, top + 28, 6, 14); });
      sh(legs, g => { g.rect(x - 11, hem - 4, 9, B - hem - 2); g.rect(x + 2, hem - 4, 9, B - hem - 2); });
      sh(coat, g => { g.moveTo(x - 16, top + 40); g.quadraticCurveTo(x - 27, top + 44, x - 29, top + 64); g.lineTo(x - 31, top + 142); g.lineTo(x - 23, top + 142); g.lineTo(x - 20, top + 76); g.lineTo(x - hw, hem); g.lineTo(x + hw, hem); g.lineTo(x + 20, top + 76); g.lineTo(x + 23, top + 142); g.lineTo(x + 31, top + 142); g.lineTo(x + 29, top + 64); g.quadraticCurveTo(x + 27, top + 44, x + 16, top + 40); g.closePath(); });
      P.shade(x - 1, top + 44, 2, hem - top - 46, 'rgba(0,0,0,0.25)'); P.fade(x + 4, top + 44, 24, hem - top - 46, 0.3, 'r'); P.shade(x - 21, top + 66, 2, 74, 'rgba(0,0,0,0.25)'); P.shade(x + 19, top + 66, 2, 74, 'rgba(0,0,0,0.25)');
      sh('#2a2a2c', g => g.ellipse(x, B - 3, 21, 4, 0, 0, 7));
    };
    figure(44, hue(215, 16, 26), '#24262b', false); figure(108, hue(28, 26, 40), '#a89e8d', true);
    box(150, B - 70, 56, 70, '#c9c3b6'); sh('#5d3c26', g => g.roundRect(160, B - 112, 34, 42, 5));
    P.both((g, isM) => { g.strokeStyle = isM ? K : '#46291a'; g.lineWidth = 3; g.beginPath(); g.ellipse(177, B - 112, 10, 15, 0, Math.PI, 0); g.stroke(); });
    box(214, B - 40, 40, 40, '#3f3328'); for (let k = 0; k < 5; k++) box(217, B - 40 - (k + 1) * 10, 34, 10, goods());
    lamp(178); lamp(236);
  });
  tile(L.BLANK, () => {
    if (paris) { plastered('#d9d5cc'); for (const x of [70, 190]) { P.fade(x - 9, 0, 9, H, 0.07, 'r'); P.shade(x, 0, 2, H, 'rgba(0,0,0,0.1)'); } P.shade(0, 0, W, 2, 'rgba(0,0,0,0.14)'); return; }          // the blind side of a house, waiting for a neighbour
    std(); if (wall === 'brick') for (const [ax, ay] of [[70, 90], [186, 90], [128, 300]]) { P.rect(ax - 3, ay, 6, 38, '#2a2725', 'trim'); P.rect(ax - 9, ay + 16, 18, 5, '#2a2725', 'trim'); } noise(P, r, 500, 0.08);
  });

  const flat = (lo = 214) => { once('flat', () => { P.clear(); brick(P, r, 0, 0, W, H, BW, BH, lo, 246); }); };
  tile(L.APT, () => { flat(); P.rect(0, 0, W, 22, '#b9b5ad', 'trim'); P.fade(0, 22, W, 9, 0.3, 't'); drips(P, r, 0, 22, W, 50, 0.1); win(P, r, 128, 110, 206, 232, { frame: '#3b3e42', f: 7, vbars: [[0.36, 0, 1]], sill: '#b9b5ad', blind: 0.18 }); });
  tile(L.APT_G, () => { flat(); plinth(P, 60, '#6b6862'); win(P, r, 128, 96, 206, 262, { frame: '#3b3e42', f: 7, vbars: [[0.5, 0, 1]], sill: '#b9b5ad', curtain: 1 }); });
  tile(L.APT_DOOR, () => {
    flat(); P.rect(30, 60, 196, 452, '#3b3e42', 'trim'); P.rect(22, 44, 212, 18, '#c2beb6', 'trim'); P.fade(22, 62, 212, 14, 0.4, 't');
    glass(P, r, 40, 72, 110, 426, { top: '#1f262d', bot: '#3c4852' }); P.rect(160, 72, 56, 426, '#55595e', 'trim'); for (let k = 0; k < 6; k++) P.rect(168, 110 + k * 34, 40, 24, '#2e3134', 'trim'); P.rect(140, 280, 5, 64, '#d0d0d0', 'trim'); recess(P, 40, 72, 176, 426, 22, 0.4); foot(0.3); hole(30, 60, 196, 444);
  });

  const plaster = () => { P.clear(); P.rect(0, 0, W, H, '#e2e0da', 'tint'); clouds(P, r, 8, 0.05); noise(P, r, 1800, 0.05, 5); };
  tile(L.COM, () => {
    plaster(); for (const px of [0, 232]) { P.rect(px, 0, 24, H, '#d2d0c9', 'tint'); P.shade(px === 0 ? 22 : 232, 0, 2, H, 'rgba(0,0,0,0.18)'); } P.rect(0, 0, W, 14, '#eeece6', 'trim'); P.fade(0, 14, W, 10, 0.3, 't');
    win(P, r, 128, 76, 168, 318, { frame: '#34373b', f: 7, hbars: [0.22], vbars: [[0.5, 0.22, 1]], sill: '#cfccc4' });
  });
  tile(L.COM_G, () => {
    plaster(); for (const px of [0, 232]) P.rect(px, 0, 24, H, '#d2d0c9', 'tint'); fascia(P, '#3a3530'); glass(P, r, 30, 108, 196, 322, { top: '#26303a', bot: '#48545e', goods: !full, streak: full ? 0 : 1 }); P.rect(26, 104, 204, 4, '#2b2c2e', 'trim'); P.rect(126, 108, 5, 322, '#2b2c2e', 'trim');
    if (!full) { for (let k = 0; k < 8; k++) P.path([[24 + k * 26, 100], [50 + k * 26, 100], [50 + k * 26 - 6, 150], [24 + k * 26 - 6, 150]], k % 2 ? '#e9e4d8' : '#8f2f2a', 'trim'); P.fade(18, 150, 214, 16, 0.4, 't'); }
    P.rect(24, 430, 208, 82, '#5a5650', 'trim'); P.shade(24, 430, 208, 3, 'rgba(255,255,255,0.16)'); recess(P, 30, 108, 196, 322, 20, 0.36); foot(0.36); hole(30, 108, 196, 322, { d: 0.14, painted: 1 });
  });
  tile(L.COM_DOOR, () => {
    plaster(); for (const px of [0, 232]) P.rect(px, 0, 24, H, '#d2d0c9', 'tint'); fascia(P, '#3a3530'); P.rect(44, 104, 168, 408, '#2a2b2d', 'trim'); glass(P, r, 52, 112, 72, 392, { top: '#2a333c', bot: '#4a5660' }); glass(P, r, 132, 112, 72, 392, { top: '#2a333c', bot: '#4a5660' });
    for (const hx of [116, 134]) P.rect(hx, 270, 6, 80, '#c9a44a', 'trim'); recess(P, 44, 104, 168, 408, 22, 0.42); foot(0.3); hole(44, 104, 168, 408, { d: 0.2 });
  });

  // public buildings: big smooth blocks, windows under a pediment, below them an arcade of channelled stone (storey about 4.4 m)
  tile(L.STONE, () => {
    ashlar(11, 3); P.rect(0, 0, W, 13, '#f1ede3', 'tint'); P.shade(0, 0, W, 2, 'rgba(255,255,255,0.35)'); P.fade(0, 13, W, 9, 0.3, 't');
    surround(68, 100, 120, 304, 12); P.path([[42, 66], [214, 66], [128, 28]], '#efebe1', 'tint'); P.path([[66, 60], [190, 60], [128, 34]], '#cfc9bb', 'tint'); P.fade(62, 42, 132, 12, 0.22, 't'); hood(42, 64, 172, 13, 20);
    casement(68, 100, 120, 304, { transom: 0.24, panes: 3, d: 0.34 }); ledge(52, 404, 152); for (const x of [58, 178]) { P.rect(x, 415, 16, 24, '#ece8dd', 'tint'); P.fade(x, 439, 16, 8, 0.3, 't'); }
  });
  tile(L.STONE_G, () => {
    rustic(11, 5); P.rect(0, 0, W, 15, '#f1ede3', 'tint'); P.fade(0, 15, W, 10, 0.36, 't'); wedges(66, 84, 124, 62, 30, 9);
    casement(66, 84, 124, 336, { arch: 62, transom: 0.3, lights: 1, panes: 2, frame: '#dedace', d: 0.42 }); ledge(52, 420, 152);
    P.rect(0, H - 40, W, 40, '#c6bfb1', 'trim'); P.shade(0, H - 40, W, 3, 'rgba(255,255,255,0.35)'); P.shade(126, H - 37, 2, 37, 'rgba(0,0,0,0.25)'); foot(0.42, 28);
  });
  tile(L.STONE_DOOR, () => {
    const x = 46, w = 164, y = 56, h = H - 56, a = 78; rustic(11, 5); P.rect(0, 0, W, 15, '#f1ede3', 'tint'); P.fade(0, 15, W, 10, 0.36, 't'); wedges(x, y, w, a, 32, 11); P.rect(0, H - 40, W, 40, '#c6bfb1', 'trim'); P.shade(0, H - 40, W, 3, 'rgba(255,255,255,0.35)');
    P.both(g => { g.save(); shape(g, x, y, w, h, a); g.clip(); }); P.rect(x, y, w, h, '#4a3424', 'trim'); glass(P, r, x + 10, y + 10, w - 20, a + 14, GLS); P.rect(x + w / 2 - 3, y, 6, a + 30, '#4a3424', 'trim'); P.rect(x, y + a + 24, w, 14, '#553c2a', 'trim'); P.shade(x, y + a + 36, w, 4, 'rgba(0,0,0,0.45)');
    for (const s of [0, 1]) for (let j = 0; j < 3; j++) { const lx = x + 10 + s * (w / 2 - 3), ly = y + a + 50 + j * 106, lw = w / 2 - 17, lh = 92; P.shade(lx, ly, lw, lh, 'rgba(0,0,0,0.24)'); P.shade(lx + 5, ly + 6, lw - 10, lh - 12, 'rgba(255,255,255,0.09)'); P.shade(lx, ly, lw, 3, 'rgba(0,0,0,0.35)'); P.shade(lx, ly + lh - 2, lw, 2, 'rgba(255,255,255,0.18)'); }
    P.shade(x + w / 2 - 2, y + a + 38, 4, h, 'rgba(0,0,0,0.55)'); for (const hx of [-16, 11]) P.rect(x + w / 2 + hx, 306, 5, 26, '#c9a44a', 'trim'); recess(P, x, y, w, h, 28, 0.42); P.both(g => g.restore()); foot(0.36, 20); hole(x, y, w, h, { arch: a, d: 0.55 });
  });

  const chBrick = () => { once('church', () => { P.clear(); brick(P, r, 0, 0, W, H, BW, H / 60, 200, 248); }); clouds(P, r, 8, 0.06); };
  tile(L.CHURCH, () => {
    chBrick(); P.both((g, isM) => { archPath(g, 62, 18, 132, 470, true); g.fillStyle = isM ? CLS.trim : '#d6d0c2'; g.fill(); archPath(g, 76, 40, 104, 436, true); g.fillStyle = isM ? CLS.glass : '#1c2a3d'; g.fill(); });
    P.c.save(); P.c.beginPath(); archPath(P.c, 76, 40, 104, 436, true); P.c.clip(); P.c.strokeStyle = 'rgba(0,0,0,0.45)'; P.c.lineWidth = 1;
    for (let k = -40; k < 60; k++) { P.c.beginPath(); P.c.moveTo(76, 40 + k * 14); P.c.lineTo(180, 40 + k * 14 + 104); P.c.moveTo(180, 40 + k * 14); P.c.lineTo(76, 40 + k * 14 + 104); P.c.stroke(); }
    for (let k = 0; k < 5; k++) { P.c.fillStyle = `hsla(${[210, 350, 40, 200, 120][k]},55%,45%,0.35)`; P.c.fillRect(76, 60 + k * 84, 104, 40); } P.c.restore();
    P.rect(125, 110, 6, 366, '#d6d0c2', 'trim'); P.rect(62, 476, 132, 12, '#d6d0c2', 'trim'); P.fade(62, 488, 132, 10, 0.3, 't');
  });
  tile(L.CHURCH_B, () => { chBrick(); P.rect(88, 0, 80, H, '#8d8880', 'trim'); brick(P, r, 92, 0, 72, H, BW, H / 60, 180, 230); for (let k = 0; k < 9; k++) { P.rect(84, 20 + k * 56, 22, 26, '#d6d0c2', 'trim'); P.rect(150, 48 + k * 56, 22, 26, '#d6d0c2', 'trim'); } P.fade(168, 0, 16, H, 0.3, 'l'); });
  tile(L.STATION, () => {
    std(); for (const by of [0, 150, 438]) { P.rect(0, by, W, 20, '#d9cdb0', 'trim'); P.shade(0, by, W, 2, 'rgba(255,255,255,0.25)'); P.fade(0, by + 20, W, 9, 0.3, 't'); }
    P.both((g, isM) => { archPath(g, 64, 186, 128, 240, false); g.fillStyle = isM ? CLS.trim : '#d9cdb0'; g.fill(); archPath(g, 78, 200, 100, 216, false); g.fillStyle = isM ? CLS.glass : '#232d38'; g.fill(); });
    P.rect(125, 200, 6, 216, WHITE, 'trim'); P.rect(78, 296, 100, 6, WHITE, 'trim'); for (let k = 0; k < 8; k++) P.rect(8 + k * 32, 60, 16, 16, k % 2 ? '#d9cdb0' : '#3b4a5a', 'trim'); recess(P, 78, 230, 100, 186, 20, 0.36); hole(78, 200, 100, 216, { arch: 50, d: 0.3 });
  });

  tile(L.GLASS, () => {
    P.clear('glass'); glass(P, r, 0, 0, W, 380, { top: '#2a3948', bot: '#506272' }); P.rect(0, 380, W, 132, '#3d4a55', 'trim'); P.shade(0, 380, W, 5, 'rgba(255,255,255,0.2)');
    for (const mx of [0, 125]) P.rect(mx, 0, 6, H, '#22262a', 'trim'); P.rect(0, 0, W, 5, '#22262a', 'trim');
  });
  tile(L.BOAT, () => {
    P.clear(); for (let k = 0; k < 16; k++) { P.rect(0, k * 32, W, 32, grey(205 + r() * 40, 0.99, 0.97), 'tint'); P.shade(0, k * 32, W, 3, 'rgba(0,0,0,0.35)'); } P.rect(0, 0, W, 16, WHITE, 'trim');
    win(P, r, 128, 150, 210, 170, { frame: WHITE, f: 8, vbars: [[0.33, 0, 1], [0.66, 0, 1]], curtain: 1, sill: null }); P.open = null; P.rect(0, 470, W, 42, '#2c2e30', 'trim');
  });
  tile(L.PLASTER, () => { plaster(); for (let k = 0; k < 14; k++) { P.c.fillStyle = `rgba(60,50,40,${0.03 + r() * 0.05})`; P.c.fillRect(r() * W, r() * H * 0.5, 6 + r() * 14, 80 + r() * 200); } });

  // roofs. Pantiles: every tile a little different, the odd one replaced or darkened by moss
  tile(L.ROOF_TILE, () => {
    P.clear(); for (let j = 0; j < 16; j++) for (let i = 0; i < 8; i++) {
      const x = i * 32, y = j * 32, s = (186 + r() * 60) * (r() < 0.08 ? 0.74 : 1), wr = 0.97 + r() * 0.05, wb = 0.94 + r() * 0.08, g = P.c.createLinearGradient(x, 0, x + 32, 0);
      g.addColorStop(0, grey(s * 0.66, wr, wb)); g.addColorStop(0.42, grey(s, wr, wb)); g.addColorStop(0.8, grey(s * 0.9, wr, wb)); g.addColorStop(1, grey(s * 0.7, wr, wb));
      P.rect(x, y, 32, 32, g, 'tint'); P.fade(x, y + 22, 32, 10, 0.42, 'b'); P.shade(x, y, 32, 3, 'rgba(255,255,255,0.13)');
    }
  });
  tile(L.ROOF_FLAT, () => { P.clear(); P.rect(0, 0, W, H, '#cfcfcf', 'tint'); clouds(P, r, 14, 0.12, 20, 70); noise(P, r, 9000, 0.22, 3); for (const sy of [128, 384]) { P.shade(0, sy, W, 3, 'rgba(0,0,0,0.25)'); P.shade(0, sy + 3, W, 2, 'rgba(255,255,255,0.1)'); } P.shade(126, 0, 3, H, 'rgba(0,0,0,0.16)'); });
  tile(L.ROOF_METAL, () => {
    P.clear(); for (let i = 0; i < 5; i++) { const x = i * 51.2; P.rect(x, 0, 51.2, H, grey(215 + r() * 25, 1, 1), 'tint'); P.shade(x, 0, 4, H, 'rgba(255,255,255,0.3)'); P.shade(x + 4, 0, 3, H, 'rgba(0,0,0,0.35)'); P.fade(x + 7, 0, 9, H, 0.12, 'l'); }
    for (const sy of [170, 426]) P.shade(0, sy, W, 2, 'rgba(0,0,0,0.2)'); clouds(P, r, 8, 0.07, 20, 60); noise(P, r, 900, 0.06, 6);
  });
  tile(L.QUAY, () => {
    P.clear(); if (paris) { ashlar(12, 3, 190, 226); } else brick(P, r, 0, 0, W, H, BW, BH, 150, 215, '#77736c');
    P.rect(0, 0, W, 44, '#b9b6ae', 'trim'); P.shade(0, 0, W, 3, 'rgba(255,255,255,0.25)'); P.fade(0, 44, W, 14, 0.45, 't'); for (let i = 0; i < 2; i++) P.shade(i * 128, 0, 2, 44, 'rgba(0,0,0,0.3)'); drips(P, r, 0, 44, W, 120, 0.2);
    const g = P.c.createLinearGradient(0, 60, 0, 210); g.addColorStop(0, 'rgba(20,35,20,0)'); g.addColorStop(1, 'rgba(20,35,20,0.6)'); P.shade(0, 60, W, 452, g);
  });
  tile(L.RAIL, () => {
    P.clear('cut'); P.rect(0, 0, W, H, '#1c2620', 'cut');
    for (let i = 0; i < 8; i++) P.rect(i * 32 + 13, 30, 6, 452, '#1c2620', 'trim'); for (const [ry, rh] of [[8, 24], [250, 12], [470, 14]]) P.rect(0, ry, W, rh, '#1c2620', 'trim');
    for (const px of [0, 128]) { P.rect(px - 7, 0, 14, H, '#161e19', 'trim'); P.rect(px + 121, 0, 14, H, '#161e19', 'trim'); } P.shade(0, 8, W, 4, 'rgba(255,255,255,0.18)');
  });

  // a mansard: the steep lower slope of the roof with one dormer per bay (zinc in Paris, slate or dark tiles elsewhere)
  tile(L.MANSARD, () => {
    if (paris) {
      // standing seams; in front of the dormers drawn here stand real ones near the player (see dormers in city.js), so both are the same size
      P.clear(); for (let i = 0; i < 6; i++) { const x = i * W / 6; P.rect(x, 0, W / 6 + 0.5, H, grey(208 + r() * 26, 1, 1), 'tint'); P.shade(x, 0, 2.5, H, 'rgba(255,255,255,0.34)'); P.shade(x + 2.5, 0, 2, H, 'rgba(0,0,0,0.4)'); P.fade(x + 4.5, 0, 8, H, 0.14, 'l'); }
      for (let i = 0; i < 6; i++) { const y = 120 + ((i * 197) % 260); P.shade(i * W / 6 + 5, y, W / 6 - 6, 2, 'rgba(0,0,0,0.26)'); P.shade(i * W / 6 + 5, y + 2, W / 6 - 6, 1.4, 'rgba(255,255,255,0.2)'); }
      clouds(P, r, 9, 0.08, 20, 70); noise(P, r, 700, 0.05, 6); drips(P, r, 0, 10, W, 260, 0.1); P.rect(0, 0, W, 12, '#dfe2e4', 'tint'); P.fade(0, 12, W, 9, 0.4, 't');
      const x = 74, w = 108, y = 132, h = 342; P.fade(x + w, y - 8, 22, h, 0.42, 'l'); P.rect(x, y, w, h, '#ded9cd', 'trim'); P.path([[x - 10, y + 2], [x + w + 10, y + 2], [x + w - 4, y - 22], [128, y - 34], [x + 4, y - 22]], '#aab0b5', 'trim'); P.shade(x - 10, y, w + 20, 4, 'rgba(0,0,0,0.22)'); P.fade(x, y + 4, w, 12, 0.4, 't');
      P.both(g => g.save()); casement(x + 16, y + 20, w - 32, h - 34, { panes: 3, d: 0.12, frame: '#e4e0d6' }); P.both(g => g.restore()); P.open = null; P.fade(0, H - 30, W, 30, 0.45, 'b');
      return;
    }
    P.clear(); for (let i = 0; i < 6; i++) { const x = i * W / 6; P.rect(x, 0, W / 6, H, grey(212 + r() * 28, 1, 1), 'tint'); P.shade(x, 0, 3, H, 'rgba(255,255,255,0.22)'); P.shade(x + 3, 0, 2, H, 'rgba(0,0,0,0.3)'); }
    for (const sy of [170, 340]) P.shade(0, sy, W, 3, 'rgba(0,0,0,0.22)'); clouds(P, r, 6, 0.06, 20, 60); noise(P, r, 700, 0.06, 6);
    P.rect(0, 0, W, 16, '#cfd2d4', 'tint'); P.fade(0, 16, W, 8, 0.34, 't');
    P.rect(0, 486, W, 26, '#e9e6de', 'trim'); P.fade(0, 468, W, 18, 0.4, 'b'); P.shade(0, 486, W, 4, 'rgba(255,255,255,0.3)');
    // one dormer to the tile (two window axes); the real ones near the player have its place and size (DORMER_AT)
    P.fade(172, 176, 12, 282, 0.4, 'l'); P.rect(84, 176, 88, 282, '#dedad0', 'trim'); P.rect(78, 160, 100, 18, '#8f959b', 'trim'); P.shade(78, 160, 100, 3, 'rgba(255,255,255,0.3)'); P.fade(84, 178, 88, 12, 0.4, 't');
    win(P, r, 128, 196, 66, 246, { f: 6, hbars: [0.34], vbars: [[0.5, 0, 1]], sill: null }); P.open = null;
  });

  // gables: the tile spans the house width and the height of the roof plus a little
  const gable = (layer, outline) => tile(layer, () => {
    P.clear('cut'); P.rect(0, 0, W, H, '#8f8a84', 'cut');
    const pts = outline.map(([x, y]) => [x * W, H - y * H]);
    P.both(g => { g.save(); g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.clip(); });
    if (wall === 'brick') brick(P, r, 0, 0, W, H, 9.6, 7.5); else { P.rect(0, 0, W, H, '#e4e2dc', 'tint'); noise(P, r, 900, 0.045, 5); }
    P.both((g, isM) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.strokeStyle = isM ? CLS.trim : WHITE; g.lineWidth = 22; g.stroke(); g.restore(); });
    win(P, r, 128, H * 0.5, 54, 110, { f: 6, hbars: [0.5], vbars: [[0.5, 0, 1]], sill: STONE, drip: 0 }); P.open = null;
    P.rect(122, H * 0.5 - 76, 12, 40, '#2a2420', 'trim'); P.rect(126, H * 0.5 - 40, 4, 14, '#111', 'trim');
  });
  gable(L.GABLE_SPOUT, [[0, 0], [1, 0], [0.585, 0.83], [0.585, 1], [0.415, 1], [0.415, 0.83]]);
  { const o = [[0, 0]], n = 5; for (let k = 0; k < n; k++) { o.push([k * 0.08, (k + 1) * 0.17]); o.push([(k + 1) * 0.08, (k + 1) * 0.17]); } o.push([0.4, 1], [0.6, 1]); for (let k = n - 1; k >= 0; k--) { o.push([1 - (k + 1) * 0.08, (k + 1) * 0.17]); o.push([1 - k * 0.08, (k + 1) * 0.17]); } o.push([1, 0]); gable(L.GABLE_STEP, o); }
  { const o = [[0, 0], [0, 0.16]]; for (let k = 0; k <= 8; k++) { const t = k / 8; o.push([0.27 * Math.sin(t * Math.PI / 2) ** 1.5, 0.16 + 0.26 * (1 - Math.cos(t * Math.PI / 2))]); } o.push([0.27, 0.84]);
    for (let k = 0; k <= 8; k++) { const a = Math.PI - k / 8 * Math.PI; o.push([0.5 + 0.23 * Math.cos(a), 0.84 + 0.16 * Math.sin(a)]); } o.push([0.73, 0.84]);
    for (let k = 8; k >= 0; k--) { const t = k / 8; o.push([1 - 0.27 * Math.sin(t * Math.PI / 2) ** 1.5, 0.16 + 0.26 * (1 - Math.cos(t * Math.PI / 2))]); } o.push([1, 0.16], [1, 0]); gable(L.GABLE_NECK, o); }
  { const o = [[0, 0]], hw = t => 0.2 + 0.3 * (1 - t) ** 2.2;
    for (let k = 0; k <= 16; k++) o.push([0.5 - hw(k / 16), k / 16 * 0.82]);
    for (let k = 1; k < 10; k++) { const a = Math.PI - k / 10 * Math.PI; o.push([0.5 + 0.2 * Math.cos(a), 0.82 + 0.18 * Math.sin(a)]); }
    for (let k = 16; k >= 0; k--) o.push([0.5 + hw(k / 16), k / 16 * 0.82]);
    gable(L.GABLE_BELL, o); }

  // cornices: the band that ends a flat-topped front. Only the lowest CORNICE_BAND of the tile is shown; the drawing is
  // stacked up the whole tile so that the small mip levels average to the same thing.
  const CB = Math.round(H * CORNICE_BAND);
  const cornice = (layer, draw) => tile(layer, () => { P.clear('trim'); for (let y = H - CB; y > -CB; y -= CB) { for (const g of [P.c, P.m]) { g.save(); g.translate(0, y); } draw(); for (const g of [P.c, P.m]) g.restore(); } });
  cornice(L.CORNICE, () => {
    if (paris) {                     // cut stone: a frieze, a row of brackets under the shelf, a lead-covered top
      P.rect(0, 0, W, CB, grey(230, 0.99, 0.965), 'tint'); P.rect(0, 0, W, 8, '#70767c', 'trim'); P.shade(0, 0, W, 2, 'rgba(255,255,255,0.3)');
      P.rect(0, 8, W, 26, grey(246, 0.99, 0.965), 'tint'); P.shade(0, 18, W, 2, 'rgba(0,0,0,0.14)'); P.shade(0, 26, W, 1.5, 'rgba(0,0,0,0.14)'); P.fade(0, 34, W, 30, 0.62, 't');
      for (let k = 0; k < 8; k++) { const x = k * 32 + 8; P.rect(x, 34, 16, 34, grey(240, 0.99, 0.965), 'tint'); P.shade(x, 34, 2, 34, 'rgba(255,255,255,0.35)'); P.fade(x, 34, 16, 14, 0.3, 't'); P.fade(x + 16, 34, 10, 34, 0.42, 'l'); P.fade(x, 68, 16, 8, 0.4, 't'); }
      P.rect(0, 90, W, 7, grey(246, 0.99, 0.965), 'tint'); P.shade(0, 90, W, 1.6, 'rgba(255,255,255,0.35)'); P.fade(0, 97, W, 8, 0.36, 't');
    } else {                         // a painted cornice: white timber on the brick houses, moulded plaster elsewhere
      const A = wall === 'brick' ? '#f1eee6' : '#efebe1', F = wall === 'brick' ? '#e7e3d9' : '#e9e5da';
      P.rect(0, 0, W, CB, F, 'trim'); P.rect(0, 0, W, 9, '#5d6166', 'trim'); P.shade(0, 0, W, 2, 'rgba(255,255,255,0.25)');
      P.rect(0, 9, W, 34, A, 'trim'); P.shade(0, 19, W, 2, 'rgba(0,0,0,0.13)'); P.shade(0, 31, W, 2, 'rgba(0,0,0,0.16)'); P.fade(0, 43, W, 22, 0.55, 't');
      if (wall === 'brick') for (let k = 0; k < 2; k++) { const x = k * 128 + 54; P.rect(x, 43, 20, 46, A, 'trim'); P.fade(x + 20, 43, 9, 46, 0.3, 'l'); P.fade(x, 89, 20, 6, 0.3, 't'); }
      else for (let k = 0; k < 16; k++) { P.rect(k * 16 + 3, 43, 10, 12, A, 'trim'); P.fade(k * 16 + 13, 43, 4, 12, 0.3, 'l'); }
      P.rect(0, 97, W, 10, A, 'trim'); P.shade(0, 97, W, 2, 'rgba(255,255,255,0.3)'); P.fade(0, 107, W, 6, 0.36, 't'); drips(P, r, 0, 60, W, 34, 0.07);
    }
  });
  cornice(L.CORNICE_APT, () => {      // a concrete edge beam under a metal capping
    P.rect(0, 0, W, CB, '#b3afa7', 'trim'); P.rect(0, 0, W, 16, '#3c4044', 'trim'); P.shade(0, 0, W, 3, 'rgba(255,255,255,0.22)'); P.fade(0, 16, W, 12, 0.45, 't');
    for (const x of [0, 128]) P.shade(x, 16, 2, CB - 16, 'rgba(0,0,0,0.2)'); P.shade(0, 62, W, 2, 'rgba(0,0,0,0.12)'); drips(P, r, 0, 16, W, 80, 0.16); P.fade(0, CB - 8, W, 8, 0.3, 'b');
  });
  cornice(L.CORNICE_STONE, () => {    // a classical entablature for the public buildings
    P.rect(0, 0, W, CB, grey(226, 0.985, 0.96), 'tint'); P.rect(0, 0, W, 8, grey(248, 0.985, 0.96), 'tint'); P.rect(0, 8, W, 26, grey(240, 0.985, 0.96), 'tint'); P.shade(0, 20, W, 2, 'rgba(0,0,0,0.14)'); P.fade(0, 34, W, 24, 0.55, 't');
    for (let k = 0; k < 16; k++) { P.rect(k * 16 + 2, 34, 9, 11, grey(240, 0.985, 0.96), 'tint'); P.fade(k * 16 + 11, 34, 5, 11, 0.34, 'l'); }
    for (let k = 0; k < 4; k++) { const x = k * 64 + 20; P.rect(x, 58, 24, 30, grey(236, 0.985, 0.96), 'tint'); for (const gx of [6, 12, 18]) P.shade(x + gx, 60, 2, 26, 'rgba(0,0,0,0.22)'); P.fade(x + 24, 58, 6, 30, 0.2, 'l'); }
    P.shade(0, 90, W, 2, 'rgba(0,0,0,0.2)'); P.rect(0, 92, W, 8, grey(242, 0.985, 0.96), 'tint'); P.shade(0, 104, W, 2, 'rgba(0,0,0,0.14)'); P.fade(0, 108, W, 5, 0.3, 't');
  });
  // a chimney stack, 1 m of wall across the tile and 2 m up it; the top eighth is the stack seen from above
  tile(L.CHIMNEY, () => {
    P.clear(); if (wall === 'brick' || paris) brick(P, r, 0, 64, W, 448, 51.2, 21.3, paris ? 176 : 190, 240, paris ? '#b3ab9c' : undefined); else { P.rect(0, 64, W, 448, '#dedcd5', 'tint'); clouds(P, r, 6, 0.07); noise(P, r, 900, 0.06, 5); }
    if (paris) for (let k = 0; k < 9; k++) { const x = r() * W, y = 100 + r() * 330, s = 30 + r() * 60; const g = P.c.createRadialGradient(x, y, 0, x, y, s); g.addColorStop(0, 'rgba(214,206,188,0.75)'); g.addColorStop(0.7, 'rgba(214,206,188,0.5)'); g.addColorStop(1, 'rgba(214,206,188,0)'); P.c.fillStyle = g; P.c.fillRect(x - s, y - s, 2 * s, 2 * s); }      // patches where the render still holds
    P.fade(0, 92, W, 190, paris ? 0.3 : 0.42, 't'); drips(P, r, 0, 92, W, 240, 0.22); P.rect(0, 64, W, 28, paris ? '#c2bbab' : '#a39f97', 'trim'); P.shade(0, 64, W, 3, 'rgba(255,255,255,0.3)'); P.fade(0, 92, W, 12, 0.5, 't');
    P.rect(0, 492, W, 20, '#565b60', 'trim'); P.shade(0, 492, W, 2, 'rgba(255,255,255,0.2)');
    P.rect(0, 0, W, 64, '#8d8a84', 'trim'); for (const fx of [70, 186]) { P.c.fillStyle = '#9c5c40'; P.c.beginPath(); P.c.ellipse(fx, 32, 44, 22, 0, 0, 7); P.c.fill(); P.c.fillStyle = '#111'; P.c.beginPath(); P.c.ellipse(fx, 32, 32, 15, 0, 0, 7); P.c.fill(); }
  });
  // the housing of a lift or a plant room on a flat roof
  tile(L.ROOF_UNIT, () => {
    P.clear('trim'); P.rect(0, 0, W, H, '#a9aaa6', 'trim'); for (let k = 0; k < 4; k++) { P.shade(k * 64, 0, 2, H, 'rgba(0,0,0,0.2)'); P.shade(k * 64 + 2, 0, 2, H, 'rgba(255,255,255,0.12)'); } clouds(P, r, 7, 0.06);
    P.rect(22, 150, 96, 190, '#2c2f33', 'trim'); for (let k = 0; k < 14; k++) { P.shade(26, 156 + k * 13, 88, 5, 'rgba(255,255,255,0.16)'); P.shade(26, 161 + k * 13, 88, 4, 'rgba(0,0,0,0.4)'); }
    P.rect(150, 190, 82, 322, '#6f7377', 'trim'); P.shade(150, 190, 82, 3, 'rgba(0,0,0,0.3)'); P.shade(150, 190, 3, 322, 'rgba(0,0,0,0.3)'); P.rect(160, 350, 8, 22, '#d0d0d0', 'trim');
    P.rect(0, 0, W, 28, '#3a3e42', 'trim'); P.shade(0, 0, W, 3, 'rgba(255,255,255,0.2)'); P.fade(0, 28, W, 16, 0.45, 't'); drips(P, r, 0, 28, W, 150, 0.16); foot(0.4, 36);
  });
  // a roof window seen from outside
  tile(L.SKYLIGHT, () => { P.clear('trim'); P.rect(0, 0, W, H, '#3b3f44', 'trim'); P.shade(0, 0, W, 5, 'rgba(255,255,255,0.22)'); P.shade(0, 0, 5, H, 'rgba(255,255,255,0.12)'); glass(P, r, 26, 40, 204, 432, { top: '#1b242c', bot: '#34414c' }); P.rect(124, 40, 8, 432, '#3b3f44', 'trim'); recess(P, 26, 40, 204, 432, 18, 0.4); });
  // the front of a dormer: the tile is the whole face (about 1.2 m by 1.3 m; in Paris 1.2 m by 1.9 m, the same as on MANSARD)
  tile(L.DORMER, () => {
    if (paris) {
      P.clear('trim'); P.rect(0, 0, W, H, '#ded9cd', 'trim'); noise(P, r, 500, 0.06, 4); P.shade(0, 40, 5, H - 40, 'rgba(255,255,255,0.3)'); P.fade(W - 14, 40, 14, H - 40, 0.2, 'r');
      P.rect(0, 0, W, 40, '#9aa1a7', 'trim'); P.shade(0, 0, W, 5, 'rgba(255,255,255,0.35)'); P.shade(0, 26, W, 3, 'rgba(0,0,0,0.25)'); P.fade(0, 40, W, 30, 0.55, 't');
      casement(38, 72, 180, 404, { panes: 3, d: 0.12, frame: '#e4e0d6' }); P.rect(20, 476, 216, 16, '#cdd1d4', 'trim'); P.shade(20, 476, 216, 3, 'rgba(255,255,255,0.4)'); P.fade(20, 492, 216, 20, 0.4, 't');
      return;
    }
    P.clear('trim'); P.rect(0, 0, W, H, '#e9e6de', 'trim'); P.rect(0, 0, W, 46, '#dcd8ce', 'trim'); P.shade(0, 0, W, 6, 'rgba(255,255,255,0.3)'); P.fade(0, 46, W, 24, 0.4, 't');
    glass(P, r, 34, 84, 188, 370, { top: '#1c252d', bot: '#35424d' }); P.rect(122, 84, 12, 370, '#efece4', 'trim'); P.rect(34, 250, 188, 18, '#efece4', 'trim'); recess(P, 34, 84, 188, 370, 30, 0.4);
    P.rect(0, 470, W, 42, '#d3cfc4', 'trim'); P.shade(0, 470, W, 5, 'rgba(255,255,255,0.3)'); P.fade(0, 454, W, 16, 0.25, 'b');
  });

  // four strips of stonework that is seen from below or edge on (see TRIM): the tile is a bay wide, a strip runs from the wall (bottom) to the outer edge (top)
  tile(L.H_TRIM, () => {
    P.clear(); const S = H / 4, at = k => H - (k + 1) * S;
    let y = at(TRIM.CORNICE_UNDER);      // under the cornice: brackets with sunk fields between them
    P.rect(0, y, W, S, grey(206, 0.99, 0.965), 'tint'); P.shade(0, y + 26, W, S - 26, 'rgba(0,0,0,0.3)'); P.fade(0, y + 20, W, S - 20, 0.5, 'b'); P.shade(0, y + 9, W, 4, 'rgba(0,0,0,0.3)'); P.shade(0, y + 24, W, 2, 'rgba(0,0,0,0.35)');
    for (let k = 0; k < 8; k++) { const x = k * 32 + 7; P.rect(x, y + 30, 18, S - 30, grey(222, 0.99, 0.965), 'tint'); P.fade(x, y + 30, 18, S - 30, 0.4, 'b'); P.shade(x, y + 30, 2, S - 30, 'rgba(255,255,255,0.25)'); P.fade(x + 18, y + 30, 8, S - 30, 0.35, 'l'); P.fade(x + 7, y + 40, 2, S - 50, 0.3, 't'); }
    y = at(TRIM.BALCONY_UNDER);          // under a balcony: a slab with a moulded edge on two brackets per bay
    P.rect(0, y, W, S, grey(204, 0.99, 0.965), 'tint'); clouds(P, r, 3, 0.05); P.rect(0, y, W, 18, grey(226, 0.99, 0.965), 'tint'); P.shade(0, y + 16, W, 2.5, 'rgba(0,0,0,0.35)'); P.shade(0, y + 7, W, 2, 'rgba(0,0,0,0.22)'); P.fade(0, y + 18, W, 12, 0.28, 't'); P.fade(0, y + 40, W, S - 40, 0.55, 'b');
    for (const x of [25, 213]) { P.fade(x - 12, y + 22, 12, S - 22, 0.4, 'r'); P.fade(x + 18, y + 22, 12, S - 22, 0.4, 'l'); P.rect(x, y + 20, 18, S - 20, grey(228, 0.99, 0.965), 'tint'); P.fade(x, y + 50, 18, S - 50, 0.4, 'b'); P.shade(x + 5, y + 26, 2, S - 34, 'rgba(0,0,0,0.2)'); P.shade(x + 11, y + 26, 2, S - 34, 'rgba(0,0,0,0.2)'); }
    y = at(TRIM.CORNICE_FACE);           // the moulded edge of the cornice under its zinc gutter
    P.rect(0, y, W, S, grey(238, 0.99, 0.965), 'tint'); P.rect(0, y, W, 26, '#8d949b', 'trim'); P.shade(0, y, W, 5, 'rgba(255,255,255,0.4)'); P.fade(0, y + 26, W, 26, 0.5, 't'); P.fade(0, y + 52, W, 30, -0.2, 't'); P.shade(0, y + 84, W, 4, 'rgba(0,0,0,0.3)'); P.shade(0, y + 88, W, 3, 'rgba(255,255,255,0.35)'); P.fade(0, y + 91, W, S - 91, 0.24, 'b'); drips(P, r, 0, y + 26, W, 80, 0.14); for (const x of [62, 190]) P.shade(x, y + 26, 1.6, S - 26, 'rgba(0,0,0,0.25)');
    y = at(TRIM.SLAB_TOP);               // the slab from above
    P.rect(0, y, W, S, '#b9b4a8', 'trim'); noise(P, r, 500, 0.1, 4); P.fade(0, y + S - 30, W, 30, 0.35, 'b'); P.shade(0, y, W, 4, 'rgba(255,255,255,0.3)');
  });
  // cut-out ironwork, four strips (see IRON). A balcony strip is 1.12 m high: the edge of the slab, then the railing.
  tile(L.IRON, () => {
    P.clear('cut'); P.rect(0, 0, W, H, IRONCOL, 'cut'); const S = H / 4, at = k => H - (k + 1) * S;
    const ink = (lw, draw) => P.both((g, m) => { g.strokeStyle = m ? CLS.trim : IRONCOL; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); draw(g); g.stroke(); });
    const bar = (x, y, w, h) => P.rect(x, y, w, h, IRONCOL, 'trim');
    const slab = y => { P.rect(0, y + S - 20, W, 20, '#ece7da', 'trim'); P.shade(0, y + S - 20, W, 2.5, 'rgba(255,255,255,0.4)'); P.shade(0, y + S - 13, W, 2, 'rgba(0,0,0,0.25)'); P.fade(0, y + S - 11, W, 11, 0.3, 'b'); };
    const scroll = (g, x, y, R, dx, dy) => { for (let k = 0; k <= 22; k++) { const t = k / 22, a = t * Math.PI * 2.7, q = R * (1 - t * 0.78), px = x + dx * Math.cos(a) * q, py = y + dy * Math.sin(a) * q; if (k) g.lineTo(px, py); else g.moveTo(px, py); } };
    // A: panels of scrolls round a ring between plain bars
    let y = at(IRON.RAIL_A); slab(y); bar(0, y + 3, W, 4.5); bar(0, y + 14, W, 2.6); bar(0, y + S - 28, W, 3.2);
    for (let k = 0; k < 4; k++) {
      const x = k * 64, c = x + 32, m = y + 57; bar(x - 1.5, y + 5, 3.4, S - 26); bar(x + W - 1.5, y + 5, 3.4, S - 26); for (const e of [9, 55]) bar(x + e - 1, y + 14, 2.2, S - 42);
      ink(2.6, g => { g.moveTo(c + 9, m); g.arc(c, m, 9, 0, 7); }); ink(2.2, g => { scroll(g, c, m - 25, 12, 1, 1); scroll(g, c, m - 25, 12, -1, 1); scroll(g, c, m + 25, 12, 1, -1); scroll(g, c, m + 25, 12, -1, -1); });
      ink(1.8, g => { g.moveTo(c - 20, y + 17); g.bezierCurveTo(c - 6, m - 14, c - 6, m + 14, c - 20, y + S - 30); g.moveTo(c + 20, y + 17); g.bezierCurveTo(c + 6, m - 14, c + 6, m + 14, c + 20, y + S - 30); });
    }
    // B: upright bars under a row of rings, a lozenge in every fifth gap
    y = at(IRON.RAIL_B); slab(y); bar(0, y + 3, W, 4.5); bar(0, y + 20, W, 2.6); bar(0, y + S - 28, W, 3.2);
    for (let k = 0; k < 24; k++) { const x = (k + 0.5) * W / 24; bar(x - 1.2, y + 20, 2.4, S - 44); ink(1.8, g => { g.moveTo(x + 4.4, y + 13.8); g.arc(x, y + 13.8, 4.4, 0, 7); }); }
    for (let k = 0; k < 6; k++) { const x = (k + 0.5) * W / 6, m = y + 62; ink(2, g => { g.moveTo(x, m - 26); g.quadraticCurveTo(x + 11, m, x, m + 26); g.quadraticCurveTo(x - 11, m, x, m - 26); }); }
    // the rail of one window, drawn in metres: 1.18 wide, 0.92 high. Bars at the sides, a panel of scrolls round a ring in the middle.
    y = at(IRON.WINDOW);
    const metal = (lw, draw) => P.both((g, m) => { g.save(); g.translate(0, y); g.scale(W / 1.18, S / 0.92); g.strokeStyle = m ? CLS.trim : IRONCOL; g.lineWidth = lw; g.lineCap = 'round'; g.beginPath(); draw(g); g.stroke(); g.restore(); });
    const hl = (g, yy, x0 = 0, x1 = 1.18) => { g.moveTo(x0, yy); g.lineTo(x1, yy); }, vl = (g, x, y0, y1) => { g.moveTo(x, y0); g.lineTo(x, y1); };
    metal(0.042, g => hl(g, 0.045)); metal(0.018, g => { hl(g, 0.165); hl(g, 0.84); }); metal(0.03, g => { vl(g, 0.015, 0.05, 0.92); vl(g, 1.165, 0.05, 0.92); });
    metal(0.014, g => { for (const x of [0.09, 0.165, 0.24, 0.315, 0.865, 0.94, 1.015, 1.09]) vl(g, x, 0.165, 0.84); }); metal(0.02, g => { vl(g, 0.38, 0.165, 0.84); vl(g, 0.8, 0.165, 0.84); });
    metal(0.013, g => { for (let k = 0; k < 11; k++) { const x = 0.06 + k * 0.106; g.moveTo(x + 0.036, 0.107); g.arc(x, 0.107, 0.036, 0, 7); } });
    metal(0.016, g => { g.moveTo(0.655, 0.5); g.arc(0.59, 0.5, 0.065, 0, 7); for (const [dx, dy] of [[1, 1], [-1, 1], [1, -1], [-1, -1]]) scroll(g, 0.59 + dx * 0.005, 0.5 - dy * 0.19, 0.105, dx, dy); });
    metal(0.012, g => { for (const d of [-1, 1]) { const x = 0.59 + d * 0.19; g.moveTo(x, 0.18); g.bezierCurveTo(0.59 + d * 0.06, 0.42, 0.59 + d * 0.06, 0.58, x, 0.83); } });
    // a row of chimney pots, 2 m long and 0.55 m high
    y = at(IRON.POTS); for (let k = 0; k < 6; k++) { const cx = (k + 0.5) * W / 6 + (r() - 0.5) * 6, h = 74 + r() * 40, w0 = 15 + r() * 2, w1 = 11, col = r() < 0.2 ? '#7d7d78' : `hsl(${15 + r() * 8 | 0},${30 + r() * 14 | 0}%,${36 + r() * 12 | 0}%)`, b = y + S; P.path([[cx - w0, b], [cx + w0, b], [cx + w1, b - h], [cx - w1, b - h]], col, 'trim'); P.rect(cx - w1 - 2.5, b - h - 3, 2 * w1 + 5, 8, col, 'trim'); P.fade(cx, b - h, w0, h, 0.4, 'r'); P.fade(cx - w0, b - h, 7, h, -0.16, 'l'); P.shade(cx - w1, b - h, 2 * w1, 6, 'rgba(0,0,0,0.5)'); }
    P.rect(0, y + S - 6, W, 6, '#aaa496', 'trim');
  });

  // ---- levels. The half-size texture is simply the chain without its first level.
  let tau = [0.3, 0.26, 0.22];
  if (style.brick) { const t = [0, 0, 0]; let sum = 0; for (const [hex, wgt] of style.brick) { sum += wgt; t[0] += S2L[(hex >> 16) & 255] * wgt; t[1] += S2L[(hex >> 8) & 255] * wgt; t[2] += S2L[hex & 255] * wgt; } tau = t.map(v => v / sum); }
  const skip = full ? 0 : 1, w = W >> skip, h = H >> skip, mips = [], soft = set.indexOf(L.IRON);
  for (let l = 0; l < count; l++) {
    let d = painted[l] || new Uint8Array(W * H * 4), lw = W, lh = H, k = 0;
    for (; ;) {
      if (k >= skip) { const m = mips[k - skip] || (mips[k - skip] = { data: new Uint8Array(lw * lh * 4 * count), width: lw, height: lh }); m.data.set(d, l * lw * lh * 4); }
      if (lw === 1 && lh === 1) break;
      d = l === soft ? halveSoft(d, lw, lh) : halve(d, lw, lh, tau); lw = Math.max(1, lw >> 1); lh = Math.max(1, lh >> 1); k++;
    }
    painted[l] = null;
  }
  dropGrain();
  // (three.js fills every given level of an array texture only for this class; with RGBA as the format nothing is compressed)
  const tex = new THREE.CompressedArrayTexture(mips, w, h, count, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.anisotropy = 4;
  tex.needsUpdate = true;
  // two texels per stored layer: [left, foot, right, head] of its opening, [depth in metres, height of the arch, height of the rail in metres, painted sides?]
  const holes = new THREE.DataTexture(open, 2, count, THREE.RGBAFormat, THREE.FloatType); holes.needsUpdate = true;
  const out = mips[0].data;
  return { tex, holes, w, h, layers: count, map, preview: layer => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'), id = g.createImageData(w, h), row = w * 4, base = map[layer] * w * h * 4; for (let y = 0; y < h; y++) id.data.set(out.subarray(base + (h - 1 - y) * row, base + (h - y) * row), y * row); g.putImageData(id, 0, 0); return c; } };
}

function canvasTex(c, rep = true, aniso = 8) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; if (rep) t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = aniso; return t;
}
function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d', { willReadFrequently: true })]; }
/** Strews `n` specks, black (up to `a` strong) or white (up to `b`), over the w x h piece at height y0: written straight into the pixels. */
function speckle(g, r, w, h, n, a, s = 2, y0 = 0, b = a) {
  const id = g.getImageData(0, y0, w, h), d = id.data;
  for (let i = 0; i < n; i++) {
    const white = r() >= 0.5, al = (white ? b : a) * r(), x0 = (r() * w) | 0, yy = (r() * h) | 0, x1 = Math.min(w, x0 + 1 + ((r() * s + 0.5) | 0)), y1 = Math.min(h, yy + 1 + ((r() * s + 0.5) | 0)), add = white ? 255 * al : 0, k = 1 - al;
    for (let y = yy; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * w + x) * 4; d[o] = d[o] * k + add; d[o + 1] = d[o + 1] * k + add; d[o + 2] = d[o + 2] * k + add; }
  }
  g.putImageData(id, 0, y0);
}
/** One paving stone with worn edges: lighter towards the top left, darker at the bottom right. */
function stone(g, x, y, w, h, col, rad = 0) {
  g.fillStyle = col; if (rad) { g.beginPath(); g.roundRect(x, y, w, h, rad); g.fill(); } else g.fillRect(x, y, w, h);
  g.fillStyle = 'rgba(255,255,255,0.10)'; g.fillRect(x + rad, y, w - 2 * rad, 1.5); g.fillRect(x, y + rad, 1.5, h - 2 * rad);
  g.fillStyle = 'rgba(0,0,0,0.16)'; g.fillRect(x + rad, y + h - 2, w - 2 * rad, 2); g.fillRect(x + w - 2, y + rad, 2, h - 2 * rad);
}
/** Draws `fn(x, y)` again shifted by the canvas size where it sticks out, so the texture repeats. */
function wrapped(S, x, y, w, h, fn) { for (const ox of [0, -S, S]) for (const oy of [0, -S, S]) if (x + ox + w > 0 && x + ox < S && y + oy + h > 0 && y + oy < S) fn(x + ox, y + oy); }

/** Bands of the road atlas (S runs along the road, 8 m; each band is 128 px high). */
/** The bands of the road atlas, each a carriageway from side to side. A tile is ROAD_TILE metres of road; the other bands and their stones repeat every 8 m. */
export const ROAD_TILE = 16, BAND = { ROAD2: 0, ROAD4: 1, ROAD: 2, CYCLE: 3, ZEBRA: 4, KERB: 5, COVERS: 6, GUTTER: 7 };

/**
 * Ground and street textures. `style.pave` picks the paving of the city, `style.paving` its colours.
 * `full` adds the bands for crossings, kerb stones, covers and gutters to the road atlas (only drawn on 'medium' and 'high').
 */
export function makeGroundTextures(style = {}, full = true) {
  const r = rng(77), pave = style.pave || 'klinker';
  const pal = style.paving || [[122, 86, 74], [108, 78, 70], [132, 96, 82], [98, 80, 76], [116, 92, 84]];
  const tone = (k = 1, p = pal[(r() * pal.length) | 0]) => `rgb(${p[0] * k | 0},${p[1] * k | 0},${p[2] * k | 0})`;
  // the pavement, 2 m x 2 m
  const [pc, pg] = cv(512, 512);
  if (pave === 'slab') {              // Copenhagen: granite slabs half a metre square, laid in bond, a little uneven in colour
    pg.fillStyle = '#4a4946'; pg.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 4; j++) for (let i = -1; i < 4; i++) { const x = i * 128 + (j % 2) * 64, y = j * 128, c = tone(1.02 + r() * 0.14, pal[(r() * 3) | 0]); wrapped(512, x + 1.5, y + 1.5, 125, 125, (a, b) => stone(pg, a, b, 125, 125, c, 3)); }
    for (let i = 0; i < 30; i++) { pg.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.05})`; pg.beginPath(); pg.ellipse(r() * 512, r() * 512, 6 + r() * 26, 4 + r() * 14, r() * 3, 0, 7); pg.fill(); }
  } else if (pave === 'mosaic') {     // Berlin: small granite setts, none quite square
    pg.fillStyle = '#454442'; pg.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 32; j++) for (let i = -1; i < 32; i++) { const x = i * 16 + (j % 2) * 8 + (r() - 0.5) * 2, y = j * 16 + (r() - 0.5) * 2, s = 12.5 + r() * 2; wrapped(512, x + 1, y + 1, s, s, (a, b) => stone(pg, a, b, s, s, tone(0.78 + r() * 0.4), 3)); }
  } else if (pave === 'asphalt') {    // Paris: poured asphalt pavements, cut into big fields, patched here and there
    pg.fillStyle = tone(0.84, pal[1]); pg.fillRect(0, 0, 512, 512); speckle(pg, r, 512, 512, 16000, 0.15, 2);      // lighter than the roadway: worn, and full of pale grit
    for (let i = 0; i < 26; i++) { const x = r() * 512, y = r() * 512, s = 30 + r() * 80, gr = pg.createRadialGradient(x, y, 0, x, y, s), k = r() < 0.5 ? '0,0,0' : '255,255,255'; gr.addColorStop(0, `rgba(${k},0.07)`); gr.addColorStop(1, `rgba(${k},0)`); wrapped(512, x - s, y - s, 2 * s, 2 * s, (a, b) => { pg.save(); pg.translate(a - (x - s), b - (y - s)); pg.fillStyle = gr; pg.fillRect(x - s, y - s, 2 * s, 2 * s); pg.restore(); }); }
    pg.fillStyle = 'rgba(0,0,0,0.3)'; pg.fillRect(0, 0, 512, 2.5); pg.fillRect(0, 256, 512, 2.5); pg.fillRect(0, 0, 2.5, 256); pg.fillRect(256, 256, 2.5, 256); pg.fillStyle = 'rgba(255,255,255,0.07)'; pg.fillRect(0, 2.5, 512, 1.5); pg.fillRect(0, 258.5, 512, 1.5);
    pg.fillStyle = 'rgba(0,0,0,0.10)'; pg.fillRect(300, 60, 120, 70);
  } else if (pave === 'cobble') {     // Brussels: square blue-stone setts in straight rows
    pg.fillStyle = '#3d3d3c'; pg.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 14; j++) for (let i = -1; i < 14; i++) { const x = i * 36.57 + (j % 2) * 18.3, y = j * 36.57; stone(pg, x + 1.5, y + 1.5, 33.6, 33.6, tone(0.8 + r() * 0.36), 5); if (x < 0) stone(pg, x + 513.5, y + 1.5, 33.6, 33.6, tone(0.8 + r() * 0.36), 5); }
  } else {                            // Amsterdam: clinker bricks
    pg.fillStyle = '#4c4640'; pg.fillRect(0, 0, 512, 512);
    for (let j = 0; j < 20; j++) for (let i = -1; i < 10; i++) { const x = i * 51.2 + (j % 2) * 25.6, y = j * 25.6, c = tone(0.84 + r() * 0.3); stone(pg, x + 1, y + 1, 49.2, 23.6, c); if (x < 0) stone(pg, x + 513, y + 1, 49.2, 23.6, c); }
  }
  speckle(pg, r, 512, 512, 5000, 0.10);
  // the road atlas
  // drawn as bands of 512 x 128, kept as bands of 256 x 256: a carriageway needs its texels across it, where the thin lines are, more than along it
  const NB = full ? 8 : 4, [rc, rg] = cv(256, NB * 256); rg.scale(0.5, 2);
  const grit = (w, h, n, a, y, b) => speckle(rg, r, w / 2, h * 2, n, a, 1, y * 2, b);
  const asphalt = y => { rg.fillStyle = '#444547'; rg.fillRect(0, y, 512, 128); grit(512, 128, 9000, 0.09, y, 0.05); for (let k = 0; k < 3; k++) { rg.fillStyle = `rgba(0,0,0,${0.03 + r() * 0.04})`; rg.fillRect(r() * 512, y + 18 + r() * 80, 40 + r() * 70, 4 + r() * 10); } rg.fillStyle = 'rgba(0,0,0,0.10)'; rg.fillRect(0, y + 26, 512, 14); rg.fillRect(0, y + 88, 512, 14); };
  const PAINT = 'rgba(232,232,222,0.86)', line = (x, y, w, h) => { rg.fillStyle = PAINT; rg.fillRect(x, y, w, h); for (let k = 0; k < w * h / 60; k++) { rg.fillStyle = 'rgba(68,69,71,0.5)'; rg.fillRect(x + r() * w, y + r() * h, 1 + r() * 3, 1 + r() * 2); } };
  // paint: 0.1 to 0.2 m wide on the streets it lies on (two lanes: 8 to 12 m across, four: 14 to 22), dashes of 3 m
  asphalt(0); for (const x of [0, 256]) line(x, 63, 96, 2); line(0, 7, 512, 1.5); line(0, 119.5, 512, 1.5);                          // two lanes: a broken centre line
  asphalt(128); for (const y of [62, 65, 5, 122]) line(0, 128 + y, 512, 1); for (const x of [40, 296]) for (const y of [32.5, 94.5]) line(x, 128 + y, 96, 1);   // four lanes
  asphalt(256);                                                                                                                     // no markings: side streets, and where roads cross
  rg.fillStyle = '#8f4438'; rg.fillRect(0, 384, 512, 128); grit(512, 128, 4000, 0.12, 384); line(0, 388, 512, 4); line(0, 504, 512, 4);
  if (full) {
    // zebra stripes on a fresh strip of asphalt: S runs across the road here, 2 m to the tile
    asphalt(512); for (const zx of [0, 256]) line(zx, 512 + 3, 128, 122);
    // kerb stones: the gutter side is at the top of the band
    rg.fillStyle = '#2c2c2d'; rg.fillRect(0, 640, 512, 128);
    for (let i = 0; i < 8; i++) { const s = 112 + r() * 28; rg.fillStyle = `rgb(${s | 0},${s * 0.99 | 0},${s * 0.96 | 0})`; rg.fillRect(i * 64 + 1, 640 + 30, 62, 86); }
    grit(512, 86, 3600, 0.14, 670); rg.fillStyle = 'rgba(255,255,255,0.12)'; rg.fillRect(0, 670, 512, 5); rg.fillStyle = 'rgba(0,0,0,0.28)'; rg.fillRect(0, 748, 512, 8);
    { rg.fillStyle = '#444547'; rg.fillRect(0, 640, 512, 30); const gr = rg.createLinearGradient(0, 640, 0, 670); gr.addColorStop(0, 'rgba(20,20,20,0.1)'); gr.addColorStop(1, 'rgba(12,12,12,0.62)'); rg.fillStyle = gr; rg.fillRect(0, 640, 512, 30); }   // the channel beside the stones: asphalt, darker where the dirt lies
    // four things a quarter of the band each: a manhole lid in its collar, a gully grate, a worn white bar (stop lines), a hydrant lid
    asphalt(768);
    rg.fillStyle = '#6f6c67'; rg.fillRect(0, 768, 128, 128); grit(128, 128, 800, 0.14, 768); rg.strokeStyle = 'rgba(0,0,0,0.4)'; rg.lineWidth = 2; rg.strokeRect(1, 769, 126, 126);
    rg.fillStyle = '#242525'; rg.beginPath(); rg.arc(64, 832, 58, 0, 7); rg.fill(); rg.fillStyle = '#4b4b49'; rg.beginPath(); rg.arc(64, 832, 52, 0, 7); rg.fill();
    rg.strokeStyle = '#2f2f2e'; rg.lineWidth = 3; for (const rad of [14, 28, 42]) { rg.beginPath(); rg.arc(64, 832, rad, 0, 7); rg.stroke(); } for (let k = 0; k < 12; k++) { rg.beginPath(); rg.moveTo(64 + Math.cos(k * 0.5236) * 14, 832 + Math.sin(k * 0.5236) * 14); rg.lineTo(64 + Math.cos(k * 0.5236) * 50, 832 + Math.sin(k * 0.5236) * 50); rg.stroke(); }
    rg.fillStyle = '#303131'; rg.fillRect(128, 768, 128, 128); rg.fillStyle = '#0c0c0c'; for (let k = 0; k < 7; k++) rg.fillRect(140, 778 + k * 16, 104, 9); rg.fillStyle = '#3a3a3a'; rg.fillRect(188, 772, 8, 120); rg.strokeStyle = '#1c1c1c'; rg.lineWidth = 4; rg.strokeRect(130, 770, 124, 124);
    line(256, 768, 128, 128);
    rg.fillStyle = '#5c5a56'; rg.fillRect(384, 768, 128, 128); rg.fillStyle = '#343535'; rg.fillRect(396, 780, 104, 104); rg.fillStyle = '#4d4d4b'; rg.fillRect(402, 786, 92, 92); rg.strokeStyle = '#2f2f2e'; rg.lineWidth = 3; for (let k = 1; k < 4; k++) { rg.beginPath(); rg.moveTo(402 + k * 23, 788); rg.lineTo(402 + k * 23, 876); rg.moveTo(404, 786 + k * 23); rg.lineTo(492, 786 + k * 23); rg.stroke(); }
    // the channel down the middle of a paved street: two rows of flat stones, the joint between them dark and damp
    rg.fillStyle = '#4a4947'; rg.fillRect(0, 896, 512, 128);
    for (let j = 0; j < 2; j++) for (let i = -1; i < 9; i++) { const s = 96 + r() * 44, x = i * 64 + j * 32; stone(rg, x + 1, 896 + 5 + j * 60, 62, 58, `rgb(${s | 0},${s * 0.99 | 0},${s * 0.96 | 0})`, 4); }
    rg.fillStyle = 'rgba(0,0,0,0.3)'; rg.fillRect(0, 896 + 54, 512, 20); grit(512, 128, 2800, 0.12, 896);
  }
  // setts for squares, 2 m x 2 m
  const [sc2, sg] = cv(512, 512); sg.fillStyle = '#3f3e3c'; sg.fillRect(0, 0, 512, 512);
  for (let j = 0; j < 16; j++) for (let i = -1; i < 16; i++) { const s = 114 + r() * 56, x = i * 32 + (j % 2) * 16, c = `rgb(${s | 0},${s * 0.99 | 0},${s * 0.96 | 0})`; stone(sg, x + 1.5, j * 32 + 1.5, 29, 29, c, 5); if (x < 0) stone(sg, x + 513.5, j * 32 + 1.5, 29, 29, c, 5); }
  speckle(sg, r, 512, 512, 4000, 0.09);
  const [gc, gg] = cv(256, 256); gg.fillStyle = '#4f6a36'; gg.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 5000; i++) { gg.fillStyle = `hsla(${85 + r() * 30 | 0},${35 + r() * 25 | 0}%,${22 + r() * 24 | 0}%,0.5)`; gg.fillRect(r() * 256, r() * 256, 1 + r() * 2, 2 + r() * 5); }
  // noise for the shaders, three kinds in one texture: r fine grain, g soft clouds, b streaks that run down a wall
  const [dc, dg] = cv(256, 256); dg.fillStyle = '#808080'; dg.fillRect(0, 0, 256, 256); speckle(dg, r, 256, 256, 14000, 0.22, 2);
  {
    const fine = dg.getImageData(0, 0, 256, 256), [, cg] = cv(256, 256), [, tg] = cv(256, 256);
    cg.fillStyle = '#808080'; cg.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 240; i++) { const x = r() * 256, y = r() * 256, s = 10 + r() * 50, k = r() < 0.5 ? '0,0,0' : '255,255,255', gr = cg.createRadialGradient(0, 0, 0, 0, 0, s); gr.addColorStop(0, `rgba(${k},${0.1 + r() * 0.2})`); gr.addColorStop(1, `rgba(${k},0)`); cg.fillStyle = gr; wrapped(256, x - s, y - s, 2 * s, 2 * s, (a, b) => { cg.save(); cg.translate(a + s, b + s); cg.fillRect(-s, -s, 2 * s, 2 * s); cg.restore(); }); }
    tg.fillStyle = '#000'; tg.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 300; i++) { const x = r() * 256, y = r() * 256, w = 1 + r() * 4, l = 30 + r() * 150, gr = tg.createLinearGradient(0, 0, 0, l); gr.addColorStop(0, `rgba(255,255,255,${0.25 + r() * 0.6})`); gr.addColorStop(1, 'rgba(255,255,255,0)'); tg.fillStyle = gr; wrapped(256, x, y, w, l, (a, b) => { tg.save(); tg.translate(a, b); tg.fillRect(0, 0, w, l); tg.restore(); }); }
    const cl = cg.getImageData(0, 0, 256, 256).data, st = tg.getImageData(0, 0, 256, 256).data, F = fine.data;
    let lo = 255, hi = 0; for (let p = 0; p < cl.length; p += 4) { if (cl[p] < lo) lo = cl[p]; if (cl[p] > hi) hi = cl[p]; }
    for (let p = 0; p < F.length; p += 4) { F[p + 1] = Math.round((cl[p] - lo) * 255 / Math.max(1, hi - lo)); F[p + 2] = st[p]; F[p + 3] = 255; }
    dg.putImageData(fine, 0, 0);
  }
  // leaves: soft clumps with holes, for tree crowns
  const [lc, lg] = cv(256, 256); lg.clearRect(0, 0, 256, 256);
  for (let i = 0; i < 520; i++) { const x = r() * 256, y = r() * 256, s = 7 + r() * 13; lg.fillStyle = `hsla(${88 + r() * 34 | 0},${38 + r() * 22 | 0}%,${20 + r() * 26 | 0}%,1)`; for (const [ox, oy] of [[0, 0], [256, 0], [-256, 0], [0, 256], [0, -256]]) { lg.beginPath(); lg.ellipse(x + ox, y + oy, s, s * 0.62, r() * 3.14, 0, 7); lg.fill(); } }
  // a parked bicycle seen from the side (2 m x 1.1 m)
  const [bc, bg] = cv(256, 128); bg.lineCap = 'round'; bg.strokeStyle = '#151515'; bg.lineWidth = 5;
  for (const wx of [58, 198]) { bg.beginPath(); bg.arc(wx, 82, 38, 0, 7); bg.stroke(); bg.lineWidth = 1; for (let k = 0; k < 10; k++) { bg.beginPath(); bg.moveTo(wx, 82); bg.lineTo(wx + Math.cos(k * 0.628) * 36, 82 + Math.sin(k * 0.628) * 36); bg.stroke(); } bg.lineWidth = 5; }
  bg.strokeStyle = '#ffffff'; bg.lineWidth = 6; bg.beginPath(); bg.moveTo(58, 82); bg.lineTo(112, 84); bg.lineTo(96, 36); bg.lineTo(170, 36); bg.lineTo(112, 84); bg.moveTo(170, 36); bg.lineTo(198, 82); bg.moveTo(166, 26); bg.lineTo(176, 46); bg.moveTo(96, 36); bg.lineTo(92, 22); bg.stroke();
  bg.strokeStyle = '#151515'; bg.lineWidth = 7; bg.beginPath(); bg.moveTo(78, 20); bg.lineTo(106, 20); bg.moveTo(152, 20); bg.lineTo(172, 14); bg.stroke();
  return {
    paving: canvasTex(pc), ribbon: canvasTex(rc), setts: canvasTex(sc2), grass: canvasTex(gc), detail: (() => { const t = canvasTex(dc); t.colorSpace = THREE.NoColorSpace; return t; })(),
    leaf: canvasTex(lc), bike: canvasTex(bc, false, 4), bands: NB,
  };
}
