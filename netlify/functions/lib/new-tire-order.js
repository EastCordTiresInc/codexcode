const { sendEmail, CONTACT_EMAIL, ACCOUNT_URL, APPOINTMENT_URL, buildBrandedEmail, detailRowsHtml } = require('./send-email');
const { mobileServiceEnabled } = require('./capabilities');

function roundMoney(value) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatMoney(value) {
  return `$${roundMoney(value).toFixed(2)}`;
}

function getOrderItems(order) {
  return Array.isArray(order?.items) ? order.items : [];
}

function itemLabel(item) {
  return [item.brand, item.model, item.size].filter(Boolean).join(' ') || 'New tire';
}

function nextStep(fulfillment) {
  if (fulfillment !== 'Installation') {
    return 'When the tires arrive, open Admin → Orders and tap “Tires arrived — email customer”.';
  }
  return 'Off-rim swap + balance is booked with this tire order. The customer is not sent to a separate installation page.';
}

function greetingName(fullName) {
  const first = String(fullName || '').trim().split(/\s+/)[0];
  if (!first || first.length > 40) return '';
  return first;
}

function orderItemLines(order) {
  return getOrderItems(order).map((item) => {
    const qty = Math.max(1, Number(item.qty) || 1);
    const part = item.partNumber ? ` (${item.partNumber})` : '';
    return `${qty} x ${itemLabel(item)}${part}`;
  });
}

function itemLinesHtml(lines) {
  if (!lines.length) return '';
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#4b5563;">${lines.map((line) => escapeHtml(line)).join('<br />')}</p>`;
}

function installationBookingUrl(orderId) {
  return orderId
    ? `${APPOINTMENT_URL}?source=new-tires&newTireOrder=${encodeURIComponent(orderId)}#appointment-booking`
    : APPOINTMENT_URL;
}

function buildPickupReadyEmail(order) {
  const name = greetingName(order.customer_name);
  const lines = orderItemLines(order);
  return buildBrandedEmail({
    to: order.customer_email,
    subject: name
      ? `${name}, your EastCord tires are ready for pickup`
      : 'Your EastCord tires are ready for pickup',
    heading: 'Your tires are ready',
    body: [
      name ? `Hello ${name},` : 'Hello,',
      'Your new tires are at EastCord Tires, 600 Harrop Drive in Milton.',
      'Come by during shop hours, 8:00 AM to 8:00 PM. No appointment is needed.',
    ],
    actionUrl: ACCOUNT_URL,
    actionLabel: 'View your account',
    extraText: lines.join('\n'),
    extraHtml: itemLinesHtml(lines),
    footer: 'If you have questions, call EastCord Tires at 365-822-5553.',
  });
}

function buildInstallationArrivedEmail(order) {
  const name = greetingName(order.customer_name);
  const lines = orderItemLines(order);
  return buildBrandedEmail({
    to: order.customer_email,
    subject: name
      ? `${name}, your EastCord tires are in`
      : 'Your EastCord tires are in',
    heading: 'Your new tires are in',
    body: [
      name ? `Hello ${name},` : 'Hello,',
      'Your new tires have arrived at EastCord Tires, 600 Harrop Drive in Milton.',
      'Your off-rim swap is already booked with this order. Shop hours are 8:00 AM to 8:00 PM.',
    ],
    actionUrl: ACCOUNT_URL,
    actionLabel: 'View your account',
    extraText: lines.join('\n'),
    extraHtml: itemLinesHtml(lines),
    footer: 'If you have questions, call EastCord Tires at 365-822-5553.',
  });
}

function buildArrivalEmail(order) {
  const fulfillment = order.fulfillment_preference === 'Installation' ? 'Installation' : 'Pickup';
  return fulfillment === 'Installation'
    ? buildInstallationArrivedEmail(order)
    : buildPickupReadyEmail(order);
}

