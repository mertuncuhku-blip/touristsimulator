// Where friends meet (brief 56): eight standing places in a scene, close together, so that whoever comes in sees the others and the place itself. Pure functions: no DOM, no three.js, no engine.
//
//   meetingSpot(sceneId, myId, others, half) -> { x, z, yaw, pitch } | null      null: this scene has no meeting place
//        others: [{ x, z }] the friends who are here; whoever stands on a place has it.  half: half the angle the player sees sideways, in degrees (a telephone held upright: 22)
//   facing(sceneId, at, others, half) -> { yaw, pitch }        the direction in which most of the friends are in the picture, and the place as well if it fits
//   taken(at, other) -> bool                                   two people on one place
//
// Three people who all want to see both others: the angles of a triangle add up to 180 degrees, a telephone held upright shows 45. So the first three places are nearly in a line, one behind the
// other and a little to the side: the one at the back sees both friends and the place behind them, the one in front turns round and sees both, the one in the middle sees one and turns for the other.
//   x, z: the place at the back;   flip: the one in the middle stands on the right;   axis: the direction from there to the others (degrees, as yaw);   to: the sight, h: the height one looks at
const PLACES = {
  // departures hall: inside the glass front, a few steps to the left of the middle doors. The board hangs at x 32.5, between 4.5 and 8.5 m high. The row stands slantwise, so that whoever turns round
  // looks down the length of the hall and not out of the doors. The way across the hall (x 46.5), the doors, the kiosks and the benches stay free.
  saw: { x: 50.6, z: 12.6, axis: -145, to: { x: 32.5, z: 0, h: 5.4 } },
  // the broad pavement at the top of the Champs-Élysées, where the metro comes up: the Arc stands free between the two friends in front
  par_etoile: { x: 136, z: 31.5, axis: -93, flip: true, to: { x: 0, z: 0, h: 25 } },
};
/** The places, seen from the one at the back: metres ahead (towards the sight) and to the right. In the order in which they are taken. */
const SPOTS = [[1.6, -0.75], [3.2, 0], [0, 0], [1.6, 1.3], [0, -1.9], [3.2, -1.9], [4.8, 0.7], [3.2, 2.1]];
const FIRST = 3, ROOM = 1.05, EYE = 1.65, NEAR = 30, DEG = Math.PI / 180;

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const number = id => { let h = 2166136261; for (const c of String(id ?? '')) h = Math.imul(h ^ c.codePointAt(0), 16777619) >>> 0; return (h ^ (h >>> 13)) >>> 0; };
export const taken = (at, o) => Math.hypot(at.x - o.x, at.z - o.z) < ROOM;

/** All eight places of a scene. */
export function meetingSpots(sceneId) {
  const P = PLACES[sceneId]; if (!P) return []; const a = P.axis * DEG, fx = Math.sin(a), fz = Math.cos(a);
  return SPOTS.map(([f, s]) => [f, P.flip ? -s : s]).map(([f, r]) => ({ x: +(P.x + fx * f - fz * r).toFixed(2), z: +(P.z + fz * f + fx * r).toFixed(2) }));
}
export function facing(sceneId, at, others = [], half = 22) {
  const P = PLACES[sceneId]; if (!P) return { yaw: at.yaw || 0, pitch: 0 };
  const sight = Math.atan2(P.to.x - at.x, P.to.z - at.z), far = Math.hypot(P.to.x - at.x, P.to.z - at.z);
  const look = others.map(o => ({ a: Math.atan2(o.x - at.x, o.z - at.z), d: Math.hypot(o.x - at.x, o.z - at.z) })).filter(o => o.d > 0.5 && o.d < NEAR);
  const bar = half < 30 ? 4 : 0, mid = bar * DEG;                                                            // on a telephone held upright the buttons cover a strip at the right: the friends stand left of it
  let best = sight, top = -1e9;
  for (let k = -90; k < 90; k++) {
    const yaw = sight + k * 2 * DEG; let v = -Math.abs(k) * 0.01;                                              // everything else equal: as little away from the sight as possible
    for (const o of look) { const off = Math.abs(wrap(o.a - yaw - mid)) / DEG + Math.atan2(0.22, o.d) / DEG + bar; v += (off <= half ? 10 : off <= half + 5 ? 5 : 0) - Math.max(0, off - half * 0.55) * 0.05; }   // and rather not at the very edge
    if (Math.abs(k * 2) <= half - 6) v += 4;
    if (v > top) { top = v; best = yaw; }
  }
  const sees = Math.abs(wrap(best - sight)) < half * DEG, up = Math.atan2(P.to.h - EYE, far) * 0.5;            // a little up: the board is in the picture, and the friends down to their knees
  return { yaw: wrap(best), pitch: +(sees ? Math.min(0.14, up) : 0).toFixed(3) };
}
export function meetingSpot(sceneId, myId, others = [], half = 22) {
  const L = meetingSpots(sceneId); if (!L.length) return null;
  const open = L.filter(s => !others.some(o => taken(s, o))), n = number(myId), first = open.filter(s => L.indexOf(s) < FIRST);
  // the friends of one link press the button at nearly the same time and do not see each other yet: the number of the page spreads them over the first three places, which belong together
  const s = (first.length ? first[n % first.length] : open[0]) || L[n % L.length];
  return { ...s, ...facing(sceneId, s, others, half) };
}
