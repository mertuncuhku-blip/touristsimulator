// Étoile'deki kafenin içi: 9 × 7 m, 3,4 m tavan. Gerçek modeller (assets/models/cafe), pişmiş ışık, oda içi yansıma, camda sokak.
// Sözleşme: iç mekân (CLAUDE.md, "Teknik kurallar") ve docs/briefs/38-kafe.md.
//   const w = await buildCafePx({ quality, renderer, scene });     // E.scenes.cafe_px
//   w.card (işletme kartı), w.light (RoomLight), w.seats[i].table, w.tables, w.barista, w.guests, w.trayAt, w.staff
// Yerleşim js/data/cafe_px_plan.js içindedir (tools/assets/cafe/plan.py yazar): ışık haritası o yerleşime göre pişti, burada elle taşınmaz.
import * as THREE from '../three.js';
import { loadModel, spawn, despawn, retain, release } from '../gfx/assets.js';
import { preloadFood, unloadFood, makeFood, setFoodQuality } from '../gfx/food.js';
import { PLAN } from '../data/cafe_px_plan.js';
import { CAFE } from '../data/cafe_px.js';
import { RoomLight } from './cafe_px_light.js';
import { drawPrints, drawGlassText } from './cafe_px_print.js';
import { addPeople } from './cafe_px_people.js';
import { addProps } from './cafe_px_props.js';

const CELL = 0.125;
const at = (x, y, z, rot = 0, s = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot), new THREE.Vector3(s, s, s));

// ---------------------------------------------------------------- yürüme ağı
function buildNav() {
  const R = PLAN.room, ox = R.x0, oz = R.z0, w = Math.round((R.x1 - R.x0) / CELL), h = Math.round((0 - R.z0) / CELL), data = new Uint8Array(w * h), open = (x, z) => x > R.x0 + 0.02 && x < R.x1 - 0.02 && z > R.z0 + 0.02 && z < R.z1 - 0.06;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const x = ox + (i + 0.5) * CELL, z = oz + (j + 0.5) * CELL; let shut = !open(x, z);
    for (const [a, b, c, d] of PLAN.block) if (x > a && x < c && z > b && z < d) shut = true;
    for (const t of PLAN.tables) if (Math.hypot(x - t.x, z - t.z) < PLAN.tableR - 0.02) shut = true;
    for (const s of PLAN.seats) if (s.kind === 'c' && Math.hypot(x - s.x, z - s.z) < 0.20) shut = true;
    if (shut) data[j * w + i] = 5;
  }
  return { cell: CELL, ox, oz, w, h, data };
}

/** Aynı modelden çok kopya: malzeme başına tek çizim. */
function many(tpl, mats, places, light, name) {
  const g = new THREE.Group(); g.name = name; tpl.scene.updateMatrixWorld(true);
  tpl.scene.traverse(o => {
    if (!o.isMesh) return; const m = new THREE.InstancedMesh(o.geometry, mats(o.material), places.length), t = new THREE.Matrix4();
    places.forEach((p, i) => m.setMatrixAt(i, t.multiplyMatrices(p, o.matrixWorld))); m.instanceMatrix.needsUpdate = true; m.computeBoundingSphere(); m.castShadow = m.receiveShadow = false; m.matrixAutoUpdate = false; m.name = name + ':' + o.material.name; g.add(m);
  });
  return g;
}

