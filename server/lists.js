// Company lists under Admin: crew, equipment and material (the Job Schedule's own records), approved vendors and customer contacts.
// Handles editing, spreadsheet import with a preview, and Excel export. Field definitions are in public/js/lists.js.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import ExcelJS from 'exceljs';
import { LISTS, IMPORT_PARTS } from '../public/js/lists.js';
import { TRUCK_TYPES, EQUIPMENT_TYPES, ROLES } from '../public/js/schedule.js';
import { Schedule } from './schedule.js';
import { parseCsv } from './items-io.js';
import { cellText } from './bids.js';
import { requireAdminUser } from './auth.js';

const httpError = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max = 300) => String(v ?? '').trim().slice(0, max);
const low = v => str(v).toLowerCase().replace(/\s+/g, ' ');
const MAX_ROWS = 5000;

/** "Ortiz, Marco" and "Marco Ortiz" are the same person; "Marco Ortiz, Jr." is left alone. */
const personKey = v => {
  const parts = low(v).split(',').map(x => x.trim());
  return parts.length === 2 && parts[1] && !/^(jr|sr|ii|iii|iv)\.?$/.test(parts[1]) ? `${parts[1]} ${parts[0]}` : low(v);
};

// ---------- reading spreadsheets ----------
const norm = v => String(v ?? '').toLowerCase().replace(/#/g, ' no ').replace(/\bnumber\b|\bnum\b/g, ' no ').replace(/[^a-z0-9]+/g, '');
const columnsFor = kind => [...LISTS[kind].fields, ...IMPORT_PARTS[kind]];

/** Which spreadsheet column feeds each field, judged by its heading. */
function guessMap(kind, headers) {
  const heads = headers.map(norm), map = {}, used = new Set();
  const take = (key, names) => {
    if (map[key] !== undefined) return;
    for (const n of names) { const i = heads.findIndex((h, k) => h && h === norm(n) && !used.has(k)); if (i >= 0) { map[key] = i; used.add(i); return; } }
  };
  const cols = columnsFor(kind);
  for (const c of cols) take(c.key, [c.label]); // exact headings first, so an exported list always maps back onto itself
  for (const c of cols) take(c.key, c.aliases || []);
  return map;
}

async function readSheets(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw httpError(400, 'That file is empty.');
  if (buf.subarray(0, 4).toString('hex') === 'd0cf11e0') throw httpError(400, 'That is an older Excel file (.xls). Open it in Excel, save it as .xlsx or CSV, and import that.');
  if (buf.subarray(0, 2).toString() === 'PK') {
    const wb = new ExcelJS.Workbook();
    try { await wb.xlsx.load(buf); } catch { throw httpError(400, 'Could not read that workbook.'); }
    const clean = v => {
      if (v instanceof Date) return v.toISOString().slice(0, 10);
      if (v && typeof v === 'object' && v.error) return '';
      if (v && typeof v === 'object' && v.formula !== undefined && v.result === undefined) return '';
      const t = cellText(v).trim();
      return t === '[object Object]' ? '' : t;
    };
    return wb.worksheets.map(ws => {
      const rows = [];
      ws.eachRow((row, r) => {
        if (rows.length > MAX_ROWS + 20) return;
        const cells = [];
        row.eachCell((c, i) => { if (!c.isMerged || c.master === c) cells[i - 1] = clean(c.value); });
        rows.push({ r, cells: Array.from(cells, x => x ?? '') });
      });
      return { name: ws.name, rows: rows.filter(x => x.cells.some(Boolean)) };
    }).filter(s => s.rows.length);
  }
  if (buf.includes(0)) throw httpError(400, 'Import an Excel workbook (.xlsx) or a CSV file.');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch { text = new TextDecoder('windows-1252').decode(buf); } // Excel's plain "CSV" is not UTF-8
  return [{ name: '', rows: parseCsv(text.replace(/^\uFEFF/, '')).map((cells, i) => ({ r: i + 1, cells: cells.map(c => c.trim()) })) }];
}

/** The heading row is the one that matches the most known columns in the top of the sheet. */
function findHeader(kind, rows) {
  let best = { score: 0, at: 0 };
  rows.slice(0, 20).forEach((x, at) => { const score = Object.keys(guessMap(kind, x.cells)).length; if (score > best.score) best = { score, at }; });
  if (!best.score) best.at = Math.max(0, rows.slice(0, 20).findIndex(x => x.cells.filter(Boolean).length > 1));
  return best;
}

// ---------- turning cells into field values ----------
const OFF = /^(no|n|false|0|inactive|not active|terminated|former|left|laid off|retired|sold|scrapped|out of service|disposed|not approved|unapproved|denied|rejected|expired|discontinued|obsolete)$/i;
const UNIT_NAMES = { GALLON: 'GAL', GALLONS: 'GAL', GALS: 'GAL', LBS: 'LB', POUND: 'LB', POUNDS: 'LB', BAGS: 'BAG', BOXES: 'BOX', BX: 'BOX', EACH: 'EA', PC: 'EA', PCS: 'EA', FT: 'LF', FEET: 'LF', ROLLS: 'ROLL', RL: 'ROLL' };
const known = (list, v) => list.find(x => x.toLowerCase() === v.toLowerCase()) || v;
const unitList = v => v.split(/[|,;/&\n]+/).map(x => x.trim()).filter(Boolean); // "101 | 102" is two units
const GROUP = /\b(crews?|yard|shop|field|office|warehouse|department|dept)$/i; // a line such as "YARD CREW" on its own
const phoneText = v => (/^\d{10}$/.test(v) ? `${v.slice(0, 3)}-${v.slice(3, 6)}-${v.slice(6)}` : v);

function toRecord(kind, raw) {
  const g = k => raw[k] || '';
  const out = {};
  const join = (keys, sep = ' ') => keys.map(g).filter(Boolean).join(sep);
  for (const f of LISTS[kind].fields) {
    let v = g(f.key);
    if (f.key === 'name' && !v) v = join(['firstName', 'lastName']);
    if (f.key === 'make') v = join(['year', 'make', 'model']);
    if (f.key === 'address') v = [g('address'), g('city'), join(['state', 'zip'])].filter(Boolean).join(', ');
    if (v === '') continue; // an empty cell never erases what the app already has
    if (f.type === 'active') out.active = !OFF.test(v);
    else if (f.type === 'number') {
      const n = Number(v.replace(/[$,\s]/g, ''));
      if (!Number.isFinite(n)) throw httpError(400, `${f.label} is "${v}", which is not a number.`);
      out[f.key] = n;
    } else if (f.type === 'truck') out.truck = /truck|vehicle|trailer|\byes\b|^y$|true/i.test(v);
    else if (f.type === 'trucks') out[f.key] = unitList(v);
    else if (f.type === 'email') out[f.key] = v.replace(/[,;\s]+$/, '');
    else if (f.type === 'tel') out[f.key] = phoneText(v);
    else out[f.key] = v;
  }
  if (kind === 'crew' && out.role) out.role = known(ROLES, out.role);
  if (kind === 'materials' && out.unit) out.unit = UNIT_NAMES[out.unit.toUpperCase().replace(/\.$/, '')] || out.unit.toUpperCase();
  if (kind === 'equipment') {
    if (out.type) out.type = known([...TRUCK_TYPES, ...EQUIPMENT_TYPES], out.type);
  }
  return out;
}
const looksLikeTruck = r => (EQUIPMENT_TYPES.includes(r.type) && r.type !== 'Other' ? false
  : (TRUCK_TYPES.includes(r.type) && r.type !== 'Other') || /\b(truck|trailer|pick-?up|van|f-?[1-7]50|suv)\b/i.test(`${r.type || ''} ${r.name || ''} ${r.make || ''}`));

export class Lists {
  constructor(store) { this.store = store; this.schedule = new Schedule(store); }
  def(kind) {
    if (!Object.hasOwn(LISTS, kind)) throw httpError(404, 'Unknown list.');
    return LISTS[kind];
  }
  shared(kind) { return ['crew', 'equipment', 'materials'].includes(kind); }
  // vendors and contacts are created on first use, so older databases and backups need no migration
  rows(kind) {
    const { store } = this.def(kind);
    if (this.shared(kind)) return this.schedule.data[store];
    return ((this.store.data.lists ||= {})[store] ||= []);
  }
  counts() { return Object.fromEntries(Object.keys(LISTS).map(k => [k, this.rows(k).length])); }

  truck(unit) { const e = this.schedule.data.equipment; return e.find(x => low(x.unitNo) === low(unit)) || e.find(x => low(x.name) === low(unit)); }
  truckNames(ids) { return (ids || []).map(id => this.schedule.data.equipment.find(e => e.id === id)).filter(Boolean).map(e => e.unitNo || e.name).join(', '); }

  // ---------- one record ----------
  put(kind, body, id = null) {
    if (kind === 'crew' && typeof body.truckIds === 'string') {
      body = { ...body, truckIds: unitList(body.truckIds).map(u => {
        const t = this.truck(u);
        if (!t) throw httpError(400, `"${u}" is not on the equipment list. Add it there first.`);
        return t.id;
      }) };
    }
    if (this.shared(kind)) return this.schedule.putResource(this.def(kind).store, body, id);
    const list = this.rows(kind);
    const r = id ? list.find(x => x.id === id) : { id: crypto.randomUUID() };
    if (!r) throw httpError(404, 'That was removed. Reload the page.');
    const m = { active: true, ...r, ...body };
    const next = Object.fromEntries(this.def(kind).fields.map(f => [f.key, f.type === 'active' ? m[f.key] !== false : str(m[f.key], f.type === 'area' ? 2000 : 300)]));
    if (kind === 'vendors' && !next.name) throw httpError(400, 'Enter the vendor name.');
    if (kind === 'contacts' && !next.name && !next.company && !next.email) throw httpError(400, 'Enter a name, a company or an email.');
    // a company can have several addresses without a person's name; those are told apart by email
    const key = x => (kind === 'contacts' ? `${personKey(x.name)}|${low(x.company)}${x.name ? '' : `|${low(x.email)}`}` : low(x.name));
    if (list.some(x => x !== r && key(x) === key(next))) throw httpError(409, `"${[next.name, next.company, !next.name && next.email].filter(Boolean).join(', ')}" is already on the list.`);
    Object.assign(r, next);
    if (!id) list.push(r);
    return r;
  }
  drop(kind, id) {
    if (this.shared(kind)) return this.schedule.dropResource(this.def(kind).store, id);
    const list = this.rows(kind), at = list.findIndex(x => x.id === id);
    if (at < 0) throw httpError(404, 'Already removed.');
    list.splice(at, 1);
  }
  /** Delete several; anything on the schedule is kept and reported. */
  dropMany(kind, ids) {
    let removed = 0;
    const kept = [];
    this.backup(`before-delete-${kind}`);
    for (const id of ids) { try { this.drop(kind, id); removed++; } catch (e) { if (e.status !== 404) kept.push(this.rows(kind).find(x => x.id === id)?.name || ''); } }
    this.store.save();
    return { removed, kept };
  }

  snapshot() { return JSON.stringify({ schedule: this.schedule.data, lists: (this.store.data.lists ||= {}) }); }
  restore(text) { Object.assign(this.store.data, JSON.parse(text)); }
  backup(label) {
    const dir = path.join(this.store.dir, 'backups'), file = `lists-${new Date().toISOString().replace(/[:.]/g, '-')}-${label}.json`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, file), this.snapshot());
    const old = fs.readdirSync(dir).filter(f => f.startsWith('lists-')).sort();
    old.slice(0, Math.max(0, old.length - 30)).forEach(f => fs.unlinkSync(path.join(dir, f)));
    return file;
  }

  // ---------- import ----------
  /** The record an imported row belongs to, if the list already has it. */
  match(kind, r) {
    const list = this.rows(kind);
    if (kind === 'crew') return list.find(x => personKey(x.name) === personKey(r.name)) || (r.employeeNo && list.find(x => low(x.employeeNo) === low(r.employeeNo)));
    if (kind === 'equipment') {
      const byUnit = r.unitNo && list.find(x => low(x.unitNo) === low(r.unitNo));
      return byUnit || list.find(x => low(x.name) === low(r.name) && (!r.unitNo || !x.unitNo));
    }
    if (kind === 'contacts') {
      const fits = x => !x.company || !r.company || low(x.company) === low(r.company);
      const byEmail = r.email && list.find(x => low(x.email) === low(r.email) && fits(x) && (!x.name || !r.name));
      if (!r.name) return byEmail || list.find(x => r.company && !x.name && low(x.company) === low(r.company) && (!x.email || !r.email));
      const same = list.filter(x => personKey(x.name) === personKey(r.name));
      return same.find(x => low(x.company) === low(r.company)) || (same.length === 1 && (!r.company || !same[0].company) ? same[0] : null) || byEmail;
    }
    return list.find(x => low(x.name) === low(r.name));
  }
  importRow(kind, raw, row, seen, made) {
    const r = toRecord(kind, raw);
    // a fleet list without a name column: new machines are named after their make, ones already listed (by unit #) keep their name
    if (kind === 'equipment' && !r.name && !(r.unitNo && this.match(kind, r))) r.name = r.make || (r.unitNo && r.type) || '';
    if (!r.name && !(kind === 'equipment' && r.unitNo && this.match(kind, r)) && !(kind === 'contacts' && (r.company || r.email))) throw httpError(400, 'No name in this row.');
    const old = this.match(kind, r) || null;
    if (r.truckIds) r.truckIds = r.truckIds.map(u => {
      let t = this.truck(u);
      if (!t) { t = this.schedule.putResource('equipment', { name: `Truck ${u}`, unitNo: u, truck: true }); made.trucks.push(u); }
      return t.id;
    });
    if (old && seen.has(old.id)) throw httpError(409, `Same ${this.def(kind).one} as row ${seen.get(old.id)}.`);
    if (kind === 'crew' && r.crewId) {
      let crew = this.schedule.data.crews.find(c => low(c.name) === low(r.crewId));
      if (!crew && /^(none|no crew|n\/?a|-)$/i.test(r.crewId)) crew = { id: null };
      if (!crew) { crew = this.schedule.putResource('crews', { name: r.crewId }); made.crews.push(crew.name); }
      r.crewId = crew.id;
    }
    // "Last, First" in the file does not rename someone already listed as "First Last"
    if (old && ['crew', 'contacts'].includes(kind) && personKey(old.name) === personKey(r.name)) delete r.name;
    if (kind === 'equipment') {
      if (!old && r.truck === undefined) r.truck = looksLikeTruck(r);
      // three trucks all called "Ford F-550" are told apart by unit number, because the schedule lists them by name
      if (r.name && r.unitNo && this.rows(kind).some(x => x !== old && low(x.name) === low(r.name))) r.name = `${r.name} #${r.unitNo.replace(/^#/, '')}`;
      else if (r.name && old && low(old.name) === low(`${r.name} #${old.unitNo.replace(/^#/, '')}`)) delete r.name;
    }
    const before = old && { ...old };
    const saved = this.put(kind, r, old?.id);
    seen.set(saved.id, row);
    const show = (f, v) => (f.type === 'crew' ? this.schedule.data.crews.find(c => c.id === v)?.name || '' : f.type === 'trucks' ? this.truckNames(v) : f.type === 'truck' ? (v ? 'Truck' : 'Equipment') : f.type === 'active' ? (v === false ? 'No' : 'Yes') : String(v ?? ''));
    const changes = this.def(kind).fields.map(f => ({ label: f.label, from: before ? show(f, before[f.key]) : '', to: show(f, saved[f.key]) })).filter(c => c.from !== c.to);
    const name = saved.name || saved.company || saved.email;
    return { row, name, action: !old ? 'add' : changes.length ? 'update' : 'same', changes: old ? changes : changes.filter(c => c.to && !['Active', 'Approved'].includes(c.label)) };
  }

  /**
   * Sheet rows as field values. On a crew sheet, a row holding only a truck belongs to the person above it,
   * and a line on its own such as "YARD CREW" names the group of everyone below it.
   */
  gather(kind, rows, at, use) {
    const out = [];
    const addTrucks = (x, v) => { x.raw.truckIds = [x.raw.truckIds, v].filter(Boolean).join(' | '); };
    let group = '';
    const heading = cells => { const only = cells.filter(Boolean); return kind === 'crew' && only.length === 1 && GROUP.test(only[0]) ? only[0] : ''; };
    for (const { cells } of rows.slice(0, at)) group = heading(cells) || group;
    for (const { r, cells } of rows.slice(at + 1)) {
      if (heading(cells)) { group = heading(cells); continue; }
      const raw = Object.fromEntries(Object.entries(use).map(([k, i]) => [k, cells[i] || '']));
      const filled = Object.keys(raw).filter(k => raw[k]);
      if (!filled.length) continue;
      const last = out[out.length - 1];
      if (kind === 'crew' && last && filled.length === 1 && filled[0] === 'truckIds') { addTrucks(last.same || last, raw.truckIds); continue; }
      if (group && use.group === undefined) raw.group = group;
      // someone listed twice: the later row (and any truck rows under it) only adds trucks to the first
      const who = kind === 'crew' && personKey(raw.name || `${raw.firstName || ''} ${raw.lastName || ''}`);
      const first = who && out.find(x => x.who === who);
      if (first) { addTrucks(first, raw.truckIds); out.push({ r, raw, cells, same: first }); continue; }
      if (who) { out.push({ r, raw, cells, who }); continue; }
      out.push({ r, raw, cells });
    }
    return out;
  }

  /** Read a file and either preview the result (`apply` false, nothing is kept) or save it. */
  async import(kind, buf, { sheet, map, apply } = {}) {
    this.def(kind);
    const sheets = await readSheets(buf);
    if (!sheets.length) throw httpError(400, 'That file has no rows.');
    const ranked = sheets.map((s, i) => ({ i, ...findHeader(kind, s.rows) }));
    let pick = ranked.find(x => x.i === sheet);
    if (!pick) pick = ranked.reduce((a, b) => (b.score > a.score ? b : a));
    const { rows } = sheets[pick.i];
    const width = Math.max(...rows.map(x => x.cells.length));
    const headers = Array.from({ length: width }, (_, i) => rows[pick.at].cells[i] || '');
    const cols = columnsFor(kind);
    const guess = guessMap(kind, headers);
    const use = map ? Object.fromEntries(cols.map(c => [c.key, map[c.key]]).filter(([, i]) => Number.isInteger(i) && i >= 0 && i < width)) : guess;
    const body = rows.slice(pick.at + 1);
    if (body.length > MAX_ROWS) throw httpError(400, `That sheet has more than ${MAX_ROWS} rows. Split it into smaller files.`);

    // the preview runs the real import, then puts the data back; nothing below waits, so no other request sees the trial
    const before = this.snapshot();
    const plan = [], seen = new Map(), made = { crews: [], trucks: [] };
    try {
      for (const { r, raw, cells, same } of this.gather(kind, rows, pick.at, use)) {
        try {
          if (same) throw httpError(409, `Same crew member as row ${same.r}.${use.truckIds === undefined ? '' : ' Trucks from both rows are combined.'}`);
          plan.push(this.importRow(kind, raw, r, seen, made));
        }
        catch (e) {
          if (!e.status) throw e;
          plan.push({ row: r, name: raw.name || raw.company || cells.find(Boolean) || '', action: 'skip', reason: e.message, changes: [] });
        }
      }
    } catch (e) { this.restore(before); throw e; }
    const count = a => plan.filter(p => p.action === a).length;
    const totals = { add: count('add'), update: count('update'), same: count('same'), skip: count('skip') };
    if (!apply) this.restore(before);
    else if (totals.add || totals.update) {
      const after = this.snapshot();
      try { this.restore(before); this.backup(`before-import-${kind}`); this.restore(after); this.store.save(); }
      catch (e) { this.restore(before); throw e; }
    }
    return {
      sheets: sheets.map((s, i) => ({ i, name: s.name })), sheet: pick.i, headerRow: rows[pick.at].r,
      headers: headers.map((h, i) => ({ i, name: h, sample: body.find(x => x.cells[i])?.cells[i]?.slice(0, 40) || '' })).filter(h => h.name || h.sample),
      map: use, totals, newCrews: made.crews, newTrucks: made.trucks, plan, applied: !!apply,
    };
  }

  // ---------- export (also the blank template) ----------
  async workbook(kind) {
    const { title, fields } = this.def(kind);
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet(title);
    ws.columns = fields.map(f => ({ header: f.label, key: f.key, width: f.type === 'area' || f.key === 'address' ? 40 : f.key === 'name' || f.key === 'email' ? 30 : 18 }));
    ws.getRow(1).font = { bold: true };
    ws.views = [{ state: 'frozen', ySplit: 1 }];
    const crews = new Map(this.schedule.data.crews.map(c => [c.id, c.name]));
    for (const r of [...this.rows(kind)].sort((a, b) => low(a.name || a.company || a.email).localeCompare(low(b.name || b.company || b.email)))) {
      ws.addRow(Object.fromEntries(fields.map(f => [f.key, f.type === 'crew' ? crews.get(r[f.key]) || '' : f.type === 'trucks' ? this.truckNames(r[f.key]) : f.type === 'truck' ? (r.truck ? 'Truck' : 'Equipment') : f.type === 'active' ? (r.active === false ? 'No' : 'Yes') : r[f.key] ?? ''])));
    }
    return Buffer.from(await wb.xlsx.writeBuffer());
  }
}

