// Model yükleyici: assets/models/ altındaki modeller (gerçek ölçü, metre; +Z'ye bakar; orijin zeminde).
// Şablonlar önbellekte durur ve sahneye hiç eklenmez; sahneye giren her şey spawn() ile üretilen kopyadır.
// Sözleşme: docs/briefs/34-paris-ornek-bolge.md ("Shared contracts"), ayrıntı: docs/briefs/35-varlik-hatti.md
//
//   const tpl = await loadModel('food/croissant');         // { scene, clips: Map<ad, AnimationClip>, url, name, skinned, info }
//   const obj = spawn(tpl, { shadows: true });             // şablondan: hemen Object3D
//   const obj = await spawn('food/croissant');             // addan: Promise<Object3D>
//   despawn(obj);                                          // sahneden çıkarır, kopyaya özel kaynakları bırakır, release(ad) çağırır
//   const lod = withLOD([{ name: 'landmarks/arc', distance: 0 }, { name: 'landmarks/arc.lod1', distance: 180 }]);   // THREE.LOD, düzeyler gerektikçe iner
//   const lamps = spawnMany('street/sokak_lambasi', [{ x, y, z, rot }, ...], { far: 160 });   // çok kopya: InstancedMesh, uzakta hafif ikiz
//   glow(lamps, 2.2 * night);                              // ışık veren malzemeleri (userData.isik) yakar
//
// Dosya biçimleri (docs/px/DUYURU.md): yayında <ad>.gltf (tamponu içinde base64) ve yanında ayrı doku dosyaları; çalışırken <ad>.glb.
// Ad uzantısız verilir: önce .gltf, yoksa .glb denenir. assets/models/index.json varsa (tools/assets/pack_web.mjs yazar) hangi
// dosyanın bulunduğu oradan bilinir ve boşa istek atılmaz. Ayrı doku dosyaları adreslerine göre modeller arasında paylaşılır
// (aynı doku ekran kartına bir kez yüklenir).
// Kurallar: istek oyunun kendi adresinden dışarı çıkmaz; eval, worker ve wasm çözücü yoktur (Draco, meshopt, KTX2 dosyası okunmaz).
// Bulunamayan dosya adıyla birlikte hata verir; yedeğe geçmek çağıranın kararıdır.
import * as THREE from '../three.js';
import { GLTFLoader } from '../vendor/three/GLTFLoader.js';
import { clone as cloneSkinned } from '../vendor/three/SkeletonUtils.js';

const BASE = new URL('../../../../assets/models/', import.meta.url);
const MAX_PARALLEL = 3;                       // aynı anda inen ve çözülen model sayısı (telefonda bellek sıçramasın)
const QUIET = 5000, STALL = 20000, TRIES = 3;  // hiç veri gelmeyen iniş: sırasını bırakır (ms), kesilip yeniden denenir (ms); ağ hatasında deneme sayısı
const MAX_ANISO = 4;
const CUTOUT = /hair|lash|brow|beard|opacity|leaf|leaves|foliage|yaprak|sac|kirpik/i;   // saydam kesimli sayılacak malzeme adları
const LOD_NAME = /(?:^|[_.\- ])LOD(\d)$/i;    // tek dosyada ayrıntı düzeyi düğümleri: LOD0, LOD1, LOD2 (ya da ..._LOD1)

const cache = new Map();                      // ad -> { name, refs, tpl, promise, wait, fresh, drop }; son üçü: aynı anda birkaç istek (ask)
const queue = [];
let running = 0;
let forced = null;                            // setQuality ile verilen düzey; yoksa oyunun düzeyi okunur
let order = ['gltf', 'glb'];                  // dizin yokken deneme sırası; bulunan biçime göre kendiliğinden değişir (boşa istek atılmasın)
let index;                                    // sözü (Promise) saklanır: null (dizin yok) ya da Map: ad -> 'gltf' | 'glb'
const images = new Map();                     // ayrı doku dosyaları: adres -> { url, promise, source, bytes, refs }

// ---------------------------------------------------------------- adresler ve indirme
function sameOrigin(url) {
  if (/^(?:blob:|data:)/i.test(url)) return true;
  try { const o = new URL(url, location.href).origin; return o === location.origin || o === BASE.origin; } catch { return false; }
}

// Dosyayı indirir: { bytes, type }. Telefonda ağ kesilip gelebilir: bağlantı hatası, donmuş bağlantı, 429 ve 5xx yeniden denenir; 404 hemen döner
// (olmayan dosya gizlenmez). quiet: bir süre hiç veri gelmezse bir kez çağrılır.
async function download(url, quiet) {
  for (let k = 1; ; k++) {
    const stop = new AbortController(); let last = performance.now();
    const watch = setInterval(() => { const t = performance.now() - last; if (t > QUIET) quiet?.(); if (t > STALL) stop.abort(); }, 1000);
    try {
      const res = await fetch(url, { signal: stop.signal }), type = res.headers.get('content-type') || ''; last = performance.now();
      if (!res.ok) { const e = miss(url, 'HTTP ' + res.status, true); e.final = res.status !== 429 && res.status < 500; throw e; }
      if (!res.body?.getReader) return { bytes: new Uint8Array(await res.arrayBuffer()), type };
      const rd = res.body.getReader(), parts = []; let n = 0;
      for (;;) { const { done: end, value } = await rd.read(); if (end) break; last = performance.now(); parts.push(value); n += value.length; }
      if (parts.length === 1) return { bytes: parts[0], type };
      const bytes = new Uint8Array(n); n = 0; for (const v of parts) { bytes.set(v, n); n += v.length; } return { bytes, type };
    } catch (e) {
      if (e.final || k >= TRIES) throw e.url ? e : miss(url, 'indirilemedi: ' + (stop.signal.aborted ? 'bağlantı yanıt vermiyor' : e?.message || e), true);
    } finally { clearInterval(watch); }
    await new Promise(r => setTimeout(r, 500 * k * k));
  }
}

