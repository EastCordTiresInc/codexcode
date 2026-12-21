const FILE_PATHS = new Set([
  '/account',
  '/appointment',
  '/appointment-cancelled',
  '/appointment-success',
  '/cart',
  '/confirm-signup',
  '/forgot-password',
  '/installer-application',
  '/installer-application-success',
  '/local-installers',
  '/login',
  '/new-tire-order-success',
  '/new-tires',
  '/pay-appointment',
  '/reset-password',
  '/signup',
  '/thank-you',
  '/tire-cart',
  '/tire-reservation-success',
  '/used-tires',
]);

function barePath(pathname) {
  if (pathname === '/googlea5dbafac54140de5.html') return pathname;
  let bare = pathname;
  if (bare.endsWith('/index.html')) bare = bare.slice(0, -'/index.html'.length);
  else if (bare.endsWith('.html')) bare = bare.slice(0, -'.html'.length);
  if (bare.length > 1 && bare.endsWith('/')) bare = bare.slice(0, -1);
  return bare || '/';
}

function preferredPath(pathname) {
  if (pathname === '/googlea5dbafac54140de5.html') return '';
  const bare = barePath(pathname);
  if (FILE_PATHS.has(bare) && pathname.length > 1 && pathname.endsWith('/')) return bare;
  return '';
}

export function decideCanonicalRedirect(input, method = 'GET') {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const url = input instanceof URL ? new URL(input.href) : new URL(input);

  const preferred = preferredPath(url.pathname);
  if (preferred && preferred !== url.pathname) {
    return {
      status: 301,
      location: `${url.origin}${preferred}${url.search}`,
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
