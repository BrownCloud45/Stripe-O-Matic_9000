/* global L */
import { api, state, esc, toast, modal, icon, itemColor, itemIconUrl, debounce, uid, download, confirmDialog, prefs, openPreferences, hotkeyFromEvent, hotkeyProblem, itemHotkeys, hotkeyForItem, setItemHotkey, hotkeyBadge } from '../core.js';
import { computeSchedule, measurementQty, geometryQty, rawQty, sheetGeometryQty, lineLengthFt, polygonAreaSf, fmtQty, METHODS, num } from '../estimate.js';
import { sheetLayer, describePdf, closePdfs, ptToLatLng, latLngToPt, ptLength, SCALE_PRESETS, parseFeet, fitTileUrls } from '../map/plans.js';
import { BASEMAPS, makeBasemap, makeOverlay, LAYER_TYPES, guessType, describeArcgis } from '../map/sources.js';
import { suggest, resolve, streetAt } from '../map/search.js';
import { DrawTool } from '../map/draw.js';
import { middleButtonPan, wheelZoom, rightButton } from '../map/controls.js';
import { readGeoFile, toKml } from '../map/importer.js';
import { addScheduleDialog } from './quantities.js';
import { Markup, MARKUP_TOOLS, MARKUP_COLORS, MARKUP_WIDTHS } from '../map/markup.js';

const TOOLS = [
  { id: 'pan', label: 'Select (pan with middle button / right-drag — see Preferences)', key: 'V', icon: 'pointer' },
  { id: 'line', label: 'Polyline (LF)', key: 'L', icon: 'line' },
  { id: 'area', label: 'Area (SF)', key: 'A', icon: 'area' },
  { id: 'count', label: 'Count (EA)', key: 'C', icon: 'count' },
  { id: 'ruler', label: 'Ruler — measure only', key: 'M', icon: 'ruler' },
  { id: 'markup', label: 'Markup — notes on the plans / map, never counted', key: 'K', icon: 'markup' },
];
const unitLabel = { LF: 'LINEAR FT', SF: 'SQUARE FT', EA: 'EACH' };
const methodForTool = { line: 'line', area: 'area', count: 'count' };

