// DWG / DXF → single-sheet vector PDF, so CAD plans use the same viewer, tiles and take-off tools as PDF plans.
// The drawing's model space is plotted to scale; its INSUNITS give the sheet's feet-per-point, so measuring
// needs no calibration. Reading DWG/DXF uses LibreDWG (via @mlightcad/libredwg-web, WebAssembly).
import zlib from 'node:zlib';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

// feet per drawing unit, by $INSUNITS
const UNIT_FT = { 1: 1 / 12, 2: 1, 3: 5280, 4: 1 / 304.8, 5: 1 / 30.48, 6: 3.280839895, 7: 3280.839895, 8: 1 / 12e6, 9: 1 / 12000, 10: 3, 14: 0.328083989, 15: 32.8083989, 16: 328.083989, 17: 1 / 12e3 * 1e-3, 18: 1 / 304800, 21: 1200 / 3937 };
const UNIT_NAME = { 0: 'unitless', 1: 'inches', 2: 'feet', 3: 'miles', 4: 'millimeters', 5: 'centimeters', 6: 'meters', 7: 'kilometers', 10: 'yards', 21: 'US survey feet' };

let libPromise = null;
async function libredwg() {
  if (!libPromise) {
    libPromise = (async () => {
      const mod = await import('@mlightcad/libredwg-web');
      const dir = path.join(path.dirname(require.resolve('@mlightcad/libredwg-web')), '..', 'wasm') + path.sep;
      return { mod, lib: await mod.LibreDwg.create(dir) };
    })();
  }
  return libPromise;
}

// ---------- colors ----------
function aciRgb(i) {
  const fixed = { 1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0], 4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255], 7: [0, 0, 0], 8: [128, 128, 128], 9: [192, 192, 192] };
  if (fixed[i]) return fixed[i];
  if (i >= 250 && i <= 255) { const v = [51, 91, 132, 173, 214, 255][i - 250]; return [v, v, v]; }
  if (i >= 10 && i <= 249) {
    const h = Math.floor((i - 10) / 10) * 15, k = (i - 10) % 10;
    const val = [1, 1, 0.8, 0.8, 0.6, 0.6, 0.5, 0.5, 0.3, 0.3][k], sat = k % 2 ? 0.5 : 1;
    const c = val * sat, x = c * (1 - Math.abs(((h / 60) % 2) - 1)), m = val - c;
    const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
    return [(r + m) * 255, (g + m) * 255, (b + m) * 255].map(Math.round);
  }
  return [0, 0, 0];
}
/** Readable on white paper: white → black, very light colors darkened. */
function paperColor(rgb) {
  let [r, g, b] = rgb;
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum > 0.93) return [0, 0, 0];
  if (lum > 0.5) { const f = 0.5 / lum; r *= f; g *= f; b *= f; }
  return [r / 255, g / 255, b / 255];
}

// ---------- geometry helpers ----------
const IDENT = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const ap = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const num = v => (Number.isFinite(v) ? v : 0);

