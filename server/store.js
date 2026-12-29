import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DEFAULT_ESTIMATORS, findEstimator } from '../public/js/estimate.js';
import { hashPassword, publicUser } from './auth.js';
import { buildFromProject, newJob, defaultSuper, woSettings, JOB_STATUSES } from '../public/js/workorder.js';

const uid = () => crypto.randomUUID();
const isRed = h => String(h || '').toLowerCase() === '#ff0000';
export const ROLES = ['admin', 'estimator', 'office'];
const now = () => new Date().toISOString();
const httpError = (status, message) => Object.assign(new Error(message), { status });

export class Store {
  constructor(dir, { seedFile } = {}) {
    this.dir = dir;
    this.seedFile = seedFile || path.join(dir, 'seed.json');
    this.file = path.join(dir, 'db.json');
    fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
    this.load();
  }

  /** Read db.json (or start from the seed) and bring it up to date. Also used after a restore. */
  load() {
    const dir = this.dir;
    if (fs.existsSync(this.file)) {
      this.data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } else {
      const seed = JSON.parse(fs.readFileSync(this.seedFile, 'utf8'));
      this.data = {
        version: 1,
        items: seed.items.map(i => ({ id: uid(), ...i, updatedAt: now() })),
        settings: seed.settings,
        projects: [],
      };
      this.save();
    }
    this.migrate();
    this.backupDaily();
  }

  /** Bring older databases up to date without touching anything the user has set. */
  migrate() {
    const d = this.data;
    if ((d.version || 1) < 2) this.migrateV2();
    if (d.version < 3) {
      const st = d.settings;
      if (!st.quoteNumbering) {
        const c = st.company || {};
        const used = new Set(d.projects.map(p => String(p.quoteNumber)));
        st.quoteNumbering = {
          mode: 'perEstimator',
          estimators: DEFAULT_ESTIMATORS.map(e => {
            const est = { ...e, name: '', email: '', phone: '', signature: false, next: Number(e.prefix + '0'.repeat(e.digits - 2) + '1') };
            if (e.initials === 'KR') {
              Object.assign(est, { name: c.estimator || '', email: c.estimatorEmail || '', phone: c.estimatorPhone || '', signature: true });
              const fromSettings = Number(st.nextQuoteNumber) || 0;
              const maxUsed = Math.max(0, ...[...used].filter(q => q.length === e.digits && q.startsWith(e.prefix)).map(Number));
              est.next = Math.max(fromSettings, maxUsed + 1, est.next);
            }
            return est;
          }),
        };
      }
      d.version = 3;
      this.save();
    }
    if (d.version < 4) {
      // user accounts: one per estimator log, all with the temporary password "password"; KR is the administrator
      d.users ||= [];
      d.sessions ||= {};
      for (const e of d.settings.quoteNumbering?.estimators || []) {
        if (d.users.some(u => u.initials === e.initials)) continue;
        d.users.push(this.newUser({ username: e.initials.toLowerCase(), name: e.name || '', initials: e.initials, role: e.initials === 'KR' ? 'admin' : 'estimator', password: process.env.INITIAL_PASSWORD || 'password' }));
      }
      if (!d.users.some(u => u.role === 'admin')) d.users.push(this.newUser({ username: 'admin', name: 'Administrator', initials: '', role: 'admin', password: process.env.INITIAL_PASSWORD || 'password' }));
      // projects without an estimator: assign by quote number pattern
      for (const p of d.projects) {
        if (p.estimator) continue;
        const q = String(p.quoteNumber || '');
        const e = (d.settings.quoteNumbering?.estimators || []).find(x => q.length === Number(x.digits) && q.startsWith(String(x.prefix)));
        if (e) p.estimator = e.initials;
      }
      delete d.settings.adminPin;
      d.version = 4;
      this.save();
    }
    if (d.version < 5) {
      // Jobs / work orders
      d.jobs ||= [];
      d.settings.workOrders ||= woSettings({});
      d.version = 5;
      this.save();
    }
    if (d.version < 6) {
      // Bid schedule + calendar
      d.bids ||= [];
      d.events ||= [];
      d.version = 6;
      this.save();
    }
    if (d.version < 7) {
      // red rows in the bid schedule workbook are PCI prime bids
      for (const b of d.bids || []) if (b.kind !== 'meeting' && isRed(b.highlight)) b.prime = true;
      d.version = 7;
      this.save();
    }
    if (d.version < 8) d.version = 8; // (operational minimums — removed with pricing in v10)
    if (d.version < 9) {
      // DIR registration is the company's, not the project's — one number, set by an administrator
      d.settings.company ||= {};
      d.settings.company.dirNumber ||= '1000813536';
      d.version = 9;
      this.save();
    }
    if (d.version < 10) {
      // pricing moved out of Stripe-O-Matic: keep a copy of the database, then drop every price
      try {
        fs.mkdirSync(path.join(this.dir, 'backups'), { recursive: true });
        fs.writeFileSync(path.join(this.dir, 'backups', `db-before-pricing-removal-${Date.now()}.json`), JSON.stringify(d));
      } catch {}
      for (const it of d.items || []) { delete it.pricing; delete it.minCharge; delete it.minGroup; }
      const pr = d.settings.pricing || {};
      d.settings.pricing = { rpmOverage: pr.rpmOverage ?? 1.1, defaultRpmAdhesive: pr.defaultRpmAdhesive || 'bitumen' };
      for (const p of d.projects || []) {
        delete p.priceOverrides;
        for (const s of p.schedules || []) { for (const l of s.manualLines || []) delete l.unitPrice; if (s.options) delete s.options.minimums; }
        for (const o of p.contractorOptions || []) delete o.unitPrice;
      }
      d.version = 10;
      this.save();
    }
    d.jobs ||= [];
    d.bids ||= [];
    d.events ||= [];
  }

