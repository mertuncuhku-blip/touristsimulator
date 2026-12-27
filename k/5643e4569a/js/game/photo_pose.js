// The player's own hand raises the phone when the camera opens and lowers it when it closes (E.hooks.photoPose, called by js/ui/photo.js).
//
// Only the gesture is shown. The viewfinder IS the phone, so while it is open neither hand nor phone stands in front of the lens, and they are in no
// picture: E.hooks.photoPose(true, true) ends the gesture at once (the shutter does this). Nothing waits for it: where the player's body is not
// loaded yet, or no human models are in use (the other cities, 'low' on the street), the camera opens as before.
import * as THREE from '../three.js';
import { E } from './engine.js';
import { G } from './state.js';
import { createHuman, humanStats } from '../gfx/human/index.js';
import { loadProp, dropProp } from '../gfx/human/props.js';

const UP = 0.46, DOWN = 0.40;                    // seconds
// the way of the phone in the camera's own space (x right, y up, z towards the player) and how far its top leans away
const LOW = { x: 0.13, y: -0.46, z: -0.30, tilt: -1.15, turn: -0.35 }, EYE = { x: 0.012, y: -0.018, z: -0.275, tilt: 0, turn: 0 }, IN = 0.115;
let me = null, loading = false;                  // me: { h, own, phone, node, world, shot }
let run = null, up = false;                      // run: { t, sec, dir }
const V = new THREE.Vector3(), P = new THREE.Vector3(), Q = new THREE.Quaternion(), R = new THREE.Euler(0, 0, 0, 'YXZ'), smooth = k => k * k * (3 - 2 * k), lerp = (a, b, k) => a + (b - a) * k;

let cafe = null;
/** The café has a body of its own: use that one, never two. */
const cafeBody = () => { const s = cafe?.session?.(); return s?.body && !s.dead ? s : null; };
const inCafe = () => E.world?.id === 'cafe_px';
/** Both hands are taken (the tray) or a cup is at the mouth: the gesture is left out. */
const handsFull = () => { const s = cafeBody(); return !!s && (!s.showBody || s.busy || s.hands?.on.right || s.hands?.on.left); };

async function ensure() {
  if (me?.world === E.world || loading || !E.world) return;
  if (me) drop();
  if (!inCafe() && (E.quality === 'low' || !humanStats().humans)) return;
  loading = true; const w = E.world, own = !inCafe(); let h = null, phone = null;
  try {
    if (!own) cafe = cafe || await import('../flows/cafe_px.js');
    phone = await loadProp('phone');
    if (own) {
      const female = !!E.people?.PLAYER_LOOKS?.[G.s.body || 0]?.look?.female; h = createHuman(female ? 'oyuncu_k' : 'oyuncu', { firstPerson: true, fidget: false, shadows: false });
      await h.ready; h.opts.manualVisible = true; h.obj.visible = false;
    }
    if (E.world !== w) throw null;
    phone.traverse(o => { if (o.isMesh) o.castShadow = false; });
    const node = new THREE.Group(); node.name = 'telefon-elde'; node.visible = false; node.add(phone); w.group.add(node); if (h) w.group.add(h.obj);
    me = { h, own, phone, node, world: w, shot: null };
  } catch (e) { h?.dispose(); dropProp(phone); if (e) console.warn('photo pose: no phone in the hand', e); }
  loading = false;
}
function drop() {
  const m = me; me = null; run = null; if (!m) return;
  m.h?.dispose(); dropProp(m.phone); m.node.removeFromParent(); m.shot?.rt.dispose(); m.shot?.mesh.material.dispose(); m.shot?.mesh.geometry.dispose();
}

/** What the lens sees, once, on the phone's screen (a small picture; without shadows drawn anew). */
function screenShot() {
  if (!me.shot) {
    const rt = new THREE.WebGLRenderTarget(216, 456, { type: THREE.HalfFloatType, samples: 0 }), glass = me.phone.getObjectByName('ekran'); if (!glass) { rt.dispose(); return; }
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(0.0668, 0.1405).translate(0, 0, 0.0041), new THREE.MeshBasicMaterial({ map: rt.texture })); mesh.name = 'ekran-canlı'; me.phone.add(mesh); me.shot = { rt, mesh };
  }
  const r = E.renderer, cam = new THREE.PerspectiveCamera(58, 216 / 456, E.camera.near, E.camera.far), auto = r.shadowMap.autoUpdate, mark = E.marker, seen = mark?.visible;
  cam.position.copy(E.camera.position); cam.quaternion.copy(E.camera.quaternion); cam.updateMatrixWorld();
  try { r.shadowMap.autoUpdate = false; if (mark) mark.visible = false; r.setRenderTarget(me.shot.rt); r.render(E.scene, cam); } finally { r.setRenderTarget(null); r.shadowMap.autoUpdate = auto; if (mark) mark.visible = seen; }
}

