// Shared estimating logic — used by the browser and the server (quote export).
// Quantities only: pricing is handled outside Stripe-O-Matic.

export const CATEGORIES = ['Striping', 'Markings', 'RPMs', 'Signs', 'Layout & Removals', 'Traffic Control', 'Other'];
export const UNITS = ['LF', 'SF', 'EA', 'LS', 'HR', 'DAY', 'TON', 'SY'];
export const METHODS = { line: 'Polyline', area: 'Area', count: 'Count' };

export function num(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// ---------- geometry (WGS84 → US survey-agnostic international feet) ----------
const R = 6371008.8; // mean earth radius, m
const M_TO_FT = 3.280839895;
const rad = d => (d * Math.PI) / 180;

export function lineLengthFt(coords) {
  let m = 0;
  for (let i = 1; i < coords.length; i++) {
    const [lng1, lat1] = coords[i - 1], [lng2, lat2] = coords[i];
    const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
    m += 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
  }
  return m * M_TO_FT;
}

/** Spherical polygon area (outer ring minus holes) in square feet. */
export function polygonAreaSf(rings) {
  const ringArea = ring => {
    let a = 0;
    for (let i = 0; i < ring.length; i++) {
      const [x1, y1] = ring[i], [x2, y2] = ring[(i + 1) % ring.length];
      a += rad(x2 - x1) * (2 + Math.sin(rad(y1)) + Math.sin(rad(y2)));
    }
    return Math.abs((a * R * R) / 2);
  };
  if (!rings?.length) return 0;
  let total = ringArea(rings[0]);
  for (let i = 1; i < rings.length; i++) total -= ringArea(rings[i]);
  return total * M_TO_FT * M_TO_FT;
}

/** Raw measured quantity of a geometry in its natural unit (LF, SF or EA). */
export function geometryQty(geom) {
  if (!geom) return 0;
  switch (geom.type) {
    case 'LineString': return lineLengthFt(geom.coordinates);
    case 'MultiLineString': return geom.coordinates.reduce((s, c) => s + lineLengthFt(c), 0);
    case 'Polygon': return polygonAreaSf(geom.coordinates);
    case 'MultiPolygon': return geom.coordinates.reduce((s, c) => s + polygonAreaSf(c), 0);
    case 'Point': return 1;
    case 'MultiPoint': return geom.coordinates.length;
    default: return 0;
  }
}

/** Quantity of a geometry drawn on a PDF sheet (coordinates in points) at `ftPerPt` feet per point. */
export function sheetGeometryQty(geom, ftPerPt) {
  if (!geom) return 0;
  const f = num(ftPerPt) || 0;
  const len = c => { let s = 0; for (let i = 1; i < c.length; i++) s += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); return s; };
  const area = r => { let a = 0; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; a += x1 * y2 - x2 * y1; } return Math.abs(a / 2); };
  switch (geom.type) {
    case 'LineString': return len(geom.coordinates) * f;
    case 'Polygon': return Math.max(0, area(geom.coordinates[0]) - geom.coordinates.slice(1).reduce((t, r) => t + area(r), 0)) * f * f;
    case 'Point': return 1;
    case 'MultiPoint': return geom.coordinates.length;
    default: return 0;
  }
}

/** Raw measured quantity (LF / SF / EA) of a measurement — map or plan sheet. */
export function rawQty(m) {
  return m.sheet ? sheetGeometryQty(m.geometry, m.sheet.ftPerPt) : geometryQty(m.geometry);
}

/** Billable quantity for one measurement. */
export function measurementQty(m, item) {
  const override = num(m.qtyOverride);
  if (override !== null) return override;
  const raw = rawQty(m) * (num(m.multiplier) ?? 1);
  return raw * (num(item?.qtyFactor) ?? 1);
}


// ---------- schedule computation ----------

function removalSfFor(item, qty) {
  const r = num(item.sfRatio);
  if (r !== null) return qty * r;
  if (item.unit === 'LF') return qty * ((num(item.widthIn) ?? 4) / 12);
  if (item.unit === 'SF') return qty;
  return 0;
}