async function notifyPaidNewTireOrder(order) {
  const items = getOrderItems(order);
  const itemLines = items.map((item) => {
    const qty = Math.max(1, Number(item.qty) || 1);
    const part = item.partNumber ? ` (${item.partNumber})` : '';
    return `${qty} x ${itemLabel(item)}${part} @ ${formatMoney(item.unitPrice || item.price)}`;
  });
  const fulfillment = order.fulfillment_preference === 'Installation' ? 'Installation' : 'Pickup';
  const vehicle = order.vehicle || {};
  const vehicleLine = [vehicle.year, vehicle.make, vehicle.model, vehicle.submodel].filter(Boolean).join(' ');
  const customerName = String(order.customer_name || 'Customer').trim() || 'Customer';

  const tireconnectNumber = String(order.tireconnect_order_number || '')
    .trim() || String(order.stripe_session_id || '').replace(/^tireconnect:/, '');
  const detailsPending = orderNeedsTireDetails(order);
  const visibleOrderNumber = detailsPending && /^unnumbered:/i.test(tireconnectNumber) ? '' : tireconnectNumber;
  const staffText = [
    'Paid new tire order',
    '',
    `EastCord order: ${order.id}`,
    visibleOrderNumber ? `TireConnect order #: ${visibleOrderNumber}` : 'TireConnect order number was not copied.',
    detailsPending ? 'Tire size was not copied. Confirm the order in TireConnect, then update this account order.' : '',
    String(order.stripe_session_id || '').includes('local-') || String(order.stripe_session_id || '').includes('demo-')
      ? 'Recorded from EastCord local/demo checkout (no live card charge required)'
      : 'Paid in the TireConnect widget',
    `Name: ${customerName}`,
    `Email: ${order.customer_email || ''}`,
    `Phone: ${order.customer_phone || ''}`,
    `Fulfillment: ${fulfillment}`,
    vehicleLine ? `Vehicle: ${vehicleLine}` : '',
    order.notes ? `Notes: ${order.notes}` : '',
    '',
    'Tires:',
    ...itemLines,
    '',
    detailsPending ? 'Total charged: not copied from TireConnect.' : `Total charged: ${formatMoney(order.total_with_hst)}`,
    '',
    nextStep(fulfillment),
  ].filter((line) => line !== undefined).join('\n');

  const customerEmail = detailsPending
    ? buildBrandedEmail({
      to: order.customer_email,
      subject: 'EastCord Tires received your tire order',
      heading: 'We received your order',
      body: [
        `Hello ${customerName},`,
        'EastCord Tires received your TireConnect order and saved it on your account. We are confirming the tire size and will email you about the next step.',
      ],
      actionUrl: ACCOUNT_URL,
      actionLabel: 'View your account',
      footer: 'If you have questions, call EastCord Tires at 365-822-5553.',
    })
    : fulfillment === 'Installation'
    ? buildBrandedEmail({
      to: order.customer_email,
      subject: 'EastCord Tires payment received — off-rim swap + balance booked',
      heading: 'Your new tires and off-rim swap + balance are confirmed',
      body: [
        `Hello ${customerName},`,
        'EastCord Tires received your new tire payment. The off-rim swap + balance is booked with this order at 600 Harrop Drive, Milton. You do not need a separate installation booking.',
        `Total paid: ${formatMoney(order.total_with_hst)}`,
      ],
      actionUrl: ACCOUNT_URL,
      actionLabel: 'View your account',
      extraText: itemLines.join('\n'),
      extraHtml: `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#4b5563;">${itemLines.map((line) => escapeHtml(line)).join('<br />')}</p>`,
    })
    : buildBrandedEmail({
      to: order.customer_email,
      subject: 'EastCord Tires payment received — we will confirm pickup',
      heading: 'Your pickup order is confirmed',
      body: [
        `Hello ${customerName},`,
        'EastCord Tires received your new tire payment for store pickup at 600 Harrop Drive, Milton. Pick the tires up whenever the shop is open, 8:00 AM to 8:00 PM. No appointment is needed.',
        `Total paid: ${formatMoney(order.total_with_hst)}`,
      ],
      actionUrl: ACCOUNT_URL,
      actionLabel: 'View your account',
      extraText: itemLines.join('\n'),
      extraHtml: `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#4b5563;">${itemLines.map((line) => escapeHtml(line)).join('<br />')}</p>`,
    });

  const staffSubject = detailsPending
    ? `New tire order needs details — ${customerName}`
    : `Paid new tire order — ${fulfillment} — ${customerName}`;
  await sendEmail({
    ...buildBrandedEmail({
      to: CONTACT_EMAIL,
      subject: staffSubject,
      heading: detailsPending ? 'New tire order needs details' : `Paid new tire order — ${fulfillment}`,
      body: [
        `${customerName} placed a ${fulfillment.toLowerCase()} order.`,
        detailsPending
          ? 'Tire size was not copied. Confirm the order in TireConnect, then update this account order.'
          : `Total charged: ${formatMoney(order.total_with_hst)}`,
      ],
      extraText: staffText,
      extraHtml: detailRowsHtml([
        { label: 'Name', value: customerName },
        { label: 'Email', value: order.customer_email || '' },
        { label: 'Phone', value: order.customer_phone || '' },
        { label: 'Fulfillment', value: fulfillment },
        { label: 'Vehicle', value: vehicleLine },
        { label: 'Order', value: order.id },
        { label: 'TireConnect', value: visibleOrderNumber },
        { label: 'Tires', value: itemLines.join(', ') },
        { label: 'Notes', value: order.notes || '' },
      ]),
    }),
    replyTo: order.customer_email || CONTACT_EMAIL,
  });

  if (order.customer_email) {
    await sendEmail({
      to: order.customer_email,
      replyTo: CONTACT_EMAIL,
      subject: customerEmail.subject,
      text: customerEmail.text,
      html: customerEmail.html,
    });
  }
}