/** Only administrators see and change these lists, except that vendors and contacts can be looked up by everyone. */
export function listRoutes(app, store, wrap) {
  const lists = new Lists(store);
  const admin = fn => wrap((req, res) => { requireAdminUser(req); return fn(req, res); });
  const saved = out => { store.save(); return out; };
  app.get('/api/lists', admin((req, res) => res.json(lists.counts())));
  app.get('/api/lists/:kind', wrap((req, res) => {
    const { kind } = req.params;
    if (!['vendors', 'contacts'].includes(kind)) requireAdminUser(req);
    res.json({ rows: lists.rows(kind), ...(kind === 'crew' ? { crews: lists.schedule.data.crews, equipment: lists.schedule.data.equipment } : {}),
      ...(kind === 'equipment' ? { people: lists.schedule.data.people } : {}) });
  }));
  app.get('/api/lists/:kind/export.xlsx', admin(async (req, res) => {
    const buf = await lists.workbook(req.params.kind);
    res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.set('Content-Disposition', `attachment; filename="${LISTS[req.params.kind].title.toLowerCase().replace(/ /g, '-')}.xlsx"`);
    res.send(buf);
  }));
  app.post('/api/lists/:kind/import', express.raw({ type: '*/*', limit: '30mb' }), admin(async (req, res) => {
    let map = null;
    if (req.query.map) { try { map = JSON.parse(req.query.map); } catch { throw httpError(400, 'The column choices could not be read.'); } }
    res.json(await lists.import(req.params.kind, req.body, { sheet: req.query.sheet === undefined ? undefined : Number(req.query.sheet), map, apply: req.query.apply === '1' }));
  }));
  app.post('/api/lists/:kind/delete', admin((req, res) => { lists.def(req.params.kind); res.json(lists.dropMany(req.params.kind, Array.isArray(req.body?.ids) ? req.body.ids : [])); }));
  app.post('/api/lists/:kind', admin((req, res) => res.status(201).json(saved(lists.put(req.params.kind, req.body || {})))));
  app.put('/api/lists/:kind/:id', admin((req, res) => res.json(saved(lists.put(req.params.kind, req.body || {}, req.params.id)))));
}
