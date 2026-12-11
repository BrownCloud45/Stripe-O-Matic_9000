import ExcelJS from 'exceljs';
import fs from 'node:fs';
import path from 'node:path';
import { buildQuote, signerFor } from '../public/js/estimate.js';

const G = (size, bold = false, extra = {}) => ({ name: 'Garamond', size, bold, ...extra });
const A = (size, bold = false) => ({ name: 'Arial', size, bold });

function bidDateValue(s) {
  if (!s) return '';
  const d = new Date(s + 'T00:00:00');
  return isNaN(d) ? s : d;
}

/** Build a quote workbook laid out like the PCI "Quote" tab. */
export async function quoteWorkbook(project, items, settings, root) {
  const q = buildQuote(project, items, settings);
  const c = settings.company || {};
  const bp = project.boilerplate || settings.boilerplate || {};
  const signer = signerFor(project, settings);

  const wb = new ExcelJS.Workbook();
  wb.creator = signer.name || 'Stripe-O-Matic 9000';
  const ws = wb.addWorksheet('Quote', {
    pageSetup: { paperSize: 1, orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: { left: 0.5, right: 0.5, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } },
    views: [{ showGridLines: false }],
  });
  ws.columns = [{ width: 10.86 }, { width: 62 }, { width: 10 }, { width: 8 }, { width: 6 }, { width: 14 }];

  // ---- letterhead ----
  const logo = path.join(root, 'public', 'img', 'logo.png');
  if (fs.existsSync(logo)) {
    const id = wb.addImage({ filename: logo, extension: 'png' });
    ws.addImage(id, { tl: { col: 0.25, row: 1 }, ext: { width: 400, height: 72 } });
  }
  [3, 4, 5].forEach(r => (ws.getRow(r).height = 15));
  const right = (addr, v) => { const cell = ws.getCell(addr); cell.value = v; cell.font = G(11, true); cell.alignment = { horizontal: 'right' }; };
  right('F3', `Office: ${c.phone || ''}`);
  right('F4', c.fax ? `FAX: ${c.fax}` : '');
  right('F5', c.license ? `LIC. NO. ${c.license}` : '');

  ws.getRow(6).height = 27;
  ws.mergeCells('A6:D6');
  Object.assign(ws.getCell('A6'), { value: 'QUOTATION', font: A(18), alignment: { horizontal: 'center', vertical: 'middle' } });
  Object.assign(ws.getCell('E6'), { value: '#', font: A(10, true), alignment: { horizontal: 'right', vertical: 'middle' } });
  const qn = Number(project.quoteNumber);
  Object.assign(ws.getCell('F6'), { value: Number.isFinite(qn) && project.quoteNumber !== '' ? qn : project.quoteNumber, font: A(12, true), alignment: { horizontal: 'center', vertical: 'middle' } });
  if (c.dirNumber) {
    Object.assign(ws.getCell('E7'), { value: 'DIR#', font: A(10, true), alignment: { horizontal: 'right' } });
    Object.assign(ws.getCell('F7'), { value: c.dirNumber, font: A(10), alignment: { horizontal: 'center' } });
  }
  const label = (r, text, value, fmt) => {
    Object.assign(ws.getCell(`A${r}`), { value: text, font: A(10), alignment: { horizontal: 'right', vertical: 'top' } });
    ws.mergeCells(`B${r}:F${r}`);
    const cell = ws.getCell(`B${r}`);
    Object.assign(cell, { value, font: A(10), alignment: { horizontal: 'left', vertical: 'top', wrapText: true } });
    if (fmt) cell.numFmt = fmt;
  };
  label(8, 'AGENCY :', project.agency || '');
  label(10, 'PROJECT: ', project.title || '');
  if (String(project.title || '').length > 70) ws.getRow(10).height = 27;
  label(12, 'BID DATE:', bidDateValue(project.bidDate), 'mm/dd/yyyy');

  // ---- column headings ----
  const head = (addr, v) => Object.assign(ws.getCell(addr), { value: v, font: A(10, true), alignment: { horizontal: 'center' } });
  head('A14', 'ITEM');
  head('A15', 'NO.'); head('C15', 'QUANT.'); head('D15', 'UNIT');
  Object.assign(ws.getCell('B15'), { value: 'ITEM DESCRIPTION', font: A(10, true) });
  ['A', 'B', 'C', 'D', 'E', 'F'].forEach(col => (ws.getCell(`${col}15`).border = { bottom: { style: 'thin' } }));

  // ---- schedules (quantities only) ----
  let r = 17;
  const writeLine = l => {
    const row = ws.getRow(r);
    row.getCell(1).value = l.itemNo || '';
    row.getCell(1).alignment = { horizontal: 'center', vertical: 'top' };
    row.getCell(2).value = (l.sub ? '   – ' : '') + l.description;
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
    row.getCell(3).value = l.qty;
    row.getCell(3).numFmt = '#,##0';
    row.getCell(4).value = l.unit;
    [1, 2, 3, 4].forEach(i => { row.getCell(i).font = G(l.sub ? 8.5 : 9); if (i > 2) row.getCell(i).alignment = { ...(row.getCell(i).alignment || {}), vertical: 'top' }; });
    const lines = Math.ceil(String(l.description).length / 60);
    if (lines > 1) row.height = 13 * lines;
    r += l.sub ? 1 : 2;
  };
  for (const s of q.schedules) {
    Object.assign(ws.getCell(`B${r}`), { value: s.name + (s.includeInTotal ? '' : ' (ALTERNATE)'), font: G(9, true, { underline: true }) });
    r += 2;
    s.lines.forEach(writeLine);
    r += 2;
  }
  if (c.unionNote) { Object.assign(ws.getCell(`A${r}`), { value: c.unionNote, font: G(11, true) }); r += 2; }

  // ---- contractor's options ----
  if (q.options?.length) {
    Object.assign(ws.getCell(`B${r}`), { value: q.optionsTitle, font: G(9, true, { underline: true }) });
    r += 2;
    q.options.forEach(writeLine);
  }

  // ---- boilerplate ----
  const section = (title, list) => {
    if (!list?.length) return;
    Object.assign(ws.getCell(`A${r}`), { value: title, font: G(11, true, { underline: true }) });
    r++;
    for (const t of list) {
      ws.mergeCells(`A${r}:F${r}`);
      Object.assign(ws.getCell(`A${r}`), { value: t, font: G(11, true), alignment: { wrapText: true, vertical: 'top' } });
      const n = Math.ceil(t.length / 95);
      if (n > 1) ws.getRow(r).height = 15 * n;
      r++;
    }
  };
  r++;
  section('Inclusions:', bp.inclusions);
  section('Exclusions:', bp.exclusions);
  const gc = [...(bp.generalConditions || [])];
  if (project.addenda) gc.splice(Math.min(7, gc.length), 0, project.addenda);
  section('General Conditions:', gc);

  // ---- signature block ----
  r += 1;
  const sigRow = r;
  Object.assign(ws.getCell(`F${r}`), { value: 'Print', font: G(8) });
  r += 2;
  Object.assign(ws.getCell(`F${r}`), { value: 'Sign', font: G(8) });
  r += 1;
  const line = rr => ['E', 'F'].forEach(col => (ws.getCell(`${col}${rr}`).border = { bottom: { style: 'thin' } }));
  Object.assign(ws.getCell(`C${r}`), { value: 'Customer:', font: G(10) }); line(r); r++;
  Object.assign(ws.getCell(`C${r}`), { value: 'Job No.:', font: G(10) }); line(r); r++;
  Object.assign(ws.getCell(`A${r}`), { value: signer.name || '', font: G(10) });
  Object.assign(ws.getCell(`C${r}`), { value: 'Date:', font: G(10) }); line(r);
  const sig = path.join(root, 'public', 'img', 'signature.jpg');
  if (fs.existsSync(sig) && signer.signature) {
    const id = wb.addImage({ filename: sig, extension: 'jpeg' });
    ws.addImage(id, { tl: { col: 0.1, row: sigRow + 1 }, ext: { width: 190, height: 40 } });
  }
  r++;
  ws.mergeCells(`A${r}:B${r}`);
  Object.assign(ws.getCell(`A${r}`), { value: signer.email ? { text: signer.email, hyperlink: `mailto:${signer.email}` } : '', font: G(10, false, { color: { argb: 'FF0563C1' }, underline: true }) });
  r += 1;
  Object.assign(ws.getCell(`A${r}`), { value: `   ${(c.name || '').split('').join(' ')} `, font: G(10), alignment: { horizontal: 'center' } });
  Object.assign(ws.getCell(`B${r}`), { value: signer.phone || '', font: G(10) });
  r += 2;
  ws.mergeCells(`A${r}:F${r}`);
  Object.assign(ws.getCell(`A${r}`), { value: (c.address || '').toUpperCase(), font: G(11, true), alignment: { horizontal: 'center' } });

  ws.pageSetup.printArea = `A2:F${r}`;

  // ---- detail sheet (one per schedule, like BS A / BS B) ----
  for (const s of q.schedules) {
    const d = wb.addWorksheet(`BS ${s.code}`.slice(0, 31));
    d.columns = [
      { header: 'DETAIL', key: 'code', width: 22 }, { header: 'DESCRIPTION', key: 'name', width: 40 },
      { header: 'MEASURED', key: 'measured', width: 12 }, { header: 'AUTO', key: 'automatic', width: 10 },
      { header: 'QTY', key: 'qty', width: 10 }, { header: 'UM', key: 'unit', width: 6 },
    ];
    d.getRow(1).font = { bold: true };
    s.calc.lines.forEach(l => d.addRow({ code: l.code, name: l.item?.name || '', measured: Math.round(l.measured), automatic: Math.round(l.automatic), qty: l.qty, unit: l.item?.unit || '' }));
    d.views = [{ state: 'frozen', ySplit: 1 }];
  }

  return wb.xlsx.writeBuffer();
}
