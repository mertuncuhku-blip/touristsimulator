// Dialogs built in the page (no alert/confirm/prompt). While any sheet is open the game clock stands still.
import { E, releasePointer } from '../game/engine.js';
import { esc } from '../core/util.js';
import { sfx } from '../core/audio.js';

const stack = [];
const root = () => document.getElementById('overlay-root');

/** Open a sheet. Buttons inside carry data-act="name"; register them with sheet.on(name, fn(dataset, el)). */
export function openSheet({ cls = '', title = '', sub = '', icon = '', html = '', dismiss = true, bare = false, onClose } = {}) {
  const wrap = document.createElement('div'); wrap.className = 'sheet-wrap ' + cls;
  wrap.innerHTML = bare ? html : `<div class="scrim"></div><section class="sheet" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <header class="sheet-h">${icon ? `<i class="ic pict">${icon}</i>` : ''}<div><h2></h2><p></p></div>${dismiss ? '<button class="x" data-act="close" aria-label="Kapat"><i class="ic">\uf00d</i></button>' : ''}</header>
    <div class="sheet-b"></div></section>`;
  const acts = {}; let lockUntil = 0, closed = false;
  const api = {
    el: wrap, body: bare ? wrap : wrap.querySelector('.sheet-b'), dismiss,
    /** Replace the content; scroll back to the top. */
    set(h) { api.body.innerHTML = h; api.body.scrollTop = 0; return api; },
    head(t, s = '') { if (bare) return api; wrap.querySelector('h2').textContent = t; const p = wrap.querySelector('.sheet-h p'); p.textContent = s; p.hidden = !s; return api; },
    on(name, fn) { acts[name] = fn; return api; },
    q: sel => wrap.querySelector(sel),
    close(result) {
      if (closed) return; closed = true;
      const i = stack.indexOf(api); if (i >= 0) stack.splice(i, 1);
      E.modal = Math.max(0, E.modal - 1); wrap.remove(); onClose?.(result);
    },
  };
  wrap.addEventListener('click', ev => {
    const el = ev.target.closest('[data-act]'); if (!el || !wrap.contains(el) || el.disabled) return;
    const now = performance.now(); if (now < lockUntil) return;   // a double tap never fires an action twice
    lockUntil = now + 320;
    const name = el.dataset.act;
    if (name === 'close') { sfx('tap'); api.close(); return; }
    const fn = acts[name]; if (fn) { sfx('tap'); fn(el.dataset, el); }
  });
  if (!bare) { wrap.querySelector('.scrim').addEventListener('click', () => { if (dismiss) api.close(); }); api.head(title, sub); api.set(html); }
  releasePointer();
  E.modal++; stack.push(api); root().appendChild(wrap);
  return api;
}
export const topSheet = () => stack[stack.length - 1];
export function closeTop() { const s = topSheet(); if (s && s.dismiss) { s.close(); return true; } return false; }
export function closeAll() { while (stack.length) stack[stack.length - 1].close(); }

/** Yes/no question. Resolves true only when the confirm button is pressed. */
export function ask({ title, text, yes = 'Onayla', no = 'Vazgeç', icon = '\uf059', danger = false }) {
  return new Promise(res => {
    let done = false;
    const s = openSheet({ title, icon, html: `<p>${text}</p><div class="row-btns"><button class="btn ${danger ? 'dark' : ''}" data-act="yes">${esc(yes)}</button><button class="btn ghost" data-act="close">${esc(no)}</button></div>`, onClose: () => { if (!done) res(false); } });
    s.on('yes', () => { done = true; s.close(); res(true); });
  });
}
/** A short message with one button. */
export function tell({ title, text, icon = '\uf05a', ok = 'Tamam' }) {
  return new Promise(res => { openSheet({ title, icon, html: `<p>${text}</p><div class="row-btns"><button class="btn" data-act="close">${esc(ok)}</button></div>`, onClose: res }); });
}