/**
 * Compute every line (measured + automatic) for one bid schedule.
 * Returns { lines, warnings } — quantities only.
 */
export function computeSchedule(project, schedule, itemsByCode, settings) {
  const opts = schedule.options || {};
  const pricing = settings?.pricing || {};
  const overage = num(pricing.rpmOverage) ?? 1.1;
  const qty = new Map();      // code -> measured qty
  const autoQty = new Map();  // code -> automatic qty
  const counts = new Map();   // code -> measurement count
  const warnings = [];

  for (const m of project.measurements || []) {
    if (m.scheduleId !== schedule.id || m.hidden) continue;
    const item = itemsByCode[m.itemCode];
    if (!item) { warnings.push(`Unknown item "${m.itemCode}" on a measurement.`); continue; }
    if (m.sheet && !num(m.sheet.ftPerPt) && m.geometry?.type !== 'Point' && num(m.qtyOverride) === null) warnings.push(`A plan sheet with ${m.itemCode} measurements has no scale set — those lengths count as 0.`);
    qty.set(m.itemCode, (qty.get(m.itemCode) || 0) + measurementQty(m, item));
    counts.set(m.itemCode, (counts.get(m.itemCode) || 0) + 1);
  }

  // automatic RPMs from detail spacing
  if (opts.rpms !== false) {
    const epoxy = (opts.rpmAdhesive || pricing.defaultRpmAdhesive) === 'epoxy';
    const rpm = new Map();
    for (const [code, q] of qty) {
      const it = itemsByCode[code];
      const sp = num(it?.rpmSpacingFt);
      if (!sp || !it.rpmType) continue;
      const key = `TYPE ${it.rpmType}${epoxy ? ' E' : ''}`;
      rpm.set(key, (rpm.get(key) || 0) + q / sp);
    }
    for (const [code, raw] of rpm) {
      if (!itemsByCode[code]) { warnings.push(`RPM item "${code}" is not in the catalog.`); continue; }
      autoQty.set(code, (autoQty.get(code) || 0) + Math.ceil(raw * overage));
    }
  }

  // automatic layout + removals
  let layoutLf = 0, removeStripeSf = 0, removeMarkSf = 0;
  for (const [code, q] of qty) {
    const it = itemsByCode[code];
    if (!it || it.auto) continue;
    if (it.category === 'Striping') {
      if (it.unit === 'LF') layoutLf += q;
      removeStripeSf += removalSfFor(it, q);
    } else if (it.category === 'Markings') {
      if (it.unit === 'LF') layoutLf += q;
      removeMarkSf += removalSfFor(it, q);
      if (num(it.sfRatio) === null && it.unit === 'EA' && opts.removals) warnings.push(`No removal SF set for "${code}" — set it in Admin.`);
    }
  }
  if (opts.layout && layoutLf > 0) autoQty.set('LAYOUT', (autoQty.get('LAYOUT') || 0) + layoutLf);
  if (opts.removals) {
    if (removeStripeSf > 0) autoQty.set('REMOVAL STRIPING', (autoQty.get('REMOVAL STRIPING') || 0) + removeStripeSf);
    if (removeMarkSf > 0) autoQty.set('REMOVAL MARKINGS', (autoQty.get('REMOVAL MARKINGS') || 0) + removeMarkSf);
  }

  const codes = [...new Set([...qty.keys(), ...autoQty.keys()])];
  const order = c => {
    const it = itemsByCode[c];
    const ci = CATEGORIES.indexOf(it?.category);
    return [ci < 0 ? 99 : ci, it?.code || c];
  };
  codes.sort((a, b) => {
    const [ca, na] = order(a), [cb, nb] = order(b);
    return ca - cb || na.localeCompare(nb, undefined, { numeric: true });
  });

  const lines = codes.map(code => {
    const item = itemsByCode[code];
    const measured = qty.get(code) || 0;
    const automatic = autoQty.get(code) || 0;
    let q = measured + automatic;
    if (item?.unit === 'EA' || item?.unit === 'LS') q = Math.ceil(q - 1e-9);
    else q = Math.round(q);
    return { code, item, measured, automatic, qty: q, count: counts.get(code) || 0 };
  });
  return { lines, warnings };
}

