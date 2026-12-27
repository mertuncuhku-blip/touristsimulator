// The player's character: a rendered portrait, the character screen (mirror) and the shops that sell what it wears.
// The game is played in first person, so this is where a change of clothes is seen.
import * as THREE from '../three.js';
import { E } from '../game/engine.js';
import { G, pay, changed, save } from '../game/state.js';
import { openSheet } from './sheets.js';
import { toast } from './hud.js';
import { WEAR, SLOTS, WEAR_SHOP, lookOf } from '../data/wear.js';
import { priceIn } from '../data/cities.js';
import { eur, esc } from '../core/util.js';
import { sfx } from '../core/audio.js';
import { IC } from './icons.js';

const presets = () => E.people?.PLAYER_LOOKS || [{ name: 'Gezgin', look: {} }];
let stage = null;
function getStage() {
  if (stage) return stage;
  const scene = new THREE.Scene(); scene.background = new THREE.Color(0xded8ca);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8f887c, 2.4));
  const key = new THREE.DirectionalLight(0xfff2dd, 2.6); key.position.set(1.6, 3.2, 4); scene.add(key);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(0.85, 36), new THREE.MeshStandardMaterial({ color: 0xc4bcab, roughness: 1 })); floor.rotation.x = -Math.PI / 2; scene.add(floor);
  return (stage = { scene, cam: new THREE.PerspectiveCamera(24, 0.72, 0.1, 30) });
}
/**
 * A picture of a person as a data URL ('' when it cannot be drawn). It is drawn into a corner of the game's own canvas
 * and copied at once; the next frame of the game paints over it before the browser shows anything.
 */
export function portrait(look, props = {}, w = 288, h = 400) {
  const P = E.people, r = E.renderer; if (!P || !r) return '';
  const { scene, cam } = getStage(), exposure = r.toneMappingExposure; let person = null;
  try {
    person = P.makePerson(look); for (const k in props) if (props[k]) person.setProp?.(k, true);
    person.setAnim('idle'); person.update(0.4, 0); person.obj.rotation.y = 0.5; scene.add(person.obj);
    const H = person.height || look.height || 1.75;
    cam.aspect = w / h; cam.position.set(0, H * 0.56, 4.9); cam.lookAt(0, H * 0.5, 0); cam.updateProjectionMatrix();
    const cv = r.domElement, pr = r.getPixelRatio(), size = r.getSize(new THREE.Vector2());
    const vw = Math.max(2, Math.min(size.x, Math.floor(size.y * w / h))), vh = Math.max(2, Math.min(size.y, Math.floor(vw * h / w)));
    r.toneMappingExposure = 1; r.setViewport(0, 0, vw, vh); r.setScissor(0, 0, vw, vh); r.setScissorTest(true);
    r.render(scene, cam);
    r.setScissorTest(false); r.setViewport(0, 0, size.x, size.y);
    const out = document.createElement('canvas'); out.width = w; out.height = h;
    out.getContext('2d').drawImage(cv, 0, cv.height - Math.round(vh * pr), Math.round(vw * pr), Math.round(vh * pr), 0, 0, w, h);
    return out.toDataURL('image/jpeg', 0.86);
  } catch (e) { console.warn('portre çizilemedi', e); try { r.setScissorTest(false); } catch (e2) { /* ignore */ } return ''; }
  finally { r.toneMappingExposure = exposure; if (person) { scene.remove(person.obj); person.dispose?.(); } }
}
const pic = (extra) => { const l = lookOf(presets(), G.s, extra), url = portrait(l.look, l.props); return url ? `<img class="avatar" src="${url}" alt="Karakterin">` : '<div class="avatar none">Görüntü çizilemedi</div>'; };
/** What the character wears in a slot: the bought piece, or the clothes the chosen body came with. */
const worn = slot => WEAR[(G.s.wear || {})[slot]] || null;

/** The character screen: who you are, what you wear, and the pieces you own. Opened at a mirror or from the bag. */
export function openCharacter({ mirror = false } = {}) {
  const s = G.s; s.wear = s.wear || {}; s.wardrobe = s.wardrobe || [];
  const sh = openSheet({ title: mirror ? 'Ayna' : 'Karakter', sub: mirror ? 'Üstündekilere bak, kıyafet değiştir' : 'Görünüşün ve kıyafetlerin', icon: IC.person });
  function draw() {
    const list = presets(), me = list[(s.body | 0) % list.length];
    const rows = SLOTS.map(([slot, label]) => {
      const cur = worn(slot), own = s.wardrobe.filter(id => WEAR[id]?.slot === slot && id !== s.wear[slot]);
      return `<div class="wear-row"><b>${label}</b><span>${cur ? esc(cur.n) : slot === 'bag' ? 'yok' : 'kendi kıyafetin'}</span>
        ${cur ? `<button class="btn mini ghost" data-act="off" data-slot="${slot}">Çıkar</button>` : ''}
        ${own.map(id => `<button class="btn mini" data-act="on" data-id="${id}">${esc(WEAR[id].n)}</button>`).join('')}</div>`;
    }).join('');
    sh.set(`<div class="avatar-box">${pic()}<div class="avatar-side">
        <div class="wear-row"><b>Görünüş</b><span>${esc(me.name)}</span><button class="btn mini ghost" data-act="body" data-d="-1" aria-label="Önceki görünüş"><i class="ic">${IC.back}</i></button><button class="btn mini ghost" data-act="body" data-d="1" aria-label="Sonraki görünüş"><i class="ic">${IC.next}</i></button></div>
        ${rows}</div></div>
      <p class="note">${s.wardrobe.length ? 'Sahip olduğun parçalara dokunarak giyebilirsin.' : 'Henüz satın aldığın kıyafet yok. Alışveriş merkezindeki Giyim ve Ayakkabı & Çanta mağazalarına ya da sokaktaki moda mağazalarına bak.'} Görünüşü değiştirmek ücretsizdir.</p>
      <div class="row-btns"><button class="btn" data-act="close">Kapat</button></div>`);
  }
  sh.on('body', d => { const n = presets().length; s.body = (((s.body | 0) + (+d.d)) % n + n) % n; changed('look'); save(true); draw(); });
  sh.on('on', d => { const it = WEAR[d.id]; if (!it || !s.wardrobe.includes(d.id)) return; s.wear[it.slot] = d.id; sfx('ok'); changed('look'); save(true); draw(); });
  sh.on('off', d => { delete s.wear[d.slot]; changed('look'); save(true); draw(); });
  draw();
  return sh;
}