  // ---------- users ----------
  newUser({ username, name = '', initials = '', role = 'estimator', password = 'password' }) {
    const { salt, hash } = hashPassword(password);
    return { id: uid(), username: String(username).trim().toLowerCase(), name, initials: String(initials || '').toUpperCase(), role, active: true, prefs: {}, salt, passwordHash: hash, createdAt: now() };
  }
  listUsers() { return this.data.users.map(publicUser); }
  createUser(body) {
    const username = String(body.username || '').trim().toLowerCase();
    if (!/^[a-z0-9._-]{2,32}$/.test(username)) throw httpError(400, 'Username: 2–32 letters, numbers, . _ -');
    if (this.data.users.some(u => u.username === username)) throw httpError(409, `Username "${username}" is taken.`);
    if (body.role !== undefined && !ROLES.includes(body.role)) throw httpError(400, 'Unknown role.');
    const u = this.newUser({ ...body, username, password: body.password || 'password' });
    this.data.users.push(u);
    this.save();
    return publicUser(u);
  }
  updateUser(id, body, actor) {
    const u = this.data.users.find(x => x.id === id);
    if (!u) throw httpError(404, 'User not found.');
    if (body.username !== undefined) {
      const un = String(body.username).trim().toLowerCase();
      if (!/^[a-z0-9._-]{2,32}$/.test(un)) throw httpError(400, 'Username: 2–32 letters, numbers, . _ -');
      if (this.data.users.some(x => x.username === un && x.id !== id)) throw httpError(409, `Username "${un}" is taken.`);
      u.username = un;
    }
    if (body.role !== undefined && !ROLES.includes(body.role)) throw httpError(400, 'Unknown role.');
    for (const k of ['name', 'role', 'active']) if (body[k] !== undefined) u[k] = body[k];
    if (body.initials !== undefined) u.initials = String(body.initials).toUpperCase();
    if (u.id === actor?.id && (u.role !== 'admin' || u.active === false)) throw httpError(400, 'You cannot remove your own administrator access.');
    if (body.resetPassword) { const { salt, hash } = hashPassword(body.resetPassword === true ? 'password' : body.resetPassword); u.salt = salt; u.passwordHash = hash; }
    if (u.active === false) this.dropSessions(u.id);
    this.save();
    return publicUser(u);
  }
  deleteUser(id, actor) {
    if (id === actor?.id) throw httpError(400, 'You cannot delete your own account.');
    this.data.users = this.data.users.filter(u => u.id !== id);
    this.dropSessions(id);
    this.save();
  }
  dropSessions(userId) {
    for (const [k, s] of Object.entries(this.data.sessions || {})) if (s.userId === userId) delete this.data.sessions[k];
  }
  setPassword(user, password) {
    if (String(password || '').length < 6) throw httpError(400, 'Use at least 6 characters.');
    const { salt, hash } = hashPassword(password);
    user.salt = salt; user.passwordHash = hash; user.passwordChangedAt = now();
    this.save();
  }
  setPrefs(user, prefs) {
    const allowed = ['rightButton', 'leftButton', 'zoomSpeed', 'itemHotkeys'];
    const clean = Object.fromEntries(Object.entries(prefs || {}).filter(([k]) => allowed.includes(k)));
    if ('itemHotkeys' in clean) {
      // { "1": "D.22", "Shift+D": "D.38", "F2": "..." } — hotkey -> catalog item code
      const hk = clean.itemHotkeys;
      clean.itemHotkeys = hk && typeof hk === 'object' && !Array.isArray(hk)
        ? Object.fromEntries(Object.entries(hk).filter(([k, v]) => /^(Shift\+)?([A-Z0-9]|F([1-9]|1[0-2]))$/.test(k) && typeof v === 'string' && v && v.length <= 64).slice(0, 200))
        : {};
    }
    user.prefs = { ...(user.prefs || {}), ...clean };
    this.save();
    return user.prefs;
  }

