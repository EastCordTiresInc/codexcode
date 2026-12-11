const fs = require('fs');
const path = require('path');
const {
  getConfig,
  getGoogleAccessToken,
  httpError,
} = require('./google-sheets-inventory');
const { listedSetCount } = require('./used-tire-pricing');

const DEV_TABLE = 'usedtireinventory_dev';
const HISTORY_TAB = 'History';
const HISTORY_TABLE = 'inventory_history';
const HISTORY_HEADERS = ['When', 'Staff', 'Website ID', 'Tire', 'Change', 'Where'];
const HISTORY_LIMIT = 40;
const DEV_SPREADSHEET_ID = '1OckNV-6TOhdOpq2vMhdprxpOy-w5GIPEEOuu32JIaG8';
const LOCAL_WEBSITE_SHEET_ID = '1vszBv7qg609x_qmod7fb92KeRGH_0tJ6vZp7wWiQwf8';

function devSpreadsheetId() {
  return String(process.env.GOOGLE_SHEETS_DEV_ID || LOCAL_WEBSITE_SHEET_ID).trim();
}

function isLocalWebsiteSheet() {
  loadProjectEnv();
  return devSpreadsheetId() === LOCAL_WEBSITE_SHEET_ID;
}

function splitWebsiteId(id) {
  const value = String(id || '').trim();
  const dash = value.lastIndexOf('-');
  if (dash <= 0) return null;
  const sheetRow = Number(value.slice(dash + 1));
  const sheetTab = value.slice(0, dash);
  if (!sheetTab || !Number.isInteger(sheetRow) || sheetRow < 2) return null;
  return { sheetTab, sheetRow };
}

function normalizeHeader(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

function headerIndex(headers, ...names) {
  const normalized = headers.map(normalizeHeader);
  for (const name of names) {
    const index = normalized.indexOf(name);
    if (index >= 0) return index;
  }
  return -1;
}

function quantityColumnIndex(headers) {
  return headerIndex(headers, 'quantity', 'qty');
}

function setColumnIndex(headers) {
  return headerIndex(headers, 'set');
}

function stockColumnIndex(headers) {
  const quantityIndex = quantityColumnIndex(headers);
  if (quantityIndex >= 0) return quantityIndex;
  return setColumnIndex(headers);
}

function setCountForQuantity(quantity) {
  return Number(quantity) > 4 ? 1 : 0;
}

function cell(row, index) {
  if (index < 0) return '';
  return String(row?.[index] ?? '').trim();
}

function cleanBrand(value) {
  const raw = String(value || '').trim();
  const brand = raw.replace(/^\d+\s*/, '').trim();
  return brand || raw;
}

function parsePrice(value) {
  const match = String(value || '').replace(/,/g, '').match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const amount = Number(match[0]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  return Math.round(amount * 100) / 100;
}

function parseStock(value) {
  const match = String(value || '').match(/\d+/);
  if (!match) return 0;
  return Math.max(0, Number(match[0]) || 0);
}

function normalizeSeason(value) {
  const season = String(value || '').trim().toLowerCase();
  if (!season) return '';
  if (season === 'as' || season === 'a/s' || season.includes('all season') || season.includes('all-season') || season.includes('terrain') || season === 'at') {
    return 'all-season';
  }
  if (season === 'w' || season.includes('winter')) return 'winter';
  if (season === 's' || season.includes('summer')) return 'summer';
  if (season.includes('all')) return 'all-season';
  return season;
}

function parseTireSize(size) {
  const value = String(size || '').trim();
  const standard = value.match(/(\d{3})\s*[/\-]\s*(\d{2})\s*[rR]?\s*(\d{2})/);
  if (standard) {
    return {
      width: standard[1],
      profile: standard[2],
      rim: standard[3],
      label: `${standard[1]}/${standard[2]}R${standard[3]}`,
      isFlotation: false,
    };
  }
  const flotation = value.match(/(\d{2}(?:\.\d+)?)\s*[xX]\s*(\d{2}(?:\.\d+)?)\s*[rR]?\s*(\d{2})/);
  if (flotation) {
    return {
      width: flotation[1],
      profile: flotation[2],
      rim: flotation[3],
      label: `${flotation[1]}x${flotation[2]}R${flotation[3]}`,
      isFlotation: true,
    };
  }
  return null;
}

function quoteTitle(title) {
  return `'${String(title).replace(/'/g, "''")}'`;
}

function columnLetter(index) {
  let current = index + 1;
  let letters = '';
  while (current > 0) {
    const remainder = (current - 1) % 26;
    letters = String.fromCharCode(65 + remainder) + letters;
    current = Math.floor((current - 1) / 26);
  }
  return letters;
}

async function sheetsFetch(accessToken, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.headers || {}),
    },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw httpError(response.status, payload.error?.message || `Google Sheets returned ${response.status}.`);
  }
  return payload;
}

