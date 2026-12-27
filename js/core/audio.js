// Tiny WebAudio synth: every sound in the game is generated here, no audio files.
// Usage: import { sfx, audio } from '../core/audio.js';  sfx('coin');
// The context is created on the first user gesture (browsers refuse earlier).

export const audio = { ctx: null, master: null, enabled: true, volume: 0.6, bus: {}, on: { music: true, ambience: true, effects: true } };

export function initAudio() {
  if (audio.ctx || !audio.enabled) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    audio.ctx = new AC();
    audio.master = audio.ctx.createGain();
    audio.master.gain.value = audio.volume;
    audio.master.connect(audio.ctx.destination);
    for (const k of ['music', 'ambience', 'effects']) {
      const g = audio.ctx.createGain(); g.gain.value = audio.on[k] ? 1 : 0; g.connect(audio.master); audio.bus[k] = g;
    }
    out = audio.bus.effects;
  } catch (e) { audio.ctx = null; }
}
export function setAudioEnabled(on) {
  audio.enabled = on;
  if (audio.master) audio.master.gain.value = on ? audio.volume : 0;
}

let out = null; // bus the helpers below write to

function tone(freq, t0, dur, type = 'sine', vol = 0.25, slideTo = 0) {
  const c = audio.ctx, o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t0);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  o.connect(g); g.connect(out); o.start(t0); o.stop(t0 + dur + 0.05);
}
function noise(t0, dur, vol = 0.2, hp = 800, lp = 6000) {
  const c = audio.ctx, n = Math.floor(c.sampleRate * dur), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / n);
  const s = c.createBufferSource(); s.buffer = buf;
  const f1 = c.createBiquadFilter(); f1.type = 'highpass'; f1.frequency.value = hp;
  const f2 = c.createBiquadFilter(); f2.type = 'lowpass'; f2.frequency.value = lp;
  const g = c.createGain(); g.gain.value = vol;
  s.connect(f1); f1.connect(f2); f2.connect(g); g.connect(out); s.start(t0);
}

// C major pentatonic, used by note0..note7 (rhythm games)
const NOTES = [261.6, 293.7, 329.6, 392.0, 440.0, 523.3, 587.3, 659.3];

const SOUNDS = {
  tap: t => tone(660, t, 0.06, 'triangle', 0.12),
  ok: t => { tone(660, t, 0.09, 'triangle', 0.2); tone(990, t + 0.08, 0.14, 'triangle', 0.2); },
  bad: t => { tone(220, t, 0.16, 'sawtooth', 0.14, 140); },
  coin: t => { tone(1320, t, 0.07, 'square', 0.1); tone(1760, t + 0.06, 0.2, 'square', 0.1); },
  pay: t => { tone(880, t, 0.06, 'square', 0.08); tone(660, t + 0.07, 0.12, 'square', 0.08); },
  stamp: t => { noise(t, 0.09, 0.5, 80, 900); tone(110, t, 0.12, 'sine', 0.4, 60); },
  pop: t => tone(520, t, 0.08, 'sine', 0.2, 900),
  tick: t => tone(1200, t, 0.03, 'square', 0.06),
  win: t => [523, 659, 784, 1047].forEach((f, i) => tone(f, t + i * 0.1, 0.22, 'triangle', 0.2)),
  lose: t => [392, 330, 262].forEach((f, i) => tone(f, t + i * 0.14, 0.26, 'triangle', 0.18)),
  eat: t => { noise(t, 0.07, 0.25, 500, 2500); noise(t + 0.13, 0.07, 0.22, 500, 2500); },
  drink: t => { tone(300, t, 0.1, 'sine', 0.15, 500); tone(350, t + 0.12, 0.1, 'sine', 0.15, 560); },
  shutter: t => { noise(t, 0.03, 0.4, 2000, 9000); noise(t + 0.07, 0.05, 0.35, 1500, 8000); },
  notify: t => { tone(880, t, 0.1, 'sine', 0.18); tone(1175, t + 0.1, 0.18, 'sine', 0.18); },
  door: t => { noise(t, 0.12, 0.25, 100, 700); tone(140, t, 0.1, 'sine', 0.2, 90); },
  horn: t => { tone(311, t, 0.5, 'sawtooth', 0.08); tone(392, t, 0.5, 'sawtooth', 0.08); },
  boat: t => tone(155, t, 0.9, 'sawtooth', 0.1),
  train: t => { tone(440, t, 0.35, 'square', 0.06); tone(554, t, 0.35, 'square', 0.06); },
  plane: t => { noise(t, 1.6, 0.25, 200, 1800); },
  ding: t => { tone(1047, t, 0.5, 'sine', 0.2); tone(784, t + 0.25, 0.7, 'sine', 0.2); },
  neigh: t => { tone(700, t, 0.5, 'sawtooth', 0.07, 350); },
  step: t => noise(t, 0.03, 0.05, 300, 1500),
  beep: t => { tone(1568, t, 0.09, 'square', 0.09); tone(2093, t + 0.1, 0.12, 'square', 0.09); },
  scan: t => { tone(1900, t, 0.07, 'square', 0.07); },
  roll: t => noise(t, 0.5, 0.06, 120, 700),
  alert: t => { tone(740, t, 0.12, 'square', 0.1); tone(740, t + 0.2, 0.12, 'square', 0.1); },
  thump: t => { noise(t, 0.4, 0.5, 30, 420); tone(72, t, 0.32, 'sine', 0.3, 38); },
  belt: t => { tone(1250, t, 0.03, 'square', 0.07); noise(t + 0.035, 0.03, 0.22, 1500, 6000); },
};
NOTES.forEach((f, i) => { SOUNDS['note' + i] = t => { tone(f, t, 0.32, 'triangle', 0.22); tone(f * 2, t, 0.2, 'sine', 0.06); }; });

