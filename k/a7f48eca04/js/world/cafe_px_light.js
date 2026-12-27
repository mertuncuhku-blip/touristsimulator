// Kafenin ışığı. Tek tek gerçek zamanlı lamba yoktur: gökyüzü, ikindi güneşi ve lambalar ayrı ayrı pişirildi
// (tools/assets/cafe/build_room.py); burada saate ve havaya göre toplanır.
//   - Duran yüzeyler ışık haritasından (uv1), hareketli ve küçük her şey aynı ışığın üç boyutlu hacminden aydınlanır.
//   - Yansımalar odanın kendi içinden bir kez çekilen ortam haritasındandır ve odanın kutusuna göre düzeltilir (paralaks).
//   - Vitrin camında sokağın resmi vardır: kapıdan girerken dışarıdaki sahneden derinliğiyle çekilir, bakış yerine göre kayar. Camın hemen dışındaki
//     teras masaları ve sandalyeleri gerçek geometridir; renklerini aynı yerden çekilen ikinci resimden alırlar.
import * as THREE from '../three.js';
import { loadModel, retain, release } from '../gfx/assets.js';
import { ISIK } from '../data/cafe_px_isik.js';
import { ETOILE } from '../data/etoile.js';

const TEX = new URL('../../../../assets/textures/cafe/', import.meta.url);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v)), smooth = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const KINDS = ['gok', 'gunes', 'lamba'];

function decodeSet(s) {
  const bin = atob(s.d), n = bin.length / 2, out = new Float32Array(n);
  for (let i = 0; i < n; i++) { let v = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8); if (v > 32767) v -= 65536; v /= 32767; out[i] = Math.sign(v) * v * v * s.s; }
  return out;                                              // örnek × (x, y, z, ortalama) × RGB
}
const loadTex = name => new Promise((ok, no) => new THREE.TextureLoader().load(new URL(name + '.webp', TEX).href, ok, undefined, () => no(new Error('doku yok: ' + name))));

// ---------------------------------------------------------------- gölgelendirici parçaları
const PARS = /* glsl */`
uniform highp sampler3D cVR, cVG, cVB;
uniform vec3 cVa, cVs, cVn, cBox0, cBox1, cProbe;
uniform float cEnvL;
vec3 cafeWP() { return ( vec4( - vViewPosition, 0.0 ) * viewMatrix ).xyz + cameraPosition; }
vec3 cafeVol( vec3 p, vec3 n ) {
	vec3 t = ( clamp( ( p + n * 0.10 - cVa ) * cVs, 0.0, 1.0 ) * ( cVn - 1.0 ) + 0.5 ) / cVn;
	vec4 r = texture( cVR, t ), g = texture( cVG, t ), b = texture( cVB, t );
	// örnek (yön, ortalama): ışığa dönük yarı doğrusal, arka yarı yumuşak söner (doğrusal açılım orada gerçekten karanlık olur, yüzde sakal gibi durur)
	vec3 w = max( vec3( r.w, g.w, b.w ), vec3( 1e-6 ) ), x = vec3( dot( r.xyz, n ), dot( g.xyz, n ), dot( b.xyz, n ) ) / w;
	return w * mix( 1.0 / ( 1.0 - min( x, 0.0 ) ), 1.0 + x, step( 0.0, x ) );
}
vec3 cafeBox( vec3 d ) {                                   // yansıma ışını odanın duvarına kadar izlenir
	vec3 p = cafeWP(), iv = 1.0 / ( abs( d ) + 1e-5 ) * sign( d + 1e-6 ), a = ( cBox0 - p ) * iv, b = ( cBox1 - p ) * iv, m = max( a, b );
	return p + d * max( 0.05, min( m.x, min( m.y, m.z ) ) ) - cProbe;
}
float cafeLum( vec3 c ) { return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ); }
#ifdef USE_LIGHTMAP
	uniform sampler2D cL1, cL2; uniform vec3 cW0, cW1, cW2; uniform vec2 cLog;
	vec3 cafeMap( vec2 uv ) {
		vec3 e = exp2( texture2D( lightMap, uv ).rgb * cLog.y + cLog.x ) * cW0;
		e += exp2( texture2D( cL1, uv ).rgb * cLog.y + cLog.x ) * cW1;
		return e + exp2( texture2D( cL2, uv ).rgb * cLog.y + cLog.x ) * cW2;
	}
#endif
`;
const MAPS = /* glsl */`
#if defined( RE_IndirectDiffuse )
	vec3 cWN = inverseTransformDirection( geometryNormal, viewMatrix );
	#ifdef USE_LIGHTMAP
		vec3 cE = cafeMap( vLightMapUv );
		#ifdef USE_NORMALMAP
		{	// ışık haritası düz yüzeyindir: kabartmanın yönü ışık hacminden eklenir
			vec3 gp = cafeWP(), gn = inverseTransformDirection( nonPerturbedNormal, viewMatrix );
			vec3 a = cafeVol( gp, cWN ), b = cafeVol( gp, gn ); cE *= clamp( ( a + 0.02 ) / ( b + 0.02 ), vec3( 0.55 ), vec3( 1.6 ) );
		}
		#endif
	#else
		vec3 cE = cafeVol( cafeWP(), cWN );
	#endif
	irradiance += cE;
#endif
#if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
	float cK = clamp( cafeLum( cE ) / cEnvL, 0.12, 1.5 );
	radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * mix( 1.0, cK, 0.35 + 0.65 * material.roughness );
	#ifdef USE_CLEARCOAT
		clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness );
	#endif
#endif
`;
const ENV = THREE.ShaderChunk.envmap_physical_pars_fragment.replace(/envMapRotation \* reflectVec/g, 'cafeBox( reflectVec )');

