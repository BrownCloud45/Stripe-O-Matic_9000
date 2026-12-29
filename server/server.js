import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Store } from './store.js';
import { quoteWorkbook } from './quote-xlsx.js';
import { workOrderWorkbook, templatePath } from './workorder-xlsx.js';
import ExcelJS from 'exceljs';
import { PlanTiler } from './plan-tiles.js';
import { bidsFromWorkbook, toIcs } from './bids.js';
import { quoteLogFromWorkbook, quoteLogWorkbook } from './quotelog-xlsx.js';
import { itemsToCsv, csvToItems, itemsFromWorkbook } from './items-io.js';
import { scheduleRoutes } from './schedule.js';
import { registerPm } from './pm.js';
import { listRoutes } from './lists.js';
import { createAuth, requireAdminUser, publicUser } from './auth.js';
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import JSZip from 'jszip';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || '0.0.0.0';

// DATA_DIR puts everything the app saves (database, plans, icons, templates) on a separate disk — e.g. a Render persistent disk.
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
fs.mkdirSync(DATA, { recursive: true });
const store = new Store(DATA, { seedFile: path.join(ROOT, 'data', 'seed.json') });
const app = express();
app.use(express.json({ limit: '25mb' }));

// ---------- static ----------
const nm = p => path.join(ROOT, 'node_modules', p);
app.use('/vendor/leaflet', express.static(nm('leaflet/dist')));
app.use('/vendor/esri-leaflet', express.static(nm('esri-leaflet/dist')));
app.use('/vendor/jszip', express.static(nm('jszip/dist')));
app.use('/vendor/pdfjs', express.static(nm('pdfjs-dist/build')));
app.use(express.static(path.join(ROOT, 'public')));

// ---------- helpers ----------
const wrap = fn => (req, res) => {
  try {
    const out = fn(req, res);
    if (out instanceof Promise) out.catch(e => fail(res, e));
  } catch (e) { fail(res, e); }
};
function fail(res, e) {
  const status = e.status || 500;
  if (status >= 500) console.error(e);
  res.status(status).json({ error: e.message || String(e) });
}
const httpError = (status, message) => Object.assign(new Error(message), { status });

const requireAdmin = requireAdminUser;
// office staff (non-estimators) can read projects and run Jobs, but not change estimates
const requireEstimating = req => { if (req.user?.role === 'office') throw httpError(403, 'Office accounts can view projects but not change them.'); };
const publicSettings = () => {
  const { adminPin, ...rest } = store.data.settings;
  return rest;
};

// ---------- accounts ----------
const auth = createAuth(store);
app.use(auth.middleware);
const me = u => ({ ...publicUser(u), prefs: u.prefs || {} });
app.post('/api/login', wrap(async (req, res) => {
  let u;
  try { u = auth.login(req.body?.username, req.body?.password); }
  catch (e) { await new Promise(r => setTimeout(r, 600)); throw e; }
  auth.startSession(res, u);
  res.json(me(u));
}));
app.post('/api/logout', wrap((req, res) => { auth.endSession(req, res); res.json({ ok: true }); }));
app.get('/api/me', wrap((req, res) => res.json(me(req.user))));
app.put('/api/me/prefs', wrap((req, res) => res.json(store.setPrefs(req.user, req.body))));
app.put('/api/me/password', wrap((req, res) => {
  const { current, next } = req.body || {};
  if (!auth.login(req.user.username, current)) throw httpError(400, 'Current password is wrong.');
  store.setPassword(req.user, next);
  res.json({ ok: true });
}));
app.get('/api/users', wrap((req, res) => { requireAdmin(req); res.json(store.listUsers()); }));
app.post('/api/users', wrap((req, res) => { requireAdmin(req); res.status(201).json(store.createUser(req.body || {})); }));
app.put('/api/users/:id', wrap((req, res) => { requireAdmin(req); res.json(store.updateUser(req.params.id, req.body || {}, req.user)); }));
app.delete('/api/users/:id', wrap((req, res) => { requireAdmin(req); store.deleteUser(req.params.id, req.user); res.json({ ok: true }); }));