/** Play a named effect. Unknown names and a missing AudioContext are ignored. */
export function sfx(name) {
  if (!audio.enabled) return;
  if (!audio.ctx) initAudio();
  const c = audio.ctx; if (!c || !SOUNDS[name]) return;
  if (c.state === 'suspended') c.resume().catch(() => {});
  out = audio.bus.effects;
  try { SOUNDS[name](c.currentTime + 0.001); } catch (e) { /* never let audio break the game */ }
}
export const SFX_NAMES = Object.keys(SOUNDS);

// ---------- groups ----------
/** Turn one of 'music' | 'ambience' | 'effects' on or off. Works before the context exists. */
export function setGroup(name, on) {
  audio.on[name] = !!on;
  const g = audio.bus[name]; if (g) g.gain.setTargetAtTime(on ? 1 : 0, audio.ctx.currentTime, 0.08);
}

// ---------- footsteps: the sound depends on the surface ----------
const SURF = { stone: [0.045, 0.085, 500, 2600, 95], carpet: [0.05, 0.035, 150, 700, 0], wood: [0.05, 0.08, 220, 1300, 140], metal: [0.04, 0.07, 900, 4200, 260], asphalt: [0.05, 0.06, 300, 1500, 0] };
export function footstep(surface = 'stone', loud = 1) {
  const c = audio.ctx; if (!c || !audio.on.effects || c.state !== 'running') return;
  const [dur, vol, hp, lp, thud] = SURF[surface] || SURF.stone; out = audio.bus.effects;
  try {
    const t = c.currentTime + 0.001, j = 0.85 + Math.random() * 0.3;
    noise(t, dur, vol * loud, hp * j, lp * j);
    if (thud) tone(thud * j, t, 0.06, 'sine', 0.05 * loud, thud * 0.6);
  } catch (e) { /* ignore */ }
}

