// Jobs: work orders built from a project's quote + take-off. Open to every account (estimators and office staff).
import { api, state, esc, toast, modal, icon, debounce, confirmDialog, setCurrentProject } from '../core.js';
import { fmtQty } from '../estimate.js';
import { jobScheduleHtml } from './schedule.js';
import { JOB_STATUSES, woSettings, defaultSuper, fmtJobQty } from '../workorder.js';

const isOffice = () => state.me?.role === 'office';
const fmtDate = d => (d ? new Date(d + 'T00:00').toLocaleDateString('en-US') : '');
const pillFor = s => ({ Open: 'warn', Scheduled: 'ok', 'In progress': 'ok', Complete: 'off', Cancelled: 'off' }[s] || 'off');

/** "New work order" dialog. Resolves with the created job (or null). */
export async function openNewJob(preselectProjectId = null) {
  const projects = await api('/api/projects');
  const rank = p => (p.status === 'Won' ? 0 : p.status === 'Submitted' ? 1 : 2);
  projects.sort((a, b) => rank(a) - rank(b) || String(b.updatedAt).localeCompare(String(a.updatedAt)));
  let picked = preselectProjectId;
  const row = p => `<label class="pick-row ${p.id === picked ? 'on' : ''}" data-pid="${p.id}"><input type="radio" name="projectId" value="${p.id}" ${p.id === picked ? 'checked' : ''}>
      <span class="mono">${esc(p.quoteNumber)}</span><span><b>${esc(p.title)}</b><small>${esc(p.agency || '—')}${p.estimator ? ' · ' + esc(p.estimator) : ''}</small></span>
      <span class="pill ${p.status === 'Won' ? 'ok' : 'off'}">${esc(p.status || 'Draft')}</span></label>`;
  const r = await modal({
    title: 'New work order',
    wide: true,
    body: `<div class="seg" id="src"><button type="button" data-src="project" class="on">From a quote</button><button type="button" data-src="blank">Blank</button></div>
      <div id="from-project">
        <div class="search-box" style="margin:12px 0 8px">${icon('search')}<input id="pq" placeholder="Search quote #, agency or project"></div>
        <div class="pick-list" id="plist">${projects.map(row).join('') || '<p class="muted">No projects yet.</p>'}</div>
        <label class="check" style="margin-top:10px"><input type="checkbox" name="includeOther"> Include other bid items (mobilization, traffic control …)</label>
      </div>
      <div class="grid2" style="margin-top:14px">
        <div class="field"><label>Job No.</label><input class="input mono" name="jobNo" placeholder="e.g. 12918C"><span class="help-text">Can be added later.</span></div>
        <div class="field"><label>Work date</label><input class="input" type="date" name="date"></div>
        <div class="field" style="grid-column:1/-1"><label>Customer</label><input class="input" name="customer" placeholder="Prime contractor or agency"></div>
      </div>
      <input type="hidden" name="mode" value="project">`,
    submitLabel: 'Create work order',
    onOpen: form => {
      const list = form.querySelector('#plist');
      form.querySelector('#pq').addEventListener('input', e => {
        const q = e.target.value.toLowerCase();
        list.querySelectorAll('.pick-row').forEach(el => { el.hidden = !el.textContent.toLowerCase().includes(q); });
      });
      list.addEventListener('change', e => {
        picked = e.target.value;
        list.querySelectorAll('.pick-row').forEach(el => el.classList.toggle('on', el.dataset.pid === picked));
        const p = projects.find(x => x.id === picked);
        const cust = form.elements.namedItem('customer');
        if (p && !cust.dataset.touched) cust.value = p.agency || '';
      });
      form.elements.namedItem('customer').addEventListener('input', e => (e.target.dataset.touched = '1'));
      form.querySelector('#src').addEventListener('click', e => {
        const b = e.target.closest('[data-src]');
        if (!b) return;
        form.querySelectorAll('#src button').forEach(x => x.classList.toggle('on', x === b));
        form.querySelector('#from-project').hidden = b.dataset.src !== 'project';
        form.elements.namedItem('mode').value = b.dataset.src;
      });
      if (picked) {
        const el = list.querySelector(`[data-pid="${picked}"]`);
        el?.scrollIntoView({ block: 'center' });
        const p = projects.find(x => x.id === picked);
        if (p) form.elements.namedItem('customer').value = p.agency || '';
      }
    },
  });
  if (!r) return null;
  if (r.mode === 'project' && !r.projectId) { toast('Pick a quote, or choose Blank.', true); return openNewJob(preselectProjectId); }
  try {
    const job = await api('/api/jobs', { method: 'POST', body: {
      projectId: r.mode === 'project' ? r.projectId : null, includeOther: !!r.includeOther,
      jobNo: r.jobNo, date: r.date, customer: r.customer,
    } });
    location.hash = `#/jobs/${job.id}`;
    return job;
  } catch (e) { toast(e.message, true); return null; }
}

