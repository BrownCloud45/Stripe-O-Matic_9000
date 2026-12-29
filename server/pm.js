// Project management: data and API. Everything lives in db.contracts and data/jobdocs/, apart from quotes and work orders.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildFromProject, defaultSuper } from '../public/js/workorder.js';
import {
  STAGES, DOC_CATEGORIES, CONTACT_ROLES, COST_CATEGORIES, RFI_STATUSES, SUBMITTAL_STATUSES, TRANSMITTAL_STATUSES, CHANGE_STATUSES,
  IMPACTS, SENT_VIA, PURPOSES, DEFAULT_CHECKLIST, PREFIX, recNo, money, attention, costSummary,
} from '../public/js/contract.js';

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- field cleaning ----------
const str = (max = 300) => v => String(v ?? '').trim().slice(0, max);
const text = v => String(v ?? '').slice(0, 20000);
const date = v => (/^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : '');
const oneOf = list => v => (list.includes(v) ? v : list[0]);
const bool = v => v === true;
const ids = v => (Array.isArray(v) ? [...new Set(v.map(String))].slice(0, 200) : []);
const S = str();

const letter = { subject: S, to: S, toCompany: S, from: S, date, due: date, docIds: ids };
/** Every list on a contract, and how each field is cleaned. Fields not listed here are dropped. */
const KINDS = {
  contacts: { role: oneOf(CONTACT_ROLES), company: S, name: S, phone: S, email: S },
  checklist: { text: S, done: bool, doneAt: date, doneBy: S, due: date },
  docs: { name: S, category: oneOf([...DOC_CATEGORIES].reverse()), note: S },
  rfis: { ...letter, status: oneOf(RFI_STATUSES), reference: S, question: text, suggestion: text, answer: text, answeredBy: S, answeredDate: date, costImpact: oneOf(IMPACTS), timeImpact: oneOf(IMPACTS) },
  submittals: {
    ...letter, status: oneOf(SUBMITTAL_STATUSES), specSection: S, manufacturer: S, returnedDate: date, notes: text,
    rev: v => Math.max(0, Math.min(99, Math.floor(Number(v) || 0))),
    history: v => (Array.isArray(v) ? v : []).slice(0, 99).map(h => ({ rev: Math.floor(Number(h?.rev) || 0), status: S(h?.status), date: date(h?.date), returnedDate: date(h?.returnedDate) })),
  },
  transmittals: {
    ...letter, status: oneOf(TRANSMITTAL_STATUSES), address: S, via: oneOf(SENT_VIA), purpose: oneOf(PURPOSES), remarks: text, submittalId: S,
    items: v => (Array.isArray(v) ? v : []).slice(0, 200).map(i => ({ copies: Math.max(0, Math.floor(Number(i?.copies) || 0)), description: S(i?.description), docId: S(i?.docId) })),
  },
  changes: { ...letter, status: oneOf(CHANGE_STATUSES), description: text, amount: money, days: v => (v === '' || v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v))), approvedDate: date, customerRef: S },
  costs: { date, category: oneOf(COST_CATEGORIES), vendor: S, description: S, reference: S, amount: money },
};
const REQUIRED = { checklist: ['text', 'Enter the checklist item.'], rfis: ['subject', 'Enter a subject.'], submittals: ['subject', 'Enter what is being submitted.'], changes: ['subject', 'Enter a title for the change order.'] };

function cleanRecord(kind, body, existing = {}) {
  const out = { ...existing };
  for (const [k, f] of Object.entries(KINDS[kind])) if (body[k] !== undefined || existing[k] === undefined) out[k] = f(body[k]);
  const [field, message] = REQUIRED[kind] || [];
  if (field && !out[field]) throw httpError(400, message);
  if (kind === 'costs' && out.amount === null) throw httpError(400, 'Enter an amount.');
  if (kind === 'contacts' && !out.name && !out.company) throw httpError(400, 'Enter a name or a company.');
  return out;
}

