// İnsan malzemeleri: ten (yumuşak, sıcak gölge sınırı; plastik parlaklık yok), saç (kesim kenarı), köşe başına ortam gölgelenmesi.
// Ayar şablon başına bir kez yapılır; kopyalar malzemeleri paylaşır.
import * as THREE from '../../three.js';

const done = new WeakSet();
const SPHERE = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.35);     // kollar açık, otururken ve eğilirken de içinde kalır

// Işık tene girip biraz ötesinden kırmızılaşarak çıkar. Tek geçişte yaklaşık karşılığı: kırmızı kanal daha yumuşak bir normalle
// ve gölge sınırının biraz ötesine taşarak aydınlanır, mavi kanal ayrıntıyı ve keskinliği korur.
const SKIN_PARS = /* glsl */`
vec3 gGeoN;
vec3 skinNL( const in vec3 n, const in vec3 l ) {
	float d = dot( n, l ), g = dot( gGeoN, l );
	vec3 x = vec3( mix( d, g, 0.75 ), mix( d, g, 0.42 ), mix( d, g, 0.18 ) );
	const vec3 w = vec3( 0.20, 0.075, 0.035 );
	return saturate( ( x + w ) / ( 1.0 + w ) );
}
`;

function patch(m, o) {
  const { skin = false, ao = false, spec = 1, aoGain = 1, hair = false, cloth = null } = o; m.userData.insan = o;
  if (!skin && !ao && !hair && spec === 1 && !cloth) return;
  m.onBeforeCompile = sh => {
    // giysi rengi: _ao.y bölgeyi söyler (0 giysi değil, 0,5 üst, 1 alt; tools/assets/people/cloth.py), çarpan malzeme başınadır
    if (cloth) {
      sh.uniforms.uTop = { value: new THREE.Vector3().fromArray(cloth.top) }; sh.uniforms.uBot = { value: new THREE.Vector3().fromArray(cloth.bottom) };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vCl;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvCl = _ao.y;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vCl; uniform vec3 uTop, uBot;').replace('#include <map_fragment>', '#include <map_fragment>\n	diffuseColor.rgb = min( diffuseColor.rgb * ( vCl > 0.75 ? uBot : vCl > 0.25 ? uTop : vec3( 1.0 ) ), vec3( 0.92 ) );');
    }
    if (ao) {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec2 _ao; varying float vAo;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAo = _ao.x;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vAo;')
        .replace('#include <aomap_fragment>', `#include <aomap_fragment>
	{
		float a = saturate( pow( vAo, ${aoGain.toFixed(2)} ) );
		// çok sekmeli yaklaşım: açık renkli ten çukurda daha az, koyu kumaş daha çok kararır
		vec3 alb = material.diffuseColor;
		vec3 ka = max( vec3( a ), ( ( a * ( 2.0404 * alb - 0.3324 ) - ( 4.7951 * alb - 0.6417 ) ) * a + ( 2.7552 * alb + 0.6903 ) ) * a );
		reflectedLight.indirectDiffuse *= ka;
		reflectedLight.indirectSpecular *= saturate( pow( a, 1.6 ) );
		reflectedLight.directSpecular *= saturate( 0.35 + a );
	}`);
    }
    if (skin) {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <lights_physical_pars_fragment>', SKIN_PARS + THREE.ShaderChunk.lights_physical_pars_fragment.replace(
          'reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );',
          'reflectedLight.directDiffuse += skinNL( geometryNormal, directLight.direction ) * directLight.color * BRDF_Lambert( material.diffuseColor );'))
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n	gGeoN = nonPerturbedNormal;');
    }
    // saç düzlemlerinin iki yüzü de aynı (dışa bakan) normalle aydınlanır
    if (hair) sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', THREE.ShaderChunk.normal_fragment_begin.replace('gl_FrontFacing ? 1.0 : - 1.0', '1.0'));
    if (spec !== 1) sh.fragmentShader = sh.fragmentShader.replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>\n	material.specularColor *= ${spec.toFixed(2)};`);
  };
  m.customProgramCacheKey = () => `insan:${skin ? 1 : 0}${ao ? 1 : 0}${hair ? 1 : 0}${cloth ? 1 : 0}${spec}${aoGain}`;
}

// ---------------------------------------------------------------- başka renk giysi: aynı dokular, ayrı malzeme (rengi çarpan verir)
const dressed = new Map(), _c = new THREE.Color(), PLAIN = { top: [1, 1, 1], bottom: [1, 1, 1] };
/** avg: bölgelerin dokudaki ortalama rengi (dosyanın extras.human.cloth alanı), look: istenen renkler { top, bottom } ('#rrggbb'). Uygun değilse malzeme olduğu gibi döner. */
export function dress(m, avg, look) {
  if (!m.userData.insan?.cloth || !avg || !look) return m;
  const key = `${m.uuid}|${look.top || ''}|${look.bottom || ''}`; let e = dressed.get(key);
  if (!e) {
    const k = {}; for (const n of ['top', 'bottom']) k[n] = look[n] && avg[n] ? _c.set(look[n]).toArray().map((v, i) => Math.min(3.5, v / Math.max(0.004, avg[n][i]))) : [1, 1, 1];
    const c = m.clone(); patch(c, { ...m.userData.insan, cloth: k }); c.userData.dress = key; e = { m: c, n: 0 }; dressed.set(key, e);
  }
  e.n++; return e.m;
}
export function undress(m) { const k = m.userData.dress, e = k && dressed.get(k); if (e && --e.n <= 0) { dressed.delete(k); e.m.dispose(); } }

export function tuneMaterials(tpl) {
  if (done.has(tpl)) return; done.add(tpl);
  tpl.scene.traverse(o => {
    if (!o.isMesh) return;
    if (o.isSkinnedMesh) { o.boundingSphere = SPHERE.clone(); o.userData.wideBounds = true; }
    const m = o.material, ao = !!o.geometry.attributes._ao, name = m.name, cloth = o.geometry.attributes._ao?.itemSize > 1 && tpl.scene.userData.human?.cloth ? PLAIN : null;
    if (name === 'head') { patch(m, { skin: true, ao, spec: 0.62 }); if (m.normalScale) m.normalScale.setScalar(0.9); }
    else if (name === 'body') patch(m, { ao, spec: 0.8, cloth });
    else if (name === 'hair') {
      patch(m, { ao, spec: 0.3, hair: true }); m.color.setScalar(0.9);
      m.alphaTest = 0.4; m.alphaToCoverage = true; m.side = THREE.DoubleSide; o.userData.noShadow = true;      // saçın kendi üstüne düşen sert gölgesi olmasın; gölgeyi baş verir
    } else if (name === 'far') { patch(m, { ao, spec: 0.7, cloth }); if (m.alphaTest) { m.alphaToCoverage = true; } }
    m.needsUpdate = true;
  });
}