// Ayrı doku dosyaları (yayın biçimi): aynı adres bir kez indirilir, bir kez çözülür ve bütün modeller aynı THREE.Source'u kullanır;
// three aynı kaynağı ekran kartına bir kez yükler. Sayaç istekle başlar (inişin sonunda değil): yüklenmekte olan modelin dokusu,
// aynı dokuyu kullanan başka bir model bırakılınca kapanmasın.
function acquireImage(url, quiet) {
  let e = images.get(url);
  if (!e) {
    e = { url, refs: 0, source: null, bytes: 0, promise: null };
    e.promise = (async () => {
      const { bytes, type } = await (/^data:/i.test(url) ? inlineImage(url) : download(url, quiet)), blob = new Blob([bytes], { type }); e.bytes = blob.size;
      let data = null;
      if (typeof createImageBitmap === 'function') { try { data = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }); } catch { data = null; } }
      if (!data) {            // eski tarayıcı: <img> ile
        const u = URL.createObjectURL(blob), img = new Image();
        try { img.src = u; await img.decode(); data = img; } finally { URL.revokeObjectURL(u); }
      }
      e.source = new THREE.Source(data); if (e.refs <= 0) closeImage(e);      // isteyen model bu arada vazgeçti
      return e;
    })();
    e.promise.catch(() => { if (images.get(url) === e) images.delete(url); });
    images.set(url, e);
  }
  e.refs++;
  return e;
}
// Küçük dokular .gltf'in içinde durabilir (pack_web --inline: bir sayfada en çok 512 dosya olur). Burada çözülür; "data:" adresine fetch atılmaz.
function inlineImage(url) {
  const m = /^data:([^;,]*);base64,/i.exec(url.slice(0, 64)); if (!m) throw miss(url.slice(0, 40), 'içe gömülü görsel okunamadı', false);
  return { bytes: fromBase64(url.slice(m[0].length)), type: m[1] };
}
function closeImage(e) { if (images.get(e.url) === e) images.delete(e.url); try { e.source?.data?.close?.(); } catch { /* kapatılmış */ } }
function dropImages(list) { for (const e of list) if (--e.refs <= 0) closeImage(e); list.length = 0; }

