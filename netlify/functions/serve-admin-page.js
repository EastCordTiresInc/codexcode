const fs = require('fs');
const path = require('path');
const { COOKIE_NAME, readCookie, verifyAdminGate } = require('./lib/admin-gate');

const PAGES = {
  home: { file: 'admin.html', path: '/admin' },
  blog: { file: 'admin-blog.html', path: '/admin/blog' },
  installers: { file: 'admin-installers.html', path: '/admin/installers' },
  orders: { file: 'admin-orders.html', path: '/admin/orders' },
  calendar: { file: 'admin-calendar.html', path: '/admin/calendar' },
  inventory: { file: 'admin-inventory.html', path: '/admin/inventory' },
  history: { file: 'admin-inventory-history.html', path: '/admin/inventory/history' },
  phone: { file: 'admin-phone-appointments.html', path: '/admin/phone-appointments' },
  'job-photos': { file: 'admin-job-photos.html', path: '/admin/job-photos' },
};

function findHtml(fileName) {
  const candidates = [
    path.join(process.cwd(), fileName),
    path.join(__dirname, '..', '..', fileName),
    path.join(__dirname, fileName),
  ];
  return candidates.find((candidate) => fs.existsSync(candidate)) || '';
}

function loginRedirect(pagePath) {
  return {
    statusCode: 302,
    headers: {
      Location: `/login?redirect=${encodeURIComponent(pagePath)}`,
      'Cache-Control': 'no-store',
    },
    body: '',
  };
}

exports.handler = async function serveAdminPage(event) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return { statusCode: 405, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'Method not allowed.' };
  }

  const pageKey = String(event.queryStringParameters?.page || 'home');
  const page = PAGES[pageKey] || PAGES.home;
  const cookie = readCookie(event.headers.cookie || event.headers.Cookie, COOKIE_NAME);
  const session = verifyAdminGate(cookie);
  if (!session) return loginRedirect(page.path);
  if (session.role === 'installer' && pageKey !== 'job-photos') return loginRedirect(page.path);

  const found = findHtml(page.file);
  if (!found) {
    return { statusCode: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }, body: 'Not found' };
  }

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
    body: event.httpMethod === 'HEAD' ? '' : fs.readFileSync(found, 'utf8'),
  };
};
