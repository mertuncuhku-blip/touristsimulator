// İskelet ve ayrıntı düzeyleri: yakın model ile uzak ikiz tek kemik ağacını paylaşır (aynı bağlama duruşu), yalnızca biri çizilir.
// Uzak ikiz önce iner (küçük dosya); yakın model kamera yaklaşınca istenir.
import * as THREE from '../../three.js';
import { loadModel, spawn, despawn, release, getQuality } from '../assets.js';
import { tuneMaterials, dress, undress } from './skin.js';

export class Rig {
  constructor(name, look = null) {
    this.name = name; this.look = look;          // look: başka renk giysi { top, bottom }
    this.root = new THREE.Group(); this.root.name = 'rig:' + name;
    this.bones = new Map();           // düzeltilmiş ad -> kemik
    this.list = [];                   // matrisi elle güncellenecek kemikler (üstten alta)
    this.levels = { near: null, far: null };     // { meshes, skeletons, clone, info }
    this.pending = {};                // düzey -> Promise
    this.info = null; this.shown = null; this.dead = false;
    this.bind = new Map();            // ad -> bağlama duruşundaki model uzayı dönüşü (dördey)
    this.shadows = true;
  }
  /** Düzeyi indirir ve kemik ağacına bağlar. */
  load(level) {
    if (this.levels[level]) return Promise.resolve(this.levels[level]);
    if (this.pending[level]) return this.pending[level];
    const file = level === 'far' ? this.name + '.lo' : this.name;
    const p = loadModel(file).then(tpl => {
      if (this.dead) { release(file); return null; }
      const l = this._attach(level, tpl); this.pending[level] = null; return l;
    });
    p.catch(() => { this.pending[level] = null; });
    this.pending[level] = p; return p;
  }
  _attach(level, tpl) {
    tuneMaterials(tpl, level);
    const c = spawn(tpl, { shadows: false }), info = tpl.scene.userData.human || {};
    c.updateMatrixWorld(true);
    const meshes = []; c.traverse(o => { if (o.isSkinnedMesh) { meshes.push(o); if (this.look) o.material = dress(o.material, info.cloth, this.look); } });
    if (!this.bones.size) {           // ilk gelen dosyanın düğüm ağacı iskelet olur
      this.root.add(c); this.tree = c;
      c.traverse(o => { if (/^Bip01/.test(o.name) && !o.isMesh) { this.bones.set(o.name, o); this.list.push(o); } });
      const q = new THREE.Quaternion(), base = c.getWorldQuaternion(new THREE.Quaternion()).invert();
      for (const b of this.list) { this.bind.set(b.name, b.getWorldQuaternion(q).clone().premultiply(base)); b.matrixAutoUpdate = false; b.updateMatrix(); }
      this.rest = new Map(this.list.map(b => [b.name, { p: b.position.clone(), q: b.quaternion.clone() }]));
    }
    this.info = { ...this.info, ...info, height: (level === 'near' || !this.info?.height) ? info.height : this.info.height };
    // aynı deriyi paylaşan parçalar tek iskeleti paylaşsın: kemik matrisleri karede bir kez hesaplanır
    const by = new Map(), skeletons = [];
    for (const m of meshes) {
      const inv = m.skeleton.boneInverses, src = m.skeleton;
      let sk = by.get(inv);
      if (!sk) { sk = new THREE.Skeleton(src.bones.map(b => this.bones.get(b.name) || b), inv); by.set(inv, sk); skeletons.push(sk); }
      src.dispose();
      m.bind(sk, m.bindMatrix); m.frustumCulled = true;
      m.visible = false;
      if (c !== this.tree) { m.updateMatrix(); this.root.add(m); }
    }
    const l = this.levels[level] = { meshes, skeletons, clone: c, file: tpl.name, tris: tpl.info.tris, morph: meshes.find(m => m.morphTargetDictionary) || null };
    l.morphs = meshes.filter(m => m.morphTargetDictionary);
    if (this.shown) this.show(this.shown); 
    return l;
  }
  has(level) { return !!this.levels[level]; }
  /** Yalnızca istenen düzeyi görünür yapar; o düzey inmemişse eldekini gösterir. null: hiçbiri. */
  show(level) {
    this.shown = level;
    const use = level && (this.levels[level] ? level : this.levels.near ? 'near' : this.levels.far ? 'far' : null);
    for (const k in this.levels) {
      const l = this.levels[k]; if (!l) continue;
      const on = k === use;
      for (const m of l.meshes) { m.visible = on && !m.userData.off; m.castShadow = on && this.shadows && (k === 'near' ? !m.userData.noShadow : true); m.receiveShadow = true; }
    }
    this.used = use; return use;
  }
  setShadows(on) { if (this.shadows !== on) { this.shadows = on; if (this.shown) this.show(this.shown); } }
  bone(name) { return this.bones.get(name) || null; }
  drop(level) {            // bellek için: uzaklaşan insanın yakın modeli bırakılır (iskelet ağacı ondan geliyorsa durur)
    const l = this.levels[level]; if (!l || l.clone === this.tree) return false;
    for (const m of l.meshes) { m.parent?.remove(m); undress(m.material); }
    for (const s of l.skeletons) s.dispose();
    this.levels[level] = null; despawn(l.clone);
    if (this.shown) this.show(this.shown);
    return true;
  }
  dispose() {
    if (this.dead) return; this.dead = true;
    for (const k in this.levels) {
      const l = this.levels[k]; if (!l) continue;
      for (const m of l.meshes) { undress(m.material); if (l.clone !== this.tree) m.parent?.remove(m); }
      for (const s of l.skeletons) s.dispose();
      despawn(l.clone); this.levels[k] = null;
    }
    this.root.parent?.remove(this.root); this.bones.clear(); this.list.length = 0;
  }
}
export const lowQuality = () => getQuality() === 'low';
