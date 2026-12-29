// Admin → Crew, Equipment, Material, Approved vendors, Customer contacts: one page for all five lists, plus their spreadsheet import.
import { api, esc, toast, modal, icon } from '../core.js';
import { LISTS, IMPORT_PARTS } from '../lists.js';

const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Draws the list into `main`. `nav` is the Admin sub-page menu. */
export async function renderList(main, kind, nav) {
  const L = LISTS[kind];
  const cols = L.fields.filter(f => f.col);
  if (kind === 'equipment') cols.push({ key: 'assigned', label: 'Assigned to', type: 'assigned' }); // set on the Crew page
  const activeField = L.fields.find(f => f.type === 'active');
  let data = await api(`/api/lists/${kind}`);
  const vendors = kind === 'materials' ? (await api('/api/lists/vendors')).rows.filter(v => v.active).map(v => v.name) : [];
  const S = { q: '', inactive: true, picked: new Set() };

  const crewName = id => data.crews?.find(c => c.id === id)?.name || '';
  const text = (f, r) => (f.type === 'crew' ? crewName(r[f.key]) : f.type === 'trucks' ? (r[f.key] || []).map(id => data.equipment.find(e => e.id === id)).filter(Boolean).map(e => e.unitNo || e.name).join(', ')
    : f.type === 'assigned' ? data.people.filter(p => p.truckIds?.includes(r.id)).map(p => p.name).join(', ') : f.type === 'truck' ? (r.truck ? 'Truck' : 'Equipment') : r[f.key] ?? '');
  const cell = (f, r) => {
    const v = text(f, r);
    if (v === '') return '<span class="muted">—</span>';
    if (f.type === 'tel') return `<a href="tel:${esc(v)}">${esc(v)}</a>`;
    if (f.type === 'email') return `<a href="mailto:${esc(v)}">${esc(v)}</a>`;
    return f === cols[0] ? `<b style="font-weight:500">${esc(v)}</b>` : esc(v);
  };
  const sortKey = r => String(r.name || r.company || r.email || '').toLowerCase();
  const shown = () => {
    const q = S.q.trim().toLowerCase();
    return data.rows.filter(r => (S.inactive || r.active !== false) && (!q || [...L.fields, ...cols].some(f => String(text(f, r)).toLowerCase().includes(q))))
      .sort((a, b) => sortKey(a).localeCompare(sortKey(b), undefined, { numeric: true }));
  };

  main.innerHTML = `<div class="page-inner">
    <div class="breadcrumb"><a href="#/admin">Administration</a>/<b>${L.title}</b></div>
    <div class="page-head"><div><h1>${L.title}</h1><p>${L.blurb}</p></div>
      <div class="actions">
        ${kind === 'crew' ? '<a class="btn" href="#/schedule/resources">Crews &amp; time off</a>' : ''}
        <button class="btn" data-l="import">${icon('upload')} Import spreadsheet</button>
        <a class="btn" href="/api/lists/${kind}/export.xlsx" id="l-export"></a>
        <button class="btn primary" data-l="new">${icon('plus')} Add ${L.one}</button></div></div>
    ${nav}
    <div class="card"><div class="toolbar"><span id="l-count" class="muted"></span>
      <button class="btn sm danger" data-l="delete" id="l-delete" hidden></button>
      <label class="check" style="font-size:12px"><input type="checkbox" id="l-inactive" checked> Show ${activeField.label === 'Approved' ? 'not approved' : 'inactive'}</label>
      <div class="search-box">${icon('search')}<input id="l-q" placeholder="Search this list" aria-label="Search this list"></div></div>
      <div id="l-table" style="overflow-x:auto"></div></div></div>`;
  const $ = s => main.querySelector(s);

  function paint() {
    const list = shown();
    S.picked = new Set([...S.picked].filter(id => list.some(r => r.id === id))); // never delete a row that is filtered out of sight
    $('#l-count').textContent = list.length === data.rows.length ? `${list.length} on the list` : `${list.length} of ${data.rows.length}`;
    $('#l-export').innerHTML = `${icon('download')} ${data.rows.length ? 'Export to Excel' : 'Blank template'}`;
    $('#l-delete').hidden = !S.picked.size;
    $('#l-delete').innerHTML = `${icon('trash')} Delete ${S.picked.size} selected`;
    $('#l-table').innerHTML = `<table class="grid list-t"><thead><tr><th><input type="checkbox" data-all aria-label="Select all" ${list.length && S.picked.size === list.length ? 'checked' : ''}></th>${cols.map(f => `<th class="${f.type === 'number' ? 'num' : ''}">${f.label.toUpperCase()}</th>`).join('')}<th>STATUS</th></tr></thead><tbody>
      ${list.map(r => `<tr class="clickable ${r.active === false ? 'off' : ''}" data-id="${r.id}"><td><input type="checkbox" data-pick aria-label="Select ${esc(r.name || r.company || r.email)}" ${S.picked.has(r.id) ? 'checked' : ''}></td>${cols.map(f => `<td class="${f.type === 'number' ? 'num' : ''}">${cell(f, r)}</td>`).join('')}
        <td>${r.active === false ? `<span class="pill off">${activeField.label === 'Approved' ? 'Not approved' : 'Inactive'}</span>` : `<span class="pill ok">${activeField.label}</span>`}</td></tr>`).join('')
      || `<tr><td colspan="${cols.length + 2}"><div class="empty">${data.rows.length ? 'Nothing matches.' : `<h3>Nothing here yet</h3>Import a spreadsheet, or add one ${L.one} at a time.`}</div></td></tr>`}</tbody></table>`;
  }
  const reload = async () => { data = await api(`/api/lists/${kind}`); paint(); };

  function control(f, v) {
    const id = `lf-${f.key}`, attrs = `class="input" id="${id}" name="${f.key}"`;
    if (f.type === 'area') return `<textarea ${attrs} rows="3">${esc(v ?? '')}</textarea>`;
    if (f.type === 'crew') return `<select ${attrs}><option value="">No crew</option>${data.crews.filter(c => c.active || c.id === v).map(c => `<option value="${c.id}" ${c.id === v ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`;
    if (f.type === 'truck') return `<select ${attrs}><option value="1" ${v !== false ? 'selected' : ''}>Truck</option><option value="" ${v === false ? 'selected' : ''}>Equipment</option></select>`;
    if (f.type === 'trucks') return `<input ${attrs} value="${esc(typeof v === 'string' ? v : text(f, { [f.key]: v }))}" placeholder="Unit numbers, separated by commas">`;
    const suggest = f.options || (f.suggest === 'vendors' ? vendors : null);
    return `<input ${attrs} type="${{ number: 'number', tel: 'tel', email: 'text' }[f.type] || 'text'}" ${f.type === 'number' ? 'step="any"' : ''} value="${esc(v ?? '')}" ${f.required ? 'required' : ''} ${suggest ? `list="${id}-l"` : ''}>${suggest ? `<datalist id="${id}-l">${suggest.map(x => `<option value="${esc(x)}">`).join('')}</datalist>` : ''}`;
  }
  async function edit(row) {
    let v = row || {};
    for (;;) {
      const small = L.fields.filter(f => !['area', 'active'].includes(f.type)), pairs = [];
      for (let i = 0; i < small.length; i += 2) pairs.push(small.slice(i, i + 2));
      const field = f => `<div class="field"><label for="lf-${f.key}">${f.label}${f.required ? ' *' : ''}</label>${control(f, v[f.key])}</div>`;
      const r = await modal({
        title: row ? `Edit ${L.one}` : `Add ${L.one}`, submitLabel: row ? 'Save changes' : 'Add', wide: true,
        body: `${pairs.map(p => `<div class="row">${p.map(field).join('')}</div>`).join('')}${L.fields.filter(f => f.type === 'area').map(field).join('')}
          <label class="check"><input type="checkbox" name="active" ${v.active !== false ? 'checked' : ''}> ${activeField.label}</label>`,
      });
      if (!r) return;
      const { __form, ...body } = r;
      if ('truck' in body) body.truck = !!body.truck;
      try {
        // send only what changed, so an open form can't put back an old stock count
        const same = f => (body[f.key] ?? '') === (f.type === 'trucks' ? text(f, row) : typeof row[f.key] === 'boolean' ? row[f.key] : String(row[f.key] ?? ''));
        const patch = row ? Object.fromEntries(L.fields.filter(f => !same(f)).map(f => [f.key, body[f.key]])) : body;
        await api(`/api/lists/${kind}${row ? '/' + row.id : ''}`, { method: row ? 'PUT' : 'POST', body: patch });
        toast(row ? 'Saved' : 'Added');
        return reload();
      } catch (e) { toast(e.message, true); v = body; } // reopen with what was typed
    }
  }

  main.onclick = async e => {
    const b = e.target.closest('[data-l]');
    if (b?.dataset.l === 'new') return edit(null);
    if (b?.dataset.l === 'import') { if (await importList(kind)) reload(); return; }
    if (b?.dataset.l === 'delete') {
      const ids = [...S.picked];
      if (!(await modal({ title: `Delete ${plural(ids.length, 'row')}?`, body: '<p style="margin:0" class="muted">Anything already used on the Job Schedule is kept. To hide a row and keep its history, open it and untick the box at the bottom instead.</p>', submitLabel: 'Delete' }))) return;
      try {
        const r = await api(`/api/lists/${kind}/delete`, { method: 'POST', body: { ids } });
        S.picked.clear();
        toast(`${plural(r.removed, 'row')} deleted${r.kept.length ? `. Kept because they are on the schedule: ${r.kept.join(', ')}` : ''}`, !!r.kept.length);
        reload();
      } catch (err) { toast(err.message, true); }
      return;
    }
    if (e.target.closest('a,input,label')) return;
    const tr = e.target.closest('tr[data-id]');
    if (tr) edit(data.rows.find(r => r.id === tr.dataset.id));
  };
  main.oninput = e => { if (e.target.id === 'l-q') { S.q = e.target.value; paint(); } };
  main.onchange = e => {
    if (e.target.id === 'l-inactive') { S.inactive = e.target.checked; paint(); }
    if (e.target.dataset.all !== undefined) { S.picked = new Set(e.target.checked ? shown().map(r => r.id) : []); paint(); }
    if (e.target.dataset.pick !== undefined) { const { id } = e.target.closest('tr').dataset; S.picked[e.target.checked ? 'add' : 'delete'](id); paint(); }
  };
  paint();
}

// ---------- import: choose a file, check the columns and the result, then save ----------
const pickFile = accept => new Promise(resolve => {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = accept;
  inp.onchange = () => resolve(inp.files[0] || null);
  inp.oncancel = () => resolve(null);
  inp.click();
});
const LABEL = { add: ['ok', 'New'], update: ['warn', 'Update'], same: ['off', 'No change'], skip: ['bad', 'Skipped'] };

async function importList(kind) {
  const L = LISTS[kind];
  const file = await pickFile('.xlsx,.xlsm,.csv,.xls');
  if (!file) return false;
  let p, buf, shownKind = '';
  const send = (opts = {}) => {
    const q = new URLSearchParams();
    if (opts.sheet !== undefined) q.set('sheet', opts.sheet);
    if (opts.map) q.set('map', JSON.stringify(opts.map));
    if (opts.apply) q.set('apply', '1');
    return api(`/api/lists/${kind}/import?${q}`, { method: 'POST', body: buf, headers: { 'content-type': 'application/octet-stream' } });
  };
  try { buf = await file.arrayBuffer(); p = await send(); } catch (e) { toast(e.message, true); return false; }

  const changes = r => (r.reason ? esc(r.reason) : r.changes.map(c => `<span class="muted">${esc(c.label)}</span> ${c.from ? `<s class="muted">${esc(c.from)}</s> → ` : ''}${esc(c.to) || '<i>blank</i>'}`).join(' · '));
  const html = () => {
    const T = p.totals, rows = p.plan.filter(r => !shownKind || r.action === shownKind);
    const cols = [...L.fields, ...IMPORT_PARTS[kind]];
    return `<p class="muted" style="margin:0">${esc(file.name)}. Nothing is saved until you press Import. Blank cells leave what is already there, and rows missing from the file stay on the list.</p>
      ${p.sheets.length > 1 ? `<div class="field" style="max-width:300px"><label for="im-sheet">Sheet</label><select class="input" id="im-sheet">${p.sheets.map(s => `<option value="${s.i}" ${s.i === p.sheet ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></div>` : ''}
      <details class="im-map" ${Object.keys(p.map).length < 2 || T.skip > T.add + T.update + T.same ? 'open' : ''}><summary>Columns <span class="muted">${Object.keys(p.map).length} of ${p.headers.length} matched, headings in row ${p.headerRow}</span></summary>
        <div class="im-cols">${cols.map(c => `<label><span>${c.label}</span><select class="input" data-map="${c.key}"><option value="">Not in this file</option>${p.headers.map(h => `<option value="${h.i}" ${p.map[c.key] === h.i ? 'selected' : ''}>${esc(h.name || `Column ${h.i + 1}`)}${h.sample ? ` (${esc(h.sample)})` : ''}</option>`).join('')}</select></label>`).join('')}</div></details>
      ${p.newCrews.length ? `<p style="margin:0">New ${p.newCrews.length === 1 ? 'crew' : 'crews'} to be created: <b>${esc(p.newCrews.join(', '))}</b></p>` : ''}
      ${p.newTrucks.length ? `<p style="margin:0">${plural(p.newTrucks.length, 'truck')} not on the equipment list will be added: <b>${esc(p.newTrucks.join(', '))}</b></p>` : ''}
      <div class="seg" style="align-self:flex-start">${[['', 'All', p.plan.length], ...Object.entries(LABEL).map(([k, [, l]]) => [k, l, T[k]])].filter(([k, , n]) => !k || n).map(([k, l, n]) => `<button type="button" data-show="${k}" class="${k === shownKind ? 'on' : ''}">${l}<span class="count">${n}</span></button>`).join('')}</div>
      <div class="im-rows"><table class="grid"><thead><tr><th>ROW</th><th>RESULT</th><th>${(L.fields[0].label).toUpperCase()}</th><th>DETAILS</th></tr></thead><tbody>
        ${rows.slice(0, 300).map(r => `<tr><td class="mono">${r.row}</td><td><span class="pill ${LABEL[r.action][0]}">${LABEL[r.action][1]}</span></td><td>${esc(r.name)}</td><td>${changes(r)}</td></tr>`).join('') || '<tr><td colspan="4"><div class="empty">No rows found. Check the sheet and columns above.</div></td></tr>'}
        ${rows.length > 300 ? `<tr><td colspan="4" class="muted">And ${rows.length - 300} more</td></tr>` : ''}</tbody></table></div>`;
  };

  const ok = await modal({
    title: `Import ${L.title.toLowerCase()}`, wide: true, submitLabel: 'Import', body: '<div id="im" class="im"></div>',
    onOpen(form) {
      form.classList.add('im-modal');
      const box = form.querySelector('#im'), go = form.querySelector('[type=submit]');
      const paint = () => {
        const open = box.querySelector('details')?.open;
        box.innerHTML = html();
        if (open) box.querySelector('details').open = true;
        const n = p.totals.add + p.totals.update;
        go.disabled = !n;
        go.textContent = n ? `Import ${plural(n, 'row')}` : 'Nothing to import';
      };
      let turn = 0;
      const redo = async opts => {
        const mine = ++turn;
        go.disabled = true;
        try { const next = await send(opts); if (mine !== turn) return; p = next; shownKind = ''; } catch (e) { toast(e.message, true); }
        if (mine === turn) paint();
      };
      form.addEventListener('change', e => {
        if (e.target.id === 'im-sheet') redo({ sheet: Number(e.target.value) });
        if (e.target.dataset.map) redo({ sheet: p.sheet, map: Object.fromEntries([...form.querySelectorAll('[data-map]')].filter(s => s.value !== '').map(s => [s.dataset.map, Number(s.value)])) });
      });
      form.addEventListener('click', e => { const b = e.target.closest('[data-show]'); if (b) { shownKind = b.dataset.show; paint(); } });
      paint();
    },
  });
  if (!ok) return false;
  try {
    const r = await send({ sheet: p.sheet, map: p.map, apply: true });
    toast(`Imported: ${r.totals.add} new, ${r.totals.update} updated${r.totals.skip ? `, ${r.totals.skip} skipped` : ''}`);
    return true;
  } catch (e) { toast(e.message, true); return false; }
}