// ---------- quote logs ----------
app.get('/api/quote-logs', wrap((req, res) => res.json(store.quoteLogs())));
app.post('/api/quote-logs/:initials/import', express.raw({ type: '*/*', limit: '30mb' }), wrap(async (req, res) => {
  requireEstimating(req);
  if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 2).toString() !== 'PK') throw httpError(400, 'Upload the quote log as an .xlsx workbook.');
  let parsed;
  try { parsed = await quoteLogFromWorkbook(req.body); } catch (e) { throw httpError(400, /No quote log/.test(e.message) ? e.message : 'Could not read that workbook.'); }
  res.json(store.importLogSheet(req.params.initials === '_' ? '' : req.params.initials, parsed, req.query.name || '', req.user));
}));
app.get('/api/quote-logs/:initials/export.xlsx', wrap(async (req, res) => {
  const m = store.mergedLog(req.params.initials === '_' ? '' : req.params.initials);
  const buf = await quoteLogWorkbook({ rows: m.rows, padThrough: m.padThrough, padEstimator: m.padEstimator });
  const name = `${m.log.initials ? m.log.initials + ' ' : ''}QUOTE LOG ${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.send(Buffer.from(buf));
}));
app.put('/api/quote-logs/:initials', wrap((req, res) => res.json(store.updateLog(req.params.initials, req.body || {}, req.user))));

// ---------- settings ----------
app.get('/api/settings', wrap((req, res) => res.json(publicSettings())));
app.put('/api/settings', wrap((req, res) => {
  requireAdmin(req);
  const { adminLocked, adminPin, ...body } = req.body || {};
  store.data.settings = { ...store.data.settings, ...body };
  store.save();
  res.json(publicSettings());
}));


// ---------- items ----------
app.get('/api/items', wrap((req, res) => res.json(store.data.items)));
app.delete('/api/items', wrap((req, res) => {
  requireAdmin(req);
  if (req.query.confirm !== 'CLEAR') throw httpError(400, 'Confirm by sending confirm=CLEAR.');
  res.json(store.clearItems());
}));
app.post('/api/items', wrap((req, res) => {
  requireAdmin(req);
  res.status(201).json(store.upsertItem(req.body));
}));
app.put('/api/items/:id', wrap((req, res) => {
  requireAdmin(req);
  res.json(store.upsertItem({ ...req.body, id: req.params.id }));
}));
app.delete('/api/items/:id', wrap((req, res) => {
  requireAdmin(req);
  store.deleteItem(req.params.id);
  res.json({ ok: true });
}));
// item icons (SVG only). Served with a locked-down CSP so an uploaded SVG can never run script.
app.get('/api/items/:id/icon.svg', (req, res) => {
  const f = path.join(store.iconDir, `${path.basename(req.params.id)}.svg`);
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Content-Type', 'image/svg+xml');
  res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:");
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.sendFile(f);
});
app.post('/api/items/:id/icon', express.text({ type: '*/*', limit: '1mb' }), wrap((req, res) => {
  requireAdmin(req);
  res.json(store.setItemIcon(req.params.id, req.body));
}));
app.delete('/api/items/:id/icon', wrap((req, res) => {
  requireAdmin(req);
  res.json(store.removeItemIcon(req.params.id));
}));
app.get('/api/items/export.csv', wrap((req, res) => {
  res.set('Content-Type', 'text/csv');
  res.set('Content-Disposition', 'attachment; filename="item-catalog.csv"');
  res.send(itemsToCsv(store.data.items));
}));
app.post('/api/items/import-csv', express.text({ type: '*/*', limit: '10mb' }), wrap((req, res) => {
  requireAdmin(req);
  const rows = csvToItems(typeof req.body === 'string' ? req.body : '');
  res.json(store.importItems(rows));
}));
app.post('/api/items/import-workbook', express.raw({ type: '*/*', limit: '50mb' }), wrap(async (req, res) => {
  requireAdmin(req);
  const rows = await itemsFromWorkbook(req.body);
  res.json(store.importItems(rows, { pricingOnlyForExisting: true }));
}));

// ---------- projects ----------
app.get('/api/projects', wrap((req, res) => {
  res.json(store.data.projects.map(p => ({
    id: p.id, quoteNumber: p.quoteNumber, estimator: p.estimator || '', agency: p.agency, title: p.title, bidDate: p.bidDate,
    status: p.status, updatedAt: p.updatedAt, createdAt: p.createdAt,
    measurementCount: (p.measurements || []).length, location: p.location,
  })));
}));
// non-admins always draw numbers from their own log
// the estimator on a quote is always the signed-in user who creates it — never chosen, never changed
const estimatorFor = req => req.user.initials || '';
app.get('/api/quote-number/next', wrap((req, res) => (requireEstimating(req), res.json({ quoteNumber: store.peekQuoteNumber(estimatorFor(req, req.query.estimator)) }))));
app.post('/api/projects', wrap((req, res) => (requireEstimating(req), res.status(201).json(store.createProject({ ...(req.body || {}), estimator: estimatorFor(req, req.body?.estimator) })))));
app.get('/api/projects/:id', wrap((req, res) => res.json(store.getProject(req.params.id))));
app.put('/api/projects/:id', wrap((req, res) => {
  requireEstimating(req);
  const body = { ...(req.body || {}) };
  delete body.estimator; // fixed to whoever created the quote
  res.json(store.updateProject(req.params.id, body));
}));

// ---------- plans (PDF, DWG, DXF) ----------
const tiler = new PlanTiler(DATA);
const planDir = id => path.join(DATA, 'plans', path.basename(id));
/** What kind of plan file this is, from its first bytes (and the file name for DXF). */
function planKind(buf, name) {
  const head = buf.subarray(0, 32).toString('latin1');
  if (head.startsWith('%PDF-')) return 'pdf';
  if (/^AC10\d\d/.test(head)) return 'dwg';
  if (head.startsWith('AutoCAD Binary DXF')) return 'dxf';
  const text = buf.subarray(0, 4096).toString('latin1');
  if (/\.dxf$/i.test(name) || /^\s*0\s*\r?\n\s*SECTION/.test(text)) return /SECTION/.test(text) ? 'dxf' : null;
  return null;
}
/** DWG / DXF → one-sheet PDF in a worker thread. */
function convertCad(buf, kind) {
  return new Promise((resolve, reject) => {
    const w = new Worker(new URL('./cad-worker.js', import.meta.url), { workerData: { buf, kind }, resourceLimits: { maxOldGenerationSizeMb: 3072 } });
    const timer = setTimeout(() => { w.terminate(); reject(httpError(422, 'The drawing took too long to convert.')); }, 180000);
    w.once('message', m => { clearTimeout(timer); w.terminate(); m.ok ? resolve(m) : reject(httpError(422, m.error)); });
    w.once('error', e => { clearTimeout(timer); reject(httpError(422, `Could not convert the drawing: ${e.message}`)); });
  });
}
app.post('/api/projects/:id/plans', express.raw({ type: '*/*', limit: '300mb' }), wrap(async (req, res) => {
  requireEstimating(req);
  const p = store.getProject(req.params.id);
  const buf = req.body;
  const name = decodeURIComponent(req.get('x-filename') || 'plans.pdf').replace(/[\\/]/g, '').slice(0, 160);
  const kind = Buffer.isBuffer(buf) && buf.length ? planKind(buf, name) : null;
  if (!kind) throw httpError(400, 'Plans must be PDF, DWG or DXF files.');
  const planId = crypto.randomUUID();
  let pdf = buf, cad = null;
  if (kind !== 'pdf') {
    const r = await convertCad(buf, kind);
    pdf = Buffer.from(r.pdf);
    cad = { kind, ftPerPt: r.ftPerPt, units: r.units, unitsAssumed: r.unitsAssumed, scaleLabel: r.scaleLabel, space: r.space, entities: r.entities, warnings: r.warnings };
  }
  fs.mkdirSync(planDir(p.id), { recursive: true });
  fs.writeFileSync(path.join(planDir(p.id), `${planId}.pdf`), pdf);
  if (cad) fs.writeFileSync(path.join(planDir(p.id), `${planId}.${kind}`), buf); // keep the original drawing
  const plan = { id: planId, name, size: buf.length, uploadedAt: new Date().toISOString(), uploadedBy: req.user.initials || req.user.username, pages: [], source: kind, ...(cad ? { cad } : {}) };
  p.plans = [...(p.plans || []), plan];
  store.updateProject(p.id, { plans: p.plans });
  tiler.status(p.id, planId, [1]).catch(() => {}); // start preparing fast tiles right away
  res.status(201).json(plan);
}));
/** Append the pages of another PDF / DWG / DXF to the end of an existing plan. Existing sheet numbers don't change. */
app.post('/api/projects/:id/plans/:planId/pages', express.raw({ type: '*/*', limit: '300mb' }), wrap(async (req, res) => {
  requireEstimating(req);
  const p = store.getProject(req.params.id);
  const plan = (p.plans || []).find(x => x.id === req.params.planId);
  if (!plan) throw httpError(404, 'Plan not found.');
  const buf = req.body;
  const name = decodeURIComponent(req.get('x-filename') || 'pages.pdf').replace(/[\\/]/g, '').slice(0, 160);
  const kind = Buffer.isBuffer(buf) && buf.length ? planKind(buf, name) : null;
  if (!kind) throw httpError(400, 'Added pages must come from a PDF, DWG or DXF file.');
  let add = buf, cad = null;
  if (kind !== 'pdf') {
    const r = await convertCad(buf, kind);
    add = Buffer.from(r.pdf);
    cad = { kind, ftPerPt: r.ftPerPt, units: r.units, unitsAssumed: r.unitsAssumed, scaleLabel: r.scaleLabel, entities: r.entities, warnings: r.warnings };
  }
  const file = path.join(planDir(p.id), `${path.basename(plan.id)}.pdf`);
  if (!fs.existsSync(file)) throw httpError(404, 'Plan file not found.');
  let from, to, out;
  try {
    const mupdf = await import('mupdf');
    const dst = mupdf.Document.openDocument(fs.readFileSync(file), 'application/pdf').asPDF();
    const src = mupdf.Document.openDocument(add, 'application/pdf').asPDF();
    from = dst.countPages() + 1;
    const n = src.countPages();
    if (!n) throw new Error('the file has no pages');
    for (let i = 0; i < n; i++) dst.graftPage(-1, src, i);
    to = dst.countPages();
    out = dst.saveToBuffer('compress').asUint8Array();
  } catch (e) { throw httpError(422, `Could not add pages from ${name}: ${e.message}`); }
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, out);
  fs.renameSync(tmp, file); // swap in the merged PDF in one step
  tiler.forget(p.id, plan.id); // page count changed; tiles already made for earlier sheets stay valid
  plan.rev = (plan.rev || 0) + 1;
  plan.size = out.length;
  store.updateProject(p.id, { plans: p.plans });
  tiler.status(p.id, plan.id, [from]).catch(() => {});
  res.json({ plan, from, to, name, cad });
}));
app.get('/api/projects/:id/plans/:planId/original', wrap((req, res) => {
  const p = store.getProject(req.params.id);
  const plan = (p.plans || []).find(x => x.id === req.params.planId);
  const ext = plan?.source && plan.source !== 'pdf' ? plan.source : 'pdf';
  const f = path.join(planDir(req.params.id), `${path.basename(req.params.planId)}.${ext}`);
  if (!fs.existsSync(f)) throw httpError(404, 'Plan file not found.');
  res.download(f, plan?.name || `plan.${ext}`);
}));
app.get('/api/projects/:id/plans/:planId/file', wrap((req, res) => {
  const f = path.join(planDir(req.params.id), `${path.basename(req.params.planId)}.pdf`);
  if (!fs.existsSync(f)) throw httpError(404, 'Plan file not found.');
  res.set('Content-Type', 'application/pdf');
  res.set('Cache-Control', 'private, max-age=86400');
  res.sendFile(f);
}));

// pre-rendered tile pyramids (see plan-tiles.js); `focus` = sheets to prepare first
app.get('/api/projects/:id/plans/:planId/tiles', wrap(async (req, res) => {
  const focus = String(req.query.focus || '').split(',').map(Number).filter(n => n > 0).slice(0, 5);
  res.json(await tiler.status(req.params.id, req.params.planId, focus));
}));
const sendTileFile = (res, f, type) => {
  if (!fs.existsSync(f)) return res.status(404).end();
  res.set('Content-Type', type);
  res.set('Cache-Control', 'private, max-age=31536000, immutable');
  res.sendFile(f);
};
app.get('/api/projects/:id/plans/:planId/tiles/:n/thumb.webp', (req, res) => {
  sendTileFile(res, path.join(tiler.dir(req.params.id, req.params.planId, req.params.n), 'thumb.webp'), 'image/webp');
});
app.get('/api/projects/:id/plans/:planId/tiles/:n/:level/:tile', (req, res) => {
  const { level, tile } = req.params;
  if (!/^\d+$/.test(level) || !/^\d+_\d+\.webp$/.test(tile)) return res.status(404).end();
  sendTileFile(res, path.join(tiler.dir(req.params.id, req.params.planId, req.params.n), 't_files', level, tile), 'image/webp');
});

app.delete('/api/projects/:id/plans/:planId', wrap((req, res) => {
  requireEstimating(req);
  const p = store.getProject(req.params.id);
  for (const ext of ['pdf', 'dwg', 'dxf']) {
    const f = path.join(planDir(p.id), `${path.basename(req.params.planId)}.${ext}`);
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  tiler.forget(p.id, req.params.planId);
  fs.rmSync(path.join(planDir(p.id), `${path.basename(req.params.planId)}.tiles`), { recursive: true, force: true });
  const plans = (p.plans || []).filter(x => x.id !== req.params.planId);
  const measurements = (p.measurements || []).filter(m => m.sheet?.planId !== req.params.planId);
  res.json(store.updateProject(p.id, { plans, measurements }));
}));
app.delete('/api/projects/:id', wrap((req, res) => {
  requireEstimating(req);
  store.deleteProject(req.params.id);
  tiler.forgetProject(req.params.id);
  fs.rmSync(planDir(req.params.id), { recursive: true, force: true });
  res.json({ ok: true });
}));
app.post('/api/projects/:id/duplicate', wrap((req, res) => (requireEstimating(req), res.status(201).json(store.duplicateProject(req.params.id, estimatorFor(req, store.getProject(req.params.id).estimator))))));

app.get('/api/projects/:id/quote.xlsx', wrap(async (req, res) => {
  const p = store.getProject(req.params.id);
  const buf = await quoteWorkbook(p, store.data.items, store.data.settings, ROOT);
  const safe = `${p.quoteNumber || ''} - ${p.agency || ''} - ${p.title || 'Quote'}`.replace(/[^\w\- .,()&]+/g, '').slice(0, 120);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="${safe.trim() || 'quote'}.xlsx"`);
  res.send(Buffer.from(buf));
}));

