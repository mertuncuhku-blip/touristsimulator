// Clothes, shoes and bags sold in the malls. A piece changes the look of the player's character (js/gfx/people.js),
// which is seen in mirrors and on the character screen (js/ui/avatar.js). Prices are base prices: the city's price
// level is applied where they are shown (priceIn in js/data/cities.js). They belong to the game's economy.
export const WEAR = {
  tee_white: { slot: 'top', n: 'Beyaz tişört', price: 12, look: { top: '#f1efea', topStyle: 'tee' } },
  tee_red: { slot: 'top', n: 'Kırmızı tişört', price: 12, look: { top: '#b5332e', topStyle: 'tee' } },
  jacket_denim: { slot: 'top', n: 'Kot ceket', price: 39, look: { top: '#4a6a8f', topStyle: 'jacket' } },
  jacket_rain: { slot: 'top', n: 'Sarı yağmurluk', price: 45, look: { top: '#e0b64a', topStyle: 'jacket' } },
  coat_camel: { slot: 'top', n: 'Deve tüyü palto', price: 79, look: { top: '#b08a5a', topStyle: 'coat' } },
  coat_black: { slot: 'top', n: 'Siyah kaban', price: 85, look: { top: '#1f2226', topStyle: 'coat' } },
  jeans: { slot: 'bottom', n: 'Kot pantolon', price: 35, look: { bottom: '#2b3a55', bottomStyle: 'pants' } },
  chino: { slot: 'bottom', n: 'Bej pantolon', price: 32, look: { bottom: '#c7b89a', bottomStyle: 'pants' } },
  shorts: { slot: 'bottom', n: 'Haki şort', price: 19, look: { bottom: '#6b6558', bottomStyle: 'shorts' } },
  skirt: { slot: 'bottom', n: 'Koyu etek', price: 25, look: { bottom: '#3a3a40', bottomStyle: 'skirt' } },
  sneaker: { slot: 'shoes', n: 'Beyaz spor ayakkabı', price: 49, look: { shoes: '#f1efea' } },
  boot: { slot: 'shoes', n: 'Kahverengi bot', price: 69, look: { shoes: '#5a4030' } },
  shoe_black: { slot: 'shoes', n: 'Siyah ayakkabı', price: 55, look: { shoes: '#1c1c1f' } },
  pack_navy: { slot: 'bag', n: 'Lacivert sırt çantası', price: 29, look: { gear: '#23395d' } },
  pack_red: { slot: 'bag', n: 'Kırmızı sırt çantası', price: 29, look: { gear: '#a32a22' } },
};
export const SLOTS = [['top', 'Üst'], ['bottom', 'Alt'], ['shoes', 'Ayakkabı'], ['bag', 'Sırt çantası']];
/** What each kind of shop sells: the two shops of a mall, and a fashion shop on the street (everything). */
export const WEAR_SHOP = {
  clothes: ['tee_white', 'tee_red', 'jacket_denim', 'jacket_rain', 'coat_camel', 'coat_black', 'jeans', 'chino', 'shorts', 'skirt'],
  shoes: ['sneaker', 'boot', 'shoe_black', 'pack_navy', 'pack_red'],
};
WEAR_SHOP.all = [...WEAR_SHOP.clothes, ...WEAR_SHOP.shoes];
/** The look of the player's character: the chosen body with the pieces that are worn on top of it. */
export function lookOf(presets, s, extra) {
  const base = presets[(s.body | 0) % presets.length] || presets[0], look = { ...base.look }, wear = { ...(s.wear || {}) };
  if (extra) wear[WEAR[extra].slot] = extra;
  for (const [slot] of SLOTS) { const it = WEAR[wear[slot]]; if (it) Object.assign(look, it.look); }
  return { look, props: { backpack: !!WEAR[wear.bag] }, name: base.name };
}