// ---------- ambience: one looping bed at a time ----------
let amb = null;
function loopNoise(c, seconds, colour) {
  const n = Math.floor(c.sampleRate * seconds), buf = c.createBuffer(1, n, c.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) { const w = Math.random() * 2 - 1; last = colour === 'brown' ? (last + 0.02 * w) / 1.02 : w; d[i] = colour === 'brown' ? last * 3.5 : w; }
  for (let i = 0; i < 2000; i++) { const k = i / 2000; d[i] = d[i] * k + d[n - 2000 + i] * (1 - k); } // soften the loop seam
  const s = c.createBufferSource(); s.buffer = buf; s.loop = true; return s;
}
/** kind: 'terminal' (crowd murmur, distant trolley wheels, PA chime now and then) | 'indoor' (the murmur of a shop or a lobby, a cup now and then) | 'city' (traffic far off, birds, bicycle and tram bells) | 'none' */
export function setAmbience(kind) {
  const c = audio.ctx; if (!c) return;
  if (amb && amb.kind === kind) return;
  if (amb) { try { amb.gain.gain.setTargetAtTime(0, c.currentTime, 0.4); const old = amb; setTimeout(() => { old.nodes.forEach(n => { try { n.stop(); } catch (e) { /* not a source */ } }); clearInterval(old.timer); }, 1500); } catch (e) { /* ignore */ } amb = null; }
  if (kind === 'none' || !kind) return;
  try {
    const gain = c.createGain(); gain.gain.value = 0; gain.connect(audio.bus.ambience);
    const nodes = [];
    if (kind === 'terminal' || kind === 'indoor') {
      // murmur: brown noise through two voice-band filters, slowly breathing
      const src = loopNoise(c, 5, 'brown');
      const f1 = c.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 420; f1.Q.value = 0.6;
      const f2 = c.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1400; f2.Q.value = 0.8;
      const g1 = c.createGain(); g1.gain.value = kind === 'indoor' ? 0.34 : 0.55; const g2 = c.createGain(); g2.gain.value = kind === 'indoor' ? 0.1 : 0.16;
      src.connect(f1); f1.connect(g1); g1.connect(gain); src.connect(f2); f2.connect(g2); g2.connect(gain);
      const lfo = c.createOscillator(); lfo.frequency.value = 0.13; const lg = c.createGain(); lg.gain.value = 0.12; lfo.connect(lg); lg.connect(g1.gain);
      // air handling hum
      const hum = c.createOscillator(); hum.type = 'sine'; hum.frequency.value = 92; const hg = c.createGain(); hg.gain.value = 0.02; hum.connect(hg); hg.connect(gain);
      src.start(); lfo.start(); hum.start(); nodes.push(src, lfo, hum);
    }
    if (kind === 'city') {
      // distant traffic: low brown noise that slowly swells; a thin bright band for wind and water
      const src = loopNoise(c, 6, 'brown'), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 240;
      const g1 = c.createGain(); g1.gain.value = 0.5; src.connect(lp); lp.connect(g1); g1.connect(gain);
      const air = loopNoise(c, 4, 'white'), bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2600; bp.Q.value = 0.5;
      const g2 = c.createGain(); g2.gain.value = 0.01; air.connect(bp); bp.connect(g2); g2.connect(gain);
      const lfo = c.createOscillator(); lfo.frequency.value = 0.07; const lg = c.createGain(); lg.gain.value = 0.16; lfo.connect(lg); lg.connect(g1.gain);
      src.start(); air.start(); lfo.start(); nodes.push(src, air, lfo);
    }
    gain.gain.setTargetAtTime(0.5, c.currentTime, 0.8);
    const timer = setInterval(() => {
      if (!audio.on.ambience || c.state !== 'running' || document.hidden) return;
      out = audio.bus.ambience; const t = c.currentTime + 0.01, r = Math.random();
      try {
        if (kind === 'city') {
          if (r < 0.34) { const n = 3 + Math.floor(Math.random() * 4), f = 2600 + Math.random() * 1500; for (let i = 0; i < n; i++) tone(f + Math.random() * 500, t + i * 0.11, 0.07, 'sine', 0.022, f * 1.25); }   // a bird
          else if (r < 0.5) { tone(2090, t, 0.22, 'sine', 0.03); tone(2640, t + 0.02, 0.3, 'sine', 0.02); tone(2090, t + 0.3, 0.22, 'sine', 0.03); tone(2640, t + 0.32, 0.3, 'sine', 0.02); }           // a bicycle bell
          else if (r < 0.58) { tone(784, t, 0.18, 'triangle', 0.03); tone(784, t + 0.28, 0.18, 'triangle', 0.03); }                                                                                  // a tram bell
          else if (r < 0.7) { noise(t, 1.6 + Math.random(), 0.035, 80, 600); }                                                                                                                       // a car passes
        }
        else if (kind === 'indoor') { if (r < 0.3) { tone(2350 + Math.random() * 500, t, 0.05, 'sine', 0.016); tone(3100 + Math.random() * 400, t + 0.05, 0.07, 'sine', 0.011); } }   // a cup on a saucer
        else if (r < 0.3) { noise(t, 1.2 + Math.random(), 0.05, 90, 520); }                       // a trolley rolls by
        else if (r < 0.42) { tone(659, t, 0.5, 'sine', 0.045); tone(523, t + 0.45, 0.8, 'sine', 0.045); } // PA chime
      } catch (e) { /* ignore */ }
    }, 5200);
    amb = { kind, gain, nodes, timer };
  } catch (e) { amb = null; }
}