// Her inişin kendi yükleyicisi vardır; istediği ayrı görseller held listesine yazılır (model bırakılınca ya da iniş yarıda kalınca düşülür).
function makeLoader(held, quiet) {
  const manager = new THREE.LoadingManager();
  // GLTF'in içinden gelen adresler (ayrı .bin ve görsel dosyaları) de aynı kurala bağlıdır: dış sunucu adresi boşa çevrilir.
  manager.setURLModifier(url => {
    if (sameOrigin(url)) return url;
    console.warn('assets: dış sunucu adresi engellendi:', url);
    return 'data:,';
  });
  const picture = {
    load(url, onLoad, onProgress, onError) {
      const real = manager.resolveURL(url);
      if (real === 'data:,') { onError?.(new Error('dış sunucu adresi: ' + url)); return; }
      const e = acquireImage(real, quiet); held.push(e);
      e.promise.then(() => {
        const t = new THREE.Texture(); t.source = e.source; t.userData.shared = real; t.needsUpdate = true;
        onLoad(t);
      }, err => onError?.(err));
    },
  };
  manager.addHandler(/^data:image\//i, picture);
  manager.addHandler(/\.(?:webp|png|jpe?g|avif)(?:[?#].*)?$/i, picture);
  return new GLTFLoader(manager);
}

/** 'low' | 'medium' | 'high' verilirse o düzey kullanılır; null verilirse oyunun düzeyi (window.__ts.E.quality) izlenir. */
export function setQuality(q) { forced = q || null; }
export function getQuality() { return forced || globalThis.__ts?.E?.quality || 'high'; }

const isUrl = n => /^(?:[a-z][a-z0-9+.-]*:|\/)/i.test(n);

function fileError(model, text, tried) {
  const e = new Error(`Model yüklenemedi: ${model} (${text})`);
  e.name = 'ModelError'; e.model = model; e.tried = tried || [];
  return e;
}
function miss(url, why, soft) { const e = new Error(`${url}: ${why}`); e.url = url; e.soft = soft; return e; }

function sniff(buf) {
  const u = new Uint8Array(buf, 0, Math.min(buf.byteLength, 16));
  if (u[0] === 0x67 && u[1] === 0x6C && u[2] === 0x54 && u[3] === 0x46) return 'glb';       // 'glTF'
  let i = 0; if (u[0] === 0xEF && u[1] === 0xBB && u[2] === 0xBF) i = 3;                    // UTF-8 imi
  while (i < u.length && (u[i] === 32 || u[i] === 9 || u[i] === 10 || u[i] === 13)) i++;
  return u[i] === 0x7B ? 'json' : null;                                                     // '{'
}

function fromBase64(text) {
  if (typeof Uint8Array.fromBase64 === 'function') return Uint8Array.fromBase64(text);
  const bin = atob(text), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

// Yayın biçimi: tamponu base64 olarak içinde taşıyan .gltf. Tampon burada çözülür ve bellekte GLB'ye çevrilir;
// böylece GLTFLoader "data:" adresine fetch atmaz (sayfanın bağlantı kuralları buna izin vermeyebilir).
function inlineBuffer(json) {
  const b = json.buffers;
  if (!b || b.length !== 1 || typeof b[0].uri !== 'string') return null;
  const m = /^data:[^;,]*;base64,/.exec(b[0].uri); if (!m) return null;
  const bin = fromBase64(b[0].uri.slice(m[0].length));
  delete b[0].uri;
  const head = new TextEncoder().encode(JSON.stringify(json));
  const jl = (head.length + 3) & ~3, bl = (bin.length + 3) & ~3;
  const out = new Uint8Array(28 + jl + bl), dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546C67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.length, true);
  dv.setUint32(12, jl, true); dv.setUint32(16, 0x4E4F534A, true); out.set(head, 20); out.fill(0x20, 20 + head.length, 20 + jl);
  dv.setUint32(20 + jl, bl, true); dv.setUint32(24 + jl, 0x004E4942, true); out.set(bin, 28 + jl);
  return out.buffer;
}

function referencedTextures(json) {
  const set = new Set();
  (function walk(o) {
    for (const k in o) { const v = o[k]; if (v && typeof v === 'object') { if (/Texture$/.test(k) && Number.isInteger(v.index)) set.add(v.index); walk(v); } }
  })(json.materials || []);
  return set;
}
function textureFile(json, i) {
  const t = json.textures?.[i] || {}, src = t.source ?? t.extensions?.EXT_texture_webp?.source ?? t.extensions?.EXT_texture_avif?.source;
  const im = json.images?.[src] || {};
  return im.uri && !/^data:/.test(im.uri) ? im.uri : (im.name || t.name || `doku ${i}`);
}

// ArrayBuffer olarak indirir ve GLTFLoader.parse ile çözer: sunucunun gönderdiği içerik türü önemsizdir.
// soft: dosya yok demektir (sıradaki aday denenir); soft olmayan hata dosyanın bozuk ya da eksik parçalı olduğunu söyler.
async function fetchAndParse(url, quiet) {
  if (!sameOrigin(url)) throw miss(url, 'başka sunucudan model yüklenmez', false);
  const { bytes: raw } = await download(url, quiet), buf = raw.byteLength === raw.buffer.byteLength ? raw.buffer : raw.slice().buffer, kind = sniff(buf);
  if (!kind) throw miss(url, 'gelen içerik glTF değil', true);                      // olmayan dosyaya sayfa döndüren sunucular
  let data = buf;
  if (kind === 'json') {
    let json;
    try { json = JSON.parse(new TextDecoder().decode(buf)); } catch (e) { throw miss(url, 'JSON okunamadı: ' + e.message, false); }
    if (!json || !json.asset) throw miss(url, 'gelen içerik glTF değil', true);
    data = inlineBuffer(json) || buf;
  }
  const dir = /^(?:blob:|data:)/i.test(url) ? '' : url.slice(0, url.lastIndexOf('/') + 1), held = [];
  try {
    const gltf = await new Promise((ok, no) => makeLoader(held, quiet).parse(data, dir, ok, e => no(miss(url, 'okunamadı: ' + (e?.message || e), false))));
    // GLTFLoader yüklenemeyen dokuyu sessizce atlar (malzeme dokusuz kalır). Burada adıyla hataya çevrilir.
    const pj = gltf.parser.json, want = [...referencedTextures(pj)];
    const got = await Promise.all(want.map(i => gltf.parser.getDependency('texture', i).then(t => t, () => null)));
    const lost = want.filter((_, k) => !got[k]).map(i => textureFile(pj, i));
    if (lost.length) throw miss(url, 'doku yüklenemedi: ' + [...new Set(lost)].join(', '), false);
    return { gltf, bytes: buf.byteLength, held };
  } catch (e) { dropImages(held); throw e; }
}

// Dizin: assets/models/index.json ({ "v": 1, "models": { "food/croissant": "gltf", "food/croissant.lo": "gltf", ... } }).
// Varsa, orada geçen modelin tam dosyası istenir; dizin yoksa ya da model orada geçmiyorsa sırayla denenir.
// Aynı anda istenen modellerin hepsi tek okumayı bekler: beklemeyen istek dizini "yok" sanıp boşuna 404 alırdı.
function readIndex() {
  return index ??= (async () => {
    try {
      const j = JSON.parse(new TextDecoder().decode((await download(new URL('index.json', BASE).href)).bytes)), map = new Map();
      for (const k in j.models || {}) { const x = String(j.models[k]).toLowerCase(); if (x === 'gltf' || x === 'glb') map.set(k, x); }
      return map;
    } catch { return null; }
  })();
}

async function candidates(name) {
  if (isUrl(name)) return [{ url: new URL(name, location.href).href, lo: false, probe: false }];
  const m = /^(.*?)(?:\.(glb|gltf))?$/i.exec(name), stem = m[1], fixed = m[2]?.toLowerCase();
  const idx = await readIndex(), list = [];
  if (!fixed && /\.lo$/i.test(stem) && idx && !idx.has(stem) && idx.has(stem.slice(0, -3))) return list;      // dizin asıl modeli tanıyor, ikizini tanımıyor: ikizi yoktur
  const add = (s, lo) => {
    const known = !fixed && idx?.get(s);
    for (const x of fixed ? [fixed] : known ? [known] : order) list.push({ url: new URL(`${s}.${x}`, BASE).href, lo, ext: x, probe: !fixed && !known });
  };
  // Hafif ikiz: dizin asıl modeli tanıyorsa ikizin olup olmadığı da dizinden bilinir.
  if (getQuality() === 'low' && !/\.lo$/i.test(stem) && (!idx || !idx.has(stem) || idx.has(stem + '.lo'))) add(stem + '.lo', true);
  add(stem, false);
  return list;
}

/** Modeli kurmadan yalnız tarayıcının deposuna indirir (yayın biçiminde yanındaki doku dosyalarıyla): oraya varınca beklenmesin diye. Dosya yoksa sessizce false. */
export async function fetchAhead(name) {
  const [c] = await candidates(name); if (!c || c.probe) return false;
  const get = u => fetch(u, { priority: 'low' }).then(r => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status)))), buf = await get(c.url); if (c.ext !== 'gltf') return true;
  for (const i of JSON.parse(new TextDecoder().decode(buf)).images || []) if (i.uri && !i.uri.startsWith('data:')) await get(new URL(i.uri, c.url));
  return true;
}

function slot() { if (running < MAX_PARALLEL) { running++; return Promise.resolve(); } return new Promise(r => queue.push(r)); }
function done() { const next = queue.shift(); if (next) next(); else running--; }

// ---------------------------------------------------------------- ölçüm
function hasSkin(root) { let s = false; root.traverse(o => { if (o.isSkinnedMesh) s = true; }); return s; }

function texturesOf(mat) {
  const out = [];
  for (const k in mat) { const v = mat[k]; if (v && v.isTexture) out.push([k, v]); }
  return out;
}
function imageSize(tex) { const i = tex.image; return i && i.width ? [i.width, i.height] : [0, 0]; }

/**
 * Bir nesnenin sayıları. detail verilirse malzeme adları, doku listesi ve sınır kutusu da döner (model görüntüleyici için).
 * draws: ana geçişteki çizim çağrısı (gölge geçişi ayrıdır); saydam ve çift yüzlü malzeme iki kez çizilir.
 */
export function measure(root, detail = false) {
  let tris = 0, verts = 0, meshes = 0, draws = 0, geoBytes = 0, skins = 0, bones = 0;
  const mats = new Set(), sources = new Map(), geos = new Set(), skeletons = new Set();
  root.traverse(o => {
    if (o.isSkinnedMesh) { skins++; if (o.skeleton && !skeletons.has(o.skeleton)) { skeletons.add(o.skeleton); bones += o.skeleton.bones.length; } }
    if (!(o.isMesh || o.isLine || o.isPoints)) return;
    const g = o.geometry; if (!g || !g.attributes.position) return;
    meshes++;
    if (o.isMesh) tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
    if (!geos.has(g)) {
      geos.add(g); verts += g.attributes.position.count;
      for (const k in g.attributes) geoBytes += g.attributes[k].array?.byteLength || 0;
      if (g.index) geoBytes += g.index.array.byteLength;
    }
    const list = Array.isArray(o.material) ? o.material : [o.material];
    draws += Array.isArray(o.material) ? Math.max(1, g.groups.length) : 1;
    for (const m of list) {
      if (!m) continue;
      if (m.transparent && m.side === THREE.DoubleSide && !m.forceSinglePass) draws++;
      if (mats.has(m)) continue; mats.add(m);
      for (const [slot, t] of texturesOf(m)) {
        const key = t.source?.uuid || t.uuid, [w, h] = imageSize(t);
        if (!sources.has(key)) sources.set(key, { slots: [slot], w, h, name: t.name || '', mip: t.generateMipmaps !== false, src: t.source });
        else if (!sources.get(key).slots.includes(slot)) sources.get(key).slots.push(slot);
      }
    }
  });
  let texBytes = 0, maxTex = 0;
  for (const s of sources.values()) { texBytes += s.w * s.h * 4 * (s.mip ? 4 / 3 : 1); maxTex = Math.max(maxTex, s.w, s.h); }
  const out = { tris: Math.round(tris), verts, meshes, draws, materials: mats.size, textures: sources.size, texBytes: Math.round(texBytes), geoBytes, maxTex, skins, bones };
  out.texSources = [...sources.values()].map(s => [s.src, s.mip ? 4 / 3 : 1]);      // stats() paylaşılan dokuyu bir kez ve o anki ölçüsüyle saysın
  if (detail) {
    const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3());
    out.box = { min: box.min.toArray(), max: box.max.toArray(), size: size.toArray() };
    out.materialList = [...mats].map(m => ({ name: m.name || '(adsız)', type: m.type, side: m.side === THREE.DoubleSide ? 'çift' : 'tek', transparent: !!m.transparent, alphaTest: m.alphaTest || 0 }));
    out.textureList = [...sources.values()].map(s => ({ slots: s.slots, w: s.w, h: s.h, name: s.name }));
  }
  return out;
}