const STREET_VS = 'varying vec3 vW; void main() { vec4 w = modelMatrix * vec4( position, 1.0 ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
const STREET_FS = /* glsl */`
uniform mat4 projectionMatrix; uniform sampler2D tL, tR, tLd, tRd, tText; uniform mat4 mL, mR; uniform vec2 uInv; uniform samplerCube tRoom; uniform vec3 uGain, uRoom, cBox0, cBox1, cProbe, uInk; uniform float uText;
varying vec3 vW;
void main() {
	vec3 d = normalize( vW - cameraPosition ); d.z = max( d.z, 1e-3 ); vec3 o = cameraPosition;
	bool left = vW.x < 0.0; mat4 M = left ? mL : mR; vec2 uv; float lost = 0.0, away = 900.0;
	// resmin derinliği de çekildi: bakış ışını dışarıda adım adım izlenir, ağaçlar ve insanlar yerinde ve biçiminde görünür
	float t0 = ( 0.42 - o.z ) / d.z; vec4 ca = M * vec4( o + d * t0, 1.0 ), cb = M * vec4( o + d * away, 1.0 ); vec2 ua = ca.xy / ca.w * 0.5 + 0.5, ub = cb.xy / cb.w * 0.5 + 0.5; float ia = 1.0 / ca.w, ib = 1.0 / cb.w, s0 = 0.0, s1 = 1.0, was = ca.w; bool hit = false;
	for ( int i = 1; i <= STEPS; i ++ ) {
		float k = float( i ) / float( STEPS ); vec2 u = mix( ua, ub, k ); float iv = uInv.x * ( left ? textureLod( tLd, u, 0.0 ) : textureLod( tRd, u, 0.0 ) ).r + uInv.y, w = 1.0 / mix( ia, ib, k ), sw = 1.0 / max( iv, 1e-5 );
		if ( sw < w && sw > was - 0.28 ) { s1 = k; hit = true; break; } s0 = k; was = w;
	}
	if ( hit ) { for ( int i = 0; i < 5; i ++ ) { float k = 0.5 * ( s0 + s1 ); vec2 u = mix( ua, ub, k ); float iv = uInv.x * ( left ? textureLod( tLd, u, 0.0 ) : textureLod( tRd, u, 0.0 ) ).r + uInv.y; if ( iv > mix( ia, ib, k ) ) s1 = k; else s0 = k; } away = t0 + ( 1.0 / mix( ia, ib, s1 ) - ca.w ) / ( cb.w - ca.w ) * ( away - t0 ); }
	uv = mix( ua, ub, hit ? s1 : 1.0 );
	// görülen yerin gerçek uzaklığı yazılır: terasın masa ve sandalyeleri insanların önünde ya da arkasında doğru durur
	vec4 q0 = projectionMatrix * viewMatrix * vec4( o + d * away, 1.0 ); gl_FragDepth = clamp( 0.5 * q0.z / q0.w + 0.5, 0.0, 0.999999 );
	vec2 e = abs( uv - 0.5 ); lost = smoothstep( 0.47, 0.5, max( e.x, e.y ) ); uv = clamp( uv, 0.002, 0.998 );          // resmin dışında kalan çok yatık bakış: camda oda yansır
	vec3 col = ( left ? texture2D( tL, uv ) : texture2D( tR, uv ) ).rgb * uGain * vec3( 0.93, 0.965, 0.945 );
	// yaldızlı cam yazısı: içeriden arka yüzü görünür
	float ink = 0.0;
	if ( vW.y > 1.80 && vW.y < 2.16 ) { float ax = abs( vW.x ), cx = ax < 2.6 ? 1.78 : 3.4, u = ( vW.x - sign( vW.x ) * cx ) / 1.28 + 0.5; if ( u > 0.0 && u < 1.0 ) { float row = vW.x < -2.6 ? 0.0 : vW.x < 0.0 ? 1.0 : vW.x < 2.6 ? 2.0 : 3.0; ink = texture2D( tText, vec2( u, 1.0 - ( row + 1.0 - ( vW.y - 1.82 ) / 0.32 ) / 4.0 ) ).a * step( 1.82, vW.y ) * step( vW.y, 2.14 ); } }
	col = mix( col, uInk, ink * uText );
	// camda odanın yansıması
	vec3 r = vec3( d.x, d.y, -d.z ), iv = 1.0 / ( abs( r ) + 1e-5 ) * sign( r + 1e-6 ), m = max( ( cBox0 - vW ) * iv, ( cBox1 - vW ) * iv ); vec3 q = vW + r * min( m.x, min( m.y, m.z ) ) - cProbe;
	float f = 0.055 + 0.945 * pow( 1.0 - abs( d.z ), 5.0 ); col = mix( col, textureCube( tRoom, q ).rgb * uRoom, max( clamp( f * 1.6, 0.0, 0.9 ), lost * 0.92 ) );
	gl_FragColor = vec4( col, 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;
// terasın eşyası: rengi, aynı yerden çekilen resimden (güneş, gölge ve gece ışığı içindedir)
const ITEM_VS = 'varying vec3 vW; void main() { vec4 w = modelMatrix * instanceMatrix * vec4( position, 1.0 ); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }';
const ITEM_FS = /* glsl */`
uniform sampler2D tL, tR, tLt, tRt; uniform mat4 mL, mR; uniform vec3 uGain, uEye; uniform vec2 uTops[ 8 ]; varying vec3 vW;
void main() {
	bool left = vW.x < 0.0; mat4 M = left ? mL : mR; vec4 c = M * vec4( vW, 1.0 ); vec2 uv = clamp( c.xy / c.w * 0.5 + 0.5, 0.002, 0.998 ); vec3 col = ( left ? texture2D( tLt, uv ) : texture2D( tRt, uv ) ).rgb;
	if ( vW.y < 0.70 ) {          // çekimde mermer tablanın arkasında kalan ayak ve bacak mermerin rengini almasın: yerin rengi, koyu
		vec3 e = vec3( left ? - uEye.x : uEye.x, uEye.yz ); vec2 q = mix( e.xz, vW.xz, ( 0.735 - e.y ) / ( vW.y - e.y ) ); float hid = 0.0; for ( int i = 0; i < 8; i ++ ) hid = max( hid, 1.0 - smoothstep( 0.29, 0.33, distance( q, uTops[ i ] ) ) );
		c = M * vec4( vW.x, 0.0, vW.z, 1.0 ); uv = clamp( c.xy / c.w * 0.5 + 0.5, 0.002, 0.998 ); col = mix( col, ( left ? texture2D( tL, uv ) : texture2D( tR, uv ) ).rgb * vec3( 0.30, 0.26, 0.20 ), hid );
	}
	gl_FragColor = vec4( col * uGain * vec3( 0.93, 0.965, 0.945 ), 1.0 );
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
}`;

// ---------------------------------------------------------------- sokağın resmi
// Çekim kamerası oda içinde, vitrin önündeki oturanın gözüne yakın durur; yakın kesme düzlemi cepheyi atlar.
const SHOT = { x: 3.0, y: 1.36, z: -0.6, near: 1.0, far: 1800, fov: 98, aspect: 1.9 };
/** L, R: terasın eşyası olmadan sokak (derinliğiyle); Lt, Rt: eşyasıyla (yalnız yakını); items: eşyanın geometrisi ve odaya göre yerleri. */
const street = { L: null, R: null, Lt: null, Rt: null, items: null, tops: null, at: -1, live: false };
export const streetInfo = () => ({ live: street.live, at: street.at, shot: SHOT });
/** Dışarıdaki sahnede terasın masa ve sandalyeleri (js/world/etoile_cafe.js, Kind adları). */
const TERRACE = /^teras-(masa|sandalye)$/;
/** Yedek resimlerdeki eşya (sayfa kafenin içinde açılınca; capture_street.js çektiği sırada dışarıda duran modeller). */
const STILL = { masa: 'etoile/teras_masa.lo', sandalye: 'street/teras_hasir.lo' };

/**
 * Dışarıdaki sahneden sokağın resimlerini çeker (sol ve sağ vitrin). Kapıdan girerken, dışarısı hâlâ sahnedeyken çağrılır.
 * door: { x, z, rot }: kapının eşiği ve sokağa baktığı yön (js/data/etoile.js ETOILE.cafe.door).
 */
export function captureStreet(renderer, scene, door, { size = 1024, hide = [], minute = 0 } = {}) {
  const w = Math.round(size * SHOT.aspect), cam = new THREE.PerspectiveCamera(SHOT.fov, SHOT.aspect, SHOT.near, SHOT.far), was = renderer.getRenderTarget(), auto = renderer.shadowMap.needsUpdate, slim = renderer.extensions.has('EXT_color_buffer_float'), own = [];
  scene.traverse(o => { if (o.isInstancedMesh && TERRACE.test(o.name)) own.push(o); }); const all = [...hide, ...own], vis = all.map(o => o.visible); hide.forEach(o => { o.visible = false; });
  const out = new THREE.Matrix4().makeRotationY(door.rot).setPosition(door.x, 0, door.z), back = out.clone().invert();
  street.items = own.filter(o => o.visible && o.count > 0).map(o => ({ geo: o.geometry, m: Array.from({ length: o.count }, (_, i) => { const a = new THREE.Matrix4(); o.getMatrixAt(i, a); return a.premultiply(o.matrixWorld).premultiply(back); }) }));
  street.tops = []; own.forEach(o => { if (!/masa/.test(o.name) || !street.items.some(i => i.geo === o.geometry)) return; for (const a of street.items.find(i => i.geo === o.geometry).m) { const e = a.elements; if (!street.tops.some(t => Math.hypot(t.x - e[12], t.y - e[14]) < 0.2)) street.tops.push(new THREE.Vector2(e[12], e[14])); } });
  let first = true; const shoot = (k, sx, depth) => {
    let rt = street[k]; if (rt && rt.width !== w) { rt.dispose(); rt = null; }
    if (!rt) {          // R11G11B10: parlak gökyüzünü kesmez, yarı bellek; derinlik 16 bit (1/uzaklık eşit aralıklı, 10 m'de 2 mm)
      rt = street[k] = new THREE.WebGLRenderTarget(w, size, { type: THREE.HalfFloatType, ...(slim ? { format: THREE.RGBFormat, internalFormat: 'R11F_G11F_B10F' } : {}), generateMipmaps: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      if (depth) { const d = rt.depthTexture = new THREE.DepthTexture(w, size); d.type = THREE.UnsignedShortType; d.minFilter = d.magFilter = THREE.NearestFilter; }
    }
    cam.far = depth ? SHOT.far : 9; cam.updateProjectionMatrix(); cam.position.set(sx * SHOT.x, SHOT.y, SHOT.z).applyMatrix4(out); cam.rotation.set(0, door.rot + Math.PI, 0); cam.updateMatrixWorld(true);
    renderer.shadowMap.needsUpdate = first; first = false; renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, cam);
  };
  if (street.items.length) { shoot('Lt', -1, false); shoot('Rt', 1, false); } own.forEach(o => { o.visible = false; });          // gölgeleri yerde kalır: gölge haritası bir kez, eşyayla çizildi
  shoot('L', -1, true); shoot('R', 1, true);
  renderer.setRenderTarget(was); renderer.shadowMap.needsUpdate = auto; all.forEach((o, i) => { o.visible = vis[i]; });
  street.live = true; street.at = minute; return street;
}
/** Çekilen resimleri bırakır (kafeden çıkınca). */
export function dropStreet() { for (const k of ['L', 'R', 'Lt', 'Rt']) { street[k]?.dispose(); street[k] = null; } street.items = street.tops = null; street.live = false; street.at = -1; }

// ---------------------------------------------------------------- oda ışığı
export class RoomLight {
  constructor({ renderer, quality = 'medium', room }) {
    this.r = renderer; this.quality = quality; this.low = quality === 'low'; this.room = room;
    const [nx, ny, nz] = ISIK.n, V = v => new THREE.Vector3(...v), n = nx * ny * nz;
    this.sets = KINDS.map(k => ISIK.sets[k] ? decodeSet(ISIK.sets[k]) : new Float32Array(n * 12));
    this.vol = ['R', 'G', 'B'].map(() => { const t = new THREE.Data3DTexture(new Uint16Array(n * 4), nx, ny, nz); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; t.unpackAlignment = 1; return t; });
    const a = V(ISIK.a), b = V(ISIK.b);
    this.u = {
      cVR: { value: this.vol[0] }, cVG: { value: this.vol[1] }, cVB: { value: this.vol[2] }, cVa: { value: a }, cVs: { value: new THREE.Vector3(1 / (b.x - a.x), 1 / (b.y - a.y), 1 / (b.z - a.z)) }, cVn: { value: V(ISIK.n) },
      cBox0: { value: new THREE.Vector3(room.x0, 0, room.z0) }, cBox1: { value: new THREE.Vector3(room.x1, room.h, 0.02) }, cProbe: { value: new THREE.Vector3(0.2, 1.65, -3.3) }, cEnvL: { value: 1 },
      cL1: { value: null }, cL2: { value: null }, cW0: { value: new THREE.Vector3() }, cW1: { value: new THREE.Vector3() }, cW2: { value: new THREE.Vector3() }, cLog: { value: new THREE.Vector2(ISIK.lo, ISIK.range) },
    };
    this.mirror = { cProbe: { value: new THREE.Vector3(-4.2, 1.9, -4.9) } };
    this.lamps = 0; this.day = 1; this.glow = []; this.done = new WeakMap(); this.key = ''; this.maps = []; this.trash = []; this.env = null; this.cubes = [];
    this.streetU = { tL: { value: null }, tR: { value: null }, tLd: { value: null }, tRd: { value: null }, tLt: { value: null }, tRt: { value: null }, uEye: { value: new THREE.Vector3(SHOT.x, SHOT.y, SHOT.z) }, uTops: { value: Array.from({ length: 8 }, () => new THREE.Vector2(99, 99)) }, uInv: { value: new THREE.Vector2(0, 0) }, tText: { value: null }, mL: { value: new THREE.Matrix4() }, mR: { value: new THREE.Matrix4() }, tRoom: { value: null }, uGain: { value: new THREE.Vector3(1, 1, 1) }, uRoom: { value: new THREE.Vector3(1, 1, 1) }, uInk: { value: new THREE.Color(0.02, 0.014, 0.006) }, uText: { value: 0 }, cBox0: this.u.cBox0, cBox1: this.u.cBox1, cProbe: this.u.cProbe };
    for (const [k, sx] of [['mL', -1], ['mR', 1]]) { const c = new THREE.PerspectiveCamera(SHOT.fov, SHOT.aspect, 0.1, 100); c.position.set(sx * SHOT.x, SHOT.y, SHOT.z); c.rotation.y = Math.PI; c.updateMatrixWorld(true); this.streetU[k].value.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse.copy(c.matrixWorld).invert()); }
  }
  async load() {
    const t = await Promise.all(KINDS.map(k => loadTex('isik_' + k)));
    for (const x of t) { x.flipY = false; x.channel = 1; x.colorSpace = THREE.NoColorSpace; x.generateMipmaps = false; x.minFilter = THREE.LinearFilter; x.anisotropy = 1; }
    this.maps = t; this.u.cL1.value = t[1]; this.u.cL2.value = t[2];
    if (!street.live) { try { const f = await Promise.all(['sokak_sol', 'sokak_sag', 'sokak_sol_d', 'sokak_sag_d', 'sokak_sol_t', 'sokak_sag_t'].map(loadTex)); f.forEach((x, i) => { const d = i === 2 || i === 3; x.colorSpace = d ? THREE.NoColorSpace : THREE.SRGBColorSpace; x.generateMipmaps = false; x.minFilter = d ? THREE.NearestFilter : THREE.LinearFilter; if (d) x.magFilter = THREE.NearestFilter; }); this.still = f; } catch (e) { this.still = null; } }
    return this;
  }
  /** Malzemeyi oda ışığına bağlar. map: ışık haritalı yüzey; mirror: ayna. */
  patch(m, { map = false, mirror = false } = {}) {
    const prev = m.onBeforeCompile, key = Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey') ? m.customProgramCacheKey() : prev === THREE.Material.prototype.onBeforeCompile ? '' : prev.toString().length + '';
    const own = mirror ? { ...this.u, ...this.mirror } : this.u;
    if (map) m.lightMap = this.maps[0];
    m.onBeforeCompile = (sh, r) => {
      prev?.call(m, sh, r); Object.assign(sh.uniforms, own);
      sh.fragmentShader = sh.fragmentShader.replace('#include <envmap_physical_pars_fragment>', PARS + ENV).replace('#include <lights_fragment_maps>', MAPS);
    };
    m.customProgramCacheKey = () => `kafe:${map ? 1 : 0}${mirror ? 1 : 0}:${key}`; m.needsUpdate = true; return m;
  }
  /** Bir nesnenin bütün malzemelerini odanın ışığıyla aydınlatır (yiyecek, insan, eşya). Ortak malzemeler kopyalanır, dışarıdaki kopyalar etkilenmez. */
  dress(obj, { envMul = 1 } = {}) {
    const one = m => {
      if (!m || !(m.isMeshStandardMaterial)) return m;
      let c = this.done.get(m); if (c) return c;
      c = m.clone(); c.onBeforeCompile = m.onBeforeCompile; if (Object.prototype.hasOwnProperty.call(m, 'customProgramCacheKey')) c.customProgramCacheKey = m.customProgramCacheKey; c.userData = { ...m.userData }; c.envMapIntensity = (m.envMapIntensity ?? 1) * envMul;
      this.patch(c); this.done.set(m, c); this.done.set(c, c); this.trash.push(c); return c;
    };
    obj.traverse(o => { if (!o.isMesh || o.userData.kafeIsik) return; o.userData.kafeIsik = true; o.castShadow = o.receiveShadow = false; o.material = Array.isArray(o.material) ? o.material.map(one) : one(o.material); });
    return obj;
  }
  /** Vitrin camı: sokağın resmi, camdaki yansıma ve yaldızlı yazı tek yüzeyde. */
  streetPane(text) {
    const g = new THREE.PlaneGeometry(8.7, 3.24), m = new THREE.ShaderMaterial({ defines: { STEPS: this.low ? 16 : this.quality === 'high' ? 44 : 30 }, uniforms: this.streetU, vertexShader: STREET_VS, fragmentShader: STREET_FS, side: THREE.DoubleSide }); this.streetU.tText.value = text; this.streetU.uText.value = text ? 0.92 : 0;
    const o = new THREE.Mesh(g, m); o.position.set(0, 1.62, -0.004); o.name = 'sokak'; o.matrixAutoUpdate = false; o.updateMatrix(); this.trash.push(g, m); this.pane = o; return o;
  }
  /** Camın hemen dışındaki teras masaları ve sandalyeleri: gerçek geometri, rengi sokağın ikinci resminden (ITEM_FS). */
  async terrace() {
    const g = new THREE.Group(); g.name = 'teras'; let list = street.live ? street.items : null, tops = street.tops || [];
    if (!street.live && this.still) {          // yedek resim: eşyanın yeri dışarıdakiyle aynı formülden (js/world/etoile_cafe.js, "teras")
      const D = ETOILE.cafe.door, back = new THREE.Matrix4().makeRotationY(D.rot).setPosition(D.x, 0, D.z).invert(), M = (x, z, rot) => new THREE.Matrix4().makeRotationY(rot).setPosition(x, 0, z).premultiply(back), T = ETOILE.cafe.terrace, places = { masa: T.map((t, i) => M(t.x, t.z, t.rot + i * 1.3)), sandalye: T.flatMap((t, i) => [-0.31, 0.31].map(sx => M(t.x + sx * Math.cos(t.rot) - 0.52 * Math.sin(t.rot), t.z - sx * Math.sin(t.rot) - 0.52 * Math.cos(t.rot), t.rot + (sx > 0 ? -0.12 : 0.12) + Math.sin(i * 5.1 + sx) * 0.08))) }; list = []; tops = places.masa.map(a => new THREE.Vector2(a.elements[12], a.elements[14]));
      for (const [k, n] of Object.entries(STILL)) { const t = await loadModel(n).catch(() => null); if (!t) continue; retain(n); this.trash.push({ dispose: () => release(n) }); t.scene.updateMatrixWorld(true); t.scene.traverse(o => { if (o.isMesh) list.push({ geo: o.geometry, m: places[k].map(a => a.clone().multiply(o.matrixWorld)) }); }); }
    }
    if (!list?.length) return g; tops.slice(0, 8).forEach((t, i) => this.streetU.uTops.value[i].copy(t)); const m = new THREE.ShaderMaterial({ uniforms: this.streetU, vertexShader: ITEM_VS, fragmentShader: ITEM_FS, side: THREE.DoubleSide }); this.trash.push(m);
    for (const { geo, m: at } of list) { const o = new THREE.InstancedMesh(geo, m, at.length); at.forEach((a, i) => o.setMatrixAt(i, a)); o.computeBoundingSphere(); o.name = 'teras-esya'; o.matrixAutoUpdate = false; g.add(o); if (street.live) this.trash.push(geo); }
    return g;
  }
  /** Işığın rengini ve gücünü saatten, havadan hesaplar. atmo: js/gfx/sky.js Atmosphere (yoksa { hour }). Ağırlık değiştiyse true. */
  weigh(atmo, hour = 11) {
    let sky = [0.86, 0.94, 1.06], hem = 1, sun = 0, sunC = [1, 0.86, 0.66], night = 0, expo = 1;
    if (atmo?.hemi) {
      const c = atmo.hemi.color, el = atmo.sunElevation, az = atmo.sunAzimuth, L = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; night = atmo.night; expo = atmo.exposure || 1;
      sky = [c.r / L, c.g / L, c.b / L].map(v => 0.45 + 0.55 * v); hem = clamp(atmo.hemi.intensity * L / 0.95, 0.004, 1.25);
      const d = Math.abs(((az - 205.8 + 540) % 360) - 180); sun = smooth(82, 40, d) * smooth(2, 9, el) * smooth(46, 30, el) * clamp(atmo.sun.intensity / 2.6, 0, 1.2); const s = atmo.sun.color; sunC = [s.r, s.g, s.b];
    } else { night = hour < 6 || hour > 20.5 ? 1 : smooth(18.5, 20.5, hour); hem = Math.max(0.004, 1 - night); sun = hour > 14 && hour < 18.5 ? 1 : 0; }
    const lamp = 0.30 + 0.70 * smooth(0.10, 0.75, night + (1 - Math.min(1, hem)) * 0.5), k = [sky[0] * hem, sky[1] * hem, sky[2] * hem, sun, lamp].map(v => v.toFixed(3)).join();
    if (k === this.key && Math.abs(expo - this.expo) < 0.02) return false;
    this.key = k; this.expo = expo; this.lamps = lamp; this.night = night; this.day = hem; this.sunny = sun;
    // göz içeriye alışır: oda dışarıdan yaklaşık yedi kat parlak gösterilir, gece daha az
    const K = Math.PI * GAIN.gok, S = Math.PI * GAIN.gunes * sun, A = Math.PI * GAIN.lamba * lamp * (0.75 + 0.25 * night) / Math.pow(expo, 0.8);
    this.u.cW0.value.set(sky[0], sky[1], sky[2]).multiplyScalar(K * hem); this.u.cW1.value.set(...sunC).multiplyScalar(S); this.u.cW2.value.set(1, 1, 1).multiplyScalar(A);
    const W = [this.u.cW0.value, this.u.cW1.value, this.u.cW2.value], n = this.sets[0].length / 12, H = THREE.DataUtils.toHalfFloat; let sum = 0;
    for (let c = 0; c < 3; c++) { const d = this.vol[c].image.data, w = W.map(v => v.getComponent(c)); for (let i = 0; i < n; i++) for (let j = 0; j < 4; j++) { const q = (i * 4 + j) * 3 + c, v = this.sets[0][q] * w[0] + this.sets[1][q] * w[1] + this.sets[2][q] * w[2]; d[i * 4 + j] = H(clamp(v, -900, 900)); if (j === 3) sum += v * [0.2126, 0.7152, 0.0722][c]; } this.vol[c].needsUpdate = true; }
    this.u.cEnvL.value = Math.max(0.02, sum / n);
    for (const [m, dayK, nightK] of this.glow) m.emissiveIntensity = (dayK + (nightK - dayK) * night) * lamp;
    const live = street.live; this.streetU.tL.value = live ? street.L.texture : this.still?.[0] || null; this.streetU.tR.value = live ? street.R.texture : this.still?.[1] || null;
    // derinlik: canlı çekimde derinlik dokusu (1/uzaklık onunla doğrusaldır), yedek resimde 8 bit 1/uzaklık
    this.streetU.tLd.value = live ? street.L.depthTexture : this.still?.[2] || null; this.streetU.tRd.value = live ? street.R.depthTexture : this.still?.[3] || null; this.streetU.tLt.value = live ? street.Lt?.texture || null : this.still?.[4] || null; this.streetU.tRt.value = live ? street.Rt?.texture || null : this.still?.[5] || null; if (live) this.streetU.uInv.value.set(1 / SHOT.far - 1 / SHOT.near, 1 / SHOT.near); else this.streetU.uInv.value.set(1 / SHOT.near, 0);
    const g = live ? 1.12 : 1.0; this.streetU.uGain.value.setScalar(live ? g : Math.max(0.01, hem) * 2.24); return true;          // yedek resim yarı parlaklıkta yazılıdır (tools/assets/cafe/capture_street.js)
  }
  /** Odanın içinden ortam haritasını çeker. hide: çekimde görünmeyecekler (oyuncunun eli, hareketli insanlar). */
  capture(scene, hide = []) {
    const r = this.r, size = this.low ? 128 : 256, vis = hide.map(o => o.visible); hide.forEach(o => { o.visible = false; });
    if (!this.cubes.length) {
      this.pm = new THREE.PMREMGenerator(r);
      for (const s of [size, this.low ? 192 : 512]) { const rt = new THREE.WebGLCubeRenderTarget(s, { type: THREE.HalfFloatType, generateMipmaps: s === size, minFilter: s === size ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter }), cc = new THREE.CubeCamera(0.12, 60, rt); this.cubes.push({ rt, cc }); this.trash.push(rt); }
    }
    const sh = r.shadowMap.enabled, tm = r.toneMapping, was = scene.environment, bg = scene.background; r.shadowMap.enabled = false; scene.background = null;
    const shoot = (k, p) => { const c = this.cubes[k]; c.cc.position.copy(p); c.cc.updateMatrixWorld(true); c.cc.update(r, scene); };
    const mir = this.mirrorMesh, mv = mir?.visible; if (mir) mir.visible = false;
    this.streetU.tRoom.value = null; this.streetU.uRoom.value.setScalar(0);
    shoot(0, this.u.cProbe.value); const old = this.env; this.env = this.pm.fromCubemap(this.cubes[0].rt.texture); old?.dispose(); scene.environment = this.env.texture; this.streetU.tRoom.value = this.cubes[0].rt.texture; this.streetU.uRoom.value.setScalar(1);
    if (mir) { shoot(1, this.mirror.cProbe.value); this.mirrorTex = this.cubes[1].rt.texture; }
    if (mir) mir.visible = mv; r.shadowMap.enabled = sh; r.toneMapping = tm; scene.background = bg; hide.forEach((o, i) => { o.visible = vis[i]; });
    return this.env.texture;
  }
  dispose() { this.env?.dispose(); this.pm?.dispose(); for (const t of [...this.trash, ...this.vol, ...this.maps, ...(this.still || [])]) t.dispose?.(); this.trash = []; }
}
/** Pişen ışığın oyundaki gücü. */
export const GAIN = { gok: 15, gunes: 6, lamba: 1.5 };
