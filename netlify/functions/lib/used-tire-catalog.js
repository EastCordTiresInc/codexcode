const { inventoryTableName, isDevInventoryTable } = require('./inventory-table');
const { isLocalWebsiteSheet, pullDevInventoryRows } = require('./dev-inventory-sheet');
const { getUsedTireUnitPrice, listedSetCount } = require('./used-tire-pricing');
const { assignTireSlugs } = require('../../../used-tire-slug');

const LIVE_INVENTORY_SELECT = 'id,tire_size,rim_size,type,brand,current_stock,selling_price,drive_link,is_flotation,width,profile,wheel_size,size_label,season';
const DEV_INVENTORY_SELECT = `${LIVE_INVENTORY_SELECT},model,dot,price_is_final`;
const PAGE_SIZE = 24;

const SEASONS = [
  { slug: 'winter', label: 'Winter' },
  { slug: 'all-season', label: 'All-season' },
  { slug: 'summer', label: 'Summer' },
];

const COMMON_SIZES = [
  '235/55R19',
  '225/65R17',
  '205/55R16',
  '255/45R20',
  '255/45R19',
  '235/65R17',
  '235/60R18',
  '245/35R20',
  '225/60R17',
  '245/40R18',
  '255/40R21',
  '225/55R18',
];

function clean(value) {
  if (value === undefined || value === null) return '';
  let text = String(value).trim();
  if (/^\d+\.0+$/.test(text)) text = text.replace(/\.0+$/, '');
  return text;
}

