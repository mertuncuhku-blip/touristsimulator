// Yüz: göz kırpma, bakış kaçamakları, konuşurken ağız biçimleri (yazıdan heceye), duygu ifadesi. Morf hedefleri yalnızca yakın modelde vardır.
const VOWEL = { a: 'aa', e: 'e', ı: 'i', i: 'i', o: 'o', ö: 'o', u: 'u', ü: 'u', â: 'aa', é: 'e', è: 'e', á: 'aa' };
const CONS = { b: 'pp', p: 'pp', m: 'pp', f: 'ff', v: 'ff', c: 'ch', ç: 'ch', j: 'ch', ş: 'ch', s: 'ss', z: 'ss', d: 'dd', t: 'dd', n: 'nn', l: 'nn', r: 'rr', k: 'kk', g: 'kk', ğ: null, h: null, y: 'i', w: 'u', x: 'ss', q: 'kk' };
const VIS = ['pp', 'ff', 'dd', 'kk', 'ch', 'ss', 'nn', 'rr', 'aa', 'e', 'i', 'o', 'u'];
const PEAK = { pp: 1, ff: 0.95, dd: 0.55, kk: 0.5, ch: 0.85, ss: 0.7, nn: 0.55, rr: 0.6, aa: 0.72, e: 0.8, i: 0.85, o: 0.95, u: 1 };
const WAIT = { ',': 0.22, ';': 0.28, ':': 0.28, '.': 0.42, '!': 0.42, '?': 0.45, '…': 0.55, '\n': 0.45 };
const BABBLE = 'ne diyordum evet burası böyle işte güzel bir yer değil mi sonra bakarız olur tabii hadi gel birlikte yürüyelim';

/** Yazıyı zamanlı ağız biçimlerine çevirir: [{ v, t, d }], ünlü başına yaklaşık 0,15 sn (Türkçe konuşma hızı: saniyede 5-6 hece). */
export function visemes(text, rate = 1) {
  const out = []; let t = 0;
  for (const ch of String(text).toLocaleLowerCase('tr-TR')) {
    if (WAIT[ch]) { t += WAIT[ch] / rate; continue; }
    if (ch === ' ') { t += 0.045 / rate; continue; }
    const v = VOWEL[ch], c = CONS[ch];
    if (v) { const d = 0.115 / rate; out.push({ v, t, d }); t += d; } else if (c) { const d = 0.06 / rate; out.push({ v: c, t, d }); t += d; } else if (ch in CONS) t += 0.03 / rate;
    else if (/\d/.test(ch)) { for (const s of ['e', 'dd', 'i']) { out.push({ v: s, t, d: 0.09 / rate }); t += 0.09 / rate; } }
  }
  return { list: out, dur: t };
}

export class Face {
  constructor(seed = 1) {
    this.r = seed; this.meshes = []; this.idx = {}; this.w = {}; for (const v of VIS) this.w[v] = 0;
    this.blinkT = 1 + this._rnd() * 3; this.blink = 0; this.phase = -1; this.lid = 0;
    this.mood = { smile: 0, browUp: 0, browDown: 0, squint: 0, open: 0 }; this.want = { ...this.mood };
    this.talk = false; this.line = null; this.lineT = 0; this.level = 0; this.blinks = 0;
  }
  _rnd() { this.r = (this.r * 16807 + 11) % 2147483647; return this.r / 2147483647; }
  attach(meshes) { this.meshes = meshes || []; this.idx = this.meshes[0]?.morphTargetDictionary || {}; }
  /** Bir metni söyler; dönen değer süresi (sn). */
  speak(text, rate = 1) { this.line = visemes(text, rate); this.lineT = 0; this.k = 0; this.loop = false; return this.line.dur; }
  /** Süresi belirsiz konuşma (metin yoksa): hece hece, aralarda soluk. */
  setTalking(on) {
    this.talk = !!on;
    if (!on) { if (this.loop) this.line = null; else if (this.line) this.line.cut = this.lineT + 0.1; this.loop = false; }
  }
  mute() { this.line = null; this.talk = false; this.loop = false; }
  get speaking() { return this.talk || !!this.line; }
  setMood(m) { for (const k in this.want) this.want[k] = m?.[k] ?? 0; }
  doBlink() { if (this.phase < 0) this.phase = 0; }

