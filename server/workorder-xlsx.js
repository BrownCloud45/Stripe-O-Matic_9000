// Work order workbook: fills the company's WORK ORDER master template (Work Order, DAR, Labor | Equipment,
// Quantities) so the printout is identical to the one the office already uses.
import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';

const FIRST_ROW = 15;   // first item row on the master
const BASE_ROWS = 22;   // item rows 15..36
const Q_COLS = 13;      // Quantities sheet: item columns C..O
const Q_ROWS = 21;      // Quantities sheet: location rows 3..23
const COLS = 'ABCDEFGHIJKLMNOPQRST'.split('');

export function templatePath(root, dataDir = path.join(root, 'data')) {
  const custom = path.join(dataDir, 'templates', 'work-order.xlsx');
  return fs.existsSync(custom) ? custom : path.join(root, 'server', 'templates', 'work-order-master.xlsx');
}

const fmtDate = d => {
  if (!d) return '';
  const [y, m, day] = String(d).split('-').map(Number);
  return y && m && day ? `${m}/${day}/${y}` : String(d);
};

/** Parse "A41:T41" → {top,left,bottom,right} (1-based). */
function parseRange(r) {
  const [a, b = a] = r.split(':');
  const p = s => { const m = s.match(/^([A-Z]+)(\d+)$/); let c = 0; for (const ch of m[1]) c = c * 26 + ch.charCodeAt(0) - 64; return [Number(m[2]), c]; };
  const [t, l] = p(a), [bo, ri] = p(b);
  return { top: t, left: l, bottom: bo, right: ri };
}
const colName = n => { let s = ''; while (n) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); } return s; };
const toRange = ({ top, left, bottom, right }) => `${colName(left)}${top}:${colName(right)}${bottom}`;

/** Insert `n` item rows before row `at`, keeping merges, styles, validations and print area intact. */
function insertItemRows(ws, at, n) {
  if (n <= 0) return;
  const merges = [...ws.model.merges];
  const below = merges.map(parseRange).filter(r => r.top >= at);
  below.forEach(r => ws.unMergeCells(toRange(r)));
  // spliceRows moves cells but not row height / hidden flags — carry those across by hand
  const last = Math.max(ws.rowCount, at);
  const props = {};
  for (let i = at; i <= last; i++) { const r = ws.getRow(i); props[i] = { height: r.height, hidden: !!r.hidden }; }
  ws.spliceRows(at, 0, ...Array.from({ length: n }, () => []));
  for (let i = at; i <= last + n; i++) { const r = ws.getRow(i); r.hidden = false; r.height = undefined; }
  for (const [i, p] of Object.entries(props)) { const r = ws.getRow(Number(i) + n); r.height = p.height; r.hidden = p.hidden; }
  const model = ws.getRow(at - 1);
  for (let r = at; r < at + n; r++) {
    const row = ws.getRow(r);
    row.height = model.height;
    COLS.forEach((c, ci) => { row.getCell(ci + 1).style = JSON.parse(JSON.stringify(model.getCell(ci + 1).style || {})); });
    ws.mergeCells(`B${r}:C${r}`); ws.mergeCells(`E${r}:P${r}`); ws.mergeCells(`Q${r}:S${r}`);
  }
  below.forEach(r => ws.mergeCells(toRange({ ...r, top: r.top + n, bottom: r.bottom + n })));
  // list validations point at rows below the form
  const dv = ws.dataValidations.model;
  const done = new Set();
  for (const v of Object.values(dv)) {
    if (done.has(v) || done.has(v.formulae)) continue; // merged cells share one rule object
    done.add(v);
    v.formulae = (v.formulae || []).map(f => String(f).replace(/\$([A-Z]+)\$(\d+)/g, (m, c, rr) => (Number(rr) >= at ? `$${c}$${Number(rr) + n}` : m)));
    done.add(v.formulae);
  }
  const pa = ws.pageSetup.printArea;
  if (pa) ws.pageSetup.printArea = pa.replace(/(\d+)$/, d => String(Number(d) + n));
}

/** Copy a worksheet (cells, styles, merges, columns, page setup) — used for extra Quantities pages. */
function cloneSheet(wb, src, name) {
  const ws = wb.addWorksheet(name, { pageSetup: { ...src.pageSetup }, properties: { ...src.properties }, views: src.views });
  ws.headerFooter = { ...src.headerFooter };
  for (let i = 1; i <= Math.max(src.columnCount, 20); i++) { const c = src.getColumn(i), d = ws.getColumn(i); if (c.width) d.width = c.width; d.hidden = c.hidden; }
  src.eachRow({ includeEmpty: true }, (row, r) => {
    const out = ws.getRow(r);
    out.height = row.height;
    row.eachCell({ includeEmpty: true }, (cell, c) => {
      const o = out.getCell(c);
      o.style = JSON.parse(JSON.stringify(cell.style || {}));
      if (!cell.isMerged || cell.master === cell) o.value = cell.value;
    });
  });
  src.model.merges.forEach(m => ws.mergeCells(m));
  return ws;
}

