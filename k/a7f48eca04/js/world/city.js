// A city district built from a file made by tools/build_district.py: the real street plan, building footprints and
// heights (© OpenStreetMap contributors, Overture Maps Foundation, ODbL). What the data does not say is generated:
// window and door tiles, brick colours, gable shapes, roof pitches. Metres, +x east, +z south, y up.
import * as THREE from '../three.js';
import { makeFacadeArray, makeGroundTextures, LAYER as L, CORNICE_BAND, BAND, ROAD_TILE, TRIM, IRON, DORMER_AT } from './city_tex.js';
import { addProps } from './city_props.js';
import { addLife } from './city_life.js';
import { makeWater } from './city_water.js';
import { addTraffic } from './city_traffic.js';
import { addPeople } from './city_people.js';
import { part, merge } from './city_props.js';
import { CITY, placeName } from '../data/cities.js';
import { makeHeights, densify, bridgeDeck, bridgeSides, makeNightLights, makeField } from './city_bridges.js';
import { rng } from '../core/util.js';

const Q = 0.1, CH = 128, UP = [0, 1, 0];
// what only one district has (a monument, an underpass): a module that gets the building context and may add to it      [px:etoile]
const EXTRAS = { par_etoile: () => import('./etoile.js') };
const STYLE = {
  ams: {
    brick: [[0x7a3b2e, 18], [0x6b4a3a, 14], [0x4f3230, 12], [0x8c4433, 12], [0x70402f, 12], [0x9c7a4f, 5], [0x2c2a2b, 7], [0xd8d0bf, 6], [0x5c3a33, 8], [0x834a36, 6]],
    apt: [[0x8a5a44, 3], [0x9c7a4f, 2], [0x6b4a3a, 2], [0xa88d6d, 1]],
    plaster: [0xe4dccb, 0xd9d2c4, 0xcfc7b6, 0xbfb8aa], stone: 0xb9ab8f, landmarkBrick: 0x8a4a38, church: 0x6e4536,
    boat: [0x2e4a5a, 0x5a3a2e, 0x3a5a3e, 0x7a2e2e, 0xd8d0bf, 0x2c2a2b, 0x1f4a6a],
    roofTile: [0x3a3d42, 0x34363a, 0x45474b, 0x9a4a35, 0x8a4230], roofFlat: 0x5b5d60, zinc: 0x7c8288, copper: 0x6fa594, slate: 0x4a4f57,
    quay: 0x5a4038, water: 0x1d2a26, gables: true, waterY: -1.0, pave: 'klinker', dormer: 0.1, recess: 0.07, flush: true, dirt: 0.8,
  },
  // Copenhagen: painted plaster in ochre, red, white and grey-blue, red tiles, dark glazed mansards on the big blocks, granite quays
  cph: {
    wall: 'plaster', uniform: true, door: '#2c3f58', fh: 3.3, bay: 2.1, mansard: 0x3c3f44,
    brick: [[0xcfa85e, 14], [0xb9563e, 11], [0xdcb970, 9], [0xe9e3d3, 12], [0xa3b5bf, 7], [0xcc7d60, 8], [0x8f938e, 5], [0xd3c7ab, 10], [0x7393a3, 4], [0xacb38e, 4], [0x8a4634, 6], [0xe2cf9a, 6]],
    apt: [[0xd3c7ab, 3], [0xbcac8d, 2], [0xb0685c, 2], [0xd2cab9, 2], [0xc9a45c, 2]],
    plaster: [0xe6dfcf, 0xdad3c5, 0xd0c8b7, 0xc4bcad], stone: 0xb9b2a3, landmarkBrick: 0x8f4a36, church: 0x8e5a44,
    boat: [0x3a2a20, 0x5a3a2e, 0x2e3a44, 0x6a2e28, 0x243a2e, 0x2c2a2b, 0x4a3524],
    roofTile: [0xa5553c, 0x9a4c36, 0x8e4632, 0xb05e42, 0x45474b], roofFlat: 0x5b5d60, zinc: 0x7c8288, copper: 0x6fa594, slate: 0x4a4f57,
    quay: 0x77756f, water: 0x1b2a33, gables: false, waterY: -1.3, pave: 'slab', side: 'setts', dormer: 0.5, stack: [0x8a4634, 0xb9563e, 0xd3c7ab], recess: 0.07, flush: true, dirt: 0.5,
    paving: [[126, 124, 120], [112, 111, 108], [136, 133, 127], [104, 104, 104], [120, 116, 110]],
  },
  // Brussels: narrow plastered houses with stepped and curved gables in the old centre, slate mansards on the boulevard blocks
  bru: {
    wall: 'plaster', uniform: true, door: '#3a2a24', fh: 3.3, bay: 2.0, mansard: 0x4c525b,
    brick: [[0xe6dfcf, 16], [0xd9d0bb, 14], [0xcfc5ad, 10], [0xbfb7a6, 8], [0xa8a29a, 6], [0x9a5a44, 8], [0x84503e, 6], [0xd8c49a, 6], [0xc7b79b, 8], [0xb9a47e, 5]],
    apt: [[0xd9d0bb, 3], [0xcfc5ad, 2], [0xbfb7a6, 2], [0xa9866a, 1]],
    plaster: [0xe8e1d1, 0xdcd4c4, 0xd0c8b6, 0xc2baab], stone: 0xc9bea5, landmarkBrick: 0x8c5540, church: 0xbfb49b,
    boat: [0x2e4a5a, 0x5a3a2e], roofTile: [0x4a4f57, 0x545a62, 0x3f444b, 0x8a4a38, 0x7e4434], roofFlat: 0x5b5d60, zinc: 0x7c8288, copper: 0x6fa594, slate: 0x4a4f57,
    quay: 0x77746c, water: 0x25312c, gables: true, waterY: -1.5, pave: 'cobble', side: 'setts', dormer: 0.2, stack: [0x9a5a44, 0xd9d0bb, 0x84503e], recess: 0.12, flush: true, dirt: 0.6,
    paving: [[118, 114, 108], [104, 102, 98], [128, 123, 115], [98, 97, 96], [112, 106, 98]],
  },
  // Berlin: plaster and sandstone blocks in cream and grey, flat roofs
  ber: {
    wall: 'plaster', uniform: true, door: '#3b3a36', fh: 3.5, bay: 2.3,
    brick: [[0xddd4bd, 14], [0xd0c8b5, 12], [0xc2bcad, 10], [0xe5dfce, 10], [0xbcad8f, 8], [0xcebc9f, 8], [0x9fa2a1, 6], [0xdccca6, 6], [0xaeb5b8, 5], [0xc9b08c, 4]],
    apt: [[0xd0c8b5, 3], [0xc2bcad, 2], [0xbcad8f, 2], [0xaeb5b8, 1]],
    plaster: [0xe6e0d0, 0xd9d3c5, 0xcdc7b8, 0xbfbaad], stone: 0xc4b89c, landmarkBrick: 0x9a5a40, church: 0xb7aa8e,
    boat: [0x2e4a5a, 0xd8d0bf, 0x2c2a2b], roofTile: [0x6f4c40, 0x5e6165, 0x4d5055, 0x7a5244], roofFlat: 0x57595c, zinc: 0x7c8288, copper: 0x6fa594, slate: 0x4a4f57,
    quay: 0x7d7a72, water: 0x25322d, gables: false, waterY: -1.8, pave: 'mosaic', side: 'asphalt', dormer: 0.25, stack: [0xc2bcad, 0x9a5a40, 0xbcad8f], recess: 0.18, dirt: 0.65,
    paving: [[132, 130, 126], [118, 117, 114], [142, 139, 133], [110, 110, 110], [126, 122, 116]],
  },
  // Paris: cut limestone, the storeys of the great boulevards (see storeys()), balconies with iron rails, grey zinc mansards, pale quay walls high above the Seine
  par: {
    wall: 'stone', uniform: true, door: '#26405c', fh: 3.4, bay: 2.8, mansard: 0x8b949c, mansard2: 0x525a63, roofLayer: 'metal',
    brick: [[0xe2dac7, 18], [0xd8cfbb, 18], [0xcec4ae, 14], [0xc4baa5, 9], [0xe8e2d4, 10], [0xb9af9c, 6], [0xddcfb2, 9]],
    apt: [[0xe2dac7, 3], [0xd8cfbb, 3], [0xcec4ae, 2], [0xe8e2d4, 2], [0xc4baa5, 1]],
    plaster: [0xe8e0cc, 0xdfd6c0, 0xd6cdb6, 0xcdc4ae], stone: 0xdbd2be, landmarkBrick: 0xb89878, church: 0xcdbf9f,
    boat: [0x24364a, 0x2c2a2b, 0x4a2e28, 0xd8d0bf, 0x1f4a3a], roofTile: [0x878f97, 0x7c858d, 0x90979e], roofFlat: 0x7f868d, zinc: 0x8d959d, copper: 0x6fa594, slate: 0x4f5660,
    quay: 0xb9ad90, water: 0x2f3a31, gables: false, waterY: -3.2, pave: 'asphalt', side: 'asphalt', dormer: 0, stack: [0xddd6c8, 0xcfc6b6, 0xc6b49e],
    paving: [[138, 134, 126], [124, 121, 115], [148, 143, 134], [116, 114, 110], [132, 126, 116]],
  },
};
const GABLES = [[L.GABLE_SPOUT, 1.12], [L.GABLE_SPOUT, 1.12], [L.GABLE_NECK, 1.55], [L.GABLE_BELL, 1.42], [L.GABLE_STEP, 1.08]];
// bits of the third aInfo byte: what kind of surface a face is (the cornice kind, 0..7, sits in bits 2..4)
const F_WALL = 1, F_ROOF = 2, F_GROUND = 32, F_EAVE = 64, F_SHOP = 128;
const SIGN = { cafe: ['#1f3a2c', '#ead9a6'], food: ['#5a1f1f', '#f3e6c8'], bar: ['#2a2118', '#e8b24a'], hotel: ['#14233d', '#ffffff'], shop: ['#1c1c1e', '#ffffff'], market: ['#0d4a8a', '#ffffff'], sight: ['#6b1f2a', '#f2e9d0'], rental: ['#c85a14', '#ffffff'], station: ['#ffcc00', '#101010'] };

const tints = new Map();
function tint(hex) { let t = tints.get(hex); if (!t) { const c = new THREE.Color(hex); t = [Math.sqrt(c.r) * 255, Math.sqrt(c.g) * 255, Math.sqrt(c.b) * 255]; tints.set(hex, t); } return t; }
function pickW(list, seed) { let tot = 0; for (const e of list) tot += e[1]; let k = (seed * 7919) % tot; for (const e of list) { if (k < e[1]) return e[0]; k -= e[1]; } return list[0][0]; }

/** Vertex store for everything drawn with the facade material. */
class Batch {
  /**
   * map: the facade texture's `map`: where each layer lies in it.
   * While `small` is 0.5 (walls that cast no shadow), 1 (things on roofs) or 2 (what sticks out of a front), faces go to the end of the
   * index list, in that order: the mesh can then be drawn without them, into the shadow map or from far away (userData: how many indices
   * cast a shadow, how many the big things take, how many with the small ones, how many in all).
   */
  constructor(map = null) { this.map = map; this.pos = this.nor = this.uv = this.tile = this.info = this.tint = null; this.idx = []; this.thin = []; this.fine = []; this.relief = []; this.small = 0; this.n = this.cap = 0; }
  grow() {
    const cap = this.cap = this.cap * 2 || 512, more = (a, T, k) => { const b = new T(cap * k); if (a) b.set(a); return b; };
    this.pos = more(this.pos, Float32Array, 3); this.nor = more(this.nor, Int8Array, 3); this.uv = more(this.uv, Float32Array, 2); this.tile = more(this.tile, Uint8Array, 4); this.info = more(this.info, Uint8Array, 4); this.tint = more(this.tint, Uint8Array, 3);
  }
  vert(p, nx, ny, nz, uv, T, I, C, k) {
    if (this.n === this.cap) this.grow();
    const n = this.n, m = this.map, a = n * 3, b = n * 4, { pos, nor, uv: U, tile, info, tint: tn } = this;
    pos[a] = p[0]; pos[a + 1] = p[1]; pos[a + 2] = p[2]; nor[a] = nx * 127; nor[a + 1] = ny * 127; nor[a + 2] = nz * 127; tn[a] = C[0]; tn[a + 1] = C[1]; tn[a + 2] = C[2]; U[n * 2] = uv[0]; U[n * 2 + 1] = uv[1];
    tile[b] = m ? m[T[0]] : T[0]; tile[b + 1] = m ? m[T[1]] : T[1]; tile[b + 2] = T[2]; tile[b + 3] = T[3]; info[b] = I[0]; info[b + 1] = k === undefined ? I[1] : k; info[b + 2] = I[2]; info[b + 3] = I[3] === undefined ? 255 : I[3];
    return this.n++;
  }
  /**
   * p: corner points in order around the face (3 or 4); the winding is fixed so that it looks towards `want`.
   * I: [storeys | slope length in dm, bays, F_* bits, how open the view from the wall is (0..255)]; K: the second value per corner (roofs: 0 eaves .. 255 ridge).
   */
  face(p, uv, want, T, I, C, K) {
    const a = p[0], b = p[1], d = p[p.length - 1];
    let nx = (b[1] - a[1]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[1] - a[1]), ny = (b[2] - a[2]) * (d[0] - a[0]) - (b[0] - a[0]) * (d[2] - a[2]), nz = (b[0] - a[0]) * (d[1] - a[1]) - (b[1] - a[1]) * (d[0] - a[0]);
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-9) { nx = want[0]; ny = want[1]; nz = want[2]; } else { nx /= l; ny /= l; nz /= l; }
    const flip = nx * want[0] + ny * want[1] + nz * want[2] < 0; if (flip) { nx = -nx; ny = -ny; nz = -nz; }
    const i0 = this.n; for (let k = 0; k < p.length; k++) this.vert(p[k], nx, ny, nz, uv[k], T, I, C, K ? K[k] : undefined);
    const ix = this.small === 2 ? this.relief : this.small === 1 ? this.fine : this.small ? this.thin : this.idx;
    if (p.length === 3) { if (flip) ix.push(i0, i0 + 2, i0 + 1); else ix.push(i0, i0 + 1, i0 + 2); }
    else if (flip) ix.push(i0, i0 + 3, i0 + 2, i0, i0 + 2, i0 + 1); else ix.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
  mesh(mat, shadow = true) {
    if (!this.n) return null;
    const g = new THREE.BufferGeometry(), put = (name, a, k, norm) => g.setAttribute(name, new THREE.BufferAttribute(a.slice(0, this.n * k), k, norm));
    put('position', this.pos, 3); put('normal', this.nor, 3, true); put('uv', this.uv, 2); put('aTile', this.tile, 4); put('aInfo', this.info, 4); put('aTint', this.tint, 3, true);
    const cast = this.idx.length, coarse = cast + this.thin.length, fine = coarse + this.fine.length, all = fine - cast + this.relief.length ? this.idx.concat(this.thin, this.fine, this.relief) : this.idx;
    g.setIndex(new THREE.BufferAttribute(this.n > 65535 ? new Uint32Array(all) : new Uint16Array(all), 1));
    g.computeBoundingSphere();
    const m = new THREE.Mesh(g, mat); m.castShadow = shadow; m.receiveShadow = true; m.matrixAutoUpdate = false; Object.assign(m.userData, { cast, coarse, fine, all: all.length });
    this.pos = this.nor = this.uv = this.tile = this.info = this.tint = this.idx = this.thin = this.fine = this.relief = null;
    return m;
  }
}

/**
 * The storeys of a Paris apartment house of nF floors (4 or more), measured from the pavement in mean storeys: a high ground floor,
 * from six floors on a low mezzanine over it, the noble floor with its long balcony, the plain floors, the top floor with a second
 * balcony. The facade shader holds the same numbers (FAC_HAUS); the ironwork and stonework that stick out are placed with them.
 */
function storeys(nF) {
  const tall = nF > 5, noble = tall ? 2 : 1, b1 = tall ? 1.3 : 1.24, b2 = tall ? 2.17 : 1.24, b3 = b2 + 1.07, k = (nF - b3) / (nF - noble - 1);
  return { ground: b1, noble: b2, top: b3 + (nF - 2 - noble) * k };
}
/** What sticks out of such a house, in metres: the two balconies, the cornice, the slab under a railing, the railing over it, the face of the cornice. */
const OUT = { noble: 0.78, top: 0.56, cornice: 0.52, slab: 0.17, rail: 0.95, face: 0.36 };
/** Paint for what the tiles show in pale wood: house doors, shop fronts, shutters. Eight of each. */
const PAINT = ['#24402f', '#1f2f4a', '#1b1c1e', '#4d2022', '#6d4828', '#5d6a61', '#2c4a6e', '#234b4c',
  '#21402f', '#1f2d47', '#1d1d1f', '#5e2227', '#d6ccb6', '#6b4a2e', '#33565f', '#8a8272',
  '#dddbd4', '#c9ccc8', '#b4bab7', '#d2cdbf', '#98a29e', '#e3e0d8', '#a9afb2', '#7f8a90'];

/**
 * The material of everything in a Batch. `rich` ('medium' and 'high') adds what makes a wall read as a wall: windows that lie back
 * in it, glass that mirrors the sky with a room behind it, dirt and soft dark where sky light does not reach, cornices, ridge and
 * gutter lines. Without it the shader does what it did before, and costs the same. A rich material carries both sets of defines
 * (userData.rich, userData.plain): on 'low', chosen while standing in a district that was built for more, its walls are drawn plain.
 * F: the result of makeFacadeArray. style: the city. far: draw the long balconies flat on the wall, for walls whose real ones are not drawn.
 */
