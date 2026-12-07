function header(event, name) {
  const headers = event?.headers || {};
  return String(headers[name] || headers[name.toLowerCase()] || '').trim();
}

function isDirectVisit(event) {
  const dest = header(event, 'sec-fetch-dest').toLowerCase();
  const mode = header(event, 'sec-fetch-mode').toLowerCase();
  return dest === 'document' || mode === 'navigate';
}

function isSameSite(event) {
  const site = header(event, 'sec-fetch-site').toLowerCase();
  if (site === 'same-origin' || site === 'same-site') return true;
  const referer = header(event, 'referer') || header(event, 'referrer');
  return /^https?:\/\/([a-z0-9-]+\.)*(eastcordtires\.ca|localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(referer);
}

function isShopScript(event) {
  if (isDirectVisit(event)) return false;
  return header(event, 'sec-fetch-dest').toLowerCase() === 'script' && isSameSite(event);
}

function isShopFetch(event) {
  if (isDirectVisit(event)) return false;
  const dest = header(event, 'sec-fetch-dest').toLowerCase();
  const mode = header(event, 'sec-fetch-mode').toLowerCase();
  return dest === 'empty' && mode === 'cors' && isSameSite(event);
}

function notFound() {
  return {
    statusCode: 404,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
    body: 'Not found',
  };
}

module.exports = {
  isShopScript,
  isShopFetch,
  notFound,
};
