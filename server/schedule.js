// Job schedule: crews, people, trucks, equipment, materials and the bookings that put jobs on the calendar.
// Stored in db.json under `schedule`; created on first use, so older databases need no migration.
import crypto from 'node:crypto';
import { SHIFTS, CREW_COLORS, MAX_DAYS, isDate, isWeekend, bookingDates, plannedMaterial } from '../public/js/schedule.js';

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const httpError = (status, message) => Object.assign(new Error(message), { status });
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const who = u => u?.initials || u?.username || '';
const KINDS = ['crews', 'people', 'equipment', 'materials'];
const DONE = ['Complete', 'Cancelled'];

export class Schedule {
  constructor(store) { this.store = store; }
  get data() {
    const s = (this.store.data.schedule ||= {});
    for (const k of [...KINDS, 'bookings', 'timeOff']) s[k] ||= [];
    return s;
  }
  job(id) { return id ? this.store.data.jobs.find(j => j.id === id) || null : null; }

  view(b) {
    const j = this.job(b.jobId);
    const dates = bookingDates(b);
    return { ...b, end: dates[dates.length - 1], job: j ? this.store.jobSummary(j) : null };
  }

  /** Everything the board needs. Bookings are limited to those working between `from` and `to`. */
  board({ from, to } = {}) {
    const { crews, people, equipment, materials, bookings, timeOff } = this.data;
    const views = bookings.map(b => this.view(b));
    const booked = new Set(bookings.map(b => b.jobId).filter(Boolean));
    return {
      // office notes and employee numbers stay under Admin
      crews, people: people.map(({ notes, employeeNo, ...p }) => p), equipment, materials, planned: plannedMaterial(views),
      timeOff: timeOff.filter(t => (!to || t.from <= to) && (!from || t.to >= from)),
      bookings: views.filter(b => (!to || b.start <= to) && (!from || b.end >= from)).sort((a, b) => a.start.localeCompare(b.start) || (a.time || '99').localeCompare(b.time || '99')),
      unscheduled: this.store.data.jobs.filter(j => !booked.has(j.id) && !DONE.includes(j.status)).map(j => this.store.jobSummary(j))
        .sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')),
    };
  }
  forJob(jobId) { return this.data.bookings.filter(b => b.jobId === jobId).map(b => this.view(b)).sort((a, b) => a.start.localeCompare(b.start)); }

  // ---------- bookings ----------
  clean(body, existing = {}) {
    const m = { ...existing, ...body };
    const b = { ...existing };
    b.jobId = m.jobId || null;
    if (b.jobId && !this.job(b.jobId)) throw httpError(400, 'That job no longer exists.');
    b.title = b.jobId ? '' : str(m.title, 80);
    if (!b.jobId && !b.title) throw httpError(400, 'Pick a job, or type a label such as "Shop day".');
    b.crewId = m.crewId || null;
    if (b.crewId && !this.data.crews.some(c => c.id === b.crewId)) throw httpError(400, 'That crew no longer exists.');
    b.start = str(m.start);
    if (!isDate(b.start)) throw httpError(400, 'Pick a start date.');
    b.days = m.days === undefined ? 1 : Number(m.days);
    if (!Number.isInteger(b.days) || b.days < 1 || b.days > MAX_DAYS) throw httpError(400, `Work days must be a whole number from 1 to ${MAX_DAYS}.`);
    b.weekends = m.weekends === true;
    if (!b.weekends && isWeekend(b.start)) throw httpError(400, 'That start date is on a weekend. Tick "Work weekends" or pick a weekday.');
    b.shift = SHIFTS.includes(m.shift) ? m.shift : 'Day';
    b.time = /^([01]\d|2[0-3]):[0-5]\d$/.test(str(m.time)) ? str(m.time) : '';
    b.equipmentIds = [...new Set(Array.isArray(m.equipmentIds) ? m.equipmentIds : [])];
    if (b.equipmentIds.some(id => !this.data.equipment.some(e => e.id === id))) throw httpError(400, 'That equipment no longer exists.');
    b.peopleIds = [...new Set(Array.isArray(m.peopleIds) ? m.peopleIds : [])];
    if (b.peopleIds.some(id => !this.data.people.some(p => p.id === id))) throw httpError(400, 'That crew member no longer exists.');
    b.materials = (Array.isArray(m.materials) ? m.materials : []).map(x => ({ materialId: String(x?.materialId || ''), qty: Number(x?.qty) }));
    for (const x of b.materials) {
      if (!this.data.materials.some(y => y.id === x.materialId)) throw httpError(400, 'That material no longer exists.');
      if (!(x.qty > 0) || !Number.isFinite(x.qty)) throw httpError(400, 'Material quantities must be more than zero.');
    }
    if (new Set(b.materials.map(x => x.materialId)).size !== b.materials.length) throw httpError(400, 'Each material can be listed once.');
    b.materialsUsed = b.materials.length > 0 && m.materialsUsed === true;
    b.notes = str(m.notes, 2000);
    b.updatedAt = now();
    return b;
  }
  get(id) {
    const b = this.data.bookings.find(x => x.id === id);
    if (!b) throw httpError(404, 'That booking was removed. Reload the schedule.');
    return b;
  }
  firstDay(jobId) { return this.data.bookings.filter(b => b.jobId === jobId).map(b => b.start).sort()[0] || ''; }

