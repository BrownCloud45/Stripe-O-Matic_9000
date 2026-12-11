// Basemaps and overlay layers: Esri / ArcGIS, Google (Map Tiles API), Mapbox, USGS, OSM, WMS, XYZ.
/* global L */

const ESRI_ATTR = 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community';

export const BASEMAPS = [
  { id: 'esri-imagery', name: 'Esri World Imagery', group: 'Satellite', kind: 'xyz',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 19, attribution: ESRI_ATTR, labels: true },
  { id: 'esri-clarity', name: 'Esri Clarity (high-res)', group: 'Satellite', kind: 'xyz',
    url: 'https://clarity.maptiles.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 20, attribution: ESRI_ATTR, labels: true },
  { id: 'google-satellite', name: 'Google Satellite', group: 'Satellite', kind: 'google', mapType: 'satellite', needsKey: 'google' },
  { id: 'google-hybrid', name: 'Google Hybrid', group: 'Satellite', kind: 'google', mapType: 'satellite', layerTypes: ['layerRoadmap'], needsKey: 'google' },
  { id: 'mapbox-satellite', name: 'Mapbox Satellite', group: 'Satellite', kind: 'mapbox', tileset: 'mapbox.satellite', needsKey: 'mapbox' },
  { id: 'mapbox-satellite-streets', name: 'Mapbox Satellite Streets', group: 'Satellite', kind: 'mapbox', style: 'mapbox/satellite-streets-v12', needsKey: 'mapbox' },
  { id: 'usgs-imagery', name: 'USGS Imagery (NAIP)', group: 'Satellite', kind: 'xyz',
    url: 'https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 16, attribution: 'USGS The National Map' },
  { id: 'esri-streets', name: 'Esri World Street Map', group: 'Map', kind: 'xyz',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
    maxNativeZoom: 19, attribution: 'Esri, HERE, Garmin, USGS, NGA, EPA, USDA, NPS' },
  { id: 'google-roadmap', name: 'Google Roadmap', group: 'Map', kind: 'google', mapType: 'roadmap', needsKey: 'google' },
  { id: 'mapbox-streets', name: 'Mapbox Streets', group: 'Map', kind: 'mapbox', style: 'mapbox/streets-v12', needsKey: 'mapbox' },
  { id: 'osm', name: 'OpenStreetMap', group: 'Map', kind: 'xyz',
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', maxNativeZoom: 19,
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors' },
];

const LABELS = [
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}',
  'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
];

export const LAYER_TYPES = {
  'arcgis-tile': 'ArcGIS tiled MapServer',
  'arcgis-dynamic': 'ArcGIS dynamic MapServer',
  'arcgis-image': 'ArcGIS ImageServer',
  'arcgis-feature': 'ArcGIS FeatureServer layer',
  wms: 'WMS service',
  xyz: 'XYZ / TMS tile URL',
};

const googleSessions = {};
async function googleSession(key, mapType, layerTypes) {
  const id = `${mapType}|${(layerTypes || []).join(',')}`;
  const cached = googleSessions[id];
  if (cached && cached.expiry > Date.now() / 1000 + 600) return cached;
  const body = { mapType, language: 'en-US', region: 'US' };
  if (layerTypes) body.layerTypes = layerTypes;
  const res = await fetch(`https://tile.googleapis.com/v1/createSession?key=${encodeURIComponent(key)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message || 'Google Map Tiles session failed');
  googleSessions[id] = { session: json.session, expiry: Number(json.expiry) };
  return googleSessions[id];
}

/** Returns a Leaflet layer (or layer group) for a basemap definition. */
export async function makeBasemap(def, settings) {
  const common = { maxZoom: 23, maxNativeZoom: def.maxNativeZoom ?? 19, attribution: def.attribution || '', crossOrigin: true };
  if (def.kind === 'google') {
    const key = settings?.imagery?.googleApiKey;
    if (!key) throw new Error('Add a Google Maps API key (with the Map Tiles API enabled) in Admin → Imagery.');
    const s = await googleSession(key, def.mapType, def.layerTypes);
    return L.tileLayer(`https://tile.googleapis.com/v1/2dtiles/{z}/{x}/{y}?session=${s.session}&key=${encodeURIComponent(key)}`, {
      ...common, maxNativeZoom: def.mapType === 'satellite' ? 21 : 22, attribution: 'Map data ©Google',
    });
  }
  if (def.kind === 'mapbox') {
    const token = settings?.imagery?.mapboxToken;
    if (!token) throw new Error('Add a Mapbox access token in Admin → Imagery (free at mapbox.com).');
    const attribution = '© <a href="https://www.mapbox.com/about/maps/">Mapbox</a> © <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © Maxar';
    const t = encodeURIComponent(token);
    // Satellite: Raster Tiles API (750k free tile requests / month). Styles: Static Tiles API, 512 px tiles (200k free / month).
    const layer = def.tileset
      ? L.tileLayer(`https://api.mapbox.com/v4/${def.tileset}/{z}/{x}/{y}{r}.jpg90?access_token=${t}`, { ...common, maxNativeZoom: 22, attribution })
      : L.tileLayer(`https://api.mapbox.com/styles/v1/${def.style}/tiles/512/{z}/{x}/{y}{r}?access_token=${t}`, { ...common, tileSize: 512, zoomOffset: -1, maxNativeZoom: 22, attribution });
    let warned = false;
    layer.on('tileerror', () => { if (!warned) { warned = true; window.dispatchEvent(new CustomEvent('imagery-error', { detail: 'Mapbox did not return tiles. Check the access token in Admin → Imagery.' })); } });
    return layer;
  }
  if (def.kind === 'custom') return makeOverlay(def, settings);
  const base = L.tileLayer(def.url, common);
  if (def.labels) {
    const g = L.layerGroup([base, ...LABELS.map(u => L.tileLayer(u, { maxZoom: 23, maxNativeZoom: 19, opacity: .9 }))]);
    g._labelsOn = true;
    return g;
  }
  return base;
}