const HEADER = {
  name: S, jobNo: str(40), agency: S, customer: S, contractNo: S, location: S, notes: text,
  pm: v => S(v).toUpperCase().slice(0, 6), super: v => S(v).toUpperCase().slice(0, 6),
  stage: oneOf(STAGES), startDate: date, endDate: date, contractValue: money,
  budget: v => Object.fromEntries(COST_CATEGORIES.map(c => [c, money(v?.[c])])),
  jobIds: ids,
};
function cleanHeader(body, existing = {}) {
  const out = { ...existing };
  for (const [k, f] of Object.entries(HEADER)) if (body[k] !== undefined || existing[k] === undefined) out[k] = f(body[k]);
  if (!out.name) throw httpError(400, 'Enter a job name.');
  return out;
}

export class Contracts {
  constructor(store, dataDir) { this.store = store; this.dataDir = dataDir; }
  // created on demand, so databases and backups from before this module keep working
  get list() { return (this.store.data.contracts ||= []); }
  get(id) {
    const c = this.list.find(x => x.id === id);
    if (!c) throw httpError(404, 'Managed job not found.');
    return c;
  }
  dir(c) { return path.join(this.dataDir, 'jobdocs', path.basename(c.id)); }
  touch(c) { c.updatedAt = now(); this.store.save(); }
  project(c) { return c.projectId ? this.store.data.projects.find(p => p.id === c.projectId) || null : null; }
  /** Work orders for this job: any built from the same quote (matched by number once the quote is deleted), plus ones linked by hand. */
  jobs(c) { return this.store.listJobs().filter(j => (c.projectId && j.projectId === c.projectId) || (c.quoteNumber && String(j.quoteNumber) === c.quoteNumber) || c.jobIds.includes(j.id)); }

  overview(today) {
    const contracts = this.list.map(c => {
      const cost = costSummary(c), todo = attention(c, today);
      return {
        id: c.id, name: c.name, jobNo: c.jobNo, agency: c.agency, customer: c.customer, pm: c.pm, super: c.super, stage: c.stage,
        startDate: c.startDate, endDate: c.endDate, projectId: c.projectId, quoteNumber: this.project(c)?.quoteNumber ?? c.quoteNumber,
        setupDone: c.checklist.filter(x => x.done).length, setupTotal: c.checklist.length,
        openRfis: c.rfis.filter(r => r.status === 'Open').length,
        openSubmittals: c.submittals.filter(r => !['Approved', 'Approved as noted'].includes(r.status)).length,
        revised: cost.revised, actual: cost.actual, budget: cost.budget,
        overdue: todo.filter(t => t.overdue).length, todo: todo.slice(0, 5), updatedAt: c.updatedAt,
      };
    });
    const taken = new Set(this.list.map(c => c.projectId).filter(Boolean));
    const won = this.store.data.projects.filter(p => p.status === 'Won' && !taken.has(p.id))
      .map(p => ({ id: p.id, quoteNumber: p.quoteNumber, title: p.title, agency: p.agency, estimator: p.estimator || '' }));
    return { contracts, won };
  }

  view(c) {
    const p = this.project(c);
    return {
      ...c, jobs: this.jobs(c),
      project: p ? { id: p.id, quoteNumber: p.quoteNumber, title: p.title, status: p.status } : null,
      plans: (p?.plans || []).map(x => ({ id: x.id, name: x.name, size: x.size, uploadedAt: x.uploadedAt })),
      suggestedSubmittals: this.suggest(c, p),
    };
  }

