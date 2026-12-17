export default async function cleanUsedTireUrl(request, context) {
  if (request.method !== 'GET' && request.method !== 'HEAD') return context.next();
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  if (!/^\/used-tire\/[a-z0-9-]+$/.test(path)) return context.next();

  const hadId = url.searchParams.has('id');
  if (!hadId && url.search !== '?') return context.next();

  url.searchParams.delete('id');
  const search = url.searchParams.toString();
  return new Response(null, {
    status: 301,
    headers: {
      Location: `${url.origin}${path}${search ? `?${search}` : ''}`,
      'Cache-Control': 'public, max-age=86400',
    },
  });
}
