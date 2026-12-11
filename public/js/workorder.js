// Work orders (Jobs) — shared by the browser and the server.
// A job is a snapshot built from a project's quote + take-off; after that the office edits it freely.
import { buildQuote, measurementQty, num, CATEGORIES } from './estimate.js';

export const JOB_STATUSES = ['Open', 'Scheduled', 'In progress', 'Complete', 'Cancelled'];
export const WO_TEMPLATE_ROWS = 22; // item rows on the master work order before rows are added

/** Default superintendent for a PM — mirrors the template's formula (FV, JV, KR → JD, everyone else → JZ). */
export function defaultSuper(settings, pm) {
  const wo = settings?.workOrders || {};
  if (!pm) return '';
  return wo.superByPm?.[String(pm).toUpperCase()] || wo.defaultSuper || '';
}

export function woSettings(settings) {
  const wo = settings?.workOrders || {};
  return {
    supers: wo.supers?.length ? wo.supers : [{ initials: 'JD', name: '' }, { initials: 'JZ', name: '' }],
    superByPm: wo.superByPm || { FV: 'JD', JV: 'JD', KR: 'JD' },
    defaultSuper: wo.defaultSuper ?? 'JZ',
  };
}

const SKIP_CODES = new Set(['LAYOUT']); // priced on the quote, not a field pay item

/** "LAYOUT, REMOVALS, THERMO STRIPING/MARKINGS, RPMS, AND SIGNS" from what is actually in the job. */
export function scopeTitle(lineItems) {
  const cats = new Set(lineItems.map(l => l.item?.category).filter(Boolean));
  const codes = new Set(lineItems.map(l => l.code));
  const mats = {};
  for (const l of lineItems) if (['Striping', 'Markings'].includes(l.item?.category) && l.item.material) mats[l.item.material] = (mats[l.item.material] || 0) + 1;
  const mat = Object.entries(mats).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  const short = { Thermoplastic: 'THERMO', 'Preformed thermoplastic': 'PREFORMED THERMO', Epoxy: 'EPOXY', MMA: 'MMA' }[mat] ?? mat.toUpperCase();
  const parts = [];
  if (codes.has('LAYOUT') || cats.has('Striping') || cats.has('Markings')) parts.push('LAYOUT');
  if ([...codes].some(c => /^REMOVAL/i.test(c)) || lineItems.some(l => /REMOV/i.test(l.description || ''))) parts.push('REMOVALS');
  const sm = [cats.has('Striping') && 'STRIPING', cats.has('Markings') && 'MARKINGS'].filter(Boolean).join('/');
  if (sm) parts.push(`${short ? short + ' ' : ''}${sm}`);
  if (cats.has('RPMs')) parts.push('RPMS');
  if (cats.has('Signs')) parts.push('SIGNS');
  if (!parts.length) return 'SCOPE OF WORK';
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')}, AND ${parts[parts.length - 1]}`;
}

const cityFrom = agency => String(agency || '').replace(/^(the\s+)?(city|county|town)\s+of\s+/i, '').trim();

/**
 * Work order lines + location breakdown from a project.
 * opts.includeOther: also copy "other bid items" (mobilization, traffic control …) from the quote.
 */
