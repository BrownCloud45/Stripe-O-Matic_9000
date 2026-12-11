import { api, state, esc, toast, icon, debounce, uid, confirmDialog } from '../core.js';
import { buildQuote, fmtQty, num, signerFor } from '../estimate.js';
import { openJobForProject } from './jobs.js';

export async function renderQuote(root, id) {
  const project = await api(`/api/projects/${id}`);
  project.boilerplate ||= JSON.parse(JSON.stringify(state.settings.boilerplate || {}));
  let schedId = project.schedules[0]?.id;

  root.innerHTML = `<div class="quote-layout">
    <div class="quote-edit" id="qe"></div>
    <div class="quote-preview"><div class="no-print" style="max-width:760px;margin:0 auto 14px;display:flex;gap:10px;justify-content:flex-end">
      <span class="save-state" id="save-state" style="color:var(--muted);margin-right:auto">All changes saved</span>
      <a class="btn" href="#/takeoff/${project.id}">${icon('map')} Take-off</a>
      <a class="btn" href="#/plans/${project.id}">${icon('file')} Plans</a>
      <a class="btn" href="#/quantities/${project.id}">${icon('ruler')} Quantities</a>
      <button class="btn" data-act="wo" title="Open or create the work order for this quote">${icon('file')} Work order</button>
      <button class="btn" data-act="print">${icon('printer')} Print / PDF</button>
      <a class="btn primary" id="xlsx" href="/api/projects/${project.id}/quote.xlsx">${icon('download')} Download Excel</a>
    </div><div class="paper" id="paper"></div></div>
  </div>`;
  const $ = s => root.querySelector(s);

  const saveState = $('#save-state');
  const save = debounce(async () => {
    saveState.textContent = 'Saving…';
    try {
      const { id: _, measurements, createdAt, ...rest } = project;
      await api(`/api/projects/${project.id}`, { method: 'PUT', body: rest });
      saveState.textContent = 'All changes saved';
    } catch (e) { saveState.textContent = 'Save failed'; toast(e.message, true); }
  }, 450);

  const sched = () => project.schedules.find(s => s.id === schedId) || project.schedules[0];

  function setPath(obj, path, value) {
    const keys = path.split('.');
    let o = obj;
    keys.slice(0, -1).forEach(k => { o[k] ??= {}; o = o[k]; });
    o[keys[keys.length - 1]] = value;
  }

  /** Editable line list with drag handles. kind 'm' = other bid items (per schedule), 'o' = contractor's options. */
  function lineTable(list, kind, withPlace) {
    return `<table class="grid line-table" data-list="${kind}"><thead><tr><th></th><th>NO.</th><th>DESCRIPTION</th><th class="num">QTY</th><th>UNIT</th>${withPlace ? '<th>PLACE</th>' : ''}<th></th></tr></thead><tbody>
      ${list.map((m, i) => `<tr data-row="${kind}:${i}">
        <td class="grip" title="Drag to reorder">⋮⋮</td>
        <td style="width:64px"><input class="input mono" data-${kind}="${i}.itemNo" value="${esc(m.itemNo || '')}"></td>
        <td><input class="input" data-${kind}="${i}.description" value="${esc(m.description || '')}"></td>
        <td style="width:64px"><input class="input mono" type="number" step="any" data-${kind}="${i}.qty" value="${esc(m.qty ?? 1)}"></td>
        <td style="width:56px"><input class="input mono" data-${kind}="${i}.unit" value="${esc(m.unit || 'LS')}"></td>
        ${withPlace ? `<td style="width:92px"><select class="input" data-${kind}="${i}.position" title="Before or after the take-off items"><option value="before" ${m.position !== 'after' ? 'selected' : ''}>Before</option><option value="after" ${m.position === 'after' ? 'selected' : ''}>After</option></select></td>` : ''}
        <td style="width:36px"><button class="icon-btn" data-del${kind}="${i}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`;
  }

  function renderEditor() {
    const q = buildQuote(project, state.items, state.settings);
    const s = sched();
    const sq = q.schedules.find(x => x.id === s.id);
    const itemized = s.quoteMode === 'itemized';
    const bp = project.boilerplate;
    $('#qe').innerHTML = `
      <div class="breadcrumb"><a href="#/projects">Projects</a>/<span>${esc(project.agency)}</span>/<b>Quote</b></div>
      ${q.warnings.length ? `<div class="warnings">${[...new Set(q.warnings)].map(w => `<div>⚠ ${esc(w)}</div>`).join('')}</div>` : ''}
      <div class="card"><h3>Quote header <span class="pill off" title="Pricing is handled in a separate module">Quantities only</span></h3>
        <div class="grid2">
          <div class="field"><label>Quote #</label><input class="input mono" data-p="quoteNumber" value="${esc(project.quoteNumber)}"></div>
          <div class="field"><label>DIR #</label><input class="input mono" value="${esc(state.settings.company?.dirNumber || '')}" readonly disabled title="Company DIR registration — administrators change it in Admin → Company"></div>
          <div class="field"><label>Estimator</label><input class="input" value="${esc((() => { const e = (state.settings.quoteNumbering?.estimators || []).find(x => x.initials === project.estimator); return project.estimator ? project.estimator + (e?.name ? ' — ' + e.name : '') : '—'; })())}" readonly disabled title="Set to the estimator who created the quote"></div>
          <div></div>
          <div class="field" style="grid-column:1/-1"><label>Agency</label><input class="input" data-p="agency" value="${esc(project.agency)}"></div>
          <div class="field" style="grid-column:1/-1"><label>Project</label><input class="input" data-p="title" value="${esc(project.title)}"></div>
          <div class="field"><label>Bid date</label><input class="input" type="date" data-p="bidDate" value="${esc(project.bidDate)}"></div>
          <div class="field"><label>Addenda note</label><select class="input" data-p="addenda">${addendaOptions(project.addenda)}</select></div>
        </div>
      </div>

      <div class="card">
        <h3><span class="sched-tabs">${project.schedules.map(x => `<button data-sched="${x.id}" class="${x.id === s.id ? 'on' : ''}">BS ${esc(x.code)}</button>`).join('')}</span>
          <span style="display:flex;gap:6px">${project.schedules.length > 1 ? `<button class="btn sm danger" data-act="del-sched">${icon('trash')} Remove</button>` : ''}</span></h3>
        <div>
          <div class="field"><label>Schedule name (printed)</label><input class="input" data-s="name" value="${esc(s.name)}"></div>
        </div>
        <div style="display:flex;gap:18px;flex-wrap:wrap;margin:14px 0 4px">
          <label class="check"><input type="checkbox" data-s="includeInTotal" ${s.includeInTotal !== false ? 'checked' : ''}> Include in TOTAL BID</label>
          <label class="check"><input type="checkbox" data-s="options.layout" ${s.options?.layout ? 'checked' : ''}> Auto layout</label>
          <label class="check"><input type="checkbox" data-s="options.removals" ${s.options?.removals ? 'checked' : ''}> Auto removals</label>
          <label class="check"><input type="checkbox" data-s="options.rpms" ${s.options?.rpms !== false ? 'checked' : ''}> Auto RPMs</label>
          <select class="input" data-s="options.rpmAdhesive" style="width:auto;height:30px"><option value="bitumen" ${s.options?.rpmAdhesive !== 'epoxy' ? 'selected' : ''}>Bitumen RPMs</option><option value="epoxy" ${s.options?.rpmAdhesive === 'epoxy' ? 'selected' : ''}>Epoxy RPMs</option></select>
        </div>
        <div class="field" style="margin-top:14px"><label>How this schedule prints on the quote</label>
          <div class="seg"><button data-mode="lumpsum" class="${itemized ? '' : 'on'}">Lump sum + quantities</button><button data-mode="itemized" class="${itemized ? 'on' : ''}">Itemized</button></div></div>
        ${itemized ? '' : `<div class="row" style="margin-top:12px"><div class="field" style="flex:.25"><label>Item no.</label><input class="input mono" data-s="lumpSum.itemNo" value="${esc(s.lumpSum?.itemNo || '')}" placeholder="13A"></div>
          <div class="field"><label>Lump sum description</label><textarea class="input" data-s="lumpSum.description" style="min-height:60px">${esc(s.lumpSum?.description || '')}</textarea></div></div>`}
      </div>

      <div class="card" style="padding:0">
        <div style="padding:16px 20px 6px;display:flex;justify-content:space-between;align-items:center"><b style="font-size:14px">Other bid items</b>
          <span style="display:flex;gap:6px"><button class="btn sm" data-add="MOBILIZATION">+ Mobilization</button><button class="btn sm" data-add="WORK AREA TEMPORARY TRAFFIC CONTROL (PARTIAL FOR PCI FORCES ONLY)">+ Traffic control</button><button class="btn sm" data-add="">+ Line</button></span></div>
        ${(s.manualLines || []).length ? lineTable(s.manualLines, 'm', true) : '<p class="muted" style="padding:0 20px 14px;margin:0">Mobilization, traffic control and any lump sums from the agency bid schedule. Drag ⋮⋮ to reorder.</p>'}
      </div>

      <div class="card" style="padding:0">
        <div style="padding:16px 20px 6px;display:flex;justify-content:space-between"><b style="font-size:14px">Take-off detail — schedule ${esc(s.code)}</b><span class="mono muted" style="font-size:12px">${sq?.calc.lines.length || 0} item${sq?.calc.lines.length === 1 ? '' : 's'}</span></div>
        ${sq?.calc.lines.length ? `<table class="grid"><thead><tr>${itemized ? '<th>NO.</th>' : ''}<th>DETAIL</th><th class="num">MEASURED</th><th class="num">AUTO</th><th class="num">QTY</th><th>UM</th></tr></thead><tbody>
          ${sq.calc.lines.map(l => `<tr>
            ${itemized ? `<td style="width:64px"><input class="input mono" data-num="${esc(l.code)}" value="${esc(s.itemNumbers?.[l.code] || '')}"></td>` : ''}
            <td class="item-cell"><b>${esc(l.item?.name || l.code)}</b><span class="code">${esc(l.code)}</span>
              ${l.automatic ? `<div class="spec">${l.measured ? `${fmtQty(l.measured)} measured + ` : ''}${fmtQty(l.automatic)} auto</div>` : ''}
              ${itemized ? `<input class="input" style="margin-top:6px" data-desc="${esc(l.code)}" value="${esc(s.lineDescriptions?.[l.code] ?? l.item?.quoteDescription ?? '')}">` : ''}</td>
            <td class="num muted">${l.measured ? fmtQty(l.measured) : ''}</td><td class="num muted">${l.automatic ? fmtQty(l.automatic) : ''}</td>
            <td class="num"><b>${fmtQty(l.qty)}</b></td><td class="mono" style="font-size:11.5px">${esc(l.item?.unit || '')}</td></tr>`).join('')}</tbody></table>`
          : `<p class="muted" style="padding:0 20px 16px;margin:0">No take-off quantities in this schedule yet. <a href="#/takeoff/${project.id}">Open the take-off</a>.</p>`}
      </div>

      <div class="card" style="padding:0">
        <div style="padding:16px 20px 6px;display:flex;justify-content:space-between;align-items:center;gap:10px"><input class="input opt-title" data-p="optionsTitle" value="${esc(project.optionsTitle || "CONTRACTOR'S OPTIONS")}" title="Section heading printed below the total bid">
          <span style="display:flex;gap:6px"><button class="btn sm" data-addo="">+ Option</button></span></div>
        ${(project.contractorOptions || []).length ? lineTable(project.contractorOptions, 'o', false)
          : '<p class="muted" style="padding:0 20px 14px;margin:0">Optional work listed separately at the end of the quote.</p>'}
      </div>

      <div class="card"><h3>Inclusions, exclusions &amp; conditions <button class="btn sm" data-act="reset-bp">Reset to company defaults</button></h3>
        <div class="field"><label>Inclusions <span class="muted">(one per line)</span></label><textarea class="input" data-bp="inclusions" rows="5">${esc((bp.inclusions || []).join('\n'))}</textarea></div>
        <div class="field" style="margin-top:12px"><label>Exclusions</label><textarea class="input" data-bp="exclusions" rows="9">${esc((bp.exclusions || []).join('\n'))}</textarea></div>
        <div class="field" style="margin-top:12px"><label>General conditions</label><textarea class="input" data-bp="generalConditions" rows="8">${esc((bp.generalConditions || []).join('\n'))}</textarea></div>
      </div>`;
  }

  function renderPaper() {
    const q = buildQuote(project, state.items, state.settings);
    const c = state.settings.company || {};
    const sg = signerFor(project, state.settings);
    const bp = project.boilerplate;
    const gc = [...(bp.generalConditions || [])];
    if (project.addenda) gc.splice(Math.min(7, gc.length), 0, project.addenda);
    const bd = project.bidDate ? new Date(project.bidDate + 'T00:00').toLocaleDateString('en-US') : '';
    $('#paper').innerHTML = `
      <div class="lh"><img src="/img/logo.png" alt="${esc(c.name)}"><div class="co">Office: ${esc(c.phone)}<br>${c.fax ? `FAX: ${esc(c.fax)}<br>` : ''}${c.license ? `LIC. NO. ${esc(c.license)}` : ''}</div></div>
      <div class="qhead"><div class="q">QUOTATION</div><div class="no">#<b>${esc(project.quoteNumber)}</b>${c.dirNumber ? `<br>DIR# <b style="font-size:12px">${esc(c.dirNumber)}</b>` : ''}</div></div>
      <div class="meta"><span>AGENCY :</span><span>${esc(project.agency)}</span><span>PROJECT:</span><span>${esc(project.title)}</span><span>BID DATE:</span><span>${esc(bd)}</span></div>
      <table><thead><tr><th style="width:60px">ITEM<br>NO.</th><th class="l">ITEM DESCRIPTION</th><th style="width:80px">QUANT.</th><th style="width:50px">UNIT</th></tr></thead><tbody>
      ${q.schedules.map(s => `<tr class="sch"><td></td><td colspan="3">${esc(s.name)}${s.includeInTotal ? '' : ' <i style="font-weight:400">(alternate)</i>'}</td></tr>
        ${s.lines.map(l => `<tr class="${l.sub ? 'subq' : ''}"><td class="c">${esc(l.itemNo)}</td><td>${l.sub ? '&nbsp;&nbsp;&nbsp;– ' : ''}${esc(l.description)}</td><td class="r">${fmtQty(l.qty)}</td><td>${esc(l.unit)}</td></tr>`).join('')}`).join('')}
      ${c.unionNote ? `<tr class="grand"><td colspan="4">${esc(c.unionNote)}</td></tr>` : ''}
      ${q.options.length ? `<tr class="sch opt"><td></td><td colspan="3">${esc(q.optionsTitle)}</td></tr>
        ${q.options.map(l => `<tr><td class="c">${esc(l.itemNo)}</td><td>${esc(l.description)}</td><td class="r">${fmtQty(l.qty)}</td><td>${esc(l.unit)}</td></tr>`).join('')}` : ''}
      </tbody></table>
      <div class="bp">
        ${bp.inclusions?.length ? `<h4>Inclusions:</h4>${bp.inclusions.map(t => `<p>${esc(t)}</p>`).join('')}` : ''}
        ${bp.exclusions?.length ? `<h4>Exclusions:</h4>${bp.exclusions.map(t => `<p>${esc(t)}</p>`).join('')}` : ''}
        ${gc.length ? `<h4>General Conditions:</h4>${gc.map(t => `<p>${esc(t)}</p>`).join('')}` : ''}
      </div>
      <div class="sig">
        <div>${sg.signature ? '<img src="/img/signature.jpg" alt="">' : '<div style="height:40px"></div>'}<div>${esc(sg.name)}</div><div style="text-decoration:underline;color:#0563c1">${esc(sg.email)}</div><div style="margin-top:6px">${esc((c.name || '').split('').join(' '))} &nbsp; ${esc(sg.phone)}</div></div>
        <div class="lines"><div style="grid-template-columns:70px 1fr 1fr"><span></span><span style="border:0;font-size:10px">Print</span><span style="border:0;font-size:10px">Sign</span></div>
          <div><span>Customer:</span><span></span></div><div><span>Job No.:</span><span></span></div><div><span>Date:</span><span></span></div></div>
      </div>
      <div class="addr">${esc((c.address || '').toUpperCase())}</div>`;
  }

  const refresh = (full = true) => { if (full) renderEditor(); renderPaper(); };
  refresh();

  // ---------- editing ----------
  const apply = (t, full) => {
    const s = sched();
    const v = t.type === 'checkbox' ? t.checked : t.value;
    if (t.dataset.p) project[t.dataset.p] = v;
    else if (t.dataset.s) setPath(s, t.dataset.s, v);
    else if (t.dataset.m) {
      const [i, k] = t.dataset.m.split('.');
      s.manualLines[Number(i)][k] = k === 'qty' ? (v === '' ? null : Number(v)) : v;
    } else if (t.dataset.o) {
      const [i, k] = t.dataset.o.split('.');
      project.contractorOptions[Number(i)][k] = k === 'qty' ? (v === '' ? null : Number(v)) : v;
    } else if (t.dataset.num) { s.itemNumbers ||= {}; s.itemNumbers[t.dataset.num] = v; }
    else if (t.dataset.desc) { s.lineDescriptions ||= {}; s.lineDescriptions[t.dataset.desc] = v; }
    else if (t.dataset.bp) project.boilerplate[t.dataset.bp] = v.split('\n').map(x => x.trim()).filter(Boolean);
    else return;
    save();
    refresh(full);
  };
  root.addEventListener('input', e => { if (e.target.type !== 'checkbox' && e.target.tagName !== 'SELECT') apply(e.target, false); });
  root.addEventListener('change', e => {
    const t = e.target;
    // line inputs: keep focus where the user clicked next
    if ((t.dataset.m || t.dataset.o) && t.tagName !== 'SELECT') { apply(t, false); return; }
    apply(t, true);
  });
  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-sched],[data-mode],[data-add],[data-delm],[data-addo],[data-delo],[data-act]');
    if (!t) return;
    const s = sched();
    if (t.dataset.sched) { schedId = t.dataset.sched; refresh(); return; }
    if (t.dataset.mode) { s.quoteMode = t.dataset.mode; save(); refresh(); return; }
    if (t.dataset.add !== undefined) {
      s.manualLines ||= [];
      s.manualLines.push({ id: uid(), itemNo: '', description: t.dataset.add, qty: 1, unit: 'LS', position: 'before' });
      save(); refresh(); return;
    }
    if (t.dataset.delm) { s.manualLines.splice(Number(t.dataset.delm), 1); save(); refresh(); return; }
    if (t.dataset.addo !== undefined) {
      project.contractorOptions ||= [];
      project.contractorOptions.push({ id: uid(), itemNo: '', description: t.dataset.addo, qty: 1, unit: 'LS' });
      save(); refresh();
      const inp = root.querySelectorAll('[data-list="o"] tbody tr:last-child input')[1]; inp?.focus();
      return;
    }
    if (t.dataset.delo) { project.contractorOptions.splice(Number(t.dataset.delo), 1); save(); refresh(); return; }
    switch (t.dataset.act) {
      case 'print': window.print(); break;
      case 'wo': await save.flush(); openJobForProject(project.id); break;
      case 'reset-bp':
        if (await confirmDialog('Reset text?', 'Replace this quote\'s inclusions, exclusions and conditions with the company defaults from Admin?', 'Reset')) {
          project.boilerplate = JSON.parse(JSON.stringify(state.settings.boilerplate || {})); save(); refresh();
        }
        break;
      case 'del-sched': {
        const n = (project.measurements || []).filter(m => m.scheduleId === s.id).length;
        if (!(await confirmDialog(`Remove ${s.name}?`, n ? `${n} measurements in this schedule will be deleted too.` : 'This schedule has no measurements.', 'Remove'))) return;
        project.schedules = project.schedules.filter(x => x.id !== s.id);
        const measurements = (project.measurements || []).filter(m => m.scheduleId !== s.id);
        project.measurements = measurements;
        schedId = project.schedules[0].id;
        await api(`/api/projects/${project.id}`, { method: 'PUT', body: { schedules: project.schedules, measurements } });
        refresh();
        break;
      }
    }
  });

  // ---------- drag to reorder (other bid items, contractor's options) ----------
  let drag = null;
  const listFor = kind => (kind === 'm' ? sched().manualLines : project.contractorOptions);
  root.addEventListener('mousedown', e => {
    const g = e.target.closest('.grip');
    if (g) g.closest('tr').draggable = true;
  });
  root.addEventListener('dragstart', e => {
    const tr = e.target.closest?.('tr[data-row]');
    if (!tr) return;
    const [kind, i] = tr.dataset.row.split(':');
    drag = { kind, from: Number(i) };
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', tr.dataset.row);
    tr.classList.add('dragging');
  });
  const clearMarks = () => root.querySelectorAll('.drop-above,.drop-below').forEach(x => x.classList.remove('drop-above', 'drop-below'));
  root.addEventListener('dragover', e => {
    if (!drag) return;
    const tr = e.target.closest('tr[data-row]');
    if (!tr || !tr.dataset.row.startsWith(drag.kind + ':')) return;
    e.preventDefault();
    clearMarks();
    const r = tr.getBoundingClientRect();
    tr.classList.add(e.clientY < r.top + r.height / 2 ? 'drop-above' : 'drop-below');
  });
  root.addEventListener('drop', e => {
    if (!drag) return;
    const tr = e.target.closest('tr[data-row]');
    if (!tr || !tr.dataset.row.startsWith(drag.kind + ':')) return;
    e.preventDefault();
    const list = listFor(drag.kind);
    const targetIdx = Number(tr.dataset.row.split(':')[1]);
    const target = list[targetIdx];
    let to = targetIdx + (tr.classList.contains('drop-below') ? 1 : 0);
    const [item] = list.splice(drag.from, 1);
    if (to > drag.from) to -= 1;
    // dropped among the "after" lines → it prints after the take-off items too (and vice versa)
    if (drag.kind === 'm' && target && target !== item) item.position = target.position || 'before';
    list.splice(to, 0, item);
    drag = null; clearMarks();
    save(); refresh();
  });
  root.addEventListener('dragend', e => {
    const tr = e.target.closest?.('tr[data-row]');
    if (tr) { tr.draggable = false; tr.classList.remove('dragging'); }
    drag = null; clearMarks();
  });
  $('#xlsx').addEventListener('click', async e => { e.preventDefault(); await save.flush(); location.href = $('#xlsx').href; });

  return async () => { await save.flush(); };
}

/** Standard addenda acknowledgement sentences (1–10). */
export function addendaText(n) {
  n = Number(n);
  if (!n) return '';
  const tail = ' No other addenda are acknowledged or included.';
  if (n === 1) return 'Addendum number 1 has been noted.' + tail;
  if (n === 2) return 'Addenda numbers 1 & 2 have been noted.' + tail;
  return `Addenda numbers 1 through ${n} have been noted.` + tail;
}
function addendaOptions(current) {
  const opts = [['', 'None']];
  for (let n = 1; n <= 10; n++) opts.push([addendaText(n), n === 1 ? 'Addendum 1' : `Addenda 1${n === 2 ? ' & 2' : '–' + n}`]);
  if (current && !opts.some(o => o[0] === current)) opts.push([current, current]);
  return opts.map(([v, l]) => `<option value="${esc(v)}" ${v === (current || '') ? 'selected' : ''} title="${esc(v)}">${esc(l)}</option>`).join('');
}
