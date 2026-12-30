// **Full names for cut-off text (decided, sweep Q14).** Wherever a name is cut
// off with "…" (Tailwind's `truncate`), its full text shows: on hover as the
// element's tooltip (`title`, set only while it really is cut off, and never
// over a title the element already has), and on a long-press on a touch
// screen as a small popup above the finger. One listener for the whole app,
// so every truncating spot gets it without touching each one.

const LONG_PRESS_MS = 500;

// The `.truncate` element under the pointer that is actually cut off, or null.
function cutOff(target) {
  const el = target instanceof Element ? target.closest('.truncate') : null;
  if (!el || el.scrollWidth <= el.clientWidth + 1) return null;
  const text = el.textContent?.trim();
  return text ? { el, text } : null;
}

let popup = null;
function showPopup(text, x, y) {
  hidePopup();
  popup = document.createElement('div');
  popup.setAttribute('role', 'tooltip');
  popup.textContent = text;
  popup.style.cssText =
    'position:fixed;z-index:9999;max-width:min(80vw,22rem);padding:6px 10px;font-size:13px;line-height:1.3;' +
    'color:#f4f4f5;background:rgba(9,9,11,0.96);border:1px solid #52525b;border-radius:4px;' +
    'box-shadow:0 8px 24px rgba(0,0,0,0.6);pointer-events:none;word-break:break-word;';
  document.body.appendChild(popup);
  const r = popup.getBoundingClientRect();
  const left = Math.max(8, Math.min(window.innerWidth - r.width - 8, x - r.width / 2));
  const top = y - r.height - 16 < 8 ? y + 24 : y - r.height - 16;
  popup.style.left = `${left}px`;
  popup.style.top = `${top}px`;
}
function hidePopup() {
  popup?.remove();
  popup = null;
}

export function installTruncateTips(doc = document) {
  if (doc.__truncateTips) return;
  doc.__truncateTips = true;
  // Hover: a tooltip while it's cut off (ours only — `data-truncate-tip`).
  doc.addEventListener(
    'pointerover',
    (e) => {
      if (e.pointerType === 'touch') return;
      const hit = cutOff(e.target);
      if (!hit) return;
      if (hit.el.hasAttribute('title') && !hit.el.hasAttribute('data-truncate-tip')) return;
      hit.el.setAttribute('title', hit.text);
      hit.el.setAttribute('data-truncate-tip', '');
    },
    { passive: true }
  );
  // Long-press: the popup, until the finger lifts.
  let timer = null;
  let start = null;
  const cancel = () => {
    clearTimeout(timer);
    timer = null;
  };
  doc.addEventListener(
    'touchstart',
    (e) => {
      cancel();
      const t = e.touches[0];
      const hit = t && e.touches.length === 1 ? cutOff(e.target) : null;
      if (!hit) return;
      start = { x: t.clientX, y: t.clientY };
      timer = setTimeout(() => showPopup(hit.text, start.x, start.y), LONG_PRESS_MS);
    },
    { passive: true }
  );
  doc.addEventListener(
    'touchmove',
    (e) => {
      const t = e.touches[0];
      if (start && t && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel();
    },
    { passive: true }
  );
  const end = () => {
    cancel();
    hidePopup();
  };
  doc.addEventListener('touchend', end, { passive: true });
  doc.addEventListener('touchcancel', end, { passive: true });
  window.addEventListener('scroll', end, { passive: true, capture: true });
}
