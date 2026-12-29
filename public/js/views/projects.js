import { api, state, esc, toast, modal, icon, confirmDialog, prefs, setPrefs , currentProjectId, setCurrentProject } from '../core.js';

const STATUSES = ['Draft', 'Submitted', 'Won', 'Lost', 'No bid'];

export async function renderProjects(root) {
  let projects = await api('/api/projects');
  let filter = 'All', q = '';

  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="breadcrumb"><span>Estimating</span>/<b>Projects</b></div>
    <div class="page-head">
      <div><h1>Projects</h1><p>Each project is one quote: map take-off, bid schedules and the customer quote.</p></div>
      <div class="actions"><button class="btn primary" data-act="new">${icon('plus')} New project</button></div>
    </div>
    <div class="stats" id="stats"></div>
    <div class="card">
      <div class="toolbar"><div class="seg" id="seg"></div>
        <div class="search-box">${icon('search')}<input id="q" placeholder="Search quote #, agency or project"></div></div>
      <div id="list"></div>
    </div>
  </div></div>`;
  const $ = s => root.querySelector(s);

  function render() {
    const counts = Object.fromEntries(STATUSES.map(s => [s, projects.filter(p => (p.status || 'Draft') === s).length]));
    $('#stats').innerHTML = [['Projects', projects.length], ['Draft', counts.Draft], ['Submitted', counts.Submitted], ['Won', counts.Won]]
      .map(([l, n]) => `<div class="card stat"><div class="n">${String(n).padStart(2, '0')}</div><div class="l">${l}</div></div>`).join('');
    $('#seg').innerHTML = ['All', ...STATUSES].map(s => `<button data-f="${s}" class="${s === filter ? 'on' : ''}">${s}<span class="count">${s === 'All' ? projects.length : counts[s]}</span></button>`).join('');
    const ql = q.toLowerCase();
    const list = projects.filter(p => (filter === 'All' || (p.status || 'Draft') === filter) && `${p.quoteNumber} ${p.estimator || ''} ${p.agency} ${p.title}`.toLowerCase().includes(ql));
    $('#list').innerHTML = list.length ? `<table class="grid"><thead><tr><th>QUOTE #</th><th>EST.</th><th>PROJECT</th><th>BID DATE</th><th class="num">MEASUREMENTS</th><th>STATUS</th><th>UPDATED</th><th></th></tr></thead><tbody>
      ${list.map(p => `<tr class="clickable" data-open="${p.id}">
        <td class="mono">${esc(p.quoteNumber)}</td>
        <td class="mono muted">${esc(p.estimator || '—')}</td>
        <td class="item-cell"><b>${esc(p.title)}</b><div class="spec">${esc(p.agency || '—')}</div></td>
        <td class="mono">${p.bidDate ? new Date(p.bidDate + 'T00:00').toLocaleDateString() : '—'}</td>
        <td class="num">${p.measurementCount}</td>
        <td><select class="input" data-status="${p.id}" style="height:28px;width:120px;font-size:12px">${STATUSES.map(s => `<option ${s === (p.status || 'Draft') ? 'selected' : ''}>${s}</option>`).join('')}</select></td>
        <td class="muted">${new Date(p.updatedAt).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</td>
        <td style="white-space:nowrap;text-align:right">
          <a class="btn sm" href="#/takeoff/${p.id}">${icon('map')} Take-off</a>
          <a class="btn sm" href="#/quote/${p.id}">${icon('file')} Quote</a>
          <button class="icon-btn" data-dup="${p.id}" title="Duplicate">${icon('copy')}</button>
          <button class="icon-btn" data-del="${p.id}" title="Delete">${icon('trash')}</button>
        </td></tr>`).join('')}</tbody></table>`
      : `<div class="empty"><h3>${projects.length ? 'No matching projects' : 'No projects yet'}</h3>${projects.length ? '' : 'Create one to start a map take-off.'}</div>`;
  }
  render();

  root.addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; render(); } });
  root.addEventListener('change', async e => {
    const id = e.target.dataset.status;
    if (!id) return;
    await api(`/api/projects/${id}`, { method: 'PUT', body: { status: e.target.value } });
    projects.find(p => p.id === id).status = e.target.value;
    if (e.target.value === 'Won') toast('Marked won. Set the job up under Project Mgmt.');
    render();
  });
  root.addEventListener('click', async e => {
    if (e.target.closest('select,a,button[data-dup],button[data-del]') && !e.target.closest('[data-act],[data-f]')) {
      const dup = e.target.closest('[data-dup]'), del = e.target.closest('[data-del]');
      if (dup) {
        const p = await api(`/api/projects/${dup.dataset.dup}/duplicate`, { method: 'POST' });
        toast(`Duplicated as #${p.quoteNumber}`);
        projects = await api('/api/projects'); render();
      }
      if (del) {
        const p = projects.find(x => x.id === del.dataset.del);
        if (await confirmDialog('Delete project?', `"${p.title}" and its take-off will be permanently deleted.`)) {
          await api(`/api/projects/${p.id}`, { method: 'DELETE' });
          if (currentProjectId() === p.id) setCurrentProject('');
          projects = projects.filter(x => x.id !== p.id); render();
        }
      }
      return;
    }
    const f = e.target.closest('[data-f]');
    if (f) { filter = f.dataset.f; render(); return; }
    if (e.target.closest('[data-act=new]')) return newProject();
    const row = e.target.closest('[data-open]');
    if (row) location.hash = `#/takeoff/${row.dataset.open}`;
  });

  async function newProject() {
    const qn = state.settings.quoteNumbering || {};
    const perEst = qn.mode === 'perEstimator';
    const me = state.me?.initials || prefs().estimator;
    const ests = qn.estimators || [];
    let auto = true;
    const r = await modal({
      title: 'New project',
      body: `<div class="row">
          <div class="field"><label>Estimator</label><input class="input" name="estimator" value="${esc(me || '')}" readonly title="Quotes are always in your own name"></div>
          <div class="field"><label>Quote #</label><input class="input mono" name="quoteNumber" placeholder="${perEst ? 'Pick an estimator' : ''}"><span class="help-text" id="qn-help">${perEst ? 'From the estimator\'s own log' : 'From the company log'}</span></div></div>
        <div class="field"><label>Agency / customer</label><input class="input" name="agency" required placeholder="e.g. City of Jurupa Valley"></div>
        <div class="field"><label>Project</label><input class="input" name="title" required placeholder="e.g. 2026-27 Citywide Pavement Rehabilitation, Project No. 26012"></div>
        <div class="field"><label>Bid date</label><input class="input" type="date" name="bidDate"></div>
        <p class="muted" style="margin:0;font-size:12px">You'll search for the job location on the map next.</p>`,
      submitLabel: 'Create & open take-off',
      onOpen: form => {
        const q = form.elements.namedItem('quoteNumber'), est = form.elements.namedItem('estimator');
        const fill = async () => {
          if (!auto) return;
          if (perEst && !est.value) { q.value = ''; return; }
          try { q.value = (await api(`/api/quote-number/next?estimator=${encodeURIComponent(est.value)}`)).quoteNumber; }
          catch (e) { q.value = ''; form.querySelector('#qn-help').textContent = e.message; }
        };
        q.addEventListener('input', () => { auto = false; form.querySelector('#qn-help').textContent = 'Custom number — the log will not advance'; });
        fill();
      },
    });
    if (!r) return;
    delete r.__form;
    r.autoNumber = auto;
    if (!r.estimator) r.estimator = me;
    if (auto) delete r.quoteNumber;
    try {
      const p = await api('/api/projects', { method: 'POST', body: r });
      state.settings = await api('/api/settings');
      location.hash = `#/takeoff/${p.id}`;
    } catch (e) { toast(e.message, true); }
  }

}
