import { api, state, esc, toast, icon } from '../core.js';
import { fmtMoney } from '../estimate.js';

const fmtDate = d => (d ? new Date(d.length === 10 ? d + 'T00:00' : d).toLocaleDateString() : '—');

/** Quote Log: every estimator can view every log; only the owner (or an administrator) can edit it. */
export async function renderQuoteLog(root, initials) {
  let data = await api('/api/quote-logs');
  const me = state.me;
  const admin = me.role === 'admin';
  let current = (initials || me.initials || data.logs[0]?.initials || '').toUpperCase();
  if (!data.logs.some(l => l.initials === current)) current = data.logs[0]?.initials || '';

  root.innerHTML = `<div class="page"><div class="page-inner" id="ql"></div></div>`;
  const $ = s => root.querySelector(s);

  let filter = '';
  const sheetStatus = r => {
    const listed = String(r.listed || '').trim().toUpperCase(), note = String(r.notes || '').toLowerCase();
    if (listed === 'PCI') return 'Won';
    if (/did ?n.?t bid|no bid/.test(note)) return 'No bid';
    if (listed) return 'Lost';
    return '';
  };
  /** One row per quote number: Stripe-O-Matic projects and spreadsheet rows merged, plus gaps. */
  function rowsFor(log) {
    const sheetRows = log.sheet?.rows || [];
    const map = new Map();
    for (const r of sheetRows) map.set(String(r.quoteNumber), { n: String(r.quoteNumber), s: r });
    for (const p of log.entries) { const k = String(p.quoteNumber); map.set(k, { ...(map.get(k) || { n: k }), p }); }
    const merged = [...map.values()].map(x => {
      const { p, s: r } = x;
      const amount = p && p.total > 0 ? p.total : (r?.amount ?? (p ? p.total : null));
      return { ...x, amount, date: p?.bidDate || r?.date || null, status: p ? (p.status || 'Draft') : sheetStatus(r || {}), won: p?.status === 'Won' || String(r?.listed || '').trim().toUpperCase() === 'PCI' };
    });
    const q = filter.trim().toLowerCase();
    if (q) {
      return merged.filter(x => `${x.n} ${x.p?.agency || ''} ${x.p?.title || ''} ${x.s?.job || ''} ${x.s?.lowBidder || ''} ${x.s?.listed || ''} ${x.s?.notes || ''} ${x.status}`.toLowerCase().includes(q))
        .sort((a, b) => b.n.localeCompare(a.n, undefined, { numeric: true }));
    }
    const byNum = new Map(merged.map(x => [Number(x.n), x]));
    const nums = [...byNum.keys()].filter(Number.isFinite);
    const rows = [];
    if (data.mode === 'perEstimator' && nums.length) {
      const lo = Math.min(...nums), hi = Math.max(Math.max(...nums), (Number(log.next) || 0) - 1);
      let gapStart = null;
      for (let n = hi; n >= lo; n--) {
        if (byNum.has(n)) { if (gapStart !== null) { rows.push({ gap: [n + 1, gapStart] }); gapStart = null; } rows.push(byNum.get(n)); }
        else if (gapStart === null) gapStart = n;
      }
      if (gapStart !== null) rows.push({ gap: [lo, gapStart] });
      merged.filter(x => !Number.isFinite(Number(x.n))).forEach(x => rows.push(x));
    } else rows.push(...merged.sort((a, b) => b.n.localeCompare(a.n, undefined, { numeric: true })));
    rows.all = merged;
    return rows;
  }

  const pill = st => st ? `<span class="pill ${st === 'Won' ? 'ok' : st === 'Lost' || st === 'No bid' ? 'off' : 'warn'}">${esc(st)}</span>` : '<span class="muted">—</span>';
  const money = v => (v === null || v === undefined || v === '' ? '—' : fmtMoney(v, 0));
  function rowHtml(r) {
    if (r.gap) {
      const n = r.gap[1] - r.gap[0] + 1;
      return `<tr><td class="mono muted">${r.gap[0] === r.gap[1] ? r.gap[0] : `${r.gap[0]}–${r.gap[1]}`}</td><td colspan="9" class="muted" style="font-size:12px;font-style:italic">${n === 1 ? 'Not in Stripe-O-Matic or the spreadsheet' : `${n.toLocaleString()} numbers not in Stripe-O-Matic or the spreadsheet`} — skipped or deleted</td></tr>`;
    }
    const { p, s: x } = r;
    const diff = p && x && x.amount != null && p.total > 0 && Math.abs(x.amount - p.total) >= 1;
    return `<tr class="${p ? 'clickable' : ''}" ${p ? `data-open="${p.id}"` : ''}>
      <td class="mono"><b style="font-weight:600">${esc(r.n)}</b></td>
      <td class="mono" style="white-space:nowrap">${fmtDate(r.date)}</td>
      <td class="item-cell">${p ? `<b>${esc(String(p.agency || '—').replace(/\*+/g, ''))}</b><div class="spec">${esc(p.title || '')}${x?.job ? ` · <span title="Spreadsheet: ${esc(x.job)}">xlsx</span>` : ''}</div>` : `${esc(x.job || '—')}<div class="spec"><span class="src-xl">EXCEL</span>${x.estimator ? ' ' + esc(x.estimator) : ''}</div>`}</td>
      <td class="num" ${diff ? `title="Spreadsheet amount ${fmtMoney(x.amount, 0)}"` : ''}>${money(r.amount)}${diff ? ' <span class="warn-dot">•</span>' : ''}</td>
      <td>${esc(x?.lowBidder || '')}</td>
      <td>${esc(x?.listed || '')}</td>
      <td class="num">${x?.subBid != null ? fmtMoney(x.subBid, 0) : ''}</td>
      <td class="muted" style="font-size:12px;max-width:180px;overflow:hidden;text-overflow:ellipsis" title="${esc(x?.notes || '')}">${esc(x?.notes || '')}</td>
      <td>${pill(r.status)}</td>
      <td style="white-space:nowrap;text-align:right">${p ? `<a class="btn sm" href="#/quote/${p.id}">${icon('file')} Quote</a>` : ''}</td></tr>`;
  }

  function render() {
    const log = data.logs.find(l => l.initials === current) || data.logs[0];
    const canEdit = admin || (data.mode === 'perEstimator' && log && log.initials === me.initials);
    const per = data.mode === 'perEstimator';
    const rows = log ? rowsFor(log) : [];
    const all = rows.all || [];
    const won = all.filter(r => r.won);
    const sum = arr => arr.reduce((t, r) => t + (Number(r.amount) || 0), 0);
    const nextOk = !per || !log?.next || (String(log.next).length === Number(log.digits) && String(log.next).startsWith(String(log.prefix)));
    const sh = log?.sheet;
    $('#ql').innerHTML = `
      <div class="breadcrumb"><span>Estimating</span>/<b>Quote Log</b></div>
      <div class="page-head"><div><h1>Quote Log</h1><p>${per ? 'Every estimator\'s log is visible to everyone. You can edit only your own' + (admin ? ' — as an administrator you can edit all of them.' : '.') : 'One company-wide log.'}</p></div>
        <div class="actions">
          ${log ? `<a class="btn" href="/api/quote-logs/${encodeURIComponent(log.initials || '_')}/export.xlsx">${icon('download')} Download Excel</a>` : ''}
          ${log && canEdit && me.role !== 'office' ? `<button class="btn primary" data-act="upload">${icon('upload')} Upload Excel log</button>` : ''}
          ${admin ? `<a class="btn" href="#/admin/company">${icon('settings')} Numbering settings</a>` : ''}</div></div>
      ${per ? `<div class="seg" style="margin-bottom:18px">${data.logs.map(l => `<button data-log="${esc(l.initials)}" class="${l.initials === current ? 'on' : ''}">${esc(l.initials)}${l.initials === me.initials ? ' (you)' : ''}<span class="count">${new Set([...l.entries.map(e => String(e.quoteNumber)), ...(l.sheet?.rows || []).map(r => String(r.quoteNumber))]).size}</span></button>`).join('')}</div>` : ''}
      ${log ? `
      <div class="card" style="padding:18px 20px;margin-bottom:16px">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
          <b style="font-size:15px">${per ? `${esc(log.initials)} — ${esc(log.name || 'No name set')}` : 'Company log'}</b>
          ${canEdit ? '<span class="pill ok">You can edit this log</span>' : '<span class="pill off">View only</span>'}</div>
        <div class="row" style="flex-wrap:wrap">
          ${per ? `
          <div class="field"><label>Name (prints on quotes)</label><input class="input" data-lf="name" value="${esc(log.name || '')}" ${canEdit ? '' : 'disabled'}></div>
          <div class="field"><label>Email</label><input class="input" data-lf="email" value="${esc(log.email || '')}" ${canEdit ? '' : 'disabled'}></div>
          <div class="field"><label>Phone / ext.</label><input class="input" data-lf="phone" value="${esc(log.phone || '')}" ${canEdit ? '' : 'disabled'}></div>
          <div class="field" style="flex:.45"><label>1st digit</label><input class="input mono" data-lf="prefix" value="${esc(log.prefix)}" ${admin ? '' : 'disabled'}></div>
          <div class="field" style="flex:.45"><label>Digits</label><input class="input mono" type="number" data-lf="digits" value="${esc(log.digits)}" ${admin ? '' : 'disabled'}></div>` : ''}
          <div class="field" style="flex:.7"><label>Next quote #</label><input class="input mono" type="number" data-lf="next" value="${esc(log.next ?? '')}" ${canEdit ? '' : 'disabled'} style="${nextOk ? '' : 'border-color:var(--danger)'}" title="${nextOk ? '' : `Should be ${log.digits} digits starting with ${log.prefix}`}"></div>
        </div>
        ${canEdit ? `<div style="display:flex;gap:10px;align-items:center;margin-top:12px"><button class="btn primary sm" data-act="save-log">Save log</button><span class="muted" style="font-size:12px">New projects take the next unused number; numbers already used by a project or the spreadsheet are skipped.</span></div>` : ''}
        <div class="ql-sync">${icon('file')} ${sh ? `Spreadsheet synced: <b>${esc(sh.fileName || sh.sheetName || 'workbook')}</b> · ${sh.rows.length} rows · ${new Date(sh.importedAt).toLocaleString()} by ${esc(sh.importedBy || '?')}` : 'No spreadsheet uploaded yet — <b>Upload Excel log</b> brings in the quotes you logged in Excel.'}</div>
      </div>
      <div class="stats">
        <div class="card stat"><div class="n">${String(all.length).padStart(2, '0')}</div><div class="l">Quotes issued</div></div>
        <div class="card stat"><div class="n">${fmtMoney(sum(all), 0)}</div><div class="l">Total quoted</div></div>
        <div class="card stat"><div class="n">${String(won.length).padStart(2, '0')}</div><div class="l">Won</div></div>
        <div class="card stat"><div class="n">${fmtMoney(sum(won), 0)}</div><div class="l">Won value</div></div>
      </div>
      <div class="card">
        <div style="padding:10px 12px;border-bottom:1px solid var(--line);display:flex;gap:10px;align-items:center">
          <div class="search-box" style="max-width:340px">${icon('search')}<input id="ql-q" placeholder="Filter job, bidder, listed company, notes" value="${esc(filter)}"></div>
          <span class="muted" style="font-size:12px">${filter ? `${rows.length} match${rows.length === 1 ? '' : 'es'}` : ''}</span></div>
        <table class="grid ql-grid"><thead><tr><th>QUOTE #</th><th>DATE</th><th>JOB / CUSTOMER</th><th class="num">AMOUNT</th><th>LOW BIDDER</th><th>LISTED</th><th class="num">SUB BID</th><th>NOTES</th><th>STATUS</th><th></th></tr></thead><tbody>
        ${rows.length ? rows.map(rowHtml).join('') : `<tr><td colspan="10"><div class="empty"><h3>${filter ? 'No matches' : 'No quotes in this log yet'}</h3>${canEdit && !filter ? 'Projects you create take their numbers from here, or upload your Excel log.' : ''}</div></td></tr>`}
        </tbody></table>
      </div>
      ${data.other?.length ? `<div class="card" style="margin-top:16px"><div style="padding:14px 16px"><b>Not in any log</b> <span class="muted" style="font-size:12px">— quote numbers that don't match an estimator's digit pattern</span></div>
        <table class="grid"><tbody>${data.other.map(r => `<tr class="clickable" data-open="${r.id}"><td class="mono">${esc(r.quoteNumber)}</td><td>${esc(r.agency)}</td><td class="muted">${esc(r.title)}</td><td class="num">${fmtMoney(r.total, 0)}</td></tr>`).join('')}</tbody></table></div>` : ''}
      ` : '<div class="empty"><h3>No quote logs set up</h3></div>'}`;
  }

  function upload() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.xlsx,.xlsm';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      toast(`Reading ${f.name}…`);
      try {
        const r = await api(`/api/quote-logs/${encodeURIComponent(current || '_')}/import?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: await f.arrayBuffer(), headers: { 'content-type': 'application/octet-stream' } });
        data = r.logs;
        state.settings = await api('/api/settings');
        toast(`${r.rows} quotes read — ${r.added} new, ${r.changed} changed, ${r.removed} removed; ${r.matched} match Stripe-O-Matic projects.${r.nextBumpedTo ? ` Next quote # moved to ${r.nextBumpedTo}.` : ''}`);
        render();
      } catch (e) { toast(e.message, true); }
    };
    inp.click();
  }
  render();

  root.addEventListener('input', e => {
    if (e.target.id !== 'ql-q') return;
    filter = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const q = root.querySelector('#ql-q'); q.focus(); q.setSelectionRange(pos, pos);
  });
  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-log],[data-act],[data-open]');
    if (!t || e.target.closest('a')) return;
    if (t.dataset.log) { current = t.dataset.log; history.replaceState(null, '', `#/logs/${current}`); render(); return; }
    if (t.dataset.open) { location.hash = `#/quote/${t.dataset.open}`; return; }
    if (t.dataset.act === 'upload') { upload(); return; }
    if (t.dataset.act === 'save-log') {
      const body = {};
      root.querySelectorAll('[data-lf]:not([disabled])').forEach(i => (body[i.dataset.lf] = i.type === 'number' ? Number(i.value) : i.value));
      try {
        data = await api(`/api/quote-logs/${encodeURIComponent(current || '_')}`, { method: 'PUT', body });
        state.settings = await api('/api/settings');
        toast('Quote log saved');
        render();
      } catch (err) { toast(err.message, true); }
    }
  });
}
