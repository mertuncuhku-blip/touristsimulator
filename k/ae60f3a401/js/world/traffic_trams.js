// Trams and cars. The trams of js/world/city_life.js run along the tracks at their own pace; by themselves they brake for the player and for each other only.
// This module tells the drivers of the cars where the trams are, and makes a tram brake for a car on its track (through the speed and the stop time that
// city_life.js keeps in life.trams).
//
//   makeTrams(life, net) -> null | T    T.read(): once a frame, before the cars are moved      T.hold(sim, dt): afterwards
//   T: { n boxes: x, z (middle), hx, hz (direction), hl (half length); m trams: ax, az (the head), dx, dz (where it goes), v, wt (seconds it still stands at its
//        stop), jam (seconds it has been held up by a car) }
import { boxesMeet } from './traffic_net.js';

const HALF = 1.25, BRAKE = 2.6;              // half a tram's width; how hard it brakes, m/s2

export function makeTrams(life, net) {
  const list = life && life.trams && life.trams.length ? life.trams : null, K = net.tracks; if (!list || !K) return null;
  const m = list.length, F = n => new Float32Array(n), T = { n: m * 3, x: F(m * 3), z: F(m * 3), hx: F(m * 3), hz: F(m * 3), hl: F(m * 3), m, ax: F(m), az: F(m), dx: F(m), dz: F(m), v: F(m), wt: F(m), jam: F(m), read, hold };
  const open = new Int32Array(48), way = F(48), best = { j: -1, d: 1e9, x: 0, z: 0, dx: 0, dz: 0 };
  const look = j => { const ex = K.X[j] - best.x, ez = K.Z[j] - best.z, d = ex * ex + ez * ez; if (d < best.d && K.TX[j] * best.dx + K.TZ[j] * best.dz > 0.5) { best.d = d; best.j = j; } };

  function read() {
    for (let k = 0; k < m; k++) {
      const tr = list[k];
      for (let q = 0; q < 3; q++) { const b = tr.boxes[q], j = k * 3 + q; if (!b) { T.x[j] = 1e9; continue; } const l = Math.sqrt(b[2] * b[2] + b[3] * b[3]) || 1; T.x[j] = b[0]; T.z[j] = b[1]; T.hx[j] = b[2] / l; T.hz[j] = b[3] / l; T.hl[j] = b[4]; }
      if (!tr.boxes[0]) { T.ax[k] = 1e9; continue; }
      const a = k * 3; T.dx[k] = T.hx[a]; T.dz[k] = T.hz[a]; T.ax[k] = T.x[a] + T.hx[a] * T.hl[a]; T.az[k] = T.z[a] + T.hz[a] * T.hl[a]; T.v[k] = tr.v || 0; T.wt[k] = T.jam[k] > 0 ? 0 : Math.max(0, tr.wait || 0);
    }
  }

  /** Cars on the track ahead of a tram: it slows down for them, and stands until they are gone. */
  function hold(sim, dt) {
    for (let t = 0; t < m; t++) {
      const hx = T.ax[t], hz = T.az[t], v = T.v[t], reach = v * v / (2 * BRAKE) + 6; let any = false;
      for (let i = 0; i < sim.CAP && !any; i++) if (sim.alive[i]) { const ex = sim.px[i] - hx, ez = sim.pz[i] - hz, r = reach + 8; any = ex * ex + ez * ez < r * r; }
      let gap = 1e9, vc = 0;
      if (any) {
        best.j = -1; best.d = 9; best.x = hx; best.z = hz; best.dx = T.dx[t]; best.dz = T.dz[t]; K.near(hx, hz, look);
        if (best.j >= 0) {
          let n = 1; open[0] = best.j; way[0] = (K.X[best.j] - hx) * T.dx[t] + (K.Z[best.j] - hz) * T.dz[t];
          for (let h = 0; h < n; h++) {
            const j = open[h], d = way[h], x = K.X[j], z = K.Z[j], tx = K.TX[j], tz = K.TZ[j];
            for (let i = 0; i < sim.CAP; i++) {
              if (!sim.alive[i]) continue; const ex = sim.px[i] - x, ez = sim.pz[i] - z; if (ex * ex + ez * ez > 64) continue;
              if (d < gap && d > 0.4 && boxesMeet(x, z, tx, tz, 1, HALF, sim.px[i], sim.pz[i], sim.gx[i], sim.gz[i], sim.len[i] / 2, sim.wid[i] / 2)) { gap = d; vc = Math.max(0, sim.v[i] * (sim.gx[i] * tx + sim.gz[i] * tz)); }
            }
            const nx = K.next[j]; for (let q = 0; q < nx.length && n < 48; q++) { const e = d + 2; if (e < reach + 1) { open[n] = nx[q]; way[n++] = e; } }
          }
        }
      }
      const tr = list[t];
      if (gap < 1e9) {
        const top = Math.sqrt(2 * BRAKE * Math.max(0, gap - 2.6) + vc * vc); if (tr.v > top) tr.v = Math.max(top, tr.v - 5 * dt, 0);
        if (top < 0.4) { tr.wait = Math.max(tr.wait, 0.2); T.jam[t] += dt; } else T.jam[t] = Math.max(0, T.jam[t] - dt);
      } else T.jam[t] = 0;
    }
  }
  return T;
}
