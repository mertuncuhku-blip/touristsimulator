// Étoile'e özgü etkileşimler: alt geçit (Passage du Souvenir). js/main.js açılışta bağlar: bindEtoile(onPoi).
import { ETOILE } from '../data/etoile.js';
import { E, place, rescan } from '../game/engine.js';
import { fadeThrough, toast } from '../ui/hud.js';

/** Alt geçidin bir ucundan ötekine: kısa kararma, ardından oyuncu öteki merdivenin başında, merdivene sırtı dönük. */
export async function useUnderpass(poi) {
  const to = ETOILE.underpass.find(u => u.id === poi.data?.to); if (!to || E.world?.id !== 'par_etoile') return;
  const yaw = to.face ?? to.stair.rot + Math.PI;
  await fadeThrough('Passage du Souvenir', () => { place({ x: to.x, z: to.z, yaw }); rescan?.(); }, 420);
  toast?.(to.id.startsWith('isle') ? 'Zafer Takı’nın bulunduğu adadasın.' : `${to.n}. Meydanın dışındasın.`);
}

export function bindEtoile(onPoi) {
  onPoi('underpass', { label: p => p.data?.label || 'Alt geçide gir', icon: '\ue289', run: useUnderpass });
}
