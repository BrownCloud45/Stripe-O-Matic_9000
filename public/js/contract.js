// Project management — rules shared by the browser and the server.
// A "contract" is one won job being run: setup, documents, RFIs, submittals, transmittals, change orders and costs.
// It points at the quote (projectId) and at work orders; it never changes either of them.

export const STAGES = ['Setup', 'Active', 'On hold', 'Punch list', 'Closed'];
export const DOC_CATEGORIES = ['Contract', 'Plans & specs', 'Insurance & bonds', 'Permits & traffic control', 'Submittal', 'RFI', 'Change order', 'Correspondence', 'Photos', 'Other'];
export const CONTACT_ROLES = ['Prime contractor', 'Agency', 'Inspector', 'Engineer', 'Supplier', 'Subcontractor', 'Other'];
export const COST_CATEGORIES = ['Labor', 'Material', 'Equipment', 'Subcontractor', 'Traffic control', 'Permits & fees', 'Other'];

export const RFI_STATUSES = ['Draft', 'Open', 'Answered', 'Closed'];
export const SUBMITTAL_STATUSES = ['Draft', 'Submitted', 'Approved', 'Approved as noted', 'Revise & resubmit', 'Rejected'];
export const TRANSMITTAL_STATUSES = ['Draft', 'Sent'];
export const CHANGE_STATUSES = ['Draft', 'Pending', 'Approved', 'Rejected'];
export const IMPACTS = ['To be determined', 'None', 'Yes'];
export const SENT_VIA = ['Email', 'Hand delivered', 'Mail', 'Overnight', 'Upload to portal'];
export const PURPOSES = ['For approval', 'For your use', 'As requested', 'For review and comment', 'For signature'];

export const DEFAULT_CHECKLIST = [
  'Contract or subcontract signed',
  'Insurance certificates sent',
  'Bonds issued (if required)',
  'DIR project registration confirmed',
  'Certified payroll set up',
  'Preliminary notice sent',
  'Material submittals approved',
  'Traffic control plan and permits',
  'Pre-construction meeting held',
  'Work order issued to the field',
];

/** Record kinds that get their own number: RFI-001, SUB-001 … */
export const PREFIX = { rfis: 'RFI', submittals: 'SUB', transmittals: 'TR', changes: 'CO' };
export const recNo = (kind, r) => `${PREFIX[kind]}-${String(r.no).padStart(3, '0')}${kind === 'submittals' && r.rev ? ` Rev ${r.rev}` : ''}`;

export const money = v => (v === null || v === undefined || v === '' ? null : Number.isFinite(Number(String(v).replace(/[$,\s]/g, ''))) ? Math.round(Number(String(v).replace(/[$,\s]/g, '')) * 100) / 100 : null);

const late = (d, today) => !!d && d < today;
/** What someone has to act on, most urgent first. `today` is the user's local date, YYYY-MM-DD. */
export function attention(c, today) {
  const out = [];
  const add = (kind, r, text, overdue) => out.push({ kind, id: r.id, text, overdue, due: r.due || '' });
  for (const r of c.rfis || []) {
    if (r.status === 'Open') add('rfis', r, `${recNo('rfis', r)} ${r.subject} is waiting for an answer`, late(r.due, today));
    if (r.status === 'Answered') add('rfis', r, `${recNo('rfis', r)} ${r.subject} was answered. Review it and close it`, false);
  }
  for (const r of c.submittals || []) {
    if (r.status === 'Submitted') add('submittals', r, `${recNo('submittals', r)} ${r.subject} is out for approval`, late(r.due, today));
    if (['Revise & resubmit', 'Rejected'].includes(r.status)) add('submittals', r, `${recNo('submittals', r)} ${r.subject} came back: ${r.status.toLowerCase()}`, true);
  }
  for (const r of c.changes || []) if (r.status === 'Pending') add('changes', r, `${recNo('changes', r)} ${r.subject} is waiting for approval`, late(r.due, today));
  for (const r of c.checklist || []) if (!r.done && late(r.due, today)) add('checklist', r, `Setup: ${r.text}`, true);
  return out.sort((a, b) => b.overdue - a.overdue || (a.due || '9').localeCompare(b.due || '9'));
}

/** Contract value, change orders, budget and actual cost. Null contract value or budget stays "not entered", never zero. */
export function costSummary(c) {
  const sum = (list, f) => Math.round((list || []).reduce((t, x) => t + (Number(f(x)) || 0), 0) * 100) / 100;
  const approved = sum((c.changes || []).filter(x => x.status === 'Approved'), x => x.amount);
  const pending = sum((c.changes || []).filter(x => x.status === 'Pending'), x => x.amount);
  const base = c.contractValue ?? null;
  const revised = base === null ? null : Math.round((base + approved) * 100) / 100;
  const rows = COST_CATEGORIES.map(category => {
    const budget = c.budget?.[category] ?? null;
    const actual = sum((c.costs || []).filter(x => x.category === category), x => x.amount);
    return { category, budget, actual, left: budget === null ? null : Math.round((budget - actual) * 100) / 100 };
  });
  const hasBudget = rows.some(r => r.budget !== null);
  const budget = hasBudget ? sum(rows, r => r.budget) : null;
  const actual = sum(rows, r => r.actual);
  // a category that has run past its budget is projected at what it has already cost
  const projected = hasBudget ? sum(rows, r => Math.max(r.budget ?? 0, r.actual)) : null;
  const profit = revised === null || projected === null ? null : Math.round((revised - projected) * 100) / 100;
  return { base, approved, pending, revised, rows, budget, actual, projected, profit, margin: profit === null || !revised ? null : profit / revised };
}