  /**
   * Run a change and keep the work order in step with it: the work date follows the first scheduled day
   * (unless someone typed a different date), and the status moves between Open and Scheduled only.
   */
  sync(jobIds, change) {
    const before = new Map([...new Set(jobIds.filter(Boolean))].map(id => [id, this.firstDay(id)]));
    const out = change();
    for (const [id, old] of before) {
      const j = this.job(id), first = this.firstDay(id);
      if (!j) continue;
      if (first !== old && (!j.date || j.date === old)) { j.date = first; j.updatedAt = now(); }
      if (first && j.status === 'Open') { j.status = 'Scheduled'; j.updatedAt = now(); }
      if (!first && old && j.status === 'Scheduled') { j.status = 'Open'; j.updatedAt = now(); }
    }
    this.store.save();
    return out;
  }
  /** Material marked as used comes off the shelf count; undoing or changing it puts the difference back. */
  stock(b, sign) {
    if (b.materialsUsed) for (const x of b.materials) { const m = this.data.materials.find(y => y.id === x.materialId); if (m) m.onHand = Math.round((m.onHand + sign * x.qty) * 1000) / 1000; }
  }
  create(body, user) {
    const b = { id: uid(), ...this.clean(body), createdBy: who(user), createdAt: now() };
    this.sync([b.jobId], () => { this.stock(b, -1); this.data.bookings.push(b); });
    return this.view(b);
  }
  update(id, body) {
    const b = this.get(id);
    const next = this.clean(body, b);
    this.sync([b.jobId, next.jobId], () => { this.stock(b, 1); this.stock(next, -1); Object.assign(b, next); });
    return this.view(b);
  }
  remove(id) {
    const b = this.get(id);
    this.sync([b.jobId], () => { this.data.bookings = this.data.bookings.filter(x => x !== b); });
  }

  // ---------- crews, people, trucks & equipment, materials ----------
  resourceFields(kind, m, count) {
    const num = (v, what) => { const n = v === '' || v === null || v === undefined ? 0 : Number(v); if (!Number.isFinite(n)) throw httpError(400, `${what} must be a number.`); return n; };
    switch (kind) {
      case 'crews': return { color: /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : CREW_COLORS[count % CREW_COLORS.length] };
      case 'people':
        if (m.crewId && !this.data.crews.some(c => c.id === m.crewId)) throw httpError(400, 'That crew no longer exists.');
        return { role: str(m.role, 40), phone: str(m.phone, 40), crewId: m.crewId || null, email: str(m.email), employeeNo: str(m.employeeNo, 40), laborClass: str(m.laborClass, 40), license: str(m.license, 40), locker: str(m.locker, 40), group: str(m.group, 60),
          truckIds: [...new Set(Array.isArray(m.truckIds) ? m.truckIds : [])].filter(id => this.data.equipment.some(e => e.id === id)), notes: str(m.notes, 2000) };
      case 'equipment': return { truck: m.truck === true, type: str(m.type, 40) || 'Other', unitNo: str(m.unitNo, 30), make: str(m.make), plate: str(m.plate, 40), serial: str(m.serial, 60), owner: str(m.owner), notes: str(m.notes, 2000) };
      default: return { unit: str(m.unit, 12).toUpperCase() || 'EA', onHand: num(m.onHand, 'On hand'), reorderAt: Math.max(0, num(m.reorderAt, 'Reorder at')), vendor: str(m.vendor), partNo: str(m.partNo, 60), notes: str(m.notes, 2000) };
    }
  }
  saveResource(kind, body, id = null) {
    const r = this.putResource(kind, body, id);
    this.store.save();
    return r;
  }
  /** Check and store one record in memory; the caller saves. */
  putResource(kind, body, id = null) {
    const list = this.data[kind];
    const r = id ? list.find(x => x.id === id) : { id: uid(), active: true };
    if (!r) throw httpError(404, 'That was removed. Reload the page.');
    const m = { ...r, ...body };
    const name = str(m.name, 120);
    if (!name) throw httpError(400, 'Give it a name.');
    if (list.some(x => x !== r && x.name.toLowerCase() === name.toLowerCase())) throw httpError(409, `"${name}" is already on the list.`);
    Object.assign(r, { name, active: m.active !== false, ...this.resourceFields(kind, m, list.length) });
    if (!id) list.push(r);
    return r;
  }
  removeResource(kind, id) {
    this.dropResource(kind, id);
    this.store.save();
  }
  dropResource(kind, id) {
    const r = this.data[kind].find(x => x.id === id);
    if (!r) throw httpError(404, 'Already removed.');
    const uses = { crews: b => b.crewId === id, people: b => b.peopleIds.includes(id), equipment: b => b.equipmentIds.includes(id), materials: b => b.materials.some(m => m.materialId === id) }[kind];
    if (this.data.bookings.some(uses)) throw httpError(409, `${r.name} is on the schedule. Untick Active to hide it and keep its history.`);
    if (kind === 'crews') for (const p of this.data.people) if (p.crewId === id) p.crewId = null;
    if (kind === 'equipment') for (const p of this.data.people) if (p.truckIds) p.truckIds = p.truckIds.filter(x => x !== id);
    if (kind === 'people') this.data.timeOff = this.data.timeOff.filter(t => t.personId !== id);
    this.data[kind] = this.data[kind].filter(x => x !== r);
  }

