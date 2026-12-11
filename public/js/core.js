// Shared client state, API wrapper and small UI helpers.
export const state = { items: [], settings: null, itemsByCode: {}, me: null };

export async function api(url, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  let body = opts.body;
  if (body && typeof body === 'object' && !(body instanceof Blob) && !(body instanceof ArrayBuffer) && !(body instanceof FormData)) {
    headers['content-type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(url, { ...opts, headers, body });
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json() : await res.text();
  if (res.status === 401 && !url.startsWith('/api/login')) {
    window.dispatchEvent(new Event('signed-out'));
  }
  if (!res.ok) throw Object.assign(new Error(data?.error || res.statusText), { status: res.status });
  return data;
}

export async function loadCore() {
  const [items, settings] = await Promise.all([api('/api/items'), api('/api/settings')]);
  setItems(items);
  state.settings = settings;
}
export function setItems(items) {
  state.items = items;
  state.itemsByCode = Object.fromEntries(items.map(i => [i.code, i]));
}
export async function reloadItems() { setItems(await api('/api/items')); }

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let toastTimer;
export function toast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('error', !!isError);
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), isError ? 6000 : 2800);
}

/** Simple modal. `body` is HTML; resolves with the form values on submit, or null. */
export function modal({ title, body, submitLabel = 'Save', cancelLabel = 'Cancel', wide = false, onOpen }) {
  return new Promise(resolve => {
    const back = document.createElement('div');
    back.className = 'modal-backdrop';
    back.innerHTML = `<form class="modal" style="${wide ? 'width:min(760px,100%)' : ''}">
      <header><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-x>${icon('x')}</button></header>
      <div class="modal-body">${body}</div>
      <footer>${cancelLabel ? `<button type="button" class="btn" data-x>${esc(cancelLabel)}</button>` : ''}
      ${submitLabel ? `<button class="btn primary" type="submit">${esc(submitLabel)}</button>` : ''}</footer></form>`;
    const close = v => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = e => { if (e.key === 'Escape') close(null); };
    back.querySelectorAll('[data-x]').forEach(b => b.addEventListener('click', () => close(null)));
    back.addEventListener('mousedown', e => { if (e.target === back) close(null); });
    back.querySelector('form').addEventListener('submit', e => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const out = {};
      for (const [k, v] of fd.entries()) out[k] = v;
      e.target.querySelectorAll('input[type=checkbox][name]').forEach(cb => (out[cb.name] = cb.checked));
      out.__form = e.target;
      close(out);
    });
    document.addEventListener('keydown', onKey);
    document.body.appendChild(back);
    const first = back.querySelector('input:not([type=hidden]),select,textarea');
    if (first) setTimeout(() => first.focus(), 30);
    onOpen?.(back.querySelector('form'), close);
  });
}

export async function confirmDialog(title, text, label = 'Delete') {
  const r = await modal({ title, body: `<p style="margin:0;color:var(--muted)">${esc(text)}</p>`, submitLabel: label });
  return !!r;
}

const ICONS = {
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
  pointer: '<path d="M5 3l13 7-6 1.5L9 18z"/>',
  line: '<circle cx="5" cy="19" r="2"/><circle cx="19" cy="5" r="2"/><path d="M6.5 17.5 17.5 6.5"/>',
  area: '<path d="M4 7l6-3 10 4-2 11-12-2z"/>',
  count: '<circle cx="12" cy="10" r="3"/><path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/>',
  ruler: '<path d="M3 17 17 3l4 4L7 21z"/><path d="m7 13 2 2M10 10l2 2M13 7l2 2"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  download: '<path d="M12 4v12M7 11l5 5 5-5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M5 7l1 13h12l1-13M9 7V4h6v3"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  map: '<path d="m9 4-6 2v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  printer: '<path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="1"/><path d="M6 14h12v7H6z"/>',
  arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  chevDown: '<path d="m6 9 6 6 6-6"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15.5" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  crosshair: '<circle cx="12" cy="12" r="8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  pen: '<path d="M16 3l5 5-11 11H5v-5z"/><path d="M13 6l5 5"/>',
  highlighter: '<path d="m9 11 6 6M14 4l6 6-8 8H6v-6z"/><path d="M3 21h8"/>',
  arrow: '<path d="M5 19 19 5M10 5h9v9"/>',
  rect: '<rect x="4" y="6" width="16" height="12" rx="1"/>',
  ellipse: '<ellipse cx="12" cy="12" rx="9" ry="6.5"/>',
  cloud: '<path d="M7 18a4 4 0 0 1-.6-7.95A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9z"/>',
  text: '<path d="M5 6V4h14v2M12 4v16M9 20h6"/>',
  markup: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 20h6" />',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
};
export function icon(name, cls = '') { return `<svg viewBox="0 0 24 24" class="ico ${cls}">${ICONS[name] || ''}</svg>`; }