function parsePrice(value) {
  if (value === undefined || value === null || value === '') return null;
  const amount = Number(String(value).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(amount) ? amount : null;
}

function parseStock(value) {
  const count = Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
}

function stripLeadingCount(brand) {
  return clean(brand).replace(/^\d+\s*/, '').trim();
}

function canonicalUsedTireBrand(brand) {
  const label = stripLeadingCount(brand);
  const key = label.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (key === 'bridgestone' || key === 'bridegstone') return 'Bridgestone';
  if (key === 'bfgoodrich') return 'BFGoodrich';
  return label;
}

function normalizeSeason(value) {
  const season = clean(value).toLowerCase();
  if (!season) return '';
  if (season === 'w' || season.includes('winter')) return 'winter';
  if (season === 's' || season.includes('summer')) return 'summer';
  if (season === 'as' || season === 'at' || season.includes('terrain') || season.includes('all')) return 'all-season';
  return season;
}

function seasonLabel(seasonKey, rawSeason) {
  const known = SEASONS.find((season) => season.slug === seasonKey);
  if (known) return known.label;
  const raw = clean(rawSeason);
  return raw || 'All-season';
}

function parseStandardSize(value) {
  const text = clean(value);
  const flotation = text.match(/(\d{2}(?:\.\d+)?)\s*[xX*×]\s*(\d{2}(?:\.\d+)?)\s*[rR]?\s*(\d{2})/);
  if (flotation) {
    return {
      width: flotation[1],
      profile: flotation[2],
      rim: flotation[3],
      label: `${flotation[1]}x${flotation[2]}R${flotation[3]}`,
    };
  }

  const match = text.match(/(\d{3})\s*\/\s*(\d{2})\s*R\s*(\d{2})/i);
  if (!match) return null;
  return {
    width: match[1],
    profile: match[2],
    rim: match[3],
    label: `${match[1]}/${match[2]}R${match[3]}`,
  };
}

function sizeSlug(label) {
  const size = parseStandardSize(label);
  if (!size) return '';
  return `${size.width}-${size.profile}r${size.rim}`;
}

function sizeFromSlug(slug) {
  const match = clean(slug).toLowerCase().match(/^(\d{3})-(\d{2})r(\d{2})$/);
  if (!match) return null;
  const label = `${match[1]}/${match[2]}R${match[3]}`;
  if (!COMMON_SIZES.includes(label)) return null;
  return {
    width: match[1],
    profile: match[2],
    rim: match[3],
    label,
    slug: `${match[1]}-${match[2]}r${match[3]}`,
  };
}

function inStockRow(row) {
  return parseStock(row?.current_stock) > 0;
}

function catalogItem(row) {
  if (!row || row.id === undefined || row.id === null || row.id === '') return null;
  const stock = parseStock(row.current_stock);
  if (stock <= 0) return null;
  const size = parseStandardSize(row.size_label) || parseStandardSize(row.tire_size);
  const label = size?.label || clean(row.size_label) || clean(row.tire_size);
  if (!label) return null;
  const brand = canonicalUsedTireBrand(row.brand) || 'Tire';
  const model = clean(row.model);
  const rawSeason = clean(row.season) || clean(row.type);
  const seasonKey = normalizeSeason(rawSeason);
  const priceIsFinal = row.price_is_final === true || String(row.price_is_final || '').toLowerCase() === 'true';
  const feedPrice = parsePrice(row.selling_price);
  const listedPrice = priceText(feedPrice, stock, priceIsFinal);
  if (listedPrice === 'Call for price') return null;
  return {
    id: String(row.id),
    brand,
    model,
    size: label,
    width: size?.width || clean(row.width),
    profile: size?.profile || clean(row.profile),
    rim: size?.rim || clean(row.wheel_size),
    sizeSlug: size ? sizeSlug(size.label) : '',
    seasonKey,
    season: seasonLabel(seasonKey, rawSeason),
    stock,
    priceText: listedPrice,
  };
}

function priceText(feedPrice, stock, priceIsFinal) {
  if (priceIsFinal) {
    const count = listedSetCount(stock);
    if (!count || feedPrice === null || feedPrice <= 0) return 'Call for price';
    return `Set of ${count}: ${formatMoney(feedPrice)}`;
  }
  const unit = getUsedTireUnitPrice(feedPrice, stock);
  if (unit === null) return 'Call for price';
  return `${formatMoney(unit)} per tire`;
}

function formatMoney(amount) {
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(amount);
}

function catalogItems(rows) {
  const items = (Array.isArray(rows) ? rows : [])
    .map(catalogItem)
    .filter(Boolean)
    .sort(compareItems);
  return assignTireSlugs(items);
}

function compareItems(left, right) {
  const brand = left.brand.localeCompare(right.brand, undefined, { sensitivity: 'base' });
  if (brand) return brand;
  const size = left.size.localeCompare(right.size, undefined, { numeric: true });
  if (size) return size;
  return left.id.localeCompare(right.id);
}

function filterItems(items, selection) {
  return items.filter((item) => {
    if (selection.season && item.seasonKey !== selection.season) return false;
    if (selection.size && item.sizeSlug !== selection.size.slug) return false;
    return true;
  });
}

function pageOf(items, requestedPage) {
  const total = items.length;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(Math.max(1, requestedPage || 1), totalPages);
  const start = (page - 1) * PAGE_SIZE;
  return {
    items: items.slice(start, start + PAGE_SIZE),
    page,
    totalPages,
    total,
  };
}

function pagePath(basePath, page) {
  if (!page || page <= 1) return basePath;
  return `${basePath}/page/${page}`;
}

async function loadUsedInventoryRows() {
  if (isDevInventoryTable() && isLocalWebsiteSheet()) {
    const rows = await pullDevInventoryRows();
    return rows.filter((row) => row.complete && inStockRow(row));
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const supabaseAnonKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
  if (!supabaseUrl || !supabaseAnonKey) {
    const error = new Error('Supabase is not configured on the server.');
    error.statusCode = 501;
    throw error;
  }

  const params = new URLSearchParams();
  params.set('select', isDevInventoryTable() ? DEV_INVENTORY_SELECT : LIVE_INVENTORY_SELECT);
  params.append('order', 'brand.asc');
  params.append('order', 'tire_size.asc');
  const url = `${supabaseUrl}/rest/v1/${inventoryTableName()}?${params.toString()}`;
  const headers = {
    apikey: supabaseAnonKey,
    Authorization: `Bearer ${supabaseAnonKey}`,
    Accept: 'application/json',
  };
  const rows = await fetchAllInventoryRows(url, headers);
  return rows.filter(inStockRow);
}

async function fetchAllInventoryRows(url, headers) {
  const pageSize = 1000;
  const rows = [];

  for (let offset = 0; offset < 20000; offset += pageSize) {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        ...headers,
        Range: `${offset}-${offset + pageSize - 1}`,
      },
    });

    if (response.status === 416) break;
    if (!response.ok) {
      const detail = await response.text();
      const error = new Error(`Inventory request failed (${response.status}): ${detail.slice(0, 240)}`);
      error.statusCode = 502;
      throw error;
    }

    const page = await response.json();
    if (!Array.isArray(page)) {
      const error = new Error('Unexpected inventory response format.');
      error.statusCode = 502;
      throw error;
    }
    if (page.length && rows.some((row) => row.id === page[0].id)) break;
    rows.push(...page);
    if (page.length < pageSize) break;
  }

  return rows;
}

module.exports = {
  PAGE_SIZE,
  SEASONS,
  COMMON_SIZES,
  catalogItems,
  filterItems,
  pageOf,
  pagePath,
  sizeFromSlug,
  inStockRow,
  loadUsedInventoryRows,
};
