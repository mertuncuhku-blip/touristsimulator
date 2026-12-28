// İnsan klipleri: cinsiyet başına tek kitaplık (assets/models/people/anim_m, anim_f; tools/assets/people/rb_anims.py).
// Her klip vücut bölgelerine ayrılır (alt gövde, gövde, baş, kollar, parmaklar): böylece yürürken telefonla konuşmak gibi
// üst üste binen hareketler bölge bölge harmanlanır. Bölge klipleri asıl izleri paylaşır, bellek iki katına çıkmaz.
import * as THREE from '../../three.js';
import { loadModel, retain, release } from '../assets.js';

const LIB = { m: 'people/anim_m', f: 'people/anim_f' };
export const PARTS = ['lower', 'torso', 'head', 'armL', 'armR', 'handL', 'handR'];
/** Uzak modelde parmak kemikleri deride yoktur: o izler hiç hesaplanmaz. */
export const FAR_PARTS = ['lower', 'torso', 'head', 'armL', 'armR'];

/** three.js'in düzelttiği düğüm adı ("Bip01 L Thigh" -> "Bip01_L_Thigh"). */
export const boneKey = n => THREE.PropertyBinding.sanitizeNodeName(n);

export function partOf(bone) {
  if (/^Bip01(?:_(?:Pelvis|Spine|[LR]_(?:Thigh|Calf|Foot|Toe0)))?$/.test(bone)) return 'lower';
  if (/^Bip01_(?:Spine[12]|Neck)$/.test(bone)) return 'torso';        // köprücük kemikleri boyna bağlıdır: kollar gövdeyle tutarlı kalsın
  if (bone === 'Bip01_Head') return 'head';
  let m = /^Bip01_([LR])_(?:Clavicle|UpperArm|Forearm|Hand)$/.exec(bone); if (m) return 'arm' + m[1];
  m = /^Bip01_([LR])_Finger/.exec(bone); if (m) return 'hand' + m[1];
  return bone === 'motion' ? 'motion' : 'face';
}

class ClipLib {
  constructor(tpl, sex) {
    this.sex = sex; this.name = tpl.name; this.tpl = tpl;
    const a = tpl.scene.userData.anim || {};
    this.meta = a.clips || {}; this.blink = a.blink || null;
    this.cache = new Map();
  }
  has(name) { return this.tpl.clips.has(name); }
  names() { return [...this.tpl.clips.keys()]; }
  /** { name, meta, dur, parts: { lower: AnimationClip, ... }, motion: { pos, rot } | null } ya da null */
  get(name) {
    let c = this.cache.get(name); if (c !== undefined) return c;
    const clip = this.tpl.clips.get(name);
    if (!clip) { this.cache.set(name, null); return null; }
    const by = {};
    for (const t of clip.tracks) { const dot = t.name.lastIndexOf('.'), p = partOf(t.name.slice(0, dot)); (by[p] = by[p] || []).push(t); }
    const parts = {};
    for (const p in by) if (p !== 'motion') parts[p] = new THREE.AnimationClip(name + ':' + p, clip.duration, by[p]);
    let motion = null;
    if (by.motion) {
      const f = k => by.motion.find(t => t.name.endsWith(k))?.createInterpolant() || null;
      motion = { pos: f('.position'), rot: f('.quaternion') };
    }
    c = { name, dur: clip.duration, meta: this.meta[name] || { kind: 'loop' }, parts, motion };
    this.cache.set(name, c); return c;
  }
}

const libs = new Map();
/** Kitaplığı yükler (paylaşılır). Her insan bir başvuru tutar; dropClips ile bırakır. */
export async function useClips(sex) {
  const s = sex === 'f' ? 'f' : 'm', tpl = await loadModel(LIB[s]);
  let l = libs.get(s); if (!l || l.tpl !== tpl) { l = new ClipLib(tpl, s); libs.set(s, l); }
  retain(LIB[s]);
  return l;
}
export function dropClips(lib) { if (lib) { release(lib.name); } }
