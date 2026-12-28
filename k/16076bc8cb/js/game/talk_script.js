// The scripted conversation system: complete on its own, no network, no AI, no DOM. It walks the trees of js/data/talk/.
//
// Script: { role, match, profile, facts, start, hub: [node ids], bye, nodes: { id: node }, quick: [{ keys, t }], fallback: [..], refuse }
// Node:   { ask, say, again?, to?, one?, if?, fact?, act?, topic?, keys?, end? }
//   ask    what the player says to get here (the label of the reply button)
//   say    [{ if?, t }]: the first variant whose condition holds and which was not heard in this visit; order matters
//   again  lines for a second visit to the node in the same conversation
//   to     follow-up nodes offered first; the hub fills the rest. one: they are answers, offered only right here
//   if     condition for offering the node; fact: a short note for the memory; act: 'order' | 'name'
// Conditions: { hour: [from, to), weather, met, name, topic, order, menu } (true/false: known or not known)
const AGAIN = ['Bunu az önce konuştuk ya!', 'Aynısını bir daha mı? Peki, kısaca: değişen bir şey yok.'];

export function holds(cond, ctx) {
  if (!cond) return true;
  for (const k in cond) {
    if (k === 'hour') { const [a, b] = cond.hour, h = ctx.hour ?? 12; if (!(h >= a && h < b)) return false; }
    else if (typeof cond[k] === 'boolean') { if (!!ctx[k] !== cond[k]) return false; }
    else if (ctx[k] !== cond[k]) return false;
  }
  return true;
}
const norm = s => String(s || '').toLocaleLowerCase('tr').replace(/[’‘`]/g, "'").replace(/\s+/g, ' ').trim();

/** ctx: { npc, player (nickname), name (what the player told this person), hour, weather, met, topic, order, menu } */
export class ScriptTalk {
  constructor(script, ctx) { this.s = script; this.ctx = ctx; this.seen = new Map(); this.heard = new Set(); this.at = null; this.ended = false; this.fb = 0; }
  fill(t) {
    const c = this.ctx, v = { ad: c.npc, ben: c.player || 'Gezgin', oyuncu: c.name || c.player || 'Gezgin', konu: c.topic, siparis: c.order, menu: c.menu };
    return t.replace(/\{(\w+)\}/g, (m, k) => (v[k] ? v[k] : m));
  }
  start() { return this._enter(this.s.start); }
  /** Go to a node. Returns { id, ask, text, fact, act, topic, end }. */
  _enter(id) {
    const n = this.s.nodes[id], times = this.seen.get(id) || 0;
    if (!n) throw new Error('Konuşma düğümü yok: ' + id);
    let t;
    if (times && n.end !== true) t = n.again ? n.again[(times - 1) % n.again.length] : AGAIN[(times - 1) % AGAIN.length];
    else { const ok = n.say.filter(v => holds(v.if, this.ctx)); t = (ok.find(v => !this.heard.has(v.t)) || ok[0] || n.say[n.say.length - 1]).t; }
    this.heard.add(t);
    const out = { id, ask: n.ask ? this.fill(n.ask) : '', text: this.fill(t), fact: n.fact ? this.fill(n.fact) : null, act: n.act || null, topic: n.topic || null, end: !!n.end };
    if (n.act === 'name') this.ctx.name = this.ctx.player || 'Gezgin';
    this.seen.set(id, times + 1); this.at = id; if (n.end) this.ended = true;
    return out;
  }
  choose(id) { return this.ended ? null : this._enter(id); }
  /** Reply buttons: up to `max` follow-ups and hub topics, then goodbye. Unheard ones come first. */
  choices(max = 4) {
    if (this.ended) return [];
    const ok = id => this.s.nodes[id] && holds(this.s.nodes[id].if, this.ctx), seen = id => this.seen.has(id);
    const own = (this.s.nodes[this.at]?.to || []).filter(id => ok(id) && !seen(id));
    // unasked follow-ups of the last topics stay on offer, except answers to a question of the person (`one`)
    const kept = [...this.seen.keys()].reverse().filter(k => k !== this.at && !this.s.nodes[k].one).flatMap(k => this.s.nodes[k].to || []).filter((id, i, a) => ok(id) && !seen(id) && !own.includes(id) && a.indexOf(id) === i);
    const next = [...own, ...kept.slice(0, own.length ? 1 : 2)];
    const hub = this.s.hub.filter(id => ok(id) && !next.includes(id) && id !== this.at);
    const fresh = hub.filter(id => !seen(id)), old = hub.filter(seen);
    // the follow-ups must never push every other topic off the screen
    const ids = [...next, ...fresh, ...old].slice(0, Math.max(max, next.length + 1));
    return [...ids, this.s.bye].map(id => ({ id, label: this.fill(this.s.nodes[id].ask), seen: seen(id), bye: id === this.s.bye }));
  }
  /** The scripted answer to a typed sentence: the node whose keyword fits best, else a stock line. */
  answer(text) {
    const t = norm(text); let best = null, bl = 0;
    for (const [id, n] of Object.entries(this.s.nodes)) {
      if (!n.keys || !holds(n.if, this.ctx)) continue;
      for (const k of n.keys) { const key = norm(k), i = t.indexOf(key); if (i >= 0 && (i === 0 || !/[\p{L}\d]/u.test(t[i - 1])) && key.length > bl) { bl = key.length; best = id; } }
    }
    if (best) return this._enter(best);
    // a typed greeting or thank-you deserves an answer, not "I did not hear you"
    const q = (this.s.quick || []).find(o => o.keys.some(k => t.startsWith(norm(k)) || t.includes(' ' + norm(k))));
    if (q) return { id: null, ask: '', text: this.fill(q.t), fact: null, act: null, topic: null, end: false };
    return { id: null, ask: '', text: this.fill(this.s.fallback[this.fb++ % this.s.fallback.length]), fact: null, act: null, topic: null, end: false };
  }
}

/** Every node that can be reached through reply buttons (for the tests). `ctxs`: situations to try. */
export function reach(script, ctxs) {
  const hit = new Set();
  for (const c of ctxs) {
    const open = [script.start];
    const nodes = new Set();
    while (open.length) {
      const id = open.pop(); if (nodes.has(id)) continue; nodes.add(id);
      const n = script.nodes[id], next = [...(n.to || []), ...script.hub, script.bye];
      if (!n.end) for (const k of next) if (script.nodes[k] && holds(script.nodes[k].if, c)) open.push(k);
    }
    nodes.forEach(id => hit.add(id));
  }
  return hit;
}
