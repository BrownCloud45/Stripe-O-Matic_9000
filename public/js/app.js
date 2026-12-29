import { api, state, loadCore, toast, prefs, openPreferences, changePassword, currentProjectId, setCurrentProject } from './core.js';
import { renderQuoteLog } from './views/quotelog.js';
import { renderBids } from './views/bids.js';
import { renderCalendar } from './views/calendar.js';
import { renderJobs, renderJob } from './views/jobs.js';
import { renderSchedule } from './views/schedule.js';
import { renderResources } from './views/resources.js';
import { renderWall } from './views/wall.js';
import { renderPm } from './views/pm.js';
import { renderProjects } from './views/projects.js';
import { renderTakeoff } from './views/takeoff.js';
import { renderQuote } from './views/quote.js';
import { renderQuantities } from './views/quantities.js';
import { renderAdmin } from './views/admin.js';
import { renderHelp } from './views/help.js';

const app = document.getElementById('app');
let cleanup = null;

async function route() {
  const office = state.me?.role === 'office';
  const hash = location.hash || '#/bids';
  let [, view, id] = hash.split('/');
  // office accounts work in the Bid Schedule, Calendar, Jobs, Job Schedule, Project Mgmt and the Quote Log; estimating pages are for estimators
  if (office && !['bids', 'calendar', 'schedule', 'jobs', 'pm', 'logs', 'help'].includes(view)) { location.replace('#/bids'); return; }
  if (cleanup) { try { await cleanup(); } catch (e) { console.error(e); } cleanup = null; }
  app.innerHTML = '';
  // fresh container per view so event listeners never leak between pages
  const root = document.createElement('div');
  root.className = 'view';
  app.appendChild(root);
  document.querySelectorAll('#primary-nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === view));

  const lastId = id || currentProjectId();
  const needsProject = (name) => {
    if (lastId) { location.replace(`#/${name}/${lastId}`); return true; }
    toast('Open or create a project first.');
    location.replace('#/projects');
    return true;
  };

  try {
    switch (view) {
      case 'takeoff':
        if (!id) { needsProject('takeoff'); return; }
        setCurrentProject(id);
        cleanup = await renderTakeoff(root, id, 'aerial');
        break;
      case 'plans':
        if (!id) { needsProject('plans'); return; }
        setCurrentProject(id);
        cleanup = await renderTakeoff(root, id, 'plans');
        break;
      case 'quantities':
        if (!id) { needsProject('quantities'); return; }
        setCurrentProject(id);
        cleanup = await renderQuantities(root, id);
        break;
      case 'quote':
        if (!id) { needsProject('quote'); return; }
        setCurrentProject(id);
        cleanup = await renderQuote(root, id);
        break;
      case 'admin':
        cleanup = await renderAdmin(root, id);
        break;
      case 'bids':
        cleanup = await renderBids(root);
        break;
      case 'calendar':
        cleanup = await renderCalendar(root);
        break;
      case 'schedule':
        cleanup = await (id === 'wall' ? renderWall(root) : id === 'resources' ? renderResources(root) : renderSchedule(root));
        break;
      case 'projects':
        cleanup = await renderProjects(root);
        break;
      case 'jobs':
        cleanup = id ? await renderJob(root, id) : await renderJobs(root);
        break;
      case 'pm':
        cleanup = await renderPm(root, id);
        break;
      case 'logs':
        cleanup = await renderQuoteLog(root, id);
        break;
      case 'help':
        cleanup = await renderHelp(root);
        break;
      default:
        cleanup = await renderBids(root);
    }
  } catch (e) {
    console.error(e);
    if (/not found/i.test(e.message) && ['takeoff', 'plans', 'quantities', 'quote'].includes(view)) setCurrentProject('');
    root.innerHTML = `<div class="page"><div class="page-inner empty"><h3>Something went wrong</h3><p>${e.message}</p><p><a class="btn" href="#/projects">Back to projects</a></p></div></div>`;
  }
}

// ---------- current-project banner (every page) ----------
let bannerList = null;
async function renderBanner() {
  const el = document.getElementById('project-banner');
  if (!el || !state.me) return;
  const id = currentProjectId();
  const office = state.me.role === 'office';
  let p = null;
  if (id) {
    try {
      if (!bannerList || !bannerList.some(x => x.id === id)) bannerList = await api('/api/projects');
      p = bannerList.find(x => x.id === id) || null;
    } catch { p = null; }
  }
  document.body.classList.add('has-banner');
  const view = (location.hash || '#/bids').split('/')[1];
  if (!p) {
    el.innerHTML = `<span class="pb-label">CURRENT PROJECT</span><span class="pb-none">None selected</span>
      ${office ? '' : '<a class="pb-link" href="#/projects">Open a project →</a>'}`;
    return;
  }
  const d = p.bidDate ? new Date(p.bidDate + 'T12:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';
  const link = (v, label) => `<a class="pb-link ${view === v ? 'on' : ''}" href="#/${v}/${p.id}">${label}</a>`;
  el.innerHTML = `<span class="pb-label">CURRENT PROJECT</span>
    <span class="pb-qn">#${esc(p.quoteNumber)}</span>
    <span class="pb-title" title="${esc(p.agency)} — ${esc(p.title)}"><b>${esc(String(p.agency || '').replace(/\*+/g, ''))}</b>${p.title ? ' — ' + esc(p.title) : ''}</span>
    ${d ? `<span class="pb-meta">BID ${esc(d)}</span>` : ''}${p.estimator ? `<span class="pb-meta">${esc(p.estimator)}</span>` : ''}${p.status ? `<span class="pb-status">${esc(p.status)}</span>` : ''}
    <span class="pb-links">${office ? '' : link('takeoff', 'Aerial') + link('plans', 'Plans') + link('quantities', 'Quantities') + link('quote', 'Quote')}
      <button class="pb-x" data-pb="change" title="Switch project">Switch</button>
      <button class="pb-x" data-pb="clear" title="Clear the current project">✕</button></span>`;
}
function initBanner() {
  const el = document.getElementById('project-banner');
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-pb]');
    if (!b) return;
    if (b.dataset.pb === 'clear') { setCurrentProject(''); return; }
    if (b.dataset.pb === 'change') {
      const inp = document.getElementById('project-search');
      if (inp && getComputedStyle(inp.closest('.project-search')).visibility !== 'hidden') inp.focus();
      else location.hash = '#/projects';
    }
  });
  window.addEventListener('current-project', () => renderBanner());
  window.addEventListener('project-renamed', () => { bannerList = null; renderBanner(); });
  window.addEventListener('hashchange', () => { bannerList = null; setTimeout(renderBanner, 0); });
}