export function buildFromProject(project, items, settings, opts = {}) {
  const q = buildQuote(project, items, settings);
  const lines = [];
  const used = [];
  const multi = q.schedules.filter(s => s.calc.lines.some(l => !SKIP_CODES.has(l.code)) || (opts.includeOther && s.lines.some(l => l.kind === 'manual'))).length > 1;
  const id = () => Math.random().toString(36).slice(2, 10);
  for (const s of q.schedules) {
    const src = project.schedules.find(x => x.id === s.id) || {};
    const itemLines = s.calc.lines.filter(l => !SKIP_CODES.has(l.code) && l.qty > 0);
    const manual = opts.includeOther ? (src.manualLines || []) : [];
    if (!itemLines.length && !manual.length) continue;
    if (multi) lines.push({ id: id(), kind: 'header', description: `SCHEDULE ${s.code}` });
    const fromQuote = l => ({
      id: id(), kind: 'item', code: l.code, schedule: s.code,
      itemNo: src.quoteMode === 'itemized' ? (src.itemNumbers?.[l.code] ?? '') : '',
      qty: l.qty, unit: l.item?.unit || 'EA',
      description: String(src.lineDescriptions?.[l.code] || l.item?.quoteDescription || l.item?.name || l.code).toUpperCase(),
    });
    const man = pos => manual.filter(m => (m.position || 'before') === pos)
      .map(l => ({ id: id(), kind: 'item', code: '', schedule: s.code, itemNo: l.itemNo || '', qty: num(l.qty) ?? 1, unit: l.unit || 'LS', description: String(l.description || '').toUpperCase() }));
    lines.push(...man('before'));
    let built = itemLines.map(fromQuote);
    if (src.quoteMode === 'itemized' && built.some(l => l.itemNo)) {
      const n = v => { const m = String(v).match(/^(\d+)(.*)$/); return m ? [Number(m[1]), m[2]] : [Infinity, String(v)]; };
      built = built.map((l, i) => [l, i]).sort(([a, ia], [b, ib]) => {
        const [x, xs] = n(a.itemNo || ''), [y, ys] = n(b.itemNo || '');
        return x - y || xs.localeCompare(ys) || ia - ib;
      }).map(([l]) => l);
    }
    lines.push(...built);
    lines.push(...man('after'));
    used.push(...itemLines);
  }
  return {
    scopeTitle: scopeTitle(used),
    lines,
    breakdown: breakdownByLocation(project, items, lines, multi),
    location: [cityFrom(project.agency), project.title || '', '', ''],
  };
}

/**
 * Quantities by location (the template's "Additional Quantities Breakdown" page):
 * one row per take-off location, one column per measured detail.
 */
export function breakdownByLocation(project, items, lines, multi) {
  const byCode = Object.fromEntries(items.map(i => [i.code, i]));
  const sched = Object.fromEntries((project.schedules || []).map(s => [s.id, s.code]));
  const rows = new Map();
  const cols = new Map();
  for (const m of project.measurements || []) {
    if (m.hidden) continue;
    const it = byCode[m.itemCode];
    if (!it || it.auto) continue;
    const loc = String(m.location || '').trim() || '(no location)';
    const key = `${sched[m.scheduleId] || ''}|${m.itemCode}`;
    const q = measurementQty(m, it);
    if (!rows.has(loc)) rows.set(loc, {});
    rows.get(loc)[key] = (rows.get(loc)[key] || 0) + q;
    cols.set(key, it);
  }
  if (!cols.size) return { columns: [], rows: [] };
  // column order = order on the work order
  const pos = new Map(lines.filter(l => l.kind === 'item' && l.code).map((l, i) => [`${l.schedule}|${l.code}`, i]));
  const order = k => pos.has(k) ? pos.get(k) : 1e6 + CATEGORIES.indexOf(cols.get(k)?.category);
  const columns = [...cols.keys()].sort((a, b) => order(a) - order(b)).map(key => {
    const [sc, code] = key.split('|');
    const ln = lines.find(l => l.code === code && l.schedule === sc);
    const label = `${ln?.itemNo ? ln.itemNo + ' · ' : ''}${code}${multi && sc ? ` (${sc})` : ''}`;
    return { key, label, unit: cols.get(key).unit };
  });
  const out = [...rows.entries()].map(([location, v]) => ({
    location,
    values: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, cols.get(k).unit === 'EA' ? Math.ceil(x - 1e-9) : Math.round(x)])),
  }));
  out.sort((a, b) => (a.location === '(no location)') - (b.location === '(no location)') || a.location.localeCompare(b.location, undefined, { numeric: true }));
  return { columns, rows: out };
}

/** A blank job, optionally prefilled from a project. */
export function newJob(base = {}) {
  return {
    jobNo: '', projectId: null, quoteNumber: '', status: 'Open',
    date: '', super: '', pm: '', time: '',
    location: ['', '', '', ''], mapPage: '', customer: '',
    contacts: [{ name: '', phone: '' }, { name: '', phone: '' }],
    scopeTitle: 'LAYOUT, STRIPING/MARKINGS, RPMS, AND SIGNS',
    lines: [], measure: 'yes', notes: '', breakdown: { columns: [], rows: [] },
    ...base,
  };
}

export const lineCount = job => (job.lines || []).length;
export const fmtJobQty = (q) => (num(q) === null ? '' : Number(q).toLocaleString('en-US', { maximumFractionDigits: 2 }));
