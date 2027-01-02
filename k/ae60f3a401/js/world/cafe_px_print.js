// Kafenin basılı yüzeyleri: kara tahta (gerçek menü ve fiyatlar), duvardaki üç resim, kapı levhası, vitrin camındaki yaldızlı yazı.
// Hepsi tek tuvaldedir (tek çizim çağrısı). Dikdörtgenler js/data/cafe_px_plan.js "print" alanından gelir. Yazılar işletme kartındandır.
import * as THREE from '../three.js';

const SERIF = '"Playfair Display", "Bodoni Moda", Didot, "Times New Roman", serif', HAND = '"Segoe Script", "Bradley Hand", "Comic Neue", "Comic Sans MS", "Chalkboard SE", cursive';
const canvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const rand = seed => () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const eur = v => v.toFixed(2).replace('.', ',') + ' €';
/** Yazıyı genişliğe sığdırır. */
function fit(g, text, x, y, max, size, style = '', fam = SERIF) { let s = size; do { g.font = `${style} ${s}px ${fam}`; s -= 1; } while (g.measureText(text).width > max && s > 6); g.fillText(text, x, y); return s; }

// ---------------------------------------------------------------- tebeşir: yazı önce ayrı katmana, sonra tane tane silinerek tahtaya
function chalk(g, W, H, draw, seed = 7) {
  const c = canvas(W, H), k = c.getContext('2d'), r = rand(seed); k.fillStyle = k.strokeStyle = '#fff'; draw(k); k.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < W * H / 26; i++) { const a = 0.25 + r() * 0.5; k.fillStyle = `rgba(0,0,0,${a})`; k.fillRect(r() * W, r() * H, 1 + r() * 1.6, 1); }
  g.save(); g.globalAlpha = 0.35; g.filter = 'blur(2px)'; g.drawImage(c, 0, 0); g.filter = 'none'; g.globalAlpha = 0.94; g.drawImage(c, 0, 0); g.restore();
}
function board(g, W, H, card) {
  const r = rand(11), bg = g.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#20242a'); bg.addColorStop(0.5, '#262a2d'); bg.addColorStop(1, '#1d2023'); g.fillStyle = bg; g.fillRect(0, 0, W, H);
  g.save(); g.lineCap = 'round';                                            // eski silgi izleri
  for (let i = 0; i < 46; i++) { g.strokeStyle = `rgba(205,212,216,${0.010 + r() * 0.026})`; g.lineWidth = H * (0.03 + r() * 0.07); g.beginPath(); const x = r() * W, y = r() * H; g.moveTo(x, y); g.quadraticCurveTo(x + W * (r() - 0.3) * 0.3, y + H * (r() - 0.5) * 0.12, x + W * (0.1 + r() * 0.3), y + H * (r() - 0.5) * 0.18); g.stroke(); } g.restore();
  const m = W * 0.045, tint = { cream: '#f3efe2', amber: '#f0cf86', rose: '#e9a79b' };
  const layer = (col, fn, s) => { const c = canvas(W, H), k = c.getContext('2d'); chalk(k, W, H, fn, s); k.globalCompositeOperation = 'source-in'; k.fillStyle = col; k.fillRect(0, 0, W, H); g.drawImage(c, 0, 0); };
  layer(tint.amber, k => { k.textAlign = 'center'; k.textBaseline = 'alphabetic'; fit(k, card.name, W / 2, H * 0.115, W * 0.62, H * 0.115, 'italic 600'); k.lineWidth = H * 0.004; for (const s of [-1, 1]) { k.beginPath(); k.moveTo(W / 2 + s * W * 0.33, H * 0.085); k.bezierCurveTo(W / 2 + s * W * 0.37, H * 0.05, W / 2 + s * W * 0.40, H * 0.12, W / 2 + s * W * 0.45, H * 0.08); k.stroke(); } }, 5);
  const secs = [['hot', 'Boissons chaudes'], ['case', 'Pâtisseries'], ['cold', 'Boissons fraîches']], L = secs.map(([id, t]) => [t, card.menu.filter(p => p.sec === id)]).filter(s => s[1].length);
  const col = [[L[0], L[2]].filter(Boolean), [L[1]].filter(Boolean)], cw = (W - m * 3) / 2, line = H * 0.092;
  col.forEach((list, ci) => { let y = H * 0.215; const x0 = m + ci * (cw + m), x1 = x0 + cw;
    for (const [t, items] of list) {
      const ty = y; layer(tint.rose, k => { k.textAlign = 'left'; k.textBaseline = 'alphabetic'; fit(k, t, x0, ty, cw, H * 0.066, 'italic 600'); k.fillRect(x0, ty + H * 0.016, cw * 0.62, H * 0.0035); }, 9 + ci); y += line * 1.02;
      for (const p of items) { const py = y; layer(tint.cream, k => { k.textBaseline = 'alphabetic'; k.textAlign = 'right'; k.font = `600 ${H * 0.056}px ${SERIF}`; const pr = eur(p.price), w = k.measureText(pr).width; k.fillText(pr, x1, py); k.textAlign = 'left'; const s = fit(k, p.fr, x0, py, cw - w - H * 0.05, H * 0.056, '500'); k.font = `500 ${s}px ${SERIF}`; const a = x0 + k.measureText(p.fr).width + H * 0.018, b = x1 - w - H * 0.018; for (let x = a; x < b; x += H * 0.021) k.fillRect(x, py - H * 0.004, H * 0.005, H * 0.005); if (p.tag) { k.textAlign = 'left'; k.font = `${H * 0.05}px ${SERIF}`; k.fillText('*', x0 - H * 0.026, py); } }, 21 + p.id.length + ci); y += line; }
      y += line * 0.38;
    } });
  layer(tint.amber, k => { k.textAlign = 'center'; k.textBaseline = 'alphabetic'; fit(k, '* les spécialités de la maison  ·  prix nets, service compris', W / 2, H * 0.955, W * 0.86, H * 0.036, 'italic 500'); }, 3);
}