// ---------------------------------------------------------------- yükleme
function lodNodes(root) {
  const found = [];
  (function walk(o) {
    const m = LOD_NAME.exec(o.name || '');
    if (m && o !== root) { found.push({ o, i: +m[1] }); return; }      // bir düzeyin içine inilmez
    for (const c of o.children) walk(c);
  })(root);
  if (found.length < 2) return [];
  const parent = found[0].o.parent;
  if (found.some(f => f.o.parent !== parent)) { console.warn('assets: LOD düğümleri kardeş değil, yok sayıldı'); return []; }
  return found.sort((a, b) => a.i - b.i);
}

function makeTemplate(name, c, gltf, bytes, held) {
  const scene = gltf.scene || gltf.scenes?.[0];
  if (!scene) throw miss(c.url, 'dosyada sahne yok', false);
  scene.updateMatrixWorld(true);
  const clips = new Map(); for (const clip of gltf.animations || []) clips.set(clip.name, clip);
  let imageBytes = 0; for (const im of new Set(held)) imageBytes += im.bytes;      // ayrı dosyadan gelen (paylaşılan) dokular; sayaçları inerken tutuldu
  return { name, url: c.url, lo: c.lo, bytes: bytes + imageBytes, fileBytes: bytes, scene, clips, skinned: hasSkin(scene), lods: lodNodes(scene).map(n => n.o.name), info: measure(scene), asset: gltf.asset || null, shared: held, disposed: false };
}