function facadeMaterial(F, detail, U, cut, rich, style, far = 0) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0, side: cut ? THREE.DoubleSide : THREE.FrontSide });
  const at = l => F.map[l].toFixed(1), paris = style.wall === 'stone', D = m.defines = {};
  if (cut) D.FAC_CUT = 1;
  if (paris) { D.FAC_HAUS = at(L.H_NOBLE); D.FAC_DOOR = at(L.DOOR); }
  // FAC_FULL: the full set of tiles (unpainted wood; cornices and ironwork on tiles of their own). FAC_RICH: with the light on them worked out in full
  if (rich) Object.assign(D, { FAC_FULL: 1, FAC_RICH: 1, FAC_CORNICE: at(L.CORNICE), FAC_GOODS: at(L.GOODS_A), FAC_SHOP: at(L.SHOP), FAC_SHOPB: at(L.SHOP_B), FAC_DOORS: at(L.DOOR), FAC_BAY: (1 / (style.bay || 1.95)).toFixed(4), FAC_FH: (style.fh || 3.2).toFixed(2), FAC_DIRT: (style.dirt || 1).toFixed(2) });
  if (rich && style.mansard) D.FAC_MANS = 1;
  if (rich) { D.FAC_FLAT = at(L.GROUND); D.FAC_FLATB = at(paris ? L.GROUND_B : L.APT_G); }
  if (rich && paris) Object.assign(D, { FAC_IRON: at(L.IRON), FAC_OLD: at(L.OLD), FAC_DOORB: at(L.DOOR_B) });
  m.onBeforeCompile = sh => {
    sh.uniforms.uFac = { value: F.tex }; sh.uniforms.uDet = { value: detail }; sh.uniforms.uNight = U.uNight;
    if (rich) { sh.uniforms.uHole = { value: F.holes }; sh.uniforms.uFar = { value: far }; sh.uniforms.uPaint = { value: PAINT.map(c => new THREE.Color(c)) }; }
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aTile; attribute vec4 aInfo; attribute vec3 aTint;
varying vec2 vFuv; varying vec4 vTile; varying vec4 vInfo; varying vec3 vTint;
#ifdef FAC_RICH
varying vec3 vWP; varying vec3 vWN;
#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vFuv = uv; vTile = aTile; vInfo = aInfo; vTint = aTint * aTint;
#ifdef FAC_RICH
vWP = ( modelMatrix * vec4( position, 1.0 ) ).xyz; vWN = mat3( modelMatrix ) * normal;
#endif`);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform highp sampler2DArray uFac; uniform sampler2D uDet; uniform float uNight;
varying vec2 vFuv; varying vec4 vTile; varying vec4 vInfo; varying vec3 vTint;
float fGlass = 0.0; vec3 fGlow = vec3( 0.0 );
#ifdef FAC_RICH
uniform float uFar; varying vec3 vWP; varying vec3 vWN;
float fAO = 1.0; vec3 fPane = vec3( 0.0 ); vec3 fRoomL = vec3( 0.0 ); float fOpenV = 1.0; float fSun = 1.0; vec4 fTurn = vec4( 0.0 );
#endif
#ifdef FAC_FULL
uniform highp sampler2D uHole; uniform vec3 uPaint[ 24 ];
// 1 inside the opening o (left, foot, right, head; the head an arch of height a), 0 on the wall, over the width w
float inHole( vec2 p, vec4 o, float a, vec2 w ) {
	float t = ( p.x * 2.0 - o.x - o.z ) / ( o.z - o.x );
	vec2 lo = clamp( ( p - o.xy ) / w + 0.5, 0.0, 1.0 ), hi = clamp( ( vec2( o.z, o.w - a * ( 1.0 - sqrt( max( 1.0 - t * t, 0.0 ) ) ) ) - p ) / w + 0.5, 0.0, 1.0 );
	return lo.x * lo.y * hi.x * hi.y;
}
#endif
float h21( vec2 p ) { p = fract( p * vec2( 123.34, 456.21 ) ); p += dot( p, p + 45.32 ); return fract( p.x * p.y ); }`)
      .replace('#include <map_fragment>', `
float fFlag = floor( vInfo.z + 0.5 ), fSeed = floor( vTile.z + 0.5 );      // an interpolated attribute is not exactly constant, and the hash would show it
float fWall = mod( fFlag, 2.0 ), fGround = step( 31.5, mod( fFlag, 64.0 ) );
vec2 fUV = vFuv; float fTall = 1.0;             // where on the wall, in bays and storeys; how high the storey is here, in mean storeys
#ifdef FAC_HAUS
float fNoble = 0.0; vec2 fBal = vec2( - 99.0 );      // number of the noble floor; the feet of the two long balconies, in mean storeys (see storeys())
if ( fWall > 0.5 && abs( vTile.x - FAC_HAUS ) < 0.5 ) {
	float n = vInfo.x, v = vFuv.y, tall = step( 5.5, n ), b1 = 1.24 + 0.06 * tall, b2 = 1.24 + 0.93 * tall, b3 = b2 + 1.07;
	fNoble = 1.0 + tall; float k = ( n - b3 ) / ( n - fNoble - 1.0 ); fBal = vec2( b2, n > 4.5 ? b3 + ( n - 2.0 - fNoble ) * k : - 99.0 );
	if ( v < b1 ) { fTall = b1; fUV.y = v / b1; } else if ( v < b2 ) { fTall = 0.87; fUV.y = 1.0 + ( v - b1 ) / 0.87; }
	else if ( v < b3 ) { fTall = 1.07; fUV.y = fNoble + ( v - b2 ) / 1.07; } else if ( v < n ) { fTall = k; fUV.y = fNoble + 1.0 + ( v - b3 ) / k; }
}
#endif
vec2 fCell = floor( fUV ), fP = fUV - fCell;
float fLayer = fCell.y < 0.5 ? vTile.y : vTile.x, fShop = step( 127.5, fFlag ) * ( 1.0 - step( 0.5, fCell.y ) ), fDoor = fCell.y < 0.5 && abs( fCell.x - vTile.w ) < 0.5 ? 1.0 : 0.0;
fLayer += fDoor;
#ifdef FAC_HAUS
if ( fNoble > 0.5 ) {
	if ( fCell.y > 0.5 ) fLayer = FAC_HAUS + ( fCell.y < fNoble - 0.5 ? 2.0 : fCell.y < fNoble + 0.5 ? 0.0 : fCell.y > vInfo.x - 1.5 ? 1.0 : 3.0
	#ifdef FAC_FULL
		+ step( 0.5, fract( fSeed * 0.5 ) )
	#endif
	);
	else if ( fShop > 0.5 && vInfo.y > 4.5 && abs( fCell.x - ( fract( fSeed * 0.5 ) < 0.25 ? 0.0 : floor( vInfo.y - 0.5 ) ) ) < 0.5 ) { fLayer = FAC_DOOR; fShop = 0.0; fDoor = 1.0; }      // the way up to the flats, beside the shop
}
#endif
#ifdef FAC_FULL
float fTopD = vInfo.x - vFuv.y;                                             // storeys down from the top of the wall
float fCorn = mod( floor( fFlag * 0.25 ), 8.0 ), fBand = fCorn > 0.5 && fTopD <= 0.0 ? 1.0 : 0.0;
if ( fBand > 0.5 ) fLayer = FAC_CORNICE + fCorn - 1.0;       // the band above the top storey
#endif
fLayer = floor( fLayer + 0.5 );
#ifdef FAC_RICH
vec2 fDx = dFdx( fUV ), fDy = dFdy( fUV ), fPx = abs( fDx ) + abs( fDy ) + 1e-5;      // how much of a tile one pixel covers
vec3 fV = normalize( vWP - cameraPosition ), fNw = normalize( vWN );
if ( ! gl_FrontFacing ) fNw = - fNw;
vec3 fTn = normalize( vec3( fNw.z, 0.0, - fNw.x ) + vec3( 1e-4, 0.0, 0.0 ) ), fBn = cross( fNw, fTn );      // along the wall and up it
vec3 fRay = vec3( dot( fV, fTn ), dot( fV, fBn ), max( - dot( fV, fNw ), 0.04 ) );
float fMean = fGround > 0.5 && vFuv.y > 0.5 ? clamp( vWP.y / vFuv.y, 2.4, 6.0 ) : FAC_FH;      // metres of wall per mean storey
vec2 fPerM = vec2( FAC_BAY, 1.0 / ( fMean * fTall ) );                        // tiles per metre
#ifdef FAC_MANS
if ( uFar < 0.5 && abs( vTile.w - 254.0 ) < 0.5 ) fUV.x = fCell.x + mod( fP.x, 0.16667 );      // a mansard with real dormers before it: seams only, not the dormers painted on the tile
#endif
vec4 ft = textureGrad( uFac, vec3( fUV, fLayer ), fDx, fDy );
// A window does not lie in the face of the wall but some way back in it. Where the tile has an opening the sight line goes on to that
// depth: it meets the window there, or on its way one of the four sides of the opening.
vec4 fHo = texelFetch( uHole, ivec2( 0, int( fLayer ) ), 0 ), fHd = texelFetch( uHole, ivec2( 1, int( fLayer ) ), 0 );
float fIn = 0.0, fRev = 0.0; vec2 fQ = fP, fHit = vec2( 0.0 ); float fDeep = 0.0, fLost = 0.0;
if ( fWall * fHd.x > 0.0 ) {
	fIn = inHole( fP, fHo, fHd.y, fPx );
	float near = 1.0 - smoothstep( 0.05, 0.12, max( fPx.x, fPx.y * 0.7 ) ), dep = fHd.x * near;      // further away the window is drawn flat..
	fRev = clamp( abs( fRay.x ) / fRay.z * fHd.x * FAC_BAY / ( fHo.z - fHo.x ), 0.0, 1.0 ) * ( 1.0 - near );      // ..with as much stone in it as the side of the opening would hide
	vec4 side = fHd.w > 0.5 ? vec4( 0.66, 0.65, 0.6, 0.65 ) : vec4( vec3( 0.72 ), 0.35 );      // the sides of the opening: painted wood, or the wall going round the corner
	ft = mix( ft, side, fIn * fRev );
	fLost = fHd.x - dep; fTurn = vec4( fTn * - sign( fRay.x ), fIn * fRev );      // light and shadow go by the real depth all the same: a front keeps its contrast across a square
	if ( fIn * dep > 0.0 ) {
		vec2 st = fRay.xy / fRay.z * dep * fPerM; fQ = fP + st;
		float t = ( clamp( fQ.x, fHo.x, fHo.z ) * 2.0 - fHo.x - fHo.z ) / ( fHo.z - fHo.x );
		vec2 to = vec2( st.x > 0.0 ? fHo.z : fHo.x, st.y > 0.0 ? fHo.w - fHd.y * ( 1.0 - sqrt( max( 1.0 - t * t, 0.0 ) ) ) : fHo.y ) - fP;
		vec2 tv = vec2( abs( st.x ) > 1e-5 ? to.x / st.x : 1e3, abs( st.y ) > 1e-5 ? to.y / st.y : 1e3 );
		float th = clamp( min( tv.x, tv.y ), 0.0, 1.0 );
		fRev = max( fRev, 1.0 - inHole( fQ, fHo, fHd.y, fPx ) ); fDeep = dep * th; fHit = fP + st * th;
		fTurn = vec4( tv.x < tv.y ? fTn * - sign( st.x ) : fBn * - sign( st.y ), fIn * fRev );      // the way that side faces
		vec2 e = min( fPx * 0.6, ( fHo.zw - fHo.xy ) * 0.5 );
		ft = mix( ft, mix( textureGrad( uFac, vec3( clamp( fQ, fHo.xy + e, fHo.zw - e ), fLayer ), fDx, fDy ), side, fRev ), fIn );
	}
}
#else
vec4 ft = texture( uFac, vec3( fUV, fLayer ) );
#endif
#ifdef FAC_CUT
if ( ft.a < 0.15 ) discard;
#endif
float fTintW = clamp( ( 0.65 - ft.a ) * 3.3333, 0.0, 1.0 );                  // see city_tex.js for what alpha means
fGlass = clamp( ( ft.a - 0.65 ) * 2.8571, 0.0, 1.0 );
float fH = h21( fCell + fSeed * 0.37 );
vec3 fc = ft.rgb * mix( vec3( 1.0 ), vTint, fTintW );
#ifdef FAC_FULL
// wood is drawn pale on the tiles and gets its paint here, a colour of its own on every house
float fKind = fShop > 0.5 ? ( abs( fLayer - FAC_SHOP - fDoor ) < 0.5 || abs( fLayer - FAC_SHOPB - fDoor ) < 0.5 ? 1.0 : - 1.0 ) : fDoor * ( abs( fLayer - FAC_DOORS ) < 0.5 ? 1.0 : 0.0 ) - 1.0;
#ifdef FAC_HAUS
if ( fDoor > 0.5 && fShop < 0.5 && abs( fLayer - FAC_DOORB ) < 0.5 ) fKind = 0.0;
if ( abs( fLayer - FAC_OLD ) < 0.5 && fWall > 0.5 ) fKind = 2.0;
#endif
if ( fKind > - 0.5 ) {
	float hi = max( ft.r, max( ft.g, ft.b ) ), lo = min( ft.r, min( ft.g, ft.b ) );
	float pale = clamp( 1.0 - abs( ft.a - 0.65 ) * 8.0, 0.0, 1.0 ) * ( 1.0 - smoothstep( 0.13, 0.17, ( hi - lo ) / hi ) ) * step( 0.03, fP.y );
	if ( fKind < 0.5 ) {        // a door: the wood within its opening, not the stone round it
		#ifndef FAC_RICH
		vec4 fHo = texelFetch( uHole, ivec2( 0, int( fLayer ) ), 0 ), fHd = texelFetch( uHole, ivec2( 1, int( fLayer ) ), 0 ); vec2 fPx = vec2( 0.006 );
		#endif
		pale *= inHole( fP, fHo, fHd.y, fPx );
		#ifndef FAC_HAUS
		pale *= step( 0.236, fP.x ) * step( fP.x, 0.764 ) * step( fP.y, 0.756 );
		#endif
	}
	fc = mix( fc, fc * uPaint[ int( fKind * 8.0 + 7.99 * h21( vec2( fSeed * 0.37 + fKind, 2.7 ) ) ) ] * 1.4, pale );
}
#endif
#ifdef FAC_RICH
float fGrain = texture2D( uDet, vFuv * vec2( 3.0, 5.0 ) ).r;
float fCloud = texture2D( uDet, vFuv * vec2( 0.115, 0.17 ) + fSeed * vec2( 0.371, 0.613 ) ).g;      // patches some metres across, different on every house
float fStreak = texture2D( uDet, vec2( vFuv.x * 0.27 + fSeed * 0.173, vFuv.y * 0.5 ) ).b;           // what the rain leaves on its way down
float fSoft = FAC_DIRT * ( 1.0 - fGlass ) * mix( 0.45, 1.0, fTintW );      // how much weather shows: all of it on the wall, less on paint and dressed stone, none on glass
fc *= mix( 1.0, 0.86 + 0.28 * fGrain, fTintW );
fc *= 1.0 + fSoft * ( ( fCloud - 0.5 ) * 0.42 - fStreak * 0.3 * smoothstep( 0.25, 0.75, fCloud ) );
float fOpen = vInfo.w / 255.0, fUp = clamp( vFuv.y / max( vInfo.x, 1.0 ), 0.0, 1.0 );                // how much sky the wall sees; 0 at its foot .. 1 at its top
if ( mod( floor( fFlag * 0.5 ), 2.0 ) < 0.5 ) {
	float fUnder = step( 63.5, mod( fFlag, 128.0 ) ) * ( 1.0 - smoothstep( 0.0, 0.22, fTopD ) );      // close under the eaves
	float fFoot = fGround * ( 1.0 - smoothstep( 0.0, 0.14 + 0.2 * fCloud, vFuv.y ) );                  // splash and dirt above the pavement
	fc = mix( fc, fc * vec3( 0.6, 0.585, 0.56 ), fSoft * ( fFoot * 0.6 + fUnder * 0.3 ) );
	fAO = ( 1.0 - 0.5 * fGround * ( 1.0 - smoothstep( 0.0, 0.4, vFuv.y ) ) ) * mix( 0.64 + 0.36 * fOpen, 1.0, fUp * fUp ) * ( 1.0 - 0.45 * fUnder );
} else {
	float fSl = vInfo.x * 0.1, fRt = vInfo.y / 255.0;                 // length of the slope in metres; 0 at the eaves .. 1 at the ridge
	if ( fSl > 0.05 ) {
		float fDe = fRt * fSl, fDr = ( 1.0 - fRt ) * fSl;
		fc = mix( fc, fc * vec3( 0.66, 0.7, 0.45 ), 0.55 * ( 1.0 - smoothstep( 0.1, 1.1, fDe ) ) * smoothstep( 0.4, 0.75, fCloud ) );      // moss above the gutter
		fc *= 1.0 - 0.5 * ( 1.0 - smoothstep( 0.03, 0.13, fDe ) );                                                              // the gutter
		fc = mix( fc, fc * ( 0.6 + 0.22 * step( 0.12, fract( vFuv.x * 4.0 ) ) ), 1.0 - smoothstep( 0.12, 0.17, fDr ) );        // ridge tiles
	} else fc *= 1.0 - 0.2 * smoothstep( 0.55, 0.8, fCloud );           // a flat roof: where puddles stand
}
fAO *= mix( 1.0, 0.86 - 0.42 * ( fDeep + fLost * ( 1.0 - 0.5 * fRev ) ) / max( fHd.x, 0.01 ), fIn * ( 0.45 + 0.55 * fRev ) );      // less sky the deeper in the opening
// the shadow of the sun: from the edge of the opening on the window in it, from balconies and cornice on the wall below them
#if NUM_DIR_LIGHTS > 0
vec3 fSd = inverseTransformDirection( directionalLights[ 0 ].direction, viewMatrix ); fSd = vec3( dot( fSd, fTn ), dot( fSd, fBn ), dot( fSd, fNw ) );
#else
vec3 fSd = vec3( 0.0, 1.0, 0.0 );
#endif
if ( fWall > 0.5 ) {
	vec2 fSl2 = fSd.xy / max( fSd.z, 0.03 );
	if ( fDeep > 0.001 ) fSun = mix( 1.0, step( 0.03, fSd.z ) * inHole( fHit + fSl2 * fDeep * fPerM, fHo, fHd.y, fPx + 0.014 ), fIn );
	if ( fLost > 0.001 ) { vec2 lit = max( 1.0 - abs( fSl2 ) * fLost * fPerM / ( fHo.zw - fHo.xy ), 0.0 ); fSun *= mix( 1.0, lit.x * lit.y, fIn * ( 1.0 - fRev ) ); }      // drawn flat: the mean of that shadow
	#ifdef FAC_HAUS
	if ( fNoble > 0.5 ) {
		vec3 up = ( vec3( fBal, vInfo.x + ${CORNICE_BAND} ) - vFuv.y ) * fMean - vec3( ${OUT.slab}, ${OUT.slab}, ${OUT.face} ), over = step( 0.0, up );      // metres up to the underside of each
		vec3 sh = over * ( 1.0 - smoothstep( - 0.03, 0.05, up - vec3( ${OUT.noble}, ${OUT.top}, ${OUT.cornice} ) * max( fSl2.y, 0.0 ) ) ), dk = over * exp( - up * 1.7 );
		fSun *= 1.0 - max( sh.x, max( sh.y, sh.z ) );
		fAO *= 1.0 - 0.5 * max( dk.x, max( dk.y, dk.z ) );
	}
	#endif
}
#ifdef FAC_HAUS
if ( fNoble > 0.5 && fBand < 0.5 ) {
	// where two houses meet: a joint, and beside it on every other house a zinc downpipe
	float x = vFuv.x / FAC_BAY, e = min( x, vInfo.y / FAC_BAY - x ), w = fPx.x / FAC_BAY;      // metres from the left end of the front, and from the nearer end
	fc *= 1.0 - 0.45 * ( 1.0 - smoothstep( 0.02, 0.04 + w, e ) ) * min( 1.0, 0.09 / w );      // thinner than a pixel far away: then they fade
	if ( x < 0.5 && vInfo.y > 2.5 && fract( fSeed * 0.25 ) < 0.6 ) {
		float pipe = ( 1.0 - smoothstep( 0.05, 0.05 + w, abs( x - 0.17 ) ) ) * min( 1.0, 0.16 / w );
		fc *= 1.0 - 0.3 * step( 0.17, x ) * ( 1.0 - smoothstep( 0.22, 0.4, x ) );
		fc = mix( fc, vec3( 0.3, 0.31, 0.32 ) * ( 1.2 - 7.0 * min( abs( x - 0.155 ), 0.07 ) ) * ( 0.8 + 0.4 * fCloud ), pipe ); fGlass *= 1.0 - pipe;
	}
}
// one window in a dozen has its louvred shutters drawn
float fShut = 0.0;
if ( fIn > 0.0 && fCell.y > 0.5 && fBand < 0.5 && ( fNoble > 0.5 || abs( fLayer - FAC_OLD ) < 0.5 ) ) {
	float hs = h21( fCell * 1.37 + fSeed * 0.71 ); vec2 q = ( fQ - fHo.xy ) / ( fHo.zw - fHo.xy );
	fShut = step( 0.9, hs ) * ( hs > 0.965 ? step( q.x, 0.5 ) : 1.0 ) * fIn * ( 1.0 - fRev );
	float lv = abs( fract( q.y * 44.0 ) - 0.5 ) * 2.0, leaf = abs( fract( q.x * 2.0 ) - 0.5 ) * 2.0, edge = max( step( 0.84, leaf ), step( 0.93, abs( fract( q.y * 2.0 ) - 0.5 ) * 2.0 ) );
	vec3 sc = uPaint[ 16 + int( 7.99 * h21( vec2( fSeed * 0.53, 1.9 ) ) ) ] * mix( mix( 0.52 + 0.5 * lv, 0.76, smoothstep( 0.12, 0.45, fPx.y * 44.0 * 1.4 ) ), 0.95, edge ) * ( 1.0 - 0.6 * smoothstep( 0.97, 0.99, leaf ) );
	fc = mix( fc, sc * 0.85, fShut ); fGlass *= 1.0 - fShut;
}
#endif
if ( fGlass > 0.02 ) {
	// a room behind the pane: the view ray is followed into a box one bay wide, one storey high and some metres deep
	float fUpper = step( 0.5, fCell.y ) * fWall;
	vec3 fD = fRay * vec3( 0.47, 0.31, mix( 0.22, 0.15, fShop ) );
	fD += step( abs( fD ), vec3( 1e-4 ) ) * 2e-4;
	vec3 fO = vec3( clamp( fQ, 0.001, 0.999 ), 0.0 ), fTt = ( step( vec3( 0.0 ), fD ) - fO ) / fD;
	fTt.x += fShop * 1e3;                                               // a shop runs on behind its piers: no side walls
	float fTm = min( fTt.x, min( fTt.y, fTt.z ) );
	vec3 fHp = fO + fD * fTm;                                           // where the ray ends: 0..1 across, up and into the room
	float fR1 = h21( fCell * 0.731 + fSeed * 0.417 ), fR2 = h21( fCell * 1.931 + fSeed * 0.117 + 3.7 ), fR3 = h21( fCell * 2.37 + fSeed * 0.291 + 1.3 );
	vec3 fPaper = mix( vec3( 0.62, 0.55, 0.44 ), vec3( 0.46, 0.52, 0.56 ), fR1 ) * ( 0.7 + 0.5 * fR2 );
	vec3 fRoom = fTt.z <= fTm + 1e-4 ? fPaper * ( 1.0 - 0.45 * step( abs( fract( fHp.x ) - 0.3 - 0.4 * fR2 ), 0.13 ) * step( fHp.y, 0.68 ) ) * ( 1.0 - 0.3 * fShop * step( 0.86, fract( fHp.y * 5.0 ) ) )     // the back wall: a door in it, shelves in a shop
		: fTt.y <= fTm + 1e-4 ? ( fD.y > 0.0 ? vec3( 0.84, 0.82, 0.78 ) : vec3( 0.36, 0.27, 0.19 ) ) : fPaper * 0.8;                                                                                     // ceiling or floor; a side wall
	fRoom *= ( 1.0 - 0.72 * fHp.z ) * ( 0.55 + 0.45 * smoothstep( 0.0, 0.5, fHp.y ) );
	// what a shop shows: things painted on tiles of their own, standing a little way behind the glass and moving with the eye
	vec2 fG = fO.xy + fD.xy * ( 0.06 / fD.z );
	// two kinds of display, each also seen mirrored; a shop keeps its kind for two bays
	vec4 fGt = textureGrad( uFac, vec3( ( fG.x + fR1 * 3.0 ) * ( fR2 < 0.5 ? 1.0 : - 1.0 ), fG.y, FAC_GOODS + step( 0.5, h21( vec2( floor( fCell.x * 0.5 ), fSeed * 0.37 ) ) ) ), fDx, fDy );
	float fGood = fShop * smoothstep( 0.2, 0.5, fGt.a ) * step( 0.17, fG.y ) * step( fG.y, 0.82 );
	fRoom = mix( fRoom, vec3( 0.2, 0.17, 0.14 ), fShop * step( fG.y, 0.19 ) );                         // the board they stand on
	fRoom = mix( fRoom, fGt.rgb, fGood );
	float fBl = step( 0.84, fR3 ) * step( 0.8 - 0.5 * fR1, fQ.y ) * fUpper;                          // a roller blind drawn down some way
	float fCu = step( fR3, 0.24 ) * step( 0.1 + 0.16 * fR2, abs( fQ.x - 0.5 ) ) * fUpper;            // curtains at the sides
	float fHome = ( 1.0 - fShop ) * ( 1.0 - step( 0.5, fCell.y ) ) * fWall * ( abs( fLayer - FAC_FLAT ) < 0.5 || abs( fLayer - FAC_FLATB ) < 0.5 ? 1.0 : 0.0 );
	float fNet = max( step( 0.24, fR3 ) * step( fR3, 0.33 ) * fUpper * 0.6, fHome * step( fR3, 0.74 ) * max( step( fR3, 0.26 ), step( fQ.y - fHo.y, ( 0.44 + 0.14 * fR1 ) * ( fHo.w - fHo.y ) ) ) * 0.82 );
	float fCover = max( fBl, max( fCu, fNet ) );     // or a net curtain over all of it; who lives at street level hangs one across the lower half
	vec3 fCloth = mix( vec3( 0.8, 0.76, 0.68 ), vec3( 0.62, 0.66, 0.72 ), step( 0.75, fR2 ) ) * ( 0.84 + 0.16 * sin( fQ.x * 140.0 + fR1 * 6.0 ) * ( 1.0 - fBl ) ) * ( 1.0 - 0.12 * fBl * step( 0.5, fract( fQ.y * 46.0 ) ) );
	float fDress = smoothstep( 0.07, 0.17, dot( ft.rgb, vec3( 0.3, 0.6, 0.1 ) ) );                   // curtains and plants painted on the tile stand at the glass
	// cloth at the pane catches the daylight; the room behind it has only what the sky sends in (see the end of the lighting)
	fc = mix( fc, mix( fCloth * 0.34 * fCover, fc * 0.6, fDress ), fGlass );
	fRoomL = fGlass * ( 1.0 - fCover ) * ( 1.0 - fDress ) * fRoom * mix( ( 0.1 + 0.08 * fShop ) * ( 1.0 + 1.8 * exp( - 5.0 * fHp.z ) ), 0.4, fGood ) * ( 0.45 + 0.55 * fOpen );      // most of it just behind the window
	// who has the light on: rooms come on one by one as it gets dark, shop windows are lit all evening and a little by day
	float fLit = max( step( 0.55, h21( fCell * 1.7 + fSeed * 0.61 ) ) * smoothstep( 0.15 + 0.6 * fR2, 0.3 + 0.6 * fR2, uNight ) * fWall, fShop * ( 0.06 + 0.7 * smoothstep( 0.05, 0.3, uNight ) ) );
	vec3 fLamp = mix( vec3( 1.0, 0.7, 0.38 ), vec3( 0.78, 0.88, 1.0 ), step( 0.9, fR1 ) ) * ( 0.6 + 0.7 * fR3 );
	fGlow = fGlass * fLit * fLamp * 1.5 * mix( mix( fRoom, fCloth * 0.5, fCover ), ft.rgb * 0.8 + 0.04, fDress );
	// old panes are never quite flat: each mirrors a slightly different piece of sky, and low down the houses opposite instead
	float fR4 = h21( fCell * 3.1 + floor( fQ * vec2( 2.0, 3.0 ) ) * 7.7 + fSeed * 0.53 );
	fPane = ( vec3( fR4, fract( fR4 * 7.31 ), fract( fR4 * 13.7 ) ) - 0.5 ) * 0.03;
	fOpenV = fOpen;
}
#ifdef FAC_IRON
// ironwork in the face of the wall: the rail of a window; from far away also the long balconies, whose real ones are drawn near the player only
{
	vec4 fe = vec4( 0.0 ); float y = ( vFuv.y - ( vFuv.y > fBal.y - 0.1 ? fBal.y : fBal.x ) ) * fMean + ${OUT.slab};
	if ( uFar > 0.5 && fNoble > 0.5 && y > 0.0 && y < ${OUT.slab + OUT.rail} ) {
		vec2 sc = vec2( 1.0, 0.25 * fMean * fTall / ${OUT.slab + OUT.rail} );
		fe = textureGrad( uFac, vec3( vFuv.x, ( y / ${OUT.slab + OUT.rail} * 0.98 + 0.01 + step( 0.5, fract( fSeed * 0.5 ) ) ) * 0.25, FAC_IRON ), fDx * sc, fDy * sc );
	} else if ( fHd.z * fIn > 0.0 && fBand < 0.5 ) {
		vec2 sc = vec2( 1.0 / ( fHo.z - fHo.x ), 1.0 / ( fHd.z * fPerM.y ) ), g = ( fP - fHo.xy ) * sc; sc.y *= 0.25;
		if ( g.y < 1.0 ) { fe = textureGrad( uFac, vec3( clamp( g.x, 0.01, 0.99 ), ( 2.0 + clamp( g.y, 0.02, 0.98 ) ) * 0.25, FAC_IRON ), fDx * sc, fDy * sc ); fe.a *= fIn; }
	}
	float a = clamp( fe.a * 1.54, 0.0, 1.0 );
	if ( a > 0.0 ) { fc = mix( fc, fe.rgb * mix( vec3( 1.0 ), vTint, smoothstep( 0.1, 0.4, fe.g ) ), a ); fGlass *= 1.0 - a; fRoomL *= 1.0 - a; fGlow *= 1.0 - a; fTurn.w *= 1.0 - a; }
}
#endif
#else
fc *= mix( 1.0, 0.84 + 0.32 * texture2D( uDet, vFuv * vec2( 3.0, 5.0 ) ).r, fTintW );
fc *= mix( 1.0, mix( 0.78, 1.0, smoothstep( 0.0, 0.3, vFuv.y ) ), fGround );
fc = mix( fc, fc * ( 0.75 + 0.6 * fH ), fGlass * 0.7 );
float fLit = step( 0.6, h21( fCell * 1.7 + fSeed * 0.61 ) ) * uNight * fWall;
#ifdef FAC_FULL
fLit = max( fLit, fShop * uNight );
#ifdef FAC_IRON
{	// of the ironwork a plain wall keeps the two long balconies, drawn flat
	vec2 dx = dFdx( vFuv ), dy = dFdy( vFuv ), sc = vec2( 1.0, 0.25 * FAC_FH / ${OUT.slab + OUT.rail} ); float y = ( vFuv.y - ( vFuv.y > fBal.y - 0.1 ? fBal.y : fBal.x ) ) * FAC_FH + ${OUT.slab};
	if ( fNoble > 0.5 && y > 0.0 && y < ${OUT.slab + OUT.rail} ) {
		vec4 fe = textureGrad( uFac, vec3( vFuv.x, ( y / ${OUT.slab + OUT.rail} * 0.98 + 0.01 + step( 0.5, fract( fSeed * 0.5 ) ) ) * 0.25, FAC_IRON ), dx * sc, dy * sc ); fe.a = clamp( fe.a * 1.54, 0.0, 1.0 );
		fc = mix( fc, fe.rgb * mix( vec3( 1.0 ), vTint, smoothstep( 0.1, 0.4, fe.g ) ), fe.a ); fGlass *= 1.0 - fe.a;
	}
}
#endif
#endif
fGlow = fGlass * fLit * ( 0.1 + ft.rgb * 1.1 ) * mix( vec3( 1.0, 0.7, 0.36 ), vec3( 0.8, 0.88, 1.0 ), step( 0.88, fH ) ) * ( 0.45 + 0.75 * fH );
#endif
diffuseColor.rgb *= fc;
fGlow += fc * vec3( 1.0, 0.66, 0.34 ) * uNight * fGround * 0.085 * ( 1.0 - smoothstep( 0.6, 2.6, vFuv.y ) );`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.07, fGlass );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += fGlow;');
    if (rich) sh.fragmentShader = sh.fragmentShader
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n#ifdef FAC_RICH\nnormal = normalize( mix( normal, ( viewMatrix * vec4( fTurn.xyz, 0.0 ) ).xyz, fTurn.w ) + ( viewMatrix * vec4( fPane, 0.0 ) ).xyz * fGlass );\n#endif')
      // double glazing sends back about 15 % of the light that meets it head on, the single pane of a shop front 8 %
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef FAC_RICH\nmaterial.specularColor = mix( material.specularColor, vec3( 0.15 - 0.07 * fShop ), fGlass );\n#endif')
      .replace('#include <lights_fragment_end>', `#if defined( USE_ENVMAP ) && defined( FAC_RICH )
if ( fGlass > 0.02 ) {
	// A window does not mirror open sky down to the horizon: the houses across the street stand in the way. The mirrored ray is
	// followed to where they would be (nearer and higher the less sky the wall sees) and a row of fronts is made up there:
	// roofs of different heights against the sky, darker squares for their windows.
	vec3 fRw = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
	float fS = 1.0 - fOpenV, fFar = mix( 7.0, 45.0, fOpenV * fOpenV ), fRoofH = fFar * fS / sqrt( max( 1.0 - fS * fS, 0.02 ) );
	vec3 fHit3 = vWP + fRw * ( fFar / max( dot( fRw, fNw ), 0.04 ) );
	float fAl = dot( fHit3.xz, vec2( fNw.z, - fNw.x ) ), fHs = h21( vec2( floor( fAl / 7.0 ), 3.0 ) ), fHy = fHit3.y / 3.2;
	float fSkyW = smoothstep( - 0.25, 0.25, fHit3.y - 1.5 - fRoofH * ( 0.7 + 0.6 * fHs ) );
	float fWn = smoothstep( 0.2, 0.42, fract( fAl / 2.2 ) ) * ( 1.0 - smoothstep( 0.8, 0.98, fract( fAl / 2.2 ) ) ) * smoothstep( 0.2, 0.4, fract( fHy ) ) * ( 1.0 - smoothstep( 0.74, 0.92, fract( fHy ) ) ) * step( 0.0, fHit3.y );
	vec3 fFront = mix( FAC_OPPA, FAC_OPPB, step( 0.6, fHs ) ) * ( 0.7 + 0.5 * fract( fHs * 7.7 ) ) * ( 1.0 - 0.3 * fWn ), fDay = ( irradiance + iblIrradiance ) * ( 0.64 + 0.36 * fOpenV ), fNoon = vec3( 0.0 ), fPave = vec3( 0.0 );
	#if NUM_DIR_LIGHTS > 0
	// they stand in the light every wall stands in. The houses opposite have the sun when this wall has not, as far down as the shadow of this one leaves them; the pavement has it when this wall has
	fNoon = directionalLights[ 0 ].color * max( - fSd.z, 0.0 ) * smoothstep( - 0.6, 0.6, fHit3.y - fRoofH + fFar * max( fSd.y, 0.0 ) / max( - fSd.z, 0.05 ) );
	fPave = directionalLights[ 0 ].color * max( fSd.y, 0.0 ) * step( 0.0, fSd.z ) * fOpenV;
	#endif
	vec3 fSeen = RECIPROCAL_PI * mix( vec3( 0.27, 0.265, 0.255 ) * ( fDay + fPave ), fFront * ( fDay + fNoon ), smoothstep( - 0.4, 0.2, fHit3.y ) );
	radiance = mix( radiance, mix( fSeen, radiance * 0.9 / envMapIntensity, fSkyW ), fGlass );
}
#endif
#include <lights_fragment_end>
#ifdef FAC_RICH
reflectedLight.directDiffuse *= fSun; reflectedLight.directSpecular *= fSun;
#endif`)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n#ifdef FAC_RICH\nreflectedLight.indirectDiffuse *= fAO; reflectedLight.indirectSpecular *= mix( 1.0, fAO, 0.6 * ( 1.0 - fGlass ) );\nreflectedLight.indirectDiffuse += fRoomL * ( irradiance + iblIrradiance );\n#endif');
  };
  // the houses a window mirrors: pale stone in Paris, plaster and brick elsewhere
  if (rich) { D.FAC_OPPA = paris ? 'vec3( 0.5, 0.45, 0.36 )' : 'vec3( 0.46, 0.41, 0.32 )'; D.FAC_OPPB = paris ? 'vec3( 0.42, 0.4, 0.35 )' : 'vec3( 0.26, 0.13, 0.09 )'; }
  if (rich) { m.userData.rich = D; m.userData.plain = { ...D }; delete m.userData.plain.FAC_RICH; }
  m.customProgramCacheKey = () => 'cityFacade' + (cut ? 'Cut' : '') + (rich ? 'Rich' : '') + (paris ? 'Haus' : '');
  return m;
}