// ---------------------------------------------------------------- duvardaki resimler: paspartulu üç özgün baskı (kodla çizilir)
function paper(g, W, H, tone, seed) { g.fillStyle = tone; g.fillRect(0, 0, W, H); const r = rand(seed); for (let i = 0; i < W * H / 40; i++) { g.fillStyle = r() < 0.5 ? 'rgba(120,90,50,.05)' : 'rgba(255,255,255,.07)'; g.fillRect(r() * W, r() * H, 1 + r() * 2, 1); } }
function mount(g, W, H, draw, tone = '#efe8d8') { g.fillStyle = '#f2eee4'; g.fillRect(0, 0, W, H); const m = W * 0.10, w = W - m * 2, h = H - m * 2.3; g.fillStyle = 'rgba(60,45,25,.35)'; g.fillRect(m - 2, m - 2, w + 4, h + 4); g.save(); g.translate(m, m); g.beginPath(); g.rect(0, 0, w, h); g.clip(); paper(g, w, h, tone, 5 + Math.round(W)); draw(g, w, h); g.restore(); }
/** Gülhatmi (passerose): botanik levha. */
function hollyhock(g, W, H) {
  const r = rand(77), stem = t => [W * (0.50 + 0.05 * Math.sin(t * 3.0)), H * (0.90 - t * 0.78)]; g.lineCap = 'round';
  g.strokeStyle = '#6f7f45'; for (let i = 0; i < 40; i++) { const a = stem(i / 40), b = stem((i + 1) / 40); g.lineWidth = W * (0.020 - 0.012 * i / 40); g.beginPath(); g.moveTo(...a); g.lineTo(...b); g.stroke(); }
  const leaf = (x, y, s, a) => { g.save(); g.translate(x, y); g.rotate(a); g.fillStyle = r() < 0.5 ? '#7f9150' : '#6a7f48'; g.beginPath(); g.moveTo(0, 0); for (let i = 0; i <= 10; i++) { const u = -1.25 + 2.5 * i / 10, k = s * (0.82 + 0.18 * Math.cos(i * Math.PI)); g.lineTo(Math.cos(u) * k, Math.sin(u) * k * 0.95); } g.closePath(); g.fill(); g.strokeStyle = 'rgba(58,72,34,.6)'; g.lineWidth = Math.max(1, s * 0.022); for (const u of [-0.9, -0.45, 0, 0.45, 0.9]) { g.beginPath(); g.moveTo(0, 0); g.lineTo(Math.cos(u) * s * 0.86, Math.sin(u) * s * 0.8); g.stroke(); } g.restore(); };
  for (const [t, s, k] of [[0.06, 0.24, -1], [0.12, 0.25, 1], [0.24, 0.20, -1], [0.34, 0.17, 1], [0.46, 0.13, -1]]) { const [x, y] = stem(t); leaf(x, y, W * s, k > 0 ? -0.35 : Math.PI + 0.35); }
  const flower = (x, y, s) => { for (let ring = 0; ring < 2; ring++) for (let i = 0; i < 5; i++) { const a = i * 1.2566 + ring * 0.6 + 0.3, gr = g.createRadialGradient(x, y, s * 0.1, x, y, s); gr.addColorStop(0, '#7a1f38'); gr.addColorStop(0.35, '#c65a72'); gr.addColorStop(1, '#eeb6bd'); g.fillStyle = gr; g.beginPath(); g.ellipse(x + Math.cos(a) * s * 0.48, y + Math.sin(a) * s * 0.44, s * 0.52, s * 0.44, a, 0, 7); g.fill(); g.strokeStyle = 'rgba(130,40,66,.35)'; g.lineWidth = 1; g.stroke(); } g.fillStyle = '#e8d27a'; g.beginPath(); g.arc(x, y, s * 0.15, 0, 7); g.fill(); };
  for (const [t, s, o] of [[0.36, 0.135, 0.10], [0.45, 0.13, -0.10], [0.55, 0.115, 0.08], [0.64, 0.10, -0.06]]) { const [x, y] = stem(t); flower(x + W * o, y, W * s); }
  for (let i = 0; i < 9; i++) { const t = 0.72 + i * 0.03, [x, y] = stem(t); g.fillStyle = i < 3 ? '#cf6f84' : '#8fa05c'; g.beginPath(); g.ellipse(x + (i % 2 ? 1 : -1) * W * 0.03, y, W * (0.032 - i * 0.002), W * (0.038 - i * 0.002), 0.4, 0, 7); g.fill(); }
  g.fillStyle = '#4b3b28'; g.textAlign = 'center'; fit(g, 'Passerose', W / 2, H * 0.965, W * 0.7, H * 0.042, 'italic 500');
}
/** Taş baskı afiş: fincan ve güneş. */
function poster(g, W, H, card) {
  g.fillStyle = '#d8a23f'; g.fillRect(0, 0, W, H); g.save(); g.translate(W / 2, H * 0.50); for (let i = 0; i < 28; i++) { g.rotate(Math.PI / 14); g.fillStyle = i % 2 ? '#e3b75a' : '#cc8f2f'; g.beginPath(); g.moveTo(0, 0); g.lineTo(-W * 0.11, -H); g.lineTo(W * 0.11, -H); g.fill(); } g.restore();
  g.fillStyle = '#1c3c35'; g.fillRect(0, H * 0.80, W, H * 0.20); g.fillStyle = '#f3ead6'; g.beginPath(); g.ellipse(W * 0.5, H * 0.775, W * 0.36, H * 0.035, 0, 0, 7); g.fill(); g.fillStyle = '#ddd0b4'; g.beginPath(); g.ellipse(W * 0.5, H * 0.768, W * 0.24, H * 0.018, 0, 0, 7); g.fill();
  g.fillStyle = '#f7f0e0'; g.beginPath(); g.moveTo(W * 0.27, H * 0.52); g.bezierCurveTo(W * 0.28, H * 0.72, W * 0.36, H * 0.765, W * 0.5, H * 0.765); g.bezierCurveTo(W * 0.64, H * 0.765, W * 0.72, H * 0.72, W * 0.73, H * 0.52); g.fill();
  g.strokeStyle = '#f7f0e0'; g.lineWidth = W * 0.035; g.beginPath(); g.arc(W * 0.765, H * 0.60, W * 0.075, -1.5, 1.9); g.stroke(); g.fillStyle = '#8a1f2c'; g.fillRect(W * 0.282, H * 0.585, W * 0.436, H * 0.022); g.fillStyle = '#3a1c0f'; g.beginPath(); g.ellipse(W * 0.5, H * 0.52, W * 0.23, H * 0.026, 0, 0, 7); g.fill(); g.fillStyle = '#a86a35'; g.beginPath(); g.ellipse(W * 0.5, H * 0.522, W * 0.20, H * 0.019, 0, 0, 7); g.fill();
  g.strokeStyle = 'rgba(247,240,224,.85)'; g.lineWidth = W * 0.018; g.lineCap = 'round'; for (const x of [0.41, 0.5, 0.59]) { g.beginPath(); g.moveTo(W * x, H * 0.47); g.bezierCurveTo(W * (x - 0.06), H * 0.42, W * (x + 0.06), H * 0.38, W * x, H * 0.32); g.stroke(); }
  g.textAlign = 'center'; g.fillStyle = '#1c3c35'; fit(g, 'Café', W / 2, H * 0.135, W * 0.8, H * 0.115, '700'); fit(g, 'Passerose', W / 2, H * 0.245, W * 0.86, H * 0.115, '700'); g.fillStyle = '#f0d9a0'; fit(g, 'à toute heure', W / 2, H * 0.915, W * 0.7, H * 0.062, 'italic 500'); void card;
}
/** Oyma baskı: takın karşıdan görünüşü, ağaçlar ve gökyüzü. */
function etching(g, W, H) {
  const r = rand(31); g.strokeStyle = 'rgba(52,42,32,.55)'; g.lineWidth = 1; for (let i = 0; i < 70; i++) { const y = H * (0.05 + 0.52 * i / 70); g.globalAlpha = 0.16 + 0.2 * r(); g.beginPath(); g.moveTo(0, y); g.bezierCurveTo(W * 0.3, y + H * 0.012 * Math.sin(i), W * 0.7, y - H * 0.012 * Math.cos(i * 1.3), W, y + r() * 4); g.stroke(); } g.globalAlpha = 1;
  const X = u => W * (0.5 + u * 0.40), Y = v => H * (0.80 - v * 0.52); g.fillStyle = '#e7dcc2'; g.fillRect(X(-0.9), Y(1), X(0.9) - X(-0.9), Y(0) - Y(1)); g.strokeStyle = '#3a3026'; g.lineWidth = 2; g.strokeRect(X(-0.9), Y(1), X(0.9) - X(-0.9), Y(0) - Y(1)); for (const v of [0.72, 0.76, 0.93]) { g.beginPath(); g.moveTo(X(-0.94), Y(v)); g.lineTo(X(0.94), Y(v)); g.stroke(); }
  g.fillStyle = '#5b4d3c'; g.beginPath(); g.moveTo(X(-0.30), Y(0)); g.lineTo(X(-0.30), Y(0.44)); g.arc(X(0), Y(0.44), X(0.30) - X(0), Math.PI, 0); g.lineTo(X(0.30), Y(0)); g.fill(); g.fillStyle = '#efe6cf'; g.beginPath(); g.moveTo(X(-0.20), Y(0)); g.lineTo(X(-0.20), Y(0.44)); g.arc(X(0), Y(0.44), X(0.20) - X(0), Math.PI, 0); g.lineTo(X(0.20), Y(0)); g.fill();
  g.strokeStyle = 'rgba(58,48,38,.55)'; g.lineWidth = 1; for (let i = 0; i < 150; i++) { const u = (r() < 0.5 ? -1 : 1) * (0.33 + r() * 0.55), v = r() * 0.95; g.beginPath(); g.moveTo(X(u), Y(v)); g.lineTo(X(u) + W * 0.02, Y(v) + H * 0.014); g.stroke(); }
  for (const s of [-1, 1]) for (let i = 0; i < 260; i++) { const a = r() * 6.28, q = Math.sqrt(r()) * W * 0.12, x = X(s * 1.12) + Math.cos(a) * q, y = Y(0.34) + Math.sin(a) * q * 1.3; g.strokeStyle = `rgba(50,46,34,${0.25 + r() * 0.4})`; g.beginPath(); g.arc(x, y, 1 + r() * 4, r() * 6, r() * 6 + 3); g.stroke(); }
  g.fillStyle = '#3a3026'; for (let i = 0; i < 26; i++) { const x = W * r(), y = H * (0.82 + r() * 0.08), h = H * 0.03 * (0.8 + r() * 0.5); g.fillRect(x, y - h, W * 0.008, h); } g.beginPath(); g.moveTo(0, H * 0.80); g.lineTo(W, H * 0.80); g.stroke(); g.textAlign = 'center'; fit(g, "Place de l'Étoile", W / 2, H * 0.965, W * 0.7, H * 0.040, 'italic 500');
}
function plate(g, W, H) { g.fillStyle = '#17324a'; g.fillRect(0, 0, W, H); g.strokeStyle = '#f2efe4'; g.lineWidth = H * 0.04; g.strokeRect(H * 0.09, H * 0.09, W - H * 0.18, H * 0.82); g.fillStyle = '#f6f2e6'; g.textAlign = 'center'; g.textBaseline = 'middle'; fit(g, 'PRIVÉ', W / 2, H * 0.54, W * 0.8, H * 0.56, '700'); }

