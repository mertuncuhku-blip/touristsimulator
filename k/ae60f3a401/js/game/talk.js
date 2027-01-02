// Talking with the named people of the scene (world.actors): who can be talked to, the course of a conversation, the switch
// between Claude and the ready-made lines, and what is remembered afterwards. The clock keeps running during a talk, so flight
// and need warnings still arrive. The two systems stay apart: js/game/talk_script.js needs nothing of js/game/talk_ai.js.
import { E, rescan, releasePointer } from './engine.js';
import { G } from './state.js';
import { ITEMS } from '../data/flights.js';
import { scriptFor } from '../data/talk/index.js';
import { ScriptTalk } from './talk_script.js';
import { cleanRequest, buildPrompt, cleanReply, parseMemory, MAX } from './talk_ai.js';
import { getAI, aiNow, onAI } from '../net/ai.js';
import * as memory from './npc_memory.js';
import { findVoice, hasVoice, onVoice, speak, hush } from '../net/voice.js';
import { openChat, talkChip } from '../ui/chat.js';

/** Waiting times in ms. `first` is long: the very first call may be waiting for the player's permission. */
export const TIMING = { first: 75000, text: 18000, gap: 10000, slow: 6000, memory: 25000, pause: 60000 };
const DAILY = 30, NOTICE_KEY = 'ts3d.ainotice.v1';
let env = {}, S = null, scanT = 0, noticeOk = false, asked = { day: -1, n: 0 }, pausedTill = 0, answered = false, aloud = false, patience = 1;

/** env: { weather() -> 'sunny'|'cloudy'|'rain'|null, place() -> text, target(poi), camera() -> true while photos are taken } */
export function initTalk(e = {}) {
  env = e;
  try { noticeOk = localStorage.getItem(NOTICE_KEY) === '1'; } catch (err) { /* asked again next time */ }
  getAI(); onAI(() => { if (S) showState(); });
  // a page that is closed, reloaded or put away in the middle of a talk still keeps the short note (no call to Claude then)
  addEventListener('pagehide', () => S && note(S)); document.addEventListener('visibilitychange', () => { if (document.hidden && S) note(S); });
  // Escape ends the talk instead of opening the pause menu; K talks when another action owns the main button
  addEventListener('keydown', ev => {
    if (ev.key === 'Escape' && S && !E.modal) { ev.stopImmediatePropagation(); ev.preventDefault(); endTalk('esc'); }
    else if ((ev.key === 'k' || ev.key === 'K') && !S && !E.modal && !env.camera?.() && G.started && !(ev.target instanceof HTMLInputElement)) { const a = nearby(); if (a) startTalk(a); }
  }, true);
}

// ---------------------------------------------------------------- the people of the scene
const actors = () => { const a = E.world?.actors; return !a ? [] : Array.isArray(a) ? a : a instanceof Map ? [...a.values()] : Object.values(a); };
const reachOf = a => a.talkRadius || (scriptFor(a)?.role === 'barista' ? 2.8 : 2);
const distTo = a => Math.hypot(a.position.x - E.player.x, a.position.z - E.player.z);
const canTalk = a => !!(a?.position && a.profile && !a.hidden && scriptFor(a));
function nearby() { let best = null, bd = 1e9; for (const a of actors()) if (canTalk(a)) { const d = distTo(a); if (d < reachOf(a) && d < bd) { bd = d; best = a; } } return best; }
/** Every person is a point of interest that moves with them, so the engine's own search offers "Konuş". */
function attach() {
  const w = E.world; if (!w?.pois) return;
  for (const a of actors()) {
    if (!canTalk(a) || w.pois.some(p => p.t === 'talk' && p.actor === a)) continue;
    w.pois.push({ id: 'talk_' + a.id, t: 'talk', n: a.profile.name, r: reachOf(a), actor: a, get x() { return a.position.x; }, get z() { return a.position.z; } });
  }
}
/** Label of the action button; null hides it. */
export const talkLabel = p => (S || !actors().includes(p.actor) || !canTalk(p.actor) ? null : 'Konuş');
export const runTalk = p => startTalk(p.actor);
export const talking = () => !!S;

