// Reset a forgotten password from the command line (stop the app first).
//   node scripts/reset-password.mjs                 → list accounts
//   node scripts/reset-password.mjs kr              → set kr's password to "password"
//   node scripts/reset-password.mjs kr NewPass123   → set a specific password
// Uses DATA_DIR when set, otherwise the app's data folder. A copy of db.json is saved in data/backups first.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPassword } from '../server/auth.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const file = path.join(DATA, 'db.json');
if (!fs.existsSync(file)) { console.error(`No database at ${file}`); process.exit(1); }
const db = JSON.parse(fs.readFileSync(file, 'utf8'));
const users = db.users || [];

const [username, password = 'password'] = process.argv.slice(2);
if (!username) {
  console.log('Accounts:');
  for (const u of users) console.log(`  ${u.username.padEnd(12)} ${String(u.role).padEnd(10)} ${u.name || ''}${u.active === false ? '  (disabled)' : ''}`);
  console.log('\nUsage: node scripts/reset-password.mjs <username> [new password]');
  process.exit(0);
}
const u = users.find(x => x.username.toLowerCase() === username.toLowerCase());
if (!u) { console.error(`No account "${username}". Run without arguments to list accounts.`); process.exit(1); }

fs.mkdirSync(path.join(DATA, 'backups'), { recursive: true });
fs.copyFileSync(file, path.join(DATA, 'backups', `db-before-password-reset-${Date.now()}.json`));
const { salt, hash } = hashPassword(password);
Object.assign(u, { salt, passwordHash: hash, active: true });
for (const [k, s] of Object.entries(db.sessions || {})) if (s.userId === u.id) delete db.sessions[k];
fs.writeFileSync(file + '.tmp', JSON.stringify(db, null, 1));
fs.renameSync(file + '.tmp', file);
console.log(`Password for "${u.username}" reset to "${password}". Start the app, sign in, and change it.`);
