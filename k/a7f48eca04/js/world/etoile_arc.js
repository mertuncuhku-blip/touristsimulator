// Zafer Takı (Arc de Triomphe de l'Étoile): anıtın kendisi, kendi ekseninde. Yerine js/world/etoile.js koyar.
//
//   const arc = await buildArc({ quality, U, style });
//   arc.obj       THREE.Object3D: ayrıntı düzeyleri ve yontu grupları. Orijin tabanın ortasında, y yukarı; ana cepheler ±Z
//                 (+Z doğu cephesi, Champs-Élysées), uzun kenar X (+X kuzey ucu). Metre.
//   arc.solids    [[x, z], ...] dışbükey çokgenler (aynı eksen): dört ayağın kaideleri ve yontu ayaklıkları; içine girilmez
//   arc.slabs     [{ poly, y }] üstüne basılabilen alçak basamaklar (y: yükseklik, metre)
//   arc.pois      [{ id, t, n, x, z, r, data }] aynı eksende; metinler Türkçe
//   arc.ready     ilk ayrıntı düzeyi inince çözülür (hiçbiri inmezse hata)
//   arc.groupsReady   dört yontu grubunun yüklemesi bitince çözülür: { gelen: [ad], eksik: [ad] } (hata vermez)
//   arc.update(dt, t, playerPos, night)   playerPos {x, z} aynı eksende (kemer altında göz alışması); night 0..1: gece aydınlatması
//   arc.dispose()
//
// Modeller: assets/models/landmarks/arc-etoile*; üreten hat tools/assets/landmarks/ (arc_trims, arc_relief, arc_names, arc_build, arc_bake, arc_glb).
// Malzemeler: Tas (kesme taş), Oyma (silme ve bezeme), Kabartma (friz, panolar, köşelik figürleri), Yazit (kazınmış adlar).
// İkinci UV takımındaki harita (occlusionTexture): R ortam gölgelenmesi, G yıpranma, B gece projektörlerinin ışığı.
// Yontu grupları (heykel ekibi): assets/models/landmarks/arc-groups/<id> ve hafif ikizi <id>.lo; gelmeyen grubun ayaklığı boş kalır.
import * as THREE from '../three.js';
import { withLOD } from '../gfx/assets.js';

export const ARC = { w: 44.82, d: 22.21, h: 49.54, great: { w: 14.62, h: 29.19 }, side: { w: 8.44, h: 18.68 }, pedestal: { x: 15.70, y: 6.22, z: 11.105 } };

const LEVELS = {
  high: [['landmarks/arc-etoile', 0], ['landmarks/arc-etoile.lod1', 150], ['landmarks/arc-etoile.lod2', 420]],
  medium: [['landmarks/arc-etoile', 0], ['landmarks/arc-etoile.lod1', 110], ['landmarks/arc-etoile.lod2', 320]],
  low: [['landmarks/arc-etoile.lod1', 0], ['landmarks/arc-etoile.lod2', 160]],
};
const GROUP_NEAR = { high: 60, medium: 42, low: 0 };                 // bundan uzakta hafif ikiz (düşük kalitede hep hafif ikiz)
// Doku kenarı sınırı (piksel; [renk, normal]). Yayında bütün düzeyler aynı dokuyu paylaşır, bir kez küçültmek yeter.
const TEX_MAX = { high: [2048, 2048], medium: [1024, 2048], low: [1024, 1024] };

// Yerdeki iz (arc_build.py, arc_plan.json): ayak başına basamaklı kaide ve yontu ayaklığı. Biri verilir, ötekiler x ve z'de aynalanır.
const PIER = [[[6.16, 3.07], [23.56, 3.07], [23.56, 12.255], [6.16, 12.255]], [[11.80, 11.105], [19.60, 11.105], [19.60, 13.95], [11.80, 13.95]]];
const mirrored = (poly, sx, sz) => { const p = poly.map(([x, z]) => [x * sx, z * sz]); return sx * sz < 0 ? p.reverse() : p; };

const { x: PX, y: PY, z: PZ } = ARC.pedestal;
const GROUPS = [{ id: 'depart', x: PX, s: 1 }, { id: 'triomphe', x: -PX, s: 1 }, { id: 'resistance', x: -PX, s: -1 }, { id: 'paix', x: PX, s: -1 }];

