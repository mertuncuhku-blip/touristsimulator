// Reading a person's lines aloud with the platform's `tts` capability (optional; absent -> no speaker button).
// Off until the player presses the speaker. The text always stays on the screen.
let tts = null, asked = false, onTalk = null;
const VOICE = { barista: 'airy', guide: 'rounded', traveller: 'glassy' };
/** Resolves true when speech can be offered. May take long: never wait for it before drawing. */
export async function findVoice() {
  if (!asked) { asked = true; try { tts = await window.claude?.use?.('tts') || null; } catch (e) { tts = null; } tts?.onState?.(({ state }) => onTalk?.(state === 'speaking')); }
  return !!tts;
}
export const hasVoice = () => !!tts;
/** fn(on): called when speech starts and ends (moves the lips). */
export const onVoice = fn => { onTalk = fn; };
/** Resolves true when spoken. `lost`: the viewer turned speech off, hide the button. */
export async function speak(text, role) {
  if (!tts) return { ok: false };
  try { await tts.speak(text.slice(0, 1900), { voice: VOICE[role] || 'buttery', language: 'tr' }); return { ok: true }; }
  catch (e) { if (e?.code === 'not_granted') tts = null; return { ok: false, lost: !tts }; }
}
export function hush() { try { const r = tts?.stop?.(); r?.catch?.(() => {}); } catch (e) { /* nothing was playing */ } }
