const { isShopFetch, notFound } = require('./lib/same-site-request');
const { inStockRow, loadUsedInventoryRows } = require('./lib/used-tire-catalog');

const PUBLIC_FEED_FIELDS = [
  'id',
  'tire_size',
  'rim_size',
  'type',
  'brand',
  'model',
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

const SALE_BEFORE_YEAR = 2020;

function clean(value) {
  return String(value || '').trim();
}

function dotYearFromCode(code) {
  const digits = String(code || '').replace(/\D/g, '');
  if (!digits || digits.length > 4) return null;
  const yearDigits = digits.length >= 3 ? digits.slice(-2) : digits;
  const yearNumber = Number(yearDigits);
  if (!Number.isInteger(yearNumber)) return null;
  const currentTwoDigitYear = new Date().getFullYear() % 100;
  return yearNumber <= currentTwoDigitYear ? 2000 + yearNumber : 1900 + yearNumber;
}

function isOlderDot(value) {
  const codes = clean(value).split(/[^0-9]+/).filter(Boolean).flatMap((part) => (
    part.length === 8 ? [part.slice(0, 4), part.slice(4)] : [part]
  ));
  if (!codes.length) return false;
  const years = codes.map(dotYearFromCode);
  if (years.some((year) => year === null)) return false;
  return years.every((year) => year < SALE_BEFORE_YEAR);
}

function publicFeedRow(row) {
  const item = {};
  PUBLIC_FEED_FIELDS.forEach((field) => {
    if (row?.[field] !== undefined && row[field] !== null && row[field] !== '') {
      item[field] = row[field];
    }
  });
  if (isOlderDot(row?.dot)) item.sale = true;
  return item;
}

exports.handler = async function getUsedInventory(event) {
  if (event.httpMethod !== 'GET') {
    return jsonResponse(405, { message: 'Method not allowed.' });
  }
  if (!isShopFetch(event)) return notFound();

  try {
    const rows = (await loadUsedInventoryRows()).filter(inStockRow).map(publicFeedRow);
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
