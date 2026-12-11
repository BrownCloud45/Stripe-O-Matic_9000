// Plan / map markup: pen, highlighter, line, arrow, rectangle, ellipse, revision cloud and text.
// Markups are notes only — they are never counted, measured or priced.
/* global L */

export const MARKUP_TOOLS = [
  { id: 'select', label: 'Select / move markups', icon: 'pointer' },
  { id: 'pen', label: 'Pen (freehand)', icon: 'pen' },
  { id: 'hl', label: 'Highlighter', icon: 'highlighter' },
  { id: 'line', label: 'Line', icon: 'line' },
  { id: 'arrow', label: 'Arrow', icon: 'arrow' },
  { id: 'rect', label: 'Rectangle', icon: 'rect' },
  { id: 'ellipse', label: 'Ellipse', icon: 'ellipse' },
  { id: 'cloud', label: 'Revision cloud', icon: 'cloud' },
  { id: 'text', label: 'Text', icon: 'text' },
];
export const MARKUP_COLORS = ['#e53935', '#1e6fff', '#12a150', '#ff8c1a', '#8e44ad', '#111111', '#ffd400'];
export const MARKUP_WIDTHS = [2, 4, 7];

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class Markup {
  /**
   * @param map Leaflet map
   * @param o.list()   → the project's markup array (mutated in place)
   * @param o.toLL / o.fromLL  stored coordinate ⇄ LatLng (lng/lat on the map, PDF points on a plan sheet)
   * @param o.inView(m) → whether a markup belongs to the current map / sheet
   * @param o.stamp()   → { sheet?, by } added to new markups
   * @param o.onChange() after any edit (save)
   * @param o.askText(initial) → Promise<{text,size}|null>
   */
  constructor(map, o) {
    Object.assign(this, o);
    this.map = map;
    map.createPane('markupPane').style.zIndex = 450;
    map.createPane('markupText').style.zIndex = 460;
    this.group = L.layerGroup().addTo(map);
    this.preview = L.layerGroup().addTo(map);
    this.mode = null;
    this.color = MARKUP_COLORS[0];
    this.width = MARKUP_WIDTHS[1];
    this.visible = true;
    this.selectedId = null;
    this.undoStack = [];
    this._down = this._down.bind(this);
    this._move = this._move.bind(this);
    this._up = this._up.bind(this);
    this._key = this._key.bind(this);
    map.on('zoomend', () => this.render());
  }

  get active() { return !!this.mode; }

  start(mode) {
    if (!this.mode) {
      this.map.on('mousedown', this._down);
      document.addEventListener('keydown', this._key, true);
    }
    this.mode = mode;
    if (mode !== 'select') this.selectedId = null;
    this.map.getContainer().classList.toggle('markup-draw', mode !== 'select');
    this.map.getContainer().classList.toggle('markup-select', mode === 'select');
    if (!this.visible) this.visible = true;
    this.render();
  }

  stop() {
    if (!this.mode) return;
    this.mode = null;
    this.selectedId = null;
    this.map.off('mousedown', this._down);
    document.removeEventListener('keydown', this._key, true);
    this.map.getContainer().classList.remove('markup-draw', 'markup-select');
    this.preview.clearLayers();
    this.render();
  }

  setVisible(v) { this.visible = v; this.render(); }
  selected() { return this.list().find(m => m.id === this.selectedId) || null; }
  snapshot() { this.undoStack.push(JSON.stringify(this.list())); if (this.undoStack.length > 60) this.undoStack.shift(); }
  undo() {
    const prev = this.undoStack.pop();
    if (prev === undefined) return false;
    const arr = this.list();
    arr.splice(0, arr.length, ...JSON.parse(prev));
    this.selectedId = null;
    this.render(); this.onChange();
    return true;
  }
  setStyle({ color, width }) {
    if (color) this.color = color;
    if (width) this.width = width;
    const m = this.selected();
    if (m) { this.snapshot(); if (color) m.color = color; if (width && m.kind !== 'text') m.width = width; this.render(); this.onChange(); }
  }
  remove(id = this.selectedId) {
    const arr = this.list(), i = arr.findIndex(m => m.id === id);
    if (i < 0) return;
    this.snapshot();
    arr.splice(i, 1);
    if (this.selectedId === id) this.selectedId = null;
    this.render(); this.onChange();
  }
  clearView() {
    const arr = this.list();
    const keep = arr.filter(m => !this.inView(m));
    if (keep.length === arr.length) return 0;
    this.snapshot();
    const n = arr.length - keep.length;
    arr.splice(0, arr.length, ...keep);
    this.selectedId = null;
    this.render(); this.onChange();
    return n;
  }

  // ---------- rendering ----------
  scale(m) { return Math.pow(2, this.map.getZoom() - (m.zoom ?? this.map.getZoom())); }
  cp(c) { return this.map.latLngToContainerPoint(this.toLL(c)); }
  ll(p) { return this.map.containerPointToLatLng(p); }

  layersFor(m, { ghost = false } = {}) {
    const s = this.scale(m);
    const weight = clamp((m.width || 3) * s, .75, 80);
    const sel = m.id === this.selectedId;
    const base = { pane: 'markupPane', color: m.color, weight, opacity: m.kind === 'hl' ? .38 : 1, lineCap: m.kind === 'hl' ? 'butt' : 'round', lineJoin: 'round', fill: false, interactive: !ghost, className: 'mk' + (sel ? ' mk-sel' : '') };
    const out = [];
    const pts = m.pts || [];
    if (m.kind === 'text') {
      const size = clamp((m.size || 16) * s, 5, 240);
      out.push(L.marker(this.toLL(pts[0]), {
        pane: 'markupText', interactive: !ghost, keyboard: false,
        icon: L.divIcon({ className: '', iconSize: null, iconAnchor: [0, 0], html: `<div class="mk-text${sel ? ' mk-sel' : ''}" style="color:${m.color};font-size:${size.toFixed(1)}px">${escHtml(m.text || '')}</div>` }),
      }));
      return out;
    }
    if (m.kind === 'pen' || m.kind === 'hl' || m.kind === 'line') {
      out.push(L.polyline(pts.map(c => this.toLL(c)), base));
    } else if (m.kind === 'arrow') {
      const a = this.cp(pts[0]), b = this.cp(pts[1]);
      out.push(L.polyline([this.toLL(pts[0]), this.toLL(pts[1])], base));
      const ang = Math.atan2(b.y - a.y, b.x - a.x), len = Math.min(Math.max(10, weight * 4.5), a.distanceTo(b) * .6 || 10);
      const wing = t => L.point(b.x - len * Math.cos(ang + t), b.y - len * Math.sin(ang + t));
      out.push(L.polygon([this.ll(wing(.42)), this.ll(b), this.ll(wing(-.42))], { ...base, fill: true, fillColor: m.color, fillOpacity: 1 }));
    } else if (m.kind === 'rect') {
      const [[x1, y1], [x2, y2]] = pts;
      out.push(L.polygon([[x1, y1], [x2, y1], [x2, y2], [x1, y2]].map(c => this.toLL(c)), base));
    } else if (m.kind === 'ellipse') {
      const a = this.cp(pts[0]), b = this.cp(pts[1]);
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
      const ring = [];
      for (let i = 0; i < 72; i++) { const t = i / 72 * Math.PI * 2; ring.push(this.ll(L.point(cx + rx * Math.cos(t), cy + ry * Math.sin(t)))); }
      out.push(L.polygon(ring, base));
    } else if (m.kind === 'cloud') {
      out.push(L.polyline(this.cloudPath(this.cp(pts[0]), this.cp(pts[1]), Math.max(6, 9 * s)).map(p => this.ll(p)), base));
    }
    // a wide invisible hit line makes thin markups easy to click
    if (!ghost && out[0] && m.kind !== 'hl') {
      const f = out[0], hit = { pane: 'markupPane', weight: Math.max(14, weight + 10), opacity: 0, fill: false, interactive: true, className: 'mk-hit' };
      out.push(f instanceof L.Polygon ? L.polygon(f.getLatLngs(), hit) : L.polyline(f.getLatLngs(), hit));
    }
    return out;
  }

  cloudPath(a, b, r) {
    const x1 = Math.min(a.x, b.x), x2 = Math.max(a.x, b.x), y1 = Math.min(a.y, b.y), y2 = Math.max(a.y, b.y);
    const corners = [L.point(x1, y1), L.point(x2, y1), L.point(x2, y2), L.point(x1, y2), L.point(x1, y1)];
    const out = [];
    for (let i = 0; i < 4; i++) {
      const p = corners[i], q = corners[i + 1], len = p.distanceTo(q);
      const n = Math.max(1, Math.round(len / (r * 2)));
      const dx = (q.x - p.x) / n, dy = (q.y - p.y) / n;
      const nx = dy / (len / n || 1), ny = -dx / (len / n || 1); // outward normal (clockwise rectangle)
      for (let k = 0; k < n; k++) {
        const sx = p.x + dx * k, sy = p.y + dy * k;
        for (let j = 0; j <= 8; j++) {
          const t = j / 8, bulge = Math.sin(t * Math.PI) * r * .9;
          out.push(L.point(sx + dx * t + nx * bulge, sy + dy * t + ny * bulge));
        }
      }
    }
    return out;
  }

  render() {
    this.group.clearLayers();
    if (!this.visible) return;
    for (const m of this.list()) {
      if (!this.inView(m)) continue;
      for (const l of this.layersFor(m)) {
        l.on('mousedown', e => this._layerDown(e, m));
        l.on('dblclick', e => { if (this.mode === 'select' && m.kind === 'text') { L.DomEvent.stop(e); this.editText(m); } });
        this.group.addLayer(l);
      }
    }
  }

  async editText(m) {
    const r = await this.askText(m.text, m.size);
    if (!r) return;
    this.snapshot();
    if (!r.text.trim()) { this.remove(m.id); return; }
    m.text = r.text; m.size = r.size; m.zoom = this.map.getZoom();
    this.render(); this.onChange();
  }

  // ---------- pointer ----------
  _layerDown(e, m) {
    if (this.mode !== 'select' || e.originalEvent.button !== 0) return;
    L.DomEvent.stop(e);
    this.selectedId = m.id;
    this.render();
    this.onSelect?.(m);
    // drag to move
    const start = e.containerPoint, orig = JSON.parse(JSON.stringify(m.pts));
    let moved = false;
    const mv = ev => {
      const p = this.map.mouseEventToContainerPoint(ev), d = p.subtract(start);
      if (!moved && Math.hypot(d.x, d.y) < 3) return;
      if (!moved) { moved = true; this.snapshot(); }
      m.pts = orig.map(c => this.fromLL(this.ll(this.cp(c).add(d))));
      this.render();
    };
    const up = () => {
      document.removeEventListener('mousemove', mv);
      document.removeEventListener('mouseup', up);
      if (moved) this.onChange();
    };
    document.addEventListener('mousemove', mv);
    document.addEventListener('mouseup', up);
  }

  _down(e) {
    if (e.originalEvent.button !== 0) return;
    if (this.mode === 'select') {
      if (this.selectedId) { this.selectedId = null; this.render(); this.onSelect?.(null); }
      return;
    }
    L.DomEvent.preventDefault(e.originalEvent);
    if (this.mode === 'text') { this._placeText(e.latlng); return; }
    this.drag = { kind: this.mode, a: e.containerPoint, pts: [e.containerPoint] };
    document.addEventListener('mousemove', this._move);
    document.addEventListener('mouseup', this._up);
  }

  _move(ev) {
    const d = this.drag;
    if (!d) return;
    let p = this.map.mouseEventToContainerPoint(ev);
    if (ev.shiftKey && (d.kind === 'line' || d.kind === 'arrow')) {
      const dx = p.x - d.a.x, dy = p.y - d.a.y, ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(dx, dy);
      p = L.point(d.a.x + Math.cos(ang) * len, d.a.y + Math.sin(ang) * len);
    }
    if (d.kind === 'pen' || d.kind === 'hl') { if (p.distanceTo(d.pts[d.pts.length - 1]) >= 2) d.pts.push(p); }
    else d.pts = [d.a, p];
    this.preview.clearLayers();
    const m = this._fromDrag(d);
    if (m) this.layersFor(m, { ghost: true }).forEach(l => this.preview.addLayer(l));
  }

  _up() {
    document.removeEventListener('mousemove', this._move);
    document.removeEventListener('mouseup', this._up);
    const d = this.drag;
    this.drag = null;
    this.preview.clearLayers();
    if (!d) return;
    const m = this._fromDrag(d);
    if (!m) return;
    const a = d.pts[0], b = d.pts[d.pts.length - 1];
    if (d.kind !== 'pen' && d.kind !== 'hl' && a.distanceTo(b) < 4) return; // a click, not a drag
    if ((d.kind === 'pen' || d.kind === 'hl') && d.pts.length < 2) return;
    this.snapshot();
    m.id = (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2));
    Object.assign(m, this.stamp(), { at: new Date().toISOString() });
    this.list().push(m);
    this.render();
    this.onChange();
  }

  _fromDrag(d) {
    if (d.pts.length < 2) return null;
    const conv = p => this.fromLL(this.ll(p));
    const pts = (d.kind === 'pen' || d.kind === 'hl') ? d.pts.map(conv) : [conv(d.pts[0]), conv(d.pts[d.pts.length - 1])];
    return { kind: d.kind, pts, color: d.kind === 'hl' && this.color === MARKUP_COLORS[0] ? '#ffd400' : this.color, width: d.kind === 'hl' ? 14 : this.width, zoom: this.map.getZoom() };
  }

  async _placeText(latlng) {
    const r = await this.askText('', 16);
    if (!r || !r.text.trim()) return;
    this.snapshot();
    const m = { id: (crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)), kind: 'text', pts: [this.fromLL(latlng)], text: r.text, size: r.size, color: this.color, zoom: this.map.getZoom(), ...this.stamp(), at: new Date().toISOString() };
    this.list().push(m);
    this.render(); this.onChange();
  }

  _key(e) {
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selectedId) { e.preventDefault(); e.stopPropagation(); this.remove(); }
    else if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); e.stopPropagation(); this.undo(); }
    else if (e.key === 'Escape') {
      e.preventDefault(); e.stopPropagation();
      if (this.drag) { this.drag = null; this.preview.clearLayers(); }
      else if (this.selectedId) { this.selectedId = null; this.render(); this.onSelect?.(null); }
      else this.onExit?.();
    }
  }
}

function escHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])).replace(/\n/g, '<br>'); }
