// Quantities — every take-off measurement in one spreadsheet-style table. Edit, add (or deduct) rows,
// move rows between bid schedules; a summary per schedule shows the priced quantities incl. automatic lines.
import { api, state, esc, toast, icon, debounce, uid, confirmDialog, modal } from '../core.js';
import { computeSchedule, measurementQty, rawQty, fmtQty, num, CATEGORIES } from '../estimate.js';

export async function renderQuantities(root, id) {
  const project = await api(`/api/projects/${id}`);
  project.measurements ||= [];
  const S = { sched: sessionStorage.getItem('qty.sched.' + id) || 'all', q: '', selected: new Set(), focus: null };

  root.innerHTML = `<div class="page qty-page"><div class="page-inner wide">
    <div class="breadcrumb"><a href="#/projects">Projects</a>/<span>${esc(project.agency || '')}</span>/<b>Quantities</b></div>
    <div class="page-head">
      <div><h1>Take-off quantities</h1><p>#${esc(project.quoteNumber)} · ${esc(project.title)} — every measurement in one table. Type to change it; add rows for plan quantities or deductions (negative numbers).</p></div>
      <div class="actions"><span class="save-state" id="save-state" style="color:var(--muted);align-self:center">All changes saved</span>
        <button class="btn" data-act="csv">${icon('download')} Export CSV</button>
        <a class="btn" href="#/takeoff/${project.id}">${icon('map')} Aerial</a>
        <a class="btn" href="#/plans/${project.id}">${icon('file')} Plans</a>
        <a class="btn primary" href="#/quote/${project.id}">${icon('file')} Quote</a></div>
    </div>
    <div class="card qty-card">
      <div class="toolbar qty-toolbar" id="toolbar"></div>
      <div class="qty-scroll" id="grid"></div>
    </div>
    <div id="summary"></div>
  </div></div>`;
  const $ = s => root.querySelector(s);

  const saveState = $('#save-state');
  let dirty = false;
  const doSave = debounce(async () => {
    if (!dirty) return;
    dirty = false;
    saveState.textContent = 'Saving…';
    try {
      await api(`/api/projects/${project.id}`, { method: 'PUT', body: { measurements: project.measurements, schedules: project.schedules } });
      saveState.textContent = 'All changes saved';
    } catch (e) { dirty = true; saveState.textContent = 'Save failed'; toast(e.message, true); }
  }, 500);
  const save = () => { dirty = true; saveState.textContent = 'Unsaved…'; doSave(); };
  save.flush = () => doSave.flush();

  const schedById = () => Object.fromEntries(project.schedules.map(s => [s.id, s]));
  const catIdx = code => { const i = CATEGORIES.indexOf(state.itemsByCode[code]?.category); return i < 0 ? 99 : i; };
  const source = m => {
    if (!m.geometry) return 'Manual';
    if (m.sheet) { const pl = (project.plans || []).find(p => p.id === m.sheet.planId); const pg = pl?.pages?.find(p => p.n === m.sheet.page); return `Plan · ${pg?.label || 'sheet ' + m.sheet.page}`; }
    return 'Map';
  };
  const rawUnit = m => (m.geometry?.type === 'Polygon' ? 'SF' : m.geometry?.type === 'Point' || m.geometry?.type === 'MultiPoint' ? 'EA' : 'LF');

  function rows() {
    const sb = schedById(), order = Object.fromEntries(project.schedules.map((s, i) => [s.id, i]));
    const ql = S.q.toLowerCase();
    return project.measurements
      .filter(m => (S.sched === 'all' || m.scheduleId === S.sched) && (!ql || `${m.itemCode} ${state.itemsByCode[m.itemCode]?.name || ''} ${m.location || ''} ${m.note || ''} ${sb[m.scheduleId]?.code || ''}`.toLowerCase().includes(ql)))
      .sort((a, b) => (order[a.scheduleId] ?? 99) - (order[b.scheduleId] ?? 99) || catIdx(a.itemCode) - catIdx(b.itemCode) || a.itemCode.localeCompare(b.itemCode, undefined, { numeric: true }) || String(a.location || '').localeCompare(String(b.location || '')));
  }

  function renderToolbar() {
    const counts = Object.fromEntries(project.schedules.map(s => [s.id, project.measurements.filter(m => m.scheduleId === s.id).length]));
    $('#toolbar').innerHTML = `
      <div class="seg">${[['all', 'All', project.measurements.length], ...project.schedules.map(s => [s.id, 'BS ' + s.code, counts[s.id]])].map(([k, l, n]) => `<button data-sched="${k}" class="${S.sched === k ? 'on' : ''}" title="${esc(k === 'all' ? 'All schedules' : schedById()[k]?.name || '')}">${esc(l)}<span class="count">${n}</span></button>`).join('')}</div>
      <button class="btn sm" data-act="add-sched">${icon('plus')} Schedule</button>
      <span class="sep"></span>
      <button class="btn sm primary" data-act="add-row">${icon('plus')} Add row</button>
      ${S.selected.size ? `<span class="muted" style="font-size:12px">${S.selected.size} selected</span>
        <select class="input" id="move-to" style="width:auto;height:30px"><option value="">Move to…</option>${project.schedules.map(s => `<option value="${s.id}">BS ${esc(s.code)} — ${esc(s.name)}</option>`).join('')}</select>
        <button class="btn sm danger" data-act="del-sel">${icon('trash')} Delete</button>` : ''}
      <div class="search-box">${icon('search')}<input id="q" placeholder="Filter detail, location, note" value="${esc(S.q)}"></div>`;
  }

  function renderGrid() {
    const list = rows(), sb = schedById();
    const items = state.items.filter(i => i.active && !i.auto);
    let lastSched = null;
    const body = list.map(m => {
      const it = state.itemsByCode[m.itemCode];
      const raw = m.geometry ? rawQty(m) : null;
      const q = measurementQty(m, it);
      const sch = sb[m.scheduleId];
      let head = '';
      if (S.sched === 'all' && m.scheduleId !== lastSched) { head = `<tr class="grp"><td colspan="13">BS ${esc(sch?.code || '?')} — ${esc(sch?.name || 'No schedule')}</td></tr>`; lastSched = m.scheduleId; }
      return head + `<tr data-id="${m.id}" class="${S.selected.has(m.id) ? 'sel' : ''} ${q < 0 ? 'neg' : ''}">
        <td class="c-chk"><input type="checkbox" data-chk="${m.id}" ${S.selected.has(m.id) ? 'checked' : ''}></td>
        <td class="c-sch"><select data-f="scheduleId">${project.schedules.map(s => `<option value="${s.id}" ${s.id === m.scheduleId ? 'selected' : ''}>${esc(s.code)}</option>`).join('')}</select></td>
        <td class="c-code"><input data-f="itemCode" list="qty-items" value="${esc(m.itemCode)}" class="${it ? '' : 'bad'}"></td>
        <td class="c-name" title="${esc(it?.name || 'Not in catalog')}">${esc(it?.name || 'Not in catalog')}</td>
        <td class="c-loc"><input data-f="location" value="${esc(m.location || '')}"></td>
        <td class="c-src">${esc(source(m))}</td>
        <td class="c-n ro">${raw === null ? '' : `${fmtQty(raw, 1)} <small>${rawUnit(m)}</small>`}</td>
        <td class="c-n"><input data-f="multiplier" inputmode="decimal" value="${m.geometry ? esc(m.multiplier ?? 1) : ''}" ${m.geometry ? '' : 'disabled'}></td>
        <td class="c-n"><input data-f="qtyOverride" inputmode="decimal" value="${esc(m.qtyOverride ?? '')}" placeholder="${m.geometry ? fmtQty(measurementQty({ ...m, qtyOverride: null }, it), 2) : 'qty'}"></td>
        <td class="c-n tot">${fmtQty(q, 2)}</td>
        <td class="c-um">${esc(it?.unit || '')}</td>
        <td class="c-note"><input data-f="note" value="${esc(m.note || '')}"></td>
        <td class="c-del"><button class="icon-btn" data-del="${m.id}" title="Delete row">${icon('trash')}</button></td></tr>`;
    }).join('');
    const allSel = list.length && list.every(m => S.selected.has(m.id));
    $('#grid').innerHTML = `<datalist id="qty-items">${items.map(i => `<option value="${esc(i.code)}">${esc(i.name)} (${esc(i.unit)})</option>`).join('')}</datalist>
      <table class="qty-grid"><thead><tr>
        <th class="c-chk"><input type="checkbox" data-chkall ${allSel ? 'checked' : ''}></th><th class="c-sch">BS</th><th class="c-code">DETAIL</th><th class="c-name">DESCRIPTION</th><th class="c-loc">LOCATION</th><th class="c-src">SOURCE</th>
        <th class="c-n">MEASURED</th><th class="c-n">× MULT</th><th class="c-n">QTY OVERRIDE</th><th class="c-n">QTY</th><th class="c-um">UM</th><th class="c-note">NOTE</th><th class="c-del"></th></tr></thead>
        <tbody>${body || `<tr><td colspan="13" class="empty-row">${project.measurements.length ? 'No rows match.' : 'No measurements yet. Draw them in Aerial or Plans, or Add row to type quantities in.'}</td></tr>`}</tbody></table>`;
  }

  function renderSummary() {
    const scheds = S.sched === 'all' ? project.schedules : project.schedules.filter(s => s.id === S.sched);
    $('#summary').innerHTML = scheds.map(s => {
      const c = computeSchedule(project, s, state.itemsByCode, state.settings);
      return `<div class="card qty-sum"><div class="qs-head"><b>BS ${esc(s.code)} — ${esc(s.name)}</b><span class="mono muted" style="font-size:12px">${c.lines.length} item${c.lines.length === 1 ? '' : 's'}</span></div>
        ${c.lines.length ? `<table class="grid"><thead><tr><th>DETAIL</th><th>DESCRIPTION</th><th class="num">MEASURED</th><th class="num">AUTO</th><th class="num">QTY</th><th>UM</th></tr></thead><tbody>
          ${c.lines.map(l => `<tr><td class="mono">${esc(l.code)}</td><td>${esc(l.item?.name || '')}</td><td class="num">${l.measured ? fmtQty(l.measured, 1) : ''}</td><td class="num">${l.automatic ? fmtQty(l.automatic, 1) : ''}</td><td class="num"><b>${fmtQty(l.qty)}</b></td><td class="mono" style="font-size:11px">${esc(l.item?.unit || '')}</td></tr>`).join('')}</tbody></table>`
          : '<p class="muted" style="margin:0;padding:0 16px 14px">No quantities in this schedule.</p>'}</div>`;
    }).join('');
  }

  const render = () => { renderToolbar(); renderGrid(); renderSummary(); };
  render();

  // ---------- editing ----------
  const find = rowEl => project.measurements.find(m => m.id === rowEl?.dataset.id);
  function setField(m, f, v) {
    if (f === 'multiplier') m.multiplier = num(v) ?? 1;
    else if (f === 'qtyOverride') { const n = num(v); if (n === null) { if (!m.geometry) { toast('Rows without a drawing need a quantity.', true); return false; } delete m.qtyOverride; } else m.qtyOverride = n; }
    else if (f === 'itemCode') { const code = String(v).trim(); const it = state.itemsByCode[code] || state.items.find(i => i.code.toLowerCase() === code.toLowerCase()); if (!it) { toast(`"${code}" is not in the catalog.`, true); return false; } m.itemCode = it.code; }
    else m[f] = v;
    return true;
  }
  function refreshRow(tr, m) {
    const it = state.itemsByCode[m.itemCode];
    const q = measurementQty(m, it);
    tr.querySelector('.tot').textContent = fmtQty(q, 2);
    tr.querySelector('.c-um').textContent = it?.unit || '';
    tr.querySelector('.c-name').textContent = it?.name || 'Not in catalog';
    tr.classList.toggle('neg', q < 0);
    renderSummary();
  }
  root.addEventListener('change', e => {
    const t = e.target;
    if (t.id === 'move-to') {
      if (!t.value) return;
      const n = S.selected.size;
      project.measurements.forEach(m => { if (S.selected.has(m.id)) m.scheduleId = t.value; });
      S.selected.clear(); save(); render();
      toast(`${n} row${n === 1 ? '' : 's'} moved to BS ${schedById()[t.value]?.code}`);
      return;
    }
    if (t.dataset.chkall !== undefined) { rows().forEach(m => (t.checked ? S.selected.add(m.id) : S.selected.delete(m.id))); render(); return; }
    if (t.dataset.chk) { t.checked ? S.selected.add(t.dataset.chk) : S.selected.delete(t.dataset.chk); t.closest('tr').classList.toggle('sel', t.checked); renderToolbar(); return; }
    const f = t.dataset.f; if (!f) return;
    const tr = t.closest('tr'), m = find(tr); if (!m) return;
    if (!setField(m, f, t.value)) { renderGrid(); return; }
    save();
    if (f === 'scheduleId') { render(); return; }
    refreshRow(tr, m);
  });
  root.addEventListener('input', e => {
    if (e.target.id === 'q') { S.q = e.target.value; const pos = e.target.selectionStart; renderGrid(); renderToolbar(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); }
  });
  // spreadsheet keys: Enter / ↑ / ↓ move between rows in the same column
  root.addEventListener('keydown', e => {
    const t = e.target;
    if (!t.dataset?.f || t.tagName === 'SELECT') return;
    if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) return;
    if (t.list && e.key !== 'Enter') return; // let the detail picker use the arrows
    e.preventDefault();
    const trs = [...root.querySelectorAll('.qty-grid tbody tr[data-id]')];
    const i = trs.indexOf(t.closest('tr'));
    const next = trs[e.key === 'ArrowUp' ? i - 1 : i + 1];
    t.dispatchEvent(new Event('change', { bubbles: true }));
    setTimeout(() => {
      const rowsNow = [...root.querySelectorAll('.qty-grid tbody tr[data-id]')];
      const target = next && rowsNow.find(r => r.dataset.id === next.dataset.id);
      const inp = target?.querySelector(`[data-f="${t.dataset.f}"]`);
      if (inp && !inp.disabled) { inp.focus(); inp.select?.(); }
    }, 0);
  });
  root.addEventListener('click', async e => {
    const sc = e.target.closest('[data-sched]');
    if (sc) { S.sched = sc.dataset.sched; sessionStorage.setItem('qty.sched.' + id, S.sched); S.selected.clear(); render(); return; }
    const del = e.target.closest('[data-del]');
    if (del) {
      const m = project.measurements.find(x => x.id === del.dataset.del);
      if (m?.geometry && !(await confirmDialog('Delete this measurement?', `${m.itemCode}${m.location ? ' · ' + m.location : ''} is drawn on the ${m.sheet ? 'plans' : 'map'}; deleting it removes the drawing too.`))) return;
      project.measurements = project.measurements.filter(x => x.id !== del.dataset.del);
      S.selected.delete(del.dataset.del); save(); render(); return;
    }
    switch (e.target.closest('[data-act]')?.dataset.act) {
      case 'add-row': {
        const sch = S.sched !== 'all' ? S.sched : project.schedules[0].id;
        const last = [...rows()].reverse().find(m => m.scheduleId === sch);
        const m = { id: uid(), itemCode: last?.itemCode || state.items.find(i => i.active && !i.auto)?.code || '', scheduleId: sch, location: last?.location || '', note: '', geometry: null, qtyOverride: 0, createdAt: new Date().toISOString() };
        project.measurements.push(m);
        save(); render();
        const tr = root.querySelector(`tr[data-id="${m.id}"]`);
        tr?.scrollIntoView({ block: 'center' });
        const inp = tr?.querySelector('[data-f="itemCode"]'); inp?.focus(); inp?.select();
        break;
      }
      case 'del-sel': {
        const n = S.selected.size;
        const drawn = project.measurements.filter(m => S.selected.has(m.id) && m.geometry).length;
        if (!(await confirmDialog(`Delete ${n} row${n === 1 ? '' : 's'}?`, drawn ? `${drawn} of them are drawn on the map or plans; their drawings are removed too.` : 'These are typed-in rows.'))) return;
        project.measurements = project.measurements.filter(m => !S.selected.has(m.id));
        S.selected.clear(); save(); render();
        break;
      }
      case 'add-sched': {
        const s = await addScheduleDialog(project);
        if (s) { S.sched = s.id; save(); render(); }
        break;
      }
      case 'csv': {
        const sb = schedById();
        const lines = [['Schedule', 'Detail', 'Description', 'Location', 'Source', 'Measured', 'Measured UM', 'Multiplier', 'Qty override', 'Qty', 'UM', 'Note']];
        for (const m of rows()) {
          const it = state.itemsByCode[m.itemCode];
          lines.push([sb[m.scheduleId]?.code || '', m.itemCode, it?.name || '', m.location || '', source(m), m.geometry ? rawQty(m).toFixed(2) : '', m.geometry ? rawUnit(m) : '', m.geometry ? (m.multiplier ?? 1) : '', m.qtyOverride ?? '', measurementQty(m, it).toFixed(2), it?.unit || '', m.note || '']);
        }
        const csv = lines.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\r\n');
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
        a.download = `${project.quoteNumber || 'takeoff'} quantities.csv`;
        document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        break;
      }
    }
  });

  return async () => { await save.flush(); };
}

/** Shared "add bid schedule" dialog — code is assigned automatically (A, B, C …). */
export async function addScheduleDialog(project) {
  const used = new Set(project.schedules.map(s => s.code));
  let code = 'A';
  for (let i = 0; i < 26 && used.has(code); i++) code = String.fromCharCode(65 + i + 1);
  const r = await modal({
    title: 'Add bid schedule',
    body: `<div class="field"><label>Name (as printed on the quote)</label><input class="input" name="name" value="BID SCHEDULE ${code}" required></div>
      <label class="check"><input type="checkbox" name="include" ${project.schedules.length < 2 ? 'checked' : ''}> Include in TOTAL BID (uncheck for add alternates)</label>`,
    submitLabel: 'Add schedule',
  });
  if (!r) return null;
  const base = project.schedules[0];
  const s = {
    ...JSON.parse(JSON.stringify(base)), id: uid(), code, name: r.name, includeInTotal: !!r.include,
    manualLines: [], itemNumbers: {}, lineDescriptions: {}, lumpSum: { ...base.lumpSum, itemNo: '' },
  };
  project.schedules.push(s);
  return s;
}
