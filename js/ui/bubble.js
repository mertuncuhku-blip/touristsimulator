// Speech bubbles of the people the player touches (js/game/touch_talk.js). They look like the balloons of the named people (js/game/actors.js):
// above the head, beside it where the strip at the top of the screen leaves no room. They lie under the HUD, so no button is ever covered.
// The camera is read as numbers: nothing of three.js is needed here.
const CSS = `.ts-word{position:fixed;left:0;top:0;z-index:4;box-sizing:border-box;max-width:min(272px,70vw);width:max-content;padding:7px 11px 8px;border-radius:12px;background:rgba(241,244,246,.96);color:#131C33;font:500 15px/1.32 var(--f-body,system-ui,sans-serif);
box-shadow:0 4px 14px rgba(10,16,35,.28);pointer-events:none;opacity:0;transition:opacity .18s;will-change:transform;overflow-wrap:break-word}.ts-word b{display:block;font:700 12.5px/1.25 var(--f-body,system-ui,sans-serif);color:#8E1B2E;margin-bottom:1px}
.ts-word::after{content:"";position:absolute;left:50%;bottom:-7px;margin-left:-7px;border:7px solid transparent;border-bottom:0;border-top-color:rgba(241,244,246,.96)}.ts-word.side::after{display:none}
.ts-word.mine{left:50%;top:auto;bottom:calc(var(--pad-b,0px) + 196px);transform:translateX(-50%);background:rgba(19,28,51,.9);color:#fff;font-size:14px;padding:6px 12px 7px}.ts-word.mine::after{border-top-color:rgba(19,28,51,.9)}`;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

/** Where a point of the world is on the screen: { x, y } from -1 to 1 (up is +), front: it lies before the camera. cam: a three.js camera whose matrices are up to date. */
export function onScreen(cam, x, y, z) {
  const V = cam.matrixWorldInverse.elements, P = cam.projectionMatrix.elements;
  const vx = V[0] * x + V[4] * y + V[8] * z + V[12], vy = V[1] * x + V[5] * y + V[9] * z + V[13], vz = V[2] * x + V[6] * y + V[10] * z + V[14], w = Math.max(1e-6, -vz);
  return { x: (P[0] * vx + P[8] * vz) / w, y: (P[5] * vy + P[9] * vz) / w, front: vz < -0.05 };
}
/** The lowest edge of the strips at the top of the screen, in pixels; looked up once a second. */
let edge = 10, edgeAt = -1e9;
function topEdge() {
  const now = performance.now(); if (now - edgeAt < 1000) return edge; edgeAt = now; edge = 10;
  const hud = document.getElementById('hud'); if (!hud || hud.hidden) return edge;
  for (const e of hud.querySelectorAll('.topbar, #h-task')) if (!e.hidden) { const r = e.getBoundingClientRect(); if (r.height && r.bottom < innerHeight * 0.4) edge = Math.max(edge, r.bottom + 6); }
  return edge;
}
function make(cls, top, text) {
  if (!document.getElementById('ts-word-css')) { const s = document.createElement('style'); s.id = 'ts-word-css'; s.textContent = CSS; document.head.append(s); }
  const e = document.createElement('div'); e.className = cls; e.setAttribute('role', 'status'); if (top) { const b = document.createElement('b'); b.textContent = top; e.append(b); } if (text) e.append(text); document.body.append(e); return e;
}

export class Bubble {
  /** head(): { x, y, z, eye } in the world, y: above the hair, eye: height of the eyes. top: the small line in the city's language. sec: how long it stays. */
  constructor({ head, top = '', text = '', sec = 4 }) { this.head = head; this.t = sec; this.el = make('ts-word', top, text); this.w = this.h = 0; }
  /** Every frame. show: false hides it for the moment (a sheet, the camera). Returns false when its time is over and it is gone. */
  update(dt, cam, show = true) {
    this.t -= dt; const e = this.el, H = innerHeight, W = innerWidth, h = this.t > 0 && show ? this.head() : null, p = h && onScreen(cam, h.x, h.y, h.z), on = !!p && p.front && Math.abs(p.x) < 1.05 && p.y > -1.1;
    e.style.opacity = on ? 1 : 0; this.shown = on;
    if (on) {
      if (!this.w) { this.w = e.offsetWidth; this.h = e.offsetHeight; }
      const g = onScreen(cam, h.x, h.eye, h.z), hx = (p.x * 0.5 + 0.5) * W, top = (0.5 - p.y * 0.5) * H, eye = (0.5 - g.y * 0.5) * H, wide = this.w / 2 + 6, lim = topEdge();
      let x = clamp(hx, wide, W - wide), y = top - 8; const beside = y - this.h < lim;
      if (beside) {                                            // no room above the head: beside it, and where that does not fit either, below the chin
        const k = (eye - top) * 0.62 + this.w / 2 + 14, side = hx < W / 2 ? 1 : -1; x = clamp(hx + side * k, wide, W - wide); y = clamp(eye + this.h / 2, this.h + lim, H - 10);
        if (Math.abs(x - hx) < k - 12) { x = clamp(hx, wide, W - wide); y = clamp(eye + (eye - top) * 0.85 + this.h, this.h + lim, H - 10); }
      }
      e.classList.toggle('side', beside); e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) translate(-50%,-100%)`;
    }
    if (this.t < -0.3) { this.remove(); return false; } return true;
  }
  /** Fades out now. */
  end() { this.t = Math.min(this.t, 0); }
  remove() { this.el.remove(); }
}
/** What the player says himself: one short line above the controls. */
export class MyWords {
  constructor(text, sec = 1.7) { this.t = sec; this.el = make('ts-word mine', '', text); this.el.style.opacity = 1; }
  update(dt, cam, show = true) { this.t -= dt; this.el.style.opacity = this.t > 0 && show ? 1 : 0; if (this.t < -0.3) { this.remove(); return false; } return true; }
  end() { this.t = Math.min(this.t, 0); }
  remove() { this.el.remove(); }
}