const SIGHTS = [
  { id: 'arc', n: 'Zafer Takı (Arc de Triomphe)', x: 0, z: 16.5, r: 4,
    d: "Napolyon'un 1806'da yaptırmaya başladığı anıt 1836'da tamamlandı. Mimarı Jean-François Chalgrin. 49,54 metre yüksek, 44,82 metre uzun, 22,21 metre derin; büyük kemerin tepesi 29,19 metrede. Altında Meçhul Asker'in mezarı var (1921)." },
  { id: 'depart', n: 'Le Départ de 1792 (La Marseillaise)', x: PX, z: 16.4, r: 3,
    d: "François Rude'ün yontu grubu: kanatlı bir figür, 1792 gönüllülerini savaşa çağırıyor. Doğu cephesinde, Champs-Élysées'den bakınca sağdaki ayakta." },
  { id: 'triomphe', n: 'Le Triomphe de 1810', x: -PX, z: 16.4, r: 3,
    d: "Jean-Pierre Cortot'nun yontu grubu: Zafer, Napolyon'a taç giydiriyor. Doğu cephesinde, soldaki ayakta." },
  { id: 'resistance', n: 'La Résistance de 1814', x: -PX, z: -16.4, r: 3,
    d: "Antoine Étex'in yontu grubu: 1814 işgaline karşı direniş. Batı cephesinde, Grande-Armée caddesinden bakınca sağdaki ayakta." },
  { id: 'paix', n: 'La Paix de 1815', x: PX, z: -16.4, r: 3,
    d: "Antoine Étex'in yontu grubu: 1815 barışı. Batı cephesinde, soldaki ayakta." },
  { id: 'austerlitz', n: 'Austerlitz Savaşı kabartması', x: 27.5, z: 0, r: 3,
    d: "Kuzey ucunda, yan kemerin üstündeki uzun levha: 2 Aralık 1805'teki Austerlitz Savaşı. Yontucusu Théodore Gechter." },
  { id: 'jemmapes', n: 'Jemmapes Savaşı kabartması', x: -27.5, z: 0, r: 3,
    d: "Güney ucunda, yan kemerin üstündeki uzun levha: 6 Kasım 1792'deki Jemmapes Savaşı. Yontucusu Carlo Marochetti." },
  { id: 'adlar', n: 'Duvarlardaki adlar', x: 0, z: -9.6, r: 3,
    d: "Ayakların iç yüzlerine Devrim ve İmparatorluk ordularının yüzlerce komutanının ve savaşının adı kazınmış; savaş alanında ölenlerin adlarının altı çizili. Çatı katındaki kalkanlarda da büyük savaşların adları yazar. Oyunda adların bir bölümü yer alır." },
];

// ---------------------------------------------------------------- gölgelendirici
const N = { value: 0 }, EYE = { value: 0 };              // gece; göz alışması (0 dışarıda, 1 kemerlerin altında). Bütün anıt malzemeleri aynı değeri görür
const OUT = { value: new THREE.Color(1.0, 0.79, 0.53) }, IN = { value: new THREE.Color(1.0, 0.68, 0.37) };      // cephe projektörleri; kemer altının daha sıcak ışığı
const AOK = { tas: 1, yazi: 1, oyma: 0.80, kabartma: 0.58, grup: 0.80 };      // haritanın çözemediği ince oyukların payı: kapalı havada bezeme duvardan koyu görünür (oranlar CC0 fotoğraftan ölçüldü)
const NOISE = `
float aH( vec3 p ) { p = fract( p * 0.3183099 + vec3( 0.71, 0.113, 0.419 ) ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float aN( vec3 x ) { vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( aH( i ), aH( i + vec3( 1, 0, 0 ) ), f.x ), mix( aH( i + vec3( 0, 1, 0 ) ), aH( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
    mix( mix( aH( i + vec3( 0, 0, 1 ) ), aH( i + vec3( 1, 0, 1 ) ), f.x ), mix( aH( i + vec3( 0, 1, 1 ) ), aH( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z ); }`;

