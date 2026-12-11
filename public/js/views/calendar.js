// Calendar — each user's bid due dates and meetings (from the Bid Schedule) plus their own events.
import { api, state, esc, toast, modal, icon, confirmDialog } from '../core.js';
import { pmChip, PM_COLORS, fmtTime } from './bids.js';

const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ss = (k, v) => { try { if (v === undefined) return JSON.parse(sessionStorage.getItem('cal.' + k)); sessionStorage.setItem('cal.' + k, JSON.stringify(v)); } catch { return null; } };

export async function renderCalendar(root) {
  const me = state.me || {};
  const ests = (state.settings.quoteNumbering?.estimators || []).map(e => e.initials);
  const now = new Date();
  const S = {
    month: ss('month') ? new Date(ss('month') + '-01T00:00') : new Date(now.getFullYear(), now.getMonth(), 1),
    who: ss('who') || (me.initials ? 'me' : 'all'),
    items: [], selected: ymd(now),
  };

  root.innerHTML = `<div class="page cal-page"><div class="page-inner wide">
    <div class="page-head">
      <div><h1>Calendar</h1><p>${me.initials ? `Bid due dates and meetings for <b>${esc(me.initials)}</b> come straight from the Bid Schedule, along with your own events.` : 'Bid due dates and meetings from the Bid Schedule, along with your own events.'}</p></div>
      <div class="actions"><button class="btn" data-act="feed">${icon('globe')} Add to Outlook / Google</button><button class="btn primary" data-act="add">${icon('plus')} Add event</button></div>
    </div>
    <div class="cal-layout"><div class="card cal-card" id="cal"></div><aside class="card cal-side" id="side"></aside></div>
  </div></div>`;
  const $ = s => root.querySelector(s);

  const range = () => {
    const first = new Date(S.month);
    const start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7)); // Monday on or before the 1st
    const end = new Date(start); end.setDate(start.getDate() + 41);
    return { start, end };
  };
  async function load() {
    const { start, end } = range();
    const side = new Date(); const sideEnd = new Date(); sideEnd.setDate(side.getDate() + 21);
    const from = ymd(start < side ? start : side), to = ymd(end > sideEnd ? end : sideEnd);
    try { S.items = await api(`/api/calendar?from=${from}&to=${to}&who=${encodeURIComponent(S.who)}`); }
    catch (e) { toast(e.message, true); S.items = []; }
    render();
  }

  const chip = it => {
    const cls = it.source === 'event' ? 'ev-own' : it.kind === 'meeting' ? 'ev-meet' : 'ev-bid';
    const [bg] = PM_COLORS[it.pm] || ['#7d8a85'];
    return `<button class="ev ${cls}" data-item="${esc(it.id)}" style="--pm:${it.source === 'event' ? 'var(--ink-900)' : bg}" title="${esc((it.time ? fmtTime(it.time) + ' · ' : '') + it.title + (it.agency ? ' — ' + it.agency : ''))}">
      <span class="t">${esc(it.time ? fmtTime(it.time).replace(':00', '').replace(' ', '').toLowerCase() : '')}</span>${S.who !== 'me' && it.pm && it.source !== 'event' ? `<b>${esc(it.pm)}</b> ` : ''}${esc(it.kind === 'bid' ? (it.agency || '').replace(/\*+/g, '').trim() || it.title : it.title)}</button>`;
  };

  function render() {
    const { start } = range();
    const t = ymd(new Date());
    const m = S.month.getMonth();
    const byDay = new Map();
    for (const it of S.items) { if (!byDay.has(it.date)) byDay.set(it.date, []); byDay.get(it.date).push(it); }
    const whoOpts = [['me', 'My calendar'], ['all', 'Everyone'], ...ests.filter(x => x !== me.initials).map(x => [x, x])];
    let cells = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const k = ymd(d), list = byDay.get(k) || [];
      const weekend = d.getDay() === 0 || d.getDay() === 6;
      cells += `<div class="cal-day ${d.getMonth() !== m ? 'other' : ''} ${k === t ? 'today' : ''} ${k === S.selected ? 'sel' : ''} ${weekend ? 'wknd' : ''}" data-day="${k}">
        <div class="dn">${d.getDate()}</div><div class="evs">${list.slice(0, 4).map(chip).join('')}${list.length > 4 ? `<span class="more">+${list.length - 4} more</span>` : ''}</div></div>`;
    }
    $('#cal').innerHTML = `<div class="cal-head">
        <div class="cal-nav"><button class="icon-btn" data-nav="-1" title="Previous month">‹</button><h2>${S.month.toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</h2><button class="icon-btn" data-nav="1" title="Next month">›</button><button class="btn sm" data-nav="0">Today</button></div>
        <select class="input" id="who" style="width:auto;height:32px">${whoOpts.map(([v, l]) => `<option value="${v}" ${S.who === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      </div>
      <div class="cal-grid"><div class="wd">MON</div><div class="wd">TUE</div><div class="wd">WED</div><div class="wd">THU</div><div class="wd">FRI</div><div class="wd">SAT</div><div class="wd">SUN</div>${cells}</div>
      <div class="cal-legend"><span><i class="ev-bid-dot"></i>Bid due</span><span><i class="ev-meet-dot"></i>Meeting / job walk / Q&amp;A</span><span><i class="ev-own-dot"></i>Your events</span></div>`;
    renderSide();
  }

  function renderSide() {
    const day = S.items.filter(i => i.date === S.selected);
    const t = ymd(new Date());
    const upcoming = S.items.filter(i => i.date >= t).slice(0, 12);
    const row = it => `<button class="agenda-row" data-item="${esc(it.id)}">
        <span class="when">${it.date === S.selected ? '' : `<b>${new Date(it.date + 'T00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'numeric', day: 'numeric' })}</b>`}${it.time ? fmtTime(it.time) : 'All day'}</span>
        <span class="what"><span class="tag ${it.source === 'event' ? 'own' : it.kind}">${it.source === 'event' ? 'EVENT' : it.kind === 'meeting' ? 'MEETING' : 'BID DUE'}</span>${it.pm && it.source !== 'event' ? pmChip(it.pm) : ''}
          <b>${esc(it.title)}</b>${it.agency ? `<small>${esc(it.agency.replace(/\*+/g, '').trim())}</small>` : ''}${it.project ? `<small class="mono">Quote #${esc(it.project.quoteNumber)}</small>` : ''}</span></button>`;
    $('#side').innerHTML = `<div class="side-sec"><div class="side-h">${new Date(S.selected + 'T00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}<button class="btn sm" data-addon="${S.selected}">${icon('plus')} Event</button></div>
        ${day.length ? day.map(row).join('') : '<p class="muted" style="margin:6px 0 0;font-size:12.5px">Nothing scheduled.</p>'}</div>
      <div class="side-sec"><div class="side-h">Coming up</div>${upcoming.length ? upcoming.map(row).join('') : '<p class="muted" style="font-size:12.5px">No upcoming bids or events.</p>'}</div>`;
  }

  async function eventForm(ev = {}, date = S.selected) {
    const r = await modal({
      title: ev.eventId ? 'Edit event' : 'Add event',
      body: `<div class="field"><label>Title</label><input class="input" name="title" value="${esc(ev.title || '')}" required placeholder="e.g. Site visit — San Dieguito Dr"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px">
          <div class="field"><label>Date</label><input class="input" type="date" name="date" value="${esc(ev.date || date)}" required></div>
          <div class="field"><label>Time <span class="muted">(blank = all day)</span></label><input class="input" type="time" name="time" value="${esc(ev.time || '')}"></div>
          <div class="field"><label>Length</label><select class="input" name="minutes">${[[15, '15 min'], [30, '30 min'], [60, '1 hour'], [90, '1.5 hours'], [120, '2 hours'], [240, '4 hours'], [480, 'All day']].map(([v, l]) => `<option value="${v}" ${(ev.minutes || 60) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        </div>
        <div class="field"><label>Notes</label><textarea class="input" name="notes" rows="3">${esc(ev.notes || '')}</textarea></div>
        ${ev.eventId ? `<p style="margin:4px 0 0"><button type="button" class="btn sm danger" data-del>${icon('trash')} Delete event</button></p>` : ''}`,
      submitLabel: ev.eventId ? 'Save' : 'Add event',
      onOpen: (form, close) => form.querySelector('[data-del]')?.addEventListener('click', () => close({ __delete: true })),
    });
    if (!r) return;
    try {
      if (r.__delete) { if (await confirmDialog('Delete this event?', ev.title)) await api(`/api/events/${ev.eventId}`, { method: 'DELETE' }); }
      else {
        const { __form, ...body } = r;
        await api(ev.eventId ? `/api/events/${ev.eventId}` : '/api/events', { method: ev.eventId ? 'PUT' : 'POST', body });
        S.selected = body.date;
      }
      load();
    } catch (e) { toast(e.message, true); }
  }

  async function showItem(it) {
    if (it.source === 'event') return eventForm(it);
    const go = await modal({
      title: it.kind === 'meeting' ? 'Meeting' : 'Bid due',
      body: `<div class="kv-list">
        <div><span>When</span><b>${new Date(it.date + 'T00:00').toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}${it.time ? ' · ' + fmtTime(it.time) : ''}</b></div>
        <div><span>PM</span><b>${pmChip(it.pm)}</b></div>
        <div><span>Job</span><b>${esc(it.title)}</b></div>
        ${it.agency ? `<div><span>Agency</span><b>${esc(it.agency)}</b></div>` : ''}
        ${it.project ? `<div><span>Quote</span><b class="mono">#${esc(it.project.quoteNumber)}</b></div>` : ''}
        ${it.notes ? `<div><span>Notes</span><b style="font-weight:400">${esc(it.notes)}</b></div>` : ''}</div>`,
      submitLabel: it.project && state.me?.role !== 'office' ? 'Open quote' : 'Open in Bid Schedule',
    });
    if (!go) return;
    location.hash = it.project && state.me?.role !== 'office' ? `#/quote/${it.project.id}` : '#/bids';
  }

  async function feed() {
    let path;
    try { path = (await api('/api/me/calendar-feed')).path; } catch (e) { toast(e.message, true); return; }
    const url = location.origin + path;
    const r = await modal({
      title: 'Add to Outlook, Google or your phone',
      body: `<p class="muted" style="margin:0 0 10px">Subscribe to this link and your bid due dates, meetings and events appear in your own calendar. They update about every hour, and bids get a reminder 2 hours before they're due.</p>
        <div style="display:flex;gap:8px"><input class="input mono" id="feed-url" value="${esc(url)}" readonly style="font-size:12px"><button type="button" class="btn" data-copy>Copy</button></div>
        <ul class="muted" style="font-size:12.5px;padding-left:18px;margin:12px 0 0;line-height:1.6">
          <li><b>Outlook (desktop):</b> Add Calendar → From Internet → paste the link.</li>
          <li><b>Google Calendar:</b> Other calendars → + → From URL → paste the link.</li>
          <li><b>iPhone:</b> Settings → Calendar → Accounts → Add Account → Other → Add Subscribed Calendar.</li></ul>
        <p class="muted" style="font-size:12px;margin:10px 0 0">Your calendar app has to reach this server to read the link. Outlook on your PC and phones on the office network or VPN can. Google Calendar and Outlook.com read links from their own servers, so they only work if the app is reachable from the internet. Anyone with the link can see the calendar; <a href="#" data-reset>make a new link</a> if it gets shared by mistake.</p>`,
      submitLabel: 'Done', cancelLabel: '',
      onOpen: (form) => {
        form.querySelector('[data-copy]').addEventListener('click', async () => {
          const i = form.querySelector('#feed-url');
          try { await navigator.clipboard.writeText(i.value); toast('Link copied'); } catch { i.select(); }
        });
        form.querySelector('[data-reset]').addEventListener('click', async e => {
          e.preventDefault();
          try { const p = (await api('/api/me/calendar-feed/reset', { method: 'POST' })).path; form.querySelector('#feed-url').value = location.origin + p; toast('New link made — the old one no longer works.'); } catch (err) { toast(err.message, true); }
        });
      },
    });
    void r;
  }

  root.addEventListener('click', e => {
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      const n = Number(nav.dataset.nav);
      S.month = n === 0 ? new Date(now.getFullYear(), now.getMonth(), 1) : new Date(S.month.getFullYear(), S.month.getMonth() + n, 1);
      if (n === 0) S.selected = ymd(new Date());
      ss('month', `${S.month.getFullYear()}-${pad(S.month.getMonth() + 1)}`);
      load(); return;
    }
    const item = e.target.closest('[data-item]');
    if (item) { const it = S.items.find(i => i.id === item.dataset.item); if (it) showItem(it); return; }
    const addon = e.target.closest('[data-addon]'); if (addon) return eventForm({}, addon.dataset.addon);
    const day = e.target.closest('[data-day]');
    if (day) { S.selected = day.dataset.day; render(); return; }
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') eventForm();
    if (act === 'feed') feed();
  });
  root.addEventListener('dblclick', e => { const day = e.target.closest('[data-day]'); if (day && !e.target.closest('[data-item]')) eventForm({}, day.dataset.day); });
  root.addEventListener('change', e => { if (e.target.id === 'who') { S.who = e.target.value; ss('who', S.who); load(); } });

  await load();
}