/**
 * Şablonu yükler (önbellekli). name: assets/models/ altında uzantısız yol ('cafe/kruvasan'), uzantılı yol ya da tam adres ('/x/y.glb').
 * Sıra: düşük kalitede <ad>.lo.glb, sonra <ad>.glb, o da yoksa <ad>.gltf (ayrı .bin ve görsel dosyalarıyla).
 * Dönen şablon sahneye eklenmez. Dosya bulunamazsa hata, denenen adreslerle birlikte döner.
 */
export function loadModel(name) {
  let e = cache.get(name);
  if (e) return ask(e);
  e = { name, refs: 0, tpl: null, promise: null, wait: 0, fresh: false, drop: false };
  e.promise = (async () => {
    await slot(); let mine = true; const leave = () => { if (mine) { mine = false; done(); } };      // donan iniş sırasını bırakır: üç takılan dosya ötekileri bekletmesin
    try {
      const list = await candidates(name), tried = [];
      for (const c of list) {
        try {
          const { gltf, bytes, held } = await fetchAndParse(c.url, leave);
          if (c.probe && c.ext !== order[0]) order = [c.ext, order[0]];        // bundan sonra önce bu biçim denenir
          try { e.tpl = makeTemplate(name, c, gltf, bytes, held); } catch (err) { dropImages(held); throw err; }
          return e.tpl;
        } catch (err) {
          tried.push(err.message);
          if (c.lo) { if (!err.soft) console.warn('assets: hafif ikiz okunamadı, asıl dosyaya geçildi:', err.message); continue; }   // hafif ikiz isteğe bağlıdır
          if (!err.soft) throw fileError(name, err.message, tried);
        }
      }
      throw fileError(name, 'dosya bulunamadı; ' + (tried.length ? 'denenenler: ' + tried.join(' | ') : 'model dizininde yok'), tried);
    } finally { leave(); }
  })();
  e.promise.catch(() => { if (cache.get(name) === e) cache.delete(name); });
  cache.set(name, e);
  return ask(e);
}
// Aynı modeli birkaç yer birden bekleyebilir (sokak ile kafe aynı sandalyeyi kullanır). Biri bu arada vazgeçip release derse ötekinin
// modeli boşalmasın diye yanıtını henüz almamış istekler sayılır (wait); bırakma (drop), hepsi yanıtını alıp retain ya da spawn dedikten
// sonra uygulanır. fresh: son istekten beri kimse kopya almadı.
function ask(e) {
  const answered = () => setTimeout(() => { if (!--e.wait && e.drop && !e.refs) free(e); }, 0);
  e.wait++; e.fresh = true; e.drop = false; e.promise.then(answered, answered);
  return e.promise;
}

/** Birden çok modeli önceden yükler. onProgress(biten, toplam, ad). Eksik dosya adıyla birlikte hata verir. */
export function preload(names, onProgress) {
  let n = 0;
  return Promise.all(names.map(name => loadModel(name).then(t => { onProgress?.(++n, names.length, name); return t; })));
}

/** Şablona bir başvuru ekler (sık girip çıkan modeller release ile boşalmasın). Karşılığı release(ad). */
export function retain(name) { const e = cache.get(name); if (e) hold(e); return !!e; }
function hold(e) { e.refs++; e.fresh = e.drop = false; }

// ---------------------------------------------------------------- sahneye hazırlık
/**
 * Gölge bayrakları, ortam yansıması gücü, doku süzmesi (en çok 4), saç ve kirpik gibi saydam kesimli parçalar.
 * Malzemeler kopyalar arasında ortaktır: envIntensity ve kesim ayarı o modelin bütün kopyalarını etkiler (ayrı istenirse ownMaterials).
 * Görüş dışı ayıklama açık kalır; iskeletli parçaların sınır küresi poz değişimine pay bırakacak kadar genişletilir.
 */
export function prepare(obj, { shadows = true, receive = true, envIntensity = 1, anisotropy = MAX_ANISO, cutout = CUTOUT, alphaToCoverage = false } = {}) {
  const aniso = Math.max(1, Math.min(MAX_ANISO, anisotropy | 0));
  obj.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = !!shadows; o.receiveShadow = !!receive;
    if (o.isSkinnedMesh && !o.userData.wideBounds) {
      o.computeBoundingSphere(); if (o.boundingSphere) o.boundingSphere.radius *= 1.6;
      o.userData.wideBounds = true;
    }
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue;
      if ('envMapIntensity' in m) m.envMapIntensity = envIntensity;
      for (const [slot, t] of texturesOf(m)) {
        if (slot === 'envMap' || slot === 'lightMap') continue;
        if (t.anisotropy !== aniso) { t.anisotropy = aniso; t.needsUpdate = true; }
      }
      // Dosyada "BLEND" olarak gelen saç, kirpik, yaprak: sıralama sorunu çıkarmasın diye kesimli çizilir ve derinliğe yazar.
      if (cutout && m.transparent && !m.alphaTest && m.userData.cutout !== false && cutout.test(m.name || '')) {
        m.transparent = false; m.alphaTest = 0.5; m.depthWrite = true; m.alphaToCoverage = !!alphaToCoverage; m.needsUpdate = true;
      }
    }
  });
  return obj;
}

