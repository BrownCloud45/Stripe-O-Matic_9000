// Project management: run a won job in one place (setup, documents, RFIs, submittals, transmittals, change orders, costs).
import { api, state, esc, toast, modal, icon, debounce, confirmDialog, setCurrentProject } from '../core.js';
import { woSettings, JOB_STATUSES } from '../workorder.js';
import { openNewJob } from './jobs.js';
import {
  STAGES, DOC_CATEGORIES, CONTACT_ROLES, COST_CATEGORIES, RFI_STATUSES, SUBMITTAL_STATUSES, TRANSMITTAL_STATUSES, CHANGE_STATUSES,
  IMPACTS, SENT_VIA, PURPOSES, recNo, money, attention, costSummary,
} from '../contract.js';

const today = () => new Date().toLocaleDateString('en-CA'); // the user's local date, YYYY-MM-DD
const fmtDate = d => (d ? new Date(d + 'T00:00').toLocaleDateString('en-US') : '');
const usd = v => (v === null || v === undefined ? '—' : Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' }));
const size = n => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((n || 0) / 1024))} KB`);
const opts = (list, v) => list.map(x => `<option ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('');
const isOffice = () => state.me?.role === 'office';
const myName = () => state.me?.name || state.me?.initials || state.me?.username || '';
const PILL = { Open: 'warn', Pending: 'warn', Submitted: 'warn', 'Revise & resubmit': 'bad', Rejected: 'bad', Answered: 'ok', Approved: 'ok', 'Approved as noted': 'ok', Sent: 'ok', Active: 'ok', Setup: 'warn', 'Punch list': 'warn' };
const pill = s => `<span class="pill ${PILL[s] || 'off'}">${esc(s)}</span>`;
const fail = e => toast(e.message, true);
const fileUrl = (c, id) => `/api/pm/${c.id}/files/${id}`;