function arcPts(cx, cy, r, a0, a1, segLen) {
  while (a1 <= a0) a1 += Math.PI * 2;
  const n = Math.max(8, Math.min(720, Math.ceil(((a1 - a0) * r) / segLen)));
  const out = [];
  for (let i = 0; i <= n; i++) { const t = a0 + ((a1 - a0) * i) / n; out.push([cx + r * Math.cos(t), cy + r * Math.sin(t)]); }
  return out;
}
/** Polyline vertices with bulges → points. */
function bulgePts(verts, closed, segLen) {
  const out = [];
  const n = verts.length;
  for (let i = 0; i < n; i++) {
    const a = verts[i], b = verts[(i + 1) % n];
    out.push([num(a.x), num(a.y)]);
    if (i === n - 1 && !closed) break;
    const bulge = num(a.bulge);
    if (Math.abs(bulge) > 1e-9) {
      const dx = b.x - a.x, dy = b.y - a.y, chord = Math.hypot(dx, dy);
      if (chord > 0) {
        const theta = 4 * Math.atan(bulge), r = chord / (2 * Math.sin(theta / 2));
        const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, h = r * Math.cos(theta / 2);
        const cx = mx - (dy / chord) * h, cy = my + (dx / chord) * h;
        const s = Math.atan2(a.y - cy, a.x - cx);
        const steps = Math.max(4, Math.min(360, Math.ceil(Math.abs(theta * r) / segLen)));
        for (let k = 1; k < steps; k++) { const t = s + (theta * k) / steps; out.push([cx + Math.abs(r) * Math.cos(t) * Math.sign(r), cy + Math.abs(r) * Math.sin(t) * Math.sign(r)]); }
      }
    }
  }
  if (closed && out.length) out.push(out[0]);
  return out;
}
function deBoor(deg, ctrl, knots, weights, segs) {
  const n = ctrl.length;
  if (!knots?.length || knots.length !== n + deg + 1) return ctrl.map(p => [p.x, p.y]);
  const out = [];
  const lo = knots[deg], hi = knots[n];
  for (let s = 0; s <= segs; s++) {
    const t = Math.min(hi - 1e-12, lo + ((hi - lo) * s) / segs);
    let k = deg; while (k < n - 1 && t >= knots[k + 1]) k++;
    const d = [];
    for (let j = 0; j <= deg; j++) { const p = ctrl[k - deg + j], w = weights?.[k - deg + j] ?? 1; d.push([p.x * w, p.y * w, w]); }
    for (let r = 1; r <= deg; r++) for (let j = deg; j >= r; j--) {
      const i = k - deg + j, den = knots[i + deg - r + 1] - knots[i];
      const a = den ? (t - knots[i]) / den : 0;
      d[j] = [(1 - a) * d[j - 1][0] + a * d[j][0], (1 - a) * d[j - 1][1] + a * d[j][1], (1 - a) * d[j - 1][2] + a * d[j][2]];
    }
    out.push([d[deg][0] / d[deg][2], d[deg][1] / d[deg][2]]);
  }
  return out;
}
function catmull(pts, segs = 8) {
  if (pts.length < 3) return pts;
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || p2;
    for (let s = 0; s < segs; s++) {
      const t = s / segs, t2 = t * t, t3 = t2 * t;
      out.push([0, 1].map(c => 0.5 * (2 * p1[c] + (-p0[c] + p2[c]) * t + (2 * p0[c] - 5 * p1[c] + 4 * p2[c] - p3[c]) * t2 + (-p0[c] + 3 * p1[c] - 3 * p2[c] + p3[c]) * t3)));
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}
const mtextPlain = s => String(s || '')
  .replace(/\\P/g, '\n').replace(/\\[Xx]/g, '\n')
  .replace(/\\[ACcFfHhQqTtWwp][^;\\{}]*;/g, '').replace(/\\[LlOoKk]/g, '').replace(/\\S([^;]*);/g, (_, x) => x.replace(/[#^/]/, '/'))
  .replace(/[{}]/g, '').replace(/\\~/g, ' ').replace(/\\\\/g, '\\')
  .replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '');
const textPlain = s => String(s || '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/%%[pP]/g, '±').replace(/%%[uUoO]/g, '').replace(/%%%/g, '%');

/**
 * Convert a DWG or DXF file to a one-page PDF.
 * → { pdf: Buffer, ftPerPt, units, unitsAssumed, scaleLabel, entities, skipped, warnings }
 */
export async function cadToPdf(buffer, kind) {
  const { mod, lib } = await libredwg();
  const type = kind === 'dwg' ? mod.Dwg_File_Type.DWG : mod.Dwg_File_Type.DXF;
  const dwg = lib.dwg_read_data(buffer, type);
  if (!dwg) throw new Error(`Could not read that ${kind.toUpperCase()} file.`);
  let db;
  try { db = lib.convert(dwg); } finally { try { lib.dwg_free(dwg); } catch {} }

  const warnings = [];
  const blocks = new Map();
  for (const b of db.tables?.BLOCK_RECORD?.entries || []) blocks.set(String(b.name || '').toUpperCase(), b);
  const layers = new Map();
  for (const l of db.tables?.LAYER?.entries || []) layers.set(String(l.name), l);
  let space = blocks.get('*MODEL_SPACE')?.entities || [];
  let spaceName = 'model space';
  if (!space.length) {
    const paper = [...blocks.entries()].filter(([n]) => n.startsWith('*PAPER_SPACE')).map(([, b]) => b.entities || []).sort((a, b) => b.length - a.length)[0];
    if (paper?.length) { space = paper; spaceName = 'paper space'; }
    else if (db.entities?.length) space = db.entities;
  }

  const insUnits = Number(db.header?.INSUNITS) || 0;
  const unitsAssumed = !UNIT_FT[insUnits];
  const ftPerUnit = UNIT_FT[insUnits] || 1;
  if (unitsAssumed) warnings.push('The drawing has no units set — assumed feet. Check a known distance, and calibrate if needed.');

  // ---- walk entities into primitives (in drawing units) ----
  const prims = [];
  const skipped = {};
  let count = 0;
  const lwDefault = 25;
  const colorOf = (e, layerName, inherited) => {
    let ci = e.colorIndex;
    const layer = layers.get(layerName);
    if (ci === 0) return inherited.color; // BYBLOCK
    if (ci === 256 || ci === undefined || ci === null) ci = Math.abs(layer?.colorIndex ?? 7);
    return aciRgb(ci);
  };
  const lwOf = (e, layerName, inherited) => {
    let lw = e.lineweight;
    if (lw === -2) return inherited.lw; // BYBLOCK
    if (lw === -1 || lw === -3 || lw === undefined || lw === null) lw = layers.get(layerName)?.lineweight;
    if (!(lw >= 0) || lw > 211) lw = lwDefault;
    return lw;
  };

  function walk(list, M, inherited, depth) {
    if (depth > 12) return;
    const scaleM = Math.sqrt(Math.abs(M[0] * M[3] - M[1] * M[2])) || 1;
    for (const e of list) {
      if (!e || e.isVisible === false) continue;
      let layerName = e.layer || '0';
      if (layerName === '0' && depth > 0) layerName = inherited.layer;
      const layer = layers.get(layerName);
      if (layer && (layer.off || layer.frozen || layer.colorIndex < 0)) continue;
      const color = colorOf(e, layerName, inherited), lw = lwOf(e, layerName, inherited);
      const ctx = { color, lw, layer: layerName };
      const seg = Math.max(1e-6, inherited.segLen / scaleM);
      const line = (pts, closed = false) => { if (pts.length > 1) prims.push({ t: 'l', p: pts.map(([x, y]) => ap(M, x, y)), c: color, w: lw, closed }); };
      const fill = (loops, pattern) => { const ls = loops.filter(l => l.length > 2); if (ls.length) prims.push({ t: 'f', p: ls.map(l => l.map(([x, y]) => ap(M, x, y))), c: color, pattern }); };
      const text = (x, y, h, rot, str, ha = 0, va = 0, wf = 1) => {
        if (!str || !(h > 0)) return;
        const [X, Y] = ap(M, x, y);
        const ang = rot + Math.atan2(M[1], M[0]);
        prims.push({ t: 't', x: X, y: Y, h: h * scaleM, r: ang, s: str, c: color, ha, va, wf });
      };
      count++;
      switch (e.type) {
        case 'LINE': line([[e.startPoint.x, e.startPoint.y], [e.endPoint.x, e.endPoint.y]]); break;
        case 'LWPOLYLINE': if (e.vertices?.length) line(bulgePts(e.vertices, !!(e.flag & 1), seg)); break;
        case 'POLYLINE2D': case 'POLYLINE3D': case 'POLYLINE': case 'POLYLINE_2D': case 'POLYLINE_3D': {
          const v = (e.vertices || []).map(x => x.point ? { ...x.point, bulge: x.bulge } : x);
          if (v.length) line(bulgePts(v, !!((e.flag ?? e.flags) & 1), seg));
          break;
        }
        case 'CIRCLE': line(arcPts(e.center.x, e.center.y, e.radius, 0, Math.PI * 2, seg)); break;
        case 'ARC': line(arcPts(e.center.x, e.center.y, e.radius, e.startAngle, e.endAngle, seg)); break;
        case 'ELLIPSE': {
          const ax = e.majorAxisEndPoint, a = Math.hypot(ax.x, ax.y), b = a * e.axisRatio, rot = Math.atan2(ax.y, ax.x);
          let t0 = e.startAngle ?? 0, t1 = e.endAngle ?? Math.PI * 2;
          while (t1 <= t0) t1 += Math.PI * 2;
          const n = Math.max(16, Math.min(720, Math.ceil(((t1 - t0) * a) / seg)));
          const pts = [];
          for (let i = 0; i <= n; i++) { const t = t0 + ((t1 - t0) * i) / n, x = a * Math.cos(t), y = b * Math.sin(t); pts.push([e.center.x + x * Math.cos(rot) - y * Math.sin(rot), e.center.y + x * Math.sin(rot) + y * Math.cos(rot)]); }
          line(pts);
          break;
        }
        case 'SPLINE': {
          let pts;
          if (e.controlPoints?.length > 1) pts = deBoor(e.degree || 3, e.controlPoints, e.knots, e.weights, Math.min(800, e.controlPoints.length * 12));
          else if (e.fitPoints?.length > 1) pts = catmull(e.fitPoints.map(p => [p.x, p.y]));
          if (pts) line(pts, !!(e.flag & 1));
          break;
        }
        case 'TEXT': case 'ATTRIB': case 'ATTDEF': {
          if (e.type === 'ATTDEF') break;
          const aligned = (e.halign || e.valign) && e.endPoint;
          const p = aligned ? e.endPoint : e.startPoint || e.insertionPoint;
          if (p) text(p.x, p.y, e.textHeight, e.rotation || 0, textPlain(e.text), e.halign > 2 ? 1 : (e.halign || 0), e.valign || 0, e.xScale || 1);
          break;
        }
        case 'MTEXT': {
          const p = e.insertionPoint; if (!p) break;
          const lines = mtextPlain(e.text).split('\n');
          const h = e.textHeight || 2.5, gap = h * 1.6 * (e.lineSpacing || 1);
          const rot = e.direction && (e.direction.x || e.direction.y) ? Math.atan2(e.direction.y, e.direction.x) : (e.rotation || 0);
          const att = e.attachmentPoint || 1, ha = (att - 1) % 3, row = Math.floor((att - 1) / 3);
          const total = (lines.length - 1) * gap;
          const top = row === 0 ? -h : row === 1 ? total / 2 - h / 2 : total; // first baseline below the attachment point
          lines.forEach((s, i) => {
            const dy = top - i * gap;
            text(p.x - Math.sin(rot) * dy, p.y + Math.cos(rot) * dy, h, rot, s, ha, 0);
          });
          break;
        }
        case 'INSERT': case 'DIMENSION': case 'ARC_DIMENSION': case 'LARGE_RADIAL_DIMENSION': {
          const name = String(e.name || e.blockName || '').toUpperCase();
          const blk = blocks.get(name);
          if (!blk?.entities?.length) { if (e.type !== 'INSERT') skipped[e.type] = (skipped[e.type] || 0) + 1; break; }
          const bp = blk.basePoint || { x: 0, y: 0 };
          const child = { ...inherited, color, lw, layer: layerName };
          if (e.type !== 'INSERT') { walk(blk.entities, M, child, depth + 1); break; }
          const sx = e.xScale ?? 1, sy = e.yScale ?? 1, r = e.rotation || 0;
          const cols = Math.max(1, e.columnCount || 1), rows = Math.max(1, e.rowCount || 1);
          for (let ci = 0; ci < Math.min(cols, 50); ci++) for (let ri = 0; ri < Math.min(rows, 50); ri++) {
            const ox = ci * (e.columnSpacing || 0), oy = ri * (e.rowSpacing || 0);
            const L = [Math.cos(r) * sx, Math.sin(r) * sx, -Math.sin(r) * sy, Math.cos(r) * sy,
              e.insertionPoint.x + Math.cos(r) * ox - Math.sin(r) * oy, e.insertionPoint.y + Math.sin(r) * ox + Math.cos(r) * oy];
            walk(blk.entities, mul(M, mul(L, [1, 0, 0, 1, -bp.x, -bp.y])), child, depth + 1);
          }
          for (const a of e.attribs || []) walk([a], M, child, depth + 1);
          break;
        }
        case 'HATCH': {
          const loops = [];
          for (const bpth of e.boundaryPaths || []) {
            if (bpth.vertices?.length) loops.push(bulgePts(bpth.vertices, true, seg));
            else if (bpth.edges?.length) {
              const pts = [];
              for (const ed of bpth.edges) {
                const t = ed.type ?? ed.edgeType;
                if (t === 1 || ed.start) pts.push([ed.start.x, ed.start.y], [ed.end.x, ed.end.y]);
                else if (t === 2 || (ed.radius && ed.center)) {
                  const a0 = ed.startAngle, a1 = ed.endAngle, ccw = ed.isCCW ?? ed.isCounterClockwise ?? 1;
                  const arc = ccw ? arcPts(ed.center.x, ed.center.y, ed.radius, a0, a1, seg) : arcPts(ed.center.x, ed.center.y, ed.radius, -a1, -a0, seg).map(([x, y]) => [x, 2 * ed.center.y - y]).reverse();
                  pts.push(...arc);
                } else if (ed.controlPoints?.length) pts.push(...deBoor(ed.degree || 3, ed.controlPoints, ed.knots, ed.weights, 40));
              }
              if (pts.length > 2) loops.push(pts);
            }
          }
          fill(loops, !e.solidFill);
          break;
        }
        case 'SOLID': case 'TRACE': {
          const c = [e.corner1Point, e.corner2Point, e.corner4Point || e.corner3Point, e.corner3Point].filter(Boolean);
          if (c.length >= 3) fill([c.map(p => [p.x, p.y])], false);
          break;
        }
        case 'LEADER': if (e.vertices?.length) line(e.vertices.map(v => [v.x, v.y])); break;
        case 'POINT': case 'VIEWPORT': case 'XLINE': case 'RAY': break;
        default: skipped[e.type] = (skipped[e.type] || 0) + 1; count--;
      }
    }
  }
  // arc / curve smoothness: about 1/4000 of the drawing's size (rough extents from top-level objects)
  const rx = [], ry = [];
  for (const e of space) for (const p of [e.startPoint, e.endPoint, e.center, e.insertionPoint, ...(e.vertices || []).slice(0, 4)]) if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) { rx.push(p.x); ry.push(p.y); }
  rx.sort((a, b) => a - b); ry.sort((a, b) => a - b);
  const pick = (a, f) => a[Math.floor(f * (a.length - 1))] ?? 0;
  const span0 = Math.max(pick(rx, 0.99) - pick(rx, 0.01), pick(ry, 0.99) - pick(ry, 0.01)) || 100;
  const segLen0 = span0 / 4000;
  walk(space, IDENT, { color: [0, 0, 0], lw: lwDefault, layer: '0', segLen: segLen0 }, 0);

  // ---- extents (robust to a few stray far-away objects) ----
  const xs = [], ys = [];
  for (const p of prims) {
    if (p.t === 'l') for (const q of p.p) { xs.push(q[0]); ys.push(q[1]); }
    else if (p.t === 'f') for (const l of p.p) for (const q of l) { xs.push(q[0]); ys.push(q[1]); }
    else { xs.push(p.x); ys.push(p.y); }
  }
  if (!xs.length) throw new Error(`No drawable objects found in the ${kind.toUpperCase()} ${spaceName}.`);
  const sorted = a => Float64Array.from(a).sort();
  const sx = sorted(xs), sy = sorted(ys);
  const q = (a, f) => a[Math.min(a.length - 1, Math.max(0, Math.floor(f * (a.length - 1))))];
  let [x0, x1, y0, y1] = [sx[0], sx[sx.length - 1], sy[0], sy[sy.length - 1]];
  const cx0 = q(sx, 0.005), cx1 = q(sx, 0.995), cy0 = q(sy, 0.005), cy1 = q(sy, 0.995);
  const coreArea = Math.max(1e-9, (cx1 - cx0) * (cy1 - cy0)), fullArea = (x1 - x0) * (y1 - y0);
  if (fullArea > coreArea * 60 && sx.length > 200) {
    const px = (cx1 - cx0) * 0.08, py = (cy1 - cy0) * 0.08;
    [x0, x1, y0, y1] = [cx0 - px, cx1 + px, cy0 - py, cy1 + py];
    warnings.push('A few objects far away from the main drawing were left off the sheet.');
  }
  const dx = Math.max(x1 - x0, 1e-6), dy = Math.max(y1 - y0, 1e-6);

  // ---- sheet: longest side 48 in, at least 11 in short side; 0.5 in margin ----
  const LONG = 3456, MARGIN = 36;
  const k = Math.min(LONG / dx, LONG / dy); // pt per drawing unit
  const W = Math.max(dx * k, 792) + 2 * MARGIN, H = Math.max(dy * k, 792) + 2 * MARGIN;
  const ox = MARGIN + (W - 2 * MARGIN - dx * k) / 2, oy = MARGIN + (H - 2 * MARGIN - dy * k) / 2;
  const X = x => ox + (x - x0) * k, Y = y => oy + (y - y0) * k;
  const ftPerPt = ftPerUnit / k;

  // ---- PDF content stream ----
  const f2 = v => (Math.round(v * 100) / 100).toString();
  const out = [];
  let curStroke = '', curFill = '', curW = '';
  const rgb = c => paperColor(c).map(v => f2(v)).join(' ');
  const setStroke = c => { const s = rgb(c); if (s !== curStroke) { out.push(`${s} RG`); curStroke = s; } };
  const setFill = (c, light) => { let s = rgb(c); if (light) s = paperColor(c).map(v => f2(1 - (1 - v) * 0.28)).join(' '); if (s !== curFill) { out.push(`${s} rg`); curFill = s; } };
  const setW = lw => { const w = f2(Math.max(0.25, Math.min(4, (lw / 100) * 2.835 * 0.8))); if (w !== curW) { out.push(`${w} w`); curW = w; } };
  out.push('1 J 1 j');
  const pdfStr = s => '(' + [...String(s)].map(ch => {
    const c = ch.charCodeAt(0);
    if (ch === '(' || ch === ')' || ch === '\\') return '\\' + ch;
    if (c >= 32 && c < 127) return ch;
    const map = { 'Ø': 216, '°': 176, '±': 177, '½': 189, '¼': 188, '¾': 190, 'é': 233, 'ñ': 241, '²': 178, '³': 179 };
    return map[ch] ? '\\' + map[ch].toString(8) : '?';
  }).join('') + ')';
  // fills first (hatches under linework), then lines, then text
  for (const p of prims) if (p.t === 'f') {
    setFill(p.c, p.pattern);
    for (const l of p.p) { out.push(`${f2(X(l[0][0]))} ${f2(Y(l[0][1]))} m`); for (let i = 1; i < l.length; i++) out.push(`${f2(X(l[i][0]))} ${f2(Y(l[i][1]))} l`); out.push('h'); }
    out.push('f*');
  }
  for (const p of prims) if (p.t === 'l') {
    setStroke(p.c); setW(p.w);
    let last = null, s = [];
    for (const [x, y] of p.p) {
      const a = f2(X(x)), b = f2(Y(y)), key = a + ' ' + b;
      if (key === last) continue;
      s.push(s.length ? `${key} l` : `${key} m`); last = key;
    }
    if (s.length > 1) out.push(s.join('\n') + (p.closed ? '\nh' : '') + '\nS');
  }
  for (const p of prims) if (p.t === 't') {
    const size = p.h * k * 1.38; // cap height → font size
    if (size < 0.35) continue;
    const width = p.s.length * size * 0.56 * (p.wf || 1);
    const offX = p.ha === 1 ? -width / 2 : p.ha === 2 ? -width : 0;
    const offY = p.va === 2 ? -size * 0.36 : p.va === 3 ? -size * 0.72 : p.va === 1 ? size * 0.2 : 0;
    const c = Math.cos(p.r), s = Math.sin(p.r);
    const tx = X(p.x) + c * offX - s * offY, ty = Y(p.y) + s * offX + c * offY;
    setFill(p.c, false);
    out.push(`BT /F1 ${f2(size)} Tf ${f2(100 * (p.wf || 1))} Tz ${[c, s, -s, c].map(v => (Math.round(v * 1e4) / 1e4).toString()).join(' ')} ${f2(tx)} ${f2(ty)} Tm ${pdfStr(p.s)} Tj ET`);
  }
  const content = zlib.deflateSync(Buffer.from(out.join('\n'), 'latin1'));

  // ---- PDF file ----
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(W)} ${f2(H)}] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>`,
    null, // content stream
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ];
  const parts = [Buffer.from('%PDF-1.5\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const offsets = [];
  let pos = parts[0].length;
  objs.forEach((o, i) => {
    offsets.push(pos);
    const head = Buffer.from(`${i + 1} 0 obj\n`, 'latin1');
    const body = o === null
      ? Buffer.concat([Buffer.from(`<< /Length ${content.length} /Filter /FlateDecode >>\nstream\n`, 'latin1'), content, Buffer.from('\nendstream', 'latin1')])
      : Buffer.from(o, 'latin1');
    const chunk = Buffer.concat([head, body, Buffer.from('\nendobj\n', 'latin1')]);
    parts.push(chunk); pos += chunk.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref, 'latin1'));

  const sk = Object.entries(skipped).filter(([, n]) => n);
  if (sk.length) warnings.push(`Not drawn: ${sk.map(([t, n]) => `${n} ${t}`).join(', ')}.`);
  const inPer = Math.round((1 / 72) / ftPerPt * 1000) / 1000; // paper inches per foot, for the label
  const ftPerIn = ftPerPt * 72;
  return {
    pdf: Buffer.concat(parts), ftPerPt, units: UNIT_NAME[insUnits] || `units code ${insUnits}`, unitsAssumed,
    scaleLabel: `CAD ${UNIT_NAME[insUnits] && !unitsAssumed ? '' : '(assumed ft) '}· 1" = ${ftPerIn >= 10 ? Math.round(ftPerIn) : Math.round(ftPerIn * 100) / 100}'`,
    space: spaceName, entities: count, sheet: { w: W, h: H }, warnings, _inPer: inPer,
  };
}