/**
 * Ironwork and stone brackets near the player: thin things cut out of a tile. Their alpha is how much of a pixel they cover, which
 * the multisampled picture of 'medium' and 'high' turns into soft edges, so that bars thin out with distance instead of flickering.
 * A game that was started on 'low' has no multisampling, whatever is chosen later: there a pattern of dots leaves out as many pixels.
 */
function ironMaterial(F) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, metalness: 0, side: THREE.DoubleSide }); m.alphaToCoverage = true;
  m.onBeforeCompile = (sh, renderer) => {
    const least = renderer?.getContext?.().getContextAttributes?.()?.antialias === false ? '0.16 + 0.68 * fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) )' : '0.16';
    sh.uniforms.uFac = { value: F.tex };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aTile; attribute vec3 aTint; varying vec3 vFuv; varying vec3 vTint;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvFuv = vec3( uv, aTile.x ); vTint = aTint * aTint;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform highp sampler2DArray uFac; varying vec3 vFuv; varying vec3 vTint; float fStone = 0.0;')
      .replace('#include <map_fragment>', `vec4 ft = texture( uFac, vec3( vFuv.xy, floor( vFuv.z + 0.5 ) ) ); float fA = clamp( ft.a * 1.54, 0.0, 1.0 ); if ( fA < ${least} ) discard;\nfStone = smoothstep( 0.1, 0.4, ft.g ); diffuseColor = vec4( ft.rgb * mix( vec3( 1.0 ), vTint, fStone ), fA );`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix( 0.5, 0.92, fStone );');
  };
  m.customProgramCacheKey = () => 'cityIron';
  return m;
}

/**
 * Ground material: low-frequency brightness variation over the tiled texture, so the repeat does not show, and wet ground in rain.
 * With `field` (see makeField in city_bridges.js) the ground also knows how far the nearest wall is: sky light is held back
 * there and dirt gathers, which is what makes a house stand on the street instead of floating over it.
 */
