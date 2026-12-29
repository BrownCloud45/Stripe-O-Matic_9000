// Job Schedule — a board of crews (or equipment) by day. Drag jobs onto it, drag bookings around it.
import { api, state, esc, toast, modal, icon, confirmDialog } from '../core.js';
import { SHIFTS, MAX_DAYS, addDays, addWorkDays, bookingDates, findClashes, isDate, isWeekend, mondayOf, peopleOff, peopleOn, shortName } from '../schedule.js';
import { fmtTime } from './bids.js';

const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const show = (s, o) => new Date(s + 'T00:00').toLocaleDateString('en-US', o);
const shortDay = s => show(s, { weekday: 'short', month: 'short', day: 'numeric' });
const ss = (k, v) => { try { if (v === undefined) return JSON.parse(sessionStorage.getItem('sched.' + k)); sessionStorage.setItem('sched.' + k, JSON.stringify(v)); } catch { return null; } };

export const jobName = j => [j.location?.[0], j.location?.[1]].filter(Boolean).join(' · ') || j.title || j.customer || 'Untitled job';
const label = b => (b.job ? jobName(b.job) : b.title);
const jobNo = j => j.jobNo || (j.quoteNumber ? `Q#${j.quoteNumber}` : 'No job #');
const DONE = ['Complete', 'Cancelled'];

