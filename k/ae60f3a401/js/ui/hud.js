// Heads-up display: top information strip, task chip, phone/bag/pause buttons, joystick, the context action button, toasts.
import { E, inputState, targetBearing } from '../game/engine.js';
import { G, settings, saveSettings, onChange } from '../game/state.js';
import { eur, fmtClock, esc } from '../core/util.js';
import { IC } from './icons.js';

let el, $ = {}, lastMoney = null, cb = {}, lastSub = null, lastRot = null;
const METERS = [['food', IC.food, 'Tokluk'], ['water', IC.water, 'Su'], ['energy', IC.energy, 'Enerji']];

export function buildHud(callbacks) {
  cb = callbacks; el = document.getElementById('hud');
  el.innerHTML = `
  <div class="topbar">
    <div class="plate place"><b id="h-city"></b><span id="h-time"></span></div>
    <div class="plate meters">${METERS.map(([k, ic, n]) => `<div class="meter" id="m-${k}" role="meter" aria-label="${n}" aria-valuemin="0" aria-valuemax="100"><i class="ic">${ic}</i><span class="bar"><b></b></span></div>`).join('')}</div>
    <div class="plate money" id="h-money" aria-label="Bütçe"></div>
  </div>
  <div class="task" id="h-task">
    <button class="task-main" data-h="task" aria-label="Görev"><i class="ic pict">${IC.arrow}</i><span class="t"><b></b><span></span></span></button>
    <button class="task-eye" data-h="eye" aria-label="Görev işaretini aç ya da kapat"><i class="ic">${IC.eye}</i></button>
  </div>
  <div class="side">
    <button class="round" data-h="camera" aria-label="Kamera"><i class="ic">${IC.camera}</i></button><!-- [px:photo] -->
    <button class="round" data-h="phone" aria-label="Telefon"><i class="ic">${IC.phone}</i><span class="dot" hidden></span></button>
    <button class="round" data-h="bag" aria-label="Çanta"><i class="ic">${IC.bag}</i></button>
    <button class="round" data-h="pause" aria-label="Duraklat"><i class="ic">${IC.pause}</i></button>
  </div>
  <div class="joy" aria-hidden="true"><div class="knob"></div></div>
  <button class="act" id="h-act" hidden></button>
  <div class="hint" id="h-hint" hidden></div>
  <div class="toasts" id="h-toasts" aria-live="polite"></div>
  <div class="fade" id="h-fade"></div>`;
  for (const id of ['h-city', 'h-time', 'h-money', 'h-task', 'h-act', 'h-hint', 'h-toasts', 'h-fade']) $[id.slice(2)] = el.querySelector('#' + id);
  $.joy = el.querySelector('.joy'); $.knob = el.querySelector('.knob'); $.dot = el.querySelector('.dot');
  $.taskB = $.task.querySelector('.t b'); $.taskS = $.task.querySelector('.t span'); $.taskP = $.task.querySelector('.pict'); $.eye = $.task.querySelector('.task-eye');
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-h]'); if (!b) return;
    const k = b.dataset.h;
    if (k === 'eye') { settings.marker = !settings.marker; saveSettings(); drawTask(); }
    else cb[k]?.();
  });
  $.act.addEventListener('click', () => cb.act?.());
  el.classList.toggle('lefty', settings.lefty);
  onChange(what => { if (what === 'settings') el.classList.toggle('lefty', settings.lefty); draw(what); });
  E.hooks.near = drawAct; E.hooks.kbd = on => el.classList.toggle('kbd', on);
  E.hooks.frame = frame;
  draw('all');
}
export const showHud = on => { el.hidden = !on; };

let task = { text: '', sub: '' };
export function setTask(text, sub = '') { task = { text, sub }; drawTask(); }
function drawTask() {
  $.taskB.textContent = task.text; $.task.hidden = !task.text;
  $.eye.classList.toggle('off', !settings.marker); $.eye.firstElementChild.textContent = settings.marker ? IC.eye : IC.eyeOff;
}