/** Baskı tuvali. rects: { Chalkboard, Picture_1.., Enamel_Plate } -> [u0, v0, u1, v1], sol üstten. */
export function drawPrints(card, rects, size = 1536) {
  const c = canvas(size, size), g = c.getContext('2d'); g.fillStyle = '#888'; g.fillRect(0, 0, size, size);
  const put = (k, real, draw) => { const [u0, v0, u1, v1] = rects[k], w = (u1 - u0) * size, h = (v1 - v0) * size, H = w / real; g.save(); g.translate(u0 * size, v0 * size); g.beginPath(); g.rect(0, 0, w, h); g.clip(); g.scale(1, h / H); draw(g, w, H); g.restore(); };
  put('Chalkboard', 1.64 / 1.12, (k, w, h) => { const t = canvas(Math.round(w), Math.round(h)); board(t.getContext('2d'), t.width, t.height, card); k.drawImage(t, 0, 0, w, h); });
  put('Picture_1', 0.60 / 0.80, (k, w, h) => mount(k, w, h, etching)); put('Picture_2', 0.60 / 0.80, (k, w, h) => mount(k, w, h, (a, x, y) => poster(a, x, y, card))); put('Picture_3', 0.78 / 1.04, (k, w, h) => mount(k, w, h, hollyhock, '#f1e9d3')); put('Enamel_Plate', 0.20 / 0.075, plate);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; t.anisotropy = 4; t.name = 'baskı'; return t;
}
/** Vitrin camındaki yaldızlı yazılar: dört cam için dört satır (cephedekiyle aynı dizilim, js/world/etoile_cafe.js). İçeriden ters görünür. */
export function drawGlassText(card) {
  const c = canvas(512, 512), g = c.getContext('2d'), G = card.glass || []; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
  for (let i = 0; i < 4; i++) { const t = G[i % Math.max(1, G.length)] || '', y = (i + 0.5) * 128; fit(g, t, 256, y - 8, 472, 58, 'italic 500', 'Georgia, serif'); g.fillRect(154, y + 34, 205, 2); }
  const t = new THREE.CanvasTexture(c); t.flipY = true; t.name = 'cam yazısı'; return t;
}
