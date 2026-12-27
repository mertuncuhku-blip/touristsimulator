// Road vehicles of the city districts: seven real models (hatchback, taxi, crossover, van, bus, scooter, bicycle; the saloon is the taxi without its
// sign, the estate a longer hatchback), drawn in a few calls however many there are.
//
// How it is drawn. The triangles of all kinds and levels lie in one texture (car_models.js), in blocks of 100. One instanced mesh draws a block per
// instance; the instance says which block and which car, and the vertex shader reads the corner by gl_VertexID and the car's state (place, attitude,
// paint, brake, indicator, steering, rolling) from a second, small texture that is written once per frame. So every car can have its own kind,
// level and paint in the same call:
//   body    everything opaque, close, middle and far level together           1 call
//   glass   see-through panes with the seats behind them ('low': part of body)  1 call
//   shade   the same blocks of the far level into the sun's shadow map         1 call, shadow pass only ('low': none)
//   decals  contact shadow on the road, headlamp pool, lamp glare              1 call
// The paint is a metal base under a clear coat that mirrors the sky and, computed in the shader, the street the car stands in: house fronts at their real
// distance with windows, the sunlit side, the dark road; at night lit windows and street lamps.
//
//   makeCarSet({ U, quality, maxNear, maxFar, maxDecals, plate, shadows }) -> set
//     set.group                          add it to the scene
//     set.specs[kind]                    sizes: len, wid, hgt, wb (wheelbase), zf / zr (axles), wr (wheel radius), tw, track, two (two-wheeler)
//     set.begin(); fill set.arg, then set.add(kind, matrix, near, shade, lamps, pool) for each car; set.end()     every frame
//     set.ready                          resolves true when only the real models are drawn, false when only the lofted cars are to be had
//     set.arrived                        resolves when the models are there, cannot be had, or are more than five seconds late (never rejects): await it while the district
//                                        is being built, and nobody ever sees a lofted car
//   loadCarModels()                      fetches the models ahead of time (once per page)
// Until the file of the models has arrived (or when it is missing) the cars of cars_loft.js are drawn: same places, same sizes. A car changes over when it is out of sight.
// Models face +Z, origin on the ground under the middle of the car, metres. +X is the car's left side.
import * as THREE from '../three.js';
import { KINDS, KIND, loadCarModels, corner } from './car_models.js';
import { makeLoftSet, carGeometry } from './cars_loft.js';

export { KINDS, KIND, carGeometry, loadCarModels };

// ---------------------------------------------------------------- the kinds
// Sizes measured on the models. head / tail: a lamp (x, y, z); turn: from where outwards the head and tail lamps blink (x in front, x behind, lowest y behind).
const SPEC = {
  hatch: { model: 'hatch', len: 4.05, wid: 1.75, hgt: 1.45, wb: 2.55, zf: 1.21, zr: -1.34, wr: 0.315, tw: 0.205, track: 1.51, head: [0.6, 0.69, 1.98], tail: [0.58, 0.87, -1.98], turn: [0.69, 0.7, 0] },
  saloon: { model: 'taxi', len: 4.755, wid: 1.85, hgt: 1.46, wb: 2.82, zf: 1.41, zr: -1.41, wr: 0.335, tw: 0.223, track: 1.59, head: [0.585, 0.675, 2.31], tail: [0.565, 0.8, -2.32], turn: [0.76, 0.74, 0] },
  estate: { model: 'hatch', stretch: 0.28, len: 4.33, wid: 1.75, hgt: 1.45, wb: 2.83, zf: 1.35, zr: -1.48, wr: 0.315, tw: 0.205, track: 1.51, head: [0.6, 0.69, 2.12], tail: [0.58, 0.87, -2.12], turn: [0.69, 0.7, 0] },
  suv: { model: 'suv', len: 4.366, wid: 1.82, hgt: 1.62, wb: 2.63, zf: 1.315, zr: -1.315, wr: 0.345, tw: 0.239, track: 1.56, head: [0.625, 0.81, 2.13], tail: [0.6, 0.94, -2.15], turn: [0.75, 0.71, 0] },
  van: { model: 'van', len: 5.1, wid: 1.96, hgt: 2.25, wb: 3.28, zf: 1.64, zr: -1.64, wr: 0.34, tw: 0.246, track: 1.684, head: [0.685, 1.045, 2.5], tail: [0.835, 1.28, -2.51], turn: [0.8, 0.5, 1.33] },
  taxi: { model: 'taxi', sign: true, len: 4.755, wid: 1.85, hgt: 1.46, wb: 2.82, zf: 1.41, zr: -1.41, wr: 0.335, tw: 0.223, track: 1.59, head: [0.585, 0.675, 2.31], tail: [0.565, 0.8, -2.32], turn: [0.76, 0.74, 0] },
  bus: { model: 'bus', len: 12, wid: 2.55, hgt: 3.1, wb: 6.1, zf: 3.22, zr: -2.88, wr: 0.48, tw: 0.29, track: 2.2, head: [0.85, 0.535, 6], tail: [1.045, 1.22, -6], turn: [9, 9, 0] },
  scooter: { model: 'scooter', two: true, len: 1.84, wid: 0.72, hgt: 1.16, wb: 1.32, zf: 0.66, zr: -0.66, wr: 0.22, tw: 0.1, track: 0, head: [0, 0.954, 0.56], tail: [0, 0.558, -0.92], turn: [9, 9, 0] },
  bicycle: { model: 'bicycle', two: true, len: 1.86, wid: 0.62, hgt: 1.12, wb: 1.15, zf: 0.575, zr: -0.575, wr: 0.35, tw: 0.035, track: 0, head: [0, 0.812, 0.56], tail: [0, 0.738, -0.79], turn: [9, 9, 0] },
};
/** Sizes of one kind (number or name). */
export function carSpec(kind) { const k = typeof kind === 'number' ? KINDS[kind] : kind; return { kind: k, two: false, ...SPEC[k] }; }

// ---------------------------------------------------------------- paints
/** Paint colours of a present-day street, with their share. */
export const PAINTS = [
  [0xe6e7e9, 21], [0x0b0c0e, 17], [0x34373b, 12], [0x6c7176, 8], [0xaeb2b6, 13], [0x182a47, 6], [0x26508a, 4], [0x991619, 5],
  [0x58101a, 2], [0x1d3a2b, 2], [0xb3a78f, 2], [0x46342a, 1.5], [0x7b9bb2, 1.5], [0xd29f13, 0.7], [0xbd4f1b, 0.8], [0x1b585e, 1], [0xf3f1ea, 3.5],
];
const VAN_PAINTS = [[0xe9eaec, 62], [0xb4b8bc, 10], [0x34373b, 7], [0x26508a, 6], [0xd29f13, 5], [0x991619, 4], [0x0b0c0e, 6]];
const SCOOTER_PAINTS = [[0xe9d9b4, 22], [0xe9eaec, 18], [0x0d0e10, 18], [0x8f1a1c, 12], [0x9fc4bd, 10], [0x2b3f55, 8], [0x6c7176, 8], [0xb9c7a2, 4]];
const BICYCLE_PAINTS = [[0x0c0d0f, 52], [0x2c3238, 12], [0x1d3a2b, 9], [0x7a1417, 7], [0x26508a, 7], [0xc9ccd0, 7], [0xb7c9c2, 6]];
/** Taxi and bus liveries by city (plain colours, no markings). */
const TAXI = { ber: 0xe2d6a8, ams: 0x101114, cph: 0x1a1b1e, bru: 0x141518, par: 0x15161a };
const BUS = { ber: 0xe9c400, ams: 0xe8eaec, cph: 0xe0b500, bru: 0xb9bcc0, par: 0x3f9d8e };
function pickW(list, u) { let tot = 0; for (const e of list) tot += e[1]; let k = u * tot; for (const e of list) { if (k < e[1]) return e[0]; k -= e[1]; } return list[0][0]; }
/** A paint colour for a car of this kind; `u` is a random number 0..1. */
export function paintFor(kind, u, city) {
  const k = typeof kind === 'number' ? KINDS[kind] : kind;
  if (k === 'taxi') return TAXI[city] ?? TAXI.par;
  if (k === 'bus') return BUS[city] ?? BUS.ams;
  return pickW(k === 'van' ? VAN_PAINTS : k === 'scooter' ? SCOOTER_PAINTS : k === 'bicycle' ? BICYCLE_PAINTS : PAINTS, u);
}