/** Yıpranma, taş taş ton, kazınmış yazı ve gece ışığı: modelin malzemelerine bir kez eklenir (kopyalar malzemeyi paylaşır). */
function patch(m) {
  if (m.userData.arc || !m.aoMap) return; m.userData.arc = true;
  const kind = m.name === 'Tas' ? 'tas' : m.name === 'Yazit' ? 'yazi' : m.name === 'TasYontu' ? 'grup' : m.name === 'Kabartma' ? 'kabartma' : 'oyma';
  if (kind !== 'yazi') m.shadowSide = THREE.DoubleSide;                                        // yalnız arka yüz çizilirse tonozun kendi sırtı gölge sayılır ve kaset basamaklarına güneş sızar
  m.metalnessMap = null;                                                                       // taş: aynı dokuyu ikinci kez okumasın
  if (kind === 'yazi') { m.transparent = true; m.depthWrite = false; m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -4; }
  m.onBeforeCompile = sh => {
    sh.uniforms.uArcNight = N; sh.uniforms.uArcEye = EYE; sh.uniforms.uFloodOut = OUT; sh.uniforms.uFloodIn = IN;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vArc; varying vec3 vArcN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvArc = ( modelMatrix * vec4( position, 1.0 ) ).xyz; vArcN = normalize( mat3( modelMatrix ) * objectNormal );');      // dünya konumu: köşe verisi nicemlenmiş olabilir
    let f = sh.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uArcNight, uArcEye; uniform vec3 uFloodOut, uFloodIn; varying vec3 vArc, vArcN;' + NOISE);
    const flood = 'vec3 arcF = mix( uFloodOut, uFloodIn, smoothstep( 0.1, 0.6, - normalize( vArcN ).y ) );\ntotalEmissiveRadiance += diffuseColor.rgb * arcF * ( arcLit * uArcNight * 1.05 );';
    if (kind === 'grup') f = f.replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vec3( 0.815, 0.755, 0.66 );')          // duvarla aynı ton
                                                                      // yontu grubu: kendi haritasında R gölgelenme, G pürüz; gece ışığı aşağıdan gelir
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
vec3 arcWN = inverseTransformDirection( normal, viewMatrix ); float arcLit = pow( texture2D( aoMap, vAoMapUv ).r, 0.8 ) * ( 0.62 - 0.38 * arcWN.y );
${flood}`);
    else f = f
      .replace('#include <map_fragment>', (kind === 'yazi' ? `
vec2 arcT = fwidth( vMapUv ) * vec2( 2048.0, 1024.0 );
float arcS = texture2D( map, vMapUv ).a, arcW = clamp( max( arcT.x, arcT.y ) * 0.075, 0.03, 0.5 ), arcA = smoothstep( 0.5 - arcW, 0.5 + arcW, arcS );       // alfa: harf kenarına uzaklık (0,5 kenar; doku pikseli başına 0,1); uzakta kenar yumuşar, yazı dokuya karışır
if ( arcA < 0.02 ) discard;
diffuseColor = vec4( vec3( 0.150, 0.125, 0.092 ), arcA * 0.66 );` : '#include <map_fragment>') + `
vec3 arcBake = texture2D( aoMap, vAoMapUv ).rgb;
float arcVar = aN( vArc * vec3( 0.23, 0.17, 0.23 ) );
diffuseColor.rgb *= ( 0.91 + 0.18 * arcVar ) * vec3( 1.02, 1.0, 0.955 );                                                    // taş ocağı ve onarım farkları: döşeme yinelenmesi görünmesin
diffuseColor.b *= 1.0 - 0.12 * smoothstep( 0.04, 0.32, arcBake.g );                          // kir önce taşı sarartır
diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.50, 0.40, 0.285 ), arcBake.g * ( 0.60 + 0.40 * arcVar ) );   // is ve yağmur izi`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>' + (kind === 'tas' ? `
{ float px = length( fwidth( vMapUv ) ) * 4.0, k = 1.0 - smoothstep( 0.10, 0.26, px );                                    // her taş kendi tonunda; taş üç dört pikselin altına inince söner
  vec2 tile = floor( vMapUv ); tile.x -= step( 0.5, texelRoughness.b );                       // karo sınırını aşan taş tek ton kalsın
  float h = fract( sin( dot( tile, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ), a = abs( 2.0 * fract( texelRoughness.r + h ) - 1.0 ), b = abs( 2.0 * fract( texelRoughness.r * 3.0 + h * 5.0 ) - 1.0 );
  diffuseColor.rgb *= 1.0 + k * ( ( a - 0.5 ) * 0.10 + ( b - 0.5 ) * vec3( 0.022, 0.0, -0.034 ) ); }` : ''))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>' + (kind === 'yazi' ? `
{ vec3 p = - vViewPosition, sx = dFdx( p ), sy = dFdy( p ), r1 = cross( sy, normal ), r2 = cross( normal, sx ); float det = dot( sx, r1 );      // oyuk: harfin iki yanağı ışığı ayrı alır
  vec2 d = vec2( dFdx( arcS ), dFdy( arcS ) ) * - 0.030; normal = normalize( abs( det ) * normal - sign( det ) * ( d.x * r1 + d.y * r2 ) ); }` : ''))
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\nfloat arcLit = 1.12 * pow( arcBake.b, 1.35 );\n${flood}`);
    f = f.replace('#include <aomap_fragment>', `float ambientOcclusion = texture2D( aoMap, vAoMapUv ).r;
#if NUM_DIR_LIGHT_SHADOWS == 0
  { float k = smoothstep( 0.08, 0.50, ambientOcclusion ); reflectedLight.directDiffuse *= k; reflectedLight.directSpecular *= k; }      // gölge kapalıyken (düşük kalite) güneş kemerin altına girmesin
#endif
${kind === 'grup' ? '' : 'ambientOcclusion = mix( ambientOcclusion, pow( ambientOcclusion, 0.42 ), uArcEye );      // güneşten kemerin altına girince göz karanlığa alışır, kasetler seçilir\n'}ambientOcclusion *= ${AOK[kind].toFixed(2)};
reflectedLight.indirectDiffuse *= ambientOcclusion * mix( vec3( 1.05, 0.88, 0.69 ), vec3( 1.0 ), smoothstep( 0.0, 0.75, ambientOcclusion ) );      // kuytuda kalan ışık göğün değil, sıcak taşın yansısı
#if defined( USE_ENVMAP ) && defined( STANDARD )
  reflectedLight.indirectSpecular *= computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), ambientOcclusion, material.roughness );
#endif`);
    sh.fragmentShader = f;
  };
  m.customProgramCacheKey = () => 'arc-' + kind;
}