function detile(m, U, field) {
  if (field) m.defines = { ...(m.defines || {}), GROUND_FIELD: 1 };
  m.onBeforeCompile = sh => {
    sh.uniforms.uWet = U.uWet;
    if (field) {
      sh.uniforms.uField = { value: field.tex }; sh.uniforms.uFieldBox = { value: field.box }; sh.uniforms.uGDet = { value: field.det };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGxz;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGxz = ( modelMatrix * vec4( position, 1.0 ) ).xz;');
    }
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uWet;
#ifdef GROUND_FIELD
uniform sampler2D uField; uniform sampler2D uGDet; uniform vec4 uFieldBox; varying vec2 vGxz; float gAO = 1.0;
#endif
float gN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  float a = fract( sin( dot( i, vec2( 127.1, 311.7 ) ) ) * 43758.5453 ), b = fract( sin( dot( i + vec2( 1.0, 0.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 ),
  c = fract( sin( dot( i + vec2( 0.0, 1.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 ), d = fract( sin( dot( i + vec2( 1.0, 1.0 ), vec2( 127.1, 311.7 ) ) ) * 43758.5453 );
  return mix( mix( a, b, f.x ), mix( c, d, f.x ), f.y ); }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
#ifdef GROUND_FIELD
float gD = texture2D( uField, ( vGxz - uFieldBox.xy ) * uFieldBox.zw ).r * 8.0 - 2.0;          // metres to the nearest wall
float gV = gN( vGxz * 0.185 ), gNear = 1.0 - smoothstep( 0.0, 2.6, gD );
gAO = ( 1.0 - 0.62 * gNear * gNear ) * ( 0.8 + 0.2 * smoothstep( 2.0, 5.5, gD ) );           // dark at the foot of a wall, dim in a narrow street
diffuseColor.rgb *= mix( vec3( 1.0 ), vec3( 0.6, 0.59, 0.55 ), 0.45 * ( 1.0 - smoothstep( 0.1, 0.7 + 1.3 * gV, gD ) ) )          // dirt gathers along the walls
	* ( 0.82 + 0.2 * gV + 0.16 * gN( vGxz * 0.0415 ) ) * ( 0.91 + 0.18 * texture2D( uGDet, vGxz * 0.71 ).r ) * ( 1.0 + 0.06 * smoothstep( 3.0, 6.0, gD ) ) * ( 1.0 - 0.3 * uWet );
#else
diffuseColor.rgb *= ( 0.82 + 0.2 * gN( vMapUv * 0.37 ) + 0.16 * gN( vMapUv * 0.083 ) ) * ( 1.0 - 0.3 * uWet );
#endif`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix( roughnessFactor, 0.22, uWet * 0.85 );')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n#ifdef GROUND_FIELD\nreflectedLight.indirectDiffuse *= gAO;\n#endif');
  };
  m.customProgramCacheKey = () => 'cityGround' + (field ? 'Field' : '');
  return m;
}


function look(style, type, seed, mat, shop, big) {
  const fm = Math.floor(mat / 10), paris = style.wall === 'stone';
  let o;
  // corn: which cornice ends a level wall top (1 a house, 2 a plain modern block, 3 a public building; 0 none)
  const house = () => ({ up: paris ? L.H_NOBLE : [L.WIN_A, L.WIN_D, L.WIN_B, L.WIN_B, L.WIN_C][seed % 5], gr: L.GROUND, fh: style.fh || 3.2, bay: style.bay || 1.95, tint: pickW(style.brick, seed), door: 1, corn: 1 });
  if (style.uniform && (type === 1 || (type === 0 && big))) { o = house(); o.tint = pickW(style.apt, seed); }
  else if (type === 1 || (type === 0 && big)) o = { up: L.APT, gr: L.APT_G, fh: 3.0, bay: 2.3, tint: pickW(style.apt, seed), door: 1, corn: 2 };
  else if (type === 2 && !paris && (seed % 3 === 0 || big)) o = { up: L.COM, gr: L.COM_G, fh: 3.4, bay: 2.2, tint: seed % 3 === 0 ? style.plaster[seed % style.plaster.length] : seed % 3 === 1 ? style.stone : pickW(style.apt, seed), door: 1, corn: 2 };
  else if (type === 2 && (seed % 3 === 0 || big)) { o = house(); o.gr = [L.SHOP, L.SHOP_B, L.SHOP_C][(seed >> 3) % 3]; }          // Paris: offices and stores keep the fronts of their street, over shop windows
  else if (type === 3) o = { up: L.CHURCH, gr: L.CHURCH, fh: 7.5, bay: 3.2, tint: style.church, door: 0, corn: 0 };
  else if (type === 4) {
    if (fm === 1) o = { up: L.STATION, gr: L.STATION, fh: 4.4, bay: 2.6, tint: style.landmarkBrick, door: 0, corn: 3 };
    else if (fm === 3) o = { up: L.GLASS, gr: L.GLASS, fh: 3.6, bay: 2.4, tint: 0xffffff, door: 0, corn: 0 };
    else if (fm === 6) o = { up: L.PLASTER, gr: L.PLASTER, fh: 4.0, bay: 2.6, tint: style.stone, door: 0, corn: 3 };
    else if (fm >= 4) o = { up: L.PLASTER, gr: L.PLASTER, fh: 3.6, bay: 2.4, tint: 0xa9adb0, door: 0, corn: 2 };
    else o = { up: L.STONE, gr: L.STONE_G, fh: 4.4, bay: 2.6, tint: style.stone, door: 1, corn: 3 };
  }
  else if (type === 5) o = { up: L.BOAT, gr: L.BOAT, fh: 2.6, bay: 2.6, tint: style.boat[seed % style.boat.length], door: 0, corn: 0 };
  else if (type === 6) o = { up: L.STATION, gr: L.STATION, fh: 4.5, bay: 2.6, tint: style.landmarkBrick, door: 0, corn: 3 };
  else o = house();
  o.gr0 = o.gr; o.blank = o.up === L.COM || type === 4 && fm !== 1 ? L.PLASTER : L.BLANK;
  if (shop && shop !== 'sight' && (type <= 2)) { o.gr = o.gr === L.COM_G ? L.COM_G : [L.SHOP, L.SHOP_B, L.SHOP_C][(seed >> 3) % 3]; o.door = 1; }
  return o;
}
function roofLook(style, type, roof, mat, seed) {
  const rm = mat % 10;
  if (rm === 3) return [L.ROOF_METAL, style.copper]; if (rm === 2) return [L.ROOF_METAL, style.zinc]; if (rm === 4) return [L.GLASS, 0xffffff];
  if (rm === 5) return [L.ROOF_FLAT, style.roofFlat]; if (rm === 1) return [L.ROOF_TILE, style.roofTile[seed % style.roofTile.length]];
  if (Math.floor(mat / 10) === 6) return [L.PLASTER, style.stone];
  if (roof === 0 || roof === 4) return [L.ROOF_FLAT, style.roofFlat];
  if (type >= 3) return [L.ROOF_METAL, style.slate];
  return [style.roofLayer === 'metal' ? L.ROOF_METAL : L.ROOF_TILE, style.roofTile[seed % style.roofTile.length]];
}

/**
 * A box that stands on a roof (a chimney stack, a lift housing): four sides and a top. (ux, uz): unit vector along its length.
 * sv: the part of the tile's height the sides show; su: metres of wall per tile; tv: the strip of the tile that is its top.
 */
function roofBox(B, x, z, y0, y1, ux, uz, hl, hw, lay, sb, C, sv = 0.87, su = 1, tv = [0.885, 0.995]) {
  const vx = -uz, vz = ux, T = [lay, lay, sb, 255], I = [1, 1, 0, 255];
  const c = [[x - ux * hl - vx * hw, z - uz * hl - vz * hw], [x + ux * hl - vx * hw, z + uz * hl - vz * hw], [x + ux * hl + vx * hw, z + uz * hl + vz * hw], [x - ux * hl + vx * hw, z - uz * hl + vz * hw]];
  for (let k = 0; k < 4; k++) {
    const a = c[k], b = c[(k + 1) % 4], l = Math.hypot(b[0] - a[0], b[1] - a[1]) / su;
    B.face([[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], [[0, 0.006], [l, 0.006], [l, sv], [0, sv]], [(a[0] + b[0]) / 2 - x, 0, (a[1] + b[1]) / 2 - z], T, I, C);
  }
  B.face([[c[0][0], y1, c[0][1]], [c[1][0], y1, c[1][1]], [c[2][0], y1, c[2][1]], [c[3][0], y1, c[3][1]]], [[0.02, tv[0]], [hl * 2 / su - 0.02, tv[0]], [hl * 2 / su - 0.02, tv[1]], [0.02, tv[1]]], UP, T, I, C);
}
function inPoly(x, z, X, Z, n) {
  let c = false;
  for (let k = 0, j = n - 1; k < n; j = k++) if ((Z[k] > z) !== (Z[j] > z) && x < (X[j] - X[k]) * (z - Z[k]) / (Z[j] - Z[k]) + X[k]) c = !c;
  return c;
}

/** What a side of a Paris house looks onto (see addBuilding). */
const BLIND = 0, STREET = 1, COURT = 2;
/**
 * What sticks out of the street sides of a house, as real geometry: in Paris the cornice and the two long balconies with cut-out
 * railings on stone brackets (S: its storeys; null for a plain house), anywhere the dormers of a mansard. Drawn near the player only.
 * B, I: the chunk's batches for solid things and for things cut out of a tile. on(k): is side k dressed at all?
 */
function relief(B, I, { X, Z, n, EN, LN, bays, axes, at, on, base, fh, he, S, nF, sb, C, mans, top, ZC }) {
  const T = l => [l, l, sb, 255], ONE = [1, 1, 0, 255], strip = s => [s / 4 + 0.005, (s + 1) / 4 - 0.005], RAIL = strip(sb & 1 ? IRON.RAIL_B : IRON.RAIL_A), yN = S ? base + fh * S.noble : 0, yT = S && nF > 4 ? base + fh * S.top : 0;
  B.small = 2;
  for (let k = 0; k < n; k++) {
    if (!on(k)) continue;
    const k2 = (k + 1) % n, N = EN[k], tx = N[1], tz = -N[0], len = LN[k], nb = bays(len), bw = len / nb;      // u runs along (tx, tz), from corner k2 to corner k
    // one end of a ledge that stands out d metres: [x, z, u] at the wall and at the outer edge. It meets the ledge of the next side in a mitre, or is closed a little short of the corner.
    const end = (v, next, u, s, d) => {
      const M = on(next) ? EN[next] : null, q = M ? 1 + N[0] * M[0] + N[1] * M[1] : 0;
      if (q > 0.3) { const ox = (N[0] + M[0]) / q * d, oz = (N[1] + M[1]) / q * d; return { w: [X[v], Z[v], u], o: [X[v] + ox, Z[v] + oz, u + (ox * tx + oz * tz) / bw], cap: 0 }; }
      const g = Math.min(0.1, len * 0.2), x = X[v] + tx * s * g, z = Z[v] + tz * s * g; return { w: [x, z, u + s * g / bw], o: [x + N[0] * d, z + N[1] * d, u + s * g / bw], cap: s };
    };
    const ledge = d => [end(k2, k2, 0, 1, d), end(k, (k + n - 1) % n, nb, -1, d)];
    const flat = ([l, r], y, s, up) => { const [v0, v1] = strip(s); B.face([[l.w[0], y, l.w[1]], [r.w[0], y, r.w[1]], [r.o[0], y, r.o[1]], [l.o[0], y, l.o[1]]], [[l.w[2], v0], [r.w[2], v0], [r.o[2], v1], [l.o[2], v1]], [0, up, 0], T(L.H_TRIM), ONE, C); };
    const face = (Q, E, d, y0, y1, lay, [v0, v1]) => {
      const [l, r] = E; Q.face([[l.o[0], y0, l.o[1]], [r.o[0], y0, r.o[1]], [r.o[0], y1, r.o[1]], [l.o[0], y1, l.o[1]]], [[l.o[2], v0], [r.o[2], v0], [r.o[2], v1], [l.o[2], v1]], [N[0], 0, N[1]], T(lay), ONE, C);
      for (const e of E) if (e.cap) Q.face([[e.w[0], y0, e.w[1]], [e.o[0], y0, e.o[1]], [e.o[0], y1, e.o[1]], [e.w[0], y1, e.w[1]]], [[0, v0], [d / bw, v0], [d / bw, v1], [0, v1]], [-tx * e.cap, 0, -tz * e.cap], T(lay), ONE, C);
    };
    if (S) { const cor = ledge(OUT.cornice); flat(cor, he - OUT.face, TRIM.CORNICE_UNDER, -1); face(B, cor, OUT.cornice, he - OUT.face, he, L.H_TRIM, strip(TRIM.CORNICE_FACE)); flat(cor, he, TRIM.SLAB_TOP, 1); }
    for (const [y, d] of [[yN, OUT.noble], [yT, OUT.top]]) if (y) { const e = ledge(d); flat(e, y - OUT.slab, TRIM.BALCONY_UNDER, -1); flat(e, y, TRIM.SLAB_TOP, 1); face(I, e, d, y - OUT.slab, y + OUT.rail, L.IRON, RAIL); }
    if (len < 1.3) continue;
    // brackets under the balcony of the noble floor, where the tile of the storey below has them: two cheeks and the face between them (there are many: four triangles each)
    if (S) for (let b = 0; b < nb; b++) {
      for (const f of [0.133, 0.867]) {
        const a = (b + f) * bw; if (a < 0.2 || a > len - 0.2) continue;
        const p = (side, d, down) => [X[k2] + tx * (a + side * 0.1) + N[0] * d, yN - OUT.slab - down, Z[k2] + tz * (a + side * 0.1) + N[1] * d];
        for (const side of [-1, 1]) I.face([p(side, 0, 0), p(side, 0.64, 0), p(side, 0, 0.72)], [[0.102, 0.47], [0.162, 0.47], [0.102, 0.34]], [tx * side, 0, tz * side], T(L.H_TRIM), ONE, C);
        I.face([p(-1, 0.64, 0), p(1, 0.64, 0), p(1, 0, 0.72), p(-1, 0, 0.72)], [[0.102, 0.47], [0.162, 0.47], [0.162, 0.34], [0.102, 0.34]], [N[0], -0.6, N[1]], T(L.H_TRIM), ONE, C);
      }
    }
    // dormers where the mansard tile has them
    if (mans && len >= 2) for (let b = 0, nd = axes(len); b < nd; b++) {
      const mi = mans * 0.42, [u0, v0, u1, v1] = at, p = (u, back, y) => { const a = (b + u) * len / nd; return [X[k2] + tx * a - N[0] * back, y, Z[k2] + tz * a - N[1] * back]; }, ya = he + mans * v0, yb = he + mans * v1, f0 = mi * v0 * 0.4, f1 = mi * v1;
      B.face([p(u0, f0, ya), p(u1, f0, ya), p(u1, f0, yb), p(u0, f0, yb)], [[b + 0.02, 0.02], [b + 0.98, 0.02], [b + 0.98, 0.98], [b + 0.02, 0.98]], [N[0], 0, N[1]], T(L.DORMER), [1, 1, F_WALL, 255], C);
      B.face([p(u0 - 0.03, f0 - 0.06, yb), p(u1 + 0.03, f0 - 0.06, yb), p(u1 + 0.03, f1 + mi * 0.05, yb + mans * 0.045), p(u0 - 0.03, f1 + mi * 0.05, yb + mans * 0.045)], [[0, 0], [0.6, 0], [0.6, 0.3], [0, 0.3]], UP, T(L.ROOF_METAL), [0, 0, F_ROOF, 255], ZC);
      for (const [u, sg] of [[u0, -1], [u1, 1]]) B.face([p(u, f0, ya), p(u, f0, yb), p(u, f1, yb)], [[0, 0], [0, 0.4], [0.3, 0.4]], [tx * sg, 0, tz * sg], T(L.ROOF_METAL), [0, 0, F_ROOF, 255], ZC);
    }
  }
  B.small = 0;
}

/** Asks the outlines of all houses: does the point (metres) lie in one of them, other than house `self`? */
function makeOutlines(rows) {
  const G = 160, grid = new Map(), cell = (x, z) => Math.floor(x / G) * 8192 + Math.floor(z / G);          // in the units of the data (0.1 m)
  rows.forEach((r, bi) => {
    if (r[1] === 5 || r.length < 18) return;
    let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let k = 9; k < r.length; k += 3) { x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]); z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]); }
    for (let x = Math.floor(x0 / G); x <= Math.floor(x1 / G); x++) for (let z = Math.floor(z0 / G); z <= Math.floor(z1 / G); z++) { const key = x * 8192 + z, c = grid.get(key); if (c) c.push(bi); else grid.set(key, [bi]); }
  });
  return (x, z, self) => {
    x /= Q; z /= Q;
    for (const bi of grid.get(cell(x, z)) || []) {
      if (bi === self) continue;
      const r = rows[bi]; let hit = false;
      for (let k = 9, j = r.length - 3; k < r.length; j = k, k += 3) if ((r[k + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[k]) * (z - r[k + 1]) / (r[j + 1] - r[k + 1]) + r[k]) hit = !hit;
      if (hit) return true;
    }
    return false;
  };
}

function addBuilding(row, bi, ctx) {
  const { style, placeAt, places, chunkOf, field, rich, taken } = ctx;
  const h = row[0] * Q, type = row[1], roof = row[2], mh = row[4] * Q, seed = row[5], front = row[7], mat = row[8];
  const n = (row.length - 9) / 3; if (n < 3) return;
  const X = new Array(n), Z = new Array(n), CV = new Array(n); let cx = 0, cz = 0;
  for (let k = 0; k < n; k++) { X[k] = row[9 + k * 3] * Q; Z[k] = row[10 + k * 3] * Q; CV[k] = row[11 + k * 3] * Q; cx += X[k]; cz += Z[k]; }
  cx /= n; cz /= n;
  let area = 0; for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; area += X[k] * Z[k2] - X[k2] * Z[k]; }
  area = Math.abs(area) / 2;
  const ch = chunkOf(cx, cz), B = ch.wall, boat = type === 5;
  const base = boat ? style.waterY + 0.25 : mh, top = boat ? base + Math.min(h, 3) : Math.max(h, base + 2);
  // The data says how high a neighbour hides each side of the house. It takes the ridge of the neighbour's roof for that, and may be
  // older than the neighbour's height: where nothing that high stands there, the wall starts at the eaves next door, so no hole is left.
  if (field && !boat) for (let k = 0; k < n; k++) if (CV[k] > base + 0.5) {
    const k2 = (k + 1) % n, dx = X[k2] - X[k], dz = Z[k2] - Z[k], len = Math.hypot(dx, dz); if (len < 0.12) continue;
    const y = field.beside(X[k], Z[k], X[k2], Z[k2], dz / len, -dx / len); if (y < CV[k] - 0.4) CV[k] = y > base + 0.5 ? y : 0;
  }
  // a flat-topped block in a city of mansards gets one: the walls stop short and a steep slope with dormers leans in to the roof
  const mans = style.mansard && roof === 0 && type <= 2 && !boat && mh < 1 && top - base >= 8.5 && area > 35 ? Math.min(2.8, (top - base) * 0.2) : 0;
  const rh = roof > 0 ? Math.min(row[3] * Q, (top - base) * 0.6) : 0, he = top - rh - mans;
  const pi = front >= 0 ? placeAt.get(bi + ':' + front) : undefined;
  const lk = look(style, type, seed, mat, pi !== undefined ? places[pi].c : null, area > 450);
  // a small free-standing part of a monument (an obelisk, a plinth) is plain stone: no windows, no dark roof
  const mono = type === 4 && area < 130 && Math.floor(mat / 10) === 0 && pi === undefined;
  if (mono) { lk.up = lk.gr = lk.gr0 = lk.blank = L.PLASTER; lk.door = 0; lk.tint = style.stone; }
  // a wall that ends level is closed by a cornice: a band of CORNICE_BAND of a storey above the top floor
  const cb = rich && lk.corn && !mono && roof !== 4 && he - base > 4.2 ? CORNICE_BAND : 0;
  const nF = Math.max(1, Math.round((he - base) / lk.fh - cb)), fh = (he - base) / (nF + cb), C = tint(ctx.tints[bi] = lk.tint), sb = seed & 255;
  // Paris: from four storeys a house gets the storeys of the great boulevards, a lower or plainer one shutters and smooth plaster.
  // Only its street sides are dressed: courtyards are plain, and what a lower neighbour leaves bare is a blind wall.
  const paris = lk.up === L.H_NOBLE, haus = paris && nF >= 4 && (nF > 5 || seed % 4 > 0), S = haus ? storeys(nF) : null, EN = [], LN = [], KD = [];
  if (paris || mans && rich) for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n, dx = X[k2] - X[k], dz = Z[k2] - Z[k], len = Math.hypot(dx, dz), e = len > 0.12 ? [dz / len, -dx / len] : null; EN.push(e); LN.push(len);
    let kd = !e || CV[k] > base + 2 ? BLIND : STREET;
    if (kd === STREET && field && k !== front) { let seen = 0; const at = len > 4 ? [0.2, 0.5, 0.8] : [0.5, 0.5, 0.5]; for (const t of at) seen += field.onStreet(X[k] + dx * t, Z[k] + dz * t, e[0], e[1]) ? 1 : 0; if (seen < 2) kd = COURT; }
    KD.push(kd);
  }
  const bays = len => Math.max(1, Math.round(len / lk.bay)), axes = len => paris ? bays(len) : Math.max(1, Math.round(len / lk.bay / 2));      // windows, and dormers of a mansard, along a side
  const dressed = k => rich && KD[k] === STREET && LN[k] > 0.3 && CV[k] < base + 0.4 && he - base > (haus ? 8 : 5);      // does side k carry real stonework and dormers?
  const th = row[6] * Math.PI / 180, cs = Math.cos(th), sn = Math.sin(th);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (let k = 0; k < n; k++) { const u = X[k] * cs + Z[k] * sn, v = -X[k] * sn + Z[k] * cs; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; }
  const vc = (v0 + v1) / 2, wide = Math.max(0.5, v1 - v0);
  const topAt = roof === 4 ? (x, z) => he + rh * ((-x * sn + z * cs - v0) / wide) : () => he;
  const gs = roof === 1 && style.gables && type <= 2 ? GABLES[(seed >> 2) % GABLES.length] : null;
  const vOf = y => (y - base) / fh;
  const pitched = rh > 0 && (roof === 1 || roof === 2 || roof === 3 || roof === 6);
  let lean = null;
  if (mans) {
    const EN = [], VS = [], MI = mans * 0.42, MC = tint(style.mansard2 && seed % 5 === 0 ? style.mansard2 : style.mansard);
    for (let k = 0; k < n; k++) { const k2 = (k + 1) % n, dx = X[k2] - X[k], dz = Z[k2] - Z[k], len = Math.hypot(dx, dz); EN.push(len > 0.12 ? [dz / len, -dx / len] : null); VS.push(len > 0.12 && Math.max(base, CV[k]) < he - 0.5); }
    const inset = v => {
      const e1 = (v - 1 + n) % n, a = VS[e1] ? EN[e1] : null, b = VS[v] ? EN[v] : null;
      if (a && b) { const d = 1 + a[0] * b[0] + a[1] * b[1]; if (d > 0.35) return [-(a[0] + b[0]) / d * MI, -(a[1] + b[1]) / d * MI]; }
      const c = b || a; return c ? [-c[0] * MI, -c[1] * MI] : [0, 0];
    };
    lean = (k, k2, len, nb) => {
      if (!VS[k]) return;
      const ia = inset(k), ib = inset(k2), lay = len >= 2 ? L.MANSARD : L.ROOF_METAL, ub = len >= 2 ? nb : len / 2;
      B.face([[X[k2], he, Z[k2]], [X[k], he, Z[k]], [X[k] + ia[0], top, Z[k] + ia[1]], [X[k2] + ib[0], top, Z[k2] + ib[1]]], [[0, 0.004], [ub, 0.004], [ub, 0.996], [0, 0.996]], [EN[k][0], 0.6, EN[k][1]], [lay, lay, sb, len >= 2 && dressed(k) ? 254 : 255], [1, Math.min(255, nb), len >= 2 ? F_WALL : 0, 255], MC);
    };
  }

  /** Does side k look onto a street? (Where the streets are not in the field, every side counts.) */
  const onWay = k => {
    if (!style.mansard) return true; if (KD.length) return KD[k] === STREET;
    const k2 = (k + 1) % n, dx = X[k2] - X[k], dz = Z[k2] - Z[k], len = Math.hypot(dx, dz); return len > 0.12 && field.onStreet(X[k] + dx / 2, Z[k] + dz / 2, dz / len, -dx / len);
  };
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n, ax = X[k], az = Z[k], bx = X[k2], bz = Z[k2], dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz);
    if (len < 0.12) continue;
    if (lean) lean(k, k2, len, axes(len));
    const y0 = Math.max(base, CV[k]), ya = topAt(ax, az), yb = topAt(bx, bz), nx = dz / len, nz = -dx / len;
    // Many neighbours miss each other by a hand's breadth in the data, and the sides that hide each other are not drawn: the sky showed
    // through as a white line. A dark plate behind the corner, leaning back from the street, closes the crack.
    if (taken && !boat && mh < 0.6 && CV[k] > base + 3 && len > 0.4) for (const [px, pz, sg, beside] of [[ax, az, 1, (k + n - 1) % n], [bx, bz, -1, k2]]) {
      const tx = dx / len * sg, tz = dz / len * sg; if (CV[beside] > base + 0.5 || taken(px + tx * 0.12 + nx * 0.03, pz + tz * 0.12 + nz * 0.03, bi) || !onWay(beside)) continue;
      const ex = px + (nx + tx) * 0.3, ez = pz + (nz + tz) * 0.3, y = Math.min(y0, topAt(px, pz));
      B.small = 2; B.face([[px, base, pz], [ex, base, ez], [ex, y, ez], [px, y, pz]], [[0, 0], [0.1, 0], [0.1, vOf(y)], [0, vOf(y)]], [nx - tx, 0, nz - tz], [lk.blank, lk.blank, sb, 255], [nF, 1, 0, 30], C.map(v => v * 0.5)); B.small = 0;
    }
    if (y0 > Math.max(ya, yb) - 0.3) continue;
    let nb = bays(len), up = lk.up, gr = k === front ? lk.gr : lk.gr0, door = 255, ua = 0, ub = nb;
    const street = !paris || KD[k] === STREET;
    if (paris) {
      if (!street) { up = gr = KD[k] === COURT && len >= 1.3 ? L.COURT : L.BLANK; if (up === L.BLANK) { nb = 1; ub = len / 2; } }
      else { up = haus ? L.H_NOBLE : L.OLD; gr = lk.gr !== L.GROUND && len >= 1.3 ? lk.gr : haus ? L.GROUND : L.GROUND_B; }      // a shop goes round the corner of its house
    }
    if (len < 1.3 && paris && street) { nb = 1; ua = 0.02; ub = haus ? 0.17 : 0.09; }          // a short side between two others (rounded corners): the stone between the windows, storey for storey
    else if (street && (len < 1.3 || (y0 > base + 0.4 && Math.min(ya, yb) - y0 < 2.2))) { up = gr = lk.blank; nb = 1; ub = len / 2; }
    else if (k === front && lk.door) door = Math.floor(nb / 2);
    const along = Math.abs(nx * cs + nz * sn), end = (roof === 1 || roof === 6) && along > 0.7;      // a wall under the gable end of its roof
    const cut = gs && along > 0.8 && len > wide * 0.5 && CV[k] < he - 1;
    let fl = F_WALL, op = 255;
    if (y0 < 0.5 && !boat) fl |= F_GROUND;
    if (rich) {
      if (cb && !end) fl |= lk.corn << 2;
      if (pitched && !end) fl |= F_EAVE;
      if (gr === L.COM_G || gr === L.SHOP || gr === L.SHOP_B || gr === L.SHOP_C) fl |= F_SHOP;
      if (field && !boat) op = Math.round(255 * field.open((ax + bx) / 2 + nx * 0.3, (az + bz) / 2 + nz * 0.3, nx, nz, y0 + 1.5));
    }
    if (rich && row[11 + k * 3] * Q > Math.max(ya, yb) - 0.3) B.small = 0.5;          // the data calls this side hidden: a strip over the eaves next door, worth a look but not a shadow
    B.face([[bx, y0, bz], [ax, y0, az], [ax, ya, az], [bx, yb, bz]], [[ua, vOf(y0)], [ub, vOf(y0)], [ub, vOf(ya)], [ua, vOf(yb)]], [nx, 0, nz], [up, gr, sb, door], [nF, Math.min(255, nb), fl, op], C);
    B.small = 0;
    if (k === front) ch.fronts.set(bi, { ax, az, bx, bz, nx, nz, len, fh: S ? fh * S.ground : fh, base, gr, seed });      // fh: the height of its ground floor
    if (cut) {
      const o = 0.1, hq = rh * gs[1];
      ch.cut.face([[bx + nx * o, he, bz + nz * o], [ax + nx * o, he, az + nz * o], [ax + nx * o, he + hq, az + nz * o], [bx + nx * o, he + hq, bz + nz * o]],
        [[0.01, 0.01], [0.99, 0.01], [0.99, 0.99], [0.01, 0.99]], [nx, 0, nz], [gs[0], gs[0], sb, 255], [1, 1, F_WALL, 255], C);
    }
  }

  if (rich && (paris || mans)) relief(B, ch.iron, { X, Z, n, EN, LN, bays, axes, at: paris ? DORMER_AT.stone : DORMER_AT.plaster, on: dressed, base, fh, he, S, nF, sb, C, mans, top, ZC: tint(style.zinc) });

  // roof. Its second info value says how far up the slope a corner is (0 at the eaves, 255 at the ridge), the first how long the slope is (dm).
  const [rl, rt] = mono ? [L.PLASTER, style.stone] : roofLook(style, type, roof, mat, seed), RT = [rl, rl, sb, 255], RI = [0, 0, F_ROOF, 255], RC = tint(rt);
  const P = (u, v, y) => [u * cs - v * sn, y, u * sn + v * cs];
  const slope = l => [Math.min(255, Math.round(l * 10)), 0, F_ROOF, 255];
  let r0 = 0, r1 = 0, flat = null;
  if (roof === 1 || roof === 6 || roof === 2) {
    const hip = roof === 2, e = !hip && type <= 2 ? 0.25 : 0, a0 = u0 + e, a1 = u1 - e, s = hip ? Math.min(wide / 2, (u1 - u0) / 2) : 0;
    r0 = a0 + s; r1 = a1 - s;
    const sl = Math.hypot(wide / 2, rh) / (wide / 2), vt = wide / 2 * sl / 4, SI = slope(Math.hypot(wide / 2, rh));
    for (const ve of [v0, v1]) B.face([P(a0, ve, he), P(a1, ve, he), P(r1, vc, top), P(r0, vc, top)], [[a0 / 2, 0], [a1 / 2, 0], [r1 / 2, vt], [r0 / 2, vt]], UP, RT, SI, RC, [0, 0, 255, 255]);
    for (const [ue, ur, sg] of [[a0, r0, -1], [a1, r1, 1]]) {
      if (hip) B.face([P(ue, v0, he), P(ue, v1, he), P(ur, vc, top)], [[0, 0], [wide / 2, 0], [wide / 4, vt]], UP, RT, slope(Math.hypot(s, rh)), RC, [0, 0, 255]);
      else B.face([P(ue, v0, he), P(ue, v1, he), P(ue, vc, top)], [[0, nF + cb], [wide / 2, nF + cb], [wide / 4, nF + cb + rh / fh]], [sg * cs, 0, sg * sn], [L.BLANK, L.BLANK, sb, 255], [nF, 1, 0, 255], C);
    }
  } else if (roof === 3) {
    for (let k = 0; k < n; k++) { const k2 = (k + 1) % n, l = Math.hypot(X[k2] - X[k], Z[k2] - Z[k]); B.face([[X[k], he, Z[k]], [X[k2], he, Z[k2]], [cx, top, cz]], [[0, 0], [l / 2, 0], [l / 4, rh / 3]], UP, RT, slope(Math.hypot(rh, Math.hypot((X[k] + X[k2]) / 2 - cx, (Z[k] + Z[k2]) / 2 - cz))), RC, [0, 0, 255]); }
  } else if (roof === 5) {
    const K = 6, ring = j => { const a = j / K * Math.PI / 2, s = Math.cos(a), y = he + rh * Math.sin(a); return k => [cx + (X[k] - cx) * s, y, cz + (Z[k] - cz) * s]; };
    for (let j = 0; j < K; j++) { const ra = ring(j), rb = ring(j + 1); for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; B.face([ra(k), ra(k2), rb(k2), rb(k)], [[k / 2, j / 2], [k / 2 + 0.5, j / 2], [k / 2 + 0.5, j / 2 + 0.5], [k / 2, j / 2 + 0.5]], [X[k] + X[k2] - 2 * cx, 2 + j, Z[k] + Z[k2] - 2 * cz], RT, RI, RC); } }
  } else {
    const pts = []; for (let k = 0; k < n; k++) pts.push(new THREE.Vector2(X[k], Z[k]));
    flat = THREE.ShapeUtils.triangulateShape(pts, []);
    for (const f of flat) B.face(f.map(i => [X[i], topAt(X[i], Z[i]), Z[i]]), f.map(i => [X[i] / 2, Z[i] / 4]), UP, RT, RI, RC);
    if (mh > 1) for (const f of flat) B.face(f.map(i => [X[i], base, Z[i]]), f.map(i => [X[i] / 2, Z[i] / 4]), [0, -1, 0], [lk.blank, lk.blank, sb, 255], [1, 1, 0, 255], C);
  }
  ch.r = Math.max(ch.r, Math.hypot(cx - ch.cx, cz - ch.cz) + Math.max(u1 - u0, wide));
  if (!rich || boat || mono || type >= 5 || top - base < 3 || mat % 10 === 4) return;          // nothing stands on a glass roof

  // ---- what stands on the roof: chimney stacks, dormers, roof windows, lift housings. All of it goes into the chunk's wall mesh,
  // the small things at the end of it so that far chunks can be drawn without them.
  B.small = 1;
  // A house behind the houses of the street shows its roof to nobody down there: one in three keeps its chimney and dormers, for the
  // view from above. (Paris keeps them all: its stacks stand on the party walls and rise over the street.)
  if (!paris && style.mansard && seed % 3 > 0) { let seen = false; for (let k = 0; k < n && !seen; k++) seen = CV[k] < base + 0.5 && onWay(k); if (!seen) { B.small = 0; return; } }
  const R = rng(seed * 7919 + bi * 31 + 5), SC = tint(style.stack ? style.stack[(seed >> 3) % style.stack.length] : lk.up === L.APT || lk.up <= L.WIN_C || lk.up === L.WIN_D ? lk.tint : 0x8a8580), home = type <= 2;
  if ((roof === 1 || roof === 2 || roof === 6) && r1 - r0 > 1.6 && wide > 3.2 && rh > 0.8) {
    const half = wide / 2, yAt = v => top - rh * Math.abs(v - vc) / half;
    if (home) for (let q = r1 - r0 > 15 ? 2 : 1; q > 0; q--) {
      if (R() > 0.82) continue;
      const t = 0.14 + 0.2 * R(), uc = q === 2 || R() < 0.5 ? r0 + (r1 - r0) * t : r1 - (r1 - r0) * t, v = vc + (R() < 0.5 ? -1 : 1) * half * (0.12 + 0.2 * R()), c = P(uc, v, 0);
      roofBox(B, c[0], c[2], yAt(v) - 0.5, top + 0.45 + 0.55 * R(), cs, sn, 0.3 + 0.16 * R(), 0.24 + 0.08 * R(), L.CHIMNEY, sb, SC);
    }
    // dormers: a little house of their own on the slope, a window in its front
    const nd = home && R() < (style.dormer || 0) ? Math.min(3, Math.floor((r1 - r0 - 1.0) / 2.7)) : 0, hd = 1.25, df = Math.max(0.55, half * (0.2 + 0.1 * R())), db = df + hd * half / rh;
    if (nd > 0 && db < half * 0.94) {
      const ZC = tint(style.zinc), yf = he + rh * df / half, yt = yf + hd, MT = [L.ROOF_METAL, L.ROOF_METAL, sb, 255];
      for (const s of [-1, 1]) for (let q = 0; q < nd; q++) {
        const uc = r0 + (r1 - r0) * (q + 0.5) / nd, vf = vc + s * (half - df), vb = vc + s * (half - db), ua = uc - 0.6, ub = uc + 0.6;
        B.face([P(ua, vf, yf), P(ub, vf, yf), P(ub, vf, yt), P(ua, vf, yt)], s < 0 ? [[q + 0.98, 0.02], [q + 0.02, 0.02], [q + 0.02, 0.98], [q + 0.98, 0.98]] : [[q + 0.02, 0.02], [q + 0.98, 0.02], [q + 0.98, 0.98], [q + 0.02, 0.98]], [-sn * s, 0, cs * s], [L.DORMER, L.DORMER, sb, 255], [1, 1, F_WALL, 255], C);
        B.face([P(ua - 0.06, vf + s * 0.1, yt), P(ub + 0.06, vf + s * 0.1, yt), P(ub + 0.06, vb, yt), P(ua - 0.06, vb, yt)], [[0, 0], [0.6, 0], [0.6, 0.3], [0, 0.3]], UP, MT, RI, ZC);
        for (const [ue, sg] of [[ua, -1], [ub, 1]]) B.face([P(ue, vf, yf), P(ue, vf, yt), P(ue, vb, yt)], [[0, 0], [0, 0.3], [0.5, 0.3]], [sg * cs, 0, sg * sn], MT, RI, ZC);
      }
    } else if (home && R() < 0.3 && half > 2.4) {
      // or a roof window or two, lying in the slope
      const s = R() < 0.5 ? -1 : 1, d0 = half * (0.3 + 0.2 * R()), d1 = d0 + 0.95, lift = 0.07;
      if (d1 < half * 0.9) for (let q = R() < 0.4 ? 2 : 1; q > 0; q--) {
        const uc = r0 + (r1 - r0) * (0.2 + 0.6 * R()), va = vc + s * (half - d0), vb = vc + s * (half - d1);
        B.face([P(uc - 0.4, va, yAt(va) + lift), P(uc + 0.4, va, yAt(va) + lift), P(uc + 0.4, vb, yAt(vb) + lift), P(uc - 0.4, vb, yAt(vb) + lift)], [[q + 0.02, 0.02], [q + 0.98, 0.02], [q + 0.98, 0.98], [q + 0.02, 0.98]], UP, [L.SKYLIGHT, L.SKYLIGHT, sb, 255], [1, 1, F_WALL, 255], RC);
      }
    }
  } else if (flat && roof === 0) {
    // stacks stand on the party walls where there are any (Paris is full of them), otherwise a little way in from an edge
    let made = 0;
    const want = home ? (style.wall === 'stone' ? 2 : 1) : 0;
    for (let tries = 0; tries < 6 && made < want; tries++) {
      const k = Math.floor(R() * n), k2 = (k + 1) % n, dx = X[k2] - X[k], dz = Z[k2] - Z[k], len = Math.hypot(dx, dz); if (len < 2.6) continue;
      const party = CV[k] > he - 1.2, t = 0.25 + 0.5 * R(), inx = -dz / len, inz = dx / len;
      if (!party && tries < 3 && style.wall === 'stone') continue;
      const off = party ? 0.38 : Math.max(0.9 + 0.5 * R(), mans * 0.42 + 0.35), px = X[k] + dx * t + inx * off, pz = Z[k] + dz * t + inz * off;
      if (!inPoly(px + inx * 0.4, pz + inz * 0.4, X, Z, n) || R() > 0.9) continue;
      const hl = party ? Math.min(len * 0.3, 0.8 + 1.0 * R()) : 0.32 + 0.14 * R(), stackH = party ? 1.3 + 0.7 * R() : 0.9 + 0.6 * R();
      roofBox(B, px, pz, top - 0.25, top + stackH, dx / len, dz / len, hl, party ? 0.27 : 0.25, L.CHIMNEY, sb, SC); made++;
      if (paris) { const y = top + stackH, ux = dx / len * hl * 0.94, uz = dz / len * hl * 0.94, w = Math.max(1, Math.round(hl * 6)) / 6, u = (made + sb) % 6 / 6; ch.iron.face([[px - ux, y, pz - uz], [px + ux, y, pz + uz], [px + ux, y + 0.5, pz + uz], [px - ux, y + 0.5, pz - uz]], [[u, IRON.POTS / 4 + 0.004], [u + w, IRON.POTS / 4 + 0.004], [u + w, IRON.POTS / 4 + 0.244], [u, IRON.POTS / 4 + 0.244]], [inx, 0, inz], [L.IRON, L.IRON, sb, 255], [1, 1, 0, 255], C); }      // its row of clay pots
    }
    // a lift housing on the biggest flat roofs, roof lights on some others
    if (!mans && area > 170 && flat.length) {
      const tri = flat.map(f => { const a = Math.hypot(X[f[1]] - X[f[0]], Z[f[1]] - Z[f[0]]), b = Math.hypot(X[f[2]] - X[f[1]], Z[f[2]] - Z[f[1]]), c = Math.hypot(X[f[0]] - X[f[2]], Z[f[0]] - Z[f[2]]), per = a + b + c || 1,
        ar = Math.abs((X[f[1]] - X[f[0]]) * (Z[f[2]] - Z[f[0]]) - (X[f[2]] - X[f[0]]) * (Z[f[1]] - Z[f[0]])) / 2;
        return [2 * ar / per, (b * X[f[0]] + c * X[f[1]] + a * X[f[2]]) / per, (b * Z[f[0]] + c * Z[f[1]] + a * Z[f[2]]) / per]; }).sort((p, q) => q[0] - p[0]);
      let k = 0;
      if (tri[0][0] > 2.3 && area > 260 && (type >= 1 || area > 500) && R() < 0.8) { const [ri, x, z] = tri[k++]; B.small = 0; roofBox(B, x, z, top - 0.05, top + 2.3, cs, sn, Math.min(1.9, ri * 0.62), Math.min(1.35, ri * 0.45), L.ROOF_UNIT, sb, tint(0xb9b8b2), 0.994, 2.4, [0.955, 0.99]); B.small = 1; }
      for (let q = 0; q < 2 && k < tri.length; q++, k++) {
        const [ri, x, z] = tri[k]; if (ri < 1.5 || R() < 0.5) continue;
        const hl = 0.8, hw = 0.5, y = top + 0.14, p = (a, b) => [x + cs * a * hl - sn * b * hw, y, z + sn * a * hl + cs * b * hw];
        B.face([p(-1, -1), p(1, -1), p(1, 1), p(-1, 1)], [[0.02, 0.02], [0.98, 0.02], [0.98, 0.98], [0.02, 0.98]], UP, [L.SKYLIGHT, L.SKYLIGHT, sb, 255], [1, 1, 0, 255], RC);
      }
    }
  }
  B.small = 0;
}

