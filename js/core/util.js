// Small shared helpers: math, seeded randomness, colour, formatting.

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
export const smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const dist2 = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);
export const TAU = Math.PI * 2;

/** Deterministic PRNG. `const r = rng(42); r()` gives 0..1. */
export function rng(seed) {
  let a = (seed >>> 0) || 1;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** String or number to a 32-bit hash. */
export function hash(s) {
  s = String(s); let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export const pick = (arr, r = Math.random) => arr[Math.floor(r() * arr.length) % arr.length];
export function shuffle(arr, r = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** '#rrggbb' -> [r,g,b] 0..255 */
export function hexToRgb(hex) {
  const n = parseInt(hex.replace('#', ''), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
/** amt in -1..1: negative darkens, positive lightens. */
export function shade(hex, amt) {
  const [r, g, b] = hexToRgb(hex), t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  return rgbToHex(r + (t - r) * p, g + (t - g) * p, b + (t - b) * p);
}
export function mix(h1, h2, t) {
  const a = hexToRgb(h1), b = hexToRgb(h2);
  return rgbToHex(lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t));
}
export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };

// ---------- formatting (Turkish locale) ----------
const CUR = { TRY: ['₺', 0], EUR: ['€', 2], DKK: ['kr', 0] };
/** fmtMoney(1250,'TRY') -> "₺1.250", fmtMoney(12.5,'EUR') -> "€12,50", fmtMoney(85,'DKK') -> "85 kr" */
export function fmtMoney(v, cur = 'TRY') {
  const [sym, dec] = CUR[cur] || ['', 2];
  const neg = v < 0; v = Math.abs(v);
  const d = (cur === 'EUR' && Math.abs(v - Math.round(v)) < 0.005) ? 0 : dec;
  let s = v.toFixed(d).replace('.', ',');
  s = s.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '−' : '') + (cur === 'DKK' ? s + ' kr' : sym + s);
}
/** minutes since midnight -> "14:05" */
export function fmtClock(mins) {
  mins = ((Math.round(mins) % 1440) + 1440) % 1440;
  return String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0');
}
/** duration in minutes -> "3 sa 20 dk" */
export function fmtDur(mins) {
  mins = Math.round(mins); const h = Math.floor(mins / 60), m = mins % 60;
  return h ? (m ? `${h} sa ${m} dk` : `${h} sa`) : `${m} dk`;
}
export function fmtNum(n) {
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace('.', ',') + ' Mn';
  if (n >= 1e4) return (n / 1e3).toFixed(n >= 1e5 ? 0 : 1).replace('.', ',') + ' B';
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
export const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/** Game money, the way the specification writes it: eur(110) -> "110 €", eur(12.5) -> "12,50 €" */
export function eur(v) {
  const neg = v < 0; v = Math.abs(v);
  let s = (Math.abs(v - Math.round(v)) < 0.005 ? String(Math.round(v)) : v.toFixed(2).replace('.', ',')).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '−' : '') + s + ' €';
}
