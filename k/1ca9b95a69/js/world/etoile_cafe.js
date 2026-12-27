// Kafenin sokak yüzü: vitrinli ahşap cephe, ad levhası, tente, camın arkasında derinliği olan iç görünüm, teras (masa, sandalye, saksı),
// menü tahtası ve kapı noktası. Bütün yazı ve renkler işletme kartından gelir (js/data/cafe_px.js); yer js/data/etoile.js içindedir.
//
//   const cf = buildCafeFront({ nav, U, quality });
//   cf.group, cf.pois, cf.seats, cf.ready, cf.update(dt, t, player, night), cf.dispose()
//
// Kapının noktası t: 'cafe_px', data.to: 'cafe_px'. İç mekânı (js/world/cafe_px.js) ve eylemini kafe ekibi bağlar; eylem yokken nokta görünmez.
// Camın arkasında gerçek salonun resmi durur (tools/etoile/vitrin.mjs): üç katlı, bakış açısına göre kayar; konuklar o resimde kımıldamaz.
import * as THREE from '../three.js';
import { mergeGeometries } from '../vendor/three/BufferGeometryUtils.js';
import { ETOILE } from '../data/etoile.js';
import { CAFE } from '../data/cafe_px.js';
import { loadModel, retain, release } from '../gfx/assets.js';
import { Soup, blockPolygon } from './etoile_ground.js';
import { partsOf, bakeFlat, Kind } from './etoile_lod.js';

