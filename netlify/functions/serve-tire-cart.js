const fs = require('fs');
const path = require('path');
const { isShopScript, notFound } = require('./lib/same-site-request');

exports.handler = async function serveTireCart(event) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return { statusCode: 405, headers: { 'Content-Type': 'text/plain; charset=utf-8' }, body: 'Method not allowed.' };
  }
  if (!isShopScript(event)) return notFound();

  const candidates = [
    path.join(__dirname, '..', '..', 'tire-cart.js'),
    path.join(__dirname, 'tire-cart.js'),
    path.join(process.cwd(), 'tire-cart.js'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) return notFound();

  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex, nofollow',
    },
    body: fs.readFileSync(found, 'utf8'),
  };
};
