const {
  requireSignedInUser,
  isAdminEmail,
  isApprovedInstaller,
  getBearerToken,
} = require('./lib/admin-auth');
const { signAdminGate, cookieHeader, requestIsSecure, gateSecret } = require('./lib/admin-gate');

function json(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body: JSON.stringify(body),
  };
}

exports.handler = async function adminSession(event) {
  const method = String(event.httpMethod || '').toUpperCase();
  const secure = requestIsSecure(event);

  if (method === 'DELETE' || method === 'POST' && String(event.queryStringParameters?.clear || '') === '1') {
    return json(200, { ok: true }, { 'Set-Cookie': cookieHeader('', { secure, clear: true }) });
  }

  if (method !== 'POST') {
    return json(405, { message: 'Method not allowed.' });
  }

  if (!gateSecret()) {
    return json(500, { message: 'Admin gate is not configured.' });
  }

  const token = getBearerToken(event);
  if (!token) {
    return json(401, { message: 'Log in to continue.' });
  }

  const auth = await requireSignedInUser(event);
  if (auth.error) {
    return json(auth.error.statusCode, { message: auth.error.message });
  }

  let role = '';
  if (isAdminEmail(auth.email)) {
    role = 'admin';
  } else if (await isApprovedInstaller(auth.supabaseAdmin, auth.email)) {
    role = 'installer';
  }

  if (!role) {
    return json(403, { message: 'This account cannot open staff pages.' }, {
      'Set-Cookie': cookieHeader('', { secure, clear: true }),
    });
  }

  const cookieValue = signAdminGate(role);
  if (!cookieValue) {
    return json(500, { message: 'Admin gate is not configured.' });
  }

  return json(200, { ok: true, role }, {
    'Set-Cookie': cookieHeader(cookieValue, { secure }),
  });
};