/** Add or edit a booking. Resolves true when something was saved. */
export async function bookingForm(b = {}) {
  const [board, jobs] = await Promise.all([api('/api/schedule'), api('/api/jobs')]);
  const pickable = jobs.filter(j => !DONE.includes(j.status) || j.id === b.jobId);
  const crews = board.crews.filter(c => c.active || c.id === b.crewId);
  const gear = board.equipment.filter(e => e.active || b.equipmentIds?.includes(e.id));
  const people = board.people.filter(p => p.active || b.peopleIds?.includes(p.id));
  const mats = (b.materials || []).map(m => ({ ...m }));
  const stock = board.materials.filter(m => m.active || mats.some(x => x.materialId === m.id));
  const checks = (name, list, on, none) => (list.length ? `${list.length > 15 ? `<input class="input sch-find" type="search" data-find placeholder="Find…" aria-label="Find in this list">` : ''}<div class="sch-gear">${list.map(e => `<label class="check"><input type="checkbox" name="${name}" value="${e.id}" ${on?.includes(e.id) ? 'checked' : ''}> ${esc(e.name)}</label>`).join('')}</div>` : `<span class="help-text">${none}</span>`);
  const block = !!(b.id && !b.jobId);
  const start = b.start || today();
  const opt = (v, l, on) => `<option value="${esc(v)}" ${on ? 'selected' : ''}>${esc(l)}</option>`;
  const read = form => ({
    jobId: form.elements.kind.value === 'job' ? form.elements.jobId.value || null : null,
    title: form.elements.title.value, crewId: form.elements.crewId.value || null,
    start: form.elements.start.value, days: Number(form.elements.days.value), weekends: form.elements.weekends.checked,
    shift: form.elements.shift.value, time: form.elements.time.value, notes: form.elements.notes.value,
    equipmentIds: [...form.querySelectorAll('[name=equip]:checked')].map(x => x.value),
    peopleIds: [...form.querySelectorAll('[name=person]:checked')].map(x => x.value),
    materials: mats.filter(m => m.materialId), materialsUsed: form.elements.materialsUsed.checked,
  });
  let saved = false;
  await modal({
    title: b.id ? 'Edit booking' : 'Schedule work',
    wide: true,
    body: `<input type="hidden" name="kind" value="${block ? 'block' : 'job'}">
      <div class="seg" id="bk-kind" style="align-self:flex-start"><button type="button" data-kind="job" class="${block ? '' : 'on'}">Job</button><button type="button" data-kind="block" class="${block ? 'on' : ''}">Other (shop day, repair …)</button></div>
      <div class="field" id="bk-job" ${block ? 'hidden' : ''}><label for="bk-jobid">Job</label><select class="input" id="bk-jobid" name="jobId">${opt('', pickable.length ? 'Pick a job' : 'No open jobs. Create a work order on the Jobs page first.', !b.jobId)}
        ${pickable.map(j => opt(j.id, `${jobNo(j)} · ${jobName(j)}${j.customer && j.customer !== jobName(j) ? ' (' + j.customer + ')' : ''}`, j.id === b.jobId)).join('')}</select></div>
      <div class="field" id="bk-title" ${block ? '' : 'hidden'}><label for="bk-t">Label</label><input class="input" id="bk-t" name="title" maxlength="80" value="${esc(b.title || '')}" placeholder="Shop day"></div>
      <div class="sch-form">
        <div class="field"><label for="bk-crew">Crew</label><select class="input" id="bk-crew" name="crewId">${opt('', 'No crew yet', !b.crewId)}${crews.map(c => opt(c.id, c.name + (c.foreman ? ` (${c.foreman})` : ''), c.id === b.crewId)).join('')}</select></div>
        <div class="field"><label for="bk-start">Start date</label><input class="input" id="bk-start" type="date" name="start" value="${esc(start)}" required></div>
        <div class="field"><label for="bk-days">Work days</label><input class="input" id="bk-days" type="number" name="days" min="1" max="${MAX_DAYS}" step="1" value="${b.days || 1}" required></div>
        <div class="field"><label for="bk-shift">Shift</label><select class="input" id="bk-shift" name="shift">${SHIFTS.map(s => opt(s, s, s === (b.shift || 'Day'))).join('')}</select></div>
        <div class="field"><label for="bk-time">Start time</label><input class="input" id="bk-time" type="time" name="time" value="${esc(b.time || '')}"></div>
        <label class="check" style="align-self:end;height:38px"><input type="checkbox" name="weekends" ${b.weekends || (!b.id && isWeekend(start)) ? 'checked' : ''}> Work weekends</label>
      </div>
      <div class="field"><span class="field-label">Trucks</span>${checks('equip', gear.filter(e => e.truck), b.equipmentIds, 'None set up yet. Add them under Crews &amp; resources.')}</div>
      <div class="field"><span class="field-label">Equipment</span>${checks('equip', gear.filter(e => !e.truck), b.equipmentIds, 'None set up yet.')}</div>
      <div class="field"><span class="field-label">Extra people <span class="muted" style="font-weight:400" id="bk-team"></span></span>${checks('person', people, b.peopleIds, 'No crew members set up yet.')}</div>
      <div class="field"><span class="field-label">Material</span><div id="bk-mats"></div>
        <label class="check" id="bk-used"><input type="checkbox" name="materialsUsed" ${b.materialsUsed ? 'checked' : ''}> Material used (takes it off the on-hand count)</label></div>
      <div class="field"><label for="bk-notes">Notes</label><textarea class="input" id="bk-notes" name="notes" rows="2" style="min-height:60px">${esc(b.notes || '')}</textarea></div>
      <div id="bk-info" aria-live="polite"></div>
      ${b.id ? `<div style="display:flex;gap:8px">${b.jobId ? `<a class="btn sm" href="#/jobs/${b.jobId}" data-leave>${icon('file')} Open work order</a>` : ''}<button type="button" class="btn sm danger" data-remove>${icon('trash')} Take off schedule</button></div>` : ''}`,
    submitLabel: b.id ? 'Save' : 'Schedule',
    onOpen: (form, close) => {
      const info = form.querySelector('#bk-info');
      // long lists: ticked ones first, and a search box that never hides a ticked one
      form.querySelectorAll('[data-find]').forEach(f => {
        const box = f.nextElementSibling, all = [...box.children];
        box.prepend(...all.filter(l => l.firstElementChild.checked));
        f.addEventListener('input', e => { e.stopPropagation(); const q = f.value.trim().toLowerCase(); for (const l of all) l.hidden = !!q && !l.firstElementChild.checked && !l.textContent.toLowerCase().includes(q); });
        f.addEventListener('keydown', e => { if (e.key === 'Enter') e.preventDefault(); });
      });
      const refresh = () => {
        const v = read(form);
        const team = people.filter(p => p.active && v.crewId && p.crewId === v.crewId).map(p => p.name);
        form.querySelector('#bk-team').textContent = team.length ? `besides ${team.join(', ')}` : '';
        if (!isDate(v.start) || !Number.isInteger(v.days) || v.days < 1 || v.days > MAX_DAYS) { info.innerHTML = ''; return; }
        if (!v.weekends && isWeekend(v.start)) { info.innerHTML = '<div class="warnings">That start date is on a weekend. Tick Work weekends or pick a weekday.</div>'; return; }
        const me = { ...v, id: b.id || 'new' };
        const all = [...board.bookings.filter(x => x.id !== b.id), me];
        const dates = bookingDates(me);
        const clashes = clashText(findClashes(all, board.people)[me.id], { ...board, bookings: all });
        const on = peopleOn(me, board.people);
        for (const p of board.people.filter(x => on.includes(x.id))) {
          const days = dates.filter(d => peopleOff(d, [p], board.timeOff).length);
          if (days.length) clashes.push(`${p.name} is off ${shortDay(days[0])}${days.length > 1 ? ` and ${days.length - 1} more day${days.length > 2 ? 's' : ''}` : ''}.`);
        }
        info.innerHTML = `<div class="help-text muted">${dates.length > 1 ? `${shortDay(dates[0])} to ${shortDay(dates[dates.length - 1])}` : shortDay(dates[0])}</div>${clashes.length ? `<div class="warnings" style="margin-top:8px">${clashes.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : ''}`;
      };
      const paintMats = () => {
        form.querySelector('#bk-mats').innerHTML = stock.length ? mats.map((m, i) => `<div class="mat-row"><select class="input" data-mat="${i}" aria-label="Material">${opt('', 'Pick a material', !m.materialId)}${stock.map(x => opt(x.id, `${x.name} (${x.onHand} ${x.unit} on hand)`, x.id === m.materialId)).join('')}</select>
          <input class="input" type="number" min="0" step="any" data-qty="${i}" value="${m.qty || ''}" placeholder="Qty" aria-label="Quantity"><button type="button" class="icon-btn" data-matdel="${i}" aria-label="Remove material">${icon('trash')}</button></div>`).join('') + `<button type="button" class="btn sm" data-matadd>${icon('plus')} Add material</button>` : '<span class="help-text">None set up yet.</span>';
        form.querySelector('#bk-used').hidden = !mats.length;
      };
      paintMats();
      form.querySelector('#bk-mats').addEventListener('click', e => {
        const del = e.target.closest('[data-matdel]');
        if (del) mats.splice(Number(del.dataset.matdel), 1); else if (e.target.closest('[data-matadd]')) mats.push({ materialId: '', qty: 0 }); else return;
        paintMats();
      });
      form.querySelector('#bk-mats').addEventListener('input', e => {
        if (e.target.dataset.mat) mats[Number(e.target.dataset.mat)].materialId = e.target.value;
        if (e.target.dataset.qty) mats[Number(e.target.dataset.qty)].qty = Number(e.target.value);
      });
      refresh();
      form.addEventListener('input', refresh);
      form.querySelector('#bk-kind').addEventListener('click', e => {
        const k = e.target.closest('[data-kind]')?.dataset.kind;
        if (!k) return;
        form.elements.kind.value = k;
        form.querySelectorAll('[data-kind]').forEach(x => x.classList.toggle('on', x.dataset.kind === k));
        form.querySelector('#bk-job').hidden = k !== 'job';
        form.querySelector('#bk-title').hidden = k !== 'block';
      });
      form.querySelector('[data-leave]')?.addEventListener('click', () => close(null));
      form.querySelector('[data-remove]')?.addEventListener('click', async () => {
        if (!(await confirmDialog('Take this off the schedule?', b.jobId ? 'The booking is removed. The work order is kept.' : 'The booking is removed.', 'Take off'))) return;
        try { await api(`/api/schedule/bookings/${b.id}`, { method: 'DELETE' }); saved = true; close(null); } catch (err) { toast(err.message, true); }
      });
      // save before closing, so a refused save keeps what was typed
      form.addEventListener('submit', async e => {
        e.preventDefault(); e.stopImmediatePropagation();
        const btn = form.querySelector('[type=submit]');
        btn.disabled = true;
        try {
          await api(b.id ? `/api/schedule/bookings/${b.id}` : '/api/schedule/bookings', { method: b.id ? 'PUT' : 'POST', body: read(form) });
          saved = true; close(null);
        } catch (err) { toast(err.message, true); btn.disabled = false; }
      }, true);
    },
  });
  return saved;
}

/** Clashes in plain words, one line per crew, person or machine and other job. */
function clashText(list, { crews, people, equipment, bookings }) {
  const groups = new Map();
  for (const c of list || []) {
    const k = `${c.kind}|${c.resourceId}|${c.otherId}`;
    if (!groups.has(k)) groups.set(k, { ...c, n: 0 });
    groups.get(k).n++;
  }
  return [...groups.values()].map(c => {
    const name = ({ crew: crews, person: people, equipment }[c.kind]).find(x => x.id === c.resourceId)?.name || '';
    const other = bookings.find(x => x.id === c.otherId);
    return `${name} is also on ${other ? label(other) : 'another job'} ${shortDay(c.date)}${c.n > 1 ? ` and ${c.n - 1} more day${c.n > 2 ? 's' : ''}` : ''}.`;
  });
}

export async function renderSchedule(root) {
  const S = { start: mondayOf(ss('start') || today()), weeks: ss('weeks') || 2, rows: ss('rows') || 'crews', q: '', data: null };
  const last = () => addDays(S.start, S.weeks * 7 - 1);
  let drag = null, alive = true;

  root.innerHTML = `<div class="page sched-page"><div class="page-inner wide">
    <div class="page-head"><div><h1>Job Schedule</h1><p>Drag a job onto a crew and day. Drag a booking to move it, or click it to change it.</p></div>
      <div class="actions no-print"><a class="btn" href="#/schedule/resources">${icon('settings')} Crews &amp; resources</a><a class="btn" href="#/schedule/wall">${icon('calendar')} Wall calendar</a><button class="btn" data-act="print">${icon('printer')} Print</button><button class="btn primary" data-act="add">${icon('plus')} Schedule work</button></div></div>
    <div class="sched-layout"><div class="card sched-card"><div class="toolbar" id="bar"></div><div id="board"></div></div>
      <aside class="card sched-side no-print"><div class="side-h">Not scheduled <span class="muted" id="un-n"></span></div><div class="search-box">${icon('search')}<input id="uq" placeholder="Search jobs" aria-label="Search unscheduled jobs"></div><div id="un"></div></aside></div>
  </div></div>`;
  const $ = s => root.querySelector(s);

  async function load() {
    try { const d = await api(`/api/schedule?from=${S.start}&to=${last()}`); if (!alive) return; S.data = d; render(); }
    catch (e) { if (alive) toast(e.message, true); }
  }

  function chip(b, date, clashes) {
    const crew = S.data.crews.find(c => c.id === b.crewId);
    const dates = bookingDates(b), n = dates.indexOf(date);
    const gear = b.equipmentIds.map(id => S.data.equipment.find(e => e.id === id)?.name).filter(Boolean);
    const team = peopleOn(b, S.data.people);
    const off = peopleOff(date, S.data.people, S.data.timeOff).filter(p => team.includes(p.id)).map(p => shortName(p.name));
    const bad = clashText((clashes[b.id] || []).filter(c => c.date === date), S.data);
    const status = b.job && ['Complete', 'Cancelled', 'In progress'].includes(b.job.status) ? b.job.status : '';
    const meta = [b.shift === 'Night' ? 'Night' : '', b.time ? fmtTime(b.time) : '', b.days > 1 ? `Day ${n + 1} of ${b.days}` : '', S.rows !== 'crews' ? crew?.name || 'No crew' : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="bk ${b.shift === 'Night' ? 'night' : ''} ${b.job ? '' : 'block'} ${status === 'Cancelled' ? 'cancelled' : status === 'Complete' ? 'done' : ''} ${bad.length ? 'clash' : ''}" draggable="true" data-bk="${b.id}" data-n="${n}" style="--crew:${crew?.color || '#8b959a'}"
      title="${esc([label(b), b.job?.customer, ...bad, b.notes].filter(Boolean).join('\n'))}">
      ${b.job ? `<span class="no">${esc(jobNo(b.job))}</span>` : ''}<b>${esc(label(b))}</b>
      ${meta ? `<small>${esc(meta)}</small>` : ''}${S.rows === 'crews' && gear.length ? `<small>${esc(gear.join(', '))}</small>` : ''}${status ? `<small>${status}</small>` : ''}
      ${off.length ? `<small class="off">Off: ${esc(off.join(', '))}</small>` : ''}${bad.length ? '<small class="warn">Double-booked</small>' : ''}</button>`;
  }

  function render() {
    const { crews, people, equipment, materials, planned, bookings, unscheduled } = S.data;
    const short = materials.filter(m => (planned[m.id] || 0) > m.onHand);
    const days = Array.from({ length: S.weeks * 7 }, (_, i) => addDays(S.start, i));
    const t = today();
    const clashes = findClashes(bookings, people);
    const nClash = bookings.filter(b => clashes[b.id]?.some(c => c.date >= S.start && c.date <= last())).length;
    const seg = (k, opts) => `<div class="seg no-print">${opts.map(([v, l]) => `<button type="button" data-${k}="${v}" class="${String(S[k]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    $('#bar').innerHTML = `<div class="cal-nav"><button class="icon-btn no-print" data-go="-1" title="Previous week" aria-label="Previous week">‹</button><h2>${show(S.start, { month: 'short', day: 'numeric' })} to ${show(last(), { month: 'short', day: 'numeric', year: 'numeric' })}</h2><button class="icon-btn no-print" data-go="1" title="Next week" aria-label="Next week">›</button><button class="btn sm no-print" data-go="0">Today</button></div>
      ${nClash ? `<span class="pill warn">${nClash} booking${nClash > 1 ? 's' : ''} double-booked</span>` : ''}${short.length ? `<a class="pill warn no-print" href="#/schedule/resources" title="${esc(short.map(m => m.name).join(', '))}">${short.length} material${short.length > 1 ? 's' : ''} short</a>` : ''}<span style="margin-left:auto"></span>${seg('rows', [['crews', 'Crews'], ['trucks', 'Trucks'], ['equipment', 'Equipment']])}${seg('weeks', [[1, '1 week'], [2, '2 weeks'], [4, '4 weeks']])}`;

    const isCrew = S.rows === 'crews', trucks = S.rows === 'trucks';
    const inRow = e => !!e.truck === trucks;
    const what = isCrew ? 'crews' : trucks ? 'trucks' : 'equipment';
    const uses = (b, r) => (isCrew ? b.crewId === r.id : b.equipmentIds.includes(r.id));
    const every = (isCrew ? crews : equipment.filter(inRow)).filter(r => r.active || bookings.some(b => uses(b, r)));
    // a company can own hundreds of small tools; show the booked ones and offer the rest
    const long = !isCrew && every.length > 40;
    const list = long && !S.all ? every.filter(r => bookings.some(b => uses(b, r))) : every;
    // work without a crew (or without equipment) stays visible in its own row
    const loose = bookings.filter(b => (isCrew ? !b.crewId : !b.equipmentIds.some(id => inRow(equipment.find(e => e.id === id)))));
    const rows = [...(isCrew || loose.length || !list.length ? [{ id: '', name: isCrew ? 'No crew yet' : `No ${what}`, none: true }] : []), ...list];
    const sub = r => (r.none ? '' : isCrew ? people.filter(p => p.active && p.crewId === r.id).map(p => p.name).join(', ') : r.unitNo ? 'Unit ' + r.unitNo : '');
    const onDay = new Map(days.map(d => [d, []]));
    for (const b of bookings) for (const d of bookingDates(b)) onDay.get(d)?.push(b);
    const cell = (r, d) => {
      const here = onDay.get(d).filter(b => (r.none ? loose.includes(b) : uses(b, r)));
      return `<td class="${isWeekend(d) ? 'wknd' : ''} ${d === t ? 'today' : ''}" data-day="${d}" data-row="${r.id}"><div class="cell">${here.map(b => chip(b, d, clashes)).join('')}<button type="button" class="cell-add no-print" data-add title="Schedule work" aria-label="Schedule work on ${esc(r.name)}, ${shortDay(d)}">+</button></div></td>`;
    };
    const at = $('.sched-scroll'), [x, y] = at ? [at.scrollLeft, at.scrollTop] : [0, 0];
    $('#board').innerHTML = `<div class="sched-scroll"><table class="sched w${S.weeks}"><thead><tr><th class="res">${isCrew ? 'CREW' : what.toUpperCase()}</th>${days.map(d => `<th class="${isWeekend(d) ? 'wknd' : ''} ${d === t ? 'today' : ''}">${show(d, { weekday: 'short' })}<b>${show(d, { month: 'numeric', day: 'numeric' })}</b></th>`).join('')}</tr></thead>
      <tbody>${rows.map(r => `<tr><th class="res" scope="row">${r.color && isCrew ? `<i style="background:${r.color}"></i>` : ''}<b>${esc(r.name)}</b>${sub(r) ? `<small>${esc(sub(r))}</small>` : ''}</th>${days.map(d => cell(r, d)).join('')}</tr>`).join('')}</tbody></table></div>
      ${long ? `<div class="table-foot no-print"><span>${S.all ? `All ${every.length} ${what}` : `Showing the ${list.length} booked in these weeks, of ${every.length} ${what}`}</span><button type="button" class="btn sm" data-act="all">${S.all ? 'Show booked only' : 'Show all'}</button></div>` : ''}
      ${every.length ? '' : `<div class="empty"><h3>No ${what} yet</h3><p>Add your ${what} to start assigning work.</p><a class="btn primary" href="#/schedule/resources">Add ${what}</a></div>`}`;
    $('.sched-scroll').scrollTo(x, y); // stay put after a change
    renderSide(unscheduled);
  }

  function renderSide(list = S.data.unscheduled) {
    $('#un-n').textContent = list.length || '';
    const q = S.q.toLowerCase();
    const hits = list.filter(j => `${j.jobNo} ${j.quoteNumber} ${(j.location || []).join(' ')} ${j.title} ${j.customer} ${j.pm}`.toLowerCase().includes(q));
    $('#un').innerHTML = hits.map(j => `<button type="button" class="un-job" draggable="true" data-job="${j.id}"><span class="no">${esc(jobNo(j))}</span><b>${esc(jobName(j))}</b><small>${esc([j.customer, j.date ? 'Work date ' + show(j.date, { month: 'numeric', day: 'numeric' }) : ''].filter(Boolean).join(' · '))}</small></button>`).join('')
      || `<p class="muted">${list.length ? 'No matching jobs.' : 'Every open job is on the schedule.'}</p>`;
  }

  /** Move a booking so the day that was picked up lands on `day`. */
  async function move(b, n, day, row, fromRow) {
    const weekends = b.weekends || isWeekend(day); // dropping on a weekend means it is worked
    const body = { start: addWorkDays(day, -n, weekends), weekends };
    if (S.rows === 'crews') body.crewId = row || null;
    else if (row !== fromRow) body.equipmentIds = [...new Set([...b.equipmentIds.filter(id => id !== fromRow), ...(row ? [row] : [])])];
    await api(`/api/schedule/bookings/${b.id}`, { method: 'PUT', body });
    if (weekends && !b.weekends) toast('Moved. This booking now works weekends.');
  }

  root.addEventListener('dragstart', e => {
    const bk = e.target.closest?.('[data-bk]'), job = e.target.closest?.('[data-job]');
    if (!bk && !job) return;
    drag = bk ? { b: S.data.bookings.find(x => x.id === bk.dataset.bk), n: Number(bk.dataset.n), from: bk.closest('td').dataset.row } : { jobId: job.dataset.job };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', 'schedule');
  });
  const clearDrop = () => root.querySelectorAll('.drop').forEach(x => x.classList.remove('drop'));
  root.addEventListener('dragover', e => {
    const td = drag && e.target.closest('td[data-day]');
    if (!td) return;
    e.preventDefault();
    if (!td.classList.contains('drop')) { clearDrop(); td.classList.add('drop'); }
  });
  root.addEventListener('dragend', () => { drag = null; clearDrop(); });
  root.addEventListener('drop', async e => {
    const td = drag && e.target.closest('td[data-day]');
    if (!td) return;
    e.preventDefault();
    const d = drag, { day, row } = td.dataset;
    drag = null; clearDrop();
    try {
      if (d.jobId) await api('/api/schedule/bookings', { method: 'POST', body: { jobId: d.jobId, start: day, days: 1, weekends: isWeekend(day), ...(S.rows === 'crews' ? { crewId: row || null } : { equipmentIds: row ? [row] : [] }) } });
      else await move(d.b, d.n, day, row, d.from);
    } catch (err) { toast(err.message, true); }
    load();
  });

  const open = async b => { try { if (await bookingForm(b)) load(); } catch (e) { toast(e.message, true); } };
  root.addEventListener('click', async e => {
    const go = e.target.closest('[data-go]');
    if (go) { const n = Number(go.dataset.go); S.start = n ? addDays(S.start, n * 7) : mondayOf(today()); ss('start', S.start); load(); return; }
    const seg = e.target.closest('[data-rows],[data-weeks]');
    if (seg) { if (seg.dataset.rows) S.rows = seg.dataset.rows; else S.weeks = Number(seg.dataset.weeks); ss('rows', S.rows); ss('weeks', S.weeks); load(); return; }
    const bk = e.target.closest('[data-bk]');
    if (bk) { open(S.data.bookings.find(x => x.id === bk.dataset.bk)); return; }
    const job = e.target.closest('[data-job]');
    if (job) { const j = S.data.unscheduled.find(x => x.id === job.dataset.job); open({ jobId: j.id, start: j.date || undefined }); return; }
    if (e.target.closest('[data-add]')) { const { day, row } = e.target.closest('td').dataset; open({ start: day, ...(S.rows === 'crews' ? { crewId: row } : { equipmentIds: row ? [row] : [] }) }); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') open({});
    if (act === 'all') { S.all = !S.all; render(); }
    if (act === 'print') window.print();
  });
  root.addEventListener('input', e => { if (e.target.id === 'uq') { S.q = e.target.value; renderSide(); } });

  // pick up other people's changes when coming back to the page
  const onFocus = () => { if (state.me && !drag && !document.querySelector('.modal-backdrop')) load(); };
  window.addEventListener('focus', onFocus);
  await load();
  return () => { alive = false; window.removeEventListener('focus', onFocus); };
}

/** The job's booked days, shown on its work order. */
export async function jobScheduleHtml(jobId) {
  const { bookings, crews } = await api(`/api/jobs/${jobId}/bookings`);
  const line = b => `${b.days > 1 ? `${shortDay(b.start)} to ${shortDay(b.end)}` : shortDay(b.start)}, ${crews.find(c => c.id === b.crewId)?.name || 'no crew yet'}${b.shift === 'Night' ? ', night' : ''}`;
  return `<b>Schedule</b> <span>${bookings.length ? bookings.map(b => esc(line(b))).join('<br>') : '<span class="muted">Not scheduled yet</span>'}</span><a class="btn sm" style="margin-left:auto" href="#/schedule">${icon('calendar')} Job Schedule</a>`;
}