// ---------------------------------------------------------------- surfaces
// name -> linear r, g, b, roughness, metalness, clear coat (0..1; for glass: how much light comes through)
const SURF = {
  PAINT: [0.5, 0.5, 0.5, 0.42, 0, 1], PAINT2: [0.5, 0.5, 0.5, 0.42, 0, 1], GLASS: [0.008, 0.011, 0.012, 0.5, 0, 0.46], GLASSD: [0.004, 0.005, 0.0055, 0.5, 0, 0.16], LENS: [0.02, 0.022, 0.025, 0.4, 0, 0.9],
  RUBBER: [0.017, 0.017, 0.018, 0.82, 0, 0], PLASTIC: [0.017, 0.0175, 0.0185, 0.55, 0, 0.12], GLOSS: [0.006, 0.0062, 0.007, 0.35, 0, 1], CHROME: [0.62, 0.63, 0.65, 0.08, 1, 0], SATIN: [0.5, 0.51, 0.53, 0.26, 1, 0],
  ALLOY: [0.46, 0.47, 0.49, 0.28, 0.92, 0.35], STEEL: [0.2, 0.205, 0.215, 0.38, 0.85, 0], VOID: [0.0022, 0.0022, 0.0024, 1, 0, 0], CABIN: [0.014, 0.0145, 0.016, 0.85, 0, 0], SEAT: [0.026, 0.11, 0.27, 0.9, 0, 0], POLE: [0.8, 0.42, 0.02, 0.35, 0, 0.6],
  HEAD: [0.7, 0.74, 0.78, 0.18, 0.55, 1], TAIL: [0.3, 0.004, 0.006, 0.3, 0, 1], STOP: [0.2, 0.003, 0.004, 0.3, 0, 1], RUBY: [0.16, 0.003, 0.005, 0.3, 0, 1], TURNF: [0.7, 0.3, 0.05, 0.3, 0, 1], TURNR: [0.5, 0.12, 0.02, 0.3, 0, 1], AMBER: [0.6, 0.19, 0.015, 0.3, 0, 1],
  PLATE: [0.72, 0.72, 0.7, 0.5, 0, 0.25], SIGN: [0.75, 0.74, 0.7, 0.4, 0, 0.6], SIGNG: [0.02, 0.3, 0.06, 0.3, 0, 1], SIGNR: [0.3, 0.01, 0.01, 0.3, 0, 1], DISPLAY: [0.012, 0.01, 0.008, 0.4, 0, 1], MIRROR: [0.7, 0.72, 0.74, 0.05, 1, 0],
  LEATHER: [0.12, 0.036, 0.014, 0.5, 0, 0.1], PIPING: [0.4, 0.15, 0.05, 0.5, 0, 0], ENGINE: [0.42, 0.43, 0.44, 0.36, 0.9, 0], WINDOW: [0.007, 0.0085, 0.0095, 0.5, 0, 1], GRILLE: [0.008, 0.008, 0.009, 0.4, 0, 0.5],
  SKIN: [0.45, 0.24, 0.16, 0.55, 0, 0], HAIR: [0.02, 0.013, 0.009, 0.6, 0, 0], TOP: [0.05, 0.06, 0.09, 0.9, 0, 0], TROUSERS: [0.02, 0.025, 0.045, 0.9, 0, 0], SHOE: [0.02, 0.018, 0.016, 0.6, 0, 0], HELMET: [0.03, 0.03, 0.033, 0.4, 0, 0.8], VISOR: [0.01, 0.011, 0.012, 0.3, 0, 1],
};

/** Jackets and pullovers of the drivers (linear). */
const WEAR = [[0.018, 0.022, 0.034], [0.045, 0.048, 0.052], [0.17, 0.175, 0.18], [0.36, 0.34, 0.3], [0.018, 0.05, 0.12], [0.11, 0.018, 0.022], [0.045, 0.062, 0.034], [0.21, 0.135, 0.07], [0.012, 0.012, 0.013]];