function draw(what) {
  const s = G.s;
  if (what === 'all' || what === 'tick' || what === 'day') $.time.textContent = `Gün ${s.day} · ${fmtClock(s.min)}`;
  if (what === 'all' || what === 'scene') { const n = cb.placeName?.() || 'İstanbul · SAW', k = n.search(/(Avenue|Rue|Place|Quai|Boulevard|Pont|Cour|Passage|Champs)[ -]/); if (k < 0) $.city.textContent = n; else { const e = document.createElement('bdi'); e.lang = 'fr'; e.textContent = n.slice(k); $.city.replaceChildren(n.slice(0, k), e); } }      // capitals of a French street have no dotted İ
  if (what === 'all' || what === 'money') {
    $.money.textContent = eur(s.money);
    if (lastMoney !== null && lastMoney !== s.money) { $.money.classList.remove('bump'); void $.money.offsetWidth; $.money.classList.add('bump'); }
    lastMoney = s.money;
  }
  if (what === 'all' || what === 'tick' || what === 'needs') {
    for (const [k] of METERS) {
      const v = s.needs[k], m = el.querySelector('#m-' + k);
      m.querySelector('b').style.width = v.toFixed(0) + '%'; m.setAttribute('aria-valuenow', v.toFixed(0));
      m.classList.toggle('low', v < 25 && v >= 10); m.classList.toggle('crit', v < 10);
    }
  }
  if (what === 'all' || what === 'notif') $.dot.hidden = !s.notifs.some(n => !n.read);
  if (what === 'all') drawTask();
}

function drawAct(near) {
  if (!near) { $.act.hidden = true; return; }
  let label, icon, sub = '';
  if (near.kind === 'seat') { label = 'Otur'; icon = IC.chair; }
  else if (near.kind === 'stand') { label = 'Ayağa kalk'; icon = IC.walk; sub = 'Beklemek için telefona bak'; }
  else { label = near.label; icon = near.icon || IC.info; sub = near.sub || near.poi.n || ''; if (sub === label) sub = ''; }
  $.act.innerHTML = `<i class="ic">${icon}</i><span>${esc(label)}<kbd>E</kbd>${sub ? `<small>${esc(sub)}</small>` : ''}</span>`;
  $.act.hidden = false;
}

// per-frame: joystick knob and the task arrow
function frame() {
  const j = inputState.joy;
  if (j) {
    const r = el.getBoundingClientRect(), half = $.joy.offsetWidth / 2;
    $.joy.style.left = (j.x - r.left - half) + 'px'; $.joy.style.top = (j.y - r.top - half) + 'px'; $.joy.style.right = 'auto'; $.joy.style.bottom = 'auto';
    $.knob.style.transform = `translate(${j.kx * 34}px, ${j.ky * 34}px)`;
    $.joy.classList.toggle('run', E.player.running);
  } else if ($.joy.style.left) { $.joy.style.cssText = ''; $.knob.style.transform = ''; $.joy.classList.remove('run'); }
  const b = settings.marker ? targetBearing() : null;
  const sub = b ? (b.dist < 1.6 ? 'buradasın' : `${Math.round(b.dist)} m`) : task.sub;
  if (sub !== lastSub) { lastSub = sub; $.taskS.textContent = sub; }
  const rot = b ? `rotate(${b.angle.toFixed(2)}rad)` : '';
  if (rot !== lastRot) { lastRot = rot; $.taskP.style.transform = rot; }
}

export function toast(text, { icon = IC.info, kind = '', ms = 3600 } = {}) {
  const t = document.createElement('div'); t.className = 'toast ' + kind;
  t.innerHTML = `<i class="ic">${icon}</i><span>${esc(text)}</span>`;
  $.toasts.appendChild(t); while ($.toasts.children.length > 3) $.toasts.firstElementChild.remove();
  setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 450); }, ms);
}
export function hint(text) { $.hint.textContent = text || ''; $.hint.hidden = !text; }
/** Fade to black with a caption, run `mid`, fade back. Used for waiting and zone changes. */
export function fadeThrough(caption, mid, hold = 650) {
  return new Promise(res => {
    E.modal++; $.fade.textContent = caption || ''; $.fade.classList.add('on');
    setTimeout(async () => {
      try { await mid?.(); } catch (e) { console.error(e); }
      setTimeout(() => { $.fade.classList.remove('on'); E.modal = Math.max(0, E.modal - 1); res(); }, hold);
    }, 380);
  });
}