export const CATEGORY_COLORS = {
  Striping: '#ffffff', Markings: '#ffffff', RPMs: '#ffc94d', Signs: '#ff8a5b',
  'Layout & Removals': '#b9c4ff', 'Traffic Control': '#ff6b9a', Other: '#7fd1ff',
};
export const PAINT_COLORS = { white: '#ffffff', yellow: '#ffd23f', red: '#ff3b30', blue: '#2f7fff', green: '#2ecc5f', black: '#111111', orange: '#ff8c1a' };
/** Drawing color for an item: its paint color (name or #hex), else its category color. */
export function itemColor(item) {
  const c = String(item?.color || '').trim().toLowerCase();
  if (PAINT_COLORS[c]) return PAINT_COLORS[c];
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/.test(c)) return c;
  return CATEGORY_COLORS[item?.category] || '#7fd1ff';
}
export function itemIconUrl(item) {
  if (!item?.icon) return '';
  const v = String(item.icon).split('?')[1] || '';
  return `/api/items/${encodeURIComponent(item.id)}/icon.svg${v ? '?' + v : ''}`;
}

export function debounce(fn, ms) {
  let t;
  const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  d.flush = (...a) => { clearTimeout(t); return fn(...a); };
  return d;
}

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2) + Date.now().toString(36));

export function download(name, content, type = 'application/octet-stream') {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
}

// ---------- per-user preferences (stored on the server with the user account) ----------
const PREF_DEFAULTS = { rightButton: 'pan', leftButton: 'draw', zoomSpeed: 0.5, itemHotkeys: {} };
export function prefs() {
  return { ...PREF_DEFAULTS, ...(state.me?.prefs || {}), estimator: state.me?.initials || '' };
}
export function setPrefs(patch) {
  const { estimator, ...rest } = patch;
  if (state.me) state.me.prefs = { ...(state.me.prefs || {}), ...rest };
  window.dispatchEvent(new CustomEvent('prefs-changed', { detail: prefs() }));
  api('/api/me/prefs', { method: 'PUT', body: rest }).catch(e => toast('Could not save preferences: ' + e.message, true));
  return prefs();
}
export const isAdmin = () => state.me?.role === 'admin';

// ---------- per-user item hotkeys (take-off + plans) ----------
// Stored as prefs.itemHotkeys = { "1": "D.22", "Shift+D": "D.38", "F2": "..." }.
/** Keys reserved by the drawing tools (bare letter only — Shift+letter is free). */
export const TOOL_HOTKEYS = ['V', 'L', 'A', 'C', 'M', 'K'];
/** Normalised hotkey for a keydown: letters, digits (top row or numpad) and F1–F12, optionally with Shift. */
export function hotkeyFromEvent(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  const c = e.code || '';
  let base = null;
  if (/^Key[A-Z]$/.test(c)) base = c.slice(3);
  else if (/^(Digit|Numpad)[0-9]$/.test(c)) base = c.slice(-1);
  else if (/^F([1-9]|1[0-2])$/.test(c)) base = c;
  if (!base) return null;
  return (e.shiftKey ? 'Shift+' : '') + base;
}
export function hotkeyProblem(k) {
  if (!k) return 'Use a letter, a number or F1–F12, with or without Shift.';
  if (TOOL_HOTKEYS.includes(k)) return `${k} is a drawing-tool key. Use Shift+${k}, a number or an F-key instead.`;
  return '';
}
export const itemHotkeys = () => prefs().itemHotkeys || {};
export function hotkeyForItem(code) { const hk = itemHotkeys(); return Object.keys(hk).find(k => hk[k] === code) || ''; }
/** Give `code` the hotkey `key` (null/'' removes it). A key already used by another item moves to this one. */
export function setItemHotkey(code, key) {
  const hk = { ...itemHotkeys() };
  for (const k of Object.keys(hk)) if (hk[k] === code) delete hk[k];
  if (key) hk[key] = code;
  return setPrefs({ itemHotkeys: hk });
}
export const hotkeyBadge = k => (k ? `<span class="hk" title="Hotkey ${esc(k)}">${esc(k.replace('Shift+', '⇧'))}</span>` : '');

/** The project the user is working on — shown in the banner on every page. */
export function currentProjectId() { try { return localStorage.getItem('currentProject') || sessionStorage.getItem('lastProject') || ''; } catch { return ''; } }
export function setCurrentProject(id) {
  try { if (id) { localStorage.setItem('currentProject', id); sessionStorage.setItem('lastProject', id); } else { localStorage.removeItem('currentProject'); sessionStorage.removeItem('lastProject'); } } catch {}
  window.dispatchEvent(new CustomEvent('current-project', { detail: id || '' }));
}