/** Take-off workspace. mode 'aerial' = imagery / map take-off; mode 'plans' = the Plans module (PDF, DWG, DXF sheets). */
export async function renderTakeoff(root, id, mode = 'aerial') {
  const PLANS = mode === 'plans';
  const project = await api(`/api/projects/${id}`);
  project.layers ||= [];
  project.overlays ||= [];
  project.plans ||= [];
  project.markups ||= [];
  const S = {
    project, map: null, base: null, baseId: localStorage.getItem('basemap') || 'esri-imagery',
    tool: 'pan', selectedId: null, activeCode: localStorage.getItem('activeItem') || null,
    scheduleId: project.schedules[0]?.id, location: '', expanded: new Set(),
    hiddenCats: new Set(), measLayers: new Map(), underLayers: new Map(), overlayLayers: new Map(), labels: true,
    undo: [], rulerLayer: null,
  };
  if (S.activeCode && !state.itemsByCode[S.activeCode]) S.activeCode = null;

  root.innerHTML = `
  <div class="workspace ${PLANS ? 'mode-plans' : 'mode-aerial'}">
    <aside class="rail">
      <div class="tools">
        ${TOOLS.map(t => `<button data-tool="${t.id}" title="${t.label} (${t.key})">${icon(t.icon)}<span class="k">${t.key}</span></button>`).join('')}
        <div class="sep"></div>
        ${PLANS ? `<button data-act="upload-plan" title="Upload plans — PDF, DWG or DXF">${icon('upload')}</button>` : `<button data-act="import" title="Import Google Earth KML/KMZ, GeoJSON or CSV">${icon('upload')}</button>
        <button data-act="addlayer" title="Add imagery / ArcGIS / WMS layer">${icon('layers')}</button>`}
      </div>
      <div class="tools">
        <button data-act="labels" title="Toggle measurement labels">${icon('file')}</button>
        <button data-act="prefs" title="Preferences — mouse buttons, who I am">${icon('settings')}</button>
      </div>
    </aside>
    <section class="site">
      <div class="project-bar">
        <div style="min-width:0">
          <div class="t" id="pb-title"></div>
          <div class="meta" id="pb-meta"></div>
        </div>
        <div class="right">
          <span class="save-state" id="save-state">All changes saved</span>
          <div class="dropdown" id="file-dd">
            <button class="btn dark sm" data-act="file">${icon('file')} File ${icon('chevDown')}</button>
            <div class="menu" hidden>
              ${PLANS ? `<button data-act="upload-plan">${icon('upload')} Upload plans (PDF, DWG, DXF)…</button>
              <button data-act="add-pages">${icon('plus')} Add pages to this plan…</button>
              <button data-act="remove-sheet">${icon('trash')} Remove this sheet…</button>
              <button data-act="remove-plan">${icon('trash')} Remove this plan…</button>
              <button data-act="download-plan">${icon('download')} Download this plan's original file</button>` : `<button data-act="import">${icon('upload')} Import KML / KMZ / GeoJSON / CSV</button>
              <button data-act="export-kml">${icon('globe')} Export KML (Google Earth)</button>
              <button data-act="export-geojson">${icon('download')} Export GeoJSON</button>`}
              <button data-act="edit-project">${icon('edit')} Project details</button>
            </div>
          </div>
          <div class="seg mode-seg"><a href="#/takeoff/${project.id}" class="${PLANS ? '' : 'on'}" title="Measure on aerial imagery and maps">${icon('globe')} Aerial</a><a href="#/plans/${project.id}" class="${PLANS ? 'on' : ''}" title="Measure on PDF, DWG and DXF plans">${icon('file')} Plans</a></div>
          <a class="btn" href="#/quantities/${project.id}" title="All quantities in a spreadsheet-style table">${icon('ruler')} Quantities</a>
          <a class="btn primary" href="#/quote/${project.id}">${icon('file')} Build quote</a>
        </div>
      </div>
      <div class="map-wrap">
        <div id="map"></div>
        <div class="map-search" ${PLANS ? 'hidden' : ''}>
          <div class="box">${icon('search')}<input id="geo-search" placeholder="Search address, intersection, city or lat, lng" autocomplete="off"><span class="kbd">Ctrl K</span></div>
          <div class="results" id="geo-results" hidden></div>
        </div>
        <div class="map-views">
          <div class="seg" id="view-seg" ${PLANS ? 'hidden' : ''}><button data-view="Satellite">Satellite</button><button data-view="Map">Map</button></div>
          <div class="dropdown" id="plans-dd" ${PLANS ? '' : 'hidden'}>
            <button class="map-btn" data-act="plans">${icon('file')} Plans <span id="plans-count" class="mono" style="color:var(--muted-2)"></span> ${icon('chevDown')}</button>
            <div class="menu" hidden id="plans-menu"></div>
          </div>
          <div class="dropdown" id="imagery-dd" ${PLANS ? 'hidden' : ''}>
            <button class="map-btn" data-act="imagery">${icon('globe')} <span id="imagery-name"></span> ${icon('chevDown')}</button>
            <div class="menu" hidden id="imagery-menu"></div>
          </div>
        </div>
        <div class="sheet-bar" id="sheet-bar" hidden></div>
        <div class="layers-panel" id="layers-panel"></div>
        <div class="zoom-ctl"><button data-zoom="1" title="Zoom in">+</button><button data-zoom="-1" title="Zoom out">−</button><button data-act="fit" title="Zoom to take-off">${icon('crosshair')}</button></div>
        ${PLANS ? '' : '<div class="north">N</div>'}
        ${PLANS ? `<div class="plans-empty" id="plans-empty" hidden><div class="card"><div class="pe-ico">${icon('file')}</div><h3>No plans yet</h3><p>Upload the plan set for this project. PDF sheets get their scale set once per sheet; DWG and DXF drawings come in at their real units, ready to measure.</p><button class="btn primary" data-act="upload-plan">${icon('upload')} Upload PDF, DWG or DXF</button></div></div>` : ''}
        <div class="draw-hint" id="draw-hint" hidden></div>
        <div class="mk-bar" id="mk-bar" hidden>
          <span class="mk-title">MARKUP</span>
          <div class="mk-group">${MARKUP_TOOLS.map(t => `<button data-mk="${t.id}" title="${t.label}">${icon(t.icon)}</button>`).join('')}</div>
          <div class="mk-group">${MARKUP_COLORS.map(c => `<button data-mkc="${c}" class="mk-sw" style="--c:${c}" title="Color"></button>`).join('')}</div>
          <div class="mk-group">${MARKUP_WIDTHS.map(w => `<button data-mkw="${w}" title="Line weight"><i style="height:${w}px"></i></button>`).join('')}</div>
          <div class="mk-group">
            <button data-mka="undo" title="Undo markup (Ctrl+Z)">${icon('undo')}</button>
            <button data-mka="delete" title="Delete selected markup (Del)">${icon('trash')}</button>
            <button data-mka="hide" title="Show / hide markups">${icon('eye')}</button>
            <button data-mka="clear" title="Delete every markup on this sheet / map" class="mk-txt">Clear</button>
          </div>
          <button data-mka="done" class="mk-done" title="Done (Esc)">Done</button>
        </div>
      </div>
      <div class="status-bar">
        <span id="sb-coords">—</span>
        <span id="sb-imagery"></span>
        <span class="scale"><i id="sb-scale-bar"></i><span id="sb-scale"></span></span>
        <a id="sb-earth" target="_blank" rel="noopener">Open in Google Earth ↗</a>
        <span class="right" id="sb-zoom"></span>
      </div>
    </section>
    <aside class="tk-panel">
      <div class="tk-head">
        <div><h2>Project take-off</h2><div class="sub" id="tk-sub"></div></div>
        <button class="btn sm" data-act="manual">${icon('plus')} Add item</button>
      </div>
      <div class="tk-body" id="tk-body">
        <div class="totals" id="totals"></div>
        <div class="sched-tabs" id="sched-tabs"></div>
        <div>
          <div class="list-head"><span class="section-label" id="items-label">Items</span><span class="section-label">Quantity</span></div>
          <div class="tk-items" id="tk-items"></div>
        </div>
        <div id="editor"></div>
        <div class="warnings" id="tk-warn" hidden></div>
      </div>
      <div style="padding:14px 20px 0;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:12px">
        <div class="field">
          <div style="display:flex;justify-content:space-between"><span class="field-label">Striping &amp; marking detail</span><span class="muted" style="font-size:11px">Required</span></div>
          <div class="detail-search" id="detail-search"></div>
        </div>
        <div class="active-item" id="active-item"></div>
        <div class="row">
          <div class="field" style="flex:1.6"><label>Location / street</label><input class="input" id="loc-input" placeholder="Auto-fills from map, or type e.g. Jurupa Rd"></div>
          <div class="field" style="flex:1"><label>Multiplier</label><input class="input mono" id="mult-input" type="number" min="0" step="1" value="1" title="e.g. 2 for both sides / two lines"></div>
        </div>
      </div>
      <div class="tk-foot" id="tk-foot"></div>
    </aside>
  </div>`;

  const $ = sel => root.querySelector(sel);
  const $$ = sel => [...root.querySelectorAll(sel)];

  // ---------- saving ----------
  const saveState = $('#save-state');
  const save = debounce(async () => {
    saveState.className = 'save-state saving'; saveState.textContent = 'Saving…';
    try {
      const { measurements, schedules, layers, overlays, location, plans, markups } = S.project;
      await api(`/api/projects/${S.project.id}`, { method: 'PUT', body: { measurements, schedules, layers, overlays, location, plans, markups } });
      saveState.className = 'save-state'; saveState.textContent = 'All changes saved';
    } catch (e) {
      saveState.className = 'save-state error'; saveState.textContent = 'Save failed — retrying';
      toast('Save failed: ' + e.message, true);
      setTimeout(() => save(), 4000);
    }
  }, 500);
  const snapshot = () => { S.undo.push(JSON.stringify(S.project.measurements)); if (S.undo.length > 60) S.undo.shift(); };
  const changed = () => { renderMeasurements(); renderPanel(); save(); };

  // ---------- header ----------
  function renderHeader() {
    const p = S.project;
    $('#pb-title').textContent = p.title || 'Untitled project';
    const bd = p.bidDate ? new Date(p.bidDate + 'T00:00').toLocaleDateString() : 'no bid date';
    $('#pb-meta').textContent = `#${p.quoteNumber || '—'}  /  ${p.agency || 'No agency'}  /  Bid ${bd}`;
    $('#tk-sub').textContent = `${p.agency || p.title} · ${p.measurements.length} measurement${p.measurements.length === 1 ? '' : 's'}`;
  }

  // ---------- map ----------
  const map = L.map($('#map'), { zoomControl: false, maxZoom: 23, zoomSnap: 0, zoomDelta: 1, attributionControl: true, preferCanvas: false, worldCopyJump: true, dragging: false, scrollWheelZoom: false, boxZoom: false });
  const stopPan = middleButtonPan(map);
  const stopWheel = wheelZoom(map, { step: () => Number(prefs().zoomSpeed) || 0.5, fineStep: () => (Number(prefs().zoomSpeed) || 0.5) / 4 });
  S.map = map;
  map.attributionControl.setPrefix(false);
  const measGroup = L.layerGroup().addTo(map);
  const vertexGroup = L.layerGroup().addTo(map);
  const overlayGroup = L.layerGroup().addTo(map);

  const loc = S.project.location;
  if (loc?.lat) map.setView([loc.lat, loc.lng], loc.zoom || 18);
  else map.setView([34.1336, -117.9076], 13);

  async function setBasemap(id) {
    const def = [...BASEMAPS, ...customBasemaps()].find(b => b.id === id) || BASEMAPS[0];
    try {
      const layer = await makeBasemap(def, state.settings);
      if (S.base) map.removeLayer(S.base);
      S.base = layer.addTo(map);
      if (S.base.bringToBack) S.base.bringToBack();
      S.baseId = def.id;
      localStorage.setItem('basemap', def.id);
      if (def.group === 'Satellite') localStorage.setItem('basemap-sat', def.id); else localStorage.setItem('basemap-map', def.id);
      $('#imagery-name').textContent = def.name;
      $('#sb-imagery').textContent = def.name;
      $$('#view-seg button').forEach(b => b.classList.toggle('on', b.dataset.view === (def.group || 'Satellite')));
      renderImageryMenu();
    } catch (e) {
      toast(e.message, true);
      if (id !== 'esri-imagery') setBasemap('esri-imagery');
    }
  }
  const onImageryError = e => toast(e.detail, true);
  window.addEventListener('imagery-error', onImageryError);
  const customBasemaps = () => (state.settings.imagery?.customLayers || []).filter(l => l.basemap).map(l => ({ ...l, id: 'custom-' + l.id, kind: 'custom', group: 'Satellite' }));

  function renderImageryMenu() {
    const groups = {};
    [...BASEMAPS, ...customBasemaps()].forEach(b => (groups[b.group] ||= []).push(b));
    const im = state.settings.imagery || {};
    const keyOk = k => (k === 'google' ? !!im.googleApiKey : k === 'mapbox' ? !!im.mapboxToken : true);
    $('#imagery-menu').innerHTML = Object.entries(groups).map(([g, list]) => `<div class="mh">${g.toUpperCase()}</div>` +
      list.map(b => `<button data-base="${b.id}" class="${b.id === S.baseId ? 'on' : ''}"><span class="dot"></span>${esc(b.name)}${b.needsKey && !keyOk(b.needsKey) ? '<small>API KEY</small>' : ''}</button>`).join('')).join('') +
      `<div class="mh">MORE</div><button data-act="addlayer">${icon('plus')} Add ArcGIS / WMS / XYZ layer…</button>`;
  }

  // overlays (service layers + imported reference files)
  function buildOverlays() {
    overlayGroup.clearLayers();
    S.overlayLayers.clear();
    const all = [...(state.settings.imagery?.customLayers || []).filter(l => !l.basemap).map(l => ({ ...l, scope: 'company' })), ...S.project.layers.map(l => ({ ...l, scope: 'project' }))];
    for (const def of all) {
      try {
        const layer = makeOverlay(def, state.settings);
        S.overlayLayers.set(def.id, { def, layer });
        if (def.visible !== false) overlayGroup.addLayer(layer);
      } catch (e) { console.warn(e); }
    }
    for (const ov of S.project.overlays) {
      const layer = L.geoJSON(ov.data, {
        style: { color: '#7fd1ff', weight: 2, dashArray: '4 4', fillOpacity: .08 },
        pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 5, color: '#171e23', weight: 1.5, fillColor: '#7fd1ff', fillOpacity: 1 }),
        onEachFeature: (f, l) => f.properties?.name && l.bindTooltip(esc(f.properties.name), { className: 'm-label dark' }),
      });
      S.overlayLayers.set(ov.id, { def: { ...ov, scope: 'file' }, layer });
      if (ov.visible !== false) overlayGroup.addLayer(layer);
    }
    renderLayersPanel();
  }

  function renderLayersPanel() {
    const counts = {};
    S.project.measurements.forEach(m => { const c = state.itemsByCode[m.itemCode]?.category || 'Other'; counts[c] = (counts[c] || 0) + 1; });
    const cats = Object.keys(counts);
    const ovs = [...S.overlayLayers.values()];
    $('#layers-panel').innerHTML = `<div class="lh"><span>VISIBLE LAYERS</span><span>${S.project.measurements.length}</span></div>` +
      (cats.length ? cats.map(c => `<label><input type="checkbox" data-cat="${esc(c)}" ${S.hiddenCats.has(c) ? '' : 'checked'}><span class="sw" style="background:${itemColor({ category: c })}"></span>${esc(c)}<span class="n">${String(counts[c]).padStart(2, '0')}</span></label>`).join('')
        : '<div class="muted" style="font-size:11.5px;padding:2px 0 4px">No measurements yet</div>') +
      (ovs.length ? `<div class="lh" style="margin-top:10px"><span>REFERENCE</span></div>` + ovs.map(({ def }) =>
        `<label><input type="checkbox" data-ov="${def.id}" ${def.visible === false ? '' : 'checked'}><span class="sw" style="background:#7fd1ff"></span><span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(def.name)}</span><span class="n">${def.scope === 'company' ? 'CO' : ''}</span>${def.scope !== 'company' ? `<button class="x" data-rmov="${def.id}" title="Remove">×</button>` : ''}</label>`).join('') : '');
  }

  // ---------- PDF plan sheets ----------
  const inView = m => (S.view ? m.sheet?.planId === S.view.planId && m.sheet?.page === S.view.page : !PLANS && !m.sheet);
  const toLL = c => (S.view ? ptToLatLng(c) : L.latLng(c[1], c[0]));
  const fromLL = ll => (S.view ? latLngToPt(ll) : [ll.lng, ll.lat]);
  const planUrl = plan => `/api/projects/${S.project.id}/plans/${plan.id}/file${plan.rev ? `?v=${plan.rev}` : ''}`;
  /** Sheets that haven't been removed. */
  const livePages = plan => (plan?.pages || []).filter(p => !p.removed);
  const onSheet = (planId, n) => m => m.sheet?.planId === planId && m.sheet?.page === n;
  const currentPlan = () => S.view && S.project.plans.find(p => p.id === S.view.planId);
  const currentPage = () => currentPlan()?.pages?.find(pg => pg.n === S.view.page);
  const sheetFtPerPt = () => num(currentPage()?.ftPerPt);

  // ---- server-prepared tiles (fast pan/zoom); pdf.js in the browser until a sheet is ready ----
  const tileState = {};   // planId -> { available, pages: { n: { state, meta } } }
  const tileBase = (planId, n) => `/api/projects/${S.project.id}/plans/${planId}/tiles/${n}`;
  const prefetched = new Set();
  async function fetchTiles(planId, focus = [], timeout = 0) {
    const req = api(`/api/projects/${S.project.id}/plans/${planId}/tiles?focus=${focus.filter(n => n > 0).join(',')}`)
      .then(st => {
        tileState[planId] = { available: st.available, pages: Object.fromEntries((st.pages || []).map(p => [p.n, p])) };
        return tileState[planId];
      }).catch(() => tileState[planId] || null);
    if (!timeout) return req;
    return Promise.race([req, new Promise(r => setTimeout(() => r(tileState[planId] || null), timeout))]);
  }
  const readyMeta = (planId, n) => (tileState[planId]?.pages?.[n]?.state === 'ready' ? tileState[planId].pages[n].meta : null);
  function prefetchNeighbors() {
    if (!S.view) return;
    const { planId, page } = S.view;
    for (const n of [page + 1, page - 1]) {
      const m = readyMeta(planId, n);
      if (!m || prefetched.has(`${planId}/${n}/${m.created}`)) continue;
      prefetched.add(`${planId}/${n}/${m.created}`);
      for (const u of fitTileUrls(tileBase(planId, n), m, Math.max(1200, map.getSize().x))) { const i = new Image(); i.decoding = 'async'; i.src = u; }
    }
  }
  let tilePoll = null;
  function watchTiles() {
    clearTimeout(tilePoll);
    if (!S.view) return;
    const plan = currentPlan();
    const st = tileState[plan.id];
    if (st && (st.available === false || Object.values(st.pages).every(p => p.state === 'ready' || p.state === 'failed'))) { renderSheetBar(); return; }
    tilePoll = setTimeout(async () => {
      if (!S.view || S.view.planId !== plan.id) return;
      const p = S.view.page;
      await fetchTiles(plan.id, [p, p + 1, p - 1]);
      if (!S.view || S.view.planId !== plan.id) return;
      if (S.sheet?.mode === 'pdfjs' && readyMeta(plan.id, S.view.page)) await upgradeSheet();
      prefetchNeighbors();
      renderSheetBar();
      if (!$('#plans-menu').hidden) renderPlansMenu();
      watchTiles();
    }, 1500);
  }
  /** Swap the in-browser rendering for the server tiles without moving the view. */
  async function upgradeSheet() {
    const plan = currentPlan(), n = S.view.page, meta = readyMeta(plan.id, n);
    if (!meta) return;
    const sh = await sheetLayer(planUrl(plan), n, map, { base: tileBase(plan.id, n), meta });
    if (!S.view || S.view.planId !== plan.id || S.view.page !== n) { sh.dispose(); return; }
    const old = S.sheet;
    S.sheet = sh;
    sh.group.addTo(map);
    if (old) setTimeout(() => { map.removeLayer(old.group); old.dispose?.(); }, 400); // let the new tiles paint first
  }

  async function enterPlan(planId, pageNo = 1, { keepSelection = false } = {}) {
    const plan = S.project.plans.find(p => p.id === planId);
    if (!plan) return;
    if (!plan.pages?.length) {
      try { plan.pages = await describePdf(planUrl(plan)); save(); }
      catch (e) { toast('Could not open that PDF: ' + e.message, true); return; }
    }
    const live = livePages(plan);
    if (!live.length) { toast(`Every sheet of ${plan.name} has been removed — restore sheets or remove the plan from the Plans menu.`, true); return; }
    if (!live.some(p => p.n === pageNo)) pageNo = (live.find(p => p.n > pageNo) || live[live.length - 1]).n;
    if (draw.active) setTool('pan');
    if (!S.view) S.mapView = { center: map.getCenter(), zoom: map.getZoom() };
    if (S.sheet) { map.removeLayer(S.sheet.group); S.sheet.dispose?.(); S.sheet = null; }
    if (S.base) map.removeLayer(S.base);
    map.removeLayer(overlayGroup);
    if (S.rulerLayer) { map.removeLayer(S.rulerLayer); S.rulerLayer = null; }
    S.view = { planId, page: pageNo };
    try { localStorage.setItem('plans.last.' + S.project.id, JSON.stringify(S.view)); } catch {}
    if (!keepSelection) S.selectedId = null;
    map.getContainer().classList.add('plan-mode');
    root.querySelector('.map-wrap').classList.add('plan-mode');
    try {
      if (!readyMeta(planId, pageNo)) await fetchTiles(planId, [pageNo, pageNo + 1, pageNo - 1], 1200);
      else fetchTiles(planId, [pageNo, pageNo + 1, pageNo - 1]); // keep the queue focused on where we are
      const meta = readyMeta(planId, pageNo);
      const sh = await sheetLayer(planUrl(plan), pageNo, map, meta ? { base: tileBase(planId, pageNo), meta } : null);
      if (!S.view || S.view.planId !== planId || S.view.page !== pageNo) { sh.dispose(); return; } // navigated away meanwhile
      S.sheet = sh;
      sh.group.addTo(map);
      map.fitBounds(sh.bounds, { padding: [30, 30], animate: false });
    } catch (e) { toast('Could not render this sheet: ' + e.message, true); }
    renderSheetBar(); renderPlansMenu(); renderMeasurements(); renderPanel(); updateStatus();
    prefetchNeighbors();
    watchTiles();
  }

  async function exitPlan({ keepSelection = false } = {}) {
    if (!S.view) return;
    if (draw.active) setTool('pan');
    clearTimeout(tilePoll);
    if (S.sheet) { map.removeLayer(S.sheet.group); S.sheet.dispose?.(); S.sheet = null; }
    if (S.rulerLayer) { map.removeLayer(S.rulerLayer); S.rulerLayer = null; }
    S.view = null;
    if (!keepSelection) S.selectedId = null;
    map.getContainer().classList.remove('plan-mode');
    root.querySelector('.map-wrap').classList.remove('plan-mode');
    if (!PLANS) {
      if (S.base) S.base.addTo(map);
      overlayGroup.addTo(map);
      if (S.mapView) map.setView(S.mapView.center, S.mapView.zoom, { animate: false });
    }
    renderSheetBar(); renderPlansMenu(); renderMeasurements(); renderPanel(); updateStatus();
  }

  function renderSheetBar() {
    const bar = $('#sheet-bar');
    const plan = currentPlan(), pg = currentPage();
    bar.hidden = !plan;
    $('#plans-count').textContent = S.project.plans.length ? String(S.project.plans.length) : '';
    if (!plan) return;
    const live = livePages(plan), n = live.length, i = live.findIndex(p => p.n === S.view.page);
    bar.innerHTML = `<button class="map-btn" data-act="sheet-prev" ${i <= 0 ? 'disabled' : ''} title="Previous sheet (PgUp)">‹</button>
      <select class="sheet-select" id="sheet-select" title="Go to sheet">${live.map(p => `<option value="${p.n}" ${p.n === S.view.page ? 'selected' : ''}>${esc(p.label)}${p.ftPerPt ? '' : ' ⚠'}</option>`).join('')}</select>
      <span class="sheet-of mono">${i + 1} / ${n}</span>
      <button class="map-btn" data-act="sheet-next" ${i >= n - 1 ? 'disabled' : ''} title="Next sheet (PgDn)">›</button>
      <button class="map-btn" data-addpages="${plan.id}" title="Add pages to this plan (PDF, DWG or DXF)">${icon('plus')}</button>
      <button class="map-btn" data-delpage="${plan.id}:${S.view.page}" title="Remove this sheet">${icon('trash')}</button>
      <span class="sheet-sep"></span>
      <button class="map-btn ${pg?.ftPerPt ? '' : 'warn'}" data-act="scale" title="Set this sheet's scale">${icon('ruler')} ${pg?.ftPerPt ? esc(pg.scaleLabel || scaleText(pg.ftPerPt)) : 'Set scale'}</button>
      <span class="sheet-sep"></span>
      ${tilesChip(plan)}`;
  }
  function tilesChip(plan) {
    const st = tileState[plan.id];
    if (!st?.available) return '';
    const pages = Object.values(st.pages);
    const ready = pages.filter(p => p.state === 'ready').length;
    if (!pages.length || ready === pages.length) return '';
    const cur = st.pages[S.view.page];
    return `<span class="tiles-chip" title="Sheets are being prepared for fast panning and zooming. Until a sheet is ready it is drawn in the browser.">${cur?.state === 'ready' ? '' : '<i class="spin"></i>'}Optimizing ${ready}/${pages.length}</span>`;
  }
  const scaleText = f => `1" = ${+(f * 72).toFixed(2)}'`;

  function renderPlansMenu() {
    const menu = $('#plans-menu');
    menu.innerHTML = (S.project.plans.length ? S.project.plans.map(plan => `<div class="mh plan-head"><span title="${esc(plan.name)}" class="pn">${esc(plan.name)}</span>${plan.source && plan.source !== 'pdf' ? `<span class="src-tag">${esc(plan.source.toUpperCase())}</span>` : ''}<button class="x" data-addpages="${plan.id}" title="Add pages to this plan (PDF, DWG or DXF)">${icon('plus')}</button><button class="x" data-delplan="${plan.id}" title="Remove this whole plan">${icon('trash')}</button></div>` +
      (plan.pages?.some(p => p.removed) ? `<button data-restore="${plan.id}" class="restore">${icon('undo')} Restore ${plan.pages.filter(p => p.removed).length} removed sheet${plan.pages.filter(p => p.removed).length === 1 ? '' : 's'}</button>` : '') +
      (plan.pages?.length ? livePages(plan).map(p => `<div class="sheet-row"><button data-sheet="${plan.id}:${p.n}" class="${S.view?.planId === plan.id && S.view?.page === p.n ? 'on' : ''}">${readyMeta(plan.id, p.n) ? `<img class="sheet-thumb" loading="lazy" alt="" src="${tileBase(plan.id, p.n)}/thumb.webp?v=${readyMeta(plan.id, p.n).created}">` : '<span class="dot"></span>'}${esc(p.label)}<small>${p.ftPerPt ? esc(p.scaleLabel || scaleText(p.ftPerPt)) : 'NO SCALE'} · ${S.project.measurements.filter(m => m.sheet?.planId === plan.id && m.sheet?.page === p.n).length}</small></button><button class="x" data-delpage="${plan.id}:${p.n}" title="Remove this sheet">×</button></div>`).join('')
        : `<button data-sheet="${plan.id}:1"><span class="dot"></span>Open…</button>`)).join('')
      : '<div class="mh">NO PLANS YET</div>') +
      `<div class="mh">MORE</div><button data-act="upload-plan">${icon('upload')} Upload plans (PDF, DWG, DXF)…</button>`;
    $('#plans-empty')?.toggleAttribute('hidden', !!S.project.plans.length);
  }

  async function uploadPlan() {
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.pdf,.dwg,.dxf,application/pdf'; inp.multiple = true;
    inp.onchange = async () => {
      let last = null;
      for (const file of inp.files) {
        if (!/\.(pdf|dwg|dxf)$/i.test(file.name) && file.type !== 'application/pdf') { toast(`${file.name} is not a PDF, DWG or DXF file.`, true); continue; }
        const cad = /\.(dwg|dxf)$/i.test(file.name);
        toast(`${cad ? 'Converting' : 'Uploading'} ${file.name} (${(file.size / 1048576).toFixed(1)} MB)…`);
        try {
          const plan = await api(`/api/projects/${S.project.id}/plans`, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(file.name) } });
          plan.pages = await describePdf(planUrl(plan));
          if (plan.cad) {
            const pg = plan.pages[0];
            if (pg) { pg.ftPerPt = plan.cad.ftPerPt; pg.scaleLabel = plan.cad.scaleLabel; pg.label = file.name.replace(/\.(dwg|dxf)$/i, ''); }
          }
          S.project.plans.push(plan);
          last = plan;
          save();
          if (plan.cad) toast(`${file.name}: ${plan.cad.units}${plan.cad.unitsAssumed ? ' (assumed)' : ''}, ${plan.cad.entities.toLocaleString()} objects — scale set from the drawing.${plan.cad.warnings?.length ? ' ' + plan.cad.warnings.join(' ') : ''}`, !!plan.cad.unitsAssumed);
          else toast(`${file.name}: ${plan.pages.length} sheet${plan.pages.length === 1 ? '' : 's'} ready. Set each sheet's scale before measuring.`);
        } catch (e) { toast(`${file.name}: ${e.message}`, true); }
      }
      renderPlansMenu();
      if (last) enterPlan(last.id, 1);
    };
    inp.click();
  }

  async function deletePlan(planId) {
    const plan = S.project.plans.find(p => p.id === planId);
    const n = S.project.measurements.filter(m => m.sheet?.planId === planId).length;
    if (!plan || !(await confirmDialog(`Remove ${plan.name}?`, n ? `${n} measurement${n === 1 ? '' : 's'} drawn on it will be deleted too.` : 'No measurements are drawn on it.', 'Remove'))) return;
    await save.flush();
    const p = await api(`/api/projects/${S.project.id}/plans/${planId}`, { method: 'DELETE' });
    S.project.plans = p.plans || [];
    S.project.measurements = p.measurements || [];
    if (S.view?.planId === planId) {
      await exitPlan();
      if (PLANS && S.project.plans[0]) await enterPlan(S.project.plans[0].id, 1);
    }
    renderPlansMenu(); renderSheetBar(); renderMeasurements(); renderPanel();
  }

  /** Remove one sheet from a plan. The sheet is hidden (it can be restored); what was drawn on it is deleted. */
  async function removeSheet(planId, n) {
    const plan = S.project.plans.find(p => p.id === planId);
    const pg = plan?.pages?.find(p => p.n === n);
    if (!pg) return;
    if (livePages(plan).length <= 1) return deletePlan(planId);
    const ms = S.project.measurements.filter(onSheet(planId, n)).length;
    const mks = S.project.markups.filter(onSheet(planId, n)).length;
    const what = [ms && `${ms} measurement${ms === 1 ? '' : 's'}`, mks && `${mks} markup${mks === 1 ? '' : 's'}`].filter(Boolean).join(' and ');
    if (!(await confirmDialog(`Remove sheet ${pg.label}?`, `${what ? `${what} on it will be deleted. ` : 'Nothing is drawn on it. '}You can bring the sheet back later from the Plans menu${what ? ', but not what was drawn on it' : ''}.`, 'Remove sheet'))) return;
    const wasHere = S.view?.planId === planId && S.view.page === n;
    pg.removed = true;
    const gone = new Set(S.project.measurements.filter(onSheet(planId, n)).map(m => m.id));
    S.project.measurements = S.project.measurements.filter(m => !gone.has(m.id));
    S.project.markups = S.project.markups.filter(m => !onSheet(planId, n)(m));
    if (gone.has(S.selectedId)) S.selectedId = null;
    save();
    toast(`Sheet ${pg.label} removed.`);
    if (wasHere) await enterPlan(planId, n); // jumps to the next sheet that's left
    else { renderSheetBar(); renderMeasurements(); renderPanel(); }
    S.mk?.render();
    renderPlansMenu();
  }

  function restoreSheets(planId) {
    const plan = S.project.plans.find(p => p.id === planId);
    if (!plan) return;
    const k = plan.pages.filter(p => p.removed).length;
    plan.pages.forEach(p => delete p.removed);
    save();
    toast(`${k} sheet${k === 1 ? '' : 's'} restored to ${plan.name}.`);
    renderPlansMenu(); renderSheetBar();
  }

  /** Append the pages of one or more PDF / DWG / DXF files to an existing plan. */
  function addPages(planId) {
    const plan = S.project.plans.find(p => p.id === planId);
    if (!plan) return;
    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = '.pdf,.dwg,.dxf,application/pdf'; inp.multiple = true;
    inp.onchange = async () => {
      let first = null;
      for (const file of inp.files) {
        if (!/\.(pdf|dwg|dxf)$/i.test(file.name) && file.type !== 'application/pdf') { toast(`${file.name} is not a PDF, DWG or DXF file.`, true); continue; }
        toast(`Adding ${file.name} to ${plan.name}…`);
        try {
          await save.flush();
          const r = await api(`/api/projects/${S.project.id}/plans/${plan.id}/pages`, { method: 'POST', body: file, headers: { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(file.name) } });
          plan.rev = r.plan.rev; plan.size = r.plan.size;
          const desc = await describePdf(planUrl(plan)); // new URL (revision) → reads the merged file
          const base = file.name.replace(/\.(pdf|dwg|dxf)$/i, '');
          const count = r.to - r.from + 1;
          const kept = (plan.pages || []).filter(p => p.n < r.from);
          const fill = desc.filter(d => d.n < r.from && !kept.some(k => k.n === d.n)); // plan never opened before
          const added = desc.filter(d => d.n >= r.from).map(d => ({
            ...d,
            label: count === 1 ? base : `${base} – ${d.n - r.from + 1}`,
            ...(r.cad ? { ftPerPt: r.cad.ftPerPt, scaleLabel: r.cad.scaleLabel } : {}),
          }));
          plan.pages = [...kept, ...fill, ...added].sort((a, b) => a.n - b.n);
          first ??= r.from;
          save();
          delete tileState[plan.id];
          fetchTiles(plan.id, [r.from]);
          toast(`${file.name}: ${count} sheet${count === 1 ? '' : 's'} added to ${plan.name}.${r.cad ? ' Scale set from the drawing.' : ' Set each new sheet\'s scale before measuring.'}`);
        } catch (e) { toast(`${file.name}: ${e.message}`, true); }
      }
      renderPlansMenu();
      if (first) await enterPlan(plan.id, first);
    };
    inp.click();
  }

  /** Step to the previous / next sheet that hasn't been removed. */
  function stepSheet(dir) {
    if (!S.view) return;
    const live = livePages(currentPlan());
    const t = live[live.findIndex(p => p.n === S.view.page) + dir];
    if (t) enterPlan(S.view.planId, t.n);
  }

  function applyScale(ftPerPt, label, scope) {
    const plan = currentPlan();
    if (!plan || !(ftPerPt > 0)) return;
    const pages = scope === 'all' ? plan.pages : [currentPage()];
    for (const pg of pages) {
      pg.ftPerPt = ftPerPt; pg.scaleLabel = label;
      for (const m of S.project.measurements) if (m.sheet?.planId === plan.id && m.sheet.page === pg.n) m.sheet.ftPerPt = ftPerPt;
    }
    toast(`Scale ${label} set on ${scope === 'all' ? `all ${pages.length} sheets` : 'this sheet'}.`);
    renderSheetBar(); renderPlansMenu(); renderMeasurements(); renderPanel(); updateStatus(); save();
  }

  async function openScaleDialog() {
    const pg = currentPage();
    if (!pg) return;
    const r = await modal({
      title: `Scale — ${pg.label}`,
      body: `<p class="muted" style="margin:0;font-size:12.5px">Choose the scale printed on the sheet, or measure a dimension you know. Printed scales assume the PDF is full size (e.g. 24×36 for 1" = 40'); for half-size sets, measure instead.</p>
        <div class="field"><label>Printed scale</label><select class="input" name="preset"><option value="">—</option>${SCALE_PRESETS.map(g => `<optgroup label="${g.group}">${g.items.map(i => `<option value="${i.ftPerPt}" ${pg.ftPerPt && Math.abs(pg.ftPerPt - i.ftPerPt) < 1e-9 ? 'selected' : ''}>${esc(i.label)}</option>`).join('')}</optgroup>`).join('')}</select></div>
        <div class="field"><label>Or custom: 1" on paper =</label><div style="display:flex;gap:8px;align-items:center"><input class="input mono" name="custom" placeholder="e.g. 25" style="width:120px"><span class="muted">feet</span></div></div>
        <label class="check"><input type="checkbox" name="all" ${pg.ftPerPt ? '' : 'checked'}> Apply to every sheet in this PDF</label>
        <div class="setting-row" style="align-items:center"><div><b>Measure a known distance</b><p>Click both ends of a dimension on the sheet (a dimensioned line, a scale bar, a 12' lane), then type its real length.</p></div><button type="button" class="btn" data-cal>${icon('ruler')} Measure</button></div>`,
      submitLabel: 'Use this scale',
      onOpen: (form, close) => form.querySelector('[data-cal]').addEventListener('click', () => { close({ calibrate: true, all: form.elements.namedItem('all').checked }); }),
    });
    if (!r) return;
    if (r.calibrate) { startCalibration(r.all); return; }
    const custom = num(r.custom);
    if (custom) return applyScale(custom / 72, `1" = ${custom}'`, r.all ? 'all' : 'one');
    if (r.preset) {
      const label = SCALE_PRESETS.flatMap(g => g.items).find(i => Math.abs(i.ftPerPt - Number(r.preset)) < 1e-9)?.label || scaleText(Number(r.preset));
      return applyScale(Number(r.preset), label, r.all ? 'all' : 'one');
    }
    toast('Pick a scale, type a custom one, or measure a known distance.');
  }

  function startCalibration(all) {
    S.calibrating = { all };
    S.tool = 'ruler';
    $$('.rail [data-tool]').forEach(b => b.classList.remove('on'));
    draw.start('ruler', '#ff8a5b');
    toast('Click both ends of a known dimension, then press Enter.');
    renderHint(draw.readout());
  }

  async function finishCalibration(geometry) {
    const all = S.calibrating?.all;
    S.calibrating = false;
    const pts = geometry.coordinates.map(c => fromLL(L.latLng(c[1], c[0])));
    const len = ptLength(pts);
    if (len < 5) { toast('Those points are too close together — zoom in and try again.', true); return; }
    const r = await modal({
      title: 'How long is that?',
      body: `<p class="muted" style="margin:0;font-size:12.5px">You measured ${(len / 72).toFixed(2)}" on the sheet.</p>
        <div class="field"><label>Real length</label><input class="input mono" name="len" required placeholder="e.g. 40  ·  12'6&quot;  ·  150 ft"></div>
        <label class="check"><input type="checkbox" name="all" ${all ? 'checked' : ''}> Apply to every sheet in this PDF</label>`,
      submitLabel: 'Set scale',
    });
    if (!r) return;
    const ft = parseFeet(r.len);
    if (!ft) { toast('Could not read that length — try 40 or 12\'6".', true); return; }
    const ftPerPt = ft / len;
    applyScale(ftPerPt, `${scaleText(ftPerPt)} (measured)`, r.all ? 'all' : 'one');
  }

  // measurements — colored line with a 1px black outline; skip details drawn dashed at real-world stripe/gap length
  function dashFor(item, outline) {
    if (item?.lineStyle !== 'skip') return null;
    const ppf = 1 / ftPerPx();
    const d = Math.max(3, (num(item.skipStripeFt) ?? 12) * ppf);
    const gap = Math.max(3, (num(item.skipGapFt) ?? 36) * ppf);
    return outline ? `${(d + 2).toFixed(1)} ${(gap - 2).toFixed(1)}` : `${d.toFixed(1)} ${gap.toFixed(1)}`;
  }
  function styleFor(m, item) {
    const sel = m.id === S.selectedId;
    const other = m.scheduleId !== S.scheduleId;
    const color = itemColor(item);
    const weight = sel ? 6 : 4;
    const opacity = other ? .4 : 1;
    return {
      top: { color, weight, opacity, lineCap: 'butt', lineJoin: 'miter', dashArray: dashFor(item), fill: false },
      under: { color: '#000', weight: weight + 2, opacity, lineCap: 'butt', lineJoin: 'miter', dashArray: dashFor(item, true), dashOffset: '1', fill: false, interactive: true },
      halo: sel ? { color: '#ddf47b', weight: weight + 10, opacity: .55, lineCap: 'round', interactive: false, fill: false } : null,
      areaTop: { color, weight: 2, opacity, fillColor: color, fillOpacity: other ? .1 : .3, lineJoin: 'miter' },
      areaUnder: { color: '#000', weight: 4, opacity, fill: false, lineJoin: 'miter' },
      color, opacity,
    };
  }
  function labelText(m, item) {
    const q = measurementQty(m, item);
    return `${esc(m.itemCode)}  ${fmtQty(q)} ${esc(item?.unit || '')}`;
  }
  function renderMeasurements() {
    measGroup.clearLayers();
    vertexGroup.clearLayers();
    S.measLayers.clear();
    S.underLayers.clear();
    for (const m of S.project.measurements) {
      if (!m.geometry || !inView(m)) continue;
      const item = state.itemsByCode[m.itemCode];
      if (S.hiddenCats.has(item?.category || 'Other')) continue;
      const g = m.geometry;
      let layer, under = [];
      const st = styleFor(m, item);
      if (g.type === 'Point') {
        const abbr = (m.itemCode || '?').replace(/^TYPE /, '').replace(/ T$/, '').slice(0, 4);
        const inner = item?.icon ? `<img src="${itemIconUrl(item)}" alt="">` : esc(abbr);
        layer = L.marker(toLL(g.coordinates), {
          draggable: m.id === S.selectedId,
          icon: L.divIcon({ className: '', iconSize: null, html: `<div class="count-pin ${item?.icon ? 'has-icon' : ''} ${item?.category === 'Signs' ? 'sign-pin' : ''} ${m.id === S.selectedId ? 'sel' : ''}" style="background:${item?.icon ? '#fff' : st.color};opacity:${st.opacity}" title="${esc(m.itemCode)}">${inner}</div>` }),
        });
        layer.on('dragend', e => { snapshot(); m.geometry.coordinates = fromLL(e.target.getLatLng()); changed(); });
      } else if (g.type === 'LineString') {
        const ll = g.coordinates.map(toLL);
        if (st.halo) under.push(L.polyline(ll, st.halo));
        under.push(L.polyline(ll, st.under));
        layer = L.polyline(ll, st.top);
      } else if (g.type === 'Polygon') {
        const ll = g.coordinates.map(r => r.map(toLL));
        if (st.halo) under.push(L.polygon(ll, st.halo));
        under.push(L.polygon(ll, st.areaUnder));
        layer = L.polygon(ll, st.areaTop);
      } else continue;
      const onClick = e => { if (S.tool !== 'pan') return; L.DomEvent.stop(e); select(m.id); };
      [layer, ...under].forEach(l => {
        l.on('click', onClick);
        l.on('add', () => { const elx = l.getElement?.() || l._icon; if (elx) elx.dataset.mid = m.id; });
      });
      if ((S.labels && m.scheduleId === S.scheduleId && g.type !== 'Point') || m.id === S.selectedId) {
        layer.bindTooltip(labelText(m, item), { permanent: true, direction: 'center', className: 'm-label' + (m.id === S.selectedId ? '' : ' dark'), interactive: false });
      }
      under.forEach(u => measGroup.addLayer(u));
      measGroup.addLayer(layer);
      S.measLayers.set(m.id, layer);
      if (under.length) S.underLayers.set(m.id, under);
      if (m.id === S.selectedId && g.type !== 'Point') addVertexHandles(m);
    }
    S.mk?.render();
    renderLayersPanel();
  }

  function addVertexHandles(m) {
    const g = m.geometry;
    const ring = g.type === 'Polygon' ? g.coordinates[0].slice(0, -1) : g.coordinates;
    ring.forEach((c, i) => {
      const h = L.marker(toLL(c), { draggable: true, icon: L.divIcon({ className: 'vtx' }), keyboard: false, zIndexOffset: 1000 });
      h.on('dragstart', snapshot);
      h.on('drag', e => {
        ring[i] = fromLL(e.target.getLatLng());
        let lls;
        if (g.type === 'Polygon') { g.coordinates[0] = [...ring, ring[0]]; lls = g.coordinates.map(r => r.map(toLL)); }
        else lls = ring.map(toLL);
        [S.measLayers.get(m.id), ...(S.underLayers.get(m.id) || [])].forEach(l => l?.setLatLngs(lls));
      });
      h.on('dragend', changed);
      h.on('contextmenu', e => {
        L.DomEvent.stop(e);
        const min = g.type === 'Polygon' ? 3 : 2;
        if (ring.length <= min) return toast('A shape needs at least ' + min + ' points.');
        snapshot();
        ring.splice(i, 1);
        if (g.type === 'Polygon') g.coordinates[0] = [...ring, ring[0]];
        changed();
      });
      h.bindTooltip('Drag to move · right-click to delete', { direction: 'top', offset: [0, -6] });
      vertexGroup.addLayer(h);
    });
    // midpoint handles to insert vertices
    const segs = g.type === 'Polygon' ? ring.length : ring.length - 1;
    for (let i = 0; i < segs; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length];
      const mid = L.circleMarker(toLL([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]), { radius: 4, color: '#171e23', weight: 1.5, fillColor: '#ffffff', fillOpacity: .7 });
      mid.on('mousedown', e => {
        L.DomEvent.stop(e);
        snapshot();
        ring.splice(i + 1, 0, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
        if (g.type === 'Polygon') g.coordinates[0] = [...ring, ring[0]];
        changed();
      });
      mid.bindTooltip('Click to add a point', { direction: 'top' });
      vertexGroup.addLayer(mid);
    }
  }

  async function select(id, zoom = false) {
    S.selectedId = id;
    const m = S.project.measurements.find(x => x.id === id);
    if (m?.geometry && !inView(m)) {
      if (!!m.sheet !== PLANS) { // drawn in the other module — open it there
        sessionStorage.setItem('takeoff.goto', JSON.stringify({ project: S.project.id, select: m.id }));
        await save.flush();
        location.hash = `#/${m.sheet ? 'plans' : 'takeoff'}/${S.project.id}`;
        return;
      }
      if (m.sheet) await enterPlan(m.sheet.planId, m.sheet.page, { keepSelection: true });
      else await exitPlan({ keepSelection: true });
      zoom = true;
    }
    if (m && m.scheduleId !== S.scheduleId) S.scheduleId = m.scheduleId;
    if (m) S.expanded.add(m.itemCode);
    renderMeasurements();
    renderPanel();
    if (zoom && m?.geometry) {
      const l = S.measLayers.get(id);
      if (l?.getBounds) map.fitBounds(l.getBounds(), { maxZoom: 20, padding: [80, 80] });
      else if (l?.getLatLng) map.setView(l.getLatLng(), Math.max(map.getZoom(), 19));
    }
  }

  function fitAll() {
    const ls = [...S.measLayers.values()];
    if (!ls.length) { toast('No measurements to zoom to yet.'); return; }
    map.fitBounds(L.featureGroup(ls).getBounds(), { maxZoom: 20, padding: [60, 60] });
  }

  // ---------- drawing ----------
  const hint = $('#draw-hint');
  const draw = new DrawTool(map, {
    snapPoints: () => {
      const pts = [];
      const b = map.getBounds().pad(.1);
      for (const m of S.project.measurements) {
        const g = m.geometry;
        if (!g || g.type === 'Point' || !inView(m)) continue;
        const cs = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates;
        for (const c of cs) { const ll = toLL(c); if (b.contains(ll)) pts.push(ll); }
        if (pts.length > 3000) break;
      }
      return pts;
    },
    lengthFt: c => (S.view ? ptLength(c.map(x => fromLL(L.latLng(x[1], x[0])))) * (sheetFtPerPt() || 0) : lineLengthFt(c)),
    areaSf: ring => (S.view ? sheetGeometryQty({ type: 'Polygon', coordinates: [ring.map(x => fromLL(L.latLng(x[1], x[0])))] }, sheetFtPerPt()) : polygonAreaSf([ring])),
    onLive: r => renderHint(r),
    onCancel: () => { if (S.calibrating) { S.calibrating = false; } setTool('pan'); },
    onFinish: async ({ geometry, ruler }) => {
      if (S.calibrating) { S.calibrating = false; setTool('pan'); finishCalibration(geometry); return; }
      if (S.view) {
        // drawn on a plan sheet: store PDF-point coordinates + the sheet's scale
        const conv = c => fromLL(L.latLng(c[1], c[0]));
        geometry = geometry.type === 'Point' ? { type: 'Point', coordinates: conv(geometry.coordinates) }
          : geometry.type === 'Polygon' ? { type: 'Polygon', coordinates: geometry.coordinates.map(r => r.map(conv)) }
          : { type: geometry.type, coordinates: geometry.coordinates.map(conv) };
      }
      if (ruler) {
        if (S.rulerLayer) map.removeLayer(S.rulerLayer);
        const q = S.view ? sheetGeometryQty(geometry, sheetFtPerPt()) : geometryQty(geometry);
        S.rulerLayer = L.polyline(geometry.coordinates.map(toLL), { color: '#7fd1ff', weight: 3, dashArray: '5 5' })
          .bindTooltip(`${fmtQty(q, 1)} ft`, { permanent: true, className: 'm-label', direction: 'center' }).addTo(map);
        return;
      }
      const item = state.itemsByCode[S.activeCode];
      if (!item) { toast('Pick a detail from the catalog first.'); return; }
      snapshot();
      const mult = Number($('#mult-input').value) || 1;
      const m = {
        id: uid(), itemCode: item.code, scheduleId: S.scheduleId, location: $('#loc-input').value.trim() || (S.view ? currentPage()?.label || '' : ''),
        geometry, multiplier: mult !== 1 ? mult : undefined, createdAt: new Date().toISOString(),
      };
      if (S.view) {
        m.sheet = { planId: S.view.planId, page: S.view.page, ftPerPt: sheetFtPerPt() };
        if (!m.sheet.ftPerPt && geometry.type !== 'Point') toast('This sheet has no scale yet — set it with the Scale button so lengths count.', true);
      }
      S.project.measurements.push(m);
      S.expanded.add(item.code);
      changed();
      renderHeader();
      if (!m.location && !m.sheet) {
        const c = geometry.type === 'Point' ? geometry.coordinates : (geometry.type === 'Polygon' ? geometry.coordinates[0][0] : geometry.coordinates[0]);
        const street = await streetAt(c[1], c[0], { token: state.settings.imagery?.esriApiKey });
        if (street) { m.location = street; renderPanel(); save(); }
      }
    },
  });

  // ---------- markup (notes only — never counted) ----------
  S.mk = new Markup(map, {
    list: () => S.project.markups,
    toLL, fromLL,
    inView: m => (S.view ? m.sheet?.planId === S.view.planId && m.sheet?.page === S.view.page : !PLANS && !m.sheet),
    stamp: () => ({ by: state.me?.initials || state.me?.username || '', ...(S.view ? { sheet: { planId: S.view.planId, page: S.view.page } } : {}) }),
    onChange: () => { save(); renderMkBar(); },
    onSelect: m => { if (m) { S.mk.color = m.color; if (m.kind !== 'text') S.mk.width = m.width; } renderMkBar(); },
    onExit: () => setTool('pan'),
    askText: async (text = '', size = 16) => {
      const r = await modal({
        title: text ? 'Edit text' : 'Add text',
        body: `<div class="field"><label>Text</label><textarea class="input" name="text" rows="3" style="height:auto" required>${esc(text)}</textarea></div>
          <div class="field"><label>Size</label><select class="input" name="size">${[10, 13, 16, 22, 30, 44].map(n => `<option value="${n}" ${n === Number(size) ? 'selected' : ''}>${n}</option>`).join('')}</select></div>`,
        submitLabel: text ? 'Save' : 'Add',
        onOpen: f => setTimeout(() => f.elements.namedItem('text').focus(), 30),
      });
      return r ? { text: r.text, size: Number(r.size) || 16 } : null;
    },
  });
  try { S.mk.visible = localStorage.getItem('markupsHidden') !== '1'; } catch {}
  S.mk.render();
  function renderMkBar() {
    const bar = $('#mk-bar');
    bar.hidden = S.tool !== 'markup';
    if (bar.hidden) return;
    const mk = S.mk;
    bar.querySelectorAll('[data-mk]').forEach(b => b.classList.toggle('on', b.dataset.mk === mk.mode));
    bar.querySelectorAll('[data-mkc]').forEach(b => b.classList.toggle('on', b.dataset.mkc === mk.color));
    bar.querySelectorAll('[data-mkw]').forEach(b => b.classList.toggle('on', Number(b.dataset.mkw) === mk.width));
    bar.querySelector('[data-mka=delete]').disabled = !mk.selectedId;
    bar.querySelector('[data-mka=undo]').disabled = !mk.undoStack.length;
    bar.querySelector('[data-mka=hide]').classList.toggle('on', !mk.visible);
  }
  $('#mk-bar').addEventListener('click', async e => {
    const b = e.target.closest('button');
    if (!b) return;
    const mk = S.mk;
    if (b.dataset.mk) { S.mkMode = b.dataset.mk; mk.start(b.dataset.mk); }
    else if (b.dataset.mkc) mk.setStyle({ color: b.dataset.mkc });
    else if (b.dataset.mkw) mk.setStyle({ width: Number(b.dataset.mkw) });
    else switch (b.dataset.mka) {
      case 'undo': mk.undo(); break;
      case 'delete': mk.remove(); break;
      case 'hide': mk.setVisible(!mk.visible); try { localStorage.setItem('markupsHidden', mk.visible ? '0' : '1'); } catch {} break;
      case 'clear': {
        const n = S.project.markups.filter(m => (S.view ? m.sheet?.planId === S.view.planId && m.sheet?.page === S.view.page : !m.sheet)).length;
        if (!n) { toast('No markups here.'); break; }
        if (await confirmDialog(`Delete ${n} markup${n === 1 ? '' : 's'}?`, `Every markup on this ${S.view ? 'sheet' : 'map'} is removed. Take-off measurements are not touched.`)) mk.clearView();
        break;
      }
      case 'done': setTool('pan'); return;
    }
    renderMkBar();
  });

  function renderHint(r) {
    if (!draw.active) { hint.hidden = true; return; }
    hint.hidden = false;
    const item = state.itemsByCode[S.activeCode];
    const mode = draw.mode;
    const instr = mode === 'count' ? 'Click to place each item · right-click when done' : r.points === 0 ? 'Click to add a point' : mode === 'area' ? 'Click to add points · click first point or right-click to close' : 'Click to add points · right-click or double-click to finish';
    hint.innerHTML = `<span class="dot">${icon(TOOLS.find(t => t.id === mode)?.icon || 'line')}</span>
      <span>${instr}</span>${r.text ? `<span class="live">${esc(r.text)}</span>` : ''}
      ${mode !== 'ruler' && item ? `<span class="k">${esc(item.code)}${hotkeyForItem(item.code) ? ' · ' + esc(hotkeyForItem(item.code)) : ''}</span>` : ''}
      ${mode !== 'count' ? '<span class="k">RIGHT-CLICK / ENTER finish</span><span class="k">⌫ undo point</span><span class="k">SHIFT 45°</span>' : ''}<span class="k">ESC ${mode === 'count' ? 'done' : 'cancel'}</span>`;
    renderFoot();
  }

  function setTool(t) {
    if (t === 'markup') {
      draw.cancel(true);
      if (S.selectedId) { S.selectedId = null; renderMeasurements(); renderPanel(); }
      S.tool = 'markup';
      $$('.rail [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
      S.mk.start(S.mkMode || 'pen');
      renderMkBar();
      renderHint(draw.readout());
      renderFoot();
      return;
    }
    if (S.tool === 'markup') { S.mk.stop(); S.tool = t; renderMkBar(); }
    if (['line', 'area', 'count'].includes(t)) {
      const item = state.itemsByCode[S.activeCode];
      if (!item) { toast('Search and pick a detail first (bottom of the right panel).'); $('#detail-input')?.focus(); t = 'pan'; }
    }
    S.tool = t;
    $$('.rail [data-tool]').forEach(b => b.classList.toggle('on', b.dataset.tool === t));
    if (t === 'pan') draw.cancel(true);
    else {
      if (S.selectedId) { S.selectedId = null; renderMeasurements(); renderPanel(); }
      const item = state.itemsByCode[S.activeCode];
      draw.start(t, t === 'ruler' ? '#7fd1ff' : itemColor(item));
    }
    renderHint(draw.readout());
    renderFoot();
  }

  // ---------- panel ----------
  function schedule() { return S.project.schedules.find(s => s.id === S.scheduleId) || S.project.schedules[0]; }

  function renderPanel() {
    renderHeader();
    const sch = schedule();
    const calc = computeSchedule(S.project, sch, state.itemsByCode, state.settings);
    // totals (measured only)
    const tot = { LF: 0, SF: 0, EA: 0 };
    calc.lines.forEach(l => { const u = l.item?.unit; if (u in tot && !l.item?.auto) tot[u] += l.measured; });
    $('#totals').innerHTML = Object.entries(tot).map(([u, v]) => `<div class="t"><div class="n">${fmtQty(v)}</div><div class="u">${unitLabel[u]}</div></div>`).join('');
    // schedules
    const nIn = id => S.project.measurements.filter(m => m.scheduleId === id).length;
    $('#sched-tabs').innerHTML = S.project.schedules.map(s => `<button data-sched="${s.id}" class="${s.id === sch.id ? 'on' : ''} ${s.includeInTotal === false ? 'alt' : ''}" title="${esc(s.name)}${s.includeInTotal === false ? ' (alternate — not in total)' : ''} — right-click to rename, move or remove">BS ${esc(s.code)} <span class="sc">${nIn(s.id)}</span></button>`).join('') +
      `<button data-act="add-sched" title="Add bid schedule / alternate">+ Schedule</button>`;
    // items
    $('#items-label').textContent = `ITEMS / ${String(calc.lines.length).padStart(2, '0')}`;
    const byCode = {};
    S.project.measurements.filter(m => m.scheduleId === sch.id).forEach(m => (byCode[m.itemCode] ||= []).push(m));
    $('#tk-items').innerHTML = calc.lines.length ? calc.lines.map(l => {
      const it = l.item;
      const ms = byCode[l.code] || [];
      const open = S.expanded.has(l.code);
      const ctx = ms.length ? [...new Set(ms.map(m => m.location).filter(Boolean))].slice(0, 3).join(', ') || `${ms.length} measurement${ms.length > 1 ? 's' : ''}` : 'Calculated';
      return `<div class="tk-item">
        <div class="row-main" data-expand="${esc(l.code)}">
          ${it?.icon ? itemThumb(it, 30) : `<span class="sw" style="background:${itemColor(it)};border:1px solid #9aa3a0"></span>`}
          <div class="nm"><b>${hotkeyBadge(hotkeyForItem(l.code))}${esc(it?.name || l.code)}${l.automatic && !l.measured ? '<span class="auto">AUTO</span>' : l.automatic ? '<span class="auto">+AUTO</span>' : ''}</b><small>${esc(l.code)} · ${esc(ctx)}</small></div>
          <div class="q"><b>${fmtQty(l.qty)}</b><span>${esc(it?.unit || '')}</span><small>${l.count} meas.${l.automatic ? ' + auto' : ''}</small></div>
        </div>
        ${open && ms.length ? `<div class="tk-meas">${ms.map(m => `<button data-sel="${m.id}" class="${m.id === S.selectedId ? 'sel' : ''}">
          ${icon(m.geometry ? (m.geometry.type === 'Point' ? 'count' : m.geometry.type === 'Polygon' ? 'area' : 'line') : 'edit')}
          <span class="loc">${esc(m.location || (m.geometry ? 'Unnamed location' : 'Manual entry'))}${m.multiplier && m.multiplier !== 1 ? ` ×${m.multiplier}` : ''}</span>
          <span class="v">${fmtQty(measurementQty(m, it))} ${esc(it?.unit || '')}</span></button>`).join('')}</div>` : ''}
      </div>`;
    }).join('') : `<div class="empty" style="padding:26px 10px"><h3>No quantities yet</h3>Search for a detail below, then draw on the map.</div>`;
    // warnings
    const w = [...new Set(calc.warnings)];
    $('#tk-warn').hidden = !w.length;
    $('#tk-warn').innerHTML = w.map(x => `<div>⚠ ${esc(x)}</div>`).join('');
    renderEditor();
    renderActiveItem();
    renderFoot();
  }

  function renderEditor() {
    const m = S.project.measurements.find(x => x.id === S.selectedId);
    const el = $('#editor');
    if (!m) { el.innerHTML = ''; return; }
    const it = state.itemsByCode[m.itemCode];
    const raw = m.geometry ? rawQty(m) : null;
    const onPlan = m.sheet && S.project.plans.find(p => p.id === m.sheet.planId);
    const onPage = onPlan?.pages?.find(p => p.n === m.sheet.page);
    el.innerHTML = `<div class="edit-card">
      <div class="eh"><b>Selected measurement</b><span>
        ${m.geometry ? `<button class="icon-btn" data-act="zoom-sel" title="Zoom to">${icon('crosshair')}</button>` : ''}
        <button class="icon-btn" data-act="del-sel" title="Delete (Del)">${icon('trash')}</button>
        <button class="icon-btn" data-act="close-sel" title="Close">${icon('x')}</button></span></div>
      <div class="field"><label>Detail</label>
        <select class="input" data-f="itemCode">${state.items.filter(i => i.active || i.code === m.itemCode).map(i => `<option value="${esc(i.code)}" ${i.code === m.itemCode ? 'selected' : ''}>${esc(i.code)} — ${esc(i.name)}</option>`).join('')}</select></div>
      <div class="row">
        <div class="field"><label>Schedule</label><select class="input" data-f="scheduleId">${S.project.schedules.map(s => `<option value="${s.id}" ${s.id === m.scheduleId ? 'selected' : ''}>${esc(s.code)} — ${esc(s.name)}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>Location / street</label><input class="input" data-f="location" value="${esc(m.location || '')}"></div>
      <div class="row">
        <div class="field"><label>Multiplier</label><input class="input mono" type="number" step="any" data-f="multiplier" value="${m.multiplier ?? 1}"></div>
        <div class="field"><label>Qty override</label><input class="input mono" type="number" step="any" data-f="qtyOverride" value="${m.qtyOverride ?? ''}" placeholder="${fmtQty(measurementQty({ ...m, qtyOverride: null }, it))}"></div>
      </div>
      <div class="field"><label>Note</label><input class="input" data-f="note" value="${esc(m.note || '')}"></div>
      ${m.sheet ? `<div class="muted" style="font-size:11.5px">${icon('file')} On plan <b>${esc(onPlan?.name || 'removed PDF')}</b> · ${esc(onPage?.label || 'sheet ' + m.sheet.page)} · ${m.sheet.ftPerPt ? esc(onPage?.scaleLabel || '') : '<span style="color:var(--danger)">no scale set</span>'}</div>` : ''}
      <div class="muted mono" style="font-size:11px">${raw !== null ? `Measured ${fmtQty(raw, 1)} ${m.geometry.type === 'Polygon' ? 'SF' : m.geometry.type === 'Point' ? 'EA' : 'LF'}` : 'Manual quantity'}${it?.qtyFactor && it.qtyFactor !== 1 ? ` · item factor ×${it.qtyFactor}` : ''} → billed ${fmtQty(measurementQty(m, it))} ${esc(it?.unit || '')}</div>
    </div>`;
  }

  function renderActiveItem() {
    const it = state.itemsByCode[S.activeCode];
    $('#active-item').innerHTML = it ? `
      <div><div class="section-label">Material</div><div class="v">${esc(it.material || '—')}</div></div>
      <div><div class="section-label">Width</div><div class="v">${it.widthIn ? esc(it.widthIn) + ' in' : '—'}</div></div>
      <div><div class="section-label">Measure</div><div class="v">${esc(METHODS[it.method] || it.method)}${it.qtyFactor && it.qtyFactor !== 1 ? ` ×${it.qtyFactor}` : ''}</div></div>`
      : `<div style="grid-column:1/-1" class="muted">No detail selected — measurements need a catalog detail.</div>`;
  }

  function renderFoot() {
    const it = state.itemsByCode[S.activeCode];
    if (draw.active && draw.mode !== 'count' && draw.mode !== 'ruler') {
      $('#tk-foot').innerHTML = `<button class="btn" data-act="cancel-draw">Cancel</button><button class="btn primary" data-act="finish-draw" ${draw.pts.length < (draw.mode === 'area' ? 3 : 2) ? 'disabled' : ''}>Finish measurement</button>`;
    } else if (draw.active) {
      $('#tk-foot').innerHTML = `<button class="btn" data-act="cancel-draw">Done</button><span class="muted" style="align-self:center;font-size:12px">${draw.mode === 'count' ? `Placing ${esc(it?.code || '')}` : 'Ruler — not saved'}</span>`;
    } else {
      const m = it?.method || 'line';
      $('#tk-foot').innerHTML = `<button class="btn" data-act="undo" ${S.undo.length ? '' : 'disabled'}>${icon('undo')} Undo</button>
        <button class="btn primary" data-act="start-draw" ${it ? '' : 'disabled'}>${icon(m === 'area' ? 'area' : m === 'count' ? 'count' : 'line')} ${m === 'count' ? 'Place' : 'Draw'} ${esc(it?.code || 'measurement')}</button>`;
    }
  }

  // ---------- item picking (shared by detail search + context menus) ----------
  function searchItems(text) {
    const q = String(text || '').trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    return state.items.filter(i => i.active && !i.auto).filter(i => {
      const hay = `${i.code} ${i.name} ${i.category} ${i.keywords || ''} ${i.material || ''}`.toLowerCase();
      return words.every(w => hay.includes(w));
    }).sort((a, b) => (a.code.toLowerCase().startsWith(q) ? -1 : 0) - (b.code.toLowerCase().startsWith(q) ? -1 : 0)).slice(0, 60);
  }
  /** Why a detail search came back empty: the catalog may only hold items that can't be drawn. */
  function noMatchNote(text) {
    if (String(text || '').trim()) return 'No matching details';
    const auto = state.items.filter(i => i.active && i.auto).length;
    const inactive = state.items.filter(i => !i.active).length;
    if (!state.items.length) return 'The item catalog is empty. Add items in Admin → Item catalog.';
    const why = [auto && `${auto} marked <b>Calculated automatically</b>`, inactive && `${inactive} inactive`].filter(Boolean).join(' and ');
    return `No drawable details. The catalog has ${state.items.length} item${state.items.length === 1 ? '' : 's'}${why ? `: ${why}` : ''}. Those are hidden here. In Admin → Item catalog, turn off <b>Calculated automatically</b> (or mark the item active) for anything you draw.`;
  }
  function itemThumb(i, size = 28) {
    return i.icon
      ? `<img class="ithumb" src="${itemIconUrl(i)}" alt="" style="width:${size}px;height:${size}px">`
      : `<span class="sw" style="width:4px;height:${size}px;border-radius:2px;background:${itemColor(i)};border:1px solid #9aa3a0"></span>`;
  }
  function resultRow(i, hl) {
    return `<button data-pick="${esc(i.code)}" class="${hl ? 'hl' : ''}">${itemThumb(i)}<span class="nm"><b>${hotkeyBadge(hotkeyForItem(i.code))}${esc(i.name)}</b><small>${esc(i.code)} · ${esc(i.category)} · ${esc(METHODS[i.method])}</small></span><span class="u">${esc(i.unit)}</span></button>`;
  }
  /** Make `code` the item being measured. Keeps an in-progress shape when the drawing method matches. */
  function useItem(code) {
    const it = state.itemsByCode[code];
    if (!it) return;
    S.activeCode = code;
    localStorage.setItem('activeItem', code);
    renderActiveItem();
    const mode = methodForTool[it.method] || 'line';
    if (draw.active && draw.mode === mode) {
      draw.color = itemColor(it);
      draw._redraw();
      renderHint(draw.readout());
      renderFoot();
    } else setTool(mode);
    toast(`Now measuring ${it.code} — ${it.name}`);
  }

  // ---------- context menus ----------
  const ctx = document.createElement('div');
  ctx.className = 'ctx-menu';
  ctx.hidden = true;
  document.body.appendChild(ctx);
  let ctxHl = 0;
  function placeMenu(ev) {
    ctx.hidden = false;
    const r = ctx.getBoundingClientRect();
    const x = Math.min(ev.clientX, window.innerWidth - r.width - 8);
    const y = Math.min(ev.clientY, window.innerHeight - r.height - 8);
    ctx.style.left = Math.max(8, x) + 'px';
    ctx.style.top = Math.max(8, y) + 'px';
  }
  function closeMenu() { ctx.hidden = true; ctx.innerHTML = ''; }

  /** Right-click on a detail in the take-off list. */
  function openListMenu(ev, code) {
    const it = state.itemsByCode[code];
    const ok = it && it.active && !it.auto;
    ctx.innerHTML = `<div class="ch">${esc(code)}</div>
      <button data-cm="use" data-code="${esc(code)}" ${ok ? '' : 'disabled'}>${icon(it?.method === 'area' ? 'area' : it?.method === 'count' ? 'count' : 'line')} Add to this Measurement</button>
      ${ok ? '' : `<div class="cnote">${it?.auto ? 'Calculated automatically — not drawn.' : 'Item is inactive in the catalog.'}</div>`}
      ${ok ? hotkeyButtons(code) : ''}
      ${moveButtons(S.project.measurements.some(m => m.scheduleId === S.scheduleId && m.itemCode === code) ? { code } : null)}`;
    placeMenu(ev);
  }

  /** Right-click on the map: search for a different item to measure. */
  function openMapMenu(ev, m) {
    const mi = m && state.itemsByCode[m.itemCode];
    ctx.innerHTML = `${m ? `<div class="ch">${esc(m.itemCode)}${m.location ? ' · ' + esc(m.location) : ''}</div>
      ${mi?.active && !mi.auto ? `<button data-cm="use" data-code="${esc(m.itemCode)}">${icon('line')} Measure more ${esc(m.itemCode)}</button>` : ''}
      <button data-cm="select" data-id="${m.id}">${icon('pointer')} Select this measurement</button>${mi?.active && !mi.auto ? hotkeyButtons(m.itemCode) : ''}${moveButtons({ id: m.id, from: m.scheduleId })}<div class="csep"></div>` : ''}
      <div class="ch">Measure a different item</div>
      <div class="csearch">${icon('search')}<input id="ctx-q" placeholder="Search details…" autocomplete="off"></div>
      <div class="cres" id="ctx-res"></div>`;
    ctxHl = 0;
    renderCtxResults();
    placeMenu(ev);
    setTimeout(() => ctx.querySelector('#ctx-q')?.focus(), 0);
  }
  /** "Assign hotkey" entries for a detail. */
  function hotkeyButtons(code) {
    const k = hotkeyForItem(code);
    return `<button data-cm="hotkey" data-code="${esc(code)}">${icon('edit')} ${k ? `Change hotkey (${esc(k)})…` : 'Assign hotkey…'}</button>` +
      (k ? `<button data-cm="hotkey-del" data-code="${esc(code)}">${icon('x')} Remove hotkey ${esc(k)}</button>` : '');
  }
  /** Ask for a key and assign it to `code`. */
  async function assignHotkey(code) {
    const it = state.itemsByCode[code];
    if (!it) return;
    const cur = hotkeyForItem(code);
    let key = cur;
    const r = await modal({
      title: `Hotkey for ${code}`,
      body: `<p class="muted" style="margin:0">${esc(it.name)}. Press the key you want — a letter, a number or F1–F12, with or without Shift. In Aerial and Plans that key picks this item and starts drawing it.</p>
        <div class="field"><label>Hotkey</label><input class="input mono hk-capture" id="hk-cap" readonly value="${esc(cur)}" placeholder="Press a key…"></div>
        <div id="hk-msg" class="help-text"></div>`,
      submitLabel: 'Assign hotkey',
      onOpen: form => {
        const inp = form.querySelector('#hk-cap'), msg = form.querySelector('#hk-msg'), btn = form.querySelector('[type=submit]');
        const show = () => {
          const bad = key ? hotkeyProblem(key) : '';
          const other = key && itemHotkeys()[key];
          msg.style.color = bad ? 'var(--danger)' : '';
          msg.textContent = bad || (other && other !== code ? `${key} is now ${other} — it will move to ${code}.` : '');
          btn.disabled = !key || !!bad;
        };
        inp.addEventListener('keydown', e => {
          if (['Escape', 'Enter', 'Tab', 'Shift'].includes(e.key)) return;
          e.preventDefault(); e.stopPropagation();
          const k = hotkeyFromEvent(e);
          key = k || '';
          inp.value = k || '';
          if (!k) { msg.style.color = 'var(--danger)'; msg.textContent = hotkeyProblem(null); btn.disabled = true; return; }
          show();
        });
        show();
      },
    });
    if (!r || !key || hotkeyProblem(key)) return;
    setItemHotkey(code, key);
    toast(`${key} → ${code}`);
  }
  /** "Move to bid schedule" entries for one measurement ({id}) or every measurement of a detail in this schedule ({code}). */
  function moveButtons(target) {
    if (!target) return '';
    const from = target.from || S.scheduleId;
    const others = S.project.schedules.filter(s => s.id !== from);
    const attr = target.id ? `data-id="${target.id}"` : `data-code="${esc(target.code)}"`;
    return `<div class="csep"></div><div class="ch">${target.id ? 'Move to bid schedule' : `Move all ${esc(target.code)} in BS ${esc(S.project.schedules.find(s => s.id === from)?.code || '')} to`}</div>
      ${others.map(s => `<button data-cm="move" ${attr} data-to="${s.id}">${icon('layers')} BS ${esc(s.code)} — ${esc(s.name)}</button>`).join('')}
      <button data-cm="move-new" ${attr}>${icon('plus')} New bid schedule…</button>`;
  }
  async function moveTo(b, to) {
    const list = b.dataset.id ? S.project.measurements.filter(m => m.id === b.dataset.id)
      : S.project.measurements.filter(m => m.scheduleId === S.scheduleId && m.itemCode === b.dataset.code);
    if (!to) { const s = await addScheduleDialog(S.project); if (!s) return; to = s.id; }
    list.forEach(m => (m.scheduleId = to));
    const sc = S.project.schedules.find(s => s.id === to);
    toast(`${list.length} measurement${list.length === 1 ? '' : 's'} moved to BS ${sc?.code}`);
    changed();
  }
  /** Right-click on a schedule tab. */
  function openSchedMenu(ev, id) {
    const s = S.project.schedules.find(x => x.id === id);
    if (!s) return;
    const n = S.project.measurements.filter(m => m.scheduleId === id).length;
    ctx.innerHTML = `<div class="ch">BS ${esc(s.code)} — ${esc(s.name)} · ${n} measurement${n === 1 ? '' : 's'}</div>
      <button data-cm="sched-rename" data-sid="${id}">${icon('edit')} Rename…</button>
      <button data-cm="sched-total" data-sid="${id}">${icon('file')} ${s.includeInTotal === false ? 'Include in TOTAL BID' : 'Make it an alternate (not in total)'}</button>
      ${S.project.schedules.length > 1 ? `<button data-cm="sched-del" data-sid="${id}">${icon('trash')} Remove schedule…</button>` : ''}`;
    placeMenu(ev);
  }
  async function schedAction(kind, id) {
    const P = S.project, s = P.schedules.find(x => x.id === id);
    if (!s) return;
    if (kind === 'sched-rename') {
      const r = await modal({ title: `Rename BS ${s.code}`, body: `<div class="field"><label>Name (as printed on the quote)</label><input class="input" name="name" value="${esc(s.name)}" required></div>`, submitLabel: 'Rename' });
      if (r) { s.name = r.name; changed(); }
    } else if (kind === 'sched-total') { s.includeInTotal = s.includeInTotal === false; changed(); }
    else if (kind === 'sched-del') {
      const mine = P.measurements.filter(m => m.scheduleId === id);
      const others = P.schedules.filter(x => x.id !== id);
      const r = await modal({
        title: `Remove BS ${s.code} — ${s.name}`,
        body: mine.length ? `<p>This schedule has ${mine.length} measurement${mine.length === 1 ? '' : 's'}.</p>
          <div class="field"><label>What happens to them</label><select class="input" name="dest">${others.map(o => `<option value="${o.id}">Move to BS ${esc(o.code)} — ${esc(o.name)}</option>`).join('')}<option value="__delete">Delete them</option></select></div>`
          : '<p>The schedule has no measurements.</p>',
        submitLabel: 'Remove schedule',
      });
      if (!r) return;
      if (r.dest === '__delete') P.measurements = P.measurements.filter(m => m.scheduleId !== id);
      else mine.forEach(m => (m.scheduleId = r.dest || others[0].id));
      P.schedules = others;
      if (S.scheduleId === id) S.scheduleId = others[0].id;
      changed();
    }
  }
  function renderCtxResults() {
    const box = ctx.querySelector('#ctx-res');
    if (!box) return;
    const list = searchItems(ctx.querySelector('#ctx-q').value).slice(0, 8);
    ctxHl = Math.min(ctxHl, Math.max(0, list.length - 1));
    box.innerHTML = list.length ? list.map((i, k) => resultRow(i, k === ctxHl)).join('') : `<div class="cnote">${noMatchNote(ctx.querySelector('#ctx-q').value)}</div>`;
  }
  ctx.addEventListener('input', e => { if (e.target.id === 'ctx-q') { ctxHl = 0; renderCtxResults(); } });
  ctx.addEventListener('keydown', e => {
    e.stopPropagation();
    const rows = [...ctx.querySelectorAll('#ctx-res [data-pick]')];
    if (e.key === 'ArrowDown') { ctxHl = Math.min(ctxHl + 1, rows.length - 1); renderCtxResults(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { ctxHl = Math.max(ctxHl - 1, 0); renderCtxResults(); e.preventDefault(); }
    else if (e.key === 'Enter') { e.preventDefault(); const r = rows[ctxHl]; if (r) { closeMenu(); useItem(r.dataset.pick); } }
    else if (e.key === 'Escape') closeMenu();
  });
  ctx.addEventListener('mousedown', e => {
    const b = e.target.closest('[data-pick],[data-cm]');
    if (!b || b.disabled) return;
    e.preventDefault();
    closeMenu();
    if (b.dataset.pick) useItem(b.dataset.pick);
    else if (b.dataset.cm === 'use') useItem(b.dataset.code);
    else if (b.dataset.cm === 'select') { setTool('pan'); select(b.dataset.id); }
    else if (b.dataset.cm === 'hotkey') assignHotkey(b.dataset.code);
    else if (b.dataset.cm === 'hotkey-del') { setItemHotkey(b.dataset.code, null); toast(`Hotkey removed from ${b.dataset.code}`); }
    else if (b.dataset.cm === 'move') moveTo(b, b.dataset.to);
    else if (b.dataset.cm === 'move-new') moveTo(b, null);
    else if (b.dataset.cm.startsWith('sched-')) schedAction(b.dataset.cm, b.dataset.sid);
  });
  ctx.addEventListener('contextmenu', e => e.preventDefault());
  const outsideCtx = e => { if (!ctx.hidden && !ctx.contains(e.target)) closeMenu(); };
  document.addEventListener('mousedown', outsideCtx, true);

  // detail search
  function initDetailSearch() {
    const wrap = $('#detail-search');
    let hl = 0, open = false;
    wrap.innerHTML = `<div class="box"><div class="in">${icon('search')}<input id="detail-input" placeholder="Search details: D.22, stop, crosswalk, type d…" autocomplete="off"></div><div class="res" id="detail-res" hidden></div></div>`;
    const input = wrap.querySelector('input'), res = wrap.querySelector('.res');
    const matches = () => searchItems(input.value);
    const draw_ = () => {
      if (!open) { res.hidden = true; return; }
      const list = matches();
      hl = Math.min(hl, Math.max(0, list.length - 1));
      res.hidden = false;
      res.innerHTML = `<div class="rh"><span>${list.length} matching detail${list.length === 1 ? '' : 's'}</span><span>COMPANY CATALOG</span></div>` +
        (list.length ? list.map((i, k) => resultRow(i, k === hl)).join('') : `<div class="cnote" style="padding:10px 14px;color:var(--muted-2);font-size:12px">${noMatchNote(input.value)}</div>`) +
        `<div class="keys"><span>↑ ↓ navigate</span><span>↵ select</span><span>⇧↵ hotkey</span><span>esc close</span></div>`;
      res.querySelector('.hl')?.scrollIntoView({ block: 'nearest' });
    };
    const pick = code => {
      input.value = '';
      open = false; draw_();
      input.blur();
      useItem(code);
    };
    input.addEventListener('focus', () => { open = true; draw_(); });
    input.addEventListener('input', () => { hl = 0; open = true; draw_(); });
    input.addEventListener('blur', () => setTimeout(() => { open = false; draw_(); }, 150));
    input.addEventListener('keydown', e => {
      const list = matches();
      if (e.key === 'ArrowDown') { hl = Math.min(hl + 1, list.length - 1); draw_(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { hl = Math.max(hl - 1, 0); draw_(); e.preventDefault(); }
      else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); if (list[hl]) { const c = list[hl].code; input.blur(); assignHotkey(c); } }
      else if (e.key === 'Enter') { if (list[hl]) pick(list[hl].code); e.preventDefault(); }
      else if (e.key === 'Escape') { input.blur(); }
    });
    res.addEventListener('mousedown', e => { const b = e.target.closest('[data-pick]'); if (b) { e.preventDefault(); pick(b.dataset.pick); } });
  }

  // geocoder search
  function initGeoSearch() {
    const input = $('#geo-search'), box = $('#geo-results');
    let results = [], hl = 0, seq = 0;
    const show = () => {
      box.hidden = !results.length;
      box.innerHTML = results.map((r, i) => `<button data-i="${i}" class="${i === hl ? 'hl' : ''}">${esc(r.label)}<small>${esc(r.sub || '')}</small></button>`).join('');
    };
    const go = async r => {
      try {
        const loc = await resolve(r, { token: state.settings.imagery?.esriApiKey });
        if (loc.bounds && !loc.zoom) map.fitBounds(loc.bounds, { maxZoom: 19 });
        else map.setView([loc.lat, loc.lng], loc.zoom || 19);
        input.value = loc.label || r.label;
        seq++; results = []; show(); input.blur();
        if (!S.project.location) { S.project.location = { lat: loc.lat, lng: loc.lng, zoom: map.getZoom(), address: loc.label }; save(); }
      } catch (e) { toast(e.message, true); }
    };
    const run = debounce(async () => {
      const q = input.value.trim();
      if (q.length < 3) { results = []; show(); return; }
      const my = ++seq;
      try {
        const r = await suggest(q, { center: map.getCenter(), token: state.settings.imagery?.esriApiKey });
        if (my === seq && document.activeElement === input) { results = r; hl = 0; show(); }
      } catch (e) { console.warn(e); }
    }, 220);
    input.addEventListener('input', run);
    input.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') { hl = Math.min(hl + 1, results.length - 1); show(); e.preventDefault(); }
      else if (e.key === 'ArrowUp') { hl = Math.max(hl - 1, 0); show(); e.preventDefault(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (results[hl]) go(results[hl]); else if (input.value.trim()) go({ text: input.value.trim(), label: input.value.trim() }); }
      else if (e.key === 'Escape') { results = []; show(); input.blur(); }
      e.stopPropagation();
    });
    box.addEventListener('mousedown', e => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); go(results[Number(b.dataset.i)]); } });
    input.addEventListener('blur', () => setTimeout(() => { results = []; show(); }, 150));
  }

  // ---------- dialogs ----------
  async function manualEntry() {
    const sch = schedule();
    const r = await modal({
      title: 'Add item by quantity',
      body: `<p class="muted" style="margin:0">For quantities taken from plans or a field count instead of the map.</p>
        <div class="field"><label>Detail</label><input class="input" name="code" list="dl-items" required value="${esc(S.activeCode || '')}" placeholder="Type to search the catalog"><datalist id="dl-items">${state.items.filter(i => i.active).map(i => `<option value="${esc(i.code)}">${esc(i.name)} (${esc(i.unit)})</option>`).join('')}</datalist></div>
        <div class="row"><div class="field"><label>Quantity</label><input class="input mono" name="qty" type="number" step="any" required></div>
        <div class="field"><label>Schedule</label><select class="input" name="sched">${S.project.schedules.map(s => `<option value="${s.id}" ${s.id === sch.id ? 'selected' : ''}>${esc(s.code)} — ${esc(s.name)}</option>`).join('')}</select></div></div>
        <div class="field"><label>Location / street</label><input class="input" name="location"></div>
        <div class="field"><label>Note</label><input class="input" name="note"></div>`,
      submitLabel: 'Add to take-off',
    });
    if (!r) return;
    if (!state.itemsByCode[r.code]) return toast(`"${r.code}" is not in the catalog.`, true);
    snapshot();
    S.project.measurements.push({ id: uid(), itemCode: r.code, scheduleId: r.sched, location: r.location, note: r.note, geometry: null, qtyOverride: Number(r.qty), createdAt: new Date().toISOString() });
    S.expanded.add(r.code);
    changed();
  }

  async function addSchedule() {
    const sc = await addScheduleDialog(S.project);
    if (!sc) return;
    S.scheduleId = sc.id;
    changed();
    toast(`BS ${sc.code} added — new measurements go into it. Right-click a measurement to move it between schedules.`);
  }

  async function addLayer() {
    const company = state.me?.role === 'admin';
    const r = await modal({
      title: 'Add map layer',
      body: `<p class="muted" style="margin:0">Paste an ArcGIS REST service (MapServer, ImageServer, FeatureServer), a WMS endpoint, or an XYZ tile URL like <span class="mono">https://…/{z}/{x}/{y}.png</span>. County GIS parcels, city aerials and agency imagery all work.</p>
        <div class="field"><label>Service URL</label><input class="input mono" name="url" required placeholder="https://gis.county.gov/arcgis/rest/services/Imagery/MapServer"></div>
        <div class="row"><div class="field"><label>Type</label><select class="input" name="type"><option value="">Detect automatically</option>${Object.entries(LAYER_TYPES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
        <div class="field"><label>Name</label><input class="input" name="name" placeholder="Optional"></div></div>
        <div class="row"><div class="field"><label>WMS layers / ArcGIS layer ids</label><input class="input mono" name="layers" placeholder="e.g. 0,2 or imagery_2024"></div>
        <div class="field"><label>Opacity</label><input class="input mono" name="opacity" type="number" min="0.1" max="1" step="0.1" value="1"></div></div>
        <label class="check"><input type="checkbox" name="basemap"> Use as a base imagery option (instead of an overlay)</label>
        <label class="check"><input type="checkbox" name="company" ${company ? '' : 'disabled'}> Save for every project (company layer${company ? '' : ' — unlock Admin first'})</label>`,
      submitLabel: 'Add layer',
    });
    if (!r) return;
    let type = r.type || guessType(r.url);
    let name = r.name;
    if (type.startsWith('arcgis') && (!name || !r.type)) {
      try {
        const info = await describeArcgis(r.url, state.settings.imagery?.esriApiKey);
        name ||= info.name;
        if (!r.type && type === 'arcgis-tile' && !info.tiled) type = 'arcgis-dynamic';
      } catch (e) { toast('Could not read service info: ' + e.message, true); }
    }
    const def = { id: uid(), name: name || r.url.split('/').slice(2, 3)[0], type, url: r.url.trim(), layers: r.layers, opacity: Number(r.opacity) || 1, basemap: !!r.basemap, visible: true };
    if (r.company || r.basemap) {
      const layers = [...(state.settings.imagery?.customLayers || []), def];
      try {
        state.settings = await api('/api/settings', { method: 'PUT', body: { imagery: { ...state.settings.imagery, customLayers: layers } } });
      } catch (e) { toast(e.message, true); return; }
      if (def.basemap) { renderImageryMenu(); setBasemap('custom-' + def.id); return; }
    } else {
      S.project.layers.push(def);
      save();
    }
    buildOverlays();
    toast(`Added layer "${def.name}"`);
  }

  async function importFile() {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = '.kml,.kmz,.geojson,.json,.csv';
    inp.onchange = async () => {
      const file = inp.files[0];
      if (!file) return;
      let fc;
      try { fc = await readGeoFile(file); } catch (e) { toast(e.message, true); return; }
      if (!fc.features.length) return toast('No features found in that file.', true);
      const kinds = { line: 0, area: 0, count: 0 };
      fc.features.forEach(f => { const t = f.geometry.type; kinds[t.includes('Polygon') ? 'area' : t.includes('Point') ? 'count' : 'line']++; });
      const opt = method => `<option value="">— skip —</option>` + state.items.filter(i => i.active && i.method === method).map(i => `<option value="${esc(i.code)}" ${i.code === S.activeCode ? 'selected' : ''}>${esc(i.code)} — ${esc(i.name)}</option>`).join('');
      const r = await modal({
        title: `Import ${file.name}`,
        body: `<p class="muted" style="margin:0">${fc.features.length} features: ${kinds.line} lines, ${kinds.area} areas, ${kinds.count} points.</p>
          <label class="check"><input type="radio" name="as" value="overlay" checked style="accent-color:var(--ink-900)"> Show as a reference layer (trace over it)</label>
          <label class="check"><input type="radio" name="as" value="meas" style="accent-color:var(--ink-900)"> Convert to take-off measurements in schedule ${esc(schedule().code)}</label>
          <div class="field"><label>Lines become</label><select class="input" name="line">${opt('line')}</select></div>
          <div class="field"><label>Areas become</label><select class="input" name="area">${opt('area')}</select></div>
          <div class="field"><label>Points become</label><select class="input" name="count">${opt('count')}</select></div>
          <p class="muted" style="margin:0;font-size:11.5px">Placemarks named with an item code (e.g. "D.22 T 6") use that item automatically.</p>`,
        submitLabel: 'Import',
      });
      if (!r) return;
      if (r.as === 'overlay') {
        S.project.overlays.push({ id: uid(), name: file.name, data: fc, visible: true });
        buildOverlays();
        map.fitBounds(L.geoJSON(fc).getBounds(), { maxZoom: 19 });
        save();
        return;
      }
      snapshot();
      let n = 0;
      const explode = f => {
        const g = f.geometry;
        if (g.type.startsWith('Multi')) return g.coordinates.map(c => ({ ...f, geometry: { type: g.type.slice(5), coordinates: c } }));
        return [f];
      };
      for (const f of fc.features.flatMap(explode)) {
        const kind = f.geometry.type === 'Polygon' ? 'area' : f.geometry.type === 'Point' ? 'count' : 'line';
        const named = f.properties?.name && state.itemsByCode[f.properties.name.trim()];
        const code = named ? f.properties.name.trim() : r[kind];
        if (!code) continue;
        S.project.measurements.push({ id: uid(), itemCode: code, scheduleId: S.scheduleId, location: f.properties?.folder || (named ? '' : f.properties?.name) || '', note: f.properties?.description?.slice(0, 200) || '', geometry: f.geometry, createdAt: new Date().toISOString() });
        n++;
      }
      changed();
      fitAll();
      toast(`Imported ${n} measurement${n === 1 ? '' : 's'}.`);
    };
    inp.click();
  }

  async function editProject() {
    const p = S.project;
    const r = await modal({
      title: 'Project details',
      body: `<div class="row"><div class="field"><label>Quote #</label><input class="input mono" name="quoteNumber" value="${esc(p.quoteNumber)}"></div></div>
        <div class="field"><label>Agency</label><input class="input" name="agency" value="${esc(p.agency)}"></div>
        <div class="field"><label>Project</label><input class="input" name="title" value="${esc(p.title)}"></div>
        <div class="field"><label>Bid date</label><input class="input" type="date" name="bidDate" value="${esc(p.bidDate)}"></div>`,
    });
    if (!r) return;
    delete r.__form;
    Object.assign(p, r);
    await api(`/api/projects/${p.id}`, { method: 'PUT', body: r });
    renderHeader();
  }

  // ---------- events ----------
  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-tool],[data-act],[data-sched],[data-expand],[data-sel],[data-base],[data-view],[data-zoom],[data-rmov],[data-sheet],[data-delplan],[data-delpage],[data-addpages],[data-restore]');
    if (!t) return;
    if (t.dataset.tool) return setTool(t.dataset.tool);
    if (t.dataset.sched) { S.scheduleId = t.dataset.sched; renderMeasurements(); renderPanel(); return; }
    if (t.dataset.expand) { const c = t.dataset.expand; S.expanded.has(c) ? S.expanded.delete(c) : S.expanded.add(c); renderPanel(); return; }
    if (t.dataset.sel) return select(t.dataset.sel, true);
    if (t.dataset.sheet) { root.querySelectorAll('.dropdown .menu').forEach(m => (m.hidden = true)); const [pid, n] = t.dataset.sheet.split(':'); return enterPlan(pid, Number(n)); }
    if (t.dataset.delplan) { e.stopPropagation(); root.querySelectorAll('.dropdown .menu').forEach(m => (m.hidden = true)); return deletePlan(t.dataset.delplan); }
    if (t.dataset.delpage) { e.stopPropagation(); root.querySelectorAll('.dropdown .menu').forEach(m => (m.hidden = true)); const [pid, n] = t.dataset.delpage.split(':'); return removeSheet(pid, Number(n)); }
    if (t.dataset.addpages) { e.stopPropagation(); root.querySelectorAll('.dropdown .menu').forEach(m => (m.hidden = true)); return addPages(t.dataset.addpages); }
    if (t.dataset.restore) { e.stopPropagation(); return restoreSheets(t.dataset.restore); }
    if (t.dataset.base) { $('#imagery-dd .menu').hidden = true; if (S.view) await exitPlan(); return setBasemap(t.dataset.base); }
    if (t.dataset.view) {
      if (S.view) await exitPlan();
      const id = localStorage.getItem(t.dataset.view === 'Map' ? 'basemap-map' : 'basemap-sat') || (t.dataset.view === 'Map' ? 'esri-streets' : 'esri-imagery');
      return setBasemap(id);
    }
    if (t.dataset.zoom) return map.setZoom(Math.round(map.getZoom()) + Number(t.dataset.zoom));
    if (t.dataset.rmov) {
      e.preventDefault();
      const id = t.dataset.rmov;
      S.project.layers = S.project.layers.filter(l => l.id !== id);
      S.project.overlays = S.project.overlays.filter(l => l.id !== id);
      buildOverlays(); save(); return;
    }
    const act = t.dataset.act;
    const closeMenus = () => root.querySelectorAll('.dropdown .menu').forEach(m => (m.hidden = true));
    switch (act) {
      case 'file': { const m = $('#file-dd .menu'); const was = m.hidden; closeMenus(); m.hidden = !was; break; }
      case 'imagery': { const m = $('#imagery-dd .menu'); const was = m.hidden; closeMenus(); m.hidden = !was; break; }
      case 'plans': {
        renderPlansMenu(); const m = $('#plans-menu'); const was = m.hidden; closeMenus(); m.hidden = !was;
        if (was) Promise.all(S.project.plans.filter(pl => !tileState[pl.id]).map(pl => fetchTiles(pl.id))).then(r => { if (r.length && !m.hidden) renderPlansMenu(); });
        break;
      }
      case 'upload-plan': closeMenus(); uploadPlan(); break;
      case 'to-map': closeMenus(); exitPlan(); break;
      case 'download-plan': {
        closeMenus();
        const plan = currentPlan();
        if (!plan) { toast('Open a plan first.'); break; }
        const a = document.createElement('a'); a.href = `/api/projects/${S.project.id}/plans/${plan.id}/original`; a.download = plan.name; document.body.appendChild(a); a.click(); a.remove();
        break;
      }
      case 'scale': openScaleDialog(); break;
      case 'sheet-prev': stepSheet(-1); break;
      case 'sheet-next': stepSheet(1); break;
      case 'add-pages': closeMenus(); if (currentPlan()) addPages(currentPlan().id); else toast('Open a plan first.'); break;
      case 'remove-sheet': closeMenus(); if (S.view) removeSheet(S.view.planId, S.view.page); else toast('Open a plan first.'); break;
      case 'remove-plan': closeMenus(); if (currentPlan()) deletePlan(currentPlan().id); else toast('Open a plan first.'); break;
      case 'import': closeMenus(); importFile(); break;
      case 'addlayer': closeMenus(); addLayer(); break;
      case 'export-kml': closeMenus(); download(`${S.project.quoteNumber || 'takeoff'}.kml`, toKml(S.project, state.itemsByCode), 'application/vnd.google-earth.kml+xml'); break;
      case 'export-geojson': closeMenus(); location.href = `/api/projects/${S.project.id}/takeoff.geojson`; break;
      case 'edit-project': closeMenus(); editProject(); break;
      case 'prefs': openPreferences(); break;
      case 'labels': S.labels = !S.labels; t.classList.toggle('on', !S.labels); renderMeasurements(); break;
      case 'fit': fitAll(); break;
      case 'manual': manualEntry(); break;
      case 'add-sched': addSchedule(); break;
      case 'start-draw': { const it = state.itemsByCode[S.activeCode]; setTool(methodForTool[it?.method] || 'line'); break; }
      case 'finish-draw': draw.finish(); break;
      case 'cancel-draw': setTool('pan'); break;
      case 'undo': undo(); break;
      case 'zoom-sel': select(S.selectedId, true); break;
      case 'close-sel': select(null); break;
      case 'del-sel': deleteSelected(); break;
    }
  });
  document.addEventListener('mousedown', outsideMenus);
  function outsideMenus(e) { if (!e.target.closest('.dropdown')) root.querySelectorAll('.dropdown .menu').forEach(m => (m.hidden = true)); }

  $('#sheet-bar').addEventListener('change', e => { if (e.target.id === 'sheet-select' && S.view) enterPlan(S.view.planId, Number(e.target.value)); });
  $('#sched-tabs').addEventListener('contextmenu', e => {
    const b = e.target.closest('[data-sched]');
    if (!b) return;
    e.preventDefault();
    openSchedMenu(e, b.dataset.sched);
  });
  $('#tk-items').addEventListener('contextmenu', e => {
    const row = e.target.closest('[data-expand]');
    if (!row) return;
    e.preventDefault();
    openListMenu(e, row.dataset.expand);
  });

  $('#layers-panel').addEventListener('change', e => {
    const c = e.target.dataset.cat, o = e.target.dataset.ov;
    if (c) { e.target.checked ? S.hiddenCats.delete(c) : S.hiddenCats.add(c); renderMeasurements(); }
    if (o) {
      const entry = S.overlayLayers.get(o);
      if (!entry) return;
      entry.def.visible = e.target.checked;
      e.target.checked ? overlayGroup.addLayer(entry.layer) : overlayGroup.removeLayer(entry.layer);
      const pl = S.project.layers.find(l => l.id === o) || S.project.overlays.find(l => l.id === o);
      if (pl) { pl.visible = e.target.checked; save(); }
    }
  });

  $('#editor').addEventListener('change', e => {
    const f = e.target.dataset.f;
    if (!f) return;
    const m = S.project.measurements.find(x => x.id === S.selectedId);
    if (!m) return;
    snapshot();
    let v = e.target.value;
    if (f === 'multiplier') v = v === '' ? undefined : Number(v);
    if (f === 'qtyOverride') v = v === '' ? null : Number(v);
    m[f] = v;
    if (f === 'scheduleId') S.scheduleId = v;
    if (f === 'itemCode') S.expanded.add(v);
    changed();
  });

  function deleteSelected() {
    const i = S.project.measurements.findIndex(x => x.id === S.selectedId);
    if (i < 0) return;
    snapshot();
    S.project.measurements.splice(i, 1);
    S.selectedId = null;
    changed();
    toast('Measurement deleted — Ctrl+Z to undo');
  }
  function undo() {
    if (draw.active && draw.pts.length) return draw.undo();
    const prev = S.undo.pop();
    if (!prev) return;
    S.project.measurements = JSON.parse(prev);
    if (!S.project.measurements.some(m => m.id === S.selectedId)) S.selectedId = null;
    changed();
  }

  function onKey(e) {
    const tag = e.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target.isContentEditable;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !PLANS) { e.preventDefault(); $('#geo-search').focus(); return; }
    if (typing) return;
    if (e.key === '/') { e.preventDefault(); $('#detail-input').focus(); return; }
    if (!e.repeat && document.querySelector('.modal-backdrop') == null) {
      const hk = hotkeyFromEvent(e), code = hk && itemHotkeys()[hk];
      if (code) {
        e.preventDefault(); e.stopPropagation();
        const it = state.itemsByCode[code];
        if (!it) toast(`Hotkey ${hk}: ${code} is no longer in the catalog.`, true);
        else if (!it.active || it.auto) toast(`Hotkey ${hk}: ${code} is ${it.auto ? 'calculated automatically' : 'inactive in the catalog'}.`, true);
        else { closeMenu(); useItem(code); }
        return;
      }
    }
    if (S.tool === 'markup' && !(e.key === 'v' || e.key === 'V' || e.key === 'PageDown' || e.key === 'PageUp') && !TOOLS.some(t => t.key.toLowerCase() === e.key.toLowerCase() && !e.ctrlKey && !e.metaKey)) return;
    if (S.view && (e.key === 'PageDown' || e.key === 'PageUp')) { e.preventDefault(); stepSheet(e.key === 'PageDown' ? 1 : -1); return; }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !draw.active) { e.preventDefault(); undo(); return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tool = TOOLS.find(t => t.key.toLowerCase() === e.key.toLowerCase());
    if (tool) { setTool(tool.id); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && S.selectedId && !draw.active) { e.preventDefault(); deleteSelected(); }
    if (e.key === 'Escape' && S.selectedId) select(null);
    if (e.key === 'Escape' && S.rulerLayer) { map.removeLayer(S.rulerLayer); S.rulerLayer = null; }
  }
  document.addEventListener('keydown', onKey);

  $('#loc-input').addEventListener('keydown', e => e.stopPropagation());

  // map status
  const ftPerPx = () => {
    if (S.view) {
      const a = map.latLngToContainerPoint(ptToLatLng([0, 0])), b = map.latLngToContainerPoint(ptToLatLng([1000, 0]));
      const pxPerPt = Math.max(1e-9, a.distanceTo(b) / 1000);
      return (sheetFtPerPt() || 1 / 72) / pxPerPt;
    }
    const c = map.getCenter();
    return (156543.03392 * Math.cos(c.lat * Math.PI / 180) / Math.pow(2, map.getZoom())) * 3.28084;
  };
  function updateStatus() {
    const z = map.getZoom();
    $('#sb-zoom').textContent = `ZOOM ${Number.isInteger(z) ? z : z.toFixed(1)}  /  IMPERIAL`;
    $('#sb-earth').hidden = !!S.view || PLANS;
    $('#sb-imagery').textContent = S.view ? `${currentPlan()?.name || ''} · ${currentPage()?.label || ''}` : ($('#imagery-name').textContent || '');
    if (S.view && !sheetFtPerPt()) { $('#sb-scale').textContent = 'no scale set'; $('#sb-scale-bar').style.width = '0px'; return; }
    const fpp = ftPerPx();
    const target = fpp * 90;
    const nice = [1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2640, 5280, 10560, 26400, 52800].find(n => n >= target * .6) || 52800;
    $('#sb-scale-bar').style.width = Math.round(nice / fpp) + 'px';
    $('#sb-scale').textContent = nice >= 5280 ? `${nice / 5280} mi` : `${nice} ft`;
    const c = map.getCenter();
    const alt = Math.round(35200000 / Math.pow(2, z));
    $('#sb-earth').href = `https://earth.google.com/web/@${c.lat.toFixed(6)},${c.lng.toFixed(6)},0a,${alt}d,35y,0h,0t,0r`;
  }
  map.on('zoomend moveend', updateStatus);
  map.on('mousemove', e => {
    if (S.view) {
      const [x, y] = latLngToPt(e.latlng);
      $('#sb-coords').textContent = `SHEET ${(x / 72).toFixed(2)}", ${(y / 72).toFixed(2)}"`;
      return;
    }
    const { lat, lng } = e.latlng;
    $('#sb-coords').textContent = `${Math.abs(lat).toFixed(5)}° ${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lng).toFixed(5)}° ${lng >= 0 ? 'E' : 'W'}`;
  });
  map.on('click', () => { if (S.tool === 'pan' && S.selectedId) select(null); });
  const midAt = target => target?.closest?.('[data-mid]')?.dataset.mid;
  const stopRight = rightButton(map, {
    getMode: () => prefs().rightButton,
    // while a line/area has points (or count is placing), a plain right-click ends it in either preference mode
    isDrawing: () => draw.active && (draw.mode === 'count' || draw.pts.length > 0),
    onMenu: ev => {
      const m = S.project.measurements.find(x => x.id === midAt(ev.target));
      openMapMenu(ev, m);
    },
    onFinish: ev => {
      if (draw.active) {
        if (draw.mode === 'count') { setTool('pan'); return; }
        if (draw.pts.length >= (draw.mode === 'area' ? 3 : 2)) { draw.finish(); return; }
        if (draw.pts.length) { toast(`Add at least ${draw.mode === 'area' ? 3 : 2} points before finishing.`); return; }
      }
      const m = S.project.measurements.find(x => x.id === midAt(ev.target));
      openMapMenu(ev, m);
    },
  });
  const applyLeftPref = () => { prefs().leftButton === 'drawPan' ? map.dragging.enable() : map.dragging.disable(); };
  applyLeftPref();
  window.addEventListener('prefs-changed', applyLeftPref);
  const onPrefs = () => { renderPanel(); if (draw.active) renderHint(draw.readout()); };
  window.addEventListener('prefs-changed', onPrefs);
  map.on('movestart zoomstart', closeMenu);
  map.on('zoomend', () => { if (S.project.measurements.some(m => state.itemsByCode[m.itemCode]?.lineStyle === 'skip')) renderMeasurements(); });
  let alive = true;
  map.on('moveend', debounce(() => {
    if (!alive || !S.project.location || S.view) return;
    const c = map.getCenter();
    S.project.location = { ...S.project.location, lat: c.lat, lng: c.lng, zoom: map.getZoom() };
    save();
  }, 1500));

  // ---------- init ----------
  initDetailSearch();
  let goto = null;
  try { goto = JSON.parse(sessionStorage.getItem('takeoff.goto') || 'null'); } catch {}
  if (goto?.project !== S.project.id) goto = null;
  else sessionStorage.removeItem('takeoff.goto');
  const gotoM = goto && S.project.measurements.find(m => m.id === goto.select);
  if (PLANS) {
    map.removeLayer(overlayGroup);
    renderPlansMenu();
    renderSheetBar();
    renderMeasurements();
    renderPanel();
    updateStatus();
    setTool('pan');
    setTimeout(() => map.invalidateSize(), 50);
    let last = null;
    try { last = JSON.parse(localStorage.getItem('plans.last.' + S.project.id) || 'null'); } catch {}
    const target = gotoM?.sheet || (last && S.project.plans.some(p => p.id === last.planId) ? last : null) || (S.project.plans[0] ? { planId: S.project.plans[0].id, page: 1 } : null);
    if (target) await enterPlan(target.planId, target.page, { keepSelection: !!gotoM });
    if (gotoM) select(gotoM.id, true);
  } else {
    initGeoSearch();
    await setBasemap(S.baseId);
    renderPlansMenu();
    renderSheetBar();
    buildOverlays();
    renderMeasurements();
    renderPanel();
    updateStatus();
    setTool('pan');
    if (gotoM && !gotoM.sheet) select(gotoM.id, true);
    else if (!loc?.lat && S.measLayers.size) fitAll();
    setTimeout(() => map.invalidateSize(), 50);
    if (!loc?.lat && !S.project.measurements.length) setTimeout(() => $('#geo-search').focus(), 100);
  }

  return async () => {
    alive = false;
    document.removeEventListener('keydown', onKey);
    document.removeEventListener('mousedown', outsideMenus);
    document.removeEventListener('mousedown', outsideCtx, true);
    ctx.remove();
    stopPan(); stopWheel(); stopRight();
    clearTimeout(tilePoll);
    S.sheet?.dispose?.();
    closePdfs();
    window.removeEventListener('prefs-changed', applyLeftPref);
    window.removeEventListener('prefs-changed', onPrefs);
    window.removeEventListener('imagery-error', onImageryError);
    draw.stop();
    await save.flush();
    map.remove();
  };
}
