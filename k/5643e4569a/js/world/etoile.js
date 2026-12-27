// Étoile bölgesine özel her şey: meydan ve ada döşemesi, babalar ve zincirler, anıtın yerleştirilmesi (js/world/etoile_arc.js),
// Meçhul Asker Anıtı, alt geçit, sokak eşyası, kafenin cephesi, gece ışığı. js/world/city.js bunu EXTRAS üzerinden çağırır:
//   default({ data, group, nav, U, style, quality }) -> { ready(ctx), heights(hs), update(dt, t, player, atmo), dispose() }
// Konumlar js/data/etoile.js içindedir. Harita ayrıntısı (babalar, zincirler, merdivenler) data/districts/par_etoile_extra.js:
// © OpenStreetMap contributors, Overture Maps Foundation (ODbL).
import * as THREE from '../three.js';
import { ETOILE, arcToWorld } from '../data/etoile.js';
import EXTRA from '../../data/districts/par_etoile_extra.js';
import { buildGround, blockPolygon } from './etoile_ground.js';
import { buildIsle, isleWells } from './etoile_isle.js';
import { buildStreet } from './etoile_street.js';
import { buildCafeFront } from './etoile_cafe.js';
import { eye, makeProbe, flatMaterial } from './etoile_lod.js';
export { blockPolygon };

/** Anıt modülü gelmeden önceki yer tutucu: düz gri ayaklar, tavan ve çatı katı. Gerçek anıt değildir; bilgi ekranında "yer tutucu" yazar. */
function standIn() {
  const g = new THREE.Group(), m = new THREE.MeshStandardMaterial({ color: 0xb9b4a8, roughness: 0.95 }), geos = [];
  const box = (x0, y0, z0, x1, y1, z1) => { const b = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), o = new THREE.Mesh(b, m); o.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); o.castShadow = o.receiveShadow = true; g.add(o); geos.push(b); };
  const { size: S, vault: V, piers } = ETOILE.arc;
  for (const [x0, z0, x1, z1] of piers) box(x0, 0, z0, x1, V.side.h, z1);
  for (const s of [-1, 1]) box(s < 0 ? -S.w / 2 : V.great.w / 2, V.side.h, -S.d / 2, s < 0 ? -V.great.w / 2 : S.w / 2, V.great.h, S.d / 2);
  box(-S.w / 2, V.great.h, -S.d / 2, S.w / 2, S.h, S.d / 2);
  return { obj: g, solids: piers.map(([x0, z0, x1, z1]) => [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]), slabs: [], pois: [], ready: Promise.resolve(), stand: true, update() {}, dispose() { for (const b of geos) b.dispose(); m.dispose(); } };
}

export default async function etoile({ data, group, nav, U, style, quality }) {
  const own = new THREE.Group(); own.name = 'etoile'; group.add(own);
  const probe = makeProbe(), flatMat = flatMaterial(U); own.add(probe);      // göz ölçeri ve uzak ikizlerin ortak malzemesi
  const ground = await buildGround({ G: EXTRA.ground, nav, U, quality, wells: isleWells() }); ground.own(data.roads); own.add(ground.group);
  const isle = buildIsle({ X: EXTRA, nav, U, quality, sets: ground.sets, flatMat }); own.add(isle.group);
  const street = buildStreet({ X: EXTRA, data, nav, U, quality, sets: ground.sets, ground, flatMat }); own.add(street.group);
  const cafe = buildCafeFront({ nav, U, quality, flatMat }); own.add(cafe.group);

  // ---- anıt: js/world/etoile_arc.js (anıt ekibi) kendi ekseninde kurar; burada yerine konur
  let arc;
  try { arc = await (await import('./etoile_arc.js')).default({ quality, U, style }); }
  catch (e) { console.warn('etoile: anıt modülü yok, yer tutucu kullanılıyor (' + (e?.message || e) + ')'); arc = standIn(); }
  const A = ETOILE.arc, put = (x, z) => { const p = arcToWorld(x, z); return [A.x + p.x, A.z + p.z]; };
  arc.obj.position.set(A.x, 0, A.z); arc.obj.rotation.y = A.rot; own.add(arc.obj); arc.obj.updateMatrixWorld(true);
  for (const poly of arc.solids) blockPolygon(nav, poly.map(([x, z]) => put(x, z)));
  for (const { poly, y } of arc.slabs || []) ground.raise(poly.map(([x, z]) => put(x, z)), y);

  const _pp = { x: 0, z: 0 };
  return {
    arc, ground, isle, street, cafe, ownRoad: ground.ownRoad, ownBuilding: street.ownBuilding,
    heights(hs) { ground.heights(hs); },
    ready({ pois, router, hs, props }) {
      street.link({ hs, props }); pois.push(...street.pois, ...cafe.pois); props.seats.push(...cafe.seats);
      for (const p of arc.pois || []) { const [x, z] = put(p.x, p.z); pois.push({ ...p, x, z }); }
      pois.push(...isle.pois);
      // metrodan çıkan oyuncu Zafer Takı'na bakar (js/flows/city.js data.yaw'ı okursa; bkz. docs/px/etoile.md)
      const st = pois.find(p => p.data?.key === ETOILE.metro.key); if (st) st.data.yaw = ETOILE.metro.rot;
      // adaya yalnız alt geçitten girilir: yol tarifi en yakın merdiven ağzına götürür
      const route = router.route, onIsle = (x, z) => Math.hypot(x, z) < ETOILE.island.kerb;
      router.route = (ax, az, bx, bz) => {
        const a = onIsle(ax, az); if (a === onIsle(bx, bz)) return route(ax, az, bx, bz);
        let best = null, bd = 1e9; for (const u of ETOILE.underpass) { if (u.id.startsWith('isle') !== a) continue; const o = ETOILE.underpass.find(q => q.id === u.to), d = Math.hypot(u.x - ax, u.z - az) + Math.hypot(o.x - bx, o.z - bz); if (d < bd) { bd = d; best = u; } }
        return route(ax, az, best.x, best.z);
      };
    },
    info: () => ({ arc: arc.stand ? 'yer tutucu' : 'model', zemin: ground.info, ada: isle.info(), sokak: street.info() }),
    update(dt, t, player, atmo) {
      if (player) { const dx = player.x - A.x, dz = player.z - A.z, c = Math.cos(A.rot), s = Math.sin(A.rot); _pp.x = dx * c - dz * s; _pp.z = dx * s + dz * c; }
      const S = ETOILE.cafe.stand; eye.all = !!player && Math.hypot(player.x - S.x, player.z - S.z) < 5;      // kafeye girerken sokağın bütünü çizilir (js/world/cafe_px_light.js, captureStreet)
      arc.update?.(dt, t, _pp, atmo?.night ?? 0); isle.update(dt, t, player, atmo?.night ?? 0); street.update(dt, t, player, atmo?.night ?? 0); cafe.update(dt, t, player, atmo?.night ?? 0);
    },
    dispose() { eye.all = false; arc.dispose?.(); arc.obj.parent?.remove(arc.obj); cafe.dispose(); street.dispose(); isle.dispose(); ground.dispose(); flatMat.dispose(); probe.userData.free(); group.remove(own); },
  };
}