const MIRROR_FS = /* glsl */`
uniform samplerCube tA, tB; uniform vec3 pA, pB, cBox0, cBox1; varying vec3 vW; varying vec3 vN;
void main() {
	vec3 d = reflect( normalize( vW - cameraPosition ), normalize( vN ) ), iv = 1.0 / ( abs( d ) + 1e-5 ) * sign( d + 1e-6 ), m = max( ( cBox0 - vW ) * iv, ( cBox1 - vW ) * iv ); vec3 h = vW + d * min( m.x, min( m.y, m.z ) );
	vec3 c = vW.x < -4.2 ? textureCube( tA, h - pA ).rgb : textureCube( tB, h - pB ).rgb;
	gl_FragColor = vec4( c * vec3( 0.80, 0.83, 0.80 ), 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;
const MIRROR_VS = 'varying vec3 vW; varying vec3 vN; void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; vN = mat3( modelMatrix ) * normal; gl_Position = projectionMatrix * viewMatrix * w; }';

/**
 * Kafeyi kurar. opts: quality ('low' | 'medium' | 'high'), renderer, scene (ortam haritası çekimi için), people (false: insansız), door/onExit: bölge geçişi.
 */
export async function buildCafePx({ quality = 'medium', renderer = null, scene = null, people = true } = {}) {
  const low = quality === 'low', group = new THREE.Group(); group.name = 'cafe_px'; setFoodQuality(quality);
  const light = new RoomLight({ renderer, quality, room: PLAN.room }), trash = [], retained = [];
  const take = async n => { const t = await loadModel(n); retain(n); retained.push(n); return t; };
  const [room, chair, table] = await Promise.all([take('cafe/salon'), take('cafe/sandalye'), take('cafe/masa'), light.load()]);

  // ---- malzemeler
  const prints = drawPrints(CAFE, PLAN.print, low ? 1024 : 1536), glassText = drawGlassText(CAFE); trash.push(prints, glassText);
  const mats = new Map(), std = o => { const m = new THREE.MeshStandardMaterial(o); trash.push(m); return m; };
  const tune = src => {
    let m = mats.get(src); if (m) return m; const n = src.name.replace(/_h$/, '');
    m = src.clone(); m.vertexColors = true; trash.push(m); mats.set(src, m); if (low) { m.normalMap = null; }
    if (n === 'Karo' || n === 'Karo_Bordur') { m.envMapIntensity = 0.85; if (m.normalScale) m.normalScale.setScalar(0.8); for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) if (m[k]) m[k].anisotropy = low ? 2 : 8; }
    if (n === 'Deri') m.roughness = Math.min(1, m.roughness * 1.05);
    return m;
  };
  const special = {
    Baski: () => std({ map: prints, vertexColors: false, roughness: 0.62, name: 'Baski' }),
    Opal: () => { const m = std({ color: 0xf6efe0, vertexColors: false, roughness: 0.22, emissive: 0xffd9a6, name: 'Opal' }); light.glow.push([m, 0.62, 2.1]); return m; },
    Isik_seridi: () => { const m = std({ color: 0xfff2dc, vertexColors: false, emissive: 0xffd7a0, name: 'Isik_seridi' }); light.glow.push([m, 1.6, 2.4]); return m; },
    Sise: () => { const m = std({ vertexColors: true, roughness: 0.08, metalness: 0, name: 'Sise' }); m.envMapIntensity = 1.5; m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n	totalEmissiveRadiance += diffuseColor.rgb * vColor.rgb * 1.1 * pow( 1.0 - abs( dot( normalize( vViewPosition ), normal ) ), 1.5 );'); }; return m; },
    Cam: () => {
      const m = std({ vertexColors: true, roughness: 0.04, transparent: true, depthWrite: false, side: THREE.DoubleSide, name: 'Cam' }); m.envMapIntensity = 1.25;
      m.onBeforeCompile = sh => { sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vAlfa;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAlfa = uv.x;'); sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAlfa;').replace('#include <opaque_fragment>', 'float cF = 0.04 + 0.96 * pow( 1.0 - abs( dot( normalize( vViewPosition ), normal ) ), 5.0 );\n	diffuseColor.a = clamp( vAlfa * 0.55 + cF + 0.55 * cafeLum( reflectedLight.indirectSpecular ), 0.0, 0.92 );\n	#include <opaque_fragment>'); }; return m;
    },
  };
  const model = spawn(room, { shadows: false }); model.name = 'salon'; let mirror = null;
  model.traverse(o => {
    if (!o.isMesh) return; const src = o.material, n = src.name, map = o.userData.isik === 'harita' || o.parent?.userData.isik === 'harita'; o.castShadow = o.receiveShadow = false;
    if (n === 'Ayna') { mirror = o; o.material = new THREE.ShaderMaterial({ uniforms: { tA: { value: null }, tB: { value: null }, pA: light.mirror.cProbe, pB: light.u.cProbe, cBox0: light.u.cBox0, cBox1: light.u.cBox1 }, vertexShader: MIRROR_VS, fragmentShader: MIRROR_FS }); trash.push(o.material); return; }
    const m = special[n] ? special[n]() : tune(src); light.patch(m, { map: map && !special[n] }); o.material = m; if (n === 'Cam') o.renderOrder = 6;
  });
  light.mirrorMesh = mirror; group.add(model);
  group.add(light.streetPane(glassText), await light.terrace());

  // ---- sandalyeler ve masalar
  const furn = src => { let m = mats.get(src); if (!m) { m = tune(src); light.patch(m); } return m; };
  group.add(many(chair, furn, PLAN.seats.filter(s => s.kind === 'c').map(s => at(s.x, 0, s.z, s.rot)), light, 'sandalye'));
  group.add(many(table, furn, PLAN.tables.map(t => at(t.x, 0, t.z, t.rot)), light, 'masa'));

  // ---- dünya nesnesi
  const seats = PLAN.seats.map(s => ({ id: 'px:' + s.id, x: s.x, z: s.z, y: 0.43, rot: s.rot, table: s.table, kind: s.kind, taken: s.guest || null }));
  const tables = Object.fromEntries(PLAN.tables.map(t => [t.id, { ...t, y: PLAN.tableH, r: PLAN.tableR }])), O = PLAN.order, X = PLAN.exit;
  const w = {
    id: 'cafe_px', kind: 'interior', name: CAFE.name, card: CAFE, group, nav: buildNav(), ceiling: PLAN.room.h, surface: 'tile', mood: 'warm', outdoorLight: false,
    pois: [{ id: 'px:cafe:order', t: 'cafe_order', n: CAFE.name, x: O.x, z: O.z, r: O.r, data: { card: CAFE } }, { id: 'px:cafe:exit', t: 'door_out', n: 'Sokağa çık', x: X.x, z: X.z, r: X.r }],
    spawns: { door: { ...PLAN.spawn }, counter: { x: O.x, z: O.z, rot: O.rot } }, npcSpots: [], seats: seats.filter(s => !s.taken), allSeats: seats, tables,
    staff: PLAN.staff, trayAt: PLAN.tray, plan: PLAN, light, dynamic: [], actors: [], guests: [], ready: null,
  };

  // ---- ortam haritası: ilk karede ve ışık belirgin değişince
  let shot = '', wait = 0; const sceneOf = () => { let o = group; while (o.parent) o = o.parent; return o.isScene ? o : scene; };
  w.relight = (atmo, hour) => {
    const changed = light.weigh(atmo, hour), sc = sceneOf(); if (!sc) return;
    if (light.env && sc.environment !== light.env.texture) sc.environment = light.env.texture;
    if (!changed && light.env) return; const key = [light.day, light.sunny, light.lamps].map(v => Math.round(v * 6)).join();
    if (key !== shot || !light.env) { shot = key; if (renderer) { light.capture(sc, w.dynamic.filter(o => o.visible)); if (mirror) { mirror.material.uniforms.tA.value = light.mirrorTex; mirror.material.uniforms.tB.value = light.cubes[0].rt.texture; } } }
  };
  w.update = (dt, t, playerPos, atmo) => {
    if ((wait -= dt) <= 0 || !light.env) { wait = 0.5; w.relight(atmo, w.testHour); }
    const sc = sceneOf(); if (sc) { if (light.env && sc.environment !== light.env.texture) sc.environment = light.env.texture; sc.environmentIntensity = 1; }
    for (const f of w.tick) f(dt, t, playerPos);
  };
  w.tick = [];
  w.dispose = () => {
    w.dead = true; for (const f of w.cleanup.splice(0)) { try { f(); } catch (e) { console.warn(e); } }
    group.traverse(o => { if (o.isInstancedMesh) o.dispose(); }); despawn(model); for (const n of retained) release(n); for (const t of trash) t.dispose?.(); light.dispose(); unloadFood();
  };
  w.cleanup = [];
  await addProps(w, { quality });
  if (people) await addPeople(w, { quality });
  return w;
}
