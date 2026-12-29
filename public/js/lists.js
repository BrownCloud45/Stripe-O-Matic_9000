// The company lists kept under Admin (crew, equipment, material, approved vendors, customer contacts).
// One description per list drives the page, the edit form, the spreadsheet import and the export.
import { ROLES, TRUCK_TYPES, EQUIPMENT_TYPES, UNITS } from './schedule.js';

/*
 * Fields: key, label, and optionally
 *   type      text (default) | number | crew | truck | trucks | area | active | tel | email
 *   options   suggestions for a drop-down that also accepts other values
 *   aliases   other column headings an imported spreadsheet may use
 *   col       shown as a column on the page
 */
const active = (label, aliases = []) => ({ key: 'active', label, type: 'active', aliases: ['active', 'status', ...aliases] });
const notes = { key: 'notes', label: 'Notes', type: 'area', aliases: ['note', 'comments', 'comment', 'remarks'] };
const phone = (aliases = []) => ({ key: 'phone', label: 'Phone', type: 'tel', col: true, aliases: ['phone number', 'phone no', 'telephone', 'tel', 'phone #', ...aliases] });
const email = { key: 'email', label: 'Email', type: 'email', col: true, aliases: ['e-mail', 'email address', 'e-mail address'] };
const address = { key: 'address', label: 'Address', aliases: ['street', 'street address', 'mailing address', 'address 1'] };