function show(on) {
  me.node.visible = on; if (me.own) me.h.obj.visible = on;
  if (me.own) me.h.grab('right', on ? me.node : null, on ? 'phone' : null, { time: 0.01 });
  else { const s = cafeBody(); if (on) s?.hands.take('right', me.node, 'phone', { time: 0.2 }); else s?.hands.drop('right', 0.25); }
}
/** k 0: beside the hip, 0.8: before the eyes, 1: so near that the screen is the view. */
function put(k) {
  const a = smooth(Math.min(1, k / 0.8)), b = smooth(Math.max(0, (k - 0.8) / 0.2)), c = E.camera;
  P.set(lerp(LOW.x, EYE.x, a), lerp(LOW.y, EYE.y, a), lerp(lerp(LOW.z, EYE.z, a), -IN, b)); if (b > 0) { P.x *= 1 - b; P.y *= 1 - b; }
  R.set(lerp(LOW.tilt, EYE.tilt, a), lerp(LOW.turn, EYE.turn, a), 0); Q.setFromEuler(R);
  me.node.position.copy(P.applyQuaternion(c.quaternion).add(c.position)); me.node.quaternion.copy(c.quaternion).multiply(Q); me.node.updateMatrixWorld(true);
}
/** The body under the eye: the body moves to the camera, not the camera to the body. */
function follow(dt) {
  if (!me.own) return; const h = me.h, o = h.obj, p = E.player, yaw = p.yaw, c = E.camera.position; o.rotation.y = yaw;
  if (!me.set) { o.position.set(c.x, c.y - 1.62, c.z); me.set = true; } h.update(dt, E.camera); h.eyeWorld(V);
  o.position.x += c.x - Math.sin(yaw) * 0.02 - V.x; o.position.z += c.z - Math.cos(yaw) * 0.02 - V.z; o.position.y += c.y - V.y; o.updateMatrixWorld(true);
}
function step(dt) {
  if (me && me.world !== E.world) drop(); if (!run || !me) return;
  run.t += Math.min(dt, 0.05); const k = Math.min(1, run.t / run.sec); if (E.player.seat && me.own) { end(); return; }
  put(run.dir > 0 ? k : 1 - k); follow(dt); if (k >= 1) end();
}
const veil = on => document.querySelector('#hud .cam')?.classList.toggle('pk-rise', on);
function end() { run = null; if (me?.node.visible) show(false); veil(false); }

/** on: the camera opens (true) or closes (false). now: no gesture, or end the one that is running. */
function pose(on, now) {
  if (now) { end(); up = on; return; }
  if (on === up && run) return; up = on;
  if (!me || me.world !== E.world) { ensure(); return; }
  if (E.player.seat && me.own || handsFull() || !me.own && !cafeBody()) { end(); return; }
  if (on) screenShot();
  run = { t: 0, sec: on ? UP : DOWN, dir: on ? 1 : -1 }; me.set = false; if (!me.node.visible) show(true); put(on ? 0 : 1); follow(0.001); if (on) veil(true);
}
/** Call once, after initPhoto(): the gesture runs right before a frame is drawn, when the engine and the viewfinder have placed the camera. */
export function initPhotoPose() {
  const f0 = E.hooks.frame; E.hooks.frame = dt => { f0?.(dt); step(dt); };
  E.hooks.photoPose = (on, now = false) => { try { pose(on, now); } catch (e) { console.warn('photo pose', e); run = null; if (me) { me.node.visible = false; if (me.own) me.h.obj.visible = false; } veil(false); } };
}
/** For the tests. */
export const poseState = () => ({ loaded: !!me, own: !!me?.own, running: !!run, visible: !!me?.node.visible, body: !!me?.h?.obj.visible });
