const crypto = require('crypto');

const COOKIE_NAME = 'eastcord_admin_gate';
const MAX_AGE_SECONDS = 12 * 60 * 60;

function gateSecret() {
  return String(process.env.ADMIN_GATE_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
}

function signAdminGate(role) {
  const secret = gateSecret();
  if (!secret) return '';
  const payload = {
    role: role === 'installer' ? 'installer' : 'admin',
    exp: Math.floor(Date.now() / 1000) + MAX_AGE_SECONDS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${signature}`;
}

function cookieHeader(value, { secure = false, clear = false } = {}) {
  const parts = [
    `${COOKIE_NAME}=${clear ? '' : encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${clear ? 0 : MAX_AGE_SECONDS}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

function requestIsSecure(event) {
  const proto = String(event.headers['x-forwarded-proto'] || event.headers['X-Forwarded-Proto'] || '').toLowerCase();
  if (proto === 'https') return true;
  const host = String(event.headers.host || event.headers.Host || '');
  return !/^(localhost|127\.0\.0\.1)(:\d+)?$/i.test(host);
}

function readCookie(header, name) {
  const source = String(header || '');
  for (const part of source.split(';')) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    try {
      return decodeURIComponent(trimmed.slice(name.length + 1));
    } catch (error) {
      return trimmed.slice(name.length + 1);
    }
  }
  return '';
}

function verifyAdminGate(token) {
  const secret = gateSecret();
  if (!secret || !token) return null;
  const splitAt = String(token).lastIndexOf('.');
  if (splitAt <= 0) return null;
  const body = token.slice(0, splitAt);
  const signature = token.slice(splitAt + 1);
  const expected = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  const left = Buffer.from(signature);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (!payload || (payload.role !== 'admin' && payload.role !== 'installer')) return null;
    if (!Number.isFinite(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (error) {
    return null;
  }
}

module.exports = {
  COOKIE_NAME,
  MAX_AGE_SECONDS,
  gateSecret,
  signAdminGate,
  cookieHeader,
  requestIsSecure,
  readCookie,
  verifyAdminGate,
};
