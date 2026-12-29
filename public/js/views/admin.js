import { api, state, esc, toast, modal, icon, itemColor, itemIconUrl, reloadItems, confirmDialog, PAINT_COLORS } from '../core.js';
import { CATEGORIES, UNITS, METHODS, num } from '../estimate.js';
import { LAYER_TYPES } from '../map/sources.js';
import { woSettings } from '../workorder.js';
import { LISTS } from '../lists.js';
import { renderList } from './lists.js';

const PAGE = 15;

/** Admin sub-pages: [route, label, what it is for]. */
const LIST_PAGES = [
  ['catalog', 'Item catalog', 'Striping, markings, markers and signs you measure and quote.'],
  ...Object.entries(LISTS).map(([k, l]) => [k, l.title, l.blurb]),
];
const SETTING_PAGES = [
  ['company', 'Company & quote text', 'Letterhead, quote numbering, work orders, default terms, backup and restore.'],
  ['imagery', 'Imagery & layers', 'Map keys and company map layers.'],
  ['users', 'Users', 'Accounts, roles and password resets.'],
];
const PAGES = [['', 'Overview'], ...LIST_PAGES, ...SETTING_PAGES];

export async function renderAdmin(root, tab = '') {
  if (!PAGES.some(([k]) => k === tab)) tab = '';
  await ensureUnlocked();
  await reloadItems();
  state.settings = await api('/api/settings');

  const S = { tab, cat: 'All', q: '', page: 0, editing: null, draft: null, showInactive: true };

  root.innerHTML = `<div class="split" id="split"><div class="page" id="main"></div><aside class="side-panel" id="side"></aside></div>`;
  const $ = s => root.querySelector(s);

  function tabs() {
    return `<nav class="seg admin-nav" aria-label="Admin pages">${PAGES.map(([k, l]) => `<a href="#/admin${k ? '/' + k : ''}" class="${S.tab === k ? 'on' : ''}" ${S.tab === k ? 'aria-current="page"' : ''}>${esc(l)}</a>`).join('')}</nav>`;
  }

  // ================= overview =================
  async function renderOverview() {
    const counts = { catalog: state.items.length, ...(await api('/api/lists')) };
    const cards = pages => `<div class="admin-cards">${pages.map(([k, l, about]) => `<a class="card" href="#/admin/${k}"><b>${esc(l)}</b>${k in counts ? `<span class="n">${counts[k]}</span>` : ''}<p>${esc(about)}</p></a>`).join('')}</div>`;
    $('#main').innerHTML = `<div class="page-inner">
      <div class="page-head"><div><h1>Administration</h1><p>Company lists and settings. Each list can be imported from a spreadsheet and edited here.</p></div></div>
      <h2 class="admin-h">Lists</h2>${cards(LIST_PAGES)}
      <h2 class="admin-h">Settings</h2>${cards(SETTING_PAGES)}</div>`;
  }

  // ================= catalog =================
  function renderCatalog() {
    const items = state.items;
    const counts = Object.fromEntries(CATEGORIES.map(c => [c, items.filter(i => i.category === c).length]));
    const ql = S.q.toLowerCase();
    const list = items.filter(i => (S.cat === 'All' || i.category === S.cat) && (S.showInactive || i.active)
      && `${i.code} ${i.name} ${i.keywords || ''} ${i.material || ''}`.toLowerCase().includes(ql));
    const pages = Math.max(1, Math.ceil(list.length / PAGE));
    S.page = Math.min(S.page, pages - 1);
    const view = list.slice(S.page * PAGE, S.page * PAGE + PAGE);
    $('#main').innerHTML = `<div class="page-inner">
      <div class="breadcrumb"><a href="#/admin">Administration</a>/<b>Item catalog</b></div>
      <div class="page-head"><div><h1>Item catalog</h1><p>Manage the striping, pavement markings, markers and signage your team measures. Pricing is handled in a separate module.</p></div>
        <div class="actions">
          <button class="btn" data-act="import-csv">${icon('upload')} Import CSV</button>
          <button class="btn" data-act="import-xlsx" title="Add items from the ITEMS tab of an estimating workbook">${icon('upload')} Import workbook</button>
          <a class="btn" href="/api/items/export.csv">${icon('download')} Export CSV</a>
          <button class="btn danger" data-act="clear-catalog" title="Delete every item and start over">${icon('trash')} Clear catalog</button>
          <button class="btn primary" data-act="new">${icon('plus')} New item</button>
        </div></div>
      ${tabs()}
      <div class="stats">
        <div class="card stat"><div class="n">${String(items.length).padStart(2, '0')}</div><div class="l">Total items</div></div>
        ${['Striping', 'Markings', 'RPMs', 'Signs'].map(c => `<div class="card stat"><div class="n">${String(counts[c]).padStart(2, '0')}</div><div class="l">${c === 'Markings' ? 'Pavement markings' : c === 'Signs' ? 'Signage' : c}</div></div>`).join('')}
        <div class="card stat"><div class="n">${String(items.filter(i => !i.active).length).padStart(2, '0')}</div><div class="l">Inactive</div></div>
      </div>
      <div class="card">
        <div class="toolbar">
          <div class="seg">${['All', ...CATEGORIES].filter(c => c === 'All' || counts[c]).map(c => `<button data-cat="${c}" class="${S.cat === c ? 'on' : ''}">${c === 'All' ? 'All items' : c}<span class="count">${c === 'All' ? items.length : counts[c]}</span></button>`).join('')}</div>
          <label class="check" style="font-size:12px"><input type="checkbox" id="show-inactive" ${S.showInactive ? 'checked' : ''}> Show inactive</label>
          <div class="search-box">${icon('search')}<input id="cat-q" placeholder="Search name or item code" value="${esc(S.q)}"></div>
        </div>
        <table class="grid"><thead><tr><th>ITEM / CODE</th><th>CATEGORY</th><th>UNIT</th><th>MEASURE</th><th>STATUS</th></tr></thead><tbody>
        ${view.map(i => `<tr class="clickable ${S.editing === i.id ? 'selected' : ''}" data-edit="${i.id}">
          <td class="item-cell"><div style="display:flex;gap:12px;align-items:center">${iconCell(i)}<div>
            <b>${esc(i.name)}</b><span class="code">${esc(i.code)}</span>
            <div class="spec">${esc([i.material, i.color, i.widthIn ? `${i.widthIn} in` : '', i.rpmType ? `RPM ${i.rpmType} @ ${i.rpmSpacingFt}'` : ''].filter(Boolean).join(' · ') || '—')}</div></div></div></td>
          <td class="muted">${esc(i.category)}</td>
          <td class="mono">${esc(i.unit)}</td>
          <td class="muted">${esc(METHODS[i.method])}${i.qtyFactor && i.qtyFactor !== 1 ? ` ×${i.qtyFactor}` : ''}${i.auto ? ' · auto' : ''}</td>
          <td>${i.active ? '<span class="pill ok">Active</span>' : '<span class="pill off">Inactive</span>'}</td></tr>`).join('') || `<tr><td colspan="5"><div class="empty">${items.length ? 'No items match.' : '<h3>The catalog is empty</h3>Add items with <b>New item</b>, or import a CSV or estimating workbook.'}</div></td></tr>`}
        </tbody></table>
        <div class="table-foot"><span>Showing ${list.length ? S.page * PAGE + 1 : 0}–${Math.min(list.length, (S.page + 1) * PAGE)} of ${list.length} items</span>
          <div class="pager">${Array.from({ length: pages }, (_, k) => `<button data-page="${k}" class="${k === S.page ? 'on' : ''}">${k + 1}</button>`).join('')}</div></div>
      </div>
      <p class="muted" style="font-size:12px;margin-top:14px">Active items are available in the take-off detail search for every project.</p>
    </div>`;
  }

  function lineSample(i, w = 40) {
    const c = itemColor(i);
    const dash = i.lineStyle === 'skip' ? 'stroke-dasharray="9 7"' : '';
    if (i.method === 'line') return `<svg width="${w}" height="14" viewBox="0 0 ${w} 14"><line x1="1" y1="7" x2="${w - 1}" y2="7" stroke="#000" stroke-width="7" ${i.lineStyle === 'skip' ? 'stroke-dasharray="11 5" stroke-dashoffset="1"' : ''}/><line x1="1" y1="7" x2="${w - 1}" y2="7" stroke="${c}" stroke-width="5" ${dash}/></svg>`;
    if (i.method === 'area') return `<svg width="26" height="20"><rect x="1" y="1" width="24" height="18" fill="${c}" fill-opacity=".6" stroke="#000" stroke-width="1.5"/></svg>`;
    return `<svg width="20" height="20"><circle cx="10" cy="10" r="7" fill="${c}" stroke="#000" stroke-width="1.5"/></svg>`;
  }
  function iconCell(i) {
    return i.icon ? `<span class="icon-cell"><img src="${itemIconUrl(i)}" alt="" loading="lazy"></span>` : `<span class="icon-cell blank">${lineSample(i)}</span>`;
  }

  // ---------- item form ----------
  const blank = () => ({ code: '', name: '', quoteDescription: '', category: S.cat !== 'All' ? S.cat : 'Striping', unit: 'LF', material: '', widthIn: null, color: '',
    method: 'line', qtyFactor: 1, sfRatio: null, rpmSpacingFt: null, rpmType: null, keywords: '', auto: false, active: true });

  function renderForm() {
    const d = S.draft;
    if (!d) {
      $('#side').innerHTML = `<div class="sp-head"><h2>Item details</h2></div><div class="sp-body"><div class="empty"><h3>Select an item</h3>Click a row to edit it, or create a new item.</div></div>`;
      return;
    }
    const isNew = !d.id;
    const opt = (list, v) => list.map(x => `<option value="${esc(x)}" ${x === v ? 'selected' : ''}>${esc(x)}</option>`).join('');
    $('#side').innerHTML = `
      <div class="sp-head"><h2>${isNew ? 'New catalog item' : 'Edit item'}</h2><span class="chip">${isNew ? 'DRAFT' : esc(d.code)}</span>
        <span style="margin-left:auto">${isNew ? '' : `<button class="icon-btn" data-act="dup" title="Duplicate">${icon('copy')}</button><button class="icon-btn" data-act="delete" title="Delete">${icon('trash')}</button>`}<button class="icon-btn" data-act="close">${icon('x')}</button></span></div>
      <form class="sp-body" id="item-form" autocomplete="off">
        <div class="preview-card"><div class="swatch" style="display:grid;place-items:center">${lineSample(d, 80)}</div>
          <div><div class="k">DETAIL PREVIEW</div><div class="v">${esc([d.widthIn ? `${d.widthIn} in` : '', d.lineStyle === 'skip' ? `Skip ${d.skipStripeFt ?? 12}/${d.skipGapFt ?? 36}` : 'Solid', d.color, METHODS[d.method], d.unit].filter(Boolean).join(' · '))}</div></div></div>
        <div class="form-section"><div class="section-label">Icon</div>
          <div class="icon-upload">
            ${S.pendingIcon ? `<span class="icon-cell"><img src="${S.pendingIcon.url}" alt=""></span>` : d.icon && !S.removeIcon ? `<span class="icon-cell"><img src="${itemIconUrl(d)}" alt=""></span>` : `<span class="icon-cell blank">48×48</span>`}
            <div style="display:flex;flex-direction:column;gap:6px">
              <span style="display:flex;gap:6px"><button type="button" class="btn sm" data-act="icon-pick">${icon('upload')} ${d.icon || S.pendingIcon ? 'Replace' : 'Upload'} SVG</button>
              ${d.icon || S.pendingIcon ? `<button type="button" class="btn sm danger" data-act="icon-remove">Remove</button>` : ''}</span>
              <span class="help-text">SVG only · shown at 48 × 48 px in the catalog and take-off</span>
            </div>
          </div>
        </div>
        <div class="form-section"><div class="section-label">01 / Item details</div>
          <div class="field"><label>Item name *</label><input class="input" name="name" value="${esc(d.name)}" required></div>
          <div class="row"><div class="field"><label>Item code *</label><input class="input mono" name="code" value="${esc(d.code)}" required></div>
            <div class="field"><label>Category *</label><select class="input" name="category">${opt(CATEGORIES, d.category)}</select></div></div>
          <div class="field"><label>Quote description</label><textarea class="input" name="quoteDescription" style="min-height:60px">${esc(d.quoteDescription || '')}</textarea><span class="help-text">Printed on itemized quotes.</span></div>
        </div>
        <div class="form-section"><div class="section-label">02 / Measurement &amp; material</div>
          <div class="row"><div class="field"><label>Unit of measure *</label><select class="input" name="unit">${opt(UNITS, d.unit)}</select></div>
            <div class="field"><label>Drawing method *</label><select class="input" name="method">${Object.entries(METHODS).map(([k, v]) => `<option value="${k}" ${k === d.method ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
          <div class="row"><div class="field"><label>Line width (in)</label><input class="input mono" name="widthIn" type="number" step="any" value="${d.widthIn ?? ''}"></div>
            <div class="field"><label>Line color</label>
              <div style="display:flex;gap:6px"><select class="input" name="colorName">
                <option value="">Category default</option>
                ${Object.keys(PAINT_COLORS).map(k => { const label = k[0].toUpperCase() + k.slice(1); return `<option value="${label}" ${String(d.color || '').toLowerCase() === k ? 'selected' : ''}>${label}</option>`; }).join('')}
                <option value="custom" ${isCustomColor(d.color) ? 'selected' : ''}>Custom…</option></select>
              <input type="color" name="colorHex" value="${/^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : itemColor(d).length === 7 ? itemColor(d) : '#ffffff'}" style="width:44px;height:38px;padding:2px;border:1px solid var(--line);border-radius:6px;${isCustomColor(d.color) ? '' : 'display:none'}" title="Custom color"></div></div></div>
          <div class="row"><div class="field"><label>Line style</label><select class="input" name="lineStyle"><option value="solid" ${d.lineStyle !== 'skip' ? 'selected' : ''}>Solid</option><option value="skip" ${d.lineStyle === 'skip' ? 'selected' : ''}>Skip (dashed)</option></select></div>
            <div class="field" ${d.lineStyle === 'skip' ? '' : 'hidden'}><label>Stripe / gap (ft)</label><div style="display:flex;gap:6px"><input class="input mono" name="skipStripeFt" type="number" step="any" value="${d.skipStripeFt ?? 12}" title="Stripe length"><input class="input mono" name="skipGapFt" type="number" step="any" value="${d.skipGapFt ?? 36}" title="Gap length"></div></div></div>
          <div class="row"><div class="field"><label>Material</label><input class="input" name="material" value="${esc(d.material || '')}" list="mats"><datalist id="mats"><option>Thermoplastic</option><option>Preformed thermoplastic</option><option>Waterborne traffic paint</option><option>MMA</option><option>Epoxy</option><option>Bitumen</option></datalist></div>
            <div class="field"><label>Qty factor</label><input class="input mono" name="qtyFactor" type="number" step="any" value="${d.qtyFactor ?? 1}"><span class="help-text">Measured × factor = billed (e.g. 2 SF per LF for a 24" bar)</span></div></div>
          <div class="field"><label>Search keywords</label><input class="input" name="keywords" value="${esc(d.keywords || '')}" placeholder="crosswalk, limit line, white"><span class="help-text">Add terms estimators might use in the detail search.</span></div>
        </div>
        <div class="form-section"><div class="section-label">03 / Automation</div>
          <div class="row"><div class="field"><label>RPM spacing (ft)</label><input class="input mono" name="rpmSpacingFt" type="number" step="any" value="${d.rpmSpacingFt ?? ''}"></div>
            <div class="field"><label>RPM type</label><input class="input mono" name="rpmType" value="${esc(d.rpmType || '')}" placeholder="C, D, G, H"></div></div>
          <div class="field"><label>Removal SF per unit</label><input class="input mono" name="sfRatio" type="number" step="any" value="${d.sfRatio ?? ''}"><span class="help-text">SF of grinding per LF (striping) or per EA (legends/arrows) when auto removals are on.</span></div>
          <label class="setting-row"><div><b>Calculated automatically</b><p>Layout / removal items are computed from other quantities and hidden from the detail search.</p></div><span class="switch"><input type="checkbox" name="auto" ${d.auto ? 'checked' : ''}><span></span></span></label>
          <label class="setting-row"><div><b>Make available for take-offs</b><p>Visible to all estimators in the detail search.</p></div><span class="switch"><input type="checkbox" name="active" ${d.active ? 'checked' : ''}><span></span></span></label>
        </div>
        <p class="muted" style="font-size:11.5px;margin:0">* Required fields. Item codes must be unique.</p>
      </form>
      <div class="sp-foot"><div class="btns"><button class="btn" data-act="close">Cancel</button><button class="btn primary" data-act="save">${isNew ? 'Create item' : 'Save changes'}</button></div>
        <div class="note">${isNew ? 'New items appear immediately in the detail search.' : 'Changes apply to every take-off that uses this item.'}</div></div>`;
  }

  function isCustomColor(c) { return !!c && !PAINT_COLORS[String(c).toLowerCase()]; }

  function readForm() {
    const f = $('#item-form');
    if (!f) return S.draft;
    const fd = new FormData(f);
    const g = k => fd.get(k);
    const n = k => (g(k) === '' || g(k) === null ? null : Number(g(k)));
    return {
      ...S.draft,
      name: g('name'), code: g('code'), category: g('category'), quoteDescription: g('quoteDescription'),
      unit: g('unit'), method: g('method'), widthIn: n('widthIn'), color: g('colorName') === 'custom' ? g('colorHex') : (g('colorName') || ''), material: g('material'),
      lineStyle: g('lineStyle') || 'solid', skipStripeFt: n('skipStripeFt'), skipGapFt: n('skipGapFt'),
      qtyFactor: n('qtyFactor') ?? 1, keywords: g('keywords'), rpmSpacingFt: n('rpmSpacingFt'), rpmType: g('rpmType') || null,
      sfRatio: n('sfRatio'), auto: f.elements.namedItem('auto').checked, active: f.elements.namedItem('active').checked,
    };
  }

  function edit(id) {
    S.pendingIcon = null;
    const it = state.items.find(i => i.id === id);
    S.editing = id;
    S.draft = JSON.parse(JSON.stringify(it));
    renderCatalog(); renderForm();
  }

  async function saveItem() {
    const d = readForm();
    if (!d.code?.trim() || !d.name?.trim()) return toast('Item name and code are required.', true);
    try {
      let saved = d.id ? await api(`/api/items/${d.id}`, { method: 'PUT', body: d }) : await api('/api/items', { method: 'POST', body: d });
      if (S.pendingIcon) {
        saved = await api(`/api/items/${saved.id}/icon`, { method: 'POST', body: S.pendingIcon.text, headers: { 'content-type': 'image/svg+xml' } });
        S.pendingIcon = null;
      }
      await reloadItems();
      S.editing = saved.id; S.draft = JSON.parse(JSON.stringify(saved));
      toast(d.id ? 'Item saved' : 'Item created');
      renderCatalog(); renderForm();
    } catch (e) { toast(e.message, true); }
  }

  // ================= company & quote =================
  function renderCompany() {
    const c = state.settings.company || {}, bp = state.settings.boilerplate || {}, pr = state.settings.pricing || {};
    const f = (k, l, v, extra = '') => `<div class="field"><label>${l}</label><input class="input" data-c="${k}" value="${esc(v ?? '')}" ${extra}></div>`;
    $('#main').innerHTML = `<div class="page-inner" style="max-width:1120px">
      <div class="breadcrumb"><a href="#/admin">Administration</a>/<b>Company &amp; quote text</b></div>
      <div class="page-head"><div><h1>Company &amp; quote text</h1><p>Letterhead, signature block, default terms and take-off rules used on every new quote.</p></div>
        <div class="actions"><button class="btn primary" data-act="save-settings">Save settings</button></div></div>
      ${tabs()}
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px">
        <div class="section-label">Letterhead</div>
        <div class="row">${f('name', 'Short name', c.name)}${f('legalName', 'Legal name', c.legalName)}</div>
        ${f('address', 'Address', c.address)}
        <div class="row">${f('phone', 'Office phone', c.phone)}${f('fax', 'Fax', c.fax)}${f('license', 'License no.', c.license)}${f('dirNumber', 'DIR registration no.', c.dirNumber)}</div>
        <div class="section-label" style="margin-top:8px">Default signature block <span style="text-transform:none;letter-spacing:0">— used when a project has no estimator</span></div>
        <div class="row">${f('estimator', 'Estimator', c.estimator)}${f('estimatorEmail', 'Email', c.estimatorEmail)}${f('estimatorPhone', 'Phone / ext.', c.estimatorPhone)}</div>
        <div class="row">${f('unionNote', 'Note beside TOTAL BID', c.unionNote)}<label class="check" style="align-self:end;height:38px"><input type="checkbox" id="sig" ${state.settings.quote?.includeSignature !== false ? 'checked' : ''}> Print signature image on quotes</label></div>
      </div>
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px;margin-top:16px" id="qn-card">${quoteNumberingHtml()}</div>
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px;margin-top:16px" id="wo-card">${workOrdersHtml()}</div>
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:12px;margin-top:16px">
        <div class="section-label">Backup &amp; restore</div>
        <p class="muted" style="margin:0;font-size:12.5px">One .zip with everything: users, items, settings, projects, bid schedule, jobs, plan PDFs, icons and templates. Use it for an off-site backup, or to move the app to another PC or a hosted server. Restoring replaces all data on this server; the current database is kept in data/backups first.</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn" href="/api/admin/backup.zip">${icon('download')} Download backup</a><button type="button" class="btn" data-act="restore">${icon('upload')} Restore from backup…</button></div>
      </div>
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px;margin-top:16px">
        <div class="section-label">Take-off rules</div>
        <div class="row">
          <div class="field" style="max-width:260px"><label>RPM overage factor</label><input class="input mono" data-pr="rpmOverage" type="number" step="0.01" value="${pr.rpmOverage ?? 1.1}"></div>
        <div class="field" style="max-width:260px"><label>Default RPM adhesive</label><select class="input" data-pr="defaultRpmAdhesive"><option value="bitumen" ${pr.defaultRpmAdhesive !== 'epoxy' ? 'selected' : ''}>Bitumen</option><option value="epoxy" ${pr.defaultRpmAdhesive === 'epoxy' ? 'selected' : ''}>Epoxy</option></select></div></div>
      </div>
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px;margin-top:16px">
        <div class="section-label">Default quote text (one item per line)</div>
        <div class="field"><label>Inclusions</label><textarea class="input" data-bp="inclusions" rows="5">${esc((bp.inclusions || []).join('\n'))}</textarea></div>
        <div class="field"><label>Exclusions</label><textarea class="input" data-bp="exclusions" rows="10">${esc((bp.exclusions || []).join('\n'))}</textarea></div>
        <div class="field"><label>General conditions</label><textarea class="input" data-bp="generalConditions" rows="9">${esc((bp.generalConditions || []).join('\n'))}</textarea></div>
        <p class="muted" style="margin:0;font-size:12px">Each new project copies this text; edit a single quote's text on its Quote page.</p>
      </div></div>`;
    refreshTemplateState();
  }

  function quoteNumberingHtml() {
    const qn = S.qn || (S.qn = JSON.parse(JSON.stringify(state.settings.quoteNumbering || { mode: 'single', estimators: [] })));
    const per = qn.mode === 'perEstimator';
    return `<div class="section-label">Quote numbering</div>
      <div class="seg" style="align-self:flex-start"><button type="button" data-qnmode="single" class="${per ? '' : 'on'}">One company log</button><button type="button" data-qnmode="perEstimator" class="${per ? 'on' : ''}">Separate log per estimator</button></div>
      ${per ? `<p class="muted" style="margin:0;font-size:12px">Each estimator's numbers start with their own digit. New projects take the next unused number from the chosen estimator's log; numbers already used by a project are skipped. Name, email and phone print in the quote's signature block.</p>
      <table class="grid est-table"><thead><tr><th>INITIALS</th><th>NAME</th><th>EMAIL</th><th>PHONE / EXT.</th><th>1ST DIGIT</th><th>DIGITS</th><th>NEXT #</th><th title="Print the signature image">SIG.</th><th></th></tr></thead><tbody>
      ${qn.estimators.map((e, i) => {
        const bad = e.next && (String(e.next).length !== Number(e.digits) || !String(e.next).startsWith(String(e.prefix)));
        return `<tr>
        <td style="width:70px"><input class="input mono" data-est="${i}.initials" value="${esc(e.initials)}"></td>
        <td><input class="input" data-est="${i}.name" value="${esc(e.name || '')}"></td>
        <td><input class="input" data-est="${i}.email" value="${esc(e.email || '')}"></td>
        <td style="width:150px"><input class="input" data-est="${i}.phone" value="${esc(e.phone || '')}"></td>
        <td style="width:64px"><input class="input mono" data-est="${i}.prefix" value="${esc(e.prefix)}" maxlength="2"></td>
        <td style="width:64px"><input class="input mono" type="number" min="3" max="9" data-est="${i}.digits" value="${esc(e.digits)}"></td>
        <td style="width:118px"><input class="input mono" type="number" data-est="${i}.next" value="${esc(e.next)}" style="${bad ? 'border-color:var(--danger)' : ''}" title="${bad ? `Should be ${e.digits} digits starting with ${e.prefix}` : ''}"></td>
        <td style="width:40px;text-align:center"><input type="checkbox" data-est="${i}.signature" ${e.signature ? 'checked' : ''}></td>
        <td style="width:40px"><button type="button" class="icon-btn" data-rmest="${i}">${icon('trash')}</button></td></tr>`;
      }).join('')}</tbody></table>
      <div><button type="button" class="btn sm" data-act="add-est">${icon('plus')} Add estimator</button></div>`
      : `<div class="field" style="max-width:220px"><label>Next quote #</label><input class="input mono" id="next-q" value="${esc(state.settings.nextQuoteNumber ?? '')}"></div>`}`;
  }
  function workOrdersHtml() {
    const wo = woSettings(state.settings);
    const supers = wo.supers.map(x => x.initials);
    const ests = state.settings.quoteNumbering?.estimators || [];
    const opt = (v, sel) => `<option value="${esc(v)}" ${v === sel ? 'selected' : ''}>${esc(v || '—')}</option>`;
    return `<div class="section-label">Work orders (Jobs)</div>
      <div class="row">
        <div class="field"><label>Superintendents <span class="muted">(initials, comma-separated)</span></label><input class="input mono" id="wo-supers" value="${esc(supers.join(', '))}"></div>
        <div class="field" style="max-width:220px"><label>Default super</label><select class="input" id="wo-default">${['', ...supers].map(v => opt(v, wo.defaultSuper)).join('')}</select></div>
      </div>
      <div><span class="field-label">Super for each PM</span>
        <div class="wo-pm">${ests.map(e => `<label><span class="mono">${esc(e.initials)}</span><select class="input" data-wopm="${esc(e.initials)}">${['', ...supers].map(v => opt(v, wo.superByPm[e.initials] || '')).join('')}</select></label>`).join('')}</div>
        <span class="help-text">Blank = default super. Mirrors the master's formula (FV, JV, KR → JD; others → JZ).</span></div>
      <div class="field"><span class="field-label">Work order template</span>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="muted" id="wo-tpl-state" style="font-size:12.5px">Checking…</span>
          <a class="btn sm" href="/api/work-order-template.xlsx">${icon('download')} Download</a>
          <button type="button" class="btn sm" data-act="wo-tpl-upload">${icon('upload')} Upload new version…</button>
          <button type="button" class="btn sm" data-act="wo-tpl-reset" id="wo-tpl-reset" hidden>Use built-in</button></div>
        <span class="help-text">Excel work orders are written into this workbook. A new version must keep the same layout (header cells, items from row 15, Quantities sheet).</span></div>`;
  }
  async function refreshTemplateState() {
    try {
      const t = await api('/api/work-order-template');
      const el = $('#wo-tpl-state');
      if (!el) return;
      el.textContent = t.custom ? `Custom template, uploaded ${new Date(t.updatedAt).toLocaleString()}` : 'Built-in: WORK ORDER MASTER 2026 V2';
      $('#wo-tpl-reset').hidden = !t.custom;
    } catch {}
  }
  function readWorkOrders() {
    const supers = $('#wo-supers').value.split(/[,\s]+/).map(x => x.trim().toUpperCase()).filter(Boolean);
    const old = woSettings(state.settings).supers;
    const superByPm = {};
    root.querySelectorAll('[data-wopm]').forEach(sel => { if (sel.value) superByPm[sel.dataset.wopm] = sel.value; });
    return { supers: supers.map(i => old.find(o => o.initials === i) || { initials: i, name: '' }), superByPm, defaultSuper: $('#wo-default').value };
  }
  function readNumbering() {
    const qn = S.qn || state.settings.quoteNumbering;
    if (!qn) return undefined;
    qn.estimators = (qn.estimators || []).filter(e => String(e.initials || '').trim()).map(e => ({
      ...e, initials: String(e.initials).trim().toUpperCase(), prefix: String(e.prefix || '').trim(),
      digits: Number(e.digits) || 5, next: Number(e.next) || null,
    }));
    const ini = qn.estimators.map(e => e.initials);
    if (new Set(ini).size !== ini.length) throw new Error('Each estimator needs unique initials.');
    const pre = qn.estimators.map(e => e.prefix);
    if (qn.mode === 'perEstimator' && new Set(pre).size !== pre.length) throw new Error('Two estimators share the same first digit — their quote numbers would collide.');
    return qn;
  }

  async function saveCompany() {
    const company = { ...state.settings.company };
    root.querySelectorAll('[data-c]').forEach(i => (company[i.dataset.c] = i.value));
    const pricing = { ...state.settings.pricing };
    root.querySelectorAll('[data-pr]').forEach(i => (pricing[i.dataset.pr] = i.type === 'number' ? (i.value === '' ? null : Number(i.value)) : i.value));
    const boilerplate = {};
    root.querySelectorAll('[data-bp]').forEach(t => (boilerplate[t.dataset.bp] = t.value.split('\n').map(x => x.trim()).filter(Boolean)));
    let body;
    try { body = { company, pricing, boilerplate, quote: { ...(state.settings.quote || {}), includeSignature: $('#sig').checked }, quoteNumbering: readNumbering(), workOrders: readWorkOrders() }; } catch (err) { toast(err.message, true); return; }
    const nq = $('#next-q'); if (nq) body.nextQuoteNumber = Number(nq.value) || nq.value;
    try {
      state.settings = await api('/api/settings', { method: 'PUT', body });
      S.qn = null; S.mins = null; renderCompany();
      window.dispatchEvent(new Event('settings-changed'));
      toast('Settings saved');
    } catch (e) { toast(e.message, true); }
  }

  // ================= imagery =================
  function renderImagery() {
    const im = state.settings.imagery || {};
    $('#main').innerHTML = `<div class="page-inner" style="max-width:900px">
      <div class="breadcrumb"><a href="#/admin">Administration</a>/<b>Imagery &amp; layers</b></div>
      <div class="page-head"><div><h1>Imagery &amp; layers</h1><p>API keys and company-wide map layers. Esri World Imagery, Esri Clarity, USGS and OpenStreetMap work without a key; Google and Mapbox need one.</p></div>
        <div class="actions"><button class="btn primary" data-act="save-imagery">Save</button></div></div>
      ${tabs()}
      <div class="card" style="padding:20px;display:flex;flex-direction:column;gap:14px">
        <div class="field"><label>Google Maps Platform API key</label><input class="input mono" id="g-key" value="${esc(im.googleApiKey || '')}" placeholder="AIza…">
          <span class="help-text">Enables Google Satellite / Hybrid / Roadmap. Enable the <b>Map Tiles API</b> on the key in Google Cloud Console and restrict it to this server's address. Google bills per tile session.</span></div>
        <div class="field"><label>Mapbox access token</label><input class="input mono" id="mb-key" value="${esc(im.mapboxToken || '')}" placeholder="pk.eyJ1…">
          <span class="help-text">Enables Mapbox Satellite, Satellite Streets and Streets. Sign up free at mapbox.com and copy the <b>Default public token</b> (starts with <span class="mono">pk.</span>). Free each month: 750,000 satellite tiles and 200,000 street-style tiles.</span></div>
        <div class="field"><label>ArcGIS API key / token (optional)</label><input class="input mono" id="e-key" value="${esc(im.esriApiKey || '')}">
          <span class="help-text">Only needed for secured ArcGIS Online / Enterprise services or heavy geocoding. Public county and city ArcGIS services need no key.</span></div>
      </div>
      <div class="card" style="margin-top:16px">
        <div style="padding:16px 20px;display:flex;justify-content:space-between;align-items:center"><b>Company layers</b><button class="btn sm" data-act="add-co-layer">${icon('plus')} Add layer</button></div>
        ${(im.customLayers || []).length ? `<table class="grid"><thead><tr><th>NAME</th><th>TYPE</th><th>URL</th><th>USE</th><th></th></tr></thead><tbody>
          ${im.customLayers.map(l => `<tr><td><b style="font-weight:500">${esc(l.name)}</b></td><td class="muted">${esc(LAYER_TYPES[l.type] || l.type)}</td>
            <td class="mono" style="font-size:11px;max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${esc(l.url)}">${esc(l.url)}</td>
            <td>${l.basemap ? '<span class="pill ok">Base imagery</span>' : '<span class="pill off">Overlay</span>'}</td>
            <td><button class="icon-btn" data-rmlayer="${l.id}">${icon('trash')}</button></td></tr>`).join('')}</tbody></table>`
          : '<p class="muted" style="padding:0 20px 18px;margin:0">No company layers yet. Add county parcel layers, a city\'s own aerials, or any ArcGIS / WMS / XYZ service — they\'ll show in every project.</p>'}
      </div></div>`;
  }

  async function addCompanyLayer() {
    const r = await modal({
      title: 'Add company layer',
      body: `<div class="field"><label>Service URL</label><input class="input mono" name="url" required placeholder="https://…/arcgis/rest/services/…/MapServer"></div>
        <div class="row"><div class="field"><label>Type</label><select class="input" name="type">${Object.entries(LAYER_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
        <div class="field"><label>Name</label><input class="input" name="name" required></div></div>
        <div class="row"><div class="field"><label>WMS layers / ArcGIS layer ids</label><input class="input mono" name="layers"></div>
        <div class="field"><label>Opacity</label><input class="input mono" type="number" name="opacity" step="0.1" min="0.1" max="1" value="1"></div></div>
        <label class="check"><input type="checkbox" name="basemap"> Offer as base imagery (otherwise overlay)</label>`,
      submitLabel: 'Add layer',
    });
    if (!r) return;
    const layers = [...(state.settings.imagery?.customLayers || []), { id: crypto.randomUUID(), name: r.name, type: r.type, url: r.url.trim(), layers: r.layers, opacity: Number(r.opacity) || 1, basemap: !!r.basemap, visible: true }];
    state.settings = await api('/api/settings', { method: 'PUT', body: { imagery: { ...state.settings.imagery, customLayers: layers } } });
    renderImagery();
  }

  // ================= users =================
  async function renderUsers() {
    const users = await api('/api/users');
    const logs = state.settings.quoteNumbering?.estimators || [];
    $('#main').innerHTML = `<div class="page-inner" style="max-width:1120px">
      <div class="breadcrumb"><a href="#/admin">Administration</a>/<b>Users</b></div>
      <div class="page-head"><div><h1>Users</h1><p>Everyone signs in with their own username and password. Each user's preferences follow their account; their initials tie them to a quote log.</p></div>
        <div class="actions"><button class="btn primary" data-act="add-user">${icon('plus')} Add user</button></div></div>
      ${tabs()}
      <div class="card">
        <table class="grid est-table"><thead><tr><th>USERNAME</th><th>NAME</th><th>QUOTE LOG</th><th>ROLE</th><th>ACTIVE</th><th></th></tr></thead><tbody>
        ${users.map(u => `<tr data-uid="${u.id}">
          <td style="width:140px"><input class="input mono" data-uf="username" value="${esc(u.username)}"></td>
          <td><input class="input" data-uf="name" value="${esc(u.name || '')}"></td>
          <td style="width:150px"><select class="input" data-uf="initials"><option value="">—</option>${logs.map(l => `<option ${l.initials === u.initials ? 'selected' : ''}>${esc(l.initials)}</option>`).join('')}${u.initials && !logs.some(l => l.initials === u.initials) ? `<option selected>${esc(u.initials)}</option>` : ''}</select></td>
          <td style="width:150px"><select class="input" data-uf="role">${[['estimator', 'Estimator'], ['office', 'Office'], ['admin', 'Administrator']].map(([v, t]) => `<option value="${v}" ${(u.role || 'estimator') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td>
          <td style="width:70px;text-align:center"><input type="checkbox" data-uf="active" ${u.active !== false ? 'checked' : ''}></td>
          <td style="white-space:nowrap;text-align:right;width:220px">${u.id === state.me.id ? '<span class="chip">YOU</span> ' : ''}<button class="btn sm" data-reset="${u.id}" title="Set the password back to &quot;password&quot;">Reset password</button>
            ${u.id === state.me.id ? '' : `<button class="icon-btn" data-deluser="${u.id}" title="Delete user">${icon('trash')}</button>`}</td></tr>`).join('')}
        </tbody></table>
        <p class="muted" style="padding:12px 16px;margin:0;font-size:12px">Changes save as you make them. <b>Reset password</b> sets it to <span class="mono">password</span> — the user is asked to choose a new one the next time they sign in. Estimators can see every quote log but edit only their own; administrators can edit all logs, the catalog and settings. <b>Office</b> accounts (no quote log needed) work in Jobs and can view the quote logs, but can't change projects or quotes.</p>
      </div></div>`;
  }

  // ================= render & events =================
  function render() {
    $('#split').style.gridTemplateColumns = S.tab === 'catalog' ? '' : '1fr';
    $('#side').hidden = S.tab !== 'catalog';
    if (S.tab === 'catalog') { renderCatalog(); renderForm(); }
    else if (LISTS[S.tab]) return renderList($('#main'), S.tab, tabs());
    else if (!S.tab) return renderOverview();
    else if (S.tab === 'company') renderCompany();
    else if (S.tab === 'imagery') renderImagery();
    else return renderUsers();
  }
  await render();

  root.addEventListener('input', e => {
    if (e.target.id === 'cat-q') { S.q = e.target.value; S.page = 0; renderCatalog(); const i = $('#cat-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
  });
  root.addEventListener('change', e => {
    if (e.target.id === 'show-inactive') { S.showInactive = e.target.checked; renderCatalog(); }
    if (e.target.closest('#item-form') && ['method', 'category', 'colorName', 'colorHex', 'lineStyle', 'skipStripeFt', 'skipGapFt', 'widthIn', 'material', 'unit'].includes(e.target.name)) {
      if (e.target.name === 'unit' && S.draft && !S.draft.id) {
        const m = { LF: 'line', SF: 'area' }[e.target.value] || 'count';
        $('#item-form').elements.namedItem('method').value = m;
      }
      S.draft = readForm();
      const keep = $('#side .sp-body').scrollTop;
      renderForm();
      $('#side .sp-body').scrollTop = keep;
    }
  });
  root.addEventListener('change', e => {
    const mk = e.target.dataset.min;
    if (mk && S.mins) { const [i, f] = mk.split('.'); S.mins[Number(i)][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value; }
  });
  root.addEventListener('change', e => {
    const k = e.target.dataset.est;
    if (!k || !S.qn) return;
    const [i, f] = k.split('.');
    S.qn.estimators[Number(i)][f] = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    if (['prefix', 'digits', 'next'].includes(f)) $('#qn-card').innerHTML = quoteNumberingHtml();
  });
  root.addEventListener('change', async e => {
    const f = e.target.dataset.uf;
    if (!f) return;
    const id = e.target.closest('[data-uid]').dataset.uid;
    const val = e.target.type === 'checkbox' ? e.target.checked : e.target.value;
    try { await api(`/api/users/${id}`, { method: 'PUT', body: { [f]: val } }); toast('Saved'); }
    catch (err) { toast(err.message, true); renderUsers(); }
  });
  root.addEventListener('click', async e => {
    const r = e.target.closest('[data-reset]'), d = e.target.closest('[data-deluser]');
    if (r) { try { await api(`/api/users/${r.dataset.reset}`, { method: 'PUT', body: { resetPassword: true } }); toast('Password reset to "password"'); } catch (err) { toast(err.message, true); } }
    if (d && await confirmDialog('Delete user?', 'They will be signed out and can no longer sign in. Their projects stay.')) {
      try { await api(`/api/users/${d.dataset.deluser}`, { method: 'DELETE' }); renderUsers(); } catch (err) { toast(err.message, true); }
    }
  });
  root.addEventListener('submit', e => { if (e.target.id === 'item-form') { e.preventDefault(); saveItem(); } });
  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-cat],[data-page],[data-edit],[data-act],[data-rmlayer],[data-qnmode],[data-rmest],[data-rmmin]');
    if (!t) return;
    if (t.dataset.qnmode) { S.qn.mode = t.dataset.qnmode; $('#qn-card').innerHTML = quoteNumberingHtml(); return; }
    if (t.dataset.rmest) { S.qn.estimators.splice(Number(t.dataset.rmest), 1); $('#qn-card').innerHTML = quoteNumberingHtml(); return; }
    if (t.dataset.act === 'add-est') { S.qn.estimators.push({ initials: '', name: '', email: '', phone: '', prefix: '', digits: 5, next: null, signature: false }); $('#qn-card').innerHTML = quoteNumberingHtml(); return; }
    if (t.dataset.cat) { S.cat = t.dataset.cat; S.page = 0; renderCatalog(); return; }
    if (t.dataset.page) { S.page = Number(t.dataset.page); renderCatalog(); return; }
    if (t.dataset.edit) { edit(t.dataset.edit); return; }
    if (t.dataset.rmlayer) {
      const layers = (state.settings.imagery?.customLayers || []).filter(l => l.id !== t.dataset.rmlayer);
      state.settings = await api('/api/settings', { method: 'PUT', body: { imagery: { ...state.settings.imagery, customLayers: layers } } });
      renderImagery(); return;
    }
    switch (t.dataset.act) {
      case 'new': S.editing = null; S.pendingIcon = null; S.draft = blank(); renderCatalog(); renderForm(); $('#item-form').elements.namedItem('name').focus(); break;
      case 'close': S.editing = null; S.pendingIcon = null; S.draft = null; renderCatalog(); renderForm(); break;
      case 'save': saveItem(); break;
      case 'clear-catalog': {
        const n = state.items.length;
        if (!n) { toast('The catalog is already empty.'); break; }
        const r = await modal({
          title: 'Clear the entire item catalog?',
          body: `<p>This deletes all <b>${n}</b> items so you can start over. Existing take-offs keep their measurements, but their details will show as <i>not in catalog</i> until items with the same codes are added back.</p>
            <p class="muted" style="font-size:12.5px">A copy of the current catalog is saved in the server's data/backups folder first.</p>
            <div class="field"><label>Type CLEAR to confirm</label><input class="input mono" name="confirm" autocomplete="off" required></div>`,
          submitLabel: 'Clear catalog',
        });
        if (!r) break;
        if (String(r.confirm).trim().toUpperCase() !== 'CLEAR') { toast('Not cleared — type CLEAR to confirm.', true); break; }
        try {
          const res = await api('/api/items?confirm=CLEAR', { method: 'DELETE' });
          await reloadItems();
          S.editing = null; S.draft = null; S.cat = 'All'; S.page = 0;
          renderCatalog(); renderForm();
          toast(`${res.removed} items removed. Backup: ${res.backup}`);
        } catch (err) { toast(err.message, true); }
        break;
      }
      case 'icon-pick': pickFile('.svg,image/svg+xml', async f => {
        if (!/\.svg$/i.test(f.name) && f.type !== 'image/svg+xml') throw new Error('Icons must be SVG files.');
        if (f.size > 512 * 1024) throw new Error('SVG icon is too large (max 512 KB).');
        const text = await f.text();
        if (!/<svg[\s>]/i.test(text)) throw new Error('That file is not a valid SVG.');
        S.draft = readForm();
        if (S.draft.id) {
          const saved = await api(`/api/items/${S.draft.id}/icon`, { method: 'POST', body: text, headers: { 'content-type': 'image/svg+xml' } });
          S.draft.icon = saved.icon;
          await reloadItems();
          renderCatalog();
          toast('Icon uploaded');
        } else {
          S.pendingIcon = { text, url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text) };
        }
        renderForm();
      }); break;
      case 'icon-remove': {
        S.draft = readForm();
        if (S.pendingIcon) S.pendingIcon = null;
        else if (S.draft.id && S.draft.icon) {
          try { await api(`/api/items/${S.draft.id}/icon`, { method: 'DELETE' }); } catch (err) { toast(err.message, true); break; }
          delete S.draft.icon;
          await reloadItems();
          renderCatalog();
        }
        renderForm();
        break;
      }
      case 'dup': { const d = readForm(); delete d.id; delete d.icon; S.pendingIcon = null; d.code += ' (copy)'; S.editing = null; S.draft = d; renderCatalog(); renderForm(); break; }
      case 'delete': {
        if (!(await confirmDialog('Delete item?', `Delete "${S.draft.code}" from the catalog? Items used in a take-off can't be deleted — mark them inactive instead.`))) return;
        try { await api(`/api/items/${S.draft.id}`, { method: 'DELETE' }); await reloadItems(); S.draft = null; S.editing = null; render(); toast('Item deleted'); }
        catch (err) { toast(err.message, true); }
        break;
      }
      case 'import-csv': pickFile('.csv', async f => {
        const res = await api('/api/items/import-csv', { method: 'POST', body: await f.text(), headers: { 'content-type': 'text/csv' } });
        await reloadItems(); render();
        toast(`Imported: ${res.created} new, ${res.updated} updated${res.errors.length ? `, ${res.errors.length} errors` : ''}`, !!res.errors.length);
      }); break;
      case 'import-xlsx': pickFile('.xlsx,.xlsm', async f => {
        toast('Reading workbook…');
        const res = await api('/api/items/import-workbook', { method: 'POST', body: await f.arrayBuffer(), headers: { 'content-type': 'application/octet-stream' } });
        await reloadItems(); render();
        toast(`ITEMS tab: ${res.created} new items, ${res.updated} updated${res.errors.length ? `, ${res.errors.length} errors` : ''}`, !!res.errors.length);
      }); break;
      case 'save-settings': saveCompany(); break;
      case 'save-imagery':
        try {
          state.settings = await api('/api/settings', { method: 'PUT', body: { imagery: { ...state.settings.imagery, googleApiKey: $('#g-key').value.trim(), mapboxToken: $('#mb-key').value.trim(), esriApiKey: $('#e-key').value.trim() } } });
          toast('Imagery settings saved');
        } catch (err) { toast(err.message, true); }
        break;
      case 'add-co-layer': addCompanyLayer(); break;
      case 'restore':
        pickFile('.zip', async f => {
          if (!(await confirmDialog('Restore this backup?', `Everything on this server is replaced with ${f.name}. Everyone may need to sign in again.`, 'Restore'))) return;
          toast(`Uploading ${f.name} (${(f.size / 1048576).toFixed(1)} MB)…`);
          const r = await api('/api/admin/restore', { method: 'POST', body: await f.arrayBuffer(), headers: { 'content-type': 'application/zip' } });
          toast(`Restored ${r.projects} projects and ${r.files} files. Reloading…`);
          setTimeout(() => location.reload(), 1500);
        });
        break;
      case 'wo-tpl-upload':
        pickFile('.xlsx', async f => {
          await api('/api/work-order-template', { method: 'POST', body: await f.arrayBuffer(), headers: { 'content-type': 'application/octet-stream' } });
          toast('Work order template updated'); refreshTemplateState();
        });
        break;
      case 'wo-tpl-reset':
        if (await confirmDialog('Use the built-in template?', 'The uploaded work order template is removed and the built-in 2026 master is used again.', 'Use built-in')) {
          try { await api('/api/work-order-template', { method: 'DELETE' }); refreshTemplateState(); } catch (err) { toast(err.message, true); }
        }
        break;
      case 'add-user': {
        const logs = state.settings.quoteNumbering?.estimators || [];
        const r = await modal({ title: 'Add user', body: `<div class="row"><div class="field"><label>Username</label><input class="input mono" name="username" required placeholder="e.g. ca"></div>
          <div class="field"><label>Quote log</label><select class="input" name="initials"><option value="">—</option>${logs.map(l => `<option>${esc(l.initials)}</option>`).join('')}</select></div></div>
          <div class="field"><label>Name</label><input class="input" name="name"></div>
          <div class="field"><label>Role</label><select class="input" name="role"><option value="estimator">Estimator</option><option value="office">Office (Jobs and quote logs only)</option><option value="admin">Administrator</option></select></div>
          <p class="muted" style="margin:0;font-size:12px">The password starts as <span class="mono">password</span>.</p>`, submitLabel: 'Add user' });
        if (!r) break;
        delete r.__form;
        try { await api('/api/users', { method: 'POST', body: r }); renderUsers(); } catch (err) { toast(err.message, true); }
        break;
      }
    }
  });

  function pickFile(accept, fn) {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = accept;
    inp.onchange = async () => { if (inp.files[0]) { try { await fn(inp.files[0]); } catch (err) { toast(err.message, true); } } };
    inp.click();
  }
}

async function ensureUnlocked() {
  if (state.me?.role !== 'admin') {
    location.hash = '#/projects';
    throw new Error('Only administrators can open Admin.');
  }
}
