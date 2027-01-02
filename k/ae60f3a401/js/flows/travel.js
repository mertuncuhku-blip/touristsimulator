// Journeys with a scene change behind them: tram, metro, train, the transfer from the airport, boarding and leaving the aircraft.
// The new scene is built first. Only when it stands are the fare booked, the clock moved and the new place written into the save. If it does not come
// (a lost connection, a missing file) the player is still where he was, with his money, and is asked whether to try again. If the page is closed on the way, the save is the one from before.
import { E, loadScene, rescan, storePos } from '../game/engine.js';
import { G, pay, save, changed, holdSaves } from '../game/state.js';
import { openSheet } from '../ui/sheets.js';
import { fadeThrough, toast } from '../ui/hud.js';
import { eur, esc } from '../core/util.js';
import { sfx } from '../core/audio.js';
import { IC } from '../ui/icons.js';

/** Why something did not load, in one plain sentence. The technical text belongs to the console. */
export const whyNot = () => (navigator.onLine === false ? 'İnternet bağlantısı yok.' : 'Bağlantı koptu ya da çok yavaş.');

/**
 * o.caption            text on the black screen;  o.hold: how long it stays (ms)
 * o.scene, o.spawn     the scene to build (left out, or the running one: the journey stays here)
 * o.n                  name of the destination, for the message
 * o.price, o.label     the fare, booked once, on arrival
 * o.before(), o.undo() what the scene's builder has to find in the state, and taking it back when the journey fails
 * o.arrive()           what follows once the player is there
 * Resolves to true on arrival, to false when the player gave up.
 */
export async function travel(o) {
  if (o.price && G.s.money + 1e-9 < o.price) { toast('Bütçen yetmiyor.', { kind: 'bad', icon: IC.warn }); return false; }
  let lost = null; storePos(); save(true); holdSaves(true);
  const built = async () => {
    try { o.before?.(); if (o.scene && o.scene !== E.sceneId) { E.customTarget = null; await loadScene(o.scene, o.spawn); } }
    catch (e) { console.warn('yolculuk: sahne gelmedi:', o.scene, e?.message || e); lost = e; o.undo?.(); return; }
    if (o.price) pay(o.price, o.label);
    await o.arrive?.(); rescan(); changed('all'); storePos();
  };
  await fadeThrough(o.caption, () => built().finally(() => { holdSaves(false); if (E.world) save(true); }), o.hold ?? 900);
  if (!lost) return true;
  if (!E.world) return false;                                   // nothing could be put up again: main.js shows its plate (E.hooks.gone)
  return (await notLoaded(o.n || 'Gideceğin yer', o.price ? `Ücret alınmadı: bütçen ${eur(G.s.money)}.` : '')) ? travel(o) : false;
}

/** "It did not load": resolves to true when the player wants to try again. */
export function notLoaded(name, extra = '') {
  sfx('bad');
  return new Promise(res => {
    let again = false;
    const sh = openSheet({ title: 'Yüklenemedi', sub: name, icon: IC.warn, onClose: () => res(again),
      html: `<div class="warn-box">${whyNot()} ${esc(name)} açılamadı; olduğun yerdesin.</div>${extra ? `<p>${esc(extra)}</p>` : ''}
        <div class="row-btns"><button class="btn" data-act="again">Tekrar dene</button><button class="btn ghost" data-act="close">Burada kal</button></div>` });
    sh.on('again', (d, b) => { b.disabled = true; again = true; sh.close(); });
  });
}
