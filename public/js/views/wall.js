// Wall calendar — one whole month on a big monitor: job number and contractor in two columns, with a row under each day for crew members who are off.
import { api, esc, icon } from '../core.js';
import { addDays, bookingDates, isWeekend, mondayOf, peopleOff, shortName } from '../schedule.js';

const pad = n => String(n).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const shiftMonth = (m, n) => { const [y, mo] = m.split('-').map(Number); const d = new Date(y, mo - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };

export async function renderWall(root) {
  let offset = 0; // months from the current one, so the display rolls over by itself
  let data = null, loadedAt = null, failed = false, seq = 0, alive = true, lock = null, idle;
  document.body.classList.add('wall');
  root.innerHTML = `<div class="wall-cal"><div class="wall-top"><h1></h1><span class="stale" role="status"></span>
      <div class="wall-ctl"><button class="btn" data-m="-1" aria-label="Previous month">‹</button><button class="btn" data-m="0">This month</button><button class="btn" data-m="1" aria-label="Next month">›</button><button class="btn" data-full>${icon('rect')} Full screen</button><a class="btn" href="#/schedule">${icon('x')} Close</a></div></div>
    <div class="wall-wd"></div><div class="wall-grid"></div></div>`;
  const $ = s => root.querySelector(s);
  const cal = $('.wall-cal'), grid = $('.wall-grid');

  function span() {
    const month = shiftMonth(today().slice(0, 7), offset);
    const start = mondayOf(month + '-01');
    const lastDay = addDays(shiftMonth(month, 1) + '-01', -1);
    let weeks = 0;
    while (addDays(start, weeks * 7) <= lastDay) weeks++;
    return { month, start, weeks, end: addDays(start, weeks * 7 - 1) };
  }

  async function load() {
    const n = ++seq, r = span();
    try {
      const d = await api(`/api/schedule?from=${r.start}&to=${r.end}`);
      if (!alive || n !== seq) return;
      data = { ...d, r }; loadedAt = new Date(); failed = false;
    } catch { if (!alive || n !== seq) return; failed = true; }
    render();
  }

  function render() {
    // keep the last good calendar up if the server can't be reached, and say so
    $('.stale').textContent = failed ? (loadedAt ? `Not updating since ${loadedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}` : 'Can\'t reach the server') : '';
    if (!data) return;
    const { month, start, weeks } = data.r;
    const color = new Map(data.crews.map(c => [c.id, c.color]));
    const byDay = new Map();
    for (const b of data.bookings) {
      if (!b.job || b.job.status === 'Cancelled') continue;
      for (const d of bookingDates(b)) {
        if (!byDay.has(d)) byDay.set(d, new Map());
        if (!byDay.get(d).has(b.jobId)) byDay.get(d).set(b.jobId, b); // two crews on one job: list it once
      }
    }
    const offRow = d => { const off = peopleOff(d, data.people, data.timeOff); return off.length ? `<b>Off:</b> ${esc(off.map(p => shortName(p.name)).join(', '))}` : ''; };
    const days = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i));
    const t = today();
    // rows are as tall as their busiest day needs, with spare height shared out; an unused weekend gives its width to the weekdays
    const wknd = i => (days.some((d, k) => k % 7 === i && byDay.has(d)) ? 1 : 0.35);
    const cols = `repeat(5, minmax(0, 1fr)) minmax(0, ${wknd(5)}fr) minmax(0, ${wknd(6)}fr)`;
    $('h1').textContent = new Date(month + '-01T00:00').toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    $('.wall-wd').style.gridTemplateColumns = cols;
    $('.wall-wd').innerHTML = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<span>${d}</span>`).join('');
    grid.style.gridTemplateColumns = cols;
    grid.style.gridTemplateRows = `repeat(${weeks}, auto)`;
    grid.innerHTML = days.map(d => `<div class="wall-day ${isWeekend(d) ? 'wknd' : ''} ${d.slice(0, 7) !== month ? 'other' : ''} ${d === t ? 'today' : ''}"><span class="d">${Number(d.slice(8))}</span><div class="jobs">${[...(byDay.get(d)?.values() || [])].map(({ job: j, crewId }) =>
      `<div class="wall-job" style="--crew:${color.get(crewId) || '#8b959a'}"><b>${esc(j.jobNo || 'No job #')}</b> ${esc(j.customer || j.agency || '')}</div>`).join('')}</div><div class="wall-off">${offRow(d)}</div></div>`).join('');
    fit();
  }

  /** Small text (1% of the screen height), shrunk further only when a busy month needs it to stay on one screen. */
  function fit() {
    const jobs = [...grid.querySelectorAll('.wall-job')];
    const size = px => cal.style.setProperty('--fs', px + 'px');
    const fits = () => grid.scrollHeight <= grid.clientHeight && (cal.classList.contains('tight') || jobs.every(j => j.scrollWidth <= j.clientWidth));
    const best = (lo, hi) => {
      size(lo); if (!fits()) return 0;
      while (hi - lo > 0.25) { const mid = (lo + hi) / 2; size(mid); if (fits()) lo = mid; else hi = mid; }
      return lo;
    };
    const h = window.innerHeight, max = h * 0.01, readable = h * 0.007;
    cal.classList.remove('tight');
    let px = best(readable, max);
    // very busy month: one line per job, contractor names shortened
    if (!px) { cal.classList.add('tight'); px = best(2, max) || 2; }
    size(px);
  }

  const wake = async () => { try { if (!document.hidden) lock = await navigator.wakeLock?.request('screen'); } catch {} };
  const onVisible = () => { if (!document.hidden) { wake(); load(); } };
  const onMove = () => { cal.classList.remove('idle'); clearTimeout(idle); idle = setTimeout(() => cal.classList.add('idle'), 4000); };
  root.addEventListener('click', e => {
    const m = e.target.closest('[data-m]');
    if (m) { offset = Number(m.dataset.m) ? offset + Number(m.dataset.m) : 0; load(); }
    if (e.target.closest('[data-full]')) { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen?.().catch(() => {}); }
  });
  root.addEventListener('mousemove', onMove);
  window.addEventListener('resize', fit);
  document.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(load, 60000);
  wake(); onMove();
  await load();
  document.fonts?.ready.then(() => alive && fit());
  return () => {
    alive = false; clearInterval(timer); clearTimeout(idle);
    window.removeEventListener('resize', fit); document.removeEventListener('visibilitychange', onVisible);
    lock?.release?.().catch(() => {});
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    document.body.classList.remove('wall');
  };
}