/** Build the customer-facing quote (mirrors the Quote tab): items and quantities, no prices. */
export function buildQuote(project, items, settings) {
  const itemsByCode = Object.fromEntries(items.map(i => [i.code, i]));
  const schedules = (project.schedules || []).map(s => {
    const calc = computeSchedule(project, s, itemsByCode, settings);
    const manual = s.manualLines || [];
    const lines = [];
    const pushManual = pos => manual.filter(m => (m.position || 'before') === pos).forEach(m => {
      lines.push({ kind: 'manual', itemNo: m.itemNo || '', description: m.description || '', qty: num(m.qty) ?? 1, unit: m.unit || 'LS' });
    });
    const itemLines = (sub = false) => calc.lines.map(l => ({
      kind: 'item', code: l.code, sub,
      itemNo: sub ? '' : (s.itemNumbers?.[l.code] ?? ''),
      description: s.lineDescriptions?.[l.code] ?? l.item?.quoteDescription ?? l.code,
      qty: l.qty, unit: l.item?.unit || 'EA',
    }));
    pushManual('before');
    if (s.quoteMode === 'itemized') lines.push(...itemLines());
    else if (calc.lines.length) {
      lines.push({
        kind: 'lumpsum', itemNo: s.lumpSum?.itemNo || '',
        description: s.lumpSum?.description || 'INSTALL TRAFFIC STRIPING, PAVEMENT MARKINGS AND MARKERS PER PLANS',
        qty: 1, unit: 'LS',
      });
      lines.push(...itemLines(true)); // the quantities the lump sum covers
    }
    pushManual('after');
    return { id: s.id, code: s.code, name: s.name, includeInTotal: s.includeInTotal !== false, lines, calc };
  });
  const warnings = schedules.flatMap(s => s.calc.warnings.map(w => `${s.code}: ${w}`));
  const options = (project.contractorOptions || []).map(o => ({ itemNo: o.itemNo || '', description: o.description || '', qty: num(o.qty) ?? 1, unit: o.unit || 'LS' }));
  return { schedules, warnings, options, optionsTitle: project.optionsTitle || "CONTRACTOR'S OPTIONS" };
}

export function fmtMoney(n, dec = 2) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return '$' + Number(n).toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
}
export function fmtQty(n, dec = 0) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return Number(n).toLocaleString('en-US', { maximumFractionDigits: dec, minimumFractionDigits: 0 });
}

// ---------- estimators & quote numbering ----------
export const DEFAULT_ESTIMATORS = [
  { initials: 'JV', prefix: '1', digits: 5 },
  { initials: 'FV', prefix: '2', digits: 5 },
  { initials: 'EG', prefix: '3', digits: 6 },
  { initials: 'GJ', prefix: '4', digits: 5 },
  { initials: 'KR', prefix: '5', digits: 5 },
  { initials: 'CA', prefix: '6', digits: 5 },
];

export function findEstimator(settings, initials) {
  if (!initials) return null;
  const list = settings?.quoteNumbering?.estimators || [];
  return list.find(e => String(e.initials).toUpperCase() === String(initials).toUpperCase()) || null;
}

/** Name / email / phone / signature printed on a project's quote. */
export function signerFor(project, settings) {
  const c = settings?.company || {};
  const e = findEstimator(settings, project?.estimator);
  const sigOn = settings?.quote?.includeSignature !== false;
  if (e) {
    return { name: e.name || e.initials, email: e.email || '', phone: e.phone || c.phone || '', signature: sigOn && !!e.signature };
  }
  return { name: c.estimator || '', email: c.estimatorEmail || '', phone: c.estimatorPhone || c.phone || '', signature: sigOn };
}