app.get('/api/projects/:id/takeoff.geojson', wrap((req, res) => {
  const p = store.getProject(req.params.id);
  const fc = {
    type: 'FeatureCollection',
    features: (p.measurements || []).filter(m => m.geometry && !m.sheet).map(m => ({
      type: 'Feature', geometry: m.geometry,
      properties: { id: m.id, item: m.itemCode, schedule: (p.schedules.find(s => s.id === m.scheduleId) || {}).code, location: m.location, note: m.note },
    })),
  };
  res.set('Content-Disposition', `attachment; filename="takeoff-${p.quoteNumber || p.id}.geojson"`);
  res.json(fc);
}));


// ---------- bid schedule (everyone; quotes can only be created by estimators) ----------
app.get('/api/bids', wrap((req, res) => res.json(store.listBids())));
app.post('/api/bids', wrap((req, res) => res.status(201).json(store.createBid(req.body || {}, req.user))));
app.put('/api/bids/:id', wrap((req, res) => res.json(store.updateBid(req.params.id, req.body || {}))));
app.delete('/api/bids/:id', wrap((req, res) => {
  const b = store.getBid(req.params.id);
  const mine = [req.user.initials, req.user.username].filter(Boolean).includes(b.createdBy) || (req.user.initials && b.pm === req.user.initials);
  if (req.user.role !== 'admin' && !mine) throw httpError(403, 'Only the PM, the person who added it, or an administrator can delete this row.');
  store.deleteBid(req.params.id);
  res.json({ ok: true });
}));
app.post('/api/bids/import', express.raw({ type: '*/*', limit: '50mb' }), wrap(async (req, res) => {
  requireAdmin(req);
  if (!Buffer.isBuffer(req.body) || req.body.subarray(0, 2).toString() !== 'PK') throw httpError(400, 'Upload the bid schedule as an .xlsx workbook.');
  let rows;
  try { rows = await bidsFromWorkbook(req.body); } catch { throw httpError(400, 'Could not read that workbook.'); }
  if (!rows.length) throw httpError(400, 'No bid rows found. The sheet needs DATE, TIME, PM, JOB DESCRIPTION … headers in its first rows.');
  res.json({ found: rows.length, fixedYears: rows.fixedYears || 0, ...store.importBids(rows, req.user) });
}));
app.post('/api/bids/:id/quote', wrap((req, res) => {
  requireEstimating(req);
  const b = store.getBid(req.params.id);
  const open = b.projectId && store.data.projects.some(p => p.id === b.projectId);
  if (!open && req.user.role !== 'admin' && b.pm && b.pm !== req.user.initials) throw httpError(403, `This bid belongs to ${b.pm}. Only ${b.pm} or an administrator can start its quote.`);
  const r = store.quoteForBid(b.id, req.user.initials || '');
  res.status(r.created ? 201 : 200).json({ projectId: r.project.id, quoteNumber: r.project.quoteNumber, created: r.created });
}));

