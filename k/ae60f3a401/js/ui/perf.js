// Performans ölçer: kare hızı, takılmalar, çizim yükü ve bellek. Ayarlar'dan açılır (js/ui/menu.js), oyunun üstünde küçük bir levha olarak
// durur; "30 saniye ölç" bir ölçüm kaydeder ve kopyalanabilir bir metin verir. Kendi requestAnimationFrame döngüsünü kullanır, çiziciyi
// window.__ts.E üzerinden okur, oyuna dokunmaz. Kapalıyken döngü, zamanlayıcı ve DOM yoktur.
//
//   import('./perf.js').then(m => m.openPerf());          closePerf(), isOpen()
//   const r = await m.measure({ seconds: 10 });            // { ok, text, avg, low1, ... } (testler)
import { stats as modelStats } from '../gfx/assets.js';

const BIN = 0.25, BINS = 2400;                              // kare süresi dağılımı: 0..600 ms, 0,25 ms adım
const TARGET = 30;                                          // hedef: telefonda en az 30 kare/sn (CLAUDE.md)
const eng = () => globalThis.__ts?.E || null;
const tr = (n, d = 0) => (Number.isFinite(n) ? n : 0).toLocaleString('tr-TR', { minimumFractionDigits: d, maximumFractionDigits: d });
const big = n => n >= 1e6 ? tr(n / 1e6, 2) + ' milyon' : n >= 1e4 ? tr(n / 1e3) + ' bin' : tr(n);
const mb = b => tr(b / 1048576, b < 10485760 ? 1 : 0) + ' MB';
const QUAL = { low: 'düşük', medium: 'orta', high: 'yüksek' };

/** Kare sürelerinin dağılımı: ortalama, yüzdelik, en yavaş %1. Dizi büyümez, sıralama yapılmaz. */
class Frames {
  constructor() { this.h = new Uint32Array(BINS); this.reset(); }
  reset() { this.h.fill(0); this.n = 0; this.sum = 0; this.max = 0; this.over33 = 0; this.over50 = 0; }
  add(ms) { this.h[Math.min(BINS - 1, ms / BIN | 0)]++; this.n++; this.sum += ms; if (ms > this.max) this.max = ms; if (ms > 34.5) this.over33++; if (ms > 50) this.over50++; }
  get avgFps() { return this.sum ? 1000 * this.n / this.sum : 0; }
  quantile(q) { let left = q * this.n; for (let i = 0; i < BINS; i++) { left -= this.h[i]; if (left <= 0) return (i + 0.5) * BIN; } return this.max; }
  /** En yavaş karelerin (varsayılan %1) ortalama süresinden kare/sn. */
  low(share = 0.01) {
    let want = Math.max(1, Math.round(this.n * share)), got = 0, ms = 0;
    for (let i = BINS - 1; i >= 0 && want > 0; i--) { const k = Math.min(want, this.h[i]); ms += k * (i === BINS - 1 ? this.max : (i + 0.5) * BIN); got += k; want -= k; }
    return ms ? 1000 * got / ms : 0;
  }
}

let ui = null, raf = 0, last = 0, skip = true, live = new Frames(), run = null, result = null, view = 'full', open = 'full';      // open: levhanın son açık hâli (küçükken dokununca oraya döner)
let secAt = 0, secN = 0, secMax = 0, slow = [], fps = 0, js = 0, drawAt = 0, holders = 0;

function load() {
  const E = eng(), i = E?.renderer?.info;
  return { calls: E?.stats?.calls || i?.render.calls || 0, tris: E?.stats?.tris || i?.render.triangles || 0 };
}
function tick(ts) {
  raf = requestAnimationFrame(tick);
  const busy = Math.max(0, performance.now() - ts), dt = ts - last;      // bu geri çağrı oyununkinden sonra çalışır: busy, karenin işlemci süresidir
  last = ts;
  if (skip || document.hidden || dt <= 0) { skip = false; return; }
  live.add(dt); js += (busy - js) * 0.05; secN++; if (dt > secMax) secMax = dt;
  if (ts - secAt >= 1000) { fps = 1000 * secN / (ts - secAt); slow.push(secMax); if (slow.length > 5) slow.shift(); secAt = ts; secN = 0; secMax = 0; }
  if (run) {
    const l = load(), r = run, q = eng()?.quality || '';
    r.f.add(dt); r.js += busy; if (busy > r.jsMax) r.jsMax = busy; r.calls += l.calls; r.tris += l.tris; if (l.calls > r.callsMax) r.callsMax = l.calls; if (l.tris > r.trisMax) r.trisMax = l.tris;
    if (eng()?.modal) r.modal += dt; r.t += dt;
    if (r.quality[r.quality.length - 1]?.q !== q) r.quality.push({ q, at: r.t / 1000 });
    if (r.t >= r.want) finish();
  }
  if (ui && ts - drawAt > 400) { drawAt = ts; paint(); }
}
const onHide = () => { skip = true; if (document.hidden && run) run.hidden++; };
function start() { if (holders++) return; live.reset(); slow = []; fps = js = secN = secMax = 0; skip = true; secAt = last = performance.now(); raf = requestAnimationFrame(tick); document.addEventListener('visibilitychange', onHide); }
function stop() { if (--holders > 0) return; holders = 0; cancelAnimationFrame(raf); raf = 0; document.removeEventListener('visibilitychange', onHide); }