// ---------------------------------------------------------------- doku belleği
const fitted = new WeakSet();
/** Dokuyu kalite düzeyinin sınırına küçültür (ekran kartına yüklenmeden önce). Aynı kaynağı paylaşan dokularda bir kez çalışır. */
function fit(tex, max) {
  const s = tex?.source, im = s?.data; if (!im?.width || fitted.has(s)) return; fitted.add(s);
  const k = Math.max(im.width, im.height) / max; if (k <= 1 || typeof document === 'undefined') return;
  const c = document.createElement('canvas'); c.width = Math.round(im.width / k); c.height = Math.round(im.height / k); const x = c.getContext('2d'); if (!x) return;
  x.imageSmoothingQuality = 'high'; x.drawImage(im, 0, 0, c.width, c.height); s.data = c; s.needsUpdate = true; tex.needsUpdate = true; im.close?.();
}

/**
 * Orta kalitede gölgeyi ikinci düzey düşürür: gölge haritasının gözü 14 cm, ilk düzeyin ince silmeleri zaten çözülmez;
 * kare başına yaklaşık 110 bin üçgen eksilir. Ana geçişte bu kopyanın çizim aralığı sıfırlanır (yalnız gölge geçişinde çizilir).
 */
async function coarseShadow(lod) {
  const src = await lod.userData.loadLevel(1); if (!src || !lod.parent) return;
  const mat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide }), c = src.clone(true); c.name = 'ArcGolge'; let count = Infinity;
  c.traverse(o => {
    if (!o.isMesh) return; o.visible = o.material.name !== 'Yazit'; o.material = mat; o.castShadow = true; o.receiveShadow = false;
    o.onBeforeRender = (r, s, cam, g) => { count = g.drawRange.count; g.drawRange.count = 0; }; o.onAfterRender = (r, s, cam, g) => { g.drawRange.count = count; };
  });
  lod.userData.levels.forEach(s => { const mute = o => o.traverse(m => { if (m.isMesh) m.castShadow = false; }), add = s.holder.add; mute(s.holder); s.holder.add = function (...a) { const r = add.apply(this, a); mute(this); return r; }; });
  lod.parent.add(c);
  const free = lod.userData.dispose; lod.userData.dispose = () => { c.removeFromParent(); mat.dispose(); free(); };
}

/** Yayındaki model dizini: gelmemiş grup için boşuna istek atılmasın. Dizin yoksa ya da hiçbir grubu tanımıyorsa null (denenir). */
async function knownGroups() {
  try { const r = await fetch(new URL('../../../../assets/models/index.json', import.meta.url)); if (!r.ok) return null; const k = Object.keys((await r.json()).models || {}).filter(n => n.startsWith('landmarks/arc-groups/')); return k.length ? new Set(k) : null; } catch { return null; }
}