/** Every frame while the game runs. */
export function talkTick(dt) {
  if (S) {
    if (env.camera?.()) return endTalk('camera');   // the panel would cover the shutter
    if (!actors().includes(S.actor)) return endTalk('gone');
    if (distTo(S.actor) > reachOf(S.actor) + 1.5) return endTalk('left');
    if (S.turn > 0) { S.turn -= dt; aim(dt); }
    return;
  }
  if ((scanT += dt) < 0.25) return; scanT = 0; attach();
  const a = nearby(), n = E.near;
  talkChip(a && !env.camera?.() && n && n.poi?.t !== 'talk' ? a.profile.name : null, () => { const b = nearby(); if (b) startTalk(b); });
}
/** Turn the player's view so that the face stands above the panel. */
function aim(dt) {
  const p = E.player, a = S.actor, k = Math.min(1, dt * 7), wide = innerWidth > innerHeight;
  let d = Math.atan2(a.position.x - p.x, a.position.z - p.z) + (wide ? -0.28 : 0) - p.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
  p.yaw += d * k; p.pitch += ((wide ? -0.03 : -0.24) - p.pitch) * k;
}

// ---------------------------------------------------------------- body: everything is optional, a missing part changes nothing else
const tryDo = fn => { try { return fn(); } catch (e) { console.warn('sohbet: beden', e); return undefined; } };
function mouth(on) { if (S && S.mouth !== on) { S.mouth = on; tryDo(() => S.actor.human?.setTalking?.(on)); } }

// ---------------------------------------------------------------- a conversation
const WEATHER = { sunny: 'açık', cloudy: 'bulutlu', rain: 'yağmurlu' };
function menuNow() { const c = E.world?.card || E.world?.business; return (c?.menu || E.world?.menu || []).map(i => ({ n: i.n || i.name || ITEMS[i.id]?.n || '', p: i.price ?? i.p })).filter(i => i.n && i.p > 0).slice(0, MAX.menu); }
function roleLine(p) { return [p.job, p.from && p.from !== 'Paris' ? p.from : ''].filter(Boolean).join(' · '); }

export function startTalk(actor) {
  if (S) endTalk('other');
  const script = scriptFor(actor); if (!script) return false;
  const profile = { ...script.profile, ...actor.profile }, m = memory.past(actor.id), menu = menuNow();
  const say = i => `${i.n} ${i.p.toLocaleString('tr-TR', { minimumFractionDigits: i.p % 1 ? 2 : 0 })} €`;
  const ctx = {
    npc: profile.name, player: G.s.name, name: m?.name || '', hour: Math.floor(G.s.min / 60), weather: WEATHER[env.weather?.()] || '',
    met: !!m, topic: m?.topic || '', order: m?.order || '', menu: menu.slice(0, 5).map(say).join(', '),
  };
  const s = S = { actor, script, profile, menu, ctx, talk: new ScriptTalk(script, ctx), turns: [], facts: [], topics: [], name: '', aiTurns: 0, mine: 0, ctl: null, busy: false, turn: 0.9, mouth: false, stamp: memory.stamp() };
  s.ui = openChat({ name: profile.name, role: roleLine(profile), cb: { choose, send, voice: switchVoice, skip: () => s.ctl?.abort('skip'), close: () => endTalk('bye'), memory: () => memory.recall(actor.id), forget: forgetThis } });
  talkChip(null); releasePointer(); E.input.mx = E.input.mz = 0; rescan();
  tryDo(() => actor.hold?.(true)); tryDo(() => actor.human?.setLook?.(E.camera));
  s.ui.setVoice(hasVoice() ? aloud : null); findVoice().then(ok => { if (S === s) s.ui.setVoice(ok ? aloud : null); });
  onVoice(on => { if (S === s) { s.voice = on; mouth(on); } });
  showState(); getAI();
  line(s.talk.start());
  return true;
}
function showState() {
  const left = pausedTill - performance.now(), ai = aiNow();
  S.ui.setState(ai, ai.available && left > 0 ? 'kısa bir ara, şimdilik hazır konuşmalar' : ai.available && spent() ? 'bugünlük sınıra gelindi, hazır konuşmalar' : '');
}
const spent = () => { if (asked.day !== G.s.day) asked = { day: G.s.day, n: 0 }; return asked.n >= DAILY; };

/** Read a finished line aloud when the player asked for it. */
async function read(text) { const s = S; if (!aloud || !hasVoice() || !text) return; const r = await speak(text, s.script.role); if (S === s && r.lost) s.ui.setVoice(null); }
function switchVoice() { aloud = !aloud; S.ui.setVoice(aloud); if (aloud) read(S.turns.filter(t => t.from === 'npc').at(-1)?.text); else hush(); }

