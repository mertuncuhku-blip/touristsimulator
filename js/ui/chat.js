// The conversation window: a panel at the bottom of the screen, the person stays visible above it. It only draws and reports
// what the player does; js/game/talk.js decides. Everything that comes from a person or from the network is set as text, never as HTML.
// Message model (also meant for talks between players later): { from: 'npc' | 'me' | 'player:<id>', name, text, via }.
import { IC } from './icons.js';
import { sfx } from '../core/audio.js';
import { settings, saveSettings, changed } from '../game/state.js';
import { ask } from './sheets.js';
import { aiNow, getAI, onAI, setAIAllowed } from '../net/ai.js';
import * as memory from '../game/npc_memory.js';

export const STATE_TEXT = { on: 'Yapay zekâ bağlı', off: 'Yapay zekâ bağlı değil: hazır konuşmalar' };
const mk = (tag, cls = '', text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const btn = (cls, text, fn, label) => { const b = mk('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); b.addEventListener('click', () => { sfx('tap'); fn(b); }); return b; };
const icon = g => { const i = mk('i', 'ic', g); i.setAttribute('aria-hidden', 'true'); return i; };
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const date = t => new Date(t).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long' });

/** cb: { choose(id), send(text), close(), forget(), memory() -> record | null, skip(), voice() } */
export function openChat({ name, role, cb }) {
  const el = mk('section', 'chat'); el.setAttribute('role', 'region'); el.setAttribute('aria-label', `${name} ile konuşma`);
  const head = mk('header', 'chat-h'), who = mk('div', 'chat-who'); who.append(mk('b', '', name), mk('span', '', role));
  const memBtn = btn('chat-ib', '', () => toggleMem(), 'Hatırladıkları'); memBtn.append(icon('\uf5dc')); memBtn.setAttribute('aria-expanded', 'false');
  const x = btn('chat-ib', '', () => cb.close(), 'Konuşmayı bitir'); x.append(icon(IC.x));
  const voice = btn('chat-ib', '', () => cb.voice(), 'Sesli oku'); voice.append(icon(IC.sound)); voice.hidden = true;
  head.append(who, voice, memBtn, x);
  const state = mk('div', 'chat-state'); state.setAttribute('role', 'status'); const stDot = mk('i', 'dot'), stText = mk('span'); state.append(stDot, stText);
  const log = mk('div', 'chat-log'); log.setAttribute('aria-live', 'polite');
  const mem = mk('div', 'chat-mem'); mem.hidden = true;
  const note = mk('div', 'chat-notice'); note.hidden = true;
  const choices = mk('div', 'chat-choices');
  const form = mk('form', 'chat-form'), inp = mk('input'), go = mk('button', 'chat-send'); form.hidden = true;
  inp.type = 'text'; inp.maxLength = 160; inp.placeholder = `${name} adlı kişiye yaz…`; inp.autocomplete = 'off'; inp.enterKeyHint = 'send'; inp.setAttribute('aria-label', 'Serbest yazı');
  go.type = 'submit'; go.setAttribute('aria-label', 'Gönder'); go.append(icon('\uf1d8')); form.append(inp, go);
  form.addEventListener('submit', e => { e.preventDefault(); const t = inp.value.trim(); if (!t || go.disabled) return; sfx('tap'); cb.send(t); });
  el.append(head, state, log, mem, note, choices, form);
  // keys typed or pressed in the panel do not steer the player; Escape is handled by js/game/talk.js
  el.addEventListener('keydown', e => { if (e.key !== 'Escape') e.stopPropagation(); });
  document.body.append(el); document.body.classList.add('chatting');

  // the on-screen keyboard must not cover the text field
  const vv = window.visualViewport, fit = () => { const kb = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop)); el.style.setProperty('--kb', kb + 'px'); el.style.setProperty('--vv', Math.round(vv.height) + 'px'); el.classList.toggle('kb', kb > 90); if (kb > 90) down(); };
  if (vv) { vv.addEventListener('resize', fit); vv.addEventListener('scroll', fit); }

  let typer = 0, finish = null, picked = performance.now();   // a double tap (also the one that opened the panel) picks one reply at most
  const coarse = matchMedia('(pointer: coarse)').matches; el.tabIndex = -1;
  const down = () => { log.scrollTop = log.scrollHeight; };
  if (vv) fit();
  function bubble(cls, via) {
    const b = mk('div', 'msg ' + cls), t = mk('p'); b.append(t); if (via) b.append(mk('small', '', via)); log.append(b);
    while (log.children.length > 40) log.firstElementChild.remove();
    down(); return { b, t };
  }
  function drawMem() {
    mem.replaceChildren(mk('b', '', 'Hatırladıkları')); const m = cb.memory();
    if (!memory.enabled()) mem.append(mk('p', '', 'NPC belleği Ayarlar\'dan kapatılmış: konuştuklarınız hatırlanmaz.'));
    else if (!m) mem.append(mk('p', '', `${name} seni henüz tanımıyor. Konuşma bitince kısa bir not tutar; notlar yalnızca bu tarayıcıda durur ve ${memory.LIMITS.days} gün sonra silinir.`));
    else {
      const ul = mk('ul');
      for (const t of [m.name && `Adını ${m.name} diye biliyor.`, ...m.facts, m.summary].filter(Boolean)) ul.append(mk('li', '', t));
      mem.append(mk('p', '', `${m.n > 1 ? `${m.n} kez konuştunuz` : 'Bir kez konuştunuz'}, son konuşma ${date(m.last)}. Notlar ${memory.LIMITS.days} gün sonra silinir.`), ul,
        btn('chat-forget', 'Bunları unuttur', () => { cb.forget(); drawMem(); }));
    }
  }
  function toggleMem(on = mem.hidden) { mem.hidden = !on; memBtn.setAttribute('aria-expanded', String(on)); el.classList.toggle('mem', on); if (on) drawMem(); else down(); }

  const api = {
    el,
    /** ai: aiNow(). extra: a short remark after the state ("birazdan yeniden denenecek"). */
    setState(ai, extra = '') { const ok = ai.available; state.classList.toggle('on', ok); stText.textContent = (ok ? STATE_TEXT.on : STATE_TEXT.off) + (extra ? ' · ' + extra : ''); state.title = ok ? '' : ai.reason; form.hidden = !ok; el.classList.toggle('ai', ok); if (!ok && !note.hidden) api.hideNotice(); },
    /** null: no speech here, the button is not shown. */
    setVoice(on) { voice.hidden = on === null; voice.setAttribute('aria-pressed', String(!!on)); },
    /* read-only, not disabled: a disabled field loses the focus and the next letters would steer the player */
    busy(on) { if (on && el.contains(document.activeElement)) (coarse ? el : inp).focus({ preventScroll: true }); go.disabled = on; inp.readOnly = on; form.classList.toggle('busy', on); },
    me(text) { toggleMem(false); bubble('me').t.textContent = text; inp.value = ''; },
    /** Type a scripted line. Resolves when it is complete (a tap completes it). */
    say(text, via = '') {
      finish?.(); const { b, t } = bubble('npc', via); if (via) b.classList.add('fb');
      return new Promise(res => {
        let i = 0;
        finish = () => { clearInterval(typer); finish = null; t.textContent = text; b.removeEventListener('click', finish_); down(); res(); };
        const finish_ = () => finish?.(); b.addEventListener('click', finish_);
        if (calm()) return finish();
        typer = setInterval(() => { i += 2; if (i >= text.length) return finish(); t.textContent = text.slice(0, i); down(); }, 36);
      });
    },
    complete() { finish?.(); },
    /** A bubble that fills while the reply arrives. */
    stream() {
      const { b, t } = bubble('npc wait'); t.textContent = 'düşünüyor…'; let skip = null;
      return {
        set(text) { b.classList.remove('wait'); skip?.remove(); t.textContent = text; down(); },
        slow() { if (skip) return; t.textContent = 'hâlâ düşünüyor…'; skip = btn('chat-skip', 'Bekleme, hazır yanıt ver', () => cb.skip()); b.append(skip); down(); },
        remove() { b.remove(); },
      };
    },
    info(text) { log.append(mk('p', 'chat-info', text)); down(); },
    setChoices(list) {
      choices.replaceChildren(...list.map(c => { const b = btn('chat-c' + (c.seen ? ' seen' : '') + (c.bye ? ' bye' : ''), c.label, () => { const t = performance.now(); if (t - picked < 450) return; picked = t; cb.choose(c.id); }); b.dataset.id = c.id; return b; }));
      choices.scrollTop = 0; down();
    },
    /** Shown once, before the first typed message leaves the device. Resolves true when accepted. */
    notice(kind) {
      return new Promise(res => {
        const done = v => { api.hideNotice = () => {}; note.hidden = true; el.classList.remove('ask'); (coarse ? el : inp).focus({ preventScroll: true }); res(v); };
        api.hideNotice = () => done(false);
        const body = mk('div', 'chat-note-b'); body.append(mk('b', '', 'Göndermeden önce'),
          mk('p', '', `Yazdığın metin, bu konuşmanın son satırları ve ${name} adlı kişinin seninle ilgili notları Claude'a (Anthropic'in yapay zekâsı) ${kind === 'server' ? 'oyunun sunucusu üzerinden' : 'bu platform üzerinden'} gönderilir; yanına yalnızca oyundaki yer, saat, hava ve menü eklenir.${memory.enabled() ? ' Konuşma bitince aynı satırlardan kısa bir hatıra notu çıkarmak için bir kez daha gönderilir.' : ''}${kind === 'server' ? '' : ' Yanıtlar senin Claude kullanım hakkından düşer.'}`),
          mk('p', '', 'Gerçek adını, adresini, telefonunu ya da başka kişisel bilgilerini yazma.'));
        const row = mk('div', 'chat-row'); row.append(btn('btn mini', 'Anladım, gönder', () => done(true)), btn('btn mini ghost', 'Vazgeç', () => done(false))); note.replaceChildren(body, row);
        toggleMem(false); note.hidden = false; el.classList.add('ask'); row.firstElementChild.focus({ preventScroll: true });
      });
    },
    hideNotice() {},
    typing: () => !form.hidden,
    refreshMemory() { if (!mem.hidden) drawMem(); },
    close() {
      finish?.(); clearInterval(typer); api.hideNotice();
      if (vv) { vv.removeEventListener('resize', fit); vv.removeEventListener('scroll', fit); }
      el.remove(); document.body.classList.remove('chatting');
    },
  };
  return api;
}

/** The small button that offers a talk while another action owns the main button (the barista behind the order counter). */
let chip = null;
export function talkChip(name, fn) {
  if (!name) { if (chip) { chip.remove(); chip = null; } return; }
  if (chip?.dataset.n === name) return;
  chip?.remove(); chip = btn('talk-chip' + (settings.lefty ? ' lefty' : ''), '', fn); chip.dataset.n = name;
  chip.append(icon('\uf075'), mk('span', '', `${name} ile konuş`), mk('kbd', '', 'K')); document.body.append(chip);
}

// ---------------------------------------------------------------- Settings sheet
/** Defaults and side effects of the two switches; call it after the settings were read. */
export function applyTalkSettings() {
  settings.npcMemory ??= true; settings.npcAI ??= true;
  memory.setEnabled(settings.npcMemory); setAIAllowed(settings.npcAI);
}
export function talkSettings() {
  const ai = aiNow(), n = memory.countAll(), sw = (k, label, sub) => `<div class="set"><span class="lb" id="lb-${k}">${label}<small>${sub}</small></span><button class="sw${settings[k] ? ' on' : ''}" role="switch" aria-checked="${!!settings[k]}" aria-labelledby="lb-${k}" data-act="talk-sw" data-k="${k}"></button></div>`;
  return `<div class="set talk-state"><span class="lb">Kişilerle sohbet<small id="talk-ai-state">${ai.available ? STATE_TEXT.on : STATE_TEXT.off}${ai.available || !ai.reason ? '' : `. ${ai.reason}`}</small></span></div>
    ${sw('npcAI', 'Yapay zekâ ile serbest yazışma', 'Kapalıyken yalnızca hazır konuşmalar kullanılır, hiçbir şey gönderilmez')}
    ${sw('npcMemory', 'NPC belleği', 'Kişiler seni kısa notlarla, en çok 30 gün hatırlar. Notlar bu tarayıcıda durur; kapatınca silinir')}
    <div class="set"><span class="lb">NPC belleğini sil<small>${n ? `${n} kişi seninle ilgili not tutuyor` : 'Şu an kayıtlı not yok'}</small></span><button class="btn mini ghost" data-act="talk-forget"${n ? '' : ' disabled'}>Sil</button></div>`;
}
export function bindTalkSettings(sh, draw) {
  sh.on('talk-sw', d => { settings[d.k] = !settings[d.k]; saveSettings(); applyTalkSettings(); if (d.k === 'npcAI' && settings.npcAI) getAI(); draw(); });
  sh.on('talk-forget', async () => { if (await ask({ title: 'NPC belleğini sil', text: 'Bütün kişilerin seninle ilgili notları silinecek. Oyun kaydın değişmez.', yes: 'Sil', icon: IC.trash, danger: true })) { memory.forgetAll(); changed('npcmem'); draw(); } });
  const stop = onAI(() => { if (!sh.el.isConnected) return stop(); const e = sh.q('#talk-ai-state'), ai = aiNow(); if (e) e.textContent = (ai.available ? STATE_TEXT.on : STATE_TEXT.off) + (ai.available || !ai.reason ? '' : `. ${ai.reason}`); });
}