export default async function buildArc({ quality = 'medium', base } = {}) {
  const obj = new THREE.Group(); obj.name = 'ArcEtoile'; const Q = LEVELS[quality] ? quality : 'medium', [mc, mn] = TEX_MAX[Q], lods = [];
  const seen = new Set();
  const dress = root => root.traverse(o => {
    if (!o.isMesh) return; const m = o.material; if (m.name === 'Yazit') o.castShadow = false;
    if (seen.has(m)) return; seen.add(m); patch(m); fit(m.map, mc); fit(m.normalMap, m.name === 'Tas' ? mc : mn); fit(m.roughnessMap, mc); fit(m.aoMap, 2048);
  });
  /** Malzemeler ilk çizimden önce işlenmeli: kopya yuvasına eklenir eklenmez. */
  const make = (levels, opts) => {
    const lod = withLOD(levels, { hysteresis: 0.06, ...opts }); lods.push(lod);
    for (const s of lod.userData.levels) { const add = s.holder.add; s.holder.add = function (...a) { const r = add.apply(this, a); dress(this); return r; }; }
    return lod;
  };
  const lod = make(LEVELS[Q].map(([name, distance]) => ({ name: base ? name.replace('landmarks/arc-etoile', base) : name, distance })), { onError: e => console.warn('Zafer Takı düzeyi yüklenemedi:', e.message) });      // base: yalnız deneme sayfası
  obj.add(lod);
  if (Q === 'medium') coarseShadow(lod).catch(e => console.warn('Zafer Takı: hafif gölge kurulamadı, gölgeyi görünen düzey düşürür:', e.message));

  let dead = false;
  const groups = {}, groupsReady = (async () => {
    const known = await knownGroups(), gelen = [], eksik = [];
    await Promise.all(GROUPS.map(async g => {
      const name = 'landmarks/arc-groups/' + g.id, near = GROUP_NEAR[Q], has = n => !known || known.has(n);
      if (dead || !(has(name) || has(name + '.lo'))) { eksik.push(g.id); return; }
      const levels = [near && has(name) && { name, distance: 0 }, has(name + '.lo') && { name: name + '.lo', distance: near }].filter(Boolean); if (!levels.length) levels.push({ name, distance: 0 });
      const l = make(levels, { onError: (e, i) => { if (i > 0) l.userData.loadLevel(i - 1); } });      // hafif ikiz yoksa aslı denenir; ikisi de yoksa ready hata verir
      l.position.set(g.x, PY, g.s * PZ); l.rotation.y = g.s > 0 ? 0 : Math.PI; obj.add(l); l.updateMatrixWorld(true);
      try { await l.userData.ready; groups[g.id] = l; gelen.push(g.id); } catch { eksik.push(g.id); l.userData.dispose(); lods.splice(lods.indexOf(l), 1); }
    }));
    if (eksik.length) console.info('Zafer Takı: henüz gelmeyen yontu grupları:', eksik.join(', '));
    return { gelen, eksik };
  })();

  const pois = SIGHTS.map(s => ({ id: 'arc:' + s.id, t: 'landmark', n: s.n, x: s.x, z: s.z, r: s.r, data: { lm: 'par:arc-' + s.id, d: s.d, kind: 'm', o: 'Arc de Triomphe' } }));
  const solids = [[1, 1], [-1, 1], [-1, -1], [1, -1]].flatMap(([sx, sz]) => PIER.map(p => mirrored(p, sx, sz)));

  return {
    obj, solids, slabs: [], pois, lod, groups, groupsReady, ready: lod.userData.ready, loadLevel: lod.userData.loadLevel,
    update(dt, t, playerPos, night = 0) {
      N.value = night; if (!playerPos) return;
      const d = Math.hypot(Math.max(0, Math.abs(playerPos.x) - 13), Math.max(0, Math.abs(playerPos.z) - 6)), k = Math.min(1, Math.max(0, (17 - d) / 14));      // geçitlerin içinde 1, 17 m dışarıda 0
      EYE.value += (k * k * (3 - 2 * k) - EYE.value) * Math.min(1, dt * 1.5);
    },
    dispose() { if (dead) return; dead = true; for (const l of lods) l.userData.dispose(); obj.parent?.remove(obj); },
  };
}