  /** Submittals this job probably needs, from the materials in its take-off. */
  suggest(c, p) {
    if (!p) return [];
    const { items, settings } = this.store.data;
    const byCode = new Map(items.map(i => [i.code, i]));
    const out = new Set();
    for (const l of buildFromProject(p, items, settings).lines) {
      const it = byCode.get(l.code);
      if (!it) continue;
      if (['Striping', 'Markings'].includes(it.category) && it.material) {
        out.add(`${it.material} striping and marking material`);
        if (it.material === 'Thermoplastic') out.add('Glass beads');
      }
      if (it.category === 'RPMs') { out.add('Raised pavement markers'); if (it.material) out.add(`RPM adhesive (${it.material.toLowerCase()})`); }
      if (it.category === 'Signs') { out.add('Sign panels and sheeting'); out.add('Sign posts and hardware'); }
      if (it.category === 'Traffic Control') out.add('Traffic control plan');
    }
    const have = new Set(c.submittals.map(s => s.subject.toLowerCase()));
    return [...out].filter(x => !have.has(x.toLowerCase()));
  }

  create(body, user) {
    const d = this.store.data;
    let base = {}, p = null;
    if (body.projectId) {
      p = this.store.getProject(String(body.projectId));
      if (this.list.some(c => c.projectId === p.id)) throw httpError(409, `Quote #${p.quoteNumber} is already set up.`);
      const wo = d.jobs.find(j => j.projectId === p.id);
      const bid = d.bids.find(b => b.projectId === p.id);
      base = {
        name: p.title, agency: p.agency, customer: wo?.customer || p.agency, pm: p.estimator || '',
        super: wo?.super || defaultSuper(d.settings, p.estimator), jobNo: wo?.jobNo || '', contractValue: bid?.pciQuote ?? null,
        location: p.location?.address || '',
      };
    }
    const given = Object.fromEntries(Object.entries(body).filter(([k, v]) => k in HEADER && v !== undefined && v !== ''));
    const c = cleanHeader({ ...base, ...given });
    Object.assign(c, {
      id: uid(), projectId: p?.id || null, quoteNumber: p ? String(p.quoteNumber) : '',
      counters: {}, contacts: [], docs: [], rfis: [], submittals: [], transmittals: [], changes: [], costs: [],
      checklist: DEFAULT_CHECKLIST.map(t => ({ id: uid(), ...cleanRecord('checklist', { text: t }) })),
      createdBy: user.initials || user.username, createdAt: now(),
    });
    if (p && body.markWon && user.role !== 'office' && p.status !== 'Won') { p.status = 'Won'; p.updatedAt = now(); }
    this.list.unshift(c);
    this.touch(c);
    return c;
  }
  update(id, body) {
    const c = this.get(id);
    Object.assign(c, cleanHeader(body, c));
    this.touch(c);
    return c;
  }
  remove(id, user) {
    const c = this.get(id);
    if (user.role !== 'admin' && ![user.initials, user.username].filter(Boolean).includes(c.createdBy)) throw httpError(403, 'Only the person who set this job up or an administrator can delete it.');
    this.store.data.contracts = this.list.filter(x => x !== c);
    this.store.save();
    fs.rmSync(this.dir(c), { recursive: true, force: true });
  }

