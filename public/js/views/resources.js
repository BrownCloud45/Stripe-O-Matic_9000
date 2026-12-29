// Crews & resources — crew members, crews, trucks, equipment and material used by the Job Schedule.
import { api, esc, toast, icon } from '../core.js';
import { CREW_COLORS, EQUIPMENT_TYPES, ROLES, TRUCK_TYPES, UNITS } from '../schedule.js';

const TABS = {
  people: { label: 'Crew members', kind: 'people', heads: ['NAME', 'ROLE', 'CREW', 'PHONE'] },
  timeOff: { label: 'Time off', kind: 'time-off', heads: ['CREW MEMBER', 'FIRST DAY OFF', 'LAST DAY OFF', 'NOTE'] },
  crews: { label: 'Crews', kind: 'crews', heads: ['COLOR', 'CREW', 'MEMBERS'] },
  trucks: { label: 'Trucks', kind: 'equipment', heads: ['TRUCK', 'TYPE', 'UNIT #'] },
  equipment: { label: 'Equipment', kind: 'equipment', heads: ['EQUIPMENT', 'TYPE', 'UNIT #'] },
  materials: { label: 'Material', kind: 'materials', heads: ['MATERIAL', 'UNIT', 'ON HAND', 'REORDER AT', 'PLANNED', 'STATUS'] },
};