// ---------------------------------------------------------------- shaders
const COLS = 8;          // texels of state per car: 0 place, stretch; 1 attitude; 2 paint, metallic; 3 second paint, dirt; 4 brake, indicator, driven, number; 5 fronts right, left, kind, scale; 6 steering, rolling; 7 jacket, a second number
const GEO_PARS = `
uniform highp usampler2D uCarGeo; uniform highp sampler2D uCarState; uniform vec4 uKind[ CAR_KINDS * 7 ];
attribute uvec2 aInst;
#define CAR( k ) texelFetch( uCarState, ivec2( k, carRow ), 0 )
vec3 carTurn( vec4 q, vec3 v ) { return v + 2.0 * cross( q.xyz, cross( q.xyz, v ) + q.w * v ); }`;
// one corner: cp place, cn normal (both in the car's frame, then moved as wheel or steering), cs surface, cAO light from the baked occlusion
const GEO = `
int carRow = int( aInst.y & 0xffffu ), carPart = int( aInst.y >> 16 ), ci = int( aInst.x ) + gl_VertexID;
uvec4 cg = texelFetch( uCarGeo, ivec2( ci & 1023, ci >> 10 ), 0 );
vec3 cp = vec3( ivec3( int( cg.x << 16 ) >> 16, int( cg.x ) >> 16, int( cg.y << 16 ) >> 16 ) ) * CAR_UNIT;
vec2 co = vec2( ivec2( cg.z & 2047u, ( cg.z >> 11 ) & 2047u ) ) / 1023.5 - 1.0;
vec3 cn = vec3( co, 1.0 - abs( co.x ) - abs( co.y ) );
if ( cn.z < 0.0 ) cn.xy = ( 1.0 - abs( cn.yx ) ) * vec2( cn.x >= 0.0 ? 1.0 : -1.0, cn.y >= 0.0 ? 1.0 : -1.0 );
cn = normalize( cn );
int cs = int( ( cg.y >> 16 ) & 255u ); float cAO = float( cg.y >> 24 ) / 255.0;
vec4 s0 = CAR( 0 ), s1 = CAR( 1 ), s5 = CAR( 5 ); int ck = int( s5.z + 0.5 ) * 7;
#ifdef CAR_SHRINK
cp = vec3( cp.xz * CAR_SHRINK, cp.y * 0.99 ).xzy;       // the caster lies just inside the car it shades
#endif
if ( carPart > 0 ) {
	vec4 s6 = CAR( 6 ), hub = uKind[ ck + ( carPart > 2 && carPart < 5 ? 1 : 0 ) ], ax = uKind[ ck + 2 ]; float side = ( carPart & 1 ) == 1 ? 1.0 : -1.0;
	if ( carPart < 5 ) {                               // 1, 2 front left / right, 3, 4 rear: rolls, stands turned round on the right, sits on its hub
		float a = s6.y * side, c = cos( a ), s = sin( a );
		cp.yz = vec2( c * cp.y - s * cp.z, s * cp.y + c * cp.z ); cn.yz = vec2( c * cn.y - s * cn.z, s * cn.y + c * cn.z );
		cp.xz *= side; cn.xz *= side; float h = cp.y / hub.y;
		cAO *= CAR_ARCH( h );
		cp += vec3( hub.x * side, hub.yz );
	}
	if ( carPart < 3 || carPart == 5 ) {               // front wheels and what turns with them, about the steering axis
		vec3 axis = vec3( 0.0, ax.zw ), pv = ax.w == 0.0 ? vec3( hub.x * side, hub.yz ) : vec3( 0.0, ax.xy ), v = cp - pv; float c = cos( s6.x ), s = sin( s6.x );
		cp = pv + v * c + cross( axis, v ) * s + axis * dot( axis, v ) * ( 1.0 - c ); cn = cn * c + cross( axis, cn ) * s + axis * dot( axis, cn ) * ( 1.0 - c );
	}
}
cp.z += clamp( ( cp.z + 0.8 ) / 1.15, 0.0, 1.0 ) * s0.w - 0.5 * s0.w;       // the estate: longer between the axles
vec3 cq = cp * s5.w;                                                            // the matrix may scale (parked cars grow out of the distance)`;
const PARS_V = `${GEO_PARS}
uniform vec4 uSurf[ CAR_SURFS * 2 ]; uniform float uNight; uniform float uT; uniform vec3 uPlate;
varying vec4 vCarP; flat varying vec4 vCA; flat varying vec4 vCB; flat varying vec4 vCC; flat varying vec4 vCD; flat varying vec4 vCE;
#define CAR_ARCH( h ) ( ( 1.0 - 0.5 * smoothstep( -0.1, 1.0, h ) ) * ( 0.55 + 0.45 * smoothstep( -1.0, -0.55, h ) ) )`;
const LOOK_V = `${GEO}
{
	vec4 a = uSurf[ cs * 2 ], b = uSurf[ cs * 2 + 1 ], s4 = CAR( 4 ), s2 = CAR( 2 ), s3 = CAR( 3 );       // s4: brake, indicator, driven, the car's number
	float dark = smoothstep( 0.28, 0.34, uNight ), on = dark * s4.z, blink = step( 0.5, fract( uT * 1.35 + s4.w ) ) * s4.y; vec3 glow = vec3( 0.0 );
	if ( cs == S_PAINT ) { a.rgb = s2.rgb; b.x = s2.w; } else if ( cs == S_PAINT2 ) { a.rgb = s3.rgb; b.x = 0.0; }
	else if ( cs == S_HEAD ) glow = vec3( 1.0, 0.95, 0.86 ) * ( 0.7 * s4.z + 7.0 * on );
	else if ( cs == S_TAIL ) glow = vec3( 1.0, 0.016, 0.01 ) * ( 0.1 * s4.z + 0.9 * on + 3.2 * s4.x );
	else if ( cs == S_RUBY ) glow = vec3( 1.0, 0.012, 0.008 ) * ( 0.35 * on + 0.8 * s4.x );
	else if ( cs == S_STOP ) glow = vec3( 1.0, 0.016, 0.01 ) * 4.0 * s4.x;
	else if ( cs == S_AMBER ) glow = vec3( 1.0, 0.36, 0.02 ) * ( 5.0 * step( 0.01, blink * cp.x ) + 0.12 * on );
	else if ( cs == S_PLATE ) { a.rgb *= uPlate; glow = uPlate * 0.16 * on; }
	else if ( cs == S_SIGN ) glow = vec3( 1.0, 0.88, 0.62 ) * ( 0.05 + 1.1 * on );
	else if ( cs == S_SIGNG ) glow = vec3( 0.05, 1.0, 0.2 ) * ( 0.25 + 1.6 * dark ) * s4.z * step( 0.45, s4.w );
	else if ( cs == S_SIGNR ) glow = vec3( 1.0, 0.04, 0.02 ) * ( 0.25 + 1.6 * dark ) * s4.z * step( s4.w, 0.45 );
	else if ( ck == ${KIND.bus * 7} && ( cs == S_CABIN || cs == S_SEAT || cs == S_POLE ) ) glow = ( a.rgb * 1.6 + 0.012 ) * vec3( 1.0, 0.93, 0.8 ) * on;       // the lit saloon of a bus
	if ( cs >= S_SKIN ) {                              // whoever drives: jacket, trousers, skin, hair and helmet by the car's number
		vec4 s7 = CAR( 7 ); float h = s7.w, h1 = fract( h * 11.0 );
		if ( cs == S_TOP ) a.rgb = s7.rgb; else if ( cs == S_TROUSERS ) a.rgb = mix( vec3( 0.012, 0.018, 0.04 ), vec3( 0.055, 0.05, 0.045 ), step( 0.5, fract( h * 7.0 ) ) );
		else if ( cs == S_SKIN ) a.rgb = mix( vec3( 0.5, 0.27, 0.185 ), vec3( 0.12, 0.05, 0.028 ), smoothstep( 0.6, 1.0, fract( h * 3.7 ) ) ); else if ( cs == S_HAIR ) a.rgb = mix( vec3( 0.011, 0.008, 0.006 ), vec3( 0.13, 0.068, 0.03 ), pow( fract( h * 5.3 ), 2.0 ) );
		else if ( cs == S_HELMET ) a.rgb = h1 < 0.4 ? vec3( 0.68 ) : h1 < 0.75 ? vec3( 0.012 ) : s7.rgb * 1.6;
	}
	vec3 fw = carTurn( s1, vec3( 0.0, 0.0, 1.0 ) ); vec2 f = normalize( fw.xz + vec2( 0.0, 1e-5 ) );
	vCA = a; vCB = vec4( b.x, b.y, float( cs ), s4.w ); vCC = vec4( glow, s3.w ); vCD = vec4( f, s5.xy );
	vCE = vec4( dot( s0.xz, f ), blink, on, float( ck ) ); vCarP = vec4( cp, cAO );
}`;
const FRAG_PARS = `
varying vec4 vCarP; flat varying vec4 vCA; flat varying vec4 vCB; flat varying vec4 vCC; flat varying vec4 vCD; flat varying vec4 vCE;
uniform float uNight; uniform float uT; uniform float uWet; uniform float uSky; uniform vec4 uKind[ CAR_KINDS * 7 ]; uniform sampler2D uCarText;
float carHash( float n ) { return fract( sin( n * 12.9898 ) * 43758.5453 ); }
float carHash( vec2 p ) { return fract( sin( dot( p, vec2( 12.9898, 78.233 ) ) ) * 43758.5453 ); }
/** One letter of the atlas: c its number (0-9 digits, 10-35 letters), p the place in the letter 0..1, w the size of a pixel in letters. */
float carGlyph( float c, vec2 p, float w ) { if ( p.x < 0.0 || p.x > 1.0 || p.y < 0.0 || p.y > 1.0 ) return 0.0; vec2 cell = vec2( mod( c, 18.0 ), floor( c / 18.0 ) ); return textureLod( uCarText, ( cell + vec2( p.x, 1.0 - p.y ) ) * vec2( 28.0 / 512.0, 48.0 / 128.0 ), max( 0.0, log2( w * 48.0 ) ) ).r; }`;
/**
 * What a mirror on the car sees in direction R (world): the sky, the house fronts on either side of the street, the road. amb: light from the sky on the walls / pi;
 * sunC, sunD colour and direction of the sun. The walls stand along the car's own axis at the distances the traffic gives.
 */
