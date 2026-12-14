const DIRECTORY_PATHS = new Set([
  '/blog',
  '/cookie-policy',
  '/how-we-inspect-used-tires',
  '/on-rim-vs-off-rim-tire-changeover',
  '/privacy-policy',
  '/proudly-canadian',
  '/terms-and-conditions',
  '/tire-season-guide',
  '/tire-size-guide',
  '/used-tire-buying-guide',
]);

const AUTH_PATHS = new Set(['/login', '/signup', '/forgot-password']);

function safeRedirectPath(value) {
  const text = String(value || '').trim();
  if (!text.startsWith('/') || text.startsWith('//') || text.includes('\\') || text.includes('://')) return '';
  return text;
}

function needsTrailingSlash(pathname) {
  if (!pathname || pathname.endsWith('/') || pathname.includes('.')) return false;
  if (DIRECTORY_PATHS.has(pathname)) return true;
  if (/^\/blog\/[^/]+$/.test(pathname)) return true;
  if (/^\/guides\/[^/]+$/.test(pathname)) return true;
  return false;
}

export function decideCanonicalRedirect(input, method = 'GET') {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const url = input instanceof URL ? new URL(input.href) : new URL(input);

  if (AUTH_PATHS.has(url.pathname) && url.searchParams.has('redirect')) {
    const target = safeRedirectPath(url.searchParams.get('redirect'));
    url.searchParams.delete('redirect');
    const search = url.searchParams.toString();
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    return {
      status: 301,
      location: `${url.origin}${url.pathname}${search ? `?${search}` : ''}`,
      cookie: target
        ? `eastcord_auth_redirect=${encodeURIComponent(target)}; Path=/; Max-Age=1800; SameSite=Lax${secure}`
        : '',
      cacheControl: 'no-store',
    };
  }

  if (needsTrailingSlash(url.pathname)) {
    return {
      status: 301,
      location: `${url.origin}${url.pathname}/${url.search}`,
      cookie: '',
      cacheControl: 'public, max-age=86400',
    };
  }

  return null;
}

export default async function canonicalRedirect(request, context) {
  const decision = decideCanonicalRedirect(request.url, request.method);
  if (!decision) return context.next();
  const headers = new Headers({
    Location: decision.location,
    'Cache-Control': decision.cacheControl,
  });
  if (decision.cookie) headers.set('Set-Cookie', decision.cookie);
  return new Response(null, { status: decision.status, headers });
}
