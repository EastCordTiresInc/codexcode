const { applyWebsiteSalesToSheet } = require('./google-sheets-inventory');
const { inventoryTableName, isDevInventoryTable } = require('./inventory-table');
const { updateDevSheetStock } = require('./dev-inventory-sheet');
const { sendEmail, CONTACT_EMAIL } = require('./send-email');

const TAX_RATE = 0;

function roundMoney(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function calculateTax(subtotal) {
  const serviceSubtotal = roundMoney(subtotal);
  const hstAmount = roundMoney(serviceSubtotal * TAX_RATE);
  const totalWithHst = roundMoney(serviceSubtotal + hstAmount);
  return {
    subtotal: serviceSubtotal,
    hstAmount,
    totalWithHst,
    taxRate: TAX_RATE,
  };
}

function getOrderItems(order) {
  return Array.isArray(order?.items) ? order.items : [];
}

async function restoreOutOfStockTire(supabaseAdmin, inventoryId, qty) {
  const { data, error } = await supabaseAdmin.rpc('restore_out_of_stock_used_tire', {
    source_table: inventoryTableName(),
    tire_id: String(inventoryId),
    next_stock: qty,
  });
  if (error) {
    if (error.code === 'PGRST202') return { row: null, error: null };
    return { row: null, error };
  }
  return { row: data || null, error: null };
}

function normalizeSaleItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      inventoryId: String(item.inventoryId || item.id || '').replace(/^used-tire-/i, '').trim(),
      qty: Math.max(1, Math.min(4, Number(item.qty) || 1)),
    }))
    .filter((item) => item.inventoryId);
}

async function applyUsedTireInventorySale({ supabaseAdmin, items, restore = false }) {
  const websiteUpdates = [];
  const sheetSales = [];

  for (const item of normalizeSaleItems(items)) {
    const devInventory = isDevInventoryTable();
    const { data: row, error: stockError } = await supabaseAdmin
      .from(inventoryTableName())
      .select(devInventory
        ? 'id, brand, tire_size, current_stock, sheet_tab, sheet_row'
        : 'id, brand, tire_size, current_stock')
      .eq('id', item.inventoryId)
      .maybeSingle();

    if (stockError) {
      return { ok: false, statusCode: 500, message: stockError.message, error: stockError };
    }
    let returnedFromOutOfStock = false;
    if (!row && restore) {
      const restored = await restoreOutOfStockTire(supabaseAdmin, item.inventoryId, item.qty);
      if (restored.error) {
        return { ok: false, statusCode: 500, message: restored.error.message, error: restored.error };
      }
      row = restored.row;
      returnedFromOutOfStock = Boolean(row);
    }
    if (!row) {
      return { ok: false, statusCode: 404, message: `Inventory id ${item.inventoryId} was not found.` };
    }

    const currentStock = returnedFromOutOfStock ? 0 : Math.max(0, Number(row.current_stock) || 0);
    const signedQty = restore ? -item.qty : item.qty;
    if (!restore && currentStock < item.qty) {
      return {
        ok: false,
        statusCode: 409,
        message: `Not enough stock for ${row.brand || 'this tire'} ${row.tire_size || ''} (have ${currentStock}, need ${item.qty}).`,
      };
    }

    const nextStock = Math.max(0, currentStock - signedQty);
    if (!returnedFromOutOfStock) {
      const { error: updateStockError } = await supabaseAdmin
        .from(inventoryTableName())
        .update(devInventory
          ? { current_stock: nextStock, updated_at: new Date().toISOString() }
          : { current_stock: nextStock })
        .eq('id', item.inventoryId);

      if (updateStockError) {
        return { ok: false, statusCode: 500, message: updateStockError.message, error: updateStockError };
      }
    }

    websiteUpdates.push({
      id: String(row.id),
      brand: row.brand,
      tireSize: row.tire_size,
      qty: item.qty,
      from: currentStock,
      to: nextStock,
      restore,
    });
    sheetSales.push({
      id: String(row.id),
      qty: signedQty,
      brand: row.brand,
      tireSize: row.tire_size,
      sheetTab: row.sheet_tab || '',
      sheetRow: row.sheet_row || null,
      nextStock,
      devInventory,
    });
  }

  let sheet = { ok: true, updated: [], skipped: [], error: null };
  if (sheetSales.length && sheetSales.every((sale) => sale.devInventory)) {
    const updated = [];
    const skipped = [];
    for (const sale of sheetSales) {
      try {
        const result = await updateDevSheetStock({
          sheetTab: sale.sheetTab,
          sheetRow: sale.sheetRow,
          nextStock: sale.nextStock,
        });
        if (result.ok) updated.push({ id: sale.id, range: result.range });
        else skipped.push({ id: sale.id, reason: result.reason || 'Development sheet was not updated.' });
      } catch (error) {
        skipped.push({ id: sale.id, reason: error.message || 'Development sheet was not updated.' });
      }
    }
    sheet = { ok: !skipped.length, updated, skipped, error: null };
  } else if (sheetSales.length) {
    try {
      const sheetResult = await applyWebsiteSalesToSheet(sheetSales);
      sheet = {
        ok: !sheetResult.skipped?.length,
        updated: sheetResult.updated || [],
        skipped: sheetResult.skipped || [],
        error: null,
      };
    } catch (error) {
      console.error('[EastCord sheet write-back] Website stock changed, but Google Sheets was not updated.', error);
      sheet = {
        ok: false,
        updated: [],
        skipped: [],
        error: error.message || 'Google Sheets stock was not updated.',
      };
    }
  }

  return { ok: true, websiteUpdates, sheet };
}