const WORLD = `
vec3 carWorld( vec3 R, float rough, vec3 amb, vec3 sunC, vec3 sunD ) {
	vec2 f = vCD.xy; float rs = R.x * f.y - R.z * f.x, rf = dot( R.xz, f ), side = rs > 0.0 ? 1.0 : -1.0;       // towards the car's left; along the street
	float t = ( rs > 0.0 ? vCD.w - vCarP.x : vCD.z + vCarP.x ) / max( abs( rs ), 0.035 ), y = vCarP.y + t * R.y, z = vCE.x + vCarP.z + t * rf;
	float hv = carHash( floor( z / 13.0 ) * 3.0 + side ), H = 15.5 + 4.5 * hv, cone = 2.6 * rough * rough * t, soft = 0.03 + cone + fwidth( y );
	vec3 sky = textureCubeUV( envMap, envMapRotation * R, rough ).rgb * uSky;
	vec3 wall = mix( vec3( 0.5, 0.45, 0.375 ), vec3( 0.64, 0.6, 0.53 ), hv );
	float across = ( sunD.x * f.y - sunD.z * f.x ), lit = max( 0.0, - across * side ), low = H - ( vCD.z + vCD.w ) * sunD.y / max( abs( across ), 0.05 );      // the opposite houses' shadow reaches up to here
	#ifdef CAR_RICH
		float bays = 4.0 + floor( hv * 2.0 ); vec2 c = vec2( z / 13.0 * bays, y / 3.3 ), w = min( fwidth( c ), vec2( fwidth( z ) * bays / 13.0, 1.0 ) ) + cone * 0.3, q = abs( fract( c ) - 0.5 ); float hw = carHash( floor( c ) + side * 31.0 );
		float fine = 1.0 - smoothstep( 0.3, 0.8, max( w.x, w.y ) ), win = mix( 0.2, smoothstep( 0.19 + w.x, 0.17 - w.x, q.x ) * smoothstep( 0.33 + w.y, 0.3 - w.y, q.y ), fine ), shop = 1.0 - smoothstep( 3.4, 3.8, y );
		wall = mix( wall, mix( vec3( 0.05, 0.055, 0.064 ), vec3( 0.34, 0.37, 0.4 ), hw * hw * fine ), max( win * 0.9, shop * 0.6 ) );
		float lamp = mix( 0.36, step( 0.6, hw ), fine ) * win + shop * 0.5;
	#else
		wall *= 0.8; float lamp = 0.12;
	#endif
	vec3 front = wall * ( amb * 1.7 + sunC * RECIPROCAL_PI * lit * smoothstep( low - 1.5, low + 1.5, y ) ) + vec3( 1.0, 0.62, 0.28 ) * lamp * uNight * 0.75;
	vec3 c1 = mix( sky, front, 1.0 - smoothstep( H - soft, H + soft, y ) );
	#ifdef CAR_RICH
		vec2 lp = vec2( ( fract( z / 27.0 ) - 0.5 ) * 27.0, y - 6.2 ); float l2 = dot( lp, lp );       // street lamps, one every 27 m on both sides
		c1 += vec3( 1.0, 0.7, 0.38 ) * uNight * ( 9.0 * exp( - l2 * 9.0 / ( 1.0 + soft * soft * 4.0 ) ) / ( 1.0 + soft * soft * 4.0 ) + 0.22 * exp( - l2 * 0.12 ) );
	#endif
	float tg = vCarP.y / max( - R.y, 1e-3 ), away = tg * length( R.xz );                                    // where the ray meets the road
	vec3 road = vec3( 0.1, 0.1, 0.104 ) * ( amb + sunC * RECIPROCAL_PI * sunD.y * 0.6 + vec3( 1.0, 0.7, 0.4 ) * 0.22 * uNight ) * ( 0.25 + 0.75 * smoothstep( 0.0, 1.8, away ) );
	return mix( c1, road, R.y < 0.0 ? smoothstep( 0.0, 0.12 + rough, 1.0 - tg / t ) : 0.0 );
}`;
const LOOK_F = `
int cs = int( vCB.z + 0.5 ), ck = int( vCE.w + 0.5 ); float cAO = vCarP.w, cRough = vCA.w, cMetal = vCB.x, cCoat = vCB.y, cCoatR = 0.07; vec3 cGlow = vCC.rgb;
diffuseColor.rgb = vCA.rgb;
if ( cs == S_HEAD || cs == S_TAIL ) {
	float e = vCarP.x * vCE.y, back = step( vCarP.z, 0.0 );                                                  // the outer end of the lamp on the side that indicates
	if ( e > ( back > 0.5 ? uKind[ ck + 1 ].w : uKind[ ck ].w ) && ( back < 0.5 || vCarP.y > uKind[ ck + 5 ].w ) ) cGlow = vec3( 1.0, 0.34, 0.015 ) * 6.0;
	else if ( vCE.y != 0.0 && back < 0.5 && e > 0.0 ) cGlow *= 0.35;
	float r = vCarP.x * 95.0, fr = fwidth( r ); cGlow *= 1.0 + 0.45 * cos( r ) * ( 1.0 - smoothstep( 0.8, 2.6, fr ) ); diffuseColor.rgb *= 0.8 + 0.2 * cos( r ) * ( 1.0 - smoothstep( 0.8, 2.6, fr ) );
} else if ( cs == S_PLATE ) {
	vec4 pl = uKind[ ck + ( vCarP.z > 0.0 ? 3 : 4 ) ]; vec2 p = vec2( ( vCarP.x - ( vCarP.z > 0.0 ? 0.0 : pl.w ) ) * ( vCarP.z > 0.0 ? 1.0 : -1.0 ), vCarP.y - pl.x ) / pl.yz;      // -1..1 across the plate, readable from outside
	float edge = max( abs( p.x ) / 0.985, abs( p.y ) / 0.93 ), band = step( p.x, -0.88 ), u = ( p.x + 0.8 ) / 1.7 * 9.0, i = floor( u ), sd = floor( vCB.w * 997.0 ), n = carHash( sd + i * 7.0 ), w = fwidth( vCarP.y ) / ( pl.z * 1.3 ), ink;
	if ( i == 2.0 || i == 6.0 ) ink = step( abs( fract( u ) - 0.5 ), 0.22 ) * step( abs( p.y ), 0.1 );
	else ink = i < 0.0 || i > 8.0 ? 0.0 : carGlyph( i > 2.0 && i < 6.0 ? floor( n * 10.0 ) : i == 0.0 ? ( n < 0.4 ? 18.0 : n < 0.7 ? 24.0 : 30.0 ) : 10.0 + floor( n * 26.0 ), vec2( ( fract( u ) - 0.5 ) * 1.02 + 0.5, p.y / 1.36 + 0.5 ), w );
	diffuseColor.rgb = mix( mix( diffuseColor.rgb, vec3( 0.012, 0.012, 0.014 ), ink ), vec3( 0.01, 0.05, 0.32 ), band ); if ( edge > 1.0 ) diffuseColor.rgb = vec3( 0.03 ); cGlow *= 1.0 - 0.9 * max( ink, band );
} else if ( cs == S_GRILLE ) {
	float r = vCarP.y / 0.034, fr = fwidth( r ), s = mix( 0.4, smoothstep( 0.18, 0.3, abs( fract( r ) - 0.5 ) ), 1.0 - smoothstep( 0.4, 1.0, fr ) ); diffuseColor.rgb = mix( vec3( 0.004 ), vec3( 0.07 ), s ); cRough = 0.35; cCoat *= s; cAO *= 0.4 + 0.6 * s;
} else if ( cs == S_SIGN ) {
	vec4 sg = uKind[ ck + 5 ]; vec2 p = vec2( vCarP.x * ( vCarP.z > SIGN_Z ? 1.0 : -1.0 ), vCarP.y - sg.x ) / vec2( sg.y ); float u = p.x / 1.05 + 2.0, i = floor( u );
	if ( i >= 0.0 && i < 4.0 && abs( vNormal.y ) < 2.0 ) { float ink = carGlyph( i == 0.0 ? 29.0 : i == 1.0 ? 10.0 : i == 2.0 ? 33.0 : 18.0, vec2( fract( u ), ( p.y + 0.02 ) / 1.25 + 0.5 ), fwidth( vCarP.y ) / ( sg.y * 1.25 ) ); diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.01 ), ink ); cGlow *= 1.0 - 0.95 * ink; }
} else if ( cs == S_WINDOW ) {                                                                              // a pane that is not see-through: at night the lit inside with seats and heads
	float seat = smoothstep( 0.02, 0.0, vCarP.y - 1.62 - 0.17 * smoothstep( 0.16, 0.1, abs( fract( vCarP.z / 0.82 ) - 0.5 ) ) ); cGlow = vec3( 1.0, 0.9, 0.72 ) * vCE.z * mix( 0.42, 0.05, seat ) * smoothstep( 1.0, 1.25, vCarP.y );
}
if ( cs == S_PAINT || cs == S_PAINT2 || cs == S_PLASTIC || cs == S_GLOSS ) {                                // road dust on the lower body
	float d = vCC.w * ( 1.0 - 0.7 * uWet ) * smoothstep( 1.0, 0.1, vCarP.y ) * ( 0.65 + 0.35 * sin( vCarP.z * 5.0 + vCB.w * 40.0 ) * sin( vCarP.z * 11.7 + vCarP.y * 9.0 ) );
	diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.13, 0.115, 0.095 ), d * 0.55 ); cCoat *= 1.0 - 0.75 * d; cCoatR += 0.25 * d; cMetal *= 1.0 - d;
}
#ifndef CAR_RICH
cCoatR = max( cCoatR, 0.08 );
#endif`;
const LIGHT_F = `
#if NUM_DIR_LIGHTS > 0
	vec3 cSunC = directLight.color, cSunV = directLight.direction, cSunA = directionalLights[ 0 ].color;
#else
	vec3 cSunC = vec3( 0.0 ), cSunV = vec3( 0.0, 1.0, 0.0 ), cSunA = vec3( 0.0 );
#endif
vec3 cWorld = vec3( 0.0 ); float cNV = saturate( dot( geometryNormal, geometryViewDir ) );
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
{
	iblIrradiance += getIBLIrradiance( geometryNormal ); vec3 amb = ( iblIrradiance + irradiance ) * RECIPROCAL_PI;
	vec3 R = inverseTransformDirection( reflect( - geometryViewDir, geometryNormal ), viewMatrix );
	cWorld = carWorld( R, cCoat > 0.0 ? cCoatR : material.roughness, amb, cSunA, inverseTransformDirection( cSunV, viewMatrix ) );
	radiance += mix( cWorld, amb * ( 0.5 + 1.7 * smoothstep( -0.35, 0.9, R.y ) ), cCoat > 0.0 ? 1.0 : smoothstep( 0.25, 0.6, material.roughness ) );
}
#endif`;
const AO_F = `
if ( cs == S_CABIN || cs == S_SEAT || cs == S_POLE || ( cs >= S_SKIN && ck != ${KIND.scooter * 7} ) ) {            // inside: the roof and the doors keep the sun out, what comes in passes the glass (the shadow map knows only the shell)
	vec4 rf = uKind[ ck + 6 ]; vec3 w = inverseTransformDirection( cSunV, viewMatrix ), l = vec3( w.x * vCD.y - w.z * vCD.x, max( w.y, 0.02 ), w.x * vCD.x + w.z * vCD.y );
	vec2 q = vCarP.xz + l.xz * ( rf.x - vCarP.y ) / l.y, a = smoothstep( vec2( 0.06 ), vec2( -0.06 ), vec2( abs( q.x ) - rf.y, max( rf.z - q.y, q.y - rf.w ) ) );
	float side = vCarP.y + l.y * ( rf.y + 0.22 - vCarP.x * sign( l.x ) ) / max( abs( l.x ), 0.02 ), k = ( 1.0 - a.x * a.y ) * smoothstep( 0.6, 0.68, side / rf.x ) * 0.6;
	reflectedLight.directDiffuse *= k; reflectedLight.directSpecular *= k;
}
reflectedLight.indirectDiffuse *= cAO * ( 0.72 + 0.28 * smoothstep( 0.1, 0.95, vCarP.y ) ); float cSO = saturate( pow( cNV + cAO, exp2( - 16.0 * material.roughness - 1.0 ) ) - 1.0 + cAO ); reflectedLight.indirectSpecular *= cSO;`;
const COAT_F = `
{
	float f1 = 1.0 - cNV, f2 = f1 * f1, F = COAT_F0 + ( 1.0 - COAT_F0 ) * f2 * f2 * f1; vec3 hv = normalize( geometryViewDir + cSunV ); float nl = saturate( dot( geometryNormal, cSunV ) ), nh = saturate( dot( geometryNormal, hv ) ), a = pow2( cCoatR + geometryRoughness );
	float fh = pow( 1.0 - saturate( dot( geometryViewDir, hv ) ), 5.0 ); vec3 sun = cSunC * nl * min( D_GGX( a, nh ), 400.0 ) * V_GGX_SmithCorrelated( a, nl, cNV ) * ( COAT_F0 + ( 1.0 - COAT_F0 ) * fh );
	#ifdef CAR_GLASS
		vec3 mirror = cWorld * F + sun; outgoingLight = outgoingLight * 0.6 + mirror; float through = vCB.y * ( 1.0 - F );
		#ifdef TONE_MAPPING
			through = pow( through, 0.4545 );                                    // the picture behind is already encoded
		#endif
		diffuseColor.a = 1.0 - through;
	#else
		outgoingLight = outgoingLight * ( 1.0 - cCoat * F ) + cCoat * ( cWorld * F * mix( cSO, 1.0, 0.35 ) + sun );
	#endif
}`;
const DECAL_VS = `
attribute vec4 aDec; attribute vec4 aMore; attribute float aKind;
varying vec2 vUv; varying vec2 vM; varying vec4 vDec; varying vec4 vMore; varying float vKind; varying float vFace;
#include <common>
#include <fog_pars_vertex>
void main() {
	vUv = uv; vDec = aDec; vMore = aMore; vKind = aKind; vec3 p = position;
	vec4 mid = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );
	if ( aKind > 1.5 ) p.xz *= vec2( 1.0, 1.0 + 0.016 * distance( cameraPosition, mid.xyz ) );            // glare grows a little with distance, so far lamps stay points of light
	vec4 wp = modelMatrix * instanceMatrix * vec4( p, 1.0 );
	vM = p.xz * vec2( length( instanceMatrix[ 0 ].xyz ), length( instanceMatrix[ 2 ].xyz ) );
	vec3 nrm = normalize( ( modelMatrix * instanceMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
	vFace = max( 0.0, dot( nrm, normalize( cameraPosition - wp.xyz ) ) );
	vec4 mvPosition = viewMatrix * wp;
	gl_Position = projectionMatrix * mvPosition;
	#include <fog_vertex>
}`;
// kind 0: contact shadow (aDec: half width, half length, -, strength; aMore: half track, front axle, rear axle, softness); 1: the pool two headlamps throw on the road; 2: glare of the lamps seen from in front (aMore.x: where the lamps sit, 0..1 of the half width)
const DECAL_FS = `
varying vec2 vUv; varying vec2 vM; varying vec4 vDec; varying vec4 vMore; varying float vKind; varying float vFace;
#include <common>
#include <fog_pars_fragment>
void main() {
	vec2 p = vUv * 2.0 - 1.0; vec4 c;
	if ( vKind < 0.5 ) {
		float so = vMore.w; vec2 q = abs( vM ) - vDec.xy + 0.3 * so; float d = ( length( max( q, 0.0 ) ) + min( max( q.x, q.y ), 0.0 ) ) / so - 0.3;     // metres outside the car's outline
		float a = smoothstep( 0.6, - 0.42, d ); a *= a * 0.96;
		vec2 w = vec2( abs( vM.x ) - vMore.x, vM.y - ( vM.y > 0.0 ? vMore.y : vMore.z ) ); a = max( a, 0.98 * exp( - dot( w * w, vec2( 70.0, 38.0 ) ) ) );        // the tyres touch the road
		vec2 e = 1.0 - smoothstep( 0.86, 1.0, abs( p ) ); c = vec4( 0.0, 0.0, 0.0, vDec.a * a * e.x * e.y );
	} else if ( vKind < 1.5 ) {
		float v = vUv.y, w = 0.2 + 0.62 * v, a = exp( - pow( ( p.x - 0.16 ) / w, 2.0 ) * 2.6 ) + exp( - pow( ( p.x + 0.16 ) / w, 2.0 ) * 2.6 );
		a *= smoothstep( 0.0, 0.09, v ) * pow( 1.0 - v, 1.7 ) * 1.25;
		c = vec4( vDec.rgb * a, 0.0 );
	} else {
		vec2 a = vec2( abs( vM.x ) - vMore.x, vM.y ) * vMore.y; float r2 = dot( a, a ), g = exp( - r2 * 5.0 ) * 0.42 + exp( - r2 * 60.0 ) * 1.7;
		c = vec4( vDec.rgb * g * vFace * vFace * ( 1.0 - smoothstep( 0.7, 1.0, max( abs( p.x ), abs( p.y ) ) ) ), 0.0 );
	}
	#ifdef FOG_EXP2
		c *= exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
	#endif
	gl_FragColor = c;
}`;

