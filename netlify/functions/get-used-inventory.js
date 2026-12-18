const { isShopFetch, notFound } = require('./lib/same-site-request');
const { loadUsedInventoryRows } = require('./lib/used-tire-catalog');

const PUBLIC_FEED_FIELDS = [
  'id',
  'tire_size',
  'rim_size',
  'type',
  'brand',
  'model',
  'dot',
  'current_stock',
  'selling_price',
  'price_is_final',
  'drive_link',
  'is_flotation',
  'width',
  'profile',
  'wheel_size',
  'size_label',
  'season',
];

function publicFeedRow(row) {
  const item = {};
  PUBLIC_FEED_FIELDS.forEach((field) => {
    if (row?.[field] !== undefined && row[field] !== null && row[field] !== '') {
      item[field] = row[field];
    }
  });
  return item;
}

exports.handler = async function getUsedInventory(event) {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { message: 'Method not allowed.' });
  }
  if (!isShopFetch(event)) return notFound();

  try {
    const rows = (await loadUsedInventoryRows()).map(publicFeedRow);
    const fresh = Boolean(event.queryStringParameters?.fresh);
    return jsonResponse(200, rows, fresh ? 'no-store' : 'public, max-age=60');
  } catch (error) {
    return jsonResponse(error.statusCode || 502, {
      message: error.message || 'Could not reach the inventory service.',
    });
  }
};

function jsonResponse(statusCode, body, cacheControl = 'no-store') {
  const headers = {
    'Content-Type': 'application/json',
    'Cache-Control': cacheControl,
  };
  if (cacheControl !== 'no-store') {
    headers['Netlify-CDN-Cache-Control'] = 'public, s-maxage=60, stale-while-revalidate=120';
    headers.Vary = 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site';
  }
  return {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };
}