function radiusOf(o) {
  const s = new THREE.Box3().setFromObject(o).getBoundingSphere(new THREE.Sphere());
  return isFinite(s.radius) && s.radius > 0 ? s.radius : 1;
}

// Tek dosyadaki LOD0, LOD1, LOD2 düğümlerinden THREE.LOD kurar. Uzaklıklar: opts.lodDistances, düğümün lodDistance ek verisi,
// o da yoksa yarıçapa göre (12 ve 40 katı).
function applyLOD(root, opts) {
  const nodes = lodNodes(root); if (!nodes.length) return null;
  const parent = nodes[0].o.parent, lod = new THREE.LOD(); lod.name = 'LOD';
  root.updateMatrixWorld(true);
  const r = radiusOf(nodes[0].o);
  nodes.forEach((n, k) => {
    const d = opts.lodDistances?.[k] ?? n.o.userData.lodDistance ?? (k === 0 ? 0 : r * (k === 1 ? 12 : 40));
    lod.addLevel(n.o, d, opts.lodHysteresis ?? 0.08);       // addLevel düğümü eski yerinden alır
  });
  parent.add(lod);
  if (opts.lod != null && opts.lod !== true && opts.lod !== 'auto') {        // belirli bir düzeyi sabitle
    const want = Math.max(0, Math.min(nodes.length - 1, +opts.lod | 0));
    lod.autoUpdate = false; lod.levels.forEach((l, i) => { l.object.visible = i === want; });
  }
  return lod;
}

/**
 * Sahneye konacak kopya. Durağan modelde düğüm ağacı kopyalanır, geometri ve malzeme paylaşılır; iskeletli modelde
 * iskelet kopyaya özeldir (SkeletonUtils.clone). Ad verilirse Promise, şablon verilirse doğrudan Object3D döner.
 * opts: shadows, receive, envIntensity, anisotropy (prepare'e gider); ownMaterials (malzemeler kopyaya özel olsun);
 *       prepare:false (ayar yapma); lod: false | 'auto' | 0..2; lodDistances:[0, d1, d2].
 * Kopyada: userData.model (ad), userData.clips (Map), varsa userData.lod (THREE.LOD).
 */
export function spawn(nameOrTpl, opts = {}) {
  if (typeof nameOrTpl === 'string') return loadModel(nameOrTpl).then(t => spawn(t, opts));
  const tpl = nameOrTpl; if (tpl.disposed) console.warn('assets: bırakılmış şablondan kopya isteniyor (retain çağrılmamış), dokuları eksik olabilir:', tpl.name);
  const obj = tpl.skinned ? cloneSkinned(tpl.scene) : tpl.scene.clone(true);
  if (opts.ownMaterials) {
    obj.traverse(o => { if (o.isMesh) o.material = Array.isArray(o.material) ? o.material.map(m => m.clone()) : o.material.clone(); });
    obj.userData.ownMaterials = true;
  }
  obj.userData.model = tpl.name; obj.userData.clips = tpl.clips;
  if (tpl.skinned) obj.updateMatrixWorld(true);
  if (opts.prepare !== false) prepare(obj, opts);
  if (tpl.lods.length && opts.lod !== false) { const lod = applyLOD(obj, opts); if (lod) obj.userData.lod = lod; }
  const e = cache.get(tpl.name); if (e && e.tpl === tpl) hold(e);
  return obj;
}

/** spawn ile üretilen kopyayı kaldırır: sahneden çıkarır, kopyaya özel iskelet ve malzemeleri bırakır, şablonun sayacını düşürür. */
export function despawn(obj) {
  if (!obj || obj.userData.despawned) return;
  obj.userData.despawned = true;
  obj.parent?.remove(obj);
  const own = !!obj.userData.ownMaterials, seen = new Set();
  obj.traverse(o => {
    if (o.isSkinnedMesh && o.skeleton && !seen.has(o.skeleton)) { seen.add(o.skeleton); o.skeleton.dispose(); }
    if (own && o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && !seen.has(m)) { seen.add(m); m.dispose(); }   // dokular şablonundur
  });
  if (obj.userData.model) release(obj.userData.model);
}

/**
 * Ayrı dosyalardan ayrıntı düzeyleri. Hemen bir THREE.LOD döner; en uzak (en hafif) düzey önce, ötekiler kamera o uzaklığa
 * girince iner. İnmemiş düzeyin yerine eldeki en yakın düzey gösterilir.
 *   levels: [{ name, distance }]  (distance: o düzeyin başladığı uzaklık, metre; en ayrıntılısı 0)
 *   opts: spawn seçenekleri + eager (hepsini hemen yükle), hysteresis, onError(hata, düzey)
 * Dönen nesnede: userData.ready (ilk düzey gelince çözülür; hiçbiri gelmezse hata), userData.loadLevel(i), userData.dispose().
 */