async function listSpreadsheetTabs(accessToken, spreadsheetId) {
  const payload = await sheetsFetch(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=sheets.properties`,
  );
  return (payload.sheets || [])
    .map((sheet) => sheet.properties?.title)
    .filter(Boolean);
}

async function readSpreadsheetTab(accessToken, spreadsheetId, title) {
  const range = `${quoteTitle(title)}!A1:N1000`;
  const payload = await sheetsFetch(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(range)}?majorDimension=ROWS`,
  );
  return payload.values || [];
}

async function listDevTabs(accessToken) {
  return listSpreadsheetTabs(accessToken, devSpreadsheetId());
}

async function readTab(accessToken, title) {
  return readSpreadsheetTab(accessToken, devSpreadsheetId(), title);
}

async function readSpreadsheetTabs(accessToken, spreadsheetId, titles) {
  if (!titles.length) return [];
  const params = new URLSearchParams({ majorDimension: 'ROWS' });
  titles.forEach((title) => params.append('ranges', `${quoteTitle(title)}!A1:N1000`));
  const payload = await sheetsFetch(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchGet?${params}`,
  );
  return titles.map((title, index) => ({
    title,
    values: payload.valueRanges?.[index]?.values || [],
  }));
}

async function pullSpreadsheetRows(accessToken, spreadsheetId) {
  const tabs = (await listSpreadsheetTabs(accessToken, spreadsheetId))
    .filter((title) => title !== HISTORY_TAB);
  const sheets = await readSpreadsheetTabs(accessToken, spreadsheetId, tabs);
  return sheets.flatMap(({ title, values }) => parseTab(title, values));
}

const WEBSITE_TIRE_RATES = {
  15: 30,
  16: 35,
  17: 45,
  18: 62,
  19: 67,
  20: 87,
  21: 93,
  22: 98,
  23: 99,
};

function websiteSetPrice(rimSize, stock) {
  const rate = WEBSITE_TIRE_RATES[Number(rimSize)];
  const count = listedSetCount(stock);
  if (!rate || !count) return null;
  return rate * count;
}

function websiteProductFromMarketplace(row) {
  const sellingPrice = websiteSetPrice(row.rim_size, row.current_stock);
  return {
    ...row,
    selling_price: sellingPrice,
    price_is_final: true,
    complete: Boolean(
      row.tire_size && row.brand && row.model && row.type
      && Number(row.current_stock) > 0
      && sellingPrice
      && row.drive_link
      && row.rim_size
    ),
  };
}

const WEBSITE_PRODUCT_COLUMNS = [
  ['size'],
  ['brand'],
  ['model'],
  ['treadpattern', 'season'],
  ['dot'],
  ['quantity', 'qty'],
  ['price'],
  ['additionalnote', 'description', 'note'],
  ['category'],
  ['link', 'drivelink'],
  ['sortsize'],
  ['rim'],
];

function tireIdentity(row) {
  const size = String(row?.tire_size || '').toUpperCase().replace(/[^0-9X.]/g, '');
  const brand = String(row?.brand || '').trim().toLowerCase();
  return `${size}|${brand}`;
}

function pushSheetCell(data, sheetTab, headers, names, sheetRow, value, options = {}) {
  if (!options.clear && (value === undefined || value === null || value === '')) return;
  const update = sheetCell(sheetTab, headers, names, sheetRow, value === undefined || value === null ? '' : value);
  if (update) data.push(update);
}

function mergeWebsiteSheetWithCopy(websiteRows, copyRows) {
  const copyById = new Map(copyRows.map((row) => [row.id, row]));
  return websiteRows.map((row) => {
    const copy = copyById.get(row.id);
    if (!copy) return row;
    return {
      ...row,
      dot: row.dot || copy.dot,
      drive_link: row.drive_link || copy.drive_link,
      note: row.note || copy.note,
      category: row.category || copy.category,
      selling_price: row.selling_price,
      price_is_final: true,
      website_stock: row.current_stock,
      marketplace_stock: copy.current_stock,
      current_stock: copy.current_stock,
    };
  });
}

function websiteRowIsComplete(headers, row) {
  const required = [
    headerIndex(headers, 'size'),
    headerIndex(headers, 'brand'),
    headerIndex(headers, 'model'),
    headerIndex(headers, 'treadpattern', 'season'),
    quantityColumnIndex(headers),
    headerIndex(headers, 'price'),
    headerIndex(headers, 'link', 'drivelink'),
  ];
  if (!required.every((index) => index >= 0 && cell(row, index))) return false;
  const rimIndex = headerIndex(headers, 'rim');
  if (rimIndex >= 0 && !cell(row, rimIndex)) return false;
  return true;
}

function parseTab(title, values) {
  if (!values.length) return [];
  const headers = values[0].map((header) => String(header || '').trim());
  const sizeIndex = headerIndex(headers, 'size');
  const brandIndex = headerIndex(headers, 'brand');
  if (sizeIndex < 0 || brandIndex < 0) return [];

  const columns = {
    model: headerIndex(headers, 'model'),
    season: headerIndex(headers, 'treadpattern', 'season'),
    dot: headerIndex(headers, 'dot'),
    stock: stockColumnIndex(headers),
    price: headerIndex(headers, 'price'),
    note: headerIndex(headers, 'additionalnote', 'description', 'note'),
    category: headerIndex(headers, 'category'),
    link: headerIndex(headers, 'link', 'drivelink'),
    rim: headerIndex(headers, 'rim'),
  };

  const rows = [];
  values.slice(1).forEach((row, index) => {
    const tireSize = cell(row, sizeIndex);
    const brand = cell(row, brandIndex);
    if (!tireSize || !brand) return;
    const parsedSize = parseTireSize(tireSize);
    const rimFromTab = /^\d+$/.test(String(title)) ? Number(title) : null;
    const rimFromColumn = Number(cell(row, columns.rim));
    const rimSize = Number.isFinite(rimFromColumn) && rimFromColumn > 0
      ? rimFromColumn
      : rimFromTab;
    const sheetRow = index + 2;
    const seasonSource = cell(row, columns.season);
    rows.push({
      id: `${title}-${sheetRow}`,
      sheet_tab: String(title),
      sheet_row: sheetRow,
      tire_size: parsedSize?.label || tireSize,
      rim_size: rimSize,
      brand: cleanBrand(brand),
      model: cell(row, columns.model),
      type: seasonSource,
      season: normalizeSeason(seasonSource),
      dot: cell(row, columns.dot),
      current_stock: parseStock(cell(row, columns.stock)),
      selling_price: parsePrice(cell(row, columns.price)),
      price_is_final: true,
      note: cell(row, columns.note),
      category: cell(row, columns.category),
      drive_link: cell(row, columns.link),
      width: parsedSize?.width || null,
      profile: parsedSize?.profile || null,
      wheel_size: parsedSize?.rim || (rimSize ? String(rimSize) : null),
      size_label: parsedSize?.label || tireSize,
      is_flotation: Boolean(parsedSize?.isFlotation),
      complete: websiteRowIsComplete(headers, row),
      updated_at: new Date().toISOString(),
    });
  });
  return rows;
}

const INVENTORY_CACHE_MS = 20000;
let devInventoryCache = null;
let devInventoryLoad = null;
let devInventoryGeneration = 0;
let devSheetSynced = false;

function clearDevInventoryCache() {
  devInventoryGeneration += 1;
  devInventoryCache = null;
}

function writeProductCells(data, tab, headers, sheetRow, values, clear) {
  WEBSITE_PRODUCT_COLUMNS.forEach((names, index) => {
    pushSheetCell(data, tab, headers, names, sheetRow, values[index], { clear });
  });
}

async function matchWebsiteSheetToMarketplace(accessToken, websiteRows, marketplaceRows) {
  const liveById = new Map(marketplaceRows.map((row) => [row.id, row]));
  const websiteById = new Map(websiteRows.map((row) => [row.id, row]));
  const byTab = new Map();
  const queue = (row) => {
    if (!row?.sheet_tab) return;
    if (!byTab.has(row.sheet_tab)) byTab.set(row.sheet_tab, []);
    byTab.get(row.sheet_tab).push(row);
  };
  marketplaceRows.forEach(queue);
  websiteRows.forEach((row) => {
    if (!liveById.has(row.id)) queue(row);
  });

  const data = [];
  const removedIds = [];
  let replaced = 0;
  let quantities = 0;
  let cleared = 0;
  for (const [tab, tabRows] of byTab) {
    const values = await readSpreadsheetTab(accessToken, LOCAL_WEBSITE_SHEET_ID, tab);
    const headers = values[0] || [];
    if (headerIndex(headers, 'size') < 0 || headerIndex(headers, 'brand') < 0) continue;
    const seen = new Set();
    tabRows.forEach((row) => {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      const live = liveById.get(row.id);
      const website = websiteById.get(row.id);
      if (!live) {
        writeProductCells(data, tab, headers, row.sheet_row, WEBSITE_PRODUCT_COLUMNS.map(() => ''), true);
        removedIds.push(row.id);
        cleared += 1;
        return;
      }
      if (!website || tireIdentity(website) !== tireIdentity(live)) {
        const product = websiteProductFromMarketplace(live);
        writeProductCells(data, tab, headers, row.sheet_row, [
          product.tire_size,
          product.brand,
          product.model,
          product.type,
          product.dot,
          product.current_stock,
          product.selling_price || '',
          product.note,
          product.category,
          product.drive_link,
          product.size_label,
          product.rim_size || '',
        ], true);
        replaced += 1;
        return;
      }
      if (Number(website.current_stock) !== Number(live.current_stock)) {
        pushSheetCell(data, tab, headers, ['quantity', 'qty'], row.sheet_row, live.current_stock);
        quantities += 1;
      }
    });
  }

  for (let index = 0; index < data.length; index += 400) {
    await sheetsFetch(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(LOCAL_WEBSITE_SHEET_ID)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ valueInputOption: 'RAW', data: data.slice(index, index + 400) }),
      },
    );
  }

  if (replaced || quantities || cleared) {
    console.info(`[EastCord inventory] Matched the website sheet to the marketplace sheet. Updated ${replaced} rows, ${quantities} quantities, cleared ${cleared}.`);
  }
  return { replaced, quantities, cleared, removedIds };
}

async function loadDevInventoryRows() {
  const config = getConfig();
  const accessToken = await getGoogleAccessToken(config);
  const rows = await pullSpreadsheetRows(accessToken, devSpreadsheetId());
  if (!isLocalWebsiteSheet()) return rows;
  const marketplaceRows = await pullSpreadsheetRows(accessToken, DEV_SPREADSHEET_ID);
  let matched = { replaced: 0, quantities: 0, cleared: 0, removedIds: [] };
  try {
    matched = await matchWebsiteSheetToMarketplace(accessToken, rows, marketplaceRows);
  } catch (error) {
    console.error('[EastCord inventory] The website sheet was not matched to the marketplace sheet.', error.message);
  }
  const current = (matched.replaced || matched.quantities || matched.cleared)
    ? await pullSpreadsheetRows(accessToken, LOCAL_WEBSITE_SHEET_ID)
    : rows;
  const merged = mergeWebsiteSheetWithCopy(current, marketplaceRows);
  let wrote = 0;
  try {
    wrote = await alignWebsiteQuantityToMarketplace(accessToken, merged);
  } catch (error) {
    console.error('[EastCord inventory] Marketplace quantities were not written to the website sheet.', error.message);
  }
  const synced = merged.map(({ website_stock, ...row }) => row);
  if (wrote || matched.replaced || matched.quantities || matched.cleared || !devSheetSynced) {
    try {
      await upsertDevInventoryRows(synced);
      devSheetSynced = true;
      console.info(`[EastCord inventory] Synced ${synced.length} website-sheet rows into the local inventory table.`);
    } catch (error) {
      console.error('[EastCord inventory] The website sheet was not saved to the local inventory table.', error.message);
    }
  }
  if (matched.removedIds.length) {
    try {
      await deleteDevInventoryIds(matched.removedIds);
    } catch (error) {
      console.error('[EastCord inventory] Rows removed from the website sheet stayed in the local inventory table.', error.message);
    }
  }
  return synced;
}

async function pullDevInventoryRows() {
  if (devInventoryCache && devInventoryCache.expires > Date.now()) return devInventoryCache.rows;
  if (devInventoryLoad) return devInventoryLoad;

  const generation = devInventoryGeneration;
  devInventoryLoad = loadDevInventoryRows()
    .then((rows) => {
      if (generation === devInventoryGeneration) {
        devInventoryCache = { expires: Date.now() + INVENTORY_CACHE_MS, rows };
      }
      return rows;
    })
    .finally(() => {
      devInventoryLoad = null;
    });
  return devInventoryLoad;
}

function supabaseHeaders(config, extra = {}) {
  return {
    apikey: config.supabaseServiceRoleKey,
    Authorization: `Bearer ${config.supabaseServiceRoleKey}`,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    ...extra,
  };
}

async function clearDevInventoryRows() {
  const config = getConfig();
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw httpError(501, 'Supabase is not configured for the development inventory sync.');
  }
  const endpoint = `${config.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${DEV_TABLE}?id=not.is.null`;
  const response = await fetch(endpoint, {
    method: 'DELETE',
    headers: supabaseHeaders(config, { Prefer: 'return=minimal' }),
  });
  if (!response.ok) {
    throw httpError(502, `Development inventory clear failed (${response.status}): ${await response.text()}`);
  }
}

const DEV_ROW_COLUMNS = [
  'id',
  'sheet_tab',
  'sheet_row',
  'tire_size',
  'rim_size',
  'brand',
  'model',
  'type',
  'season',
  'dot',
  'current_stock',
  'selling_price',
  'price_is_final',
  'note',
  'category',
  'drive_link',
  'width',
  'profile',
  'wheel_size',
  'size_label',
  'is_flotation',
  'updated_at',
];

function toDevInventoryRecord(row) {
  const record = {};
  DEV_ROW_COLUMNS.forEach((key) => {
    if (row[key] !== undefined) record[key] = row[key];
  });
  record.updated_at = new Date().toISOString();
  return record;
}

async function alignWebsiteQuantityToMarketplace(accessToken, rows) {
  const matched = rows.filter((row) => (
    row.marketplace_stock !== undefined
    && row.sheet_tab
    && row.sheet_row
  ));
  const pending = matched.filter((row) => Number(row.website_stock) !== Number(row.marketplace_stock));

  const byTab = new Map();
  pending.forEach((row) => {
    if (!byTab.has(row.sheet_tab)) byTab.set(row.sheet_tab, []);
    byTab.get(row.sheet_tab).push(row);
  });

  const data = [];
  for (const [tab, tabRows] of byTab) {
    const headerValues = await readSpreadsheetTab(accessToken, LOCAL_WEBSITE_SHEET_ID, tab);
    const headers = headerValues[0] || [];
    const quantityIndex = quantityColumnIndex(headers);
    if (quantityIndex < 0) continue;
    tabRows.forEach((row) => {
      data.push({
        range: `${quoteTitle(tab)}!${columnLetter(quantityIndex)}${row.sheet_row}`,
        values: [[Math.max(0, Number(row.marketplace_stock) || 0)]],
      });
    });
  }

  for (let index = 0; index < data.length; index += 400) {
    await sheetsFetch(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(LOCAL_WEBSITE_SHEET_ID)}/values:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ valueInputOption: 'RAW', data: data.slice(index, index + 400) }),
      },
    );
  }

  if (data.length) {
    console.info(`[EastCord inventory] Wrote ${data.length} marketplace quantities onto the website sheet.`);
  }
  return data.length;
}

async function upsertDevInventoryRows(rows) {
  const config = getConfig();
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw httpError(501, 'Supabase is not configured for the development inventory sync.');
  }
  const endpoint = `${config.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${DEV_TABLE}?on_conflict=id`;
  for (let index = 0; index < rows.length; index += 100) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: supabaseHeaders(config, { Prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify(rows.slice(index, index + 100).map(toDevInventoryRecord)),
    });
    if (!response.ok) {
      throw httpError(502, `Development inventory upsert failed (${response.status}): ${await response.text()}`);
    }
  }
}

async function deleteDevInventoryIds(ids) {
  const config = getConfig();
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw httpError(501, 'Supabase is not configured for the development inventory sync.');
  }
  const base = config.supabaseUrl.replace(/\/+$/, '');
  for (let index = 0; index < ids.length; index += 80) {
    const list = ids.slice(index, index + 80).map((id) => encodeURIComponent(id)).join(',');
    const response = await fetch(`${base}/rest/v1/${DEV_TABLE}?id=in.(${list})`, {
      method: 'DELETE',
      headers: supabaseHeaders(config, { Prefer: 'return=minimal' }),
    });
    if (!response.ok) {
      throw httpError(502, `Development inventory delete failed (${response.status}): ${await response.text()}`);
    }
  }
}

const SHEET_TEXT_COLUMNS = {
  tire_size: ['size'],
  brand: ['brand'],
  model: ['model'],
  type: ['treadpattern', 'season'],
  dot: ['dot'],
  note: ['additionalnote', 'description', 'note'],
  drive_link: ['link', 'drivelink'],
};

function sheetCell(sheetTab, headers, names, sheetRow, value) {
  const index = headerIndex(headers, ...names);
  if (index < 0) return null;
  return {
    range: `${quoteTitle(sheetTab)}!${columnLetter(index)}${sheetRow}`,
    values: [[value]],
  };
}

async function writeSheetRow(accessToken, spreadsheetId, { sheetTab, sheetRow, currentStock, sellingPrice, fields = {} }) {
  const headerValues = await readSpreadsheetTab(accessToken, spreadsheetId, sheetTab);
  const headers = headerValues[0] || [];
  const data = [];

  if (currentStock !== undefined) {
    const quantityIndex = quantityColumnIndex(headers);
    const setIndex = setColumnIndex(headers);
    const stockIndex = quantityIndex >= 0 ? quantityIndex : setIndex;
    if (stockIndex < 0) {
      return { ok: false, skipped: true, reason: `Tab ${sheetTab} has no Quantity column.` };
    }
    const next = Math.max(0, Number(currentStock) || 0);
    data.push({
      range: `${quoteTitle(sheetTab)}!${columnLetter(stockIndex)}${sheetRow}`,
      values: [[next]],
    });
    if (quantityIndex >= 0 && setIndex >= 0) {
      data.push({
        range: `${quoteTitle(sheetTab)}!${columnLetter(setIndex)}${sheetRow}`,
        values: [[setCountForQuantity(next)]],
      });
    }
  }

  if (sellingPrice !== undefined) {
    const priceIndex = headerIndex(headers, 'price');
    if (priceIndex < 0) {
      return { ok: false, skipped: true, reason: `Tab ${sheetTab} has no Price column.` };
    }
    const price = Math.round(Number(sellingPrice) * 100) / 100;
    data.push({
      range: `${quoteTitle(sheetTab)}!${columnLetter(priceIndex)}${sheetRow}`,
      values: [[price]],
    });
  }

  for (const [field, names] of Object.entries(SHEET_TEXT_COLUMNS)) {
    if (fields[field] === undefined) continue;
    const cellUpdate = sheetCell(sheetTab, headers, names, sheetRow, fields[field]);
    if (!cellUpdate) {
      return { ok: false, skipped: true, reason: `Tab ${sheetTab} has no ${names[0]} column.` };
    }
    data.push(cellUpdate);
  }

  if (fields.tire_size !== undefined) {
    const parsed = parseTireSize(fields.tire_size);
    if (parsed) {
      const sortCell = sheetCell(sheetTab, headers, ['sortsize'], sheetRow, parsed.label);
      const rimCell = sheetCell(sheetTab, headers, ['rim'], sheetRow, parsed.rim);
      if (sortCell) data.push(sortCell);
      if (rimCell) data.push(rimCell);
    }
  }

  if (!data.length) {
    return { ok: false, skipped: true, reason: 'Nothing to write.' };
  }

  await sheetsFetch(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ valueInputOption: 'RAW', data }),
    },
  );
  return { ok: true, range: data[0].range };
}

function applyWebsiteEdits(row, edits) {
  const next = { ...row };
  if (edits.currentStock !== undefined) next.current_stock = edits.currentStock;
  if (edits.sellingPrice !== undefined) next.selling_price = edits.sellingPrice;
  if (edits.brand !== undefined) next.brand = cleanBrand(edits.brand) || edits.brand;
  if (edits.model !== undefined) next.model = edits.model;
  if (edits.type !== undefined) {
    next.type = edits.type;
    next.season = normalizeSeason(edits.type);
  }
  if (edits.dot !== undefined) next.dot = edits.dot;
  if (edits.note !== undefined) next.note = edits.note;
  if (edits.drive_link !== undefined) next.drive_link = edits.drive_link;
  if (edits.tire_size !== undefined) {
    const parsed = parseTireSize(edits.tire_size);
    next.tire_size = parsed?.label || edits.tire_size;
    next.size_label = next.tire_size;
    next.width = parsed?.width || null;
    next.profile = parsed?.profile || null;
    next.wheel_size = parsed?.rim || null;
    next.is_flotation = Boolean(parsed?.isFlotation);
    if (parsed?.rim) next.rim_size = Number(parsed.rim);
  }
  return next;
}

async function writeMarketplaceQuantity(accessToken, spreadsheetId, { sheetTab, sheetRow, currentStock }) {
  try {
    return await writeSheetRow(accessToken, spreadsheetId, {
      sheetTab,
      sheetRow,
      currentStock,
    });
  } catch (error) {
    return { ok: false, reason: error.message || 'The marketplace quantity was not updated.' };
  }
}

async function updateDevSheetRow({
  sheetTab,
  sheetRow,
  currentStock,
  sellingPrice,
  fields = {},
}) {
  if (!sheetTab || !sheetRow) {
    return { ok: false, skipped: true, reason: 'This development row has no sheet cell.' };
  }
  const config = getConfig();
  const accessToken = await getGoogleAccessToken(config);
  const primary = await writeSheetRow(accessToken, devSpreadsheetId(), {
    sheetTab,
    sheetRow,
    currentStock,
    sellingPrice,
    fields,
  });
  if (primary.ok) clearDevInventoryCache();
  if (!primary.ok || !isLocalWebsiteSheet() || currentStock === undefined) return primary;

  const marketplace = await writeMarketplaceQuantity(accessToken, DEV_SPREADSHEET_ID, {
    sheetTab,
    sheetRow,
    currentStock,
  });
  return {
    ...primary,
    ok: marketplace.ok,
    reason: marketplace.ok ? primary.reason : (marketplace.reason || 'The marketplace sheet quantity was not updated.'),
    marketplace,
  };
}

function historyTimestamp(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

async function ensureHistorySheet(accessToken) {
  const tabs = await listSpreadsheetTabs(accessToken, LOCAL_WEBSITE_SHEET_ID);
  if (!tabs.includes(HISTORY_TAB)) {
    await sheetsFetch(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(LOCAL_WEBSITE_SHEET_ID)}:batchUpdate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requests: [{ addSheet: { properties: { title: HISTORY_TAB } } }],
        }),
      },
    );
  }
  const values = await readSpreadsheetTab(accessToken, LOCAL_WEBSITE_SHEET_ID, HISTORY_TAB);
  const header = values[0] || [];
  const headerReady = HISTORY_HEADERS.every((name, index) => String(header[index] || '').trim() === name);
  if (headerReady) return;
  await sheetsFetch(
    accessToken,
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(LOCAL_WEBSITE_SHEET_ID)}/values/${encodeURIComponent(`${HISTORY_TAB}!A1:F1`)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ values: [HISTORY_HEADERS] }),
    },
  );
}

async function insertInventoryHistoryRow(entry) {
  const config = getConfig();
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) {
    throw httpError(501, 'Supabase is not configured for inventory history.');
  }
  const response = await fetch(`${config.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${HISTORY_TABLE}`, {
    method: 'POST',
    headers: supabaseHeaders(config, { Prefer: 'return=minimal' }),
    body: JSON.stringify({
      staff_email: String(entry.staff || '').trim(),
      website_id: String(entry.id || '').trim(),
      tire: String(entry.tire || '').trim(),
      change: String(entry.change || '').trim(),
      written_to: String(entry.where || '').trim(),
    }),
  });
  if (!response.ok) {
    throw httpError(502, `Inventory history insert failed (${response.status}): ${await response.text()}`);
  }
}

async function appendInventoryHistory(entry) {
  if (!isLocalWebsiteSheet()) return { ok: false, skipped: true };
  await insertInventoryHistoryRow(entry);
  try {
    const accessToken = await getGoogleAccessToken(getConfig());
    await ensureHistorySheet(accessToken);
    await sheetsFetch(
      accessToken,
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(LOCAL_WEBSITE_SHEET_ID)}/values/${encodeURIComponent(`${HISTORY_TAB}!A1`)}:append?valueInputOption=RAW&insertDataOption=INSERT_ROWS`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          values: [[
            historyTimestamp(),
            String(entry.staff || '').trim(),
            String(entry.id || '').trim(),
            String(entry.tire || '').trim(),
            String(entry.change || '').trim(),
            String(entry.where || '').trim(),
          ]],
        }),
      },
    );
  } catch (error) {
    console.error('[EastCord inventory] The history sheet was not updated.', error.message);
  }
  return { ok: true };
}