/** Split notes into printed lines of at most `width` characters. */
function wrapNotes(text, widths) {
  const out = [];
  let wi = 0;
  for (const para of String(text || '').split(/\r?\n/)) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const w = widths[Math.min(wi, widths.length - 1)];
      if ((line + ' ' + word).trim().length > w && line) { out.push(line); wi++; line = word; }
      else line = (line + ' ' + word).trim();
    }
    out.push(line); wi++;
  }
  while (out.length && !out[out.length - 1]) out.pop();
  return out;
}

export async function workOrderWorkbook(job, { root, dataDir }) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(templatePath(root, dataDir));
  const ws = wb.getWorksheet('Work Order') || wb.worksheets[0];
  if (!ws) throw new Error('The work order template has no "Work Order" sheet.');
  const date = fmtDate(job.date);
  const set = (addr, v) => { ws.getCell(addr).value = v === '' || v === undefined ? null : v; };

  // ExcelJS re-writes "containsBlanks" highlight rules with an operator Excel rejects; use the equivalent formula rule
  for (const sh of wb.worksheets) {
    for (const cf of sh.conditionalFormattings || []) {
      cf.rules = cf.rules.map(r => (r.operator === 'containsBlanks' || r.type === 'containsBlanks') ? { type: 'expression', priority: r.priority, formulae: r.formulae, style: r.style } : r);
    }
  }

  // ---- header ----
  set('C5', date);
  set('G5', job.super || null);
  set('J5', job.pm || null);
  set('N5', job.jobNo || null);
  const loc = job.location || [];
  set('C7', loc[0]); set('C9', loc[1]); set('C10', loc[2]); set('C11', loc[3]);
  set('C12', job.mapPage);
  set('Q7', job.time === 'AM' ? 'X' : null);
  set('S7', job.time === 'PM' ? 'X' : null);
  ['Q7', 'S7'].forEach(a => { ws.getCell(a).alignment = { horizontal: 'center', vertical: 'middle' }; ws.getCell(a).font = { name: 'Calibri', size: 11, bold: true }; });
  const [c1 = {}, c2 = {}] = job.contacts || [];
  set('N9', c1.name);
  set('N10', c1.phone);
  if (c2.name || c2.phone) {
    set('L11', 'Contact:');
    ws.getCell('L11').alignment = { horizontal: 'right' };
    set('N11', [c2.name, c2.phone].filter(Boolean).join(': '));
  }
  set('N12', job.customer);
  set('E14', job.scopeTitle || '');
  ws.getCell('E14').alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
  ws.getCell('E14').font = { name: 'Calibri', size: 11, bold: true };

  // ---- lines ----
  const lines = job.lines || [];
  const extra = Math.max(0, lines.length - BASE_ROWS);
  insertItemRows(ws, FIRST_ROW + BASE_ROWS - 1, extra); // insert above the last item row so borders stay closed
  lines.forEach((l, i) => {
    const r = FIRST_ROW + i;
    const row = ws.getRow(r);
    if (l.kind === 'header') {
      row.getCell('E').value = l.description || '';
      row.getCell('E').font = { name: 'Calibri', size: 11, bold: true, underline: true };
      row.getCell('E').alignment = { horizontal: 'center', vertical: 'middle' };
      return;
    }
    row.getCell('A').value = l.itemNo || null;
    row.getCell('B').value = l.qty ?? null;
    row.getCell('D').value = l.unit || null;
    row.getCell('E').value = l.description || '';
    row.getCell('E').font = { name: 'Calibri', size: 11, bold: false };
    row.getCell('E').alignment = { horizontal: 'left', vertical: 'middle', shrinkToFit: true };
  });
  if (lines.length > 60) ws.pageSetup.fitToHeight = 0; // let very long jobs run onto a second page

  // ---- measure / notes ----
  const mr = 38 + extra;
  const tickFont = { ...(ws.getCell(`P${mr}`).font || {}), name: 'Wingdings', size: 14, bold: true, charset: 2 };
  const tick = (addr, ch) => { const c = ws.getCell(addr); c.value = ch || null; c.font = tickFont; c.alignment = { horizontal: 'center', vertical: 'middle' }; };
  tick(`P${mr}`, job.measure === 'yes' ? 'ü' : job.measure === 'no' ? 'û' : '');
  tick(`S${mr}`, job.measure === 'tm' ? 'ü' : '');
  const nr = 40 + extra;
  const notes = wrapNotes(job.notes, [70, 112]);
  if (notes[0]) { set(`G${nr}`, notes[0]); ws.getCell(`G${nr}`).alignment = { horizontal: 'left', vertical: 'bottom' }; }
  notes.slice(1, 7).forEach((t, i) => { set(`A${nr + 1 + i}`, t); ws.getCell(`A${nr + 1 + i}`).alignment = { horizontal: 'left', vertical: 'bottom' }; });

  // ---- other sheets: job number formulas + dates ----
  for (const sh of wb.worksheets) {
    sh.eachRow(row => row.eachCell(cell => {
      const v = cell.value;
      if (v && typeof v === 'object' && typeof v.formula === 'string' && /'?Work Order'?!\$?N\$?5/.test(v.formula)) cell.value = { formula: v.formula, result: job.jobNo || '' };
    }));
  }
  const g5 = ws.getCell('G5');
  if (g5.value && typeof g5.value === 'object' && g5.value.formula) g5.value = job.super || null;
  // DAR, Labor | Equipment and Quantities are filled in by the crew in the field — left exactly as the template has them.

  return wb.xlsx.writeBuffer();
}
