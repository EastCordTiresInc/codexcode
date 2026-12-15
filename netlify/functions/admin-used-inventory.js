const { requireAdminUser } = require('./lib/admin-auth');
const {
  applyWebsiteEdits,
  appendInventoryHistory,
  findDevInventoryRow,
  isLocalWebsiteSheet,
  listInventoryHistory,
  pullDevInventoryRows,
  updateDevSheetRow,
} = require('./lib/dev-inventory-sheet');
const {
  applyAdminInventoryUpdateToSheet,
  pullSheetInventoryRows,
  pushSupabaseInventoryToSheet,
} = require('./lib/google-sheets-inventory');

const INVENTORY_SELECT = [
  'id',
  'tire_size',
  'rim_size',
  'type',
  'brand',
  'opening_qty',
  'add_qty',
  'remove_qty',
  'current_stock',
  'selling_price',
  'drive_link',
  'is_flotation',
  'season',
  'width',
  'profile',
  'wheel_size',
  'size_label',
].join(',');

function json(statusCode, payload) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify(payload),
  };
}

function sortInventory(a, b) {
  return Number(a.id) - Number(b.id);
}

function parseBody(event) {
  if (!event.body) return {};
  try {
    return JSON.parse(event.body);
  } catch (error) {
    return null;
  }
}

function parseNonNegInt(value, field) {
  if (value === undefined) return undefined;
  if (value === null || value === '') {
    return { error: `${field} is required.` };
  }
  const number = Number(value);
  if (!Number.isInteger(number) || number < 0) {
    return { error: `${field} must be a whole number of 0 or more.` };
  }
  return { value: number };
}

function parsePrice(value) {
  if (value === undefined) return undefined;
  if (value === null || value === '') {
    return { error: 'selling_price is required.' };
  }
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) {
    return { error: 'selling_price must be 0 or more.' };
  }
  return { value: Math.round(number * 100) / 100 };
}

const WEBSITE_TEXT_FIELDS = ['tire_size', 'brand', 'model', 'type', 'dot', 'note', 'drive_link'];
const WEBSITE_TEXT_LIMITS = {
  tire_size: 80,
  brand: 80,
  model: 80,
  type: 80,
  dot: 40,
  note: 500,
  drive_link: 2000,
};

function parseSheetText(value, field) {
  if (value === undefined) return undefined;
  const text = String(value).replace(/[\r\n]+/g, ' ').trim();
  const limit = WEBSITE_TEXT_LIMITS[field] || 200;
  if (text.length > limit) return { error: `${field} is too long.` };
  return { value: text };
}

function usesWebsiteSheet() {
  return isLocalWebsiteSheet();
}

function sortWebsiteInventory(a, b) {
  return String(a.id).localeCompare(String(b.id), undefined, { numeric: true });
}

async function listWebsiteHistory() {
  try {
    const logs = await listInventoryHistory();
    return json(200, { mode: 'website', historyReady: true, logs });
  } catch (error) {
    console.error('[EastCord admin] inventory history could not be read.', error.message);
    return json(200, {
      mode: 'website',
      historyReady: false,
      logs: [],
      message: 'Inventory history could not be loaded.',
    });
  }
}

async function listWebsiteInventory() {
  let rows;
  try {
    rows = await pullDevInventoryRows();
  } catch (error) {
    console.error('[EastCord admin] website sheet pull failed.', error);
    return json(error.statusCode || 500, {
      message: error.message || 'The website sheet could not be read.',
    });
  }

  const items = rows.slice().sort(sortWebsiteInventory);
  const inStock = items.filter((item) => (Number(item.current_stock) || 0) > 0).length;
  return json(200, {
    source: 'website-sheet',
    mode: 'website',
    count: items.length,
    inStock,
    outOfStock: items.length - inStock,
    items,
  });
}

function clipHistory(value) {
  const text = String(value || '').trim();
  return text.length > 180 ? `${text.slice(0, 179)}…` : text;
}