/** Open the project's work order, or offer to create one. */
export async function openJobForProject(projectId) {
  const jobs = await api('/api/jobs');
  const mine = jobs.filter(j => j.projectId === projectId);
  if (mine.length === 1) { location.hash = `#/jobs/${mine[0].id}`; return; }
  if (mine.length > 1) {
    const r = await modal({
      title: 'Work orders for this quote',
      body: `<div class="pick-list">${mine.map(j => `<a class="pick-row" href="#/jobs/${j.id}"><span class="mono">${esc(j.jobNo || 'No job #')}</span><span><b>${esc(j.location?.[1] || j.title)}</b><small>${esc(j.status)}${j.date ? ' · ' + fmtDate(j.date) : ''}</small></span></a>`).join('')}</div>`,
      submitLabel: 'New work order',
      onOpen: (form, close) => form.querySelectorAll('a').forEach(a => a.addEventListener('click', () => close(null))),
    });
    if (r) openNewJob(projectId);
    return;
  }
  openNewJob(projectId);
}

// ---------------------------------------------------------------- list
export async function renderJobs(root) {
  let jobs = await api('/api/jobs');
  let filter = 'Active', q = '';
  const active = j => !['Complete', 'Cancelled'].includes(j.status);

  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="breadcrumb"><span>Operations</span>/<b>Jobs</b></div>
    <div class="page-head">
      <div><h1>Jobs</h1><p>Work orders for the field, built from a quote and its take-off.</p></div>
      <div class="actions"><button class="btn primary" data-act="new">${icon('plus')} New work order</button></div>
    </div>
    <div class="stats" id="stats"></div>
    <div class="card">
      <div class="toolbar"><div class="seg" id="seg"></div>
        <div class="search-box">${icon('search')}<input id="q" placeholder="Search job #, location, customer, quote #"></div></div>
      <div id="list"></div>
    </div>
  </div></div>`;
  const $ = s => root.querySelector(s);

  function render() {
    const count = s => jobs.filter(j => j.status === s).length;
    $('#stats').innerHTML = [['Active', jobs.filter(active).length], ['Open', count('Open')], ['Scheduled', count('Scheduled')], ['In progress', count('In progress')], ['Complete', count('Complete')]]
      .map(([l, n]) => `<div class="card stat"><div class="n">${String(n).padStart(2, '0')}</div><div class="l">${l}</div></div>`).join('');
    const tabs = ['Active', 'All', ...JOB_STATUSES];
    $('#seg').innerHTML = tabs.map(s => `<button data-f="${s}" class="${s === filter ? 'on' : ''}">${s}<span class="count">${s === 'All' ? jobs.length : s === 'Active' ? jobs.filter(active).length : count(s)}</span></button>`).join('');
    const ql = q.toLowerCase();
    const list = jobs.filter(j => (filter === 'All' || (filter === 'Active' ? active(j) : j.status === filter))
      && `${j.jobNo} ${(j.location || []).join(' ')} ${j.customer} ${j.quoteNumber} ${j.agency} ${j.title} ${j.pm} ${j.super}`.toLowerCase().includes(ql));
    $('#list').innerHTML = list.length ? `<table class="grid"><thead><tr><th>JOB NO.</th><th>LOCATION</th><th>CUSTOMER</th><th>PM</th><th>SUPER</th><th>QUOTE #</th><th>DATE</th><th class="num">ITEMS</th><th>STATUS</th><th></th></tr></thead><tbody>
      ${list.map(j => `<tr class="clickable" data-open="${j.id}">
        <td class="mono"><b>${esc(j.jobNo || '—')}</b></td>
        <td class="item-cell"><b>${esc(j.location?.[0] || j.agency || '—')}</b><div class="spec">${esc(j.location?.[1] || j.title || '')}</div></td>
        <td>${esc(j.customer || '—')}</td>
        <td class="mono">${esc(j.pm || '—')}</td>
        <td class="mono">${esc(j.super || '—')}</td>
        <td class="mono muted">${esc(j.quoteNumber || '—')}</td>
        <td class="mono">${j.date ? fmtDate(j.date) : '—'}</td>
        <td class="num">${j.lines}</td>
        <td><select class="input" data-status="${j.id}" style="height:28px;width:118px;font-size:12px">${JOB_STATUSES.map(s => `<option ${s === j.status ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
        <td style="white-space:nowrap;text-align:right">
          <a class="btn sm" href="/api/jobs/${j.id}/work-order.xlsx" title="Download Excel">${icon('download')} Excel</a>
          <button class="icon-btn" data-del="${j.id}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`
      : `<div class="empty"><h3>${jobs.length ? 'No matching jobs' : 'No work orders yet'}</h3>${jobs.length ? '' : 'Create one from a won quote — the items and quantities come straight from the take-off.'}</div>`;
  }
  render();

  root.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; render(); } });
  root.addEventListener('change', async e => {
    const id = e.target.dataset.status;
    if (!id) return;
    try {
      await api(`/api/jobs/${id}`, { method: 'PUT', body: { status: e.target.value } });
      jobs.find(j => j.id === id).status = e.target.value;
    } catch (err) { toast(err.message, true); }
    render();
  });
  root.addEventListener('click', async e => {
    const f = e.target.closest('[data-f]');
    if (f) { filter = f.dataset.f; render(); return; }
    if (e.target.closest('[data-act=new]')) { openNewJob(); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const j = jobs.find(x => x.id === del.dataset.del);
      if (!(await confirmDialog(`Delete job ${j.jobNo || ''}?`, 'The work order is removed. The quote and take-off are not affected.'))) return;
      try { await api(`/api/jobs/${j.id}`, { method: 'DELETE' }); jobs = jobs.filter(x => x.id !== j.id); render(); }
      catch (err) { toast(err.message, true); }
      return;
    }
    if (e.target.closest('select,a,button')) return;
    const tr = e.target.closest('[data-open]');
    if (tr) location.hash = `#/jobs/${tr.dataset.open}`;
  });
}

