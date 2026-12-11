const { isShopFetch, notFound } = require('./lib/same-site-request');
const { loadUsedInventoryRows } = require('./lib/used-tire-catalog');

exports.handler = async function getUsedInventory(event) {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { message: 'Method not allowed.' });
  }
  if (!isShopFetch(event)) return notFound();

  try {
    const rows = await loadUsedInventoryRows();
    return jsonResponse(200, rows);
  } catch (error) {
    return jsonResponse(error.statusCode || 502, {
      message: error.message || 'Could not reach the inventory service.',
    });
  }
};

function jsonResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(body),
  };
}