export async function renderResources(root) {
  let data = await api('/api/schedule');
  let tab = 'people';
  try { tab = TABS[sessionStorage.getItem('sched.tab')] ? sessionStorage.getItem('sched.tab') : tab; } catch {}
  root.innerHTML = `<div class="page"><div class="page-inner">
    <div class="breadcrumb"><a href="#/schedule">Job Schedule</a>/<b>Crews &amp; resources</b></div>
    <div class="page-head"><div><h1>Crews &amp; resources</h1><p>Who and what you can put on the schedule. Changes save as you make them.</p></div></div>
    <div class="card"><div class="toolbar"><div class="seg" id="tabs"></div></div><div id="list" style="overflow-x:auto"></div></div></div></div>`;
  const $ = s => root.querySelector(s);
  const inp = (k, v, name, type = 'text') => `<input class="input" type="${type}" ${type === 'number' ? 'step="any"' : ''} data-k="${k}" value="${esc(v ?? '')}" aria-label="${name}">`;
  const sel = (k, v, name, opts) => `<select class="input" data-k="${k}" aria-label="${name}">${opts.map(([x, l]) => `<option value="${esc(x)}" ${x === (v || '') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  const from = (list, v) => [...new Set([...list, ...(v ? [v] : [])])].map(x => [x, x]);

  function cells(r) {
    switch (tab) {
      case 'people': return [inp('name', r.name, 'Name'), sel('role', r.role || 'Laborer', 'Role', from(ROLES, r.role)), sel('crewId', r.crewId, 'Crew', [['', 'No crew'], ...data.crews.filter(c => c.active || c.id === r.crewId).map(c => [c.id, c.name])]), inp('phone', r.phone, 'Phone')];
      case 'timeOff': return [sel('personId', r.personId, 'Crew member', [['', 'Pick a crew member'], ...data.people.filter(p => p.active || p.id === r.personId).map(p => [p.id, p.name])]),
        inp('from', r.from, 'First day off', 'date'), inp('to', r.to, 'Last day off', 'date'), inp('note', r.note, 'Note')];
      case 'crews': return [`<input type="color" data-k="color" value="${r.color || CREW_COLORS[data.crews.length % CREW_COLORS.length]}" aria-label="Color">`, inp('name', r.name, 'Crew name'),
        `<span class="muted">${r.id ? esc(data.people.filter(p => p.active && p.crewId === r.id).map(p => p.name + (p.role === 'Foreman' ? ' (foreman)' : '')).join(', ')) || 'None yet. Set each person\'s crew under Crew members.' : ''}</span>`];
      case 'materials': {
        const need = data.planned[r.id] || 0;
        const st = !r.id ? '' : need > r.onHand ? `<span class="pill warn">Short ${Math.round((need - r.onHand) * 1000) / 1000}</span>` : r.reorderAt && r.onHand <= r.reorderAt ? '<span class="pill warn">Reorder</span>' : '<span class="pill ok">OK</span>';
        return [inp('name', r.name, 'Material'), sel('unit', r.unit || 'GAL', 'Unit', from(UNITS, r.unit)), inp('onHand', r.id ? r.onHand : '', 'On hand', 'number'), inp('reorderAt', r.id ? r.reorderAt : '', 'Reorder at', 'number'), `<span class="mono">${r.id ? need : ''}</span>`, st];
      }
      default: return [inp('name', r.name, 'Name'), sel('type', r.type || 'Other', 'Type', from(tab === 'trucks' ? TRUCK_TYPES : EQUIPMENT_TYPES, r.type)), inp('unitNo', r.unitNo, 'Unit number')];
    }
  }
  const today = new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD, local
  const past = r => tab === 'timeOff' && r.to < today;
  const rows = t => t === 'timeOff' ? [...data.timeOff].sort((a, b) => (a.to < today) - (b.to < today) || a.from.localeCompare(b.from)) : data[TABS[t].kind].filter(r => TABS[t].kind !== 'equipment' || !!r.truck === (t === 'trucks'));
  function paint() {
    $('#tabs').innerHTML = Object.entries(TABS).map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'on' : ''}">${t.label}<span class="count">${rows(k).length}</span></button>`).join('');
    const row = r => `<tr data-id="${r.id || ''}" class="${r.id ? (r.active === false || past(r) ? 'off' : '') : 'new'}">${cells(r).map(c => `<td>${c}</td>`).join('')}
      <td>${r.id && tab === 'timeOff' ? (past(r) ? '<span class="muted">Past</span>' : '') : r.id ? `<label class="check"><input type="checkbox" data-k="active" ${r.active ? 'checked' : ''}> Active</label>` : `<button type="button" class="btn sm" data-add>${icon('plus')} Add</button>`}</td>
      <td>${r.id ? `<button type="button" class="icon-btn" data-del title="Remove" aria-label="Remove ${esc(r.name || 'time off')}">${icon('trash')}</button>` : ''}</td></tr>`;
    $('#list').innerHTML = `<table class="grid res-t"><thead><tr>${TABS[tab].heads.map(h => `<th>${h}</th>`).join('')}<th></th><th></th></tr></thead><tbody>${rows(tab).map(row).join('')}${row({})}</tbody></table>`;
  }
  const url = id => `/api/schedule/${TABS[tab].kind}${id ? '/' + id : ''}`;
  const run = async (method, id, body) => {
    try { await api(url(id), { method, body }); data = await api('/api/schedule'); return true; } catch (e) { toast(e.message, true); return false; }
  };
  const add = async tr => {
    const body = Object.fromEntries([...tr.querySelectorAll('[data-k]')].map(i => [i.dataset.k, i.value]));
    if (TABS[tab].kind === 'equipment') body.truck = tab === 'trucks';
    if (await run('POST', '', body)) { paint(); root.querySelector('tr.new [data-k]').focus(); }
  };
  paint();

  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-tab]');
    if (t) { tab = t.dataset.tab; try { sessionStorage.setItem('sched.tab', tab); } catch {} paint(); return; }
    const tr = e.target.closest('tr[data-id]');
    if (e.target.closest('[data-add]')) add(tr);
    if (e.target.closest('[data-del]') && await run('DELETE', tr.dataset.id)) paint();
  });
  root.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || !e.target.matches('input[data-k]')) return;
    const tr = e.target.closest('tr');
    if (tr.dataset.id) e.target.blur(); else add(tr);
  });
  // send only the field that changed, so an old page can't overwrite a stock count someone else updated
  root.addEventListener('change', async e => {
    const i = e.target, tr = i.closest('tr');
    if (i.dataset.k === 'from') { const to = tr.querySelector('[data-k=to]'); if (!to.value || to.value < i.value) to.value = i.value; }
    if (!tr?.dataset.id || !i.dataset.k) return;
    if (tab === 'timeOff') {
      await run('PUT', tr.dataset.id, Object.fromEntries([...tr.querySelectorAll('[data-k]')].map(x => [x.dataset.k, x.value])));
      paint(); return;
    }
    const ok = await run('PUT', tr.dataset.id, { [i.dataset.k]: i.type === 'checkbox' ? i.checked : i.value });
    if (!ok || ['active', 'onHand', 'reorderAt'].includes(i.dataset.k)) { data = await api('/api/schedule'); paint(); }
  });
}