// ---------------------------------------------------------------- ölçüm
/** Sahnedeki bütün dokuların kaba belleği (mipmap'li RGBA). Yalnız ölçüm bitince bir kez gezilir. */
function sceneTextures() {
  const E = eng(), seen = new Set(); let bytes = 0;
  E?.scene?.traverse(o => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) for (const k in m) { const t = m[k]; if (!t?.isTexture || seen.has(t.source)) continue; seen.add(t.source); const im = t.image; if (im?.width) bytes += im.width * im.height * 4 * 1.34; } });
  return { count: seen.size, bytes };
}
function gpuName(r) { try { const gl = r.getContext(), x = gl.getExtension('WEBGL_debug_renderer_info'); return String(gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || ''); } catch { return ''; } }
function place() {
  const T = globalThis.__ts, E = eng(); if (!E?.sceneId) return 'başlangıç ekranı';
  const m = Math.floor(T.G?.s?.min || 0) % 1440, p = E.player || {};
  return `${E.sceneId} · x ${tr(p.x, 1)} z ${tr(p.z, 1)} · oyun saati ${String(m / 60 | 0).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
function verdict(a) {
  if (!a.frames) return 'Ölçülemedi: hiç kare gelmedi.';
  if (a.avg < TARGET * 0.97) return `Hedefin altında (en az ${TARGET} kare/sn).`;
  return a.low1 < TARGET * 0.8 ? `Ortalama hedefin üstünde (${TARGET} kare/sn), ama takılmalar var.` : `Hedefin üstünde (en az ${TARGET} kare/sn).`;
}
function hint(a) {
  const out = [];
  if (a.median > 31 && a.median < 35.5 && a.js < 12 && a.p95 < 38) out.push('Kareler tam 30’da sabit: telefon düşük güç modunda olabilir.');
  else if (a.avg < 55 && a.js > a.frameMs * 0.7) out.push('Yük daha çok işlemcide (oyun kodu).');
  else if (a.avg < 55 && a.js < a.frameMs * 0.45) out.push('Yük daha çok ekran kartında (çözünürlük, gölge, doku).');
  if (a.modal > 3) out.push(`Ölçümün ${tr(a.modal)} saniyesinde menü açıktı; oyun o sırada durur.`);
  if (a.hidden) out.push('Ölçüm sırasında sayfa arka plana geçti; o süre sayılmadı.');
  return out.join(' ');
}
function summarise(r) {
  const E = eng(), S = globalThis.__ts?.settings || {}, f = r.f, n = Math.max(1, f.n), c = E?.renderer?.domElement, ms = modelStats(), tx = sceneTextures(), info = E?.renderer?.info, heap = performance.memory?.usedJSHeapSize;
  const a = {
    ok: f.n > 0, seconds: r.t / 1000, frames: f.n, avg: f.avgFps, median: f.quantile(0.5), p95: f.quantile(0.95), low1: f.low(0.01), worst: f.max, frameMs: f.sum / n, over33: 100 * f.over33 / n, over50: f.over50,
    js: r.js / n, jsMax: r.jsMax, calls: r.calls / n, callsMax: r.callsMax, tris: r.tris / n, trisMax: r.trisMax, models: ms.models, modelTex: ms.texBytes, modelGeo: ms.geoBytes, textures: tx.count, texBytes: tx.bytes,
    quality: r.quality.map(q => q.q), auto: S.quality === 'auto', pixelRatio: E?.renderer?.getPixelRatio?.() || 0, screenRatio: globalThis.devicePixelRatio || 1, width: c?.width || 0, height: c?.height || 0,
    gpu: E?.renderer ? gpuName(E.renderer) : '', ua: navigator.userAgent, place: place(), modal: r.modal / 1000, hidden: r.hidden, when: new Date(),
  };
  const qs = r.quality.map((q, i) => (QUAL[q.q] || q.q || '-') + (i ? ` (${tr(q.at)}. saniyede)` : '')).join(' → ');
  a.verdict = verdict(a); a.hint = hint(a);
  a.text = [
    `Performans ölçümü · ${tr(a.seconds)} saniye · ${a.when.toLocaleString('tr-TR', { dateStyle: 'short', timeStyle: 'short' })}`,
    `Yer: ${a.place}`,
    `Kare/sn: ortalama ${tr(a.avg, 1)} · en yavaş %1: ${tr(a.low1, 1)} · en yavaş kare ${tr(a.worst)} ms`,
    `Kare süresi: ortalama ${tr(a.frameMs, 1)} ms · karelerin %95’i ${tr(a.p95, 1)} ms altında · 30 kare/sn’den yavaş kareler %${tr(a.over33, 1)} · 50 ms üstü ${tr(a.over50)} kare`,
    `İşlemci: kare başına ortalama ${tr(a.js, 1)} ms · en çok ${tr(a.jsMax)} ms`,
    `Çizim: ortalama ${tr(a.calls)} çağrı (en çok ${tr(a.callsMax)}) · ${big(a.tris)} üçgen (en çok ${big(a.trisMax)})`,
    `Dokular: ${tr(a.textures)} doku, yaklaşık ${mb(a.texBytes)} · modeller: ${tr(a.models)}, dokuları ${mb(a.modelTex)}, geometrisi ${mb(a.modelGeo)}`,
    `Çizici: ${info?.programs?.length ?? 0} gölgelendirici, ${info?.memory?.geometries ?? 0} geometri, ${info?.memory?.textures ?? 0} doku${heap ? ` · bellek (JS) ${mb(heap)}` : ''}`,
    `Kalite: ${qs || '-'}${a.auto ? ' (otomatik)' : ''} · ${a.width} × ${a.height} piksel, oran ${tr(a.pixelRatio, 2)} (ekran ${tr(a.screenRatio, 2)})`,
    a.gpu ? `Ekran kartı: ${a.gpu}` : '',
    `Tarayıcı: ${a.ua}`,
    `Sonuç: ${a.verdict}${a.hint ? ' ' + a.hint : ''}`,
  ].filter(Boolean).join('\n');
  return a;
}
function begin(seconds, done) { run = { f: new Frames(), want: seconds * 1000, t: 0, js: 0, jsMax: 0, calls: 0, callsMax: 0, tris: 0, trisMax: 0, modal: 0, hidden: 0, quality: [], done }; skip = true; }
function finish() { const r = run, a = summarise(r); run = null; if (r.done) { r.done(a); return; } result = a; if (ui) show('done'); }
/** Ölçüm yapar ve sonucu döndürür; levha açık olmak zorunda değildir. */
export function measure({ seconds = 30 } = {}) {
  if (run) return Promise.reject(new Error('Ölçüm sürüyor.'));
  start(); return new Promise(ok => begin(seconds, ok)).finally(stop);
}

// ---------------------------------------------------------------- arayüz
function css() {
  if (document.querySelector('link[data-perf]') || [...document.styleSheets].some(s => /\/perf\.css/.test(s.href || ''))) return;
  const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = new URL('../../css/perf.css', import.meta.url).href; l.dataset.perf = ''; document.head.appendChild(l);
}
const $ = s => ui?.querySelector(s);
const put = (k, v) => { const el = $(`[data-v="${k}"]`); if (el && el.textContent !== v) el.textContent = v; };
const row = (k, label) => `<div><dt>${label}</dt><dd data-v="${k}">–</dd></div>`;
const HEAD = `<button class="pf-pill" data-p="toggle" aria-label="Performans ölçer: ayrıntıları aç ya da kapat"><b data-v="fps">–</b><span class="pf-u">kare/sn</span><span class="pf-s" data-v="side"></span></button><button class="pf-x" data-p="close" aria-label="Performans ölçeri kapat"><i class="ic">\uf00d</i></button>`;
function build() {
  if (!ui) return;
  ui.dataset.view = view;
  ui.innerHTML = `<div class="pf-top">${HEAD}</div>` + (view === 'full' ? `<dl class="pf-rows">
      ${row('slow', 'En yavaş kare (son 5 sn)')}${row('low', 'En yavaş %1')}${row('js', 'İşlemci süresi')}${row('calls', 'Çizim çağrısı')}${row('tris', 'Üçgen')}${row('models', 'Model')}${row('tex', 'Model dokuları')}${row('q', 'Kalite')}${row('px', 'Çözünürlük')}</dl>
      <p class="pf-ua" data-v="ua"></p>
      <p class="pf-note">Ölçüm sürerken yürü ve etrafına bak.</p><div class="pf-btns"><button class="btn" data-p="run">30 saniye ölç</button>${result ? '<button class="btn pf-ghost" data-p="last">Son sonuç</button>' : ''}</div>`
    : view === 'run' ? `<div class="pf-bar"><i></i></div>`
      : view === 'done' ? `<p class="pf-verdict"></p><textarea class="pf-text" readonly rows="9" aria-label="Ölçüm sonucu"></textarea>
      <p class="pf-note" data-v="copied" aria-live="polite"></p><div class="pf-btns"><button class="btn" data-p="copy">Kopyala</button><button class="btn pf-ghost" data-p="run">Yeniden ölç</button></div>
      <button class="pf-link" data-p="live">Canlı değerlere dön</button>` : '');
  if (view === 'done') { $('.pf-verdict').textContent = `Ortalama ${tr(result.avg, 1)} kare/sn. ${result.verdict} ${result.hint}`; $('.pf-text').value = result.text; }
  paint();
}
function paint() {
  if (!ui) return;
  const E = eng(), l = load(), r = E?.renderer, bad = fps && fps < TARGET;
  put('fps', fps ? tr(fps) : '–'); ui.classList.toggle('bad', !!bad);
  if (view === 'run' && run) { put('side', `ölçülüyor, ${tr(Math.max(0, Math.ceil((run.want - run.t) / 1000)))} sn`); const b = $('.pf-bar i'); if (b) b.style.transform = `scaleX(${Math.min(1, run.t / run.want)})`; return; }
  put('side', live.n > 60 ? `en yavaş %1: ${tr(live.low())}` : '');
  if (view !== 'full') return;
  put('slow', slow.length ? tr(Math.max(...slow, secMax)) + ' ms' : '–'); put('low', live.n > 60 ? tr(live.low()) + ' kare/sn' : '–'); put('js', tr(js, 1) + ' ms');
  put('calls', tr(l.calls)); put('tris', big(l.tris));
  const s = modelStats(); put('models', `${tr(s.models)}${s.pending ? ` (+${tr(s.pending)} iniyor)` : ''}`); put('tex', mb(s.texBytes));
  put('q', (QUAL[E?.quality] || '–') + (globalThis.__ts?.settings?.quality === 'auto' ? ' (otomatik)' : ''));
  if (r) put('px', `${r.domElement.width} × ${r.domElement.height} · oran ${tr(r.getPixelRatio(), 2)}`);
  put('ua', navigator.userAgent);
}
async function copy() {
  const box = $('.pf-text'); let ok = false, way = null;
  try { way = navigator.clipboard?.writeText(result.text); } catch { /* izin yok: aşağıdaki yol */ }
  if (box) { box.focus({ preventScroll: true }); box.select(); box.setSelectionRange(0, box.value.length); try { ok = document.execCommand('copy'); } catch { ok = false; } }      // ikisi de dokunuş anında: beklenirse bazı tarayıcılar izin vermez
  try { if (way) { await way; ok = true; } } catch { /* pano kapalı */ }
  put('copied', ok ? 'Kopyalandı. Sohbete yapıştırabilirsin.' : 'Kopyalanamadı. Metin seçili: basılı tutup kopyala.');
}
function show(v) { view = v; if (v === 'full' || v === 'done') open = v; build(); }
const ACT = {
  toggle() { if (view !== 'run') show(view === 'mini' ? open : 'mini'); },
  live() { show('full'); },
  last() { if (result) show('done'); },
  close: () => closePerf(),
  run() { if (run) return; result = null; begin(30); show('run'); },
  copy,
};
/** Levhayı açar. Açık sayfaları (menü) kapatmak çağıranın işidir: menü açıkken oyun durur ve ölçüm oyunu yansıtmaz. */
export function openPerf() {
  if (ui) return; css(); start();
  ui = document.createElement('section'); ui.id = 'perf'; ui.className = 'perf'; ui.setAttribute('role', 'region'); ui.setAttribute('aria-label', 'Performans ölçer');
  ui.addEventListener('click', e => { const b = e.target.closest('[data-p]'); if (b && ui.contains(b)) ACT[b.dataset.p]?.(); });
  for (const t of ['pointerdown', 'touchstart', 'keydown']) ui.addEventListener(t, e => e.stopPropagation(), { passive: true });      // oyunun yürüme ve bakma girdisine karışmasın
  document.body.appendChild(ui); show('full');
}
export function closePerf() { if (!ui) return; if (run && !run.done) run = null; ui.remove(); ui = null; stop(); }      // measure() ile başlayan ölçüm levhadan bağımsızdır, sürer
export const isOpen = () => !!ui;