  // ---------- quote logs ----------
  quoteLogs() {
    const s = this.data.settings;
    const qn = s.quoteNumbering || { mode: 'single', estimators: [] };
    const row = p => ({ id: p.id, quoteNumber: String(p.quoteNumber), estimator: p.estimator || '', agency: p.agency, title: p.title, bidDate: p.bidDate, status: p.status, createdAt: p.createdAt, total: null });
    const projects = this.data.projects.map(row);
    const sheets = this.data.logSheets || {};
    if (qn.mode !== 'perEstimator') return { mode: 'single', logs: [{ initials: '', name: 'Company log', next: s.nextQuoteNumber, entries: projects, sheet: sheets._ || null }] };
    const logs = qn.estimators.map(e => ({
      ...e,
      sheet: sheets[e.initials] || null,
      entries: projects.filter(p => p.estimator === e.initials || (!p.estimator && p.quoteNumber.length === Number(e.digits) && p.quoteNumber.startsWith(String(e.prefix)))),
    }));
    const placed = new Set(logs.flatMap(l => l.entries.map(x => x.id)));
    const other = projects.filter(p => !placed.has(p.id));
    return { mode: 'perEstimator', logs, other };
  }

  /** Upload the estimator's Excel quote log: the sheet's rows replace what was uploaded before for that log. */
  importLogSheet(initials, parsed, fileName, user) {
    const s = this.data.settings, qn = s.quoteNumbering || {};
    const per = qn.mode === 'perEstimator';
    const isAdmin = user.role === 'admin';
    let key = '_', e = null;
    if (per) {
      e = findEstimator(s, initials);
      if (!e) throw httpError(404, 'No such quote log.');
      if (!isAdmin && user.initials !== e.initials) throw httpError(403, 'You can only upload your own quote log.');
      key = e.initials;
    } else if (!isAdmin) throw httpError(403, 'Only administrators can change the company quote log.');
    this.data.logSheets ||= {};
    const prev = new Map((this.data.logSheets[key]?.rows || []).map(r => [r.quoteNumber, JSON.stringify(r)]));
    const next = new Map(parsed.rows.map(r => [r.quoteNumber, JSON.stringify(r)]));
    let added = 0, changed = 0, removed = 0;
    for (const [k, v] of next) { if (!prev.has(k)) added++; else if (prev.get(k) !== v) changed++; }
    for (const k of prev.keys()) if (!next.has(k)) removed++;
    this.data.logSheets[key] = { fileName: String(fileName || '').slice(0, 200), sheetName: parsed.sheet, importedAt: new Date().toISOString(), importedBy: user.initials || user.username, reservedThrough: parsed.reservedThrough || 0, rows: parsed.rows };
    // never hand out a number the spreadsheet already used
    const projNums = new Set(this.data.projects.map(p => String(p.quoteNumber)));
    const fits = n => !per || (String(n).length === Number(e.digits) && String(n).startsWith(String(e.prefix)));
    const nums = parsed.rows.map(r => Number(r.quoteNumber)).filter(n => Number.isFinite(n) && fits(n));
    const maxUsed = nums.length ? Math.max(...nums) : 0;
    let bumped = null;
    if (per) { if (maxUsed && maxUsed >= (Number(e.next) || 0)) { e.next = maxUsed + 1; bumped = e.next; } }
    else if (maxUsed && maxUsed >= (Number(s.nextQuoteNumber) || 0)) { s.nextQuoteNumber = maxUsed + 1; bumped = s.nextQuoteNumber; }
    const matched = parsed.rows.filter(r => projNums.has(r.quoteNumber)).length;
    this.save();
    return { rows: parsed.rows.length, added, changed, removed, matched, nextBumpedTo: bumped, logs: this.quoteLogs() };
  }

  /** The log as one list (spreadsheet rows + Stripe-O-Matic quotes), newest number last — used for the Excel download. */
  mergedLog(initials) {
    const data = this.quoteLogs();
    const log = data.mode === 'perEstimator' ? data.logs.find(l => l.initials === String(initials || '').toUpperCase()) : data.logs[0];
    if (!log) throw httpError(404, 'No such quote log.');
    const sheet = log.sheet || { rows: [] };
    const byNum = new Map(sheet.rows.map(r => [r.quoteNumber, { ...r }]));
    for (const p of log.entries) {
      const r = byNum.get(p.quoteNumber) || { quoteNumber: p.quoteNumber, estimator: log.name || p.estimator || '', job: '', date: null, amount: null, lowBidder: '', listed: '', subBid: null, notes: '' };
      if (!r.job) r.job = [p.agency, p.title].filter(Boolean).join(' - ').replace(/\*+/g, '').trim();
      if (!r.date) r.date = p.bidDate || (p.createdAt || '').slice(0, 10) || null;
      if (!r.listed && p.status === 'Won') r.listed = 'PCI';
      if (!r.estimator) r.estimator = log.name || p.estimator || '';
      byNum.set(p.quoteNumber, r);
    }
    const rows = [...byNum.values()].sort((a, b) => String(a.quoteNumber).localeCompare(String(b.quoteNumber), undefined, { numeric: true }));
    return { log, rows, padThrough: Math.max(sheet.reservedThrough || 0, 0), padEstimator: log.name || '' };
  }