  update(dt) {
    // göz kırpma: 2–6 sn arayla, arada çift; kapanış 0,07 sn, açılış 0,14 sn
    this.blinkT -= dt;
    if (this.blinkT <= 0 && this.phase < 0) { this.phase = 0; this.blinks++; this.blinkT = this._rnd() < 0.12 ? 0.32 : (this.speaking ? 1.6 : 2.2) + this._rnd() * 3.8; }
    let b = 0;
    if (this.phase >= 0) { this.phase += dt; const p = this.phase; b = p < 0.07 ? p / 0.07 : p < 0.1 ? 1 : p < 0.25 ? 1 - (p - 0.1) / 0.15 : 0; b = b * b * (3 - 2 * b); if (p >= 0.25) this.phase = -1; }
    this.blink = b;
    // ağız
    if (this.talk && !this.line) { const words = BABBLE.split(' '), n = 3 + Math.floor(this._rnd() * 5); let s = ''; for (let i = 0; i < n; i++) s += words[Math.floor(this._rnd() * words.length)] + ' '; this.speak(s + (this._rnd() < 0.5 ? ',' : '.'), 0.95 + this._rnd() * 0.2); this.loop = true; }
    for (const v of VIS) this.w[v] *= Math.exp(-dt * 17);
    let open = 0;
    if (this.line) {
      this.lineT += dt; const t = this.lineT, L = this.line.list;
      while (this.k < L.length - 1 && L[this.k].t + L[this.k].d < t - 0.12) this.k++;
      for (let i = this.k; i < L.length; i++) {
        const s = L[i]; if (s.t > t + 0.09) break;
        if (s.t > (this.line.cut ?? 1e9)) break;
        const mid = s.t + s.d * 0.5, h = s.d * 0.5 + 0.07, u = 1 - Math.abs(t - mid) / h;            // komşu sesler birbirine karışır
        if (u > 0) { const k = u * u * (3 - 2 * u) * PEAK[s.v] * (0.75 + 0.25 * Math.sin(i * 2.3 + this.r % 7)); this.w[s.v] = Math.max(this.w[s.v], k); }
      }
      if (t > Math.min(this.line.dur, this.line.cut ?? 1e9) + 0.12) this.line = null;
    }
    let sum = 0; for (const v of VIS) sum += this.w[v];
    const norm = sum > 1 ? 1 / sum : 1;
    this.level = Math.min(1, sum);
    open = 0;
    const e = 1 - Math.exp(-dt * 6); for (const k in this.mood) this.mood[k] += (this.want[k] - this.mood[k]) * e;
    // yaz
    const M = this.mood, I = this.idx;
    for (const m of this.meshes) {
      const f = m.morphTargetInfluences; if (!f) continue;
      for (const v of VIS) if (I[v] !== undefined) f[I[v]] = this.w[v] * norm;
      if (I.blink !== undefined) f[I.blink] = Math.min(1, Math.max(this.blink, this.lid) + M.squint * 0.12);
      if (I.smile !== undefined) f[I.smile] = M.smile * (1 - 0.35 * Math.min(1, sum));
      if (I.browUp !== undefined) f[I.browUp] = Math.min(1, M.browUp + (this.speaking ? 0.18 * this.level * (0.5 + 0.5 * Math.sin(this.lineT * 1.7 + this.r % 5)) : 0));
      if (I.browDown !== undefined) f[I.browDown] = M.browDown;
      if (I.squint !== undefined) f[I.squint] = Math.min(1, M.squint + M.smile * 0.35);
      if (I.open !== undefined) f[I.open] = M.open + open;
    }
  }
}