export function withLOD(levels, opts = {}) {
  const lod = new THREE.LOD(); lod.name = 'LOD:' + (levels[0]?.name || '');
  const st = levels.map(l => ({ name: l.name, distance: +l.distance || 0, state: 0, holder: new THREE.Group(), obj: null, promise: null }))
    .sort((a, b) => a.distance - b.distance);
  for (const s of st) { s.holder.name = s.name; lod.addLevel(s.holder, s.distance, opts.hysteresis ?? 0.08); }
  let dead = false, shown = 0, failed = 0, okReady, noReady;
  const ready = new Promise((ok, no) => { okReady = ok; noReady = no; });
  ready.catch(() => {});
  function loadLevel(i) {
    const s = st[i]; if (!s) return Promise.resolve(null);
    if (s.promise) return s.promise;
    s.state = 1;
    s.promise = loadModel(s.name).then(tpl => {
      if (dead) { if (!cache.get(s.name)?.refs) release(s.name); return null; }
      s.obj = spawn(tpl, { ...opts, lod: false }); s.holder.add(s.obj); s.state = 2;
      if (!shown++) okReady(lod);
      return s.obj;
    }, err => {
      s.state = 3; (opts.onError || (e => console.error(e)))(err, i);
      if (++failed === st.length) noReady(err);
      return null;
    });
    return s.promise;
  }
  const baseUpdate = THREE.LOD.prototype.update;
  lod.update = function (camera) {
    baseUpdate.call(this, camera);
    if (dead || !st.length) return;
    const want = this.levels.length > 1 ? this.getCurrentLevel() : 0, s = st[want];
    if (s.state === 0) loadLevel(want);
    if (s.state !== 2) {            // inene kadar: önce daha kaba, yoksa daha ayrıntılı bir düzey
      let alt = -1;
      for (let i = want + 1; i < st.length && alt < 0; i++) if (st[i].state === 2) alt = i;
      for (let i = want - 1; i >= 0 && alt < 0; i--) if (st[i].state === 2) alt = i;
      this.levels.forEach((l, i) => { l.object.visible = i === (alt < 0 ? want : alt); });
    }
  };
  if (opts.eager) st.forEach((_, i) => loadLevel(i)); else if (st.length) loadLevel(st.length - 1);
  else noReady(new Error('withLOD: düzey verilmedi'));
  lod.userData.ready = ready;
  lod.userData.loadLevel = loadLevel;
  lod.userData.levels = st;
  lod.userData.dispose = () => {
    if (dead) return; dead = true;
    lod.parent?.remove(lod);
    for (const s of st) if (s.obj) { despawn(s.obj); s.obj = null; s.state = 0; }
  };
  return lod;
}

// ---------------------------------------------------------------- ışık veren malzemeler
/**
 * Lamba, far, pano gibi malzemeleri yakar ya da söndürür. Bu malzemeler dosyada sönük gelir ve userData.isik taşır
 * (tools/assets/texturize.py). k: emissiveIntensity (0 sönük); only: malzeme adı (metin ya da düzenli ifade), verilmezse hepsi.
 * root bir kopya, bir şablonun sahnesi ya da spawnMany grubu olabilir. Malzeme kopyalar arasında ortaktır: biri yanınca hepsi yanar
 * (ayrı istenirse spawn(..., { ownMaterials: true })).
 */
export function glow(root, k, only = null) {
  const hit = m => m.userData.isik && (only == null || (typeof only === 'string' ? m.name === only : only.test(m.name)));
  root.userData.glow?.set(String(only), [k, only]);          // spawnMany: sonradan inen düzeye de uygulanır
  root.traverse(o => { if (o.isMesh) for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m && hit(m)) m.emissiveIntensity = k; });
  return root;
}

// ---------------------------------------------------------------- çok sayıda durağan kopya
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
/**
 * Aynı modelden çok sayıda durağan kopya (lamba, baba, bank, ağaç ızgarası). Kopyalar kare hücrelere bölünür; hücre başına
 * malzeme parçası kadar çizim çağrısı olur, görüş dışındaki hücre çizilmez, uzaktaki hücre hafif ikizle çizilir.
 * Hemen bir THREE.Group döner, model indikçe dolar.
 *   items: [{ x, y = 0, z, rot = 0, s = 1, color? }]   (rot: y ekseninde radyan; color: tint ile verilen malzemenin rengi)
 *   opts: cell (hücre boyu, m; 48), lo (hücrenin kenarı bu uzaklığa gelince hafif ikiz; 25; 0: kullanma), far (bundan uzakta hiç
 *         çizilme; 0: sınırsız), tint (rengi kopyaya göre değişen malzemenin adı, ör. 'CarPaint'), ayrıca prepare seçenekleri
 * userData: ready (ilk düzey gelince çözülür, model yoksa hata), dispose(); ışık: glow(grup, k).
 */