// ---------- calendar ----------
app.get('/api/calendar', wrap((req, res) => res.json(store.calendar(req.user, { from: req.query.from, to: req.query.to, who: req.query.who || 'me' }))));
app.post('/api/events', wrap((req, res) => res.status(201).json(store.createEvent(req.body || {}, req.user))));
app.put('/api/events/:id', wrap((req, res) => res.json(store.updateEvent(req.params.id, req.body || {}, req.user))));
app.delete('/api/events/:id', wrap((req, res) => { store.deleteEvent(req.params.id, req.user); res.json({ ok: true }); }));
app.get('/api/me/calendar-feed', wrap((req, res) => res.json({ path: `/cal/${store.calendarToken(req.user)}.ics` })));
app.post('/api/me/calendar-feed/reset', wrap((req, res) => { delete req.user.calToken; res.json({ path: `/cal/${store.calendarToken(req.user)}.ics` }); }));
// Subscribe-able feed for Outlook / Google / phone calendars. The secret in the link is the only key.
app.get('/cal/:file', (req, res) => {
  const token = String(req.params.file || '').replace(/\.ics$/i, '');
  const u = store.userByCalToken(token);
  if (!u) return res.status(404).send('Calendar not found');
  const from = new Date(Date.now() - 60 * 864e5).toISOString().slice(0, 10);
  const to = new Date(Date.now() + 400 * 864e5).toISOString().slice(0, 10);
  const items = store.calendar(u, { from, to, who: 'me' }).map(e => ({
    uid: e.id.replace(':', '-'), date: e.date, time: e.time, minutes: e.minutes,
    title: e.source === 'event' ? e.title : `${e.kind === 'meeting' ? '' : 'BID DUE: '}${e.title}${e.agency ? ' — ' + e.agency.replace(/\*+/g, '').trim() : ''}`,
    description: [e.project ? `Quote #${e.project.quoteNumber}` : '', e.notes].filter(Boolean).join('\n'),
    alarm: e.source === 'bid' ? 120 : 15,
  }));
  res.set('Content-Type', 'text/calendar; charset=utf-8');
  res.set('Content-Disposition', 'inline; filename="stripe-o-matic.ics"');
  res.send(toIcs(`Stripe-O-Matic — ${u.name || u.username}`, items));
});