// ---------- aircraft engines: one continuous sound whose loudness and colour follow a level ----------
let eng = null;
/** level 0..1 as heard in the cabin and on the jet bridge; 0 or null switches the engines off. */
export function setEngine(level) {
  const c = audio.ctx; if (!c) return;
  if (!(level > 0)) {
    if (eng) { const e = eng; eng = null; try { e.gain.gain.setTargetAtTime(0, c.currentTime, 0.25); setTimeout(() => e.nodes.forEach(n => { try { n.stop(); } catch (x) { /* stopped */ } }), 1300); } catch (x) { /* ignore */ } }
    return;
  }
  try {
    if (!eng) {
      const gain = c.createGain(); gain.gain.value = 0; gain.connect(audio.bus.ambience);
      const src = loopNoise(c, 4, 'brown'), lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 300; src.connect(lp); lp.connect(gain);
      const whine = c.createOscillator(); whine.type = 'sawtooth'; whine.frequency.value = 90;
      const wl = c.createBiquadFilter(); wl.type = 'lowpass'; wl.frequency.value = 520; const wg = c.createGain(); wg.gain.value = 0.012;
      whine.connect(wl); wl.connect(wg); wg.connect(gain); src.start(); whine.start();
      eng = { gain, lp, whine, wg, nodes: [src, whine], level: -1 };
    }
    if (Math.abs(level - eng.level) < 0.012) return; eng.level = level;
    const t = c.currentTime;
    eng.gain.gain.setTargetAtTime(0.1 + 0.7 * level, t, 0.3); eng.lp.frequency.setTargetAtTime(170 + 1500 * level * level, t, 0.3);
    eng.whine.frequency.setTargetAtTime(70 + 230 * level, t, 0.4); eng.wg.gain.setTargetAtTime(0.008 + 0.03 * level, t, 0.3);
  } catch (e) { eng = null; }
}

// ---------- music: a slow generated pad, no files ----------
let mus = null;
const CHORDS = [[220, 277.2, 329.6, 440], [196, 246.9, 293.7, 392], [174.6, 220, 261.6, 349.2], [196, 246.9, 329.6, 392]];
export function setMusic(on) {
  const c = audio.ctx; if (!c) return;
  if (!on) { if (mus) { clearInterval(mus.timer); mus = null; } return; }
  if (mus) return;
  let i = 0;
  const play = () => {
    if (!audio.on.music || c.state !== 'running' || document.hidden) return;
    out = audio.bus.music; const t = c.currentTime + 0.05, ch = CHORDS[i++ % CHORDS.length];
    try {
      ch.forEach((f, k) => {
        const o = c.createOscillator(), g = c.createGain(); o.type = k % 2 ? 'sine' : 'triangle'; o.frequency.value = f * (k === 3 ? 1 : 0.5);
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.03, t + 2.2); g.gain.linearRampToValueAtTime(0.0001, t + 7.6);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + 7.8);
      });
      const mel = ch[Math.floor(Math.random() * 4)] * 2; tone(mel, t + 2 + Math.random() * 2, 1.6, 'sine', 0.035);
    } catch (e) { /* ignore */ }
  };
  mus = { timer: setInterval(play, 7000) }; play();
}
