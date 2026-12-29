// Job schedule date and clash logic — shared by the browser and the server.
// A booking puts a job (or a labelled block such as "Shop day") on one crew for a number of work days.
// Dates are plain YYYY-MM-DD strings; all arithmetic is in UTC so time zones and daylight saving can't shift a day.

export const SHIFTS = ['Day', 'Night'];
export const TRUCK_TYPES = ['Thermo truck', 'Paint truck', 'Removal truck', 'Water truck', 'Crash truck', 'Support truck', 'Trailer', 'Other'];
export const EQUIPMENT_TYPES = ['Hand liner', 'Thermo kettle', 'Grinder', 'Blaster', 'RPM applicator', 'Traffic control', 'Sign equipment', 'Compressor', 'Other'];
export const ROLES = ['Foreman', 'Operator', 'Driver', 'Laborer', 'Apprentice'];
export const UNITS = ['GAL', 'LB', 'BAG', 'BOX', 'EA', 'LF', 'ROLL'];
export const CREW_COLORS = ['#2f6fdb', '#d9622b', '#2f8f5b', '#8a4fc7', '#c2374f', '#0f8b9d', '#a37b10', '#5b6770'];
export const MAX_DAYS = 120;

const parse = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)); };
const fmt = d => d.toISOString().slice(0, 10);
export const isDate = s => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !isNaN(parse(s)) && fmt(parse(s)) === s;
export const addDays = (s, n) => { const d = parse(s); d.setUTCDate(d.getUTCDate() + n); return fmt(d); };
export const isWeekend = s => [0, 6].includes(parse(s).getUTCDay());
/** Monday of the week the date falls in. */
export const mondayOf = s => addDays(s, -((parse(s).getUTCDay() + 6) % 7));

/** Move n work days forward (or back, when negative). Weekends are stepped over unless they are worked. */
export function addWorkDays(s, n, weekends = false) {
  if (weekends) return addDays(s, n);
  const step = n < 0 ? -1 : 1;
  let d = s;
  for (let left = Math.abs(n); left > 0;) { d = addDays(d, step); if (!isWeekend(d)) left--; }
  return d;
}

/** Every date a booking works, in order. */
export function bookingDates(b) {
  const out = [];
  let d = !b.weekends && isWeekend(b.start) ? addWorkDays(b.start, 1) : b.start;
  for (let i = 0; i < b.days; i++) { out.push(d); d = addWorkDays(d, 1, b.weekends); }
  return out;
}

/** Everyone on a booking: the crew's own people plus anyone added just for it. */
export const peopleOn = (b, people) => people.filter(p => (p.active && b.crewId && p.crewId === b.crewId) || b.peopleIds?.includes(p.id)).map(p => p.id);

/** Two bookings on one crew the same day are fine when it's the same shift and both have their own start time. */
const planned = (a, b) => a.shift === b.shift && a.time && b.time && a.time !== b.time;

/**
 * Clashes between bookings: a crew or person in two places on one day, or a truck or machine with two crews on the same shift.
 * Returns { bookingId: [{ date, kind: 'crew' | 'person' | 'equipment', resourceId, otherId }] }.
 */
export function findClashes(bookings, people = []) {
  const team = new Map(bookings.map(b => [b.id, peopleOn(b, people)]));
  const byDay = new Map();
  for (const b of bookings) {
    if (b.job?.status === 'Cancelled') continue;
    for (const d of bookingDates(b)) { if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(b); }
  }
  const out = {};
  const add = (b, c) => (out[b.id] ||= []).push(c);
  for (const [date, list] of [...byDay].sort(([a], [b]) => a.localeCompare(b))) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const sameCrew = a.crewId && a.crewId === b.crewId;
      if (sameCrew && !planned(a, b)) {
        add(a, { date, kind: 'crew', resourceId: a.crewId, otherId: b.id });
        add(b, { date, kind: 'crew', resourceId: a.crewId, otherId: a.id });
      }
      if (!sameCrew && !planned(a, b)) for (const id of team.get(a.id)) if (team.get(b.id).includes(id)) {
        add(a, { date, kind: 'person', resourceId: id, otherId: b.id });
        add(b, { date, kind: 'person', resourceId: id, otherId: a.id });
      }
      if (sameCrew || a.shift !== b.shift) continue; // a crew can take its own truck to both jobs
      for (const id of a.equipmentIds || []) if ((b.equipmentIds || []).includes(id)) {
        add(a, { date, kind: 'equipment', resourceId: id, otherId: b.id });
        add(b, { date, kind: 'equipment', resourceId: id, otherId: a.id });
      }
    }
  }
  return out;
}

/** Material still to be used by scheduled work: { materialId: quantity }. */
export function plannedMaterial(bookings) {
  const out = {};
  for (const b of bookings) if (!b.materialsUsed && b.job?.status !== 'Cancelled') for (const m of b.materials || []) out[m.materialId] = (out[m.materialId] || 0) + m.qty;
  return out;
}

/** Active crew members who are off on a date, in name order. */
export function peopleOff(date, people, timeOff) {
  const ids = new Set(timeOff.filter(t => t.from <= date && t.to >= date).map(t => t.personId));
  return people.filter(p => p.active && ids.has(p.id)).sort((a, b) => a.name.localeCompare(b.name));
}
/** "Marco Ortiz" or "Ortiz, Marco" becomes "Marco O." */
export function shortName(name) {
  const clean = String(name || '').replace(/,?\s+(jr|sr|ii|iii|iv)\.?$/i, '').trim();
  const [last, first] = clean.split(',').map(x => x.trim());
  const w = (first ? `${first} ${last}` : clean).split(/\s+/);
  return w.length > 1 ? `${w[0]} ${w[w.length - 1][0].toUpperCase()}.` : w[0];
}
