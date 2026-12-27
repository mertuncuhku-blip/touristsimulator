// Optional cloud copy of the save. Only inside the Claude artifact viewer, and only if the page was given the
// `db` and `user` capabilities: one private document per signed-in player (data/users/<id>/save).
// Everywhere else these functions do nothing and the game keeps using localStorage.
let ref = null, readOk = false, writing = false, queued = null, lastWrite = 0, timer = 0;
export const cloud = { state: 'off', remote: null }; // state: off | loading | on

const timeout = (p, ms) => Promise.race([p, new Promise(res => setTimeout(() => res(null), ms))]);

/** Look for a cloud save. Resolves with the saved state or null; never rejects. */
export async function cloudLoad() {
  const use = window.claude?.use; if (typeof use !== 'function') return null;
  cloud.state = 'loading';
  try {
    const [db, user] = await Promise.all([timeout(window.claude.use('db'), 12000), timeout(window.claude.use('user'), 12000)]);
    if (!db || !user) { cloud.state = 'off'; return null; }
    const id = await timeout(user.id(), 8000); if (!id) { cloud.state = 'off'; return null; }
    ref = db.doc('data/users/' + id + '/save');
    const snap = await timeout(ref.get(), 10000);
    if (!snap) { cloud.state = 'off'; return null; }             // no answer: never write over what may be stored
    if (!snap.exists && snap.metadata?.fromCache) { cloud.state = 'off'; return null; }
    readOk = true; cloud.state = 'on';
    const d = snap.exists ? snap.data() : null;
    cloud.remote = d && typeof d.json === 'string' ? JSON.parse(d.json) : null;
    return cloud.remote;
  } catch (e) { cloud.state = 'off'; return null; }
}

/** Queue the state for upload. One write at a time, at most one every 15 s unless `force`. */
export function cloudPush(state, force = false) {
  if (!ref || !readOk) return;
  queued = JSON.stringify(state);
  const wait = force ? 1500 : Math.max(1500, 15000 - (Date.now() - lastWrite));
  clearTimeout(timer); timer = setTimeout(flush, wait);
}
async function flush() {
  if (writing || !queued || !ref) return;
  const json = queued; queued = null; writing = true; lastWrite = Date.now();
  try { await ref.set({ json, at: lastWrite, v: 1 }); } catch (e) { /* refused or offline: the local save still exists */ }
  writing = false; if (queued) timer = setTimeout(flush, 15000);
}
