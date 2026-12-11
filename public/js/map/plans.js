// PDF plan sheets inside the Leaflet map.
// A sheet is placed near 0°,0° where Web Mercator is linear to within 1e-8, so the existing drawing
// tools work unchanged. Measurements on a sheet store coordinates in PDF points (1/72 inch of paper,
// y down) and are converted to/from map lat/lng with K.
/* global L */

export const K = 1e-5; // degrees per PDF point
export const ptToLatLng = c => L.latLng(-c[1] * K, c[0] * K);
export const latLngToPt = ll => [ll.lng / K, -ll.lat / K];
export const pageBounds = (w, h) => L.latLngBounds([[-h * K, 0], [0, w * K]]);

let pdfjsLib = null;
async function pdfjs() {
  if (!pdfjsLib) {
    pdfjsLib = await import('/vendor/pdfjs/pdf.min.mjs');
    pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  }
  return pdfjsLib;
}

const docs = new Map();
export async function openPdf(url) {
  if (!docs.has(url)) {
    const lib = await pdfjs();
    docs.set(url, lib.getDocument({ url, withCredentials: true }).promise.catch(e => { docs.delete(url); throw e; }));
  }
  return docs.get(url);
}
export function closePdfs() {
  for (const p of docs.values()) p.then(d => d.destroy()).catch(() => {});
  docs.clear();
}

/** Page count, sizes (pt, rotation applied) and printed page labels for a freshly uploaded PDF. */
export async function describePdf(url) {
  const doc = await openPdf(url);
  let labels = null;
  try { labels = await doc.getPageLabels(); } catch {}
  const pages = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    pages.push({ n, label: labels?.[n - 1] || `Sheet ${n}`, w: Math.round(vp.width * 100) / 100, h: Math.round(vp.height * 100) / 100, ftPerPt: null, scaleLabel: '' });
  }
  return pages;
}

// ---- rendering queue (pdf.js renders are CPU heavy; keep a few in flight) ----
const queue = [];
let running = 0;
const MAX = 3;
function pump() {
  while (running < MAX && queue.length) {
    const job = queue.shift();
    if (job.cancelled) continue;
    running++;
    job.run(job).finally(() => { running--; pump(); });
  }
}
function enqueue(run) { const job = { run, cancelled: false }; queue.push(job); setTimeout(pump); return job; }

/** Sharp, tiled rendering of one PDF page at any zoom, over a fast low-res preview. */
const PlanTiles = L.GridLayer.extend({
  initialize(page, size, opts) {
    this._page = page;
    this._size = size;
    L.GridLayer.prototype.initialize.call(this, opts);
  },
  createTile(coords, done) {
    const ts = this.getTileSize();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const tile = document.createElement('canvas');
    tile.width = ts.x * dpr; tile.height = ts.y * dpr;
    tile.style.width = ts.x + 'px'; tile.style.height = ts.y + 'px';
    const nwP = coords.scaleBy(ts), seP = nwP.add(ts);
    const [x0, y0] = latLngToPt(this._map.unproject(nwP, coords.z));
    const [x1, y1] = latLngToPt(this._map.unproject(seP, coords.z));
    const { w, h } = this._size;
    if (x1 <= 0 || y1 <= 0 || x0 >= w || y0 >= h) { setTimeout(() => done(null, tile)); return tile; }
    const scale = tile.width / (x1 - x0);
    const job = enqueue(async job => {
      if (job.cancelled) return;
      const ctx = tile.getContext('2d');
      if (!this.options.transparent) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tile.width, tile.height); }
      const viewport = this._page.getViewport({ scale, offsetX: -x0 * scale, offsetY: -y0 * scale });
      try {
        job.task = this._page.render({ canvasContext: ctx, viewport, intent: 'display' });
        await job.task.promise;
        done(null, tile);
      } catch (e) {
        if (e?.name !== 'RenderingCancelledException') done(e, tile);
      }
    });
    tile._job = job;
    return tile;
  },
  _removeTile(key) {
    const t = this._tiles[key];
    if (t?.el?._job) { t.el._job.cancelled = true; try { t.el._job.task?.cancel(); } catch {} }
    L.GridLayer.prototype._removeTile.call(this, key);
  },
});

