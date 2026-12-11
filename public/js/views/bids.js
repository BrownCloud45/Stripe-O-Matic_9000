// Bid Schedule — the company's shared list of bid due dates, meetings and results (home page).
import { api, state, esc, toast, modal, icon, confirmDialog } from '../core.js';
import { fmtMoney } from '../estimate.js';

// Same colors as the estimating workbook
export const PM_COLORS = { JV: ['#ff0000', '#fff'], FV: ['#0000ff', '#fff'], KR: ['#800080', '#fff'], EG: ['#00b050', '#fff'], GJ: ['#ffa500', '#111'], CA: ['#00ffff', '#111'], TE: ['#6b7280', '#fff'] };
export const pmChip = pm => {
  const [bg, fg] = PM_COLORS[pm] || ['#d9dedb', '#111'];
  return `<span class="pm-chip" style="background:${bg};color:${fg}">${esc(pm || '—')}</span>`;
};
const DAY_COLORS = ['#ffff00', '#1dc4ff', '#70ad47', '#cc66ff', '#ff6600', '#d9dedb', '#d9dedb']; // Mon..Sun
const HIGHLIGHTS = [['', 'None'], ['#ff0000', 'Red'], ['#ffff00', 'Yellow'], ['#92d050', 'Green'], ['#f3f3f3', 'Grey'], ['#9dc3e6', 'Blue']];
const WEEKDAYS = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'];

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const dObj = s => new Date(s + 'T00:00');
export const fmtTime = t => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
const money0 = v => (v === null || v === undefined || v === '' ? '' : typeof v === 'number' ? fmtMoney(v, 0) : esc(v));
const isPci = s => String(s || '').trim().toUpperCase() === 'PCI';
const ss = (k, v) => { try { if (v === undefined) return JSON.parse(sessionStorage.getItem('bids.' + k)); sessionStorage.setItem('bids.' + k, JSON.stringify(v)); } catch { return null; } };