// ---------------------------------------------------------------- letters of the number plates and the taxi sign
let letters = null;
function lettersTexture() {
  if (letters) return letters;
  const c = document.createElement('canvas'); c.width = 512; c.height = 128; const g = c.getContext('2d');
  g.fillStyle = '#000'; g.fillRect(0, 0, 512, 128); g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 44px "DIN Alternate", "Roboto Condensed", "Arial Narrow", Arial, sans-serif';
  const s = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'; for (let i = 0; i < 36; i++) { const w = g.measureText(s[i]).width; g.save(); g.translate((i % 18) * 28 + 14, Math.floor(i / 18) * 48 + 25); if (w > 24) g.scale(24 / w, 1); g.fillText(s[i], 0, 0); g.restore(); }
  letters = new THREE.CanvasTexture(c); letters.flipY = false; letters.minFilter = THREE.LinearMipmapLinearFilter; letters.magFilter = THREE.LinearFilter; letters.anisotropy = 1; return letters;
}

// ---------------------------------------------------------------- the set
const LEVELS = ['close', 'mid', 'far'], PARKED = 1, DRIVEN = 2;
/** Whose turn comes first when the finer levels are given out: distance times this. The levels of a small thing are finer in metres, those of the bus coarser. */
const REACH = KINDS.map(k => ({ bicycle: 2, scooter: 1.6, bus: 0.75 })[k] || 1);
/** What each quality may spend: cars in the close and in the middle level, how far these reach (metres), triangles for everything, shadows included. */
const SPEND = {
  low: { close: 0, closeR: 0, mid: 10, midR: 24, tris: 46000, blocks: 700 },
  medium: { close: 3, closeR: 15, mid: 12, midR: 46, tris: 140000, blocks: 1900 },
  high: { close: 6, closeR: 22, mid: 26, midR: 75, tris: 300000, blocks: 3800 },
};
const FULL = o => new THREE.Sphere(new THREE.Vector3(), 1e5);
/** The roof over the people of a car, from the triangles of its far level: height, half width, from z, to z. */
function roofOf(M, D, S) {
  const L = D.level.far.body, c = [], b = [1e9, 1e9, -1e9]; if (S.two) return new THREE.Vector4(1e3, 0, 0, 0);
  for (let i = L[0] * M.tri * 3, e = i + L[2] * 3; i < e; i++) { corner(M, i, c); if (c[4] < 0.93 || c[1] < S.hgt * 0.88) continue; b[0] = Math.min(b[0], -Math.abs(c[0])); b[1] = Math.min(b[1], c[2]); b[2] = Math.max(b[2], c[2]); }
  return new THREE.Vector4(S.hgt - 0.06, Math.max(0.4, -b[0]), b[1] - 0.05, b[2] + 0.05);
}