/** One entry per kind of numbered paperwork: how it lists, how it edits, how it prints. */
const FORMS = {
  rfis: {
    tab: 'RFIs', one: 'RFI', title: 'REQUEST FOR INFORMATION', statuses: RFI_STATUSES, docCategory: 'RFI', dueLabel: 'Answer needed by',
    blurb: 'Questions to the prime contractor, agency or engineer, and their answers.',
    cols: [['TO', r => esc(r.toCompany || r.to || '—')], ['SENT', r => fmtDate(r.date) || '—'], ['NEEDED BY', dueCell(r => r.status === 'Open')], ['ANSWERED', r => fmtDate(r.answeredDate) || '—']],
    fields: [['reference', 'Plan sheet or spec section', 'text'], ['question', 'Question', 'area'], ['suggestion', 'Suggested solution', 'area'], ['costImpact', 'Cost impact', 'select', IMPACTS], ['timeImpact', 'Schedule impact', 'select', IMPACTS]],
    after: ['Answer', [['answer', 'Answer', 'area'], ['answeredBy', 'Answered by', 'text'], ['answeredDate', 'Date answered', 'date']]],
    paper: r => `${kv([['Reference', r.reference], ['Cost impact', r.costImpact], ['Schedule impact', r.timeImpact]])}${block('Question', r.question)}${r.suggestion ? block('Suggested solution', r.suggestion) : ''}${block('Answer', r.answer, 5)}${kv([['Answered by', r.answeredBy], ['Date', fmtDate(r.answeredDate)]])}`,
  },
  submittals: {
    tab: 'Submittals', one: 'Submittal', title: 'MATERIAL SUBMITTAL', statuses: SUBMITTAL_STATUSES, docCategory: 'Submittal', dueLabel: 'Response needed by',
    blurb: 'Product data, certificates and samples sent out for approval.',
    cols: [['SPEC', r => esc(r.specSection || '—')], ['SUBMITTED', r => fmtDate(r.date) || '—'], ['DUE BACK', dueCell(r => r.status === 'Submitted')], ['RETURNED', r => fmtDate(r.returnedDate) || '—']],
    fields: [['specSection', 'Spec section', 'text'], ['manufacturer', 'Manufacturer or supplier', 'text'], ['notes', 'Description and notes', 'area'], ['returnedDate', 'Date returned', 'date']],
    paper: r => `${kv([['Spec section', r.specSection], ['Manufacturer', r.manufacturer]])}${block('Description and notes', r.notes)}
      <div class="pm-stamp"><b>Reviewer's action</b>${['Approved', 'Approved as noted', 'Revise & resubmit', 'Rejected'].map(s => `<span><i>${r.status === s ? 'X' : ''}</i>${esc(s)}</span>`).join('')}</div>
      ${kv([['Reviewed by', ''], ['Date', fmtDate(r.returnedDate)]])}`,
  },
  transmittals: {
    tab: 'Transmittals', one: 'Transmittal', title: 'TRANSMITTAL', statuses: TRANSMITTAL_STATUSES, docCategory: 'Correspondence', dueLabel: 'Response needed by',
    blurb: 'A record of what was sent, to whom and when.',
    cols: [['TO', r => esc(r.toCompany || r.to || '—')], ['DATE', r => fmtDate(r.date) || '—'], ['SENT VIA', r => esc(r.via)], ['ITEMS', r => r.items.length]],
    fields: [['address', 'Address', 'text'], ['via', 'Sent via', 'select', SENT_VIA], ['purpose', 'Purpose', 'select', PURPOSES], ['remarks', 'Remarks', 'area']],
    paper: r => `${kv([['Address', r.address], ['Sent via', r.via], ['Purpose', r.purpose]])}
      <table class="pm-items"><thead><tr><th>COPIES</th><th>DESCRIPTION</th></tr></thead><tbody>${r.items.map(i => `<tr><td>${i.copies || ''}</td><td>${esc(i.description)}</td></tr>`).join('') || '<tr><td>&nbsp;</td><td></td></tr>'}</tbody></table>
      ${block('Remarks', r.remarks)}${kv([['Received by', ''], ['Date', '']])}`,
  },
  changes: {
    tab: 'Change orders', one: 'Change order', title: 'CHANGE ORDER REQUEST', statuses: CHANGE_STATUSES, docCategory: 'Change order', dueLabel: 'Response needed by',
    blurb: 'Extra work and credits. Approved amounts update the contract value under Costs.',
    cols: [['CUSTOMER NO.', r => esc(r.customerRef || '—')], ['SENT', r => fmtDate(r.date) || '—'], ['APPROVED', r => fmtDate(r.approvedDate) || '—'], ['AMOUNT', r => usd(r.amount), 'num']],
    fields: [['amount', 'Amount (negative for a credit)', 'money'], ['days', 'Days added', 'number'], ['customerRef', "Customer's change order no.", 'text'], ['approvedDate', 'Date approved', 'date'], ['description', 'Description of the change', 'area']],
    paper: r => `${kv([["Customer's no.", r.customerRef], ['Amount', r.amount === null ? '' : usd(r.amount)], ['Days added', r.days ?? '']])}${block('Description of the change', r.description, 6)}
      <div class="pm-sign"><div><u></u>Approved by</div><div><u></u>Date</div></div>`,
  },
};
function dueCell(open) { return r => (r.due ? `<span class="${open(r) && r.due < today() ? 'pm-late' : ''}">${fmtDate(r.due)}</span>` : '—'); }
const kv = rows => `<div class="pm-kv">${rows.map(([k, v]) => `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`;
const block = (label, v, lines = 3) => `<div class="pm-block"><span>${esc(label)}</span><p style="min-height:${lines * 18}px">${esc(v)}</p></div>`;

const TABS = [['overview', 'Overview'], ['documents', 'Documents'], ...Object.entries(FORMS).map(([k, f]) => [k, f.tab]), ['costs', 'Costs']];

/** Routes: #/pm · #/pm/<job>/<tab> · #/pm/<job>/<kind>/<record> */
export async function renderPm(root, id) {
  if (!id) return renderList(root);
  const [, , , tab = 'overview', rid] = location.hash.split('/');
  const c = await api(`/api/pm/${id}`);
  if (c.project) setCurrentProject(c.project.id);
  if (FORMS[tab] && rid) return renderRecord(root, c, tab, rid);
  return renderContract(root, c, TABS.some(t => t[0] === tab) ? tab : 'overview');
}

/** Sends one save at a time, and only when something changed. `flush` waits for the last one. */
function saver(root, send) {
  const el = () => root.querySelector('#save-state');
  const show = t => { if (el()) el().textContent = t; };
  let dirty = false, running = Promise.resolve();
  const run = () => (running = running.then(async () => {
    if (!dirty) return;
    dirty = false;
    try { await send(); show('All changes saved'); } catch (e) { dirty = true; show('Save failed'); fail(e); }
  }));
  const later = debounce(run, 450);
  const s = () => { dirty = true; show('Saving…'); later(); };
  s.flush = () => later.flush();
  s.cancel = async () => { dirty = false; await running; };
  return s;
}

// ---------------------------------------------------------------- list
async function renderList(root) {
  const { contracts, won } = await api(`/api/pm?today=${today()}`);
  let filter = 'Current', q = '';
  const match = c => (filter === 'All' || (filter === 'Current' ? c.stage !== 'Closed' : c.stage === filter))
    && `${c.jobNo} ${c.name} ${c.agency} ${c.customer} ${c.quoteNumber} ${c.pm} ${c.super}`.toLowerCase().includes(q.toLowerCase());
  const current = contracts.filter(c => c.stage !== 'Closed');
  const total = f => current.reduce((t, c) => t + f(c), 0);
  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="breadcrumb"><span>Operations</span>/<b>Project Mgmt</b></div>
    <div class="page-head"><div><h1>Project management</h1><p>Won jobs from setup to closeout: documents, RFIs, submittals, transmittals, change orders and costs.</p></div>
      <div class="actions"><button class="btn primary" data-act="new">${icon('plus')} Set up a job</button></div></div>
    <div class="stats">${[['Current jobs', current.length], ['Open RFIs', total(c => c.openRfis)], ['Submittals not approved', total(c => c.openSubmittals)], ['Overdue items', total(c => c.overdue)]]
      .map(([l, n]) => `<div class="card stat"><div class="n">${String(n).padStart(2, '0')}</div><div class="l">${l}</div></div>`).join('')}</div>
    ${won.length ? `<div class="card pm-won"><b>Won, not set up yet</b>${won.slice(0, 8).map(p => `<div><span class="mono">#${esc(p.quoteNumber)}</span><span>${esc(p.title)} <span class="muted">${esc(p.agency || '')}</span></span><button class="btn sm" data-setup="${p.id}">Set up</button></div>`).join('')}${won.length > 8 ? `<p class="muted">${won.length - 8} more under Set up a job.</p>` : ''}</div>` : ''}
    <div class="card"><div class="toolbar"><div class="seg" id="seg"></div><div class="search-box">${icon('search')}<input id="q" placeholder="Search job #, name, customer, quote #"></div></div><div id="list"></div></div>
  </div></div>`;
  const $ = s => root.querySelector(s);
  function render() {
    $('#seg').innerHTML = ['Current', 'All', ...STAGES].map(s => `<button data-f="${s}" class="${s === filter ? 'on' : ''}">${s}<span class="count">${s === 'All' ? contracts.length : s === 'Current' ? current.length : contracts.filter(c => c.stage === s).length}</span></button>`).join('');
    const list = contracts.filter(match);
    $('#list').innerHTML = list.length ? `<table class="grid"><thead><tr><th>JOB NO.</th><th>JOB</th><th>PM</th><th>SUPER</th><th>SETUP</th><th>NEEDS ACTION</th><th class="num">CONTRACT</th><th class="num">COST TO DATE</th><th>STAGE</th></tr></thead><tbody>
      ${list.map(c => `<tr class="clickable" data-open="${c.id}"><td class="mono"><b>${esc(c.jobNo || '—')}</b></td>
        <td class="item-cell"><b>${esc(c.name)}</b><div class="spec">${esc(c.customer || c.agency || '')}</div></td>
        <td class="mono">${esc(c.pm || '—')}</td><td class="mono">${esc(c.super || '—')}</td><td class="mono">${c.setupDone}/${c.setupTotal}</td>
        <td>${c.todo.length ? c.todo.slice(0, 2).map(t => `<div class="${t.overdue ? 'pm-late' : ''}">${esc(t.text)}</div>`).join('') : '<span class="muted">Nothing</span>'}</td>
        <td class="num">${usd(c.revised)}</td><td class="num">${usd(c.actual)}</td><td>${pill(c.stage)}</td></tr>`).join('')}</tbody></table>`
      : `<div class="empty"><h3>${contracts.length ? 'No matching jobs' : 'No jobs set up yet'}</h3>${contracts.length ? '' : 'Set up a job from a won quote to start tracking it.'}</div>`;
  }
  render();
  root.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; render(); } });
  root.addEventListener('click', e => {
    const t = e.target.closest('[data-f],[data-act],[data-setup],[data-open]');
    if (!t) return;
    if (t.dataset.f) { filter = t.dataset.f; render(); } else if (t.dataset.act) setUpJob(); else if (t.dataset.setup) setUpJob(t.dataset.setup); else location.hash = `#/pm/${t.dataset.open}`;
  });
}

