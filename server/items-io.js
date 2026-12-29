import ExcelJS from 'exceljs';

const COLS = ['code', 'name', 'quoteDescription', 'category', 'unit', 'material', 'widthIn', 'color', 'method', 'qtyFactor',
  'lineStyle', 'skipStripeFt', 'skipGapFt', 'sfRatio', 'rpmSpacingFt', 'rpmType', 'keywords', 'auto', 'active'];

const esc = v => {
  if (v === null || v === undefined) return '';
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function itemsToCsv(items) {
  const lines = [COLS.join(',')];
  for (const it of items) {
    lines.push(COLS.map(c => esc(it[c])).join(','));
  }
  return lines.join('\r\n');
}

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows.filter(r => r.some(c => c.trim() !== ''));
}

export function csvToItems(text) {
  const rows = parseCsv(text.replace(/^﻿/, ''));
  if (!rows.length) return [];
  const head = rows[0].map(h => h.trim());
  const idx = Object.fromEntries(head.map((h, i) => [h, i]));
  if (!('code' in idx)) throw Object.assign(new Error('CSV needs a "code" column (export the catalog to see the format).'), { status: 400 });
  return rows.slice(1).map(r => {
    const get = k => (k in idx ? r[idx[k]]?.trim() : undefined);
    const o = {};
    for (const c of COLS) if (get(c) !== undefined) o[c] = get(c);
    if (o.active !== undefined) o.active = !/^(false|0|no|n)$/i.test(o.active);
    if (o.auto !== undefined) o.auto = /^(true|1|yes|y)$/i.test(o.auto);
    return o;
  });
}

/** Read the ITEMS tab of a PCI estimating workbook (same layout as Table3). */
export async function itemsFromWorkbook(buffer) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  const ws = wb.getWorksheet('ITEMS');
  if (!ws) throw Object.assign(new Error('Workbook has no ITEMS tab.'), { status: 400 });
  const val = c => {
    const v = c.value;
    if (v && typeof v === 'object') return v.result ?? v.text ?? null;
    return v;
  };
  const header = ws.getRow(1).values.map(v => String(val({ value: v }) ?? '').trim().toUpperCase());
  const col = name => header.indexOf(name);
  const need = ['ITEM_ID', 'UM'];
  if (need.some(n => col(n) < 0)) throw Object.assign(new Error('ITEMS tab must have ITEM_ID and UM columns.'), { status: 400 });
  const out = [];
  ws.eachRow((row, r) => {
    if (r === 1) return;
    const g = n => (col(n) < 0 ? null : val(row.getCell(col(n))));
    const code = g('ITEM_ID');
    if (!code) return;
    const numOrNull = v => (v === null || v === '' || isNaN(Number(v)) ? null : Number(v));
    out.push({
      code: String(code).trim(),
      unit: String(g('UM') || 'EA').trim(),
      material: g('MATERIAL') ? String(g('MATERIAL')) : '',
      widthIn: numOrNull(g('WIDTH')),
      name: g('ITEM_DESC') ? String(g('ITEM_DESC')) : undefined,
      rpmSpacingFt: numOrNull(g('RPM_SPACING')),
      rpmType: g('RPM_TYPE') ? String(g('RPM_TYPE')) : null,
      pricing: {
        floorPrice: numOrNull(g('FLOOR_PRICE')), ceilingPrice: numOrNull(g('CEILING_PRICE')),
        ceilingQty: numOrNull(g('CEILING_QTY')), floorQty: numOrNull(g('FLOOR_QTY')),
      },
    });
  });
  return out;
}
