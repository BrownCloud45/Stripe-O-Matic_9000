// Custom map navigation: middle-mouse panning and wheel zoom with a fine (Shift) mode.
/* global L */

/** Pan only with the middle mouse button; the left button is reserved for selecting and drawing. */
export function middleButtonPan(map) {
  map.dragging.disable();
  const el = map.getContainer();
  let last = null;
  const down = e => {
    if (e.button !== 1) return;
    e.preventDefault(); // stop browser autoscroll / Linux paste
    last = { x: e.clientX, y: e.clientY };
    el.classList.add('panning');
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const move = e => {
    if (!last) return;
    const dx = e.clientX - last.x, dy = e.clientY - last.y;
    last = { x: e.clientX, y: e.clientY };
    if (dx || dy) map.panBy([-dx, -dy], { animate: false });
  };
  const up = () => {
    if (!last) return;
    last = null;
    el.classList.remove('panning');
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    map.fire('moveend');
  };
  const block = e => { if (e.button === 1) e.preventDefault(); };
  el.addEventListener('mousedown', down);
  el.addEventListener('auxclick', block);
  return () => { up(); el.removeEventListener('mousedown', down); el.removeEventListener('auxclick', block); };
}

/**
 * Mouse-wheel zoom around the cursor: one zoom level per notch, or `fineStep` levels with Shift held.
 * Requires the map to be created with zoomSnap: 0 so fractional levels are allowed.
 */
export function wheelZoom(map, { step = 1, fineStep = 0.2, onZoom } = {}) {
  const val = v => (typeof v === 'function' ? v() : v);
  map.scrollWheelZoom.disable();
  const el = map.getContainer();
  let acc = 0, timer = null, pending = null;
  const apply = () => {
    timer = null;
    if (!pending) return;
    const { latlng, delta } = pending;
    pending = null;
    const target = Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), Math.round((map.getZoom() + delta) * 100) / 100));
    if (target !== map.getZoom()) map.setZoomAround(latlng, target, { animate: false });
    onZoom?.(target);
  };
  const wheel = e => {
    e.preventDefault();
    // Shift+wheel is reported as horizontal scroll by many browsers — use whichever axis moved.
    let d = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (e.deltaMode === 1) d *= 33; else if (e.deltaMode === 2) d *= 300;
    acc += d;
    const notch = 80; // ≈ one mouse-wheel click; trackpads accumulate
    if (Math.abs(acc) < notch && Math.abs(d) < notch) return;
    const notches = Math.sign(acc) * Math.max(1, Math.round(Math.abs(acc) / notch));
    acc = 0;
    const s = e.shiftKey ? val(fineStep) : val(step);
    const latlng = map.mouseEventToLatLng(e);
    pending = { latlng, delta: (pending?.delta || 0) - notches * s };
    if (!timer) timer = setTimeout(apply, 16);
  };
  el.addEventListener('wheel', wheel, { passive: false });
  return () => el.removeEventListener('wheel', wheel);
}

/**
 * Right mouse button behaviour.
 *  mode 'pan'    – right-drag pans; a right-click without dragging calls onFinish while a measurement
 *                  is in progress (isDrawing() true), otherwise onMenu.
 *  mode 'finish' – a quick right-click calls onFinish; press-and-hold (≥ holdMs) calls onMenu.
 * Presses that start on an element matching `ignore` (e.g. vertex handles) are left alone.
 */
export function rightButton(map, { getMode, onFinish, onMenu, isDrawing = () => false, ignore = '.vtx', holdMs = 450 }) {
  const el = map.getContainer();
  let st = null;
  const blockMenu = e => e.preventDefault(); // never show the browser menu on the map
  const down = e => {
    if (e.button !== 2 || e.target.closest(ignore)) return;
    e.preventDefault();
    st = { x: e.clientX, y: e.clientY, lastX: e.clientX, lastY: e.clientY, target: e.target, moved: false, done: false, mode: getMode() };
    if (st.mode === 'finish') {
      st.timer = setTimeout(() => {
        if (st && !st.moved) { st.done = true; onMenu({ clientX: st.x, clientY: st.y, target: st.target }); }
      }, holdMs);
    }
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
  };
  const move = e => {
    if (!st) return;
    if (Math.hypot(e.clientX - st.x, e.clientY - st.y) > 4) st.moved = true;
    if (st.mode === 'pan' && st.moved) {
      el.classList.add('panning');
      map.panBy([st.lastX - e.clientX, st.lastY - e.clientY], { animate: false });
    }
    st.lastX = e.clientX; st.lastY = e.clientY;
  };
  const up = e => {
    if (!st || e.button !== 2) return;
    clearTimeout(st.timer);
    const s = st; st = null;
    el.classList.remove('panning');
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
    if (s.mode === 'pan') {
      if (s.moved) map.fire('moveend');
      else if (isDrawing()) onFinish({ clientX: s.x, clientY: s.y, target: s.target });
      else onMenu({ clientX: s.x, clientY: s.y, target: s.target });
    } else if (!s.done && !s.moved) {
      onFinish({ clientX: s.x, clientY: s.y, target: s.target });
    }
  };
  el.addEventListener('mousedown', down);
  el.addEventListener('contextmenu', blockMenu);
  return () => { el.removeEventListener('mousedown', down); el.removeEventListener('contextmenu', blockMenu); };
}