export async function openPreferences() {
  const p = prefs();
  const me = state.me || {};
  const hk = { ...(p.itemHotkeys || {}) };
  const radio = (name, value, label, help) => `<label class="pref-opt"><input type="radio" name="${name}" value="${value}" ${p[name] === value ? 'checked' : ''}><span><b>${label}</b><small>${help}</small></span></label>`;
  const r = await modal({
    title: 'Preferences',
    body: `<div class="acct-row"><span class="avatar big">${esc(me.initials || me.username?.slice(0, 2).toUpperCase() || '?')}</span>
        <div style="flex:1"><b>${esc(me.name || me.username)}</b><div class="muted" style="font-size:12px">Signed in as <span class="mono">${esc(me.username)}</span>${me.role === 'admin' ? ' · Administrator' : ''}${me.initials ? ` · quote log ${esc(me.initials)}` : ''}</div></div>
        <button type="button" class="btn sm" data-pw>Change password</button>
        <button type="button" class="btn sm" data-signout>Sign out</button></div>
      <div class="field"><span class="field-label">Left mouse button</span>
        ${radio('leftButton', 'draw', 'Draw only', 'Clicks add points. Pan with the middle button.')}
        ${radio('leftButton', 'drawPan', 'Draw and pan', 'Clicks add points; click-and-drag pans. Middle button also pans.')}</div>
      <div class="field"><span class="field-label">Right mouse button</span>
        ${radio('rightButton', 'pan', 'Pan', 'Right-drag pans. While drawing, a right-click finishes the line or area; otherwise it opens the menu.')}
        ${radio('rightButton', 'finish', 'Finish measurement', 'Right-click finishes the line or area you are drawing. Press and hold to open the menu.')}</div>
      <div class="field"><span class="field-label">Zoom speed <span class="mono muted" id="zs-val">${Number(p.zoomSpeed).toFixed(2)}</span> <span class="muted" style="font-weight:400">levels per wheel click</span></span>
        <input type="range" name="zoomSpeed" min="0.1" max="1" step="0.05" value="${p.zoomSpeed}" style="accent-color:var(--ink-900)">
        <span class="help-text">Shift + wheel zooms at a quarter of this speed.</span></div>
      <div class="field"><span class="field-label">Item hotkeys</span>
        <div id="hk-list" class="hk-list"></div>
        <span class="help-text">Assign in Take-off or Plans: right-click a detail in the item list (or hover a search result and press Shift+Enter) → <b>Assign hotkey</b>. Pressing the key picks that item and starts drawing it.</span></div>`,
    submitLabel: 'Save preferences',
    onOpen: (form, close) => {
      const list = form.querySelector('#hk-list');
      const paint = () => {
        const rows = Object.entries(hk).sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }));
        list.innerHTML = rows.length ? rows.map(([k, code]) => `<div class="hk-row">${hotkeyBadge(k)}<span class="mono">${esc(code)}</span><span class="muted">${esc(state.itemsByCode?.[code]?.name || 'not in catalog')}</span><button type="button" class="icon-btn" data-hk-del="${esc(k)}" title="Remove hotkey">${icon('x')}</button></div>`).join('')
          : '<div class="muted" style="font-size:12px">No hotkeys assigned yet.</div>';
      };
      paint();
      list.addEventListener('click', e => { const b = e.target.closest('[data-hk-del]'); if (b) { delete hk[b.dataset.hkDel]; paint(); } });
      form.querySelector('input[name=zoomSpeed]').addEventListener('input', e => (form.querySelector('#zs-val').textContent = Number(e.target.value).toFixed(2)));
      form.querySelector('[data-signout]').addEventListener('click', async () => { close(null); await signOut(); });
      form.querySelector('[data-pw]').addEventListener('click', () => { close(null); changePassword(); });
    },
  });
  if (!r) return null;
  return setPrefs({ leftButton: r.leftButton, rightButton: r.rightButton, zoomSpeed: Number(r.zoomSpeed), itemHotkeys: hk });
}

export async function changePassword(forced = false) {
  const r = await modal({
    title: forced ? 'Choose a new password' : 'Change password',
    body: `${forced ? '<p class="muted" style="margin:0">You are using the temporary password. Pick your own now.</p>' : ''}
      <div class="field"><label>Current password</label><input class="input" type="password" name="current" required autocomplete="current-password"></div>
      <div class="field"><label>New password</label><input class="input" type="password" name="next" required minlength="6" autocomplete="new-password"></div>
      <div class="field"><label>Repeat new password</label><input class="input" type="password" name="again" required minlength="6" autocomplete="new-password"></div>`,
    submitLabel: 'Change password',
    cancelLabel: forced ? 'Later' : 'Cancel',
  });
  if (!r) return;
  if (r.next !== r.again) { toast('The new passwords do not match.', true); return changePassword(forced); }
  try { await api('/api/me/password', { method: 'PUT', body: { current: r.current, next: r.next } }); toast('Password changed'); }
  catch (e) { toast(e.message, true); }
}

export async function signOut() {
  try { await api('/api/logout', { method: 'POST' }); } catch {}
  state.me = null;
  window.dispatchEvent(new Event('signed-out'));
}