/** Triangle list at one height. Index order is fixed so every face looks up. */
function flatGeo(t, y, uvs) {
  const n = t.v.length / 2, pos = new Float32Array(n * 3), uv = new Float32Array(n * 2), nor = new Float32Array(n * 3);
  for (let k = 0; k < n; k++) { const x = t.v[k * 2] * Q, z = t.v[k * 2 + 1] * Q; pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z; uv[k * 2] = x * uvs; uv[k * 2 + 1] = z * uvs; nor[k * 3 + 1] = 1; }
  const idx = new Uint32Array(t.i.length);
  for (let k = 0; k < t.i.length; k += 3) {
    const a = t.i[k], b = t.i[k + 1], c = t.i[k + 2];
    const up = (pos[b * 3 + 2] - pos[a * 3 + 2]) * (pos[c * 3] - pos[a * 3]) - (pos[b * 3] - pos[a * 3]) * (pos[c * 3 + 2] - pos[a * 3 + 2]) > 0;
    idx[k] = a; idx[k + 1] = up ? b : c; idx[k + 2] = up ? c : b;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
  return g;
}
/** Edges that belong to one triangle only: [ax, az, bx, bz, cx, cz] with c the third corner of that triangle. */
function boundary(t) {
  const m = new Map(), v = t.v, i = t.i;
  for (let k = 0; k < i.length; k += 3) for (let e = 0; e < 3; e++) {
    const a = i[k + e], b = i[k + (e + 1) % 3], c = i[k + (e + 2) % 3], key = a < b ? a * 1048576 + b : b * 1048576 + a, o = m.get(key);
    if (o) o.n++; else m.set(key, { a, b, c, n: 1 });
  }
  const out = [];
  for (const o of m.values()) if (o.n === 1) out.push([v[o.a * 2] * Q, v[o.a * 2 + 1] * Q, v[o.b * 2] * Q, v[o.b * 2 + 1] * Q, v[o.c * 2] * Q, v[o.c * 2 + 1] * Q]);
  return out;
}
/**
 * A strip of ground along a line. vr: the band of the road atlas it shows, as [v0, v1], or null for a texture laid out in world metres.
 * shift: metres to the side of the line (to the right of its direction, seen on the map). ul: metres of line per repeat of the atlas.
 */
function ribbon(out, pts, w, y, vr, shift = 0, hs = null, ul = 8) {
  const n = pts.length / 2, hw = w / 2, base = out.pos.length / 3, world = !vr, v0 = vr ? vr[0] : 0, v1 = vr ? vr[1] : 0; let d = 0;
  for (let k = 0; k < n; k++) {
    const x = pts[k * 2], z = pts[k * 2 + 1], kp = Math.max(0, k - 1), kn = Math.min(n - 1, k + 1);
    let tx = pts[kn * 2] - pts[kp * 2], tz = pts[kn * 2 + 1] - pts[kp * 2 + 1]; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    let m = 1;
    if (k) { const ax = x - pts[k * 2 - 2], az = z - pts[k * 2 - 1], al = Math.hypot(ax, az) || 1; d += al; if (k < n - 1) m = Math.min(1.8, 1 / Math.max(0.55, (ax * tx + az * tz) / al)); }
    const nx = -tz, nz = tx, cx = x + nx * shift, cz = z + nz * shift;
    const lx = cx + nx * hw * m, lz = cz + nz * hw * m, rx = cx - nx * hw * m, rz = cz - nz * hw * m, lift = hs && hs.sloped(cx, cz) ? 0.05 : 0;
    out.pos.push(lx, y + lift + (hs ? hs.at(lx, lz) : 0), lz, rx, y + lift + (hs ? hs.at(rx, rz) : 0), rz); if (world) out.uv.push((cx + nx * hw * m) * 0.5, (cz + nz * hw * m) * 0.5, (cx - nx * hw * m) * 0.5, (cz - nz * hw * m) * 0.5); else out.uv.push(d / ul, v0, d / ul, v1);
    if (k) { const a = base + k * 2 - 2; out.idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3); }
  }
}
function ribbonMesh(o, mat) {
  if (!o.pos.length) return null;
  const pos = new Float32Array(o.pos), nor = new Float32Array(pos.length); for (let k = 1; k < nor.length; k += 3) nor[k] = 1;
  const idx = new Uint32Array(o.idx);
  for (let k = 0; k < idx.length; k += 3) {     // make every triangle face up
    const a = idx[k], b = idx[k + 1], c = idx[k + 2];
    if ((pos[b * 3 + 2] - pos[a * 3 + 2]) * (pos[c * 3] - pos[a * 3]) - (pos[b * 3] - pos[a * 3]) * (pos[c * 3 + 2] - pos[a * 3 + 2]) < 0) { idx[k + 1] = c; idx[k + 2] = b; }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(o.uv), 2));
  g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.matrixAutoUpdate = false; return m;
}

/** Marks the ground a hand-made model stands on as closed: its `solids` (circles) and `boxes` (rectangles), given in the model's own XZ. */
function blockModel(nav, ud, x, z, th) {
  const { cell, ox, oz, w, h, data } = nav, cs = Math.cos(th), sn = Math.sin(th);
  const toWorld = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
  const mark = (cx, cz, R, test) => {
    const i0 = Math.max(0, Math.floor((cx - R - ox) / cell)), i1 = Math.min(w - 1, Math.ceil((cx + R - ox) / cell)), j0 = Math.max(0, Math.floor((cz - R - oz) / cell)), j1 = Math.min(h - 1, Math.ceil((cz + R - oz) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) if (test(ox + (i + 0.5) * cell - cx, oz + (j + 0.5) * cell - cz)) data[j * w + i] = 5;
  };
  for (const s of ud.solids || []) { const [cx, cz] = toWorld(s.x, s.z); mark(cx, cz, s.r, (dx, dz) => dx * dx + dz * dz <= s.r * s.r); }
  for (const b of ud.boxes || []) {
    const [cx, cz] = toWorld(b.x, b.z), a = th + (b.rot || 0), ca = Math.cos(a), sa = Math.sin(a), hw = b.w / 2, hd = b.d / 2;
    mark(cx, cz, Math.hypot(hw, hd), (dx, dz) => Math.abs(dx * ca - dz * sa) <= hw && Math.abs(dx * sa + dz * ca) <= hd);
  }
}
/** The same for the light: the model's footprint goes into the field (see makeField in city_bridges.js); `y` is how high it stands. */
function fieldModel(field, ud, x, z, th, y) {
  const cs = Math.cos(th), sn = Math.sin(th), toWorld = (lx, lz) => [x + lx * cs + lz * sn, z - lx * sn + lz * cs];
  for (const s of ud.solids || []) { const [cx, cz] = toWorld(s.x, s.z); field.shape(cx, cz, s.r, y, (dx, dz) => Math.hypot(dx, dz) - s.r); }
  for (const b of ud.boxes || []) {
    const [cx, cz] = toWorld(b.x, b.z), a = th + (b.rot || 0), ca = Math.cos(a), sa = Math.sin(a), hw = b.w / 2, hd = b.d / 2;
    field.shape(cx, cz, Math.hypot(hw, hd), y, (dx, dz) => { const qx = Math.abs(dx * ca - dz * sa) - hw, qz = Math.abs(dx * sa + dz * ca) - hd; return Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0); });
  }
}
function decodeNav(n) {
  const bin = atob(n.rle), data = new Uint8Array(n.w * n.h); let p = 0, val = 0, i = 0;
  while (i < bin.length) {
    let run = 0, sh = 0, b;
    do { b = bin.charCodeAt(i++); run += (b & 127) * 2 ** sh; sh += 7; } while (b & 128);
    if (val) data.fill(5, p, p + run);
    p += run; val ^= 1;
  }
  return { cell: n.cell, ox: n.ox, oz: n.oz, w: n.w, h: n.h, data };
}