/** Say a line of the scripted system and offer the next replies. */
async function line(r, via = '') {
  const s = S; if (!s) return;
  s.turns.push({ from: 'npc', text: r.text }); trim(s);
  if (r.fact) s.facts.push(r.fact); if (r.topic) { s.topics = s.topics.filter(t => t !== r.topic); s.topics.push(r.topic); }
  if (r.act === 'name') s.name = s.ctx.name;
  if (r.end) s.ui.setChoices([]); else offer(s);
  if (r.act === 'order') markOrder();
  read(r.text); mouth(true); if (!r.end) tryDo(() => s.actor.say?.(r.text, { chat: true }));
  await s.ui.say(r.text, via);
  if (S !== s) return; if (!s.voice) mouth(false);
  if (r.end) setTimeout(() => { if (S === s) endTalk('bye'); }, 1500);
}
// with the text field open there is room for fewer buttons
const offer = s => s.ui.setChoices(s.talk.choices(s.ui.typing() ? 2 : 4));
const trim = s => { if (s.turns.length > MAX.turns * 2) s.turns.splice(0, s.turns.length - MAX.turns * 2); };

function choose(id) {
  const s = S; if (!s || s.talk.ended) return;
  s.ctl?.abort('other'); s.ui.complete();
  const r = s.talk.choose(id); if (!r) return;
  hush(); s.mine++; s.ui.me(r.ask); s.turns.push({ from: 'me', text: r.ask }); line(r);
}
/** Point the marker at the place where the scene takes orders. The talk itself never orders or takes money. */
function markOrder() {
  const p = E.world?.pois?.find(o => o.t !== 'talk' && /sipariş/i.test(String(tryDo(() => E.handlers[o.t]?.label(o)) || '')));
  if (!p) return;
  if (Math.hypot(p.x - E.player.x, p.z - E.player.z) < Math.max(3, p.r || 0)) return S.ui.info('Sipariş noktasındasın: konuşmayı bitirince "Sipariş ver" düğmesi çıkar.');
  env.target?.(p); S.ui.info('Sipariş noktası haritada ve ekranda işaretlendi.');
}

async function send(raw) {
  const s = S; if (!s || s.busy) return;
  const text = memory.scrub(raw).replace(/\s+/g, ' ').trim().slice(0, MAX.text); if (!text) return;
  const ai = aiNow(); if (!ai.available) return showState();
  if (!noticeOk) {
    s.busy = true; s.ui.busy(true); const ok = await s.ui.notice(ai.kind); s.busy = false; if (S !== s) return; s.ui.busy(false);
    if (!ok) return; noticeOk = true; try { localStorage.setItem(NOTICE_KEY, '1'); } catch (e) { /* asked again next time */ }
  }
  hush(); s.ui.complete(); s.mine++; s.ui.me(text); s.turns.push({ from: 'me', text }); trim(s);
  if (text.includes('[silindi]')) s.ui.info('Kişisel bilgiye benzeyen bölüm gönderilmeden silindi.');
  if (performance.now() < pausedTill || spent()) { showState(); return line(s.talk.answer(text), 'Hazır yanıt'); }

  asked.n++; s.busy = true; s.ui.busy(true); s.ui.setChoices([]);
  const out = s.ui.stream(), ctl = s.ctl = new AbortController(); let got = '';
  let timer = setTimeout(() => ctl.abort('late'), answered || ai.kind === 'server' ? TIMING.text * patience : TIMING.first);
  const slow = setTimeout(() => out.slow(), TIMING.slow);
  const stop = () => { clearTimeout(timer); clearTimeout(slow); if (S === s) { mouth(false); s.busy = false; s.ctl = null; s.ui.busy(false); } };
  try {
    const game = cleanRequest({ v: 1, kind: 'chat', role: s.script.role, name: s.profile.name, hour: G.s.min / 60, weather: s.ctx.weather, place: env.place?.() || '', menu: s.menu, memory: slim(memory.recall(s.actor.id), s.name), turns: s.turns.slice(-MAX.turns) });
    const full = await ai.ask({ ...buildPrompt(game, s.profile), game, maxTokens: 400, signal: ctl.signal, onText: t => {
      if (S !== s || ctl.signal.aborted) return;
      clearTimeout(slow); clearTimeout(timer); timer = setTimeout(() => ctl.abort('late'), TIMING.gap);
      const c = cleanReply(t, s.profile.name); if (c && c !== got) { if (!got) tryDo(() => s.actor.say?.(c, { chat: true })); got = c; mouth(true); out.set(c); }
    } });
    const reply = cleanReply(full, s.profile.name); if (!reply) throw Object.assign(new Error('boş'), { code: 'failed' });
    answered = true; stop(); if (S !== s) return;
    s.aiTurns++; out.set(reply); s.turns.push({ from: 'npc', text: reply }); trim(s); offer(s); read(reply);
  } catch (e) {
    const why = ctl.signal.aborted ? ctl.signal.reason : null; stop(); out.remove(); if (S !== s || why === 'other') return;
    if (why === 'late') patience = Math.min(2.5, patience * 1.6);   // Claude is slow for this viewer today: wait longer next time (the skip button is there)
    if (e.code === 'rate_limited') pausedTill = performance.now() + TIMING.pause;
    showState();
    const via = why === 'skip' ? 'Hazır yanıt' : why === 'late' ? 'Yapay zekâ gecikti: hazır yanıt' : e.code === 'refused' ? 'Yapay zekâ bu iletiyi yanıtlamadı: hazır yanıt'
      : e.code === 'not_granted' ? 'Yapay zekâya izin verilmedi: hazır yanıt' : e.code === 'rate_limited' ? 'Yapay zekâ şu an yoğun: hazır yanıt' : 'Yapay zekâya ulaşılamadı: hazır yanıt';
    if (e.code === 'refused') return line({ id: null, text: s.script.refuse, fact: null, act: null, topic: null, end: false }, via);
    line(s.talk.answer(text), via);
  }
}
const slim = (m, name) => (m || name ? { name: name || m?.name || '', facts: m?.facts || [], summary: m?.summary || '' } : null);

