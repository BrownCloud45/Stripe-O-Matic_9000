// Location search: Esri World Geocoder (suggest + find), with OpenStreetMap Nominatim as fallback.
const ESRI = 'https://geocode.arcgis.com/arcgis/rest/services/World/GeocodeServer';

export function parseLatLng(q) {
  const m = q.trim().match(/^(-?\d{1,2}(?:\.\d+)?)[\s,]+(-?\d{1,3}(?:\.\d+)?)$/);
  if (!m) return null;
  const lat = Number(m[1]), lng = Number(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return { label: `${lat.toFixed(6)}, ${lng.toFixed(6)}`, sub: 'Coordinates', lat, lng, zoom: 19 };
}

export async function suggest(q, { center, token } = {}) {
  const ll = parseLatLng(q);
  if (ll) return [ll];
  try {
    const p = new URLSearchParams({ text: q, f: 'json', maxSuggestions: '6', countryCode: 'USA' });
    if (center) p.set('location', `${center.lng},${center.lat}`);
    if (token) p.set('token', token);
    const r = await fetch(`${ESRI}/suggest?${p}`);
    const j = await r.json();
    if (j.suggestions?.length) {
      return j.suggestions.map(s => ({ label: s.text, sub: s.isCollection ? 'Category' : 'Esri geocoder', magicKey: s.magicKey, text: s.text }));
    }
    if (j.error) throw new Error(j.error.message);
  } catch (e) { console.warn('Esri suggest failed, falling back', e); }
  return nominatim(q);
}

export async function resolve(s, { token } = {}) {
  if (s.lat !== undefined) return s;
  const ll = parseLatLng(s.text || s.label || '');
  if (ll) return ll;
  try {
    const p = new URLSearchParams({ SingleLine: s.text, magicKey: s.magicKey || '', f: 'json', maxLocations: '1', outFields: 'Addr_type' });
    if (token) p.set('token', token);
    const r = await fetch(`${ESRI}/findAddressCandidates?${p}`);
    const j = await r.json();
    const c = j.candidates?.[0];
    if (c) {
      const ext = c.extent;
      return { label: c.address, lat: c.location.y, lng: c.location.x,
        bounds: ext ? [[ext.ymin, ext.xmin], [ext.ymax, ext.xmax]] : null,
        zoom: /PointAddress|Subaddress|StreetAddress/.test(c.attributes?.Addr_type || '') ? 20 : null };
    }
  } catch (e) { console.warn('Esri find failed', e); }
  const n = await nominatim(s.text || s.label);
  if (!n.length) throw new Error('Location not found');
  return n[0];
}

async function nominatim(q) {
  const r = await fetch(`https://nominatim.openstreetmap.org/search?format=json&limit=6&countrycodes=us&q=${encodeURIComponent(q)}`, { headers: { Accept: 'application/json' } });
  const j = await r.json();
  return j.map(x => ({
    label: x.display_name.split(',').slice(0, 3).join(','), sub: 'OpenStreetMap',
    lat: Number(x.lat), lng: Number(x.lon),
    bounds: x.boundingbox ? [[Number(x.boundingbox[0]), Number(x.boundingbox[2])], [Number(x.boundingbox[1]), Number(x.boundingbox[3])]] : null,
  }));
}

/** Reverse geocode to a street name (used to pre-fill a measurement's location). */
export async function streetAt(lat, lng, { token } = {}) {
  try {
    const p = new URLSearchParams({ location: `${lng},${lat}`, f: 'json', featureTypes: 'StreetInt,StreetName,StreetAddress' });
    if (token) p.set('token', token);
    const r = await fetch(`${ESRI}/reverseGeocode?${p}`);
    const j = await r.json();
    const a = j.address;
    if (!a) return '';
    if (a.Addr_type === 'StreetInt') return a.Address || '';
    return a.ShortLabel?.replace(/^\d+\s+/, '') || a.Address?.replace(/^\d+\s+/, '') || '';
  } catch { return ''; }
}