async function setUpJob(preselect = '') {
  const [projects, { contracts }] = await Promise.all([api('/api/projects'), api('/api/pm')]);
  const taken = new Set(contracts.map(c => c.projectId));
  const rank = p => (p.status === 'Won' ? 0 : p.status === 'Submitted' ? 1 : 2);
  const free = projects.filter(p => !taken.has(p.id)).sort((a, b) => rank(a) - rank(b));
  const byId = Object.fromEntries(free.map(p => [p.id, p]));
  const r = await modal({
    title: 'Set up a job', submitLabel: 'Set up job',
    body: `<div class="field"><label>Quote</label><select class="input" name="projectId"><option value="">No quote (enter the job by hand)</option>
        ${free.map(p => `<option value="${p.id}" ${p.id === preselect ? 'selected' : ''}>#${esc(p.quoteNumber)} · ${esc(p.title)} (${esc(p.status || 'Draft')})</option>`).join('')}</select>
        <span class="help-text">The PM, superintendent, customer and bid amount are filled in from the quote, its work order and the bid schedule.</span></div>
      <label class="check" id="mark"><input type="checkbox" name="markWon" checked> Mark this quote as Won</label>
      <div class="field"><label>Job name</label><input class="input" name="name" required></div>
      <div class="row"><div class="field"><label>Job No.</label><input class="input mono" name="jobNo" placeholder="Can be added later"></div>
        <div class="field"><label>Customer</label><input class="input" name="customer" placeholder="Prime contractor or agency"></div></div>`,
    onOpen: form => {
      const f = n => form.elements.namedItem(n);
      const fill = () => {
        const p = byId[f('projectId').value];
        form.querySelector('#mark').hidden = !p || p.status === 'Won' || isOffice();
        if (p) f('name').value = p.title;
      };
      f('projectId').addEventListener('change', fill);
      fill();
    },
  });
  if (!r) return;
  try {
    const { projectId, name, jobNo, customer, markWon } = r;
    const c = await api('/api/pm', { method: 'POST', body: { projectId: projectId || undefined, name, jobNo, customer, markWon } });
    location.hash = `#/pm/${c.id}`;
  } catch (e) { fail(e); }
}

// ---------------------------------------------------------------- one job
const head = (c, tab) => `<div class="breadcrumb"><a href="#/pm">Project Mgmt</a>/<b>${esc(c.jobNo || c.name)}</b></div>
  <div class="page-head"><div><h1>${esc(c.name)}</h1><p>${[c.jobNo && `Job ${esc(c.jobNo)}`, esc(c.customer || c.agency), c.project && `Quote #${esc(c.project.quoteNumber)}`].filter(Boolean).join(' · ')}</p></div>
    <div class="actions"><span class="save-state" id="save-state" style="color:var(--muted)">All changes saved</span></div></div>
  <nav class="pm-tabs">${TABS.map(([k, l]) => `<a href="#/pm/${c.id}/${k}" class="${k === tab ? 'on' : ''}">${l}${FORMS[k] && c[k].length ? `<span>${c[k].length}</span>` : k === 'documents' && c.docs.length ? `<span>${c.docs.length}</span>` : ''}</a>`).join('')}</nav>`;

function renderContract(root, c, tab) {
  root.innerHTML = `<div class="page"><div class="page-inner pm"><div id="head"></div><div id="body"></div></div></div>`;
  const $ = s => root.querySelector(s);
  const base = `/api/pm/${c.id}`;
  let changed = {};
  const save = saver(root, async () => {
    const body = changed;
    changed = {};
    try { await api(base, { method: 'PUT', body }); } catch (e) { changed = { ...body, ...changed }; throw e; }
  });
  const VIEWS = { overview, documents, costs };
  const paint = () => { $('#head').innerHTML = head(c, tab); $('#body').innerHTML = VIEWS[tab] ? VIEWS[tab]() : records(tab); };
  /** Re-read the job after a list changed, keeping unsaved typing safe. */
  const reload = async () => { await save.flush(); Object.assign(c, await api(base)); paint(); };
  const call = async (path, method, body) => { try { const r = await api(`${base}/${path}`, { method, body }); await reload(); return r; } catch (e) { fail(e); return null; } };

  // ---------- overview ----------
  function overview() {
    const todo = attention(c, today());
    const inp = (k, label, type = 'text', extra = '') => `<div class="field"><label>${label}</label><input class="input ${extra}" type="${type}" data-h="${k}" value="${esc(c[k] ?? '')}"></div>`;
    return `<div class="pm-cols"><div>
      <div class="card pad"><h3>Needs action</h3>${todo.length ? todo.map(t => `<a class="pm-todo ${t.overdue ? 'pm-late' : ''}" href="#/pm/${c.id}/${t.kind === 'checklist' ? 'overview' : `${t.kind}/${t.id}`}"><span>${esc(t.text)}</span><span class="mono">${t.due ? fmtDate(t.due) : ''}</span></a>`).join('') : '<p class="muted">Nothing is waiting on this job.</p>'}</div>
      <div class="card pad"><h3>Job details <select class="input" data-h="stage" style="width:auto;height:30px">${opts(STAGES, c.stage)}</select></h3>
        ${inp('name', 'Job name')}
        <div class="pm-3">${inp('jobNo', 'Job No.', 'text', 'mono')}${inp('contractNo', 'Contract No.')}<div class="field"><label>Contract value</label><input class="input mono" data-money="contractValue" value="${c.contractValue === null ? '' : usd(c.contractValue)}" placeholder="$"></div></div>
        <div class="row">${inp('customer', 'Customer')}${inp('agency', 'Agency')}</div>
        <div class="row"><div class="field"><label>PM</label><input class="input mono" data-h="pm" list="pm-people" value="${esc(c.pm)}"></div><div class="field"><label>Superintendent</label><input class="input mono" data-h="super" list="pm-supers" value="${esc(c.super)}"></div>
          ${inp('startDate', 'Start date', 'date')}${inp('endDate', 'Finish date', 'date')}</div>
        ${inp('location', 'Location')}
        <div class="field"><label>Notes</label><textarea class="input" data-h="notes" rows="4">${esc(c.notes)}</textarea></div>
        <datalist id="pm-people">${(state.settings.quoteNumbering?.estimators || []).map(e => `<option value="${esc(e.initials)}">${esc(e.name || '')}</option>`).join('')}</datalist>
        <datalist id="pm-supers">${woSettings(state.settings).supers.map(s => `<option value="${esc(s.initials)}">${esc(s.name || '')}</option>`).join('')}</datalist>
        <button class="btn sm danger" data-act="delete" style="align-self:flex-start">${icon('trash')} Delete this job</button></div>
    </div><div>
      <div class="card pad"><h3>Setup checklist <span class="muted">${c.checklist.filter(x => x.done).length} of ${c.checklist.length}</span></h3>
        ${c.checklist.map(x => `<div class="pm-check"><label class="check"><input type="checkbox" data-done="${x.id}" ${x.done ? 'checked' : ''}><span class="${x.done ? 'done' : ''}">${esc(x.text)}</span></label>
          ${x.done ? `<small class="muted">${esc(x.doneBy)} ${fmtDate(x.doneAt)}</small>` : `<input class="input ${x.due && x.due < today() ? 'pm-late' : ''}" type="date" data-checkdue="${x.id}" value="${esc(x.due)}" title="Due date">`}
          <button class="icon-btn" data-rm="checklist/${x.id}" title="Remove">${icon('x')}</button></div>`).join('')}
        <form class="pm-inline" data-form="checklist"><input class="input" name="text" placeholder="Add an item" required><button class="btn sm">Add</button></form></div>
      <div class="card pad"><h3>Work orders <span class="pm-actions"><button class="btn sm" data-act="wo">${icon('plus')} New</button> <button class="btn sm" data-act="wo-link">Link existing</button></span></h3>
        ${c.jobs.map(j => `<div class="pm-line"><a href="#/jobs/${j.id}"><b class="mono">${esc(j.jobNo || 'No job #')}</b> ${esc(j.location?.[1] || j.title || '')}</a><span class="muted">${esc([fmtDate(j.date), j.super].filter(Boolean).join(' · '))}</span>${pill(JOB_STATUSES.includes(j.status) ? j.status : 'Open')}${c.jobIds.includes(j.id) ? `<button class="icon-btn" data-unlink="${j.id}" title="Unlink">${icon('x')}</button>` : ''}</div>`).join('') || '<p class="muted">No work orders yet.</p>'}</div>
      <div class="card pad"><h3>Contacts <button class="btn sm" data-contact="">${icon('plus')} Add</button></h3>
        ${c.contacts.map(x => `<div class="pm-line"><button class="pm-link" data-contact="${x.id}"><b>${esc(x.name || x.company)}</b>${x.name && x.company ? ` ${esc(x.company)}` : ''}<small class="muted">${esc(x.role)}</small></button><span>${x.phone ? `<a href="tel:${esc(x.phone)}">${esc(x.phone)}</a>` : ''}${x.email ? `<br><a href="mailto:${esc(x.email)}">${esc(x.email)}</a>` : ''}</span><button class="icon-btn" data-rm="contacts/${x.id}" title="Remove">${icon('x')}</button></div>`).join('') || '<p class="muted">Add the prime, the agency and the inspector. Their names fill in on RFIs and transmittals.</p>'}</div>
    </div></div>`;
  }

  // ---------- documents ----------
  function documents() {
    return `<div class="card"><div class="toolbar"><select class="input" id="cat" style="width:220px;height:34px">${opts(DOC_CATEGORIES, 'Contract')}</select>
        <button class="btn primary" data-act="upload">${icon('upload')} Upload files</button><input type="file" id="files" multiple hidden><span class="muted">Up to 100 MB each. You can also drop files here.</span></div>
      ${c.docs.length ? `<table class="grid"><thead><tr><th>NAME</th><th>CATEGORY</th><th>NOTE</th><th class="num">SIZE</th><th>ADDED</th><th></th></tr></thead><tbody>${[...c.docs].sort((a, b) => DOC_CATEGORIES.indexOf(a.category) - DOC_CATEGORIES.indexOf(b.category) || a.name.localeCompare(b.name)).map(d => `<tr>
        <td><a href="${fileUrl(c, d.id)}" target="_blank" rel="noopener"><b>${esc(d.name)}</b></a></td>
        <td><select class="input" data-doc="${d.id}" data-k="category" style="height:28px;width:190px;font-size:12px">${opts(DOC_CATEGORIES, d.category)}</select></td>
        <td><input class="input" data-doc="${d.id}" data-k="note" value="${esc(d.note)}" style="height:28px;font-size:12px"></td>
        <td class="num">${size(d.size)}</td><td class="muted">${esc(d.createdBy)} ${new Date(d.createdAt).toLocaleDateString('en-US')}</td>
        <td><button class="icon-btn" data-rm="docs/${d.id}" data-ask="${esc(d.name)}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><h3>No documents yet</h3>Upload the contract, plans, specs, permits and photos for this job.</div>'}</div>
      ${c.plans.length ? `<div class="card pad" style="margin-top:16px"><h3>Plans from the take-off</h3>${c.plans.map(p => `<div class="pm-line"><a href="/api/projects/${c.project.id}/plans/${p.id}/original"><b>${esc(p.name)}</b></a><span class="muted">${size(p.size)}</span></div>`).join('')}</div>` : ''}`;
  }

  // ---------- RFIs, submittals, transmittals, change orders ----------
  function records(kind) {
    const F = FORMS[kind];
    return `<div class="card"><div class="toolbar"><span class="muted">${F.blurb}</span><span style="margin-left:auto;display:flex;gap:8px">
        ${kind === 'submittals' && c.suggestedSubmittals.length ? `<button class="btn" data-act="suggest">Add from take-off (${c.suggestedSubmittals.length})</button>` : ''}
        <button class="btn primary" data-act="add">${icon('plus')} New ${F.one.replace(/^[A-Z](?=[a-z])/, x => x.toLowerCase())}</button></span></div>
      ${c[kind].length ? `<table class="grid"><thead><tr><th>NO.</th><th>SUBJECT</th>${F.cols.map(([l, , k]) => `<th class="${k || ''}">${l}</th>`).join('')}<th>STATUS</th><th></th></tr></thead><tbody>
        ${[...c[kind]].reverse().map(r => `<tr class="clickable" data-rec="${r.id}"><td class="mono"><b>${recNo(kind, r)}</b></td><td>${esc(r.subject || '—')}</td>${F.cols.map(([, f, k]) => `<td class="${k || ''}">${f(r)}</td>`).join('')}<td>${pill(r.status)}</td>
          <td><button class="icon-btn" data-rm="${kind}/${r.id}" data-ask="${recNo(kind, r)}" title="Delete">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`
        : `<div class="empty"><h3>No ${F.tab === 'RFIs' ? 'RFIs' : F.tab.toLowerCase()} yet</h3></div>`}</div>`;
  }

  // ---------- costs ----------
  function costs() {
    const s = costSummary(c);
    const tile = (l, v, note = '') => `<div class="card stat"><div class="n">${v}</div><div class="l">${l}</div>${note ? `<small class="muted">${note}</small>` : ''}</div>`;
    return `<div class="stats pm-money">${tile('Contract with approved changes', usd(s.revised), s.base === null ? 'Enter the contract value on Overview' : `${usd(s.approved)} in approved changes${s.pending ? `, ${usd(s.pending)} pending` : ''}`)}
        ${tile('Cost to date', usd(s.actual), s.budget === null ? '' : `of ${usd(s.budget)} budget`)}
        ${tile('Projected cost', usd(s.projected), s.projected === null ? 'Enter a budget below' : 'Budget, or cost to date where it is higher')}
        ${tile('Projected profit', `<span class="${s.profit < 0 ? 'pm-late' : ''}">${usd(s.profit)}</span>`, s.margin === null ? '' : `${(s.margin * 100).toFixed(1)}% of the contract`)}</div>
      <div class="pm-cols"><div class="card"><div class="toolbar"><b>Budget and cost by category</b></div><table class="grid"><thead><tr><th>CATEGORY</th><th class="num">BUDGET</th><th class="num">TO DATE</th><th class="num">LEFT</th></tr></thead><tbody>
        ${s.rows.map(r => `<tr><td>${r.category}</td><td class="num"><input class="input mono" data-budget="${r.category}" value="${r.budget === null ? '' : usd(r.budget)}" placeholder="$" style="height:28px;width:130px;text-align:right"></td><td class="num">${usd(r.actual)}</td><td class="num ${r.left < 0 ? 'pm-late' : ''}">${usd(r.left)}</td></tr>`).join('')}</tbody></table></div>
      <div class="card"><div class="toolbar"><b>Costs</b><button class="btn primary sm" data-cost="" style="margin-left:auto">${icon('plus')} Add cost</button></div>
        ${c.costs.length ? `<table class="grid"><thead><tr><th>DATE</th><th>CATEGORY</th><th>DETAIL</th><th class="num">AMOUNT</th><th></th></tr></thead><tbody>${[...c.costs].sort((a, b) => b.date.localeCompare(a.date)).map(x => `<tr class="clickable" data-cost="${x.id}"><td class="mono">${fmtDate(x.date) || '—'}</td><td>${esc(x.category)}</td><td>${esc([x.vendor, x.description, x.reference].filter(Boolean).join(' · ') || '—')}</td><td class="num">${usd(x.amount)}</td><td><button class="icon-btn" data-rm="costs/${x.id}" data-ask="this cost" title="Delete">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>` : '<div class="empty"><h3>No costs yet</h3>Add labor, material and other costs as they come in.</div>'}</div></div>`;
  }

  paint();

  // ---------- events ----------
  const setHeader = (k, v) => { c[k] = v; changed[k] = v; save(); };
  root.addEventListener('input', e => { const k = e.target.dataset.h; if (k) setHeader(k, e.target.value); });
  root.addEventListener('change', async e => {
    const t = e.target, d = t.dataset;
    if (d.money || d.budget) {
      const v = money(t.value);
      if (v === null && t.value.trim()) { toast('Enter a dollar amount.', true); paint(); return; }
      if (d.money) setHeader(d.money, v); else setHeader('budget', { ...c.budget, [d.budget]: v });
      paint();
    } else if (d.done) call(`checklist/${d.done}`, 'PUT', t.checked ? { done: true, doneAt: today(), doneBy: state.me?.initials || myName() } : { done: false, doneAt: '', doneBy: '' });
    else if (d.checkdue) call(`checklist/${d.checkdue}`, 'PUT', { due: t.value });
    else if (d.doc) call(`docs/${d.doc}`, 'PUT', { [d.k]: t.value });
    else if (t.id === 'files') uploadAll(t.files);
  });
  root.addEventListener('submit', e => {
    const kind = e.target.dataset.form;
    if (!kind) return;
    e.preventDefault();
    call(kind, 'POST', Object.fromEntries(new FormData(e.target)));
  });
  async function uploadAll(files) {
    const cat = $('#cat')?.value || 'Other';
    let done = 0;
    for (const f of files) { toast(`Uploading ${f.name}…`); if (!(await uploadFile(c, f, cat))) break; done++; }
    if (done && done === files.length) toast(done === 1 ? 'File uploaded' : `${done} files uploaded`);
    await reload();
    if ($('#cat')) $('#cat').value = cat;
  }
  root.addEventListener('dragover', e => { if (tab === 'documents') e.preventDefault(); });
  root.addEventListener('drop', e => { if (tab === 'documents' && e.dataTransfer.files.length) { e.preventDefault(); uploadAll(e.dataTransfer.files); } });

  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-act],[data-rm],[data-rec],[data-contact],[data-cost],[data-unlink]');
    if (!t || (e.target.closest('a,select,input') && !t.dataset.act)) return;
    const d = t.dataset;
    if (d.rm) {
      if (d.ask && !(await confirmDialog(`Delete ${d.ask}?`, 'This cannot be undone.'))) return;
      call(d.rm, 'DELETE');
    } else if (d.rec) location.hash = `#/pm/${c.id}/${tab}/${d.rec}`;
    else if (d.unlink) { setHeader('jobIds', c.jobIds.filter(x => x !== d.unlink)); reload(); }
    else if (d.contact !== undefined) editRow('contacts', d.contact);
    else if (d.cost !== undefined) editRow('costs', d.cost);
    else if (d.act === 'upload') $('#files').click();
    else if (d.act === 'add') addRecord();
    else if (d.act === 'suggest') suggest();
    else if (d.act === 'wo') {
      await save.flush();
      const job = await openNewJob(c.project?.id || null);
      if (job && job.projectId !== c.projectId) await api(base, { method: 'PUT', body: { jobIds: [...c.jobIds, job.id] } }).catch(fail);
    } else if (d.act === 'wo-link') linkJob();
    else if (d.act === 'delete') {
      if (!(await confirmDialog(`Delete ${c.name}?`, 'Its documents, RFIs, submittals, transmittals, change orders and costs are permanently deleted. The quote and work orders are kept.'))) return;
      await save.cancel();
      try { await api(base, { method: 'DELETE' }); location.hash = '#/pm'; } catch (err) { fail(err); }
    }
  });

  async function editRow(kind, rid) {
    const x = c[kind].find(r => r.id === rid) || {};
    const f = (n, label, type = 'text', extra = '') => `<div class="field"><label>${label}</label><input class="input" type="${type}" name="${n}" value="${esc(x[n] ?? (type === 'date' ? today() : ''))}" ${extra}></div>`;
    const sel = (n, label, list) => `<div class="field"><label>${label}</label><select class="input" name="${n}">${opts(list, x[n])}</select></div>`;
    // company lists from Admin: customer contacts fill in the whole form, approved vendors are suggestions
    const list = (await api(`/api/lists/${kind === 'contacts' ? 'contacts' : 'vendors'}`).catch(() => ({ rows: [] }))).rows.filter(y => y.active && (y.name || y.company));
    const who = y => [y.name, y.company, !y.name && y.email].filter(Boolean).join(', ');
    const pick = kind === 'contacts' && !rid && list.length ? `<div class="field"><label>From customer contacts</label><input class="input" id="pm-pick" list="pm-people" placeholder="Search by name or company"><datalist id="pm-people">${list.map(y => `<option value="${esc(who(y))}">`).join('')}</datalist></div>` : '';
    const onOpen = form => form.querySelector('#pm-pick')?.addEventListener('input', e => {
      const y = list.find(z => who(z) === e.target.value);
      if (y) for (const [k, v] of Object.entries({ name: y.name, company: y.company, phone: y.phone || y.mobile, email: y.email })) form.elements.namedItem(k).value = v;
    });
    const r = await modal(kind === 'contacts'
      ? { onOpen, title: rid ? 'Edit contact' : 'Add contact', body: `${pick}<div class="row">${f('name', 'Name')}${sel('role', 'Role', CONTACT_ROLES)}</div>${f('company', 'Company')}<div class="row">${f('phone', 'Phone', 'tel')}${f('email', 'Email', 'email')}</div>` }
      : { title: rid ? 'Edit cost' : 'Add cost', body: `<div class="row">${f('date', 'Date', 'date')}${sel('category', 'Category', COST_CATEGORIES)}</div><div class="row">${f('amount', 'Amount', 'text', 'required inputmode="decimal"')}${f('reference', 'Invoice or reference')}</div>${f('vendor', 'Vendor or crew', 'text', 'list="pm-vendors"')}<datalist id="pm-vendors">${list.map(y => `<option value="${esc(y.name)}">`).join('')}</datalist>${f('description', 'Description')}` });
    if (!r) return;
    const { __form, ...body } = r;
    call(rid ? `${kind}/${rid}` : kind, rid ? 'PUT' : 'POST', body);
  }

  async function addRecord() {
    const F = FORMS[tab];
    const r = await modal({ title: `New ${F.one}`, submitLabel: 'Create', body: `<div class="field"><label>${tab === 'submittals' ? 'What is being submitted' : 'Subject'}</label><input class="input" name="subject" required></div>` });
    if (!r) return;
    const rec = await call(tab, 'POST', { subject: r.subject, date: ['transmittals', 'rfis'].includes(tab) ? today() : '', ...addressee(c) });
    if (rec) location.hash = `#/pm/${c.id}/${tab}/${rec.id}`;
  }

  async function suggest() {
    const list = c.suggestedSubmittals;
    const r = await modal({ title: 'Submittals from the take-off', submitLabel: 'Add selected', body: `<p class="muted" style="margin:0">Based on the materials in this quote. Untick what the job does not need.</p>${list.map((x, i) => `<label class="check"><input type="checkbox" name="s${i}" checked> ${esc(x)}</label>`).join('')}` });
    if (!r) return;
    try { for (const [i, subject] of list.entries()) if (r[`s${i}`]) await api(`${base}/submittals`, { method: 'POST', body: { subject, ...addressee(c) } }); } catch (e) { fail(e); }
    reload();
  }

  async function linkJob() {
    const have = new Set(c.jobs.map(j => j.id));
    const list = (await api('/api/jobs')).filter(j => !have.has(j.id));
    if (!list.length) { toast('There are no other work orders to link.'); return; }
    const r = await modal({ title: 'Link a work order', submitLabel: 'Link', body: `<div class="field"><label>Work order</label><select class="input" name="id">${list.map(j => `<option value="${j.id}">${esc([j.jobNo || 'No job #', j.location?.[0], j.location?.[1] || j.title].filter(Boolean).join(' · '))}</option>`).join('')}</select></div>` });
    if (r) { setHeader('jobIds', [...c.jobIds, r.id]); reload(); }
  }

  return () => save.flush();
}

async function uploadFile(c, file, category) {
  try {
    return await api(`/api/pm/${c.id}/files?category=${encodeURIComponent(category)}`, { method: 'POST', body: file, headers: { 'x-filename': encodeURIComponent(file.name), 'content-type': 'application/octet-stream' } });
  } catch (e) { toast(`${file.name}: ${e.message}`, true); return null; }
}
/** Who new paperwork goes to: the prime contractor if there is one, else the agency, else the customer. */
function addressee(c) {
  const to = c.contacts.find(x => x.role === 'Prime contractor') || c.contacts.find(x => x.role === 'Agency');
  return { to: to?.name || '', toCompany: to?.company || c.customer || c.agency, from: myName() };
}

// ---------------------------------------------------------------- one RFI / submittal / transmittal / change order
function renderRecord(root, c, kind, rid) {
  const F = FORMS[kind];
  const r = c[kind].find(x => x.id === rid);
  if (!r) throw new Error('That record was not found. It may have been deleted.');
  const url = `/api/pm/${c.id}/${kind}/${rid}`;
  const co = state.settings.company || {};
  root.innerHTML = `<div class="quote-layout"><div class="quote-edit pm" id="edit"></div>
    <div class="quote-preview"><div class="no-print pm-bar"><span class="save-state" id="save-state" style="color:var(--muted);margin-right:auto">All changes saved</span>
      <button class="btn primary" data-act="print">${icon('printer')} Print / PDF</button></div><div id="paper"></div></div></div>`;
  const $ = s => root.querySelector(s);
  const save = saver(root, () => api(url, { method: 'PUT', body: r }));
  const doc = id => c.docs.find(d => d.id === id);

  const field = ([k, label, type, list]) => {
    const v = r[k] ?? '';
    const el = type === 'area' ? `<textarea class="input" data-r="${k}" rows="4">${esc(v)}</textarea>`
      : type === 'select' ? `<select class="input" data-r="${k}">${opts(list, v)}</select>`
      : type === 'money' ? `<input class="input mono" data-rmoney="${k}" value="${v === '' ? '' : usd(v)}" placeholder="$">`
      : `<input class="input" type="${type}" data-r="${k}" value="${esc(v)}" ${k === 'to' ? 'list="pm-to"' : ''}>`;
    return `<div class="field ${type === 'area' ? 'wide' : ''}"><label>${label}</label>${el}</div>`;
  };
  const group = fields => `<div class="pm-fields">${fields.map(field).join('')}</div>`;

  function edit() {
    const attach = kind === 'transmittals' ? r.items : r.docIds;
    $('#edit').innerHTML = `<div class="breadcrumb"><a href="#/pm">Project Mgmt</a>/<a href="#/pm/${c.id}">${esc(c.jobNo || c.name)}</a>/<a href="#/pm/${c.id}/${kind}">${F.tab}</a>/<b>${recNo(kind, r)}</b></div>
      <div class="card"><h3>${recNo(kind, r)} <span class="pm-actions">
          ${kind === 'submittals' ? `<button class="btn sm" data-act="transmit">Create transmittal</button>${['Revise & resubmit', 'Rejected'].includes(r.status) ? '<button class="btn sm" data-act="revise">Start next revision</button>' : ''}` : ''}
          <select class="input" data-r="status" style="height:30px;width:auto">${opts(F.statuses, r.status)}</select><button class="icon-btn" data-act="delete" title="Delete">${icon('trash')}</button></span></h3>
        ${field(['subject', kind === 'submittals' ? 'What is being submitted' : 'Subject', 'text'])}
        ${group([['to', 'To', 'text'], ['toCompany', 'Company', 'text'], ['from', 'From', 'text'], ['date', kind === 'transmittals' ? 'Date' : 'Date sent', 'date'], ['due', F.dueLabel, 'date']])}
        <datalist id="pm-to">${c.contacts.map(x => `<option value="${esc(x.name)}">${esc(x.company)}</option>`).join('')}</datalist>
        ${kind === 'transmittals' && r.submittalId && r.status === 'Draft' ? '<p class="muted">Setting this to Sent also marks the submittal as Submitted.</p>' : ''}</div>
      <div class="card"><h3>Details</h3>${group(F.fields)}</div>
      ${F.after ? `<div class="card"><h3>${F.after[0]}</h3>${group(F.after[1])}</div>` : ''}
      <div class="card"><h3>${kind === 'transmittals' ? 'Items sent' : 'Attachments'} <span class="pm-actions">${kind === 'transmittals' ? `<button class="btn sm" data-act="item">${icon('plus')} Item</button>` : ''}<button class="btn sm" data-act="upload">${icon('upload')} Upload</button><input type="file" id="files" multiple hidden></span></h3>
        ${kind === 'transmittals' ? r.items.map((x, i) => `<div class="pm-item"><input class="input mono" type="number" min="0" data-item="${i}.copies" value="${x.copies || ''}" title="Copies"><input class="input" data-item="${i}.description" value="${esc(x.description)}" placeholder="Description">${doc(x.docId) ? `<a href="${fileUrl(c, x.docId)}" target="_blank" rel="noopener" title="${esc(doc(x.docId).name)}">${icon('file')}</a>` : '<span></span>'}<button class="icon-btn" data-off="${i}" title="Remove">${icon('x')}</button></div>`).join('')
          : r.docIds.map((id, i) => `<div class="pm-line"><a href="${fileUrl(c, id)}" target="_blank" rel="noopener">${esc(doc(id)?.name || 'Missing file')}</a><button class="icon-btn" data-off="${i}" title="Remove">${icon('x')}</button></div>`).join('')}
        ${attach.length ? '' : `<p class="muted">${kind === 'transmittals' ? 'Nothing listed yet.' : 'No attachments.'}</p>`}
        ${c.docs.length ? `<select class="input" data-attach><option value="">Attach a job document…</option>${c.docs.map(d => `<option value="${d.id}">${esc(d.name)} (${esc(d.category)})</option>`).join('')}</select>` : ''}</div>
      ${r.history?.length ? `<div class="card"><h3>Earlier revisions</h3>${r.history.map(h => `<div class="pm-line"><span>Rev ${h.rev}</span><span class="muted">Submitted ${fmtDate(h.date) || '—'}, returned ${fmtDate(h.returnedDate) || '—'}</span>${pill(h.status)}</div>`).join('')}</div>` : ''}`;
  }
  function paper() {
    $('#paper').innerHTML = `<div class="wo-paper pm-paper"><header><img src="/img/logo.png" alt=""><div>${esc(co.legalName || co.name || '')}<br>${esc(co.address || '')}<br>${esc(co.phone || '')}${co.license ? ` · Lic. ${esc(co.license)}` : ''}</div></header>
      <h2>${F.title}</h2>
      ${kv([['No.', recNo(kind, r)], ['Date', fmtDate(r.date)], ['To', [r.to, r.toCompany].filter(Boolean).join(', ')], ['From', r.from], ['Job', [c.jobNo, c.name].filter(Boolean).join(' · ')], ['Contract No.', c.contractNo], ['Subject', r.subject], [F.dueLabel, fmtDate(r.due)]])}
      ${F.paper(r)}
      ${kind !== 'transmittals' && r.docIds.length ? block('Attachments', r.docIds.map(id => doc(id)?.name).filter(Boolean).join('\n'), 1) : ''}</div>`;
  }
  edit(); paper();

  const touch = full => { save(); if (full) edit(); paper(); };
  root.addEventListener('input', e => {
    const t = e.target, d = t.dataset;
    if (t.tagName === 'SELECT') return;
    if (d.r) r[d.r] = t.type === 'number' ? (t.value === '' ? null : Number(t.value)) : t.value;
    else if (d.item) { const [i, k] = d.item.split('.'); r.items[i][k] = k === 'copies' ? Number(t.value) || 0 : t.value; } else return;
    if (d.r === 'subject' && !t.value.trim()) return; // a subject is required; wait for the new one
    touch(false);
  });
  root.addEventListener('change', e => {
    const t = e.target, d = t.dataset;
    if (t.id === 'files') { upload(t.files); return; }
    if (d.r === 'to') { const x = c.contacts.find(y => y.name === t.value); if (x?.company) { r.toCompany = x.company; touch(true); } return; }
    if (d.rmoney) {
      const v = money(t.value);
      if (v === null && t.value.trim()) toast('Enter a dollar amount.', true); else r[d.rmoney] = v;
      touch(true);
    } else if (d.attach !== undefined && t.value) { attach(t.value); touch(true); } else if (d.r && t.tagName === 'SELECT') {
      r[d.r] = t.value;
      if (d.r === 'status') stamp();
      touch(true);
    }
  });
  /** Fill in the date that goes with a new status, if it is still blank. */
  function stamp() {
    const k = { Open: 'date', Submitted: 'date', Pending: 'date', Sent: 'date', Answered: 'answeredDate', Approved: kind === 'changes' ? 'approvedDate' : 'returnedDate', 'Approved as noted': 'returnedDate', 'Revise & resubmit': 'returnedDate', Rejected: kind === 'submittals' ? 'returnedDate' : '' }[r.status];
    if (k && !r[k]) r[k] = today();
  }
  function attach(id) {
    if (kind === 'transmittals') r.items.push({ copies: 1, description: doc(id)?.name || '', docId: id });
    else if (!r.docIds.includes(id)) r.docIds.push(id);
  }
  async function upload(files) {
    for (const f of files) { const d = await uploadFile(c, f, F.docCategory); if (!d) break; c.docs.push(d); attach(d.id); }
    touch(true);
  }
  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-act],[data-off]');
    if (!t) return;
    if (t.dataset.off) { (kind === 'transmittals' ? r.items : r.docIds).splice(Number(t.dataset.off), 1); touch(true); return; }
    switch (t.dataset.act) {
      case 'print': await save.flush(); window.print(); break;
      case 'upload': $('#files').click(); break;
      case 'item': r.items.push({ copies: 1, description: '', docId: '' }); touch(true); break;
      case 'revise':
        r.history.push({ rev: r.rev, status: r.status, date: r.date, returnedDate: r.returnedDate });
        Object.assign(r, { rev: r.rev + 1, status: 'Draft', date: '', due: '', returnedDate: '' });
        touch(true); break;
      case 'transmit': {
        await save.flush();
        const name = `${recNo(kind, r)} ${r.subject}`;
        try {
          const tr = await api(`/api/pm/${c.id}/transmittals`, { method: 'POST', body: { subject: name, to: r.to, toCompany: r.toCompany, from: r.from || myName(), date: today(), due: r.due, purpose: 'For approval', submittalId: r.id,
            items: r.docIds.length ? r.docIds.map(id => ({ copies: 1, description: doc(id)?.name || '', docId: id })) : [{ copies: 1, description: name, docId: '' }] } });
          location.hash = `#/pm/${c.id}/transmittals/${tr.id}`;
        } catch (err) { fail(err); }
        break;
      }
      case 'delete':
        if (!(await confirmDialog(`Delete ${recNo(kind, r)}?`, 'This cannot be undone. Its number is not used again.'))) return;
        await save.cancel();
        try { await api(url, { method: 'DELETE' }); location.hash = `#/pm/${c.id}/${kind}`; } catch (err) { fail(err); }
        break;
      default:
    }
  });
  return () => save.flush();
}