// ---------- jobs (work orders) — every signed-in user, estimator or office ----------
app.get('/api/jobs', wrap((req, res) => res.json(store.listJobs())));
app.post('/api/jobs', wrap((req, res) => res.status(201).json(store.createJob(req.body || {}, req.user))));
app.get('/api/jobs/:id', wrap((req, res) => res.json(store.getJob(req.params.id))));
app.put('/api/jobs/:id', wrap((req, res) => res.json(store.updateJob(req.params.id, req.body || {}))));
app.post('/api/jobs/:id/rebuild', wrap((req, res) => res.json(store.rebuildJob(req.params.id, req.body || {}))));
app.delete('/api/jobs/:id', wrap((req, res) => {
  const j = store.getJob(req.params.id);
  const mine = j.createdBy && [req.user.initials, req.user.username].includes(j.createdBy);
  if (req.user.role !== 'admin' && !mine) throw httpError(403, 'Only the person who created this job or an administrator can delete it.');
  store.deleteJob(req.params.id);
  res.json({ ok: true });
}));
app.get('/api/jobs/:id/work-order.xlsx', wrap(async (req, res) => {
  const j = store.getJob(req.params.id);
  const buf = await workOrderWorkbook(j, { root: ROOT, dataDir: DATA });
  const name = `${j.jobNo || 'Job'} - ${j.location?.[0] || ''} - ${j.location?.[1] || ''}`.replace(/[^\w\- .,()&]+/g, '').replace(/\s+-\s*$/,'').slice(0, 120);
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.set('Content-Disposition', `attachment; filename="${name.trim() || 'work-order'}.xlsx"`);
  res.send(Buffer.from(buf));
}));
// ---------- job schedule (crews, equipment, bookings) ----------
scheduleRoutes(app, store, wrap);

