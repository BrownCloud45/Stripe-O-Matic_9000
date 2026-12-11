// Quote log ⇄ Excel. Reads an estimator's existing quote log workbook (Quote Number | Estimator | Job-Customer Name |
// Date | Amount | Low Bidder | Listed Striping Company | Sub Bid Amount | Notes) and writes the merged log back out
// in the same layout, so the spreadsheet and Stripe-O-Matic can be kept in step.
import ExcelJS from 'exceljs';

const COLS = [
  ['quoteNumber', /^quote\s*(number|no\.?|#)$|^quote$/i, 'Quote Number', 14],
  ['estimator', /^estimator/i, 'Estimator', 18],
  ['job', /^job|customer|project|description/i, 'Job-Customer Name', 62],
  ['date', /^(bid\s*)?date/i, 'Date', 12],
  ['amount', /^amount|^quote\s*amount|^total/i, 'Amount', 14],
  ['lowBidder', /^low\s*bidder/i, 'Low Bidder', 18],
  ['listed', /^listed|striping\s*company/i, 'LISTED STRIPING COMPANY', 22],
  ['subBid', /^sub\s*bid/i, 'SUB BID AMOUNT', 15],
  ['notes', /^notes?|^comments?/i, 'NOTES', 30],
];

function val(v) {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v;
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(t => t.text).join('');
    if (v.hyperlink !== undefined || v.text !== undefined) return val(v.text);
    if (v.formula !== undefined || v.sharedFormula !== undefined) return v.result === undefined ? null : val(v.result);
    if (v.error) return null;
  }
  return v;
}
const text = v => { const x = val(v); return x === null ? '' : x instanceof Date ? x.toISOString().slice(0, 10) : String(x).trim(); };
const money = v => {
  const x = val(v);
  if (typeof x === 'number') return x;
  const s = String(x ?? '').trim();
  if (!s) return null;
  const n = Number(s.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) ? n : null;
};
function isoDate(v) {
  const x = val(v);
  if (x instanceof Date) return new Date(x.getTime() + 12 * 3600e3).toISOString().slice(0, 10); // Excel dates are midnight UTC
  if (typeof x === 'number' && x > 20000 && x < 80000) return new Date(Date.UTC(1899, 11, 30) + x * 864e5).toISOString().slice(0, 10);
  const s = String(x ?? '').trim();
  const m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (m) { const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]); return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : (s || null);
}

/** → { sheet, rows:[{quoteNumber, estimator, job, date, amount, lowBidder, listed, subBid, notes}], reservedThrough } */
export async function quoteLogFromWorkbook(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  for (const ws of wb.worksheets) {
    let headerRow = 0, map = null;
    for (let r = 1; r <= Math.min(15, ws.rowCount); r++) {
      const cells = ws.getRow(r).values.map(text);
      const qi = cells.findIndex(c => c && COLS[0][1].test(c));
      if (qi < 0) continue;
      map = {};
      cells.forEach((c, i) => {
        if (!c) return;
        const col = COLS.find(([key, re]) => !map[key] && re.test(c));
        if (col) map[col[0]] = i;
      });
      if (map.quoteNumber && map.job) { headerRow = r; break; }
      map = null;
    }
    if (!map) continue;
    const rows = [];
    let reservedThrough = 0;
    for (let r = headerRow + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const get = key => (map[key] ? row.getCell(map[key]).value : null);
      const qn = text(get('quoteNumber')).replace(/\.0+$/, '');
      if (!/^\d{2,10}$/.test(qn)) continue;
      reservedThrough = Math.max(reservedThrough, Number(qn));
      const e = {
        quoteNumber: qn,
        estimator: text(get('estimator')),
        job: text(get('job')),
        date: isoDate(get('date')),
        amount: money(get('amount')),
        lowBidder: text(get('lowBidder')),
        listed: text(get('listed')),
        subBid: money(get('subBid')),
        notes: text(get('notes')),
      };
      // numbered rows with nothing filled in are just reserved lines in the sheet, not issued quotes
      if (!e.job && e.amount === null && !e.lowBidder && !e.listed && e.subBid === null && !e.notes && !e.date) continue;
      rows.push(e);
    }
    return { sheet: ws.name, rows, reservedThrough };
  }
  throw new Error('No quote log found. The sheet needs a header row with "Quote Number" and "Job-Customer Name" columns.');
}

/** Write the merged log in the same layout as the estimator's workbook. `rows` already merged and sorted. */
export async function quoteLogWorkbook({ title = 'Quotation Sheets', rows, padThrough = 0, padEstimator = '' }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Stripe-O-Matic 9000';
  const ws = wb.addWorksheet('Quote numbers', { views: [{ state: 'frozen', ySplit: 2 }], pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  COLS.forEach(([, , , w], i) => (ws.getColumn(i + 1).width = w));
  const last = rows.length ? Math.max(...rows.map(r => Number(r.quoteNumber) || 0)) : 0;
  const all = [...rows];
  for (let n = last + 1; n <= padThrough; n++) all.push({ quoteNumber: String(n), estimator: padEstimator });
  ws.getCell('A1').value = title;
  ws.getCell('A1').font = { bold: true, size: 14 };
  ws.addTable({
    name: 'Table1', ref: 'A2', headerRow: true, totalsRow: false,
    style: { theme: 'TableStyleMedium2', showRowStripes: true },
    columns: COLS.map(([, , h]) => ({ name: h, filterButton: true })),
    rows: (all.length ? all : [{ quoteNumber: '' }]).map(r => [
      Number(r.quoteNumber) || r.quoteNumber || null, r.estimator || null, r.job || null,
      r.date && /^\d{4}-\d{2}-\d{2}$/.test(r.date) ? new Date(r.date + 'T00:00:00Z') : (r.date || null),
      r.amount ?? null, r.lowBidder || null, r.listed || null, r.subBid ?? null, r.notes || null,
    ]),
  });
  const n = all.length || 1;
  for (let i = 3; i < 3 + n; i++) {
    ws.getCell(`D${i}`).numFmt = 'm/d/yyyy';
    ws.getCell(`E${i}`).numFmt = '$#,##0.00';
    ws.getCell(`H${i}`).numFmt = '$#,##0.00';
  }
  const total = all.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  const pci = all.filter(r => String(r.listed || '').trim().toUpperCase() === 'PCI');
  const pciTotal = pci.reduce((t, r) => t + (Number(r.amount) || 0), 0);
  ws.getCell('E1').value = { formula: 'SUM(Table1[Amount])', result: total };
  ws.getCell('E1').numFmt = '$#,##0.00';
  ws.getCell('E1').font = { bold: true };
  ws.getCell('G1').value = { formula: '"PCI won: "&TEXT(SUMIF(Table1[LISTED STRIPING COMPANY],"PCI",Table1[Amount]),"$#,##0")&" across "&COUNTIF(Table1[LISTED STRIPING COMPANY],"PCI")&" quotes"', result: `PCI won: $${Math.round(pciTotal).toLocaleString('en-US')} across ${pci.length} quotes` };
  ws.getCell('G1').font = { bold: true };
  return wb.xlsx.writeBuffer();
}