async function fulfillPaidNewTireOrder({ supabaseAdmin, session }) {
  const sessionId = session?.id || '';
  const orderId = String(session?.metadata?.order_id || '').trim();

  let query = supabaseAdmin.from('new_tire_orders').select('*');
  if (orderId) query = query.eq('id', orderId);
  else query = query.eq('stripe_session_id', sessionId);

  const { data: order, error: loadError } = await query.maybeSingle();
  if (loadError) {
    return { ok: false, statusCode: 500, message: loadError.message, error: loadError };
  }
  if (!order) {
    return { ok: false, statusCode: 404, message: 'New tire order was not found.' };
  }

  if (order.payment_status === 'paid') {
    return { ok: true, alreadyPaid: true, order };
  }

  const { data: paidOrder, error: payError } = await supabaseAdmin
    .from('new_tire_orders')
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

  try {
    await notifyPaidNewTireOrder(paidOrder);
  } catch (error) {
    console.error('[EastCord new tires] Paid-order email failed.', error);
  }

  return { ok: true, alreadyPaid: false, order: paidOrder };
}

function cleanWidgetText(value) {
  const text = String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\uE000-\uF8FF]/g, ' ')
    .replace(/found\s+\d+\s+tires(?:\s+for:?\s*)?/ig, ' ')
    .replace(/filter\s*results:?/ig, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[:\-–]+\s*|\s*[:\-–]+$/g, '')
    .trim();
  if (!text) return '';
  if (/^(tires for:?|price summary|add to cart|see out|revise search|warranty|filter results)$/i.test(text)) return '';
  return text.slice(0, 80);
}

function cleanWidgetBrand(value) {
  const text = cleanWidgetText(value);
  if (!text) return '';
  if (/^category(?:[^a-z0-9]*|(?=winter|summer|performance|perform|touring|allseason|allweather|win|per))/i.test(text)) return '';
  if (/^(?:display|load range)$/i.test(text)) return '';
  return text;
}