/** The drawing of the real models. cars: the state of `n` cars in `st` (COLS x 4 numbers each), filled by the set. */
function makeModels(M, o, U, st, max) {
  const spend = SPEND[o.quality] || SPEND.medium, low = o.quality === 'low', shadows = o.shadows !== false && !low, group = new THREE.Group(), trash = [], code = {}; M.surfaces.forEach((n, i) => { code['S_' + n] = i; });
  const state = new THREE.DataTexture(st, COLS, max, THREE.RGBAFormat, THREE.FloatType); state.internalFormat = 'RGBA32F'; state.minFilter = state.magFilter = THREE.NearestFilter; state.generateMipmaps = false; state.needsUpdate = true; trash.push(state);
  // tables: surfaces, and what is fixed for a kind
  const surf = [], V4 = (a, b, c, d) => new THREE.Vector4(a, b, c, d);
  for (const n of M.surfaces) { let s = SURF[n]; if (low && (n === 'GLASS' || n === 'GLASSD')) s = SURF.WINDOW; if (low && n === 'LENS') s = [0.4, 0.42, 0.45, 0.2, 0.3, 1]; surf.push(V4(s[0], s[1], s[2], s[3]), V4(s[4], s[5], 0, 0)); }
  const kind = [], lists = [], tris = [];
  for (const k of KINDS) {
    const S = SPEC[k], D = M.kinds[S.model], F = D.hub[0], R = D.hub[1], pf = D.plates[0] || [0, -9, 0, 1, 1], pr = D.plates[1] || [0, -9, 0, 1, 1], sg = D.sign || [-9, 1, 1]; let ax = [0, 0, 1, 0];
    if (D.steer) { const y = D.steer[1] - F[1], z = D.steer[2] - F[2], l = Math.hypot(y, z); ax = [D.steer[1], D.steer[2], y / l, z / l]; }
    kind.push(V4(F[0], F[1], F[2], S.turn[0]), V4(R[0], R[1], R[2], S.turn[1]), V4(ax[0], ax[1], ax[2], ax[3]), V4(pf[1], pf[3], pf[4], 0), V4(pr[1], pr[3], pr[4], pr[0]), V4(sg[0], sg[1], sg[2], S.turn[2]), roofOf(M, D, S));
    for (const lv of LEVELS) {                      // [first block, blocks, part, glass 0 / 1, shown: 0 always, PARKED, DRIVEN, or DRIVEN + 1 / + 2: by this or that driver] ...
      const L = [], P = D.level[lv], put = (n, part, shown = 0) => { const q = P[n]; if (q) L.push(q[0], q[1], part, !low && n === 'glass' ? 1 : 0, shown); };
      put('body', 0); put('glass', 0); put('steer', 5); if (S.sign) put('sign', 0); put('stand', 0, PARKED);
      if (S.two) put('driver', 0, DRIVEN); else if (!low) { put('driver', 0, DRIVEN + 1); put('driver2', 0, DRIVEN + 2); }
      if (lv !== 'far') { const r = P.wheelR ? 'wheelR' : 'wheelF'; put('wheelF', 1); put(r, 3); if (!S.two) { put('wheelF', 2); put(r, 4); } }
      let t = 0; for (let i = 0; i < L.length; i += 5) if (L[i + 4] !== PARKED && L[i + 4] !== DRIVEN + 2) t += L[i + 1] * M.tri; lists.push(Int32Array.from(L)); tris.push(t);
    }
  }
  const uni = { uCarGeo: { value: M.tex }, uCarState: { value: state }, uSurf: { value: surf }, uKind: { value: kind }, uCarText: { value: lettersTexture() }, uNight: U.uNight, uT: U.uT, uWet: U.uWet, uPlate: U.uPlate, uSky: U.uSky };
  const defines = () => ({ CAR_KINDS: KINDS.length, CAR_SURFS: M.surfaces.length, CAR_UNIT: M.unit.toFixed(5), SIGN_Z: '-0.175', COAT_F0: '0.075', ...code });
  const blocksOf = cap => { const g = new THREE.InstancedBufferGeometry(), n = M.tri * 3; g.setAttribute('position', new THREE.BufferAttribute(new Int8Array(n * 3), 3)); const a = new THREE.InstancedBufferAttribute(new Uint32Array(cap * 2), 2); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute('aInst', a); g.instanceCount = 0; g.boundingSphere = FULL(); trash.push(g); return { g, a, arr: a.array, cap, n: 0, range: { start: 0, count: 0 } }; };
  const patch = (m, glass) => {
    m.defines = { ...(m.defines || {}), ...defines() }; if (!low) m.defines.CAR_RICH = 1; if (glass) m.defines.CAR_GLASS = 1;
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, uni);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + PARS_V).replace('#include <color_vertex>', LOOK_V).replace('#include <beginnormal_vertex>', 'vec3 objectNormal = carTurn( s1, cn );').replace('#include <begin_vertex>', 'vec3 transformed = s0.xyz + carTurn( s1, cq );');
      let f = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAG_PARS).replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )\n' + WORLD + '\n#endif')
        .replace('#include <color_fragment>', LOOK_F).replace('#include <roughnessmap_fragment>', 'float roughnessFactor = cRough;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = cMetal;')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += cGlow;').replace('#include <lights_fragment_maps>', LIGHT_F).replace('#include <aomap_fragment>', AO_F).replace('#include <opaque_fragment>', COAT_F + '\n#include <opaque_fragment>');
      if (glass) f = f.replace('#include <fog_fragment>', THREE.ShaderChunk.fog_fragment.replace('gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );', 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * gl_FragColor.a, fogFactor );'));
      sh.fragmentShader = f;
    };
    m.customProgramCacheKey = () => 'cars:' + (glass ? 'glass' : 'body') + (low ? ':low' : ''); trash.push(m); return m;
  };
  const mesh = (b, m, name) => { const q = new THREE.Mesh(b.g, m); q.name = name; q.frustumCulled = false; q.matrixAutoUpdate = false; group.add(q); return q; };
  const body = blocksOf(spend.blocks), glass = low ? null : blocksOf(200), shade = shadows ? blocksOf(max * 6) : null;
  const mBody = mesh(body, patch(new THREE.MeshStandardMaterial(), false), 'cars'); mBody.receiveShadow = true;
  if (glass) {
    const m = patch(new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false }), true); m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
    const q = mesh(glass, m, 'car glass'); q.receiveShadow = true; q.renderOrder = 4;
  }
  if (shade) {                                      // casts only: outside the shadow pass it has no instances, so it costs no call there
    const q = mesh(shade, mBody.material, 'car shadows'), d = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }); q.castShadow = true; q.customDepthMaterial = d; trash.push(d); d.defines = { ...defines(), CAR_SHRINK: '0.97' };
    d.onBeforeCompile = sh => { Object.assign(sh.uniforms, { uCarGeo: uni.uCarGeo, uCarState: uni.uCarState, uKind: uni.uKind }); sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n#define CAR_ARCH( h ) 1.0\n' + GEO_PARS).replace('#include <begin_vertex>', GEO + '\nvec3 transformed = s0.xyz + carTurn( s1, cq );'); };
    d.customProgramCacheKey = () => 'cars:depth';
    q.onBeforeShadow = () => { shade.g.instanceCount = shade.n; }; q.onAfterShadow = () => { shade.g.instanceCount = 0; };
  }
  function put(b, L, i, who) { for (let k = 0; k < L.length; k += 5) { const f = L[k + 4]; if (f && f !== who && !(f === DRIVEN && who > DRIVEN)) continue; const a = b || (L[k + 3] ? glass : body), car = i | L[k + 2] << 16; let n = a.n; for (let q = L[k], e = q + L[k + 1]; q < e && n < a.cap; q++, n++) { a.arr[n * 2] = q * M.tri * 3; a.arr[n * 2 + 1] = car; } a.n = n; } }
  const send = b => { b.range.count = b.n * 2; b.a.updateRanges.length = 0; if (b.n) { b.a.updateRanges.push(b.range); b.a.needsUpdate = true; } };
  return {
    group, spend, tris, shadows: !!shade, bytes: M.bytes + st.byteLength, fileBytes: M.fileBytes, mesh: mBody,
    begin() { body.n = 0; if (glass) glass.n = 0; if (shade) shade.n = 0; },
    /** Car i of kind k in level lv (0 close, 1 middle, 2 far). who: PARKED, or DRIVEN + 1 / + 2: which of the two drivers. */
    draw(i, k, lv, who) { put(null, lists[k * 3 + lv], i, who); },
    cast(i, k, who) { if (shade) put(shade, lists[k * 3 + 2], i, who); },
    end() { state.needsUpdate = body.n > 0; send(body); body.g.instanceCount = body.n; if (glass) { send(glass); glass.g.instanceCount = glass.n; } if (shade) send(shade); },
    get casts() { return shade ? shade.n : 0; },
    dispose() { for (const t of trash) t.dispose(); M.tex.dispose(); },
  };
}

/**
 * @param o { U: { uNight, uT, uWet }, quality: 'low' | 'medium' | 'high', maxNear, maxFar: together the most cars in one frame, maxDecals, plate: colour of the number plates, shadows }
 */
