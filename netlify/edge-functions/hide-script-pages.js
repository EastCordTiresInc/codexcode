function sameSite(request) {
  const site = String(request.headers.get('sec-fetch-site') || '').toLowerCase();
  if (site === 'same-origin' || site === 'same-site') return true;
  const referer = request.headers.get('referer') || request.headers.get('referrer') || '';
  return /^https?:\/\/([a-z0-9-]+\.)*(eastcordtires\.ca|localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(referer);
}

function scriptLoad(request) {
  const dest = String(request.headers.get('sec-fetch-dest') || '').toLowerCase();
  const mode = String(request.headers.get('sec-fetch-mode') || '').toLowerCase();
  if (dest === 'document' || mode === 'navigate') return false;
  return dest === 'script' && sameSite(request);
}

function notFound() {
  return new Response('Not found', {
    status: 404,
    headers: {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
    },
  });
}

export default async function hideScriptPages(request, context) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return notFound();
  if (!scriptLoad(request)) return notFound();
  const response = await context.next();
  const headers = new Headers(response.headers);
  headers.set('x-robots-tag', 'noindex, nofollow');
  return new Response(response.body, { status: response.status, headers });
}