  // ---------- lists on a contract ----------
  rows(c, kind) {
    if (!Object.hasOwn(KINDS, kind)) throw httpError(404, 'Unknown list.');
    return (c[kind] ||= []);
  }
  row(c, kind, rid) {
    const r = this.rows(c, kind).find(x => x.id === rid);
    if (!r) throw httpError(404, 'That record was not found. It may have been deleted.');
    return r;
  }
  add(id, kind, body, user) {
    const c = this.get(id), rows = this.rows(c, kind);
    if (kind === 'docs') throw httpError(400, 'Upload the file instead.');
    const r = { id: uid(), ...cleanRecord(kind, body) };
    if (PREFIX[kind]) r.no = c.counters[kind] = (c.counters[kind] || 0) + 1; // numbers are never reused
    r.createdBy = user.initials || user.username; r.createdAt = r.updatedAt = now();
    rows.push(r);
    this.touch(c);
    return r;
  }
  edit(id, kind, rid, body) {
    const c = this.get(id), r = this.row(c, kind, rid);
    const before = r.status;
    Object.assign(r, cleanRecord(kind, body, r), { updatedAt: now() });
    // sending the transmittal is what submits the submittal it carries
    if (kind === 'transmittals' && r.status === 'Sent' && before !== 'Sent' && r.submittalId) {
      const s = c.submittals.find(x => x.id === r.submittalId);
      if (s && s.status === 'Draft') { s.status = 'Submitted'; s.date = r.date || s.date; s.updatedAt = now(); }
    }
    this.touch(c);
    return r;
  }
  drop(id, kind, rid) {
    const c = this.get(id), r = this.row(c, kind, rid);
    if (kind === 'docs') {
      const used = ['rfis', 'submittals', 'transmittals', 'changes'].flatMap(k => c[k].filter(x => x.docIds?.includes(rid) || x.items?.some(i => i.docId === rid)).map(x => recNo(k, x)));
      if (used.length) throw httpError(409, `"${r.name}" is attached to ${used.join(', ')}. Remove it there first.`);
      fs.rmSync(path.join(this.dir(c), path.basename(rid)), { force: true });
    }
    c[kind] = c[kind].filter(x => x !== r);
    this.touch(c);
  }
  upload(id, { name, category, buf }, user) {
    const c = this.get(id);
    const doc = { id: uid(), ...cleanRecord('docs', { name, category }), size: buf.length, createdBy: user.initials || user.username, createdAt: now() };
    fs.mkdirSync(this.dir(c), { recursive: true });
    fs.writeFileSync(path.join(this.dir(c), doc.id), buf);
    c.docs.push(doc);
    this.touch(c);
    return doc;
  }
}

// only these open in the browser; everything else downloads, so an uploaded page can never run as part of the app
const INLINE = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

export function registerPm(app, { store, dataDir, wrap }) {
  const pm = new Contracts(store, dataDir);
  app.get('/api/pm', wrap((req, res) => res.json(pm.overview(date(req.query.today) || now().slice(0, 10)))));
  app.post('/api/pm', wrap((req, res) => res.status(201).json(pm.create(req.body || {}, req.user))));
  app.get('/api/pm/:id', wrap((req, res) => res.json(pm.view(pm.get(req.params.id)))));
  app.put('/api/pm/:id', wrap((req, res) => res.json(pm.view(pm.update(req.params.id, req.body || {})))));
  app.delete('/api/pm/:id', wrap((req, res) => { pm.remove(req.params.id, req.user); res.json({ ok: true }); }));

  app.post('/api/pm/:id/files', express.raw({ type: '*/*', limit: '100mb' }), wrap((req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw httpError(400, 'That file is empty.');
    let name;
    try { name = decodeURIComponent(req.get('x-filename') || ''); } catch { throw httpError(400, 'That file name could not be read.'); }
    name = name.replace(/[\\/\x00-\x1f]/g, '').slice(-200) || 'document';
    res.status(201).json(pm.upload(req.params.id, { name, category: req.query.category, buf: req.body }, req.user));
  }));
  app.get('/api/pm/:id/files/:docId', wrap((req, res) => {
    const c = pm.get(req.params.id), doc = pm.row(c, 'docs', req.params.docId);
    const root = pm.dir(c);
    if (!fs.existsSync(path.join(root, doc.id))) throw httpError(404, 'The file is missing on the server.');
    const type = INLINE[path.extname(doc.name).toLowerCase()];
    res.attachment(doc.name);
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Cache-Control', 'private, no-cache');
    if (type) res.set('Content-Disposition', res.get('Content-Disposition').replace(/^attachment/, 'inline'));
    res.type(type || 'application/octet-stream');
    res.sendFile(doc.id, { root });
  }));

  app.post('/api/pm/:id/:kind', wrap((req, res) => res.status(201).json(pm.add(req.params.id, req.params.kind, req.body || {}, req.user))));
  app.put('/api/pm/:id/:kind/:rid', wrap((req, res) => res.json(pm.edit(req.params.id, req.params.kind, req.params.rid, req.body || {}))));
  app.delete('/api/pm/:id/:kind/:rid', wrap((req, res) => { pm.drop(req.params.id, req.params.kind, req.params.rid); res.json({ ok: true }); }));
}