  /** Edit one estimator log. Owners may change their next # and contact details; admins may change everything. */
  updateLog(initials, body, user) {
    const qn = this.data.settings.quoteNumbering;
    const isAdmin = user.role === 'admin';
    if (!qn || qn.mode !== 'perEstimator') {
      if (!isAdmin) throw httpError(403, 'Only administrators can change the company quote log.');
      if (body.next !== undefined) this.data.settings.nextQuoteNumber = Number(body.next) || this.data.settings.nextQuoteNumber;
      this.save();
      return this.quoteLogs();
    }
    const e = findEstimator(this.data.settings, initials);
    if (!e) throw httpError(404, 'No such quote log.');
    if (!isAdmin && user.initials !== e.initials) throw httpError(403, 'You can only edit your own quote log.');
    const own = ['next', 'name', 'email', 'phone'];
    const adminOnly = ['prefix', 'digits', 'signature'];
    const patch = {};
    for (const k of own) if (body[k] !== undefined) patch[k] = k === 'next' ? (Number(body[k]) || e.next) : String(body[k]);
    for (const k of adminOnly) if (body[k] !== undefined && body[k] !== e[k]) {
      if (!isAdmin) throw httpError(403, 'Only administrators can change the first digit, length or signature setting.');
      patch[k] = k === 'digits' ? Number(body[k]) : k === 'signature' ? !!body[k] : String(body[k]);
    }
    const pre = qn.estimators.map(x => String(x === e && patch.prefix !== undefined ? patch.prefix : x.prefix));
    if (new Set(pre).size !== pre.length) throw httpError(400, 'Two logs would share the same first digit.');
    Object.assign(e, patch);
    this.save();
    return this.quoteLogs();
  }

  migrateV2() {
    const d = this.data;
    let seed = { items: [] };
    try { seed = JSON.parse(fs.readFileSync(this.seedFile, 'utf8')); } catch {}
    const byCode = Object.fromEntries(seed.items.map(i => [i.code, i]));
    for (const it of d.items) {
      const s = byCode[it.code];
      if (!it.color && s?.color) it.color = s.color;
      if (!it.lineStyle) it.lineStyle = s?.lineStyle || 'solid';
      if (it.skipStripeFt === undefined) it.skipStripeFt = s?.skipStripeFt ?? null;
      if (it.skipGapFt === undefined) it.skipGapFt = s?.skipGapFt ?? null;
    }
    d.version = 2;
  }

  save() {
    const tmp = this.file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  backupDaily() {
    const day = new Date().toISOString().slice(0, 10);
    const target = path.join(this.dir, 'backups', `db-${day}.json`);
    if (!fs.existsSync(target)) fs.copyFileSync(this.file, target);
    const files = fs.readdirSync(path.join(this.dir, 'backups')).filter(f => f.startsWith('db-')).sort();
    files.slice(0, Math.max(0, files.length - 30)).forEach(f => fs.unlinkSync(path.join(this.dir, 'backups', f)));
  }

  // ---------- items ----------
  cleanItem(body, existing = {}) {
    const n = v => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Number(v));
    const it = { ...existing, ...body };
    it.code = String(it.code || '').trim();
    if (!it.code) throw httpError(400, 'Item code is required.');
    it.name = String(it.name || it.code).trim();
    it.unit = String(it.unit || 'EA').toUpperCase();
    it.method = ['line', 'area', 'count'].includes(it.method) ? it.method : (it.unit === 'LF' ? 'line' : it.unit === 'SF' ? 'area' : 'count');
    it.qtyFactor = n(it.qtyFactor) ?? 1;
    it.widthIn = n(it.widthIn);
    it.sfRatio = n(it.sfRatio);
    it.rpmSpacingFt = n(it.rpmSpacingFt);
    it.rpmType = it.rpmType ? String(it.rpmType).trim().toUpperCase() : null;
    it.lineStyle = it.lineStyle === 'skip' ? 'skip' : 'solid';
    it.skipStripeFt = it.lineStyle === 'skip' ? (n(it.skipStripeFt) ?? 12) : n(it.skipStripeFt);
    it.skipGapFt = it.lineStyle === 'skip' ? (n(it.skipGapFt) ?? 36) : n(it.skipGapFt);
    it.color = it.color ? String(it.color).trim() : '';
    delete it.pricing; delete it.minCharge; delete it.minGroup; // pricing lives outside Stripe-O-Matic
    it.active = it.active !== false;
    it.auto = !!it.auto;
    it.updatedAt = now();
    return it;
  }

  upsertItem(body) {
    const items = this.data.items;
    const idx = body.id ? items.findIndex(i => i.id === body.id) : -1;
    const clean = this.cleanItem(body, idx >= 0 ? items[idx] : {});
    const dupe = items.find(i => i.code.toLowerCase() === clean.code.toLowerCase() && i.id !== clean.id);
    if (dupe) throw httpError(409, `Item code "${clean.code}" already exists.`);
    if (idx >= 0) {
      const oldCode = items[idx].code;
      items[idx] = clean;
      if (oldCode !== clean.code) this.renameItemCode(oldCode, clean.code);
    } else {
      clean.id = uid();
      items.push(clean);
    }
    this.save();
    return clean;
  }