export async function renderBids(root) {
  let rows = await api('/api/bids');
  const me = state.me || {};
  const admin = me.role === 'admin', office = me.role === 'office';
  const ests = (state.settings.quoteNumbering?.estimators || []).map(e => e.initials);
  const S = { tab: ss('tab') || 'schedule', range: ss('range') || 'all', pms: new Set(ss('pms') || []), q: '', kind: ss('kind') || 'all' };

  root.innerHTML = `<div class="page bids-page"><div class="page-inner wide">
    <div class="page-head">
      <div><h1>Bid Schedule</h1><p>Every bid due date, job walk and result. Click a job description to open or start its quote.</p></div>
      <div class="actions">
        ${admin ? `<button class="btn" data-act="import">${icon('upload')} Import Excel</button>` : ''}
        <a class="btn" href="#/calendar">${icon('calendar')} My calendar</a>
        <button class="btn primary" data-act="add">${icon('plus')} Add bid</button>
      </div>
    </div>
    <div class="seg" id="tabs" style="margin-bottom:14px"><button data-tab="schedule">Schedule</button><button data-tab="summary">Summary</button></div>
    <div id="body"></div>
  </div></div>`;
  const $ = s => root.querySelector(s);

  const visible = () => {
    const t = today(), ql = S.q.toLowerCase();
    return rows.filter(r => {
      if (S.pms.size && !S.pms.has(r.pm)) return false;
      if (S.kind === 'bids' && r.kind !== 'bid') return false;
      if (S.kind === 'meetings' && r.kind !== 'meeting') return false;
      if (S.kind === 'prime' && !r.prime) return false;
      if (S.range === 'upcoming' && r.date < t) return false;
      if (S.range === 'past' && r.date >= t) return false;
      if (S.range === 'results' && !(r.date < t && r.kind === 'bid' && (r.pciQuote || r.project) && !r.lowBidder)) return false;
      if (ql && !`${r.description} ${r.agency} ${r.pm} ${r.resource} ${r.notes} ${r.lowBidder} ${r.lowSub} ${r.project?.quoteNumber || ''}`.toLowerCase().includes(ql)) return false;
      return true;
    });
  };

  function renderTabs() {
    root.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === S.tab));
  }

  // ---------------------------------------------------------------- schedule
  function renderSchedule(scrollToday = false) {
    const list = visible();
    const t = today();
    const allPms = [...new Set([...ests, ...rows.map(r => r.pm).filter(Boolean)])];
    const cnt = (f) => rows.filter(f).length;
    let html = `<div class="card bids-card">
      <div class="toolbar bids-toolbar">
        <div class="seg">${[['all', 'All'], ['upcoming', 'Upcoming'], ['past', 'Past'], ['results', 'Results needed']].map(([k, l]) => `<button data-range="${k}" class="${S.range === k ? 'on' : ''}">${l}${k === 'results' ? `<span class="count">${cnt(r => r.date < t && r.kind === 'bid' && (r.pciQuote || r.project) && !r.lowBidder)}</span>` : ''}</button>`).join('')}</div>
        <div class="pm-filter">${allPms.map(p => `<button data-pm="${esc(p)}" class="${S.pms.has(p) ? 'on' : ''}" title="Show only ${esc(p)}">${pmChip(p)}</button>`).join('')}
          ${me.initials ? `<button data-mine class="mine ${S.pms.size === 1 && S.pms.has(me.initials) ? 'on' : ''}">Mine</button>` : ''}
          ${S.pms.size ? '<button data-pmclear class="mine">All PMs</button>' : ''}</div>
        <select class="input" id="kind" style="width:auto;height:32px"><option value="all">Bids &amp; meetings</option><option value="bids" ${S.kind === 'bids' ? 'selected' : ''}>Bids only</option><option value="meetings" ${S.kind === 'meetings' ? 'selected' : ''}>Meetings only</option><option value="prime" ${S.kind === 'prime' ? 'selected' : ''}>Prime bids</option></select>
        <div class="search-box">${icon('search')}<input id="q" placeholder="Search job, agency, notes, bidder" value="${esc(S.q)}"></div>
        <button class="btn sm" data-act="today">${icon('calendar')} Today</button>
      </div>
      <div class="bids-scroll" id="scroll"><table class="bids"><thead><tr>
        <th class="c-time">TIME</th><th class="c-pm">PM</th><th class="c-prime" title="PCI is bidding this job as the prime contractor">PRIME</th><th class="c-desc">JOB DESCRIPTION</th><th class="c-agency">AGENCY</th><th class="c-res">RESOURCE</th><th class="c-type" title="Delivery: E = electronic, P = paper">TYPE</th>
        <th class="c-num">ENG. ESTIMATE</th><th class="c-num">PCI QUOTE</th><th class="c-bidder">LOW BIDDER</th><th class="c-bidder">LOW SUB</th><th class="c-num">LOW SUB QUOTE</th><th class="c-notes">NOTES</th><th class="c-act"></th></tr></thead><tbody>`;
    let lastDate = null, todayMarked = false;
    for (const r of list) {
      if (r.date !== lastDate) {
        const d = dObj(r.date), wd = d.getDay();
        const isToday = r.date === t;
        const anchor = !todayMarked && r.date >= t;
        if (anchor) todayMarked = true;
        html += `<tr class="day-row ${isToday ? 'is-today' : ''} ${r.date < t ? 'past' : ''}" ${anchor ? 'id="today-anchor"' : ''}><td colspan="14"><span class="day-band" style="background:${DAY_COLORS[(wd + 6) % 7]}"></span><b>${WEEKDAYS[wd]}</b> <span class="mono">${d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>${isToday ? ' <span class="pill ok">TODAY</span>' : ''}</td></tr>`;
        lastDate = r.date;
      }
      const pci = r.pciQuote ?? null;
      html += `<tr class="bid-row ${r.kind === 'meeting' ? 'meeting' : ''} ${r.date < t ? 'past' : ''}" data-id="${r.id}" ${r.highlight ? `style="--hl:${r.highlight}"` : ''}>
        <td class="c-time mono" data-f="time">${esc(fmtTime(r.time))}</td>
        <td class="c-pm" data-f="pm">${pmChip(r.pm)}</td>
        <td class="c-prime">${r.kind === 'meeting' ? '' : `<input type="checkbox" class="prime-box" data-prime="${r.id}" ${r.prime ? 'checked' : ''} title="PCI bidding as prime">`}</td>
        <td class="c-desc">${r.project ? `<span class="q-chip" title="Quote #${esc(r.project.quoteNumber)} · ${esc(r.project.status || '')}">#${esc(r.project.quoteNumber)}</span>` : ''}<a class="desc-link" data-open="${r.id}" href="#" title="${r.kind === 'meeting' ? 'Meeting' : r.project ? 'Open quote #' + esc(r.project.quoteNumber) : 'Start a quote for this bid'}">${esc(r.description)}</a></td>
        <td class="c-agency" data-f="agency">${esc(r.agency)}</td>
        <td class="c-res" data-f="resource">${esc(r.resource)}</td>
        <td class="c-type" data-f="type">${esc(r.type)}</td>
        <td class="c-num" data-f="engEstimate">${money0(r.engEstimate)}</td>
        <td class="c-num" data-f="pciQuote">${pci !== null ? money0(pci) : r.project?.total ? `<span class="from-quote" title="From quote #${esc(r.project.quoteNumber)}">${money0(r.project.total)}</span>` : ''}</td>
        <td class="c-bidder ${isPci(r.lowBidder) ? 'pci' : ''}" data-f="lowBidder">${esc(r.lowBidder)}</td>
        <td class="c-bidder ${isPci(r.lowSub) ? 'pci' : ''}" data-f="lowSub">${esc(r.lowSub)}</td>
        <td class="c-num" data-f="lowSubQuote">${money0(r.lowSubQuote)}</td>
        <td class="c-notes" data-f="notes" title="${esc(r.notes)}">${esc(r.notes)}</td>
        <td class="c-act"><button class="icon-btn" data-edit="${r.id}" title="Edit row">${icon('edit')}</button></td></tr>`;
    }
    if (!todayMarked) html += '<tr id="today-anchor"><td colspan="14"></td></tr>';
    html += `</tbody></table>${list.length ? '' : `<div class="empty"><h3>${rows.length ? 'Nothing matches' : 'No bids yet'}</h3>${rows.length ? 'Change the filters above.' : admin ? 'Add a bid, or Import Excel to bring in your bid schedule workbook.' : 'Add the first bid.'}</div>`}</div>
      <div class="bids-foot muted">${list.filter(r => r.kind === 'bid').length} bids · ${list.filter(r => r.kind === 'meeting').length} meetings shown · click a cell to edit it</div></div>`;
    $('#body').innerHTML = html;
    if (scrollToday) jumpToday(false);
  }
  function jumpToday(smooth = true) {
    const a = root.querySelector('#today-anchor'), sc = root.querySelector('#scroll');
    if (a && sc) sc.scrollTo({ top: Math.max(0, a.offsetTop - 40), behavior: smooth ? 'smooth' : 'auto' });
  }

  // ---------------------------------------------------------------- summary
  function renderSummary() {
    const years = [...new Set(rows.map(r => r.date.slice(0, 4)))].sort().reverse();
    const yr = S.year && years.includes(S.year) ? S.year : years[0] || String(new Date().getFullYear());
    const yrRows = rows.filter(r => r.date.startsWith(yr) && r.kind === 'bid');
    const pms = [...new Set([...ests, ...yrRows.map(r => r.pm).filter(Boolean)])];
    const val = r => r.pciQuote ?? r.project?.total ?? 0;
    const stat = pm => {
      const mine = yrRows.filter(r => r.pm === pm);
      const quoted = mine.filter(r => val(r) > 0);
      const prime = mine.filter(r => isPci(r.lowBidder)), sub = mine.filter(r => isPci(r.lowSub));
      const sum = a => a.reduce((t, r) => t + val(r), 0);
      return { pm, asPrime: mine.filter(r => r.prime).length, n: quoted.length, prime: prime.length, sub: sub.length, won: prime.length + sub.length, value: sum(quoted), primeV: sum(prime), subV: sum(sub) };
    };
    const st = pms.map(stat).filter(s => s.n || ests.includes(s.pm));
    const tot = st.reduce((a, s) => ({ asPrime: a.asPrime + s.asPrime, n: a.n + s.n, prime: a.prime + s.prime, sub: a.sub + s.sub, won: a.won + s.won, value: a.value + s.value, primeV: a.primeV + s.primeV, subV: a.subV + s.subV }), { asPrime: 0, n: 0, prime: 0, sub: 0, won: 0, value: 0, primeV: 0, subV: 0 });
    const pct = (a, b) => (b ? (100 * a / b).toFixed(1) + '%' : '—');
    const tally = key => {
      const m = new Map();
      for (const r of yrRows) { const k = String(r[key] || '').trim().toUpperCase(); if (k && k !== 'N/A') m.set(k, (m.get(k) || 0) + 1); }
      return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15);
    };
    const prime = tally('lowBidder'), subs = tally('lowSub');
    $('#body').innerHTML = `
      <div class="toolbar" style="padding:0 0 12px;gap:8px"><span class="muted">Year</span><div class="seg">${years.map(y => `<button data-year="${y}" class="${y === yr ? 'on' : ''}">${y}</button>`).join('')}</div></div>
      <div class="stats">${[['Bids quoted', tot.n], ['Won as prime', tot.prime], ['Won as sub', tot.sub], ['Win ratio', pct(tot.won, tot.n)], ['Value won', fmtMoney(tot.primeV + tot.subV, 0)]].map(([l, n]) => `<div class="card stat"><div class="n">${n}</div><div class="l">${l}</div></div>`).join('')}</div>
      <div class="card"><table class="grid"><thead><tr><th>PM</th><th class="num">BIDS QUOTED</th><th class="num">AS PRIME</th><th class="num">WON PRIME</th><th class="num">WON SUB</th><th class="num">TOTAL WON</th><th class="num">WIN RATIO</th><th class="num">VALUE QUOTED</th><th class="num">VALUE WON</th><th class="num">WIN RATIO ($)</th></tr></thead><tbody>
        ${st.map(s => `<tr><td>${pmChip(s.pm)}</td><td class="num">${s.n}</td><td class="num">${s.asPrime}</td><td class="num">${s.prime}</td><td class="num">${s.sub}</td><td class="num"><b>${s.won}</b></td><td class="num">${pct(s.won, s.n)}</td><td class="num">${fmtMoney(s.value, 0)}</td><td class="num">${fmtMoney(s.primeV + s.subV, 0)}</td><td class="num">${pct(s.primeV + s.subV, s.value)}</td></tr>`).join('')}
        <tr class="tot"><td><b>TOTAL</b></td><td class="num"><b>${tot.n}</b></td><td class="num"><b>${tot.asPrime}</b></td><td class="num"><b>${tot.prime}</b></td><td class="num"><b>${tot.sub}</b></td><td class="num"><b>${tot.won}</b></td><td class="num"><b>${pct(tot.won, tot.n)}</b></td><td class="num"><b>${fmtMoney(tot.value, 0)}</b></td><td class="num"><b>${fmtMoney(tot.primeV + tot.subV, 0)}</b></td><td class="num"><b>${pct(tot.primeV + tot.subV, tot.value)}</b></td></tr>
      </tbody></table></div>
      <p class="muted" style="font-size:12px;margin:8px 2px 18px">Bids quoted = rows with a PCI quote (typed in, or from the linked quote). Won = PCI is the low bidder (prime) or the low sub.</p>
      <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        ${[['Low bidders (primes)', prime], ['Low subs (competitors)', subs]].map(([h, t]) => `<div class="card"><div style="padding:14px 16px 4px"><b>${h}</b></div><table class="grid"><tbody>${t.map(([k, n]) => `<tr><td class="${isPci(k) ? 'pci-cell' : ''}">${esc(k)}</td><td class="num">${n}</td></tr>`).join('') || '<tr><td class="muted">No results entered yet.</td></tr>'}</tbody></table></div>`).join('')}
      </div>`;
  }

  const render = (scrollToday = false) => { renderTabs(); if (S.tab === 'summary') renderSummary(); else renderSchedule(scrollToday); };
  render(true);

  // ---------------------------------------------------------------- editing
  const replaceRow = r => { const i = rows.findIndex(x => x.id === r.id); if (i >= 0) rows[i] = r; else rows.push(r); rows.sort((a, b) => a.date.localeCompare(b.date) || (a.time || '99').localeCompare(b.time || '99')); };
  async function saveField(id, field, value) {
    try {
      const r = await api(`/api/bids/${id}`, { method: 'PUT', body: { [field]: value } });
      replaceRow(r);
    } catch (e) { toast(e.message, true); }
    const sc = root.querySelector('#scroll'), top = sc?.scrollTop;
    render();
    const sc2 = root.querySelector('#scroll'); if (sc2) sc2.scrollTop = top;
  }
  function inlineEdit(td) {
    const tr = td.closest('tr'), r = rows.find(x => x.id === tr.dataset.id), f = td.dataset.f;
    if (!r || td.querySelector('input,select')) return;
    const v = r[f] ?? '';
    let html;
    if (f === 'pm') html = `<select class="cell-input">${['', ...new Set([...ests, r.pm].filter(Boolean))].map(p => `<option ${p === r.pm ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
    else if (f === 'time') html = `<input class="cell-input" type="time" value="${esc(v)}">`;
    else html = `<input class="cell-input ${['engEstimate', 'pciQuote', 'lowSubQuote'].includes(f) ? 'num' : ''}" value="${esc(v)}" ${['engEstimate', 'pciQuote'].includes(f) ? 'inputmode="decimal"' : ''}>`;
    td.innerHTML = html;
    const inp = td.firstElementChild;
    inp.focus(); inp.select?.();
    let done = false;
    const finish = save => {
      if (done) return; done = true;
      const nv = inp.value;
      if (save && String(nv) !== String(v)) saveField(r.id, f, nv);
      else render();
    };
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); finish(true); } if (e.key === 'Escape') finish(false); });
    inp.addEventListener('blur', () => finish(true));
    if (f === 'pm') inp.addEventListener('change', () => finish(true));
  }

  function bidForm(r = {}) {
    const d = r.date || today();
    return `<div class="grid2" style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
      <div class="field"><label>Date</label><input class="input" type="date" name="date" value="${esc(d)}" required></div>
      <div class="field"><label>Time</label><input class="input" type="time" name="time" value="${esc(r.time || '14:00')}"></div>
      <div class="field"><label>PM</label><select class="input" name="pm"><option value="">—</option>${[...new Set([...ests, r.pm].filter(Boolean))].map(p => `<option ${p === (r.pm ?? me.initials) ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>Job description</label><textarea class="input" name="description" rows="2" required>${esc(r.description || '')}</textarea></div>
    <div class="grid2" style="display:grid;grid-template-columns:2fr 1fr 70px;gap:12px">
      <div class="field"><label>Agency</label><input class="input" name="agency" value="${esc(r.agency || '')}"></div>
      <div class="field"><label>Resource</label><input class="input" name="resource" value="${esc(r.resource || '')}" list="res-list" placeholder="PLANETBIDS"></div>
      <div class="field"><label>Type</label><input class="input" name="type" value="${esc(r.type || '')}" placeholder="E / P"></div>
    </div>
    <datalist id="res-list">${[...new Set(rows.map(x => x.resource).filter(Boolean))].slice(0, 60).map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <div class="grid2" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <div class="field"><label>Engineer's estimate</label><input class="input mono" name="engEstimate" value="${esc(r.engEstimate ?? '')}"></div>
      <div class="field"><label>PCI quote</label><input class="input mono" name="pciQuote" value="${esc(r.pciQuote ?? '')}" placeholder="${r.project?.total ? 'From quote: ' + Math.round(r.project.total) : ''}"></div>
      <div class="field"><label>Low bidder</label><input class="input" name="lowBidder" value="${esc(r.lowBidder || '')}"></div>
      <div class="field"><label>Low sub</label><input class="input" name="lowSub" value="${esc(r.lowSub || '')}"></div>
      <div class="field"><label>Low sub quote</label><input class="input mono" name="lowSubQuote" value="${esc(r.lowSubQuote ?? '')}"></div>
      <div class="field"><label>Row color</label><select class="input" name="highlight">${HIGHLIGHTS.map(([c, l]) => `<option value="${c}" ${c === (r.highlight || '') ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
    </div>
    <div class="field"><label>Notes</label><textarea class="input" name="notes" rows="2">${esc(r.notes || '')}</textarea></div>
    <div style="display:flex;gap:22px;flex-wrap:wrap"><label class="check"><input type="checkbox" name="prime" ${r.prime ? 'checked' : ''}> Prime — PCI bids this job as the prime contractor</label>
    <label class="check"><input type="checkbox" name="meeting" ${r.kind === 'meeting' ? 'checked' : ''}> Meeting (job walk, pre-bid, Q&amp;A due) — not a bid</label></div>`;
  }
  async function openForm(r = null) {
    const out = await modal({ title: r ? 'Edit bid' : 'Add bid', wide: true, body: bidForm(r || {}) + (r ? '<p style="margin:12px 0 0"><button type="button" class="btn sm danger" data-delbid>' + icon('trash') + ' Delete row</button></p>' : ''), submitLabel: r ? 'Save' : 'Add bid',
      onOpen: (form, close) => form.querySelector('[data-delbid]')?.addEventListener('click', () => close({ __delete: true })) });
    if (!out) return;
    if (out.__delete) {
      if (!(await confirmDialog('Delete this row?', r.description))) return;
      try { await api(`/api/bids/${r.id}`, { method: 'DELETE' }); rows = rows.filter(x => x.id !== r.id); render(); } catch (e) { toast(e.message, true); }
      return;
    }
    const { __form, meeting, ...body } = out;
    body.kind = meeting ? 'meeting' : 'bid';
    try {
      const saved = await api(r ? `/api/bids/${r.id}` : '/api/bids', { method: r ? 'PUT' : 'POST', body });
      replaceRow(saved);
      render();
      const tr = root.querySelector(`tr[data-id="${saved.id}"]`);
      if (tr) { tr.scrollIntoView({ block: 'center' }); tr.classList.add('flash'); }
    } catch (e) { toast(e.message, true); }
  }

  async function openQuote(r) {
    if (r.project) { location.hash = `#/quote/${r.project.id}`; return; }
    if (r.kind === 'meeting') { openForm(r); return; }
    if (office) { toast('Quotes are started by the estimator on the bid.', true); return; }
    if (!admin && r.pm && r.pm !== me.initials) { toast(`This bid belongs to ${r.pm}. Only ${r.pm} or an administrator can start its quote.`, true); return; }
    const pm = me.initials; // the quote is always in the name of whoever starts it
    let qn = '';
    try { qn = (await api(`/api/quote-number/next?estimator=${encodeURIComponent(pm)}`)).quoteNumber; } catch {}
    const ok = await modal({
      title: 'Start a quote',
      body: `<div class="kv-list">
        <div><span>Quote #</span><b class="mono">${esc(qn || '—')}</b><small>next in ${esc(pm)}'s log</small></div>
        <div><span>Agency</span><b>${esc(String(r.agency || '').replace(/\*+/g, '').trim() || '—')}</b></div>
        <div><span>Project</span><b>${esc(r.description)}</b></div>
        <div><span>Bid date</span><b>${esc(dObj(r.date).toLocaleDateString('en-US'))}${r.time ? ' · ' + esc(fmtTime(r.time)) : ''}</b></div>
        <div><span>Estimator</span><b>${pmChip(pm)}</b></div></div>
        <p class="muted" style="font-size:12px;margin:12px 0 0">The bid row links to the new quote, and its total shows in PCI QUOTE.</p>`,
      submitLabel: 'Create quote',
    });
    if (!ok) return;
    try {
      const res = await api(`/api/bids/${r.id}/quote`, { method: 'POST' });
      toast(`Quote #${res.quoteNumber} created`);
      location.hash = `#/quote/${res.projectId}`;
    } catch (e) { toast(e.message, true); }
  }

  async function importExcel() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.xlsx,.xlsm';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      toast(`Reading ${f.name}…`);
      try {
        const r = await api('/api/bids/import', { method: 'POST', body: await f.arrayBuffer(), headers: { 'content-type': 'application/octet-stream' } });
        toast(`${r.found} rows read: ${r.created} added, ${r.updated} updated${r.fixedYears ? `, ${r.fixedYears} typo'd year${r.fixedYears > 1 ? 's' : ''} fixed` : ''}${r.errors.length ? `, ${r.errors.length} skipped` : ''}.`);
        rows = await api('/api/bids');
        render(true);
      } catch (e) { toast(e.message, true); }
    };
    inp.click();
  }

  // ---------------------------------------------------------------- events
  root.addEventListener('click', async e => {
    const t = e.target;
    const tab = t.closest('[data-tab]'); if (tab) { S.tab = tab.dataset.tab; ss('tab', S.tab); render(S.tab === 'schedule'); return; }
    const yr = t.closest('[data-year]'); if (yr) { S.year = yr.dataset.year; render(); return; }
    const rg = t.closest('[data-range]'); if (rg) { S.range = rg.dataset.range; ss('range', S.range); render(S.range === 'all'); return; }
    const pm = t.closest('[data-pm]');
    if (pm) { const p = pm.dataset.pm; S.pms.has(p) ? S.pms.delete(p) : S.pms.add(p); ss('pms', [...S.pms]); render(); return; }
    if (t.closest('[data-mine]')) { S.pms = new Set([me.initials]); ss('pms', [...S.pms]); render(true); return; }
    if (t.closest('[data-pmclear]')) { S.pms.clear(); ss('pms', []); render(); return; }
    const op = t.closest('[data-open]'); if (op) { e.preventDefault(); openQuote(rows.find(r => r.id === op.dataset.open)); return; }
    const ed = t.closest('[data-edit]'); if (ed) { openForm(rows.find(r => r.id === ed.dataset.edit)); return; }
    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'add') return openForm();
    if (act === 'import') return importExcel();
    if (act === 'today') return jumpToday();
    const pb = t.closest('[data-prime]');
    if (pb) { saveField(pb.dataset.prime, 'prime', pb.checked); return; }
    const td = t.closest('td[data-f]'); if (td) inlineEdit(td);
  });
  root.addEventListener('input', e => {
    if (e.target.id === 'q') {
      S.q = e.target.value;
      const pos = e.target.selectionStart;
      renderSchedule();
      const q = root.querySelector('#q'); q.focus(); q.setSelectionRange(pos, pos);
    }
  });
  root.addEventListener('change', e => { if (e.target.id === 'kind') { S.kind = e.target.value; ss('kind', S.kind); render(); } });
}