const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

/**
 * Pre-rendered sheet tiles from the server (Deep Zoom pyramid, 512 px WebP).
 * meta.z is the Leaflet zoom at which one tile pixel = one screen pixel at the deepest level, so each
 * Leaflet tile maps to exactly one pyramid tile: level = z - meta.z + (levels - 1).
 */
const PlanRaster = L.TileLayer.extend({
  initialize(base, meta, opts) {
    this._base = base;
    this._m = meta;
    L.TileLayer.prototype.initialize.call(this, '', opts);
  },
  getTileUrl(c) {
    const m = this._m;
    const lv = c.z - m.z + (m.levels - 1);
    if (lv < 0 || lv >= m.levels) return BLANK;
    const o = 2 ** (c.z - 2); // page corner (0°,0°) in 512 px tile units
    const col = c.x - o, row = c.y - o;
    const f = 2 ** (m.levels - 1 - lv);
    if (col < 0 || row < 0 || col * 512 >= Math.ceil(m.W / f) || row * 512 >= Math.ceil(m.H / f)) return BLANK;
    return `${this._base}/${lv}/${col}_${row}.webp?v=${m.created}`;
  },
  createTile(coords, done) {
    const img = L.TileLayer.prototype.createTile.call(this, coords, done);
    // edge tiles are smaller than 512 px — show them at their real size instead of stretched
    img.addEventListener('load', () => {
      if (img.naturalWidth && (img.naturalWidth < 512 || img.naturalHeight < 512) && img.naturalWidth > 1) {
        img.style.width = img.naturalWidth + 'px';
        img.style.height = img.naturalHeight + 'px';
      }
    });
    return img;
  },
});

/** URLs of the tiles that show a whole sheet at about `px` screen pixels wide — for prefetching. */
export function fitTileUrls(base, m, px = 1600) {
  let lv = m.levels - 1;
  while (lv > 0 && Math.ceil(m.W / 2 ** (m.levels - 1 - lv)) > px) lv--;
  const f = 2 ** (m.levels - 1 - lv);
  const cols = Math.ceil(Math.ceil(m.W / f) / 512), rows = Math.ceil(Math.ceil(m.H / f) / 512);
  const out = [`${base}/0/0_0.webp?v=${m.created}`];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) out.push(`${base}/${lv}/${c}_${r}.webp?v=${m.created}`);
  return out;
}

/**
 * Leaflet layer group for one sheet: white paper + instant preview + crisp tiles.
 * With `raster` ({ base, meta }) the server's pre-rendered pyramid is used, and pdf.js only takes over
 * when zooming past its deepest level. Without it, pdf.js renders everything in the browser.
 */
