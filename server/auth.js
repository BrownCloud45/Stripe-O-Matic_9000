// Accounts & sessions: scrypt password hashes, random session tokens in an HttpOnly cookie.
import crypto from 'node:crypto';

export const COOKIE = 'som_session';
const SESSION_DAYS = 30;
const httpError = (status, message) => Object.assign(new Error(message), { status });

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { salt, hash };
}

export function checkPassword(user, password) {
  if (!user?.passwordHash || !user?.salt) return false;
  const got = crypto.scryptSync(String(password), user.salt, 64);
  const want = Buffer.from(user.passwordHash, 'hex');
  return want.length === got.length && crypto.timingSafeEqual(got, want);
}

export function publicUser(u) {
  if (!u) return null;
  const { passwordHash, salt, calToken, ...rest } = u;
  return rest;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const tokenKey = token => crypto.createHash('sha256').update(token).digest('hex');

export function createAuth(store) {
  const d = () => store.data;

  function startSession(res, user) {
    const token = crypto.randomBytes(32).toString('base64url');
    d().sessions ||= {};
    d().sessions[tokenKey(token)] = { userId: user.id, expires: Date.now() + SESSION_DAYS * 864e5 };
    // prune expired
    for (const [k, s] of Object.entries(d().sessions)) if (s.expires < Date.now()) delete d().sessions[k];
    store.save();
    res.set('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`);
  }

  function endSession(req, res) {
    const t = parseCookies(req.headers.cookie)[COOKIE];
    if (t && d().sessions) { delete d().sessions[tokenKey(t)]; store.save(); }
    res.set('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }

  function userFor(req) {
    const t = parseCookies(req.headers.cookie)[COOKIE];
    if (!t) return null;
    const s = d().sessions?.[tokenKey(t)];
    if (!s || s.expires < Date.now()) return null;
    const u = d().users.find(x => x.id === s.userId);
    return u && u.active !== false ? u : null;
  }

  /** Express middleware: attaches req.user, 401s on /api routes without a session. */
  function middleware(req, res, next) {
    req.user = userFor(req);
    const open = ['/api/login', '/api/logout', '/api/health'];
    if (req.path.startsWith('/api/') && !open.includes(req.path) && !req.user) {
      return res.status(401).json({ error: 'Please sign in.' });
    }
    next();
  }

  function login(username, password) {
    const u = d().users.find(x => x.username.toLowerCase() === String(username || '').trim().toLowerCase());
    if (!u || u.active === false || !checkPassword(u, password)) throw httpError(401, 'Wrong username or password.');
    return u;
  }

  return { middleware, startSession, endSession, login, userFor };
}

export function requireAdminUser(req) {
  if (req.user?.role !== 'admin') throw httpError(403, 'Only administrators can do that.');
}
