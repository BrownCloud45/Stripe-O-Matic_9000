// Import Google Earth KML/KMZ, GeoJSON and CSV point files into GeoJSON features.
/* global JSZip */

export async function readGeoFile(file) {
  const name = file.name.toLowerCase();
  if (name.endsWith('.kmz')) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    const kmlFile = Object.values(zip.files).find(f => f.name.toLowerCase().endsWith('.kml'));
    if (!kmlFile) throw new Error('No KML inside the KMZ.');
    return kmlToGeoJSON(await kmlFile.async('text'));
  }
  if (name.endsWith('.kml')) return kmlToGeoJSON(await file.text());
  if (name.endsWith('.geojson') || name.endsWith('.json')) {
    const j = JSON.parse(await file.text());
    if (j.type === 'FeatureCollection') return j;
    if (j.type === 'Feature') return { type: 'FeatureCollection', features: [j] };
    return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: j, properties: {} }] };
  }
  if (name.endsWith('.csv')) return csvPoints(await file.text());
  throw new Error('Supported files: .kml, .kmz (Google Earth), .geojson, .csv (lat/lon columns)');
}

function coordsOf(el) {
  const txt = el?.textContent?.trim() || '';
  return txt.split(/\s+/).filter(Boolean).map(t => {
    const [x, y] = t.split(',').map(Number);
    return [x, y];
  }).filter(c => Number.isFinite(c[0]) && Number.isFinite(c[1]));
}

function geomFrom(node) {
  const tag = node.localName;
  if (tag === 'Point') return { type: 'Point', coordinates: coordsOf(node.getElementsByTagNameNS('*', 'coordinates')[0])[0] };
  if (tag === 'LineString' || tag === 'LinearRing') return { type: 'LineString', coordinates: coordsOf(node.getElementsByTagNameNS('*', 'coordinates')[0]) };
  if (tag === 'Polygon') {
    const outer = node.getElementsByTagNameNS('*', 'outerBoundaryIs')[0];
    const inners = [...node.getElementsByTagNameNS('*', 'innerBoundaryIs')];
    const rings = [coordsOf(outer?.getElementsByTagNameNS('*', 'coordinates')[0])];
    inners.forEach(i => rings.push(coordsOf(i.getElementsByTagNameNS('*', 'coordinates')[0])));
    return { type: 'Polygon', coordinates: rings };
  }
  if (tag === 'Track' || tag === 'gx:Track') {
    const c = [...node.getElementsByTagNameNS('*', 'coord')].map(e => e.textContent.trim().split(/\s+/).map(Number).slice(0, 2));
    return { type: 'LineString', coordinates: c };
  }
  return null;
}

export function kmlToGeoJSON(text) {
  const doc = new DOMParser().parseFromString(text, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Could not read the KML file.');
  const features = [];
  for (const pm of doc.getElementsByTagNameNS('*', 'Placemark')) {
    const name = pm.getElementsByTagNameNS('*', 'name')[0]?.textContent?.trim() || '';
    const description = pm.getElementsByTagNameNS('*', 'description')[0]?.textContent?.trim() || '';
    const folder = pm.parentNode?.localName === 'Folder' ? pm.parentNode.getElementsByTagNameNS('*', 'name')[0]?.textContent?.trim() : '';
    const geomNodes = [];
    const walk = n => {
      for (const c of n.children) {
        if (['Point', 'LineString', 'LinearRing', 'Polygon', 'Track'].includes(c.localName)) geomNodes.push(c);
        else if (['MultiGeometry', 'MultiTrack'].includes(c.localName)) walk(c);
      }
    };
    walk(pm);
    for (const g of geomNodes) {
      const geometry = geomFrom(g);
      if (geometry && geometry.coordinates?.length) features.push({ type: 'Feature', geometry, properties: { name, description, folder } });
    }
  }
  return { type: 'FeatureCollection', features };
}

function csvPoints(text) {
  const rows = text.trim().split(/\r?\n/).map(r => r.split(','));
  const head = rows[0].map(h => h.trim().toLowerCase());
  const li = head.findIndex(h => ['lat', 'latitude', 'y'].includes(h));
  const gi = head.findIndex(h => ['lon', 'lng', 'long', 'longitude', 'x'].includes(h));
  const ni = head.findIndex(h => ['name', 'label', 'id', 'item'].includes(h));
  if (li < 0 || gi < 0) throw new Error('CSV needs lat and lon columns.');
  return {
    type: 'FeatureCollection',
    features: rows.slice(1).map(r => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [Number(r[gi]), Number(r[li])] }, properties: { name: ni >= 0 ? r[ni] : '' },
    })).filter(f => f.geometry.coordinates.every(Number.isFinite)),
  };
}

/** Export measurements as KML for Google Earth. */
export function toKml(project, itemsByCode) {
  const escX = s => String(s ?? '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
  const color = hex => { const h = (hex || '#ddf47b').replace('#', ''); return `ff${h.slice(4, 6)}${h.slice(2, 4)}${h.slice(0, 2)}`; };
  const coords = c => c.map(p => `${p[0]},${p[1]},0`).join(' ');
  const pms = (project.measurements || []).filter(m => m.geometry && !m.sheet).map(m => {
    const it = itemsByCode[m.itemCode];
    const sched = project.schedules.find(s => s.id === m.scheduleId);
    const g = m.geometry;
    let geom = '';
    if (g.type === 'Point') geom = `<Point><coordinates>${coords([g.coordinates])}</coordinates></Point>`;
    else if (g.type === 'LineString') geom = `<LineString><tessellate>1</tessellate><coordinates>${coords(g.coordinates)}</coordinates></LineString>`;
    else if (g.type === 'Polygon') geom = `<Polygon><outerBoundaryIs><LinearRing><coordinates>${coords(g.coordinates[0])}</coordinates></LinearRing></outerBoundaryIs></Polygon>`;
    return `<Placemark><name>${escX(m.itemCode)}${m.location ? ' — ' + escX(m.location) : ''}</name>
<description>${escX(it?.name || '')} · Schedule ${escX(sched?.code || '')}${m.note ? ' · ' + escX(m.note) : ''}</description>
<Style><LineStyle><color>${color(it?.category === 'Striping' ? '#ddf47b' : '#ffffff')}</color><width>3</width></LineStyle><PolyStyle><color>55${color('#ddf47b').slice(2)}</color></PolyStyle></Style>${geom}</Placemark>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>${escX(project.title)}</name>
${pms}
</Document></kml>`;
}