function cleanWidgetModel(value) {
  const text = cleanWidgetText(value);
  if (!text) return '';
  if (/^(?:selected tire|tire details?|brand|manufacturer|make|model|tire model|product|product name|tire name|description|display|load range|vehicle|year|vehicle year|vehicle make|vehicle model|submodel|trim|size|tire size|qty|quantity|warranty|category|season|speed rating|load index|sidewall|part|part number|sku|utqg|tread depth|asymmetrical|asymmetric|directional|non[\s-]?directional|studdable|studded|run[\s-]?flat|price|price\/?tire|price per tire|per tire|unit price|retail price|price range|price summary|subtotal|sub-total|tax|taxes|eco fee|tire eco fee|total|total price|deposit|balance|pickup|installation|delivery|shipping|order type|fulfillment|required services?|optional services?)$/i.test(text)) return '';
  if (/^(?:selected tire|brand|manufacturer|make|model|tire model|product(?: name)?|tire name|description|vehicle(?: year|make|model)?|year|submodel|trim|price(?:\s*\/?\s*tire| per tire| range)?|unit price|retail price|qty|quantity)\b/i.test(text)) return '';
  if (/^(?:warranty|category|size|speed rating|load index|sidewall|part|sku|utqg|tread depth|qty|quantity|per tire)(?:\b|(?=\d))/i.test(text)) return '';
  if (/^(?:non(?:\s*-\s*|\s+)?)?(?:asymmetrical|asymmetric|directional|studdable|studded|run[\s-]?flat)\s*[:\-]?\s*(?:yes|no)$/i.test(text)) return '';
  if (/^[a-z][a-z0-9 /_-]{1,48}\s+(?:yes|no)$/i.test(text)) return '';
  if (/^(?:yes|no|bsw|owl|rwl|wol|display|images?|gallery|zoom|photos?)$/i.test(text)) return '';
  if (/^\d[\d,.]*\s*(?:km|kilometres?|miles?)$/i.test(text)) return '';
  if (/^[a-z]\s*\(\s*\d+\s*km\/h\s*\)$/i.test(text)) return '';
  if (/^\d{3}\s+[a-z]\s+[a-z]$/i.test(text)) return '';
  if (/\bprices?\s+(?:is|are)?\s*subject to change\b/i.test(text)) return '';
  if (/\b(?:tire size|fitment).*\b(?:verify|verified|installation)\b/i.test(text)) return '';
  if (/\b(?:will be|at the time of|choose another|wrong tire|please select|click here)\b/i.test(text)) return '';
  if (/^(?:19[89]\d|20[0-3]\d)\s+\S+(?:\s+\S+){1,}$/i.test(text)) return '';
  if (/\btires?\s+for\b/i.test(text)) return '';
  if (text.split(/\s+/).length > 6) return '';
  return text;
}

function cleanTireSize(value) {
  const compact = String(value || '').replace(/\s+/g, '').toUpperCase();
  const metric = compact.match(/(\d{3}\/\d{2}Z?R\d{2})/);
  if (metric) return metric[1];
  const flotation = compact.match(/(\d{2}X\d{2}(?:\.\d{1,2})?R\d{2})/);
  if (flotation) return flotation[1];
  const text = String(value || '').trim();
  if (!text || /warranty|found\s+\d+\s+tires|tires for/i.test(text)) return '';
  return text.slice(0, 24);
}

function normalizeWidgetItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => {
      const qty = Math.max(1, Math.min(8, Number(item.qty ?? item.quantity ?? item.selectedQuantity ?? item.selected_quantity) || 1));
      const unitPrice = Math.max(0, roundMoney(item.unitPrice ?? item.price ?? item.unit_price ?? item.price_per_tire ?? item.retail_price ?? 0));
      const brand = cleanWidgetBrand(item.brand || item.brand_name || item.manufacturer || item.tire_brand);
      const model = cleanWidgetModel(item.model || item.model_name || item.product_name || item.tire_model);
      const size = cleanTireSize(item.size || item.sizeShort || item.size_short || item.tire_size || item.size_display);
      const detailsPending = Boolean(item.detailsPending) || (!size && unitPrice <= 0 && /^new tires$/i.test(brand));
      return {
        kind: 'new_tire',
        brand,
        model,
        size,
        qty,
        unitPrice,
        price: unitPrice,
        partNumber: String(item.partNumber || item.part_number || '').trim().slice(0, 40),
        lineTotal: roundMoney(unitPrice * qty),
        detailsPending,
      };
    })
    .filter((item) => item.brand || item.model || item.size || item.detailsPending);
}