function forgetThis() {
  const s = S; memory.forget(s.actor.id);
  s.facts = []; s.topics = []; s.name = ''; s.mine = 0; s.aiTurns = 0; s.stamp = memory.stamp(); s.noted = false; s.turns = s.turns.slice(-1);
  Object.assign(s.ctx, { met: false, name: '', topic: '', order: '' }); offer(s);
}

/** why: 'bye' | 'left' | 'esc' | 'gone' | 'other' */
export function endTalk(why = 'bye') {
  const s = S; if (!s) return;
  s.ctl?.abort('other'); hush(); onVoice(null); mouth(false); S = null; s.ui.close();
  tryDo(() => s.actor.human?.setLook?.(null)); tryDo(() => s.actor.hold?.(false));
  keep(s); rescan(); return why;
}
/** The memory note: by rule at once; when Claude took part, its own short note replaces the summary a little later. */
function note(s) {
  if (!memory.enabled() || !s.mine || s.stamp !== memory.stamp()) return false;
  const t = s.topics.slice(-3), id = s.actor.id;
  memory.remember(id, { visit: !s.noted, facts: s.facts, name: s.name, topic: t[t.length - 1], summary: t.length ? `En son ${t.length > 1 ? t.slice(0, -1).join(', ') + ' ve ' + t[t.length - 1] : t[0]} konuştunuz.` : s.aiTurns ? 'En son serbestçe sohbet ettiniz.' : '' });
  s.noted = true; return true;
}
function keep(s) {
  if (!note(s)) return; const id = s.actor.id;
  const ai = aiNow(); if (!s.aiTurns || !ai.available || performance.now() < pausedTill) return;
  const mark = memory.stamp(), ctl = new AbortController(), to = setTimeout(() => ctl.abort(), TIMING.memory);
  let game; try { game = cleanRequest({ v: 1, kind: 'memory', role: s.script.role, name: s.profile.name, hour: G.s.min / 60, weather: '', place: '', menu: [], memory: slim(memory.recall(id)), turns: s.turns }); } catch (e) { clearTimeout(to); return; }
  ai.ask({ ...buildPrompt(game, s.profile), game, maxTokens: 400, signal: ctl.signal }).then(raw => {
    const n = parseMemory(raw); if (n && memory.enabled() && memory.stamp() === mark) { memory.remember(id, n); S?.ui.refreshMemory(); }
  }).catch(() => { /* the note made by rule stays */ }).finally(() => clearTimeout(to));
}