/** A clothes or shoe shop: try a piece on (the picture shows it), then pay once. kind: 'clothes' | 'shoes' | 'all'. */
export function openWearShop(kind, { city, title, shop } = {}) {
  const s = G.s; s.wear = s.wear || {}; s.wardrobe = s.wardrobe || [];
  const ids = WEAR_SHOP[kind] || [], price = id => priceIn(city, WEAR[id].price), slotName = Object.fromEntries(SLOTS);
  const sh = openSheet({ title: title || 'Mağaza', sub: 'Fiyatlar oyunun ekonomisine aittir', icon: kind === 'shoes' ? IC.shoe : IC.shirt });
  function list() {
    sh.set(`<div class="receipt"><div><span>Bütçen</span><span>${eur(s.money)}</span></div></div>
      <div class="list">${ids.map(id => { const it = WEAR[id], has = s.wardrobe.includes(id);
        return `<button class="item" data-act="pick" data-id="${id}"><i class="ic pic" style="background:${it.look.top || it.look.bottom || it.look.shoes || it.look.gear};color:#fff">${it.slot === 'shoes' ? IC.shoe : it.slot === 'bag' ? IC.bag : IC.shirt}</i>
          <span class="tx"><b>${esc(it.n)}</b><span>${slotName[it.slot]}${has ? ' · sende var' : ''}</span></span><span class="pr">${has ? '<small>alındı</small>' : eur(price(id))}</span></button>`; }).join('')}</div>
      <p class="note">Bir parçaya dokununca üstünde nasıl durduğunu görürsün; ödeme yalnızca onaylayınca yapılır.</p>`);
  }
  sh.on('pick', d => {
    const it = WEAR[d.id]; if (!it) return; const has = s.wardrobe.includes(d.id), pr = price(d.id), after = s.money - pr, ok = after >= 0;
    sh.set(`<div class="avatar-box">${pic(d.id)}<div class="avatar-side"><div class="wear-row"><b>${esc(it.n)}</b><span>${slotName[it.slot]} · deneme</span></div>
        ${has ? '<p class="note">Bu parça sende var. Aynadan ya da çantandaki Karakter ekranından giyebilirsin.</p>' : `<div class="receipt"><div><span>${esc(it.n)}</span><span>${eur(pr)}</span></div><div><span>Mevcut bakiye</span><span>${eur(s.money)}</span></div><div><span>Satın alma sonrası bakiye</span><span>${ok ? eur(after) : 'yetersiz'}</span></div></div>
        ${ok ? '' : '<div class="warn-box">Bütçen yetmiyor.</div>'}`}</div></div>
      <div class="row-btns">${has ? `<button class="btn" data-act="wear" data-id="${d.id}">Giy</button>` : `<button class="btn" data-act="buy" data-id="${d.id}"${ok ? '' : ' disabled'}>Satın al ve giy: ${eur(pr)}</button>`}<button class="btn ghost" data-act="list">Vazgeç</button></div>`);
  });
  sh.on('list', list);
  sh.on('wear', d => { const it = WEAR[d.id]; if (!it || !s.wardrobe.includes(d.id)) return; s.wear[it.slot] = d.id; sfx('ok'); changed('look'); save(true); toast(`${it.n}: giyildi.`, { kind: 'good', icon: IC.shirt }); list(); });
  sh.on('buy', (d, btn) => {
    btn.disabled = true;                                           // one payment per confirmation
    const it = WEAR[d.id]; if (!it || s.wardrobe.includes(d.id)) return list();
    if (!pay(price(d.id), `${shop || 'Mağaza'}: ${it.n}`)) { toast('Bütçen yetmiyor.', { kind: 'bad', icon: IC.warn }); return list(); }
    s.wardrobe.push(d.id); s.wear[it.slot] = d.id; sfx('pay'); changed('look'); save(true);
    toast(`${it.n} alındı ve giyildi. Aynada görebilirsin.`, { kind: 'good', icon: IC.shirt, ms: 4200 }); list();
  });
  list();
  return sh;
}