  renameItemCode(from, to) {
    for (const p of this.data.projects) {
      for (const m of p.measurements || []) if (m.itemCode === from) m.itemCode = to;
    }
  }

  get iconDir() { return path.join(this.dir, 'icons'); }

  setItemIcon(id, svgText) {
    const it = this.data.items.find(i => i.id === id);
    if (!it) throw httpError(404, 'Item not found.');
    const svg = String(svgText || '').replace(/^\uFEFF/, '').trim();
    if (!/^(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(svg)) throw httpError(400, 'Icons must be SVG files.');
    if (svg.length > 512 * 1024) throw httpError(413, 'SVG icon is too large (max 512 KB).');
    fs.mkdirSync(this.iconDir, { recursive: true });
    fs.writeFileSync(path.join(this.iconDir, `${id}.svg`), svg);
    it.icon = `${id}.svg?v=${Date.now().toString(36)}`;
    it.updatedAt = now();
    this.save();
    return it;
  }

  removeItemIcon(id) {
    const it = this.data.items.find(i => i.id === id);
    if (!it) throw httpError(404, 'Item not found.');
    const f = path.join(this.iconDir, `${id}.svg`);
    if (fs.existsSync(f)) fs.unlinkSync(f);
    delete it.icon;
    this.save();
    return it;
  }

  deleteItem(id) {
    const it = this.data.items.find(i => i.id === id);
    if (!it) throw httpError(404, 'Item not found.');
    const used = this.data.projects.some(p => (p.measurements || []).some(m => m.itemCode === it.code));
    if (used) throw httpError(409, `"${it.code}" is used in a take-off. Mark it inactive instead.`);
    this.data.items = this.data.items.filter(i => i.id !== id);
    const f = path.join(this.iconDir, `${id}.svg`);
    if (fs.existsSync(f)) fs.unlinkSync(f);
    this.save();
  }

  /** Empty the item catalog (a copy is kept in data/backups). Take-offs keep their measurements. */
  clearItems() {
    const n = this.data.items.length;
    fs.mkdirSync(path.join(this.dir, 'backups'), { recursive: true });
    const file = path.join(this.dir, 'backups', `items-before-clear-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(file, JSON.stringify(this.data.items, null, 1));
    this.data.items = [];
    this.save();
    return { removed: n, backup: path.basename(file) };
  }

  importItems(rows, { pricingOnlyForExisting = false } = {}) {
    let created = 0, updated = 0;
    const errors = [];
    for (const row of rows) {
      try {
        const existing = this.data.items.find(i => i.code.toLowerCase() === String(row.code || '').trim().toLowerCase());
        if (existing) {
          const patch = pricingOnlyForExisting
            ? { rpmSpacingFt: row.rpmSpacingFt ?? existing.rpmSpacingFt, rpmType: row.rpmType ?? existing.rpmType }
            : row;
          Object.assign(existing, this.cleanItem(patch, existing));
          updated++;
        } else {
          this.data.items.push({ ...this.cleanItem(row), id: uid() });
          created++;
        }
      } catch (e) { errors.push(`${row.code || '(blank)'}: ${e.message}`); }
    }
    this.save();
    return { created, updated, errors };
  }

  // ---------- projects ----------
  defaultSchedule(code = 'A', name = 'BASE BID SCHEDULE A') {
    return {
      id: uid(), code, name, includeInTotal: true, quoteMode: 'lumpsum',
      options: { layout: true, removals: false, rpms: true, rpmAdhesive: this.data.settings.pricing?.defaultRpmAdhesive || 'bitumen' },
      lumpSum: { itemNo: '', description: 'INSTALL THERMOPLASTIC TRAFFIC STRIPING, LEGENDS AND MARKINGS AND SIGNING PER SIGNING AND STRIPING PLANS' },
      manualLines: [], itemNumbers: {}, lineDescriptions: {},
    };
  }

  /** Next quote number without using it up. */
  peekQuoteNumber(estimator) { return this.allocateQuoteNumber(estimator, true); }

  /** Take the next number from the app-wide log or the estimator's own log, skipping numbers already used. */
  allocateQuoteNumber(estimator, peek = false) {
    const s = this.data.settings;
    const used = new Set(this.data.projects.map(p => String(p.quoteNumber)));
    for (const sh of Object.values(this.data.logSheets || {})) for (const r of sh.rows || []) used.add(String(r.quoteNumber));
    if ((s.quoteNumbering?.mode || 'single') === 'single') {
      let n = Number(s.nextQuoteNumber) || 1;
      while (used.has(String(n))) n++;
      if (!peek) s.nextQuoteNumber = n + 1;
      return String(n);
    }
    const e = findEstimator(s, estimator);
    if (!e) throw httpError(400, estimator ? `No quote log for estimator "${estimator}".` : 'Pick an estimator — quote numbers come from each estimator\'s own log.');
    let n = Number(e.next) || Number(e.prefix + '0'.repeat(Math.max(0, (e.digits || 5) - 2)) + '1');
    while (used.has(String(n))) n++;
    if (!peek) e.next = n + 1;
    return String(n);
  }

  createProject(body) {
    const s = this.data.settings;
    const estimator = body.estimator ? String(body.estimator).toUpperCase() : '';
    const custom = body.quoteNumber && !body.autoNumber ? String(body.quoteNumber).trim() : '';
    if (custom && this.data.projects.some(p => String(p.quoteNumber) === custom)) throw httpError(409, `Quote #${custom} is already used.`);
    const quoteNumber = custom || this.allocateQuoteNumber(estimator);
    const p = {
      id: uid(),
      quoteNumber,
      estimator,
      agency: body.agency || '',
      title: body.title || 'Untitled project',
      bidDate: body.bidDate || '',
      addenda: body.addenda || '',
      status: 'Draft',
      location: body.location || null,
      schedules: [this.defaultSchedule()],
      measurements: [],
      boilerplate: JSON.parse(JSON.stringify(s.boilerplate || {})),
      createdAt: now(), updatedAt: now(),
    };
    this.data.projects.unshift(p);
    this.save();
    return p;
  }

  getProject(id) {
    const p = this.data.projects.find(x => x.id === id);
    if (!p) throw httpError(404, 'Project not found.');
    return p;
  }

  updateProject(id, body) {
    const p = this.getProject(id);
    const { id: _i, createdAt, dirNumber, ...rest } = body; // DIR # is company-wide (Admin → Company)
    Object.assign(p, rest, { updatedAt: now() });
    this.save();
    return p;
  }

  deleteProject(id) {
    this.getProject(id);
    const p = this.getProject(id);
    for (const j of this.data.jobs || []) if (j.projectId === id) { j.projectId = null; j.agency = p.agency; j.title = p.title; }
    for (const b of this.data.bids || []) if (b.projectId === id) b.projectId = null;
    this.data.projects = this.data.projects.filter(x => x.id !== id);
    this.save();
  }

  duplicateProject(id, estimator) {
    const src = this.getProject(id);
    const copy = JSON.parse(JSON.stringify(src));
    const idMap = {};
    copy.id = uid();
    copy.title = `${src.title} (copy)`;
    copy.estimator = estimator ?? src.estimator;
    copy.quoteNumber = this.allocateQuoteNumber(copy.estimator);
    copy.schedules.forEach(s => { const n = uid(); idMap[s.id] = n; s.id = n; });
    copy.measurements.forEach(m => { m.id = uid(); m.scheduleId = idMap[m.scheduleId]; });
    copy.createdAt = copy.updatedAt = now();
    copy.status = 'Draft';
    const from = path.join(this.dir, 'plans', src.id), to = path.join(this.dir, 'plans', copy.id);
    if (fs.existsSync(from)) fs.cpSync(from, to, { recursive: true });
    this.data.projects.unshift(copy);
    this.save();
    return copy;
  }

  // ---------- jobs (work orders) ----------
  jobSummary(j) {
    const p = j.projectId ? this.data.projects.find(x => x.id === j.projectId) : null;
    return {
      id: j.id, jobNo: j.jobNo, status: j.status, date: j.date, super: j.super, pm: j.pm, customer: j.customer,
      location: j.location, projectId: j.projectId, quoteNumber: p?.quoteNumber ?? j.quoteNumber, agency: p?.agency ?? j.agency ?? '',
      title: p?.title ?? j.title ?? '', lines: (j.lines || []).filter(l => l.kind === 'item').length,
      createdBy: j.createdBy, createdAt: j.createdAt, updatedAt: j.updatedAt,
    };
  }
  listJobs() { return this.data.jobs.map(j => this.jobSummary(j)); }
  getJob(id) {
    const j = this.data.jobs.find(x => x.id === id);
    if (!j) throw httpError(404, 'Job not found.');
    return j;
  }
  checkJobNo(jobNo, id) {
    const n = String(jobNo || '').trim();
    if (n && this.data.jobs.some(j => j.id !== id && String(j.jobNo).trim().toLowerCase() === n.toLowerCase())) throw httpError(409, `Job No. ${n} is already used.`);
    return n;
  }
  cleanJob(body, existing = {}) {
    const j = { ...existing, ...body };
    const str = v => String(v ?? '');
    j.jobNo = this.checkJobNo(j.jobNo, existing.id);
    j.status = JOB_STATUSES.includes(j.status) ? j.status : 'Open';
    for (const k of ['date', 'super', 'pm', 'time', 'mapPage', 'customer', 'scopeTitle', 'notes', 'quoteNumber']) j[k] = str(j[k]);
    j.super = j.super.toUpperCase(); j.pm = j.pm.toUpperCase();
    j.time = ['AM', 'PM'].includes(j.time) ? j.time : '';
    j.measure = ['yes', 'no', 'tm'].includes(j.measure) ? j.measure : 'yes';
    j.location = [0, 1, 2, 3].map(i => str(j.location?.[i]));
    j.contacts = [0, 1].map(i => ({ name: str(j.contacts?.[i]?.name), phone: str(j.contacts?.[i]?.phone) }));
    j.lines = (Array.isArray(j.lines) ? j.lines : []).slice(0, 400).map(l => ({
      id: str(l.id) || uid().slice(0, 8), kind: l.kind === 'header' ? 'header' : 'item',
      code: str(l.code), schedule: str(l.schedule), itemNo: str(l.itemNo),
      qty: l.qty === '' || l.qty === null || l.qty === undefined || isNaN(Number(l.qty)) ? null : Number(l.qty),
      unit: str(l.unit).toUpperCase(), description: str(l.description),
    }));
    const b = j.breakdown || {};
    j.breakdown = { columns: Array.isArray(b.columns) ? b.columns : [], rows: Array.isArray(b.rows) ? b.rows : [] };
    j.updatedAt = now();
    return j;
  }
  /** New job — from a project (quote + take-off) or blank. */
  createJob(body, user) {
    const s = this.data.settings;
    let base = {};
    if (body.projectId) {
      const p = this.getProject(body.projectId);
      const built = buildFromProject(p, this.data.items, s, { includeOther: !!body.includeOther });
      base = {
        projectId: p.id, quoteNumber: String(p.quoteNumber || ''), pm: p.estimator || '',
        super: defaultSuper(s, p.estimator), ...built,
      };
    }
    const j = this.cleanJob(newJob({ ...base, ...Object.fromEntries(Object.entries(body).filter(([k]) => ['jobNo', 'date', 'customer', 'status'].includes(k))) }));
    j.id = uid();
    j.createdBy = user?.initials || user?.username || '';
    j.createdAt = now();
    this.data.jobs.unshift(j);
    this.save();
    return j;
  }
  updateJob(id, body) {
    const j = this.getJob(id);
    const { id: _i, createdAt, createdBy, projectId, ...rest } = body || {};
    Object.assign(j, this.cleanJob(rest, j));
    this.save();
    return j;
  }
  /** Replace the job's lines (and breakdown, scope, location if blank) with a fresh build from its project. */
  rebuildJob(id, { includeOther = false } = {}) {
    const j = this.getJob(id);
    if (!j.projectId) throw httpError(400, 'This job is not linked to a project.');
    const p = this.getProject(j.projectId);
    const built = buildFromProject(p, this.data.items, this.data.settings, { includeOther });
    j.lines = built.lines;
    j.breakdown = built.breakdown;
    j.scopeTitle = built.scopeTitle;
    if (!j.location.some(Boolean)) j.location = built.location;
    j.quoteNumber = String(p.quoteNumber || '');
    j.updatedAt = now();
    this.save();
    return j;
  }
  deleteJob(id) {
    this.getJob(id);
    this.data.jobs = this.data.jobs.filter(j => j.id !== id);
    if (this.data.schedule?.bookings) this.data.schedule.bookings = this.data.schedule.bookings.filter(b => b.jobId !== id);
    this.save();
  }

  // ---------- bid schedule ----------
  cleanBid(body, existing = {}) {
    const b = { ...existing, ...body };
    const str = v => String(v ?? '').trim();
    const numOrNull = v => (v === '' || v === null || v === undefined ? null : Number.isFinite(Number(String(v).replace(/[$,\s]/g, ''))) ? Number(String(v).replace(/[$,\s]/g, '')) : null);
    b.date = str(b.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b.date)) throw httpError(400, 'Pick a bid date.');
    b.time = /^\d{2}:\d{2}$/.test(str(b.time)) ? str(b.time) : '';
    b.pm = str(b.pm).toUpperCase().slice(0, 6);
    b.description = str(b.description);
    if (!b.description) throw httpError(400, 'Job description is required.');
    for (const k of ['agency', 'resource', 'lowBidder', 'lowSub', 'notes']) b[k] = str(b[k]);
    b.type = str(b.type).toUpperCase().slice(0, 6);
    b.engEstimate = numOrNull(b.engEstimate);
    b.pciQuote = numOrNull(b.pciQuote);
    const lsq = b.lowSubQuote;
    b.lowSubQuote = numOrNull(lsq) ?? (str(lsq) || null);
    b.kind = b.kind === 'meeting' ? 'meeting' : 'bid';
    b.prime = b.prime === true || b.prime === 'true' || b.prime === 'on' || b.prime === 1;
    b.highlight = /^#[0-9a-f]{6}$/i.test(str(b.highlight)) ? str(b.highlight) : '';
    b.projectId = b.projectId && this.data.projects.some(p => p.id === b.projectId) ? b.projectId : null;
    b.updatedAt = now();
    return b;
  }
  bidView(b) {
    const p = b.projectId ? this.data.projects.find(x => x.id === b.projectId) : null;
    return { ...b, project: p ? { id: p.id, quoteNumber: p.quoteNumber, status: p.status, total: null } : null };
  }
  listBids() {
    return [...this.data.bids].sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99') || a.pm.localeCompare(b.pm)).map(b => this.bidView(b));
  }
  getBid(id) {
    const b = this.data.bids.find(x => x.id === id);
    if (!b) throw httpError(404, 'Bid not found.');
    return b;
  }
  createBid(body, user) {
    const b = this.cleanBid(body);
    b.id = uid(); b.createdBy = user?.initials || user?.username || ''; b.createdAt = now();
    this.data.bids.push(b);
    this.save();
    return this.bidView(b);
  }
  updateBid(id, body) {
    const b = this.getBid(id);
    const { id: _i, createdAt, createdBy, ...rest } = body || {};
    Object.assign(b, this.cleanBid(rest, b));
    this.save();
    return this.bidView(b);
  }
  deleteBid(id) {
    this.getBid(id);
    this.data.bids = this.data.bids.filter(b => b.id !== id);
    this.save();
  }
  /** Merge rows from the bid schedule workbook: same date + time + description + agency updates, anything else is added. */
  importBids(rows, user) {
    const key = r => [r.date, r.time, String(r.description).trim().toLowerCase(), String(r.agency).trim().toLowerCase()].join('|');
    const have = new Map(this.data.bids.map(b => [key(b), b]));
    let created = 0, updated = 0;
    const errors = [];
    for (const r of rows) {
      try {
        const ex = have.get(key(r));
        if (ex) { Object.assign(ex, this.cleanBid({ ...r, projectId: ex.projectId }, ex)); updated++; }
        else {
          const b = this.cleanBid({ ...r, prime: r.prime ?? isRed(r.highlight) });
          b.id = uid(); b.createdBy = user?.initials || user?.username || 'import'; b.createdAt = now();
          this.data.bids.push(b); have.set(key(b), b); created++;
        }
      } catch (e) { errors.push(`${r.date} ${r.description?.slice(0, 40)}: ${e.message}`); }
    }
    this.save();
    return { created, updated, errors: errors.slice(0, 20) };
  }
  /** Create (or open) the quote for a bid schedule row. */
  quoteForBid(id, estimator) {
    const b = this.getBid(id);
    if (b.projectId && this.data.projects.some(p => p.id === b.projectId)) return { project: this.getProject(b.projectId), created: false };
    const agency = String(b.agency || '').replace(/\*+/g, '').replace(/\s+/g, ' ').trim();
    const p = this.createProject({ estimator, agency, title: b.description, bidDate: b.date });
    p.bidTime = b.time || '';
    p.bidId = b.id;
    b.projectId = p.id;
    b.updatedAt = now();
    this.save();
    return { project: p, created: true };
  }

  // ---------- calendar ----------
  calendarToken(user) {
    if (!user.calToken) { user.calToken = crypto.randomBytes(18).toString('base64url'); this.save(); }
    return user.calToken;
  }
  userByCalToken(token) { return this.data.users.find(u => u.calToken && u.calToken === token && u.active !== false) || null; }
  cleanEvent(body, existing = {}) {
    const e = { ...existing, ...body };
    const str = v => String(v ?? '').trim();
    e.date = str(e.date);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(e.date)) throw httpError(400, 'Pick a date.');
    e.time = /^\d{2}:\d{2}$/.test(str(e.time)) ? str(e.time) : '';
    e.minutes = Math.max(5, Math.min(1440, Number(e.minutes) || 60));
    e.title = str(e.title).slice(0, 200);
    if (!e.title) throw httpError(400, 'Give the event a title.');
    e.notes = str(e.notes).slice(0, 4000);
    e.updatedAt = now();
    return e;
  }
  createEvent(body, user) {
    const e = this.cleanEvent(body);
    e.id = uid(); e.userId = user.id; e.createdAt = now();
    this.data.events.push(e);
    this.save();
    return e;
  }
  updateEvent(id, body, user) {
    const e = this.data.events.find(x => x.id === id);
    if (!e || e.userId !== user.id) throw httpError(404, 'Event not found.');
    const { id: _i, userId, createdAt, ...rest } = body || {};
    Object.assign(e, this.cleanEvent(rest, e));
    this.save();
    return e;
  }
  deleteEvent(id, user) {
    const e = this.data.events.find(x => x.id === id);
    if (!e || e.userId !== user.id) throw httpError(404, 'Event not found.');
    this.data.events = this.data.events.filter(x => x.id !== id);
    this.save();
  }
  /** Calendar entries for a date range: bid due dates + meetings for the chosen PM(s), plus the user's own events. */
  calendar(user, { from, to, who = 'me' } = {}) {
    const inRange = d => (!from || d >= from) && (!to || d <= to);
    const pms = who === 'all' ? null : who === 'me' ? (user.initials ? [user.initials] : null) : String(who).toUpperCase().split(',');
    const bids = this.data.bids.filter(b => inRange(b.date) && (!pms || pms.includes(b.pm))).map(b => {
      const v = this.bidView(b);
      return { id: 'bid:' + b.id, source: 'bid', kind: b.kind, date: b.date, time: b.time, minutes: b.kind === 'meeting' ? 60 : 30, pm: b.pm,
        title: b.description, agency: b.agency, notes: b.notes, bidId: b.id, project: v.project };
    });
    const mine = this.data.events.filter(e => e.userId === user.id && inRange(e.date)).map(e => ({ ...e, id: 'evt:' + e.id, eventId: e.id, source: 'event', kind: 'event' }));
    return [...bids, ...mine].sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99'));
  }
}