// ---------- company lists (Admin: crew, equipment, material, vendors, customer contacts) ----------
listRoutes(app, store, wrap);

// ---------- project management ----------
registerPm(app, { store, dataDir: DATA, wrap });

// work order master template (Admin → Company → Work orders)
const customTpl = path.join(DATA, 'templates', 'work-order.xlsx');
app.get('/api/work-order-template', wrap((req, res) => {
  res.json({ custom: fs.existsSync(customTpl), updatedAt: fs.existsSync(customTpl) ? fs.statSync(customTpl).mtime : null });
}));
app.get('/api/work-order-template.xlsx', wrap((req, res) => {
  res.set('Content-Disposition', 'attachment; filename="WORK_ORDER_MASTER.xlsx"');
  res.sendFile(templatePath(ROOT, DATA));
}));
app.post('/api/work-order-template', express.raw({ type: '*/*', limit: '20mb' }), wrap(async (req, res) => {
  requireAdmin(req);
  const buf = req.body;
  if (!Buffer.isBuffer(buf) || buf.subarray(0, 2).toString() !== 'PK') throw httpError(400, 'Upload the work order as an .xlsx workbook.');
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(buf); } catch { throw httpError(400, 'Could not read that workbook.'); }
  if (!wb.getWorksheet('Work Order')) throw httpError(400, 'The workbook needs a sheet named "Work Order" laid out like the master (items start on row 15).');
  fs.mkdirSync(path.dirname(customTpl), { recursive: true });
  fs.writeFileSync(customTpl, buf);
  res.json({ custom: true, updatedAt: new Date() });
}));
app.delete('/api/work-order-template', wrap((req, res) => {
  requireAdmin(req);
  if (fs.existsSync(customTpl)) fs.unlinkSync(customTpl);
  res.json({ custom: false });
}));