  // ---------- crew members' time off (first and last day, inclusive) ----------
  saveTimeOff(body, id = null) {
    const t = id ? this.data.timeOff.find(x => x.id === id) : { id: uid() };
    if (!t) throw httpError(404, 'That time off was removed. Reload the page.');
    const m = { ...t, ...body };
    if (!this.data.people.some(p => p.id === m.personId)) throw httpError(400, 'Pick a crew member.');
    if (!isDate(m.from)) throw httpError(400, 'Pick the first day off.');
    const to = m.to || m.from;
    if (!isDate(to)) throw httpError(400, 'Pick the last day off.');
    if (to < m.from) throw httpError(400, 'The last day off is before the first.');
    Object.assign(t, { personId: m.personId, from: m.from, to, note: str(m.note) });
    if (!id) this.data.timeOff.push(t);
    this.store.save();
    return t;
  }
  removeTimeOff(id) {
    this.data.timeOff = this.data.timeOff.filter(t => t.id !== id);
    this.store.save();
  }
}

/** Open to every signed-in account, like Jobs. */
export function scheduleRoutes(app, store, wrap) {
  const s = new Schedule(store);
  app.get('/api/schedule', wrap((req, res) => res.json(s.board({ from: req.query.from, to: req.query.to }))));
  app.get('/api/jobs/:id/bookings', wrap((req, res) => res.json({ bookings: s.forJob(req.params.id), crews: s.data.crews })));
  app.post('/api/schedule/bookings', wrap((req, res) => res.status(201).json(s.create(req.body || {}, req.user))));
  app.put('/api/schedule/bookings/:id', wrap((req, res) => res.json(s.update(req.params.id, req.body || {}))));
  app.delete('/api/schedule/bookings/:id', wrap((req, res) => { s.remove(req.params.id); res.json({ ok: true }); }));
  app.post('/api/schedule/time-off', wrap((req, res) => res.status(201).json(s.saveTimeOff(req.body || {}))));
  app.put('/api/schedule/time-off/:id', wrap((req, res) => res.json(s.saveTimeOff(req.body || {}, req.params.id))));
  app.delete('/api/schedule/time-off/:id', wrap((req, res) => { s.removeTimeOff(req.params.id); res.json({ ok: true }); }));
  const pub = ({ notes, employeeNo, ...r }) => r; // office notes stay under Admin
  for (const kind of KINDS) {
    app.post(`/api/schedule/${kind}`, wrap((req, res) => res.status(201).json(pub(s.saveResource(kind, req.body || {})))));
    app.put(`/api/schedule/${kind}/:id`, wrap((req, res) => res.json(pub(s.saveResource(kind, req.body || {}, req.params.id)))));
    app.delete(`/api/schedule/${kind}/:id`, wrap((req, res) => { s.removeResource(kind, req.params.id); res.json({ ok: true }); }));
  }
}
