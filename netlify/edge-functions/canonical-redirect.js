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

const AUTH_PAGES = {
  '/login': '/login',
  '/login.html': '/login',
  '/signup': '/signup',
  '/signup.html': '/signup',
  '/forgot-password': '/forgot-password',
  '/forgot-password.html': '/forgot-password',
};

function safeRedirectPath(value) {
  const text = String(value || '').trim();
  if (!text.startsWith('/') || text.startsWith('//') || text.includes('\\') || text.includes('://')) return '';
  return text;
}

function cleanReturnPath(value) {
  const text = safeRedirectPath(value);
  if (!text) return '';
  const url = new URL(text, 'https://eastcordtires.ca');
  let path = url.pathname;
  if (path.length > 1 && path.endsWith('.html')) path = path.slice(0, -5);
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  return `${path}${url.search}${url.hash}`;
}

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
  if (DIRECTORY_PATHS.has(bare)) return `${bare}/`;
  if (/^\/blog\/[^/]+$/.test(bare)) return `${bare}/`;
  if (/^\/guides\/[^/]+$/.test(bare)) return `${bare}/`;
  if (FILE_PATHS.has(bare)) return bare;
  return '';
}

export function decideCanonicalRedirect(input, method = 'GET') {
  if (method !== 'GET' && method !== 'HEAD') return null;
  const url = input instanceof URL ? new URL(input.href) : new URL(input);

  const authPage = AUTH_PAGES[url.pathname];
  if (authPage && (url.pathname.endsWith('.html') || url.searchParams.has('redirect'))) {
    const target = cleanReturnPath(url.searchParams.get('redirect'));
    url.searchParams.delete('redirect');
    const search = url.searchParams.toString();
    const secure = url.protocol === 'https:' ? '; Secure' : '';
    return {
      status: 301,
      location: `${url.origin}${authPage}${search ? `?${search}` : ''}`,
      cookie: target
        ? `eastcord_auth_redirect=${encodeURIComponent(target)}; Path=/; Max-Age=1800; SameSite=Lax${secure}`
        : '',
      cacheControl: 'no-store',
    };
  }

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