// ---------- backup & restore (administrators) — moves the whole app between PCs or onto a server ----------
const BACKUP_DIRS = ['plans', 'icons', 'templates', 'jobdocs'];
const walk = (dir, rel = '') => {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name.endsWith('.tiles') || e.name.endsWith('.tmp')) continue; // plan tiles are rebuilt automatically
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), r)); else out.push(r);
  }
  return out;
};
app.get('/api/admin/backup.zip', wrap(async (req, res) => {
  requireAdmin(req);
  store.save();
  const zip = new JSZip();
  zip.file('db.json', fs.readFileSync(path.join(DATA, 'db.json')));
  for (const d of BACKUP_DIRS) for (const f of walk(path.join(DATA, d))) zip.file(`${d}/${f}`, fs.readFileSync(path.join(DATA, d, f)));
  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  res.set('Content-Type', 'application/zip');
  res.set('Content-Disposition', `attachment; filename="stripe-o-matic-backup-${new Date().toISOString().slice(0, 10)}.zip"`);
  res.send(buf);
}));
app.post('/api/admin/restore', express.raw({ type: '*/*', limit: '1gb' }), wrap(async (req, res) => {
  requireAdmin(req);
  let zip;
  try { zip = await JSZip.loadAsync(req.body); } catch { throw httpError(400, 'That is not a Stripe-O-Matic backup (.zip).'); }
  const dbFile = zip.file('db.json');
  if (!dbFile) throw httpError(400, 'The backup has no db.json.');
  const text = await dbFile.async('string');
  let db;
  try { db = JSON.parse(text); } catch { throw httpError(400, 'The backup database is damaged.'); }
  if (!Array.isArray(db.items) || !db.settings || !Array.isArray(db.projects)) throw httpError(400, 'The backup database is not from Stripe-O-Matic.');
  // keep the current database before replacing it
  fs.copyFileSync(path.join(DATA, 'db.json'), path.join(DATA, 'backups', `db-before-restore-${Date.now()}.json`));
  let files = 0;
  for (const [name, entry] of Object.entries(zip.files)) {
    if (entry.dir || name === 'db.json') continue;
    const parts = name.split('/');
    if (!BACKUP_DIRS.includes(parts[0]) || parts.some(p => !p || p === '..' || p === '.') || name.includes('\\')) continue;
    const dest = path.join(DATA, ...parts);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, await entry.async('nodebuffer'));
    files++;
  }
  fs.writeFileSync(path.join(DATA, 'db.json.tmp'), text);
  fs.renameSync(path.join(DATA, 'db.json.tmp'), path.join(DATA, 'db.json'));
  store.load();
  tiler.reset();
  res.json({ ok: true, projects: store.data.projects.length, files });
}));

app.get('/api/health', (req, res) => res.json({ ok: true }));

// SPA fallback
app.get(/^\/(?!api\/).*/, (req, res) => res.sendFile(path.join(ROOT, 'public', 'index.html')));

app.listen(PORT, HOST, () => {
  console.log(`Stripe-O-Matic 9000 running → http://localhost:${PORT}`);
  console.log(`Data folder: ${DATA}`);
});
