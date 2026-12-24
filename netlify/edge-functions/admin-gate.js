const COOKIE_NAME = 'eastcord_admin_gate';

function envValue(name) {
  try {
    return String(Netlify.env.get(name) || '').trim();
  } catch (error) {
    return '';
  }
}

function gateSecret() {
  return envValue('ADMIN_GATE_SECRET') || envValue('SUPABASE_SERVICE_ROLE_KEY');
}

function readCookie(header, name) {
  const source = String(header || '');
  const parts = source.split(';');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed.startsWith(`${name}=`)) continue;
    return decodeURIComponent(trimmed.slice(name.length + 1));
  }
  return '';
}

function jobPhotoPath(pathname) {
  const path = pathname.replace(/\/$/, '') || '/';
  return path === '/admin/job-photos' || path === '/admin-job-photos.html';
}

function loginRedirect(request) {
  const url = new URL(request.url);
  const next = `${url.pathname}${url.search}`;
  return new Response(null, {
    status: 302,
    headers: {
      Location: `/login?redirect=${encodeURIComponent(next)}`,
      'Cache-Control': 'no-store',
    },
  });
}

function base64UrlToBytes(value) {
  const padded = value.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((value.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function timingSafeEqual(left, right) {
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i += 1) diff |= left[i] ^ right[i];
  return diff === 0;
}

async function verifyAdminGate(token) {
  const secret = gateSecret();
  if (!secret || !token) return null;
  const splitAt = token.lastIndexOf('.');
  if (splitAt <= 0) return null;
  const body = token.slice(0, splitAt);
  const signature = token.slice(splitAt + 1);
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const expected = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body)));
  let given;
  try {
    given = base64UrlToBytes(signature);
  } catch (error) {
    return null;
  }
  if (!timingSafeEqual(expected, given)) return null;
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToBytes(body)));
    if (!payload || (payload.role !== 'admin' && payload.role !== 'installer')) return null;
    if (!Number.isFinite(payload.exp) || payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch (error) {
    return null;
  }
}

export default async function adminGate(request, context) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();
  const url = new URL(request.url);
  const session = await verifyAdminGate(readCookie(request.headers.get('cookie'), COOKIE_NAME));
  if (!session) return loginRedirect(request);
  if (session.role === 'installer' && !jobPhotoPath(url.pathname)) return loginRedirect(request);
  return context.next();
}