export async function sheetLayer(url, pageNo, map, raster = null) {
  if (map && !map.getPane('planPaper')) {
    map.createPane('planPaper').style.zIndex = 150; // under tiles (200) and drawings (400)
  }
  const group = L.layerGroup();
  let disposed = false;
  const cleanups = [];
  const dispose = () => { disposed = true; cleanups.forEach(f => f()); };

  if (raster) {
    const m = raster.meta;
    const size = { w: m.w, h: m.h };
    const bounds = pageBounds(size.w, size.h);
    group.addLayer(L.rectangle(bounds, { pane: 'planPaper', stroke: true, color: '#9aa3a0', weight: 1, fillColor: '#ffffff', fillOpacity: 1, interactive: false, className: 'plan-paper' }));
    group.addLayer(L.imageOverlay(`${raster.base}/0/0_0.webp?v=${m.created}`, bounds, { interactive: false, pane: 'planPaper' }));
    group.addLayer(new PlanRaster(raster.base, m, {
      tileSize: 512, minNativeZoom: m.z - (m.levels - 1), maxNativeZoom: m.z, minZoom: 0, maxZoom: 30,
      bounds, keepBuffer: 2, updateWhenZooming: false, zIndex: 1, className: 'plan-raster',
    }));
    // deep zoom: past the pyramid's resolution, switch on vector rendering for razor-sharp linework
    let deep = false;
    const maybeDeep = () => {
      if (deep || disposed || map.getZoom() < m.z + 0.5) return;
      deep = true;
      openPdf(url).then(doc => doc.getPage(pageNo)).then(page => {
        if (disposed) return;
        group.addLayer(new PlanTiles(page, size, { tileSize: 256, maxZoom: 30, minZoom: m.z + 1, keepBuffer: 1, updateWhenZooming: false, bounds, zIndex: 2, transparent: true }));
      }).catch(() => { deep = false; });
    };
    map.on('zoomend', maybeDeep);
    cleanups.push(() => map.off('zoomend', maybeDeep));
    return { group, bounds, size, mode: 'raster', dispose };
  }

  const doc = await openPdf(url);
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale: 1 });
  const size = { w: vp.width, h: vp.height };
  const bounds = pageBounds(size.w, size.h);
  group.addLayer(L.rectangle(bounds, { pane: 'planPaper', stroke: true, color: '#9aa3a0', weight: 1, fillColor: '#ffffff', fillOpacity: 1, interactive: false, className: 'plan-paper' }));
  // low-res preview so the sheet appears instantly while tiles render
  const pv = Math.min(2400 / size.w, 2400 / size.h);
  const c = document.createElement('canvas');
  c.width = Math.round(size.w * pv); c.height = Math.round(size.h * pv);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const preview = L.imageOverlay(BLANK, bounds, { interactive: false, pane: 'planPaper' });
  enqueue(() => page.render({ canvasContext: ctx, viewport: page.getViewport({ scale: pv }) }).promise.then(() => {
    if (!disposed) c.toBlob(b => { if (b) preview.setUrl(URL.createObjectURL(b)); });
  }).catch(() => {}));
  group.addLayer(preview);
  group.addLayer(new PlanTiles(page, size, { tileSize: 256, maxZoom: 30, minZoom: 0, keepBuffer: 1, updateWhenZooming: false, bounds }));
  return { group, bounds, size, mode: 'pdfjs', dispose };
}

// ---- scale presets ----
export const SCALE_PRESETS = [
  { group: 'Engineering', items: [10, 20, 30, 40, 50, 60, 80, 100, 200].map(n => ({ label: `1" = ${n}'`, ftPerPt: n / 72 })) },
  { group: 'Architectural', items: [
    ['1/16" = 1\'-0"', 1 / 16], ['3/32" = 1\'-0"', 3 / 32], ['1/8" = 1\'-0"', 1 / 8], ['3/16" = 1\'-0"', 3 / 16],
    ['1/4" = 1\'-0"', 1 / 4], ['3/8" = 1\'-0"', 3 / 8], ['1/2" = 1\'-0"', 1 / 2], ['1" = 1\'-0"', 1],
  ].map(([label, inch]) => ({ label, ftPerPt: 1 / (inch * 72) })) },
];

/** Parse a length typed by the user: 40, 40', 12'6", 12-6, 12 6, 150.5 → feet. */
export function parseFeet(text) {
  const t = String(text || '').trim().replace(/[′’]/g, "'").replace(/[″”]/g, '"');
  let m = t.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft)?\s*[-\s]?\s*(\d+(?:\.\d+)?)\s*(?:"|in)$/i);
  if (m) return Number(m[1]) + Number(m[2]) / 12;
  m = t.match(/^(\d+(?:\.\d+)?)\s*(?:"|in)$/i);
  if (m) return Number(m[1]) / 12;
  m = t.match(/^(\d+(?:\.\d+)?)\s*(?:'|ft|feet)?$/i);
  if (m) return Number(m[1]);
  return null;
}

export function ptLength(coords) {
  let s = 0;
  for (let i = 1; i < coords.length; i++) s += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
  return s;
}