function torontoDateString(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function pendingTireItem() {
  return {
    kind: 'new_tire',
    brand: 'New tires',
    model: '',
    size: '',
    qty: 1,
    unitPrice: 0,
    price: 0,
    partNumber: '',
    lineTotal: 0,
    detailsPending: true,
  };
}

function itemsNeedTireDetails(items) {
  return !items.length || items.every((item) => item.detailsPending);
}

function orderNeedsTireDetails(order) {
  return /tire details were not copied/i.test(String(order?.notes || ''))
    || itemsNeedTireDetails(getOrderItems(order));
}

async function recordWidgetNewTireOrder({
  supabaseAdmin,
  userId,
  customer,
  items,
  fulfillment,
  vehicle,
  notes,
  orderNumber,
  recordedLocally,
  totals,
  appointments,
}) {
  let preparedItems = normalizeWidgetItems(items);
  if (!preparedItems.length || itemsNeedTireDetails(preparedItems)) {
    preparedItems = [pendingTireItem()];
  }
  const explicitOrderNumber = String(orderNumber || '').trim();
  const orderKey = explicitOrderNumber
    ? `tireconnect:${explicitOrderNumber}`
    : `tireconnect:unnumbered:${userId}:${torontoDateString()}`;

  const findExistingOrder = async () => {
    if (!orderKey) return null;
    const { data } = await supabaseAdmin
      .from('new_tire_orders')
      .select('*')
      .eq('stripe_session_id', orderKey)
      .maybeSingle();
    return data || null;
  };

  const attach = async (order) => {
    const appointmentIds = await attachAppointmentsToNewTireOrder({
      supabaseAdmin,
      userId,
      customer,
      order,
      appointments,
    });
    return { appointmentIds, appointmentCount: appointmentIds.length };
  };

  const itemTotal = roundMoney(preparedItems.reduce((sum, item) => sum + (item.lineTotal || 0), 0));
  const subtotal = roundMoney(totals?.subtotal ?? itemTotal);
  const tax = roundMoney(totals?.tax ?? 0);
  const total = roundMoney(totals?.total ?? (subtotal + tax) ?? itemTotal);
  const detailsPending = itemsNeedTireDetails(preparedItems);
  const noteLines = [
    String(notes || '').trim(),
    detailsPending && !/tire details were not copied/i.test(String(notes || ''))
      ? 'Tire details were not copied from TireConnect.'
      : '',
    explicitOrderNumber ? `Order #: ${explicitOrderNumber}` : '',
    recordedLocally || /^(local-|demo-)/.test(explicitOrderNumber)
      ? 'Recorded from EastCord local/demo checkout (no live card charge required)'
      : 'Paid in the TireConnect widget',
  ].filter(Boolean).join('\n');

  const upgradePendingOrder = async (existing) => {
    if (!existing || !orderNeedsTireDetails(existing) || detailsPending) return null;
    const { data: updated, error: updateError } = await supabaseAdmin
      .from('new_tire_orders')
      .update({
        items: preparedItems,
        subtotal,
        hst_amount: tax,
        total_with_hst: total || subtotal,
        tax_rate: subtotal > 0 ? roundMoney(tax / subtotal) : 0,
        notes: noteLines,
        fulfillment_preference: fulfillment === 'Installation' ? 'Installation' : existing.fulfillment_preference,
        updated_at: new Date().toISOString(),
      })
      .eq('id', existing.id)
      .select('*')
      .single();
    if (updateError || !updated) return null;
    return updated;
  };

  if (orderKey) {
    const existing = await findExistingOrder();
    if (existing) {
      const upgraded = await upgradePendingOrder(existing);
      const linked = await attach(upgraded || existing);
      return { ok: true, alreadyPaid: true, order: upgraded || existing, ...linked };
    }
  }

  console.log('[EastCord new tires] recordWidgetNewTireOrder', {
    userId,
    orderNumber: orderNumber || '',
    recordedLocally: Boolean(recordedLocally),
    itemCount: preparedItems.length,
    total,
  });

  const { data: order, error } = await supabaseAdmin
    .from('new_tire_orders')
    .insert({
      customer_id: userId,
      customer_name: String(customer?.name || '').trim(),
      customer_email: String(customer?.email || '').trim().toLowerCase(),
      customer_phone: String(customer?.phone || '').trim(),
      fulfillment_preference: fulfillment === 'Installation' ? 'Installation' : 'Pickup',
      items: preparedItems,
      vehicle: vehicle && typeof vehicle === 'object' ? vehicle : {},
      notes: noteLines,
      subtotal,
      hst_amount: tax,
      total_with_hst: total || subtotal,
      tax_rate: subtotal > 0 ? roundMoney(tax / subtotal) : 0,
      payment_status: 'paid',
      fulfillment_status: 'paid_ready',
      stripe_session_id: orderKey || null,
      paid_at: new Date().toISOString(),
    })
    .select('*')
    .single();

  if (error?.code === '23505' && orderKey) {
    const existing = await findExistingOrder();
    if (existing) {
      const upgraded = await upgradePendingOrder(existing);
      const linked = await attach(upgraded || existing);
      return { ok: true, alreadyPaid: true, order: upgraded || existing, ...linked };
    }
  }

  if (error || !order) {
    return {
      ok: false,
      statusCode: 500,
      message: error?.message || 'The widget order could not be saved. Run supabase/new-tire-orders-schema.sql in Supabase first.',
      error,
    };
  }

  try {
    await notifyPaidNewTireOrder({ ...order, tireconnect_order_number: String(orderNumber || '').trim() });
  } catch (emailError) {
    console.error('[EastCord new tires] Widget-order email failed.', emailError);
  }

  const linked = await attach(order);
  return { ok: true, alreadyPaid: false, order, ...linked };
}

function textValue(value) {
  return String(value ?? '').trim();
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
}

function bookingRowFromAppointment({ userId, customer, item, orderId }) {
  const notes = [
    textValue(item.additionalNotes || item.additional_notes),
    orderId ? `Linked new tire order ${orderId}` : '',
  ].filter(Boolean).join('\n');
  return {
    customer_id: userId,
    customer_name: textValue(customer?.name || item.customerName || item.customer_name),
    customer_email: textValue(customer?.email || item.customerEmail || item.customer_email),
    customer_phone: textValue(customer?.phone || item.customerPhone || item.customer_phone),
    service_id: textValue(item.serviceId || item.service_id),
    service_name: textValue(item.serviceName || item.service_name),
    starting_price: roundMoney(item.startingPrice || item.starting_price || item.serviceSubtotal || 0),
    service_subtotal: roundMoney(item.serviceSubtotal || item.service_subtotal || item.startingPrice || 0),
    hst_amount: roundMoney(item.hstAmount || item.hst_amount || 0),
    total_with_hst: roundMoney(item.totalWithHst || item.total_with_hst || 0),
    deposit_amount: roundMoney(item.depositAmount || item.deposit_amount || 0),
    remaining_balance: roundMoney(item.remainingBalance || item.remaining_balance || 0),
    tax_rate: Number(item.taxRate || item.tax_rate || 0.13),
    preferred_date: textValue(item.preferredDate || item.preferred_date) || null,
    preferred_time_window: textValue(item.preferredTimeWindow || item.preferred_time_window),
    vehicle_year: textValue(item.vehicleYear || item.vehicle_year),
    vehicle_make: textValue(item.vehicleMake || item.vehicle_make),
    vehicle_model: textValue(item.vehicleModel || item.vehicle_model),
    vehicle_plate_number: textValue(item.vehiclePlateNumber || item.vehicle_plate_number),
    vehicle_colour: textValue(item.vehicleColour || item.vehicle_colour),
    tire_size: textValue(item.tireSize || item.tire_size),
    tires_already_on_rims: textValue(item.tiresAlreadyOnRims || item.tires_already_on_rims),
    number_of_tires: Number(item.numberOfTires || item.number_of_tires || 0),
    full_service_address: textValue(item.fullServiceAddress || item.full_service_address),
    city: textValue(item.city),
    postal_code: textValue(item.postalCode || item.postal_code),
    parking_access_notes: textValue(item.parkingAccessNotes || item.parking_access_notes),
    install_location: textValue(item.installLocation || item.install_location) || null,
    additional_notes: notes,
    linked_tires: Array.isArray(item.linkedTires || item.linked_tires) ? (item.linkedTires || item.linked_tires) : [],
    new_tire_order_id: orderId || null,
    new_tire_purchased_at: textValue(item.newTirePurchasedAt || item.new_tire_purchased_at) || null,
    service_area_status: textValue(item.serviceAreaStatus || item.service_area_status) || 'In service area',
    booking_status: textValue(item.bookingStatus || item.booking_status) || 'Pending Confirmation',
    payment_status: textValue(item.paymentStatus || item.payment_status) || 'pending_checkout',
    updated_at: new Date().toISOString(),
  };
}

async function insertBookingRow(supabaseAdmin, row) {
  const payload = { ...row };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data, error } = await supabaseAdmin
      .from('appointment_bookings')
      .insert(payload)
      .select('id')
      .single();
    if (!error) return data?.id || '';
    const missing = String(error.message || '').match(/Could not find the '([^']+)' column/i)?.[1]
      || (/new_tire_order_id/i.test(error.message || '') ? 'new_tire_order_id' : '');
    if (missing && missing in payload) {
      delete payload[missing];
      continue;
    }
    console.error('[EastCord new tires] Appointment insert failed.', error);
    return '';
  }
  return '';
}