/** Way-finding: a graph of the street centre lines for the long part, a small flood on the walk mask at both ends. */
function makeRouter(data, nav) {
  const { cell, ox, oz, w, h, data: D } = nav;
  const free = (i, j) => i >= 0 && j >= 0 && i < w && j < h && D[j * w + i] === 0;
  const fitC = (i, j) => { for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) if (!free(i + a, j + b)) return false; return true; };
  const ci = x => Math.floor((x - ox) / cell), cj = z => Math.floor((z - oz) / cell);
  const fitAt = (x, z) => fitC(ci(x), cj(z));
  const clear = (ax, az, bx, bz) => { const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.2); for (let k = 0; k <= n; k++) { const t = k / (n || 1); if (!fitAt(ax + (bx - ax) * t, az + (bz - az) * t)) return false; } return true; };
  // graph
  const N = [], key = new Map(), grid = new Map(), GS = 40;
  const node = (qx, qz) => {
    const k = qx * 131072 + qz; let i = key.get(k);
    if (i === undefined) { const x = qx * Q, z = qz * Q; if (!fitAt(x, z)) { key.set(k, -1); return -1; } i = N.length; N.push({ x, z, e: [] }); key.set(k, i); const g = Math.floor(x / GS) + ',' + Math.floor(z / GS); (grid.get(g) || grid.set(g, []).get(g)).push(i); }
    return i;
  };
  for (const r of data.roads) {
    if (!(r[2] & 4)) continue; let prev = -1;
    for (let k = 4; k < r.length; k += 2) { const i = node(r[k], r[k + 1]); if (i >= 0 && prev >= 0 && prev !== i) { const l = Math.hypot(N[i].x - N[prev].x, N[i].z - N[prev].z); N[prev].e.push(i, l); N[i].e.push(prev, l); } prev = i; }
  }
  /** Flood the fitting cells around (sx, sz). Returns helpers to read distances and paths inside the window. */
  function flood(sx, sz, R) {
    const i0 = Math.max(1, ci(sx - R)), j0 = Math.max(1, cj(sz - R)), i1 = Math.min(w - 2, ci(sx + R)), j1 = Math.min(h - 2, cj(sz + R)), ww = i1 - i0 + 1, hh = j1 - j0 + 1;
    if (ww < 1 || hh < 1) return null;
    const par = new Int32Array(ww * hh).fill(-1), dist = new Float32Array(ww * hh), qu = new Int32Array(ww * hh);
    let si = ci(sx), sj = cj(sz), found = fitC(si, sj);
    for (let r = 1; r < 6 && !found; r++) for (let b = -r; b <= r && !found; b++) for (let a = -r; a <= r && !found; a++) if (fitC(si + a, sj + b)) { si += a; sj += b; found = true; }
    if (!found || si < i0 || si > i1 || sj < j0 || sj > j1) return null;
    const s = (sj - j0) * ww + si - i0; let head = 0, tail = 0; qu[tail++] = s; par[s] = s;
    const DI = [1, -1, 0, 0, 1, 1, -1, -1], DJ = [0, 0, 1, -1, 1, -1, 1, -1];
    while (head < tail) {
      const c = qu[head++], a = c % ww, b = (c - a) / ww;
      for (let k = 0; k < 8; k++) {
        const a2 = a + DI[k], b2 = b + DJ[k]; if (a2 < 0 || b2 < 0 || a2 >= ww || b2 >= hh) continue;
        const d = b2 * ww + a2; if (par[d] !== -1 || !fitC(a2 + i0, b2 + j0)) continue;
        par[d] = c; dist[d] = dist[c] + (k > 3 ? 1.414 : 1) * cell; qu[tail++] = d;
      }
    }
    const idx = (x, z) => { const a = ci(x) - i0, b = cj(z) - j0; return a < 0 || b < 0 || a >= ww || b >= hh ? -1 : b * ww + a; };
    return {
      dist: (x, z) => { let c = idx(x, z); if (c >= 0 && par[c] === -1) { c = -1; const a = ci(x), b = cj(z); out: for (let r = 1; r < 5; r++) for (let q = -r; q <= r; q++) for (let p = -r; p <= r; p++) { const e = idx(ox + (a + p + 0.5) * cell, oz + (b + q + 0.5) * cell); if (e >= 0 && par[e] !== -1) { c = e; break out; } } } return c < 0 ? -1 : dist[c]; },
      path: (x, z) => {
        let c = idx(x, z); if (c < 0) return null;
        if (par[c] === -1) { let best = -1; const a = ci(x), b = cj(z); out: for (let r = 1; r < 5; r++) for (let q = -r; q <= r; q++) for (let p = -r; p <= r; p++) { const e = idx(ox + (a + p + 0.5) * cell, oz + (b + q + 0.5) * cell); if (e >= 0 && par[e] !== -1) { best = e; break out; } } if (best < 0) return null; c = best; }
        const pts = []; for (; ; c = par[c]) { const a = c % ww, b = (c - a) / ww; pts.push([ox + (a + i0 + 0.5) * cell, oz + (b + j0 + 0.5) * cell]); if (c === s) break; }
        pts.reverse();
        const out = [pts[0]]; let i = 0;
        while (i < pts.length - 1) { let j = Math.min(pts.length - 1, i + 120); while (j > i + 1 && !clear(pts[i][0], pts[i][1], pts[j][0], pts[j][1])) j = i + Math.max(1, (j - i) >> 1); out.push(pts[j]); i = j; }
        return out;
      },
    };
  }
  function nodesNear(x, z, R, fl) {
    const out = [];
    for (let gx = Math.floor((x - R) / GS); gx <= Math.floor((x + R) / GS); gx++) for (let gz = Math.floor((z - R) / GS); gz <= Math.floor((z + R) / GS); gz++)
      for (const i of grid.get(gx + ',' + gz) || []) { const d = fl.dist(N[i].x, N[i].z); if (d >= 0) out.push([i, d]); }
    return out;
  }
  function astar(starts, goals) {
    const g = new Float32Array(N.length).fill(Infinity), from = new Int32Array(N.length).fill(-1), done = new Uint8Array(N.length), goal = new Map(goals);
    let gx = 0, gz = 0; for (const [i] of goals) { gx += N[i].x; gz += N[i].z; } gx /= goals.length; gz /= goals.length;
    const hp = [], push = (i, f) => { hp.push([f, i]); let k = hp.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (hp[p][0] <= hp[k][0]) break; [hp[p], hp[k]] = [hp[k], hp[p]]; k = p; } };
    const pop = () => { const t = hp[0], l = hp.pop(); if (hp.length) { hp[0] = l; let k = 0; for (; ;) { const a = k * 2 + 1, b = a + 1; let m = k; if (a < hp.length && hp[a][0] < hp[m][0]) m = a; if (b < hp.length && hp[b][0] < hp[m][0]) m = b; if (m === k) break; [hp[m], hp[k]] = [hp[k], hp[m]]; k = m; } } return t; };
    const hh = i => Math.max(0, Math.hypot(N[i].x - gx, N[i].z - gz) - 60);
    for (const [i, d] of starts) { g[i] = d; push(i, d + hh(i)); }
    let best = -1, bestCost = Infinity;
    while (hp.length) {
      const [f, i] = pop(); if (done[i]) continue; done[i] = 1;
      if (f >= bestCost) break;
      if (goal.has(i)) { const c = g[i] + goal.get(i); if (c < bestCost) { bestCost = c; best = i; } }
      const e = N[i].e;
      for (let k = 0; k < e.length; k += 2) { const j = e[k], c = g[i] + e[k + 1]; if (c < g[j]) { g[j] = c; from[j] = i; push(j, c + hh(j)); } }
    }
    if (best < 0) return null;
    const path = []; for (let i = best; i >= 0; i = from[i]) path.push(i); path.reverse(); return path;
  }
  function route(ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az);
    if (d < 70) { const fl = flood(ax, az, d + 30); const p = fl && fl.path(bx, bz); if (p) { p[0] = [ax, az]; return p; } }
    const fa = flood(ax, az, 45), fb = flood(bx, bz, 45); if (!fa || !fb) return null;
    const sa = nodesNear(ax, az, 45, fa), sb = nodesNear(bx, bz, 45, fb); if (!sa.length || !sb.length) return null;
    const ids = astar(sa, sb); if (!ids) return null;
    const head = fa.path(N[ids[0]].x, N[ids[0]].z), tail = fb.path(N[ids[ids.length - 1]].x, N[ids[ids.length - 1]].z); if (!head || !tail) return null;
    head[0] = [ax, az]; tail.reverse(); tail[tail.length - 1] = tail.length > 1 ? tail[tail.length - 1] : [bx, bz];
    return head.concat(ids.slice(1, -1).map(i => [N[i].x, N[i].z]), ids.length > 1 ? tail : tail.slice(1));
  }
  return { route, fitAt, nodes: N.length, walkable: (x, z) => free(ci(x), cj(z)) };
}

/** Cuts a line into the stretches where keep(x, z, tx, tz) holds; it is asked once a metre, `shift` metres to the side. Returns point lists. */
function runs(pts, keep, shift = 0) {
  const out = []; let cur = null;
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], az = pts[k + 1], bx = pts[k + 2], bz = pts[k + 3], len = Math.hypot(bx - ax, bz - az); if (len < 1e-6) continue;
    const tx = (bx - ax) / len, tz = (bz - az) / len, m = Math.max(1, Math.ceil(len));
    for (let s = 0; s < m; s++) {
      const t = (s + 0.5) / m, ok = keep(ax + (bx - ax) * t - tz * shift, az + (bz - az) * t + tx * shift, tx, tz);
      if (ok && !cur) cur = [ax + (bx - ax) * s / m, az + (bz - az) * s / m];
      else if (!ok && cur) { if (s > 0) cur.push(ax + (bx - ax) * s / m, az + (bz - az) * s / m); if (cur.length >= 4) out.push(cur); cur = null; }
    }
    if (cur) cur.push(bx, bz);
  }
  if (cur && cur.length >= 4) out.push(cur);
  return out;
}

/**
 * Carriageways, cycle paths, tram rails and, on 'medium' and 'high', what is painted and set into them: kerb stones, zebra crossings
 * and stop lines at traffic lights, manhole lids, gully grates, the channel down the middle of a paved street.
 * The ground stays flat: a kerb is a row of stones, not a step.
 * `own(row)`, if given, says which roads another module draws (the square round a monument): nothing of them is drawn here, but the
 * kerbs and lane lines of the streets that meet them still stop there.
 * @returns { crossings: [{ x, z, tx, tz, w, sx, sz }], cells: [{ cx, cz, r, meshes }] }  crossings: centre of the stripes, the direction
 *          towards the junction, the width of the carriageway, the middle of the stop line before it
 */