// header project search
function initProjectSearch() {
  const input = document.getElementById('project-search');
  const box = document.getElementById('project-search-results');
  let list = [], hl = 0;
  const render = () => {
    const q = input.value.trim().toLowerCase();
    if (!q) { box.hidden = true; return; }
    const hits = list.filter(p => `${p.quoteNumber} ${p.agency} ${p.title}`.toLowerCase().includes(q)).slice(0, 8);
    box.hidden = false;
    hl = Math.min(hl, Math.max(0, hits.length - 1));
    box.innerHTML = hits.length
      ? hits.map((p, i) => `<a href="#/${['quote', 'quantities', 'plans'].includes(location.hash.split('/')[1]) ? location.hash.split('/')[1] : 'takeoff'}/${p.id}" class="${i === hl ? 'hl' : ''}">${esc(p.title)}<small>#${esc(p.quoteNumber)} · ${esc(p.agency)}</small></a>`).join('')
      : '<a>No matching projects</a>';
  };
  input.addEventListener('focus', async () => { list = await api('/api/projects'); render(); });
  input.addEventListener('input', () => { hl = 0; render(); });
  input.addEventListener('keydown', e => {
    const links = [...box.querySelectorAll('a[href]')];
    if (e.key === 'ArrowDown') { hl = Math.min(hl + 1, links.length - 1); render(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { hl = Math.max(hl - 1, 0); render(); e.preventDefault(); }
    if (e.key === 'Enter' && links[hl]) { location.hash = links[hl].getAttribute('href'); input.value = ''; input.blur(); box.hidden = true; }
    if (e.key === 'Escape') { input.value = ''; input.blur(); box.hidden = true; }
  });
  input.addEventListener('blur', () => setTimeout(() => (box.hidden = true), 150));
  box.addEventListener('click', () => { input.value = ''; box.hidden = true; });
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function refreshHeader() {
  const c = state.settings?.company || {};
  document.getElementById('org-name').textContent = c.legalName || c.name || '';
  const me = state.me;
  const av = document.getElementById('avatar');
  av.textContent = me ? (me.initials || me.username.slice(0, 2).toUpperCase()) : '—';
  av.title = me ? `${me.name || me.username} — Preferences / sign out` : '';
  document.querySelector('[data-nav=admin]').hidden = me?.role !== 'admin';
  const office = me?.role === 'office';
  ['projects', 'takeoff', 'plans', 'quantities', 'quote'].forEach(n => (document.querySelector(`[data-nav=${n}]`).hidden = office));
  document.querySelector('.project-search').style.visibility = office ? 'hidden' : '';
  const env = document.querySelector('.account .env');
  if (env) env.textContent = office ? 'OFFICE' : 'ESTIMATOR WORKSPACE';
}

function renderLogin(message = '') {
  document.body.classList.add('signed-out');
  if (cleanup) { try { cleanup(); } catch {} cleanup = null; }
  app.innerHTML = `<div class="login-wrap"><form class="login-card" autocomplete="on">
      <div class="brand" style="margin-bottom:22px"><span class="brand-mark"><i></i><i></i></span><span class="brand-name" style="color:var(--text)">STRIPE-O-MATIC <b>9000</b></span></div>
      <h1>Sign in</h1>
      <p class="muted">${esc(state.settings?.company?.legalName || 'Estimator workspace')}</p>
      ${message ? `<div class="warnings" style="margin-bottom:12px">${esc(message)}</div>` : ''}
      <div class="field"><label>Username</label><input class="input" name="username" autocomplete="username" required autofocus placeholder="e.g. kr"></div>
      <div class="field"><label>Password</label><input class="input" type="password" name="password" autocomplete="current-password" required></div>
      <button class="btn primary" style="width:100%;justify-content:center;height:40px;margin-top:6px">Sign in</button>
      <p class="muted" style="font-size:11.5px;margin:14px 0 0">Forgot your password? Ask an administrator to reset it.</p>
    </form></div>`;
  const form = app.querySelector('form');
  form.addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const btn = form.querySelector('button');
    btn.disabled = true; btn.textContent = 'Signing in…';
    try {
      state.me = await api('/api/login', { method: 'POST', body: { username: fd.get('username'), password: fd.get('password') } });
      await startApp(fd.get('password') === 'password');
    } catch (err) {
      renderLogin(err.message);
    }
  });
}

let started = false;
async function startApp(tempPassword = false) {
  document.body.classList.remove('signed-out');
  await loadCore();
  refreshHeader();
  if (!started) {
    started = true;
    initProjectSearch();
    initBanner();
    window.addEventListener('hashchange', () => state.me && route());
    window.addEventListener('settings-changed', refreshHeader);
    window.addEventListener('prefs-changed', refreshHeader);
    document.getElementById('avatar').addEventListener('click', () => state.me && openPreferences());
  }
  route();
  renderBanner();
  if (tempPassword) setTimeout(() => changePassword(true), 400);
}

window.addEventListener('signed-out', () => { state.me = null; refreshHeader(); renderLogin(); });

(async function boot() {
  try {
    state.me = await api('/api/me');
  } catch (e) {
    if (e.status !== 401) toast('Could not reach the Stripe-O-Matic 9000 server: ' + e.message, true);
    return; // the signed-out event renders the login screen
  }
  await startApp();
})();