// ---------------------------------------------------------------- editor
export async function renderJob(root, id) {
  const job = await api(`/api/jobs/${id}`);
  let project = null;
  if (job.projectId) { try { project = await api(`/api/projects/${job.projectId}`); setCurrentProject(job.projectId); } catch {} }
  const wo = woSettings(state.settings);
  const ests = state.settings.quoteNumbering?.estimators || [];

  root.innerHTML = `<div class="quote-layout">
    <div class="quote-edit" id="je"></div>
    <div class="quote-preview"><div class="no-print" style="max-width:816px;margin:0 auto 14px;display:flex;gap:10px;justify-content:flex-end">
      <span class="save-state" id="save-state" style="color:var(--muted);margin-right:auto">All changes saved</span>
      <button class="btn" data-act="print">${icon('printer')} Print / PDF</button>
      <a class="btn primary" id="xlsx" href="/api/jobs/${job.id}/work-order.xlsx">${icon('download')} Download Excel</a>
    </div><div id="papers"></div></div>
  </div>`;
  const $ = s => root.querySelector(s);

  const saveState = $('#save-state');
  const save = debounce(async () => {
    saveState.textContent = 'Saving…';
    try {
      const { id: _i, createdAt, createdBy, projectId, ...rest } = job;
      await api(`/api/jobs/${job.id}`, { method: 'PUT', body: rest });
      saveState.textContent = 'All changes saved';
    } catch (e) { saveState.textContent = 'Save failed'; toast(e.message, true); }
  }, 450);

  const schedHtml = await jobScheduleHtml(job.id).catch(() => '');
  const lid = () => Math.random().toString(36).slice(2, 10);

  function renderEditor() {
    const supers = wo.supers.map(s => s.initials);
    const items = job.lines.filter(l => l.kind === 'item').length;
    $('#je').innerHTML = `
      <div class="breadcrumb"><a href="#/jobs">Jobs</a>/<b>${esc(job.jobNo || 'New work order')}</b></div>
      ${project ? `<div class="linked"><span class="chip">FROM QUOTE #${esc(project.quoteNumber)}</span><span><b>${esc(project.title)}</b> · ${esc(project.agency || '')}</span>
          <span style="margin-left:auto;display:flex;gap:6px">${isOffice() ? '' : `<a class="btn sm" href="#/takeoff/${project.id}">${icon('map')} Take-off</a><a class="btn sm" href="#/quote/${project.id}">${icon('file')} Quote</a>`}
          <button class="btn sm" data-act="rebuild" title="Replace the items and the location breakdown with the current quote and take-off">${icon('undo')} Rebuild items</button></span></div>`
        : job.projectId ? '<div class="warnings">The quote this job came from has been deleted.</div>' : ''}
      ${schedHtml ? `<div class="linked">${schedHtml}</div>` : ''}

      <div class="card"><h3>Work order <span style="display:flex;gap:8px;align-items:center"><select class="input" data-j="status" style="height:30px;width:auto">${JOB_STATUSES.map(s => `<option ${s === job.status ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <button class="icon-btn" data-act="delete" title="Delete work order">${icon('trash')}</button></span></h3>
        <div class="grid4">
          <div class="field"><label>Job No.</label><input class="input mono" data-j="jobNo" value="${esc(job.jobNo)}" placeholder="12918C"></div>
          <div class="field"><label>Date</label><input class="input" type="date" data-j="date" value="${esc(job.date)}"></div>
          <div class="field"><label>PM</label><input class="input mono" data-j="pm" list="pm-list" value="${esc(job.pm)}"></div>
          <div class="field"><label>Super</label><input class="input mono" data-j="super" list="super-list" value="${esc(job.super)}"></div>
        </div>
        <datalist id="pm-list">${ests.map(e => `<option value="${esc(e.initials)}">${esc(e.name || '')}</option>`).join('')}</datalist>
        <datalist id="super-list">${wo.supers.map(s => `<option value="${esc(s.initials)}">${esc(s.name || '')}</option>`).join('')}</datalist>
        <div class="grid2" style="margin-top:12px">
          <div class="field"><label>Time</label><div class="seg">${['', 'AM', 'PM'].map(t => `<button type="button" data-time="${t}" class="${(job.time || '') === t ? 'on' : ''}">${t || '—'}</button>`).join('')}</div></div>
          <div class="field"><label>Map page</label><input class="input" data-j="mapPage" value="${esc(job.mapPage)}" placeholder="PROVIDED"></div>
        </div>
        <div class="field" style="margin-top:12px"><label>Location</label>
          ${[0, 1, 2, 3].map(i => `<input class="input" style="margin-bottom:6px" data-loc="${i}" value="${esc(job.location[i])}" placeholder="${['City', 'Street / limits', '', ''][i]}">`).join('')}</div>
        <div class="field"><label>Customer</label><input class="input" data-j="customer" value="${esc(job.customer)}"></div>
        <div class="grid2" style="margin-top:12px">
          ${[0, 1].map(i => `<div class="field"><label>Contact ${i + 1}</label><input class="input" data-c="${i}.name" value="${esc(job.contacts[i].name)}" placeholder="Name" style="margin-bottom:6px"><input class="input" data-c="${i}.phone" value="${esc(job.contacts[i].phone)}" placeholder="Phone"></div>`).join('')}
        </div>
        ${supers.length && job.pm && !job.super ? `<p class="muted" style="font-size:12px;margin:8px 0 0">Default super for ${esc(job.pm)}: ${esc(defaultSuper(state.settings, job.pm) || '—')}</p>` : ''}
      </div>

      <div class="card" style="padding:0">
        <div style="padding:16px 20px 10px;display:flex;justify-content:space-between;align-items:center;gap:10px"><b style="font-size:14px">Items <span class="muted" style="font-weight:400">${items}</span></b>
          <span style="display:flex;gap:6px"><button class="btn sm" data-add="header">+ Schedule heading</button><button class="btn sm" data-add="item">+ Item</button></span></div>
        <div style="padding:0 20px 12px"><div class="field"><label>Table heading</label><input class="input" data-j="scopeTitle" value="${esc(job.scopeTitle)}"></div></div>
        ${job.lines.length ? `<table class="grid wo-lines"><thead><tr><th></th><th>ITEM</th><th class="num">BID QTY</th><th>UNIT</th><th>DESCRIPTION</th><th></th></tr></thead><tbody>
          ${job.lines.map((l, i) => l.kind === 'header'
            ? `<tr class="hdr"><td class="mv"><button class="icon-btn" data-up="${i}" title="Move up">▲</button><button class="icon-btn" data-down="${i}" title="Move down">▼</button></td>
                <td colspan="4"><input class="input" data-l="${i}.description" value="${esc(l.description)}" style="font-weight:700;text-align:center"></td>
                <td><button class="icon-btn" data-dell="${i}">${icon('trash')}</button></td></tr>`
            : `<tr><td class="mv"><button class="icon-btn" data-up="${i}" title="Move up">▲</button><button class="icon-btn" data-down="${i}" title="Move down">▼</button></td>
                <td style="width:64px"><input class="input mono" data-l="${i}.itemNo" value="${esc(l.itemNo)}"></td>
                <td style="width:92px"><input class="input mono" style="text-align:right" type="number" step="any" data-l="${i}.qty" value="${l.qty ?? ''}"></td>
                <td style="width:58px"><input class="input mono" data-l="${i}.unit" value="${esc(l.unit)}"></td>
                <td><input class="input" data-l="${i}.description" value="${esc(l.description)}">${l.code ? `<span class="code">${esc(l.code)}</span>` : ''}</td>
                <td><button class="icon-btn" data-dell="${i}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`
          : '<p class="muted" style="padding:0 20px 16px;margin:0">No items yet.</p>'}
      </div>

      <div class="card"><h3>Field</h3>
        <div class="field"><label>Measure?</label><div class="seg">${[['yes', 'Yes'], ['no', 'No'], ['tm', 'T&M']].map(([v, t]) => `<button type="button" data-measure="${v}" class="${job.measure === v ? 'on' : ''}">${t}</button>`).join('')}</div></div>
        <div class="field" style="margin-top:12px"><label>Notes | special instructions</label><textarea class="input" data-j="notes" rows="5">${esc(job.notes)}</textarea><span class="help-text">About 7 printed lines fit on the form.</span></div>
      </div>

      <div class="card" style="padding:0">
        <div style="padding:16px 20px 8px"><b style="font-size:14px">Take-off quantities by location</b>
          <div class="muted" style="font-size:12px;margin-top:4px">For reference in the office only. The crew's quantities sheet prints blank for them to fill in. ${project ? 'Use <b>Rebuild items</b> after changing the take-off.' : ''}</div></div>
        ${job.breakdown.columns.length ? `<div style="overflow:auto;max-height:360px"><table class="grid bd"><thead><tr><th>LOCATION</th>${job.breakdown.columns.map(c => `<th class="num">${esc(c.label)}<br><span class="muted">${esc(c.unit)}</span></th>`).join('')}</tr></thead><tbody>
          ${job.breakdown.rows.map(r => `<tr><td>${esc(r.location)}</td>${job.breakdown.columns.map(c => `<td class="num">${r.values[c.key] ? fmtQty(r.values[c.key]) : ''}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
          : '<p class="muted" style="padding:0 20px 16px;margin:0">No take-off locations. Name locations on measurements in the take-off to get a breakdown.</p>'}
      </div>`;
  }

  function renderPapers() {
    const L = job.lines;
    const rows = Math.max(22, L.length);
    const line = i => {
      const l = L[i];
      if (!l) return '<tr><td></td><td></td><td></td><td></td><td></td><td></td></tr>';
      if (l.kind === 'header') return `<tr><td></td><td></td><td></td><td class="h">${esc(l.description)}</td><td></td><td></td></tr>`;
      return `<tr><td class="c">${esc(l.itemNo)}</td><td class="r">${fmtJobQty(l.qty)}</td><td class="c">${esc(l.unit)}</td><td>${esc(l.description)}</td><td></td><td></td></tr>`;
    };
    const c2 = job.contacts[1];
    const notes = String(job.notes || '').split(/\r?\n/);
    const bd = job.breakdown;
    $('#papers').innerHTML = `<div class="wo-paper">
      <div class="wo-top"><img src="/img/wo-logo.png" alt=""><div class="t">WORK ORDER</div></div>
      <div class="wo-head">
        <div class="l">
          <div class="r3"><span>Date:</span><u>${esc(fmtDate(job.date))}</u><span>Super:</span><u class="b">${esc(job.super)}</u><span>PM:</span><u class="b">${esc(job.pm)}</u></div>
          <div class="kv"><span>Location:</span><u class="c">${esc(job.location[0])}</u></div>
          <div class="kv"><span></span><u class="c">${esc(job.location[1])}</u></div>
          <div class="kv"><span></span><u class="c">${esc(job.location[2])}</u></div>
          <div class="kv"><span></span><u class="c">${esc(job.location[3])}</u></div>
          <div class="kv"><span>Map Page:</span><u class="c b">${esc(job.mapPage)}</u></div>
        </div>
        <div class="r">
          <div class="kv"><span>Job No.:</span><u class="b big">${esc(job.jobNo)}</u></div>
          <div class="kv"><span>Time:</span><span class="ampm"><i>${job.time === 'AM' ? 'X' : ''}</i>AM<i>${job.time === 'PM' ? 'X' : ''}</i>PM</span></div>
          <div class="kv"><span>Contact:</span><u>${esc(job.contacts[0].name)}</u></div>
          <div class="kv"><span>Phone:</span><u>${esc(job.contacts[0].phone)}</u></div>
          <div class="kv"><span>${c2.name || c2.phone ? 'Contact:' : ''}</span><u>${esc([c2.name, c2.phone].filter(Boolean).join(': '))}</u></div>
          <div class="kv"><span>Customer:</span><u>${esc(job.customer)}</u></div>
        </div>
      </div>
      <table class="wo-t"><colgroup><col style="width:44px"><col style="width:62px"><col style="width:28px"><col><col style="width:74px"><col style="width:24px"></colgroup>
        <thead><tr><th>ITEM</th><th colspan="2">BID QUANTITY</th><th>${esc(job.scopeTitle)}</th><th colspan="2">TODAY'S<br>QUANTITY</th></tr></thead>
        <tbody>${Array.from({ length: rows }, (_, i) => line(i)).join('')}</tbody></table>
      <div class="wo-more">Additional Quantities Breakdown on Page 2 →</div>
      <div class="wo-measure"><span>MEASURE ?</span><u></u><i>${job.measure === 'yes' ? '✔' : job.measure === 'no' ? '✘' : ''}</i><span>T&amp;M</span><i>${job.measure === 'tm' ? '✔' : ''}</i></div>
      <div class="wo-notes"><div><span>NOTES | SPECIAL INSTRUCTIONS :</span><u>${esc(notes[0] || '')}</u></div>${Array.from({ length: 6 }, (_, i) => `<u>${esc(notes[i + 1] || '')}</u>`).join('')}</div>
      <div class="wo-foot">PCI WORK ORDER _ 2026 _ V2</div>
    </div>
    <div class="wo-paper land crew">
      <div class="wo-qhead"><span>DATE: <u class="blank"></u></span><span>JOB NO : <b>${esc(job.jobNo)}</b></span></div>
      <table class="wo-crew"><colgroup><col style="width:118px"><col style="width:84px">${'<col>'.repeat(13)}</colgroup>
        <thead><tr><th class="loc">LOCATION NAME</th><th class="loc">ITEM</th>${'<th class="sk"><i></i></th>'.repeat(13)}</tr></thead>
        <tbody>${`<tr><td class="loc" colspan="2"></td>${'<td class="sk"><i></i></td>'.repeat(13)}</tr>`.repeat(21)}</tbody></table>
      <div class="wo-sign"><span>PCI Foreman:</span><u></u><span>Inspector:</span><u></u></div>
    </div>`;
  }

  const refresh = (full = true) => { if (full) renderEditor(); renderPapers(); };
  refresh();

  const apply = (t, full) => {
    const v = t.value;
    if (t.dataset.j) {
      const k = t.dataset.j;
      if (k === 'pm') {
        const before = defaultSuper(state.settings, job.pm);
        job.pm = v.toUpperCase();
        if (!job.super || job.super === before) job.super = defaultSuper(state.settings, job.pm);
        if (full) { save(); refresh(true); return; }
      } else job[k] = k === 'super' ? v.toUpperCase() : v;
    } else if (t.dataset.loc) job.location[Number(t.dataset.loc)] = v;
    else if (t.dataset.c) { const [i, k] = t.dataset.c.split('.'); job.contacts[Number(i)][k] = v; }
    else if (t.dataset.l) {
      const [i, k] = t.dataset.l.split('.');
      job.lines[Number(i)][k] = k === 'qty' ? (v === '' ? null : Number(v)) : k === 'unit' ? v.toUpperCase() : v;
    } else return;
    save();
    refresh(full);
  };
  root.addEventListener('input', e => { if (e.target.tagName !== 'SELECT') apply(e.target, false); });
  root.addEventListener('change', e => apply(e.target, e.target.tagName === 'SELECT' || e.target.dataset.j === 'pm'));
  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-time],[data-measure],[data-add],[data-dell],[data-up],[data-down],[data-act]');
    if (!t) return;
    if (t.dataset.time !== undefined) { job.time = t.dataset.time; }
    else if (t.dataset.measure) { job.measure = t.dataset.measure; }
    else if (t.dataset.add) {
      job.lines.push(t.dataset.add === 'header' ? { id: lid(), kind: 'header', description: `SCHEDULE ${String.fromCharCode(65 + job.lines.filter(l => l.kind === 'header').length)}` }
        : { id: lid(), kind: 'item', itemNo: '', qty: null, unit: 'EA', description: '', code: '' });
      save(); refresh();
      const inputs = root.querySelectorAll('.wo-lines tbody tr:last-child input');
      inputs[inputs.length > 1 ? 3 : 0]?.focus();
      return;
    } else if (t.dataset.dell) job.lines.splice(Number(t.dataset.dell), 1);
    else if (t.dataset.up || t.dataset.down) {
      const i = Number(t.dataset.up ?? t.dataset.down), j = t.dataset.up !== undefined ? i - 1 : i + 1;
      if (j < 0 || j >= job.lines.length) return;
      [job.lines[i], job.lines[j]] = [job.lines[j], job.lines[i]];
    } else switch (t.dataset.act) {
      case 'print': await save.flush(); window.print(); return;
      case 'delete':
        if (!(await confirmDialog(`Delete job ${job.jobNo || ''}?`, 'The work order is removed. The quote and take-off are not affected.'))) return;
        try { await api(`/api/jobs/${job.id}`, { method: 'DELETE' }); location.hash = '#/jobs'; } catch (err) { toast(err.message, true); }
        return;
      case 'rebuild': {
        const r = await modal({
          title: 'Rebuild items from the quote?',
          body: `<p class="muted" style="margin:0 0 12px">The item list, table heading and quantities-by-location are replaced with the current quote and take-off for #${esc(project.quoteNumber)}. Header, contacts and notes are kept.</p>
            <label class="check"><input type="checkbox" name="includeOther"> Include other bid items (mobilization, traffic control …)</label>`,
          submitLabel: 'Rebuild',
        });
        if (!r) return;
        await save.flush();
        try {
          Object.assign(job, await api(`/api/jobs/${job.id}/rebuild`, { method: 'POST', body: { includeOther: !!r.includeOther } }));
          project = await api(`/api/projects/${job.projectId}`);
          toast('Items rebuilt from the quote');
        } catch (err) { toast(err.message, true); }
        refresh();
        return;
      }
      default: return;
    }
    save(); refresh();
  });
  $('#xlsx').addEventListener('click', async e => { e.preventDefault(); await save.flush(); location.href = $('#xlsx').href; });

  return async () => { await save.flush(); };
}