async function fulfillPaidUsedTireOrder({ supabaseAdmin, session }) {
  const sessionId = session?.id || '';
  const orderId = String(session?.metadata?.order_id || '').trim();

  let query = supabaseAdmin.from('used_tire_orders').select('*');
  if (orderId) query = query.eq('id', orderId);
  else query = query.eq('stripe_session_id', sessionId);

  const { data: order, error: loadError } = await query.maybeSingle();
  if (loadError) {
    return { ok: false, statusCode: 500, message: loadError.message, error: loadError };
  }
  if (!order) {
    return { ok: false, statusCode: 404, message: 'Used tire order was not found.' };
  }

  if (order.payment_status === 'paid') {
    return { ok: true, alreadyPaid: true, order };
  }

  const items = getOrderItems(order);
  const saleResult = await applyUsedTireInventorySale({ supabaseAdmin, items });
  if (!saleResult.ok) {
    return {
      ok: false,
      statusCode: saleResult.statusCode || 500,
      message: saleResult.message,
      error: saleResult.error,
      order,
    };
  }

  const { data: paidOrder, error: payError } = await supabaseAdmin
    .from('used_tire_orders')
    .update({
      payment_status: 'paid',
      fulfillment_status: 'paid_ready',
      stripe_session_id: sessionId || order.stripe_session_id,
      paid_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq('id', order.id)
    .select('*')
    .single();

  if (payError) {
    return { ok: false, statusCode: 500, message: payError.message, error: payError, order };
  }

  const appointmentId = String(session?.metadata?.appointment_id || '').trim();
  if (appointmentId) {
    const { error: bookingError } = await supabaseAdmin
      .from('appointment_bookings')
      .update({
        payment_status: 'paid_in_full',
        booking_status: 'Confirmed',
        updated_at: new Date().toISOString(),
      })
      .eq('id', appointmentId);
    if (bookingError) {
      console.error('[EastCord used tires] Installation booking could not be marked paid.', bookingError.message || bookingError);
    }
  }

  if (order.customer_id) {
    await supabaseAdmin
      .from('customer_carts')
      .update({ items: [], updated_at: new Date().toISOString() })
      .eq('customer_id', order.customer_id)
      .eq('cart_type', 'used_tire');
  }

  if (saleResult.sheet?.skipped?.length || saleResult.sheet?.error) {
    console.warn('[EastCord sheet write-back] Sheet update was incomplete after order.', {
      orderId: paidOrder.id,
      skipped: saleResult.sheet.skipped,
      error: saleResult.sheet.error,
    });
  } else if (saleResult.websiteUpdates?.length) {
    console.info(
      `[EastCord sheet write-back] Updated ${saleResult.sheet?.updated?.length || 0} sheet row(s) after order ${paidOrder.id}.`,
    );
  }

  try {
    const { buildUsedTireReceipt, buildUsedTireShopEmail } = require('./used-tire-receipt');
    const installation = (items || []).find((item) => item?.installation)?.installation;
    const receipt = buildUsedTireReceipt({
      customer: {
        name: paidOrder.customer_name,
        email: paidOrder.customer_email,
        fulfillment: paidOrder.fulfillment_preference,
        installation,
      },
      items,
    });
    if (paidOrder.customer_email) {
      await sendEmail({
        to: paidOrder.customer_email,
        replyTo: CONTACT_EMAIL,
        subject: receipt.subject,
        text: receipt.text,
        html: receipt.html,
      });
    }
    const shopEmail = buildUsedTireShopEmail({
      to: CONTACT_EMAIL,
      order: paidOrder,
      items,
      websiteUpdates: saleResult.websiteUpdates || [],
    });
    await sendEmail({
      ...shopEmail,
      replyTo: paidOrder.customer_email || CONTACT_EMAIL,
    });
  } catch (error) {
    console.error('[EastCord used tires] Receipt email failed after paid order.', error);
  }

  return { ok: true, alreadyPaid: false, order: paidOrder, sale: saleResult };
}

module.exports = {
  TAX_RATE,
  roundMoney,
  calculateTax,
  applyUsedTireInventorySale,
  fulfillPaidUsedTireOrder,
};
