exports.handler = async function publicAuthConfig(event) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return textResponse(405, 'Method not allowed.');
  }

  if (!isSiteScript(event)) {
    return textResponse(404, 'Not found');
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
  const host = String(event.headers.host || event.headers['x-forwarded-host'] || '');
  const local = /^localhost(?::\d+)?$|^127\.0\.0\.1(?::\d+)?$/i.test(host);
  const config = {
    provider: 'supabase',
    supabaseUrl,
    supabaseAnonKey,
    stripeTestMode: local && String(process.env.STRIPE_SECRET_KEY || '').startsWith('sk_test_'),
  };

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
    body: `window.EASTCORD_AUTH_CONFIG = ${JSON.stringify(config)};\n`,
  };
};

function isSiteScript(event) {
  const headers = event.headers || {};
  const dest = String(headers['sec-fetch-dest'] || '').toLowerCase();
  const mode = String(headers['sec-fetch-mode'] || '').toLowerCase();
  const site = String(headers['sec-fetch-site'] || '').toLowerCase();
  if (dest === 'document' || mode === 'navigate') return false;
  if (dest === 'script' && (site === 'same-origin' || site === 'same-site')) return true;

  const referer = String(headers.referer || headers.referrer || '');
  return dest === 'script' && /^https?:\/\/([a-z0-9-]+\.)*(eastcordtires\.ca|localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(referer);
}

function textResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
    body,
  };
}