export const LISTS = {
  crew: {
    title: 'Crew', one: 'crew member', store: 'people',
    blurb: 'Everyone who can be put on the Job Schedule.',
    fields: [
      { key: 'name', label: 'Name', col: true, required: true, aliases: ['full name', 'employee', 'employee name', 'crew member', 'member', 'worker'] },
      { key: 'role', label: 'Role', col: true, options: ROLES, aliases: ['position', 'title', 'job title', 'trade'] },
      { key: 'laborClass', label: 'Labor class', col: true, aliases: ['class', 'classification', 'labor classification', 'wage class'] },
      { key: 'truckIds', label: 'Trucks', type: 'trucks', col: true, aliases: ['truck', 'truck #', 'truck no', 'assigned truck', 'assigned trucks', 'vehicle', 'vehicle #', 'unit', 'unit #'] },
      { key: 'crewId', label: 'Crew', type: 'crew', col: true, aliases: ['crew name', 'assigned crew', 'team', 'crew #', 'crew no'] },
      { key: 'license', label: 'License class', col: true, aliases: ['lic class', 'license', 'lic', 'driver license class', 'cdl', 'cdl class'] },
      phone(['cell', 'cell phone', 'mobile', 'mobile phone']),
      { key: 'group', label: 'Group', col: true, aliases: ['department', 'dept', 'section', 'division'] },
      { ...email, col: false }, { key: 'locker', label: 'Locker', aliases: ['locker #', 'locker no'] },
      { key: 'employeeNo', label: 'Employee #', aliases: ['employee no', 'employee number', 'employee id', 'emp #', 'emp no', 'emp id', 'id', 'badge'] },
      notes, active('Active'),
    ],
  },
  equipment: {
    title: 'Equipment', one: 'truck or machine', store: 'equipment',
    blurb: 'Trucks and equipment that can be booked on the Job Schedule.',
    fields: [
      { key: 'name', label: 'Name', col: true, required: true, aliases: ['equipment', 'equipment name', 'truck', 'truck name', 'vehicle', 'description', 'item', 'asset', 'asset name'] },
      { key: 'truck', label: 'Kind', type: 'truck', col: true, aliases: ['truck or equipment', 'asset type'] },
      { key: 'type', label: 'Type', col: true, options: [...new Set([...TRUCK_TYPES, ...EQUIPMENT_TYPES])].filter(x => x !== 'Other').concat('Other'), aliases: ['equipment type', 'truck type', 'vehicle type', 'category', 'class'] },
      { key: 'unitNo', label: 'Unit #', col: true, aliases: ['unit', 'unit no', 'unit number', 'truck #', 'truck no', 'truck number', 'equipment #', 'equipment no', 'equipment number', 'asset #', 'asset no', 'vehicle #', 'vehicle no', 'equip #', 'equip no', 'number', 'no', '#', 'id'] },
      { key: 'make', label: 'Year / make / model', col: true, aliases: ['make', 'make model', 'make and model', 'make & model', 'year make model', 'manufacturer'] },
      { key: 'plate', label: 'License plate', col: true, aliases: ['plate', 'plate #', 'plate no', 'license', 'license #', 'license no', 'lic plate', 'tag'] },
      { key: 'serial', label: 'VIN / serial #', aliases: ['vin', 'vin #', 'vin / serial', 'vin number', 'serial', 'serial #', 'serial no', 'serial number'] },
      { key: 'owner', label: 'Leased from', aliases: ['owner', 'lessor', 'leasing company', 'owned by'] },
      notes, active('Active'),
    ],
  },
  materials: {
    title: 'Material', one: 'material', store: 'materials',
    blurb: 'Paint, thermoplastic, beads, markers and anything else you stock. Counts are shared with the Job Schedule.',
    fields: [
      { key: 'name', label: 'Material', col: true, required: true, aliases: ['name', 'material name', 'description', 'item', 'item name', 'product', 'product name', 'item description'] },
      { key: 'unit', label: 'Unit', col: true, options: UNITS, aliases: ['um', 'u/m', 'uom', 'unit of measure', 'units'] },
      { key: 'onHand', label: 'On hand', type: 'number', col: true, aliases: ['qty', 'quantity', 'qty on hand', 'quantity on hand', 'stock', 'in stock', 'count', 'inventory'] },
      { key: 'reorderAt', label: 'Reorder at', type: 'number', col: true, aliases: ['reorder', 'reorder point', 'reorder level', 'min', 'minimum', 'min qty', 'par'] },
      { key: 'vendor', label: 'Vendor', col: true, suggest: 'vendors', aliases: ['supplier', 'preferred vendor', 'vendor name', 'manufacturer'] },
      { key: 'partNo', label: 'Part #', col: true, aliases: ['part no', 'part number', 'sku', 'item #', 'item no', 'item number', 'item code', 'code', 'product code', 'product #', 'stock #'] },
      notes, active('Active'),
    ],
  },
  vendors: {
    title: 'Approved vendors', one: 'vendor', store: 'vendors',
    blurb: 'Suppliers and subcontractors you buy from. Approved vendors are suggested when you enter job costs and material.',
    fields: [
      { key: 'name', label: 'Vendor', col: true, required: true, aliases: ['name', 'vendor name', 'company', 'company name', 'supplier', 'supplier name', 'business name', 'subcontractor'] },
      { key: 'supplies', label: 'Supplies', col: true, aliases: ['category', 'type', 'products', 'product', 'services', 'service', 'trade', 'vendor type', 'materials', 'material', 'description'] },
      { key: 'contact', label: 'Contact', col: true, aliases: ['contact name', 'contact person', 'rep', 'sales rep', 'representative', 'attn'] },
      phone(['office phone', 'business phone', 'main phone', 'contact phone']), { ...email, aliases: [...email.aliases, 'contact email'] },
      address,
      { key: 'accountNo', label: 'Account #', aliases: ['account', 'account no', 'account number', 'acct', 'acct #', 'acct no', 'customer #', 'vendor #', 'vendor no', 'vendor id'] },
      notes, active('Approved', ['approved', 'approval', 'approval status']),
    ],
  },
  contacts: {
    title: 'Customer contacts', one: 'contact', store: 'contacts',
    blurb: 'People at your customers and agencies. Pick them when you add a contact to a job in Project Mgmt.',
    fields: [
      { key: 'name', label: 'Name', col: true, aliases: ['full name', 'contact', 'contact name', 'contact person'] },
      { key: 'company', label: 'Company', col: true, aliases: ['customer', 'customer name', 'company name', 'agency', 'organization', 'contractor', 'account', 'account name', 'business'] },
      { key: 'title', label: 'Title', col: true, aliases: ['job title', 'position', 'role'] },
      phone(['office', 'office phone', 'business phone', 'work phone', 'direct', 'main phone']),
      { key: 'mobile', label: 'Mobile', type: 'tel', col: true, aliases: ['mobile phone', 'cell', 'cell phone', 'cell #', 'cell number', 'mobile number'] },
      { ...email, aliases: [...email.aliases, 'email 1', 'e-mail 1', 'primary email', 'estimating email', 'estimating email (primary)', 'bid email'] },
      { key: 'email2', label: 'Second email', type: 'email', aliases: ['secondary email', 'email 2', 'e-mail 2', 'other email', 'alternate email'] }, address, notes, active('Active'),
    ],
  },
};

/** Spreadsheet columns that are joined into one field: first + last name, year + make + model, street + city + state + ZIP. */
const NAME_PARTS = [
  { key: 'firstName', label: 'First name', aliases: ['first', 'given name'] },
  { key: 'lastName', label: 'Last name', aliases: ['last', 'surname', 'family name'] },
];
const PLACE_PARTS = [
  { key: 'city', label: 'City', aliases: ['town'] },
  { key: 'state', label: 'State', aliases: ['st', 'province'] },
  { key: 'zip', label: 'ZIP', aliases: ['zip code', 'zipcode', 'postal code'] },
];
export const IMPORT_PARTS = {
  crew: NAME_PARTS,
  equipment: [{ key: 'year', label: 'Year', aliases: ['yr', 'model year'] }, { key: 'model', label: 'Model', aliases: ['model #', 'model no'] }],
  materials: [], vendors: PLACE_PARTS, contacts: [...NAME_PARTS, ...PLACE_PARTS],
};