export function makeCarSet(o = {}) {
  const U = { uNight: o.U?.uNight || { value: 0 }, uT: o.U?.uT || { value: 0 }, uWet: o.U?.uWet || { value: 0 }, uPlate: { value: new THREE.Color(o.plate ?? 0xe8e8e2) }, uSky: { value: 1 } };
  const max = Math.min(1000, (o.maxNear || 12) + (o.maxFar || 96)), maxDecal = o.maxDecals || max * 4, spend = SPEND[o.quality] || SPEND.medium;
  const group = new THREE.Group(); group.name = 'cars'; const specs = KINDS.map(k => carSpec(k));
  const arrived = Promise.race([loadCarModels().then(() => new Promise(r => setTimeout(r)), () => {}), new Promise(r => setTimeout(r, 5000))]);
  let models = null, loft = null, on = false, dead = false, ready = null; const isReady = new Promise(r => { ready = r; });
  loadCarModels().then(M => { if (dead) return; models = makeModels(M, o, U, st, max); group.add(models.group); models.mesh.onBeforeRender = eye; }, e => { console.warn('Araç modelleri yüklenemedi, yedek araçlar çiziliyor:', e?.message || e); ready(false); });

  // decals: one mesh; a unit square lying in XZ, looking up; uv = (x, z) + 0.5
  const inst = (n, size) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size); a.setUsage(THREE.DynamicDrawUsage); return a; };
  const gD = new THREE.BufferGeometry(); gD.boundingSphere = FULL();
  gD.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 0, -0.5], 3)); gD.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 0, 1, 1, 1, 1, 0], 2)); gD.setIndex([0, 1, 2, 0, 2, 3]);
  const aDec = inst(maxDecal, 4), aMore = inst(maxDecal, 4), aKind = inst(maxDecal, 1); gD.setAttribute('aDec', aDec); gD.setAttribute('aMore', aMore); gD.setAttribute('aKind', aKind);
  const dmat = new THREE.ShaderMaterial({ uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog]), vertexShader: DECAL_VS, fragmentShader: DECAL_FS, fog: true, transparent: true, depthWrite: false, toneMapped: false,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -20 });
  const decals = new THREE.InstancedMesh(gD, dmat, maxDecal); decals.name = 'car decals'; decals.frustumCulled = false; decals.matrixAutoUpdate = false; decals.count = 0; decals.instanceMatrix.setUsage(THREE.DynamicDrawUsage); decals.renderOrder = 3; decals.onBeforeRender = eye; group.add(decals);
  const mD = decals.instanceMatrix.array, cD = aDec.array, eD = aMore.array, kD = aKind.array;

  // the cars of this frame
  const st = new Float32Array(max * COLS * 4), mats = new Float32Array(max * 16), args = new Float32Array(max * 16), kd = new Uint8Array(max), want = new Uint8Array(max), level = new Uint8Array(max), dist = new Float32Array(max), rank = new Float32Array(max), order = new Uint16Array(max), real = new Uint8Array(max), held = new Float32Array(max), next = new Float32Array(max), lofts = [];
  let n = 0, nD = 0, nNear = 0, nHeld = -1, since = 0, spent = 0, castR = 75;                                     // held: the numbers of the cars still drawn as lofts while the models take over
  const cam = new Float32Array(6); cam[1] = 1.65;                       // eye and view direction of the last picture
  function eye(renderer, scene, camera) { const e = camera.matrixWorld.elements; cam[0] = e[12]; cam[1] = e[13]; cam[2] = e[14]; cam[3] = -e[8]; cam[4] = -e[9]; cam[5] = -e[10]; }
  // Numbers that go from one function to the next every frame travel in typed arrays: as arguments each would be boxed.
  // arg: paint r, g, b (linear), brake 0..1, indicator -1 / 0 / +1, steer, spin (radians), driven 0 / 1, shadow strength, lamp fade 0..1,
  // metres to the house fronts on the right and on the left (0: unknown), a number 0..1 that belongs to this one car
  const arg = new Float32Array(16), dv = new Float32Array(13), hash = v => { const s = Math.sin(v * 127.1) * 43758.5453; return s - Math.floor(s); };

  /** One decal of a car with matrix e; dv holds its place in the car (x, y, z), its size (sx, sz), aDec and aMore. `up` 0 lying, +1 / -1 standing, looking forward / back. */
  function decal(kind, e, up) {
    if (nD >= maxDecal) return;
    const o4 = nD * 16, i4 = nD * 4, x = dv[0], y = dv[1], z = dv[2], sx = dv[3], sz = dv[4]; kD[nD++] = kind;
    // lying flat (shadow, pool): columns are the car's X, Y, Z; standing (glare): the quad's normal is the car's forward (or backward) axis
    if (up) { mD[o4] = e[0] * sx * up; mD[o4 + 1] = e[1] * sx * up; mD[o4 + 2] = e[2] * sx * up; mD[o4 + 4] = e[8] * up; mD[o4 + 5] = e[9] * up; mD[o4 + 6] = e[10] * up; mD[o4 + 8] = -e[4] * sz; mD[o4 + 9] = -e[5] * sz; mD[o4 + 10] = -e[6] * sz; }
    else { mD[o4] = e[0] * sx; mD[o4 + 1] = e[1] * sx; mD[o4 + 2] = e[2] * sx; mD[o4 + 4] = e[4]; mD[o4 + 5] = e[5]; mD[o4 + 6] = e[6]; mD[o4 + 8] = e[8] * sz; mD[o4 + 9] = e[9] * sz; mD[o4 + 10] = e[10] * sz; }
    mD[o4 + 3] = mD[o4 + 7] = mD[o4 + 11] = 0; mD[o4 + 15] = 1;
    mD[o4 + 12] = e[12] + e[0] * x + e[4] * y + e[8] * z; mD[o4 + 13] = e[13] + e[1] * x + e[5] * y + e[9] * z; mD[o4 + 14] = e[14] + e[2] * x + e[6] * y + e[10] * z;
    for (let k = 0; k < 4; k++) { cD[i4 + k] = dv[5 + k]; eD[i4 + k] = dv[9 + k]; }
  }
  function shadow(kind, e) {
    const S = specs[kind], hw = S.two ? 0.12 : S.wid / 2, hl = S.len / 2 - (S.two ? 0.12 : 0), so = S.two ? 0.55 : 1;
    dv[0] = 0; dv[1] = 0.025; dv[2] = 0; dv[3] = (hw + 0.62 * so) * 2; dv[4] = (hl + 0.62 * so) * 2; dv[5] = hw; dv[6] = hl; dv[7] = 0; dv[8] = Math.min(0.96, arg[8] * 1.7); dv[9] = S.track / 2; dv[10] = S.zf; dv[11] = S.zr; dv[12] = so; decal(0, e, 0);
  }
  function beam(kind, e, pool) {
    const S = specs[kind], H = S.head, T = S.tail, k = arg[9], t = (0.24 + 0.6 * arg[3]) * k, b = kind === KIND.bicycle ? 0.35 : 1;
    dv[8] = 0; dv[11] = dv[12] = 0;
    if (pool && b === 1) { dv[0] = 0; dv[1] = 0.045; dv[2] = H[2] + 6.4; dv[3] = 7.5; dv[4] = 13; dv[5] = 0.5 * k; dv[6] = 0.455 * k; dv[7] = 0.36 * k; decal(1, e, 0); }
    dv[0] = 0; dv[1] = H[1]; dv[2] = H[2] + 0.05; dv[3] = (H[0] + 0.5) * 2; dv[4] = 1; dv[5] = 0.95 * k * b; dv[6] = 0.9 * k * b; dv[7] = 0.78 * k * b; dv[9] = H[0]; dv[10] = 2.1; decal(2, e, 1);
    dv[1] = T[1]; dv[2] = T[2] - 0.05; dv[3] = (T[0] + 0.4) * 2; dv[4] = 0.8; dv[5] = t * b; dv[6] = 0.03 * t * b; dv[7] = 0.02 * t * b; dv[9] = T[0]; dv[10] = 2.6; decal(2, e, -1);
  }
  function measure() {
    for (let i = 0; i < n; i++) {
      const m = i * 16, dx = mats[m + 12] - cam[0], dy = mats[m + 13] - cam[1], dz = mats[m + 14] - cam[2], half = specs[kd[i]].len / 2, d = Math.sqrt(dx * dx + dy * dy + dz * dz), behind = dx * cam[3] + dy * cam[4] + dz * cam[5] < -half - 1;
      dist[i] = Math.max(0, d - half * 0.8) + (behind ? 500 : 0); rank[i] = dist[i] * REACH[kd[i]]; real[i] = 1;
    }
  }
  /**
   * The models have arrived while lofted cars are on show: a car changes over when it cannot be seen doing so. Only what was drawn as a loft in the picture before and
   * is still in view within 60 m stays one; cars that come into view are real at once. When none is left, or after eight seconds at the latest, the lofts go.
   */
  function handOver() {
    if (nHeld < 0) since = performance.now(); const late = performance.now() - since > 8000;
    let k = 0; for (let i = 0; i < n; i++) { if (dist[i] > 60 || late) continue; const id = st[i * COLS * 4 + 19]; let was = nHeld < 0; for (let q = 0; q < nHeld && !was; q++) was = held[q] === id; if (was) { real[i] = 0; next[k++] = id; } }
    nHeld = k; for (let q = 0; q < k; q++) held[q] = next[q];
    if (!k) { on = true; group.remove(loft.group); loft.dispose(); loft = null; ready(true); }
  }
  /**
   * Who may be drawn how finely: the nearest few in the close level, the next in the middle one, as far as the triangles reach. In a street full of cars the real
   * shadows reach less far (slowly, so that they go one by one): the contact shadow stays.
   */
  function choose() {
    let left = spend.tris, at = 0; const T = models.tris, cast = models.shadows ? 500 : 0, force = set.force ? LEVELS.indexOf(set.force) : -1; nNear = 0;
    for (let i = 0; i < n; i++) if (real[i]) { level[i] = 2; left -= T[kd[i] * 3 + 2] + (dist[i] < castR ? cast : 0); }
    if (left < spend.tris * 0.38) castR = Math.max(25, castR - 0.6); else if (left > spend.tris * 0.46) castR = Math.min(75, castR + 0.25);
    for (let lv = 0; lv < 2 && force < 0; lv++) for (let c = lv ? spend.mid : spend.close, R = lv ? spend.midR : spend.closeR; c > 0; c--) {
      let b = -1, bd = R; for (let i = 0; i < n; i++) if (real[i] && level[i] === 2 && want[i] && rank[i] < bd) { b = i; bd = rank[i]; }
      if (b < 0) break; const more = T[kd[b] * 3 + lv] - T[kd[b] * 3 + 2]; if (more > left) break; left -= more; level[b] = lv; order[at++] = b; nNear++;
    }
    for (let i = 0; i < n; i++) if (real[i] && level[i] === 2) { order[at++] = i; if (force >= 0) { level[i] = force; nNear += force < 2 ? 1 : 0; } }
    spent = spend.tris - left; return at;
  }
  const set = {
    group, specs, kinds: KINDS, maxNear: spend.close + spend.mid, maxFar: max, ready: isReady, arrived, force: null,
    /** The state of the drawing, for tests: real models or lofts, triangles chosen, bytes of the textures. */
    get models() { return on; }, get triangles() { return spent; }, get textureBytes() { return models ? models.bytes : 0; }, get fileBytes() { return models ? models.fileBytes : 0; },
    get nearCount() { return nNear + (loft ? loft.nearCount : 0); }, get farCount() { return on ? n - nNear : loft ? loft.farCount : 0; },
    begin() { n = nD = 0; },
    /**
     * Fill `arg` (paint r, g, b linear; brake 0..1; indicator -1 right / 0 / +1 left; steer (radians, + = left); spin (radians rolled); driven 0 / 1 (0: a parked
     * car, dark at night, nobody in it); shadow strength 0..1; lamp fade 0..1; metres to the house fronts right and left, 0 = unknown; a number 0..1 of this car),
     * then add(kind, e, near, shade, lamps, pool). e: 16 numbers, the car's matrix (columns left, up, forward, position). `near` false: always the far level;
     * true: the set chooses by distance. `shade` the contact shadow on the road, `lamps` the glare of head and tail lamps, `pool` the light on the road in front.
     */
    arg,
    add(kind, e, near, shade, lamps, pool) {
      if (shade) shadow(kind, e);
      if (lamps) beam(kind, e, pool);
      if (n >= max) return;
      const i = n++, m = i * 16, o4 = i * COLS * 4, S = specs[kind]; for (let k = 0; k < 16; k++) { mats[m + k] = e[k]; args[m + k] = arg[k]; } kd[i] = kind; want[i] = near ? 1 : 0;
      // attitude as a quaternion, scale apart
      const sc = Math.sqrt(e[0] * e[0] + e[1] * e[1] + e[2] * e[2]) || 1e-6, a = e[0] / sc, b = e[5] / sc, c = e[10] / sc, tr = a + b + c; let x, y, z, w, s, f;
      if (tr > 0) { s = Math.sqrt(1 + tr) * 2; f = 1 / (s * sc); w = s / 4; x = (e[6] - e[9]) * f; y = (e[8] - e[2]) * f; z = (e[1] - e[4]) * f; }
      else if (a > b && a > c) { s = Math.sqrt(1 + a - b - c) * 2; f = 1 / (s * sc); w = (e[6] - e[9]) * f; x = s / 4; y = (e[4] + e[1]) * f; z = (e[8] + e[2]) * f; }
      else if (b > c) { s = Math.sqrt(1 + b - a - c) * 2; f = 1 / (s * sc); w = (e[8] - e[2]) * f; x = (e[4] + e[1]) * f; y = s / 4; z = (e[9] + e[6]) * f; }
      else { s = Math.sqrt(1 + c - a - b) * 2; f = 1 / (s * sc); w = (e[1] - e[4]) * f; x = (e[8] + e[2]) * f; y = (e[9] + e[6]) * f; z = s / 4; }
      st[o4] = e[12]; st[o4 + 1] = e[13]; st[o4 + 2] = e[14]; st[o4 + 3] = S.stretch || 0; st[o4 + 4] = x; st[o4 + 5] = y; st[o4 + 6] = z; st[o4 + 7] = w;
      const r = arg[0], g = arg[1], u = arg[2], id = arg[12] || hash(r * 7.3 + g * 3.1 + u * 11.7 + kind), hi = Math.max(r, g, u), solid = kind === KIND.bus || kind === KIND.van || kind === KIND.bicycle || hash(id * 5.7) > 0.72;
      if (kind === KIND.bus && hi < 0.5) { st[o4 + 8] = 0.74; st[o4 + 9] = 0.72; st[o4 + 10] = 0.66; st[o4 + 12] = r; st[o4 + 13] = g; st[o4 + 14] = u; }        // a dark livery is the band of a pale bus
      else { st[o4 + 8] = r; st[o4 + 9] = g; st[o4 + 10] = u; st[o4 + 12] = r * 0.1 + 0.012; st[o4 + 13] = g * 0.1 + 0.013; st[o4 + 14] = u * 0.1 + 0.016; }
      st[o4 + 11] = solid ? 0 : hi > 0.7 ? 0.15 : 0.5; st[o4 + 15] = 0.12 + 0.55 * hash(id * 9.1) ** 2;
      st[o4 + 16] = arg[3]; st[o4 + 17] = arg[4]; st[o4 + 18] = arg[7]; st[o4 + 19] = id; st[o4 + 20] = arg[10] || 8; st[o4 + 21] = arg[11] || 11; st[o4 + 22] = kind; st[o4 + 23] = sc; st[o4 + 24] = arg[5]; st[o4 + 25] = arg[6] % (Math.PI * 2);
      const wear = WEAR[Math.floor(hash(id * 3.3) * WEAR.length)]; st[o4 + 28] = wear[0]; st[o4 + 29] = wear[1]; st[o4 + 30] = wear[2]; st[o4 + 31] = hash(id * 23.7);
    },
    end() {
      decals.count = nD; decals.visible = nD > 0; decals.instanceMatrix.needsUpdate = aDec.needsUpdate = aMore.needsUpdate = aKind.needsUpdate = nD > 0;
      measure();
      if (models && !on) { if (loft) handOver(); else { on = true; ready(true); } }
      if (models) {
        const c = choose(); models.begin();
        for (let q = 0; q < c; q++) { const i = order[q], who = args[i * 16 + 7] > 0.5 ? DRIVEN + (st[i * COLS * 4 + 19] < 0.5 ? 1 : 2) : PARKED; models.draw(i, kd[i], level[i], who); if (dist[i] < castR || (dist[i] >= 500 && dist[i] < 540)) models.cast(i, kd[i], who); }
        models.end();
      }
      if (on) return;
      if (n && !loft) { loft = makeLoftSet({ ...o, maxDecals: 1 }); group.add(loft.group); for (let i = 0; i < max; i++) lofts.push(mats.subarray(i * 16, i * 16 + 16)); }
      if (loft) { loft.begin(); for (let i = 0; i < n; i++) if (!models || !real[i]) { const m = i * 16; for (let k = 0; k < 13; k++) loft.arg[k] = args[m + k]; loft.add(kd[i], lofts[i], !!want[i], false, false, false); } loft.end(); }
    },
    dispose() { dead = true; if (models) models.dispose(); if (loft) loft.dispose(); gD.dispose(); dmat.dispose(); decals.dispose(); ready(false); },
  };
  set.end();
  return set;
}