function buildStreets({ data, hs, style, GT, rich, group, mk, off, matPlaza, field, own }) {
  const NB = GT.bands, vr = b => [1 - (b + 1) / NB + 4 / (NB * 128), 1 - b / NB - 4 / (NB * 128)];
  const strip = () => ({ pos: [], uv: [], idx: [] }), road = strip(), setts = strip(), steel = strip(), lines = strip();
  const CS = 384, cellMap = new Map(), cellAt = (x, z) => { const k = Math.floor(x / CS) + ',' + Math.floor(z / CS); let c = cellMap.get(k); if (!c) cellMap.set(k, c = strip()); return c; };
  const side = style.side || 'kerb';          // a side street: 'asphalt', 'setts', or the bricks of the pavement between two kerb lines
  // every carriageway, and a grid to ask what lies near a point
  const R = [], GS = 24, grid = new Map(), SG = [];        // SG: ax, az, bx, bz, half width, road, class, index of the piece
  const cellKey = (x, z) => Math.floor(x / GS) * 4096 + Math.floor(z / GS);
  for (const r of data.roads) {
    const cls = r[0], pts = densify(r.slice(4).map(v => v * Q), hs), w = r[1] * Q, other = !!own?.(r);
    if (cls === 5) { if (!other) ribbon(setts, pts, w, 0.016, null, 0, hs); R.push({ cls, pts, w, other }); continue; }
    if (cls === 7) { if (!other) ribbon(road, pts, 2.2, 0.04, vr(BAND.CYCLE), 0, hs); continue; }
    if (cls > 4) continue;
    const cw = cls <= 2 ? w : Math.min(w, 5.2), ri = R.length; R.push({ cls, pts, w: cw, bridge: r[2] & 1, other });
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const q = SG.length / 8, ax = pts[k], az = pts[k + 1], bx = pts[k + 2], bz = pts[k + 3], g = cw / 2 + 3.5; SG.push(ax, az, bx, bz, cw / 2, ri, cls, k);
      for (let i = Math.floor((Math.min(ax, bx) - g) / GS); i <= Math.floor((Math.max(ax, bx) + g) / GS); i++) for (let j = Math.floor((Math.min(az, bz) - g) / GS); j <= Math.floor((Math.max(az, bz) + g) / GS); j++) { const key = i * 4096 + j, c = grid.get(key); if (c) c.push(q); else grid.set(key, [q]); }
    }
  }
  /** Is the point on the carriageway of another road (made `grow` metres wider)? With a direction: only roads that cross it. */
  const hit = (x, z, self, grow, tx, tz, maxCls = 4) => {
    const c = grid.get(cellKey(x, z)); if (!c) return false;
    for (let q = 0; q < c.length; q++) {
      const o = c[q] * 8; if (SG[o + 5] === self || SG[o + 6] > maxCls) continue;
      const ax = SG[o], az = SG[o + 1], dx = SG[o + 2] - ax, dz = SG[o + 3] - az, l2 = dx * dx + dz * dz || 1e-9; let t = ((x - ax) * dx + (z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = x - ax - dx * t, ez = z - az - dz * t, rad = SG[o + 4] + grow; if (rad <= 0 || ex * ex + ez * ez > rad * rad) continue;
      if (tx !== undefined && Math.abs(tx * dz - tz * dx) < 0.5 * Math.sqrt(l2)) continue;
      return true;
    }
    return false;
  };
  const KV = vr(BAND.KERB), KW = [KV[1], KV[0]], drains = [];          // drains: where a channel ends
  R.forEach((o, ri) => {
    const { cls, pts, w } = o; if (o.other) return;
    if (cls === 5) {
      // the channel down the middle: between two rows of houses only, not across a square
      if (rich && w >= 3) for (const p of runs(pts, (x, z, tx, tz) => !hit(x, z, -1, 0.3) && field.between(x, z, tx, tz))) if (Math.hypot(p[p.length - 2] - p[0], p[p.length - 1] - p[1]) > 5) {
        ribbon(cellAt(p[0], p[1]), p, 0.56, 0.03, vr(BAND.GUTTER), 0, hs);
        const m = p.length; drains.push([p[0], p[1], p[2] - p[0], p[3] - p[1]], [p[m - 2], p[m - 1], p[m - 4] - p[m - 2], p[m - 3] - p[m - 1]]);
      }
      return;
    }
    if (cls <= 2) {
      // lane markings stop where another main road crosses
      const band = w >= 14 ? BAND.ROAD4 : w >= 5.5 ? BAND.ROAD2 : BAND.ROAD, cross = (x, z, tx, tz) => hit(x, z, ri, 1, tx, tz, 2);
      if (band === BAND.ROAD || !rich) ribbon(road, pts, w, 0.032, vr(band), 0, hs, ROAD_TILE);          // 'low' keeps one strip per road, as before
      else { for (const p of runs(pts, (x, z, tx, tz) => !cross(x, z, tx, tz))) ribbon(road, p, w, 0.032, vr(band), 0, hs, ROAD_TILE); for (const p of runs(pts, cross)) ribbon(road, p, w, 0.032, vr(BAND.ROAD), 0, hs, ROAD_TILE); }
    } else if (side === 'asphalt') ribbon(road, pts, w, 0.024, vr(BAND.ROAD), 0, hs, ROAD_TILE);
    else if (side === 'setts') ribbon(setts, pts, w, 0.016, null, 0, hs);
    else if (!rich) { ribbon(lines, pts, 0.24, 0.024, null, w / 2, hs); ribbon(lines, pts, 0.24, 0.024, null, -w / 2, hs); }
    // kerb stones along both edges; they stop where another carriageway opens
    if (rich && (cls <= 3 || side === 'kerb')) for (const sg of [-1, 1]) {
      const sh = sg * (w / 2 + 0.11);
      for (const p of runs(pts, (x, z) => !hit(x, z, ri, -0.14), sh)) ribbon(cellAt(p[0], p[1]), p, 0.3, 0.044, sg > 0 ? KV : KW, sh, hs);
    }
  });
  for (const l of data.rail) { const pts = densify(l.map(v => v * Q), hs); ribbon(steel, pts, 0.09, 0.05, [0.5, 0.5], 0.7175, hs); ribbon(steel, pts, 0.09, 0.05, [0.5, 0.5], -0.7175, hs); }

  const crossings = [];
  if (rich) {
    // a flat piece lying on the street: hl metres along (tx, tz), hw across; u runs across, v along
    const quad = (x, z, tx, tz, hl, hw, y, u0, u1, v) => {
      const out = cellAt(x, z), nx = -tz, nz = tx, b = out.pos.length / 3;
      for (const [a, c] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) { const px = x + tx * hl * a + nx * hw * c, pz = z + tz * hl * a + nz * hw * c; out.pos.push(px, y + hs.at(px, pz), pz); out.uv.push(c < 0 ? u0 : u1, a < 0 ? v[0] : v[1]); }
      out.idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    };
    const ZV = vr(BAND.ZEBRA), CV = vr(BAND.COVERS);
    for (const [x, z, dx, dz] of drains) { const l = Math.hypot(dx, dz) || 1; quad(x, z, dx / l, dz / l, 0.3, 0.3, 0.046, 0.254, 0.496, CV); }          // a channel runs into a grate
    // stripes across the whole carriageway at (x, z); a stop line across the right-hand half, `back` metres before them
    const cross = (x, z, tx, tz, w, back = 2.9) => {
      for (const c of crossings) if (Math.hypot(c.x - x, c.z - z) < 7) return;
      const sx = x - tx * back, sz = z - tz * back, half = w >= 5.5;
      quad(x, z, tx, tz, 1.5, w / 2 - 0.12, 0.047, 0.25, 0.25 + (w / 2 - 0.12), ZV);
      if (half) quad(sx - tz * w / 4, sz + tx * w / 4, tx, tz, 0.2, w / 4 - 0.14, 0.047, 0.504, 0.746, CV); else quad(sx, sz, tx, tz, 0.2, w / 2 - 0.14, 0.047, 0.504, 0.746, CV);
      crossings.push({ x, z, tx, tz, w, sx, sz });
    };
    const SIG = data.signals || [];
    for (let s = 0; s + 1 < SIG.length; s += 2) {
      const px = SIG[s] * Q, pz = SIG[s + 1] * Q, c = grid.get(cellKey(px, pz)); if (!c) continue;
      let best = 3, bo = -1, bt = 0;
      for (let q = 0; q < c.length; q++) {
        const o = c[q] * 8; if (SG[o + 6] > 3) continue;
        const ax = SG[o], az = SG[o + 1], dx = SG[o + 2] - ax, dz = SG[o + 3] - az, l2 = dx * dx + dz * dz || 1e-9; let t = ((px - ax) * dx + (pz - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const d = Math.hypot(px - ax - dx * t, pz - az - dz * t); if (d < best) { best = d; bo = o; bt = t; }
      }
      if (bo < 0) continue;
      const ro = R[SG[bo + 5]], pts = ro.pts, k = SG[bo + 7]; if (ro.other) continue; let before = 0, after = 0;
      for (let j = 0; j + 3 < pts.length; j += 2) { const l = Math.hypot(pts[j + 2] - pts[j], pts[j + 3] - pts[j + 1]); if (j < k) before += l; else if (j > k) after += l; else { before += l * bt; after += l * (1 - bt); } }
      const dx = SG[bo + 2] - SG[bo], dz = SG[bo + 3] - SG[bo + 1], l = Math.hypot(dx, dz) || 1, x = SG[bo] + dx * bt, z = SG[bo + 1] + dz * bt;
      if (Math.min(before, after) > 6.5) {       // a light some way before its junction: stop at the light, cross just beyond it
        const dir = after <= before ? 1 : -1, tx = dx / l * dir, tz = dz / l * dir;
        if (!hit(x + tx * 2.9, z + tz * 2.9, SG[bo + 5], 0.5)) cross(x + tx * 2.9, z + tz * 2.9, tx, tz, ro.w); else cross(x, z, tx, tz, ro.w);
        continue;
      }
      // a light on the junction itself: every street that ends here gets a crossing, clear of the others
      const arms = [];
      for (const q of R) {
        if (q.cls > 3) continue; const p = q.pts, n = p.length;
        if (Math.hypot(p[0] - px, p[1] - pz) < 2.5) arms.push([q, p[0], p[1], p[2] - p[0], p[3] - p[1]]);
        if (Math.hypot(p[n - 2] - px, p[n - 1] - pz) < 2.5) arms.push([q, p[n - 2], p[n - 1], p[n - 4] - p[n - 2], p[n - 3] - p[n - 1]]);
      }
      if (arms.length < 3) { const dir = after <= before ? 1 : -1; cross(x, z, dx / l * dir, dz / l * dir, ro.w); continue; }
      let wmax = 0; for (const a of arms) wmax = Math.max(wmax, a[0].w);
      for (const [q, ax, az, ex, ez] of arms) {
        const el = Math.hypot(ex, ez) || 1, d = wmax / 2 + 2.6, len = q.pts.reduce((sum, v, i, p) => i >= 2 && i % 2 === 0 ? sum + Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]) : sum, 0);
        if (len > d + 5 && !q.other) cross(ax + ex / el * d, az + ez / el * d, -ex / el, -ez / el, q.w);
      }
    }
    // lids and grates, here and there along the streets that carry cars
    const rnd = rng(9173 + data.roads.length);
    R.forEach((o, ri) => {
      if (o.cls > 3 || o.bridge || o.other) return; const { pts, w } = o;
      let next = 8 + 40 * rnd(), nextG = 5 + 30 * rnd(), d = 0, gs = rnd() < 0.5 ? 1 : -1;
      for (let k = 0; k + 3 < pts.length; k += 2) {
        const ax = pts[k], az = pts[k + 1], dx = pts[k + 2] - ax, dz = pts[k + 3] - az, len = Math.hypot(dx, dz); if (len < 1e-6) continue;
        const tx = dx / len, tz = dz / len;
        while (next < d + len || nextG < d + len) {
          const grate = nextG < next, at = (grate ? nextG : next) - d, s = grate ? gs * (w / 2 - 0.3) : (rnd() < 0.5 ? -1 : 1) * w * (0.14 + 0.16 * rnd()), x = ax + tx * at - tz * s, z = az + tz * at + tx * s;
          const lid = !grate && rnd() < 0.25;
          if (hs.dist(x, z) <= 0 && !hit(x, z, ri, 0.4)) {
            if (grate) quad(x, z, tx, tz, 0.26, 0.2, 0.046, 0.254, 0.496, CV); else if (lid) quad(x, z, tx, tz, 0.2, 0.2, 0.046, 0.754, 0.996, CV); else quad(x, z, tx, tz, 0.36, 0.36, 0.046, 0.004, 0.246, CV);
          }
          if (grate) { nextG += 34 + 26 * rnd(); gs = -gs; } else next += 45 + 55 * rnd();
        }
        d += len;
      }
    });
  }

  const add = (o, mat, cull = false) => { const m = ribbonMesh(o, mat); if (m) { m.frustumCulled = cull; group.add(m); } return m; };
  add(road, rich ? mk(GT.ribbon, { roughness: 0.9, ...off(3) }) : new THREE.MeshStandardMaterial({ map: GT.ribbon, roughness: 0.9, ...off(3) }));
  if (lines.pos.length) add(lines, mk(GT.setts, { color: 0xd9d6cf, ...off(4) }));
  add(setts, matPlaza);
  add(steel, new THREE.MeshStandardMaterial({ color: 0x9a9da0, roughness: 0.32, metalness: 0.85, ...off(8) }));
  const cells = [];
  if (cellMap.size) {
    const mat = mk(GT.ribbon, { roughness: 0.86, ...off(6) });
    for (const o of cellMap.values()) { const m = add(o, mat, true); if (m) { const bs = m.geometry.boundingSphere; cells.push({ cx: bs.center.x, cz: bs.center.z, r: bs.radius, meshes: [m] }); } }
  }
  return { crossings, cells };
}

// what hangs out over the pavement, drawn small and plain: [category, background, drawing]
const PICS = ['cafe', 'food', 'bar', 'hotel', 'shop', 'market', 'rental'];
const AWNING = [['#2f5a41', '#ece4cf'], ['#8f2f2a', '#ece4cf'], ['#24405f', '#eeeae0'], ['#6b1f2a', null], ['#23382c', null], ['#c9973a', '#efe8d6']];
function drawPic(g, kind, x, y, s, bg, fg) {
  g.save(); g.translate(x, y);
  g.fillStyle = bg; g.beginPath(); g.roundRect(2, 2, s - 4, s - 4, 9); g.fill(); g.strokeStyle = fg; g.lineWidth = 2; g.beginPath(); g.roundRect(6, 6, s - 12, s - 12, 6); g.stroke();
  g.fillStyle = fg; g.lineWidth = 3.5; g.lineCap = 'round'; g.lineJoin = 'round';
  const c = s / 2;
  if (kind === 'cafe') { g.beginPath(); g.roundRect(c - 13, c - 4, 22, 17, [2, 2, 8, 8]); g.fill(); g.beginPath(); g.arc(c + 11, c + 3, 6, -1.4, 1.4); g.stroke(); g.lineWidth = 2.5; for (const dx of [-7, 0]) { g.beginPath(); g.moveTo(c + dx, c - 9); g.quadraticCurveTo(c + dx + 4, c - 14, c + dx, c - 19); g.stroke(); } }
  else if (kind === 'food') { g.beginPath(); g.moveTo(c - 9, c - 17); g.lineTo(c - 9, c + 17); g.moveTo(c - 14, c - 17); g.lineTo(c - 14, c - 6); g.quadraticCurveTo(c - 9, c - 1, c - 4, c - 6); g.lineTo(c - 4, c - 17); g.stroke(); g.beginPath(); g.moveTo(c + 9, c + 17); g.lineTo(c + 9, c - 17); g.quadraticCurveTo(c + 17, c - 8, c + 9, c + 1); g.stroke(); }
  else if (kind === 'bar') { g.beginPath(); g.moveTo(c - 13, c - 15); g.lineTo(c + 13, c - 15); g.lineTo(c, c + 1); g.closePath(); g.fill(); g.beginPath(); g.moveTo(c, c); g.lineTo(c, c + 15); g.moveTo(c - 8, c + 16); g.lineTo(c + 8, c + 16); g.stroke(); }
  else if (kind === 'hotel') { g.beginPath(); g.moveTo(c - 15, c - 6); g.lineTo(c - 15, c + 14); g.moveTo(c - 15, c + 7); g.lineTo(c + 15, c + 7); g.lineTo(c + 15, c + 14); g.stroke(); g.beginPath(); g.roundRect(c - 4, c - 3, 19, 8, 3); g.fill(); g.beginPath(); g.arc(c - 9, c + 1, 4, 0, 7); g.fill(); }
  else if (kind === 'shop') { g.beginPath(); g.roundRect(c - 13, c - 7, 26, 23, 3); g.fill(); g.beginPath(); g.arc(c, c - 7, 7, Math.PI, 0); g.stroke(); }
  else if (kind === 'market') { g.beginPath(); g.moveTo(c - 15, c - 3); g.lineTo(c + 15, c - 3); g.lineTo(c + 10, c + 15); g.lineTo(c - 10, c + 15); g.closePath(); g.fill(); g.beginPath(); g.arc(c, c - 3, 11, Math.PI, 0); g.stroke(); }
  else { g.lineWidth = 3; for (const dx of [-10, 10]) { g.beginPath(); g.arc(c + dx, c + 7, 8, 0, 7); g.stroke(); } g.beginPath(); g.moveTo(c - 10, c + 7); g.lineTo(c - 3, c - 7); g.lineTo(c + 6, c - 7); g.lineTo(c + 10, c + 7); g.moveTo(c - 3, c - 7); g.lineTo(c + 1, c + 7); g.moveTo(c - 7, c - 11); g.lineTo(c, c - 11); g.stroke(); }
  g.restore();
}

/**
 * Name boards over the shop fronts and, on 'medium' and 'high', hanging signs and awnings: one mesh with one texture.
 * A board takes the width the front gives it and its strip in the texture has the same shape, so no letter is stretched.
 */
function buildSigns(places, names, fronts, group, rich) {
  const list = places.map((p, i) => ({ p, i, n: names[i], f: fronts.get(p.b) })).filter(o => o.f);
  if (!list.length) return null;
  const CHh = 40, AW = 2048, PIC = 64;
  // a board is as wide as its name needs, if the front has the room: 2.4, 3.6 or 4.8 m
  const FF = '"Sofia Sans", "Helvetica Neue", Arial, sans-serif', meas = document.createElement('canvas').getContext('2d'); meas.font = `600 22px ${FF}`;
  for (const o of list) {
    const room = o.f.len - 0.5, need = meas.measureText(o.n).width + 26, max = rich && room >= 4.8 ? 4.8 : rich && room >= 3.6 ? 3.6 : Math.min(2.4, o.f.len - 0.3);
    o.wq = max > 2.4 && need <= 256 ? 2.4 : max > 3.6 && need <= 384 ? 3.6 : max; o.cw = o.wq > 4 ? 512 : o.wq > 3 ? 384 : 256;
  }
  let px = 0, py = 0;
  for (const o of [...list].sort((a, b) => b.cw - a.cw)) { if (px + o.cw > AW) { px = 0; py += CHh; } o.x = px; o.y = py; px += o.cw; }
  const picY = py + CHh, H = picY + (rich ? PIC : 0);
  const c = document.createElement('canvas'); c.width = AW; c.height = H; const g = c.getContext('2d');
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const pos = [], uv = [], nor = [], glow = [], idx = [];
  const quad = (P, U, n, gl) => { const b = pos.length / 3; for (let q = 0; q < 4; q++) { pos.push(P[q][0], P[q][1], P[q][2]); uv.push(U[q][0], 1 - U[q][1] / H); nor.push(n[0], n[1], n[2]); glow.push(gl); } idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  if (rich) {
    PICS.forEach((k, q) => { const [bg, fg] = SIGN[k] || SIGN.shop; drawPic(g, k, q * PIC, picY, PIC, bg, fg); });
    AWNING.forEach(([a, b], q) => {
      const x = (PICS.length + q) * PIC; g.fillStyle = a; g.fillRect(x, picY, PIC, PIC);
      if (b) { g.fillStyle = b; for (let s = 0; s < 4; s++) g.fillRect(x + s * 16 + 8, picY, 8, PIC); }
      g.fillStyle = 'rgba(0,0,0,0.22)'; g.fillRect(x, picY + 46, PIC, 2); g.fillStyle = 'rgba(0,0,0,0.12)'; g.fillRect(x, picY + 48, PIC, 16);
    });
    g.fillStyle = '#17181a'; g.fillRect((PICS.length + AWNING.length) * PIC, picY, 16, PIC);
  }
  list.forEach(o => {
    const { x, y, cw } = o, [bg, fg] = SIGN[o.p.c] || SIGN.shop;
    g.fillStyle = bg; g.fillRect(x, y, cw, CHh); g.fillStyle = 'rgba(255,255,255,0.14)'; g.fillRect(x, y, cw, 2); g.fillStyle = 'rgba(0,0,0,0.3)'; g.fillRect(x, y + CHh - 2, cw, 2);
    if (rich) { g.strokeStyle = fg; g.globalAlpha = 0.35; g.lineWidth = 1; g.strokeRect(x + 4.5, y + 4.5, cw - 9, CHh - 9); g.globalAlpha = 1; }
    // "Bakkerij De Gouden Tulp": the trade in small capitals above, the name below
    const two = o.n.length > 17 && o.n.match(/^(.*?)\s((?:De|Het|Le|La|Les|L'|Der|Die|Das|Zum|Zur|Den|Det)\s?.*)$/);
    const line = (text, size, yy, weight = 600) => { let fs = size; g.font = `${weight} ${fs}px ${FF}`; const tw = g.measureText(text).width; if (tw > cw - 22) { fs = Math.max(10, fs * (cw - 22) / tw); g.font = `${weight} ${fs}px ${FF}`; } g.fillText(text, x + cw / 2, yy); };
    g.fillStyle = fg;
    if (two && cw < 384) { g.globalAlpha = 0.82; line(two[1].toLocaleUpperCase('en'), 11, y + 10, 800); g.globalAlpha = 1; line(two[2], 21, y + 26); }
    else line(o.n, cw > 256 ? 23 : 25, y + CHh / 2 + 1);
    const f = o.f, wq = o.wq, hq = wq * CHh / cw, yc = f.base + f.fh * 0.885, mx = (f.ax + f.bx) / 2 + f.nx * 0.13, mz = (f.az + f.bz) / 2 + f.nz * 0.13;
    const tx = (f.ax - f.bx) / f.len, tz = (f.az - f.bz) / f.len, N = [f.nx, 0, f.nz];      // the viewer's left is corner B
    const hsh = ((o.i * 2654435761) >>> 0) / 4294967296, hs2 = ((o.i * 40503 + 977) * 2246822519 >>> 0) / 4294967296;
    quad([[mx - tx * wq / 2, yc - hq / 2, mz - tz * wq / 2], [mx + tx * wq / 2, yc - hq / 2, mz + tz * wq / 2], [mx + tx * wq / 2, yc + hq / 2, mz + tz * wq / 2], [mx - tx * wq / 2, yc + hq / 2, mz - tz * wq / 2]],
      [[x + 0.5, y + CHh - 0.5], [x + cw - 0.5, y + CHh - 0.5], [x + cw - 0.5, y + 0.5], [x + 0.5, y + 0.5]], N, hsh < 0.3 ? 0.3 : 1);
    if (!rich) return;
    const shop = f.gr === L.SHOP || f.gr === L.SHOP_B || f.gr === L.SHOP_C, pk = PICS.indexOf(o.p.c);
    if (pk >= 0 && hs2 < 0.5 && f.len > 2.4) {
      // a sign that hangs out from the wall at one end of the front, on an iron arm
      const e = hsh < 0.5 ? 1 : -1, wx = (f.ax + f.bx) / 2 + tx * e * (f.len / 2 - 0.16), wz = (f.az + f.bz) / 2 + tz * e * (f.len / 2 - 0.16), yb = f.base + f.fh * 0.9, S = 0.5, T = [-tx, 0, -tz];
      const at = (d, yy) => [wx + f.nx * d, yy, wz + f.nz * d], u0 = pk * PIC + 1, u1 = pk * PIC + PIC - 1, dk = (PICS.length + AWNING.length) * PIC + 4;
      quad([at(0.16, yb - S / 2), at(0.16 + S, yb - S / 2), at(0.16 + S, yb + S / 2), at(0.16, yb + S / 2)], [[u0, picY + PIC - 1], [u1, picY + PIC - 1], [u1, picY + 1], [u0, picY + 1]], T, 0.6);
      quad([at(0, yb + S / 2 + 0.02), at(0.2 + S, yb + S / 2 + 0.02), at(0.2 + S, yb + S / 2 + 0.06), at(0, yb + S / 2 + 0.06)], [[dk, picY + 40], [dk + 8, picY + 40], [dk + 8, picY + 20], [dk, picY + 20]], T, 0);
    }
    const y1 = f.base + f.fh * 0.795, want = { cafe: 0.65, food: 0.6, bar: 0.5, market: 0.5, shop: 0.35, hotel: 0.3 }[o.p.c] || 0;
    if (shop && hs2 > 1 - want && y1 > 2.42 && f.len > 2.6) {
      // an awning over the shop window, with a hanging edge
      const wa = Math.min(f.len - 0.5, 5.6), drop = Math.min(0.42, y1 - 2.28), out = 1.05, ak = PICS.length + [[0, 2, 5, 1], [1, 3, 5, 0], [4, 3, 2, 4], [0, 5, 1, 0], [2, 4, 3, 5], [3, 4, 3, 2]][Math.max(0, ['cafe', 'food', 'bar', 'market', 'shop', 'hotel'].indexOf(o.p.c))][(hsh * 4) | 0];
      const cxm = (f.ax + f.bx) / 2, czm = (f.az + f.bz) / 2, at = (sgn, d, yy) => [cxm + tx * sgn * wa / 2 + f.nx * d, yy, czm + tz * sgn * wa / 2 + f.nz * d], u0 = ak * PIC + 1, u1 = ak * PIC + PIC - 1, nl = Math.hypot(out, drop);
      quad([at(-1, out, y1 - drop), at(1, out, y1 - drop), at(1, 0.1, y1), at(-1, 0.1, y1)], [[u0, picY + 46], [u1, picY + 46], [u1, picY + 1], [u0, picY + 1]], [f.nx * drop / nl, out / nl, f.nz * drop / nl], 0);
      quad([at(-1, out, y1 - drop - 0.15), at(1, out, y1 - drop - 0.15), at(1, out, y1 - drop), at(-1, out, y1 - drop)], [[u0, picY + PIC - 1], [u1, picY + PIC - 1], [u1, picY + 48], [u0, picY + 48]], N, 0);
    }
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(nor), 3)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv.map((v, k) => k % 2 ? v : v / AW)), 2));
  geo.setIndex(idx); geo.computeBoundingSphere();
  const mat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.05, roughness: 0.6, side: THREE.DoubleSide });
  if (rich) {
    // boards are lit at night, some brightly and some hardly; cloth and iron are not. Rounded corners are cut out.
    geo.setAttribute('aGlow', new THREE.BufferAttribute(new Float32Array(glow), 1)); mat.alphaTest = 0.5;
    mat.onBeforeCompile = sh => {
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aGlow; varying float vGlow;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGlow = aGlow;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vGlow;').replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vGlow;');
    };
    mat.customProgramCacheKey = () => 'citySigns';
  }
  const m = new THREE.Mesh(geo, mat); m.matrixAutoUpdate = false; m.receiveShadow = rich; group.add(m);          // one mesh for the district: as a shadow caster it would be drawn whole every frame
  return { mesh: m, mat, tex };
}

/** Building a district takes seconds on a phone: between its parts the browser gets a turn, so that it does not take the page for a dead one. */
const breathe = () => new Promise(done => setTimeout(done));

/**
 * @param data  a district module (data/districts/<id>.js)
 * @param opts  { quality: 'low' | 'medium' | 'high' }
 */