export function spawnMany(name, items, opts = {}) {
  const group = new THREE.Group(); group.name = 'cok:' + name; group.userData.glow = new Map();
  const size = opts.cell ?? 48, cells = new Map(), used = [], own = []; let dead = false;
  for (const it of items) {
    const k = Math.floor(it.x / size) + ',' + Math.floor(it.z / size); let c = cells.get(k);
    if (!c) cells.set(k, c = { list: [], box: new THREE.Box3() });
    c.list.push(it); c.box.expandByPoint(_p.set(it.x, it.y || 0, it.z));
  }
  for (const c of cells.values()) {
    c.center = c.box.getCenter(new THREE.Vector3()); c.r = c.box.getSize(_s).length() / 2;
    c.lod = new THREE.LOD(); c.lod.position.copy(c.center); c.near = new THREE.Group(); c.lod.addLevel(c.near, 0);
    if (opts.far) c.lod.addLevel(new THREE.Group(), opts.far + c.r, 0.04);
    group.add(c.lod);
  }
  const fill = (tpl, pick) => {
    const e = cache.get(tpl.name); if (e && e.tpl === tpl) hold(e); used.push(tpl.name);
    tpl.scene.updateMatrixWorld(true);
    const mats = new Map(), mat = m => {
      if (!opts.tint || m.name !== opts.tint) return m;
      if (!mats.has(m)) { const k = m.clone(); k.color.set(0xffffff); mats.set(m, k); own.push(k); } return mats.get(m);
    };
    for (const c of cells.values()) {
      const to = pick(c);
      tpl.scene.traverse(o => {
        if (!o.isMesh || o.isSkinnedMesh) return;
        const im = new THREE.InstancedMesh(o.geometry, Array.isArray(o.material) ? o.material.map(mat) : mat(o.material), c.list.length); im.name = o.name || o.parent?.name || '';
        c.list.forEach((it, i) => {
          _p.set(it.x, it.y || 0, it.z).sub(c.center); _s.setScalar(it.s ?? 1);
          im.setMatrixAt(i, _m.compose(_p, _q.setFromAxisAngle(UP, it.rot || 0), _s).multiply(o.matrixWorld));
          if (opts.tint && it.color != null && o.material.name === opts.tint) im.setColorAt(i, new THREE.Color(it.color));
        });
        own.push(im); to.add(im);
      });
      prepare(to, opts);
    }
    for (const [k, only] of group.userData.glow.values()) glow(group, k, only);
  };
  group.userData.ready = loadModel(name).then(tpl => {
    if (dead) { if (!cache.get(name)?.refs) release(name); return group; }
    fill(tpl, c => c.near);
    if (opts.lo !== 0 && !tpl.lo) loadModel(name + '.lo').then(lo => {
      if (dead) { if (!cache.get(lo.name)?.refs) release(lo.name); return; }
      fill(lo, c => { const g = new THREE.Group(); c.lod.addLevel(g, (opts.lo ?? 25) + c.r, 0.04); return g; });
    }, () => { /* hafif ikizi yok: her uzaklıkta asıl model */ });
    return group;
  });
  group.userData.ready.catch(() => {});
  group.userData.dispose = () => {
    if (dead) return; dead = true;
    group.parent?.remove(group); for (const o of own) o.dispose(); for (const n of used) release(n); group.clear();
  };
  return group;
}

// ---------------------------------------------------------------- bırakma ve sayım
function disposeTemplate(tpl) {
  if (!tpl || tpl.disposed) return;
  tpl.disposed = true;
  const seen = new Set();
  tpl.scene.traverse(o => {
    if (o.isSkinnedMesh && o.skeleton && !seen.has(o.skeleton)) { seen.add(o.skeleton); o.skeleton.dispose(); }
    if (!(o.isMesh || o.isLine || o.isPoints)) return;
    if (o.geometry && !seen.has(o.geometry)) { seen.add(o.geometry); o.geometry.dispose(); }
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m || seen.has(m)) continue; seen.add(m);
      for (const [, t] of texturesOf(m)) {
        if (seen.has(t)) continue; seen.add(t);
        t.dispose();
        if (t.userData.shared) continue;                 // paylaşılan görsel aşağıda sayaçla kapatılır
        const img = t.source?.data; if (img && typeof img.close === 'function' && !seen.has(img)) { seen.add(img); try { img.close(); } catch { /* kapatılmış */ } }
      }
      m.dispose();
    }
  });
  dropImages(tpl.shared);
}
function free(e) { if (cache.get(e.name) === e) cache.delete(e.name); if (e.tpl) disposeTemplate(e.tpl); }

/**
 * Bir kopya sahneden çıkarıldığında çağrılır (despawn bunu kendisi yapar). Sayaç sıfıra inince şablonun geometri, malzeme ve
 * dokuları bir kez bırakılır ve şablon önbellekten çıkar. Hiç kopyası olmayan (yalnızca önceden yüklenmiş) model de bırakılır.
 * Aynı modeli o sırada bekleyen başka bir istek varsa bırakma ertelenir; o istek kopyasını alırsa model kalır.
 */
export function release(name) {
  const e = cache.get(name); if (!e) return;
  const had = e.refs > 0; if (had && --e.refs) return;
  const own = !had || !e.fresh ? 1 : 0;                  // bırakan, bekleyenlerden biri mi (kopyasını alıp ya da hiç almadan bırakıyor), yoksa eski bir kullanıcı mı
  if (!e.tpl || e.wait > own) e.drop = true; else free(e);
}

/** Ölçüm aracı için: yüklü şablonlar, üçgen sayısı ve kabaca doku ile geometri belleği (bayt). Paylaşılan doku bir kez sayılır. */
export function stats() {
  const list = [], tex = new Map(); let tris = 0, geoBytes = 0, bytes = 0, pending = 0;
  const live = ([s, mip]) => Math.round((s?.data?.width || 0) * (s?.data?.height || 0) * 4 * mip);      // sahne dokuyu yüklendikten sonra küçültebilir (anıt, kalite sınırı)
  for (const [name, e] of cache) {
    if (!e.tpl) { pending++; continue; }
    const i = e.tpl.info;
    list.push({ name, url: e.tpl.url, lo: e.tpl.lo, refs: e.refs, bytes: e.tpl.bytes, skinned: e.tpl.skinned, clips: e.tpl.clips.size, tris: i.tris, meshes: i.meshes, draws: i.draws, materials: i.materials, textures: i.textures, maxTex: i.texSources.reduce((m, [s]) => Math.max(m, s?.data?.width || 0, s?.data?.height || 0), 0), texBytes: i.texSources.reduce((n, t) => n + live(t), 0), geoBytes: i.geoBytes });
    tris += i.tris; geoBytes += i.geoBytes; bytes += e.tpl.fileBytes;
    for (const t of i.texSources) tex.set(t[0], live(t));
  }
  for (const im of images.values()) bytes += im.bytes;
  let texBytes = 0; for (const b of tex.values()) texBytes += b;
  return { models: list.length, pending, tris, texBytes, geoBytes, bytes, textures: tex.size, sharedImages: images.size, quality: getQuality(), list };
}