function describeInventoryChanges(existing, edits) {
  const changes = [];
  if (edits.currentStock !== undefined && Number(edits.currentStock) !== Number(existing.current_stock || 0)) {
    changes.push(`Quantity ${Number(existing.current_stock) || 0} → ${edits.currentStock}`);
  }
  if (edits.sellingPrice !== undefined && Number(edits.sellingPrice) !== Number(existing.selling_price || 0)) {
    changes.push(`Price $${Number(existing.selling_price) || 0} → $${edits.sellingPrice}`);
  }
  const labels = {
    tire_size: ['Size', 'tire_size'],
    brand: ['Brand', 'brand'],
    model: ['Model', 'model'],
    type: ['Tread', 'type'],
    dot: ['DOT', 'dot'],
    note: ['Note', 'note'],
    drive_link: ['Photo link', 'drive_link'],
  };
  Object.entries(labels).forEach(([field, [label, key]]) => {
    if (edits[field] === undefined) return;
    const before = String(existing[key] || '').trim();
    const after = String(edits[field] || '').trim();
    if (before === after) return;
    changes.push(`${label} ${before || 'blank'} → ${after || 'blank'}`);
  });
  return changes;
}

async function recordInventoryHistory(existing, edits, staff) {
  const changes = describeInventoryChanges(existing, edits);
  if (!changes.length) return listInventoryHistory().catch(() => []);
  const quantityChanged = changes.some((line) => line.startsWith('Quantity '));
  const tire = [existing.tire_size, existing.brand, existing.model].filter(Boolean).join(' ');
  try {
    await appendInventoryHistory({
      staff,
      id: existing.id,
      tire,
      change: clipHistory(changes.join('. ')),
      where: quantityChanged
        ? 'Website sheet and marketplace sheet'
        : 'Website sheet',
    });
  } catch (error) {
    console.error('[EastCord admin] inventory history was not saved.', error.message);
  }
  try {
    return await listInventoryHistory();
  } catch (error) {
    console.error('[EastCord admin] inventory history could not be read.', error.message);
    return [];
  }
}

async function updateWebsiteInventory(event, staff) {
  const body = parseBody(event);
  if (body === null) return json(400, { message: 'Request body must be valid JSON.' });

  if (body.action === 'syncFromSheet') return listWebsiteInventory();
  if (body.action === 'syncToSheet') {
    return json(200, {
      message: 'This inventory is the website sheet. Save a row to update it.',
      syncedRows: 0,
    });
  }

  const currentStock = parseNonNegInt(body.current_stock, 'current_stock');
  if (currentStock?.error) return json(400, { message: currentStock.error });
  const sellingPrice = parsePrice(body.selling_price);
  if (sellingPrice?.error) return json(400, { message: sellingPrice.error });
  const fields = {};
  for (const field of WEBSITE_TEXT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const parsed = parseSheetText(body[field], field);
    if (parsed?.error) return json(400, { message: parsed.error });
    fields[field] = parsed.value;
  }
  if (currentStock === undefined && sellingPrice === undefined && !Object.keys(fields).length) {
    return json(400, { message: 'Change a cell, then save.' });
  }

  let existing;
  try {
    existing = await findDevInventoryRow(body.id);
  } catch (error) {
    console.error('[EastCord admin] website sheet row lookup failed.', error);
    return json(error.statusCode || 500, {
      message: error.message || 'The website sheet could not be read.',
    });
  }
  if (!existing) return json(404, { message: 'Inventory row was not found on the website sheet.' });

  let sheetSync;
  try {
    sheetSync = await updateDevSheetRow({
      sheetTab: existing.sheet_tab,
      sheetRow: existing.sheet_row,
      currentStock: currentStock?.value,
      sellingPrice: sellingPrice?.value,
      fields,
    });
  } catch (error) {
    console.error('[EastCord admin] website sheet write failed.', error);
    return json(error.statusCode || 500, {
      message: error.message || 'The website sheet could not be updated.',
    });
  }
  if (!sheetSync.ok) {
    return json(422, {
      message: currentStock?.value !== undefined
        ? (sheetSync.reason || 'The marketplace sheet quantity was not updated.')
        : (sheetSync.reason || 'The website sheet could not be updated.'),
      sheetSync,
    });
  }

  const edits = {
    currentStock: currentStock?.value,
    sellingPrice: sellingPrice?.value,
    ...fields,
  };
  const logs = await recordInventoryHistory(existing, edits, staff);

  return json(200, {
    message: currentStock?.value !== undefined
      ? 'Quantity saved on the website sheet and the marketplace sheet.'
      : 'Inventory updated on the website sheet.',
    item: applyWebsiteEdits(existing, edits),
    sheetSync,
    logs,
  });
}