async function attachAppointmentsToNewTireOrder({
  supabaseAdmin,
  userId,
  customer,
  order,
  appointments,
}) {
  if (!order?.id || !Array.isArray(appointments) || !appointments.length) return [];
  const savedIds = [];

  for (const item of appointments) {
    if (!item || !(item.serviceId || item.service_id || item.preferredDate || item.preferred_date)) continue;
    const location = String(item.installLocation || item.install_location || '').trim().toLowerCase();
    if (location === 'mobile' && !mobileServiceEnabled()) continue;
    const bookingId = String(item.bookingId || '').trim();
    if (isUuid(bookingId)) {
      const update = {
        new_tire_order_id: order.id,
        additional_notes: [
          textValue(item.additionalNotes || item.additional_notes),
          `Linked new tire order ${order.id}`,
        ].filter(Boolean).join('\n'),
        updated_at: new Date().toISOString(),
      };
      const { data, error } = await supabaseAdmin
        .from('appointment_bookings')
        .update(update)
        .eq('id', bookingId)
        .eq('customer_id', userId)
        .select('id')
        .maybeSingle();
      if (!error && data?.id) {
        savedIds.push(data.id);
        continue;
      }
      if (error && /new_tire_order_id/i.test(String(error.message || ''))) {
        delete update.new_tire_order_id;
        const { data: retry } = await supabaseAdmin
          .from('appointment_bookings')
          .update(update)
          .eq('id', bookingId)
          .eq('customer_id', userId)
          .select('id')
          .maybeSingle();
        if (retry?.id) savedIds.push(retry.id);
        continue;
      }
    }

    const inserted = await insertBookingRow(
      supabaseAdmin,
      bookingRowFromAppointment({ userId, customer, item, orderId: order.id }),
    );
    if (inserted) savedIds.push(inserted);
  }

  return savedIds;
}

module.exports = {
  roundMoney,
  cleanWidgetText,
  cleanWidgetBrand,
  cleanWidgetModel,
  cleanTireSize,
  normalizeWidgetItems,
  fulfillPaidNewTireOrder,
  recordWidgetNewTireOrder,
  attachAppointmentsToNewTireOrder,
  greetingName,
  orderItemLines,
  buildPickupReadyEmail,
  buildInstallationArrivedEmail,
  buildArrivalEmail,
};
