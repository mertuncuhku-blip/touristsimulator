// The people of the sample area that can be talked to, by role.
import barista from './barista.js';
import guide from './guide.js';
import traveller from './traveller.js';

export const TALK = { barista, guide, traveller };
/** Which script fits an actor: its id or role first, then its job. Null when nobody fits. */
export function scriptFor(actor) {
  for (const k of [actor?.role, actor?.id, actor?.profile?.role]) if (k && TALK[k]) return TALK[k];
  const text = `${actor?.id || ''} ${actor?.profile?.job || ''}`;
  return Object.values(TALK).find(s => s.match.test(text)) || null;
}