/** Overlay (or custom basemap) from a user-entered service. */
export function makeOverlay(def, settings) {
  const token = settings?.imagery?.esriApiKey || undefined;
  const opacity = def.opacity ?? 1;
  const esri = window.L?.esri;
  const url = String(def.url || '').trim().replace(/\/+$/, '');
  switch (def.type) {
    case 'arcgis-tile':
      return L.tileLayer(`${url}/tile/{z}/{y}/{x}${token ? `?token=${token}` : ''}`, { maxZoom: 23, maxNativeZoom: def.maxNativeZoom || 19, opacity, attribution: def.attribution || '' });
    case 'arcgis-dynamic':
      if (!esri) throw new Error('esri-leaflet failed to load.');
      return esri.dynamicMapLayer({ url, opacity, token, layers: def.layers ? String(def.layers).split(',').map(Number) : undefined, f: 'image' });
    case 'arcgis-image':
      if (!esri) throw new Error('esri-leaflet failed to load.');
      return esri.imageMapLayer({ url, opacity, token });
    case 'arcgis-feature':
      if (!esri) throw new Error('esri-leaflet failed to load.');
      return esri.featureLayer({
        url, token,
        style: () => ({ color: def.color || '#7fd1ff', weight: 2, opacity: .9, fillOpacity: .15 }),
        pointToLayer: (f, ll) => L.circleMarker(ll, { radius: 5, color: '#171e23', weight: 1.5, fillColor: def.color || '#7fd1ff', fillOpacity: 1 }),
        onEachFeature: (f, layer) => layer.bindPopup(propsTable(f.properties)),
      });
    case 'wms':
      return L.tileLayer.wms(url, { layers: def.layers || '', format: 'image/png', transparent: true, version: def.version || '1.3.0', maxZoom: 23, opacity, attribution: def.attribution || '' });
    case 'xyz':
    default:
      return L.tileLayer(url, { maxZoom: 23, maxNativeZoom: def.maxNativeZoom || 19, opacity, attribution: def.attribution || '' });
  }
}

function propsTable(p = {}) {
  const rows = Object.entries(p).slice(0, 20).map(([k, v]) => `<tr><td style="color:#748087;padding-right:8px">${k}</td><td>${v ?? ''}</td></tr>`).join('');
  return `<table style="font-size:11px">${rows}</table>`;
}

/** Best-guess layer type from a pasted URL. */
export function guessType(url) {
  const u = url.toLowerCase();
  if (/\{z\}/.test(u)) return 'xyz';
  if (/featureserver(\/\d+)?$/.test(u) || /mapserver\/\d+$/.test(u)) return 'arcgis-feature';
  if (/imageserver/.test(u)) return 'arcgis-image';
  if (/mapserver/.test(u)) return 'arcgis-tile';
  if (/wms|service=wms/.test(u)) return 'wms';
  return 'xyz';
}

/** Probe an ArcGIS REST service for its name and whether it is cached (tiled). */
export async function describeArcgis(url, token) {
  const u = url.replace(/\/+$/, '');
  const res = await fetch(`${u}?f=json${token ? `&token=${token}` : ''}`);
  const j = await res.json();
  if (j.error) throw new Error(j.error.message || 'ArcGIS service error');
  return {
    name: j.documentInfo?.Title || j.name || j.mapName || j.serviceDescription?.slice(0, 40) || u.split('/').slice(-2, -1)[0],
    tiled: !!j.singleFusedMapCache || !!j.tileInfo,
    maxZoom: j.tileInfo?.lods?.length ? j.tileInfo.lods[j.tileInfo.lods.length - 1].level : undefined,
    geometryType: j.geometryType,
  };
}
