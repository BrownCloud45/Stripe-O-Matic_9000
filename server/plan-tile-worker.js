// Worker thread: rasterizes one PDF page with MuPDF and cuts it into a Deep Zoom tile pyramid with sharp.
// Runs off the main thread so the API stays responsive while big plan sets are prepared.
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';

const TILE = 512;
const VERSION = 1;
const K = 1e-5; // degrees per PDF point — must match public/js/map/plans.js

let mupdf, sharp;
try {
  mupdf = await import('mupdf');
  sharp = (await import('sharp')).default;
  sharp.concurrency(Math.max(1, workerData?.threads || 1));
  sharp.cache(false);
  parentPort.postMessage({ type: 'ready' });
} catch (e) {
  parentPort.postMessage({ type: 'unavailable', error: e.message });
}

// Keep the last opened document — pages of one plan set are usually processed back to back.
// Keyed on path + modified time so a plan that had pages added is re-read.
let openPath = null, openDoc = null;
function doc(pdfPath) {
  let key = pdfPath;
  try { key += ':' + fs.statSync(pdfPath).mtimeMs; } catch {}
  if (openPath !== key) {
    try { openDoc?.destroy?.(); } catch {}
    openDoc = mupdf.Document.openDocument(fs.readFileSync(pdfPath), 'application/pdf');
    openPath = key;
  }
  return openDoc;
}

/** Leaflet pixels per PDF point at zoom z (EPSG:3857, 256 px tiles). */
const pxPerPt = z => (256 * 2 ** z * K) / 360;

function pickZoom(w, h, gray) {
  // deepest zoom (≈270 dpi on a 36×24 sheet, ≈540 dpi on 11×17) that keeps the raster a sensible size
  const maxPx = gray ? 140e6 : 90e6;
  for (let z = 21; z >= 12; z--) {
    const W = Math.ceil(w * pxPerPt(z)), H = Math.ceil(h * pxPerPt(z));
    if (W <= 16000 && H <= 16000 && W * H <= maxPx) return z;
  }
  return 12;
}

function isColor(page) {
  const pm = page.toPixmap(mupdf.Matrix.scale(0.2, 0.2), mupdf.ColorSpace.DeviceRGB, false, true);
  const px = pm.getPixels();
  let colored = 0;
  for (let i = 0; i < px.length; i += 3) {
    const r = px[i], g = px[i + 1], b = px[i + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 40) colored++;
  }
  pm.destroy();
  return colored > 20;
}

async function renderPage({ pdfPath, page: n, outDir }) {
  const t0 = Date.now();
  const d = doc(pdfPath);
  const page = d.loadPage(n - 1);
  const [x0, y0, x1, y1] = page.getBounds();
  const w = x1 - x0, h = y1 - y0;
  const color = isColor(page);
  const z = pickZoom(w, h, !color);
  const s = pxPerPt(z);
  const tmp = `${outDir}.tmp-${process.pid}-${Date.now()}`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  const pm = page.toPixmap(mupdf.Matrix.scale(s, s), color ? mupdf.ColorSpace.DeviceRGB : mupdf.ColorSpace.DeviceGray, false, true);
  const W = pm.getWidth(), H = pm.getHeight(), C = pm.getNumberOfComponents();
  const tRender = Date.now() - t0;
  try {
    const raw = { raw: { width: W, height: H, channels: C }, limitInputPixels: false };
    const px = pm.getPixels();
    const enc = img => (color ? img.webp({ quality: 85, effort: 1 }) : img.webp({ lossless: true, effort: 0 }));
    await enc(sharp(px, raw)).tile({ size: TILE, overlap: 0, layout: 'dz', depth: 'onetile' }).toFile(path.join(tmp, 't.dz'));
    await sharp(px, raw).resize({ width: 320, height: 320, fit: 'inside' }).webp({ quality: 80 }).toFile(path.join(tmp, 'thumb.webp'));
  } finally {
    pm.destroy();
    page.destroy?.();
  }
  const levels = fs.readdirSync(path.join(tmp, 't_files')).filter(x => /^\d+$/.test(x)).length;
  const meta = { v: VERSION, page: n, w, h, W, H, z, levels, tile: TILE, color, fmt: 'webp', created: Date.now(), ms: Date.now() - t0, renderMs: tRender };
  fs.writeFileSync(path.join(tmp, 'meta.json'), JSON.stringify(meta));
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.renameSync(tmp, outDir);
  return meta;
}

parentPort.on('message', async job => {
  if (!mupdf) return parentPort.postMessage({ type: 'error', id: job.id, error: 'renderer unavailable' });
  try {
    if (job.kind === 'count') {
      const n = doc(job.pdfPath).countPages();
      parentPort.postMessage({ type: 'done', id: job.id, result: { pages: n } });
    } else {
      const meta = await renderPage(job);
      parentPort.postMessage({ type: 'done', id: job.id, result: meta });
    }
  } catch (e) {
    parentPort.postMessage({ type: 'error', id: job.id, error: e.message || String(e) });
  }
});