export function buildCafeFront({ nav, U, quality = 'medium', flatMat }) {
  const C0 = ETOILE.cafe, OUT = C0.door.rot, low = quality === 'low', group = new THREE.Group(), trash = [], names = [], glowing = [];
  group.name = 'etoile-kafe'; const keep = o => { trash.push(o); return o; };
  const P = { x: C0.door.x + Math.sin(OUT) * 0.18, z: C0.door.z + Math.cos(OUT) * 0.18, rot: OUT };      // modelin arkası (z = -0,17) yapının duvarına değer
  const F = { x: C0.door.x, z: C0.door.z, rot: OUT }, at = (s, d) => [F.x + s * Math.cos(OUT) + d * Math.sin(OUT), F.z - s * Math.sin(OUT) + d * Math.cos(OUT)];      // s: cephe boyunca (yerel +x), d: cepheden dışarı
  const front = new THREE.Group(); front.position.set(P.x, 0.006, P.z); front.rotation.y = OUT; group.add(front); front.updateMatrixWorld(true);
  const serif = 'Georgia, "Times New Roman", serif';
  const tex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); const t = keep(new THREE.CanvasTexture(c)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
  const plane = (w, h, x, y, z, m, name, ry = 0) => { const o = new THREE.Mesh(keep(new THREE.PlaneGeometry(w, h)), m); o.position.set(x, y, z); o.rotation.y = ry; o.name = name; o.receiveShadow = true; front.add(o); return o; };
  const fit = (g, t, max, size, weight = 600, style = '') => { let s = size; do { g.font = `${style} ${weight} ${s}px ${serif}`; s -= 2; } while (g.measureText(t).width > max && s > 10); };

  // ---- ad levhası: altın yaldız harf, kabartma gölgesi; iki yanda ince yazı
  const S = CAFE.sign, sub = (S.sub || '').split('·').map(t => t.trim()).filter(Boolean);
  const signTex = tex(low ? 1024 : 2048, low ? 80 : 160, (g, w, h) => {
    const k = h / 160; g.fillStyle = S.bg; g.fillRect(0, 0, w, h); g.strokeStyle = S.fg; g.lineWidth = 3 * k; g.strokeRect(12 * k, 12 * k, w - 24 * k, h - 24 * k); g.lineWidth = k; g.strokeRect(19 * k, 19 * k, w - 38 * k, h - 38 * k);
    g.textAlign = 'center'; g.textBaseline = 'middle'; const put = (t, x, y, max, s, wt) => { fit(g, t, max, s * k, wt); g.fillStyle = 'rgba(0,0,0,.55)'; g.fillText(t, x + 3 * k, y + 4 * k); const a = g.createLinearGradient(0, y - s * k / 2, 0, y + s * k / 2); a.addColorStop(0, '#fff0c4'); a.addColorStop(0.45, S.fg); a.addColorStop(1, '#a87f38'); g.fillStyle = a; g.fillText(t, x, y); };
    put(S.text, w / 2, h / 2 + 4 * k, w * 0.46, 112, 600); if (sub[0]) put(sub[0].toUpperCase(), w * 0.135, h / 2 + 3 * k, w * 0.2, 46, 500); if (sub[1]) put(sub[1].toUpperCase(), w * 0.865, h / 2 + 3 * k, w * 0.2, 46, 500);
  });
  const signMat = keep(new THREE.MeshStandardMaterial({ map: signTex, emissiveMap: signTex, emissive: 0xffe2b0, emissiveIntensity: 0, roughness: 0.38, metalness: 0.15 })); glowing.push([signMat, 0.75, 0]);
  plane(8.7, 0.64, 0, 3.55, 0.078, signMat, 'kafe-levha');
  /** Aynı malzemeli düzlemler tek çizimde: [en, boy, x, y, z, dönüş, v eşlemesi]. */
  const planes = (list, m, name) => { const o = new THREE.Mesh(keep(mergeGeometries(list.map(([w, h, x, y, z, ry = 0, fv]) => { const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv; if (fv) for (let k = 0; k < uv.count; k++) uv.setY(k, fv(uv.getY(k))); return g.rotateY(ry).translate(x, y, z); }))), m); o.name = name; o.receiveShadow = true; front.add(o); return o; };
  // tente saçağı: ad ve küçük yazılar
  const A = CAFE.awning, valTex = tex(2048, 32, (g, w, h) => { g.fillStyle = A.fg; g.fillRect(0, 0, w, h); g.fillStyle = A.bg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = `700 25px ${serif}`; g.letterSpacing = '5px'; const L = [A.text.toUpperCase(), ...sub.map(t => t.toUpperCase()), A.text.toUpperCase(), ...sub.map(t => t.toUpperCase()), A.text.toUpperCase()]; L.forEach((t, i) => g.fillText(t, (i + 0.5) * w / L.length, h / 2 + 1)); });
  plane(8.7, 0.115, 0, 3.52, 2.392, keep(new THREE.MeshStandardMaterial({ map: valTex, roughness: 0.9 })), 'kafe-tente-yazi');
  // vitrin camındaki yaldızlı yazılar
  { const G = CAFE.glass || [], gt = tex(512, 512, (g, w, h) => { g.clearRect(0, 0, w, h); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#e8c87c'; g.strokeStyle = 'rgba(40,26,8,.55)'; g.lineWidth = 3; for (let i = 0; i < 4; i++) { const t = G[i % Math.max(1, G.length)] || ''; const y = (i + 0.5) * h / 4; fit(g, t, w - 40, 58, 500, 'italic'); g.strokeText(t, w / 2, y - 8); g.fillText(t, w / 2, y - 8); g.fillRect(w * 0.3, y + 34, w * 0.4, 2); } }), m = keep(new THREE.MeshStandardMaterial({ map: gt, transparent: true, depthWrite: false, roughness: 0.4, metalness: 0.4 }));
    planes([-3.4, -1.78, 1.78, 3.4].map((x, i) => [1.28, 0.32, x, 1.98, -0.012, 0, v => 1 - (i + 1 - v) / 4]), m, 'cam-yazi').renderOrder = 4; }

  // ---- camın arkasındaki salon: gerçek iç mekânın sokaktan çekilmiş resmi (tools/etoile/vitrin.mjs). Üç kat: salon kutu olarak, orta ve ön sıra
  // (masalar, konuklar, portmanto) kendi uzaklığında bir düzlem olarak kayar. İçeri girince gerçeği yüklenir (js/world/cafe_px.js).
  const PAL = CAFE.palette, W = C0.glass, ZG = 0.03, dim = keep(new THREE.DataTexture(new Uint8Array([58, 41, 27, 0]), 1, 1)), f1 = v => v.toFixed(3); dim.needsUpdate = true;
  const ru = { tMap: { value: dim }, uN: { value: 0 }, uPx: { value: 1280 }, uCam: { value: new THREE.Vector3() } };
  const inside = new THREE.Mesh(keep(new THREE.PlaneGeometry(8.3, 3.05).translate(0, 1.6, 0)), keep(new THREE.ShaderMaterial({ uniforms: ru,
    vertexShader: `varying vec3 vP; void main() { vP = vec3( position.xy, ${f1(ZG)} ); gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 ); }`,
    fragmentShader: `uniform sampler2D tMap; uniform float uN, uPx; uniform vec3 uCam; varying vec3 vP;
const float X = ${f1(W.x)}, H = ${f1(W.h)}, ZP = ${f1(W.z)}, ZB = ${f1(W.back)}; const vec3 E = vec3( ${W.eye.map(f1).join(', ')} );
vec4 kat( vec3 q, float n, float lod ) {
  vec2 s = E.xy + ( q.xy - E.xy ) * ( ( ZP - E.z ) / ( q.z - E.z ) ), uv = vec2( s.x / ( 2.0 * X ) + 0.5, s.y / H ), m = vec2( exp2( lod ) / uPx ) * vec2( 0.6, 1.6 );
  float in1 = step( 0.0, uv.x ) * step( uv.x, 1.0 ) * step( 0.0, uv.y ) * step( uv.y, 1.0 ); uv = clamp( uv, m, 1.0 - m ); return textureLod( tMap, vec2( uv.x, ( uv.y + n ) / 3.0 ), lod ) * ( n > 0.5 ? in1 : 1.0 );
}
void main() {
  vec3 d = normalize( vP - uCam ); d.z = min( d.z, -0.03 ); vec3 p = vP + d * ( ( ZP - vP.z ) / d.z );
  float tx = ( sign( d.x ) * X - p.x ) / ( abs( d.x ) < 1e-4 ? 1e-4 : d.x ), ty = ( ( d.y > 0.0 ? H : 0.0 ) - p.y ) / ( abs( d.y ) < 1e-4 ? 1e-4 : d.y ), t = max( 0.0, min( ( ZB - ZP ) / d.z, min( tx, ty ) ) );
  { float tc = ( ${f1(W.bar.z)} - ZP ) / d.z; vec3 q = p + d * tc; if ( tc < t && q.x > ${f1(W.bar.x)} && q.y < ( q.x < ${f1(W.bar.x1)} ? ${f1(W.bar.y)} : ${f1(W.bar.y1)} ) ) t = tc; }      // tezgâhın ön yüzü dik durur
  vec2 k = max( abs( dFdx( vP.xy ) ), abs( dFdy( vP.xy ) ) ); float lod = clamp( log2( max( 1.0, max( k.x, k.y ) * uPx / ( 2.0 * X ) ) ), 0.0, 4.0 );
  vec3 c = kat( p + d * t, 0.0, lod ).rgb;
  float t2 = ( ${f1(W.kat[1])} - ZP ) / d.z, t1 = ( ${f1(W.kat[0])} - ZP ) / d.z; vec4 a = kat( p + d * t2, 1.0, lod ); c = c * ( 1.0 - a.a ) + a.rgb; a = kat( p + d * t1, 2.0, lod ); c = c * ( 1.0 - a.a ) + a.rgb;
  gl_FragColor = vec4( c * ${low ? '1.0' : '1.6'} * mix( vec3( 0.68, 0.74, 0.80 ), vec3( 2.35, 2.08, 1.68 ), uN ), 1.0 );
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}` })));
  inside.position.z = -0.15; inside.name = 'kafe-ic'; front.add(inside);

  // ---- asma levha: kaldırım boyunca yürüyen görür
  { const o = tex(256, 256, (g, w, h) => { g.clearRect(0, 0, w, h); g.fillStyle = S.fg; g.beginPath(); g.ellipse(w / 2, h / 2, 124, 96, 0, 0, 7); g.fill(); g.fillStyle = S.bg; g.beginPath(); g.ellipse(w / 2, h / 2, 116, 88, 0, 0, 7); g.fill(); g.strokeStyle = S.fg; g.lineWidth = 2.5; g.beginPath(); g.ellipse(w / 2, h / 2, 107, 79, 0, 0, 7); g.stroke();
      g.fillStyle = S.fg; g.textAlign = 'center'; g.font = `600 44px ${serif}`; g.fillText('Café', w / 2, 178); g.beginPath(); g.moveTo(94, 88); g.lineTo(156, 88); g.quadraticCurveTo(154, 126, 136, 130); g.lineTo(114, 130); g.quadraticCurveTo(96, 126, 94, 88); g.fill(); g.lineWidth = 6; g.strokeStyle = S.fg; g.beginPath(); g.arc(159, 103, 11, -1.4, 1.6); g.stroke(); g.fillRect(84, 135, 82, 5); g.lineWidth = 4; for (const x of [112, 126, 140]) { g.beginPath(); g.moveTo(x, 82); g.quadraticCurveTo(x - 7, 72, x, 62); g.quadraticCurveTo(x + 6, 54, x, 47); g.stroke(); } }), m = keep(new THREE.MeshStandardMaterial({ map: o, emissiveMap: o, emissive: 0xffe2b0, emissiveIntensity: 0, alphaTest: 0.5, roughness: 0.4 })); glowing.push([m, 0.6, 0]);
    planes([-4.72, 4.72].flatMap(x => [1, -1].map(y => [0.82, 0.82, x + y * 0.006, 2.95, 0.72, y * Math.PI / 2])), m, 'kafe-asma').castShadow = !low;      // iki yüzü ayrı: yazı arkadan ters okunmaz
    const kol = new THREE.Mesh(keep(mergeGeometries([-4.72, 4.72].map(x => new THREE.BoxGeometry(0.03, 0.03, 1.15).translate(x, 3.32, 0.55)))), keep(new THREE.MeshStandardMaterial({ color: 0x1a211d, roughness: 0.5, metalness: 0.5 }))); kol.name = 'kafe-asma-kol'; front.add(kol); }

  // ---- teras: masalar, sandalyeler (Paris usulü yan yana, yüzü caddeye), uçlarda şimşir saksıları, menü tahtası
  const tables = [], chairs = [], seats = [], items = [];
  C0.terrace.forEach((t, i) => {
    tables.push({ x: t.x, z: t.z, rot: t.rot + i * 1.3 });
    for (const sx of [-0.31, 0.31]) { const x = t.x + sx * Math.cos(t.rot) - 0.52 * Math.sin(t.rot), z = t.z - sx * Math.sin(t.rot) - 0.52 * Math.cos(t.rot), rot = t.rot + (sx > 0 ? -0.12 : 0.12) + Math.sin(i * 5.1 + sx) * 0.08; chairs.push({ x, z, rot }); seats.push({ id: 'px:teras' + seats.length, x, z, y: 0.43, rot }); }
    const L = (x, z) => [t.x + x * Math.cos(t.rot) + z * Math.sin(t.rot), t.z - x * Math.sin(t.rot) + z * Math.cos(t.rot)]; blockPolygon(nav, [L(-0.55, -0.78), L(0.55, -0.78), L(0.55, 0.28), L(-0.55, 0.28)], 0.02);
  });
  { const pl = new Soup(true), lf = new Soup(true), ss = C0.terrace.map(t => (t.x - F.x) * Math.cos(OUT) - (t.z - F.z) * Math.sin(OUT)), e = Math.max(...ss.map(Math.abs)) + 1.25, col = new THREE.Color(PAL.facade), wood = [col.r * 0.8, col.g * 0.8, col.b * 0.8], DK = [0.012, 0.028, 0.008];
    let sd = 11; const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647, cards = low ? 26 : 74;
    for (const sg of [-1, 1]) { const [x, z] = at(sg * e, 2.45), T = { x, z, rot: OUT }; for (const d of [-1.05, 0, 1.05]) {
        pl.box(T, -0.24, 0.03, d - 0.48, 0.24, 0.5, d + 0.48, wood, 1); for (const [k, m] of [[-0.27, -0.21], [0.21, 0.27]]) for (const n of [-0.51, 0.45]) pl.box(T, k, 0, d + n, m, 0.57, d + n + 0.06, wood.map(v => v * 1.3), 1); pl.box(T, -0.26, 0.44, d - 0.5, 0.26, 0.5, d + 0.5, wood.map(v => v * 1.3), 1); pl.box(T, -0.255, 0.1, d - 0.3, 0.255, 0.38, d + 0.3, wood.map(v => v * 1.12), 1);
        pl.box(T, -0.17, 0.5, d - 0.41, 0.17, 0.86, d + 0.41, DK, 1);      // koyu iç; üstüne yaprak kartları
        for (let k = 0; k < cards; k++) {      // şimşir ve sardunya: yüzeye yayılmış, dışa eğik kartlar; ışık yüzeyin yönünden gelir
          const top = r() < 0.42, side = Math.floor(r() * 4), u = r() * 2 - 1, v = r(), px = top ? u * 0.2 : side < 2 ? (side ? 0.2 : -0.2) : u * 0.2, pz = d + (top ? (r() * 2 - 1) * 0.45 : side < 2 ? u * 0.45 : (side === 2 ? 0.45 : -0.45)), py = top ? 0.88 + r() * 0.07 : 0.52 + v * 0.36, n = top ? [px * 1.5, 1, (pz - d) * 0.8] : side < 2 ? [side ? 1 : -1, 0.35, 0] : [0, 0.35, side === 2 ? 1 : -1];
          const w = new THREE.Vector3(...n).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), OUT), c = new THREE.Vector3(px, py, pz).applyAxisAngle(new THREE.Vector3(0, 1, 0), OUT).add(new THREE.Vector3(x, 0, z)), t = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).cross(w).normalize(), q = w.clone().multiplyScalar(0.6).add(new THREE.Vector3(r() - 0.5, r() - 0.2, r() - 0.5)).normalize(), bt = q.clone().cross(t).normalize(), z2 = 0.075 + r() * 0.05, g = 0.55 + r() * 0.6, U0 = (top || py > 0.76) && r() < 0.34 ? 0.5 : 0;
          const i = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => lf.v(c.x + (t.x * a + bt.x * b) * z2, c.y + (t.y * a + bt.y * b) * z2, c.z + (t.z * a + bt.z * b) * z2, U0 + (a + 1) / 4, (b + 1) / 2, w.x, w.y, w.z, [g, g, g])); lf.q(...i); } }
      const R = (a, b) => at(sg * e + a, 2.45 + b); blockPolygon(nav, [R(-0.3, -1.6), R(0.3, -1.6), R(0.3, 1.6), R(-0.3, 1.6)], 0.02); }
    const o = new THREE.Mesh(keep(pl.geo()), keep(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62 }))); o.castShadow = o.receiveShadow = true; o.name = 'teras-saksi'; group.add(o);
    const lt = tex(512, 256, (g, w, h) => { g.clearRect(0, 0, w, h); for (let k = 0; k < 2; k++) { for (let i = 0; i < 92; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * 104, x = 128 + k * 256 + Math.cos(a) * d, y = 128 + Math.sin(a) * d, v = r(); g.fillStyle = `hsl(${88 + v * 24},${38 + r() * 20}%,${17 + v * 22}%)`; g.save(); g.translate(x, y); g.rotate(a + r()); g.beginPath(); g.ellipse(0, 0, 19 + r() * 6, 11 + r() * 4, 0, 0, 7); g.fill(); g.strokeStyle = 'rgba(210,230,160,.28)'; g.lineWidth = 2; g.beginPath(); g.moveTo(-14, 0); g.lineTo(14, 0); g.stroke(); g.restore(); }
        if (k) for (let i = 0; i < 26; i++) { const a = r() * 6.283, d = Math.sqrt(r()) * 62, x = 384 + Math.cos(a) * d, y = 128 + Math.sin(a) * d; for (let p = 0; p < 5; p++) { g.fillStyle = `hsl(${352 + r() * 8},${78 + r() * 14}%,${38 + r() * 16}%)`; g.beginPath(); g.ellipse(x + Math.cos(p * 1.257) * 8, y + Math.sin(p * 1.257) * 8, 9, 7, p * 1.257, 0, 7); g.fill(); } g.fillStyle = '#ffd9b0'; g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); } } });
    const l = new THREE.Mesh(keep(lf.geo()), keep(new THREE.MeshStandardMaterial({ map: lt, vertexColors: true, alphaTest: 0.45, side: THREE.DoubleSide, roughness: 0.8 }))); l.castShadow = false; l.receiveShadow = true; l.name = 'teras-yaprak'; group.add(l); }
  { const mt = tex(512, 768, (g, w, h) => { g.fillStyle = '#4a2f1c'; g.fillRect(0, 0, w, h); g.fillStyle = '#1d2320'; g.fillRect(26, 26, w - 52, h - 52); g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#f0ead6'; g.font = `italic 600 58px ${serif}`; g.fillText('Aujourd’hui', w / 2, 92); g.fillStyle = '#e8c87c'; g.fillRect(150, 132, w - 300, 3);
      const L = CAFE.menu.filter(p => CAFE.specials.includes(p.id)).concat(CAFE.menu.filter(p => !CAFE.specials.includes(p.id))).slice(0, 7), eur = v => v.toFixed(2).replace('.', ',') + ' €'; L.forEach((p, i) => { const y = 196 + i * 72; g.textAlign = 'left'; g.fillStyle = i < CAFE.specials.length ? '#ffe9ad' : '#e9e6da'; let s = 34; do { g.font = `500 ${s}px ${serif}`; s--; } while (g.measureText(p.fr).width > 300); g.fillText(p.fr, 52, y); g.textAlign = 'right'; g.font = `500 32px ${serif}`; g.fillText(eur(p.price), w - 50, y); }); }), m = keep(new THREE.MeshStandardMaterial({ map: mt, roughness: 0.85, side: THREE.DoubleSide }));
    const [x, z] = at(-2.25, 2.9), b = new THREE.Group(); for (const sg of [1, -1]) { const o = new THREE.Mesh(keep(new THREE.PlaneGeometry(0.62, 0.95).translate(0, 0.475, 0)), m); o.rotation.set(-0.2 * sg * (sg > 0 ? 1 : 1), sg > 0 ? 0 : Math.PI, 0, 'YXZ'); o.rotation.x = -0.2; o.position.z = sg * 0.2; o.castShadow = true; b.add(o); } b.position.set(x, 0.01, z); b.rotation.y = OUT + 0.25; b.name = 'menu-tahtasi'; group.add(b);
    blockPolygon(nav, [[x - 0.3, z - 0.25], [x + 0.3, z - 0.25], [x + 0.3, z + 0.25], [x - 0.3, z + 0.25]], 0.02); }

  // ---- modeller: cephe (renkleri karttan), masa ve sandalyeler
  const kinds = []; let near = null, far = null, shade = null, dead = false;
  const get = async n => { const t = await loadModel(n); retain(n); if (dead) release(n); else names.push(n); return t; };      // model başka sahnede de kullanılır (kafe salonu): sayaç tutulur
  const paint = p => { const n = p.mat.name, c = /^Wood_Painted/.test(n) ? PAL.facade : /Canvas_Red/.test(n) ? A.bg : /Canvas_Ivory/.test(n) ? A.fg : null; if (!c && !/warm/i.test(n)) return p; const m = keep(p.mat.clone()); if (c) m.color.set(c); if (/warm/i.test(n)) { m.emissive = new THREE.Color(0xffb765); m.emissiveIntensity = 0.05; glowing.push([m, 3.2, 0.05]); } return { ...p, mat: m }; };
  const asGroup = parts => { const g = new THREE.Group(); for (const p of parts) { const o = new THREE.Mesh(p.geo, p.mat); o.matrixAutoUpdate = false; o.matrix.copy(p.m); const gl = /^glass$/i.test(p.mat.name); o.castShadow = !gl && !low; o.receiveShadow = true; if (gl) { o.renderOrder = 3; } o.name = p.name; g.add(o); } return g; };
  // yakın modeller oyuncu yaklaşınca iner, semtin ilk indirmesi küçük kalır: { r: uzaklık (m), go: indirme }
  const late = [], jobs = [], warn = n => e => console.warn('etoile: kafe modeli yüklenemedi:', n, e?.message || e), soon = (r, n, go) => { late.push({ r, go: () => go().catch(warn(n)) }); };
  const furniture = async (name, model, list, o) => {
    const lo = await get(model + '.lo'); if (dead) return; const k = new Kind(group, name, { items: list, levels: [{ geo: keep(bakeFlat(partsOf(lo))), mat: flatMat, d: { low: 45, medium: 80, high: 120 }[quality] || 80 }], shade: !low, shadeR: 30 }); kinds.push(k); k.update(); if (low) return;
    k.lazyNear(quality === 'high' ? 16 : 10, o.cap, async () => { const full = await get(o.full); return dead ? null : partsOf(full); });
  };
  const ready = (async () => {
    const pic = async () => { let t = await new THREE.TextureLoader().loadAsync(new URL('../../../../assets/textures/etoile/vitrin.webp', import.meta.url).href); if (dead) { t.dispose(); return; }
      if (low) { const c = document.createElement('canvas'); c.width = 640; c.height = 726; c.getContext('2d').drawImage(t.image, 0, 0, 640, 726); t.dispose(); t = new THREE.CanvasTexture(c); }
      keep(t); t.colorSpace = THREE.SRGBColorSpace; ru.uPx.value = low ? 640 : 1280; ru.tMap.value = t; };
    await Promise.all([
      pic().catch(warn('vitrin resmi')),
      (async () => { const lo = await get('etoile/kafe_cephesi.lo'); if (dead) return; const o = new THREE.Mesh(keep(bakeFlat(partsOf(lo).filter(p => !/^glass$/i.test(p.mat.name)).map(paint), n => /warm/i.test(n) ? 1 : 0)), flatMat); o.castShadow = !low; o.receiveShadow = true; o.name = 'kafe-cephe-uzak'; far = o; front.add(o);
        if (!low) soon(80, 'kafe_cephesi', async () => { const full = await get('etoile/kafe_cephesi'); if (dead) return; near = asGroup(partsOf(full).map(paint)); near.name = 'kafe-cephe'; near.traverse(m => { m.castShadow = false; }); front.add(near);
        // yakın modelin gölgesini yalın ikiz düşürür: yalnız gölge geçişinde sayılan tek kopya (sekiz çizim yerine bir)
        const sh = shade = new THREE.InstancedMesh(o.geometry, flatMat, 1); sh.setMatrixAt(0, new THREE.Matrix4()); sh.count = 0; sh.castShadow = true; sh.frustumCulled = false; sh.name = 'kafe-golge'; sh.onBeforeShadow = () => { sh.count = near.visible ? 1 : 0; }; sh.onAfterShadow = () => { sh.count = 0; }; keep(sh); front.add(sh); }); })().catch(warn('kafe_cephesi')),
      furniture('teras-masa', 'etoile/teras_masa', tables, { full: 'cafe/masa', cap: 4 }).catch(warn('teras_masa')), furniture('teras-sandalye', 'street/teras_hasir', chairs, { full: 'street/teras_hasir', cap: 6 }).catch(warn('teras_hasir')),
      low ? null : soon(22, 'food', async () => { for (const [i, n, x, z] of [[0, 'food/espresso', -0.12, 0.02], [2, 'food/creme', 0.1, 0.04], [4, 'food/creme', -0.1, 0.05], [4, 'food/kruvasan', 0.13, -0.05], [7, 'food/espresso', 0.12, 0.0]]) { const t = await get(n); if (dead) return; const q = C0.terrace[i], g = asGroup(partsOf(t)), o = (a, b) => [q.x + a * Math.cos(q.rot) + b * Math.sin(q.rot), q.z - a * Math.sin(q.rot) + b * Math.cos(q.rot)], [px, pz] = o(x, z); g.position.set(px, 0.724, pz); g.rotation.y = i * 1.9; g.name = 'teras-ustu'; g.visible = false; g.traverse(m => { m.castShadow = false; }); group.add(g); items.push(g); } }),
    ]);
  })();

  // ---- gece kaldırıma düşen vitrin ışığı
  const pool = tex(128, 128, (g, w, h) => { const a = g.createRadialGradient(w / 2, 0, 4, w / 2, 0, h); a.addColorStop(0, 'rgba(255,255,255,1)'); a.addColorStop(0.5, 'rgba(255,255,255,.36)'); a.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = a; g.fillRect(0, 0, w, h); }), pm = keep(new THREE.MeshBasicMaterial({ map: pool, color: 0xffa95c, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 }));
  { const o = new THREE.Mesh(keep(new THREE.PlaneGeometry(11.5, 7).rotateX(-Math.PI / 2).translate(0, 0.02, 3.5)), pm); o.renderOrder = 5; o.name = 'vitrin-isigi'; front.add(o); }

  const _v = new THREE.Vector3(), inv = new THREE.Matrix4().copy(front.matrixWorld).invert(); let acc = 0;
  inside.onBeforeRender = (r, s, cam) => { ru.uCam.value.copy(_v.setFromMatrixPosition(cam.matrixWorld)).applyMatrix4(inv); ru.uCam.value.z += 0.15 + ZG; };
  const pois = [{ ...C0.poi, to: undefined, n: CAFE.name, x: C0.stand.x, z: C0.stand.z, r: 2.3, data: { to: C0.poi.to } }];
  return {
    group, pois, seats, tables: C0.terrace,
    get ready() { return ready.then(() => Promise.all([...jobs, ...kinds.flatMap(k => k.jobs)])); },      // o ana dek başlamış bütün indirmeler
    update(dt, t, player, night = 0) {
      ru.uN.value = night; pm.opacity = night * 0.55; for (const [m, k, b] of glowing) m.emissiveIntensity = b + night * k; for (const k of kinds) k.update();
      acc += dt; if (!player || acc < 0.12) return; acc = 0; const d = Math.hypot(player.x - P.x, player.z - P.z);
      for (let i = late.length - 1; i >= 0; i--) if (d < late[i].r) jobs.push(late.splice(i, 1)[0].go());
      group.visible = d < 330; if (near && far) { near.visible = d < 46; far.visible = !near.visible; } for (const o of items) o.visible = Math.hypot(o.position.x - player.x, o.position.z - player.z) < 13;
    },
    dispose() { dead = true; for (const k of kinds) k.dispose(); for (const o of trash) o.dispose?.(); for (const n of names) release(n); group.parent?.remove(group); },
  };
}