export async function buildCity(data, opts = {}) {
  const t0 = performance.now(), style = STYLE[data.city] || STYLE.ams, quality = opts.quality || 'medium';
  const group = new THREE.Group(); group.name = 'city:' + data.id;
  const U = { uNight: { value: 0 }, uT: { value: 0 }, uWet: { value: 0 } };
  // 'medium' and 'high' get the full look (see facadeMaterial); 'low' stays as light as it was
  const rich = quality !== 'low';
  const FAC = makeFacadeArray(rich ? 1 : 0.5, style); await breathe();
  const GT = makeGroundTextures(style, rich), LM = FAC.map; await breathe();
  const matWall = facadeMaterial(FAC, GT.detail, U, false, rich, style), matCut = facadeMaterial(FAC, GT.detail, U, true, rich, style);
  // Paris: ironwork near the player. matFar: the same walls with balconies and dormers drawn flat, for where the real ones are not shown
  const paris = rich && style.wall === 'stone', matIron = paris ? ironMaterial(FAC) : null, matFar = paris || rich && style.mansard ? facadeMaterial(FAC, GT.detail, U, false, rich, style, 1) : null;
  const HX = data.size[0] / 2, HZ = data.size[1] / 2, M = data.margin;
  const nav = decodeNav(data.nav);
  const extra = EXTRAS[data.id] ? await (await EXTRAS[data.id]()).default({ data, group, nav, U, style, quality }) : null;      // [px:etoile]
  // ---- landmarks modelled by hand (js/gfx/landmarks.js). They go in before the way-finding graph is made, because they block ground.
  const models = []; let LMK = null;
  if ((data.names || []).some(nm => nm.model)) { try { LMK = await import('../gfx/landmarks.js'); } catch (e) { console.warn('city: landmark models are not available', e); } }
  // where the houses stand and how high: the ground gets its soft dark along the walls from this, the walls their share of sky
  const field = rich ? makeField(-HX - M, -HZ - M, HX + M, HZ + M) : null;
  if (field) {
    const X = [], Z = [];
    for (const row of data.b) {
      const n = (row.length - 9) / 3; if (n < 3 || row[1] === 5) continue;
      const mh = row[4] * Q, ground = mh < 0.6 && row[8] % 10 !== 4; X.length = Z.length = 0;          // light falls through a glass roof (Paris: the Canopée, where one arrives): no dark ground under it
      for (let k = 0; k < n; k++) { X.push(row[9 + k * 3] * Q); Z.push(row[10 + k * 3] * Q); }
      const top = Math.max(row[0] * Q, mh + 2), rh = row[2] > 0 ? Math.min(row[3] * Q, (top - mh) * 0.6) : 0;
      field.fill(X, Z, n, top - rh * 0.6, top - rh, ground);
      if (ground) for (let k = 0; k < n; k++) { const k2 = (k + 1) % n; if (row[11 + k * 3] * Q < 0.6) field.wall(X[k], Z[k], X[k2], Z[k2]); }
    }
    if (style.mansard) for (const r of data.roads) if (r[0] <= 5) for (let k = 4; k + 3 < r.length; k += 2) field.street(r[k] * Q, r[k + 1] * Q, r[k + 2] * Q, r[k + 3] * Q, r[1] * Q / 2 + 1);          // which sides of a house look onto a street
    // the ground is a little darker round the foot of a tree too, under its crown
    for (let k = 0; k + 1 < data.trees.length; k += 2) { const x = data.trees[k] * Q, z = data.trees[k + 1] * Q; field.wall(x, z, x, z, 0.55); }
  }
  for (const nm of LMK ? data.names : []) {
    const make = nm.model && LMK.LANDMARK_MODELS[nm.model]; if (!make) continue;
    let obj; try { obj = make(nm.opts || {}); } catch (e) { console.warn('city: landmark model failed', nm.model, e); continue; }
    const x = nm.x * Q, z = nm.z * Q, th = Math.PI - (nm.face || 0) * Math.PI / 180;      // face: compass bearing of the model's front (its +Z)
    obj.position.set(x, nm.y === 'water' ? style.waterY : (nm.y || 0), z); obj.rotation.y = th; obj.updateMatrixWorld(true); group.add(obj); models.push(obj);
    if (!nm.y) { blockModel(nav, obj.userData || {}, x, z, th); if (field) fieldModel(field, obj.userData || {}, x, z, th, Math.min(18, new THREE.Box3().setFromObject(obj).max.y)); }
  }
  await breathe();
  const router = makeRouter(data, nav);
  const hs = makeHeights(data.water, -HX - M, -HZ - M, HX + M, HZ + M);
  extra?.heights?.(hs);      // [px:etoile] sunken carriageways: may wrap hs.at before anything is placed
  const trash = [FAC.tex, ...Object.values(GT), matWall, matCut];

  // ---- buildings, in chunks
  const chunks = new Map(), fronts = new Map();
  const chunkOf = (x, z) => { const a = Math.floor((x + HX + M) / CH), b = Math.floor((z + HZ + M) / CH), k = a + ',' + b; let c = chunks.get(k); if (!c) { c = { wall: new Batch(LM), cut: new Batch(LM), iron: new Batch(LM), cx: (a + 0.5) * CH - HX - M, cz: (b + 0.5) * CH - HZ - M, r: CH * 0.71, meshes: [], fronts }; chunks.set(k, c); } return c; };
  const placeAt = new Map(); data.places.forEach((p, i) => placeAt.set(p.b + ':' + p.e, i));
  const ctx = { style, placeAt, places: data.places, chunkOf, field, rich, tints: [], taken: rich ? makeOutlines(data.b) : null };
  for (let bi = 0; bi < data.b.length; bi++) { if (bi % 1000 === 0) await breathe(); if (!extra?.ownBuilding?.(bi)) addBuilding(data.b[bi], bi, ctx); }      // [px:etoile] kiosks are models
  await breathe();

  // ---- quays, bridge sides and railings (they use the facade material too)
  const edge = new Batch(LM), rail = new Batch(LM), wy = style.waterY, QC = tint(style.quay), lim = (x, z) => Math.abs(x) > HX + M - 0.4 || Math.abs(z) > HZ + M - 0.4;
  const waterEdges = boundary(data.water).filter(e => !(lim(e[0], e[1]) && lim(e[2], e[3])));
  for (const [ax, az, bx, bz, cx, cz] of waterEdges) {
    const len = Math.hypot(bx - ax, bz - az); if (len < 0.05) continue;
    let nx = (bz - az) / len, nz = -(bx - ax) / len; if (nx * (cx - ax) + nz * (cz - az) < 0) { nx = -nx; nz = -nz; }
    edge.face([[ax, wy - 0.5, az], [bx, wy - 0.5, bz], [bx, 0, bz], [ax, 0, az]], [[0, 1 + (wy - 0.5) / 3.2], [len / 2, 1 + (wy - 0.5) / 3.2], [len / 2, 1], [0, 1]], [nx, 0, nz], [L.QUAY, L.QUAY, 0, 255], [1, 1, 0], QC);
  }
  const bulbs = bridgeSides(boundary(data.bridge), hs, 0.012, (p, uv, nrm) => edge.face(p, uv, nrm, [L.QUAY, L.QUAY, 0, 255], [1, 1, 0], QC));
  for (const l of data.parapets) {
    const pts = densify(l.map(v => v * Q), hs, 1.25); let d = 0;
    for (let k = 0; k + 3 < pts.length; k += 2) {
      const ax = pts[k], az = pts[k + 1], bx = pts[k + 2], bz = pts[k + 3], len = Math.hypot(bx - ax, bz - az); if (len < 0.05) continue;
      const ya = hs.at(ax, az), yb = hs.at(bx, bz);
      rail.face([[ax, ya - 0.04, az], [bx, yb - 0.04, bz], [bx, yb + 1.05, bz], [ax, ya + 1.05, az]], [[d / 2, 0.01], [(d + len) / 2, 0.01], [(d + len) / 2, 0.99], [d / 2, 0.99]], [(bz - az) / len, 0, -(bx - ax) / len], [L.RAIL, L.RAIL, 0, 255], [1, 1, 0], QC);
      d += len;
    }
  }
  for (const m of [edge.mesh(matWall, true), rail.mesh(matCut, false)]) if (m) { m.frustumCulled = false; group.add(m); }

  // ---- ground
  const fieldTex = field ? field.texture() : null; if (fieldTex) trash.push(fieldTex);
  const grounds = [], mk = (map, o = {}) => { const m = detile(new THREE.MeshStandardMaterial({ map, roughness: 0.94, metalness: 0, ...o }), U, fieldTex && { tex: fieldTex, box: field.box, det: GT.detail }); if (fieldTex) grounds.push(m); return m; };
  const off = k => ({ polygonOffset: true, polygonOffsetFactor: -k, polygonOffsetUnits: -k * 2 });
  const matLand = mk(GT.paving), matDeck = mk(GT.paving, off(1)), matPlaza = mk(GT.setts, off(1)), matGreen = mk(GT.grass, off(2));
  const addFlat = (t, y, mat, uvs) => { if (!t.i.length) return; const m = new THREE.Mesh(flatGeo(t, y, uvs), mat); m.receiveShadow = true; m.matrixAutoUpdate = false; m.frustumCulled = false; group.add(m); return m; };
  addFlat(data.land, 0, matLand, 0.5); addFlat(data.plaza, 0.01, matPlaza, 0.5); addFlat(data.green, 0.02, matGreen, 0.25);
  let deckTris = 0; const decks = [];
  if (data.bridge.i.length) {
    const matUnder = new THREE.MeshStandardMaterial({ color: 0x2b2522, roughness: 1 }); trash.push(matUnder);
    for (const dk of bridgeDeck(data.bridge, hs, 0.012)) {
      deckTris += dk.tris; const bs = dk.top.boundingSphere, c = { cx: bs.center.x, cz: bs.center.z, r: bs.radius, meshes: [] };
      for (const [g, mat, cast] of [[dk.top, matDeck, true], [dk.bottom, matUnder, false]]) if (g) { const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = cast; m.matrixAutoUpdate = false; group.add(m); c.meshes.push(m); }
      decks.push(c);
    }
  }
  { // a wide skirt so the horizon is never empty
    const S = 2600, x0 = -HX - M, x1 = HX + M, z0 = -HZ - M, z1 = HZ + M, t = { v: [], i: [] };
    const q4 = (a, b, c, d) => { const n = t.v.length / 2; t.v.push(a[0] / Q, a[1] / Q, b[0] / Q, b[1] / Q, c[0] / Q, c[1] / Q, d[0] / Q, d[1] / Q); t.i.push(n, n + 1, n + 2, n, n + 2, n + 3); };
    q4([-S, -S], [S, -S], [S, z0], [-S, z0]); q4([-S, z1], [S, z1], [S, S], [-S, S]); q4([-S, z0], [x0, z0], [x0, z1], [-S, z1]); q4([x1, z0], [S, z0], [S, z1], [x1, z1]);
    addFlat(t, -0.02, mk(GT.paving, { color: 0x9a968e }), 0.5);
  }
  // ---- carriageways, kerbs, crossings
  const streets = buildStreets({ data, hs, style, GT, rich, group, mk, off, matPlaza, field, own: extra?.ownRoad });      // [px:etoile] own: roads drawn by the district's own module
  if (field) field.free();
  await breathe();

  // ---- water
  const sea = makeWater({ color: style.water, quay: style.quay, houses: data.b, tints: ctx.tints, trees: data.trees, bridges: data.bridge, models, U, quality, waterY: wy, size: data.size, margin: data.margin, dist: hs.dist, env: () => (group.parent && group.parent.environment) || null }), matWater = sea.material;
  const water = addFlat(data.water, wy, matWater, 0.25);
  if (data.pools) addFlat(data.pools, 0.035, matWater, 0.25);          // ponds and basins lie at street level
  await breathe();

  // ---- chunk meshes
  const chunkList = [...chunks.values()];
  for (const c of chunkList) {
    c.ironwork = c.iron.mesh(matIron, false);
    for (const m of [c.wall.mesh(matWall), c.cut.mesh(matCut, false), c.ironwork]) if (m) {
      group.add(m); c.meshes.push(m);
      if (m.userData.all > m.userData.cast) {
        // chimneys, dormers, balconies: drawn near the player only, and never into the shadow map
        const f = c.fine = { mesh: m, geo: m.geometry, ...m.userData, cur: m.userData.all };
        m.onBeforeShadow = () => f.geo.setDrawRange(0, f.cast); m.onAfterShadow = () => f.geo.setDrawRange(0, f.cur);
      }
    }
    c.wall = c.cut = c.iron = null;
  }
  chunkList.push(...decks, ...streets.cells);
  // businesses carry made-up names in the city's language; sights keep their own (see tools/build_district.py)
  const C = CITY[data.city] || {}, placeNames = [], usedNames = new Set();
  data.places.forEach((p, i) => { let n = p.n, k = 0; while (!n || usedNames.has(n)) n = placeName(C.lang, p.c, p.k, i + 1000 * k++, data.id); usedNames.add(n); placeNames.push(n); });
  const signs = buildSigns(data.places, placeNames, fronts, group, rich);
  const props = addProps({ group, data, router, nav, U, GT, waterEdges, waterY: wy, quality, hs });
  const nl = []; for (let k = 0; k < bulbs.length; k += 3) nl.push(bulbs[k], bulbs[k + 1], bulbs[k + 2], 0.3, 1, 0.86, 0.62);
  for (let k = 0; k < data.lamps.length; k += 2) { const x = data.lamps[k] * Q, z = data.lamps[k + 1] * Q; nl.push(x, 4.28 + hs.at(x, z), z, 1.5, 1, 0.7, 0.38); }
  const night = makeNightLights(nl, U, wy); group.add(night.lights, sea.lamps(nl) || night.mirror); { const foot = sea.shore(waterEdges); if (foot) group.add(foot); }
  const life = addLife({ group, data, hs, U, waterY: wy, quality });
  { const hulls = sea.floats(group); if (hulls) group.add(hulls); }          // everything that floats by now gets its mirror image
  // what moves on the street, for each other to see: cars are written by city_traffic.js, walkers by city_people.js (n = how many are valid)
  const share = { cars: { n: 0, x: new Float32Array(96), z: new Float32Array(96), yaw: new Float32Array(96), v: new Float32Array(96) }, walkers: { n: 0, x: new Float32Array(192), z: new Float32Array(192) } };
  const traffic = await addTraffic({ group, data, hs, U, quality, router, nav, share, waterY: wy, style, extra, life, quay: props.quay, people: opts.people, folk: () => folk });

  // ---- things to walk up to: places (house fronts), landmarks (with a point to stand at), stops, drinking fountains
  const slug = t => t.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const pois = data.places.map((p, i) => ({ id: 'pl' + i, t: p.c, n: placeNames[i], x: p.x * Q, z: p.z * Q, r: 1.8, data: { place: i, k: p.k || '', d: p.d, o: p.o } }));
  const landmarks = [];          // what the camera can recognise: { id, n, x, z, r, p, fx, fz }
  for (const nm of data.names || []) {
    if (nm.sx === undefined || nm.q) continue;                             // data built before landmarks were chosen by hand; a model without a card
    const id = data.city + ':' + slug(nm.o || nm.n), x = nm.x * Q, z = nm.z * Q, fx = nm.sx * Q, fz = nm.sz * Q;
    landmarks.push({ id, n: nm.n, x, z, r: nm.r * Q, p: nm.p ? 1 : 0, fx, fz, kind: nm.t, tall: nm.tall ? 1 : 0 });
    pois.push({ id: 'lm:' + id, t: 'landmark', n: nm.n, x: fx, z: fz, r: 3.2, data: { lm: id, cx: x, cz: z, d: nm.d, o: nm.o, p: nm.p ? 1 : 0, kind: nm.t } });
  }
  data.places.forEach((p, i) => { if (p.c !== 'sight') return; const f = fronts.get(p.b), id = data.city + ':' + slug(p.o || p.n); pois[i].data.lm = id; landmarks.push({ id, n: placeNames[i], x: f ? (f.ax + f.bx) / 2 : p.x * Q, z: f ? (f.az + f.bz) / 2 : p.z * Q, r: 7, p: 0, fx: p.x * Q, fz: p.z * Q, kind: 'f' }); });
  for (const st of data.stops || []) pois.push({ id: 'st:' + st.key, t: st.t, n: st.n, x: st.x * Q, z: st.z * Q, r: 2.6, data: { key: st.key, d: st.d } });
  // a drinking fountain on every square: free water keeps a traveller without money going
  const fparts = [], fmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.35 });
  for (const nm of data.names || []) {
    if (nm.t !== 's' || nm.sx === undefined) continue;
    let spot = null; for (let a = 0; a < 8 && !spot; a++) { const x = nm.sx * Q + Math.cos(a * 0.785 + 0.4) * 3.2, z = nm.sz * Q + Math.sin(a * 0.785 + 0.4) * 3.2; if (router.walkable(x, z) && router.walkable(x + 0.6, z) && router.walkable(x - 0.6, z) && router.walkable(x, z + 0.6) && router.walkable(x, z - 0.6) && hs.dist(x, z) <= 0) spot = [x, z]; }
    if (!spot) continue;
    const [x, z] = spot, y = hs.at(x, z), g = [0.07, 0.2, 0.13], m = [0.55, 0.56, 0.58];
    fparts.push(part(new THREE.CylinderGeometry(0.2, 0.26, 0.16, 10), g, x, y + 0.08, z), part(new THREE.CylinderGeometry(0.13, 0.16, 0.8, 10), g, x, y + 0.56, z), part(new THREE.CylinderGeometry(0.3, 0.16, 0.12, 12), g, x, y + 1.0, z),
      part(new THREE.CylinderGeometry(0.25, 0.25, 0.02, 12), [0.35, 0.5, 0.6], x, y + 1.055, z), part(new THREE.BoxGeometry(0.04, 0.16, 0.04), m, x + 0.18, y + 1.14, z), part(new THREE.BoxGeometry(0.14, 0.035, 0.04), m, x + 0.12, y + 1.21, z));
    const ci = Math.floor((x - nav.ox) / nav.cell), cj = Math.floor((z - nav.oz) / nav.cell); nav.data[cj * nav.w + ci] = 5;
    pois.push({ id: 'fn' + pois.length, t: 'fountain', n: 'İçme suyu çeşmesi', x, z: z + 0.75, r: 1.7, data: {} });
  }
  if (fparts.length) { const fm = new THREE.Mesh(merge(fparts), fmat); fm.castShadow = true; fm.matrixAutoUpdate = false; group.add(fm); }
  // a mall's entrance: a glazed portal set against the nearest wall, with the name over the doors
  for (const st of data.stops || []) {
    if (st.t !== 'mall') continue;
    const x0 = st.x * Q, z0 = st.z * Q; let dir = null, dist = 9;
    for (let a = 0; a < 24; a++) { const dx = Math.sin(a * Math.PI / 12), dz = Math.cos(a * Math.PI / 12); for (let d = 0.5; d < dist; d += 0.25) if (!router.walkable(x0 + dx * d, z0 + dz * d)) { dist = d; dir = [dx, dz]; break; } }
    if (!dir) continue;
    const c = document.createElement('canvas'); c.width = 512; c.height = 96; const g = c.getContext('2d');
    g.fillStyle = '#101319'; g.fillRect(0, 0, 512, 96); g.fillStyle = '#f2efe6'; g.textAlign = 'center'; g.textBaseline = 'middle';
    let fs = 54; do { g.font = `700 ${fs}px "Big Shoulders Display", "Arial Narrow", sans-serif`; fs -= 3; } while (g.measureText(st.n.toUpperCase()).width > 470 && fs > 20);
    g.fillText(st.n.toUpperCase(), 256, 50);
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; trash.push(tex);
    const portal = new THREE.Group(), y = hs.at(x0, z0), dark = [0.07, 0.08, 0.1];
    const frame = new THREE.Mesh(merge([part(new THREE.BoxGeometry(0.22, 3.1, 0.3), dark, -1.75, 1.55, 0), part(new THREE.BoxGeometry(0.22, 3.1, 0.3), dark, 1.75, 1.55, 0), part(new THREE.BoxGeometry(0.1, 2.5, 0.12), dark, 0, 1.25, 0.02),
      part(new THREE.BoxGeometry(3.72, 0.12, 1.5), dark, 0, 3.16, 0.6), part(new THREE.BoxGeometry(3.4, 0.06, 0.5), [0.45, 0.43, 0.4], 0, 0.03, 0.3)]), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.4 }));
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(3.28, 2.5), new THREE.MeshStandardMaterial({ color: 0x9fc4d6, roughness: 0.08, metalness: 0.6, transparent: true, opacity: 0.55, emissive: 0xffe2b0, emissiveIntensity: 0.35 })); glass.position.set(0, 1.25, 0.03);
    const board = new THREE.Mesh(new THREE.PlaneGeometry(3.28, 0.6), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })); board.position.set(0, 2.8, 0.16);
    portal.add(frame, glass, board); frame.castShadow = true;
    portal.position.set(x0 + dir[0] * (dist - 0.12), y, z0 + dir[1] * (dist - 0.12)); portal.rotation.y = Math.atan2(-dir[0], -dir[1]); portal.updateMatrixWorld(true);
    portal.traverse(o => { o.matrixAutoUpdate = false; }); group.add(portal);
  }

  extra?.ready?.({ pois, landmarks, router, hs, fronts, props, placeNames });      // [px:etoile]
  // ---- people: walkers, people on benches and in front of cafés, cyclists
  const frontOf = p => fronts.get(p.b) || null;
  const folk = addPeople({ group, data, hs, router, people: opts.people, quality, seats: props.seats, share, life,
    places: data.places.map(p => ({ x: p.x * Q, z: p.z * Q, c: p.c, front: p.c === 'cafe' || p.c === 'food' || p.c === 'shop' || p.c === 'market' ? frontOf(p) : null })),
    sights: landmarks.filter(l => l.p).map(l => ({ x: l.fx, z: l.fz, cx: l.x, cz: l.z })) });

  const VIEW = { low: 420, medium: 560, high: 760 }, fogOf = q => q === 'low' ? 2.0 : 1.5;
  let view = VIEW[quality] || 560, fineView = quality === 'high' ? 300 : 170, reliefView = quality === 'high' ? 110 : 55;       // metres to the chunk: how near things on roofs, balconies and cornices are drawn
  let acc = 1, plain = false;
  const world = {
    id: data.id, kind: 'city', group, nav, pois, spawns: data.spawns, npcSpots: [], seats: props.seats, ceiling: null,
    outdoorLight: true, shadowRange: 120, fogScale: fogOf(quality), warmth: 1, clockRate: 0.12, surface: 'stone',
    title: data.name, credit: data.credit, size: data.size, data, uniforms: U, water, crossings: streets.crossings,          // zebra crossings at traffic lights: { x, z, tx, tz, w, sx, sz } (see buildStreets); empty on 'low'
    route: router.route, reachable: (x, z) => router.fitAt(x, z) || router.walkable(x, z), heightAt: hs.at, heights: hs, blocked: (x, z, fx, fz) => life.blocked(x, z, fx, fz) || traffic.blocked(x, z, fx, fz), life, folk, traffic,
    city: data.city, origin: data.origin, landmarks, placeNames, walkable: router.walkable, extra,      // [px:etoile]
    info: { buildings: data.b.length, chunks: chunkList.length, places: data.places.length, graph: router.nodes, buildMs: 0, deckTris, lights: night.count, ...props.counts, ...life.counts, ...folk.counts, ...traffic.counts },
    update(dt, t, player, atmo) {
      U.uT.value = t;
      sea.update(dt, t, atmo);
      if (atmo) { U.uNight.value = atmo.night ?? 0; U.uWet.value = atmo.wetness ?? 0; if (signs) signs.mat.emissiveIntensity = 0.05 + 0.9 * (atmo.night ?? 0); night.setNight(atmo.night ?? 0); }
      life.update(dt, t, player, atmo ? atmo.night ?? 0 : 0);
      traffic.update(dt, t, player, atmo);
      folk.update(dt, t, player, atmo);
      if (models.length) { if (atmo) LMK.setLandmarkNight?.(atmo.night ?? 0); for (const m of models) m.userData.update?.(dt, t); }
      extra?.update?.(dt, t, player, atmo);      // [px:etoile]
      acc += dt; if (acc < 0.3 || !player) return; acc = 0;
      for (const c of chunkList) {
        const d = Math.hypot(c.cx - player.x, c.cz - player.z) - c.r, vis = d < view; for (const m of c.meshes) m.visible = vis;
        const f = c.fine, near = d < reliefView; if (c.ironwork) c.ironwork.visible = vis && near;
        if (f) { const n = near ? f.all : d < fineView ? f.fine : f.coarse; if (n !== f.cur) { f.cur = n; f.geo.setDrawRange(0, n); } if (matFar) f.mesh.material = near ? matWall : matFar; }
      }
      props.update(player, atmo ? atmo.night ?? 0 : 0);
    },
    /**
     * The quality was changed while the player stands here (js/game/engine.js). The district is not built again: on 'low' its walls go
     * through the plain shader, the ground loses the soft dark along the walls, and nothing is drawn that 'low' would not have built
     * (balconies, cornices, chimneys). Back on 'medium' or 'high' all of it returns. A district built on 'low' keeps its plain walls until it is entered again.
     */
    setQuality(q) {
      view = VIEW[q] || 560; world.fogScale = fogOf(q); fineView = q === 'high' ? 300 : 170; reliefView = q === 'high' ? 110 : 55; acc = 1;
      if (rich && plain !== (q === 'low')) {
        plain = !plain;
        for (const m of [matWall, matCut, matFar]) if (m) { m.defines = plain ? m.userData.plain : m.userData.rich; m.needsUpdate = true; }
        for (const m of grounds) { if (plain) delete m.defines.GROUND_FIELD; else m.defines.GROUND_FIELD = 1; m.needsUpdate = true; }
      }
      if (plain) fineView = reliefView = -Infinity;
    },
    dispose() {
      for (const m of models) { group.remove(m); LMK.disposeLandmark?.(m); }
      extra?.dispose?.();      // [px:etoile]
      group.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) for (const m of [].concat(o.material)) m.dispose(); });
      for (const t of [...trash, FAC.holes, matIron, matFar]) t?.dispose?.(); signs?.tex.dispose(); props.dispose(); night.dispose(); life.dispose(); folk.dispose(); traffic.dispose(); sea.dispose();
    },
  };
  world.info.buildMs = Math.round(performance.now() - t0);
  return world;
}
