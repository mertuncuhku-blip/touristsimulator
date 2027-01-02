// How the places that a friend's phone sends a few times a second become a steady walk on my screen. Pure arithmetic: no DOM, no three.js (test/unit_friend_path.mjs runs it in Node).
//
//   const p = new FriendPath({ clear })        clear(ax, az, bx, bz): can one walk straight from a to b (optional)
//   p.push(state, at)                          a state of js/net/wire.js and the performance.now() it arrived at
//   p.at(now, out) -> out                      where he is at performance.now() = now: { x, z, yaw, v, vx, vz, hop }
//                                              v: metres a second, vx and vz: the same with its direction;  hop: another number than before means that he has jumped: fade him, do not slide him there
//   follow(o, P, dt) -> metres moved           moves o ({ x, z }) onto P; after a gap in the connection at a running pace, so that nobody ever leaps. o.ux, o.uz: the way he went last
//
// A state carries `seen`, the clock of the sender. His clock and mine have nothing to do with each other, so the shortest way a state has taken lately counts as "no delay": a state belongs to
// seen + that difference, however late it came. He is drawn LAG behind that, which is between two states as long as nothing is lost. When nothing newer has come and he was walking, he goes
// on for at most AHEAD, slowing down: a friend whose connection is gone stands still instead of walking into a wall.
export const LAG = 180, AHEAD = 250, JUMP = 6;      // ms, ms, metres
const START = 120, KEEP = 40, STRAY = 3000, FASTEST = 5.5, SPARE = 0.12;
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

export class FriendPath {
  constructor({ clear = null } = {}) { this.clear = clear; this.list = []; this.offs = []; this.off = 0; this.seen = 0; }

  /** The sender's time in my clock. A clock that is changed, or numbers made up by a hostile page, start the count anew; then the state counts from its arrival. */
  when(seen, at) {
    if (!(seen > 0)) return at;
    const off = at - seen; if (!this.offs.length || Math.abs(off - this.off) > STRAY) this.offs.length = 0;
    this.offs.push(off); if (this.offs.length > KEEP) this.offs.shift();
    this.off = Math.min(...this.offs); return Math.min(at, seen + this.off);
  }

  push(d, at) {
    if (d.seen > 0 && d.seen < this.seen && this.seen - d.seen < STRAY) return; this.seen = d.seen;        // overtaken on the way by a newer one
    const L = this.list, last = L[L.length - 1], t = Math.max(this.when(d.seen, at), last ? last.t + 1 : -Infinity);
    const s = { t, x: d.x, z: d.z, yaw: d.yaw, go: d.act === 'walk' || d.act === 'run', jump: false, hop: last ? last.hop : 0 };
    if (last) {
      const far = Math.hypot(s.x - last.x, s.z - last.z);
      if (far > JUMP || (far > 1.5 && this.clear && !this.clear(last.x, last.z, s.x, s.z))) { s.jump = true; s.hop++; }
      // he stood until a moment ago (nothing is sent while nobody moves): the walk begins now, not when the last state was sent
      else if (!last.go && t - last.t > START * 1.25) L.push({ ...last, t: t - START, jump: false });
    }
    L.push(s); if (L.length > KEEP) L.splice(0, L.length - KEEP);
  }

  at(now, out = {}) {
    const L = this.list, T = now - LAG; while (L.length > 2 && L[1].t <= T) L.shift();
    const a = L[0], b = L[1]; let p = a, v = 0; out.vx = out.vz = 0;
    if (!a) return null;
    if (b && T >= b.t) {
      p = b; out.x = b.x; out.z = b.z; out.yaw = b.yaw; const span = b.t - a.t;
      if (b.go && !b.jump && span < 700) {
        const dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz), w = Math.min(FASTEST, d / span * 1000), u = Math.min(T - b.t, AHEAD), s = w * (u - u * u / (2 * AHEAD)) / 1000;
        if (d > 1e-4) { out.x += dx / d * s; out.z += dz / d * s; v = w * (1 - u / AHEAD); out.vx = dx / d * v; out.vz = dz / d * v; }
      }
    } else if (b && !b.jump && T > a.t) {
      const span = b.t - a.t, k = (T - a.t) / span; out.x = a.x + (b.x - a.x) * k; out.z = a.z + (b.z - a.z) * k; out.yaw = wrap(a.yaw + wrap(b.yaw - a.yaw) * k);
      out.vx = (b.x - a.x) / span * 1000; out.vz = (b.z - a.z) / span * 1000; v = Math.min(FASTEST, Math.hypot(out.vx, out.vz));
    } else { out.x = a.x; out.z = a.z; out.yaw = a.yaw; }          // the only state so far, or the moment before a jump
    out.v = v; out.hop = p.hop; return out;
  }
}

export function follow(o, P, dt) {
  const dx = P.x - o.x, dz = P.z - o.z, d = Math.hypot(dx, dz); if (d < 1e-5) return 0;
  // The body went a little too far on its own (AHEAD). If he is still walking he comes along in a moment: wait for him. If he has stopped, a hand's breadth stays as it is, and more is one slow step back.
  const past = d < 0.6 && (P.v ? dx * P.vx + dz * P.vz : dx * o.ux + dz * o.uz) < 0; if (past && (P.v || d < SPARE)) return 0;
  const k = Math.min(1, (past ? 0.6 : Math.max(3.2, P.v + 2.4)) * dt / d); o.x += dx * k; o.z += dz * k; if (!past) { o.ux = dx / d; o.uz = dz / d; } return d * k;
}
