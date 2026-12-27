// Ambient people: staff standing at their posts, seated passengers, a family at the board, walkers on paths.
// Built from a scene's `npcSpots`; drawn with js/gfx/people.js (one skinned mesh per person).
import { rng } from '../core/util.js';

const UNIFORM = { agent: 'airline', officer: 'police', security: 'security', barista: 'barista', crew: 'crew' };
const STAND = { agent: 'idle', officer: 'idle', security: 'idle', barista: 'idle', family: 'look_up', seated: 'sit', passenger: 'idle', queue: 'queue', talk: 'talk' };

export class NpcCrowd {
  /** people: the people.js module; spots: scene.npcSpots; max: cap on the number of people. */
  constructor(people, parent, spots, { max = 30, seed = 7 } = {}) {
    this.people = people; this.parent = parent; this.list = [];
    const r = rng(seed);
    // staff first, then walkers, then the rest: the cap never removes the agent behind a counter
    // a scene may rank its own spots (prio 0 = staff at their posts, 1 = the first view, 2 = walkers, 3 = the rest)
    const rank = s => s.prio ?? (UNIFORM[s.role] ? 0 : s.role === 'family' ? 1 : s.path ? 2 : 3);
    const order = spots.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).slice(0, max);
    for (const { s } of order) {
      let look = people.randomLook(r);
      const uni = UNIFORM[s.role]; if (uni) { look.uniform = uni; look.age = 'adult'; }
      if (s.data?.age) look.age = s.data.age;
      if (s.data?.look) look = Object.assign(look, s.data.look);
      let p; try { p = people.makePerson(look); } catch (e) { console.warn('npc', e); continue; }
      const n = { p, s, x: s.x, z: s.z, rot: s.rot || 0, seg: 0, dir: 1, speed: 0, wait: 0, phase: r() * 10 };
      p.obj.position.set(s.x, s.y || 0, s.z); p.obj.rotation.y = n.rot;
      if (s.path && s.path.length > 1) {
        n.path = s.path; n.loop = Math.hypot(s.path[0][0] - s.path[s.path.length - 1][0], s.path[0][1] - s.path[s.path.length - 1][1]) < 1;
        n.speed = 1.15 + r() * 0.45; n.suit = !!(s.data?.suitcase ?? r() < 0.55);
        if (n.suit) p.setProp?.('suitcase', true);
        n.anim = n.suit ? 'carry' : 'walk'; p.setAnim(n.anim);
        n.x = s.path[0][0]; n.z = s.path[0][1];
        // start somewhere along the path so walkers are spread out, unless the scene pins the start
        if (!s.data?.fromStart) { n.seg = Math.floor(r() * (s.path.length - 1)); n.x = s.path[n.seg][0]; n.z = s.path[n.seg][1]; }
      } else {
        const a = s.anim && s.anim !== 'walk' ? s.anim : (STAND[s.role] || 'idle');
        n.anim = a; p.setAnim(a);
        if (s.data?.suitcase) p.setProp?.('suitcase', true);
        if (s.data?.backpack) p.setProp?.('backpack', true);
      }
      p.update(n.phase, 0); // desynchronise idle cycles
      parent.add(p.obj); this.list.push(n);
    }
  }
  update(dt, playerPos) {
    const px = playerPos.x, pz = playerPos.z;
    for (const n of this.list) {
      const o = n.p.obj; let sp = 0;
      if (n.path) {
        const dPl = Math.hypot(n.x - px, n.z - pz);
        if (n.wait > 0) { n.wait -= dt; }
        else {
          const next = n.path[n.seg + n.dir] || n.path[n.seg];
          let dx = next[0] - n.x, dz = next[1] - n.z; const d = Math.hypot(dx, dz);
          // do not walk through the player: stop when they stand in the way
          const ahead = dPl < 1.1 && ((px - n.x) * dx + (pz - n.z) * dz) > 0;
          if (ahead) { n.wait = 0.4; }
          else if (d < 0.12) {
            n.seg += n.dir;
            if (n.seg + n.dir >= n.path.length || n.seg + n.dir < 0) {
              if (n.loop) n.seg = 0; else { n.dir = -n.dir; n.wait = 1.5 + (n.phase % 3); }
            }
          } else {
            sp = n.speed; const st = Math.min(d, sp * dt); n.x += dx / d * st; n.z += dz / d * st;
            const want = Math.atan2(dx, dz); let da = want - n.rot; da = Math.atan2(Math.sin(da), Math.cos(da));
            n.rot += da * Math.min(1, dt * 6);
          }
        }
        const a = sp > 0 ? (n.suit ? 'carry' : 'walk') : 'idle';
        if (a !== n.anim) { n.anim = a; n.p.setAnim(a); }
        o.position.x = n.x; o.position.z = n.z; o.rotation.y = n.rot;
      }
      const d2 = (o.position.x - px) ** 2 + (o.position.z - pz) ** 2;
      o.visible = d2 < 85 * 85;
      // far people animate at a lower rate
      if (d2 < 30 * 30) n.p.update(dt, sp);
      else if (o.visible) { n.acc = (n.acc || 0) + dt; if (n.acc > 0.1) { n.p.update(n.acc, sp); n.acc = 0; } }
    }
  }
  dispose() { for (const n of this.list) { this.parent.remove(n.p.obj); n.p.dispose?.(); } this.list.length = 0; }
}