async function listInventory(supabaseAdmin) {
  const { data, error } = await supabaseAdmin
    .from('usedtireinventory')
    .select(INVENTORY_SELECT)
    .order('id', { ascending: true });

  if (error) {
    console.error('[EastCord admin] used inventory list failed.', error);
    return json(500, { message: 'Used inventory could not be loaded right now.' });
  }

  const items = (Array.isArray(data) ? data : []).slice().sort(sortInventory);
  const inStock = items.filter((item) => (Number(item.current_stock) || 0) > 0).length;

  return json(200, {
    source: 'usedtireinventory',
    count: items.length,
    inStock,
    outOfStock: items.length - inStock,
    items,
  });
}

async function syncFromSheet(supabaseAdmin) {
  let pulled;
  try {
    pulled = await pullSheetInventoryRows();
  } catch (error) {
    console.error('[EastCord admin] sheet pull failed.', error);
    return json(error.statusCode || 500, {
      message: error.message || 'Google Sheet could not be read.',
    });
  }

  const rows = pulled.rows.map((row) => ({
    ...row,
    updated_at: new Date().toISOString(),
  }));

  if (!rows.length) {
    return json(422, { message: 'The Google Sheet did not return any inventory rows.' });
  }

  const { error } = await supabaseAdmin
    .from('usedtireinventory')
    .upsert(rows, { onConflict: 'id' });

  if (error) {
    console.error('[EastCord admin] sheet → Supabase upsert failed.', error);
    return json(500, { message: 'Inventory could not be synced into Supabase.' });
  }

  const listed = await listInventory(supabaseAdmin);
  const payload = JSON.parse(listed.body);
  return json(200, {
    message: `Synced ${rows.length} rows from Google Sheets into Supabase.`,
    syncedRows: rows.length,
    skippedBlankRows: pulled.skippedBlankRows || 0,
    syncedAt: new Date().toISOString(),
    ...payload,
  });
}

async function syncToSheet(supabaseAdmin) {
  const { data, error } = await supabaseAdmin
    .from('usedtireinventory')
    .select('id,opening_qty,add_qty,remove_qty,current_stock,selling_price')
    .order('id', { ascending: true });

  if (error) {
    console.error('[EastCord admin] inventory load for sheet push failed.', error);
    return json(500, { message: 'Supabase inventory could not be loaded for sheet sync.' });
  }

  const rows = Array.isArray(data) ? data : [];
  if (!rows.length) {
    return json(422, { message: 'No Supabase inventory rows were found to sync.' });
  }

  let sheetSync;
  try {
    sheetSync = await pushSupabaseInventoryToSheet(rows);
  } catch (sheetError) {
    console.error('[EastCord admin] Supabase → sheet push failed.', sheetError);
    return json(sheetError.statusCode || 500, {
      message: sheetError.message || 'Inventory could not be synced to Google Sheets.',
    });
  }

  return json(200, {
    message: `Synced ${sheetSync.updatedRows || 0} rows from Supabase into Google Sheets.`,
    syncedRows: sheetSync.updatedRows || 0,
    skipped: sheetSync.skipped || [],
    syncedAt: new Date().toISOString(),
    sheetSync,
  });
}

