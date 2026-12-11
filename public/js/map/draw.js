// Lightweight drawing tool for Leaflet: polyline (LF), polygon (SF), count (EA) and ruler.
/* global L */
import { lineLengthFt, polygonAreaSf } from '../estimate.js';

const STYLE = { color: '#ddf47b', weight: 3, opacity: 1, dashArray: '6 6' };

export class DrawTool {
  constructor(map, { onFinish, onLive, onCancel, snapPoints, lengthFt, areaSf }) {
    this.lengthFt = lengthFt || lineLengthFt;
    this.areaSf = areaSf || (ring => polygonAreaSf([ring]));
    this.map = map;
    this.onFinish = onFinish;
    this.onLive = onLive || (() => {});
    this.onCancel = onCancel || (() => {});
    this.snapPoints = snapPoints || (() => []);
    this.mode = null;
    this.pts = [];
    this.layer = L.layerGroup().addTo(map);
    this._click = this._click.bind(this);
    this._move = this._move.bind(this);
    this._dbl = this._dbl.bind(this);
    this._key = this._key.bind(this);
    this.shift = false;
  }

  start(mode, color = '#ddf47b') {
    this.cancel(true);
    this.mode = mode;
    this.color = color;
    this.map.getContainer().classList.add('drawing');
    this.map.doubleClickZoom.disable();
    this.map.on('click', this._click);
    this.map.on('mousemove', this._move);
    this.map.on('dblclick', this._dbl);
    document.addEventListener('keydown', this._key, true);
    document.addEventListener('keyup', this._key, true);
    this.onLive(this.readout());
  }

  get active() { return !!this.mode; }

  stop() {
    this.map.getContainer().classList.remove('drawing');
    this.map.doubleClickZoom.enable();
    this.map.off('click', this._click);
    this.map.off('mousemove', this._move);
    this.map.off('dblclick', this._dbl);
    document.removeEventListener('keydown', this._key, true);
    document.removeEventListener('keyup', this._key, true);
    this.layer.clearLayers();
    this.pts = [];
    this.cursor = null;
    this.mode = null;
  }

  cancel(silent) {
    const was = this.mode;
    this.stop();
    if (was && !silent) this.onCancel();
  }

  finish() {
    if (!this.mode) return;
    const mode = this.mode, pts = this.pts.slice();
    if (mode === 'line' || mode === 'ruler') {
      if (pts.length < 2) return;
      const geometry = { type: 'LineString', coordinates: pts.map(p => [p.lng, p.lat]) };
      if (mode === 'ruler') { this.pts = []; this._redraw(); this.onFinish({ mode, geometry, ruler: true }); return; }
      this.pts = []; this._redraw();
      this.onFinish({ mode, geometry });
    } else if (mode === 'area') {
      if (pts.length < 3) return;
      const ring = pts.map(p => [p.lng, p.lat]);
      ring.push(ring[0]);
      this.pts = []; this._redraw();
      this.onFinish({ mode, geometry: { type: 'Polygon', coordinates: [ring] } });
    }
    this.onLive(this.readout());
  }

  undo() { this.pts.pop(); this._redraw(); this.onLive(this.readout()); }

  readout() {
    const pts = this.cursor ? [...this.pts, this.cursor] : this.pts;
    const c = pts.map(p => [p.lng, p.lat]);
    if (this.mode === 'area') {
      if (c.length < 3) return { text: c.length ? `${Math.round(this.lengthFt(c))} ft` : '', points: this.pts.length };
      return { text: `${Math.round(this.areaSf([...c, c[0]])).toLocaleString()} SF`, points: this.pts.length };
    }
    if (this.mode === 'line' || this.mode === 'ruler') {
      const total = this.lengthFt(c);
      const seg = c.length >= 2 ? this.lengthFt(c.slice(-2)) : 0;
      return { text: c.length >= 2 ? `${Math.round(total).toLocaleString()} LF${pts.length > 2 ? ` · seg ${Math.round(seg)}'` : ''}` : '', points: this.pts.length };
    }
    return { text: '', points: 0 };
  }

  _snap(latlng, origin) {
    const map = this.map;
    const p = map.latLngToContainerPoint(latlng);
    // vertex snap (10px)
    let best = null, bestD = 10;
    for (const s of [...this.snapPoints(), ...this.pts.slice(0, 1)]) {
      const sp = map.latLngToContainerPoint(s);
      const d = sp.distanceTo(p);
      if (d < bestD) { bestD = d; best = s; }
    }
    if (best) return L.latLng(best.lat, best.lng);
    // shift = constrain to 0/45/90°
    if (this.shift && origin) {
      const o = map.latLngToContainerPoint(origin);
      const dx = p.x - o.x, dy = p.y - o.y;
      const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(dx, dy);
      return map.containerPointToLatLng(L.point(o.x + Math.cos(ang) * len, o.y + Math.sin(ang) * len));
    }
    return latlng;
  }

  _click(e) {
    if (this.mode === 'count') {
      this.onFinish({ mode: 'count', geometry: { type: 'Point', coordinates: [e.latlng.lng, e.latlng.lat] } });
      return;
    }
    // ignore the second click of a double-click (handled by _dbl)
    if (e.originalEvent.detail > 1) return;
    const ll = this._snap(e.latlng, this.pts[this.pts.length - 1]);
    // clicking the first point closes a polygon
    if (this.mode === 'area' && this.pts.length >= 3 && ll.equals(this.pts[0])) { this.finish(); return; }
    this.pts.push(ll);
    this._redraw();
    this.onLive(this.readout());
  }

  _dbl(e) {
    L.DomEvent.stop(e);
    if (this.mode === 'count') return;
    this.finish();
  }

  _move(e) {
    if (this.mode === 'count') return;
    this.cursor = this._snap(e.latlng, this.pts[this.pts.length - 1]);
    this._redraw();
    this.onLive(this.readout());
  }

  _key(e) {
    if (e.type === 'keyup') { if (e.key === 'Shift') this.shift = false; return; }
    if (e.key === 'Shift') { this.shift = true; return; }
    const t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
    if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); this.finish(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (this.pts.length) { this.pts = []; this._redraw(); this.onLive(this.readout()); } else this.cancel(); }
    else if (e.key === 'Backspace' || (e.key === 'z' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); e.stopPropagation(); this.undo(); }
  }

  _redraw() {
    this.layer.clearLayers();
    if (!this.mode || this.mode === 'count') return;
    const style = { ...STYLE, color: this.color };
    const pts = this.cursor && this.pts.length ? [...this.pts, this.cursor] : this.pts;
    if (this.mode === 'area' && pts.length >= 3) {
      L.polygon(pts, { ...style, fillColor: this.color, fillOpacity: .18, interactive: false }).addTo(this.layer);
    } else if (pts.length >= 2) {
      L.polyline(pts, { ...style, interactive: false }).addTo(this.layer);
    }
    this.pts.forEach((p, i) => L.circleMarker(p, { radius: i === 0 ? 5 : 4, color: '#171e23', weight: 2, fillColor: this.color, fillOpacity: 1, interactive: false }).addTo(this.layer));
  }
}
