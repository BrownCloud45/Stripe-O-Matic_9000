// Bid schedule + calendar: import from the estimating "Bid Schedule" workbook, ICS feed for calendars.
import ExcelJS from 'exceljs';

const MEETING_FILLS = new Set(['FF6AA84F', 'FF92D050', 'FF70AD47']);
const PLAIN_FILLS = new Set(['FFFFFFFF', '00000000', 'FFFFFF', '', undefined, null]);
export const MEETING_RE = /^\W*(Q&A|MANDATORY|NON[- ]?MAN|PRE[- ]?BID|JOB[- ]?WALK|PREBID|SITE WALK|BIP OUTREACH)|\b(PRE[- ]?BID MEETING|JOB WALK|Q&A DUE)\b/i;

const nearWhite = argb => [2, 4, 6].every(i => parseInt(argb.slice(i, i + 2), 16) >= 0xF5);
const pad = n => String(n).padStart(2, '0');
const ymd = d => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;

export function cellText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    if (v.richText) return v.richText.map(t => t.text).join('');
    if (v.text !== undefined) return cellText(v.text);
    if (v.result !== undefined) return cellText(v.result);
    if (v instanceof Date) return v.toISOString();
  }
  return String(v);
}
const cellNum = v => {
  const x = typeof v === 'object' && v && v.result !== undefined ? v.result : v;
  if (typeof x === 'number') return x;
  const n = Number(String(x ?? '').replace(/[$,\s]/g, ''));
  return String(x ?? '').trim() && Number.isFinite(n) ? n : null;
};
function cellTime(v) {
  const x = typeof v === 'object' && v && v.result !== undefined ? v.result : v;
  if (x instanceof Date) return `${pad(x.getUTCHours())}:${pad(x.getUTCMinutes())}`;
  if (typeof x === 'number') { const m = Math.round((x % 1) * 1440); return `${pad(Math.floor(m / 60) % 24)}:${pad(m % 60)}`; }
  const s = String(x ?? '').trim();
  const m = s.match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i);
  if (!m) return '';
  let h = Number(m[1]); const mi = Number(m[2] || 0);
  if (m[3]) { const pm = /pm/i.test(m[3]); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
  return `${pad(h)}:${pad(mi)}`;
}

/**
 * Rows from the bid schedule workbook. Reads every sheet whose header row has DATE … JOB DESCRIPTION
 * (the "2026" tab), skipping the weekday divider rows and the legend at the bottom.
 */
export async function bidsFromWorkbook(buf) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf);
  const out = [];
  for (const ws of wb.worksheets) {
    let hdrRow = 0; const col = {};
    for (let r = 1; r <= Math.min(10, ws.rowCount); r++) {
      const vals = ws.getRow(r).values.map(v => cellText(v).trim().toUpperCase());
      if (vals.includes('JOB DESCRIPTION')) {
        hdrRow = r;
        vals.forEach((v, i) => { if (v) col[v] = i; });
        break;
      }
    }
    if (!hdrRow) continue;
    const c = name => col[name];
    const iDate = c('DATE'), iDesc = c('JOB DESCRIPTION');
    let lastYear = null;
    ws.eachRow((row, r) => {
      if (r <= hdrRow) return;
      const dv = row.getCell(iDate).value;
      const d = dv instanceof Date ? dv : (typeof dv === 'object' && dv?.result instanceof Date ? dv.result : null);
      if (!d) return;
      // typo'd years (e.g. 20026) take the year of the row above
      let date = ymd(d);
      const y = d.getUTCFullYear();
      if ((y < 2000 || y > 2100) && lastYear) { date = `${lastYear}${date.slice(String(y).length)}`; out.fixedYears = (out.fixedYears || 0) + 1; }
      else lastYear = y;
      const desc = cellText(row.getCell(iDesc).value).trim();
      if (!desc) return;
      const fill = row.getCell(iDesc).fill;
      const argb = fill?.type === 'pattern' && fill.pattern !== 'none' ? (fill.fgColor?.argb || '') : '';
      const meeting = MEETING_FILLS.has(argb) || MEETING_RE.test(desc);
      const g = name => (c(name) ? row.getCell(c(name)).value : null);
      const lowSubQ = g('LOW SUB QUOTE');
      out.push({
        date,
        time: cellTime(g('TIME')),
        pm: cellText(g('PM')).trim().toUpperCase(),
        description: desc,
        agency: cellText(g('AGENCY')).trim(),
        resource: cellText(g('RESOURCE')).trim(),
        type: cellText(g('TYPE')).trim().toUpperCase(),
        engEstimate: cellNum(g('ENG. ESTIMATE')),
        pciQuote: cellNum(g('PCI QUOTE')),
        lowBidder: cellText(g('LOW BIDDER')).trim(),
        lowSub: cellText(g('LOW SUB')).trim(),
        lowSubQuote: cellNum(lowSubQ) ?? (cellText(lowSubQ).trim().replace(/^`$/, '') || null),
        notes: cellText(g('NOTES')).trim(),
        kind: meeting ? 'meeting' : 'bid',
        highlight: !meeting && argb && !PLAIN_FILLS.has(argb) && argb.length === 8 && !nearWhite(argb) ? '#' + argb.slice(2) : '',
      });
    });
  }
  return out;
}

// ---------- ICS ----------
const icsEsc = s => String(s ?? '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const fold = line => { const out = []; let s = line; while (s.length > 74) { out.push(s.slice(0, 74)); s = ' ' + s.slice(74); } out.push(s); return out.join('\r\n'); };
const VTZ = [
  'BEGIN:VTIMEZONE', 'TZID:America/Los_Angeles',
  'BEGIN:DAYLIGHT', 'TZOFFSETFROM:-0800', 'TZOFFSETTO:-0700', 'TZNAME:PDT', 'DTSTART:19700308T020000', 'RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU', 'END:DAYLIGHT',
  'BEGIN:STANDARD', 'TZOFFSETFROM:-0700', 'TZOFFSETTO:-0800', 'TZNAME:PST', 'DTSTART:19701101T020000', 'RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU', 'END:STANDARD',
  'END:VTIMEZONE',
];
const addMin = (date, time, min) => {
  const [y, m, d] = date.split('-').map(Number), [h, mi] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, h, mi + min));
  return `${t.getUTCFullYear()}${pad(t.getUTCMonth() + 1)}${pad(t.getUTCDate())}T${pad(t.getUTCHours())}${pad(t.getUTCMinutes())}00`;
};
const nextDay = date => { const [y, m, d] = date.split('-').map(Number); const t = new Date(Date.UTC(y, m - 1, d + 1)); return ymd(t).replace(/-/g, ''); };

/** events: [{ uid, date, time, minutes, title, description }] */
export function toIcs(name, events) {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//PCI//Stripe-O-Matic 9000//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    `X-WR-CALNAME:${icsEsc(name)}`, 'X-WR-TIMEZONE:America/Los_Angeles', 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H', ...VTZ];
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}@stripe-o-matic`, `DTSTAMP:${stamp}`);
    if (e.time) {
      lines.push(`DTSTART;TZID=America/Los_Angeles:${addMin(e.date, e.time, 0)}`, `DTEND;TZID=America/Los_Angeles:${addMin(e.date, e.time, e.minutes || 30)}`);
    } else {
      lines.push(`DTSTART;VALUE=DATE:${e.date.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${nextDay(e.date)}`);
    }
    lines.push(`SUMMARY:${icsEsc(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${icsEsc(e.description)}`);
    if (e.alarm && e.time) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(e.title)}`, `TRIGGER:-PT${e.alarm}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}