async function listInventoryHistory() {
  if (!isLocalWebsiteSheet()) return [];
  const config = getConfig();
  if (!config.supabaseUrl || !config.supabaseServiceRoleKey) return [];
  const endpoint = `${config.supabaseUrl.replace(/\/+$/, '')}/rest/v1/${HISTORY_TABLE}?select=created_at,staff_email,website_id,tire,change,written_to&order=created_at.desc&limit=${HISTORY_LIMIT}`;
  const response = await fetch(endpoint, { headers: supabaseHeaders(config) });
  if (!response.ok) {
    throw httpError(502, `Inventory history read failed (${response.status}): ${await response.text()}`);
  }
  const rows = await response.json();
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    when: historyTimestamp(row.created_at ? new Date(row.created_at) : new Date()),
    staff: row.staff_email || '',
    id: row.website_id || '',
    tire: row.tire || '',
    change: row.change || '',
    where: row.written_to || '',
  }));
}

async function updateDevSheetStock({ sheetTab, sheetRow, nextStock }) {
  return updateDevSheetRow({ sheetTab, sheetRow, currentStock: nextStock });
}

async function findDevInventoryRow(id) {
  const located = splitWebsiteId(id);
  if (!located) return null;
  const config = getConfig();
  const accessToken = await getGoogleAccessToken(config);
  const values = await readTab(accessToken, located.sheetTab);
  const row = parseTab(located.sheetTab, values).find((item) => item.id === String(id).trim()) || null;
  if (!row || !isLocalWebsiteSheet()) return row;
  const marketplaceValues = await readSpreadsheetTab(accessToken, DEV_SPREADSHEET_ID, located.sheetTab);
  const marketplace = parseTab(located.sheetTab, marketplaceValues).find((item) => item.id === row.id) || null;
  return marketplace ? mergeWebsiteSheetWithCopy([row], [marketplace])[0] : row;
}

function loadProjectEnv() {
  const envFile = path.join(process.cwd(), '.netlify', '.env');
  if (!fs.existsSync(envFile)) return;
  fs.readFileSync(envFile, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([^#=\s]+)\s*=(.*)$/);
    if (match && !process.env[match[1]]) {
      process.env[match[1]] = match[2].trim().replace(/^"|"$/g, '');
    }
  });
}

module.exports = {
  DEV_TABLE,
  pullDevInventoryRows,
  clearDevInventoryRows,
  upsertDevInventoryRows,
  updateDevSheetStock,
  updateDevSheetRow,
  appendInventoryHistory,
  listInventoryHistory,
  applyWebsiteEdits,
  findDevInventoryRow,
  isLocalWebsiteSheet,
  loadProjectEnv,
  setCountForQuantity,
};