async function updateInventory(supabaseAdmin, event) {
  const body = parseBody(event);
  if (body === null) return json(400, { message: 'Request body must be valid JSON.' });

  if (body.action === 'syncFromSheet') {
    return syncFromSheet(supabaseAdmin);
  }

  if (body.action === 'syncToSheet') {
    return syncToSheet(supabaseAdmin);
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return json(400, { message: 'A valid inventory id is required.' });
  }

  const addQty = parseNonNegInt(body.add_qty, 'add_qty');
  if (addQty?.error) return json(400, { message: addQty.error });
  const removeQty = parseNonNegInt(body.remove_qty, 'remove_qty');
  if (removeQty?.error) return json(400, { message: removeQty.error });
  const currentStock = parseNonNegInt(body.current_stock, 'current_stock');
  if (currentStock?.error) return json(400, { message: currentStock.error });
  const sellingPrice = parsePrice(body.selling_price);
  if (sellingPrice?.error) return json(400, { message: sellingPrice.error });

  if (
    addQty === undefined
    && removeQty === undefined
    && currentStock === undefined
    && sellingPrice === undefined
  ) {
    return json(400, { message: 'Provide at least one field to update.' });
  }

  const { data: existing, error: loadError } = await supabaseAdmin
    .from('usedtireinventory')
    .select(INVENTORY_SELECT)
    .eq('id', id)
    .maybeSingle();

  if (loadError) {
    console.error('[EastCord admin] used inventory load failed.', loadError);
    return json(500, { message: 'Inventory row could not be loaded.' });
  }
  if (!existing) {
    return json(404, { message: 'Inventory row was not found.' });
  }

  const existingStock = Number(existing.current_stock) || 0;
  const addDelta = addQty?.value !== undefined ? addQty.value : 0;
  const removeDelta = removeQty?.value !== undefined ? removeQty.value : 0;
  const adjustingStock = addQty?.value !== undefined || removeQty?.value !== undefined;

  let nextStock = existingStock;
  if (currentStock?.value !== undefined) {
    nextStock = currentStock.value;
  } else if (adjustingStock) {
    nextStock = Math.max(0, existingStock + addDelta - removeDelta);
  }

  const payload = {
    updated_at: new Date().toISOString(),
  };

  if (adjustingStock) {
    // Apply Add/Remove into current stock, then clear the counters for the next edit.
    payload.current_stock = nextStock;
    payload.add_qty = 0;
    payload.remove_qty = 0;
    payload.opening_qty = nextStock;
  } else if (currentStock?.value !== undefined) {
    payload.current_stock = nextStock;
  }

  if (sellingPrice?.value !== undefined) {
    payload.selling_price = sellingPrice.value;
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('usedtireinventory')
    .update(payload)
    .eq('id', id)
    .select(INVENTORY_SELECT)
    .maybeSingle();

  if (updateError) {
    console.error('[EastCord admin] used inventory update failed.', updateError);
    return json(500, { message: 'Inventory could not be updated right now.' });
  }

  const saved = updated || (nextStock === 0
    ? { ...existing, ...payload, current_stock: 0 }
    : null);

  if (!saved) {
    return json(500, { message: 'Inventory update did not return the saved row.' });
  }

  let sheetSync = { ok: true, updated: [], skipped: [] };
  try {
    sheetSync = await applyAdminInventoryUpdateToSheet({
      id: saved.id,
      opening_qty: saved.opening_qty,
      add_qty: saved.add_qty,
      remove_qty: saved.remove_qty,
      current_stock: saved.current_stock,
      selling_price: saved.selling_price,
    });
  } catch (error) {
    console.error('[EastCord admin] sheet write-back failed.', error);
    sheetSync = {
      ok: false,
      skipped: [{ id: saved.id, reason: error.message || 'Google Sheets write failed.' }],
    };
  }

  return json(200, {
    message: nextStock === 0
      ? 'That tire is out of stock and was moved out of the inventory table.'
      : (sheetSync.ok
        ? 'Inventory updated in Supabase and Google Sheets.'
        : 'Inventory updated in Supabase. Google Sheets sync had a problem.'),
    item: saved,
    sheetSync,
  });
}

exports.handler = async (event) => {
  const auth = await requireAdminUser(event);
  if (auth.error) return json(auth.error.statusCode, { message: auth.error.message });

  if (event.httpMethod === 'GET' && event.queryStringParameters?.history === '1') {
    if (!usesWebsiteSheet()) {
      return json(200, { logs: [], historyReady: true });
    }
    return listWebsiteHistory();
  }

  if (usesWebsiteSheet()) {
    if (event.httpMethod === 'GET') return listWebsiteInventory();
    if (event.httpMethod === 'PATCH' || event.httpMethod === 'POST') {
      return updateWebsiteInventory(event, auth.email);
    }
    return json(405, { message: 'Method not allowed.' });
  }

  if (event.httpMethod === 'GET') {
    return listInventory(auth.supabaseAdmin);
  }

  if (event.httpMethod === 'PATCH' || event.httpMethod === 'POST') {
    return updateInventory(auth.supabaseAdmin, event);
  }

  return json(405, { message: 'Method not allowed.' });
};
