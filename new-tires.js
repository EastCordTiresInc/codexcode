(() => {
  const fallbackMessage = 'New tire shopping is temporarily unavailable. Please contact EastCord Tires for assistance.';
  const QUOTE_STORAGE_KEY = 'eastcord_new_tire_quote_v1';
  const CHECKOUT_SNAPSHOT_KEY = 'eastcord_new_tire_checkout_snapshot_v1';
  const INSTALL_SLOT_KEY = 'eastcord_new_tire_install_slot_v1';
  const NEW_TIRE_ARRIVAL_START_MINUTES = 13 * 60;
  const TIME_WINDOWS = [
    '8:00 AM - 9:00 AM',
    '9:00 AM - 10:00 AM',
    '10:00 AM - 11:00 AM',
    '11:00 AM - 12:00 PM',
    '12:00 PM - 1:00 PM',
    '1:00 PM - 2:00 PM',
    '2:00 PM - 3:00 PM',
    '3:00 PM - 4:00 PM',
    '4:00 PM - 5:00 PM',
    '5:00 PM - 6:00 PM',
    '6:00 PM - 7:00 PM',
    '7:00 PM - 8:00 PM',
  ];
  const MONTH_NAMES = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December',
  ];

  const {
    isWidgetChrome,
    cleanTireField,
    strongerBrand,
    knownBrandIn,
    brandFromLogoHint,
    brandFromModelHint,
    headingBrandFrom,
    headingModelFrom,
    looksLikeBrand,
    sanitizeModel,
    pickSummaryBrand,
    isBadBrandCandidate,
    sanitizeBrand,
    scrapeQty,
    scrapeQtyFromHash,
    scrapeUnitPrice,
  } = window.EastCordNewTireBrand || {};

  let currentProfile = null;
  let profileReady = false;
  let guestCheckoutReady = false;
  let guestCustomer = { name: '', email: '', phone: '' };
  let widgetOnPaymentPage = false;
  let suppressSummaryCapture = false;
  let selectedQuote = readStoredQuote();
  let didAutoScroll = false;
  let lastClickedCard = null;
  let highlightedCard = null;
  let lastHighlightRect = null;
  let highlightHoldUntil = 0;
  let highlightPulseTimer = 0;
  let lastWidgetPointerRect = null;
  let summarySyncTimer = 0;
  let widgetApi = null;
  let lastNotifiedOrderKey = '';
  let lastSavedOrder = readConfirmedOrder();
  let installSlot = null;
  let widgetCustomerDetails = { first: '', last: '', email: '', phone: '', contact: '' };
  let installLocation = '';
  const MOBILE_SERVICE_CITIES = ['Milton', 'Oakville', 'Brampton', 'Mississauga'];
  const MOBILE_POSTAL_CODE = /^[A-Z]\d[A-Z]\s?\d[A-Z]\d$/i;

  function mobileServiceEnabled() {
    return window.EastCordCapabilities?.mobileServiceEnabled?.() === true;
  }

  function installLocationReady() {
    return installLocation === 'shop' || (installLocation === 'mobile' && mobileServiceEnabled());
  }

  function installAddressValue() {
    return String(document.querySelector('[data-install-address]')?.value || '').trim();
  }

  function installCityValue() {
    return String(document.querySelector('[data-install-city]')?.value || '').trim();
  }

  function installPostalValue() {
    return String(document.querySelector('[data-install-postal]')?.value || '').trim().toUpperCase();
  }

  function mobileInstallReady() {
    if (installLocation !== 'mobile' || !mobileServiceEnabled()) return { ok: true };
    if (installAddressValue().length < 5) return { ok: false, message: 'Enter the address for mobile service.', focus: '[data-install-address]' };
    if (!MOBILE_SERVICE_CITIES.includes(installCityValue())) {
      return { ok: false, message: 'EastCord mobile tire service is currently available in Milton, Oakville, Brampton, and Mississauga only.', focus: '[data-install-city]' };
    }
    if (!MOBILE_POSTAL_CODE.test(installPostalValue())) return { ok: false, message: 'Enter a postal code for mobile service.', focus: '[data-install-postal]' };
    return { ok: true };
  }
  let skipOrderDetails = false;
  let orderDetailsClicks = 0;
  let orderContinueSubmitted = false;
  let orderContinueAt = 0;
  let orderCheckoutReopened = false;
  let skipOrderDetailsTimer = 0;
  let skipOrderDetailsStarted = 0;
  let allowWidgetOrderClick = false;
  let installServiceWant = null;
  let installServiceAttempts = 0;
  let installServiceHoldUntil = 0;
  let installServiceSyncing = false;
  let fulfillmentChosenByUser = false;
  const boundInstallSwitches = new WeakSet();
  let calendarMonth = new Date();
  const boundWidgets = new WeakSet();

  function showFallback(message = fallbackMessage) {
    const messageElement = document.querySelector('[data-tireconnect-message]');
    const widgetShell = document.querySelector('[data-tireconnect-shell]');
    if (messageElement) {
      messageElement.textContent = message;
      messageElement.hidden = false;
    }
    if (widgetShell) widgetShell.classList.add('is-unavailable');
  }

  function eventPayload(event, depth = 0) {
    if (!event || depth > 5) return {};
    if (typeof event === 'string') {
      try {
        return eventPayload(JSON.parse(event), depth + 1);
      } catch (error) {
        return {};
      }
    }
    if (typeof event !== 'object') return {};
    if (typeof event.preventDefault === 'function') {
      return eventPayload(event.detail || event.data || {}, depth + 1);
    }
    if (Array.isArray(event.tires) || event.tire || event.brand_name || event.brand) return event;
    const nested = event.data || event.detail || event.payload || event.result;
    if (nested && typeof nested === 'object' && nested !== event) return eventPayload(nested, depth + 1);
    return event;
  }

  function quantityFromPayload(payload) {
    const data = eventPayload(payload);
    const direct = Number(
      data.selected_quantity
      ?? data.selectedQuantity
      ?? data.quantity
      ?? data.qty,
    );
    if (direct >= 1 && direct <= 8) return direct;
    const tire = data.tire || data.tires?.[0] || data.items?.[0] || data.quote?.tires?.[0];
    if (!tire || tire === data) return 0;
    const nested = Number(
      tire.selected_quantity
      ?? tire.selectedQuantity
      ?? tire.quantity
      ?? tire.qty,
    );
    return nested >= 1 && nested <= 8 ? nested : 0;
  }

  function applyQuantityFromPayload(payload) {
    const qty = quantityFromPayload(payload);
    if (!qty || !selectedQuote?.tires?.[0] || Number(selectedQuote.tires[0].qty) === qty) return false;
    storeQuote({
      ...selectedQuote,
      tires: [{ ...selectedQuote.tires[0], qty }],
    }, { replace: true });
    syncFulfillmentUi();
    return true;
  }

  function resolveWidgetEvent(event) {
    if (event && typeof event.resolve === 'function') {
      logFlow('widget.resolve', eventPayload(event));
      event.resolve();
    }
  }

  function rejectWidgetEvent(event) {
    if (event && typeof event.reject === 'function') {
      logFlow('widget.reject', eventPayload(event));
      event.reject();
    }
  }

  function confirmedOrderStorageKey() {
    return 'eastcord_confirmed_new_tire_order_v1';
  }

  function readConfirmedOrder() {
    try {
      return JSON.parse(sessionStorage.getItem(confirmedOrderStorageKey()) || 'null');
    } catch (error) {
      return null;
    }
  }

  function rememberConfirmedOrder(orderId, fulfillment) {
    if (!orderId) return;
    lastSavedOrder = { id: String(orderId), fulfillment: fulfillment === 'Installation' ? 'Installation' : 'Pickup' };
    try {
      sessionStorage.setItem(confirmedOrderStorageKey(), JSON.stringify(lastSavedOrder));
    } catch (error) {
      /* keep memory copy */
    }
  }

  function installationBookingUrl(orderId) {
    const params = new URLSearchParams();
    params.set('source', 'new-tires');
    if (orderId) params.set('newTireOrder', orderId);
    return `/appointment?${params.toString()}#appointment-booking`;
  }

  function startOfLocalDay(value = new Date()) {
    const date = value instanceof Date ? new Date(value) : new Date(`${value}T00:00:00`);
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function formatDateValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function earliestInstallDate() {
    const date = startOfLocalDay();
    date.setDate(date.getDate() + 1);
    return date;
  }

  function timeWindowStartMinutes(value) {
    const startText = String(value || '').split('-')[0].trim();
    const match = startText.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return null;
    let hours = Number(match[1]);
    const minutes = Number(match[2]);
    const period = match[3].toUpperCase();
    if (period === 'AM' && hours === 12) hours = 0;
    if (period === 'PM' && hours !== 12) hours += 12;
    return (hours * 60) + minutes;
  }

  function isArrivalDay(dateValue) {
    return String(dateValue || '') === formatDateValue(earliestInstallDate());
  }

  function parseDateValue(value) {
    if (!value) return null;
    const date = startOfLocalDay(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function readInstallSlot() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(INSTALL_SLOT_KEY) || 'null');
      if (!saved?.date || !saved?.time) return null;
      if (startOfLocalDay(saved.date) < earliestInstallDate()) return null;
      if (!TIME_WINDOWS.includes(saved.time)) return null;
      if (isArrivalDay(saved.date)) {
        const start = timeWindowStartMinutes(saved.time);
        if (start !== null && start < NEW_TIRE_ARRIVAL_START_MINUTES) return null;
      }
      return { date: saved.date, time: saved.time };
    } catch (error) {
      return null;
    }
  }

  function rememberInstallSlot(slot) {
    installSlot = slot;
    try {
      if (slot?.date && slot?.time) sessionStorage.setItem(INSTALL_SLOT_KEY, JSON.stringify(slot));
      else sessionStorage.removeItem(INSTALL_SLOT_KEY);
    } catch (error) {
      /* keep memory copy */
    }
  }

  function datetimeEls() {
    return {
      wrap: document.querySelector('[data-new-tire-datetime]'),
      popover: document.querySelector('[data-new-tire-datetime-popover]'),
      title: document.querySelector('[data-cal-title]'),
      body: document.querySelector('[data-cal-body]'),
      time: document.querySelector('[data-new-tire-time]'),
      dateField: document.querySelector('[data-new-tire-preferred-date]'),
      timeField: document.querySelector('[data-new-tire-preferred-time]'),
    };
  }

  function syncDatetimeFields() {
    const els = datetimeEls();
    if (els.dateField) els.dateField.value = installSlot?.date || '';
    if (els.timeField) els.timeField.value = installSlot?.time || '';
    if (els.time && installSlot?.time) els.time.value = installSlot.time;
  }

  function fillTimeOptions() {
    const select = datetimeEls().time;
    if (!select || select.dataset.filled === 'true') return;
    select.innerHTML = ['<option value="">Select a time</option>']
      .concat(TIME_WINDOWS.map((slot) => `<option value="${slot}">${slot}</option>`))
      .join('');
    select.dataset.filled = 'true';
    applyArrivalTimeLimits();
  }

  function applyArrivalTimeLimits() {
    const select = datetimeEls().time;
    if (!select) return;
    const arrivalDay = isArrivalDay(installSlot?.date || '');
    Array.from(select.options).forEach((option) => {
      if (!option.value) return;
      const start = timeWindowStartMinutes(option.value);
      const tooEarly = arrivalDay && start !== null && start < NEW_TIRE_ARRIVAL_START_MINUTES;
      option.disabled = tooEarly;
      option.textContent = tooEarly ? `${option.value} (from 1:00 PM)` : option.value;
    });
    if (select.selectedOptions[0]?.disabled) {
      select.value = '';
      if (installSlot) installSlot.time = '';
    }
  }

  function renderCalendar() {
    const els = datetimeEls();
    if (!els.body || !els.title) return;
    const view = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1);
    els.title.textContent = `${MONTH_NAMES[view.getMonth()]} ${view.getFullYear()}`;
    const start = new Date(view);
    start.setDate(1 - start.getDay());
    const minDate = earliestInstallDate();
    const today = formatDateValue(startOfLocalDay());
    const selected = installSlot?.date || '';
    const rows = [];
    for (let week = 0; week < 6; week += 1) {
      const cells = [];
      for (let day = 0; day < 7; day += 1) {
        const cell = new Date(start);
        cell.setDate(start.getDate() + (week * 7) + day);
        const value = formatDateValue(cell);
        const outside = cell.getMonth() !== view.getMonth();
        const unavailable = startOfLocalDay(cell) < minDate;
        const classes = [
          value === today ? 'is-today' : '',
          value === selected ? 'is-selected' : '',
          outside || unavailable ? 'is-outside' : '',
        ].filter(Boolean).join(' ');
        cells.push(
          `<td><button type="button" data-cal-day="${value}" class="${classes}" ${unavailable ? 'disabled' : ''}>${cell.getDate()}</button></td>`,
        );
      }
      rows.push(`<tr>${cells.join('')}</tr>`);
    }
    els.body.innerHTML = rows.join('');
  }

  function openDatetimePopover() {
    const els = datetimeEls();
    if (!els.popover || !els.wrap || els.wrap.hidden) return;
    fillTimeOptions();
    if (!installSlot?.date) calendarMonth = earliestInstallDate();
    renderCalendar();
    syncDatetimeFields();
    els.popover.hidden = false;
    els.wrap.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function showInstallDatetime() {
    const els = datetimeEls();
    if (!els.wrap) return;
    const wantsInstall = selectedFulfillment() === 'Installation';
    els.wrap.hidden = !wantsInstall;
    if (!wantsInstall) return;
    if (els.popover) els.popover.hidden = false;
    fillTimeOptions();
    renderCalendar();
    syncDatetimeFields();
  }

  function confirmDatetimeSelection() {
    const els = datetimeEls();
    const date = installSlot?.date || '';
    const time = els.time?.value || installSlot?.time || '';
    if (!date || !time) {
      openDatetimePopover();
      return false;
    }
    rememberInstallSlot({ date, time });
    syncDatetimeFields();
    renderCalendar();
    logFlow('panel.installSlot', installSlot);
    return true;
  }

  function bindInstallDatetime() {
    const els = datetimeEls();
    if (!els.wrap || els.wrap.dataset.bound === 'true') return;
    els.wrap.dataset.bound = 'true';
    installSlot = readInstallSlot();
    calendarMonth = parseDateValue(installSlot?.date) || earliestInstallDate();
    fillTimeOptions();
    syncDatetimeFields();
    els.wrap.querySelector('[data-cal-prev]')?.addEventListener('click', () => {
      calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() - 1, 1);
      renderCalendar();
    });
    els.wrap.querySelector('[data-cal-next]')?.addEventListener('click', () => {
      calendarMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + 1, 1);
      renderCalendar();
    });
    els.body?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-cal-day]');
      if (!button || button.disabled) return;
      installSlot = { date: button.getAttribute('data-cal-day'), time: els.time?.value || installSlot?.time || '' };
      applyArrivalTimeLimits();
      renderCalendar();
      syncDatetimeFields();
    });
    els.time?.addEventListener('change', () => {
      if (!installSlot?.date) return;
      installSlot = { date: installSlot.date, time: els.time.value };
      syncDatetimeFields();
    });
    els.wrap.querySelector('[data-new-tire-datetime-done]')?.addEventListener('click', confirmDatetimeSelection);
  }

  function bindChoiceInfo() {
    const fieldset = document.querySelector('[data-new-tire-fulfillment-form] .new-tire-choice');
    if (!fieldset || fieldset.dataset.infoBound === 'true') return;
    fieldset.dataset.infoBound = 'true';
    fieldset.querySelectorAll('[data-choice-info]').forEach((button) => {
      button.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const tip = document.getElementById(button.getAttribute('aria-controls') || '');
        const open = tip && tip.hidden;
        fieldset.querySelectorAll('[data-choice-info]').forEach((other) => {
          const otherTip = document.getElementById(other.getAttribute('aria-controls') || '');
          if (otherTip) otherTip.hidden = true;
          other.setAttribute('aria-expanded', 'false');
        });
        if (open && tip) {
          tip.hidden = false;
          button.setAttribute('aria-expanded', 'true');
        }
      });
    });
  }

  function logFlow(step, detail) {
    if (detail === undefined) console.log(`[EastCord new tires] ${step}`);
    else console.log(`[EastCord new tires] ${step}`, detail);
  }

  function isLocalHost() {
    return /localhost|127\.0\.0\.1/i.test(window.location.hostname);
  }

  function readStoredQuote() {
    try {
      const quote = JSON.parse(sessionStorage.getItem(QUOTE_STORAGE_KEY) || 'null');
      if (!isUsableTire(quote?.tires?.[0])) return null;
      const tire = quote.tires[0];
      quote.tires[0] = {
        ...tire,
        brand: sanitizeBrand(tire.brand),
        model: sanitizeModel(tire.model, tire.brand),
        size: tireSizeValue(tire.size),
      };
      if (!isUsableTire(quote.tires[0])) return null;
      return quote;
    } catch (error) {
      return null;
    }
  }

  function tireSizeValue(value) {
    const compact = String(value || '').replace(/\s+/g, '').toUpperCase();
    const metric = compact.match(/(\d{3}\/\d{2}Z?R\d{2})/);
    if (metric) return metric[1];
    const flotation = compact.match(/(\d{2}X\d{2}(?:\.\d{1,2})?R\d{2})/);
    return flotation ? flotation[1] : '';
  }

  function isUsableTire(tire) {
    if (!tire) return false;
    return Boolean(tireSizeValue(tire.size) || cleanTireField(tire.brand));
  }

  function mergeTire(current = {}, incoming = {}) {
    const brand = strongerBrand(incoming.brand, current.brand);
    return {
      brand,
      model: sanitizeModel(incoming.model, brand) || sanitizeModel(current.model, brand) || '',
      size: tireSizeValue(incoming.size) || tireSizeValue(current.size) || '',
      qty: Number(incoming.qty) >= 1
        ? Math.min(8, Number(incoming.qty))
        : (Number(current.qty) >= 1 ? Number(current.qty) : 4),
      price: Number(incoming.price) > 0 ? Number(incoming.price) : (Number(current.price) || 0),
      partNumber: cleanTireField(incoming.partNumber) || cleanTireField(current.partNumber) || '',
    };
  }

  function storeQuote(quote, { replace = false } = {}) {
    if (!quote?.tires?.length) return;
    const mergedTires = replace
      ? quote.tires.map((tire) => mergeTire({}, tire))
      : quote.tires.map((tire, index) => (
        mergeTire(selectedQuote?.tires?.[index] || selectedQuote?.tires?.[0] || {}, tire)
      ));
    if (!mergedTires.some(isUsableTire)) return;
    selectedQuote = {
      ...(replace ? {} : (selectedQuote || {})),
      ...quote,
      tires: mergedTires,
      vehicle: replace ? (quote.vehicle || {}) : { ...(selectedQuote?.vehicle || {}), ...(quote.vehicle || {}) },
    };
    try {
      sessionStorage.setItem(QUOTE_STORAGE_KEY, JSON.stringify(selectedQuote));
    } catch (error) {
      /* keep memory copy */
    }
    rememberCheckoutSnapshot();
  }

  function rememberCheckoutSnapshot(quote = selectedQuote) {
    if (!hasCapturedTire(quote)) return;
    try {
      sessionStorage.setItem(CHECKOUT_SNAPSHOT_KEY, JSON.stringify({
        tires: quote.tires,
        vehicle: quote.vehicle || {},
        hash: quote.hash || window.location.hash || '',
        fulfillment: selectedFulfillment(),
        savedAt: new Date().toISOString(),
      }));
    } catch (error) {
      /* the in-memory quote still covers this page */
    }
  }

  function readCheckoutSnapshot() {
    try {
      const snapshot = JSON.parse(sessionStorage.getItem(CHECKOUT_SNAPSHOT_KEY) || 'null');
      return hasCapturedTire(snapshot) ? snapshot : null;
    } catch (error) {
      return null;
    }
  }

  function clearCheckoutSnapshot() {
    try {
      sessionStorage.removeItem(CHECKOUT_SNAPSHOT_KEY);
    } catch (error) {
      /* ignore */
    }
  }

  function clearQuote() {
    selectedQuote = null;
    didAutoScroll = false;
    try {
      sessionStorage.removeItem(QUOTE_STORAGE_KEY);
    } catch (error) {
      selectedQuote = null;
    }
    lastClickedCard = null;
    hideHighlightOverlay({ clearHold: true });
    syncFulfillmentUi();
  }

  function money(value) {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount <= 0) return '';
    return `$${amount.toFixed(2)}`;
  }

  const resultBrandCache = [];

  function extractTires(payload, depth = 0) {
    if (!payload || typeof payload !== 'object' || depth > 5) return [];
    if (Array.isArray(payload)) {
      const rows = payload.filter((item) => item && typeof item === 'object' && (
        item.brand_name || item.brand || item.size || item.part_number || item.partNumber || item.model_name
      ));
      if (rows.length) return rows;
      return payload.flatMap((item) => extractTires(item, depth + 1));
    }
    if (Array.isArray(payload.tires) && payload.tires.length) return payload.tires;
    if (Array.isArray(payload.items) && payload.items.length) return payload.items;
    if (payload.tire && typeof payload.tire === 'object') return [payload.tire];
    if (Array.isArray(payload.quote?.tires) && payload.quote.tires.length) return payload.quote.tires;
    if (payload.brand_name || payload.brand || payload.model_name || payload.model || payload.size) return [payload];
    for (const key of ['data', 'detail', 'payload', 'result', 'results', 'quote']) {
      if (payload[key] && payload[key] !== payload) {
        const found = extractTires(payload[key], depth + 1);
        if (found.length) return found;
      }
    }
    return [];
  }

  function textFromUnknown(value, depth = 0) {
    if (value == null || depth > 5) return '';
    if (typeof value === 'string' || typeof value === 'number') return String(value);
    if (Array.isArray(value)) return value.map((item) => textFromUnknown(item, depth + 1)).filter(Boolean).join('\n');
    if (typeof value !== 'object') return '';
    return [
      value.brand_name, value.brand, value.manufacturer_name, value.name, value.title,
      value.make, value.vendor, value.tire_brand, value.brandLogo, value.brand_logo, value.logo,
      textFromUnknown(value.manufacturer, depth + 1),
      textFromUnknown(value.media, depth + 1),
    ].map((item) => (typeof item === 'string' || typeof item === 'number' ? String(item) : '')).filter(Boolean).join('\n');
  }

  function brandValueFromTire(tire) {
    if (!tire) return '';
    if (typeof tire === 'string') return sanitizeBrand(tire);
    const hay = textFromUnknown(tire);
    return sanitizeBrand(tire.brand_name)
      || sanitizeBrand(typeof tire.brand === 'string' ? tire.brand : '')
      || sanitizeBrand(tire.manufacturer_name)
      || sanitizeBrand(typeof tire.manufacturer === 'string' ? tire.manufacturer : tire.manufacturer?.name)
      || sanitizeBrand(knownBrandIn(hay))
      || sanitizeBrand(brandFromLogoHint(hay))
      || sanitizeBrand(tire.tire_brand || tire.vendor || tire.make)
      || '';
  }

  function rememberSearchTires(payload) {
    extractTires(payload).forEach((tire) => {
      const brand = brandValueFromTire(tire);
      if (!brand) return;
      resultBrandCache.unshift({
        brand,
        size: tireSizeValue(tire.size || tire.sizeShort || tire.size_short || tire.tire_size || tire.size_display),
        part: String(tire.part_number || tire.partNumber || '').trim(),
        model: sanitizeModel(tire.model_name || tire.model || tire.product_name || tire.tire_model, brand),
      });
      if (resultBrandCache.length > 250) resultBrandCache.pop();
    });
  }

  function brandFromCache(cardText, size, part) {
    const hay = String(cardText || '');
    const partKey = String(part || '').trim();
    if (partKey) {
      const byPart = resultBrandCache.find((row) => row.part && row.part === partKey);
      if (byPart) return byPart.brand;
    }
    const named = resultBrandCache.find((row) => {
      if (!row.brand) return false;
      const escaped = row.brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s_-]*');
      return new RegExp(`(?:^|[^A-Za-z])${escaped}(?:$|[^A-Za-z])`, 'i').test(hay);
    });
    if (named) return named.brand;
    const sizeKey = tireSizeValue(size);
    const sizeMatches = resultBrandCache.filter((row) => sizeKey && row.size === sizeKey);
    if (sizeMatches.length === 1) return sizeMatches[0].brand;
    const withModel = sizeMatches.find((row) => row.model && hay.toLowerCase().includes(row.model.toLowerCase()));
    return withModel?.brand || '';
  }

  function modelFromCache(brand, size, part) {
    const brandKey = sanitizeBrand(brand).replace(/[^a-z0-9]/gi, '').toLowerCase();
    const sizeKey = tireSizeValue(size);
    const partKey = String(part || '').trim().toLowerCase();
    const candidates = resultBrandCache.filter((row) => {
      if (!row.model) return false;
      const rowBrandKey = sanitizeBrand(row.brand).replace(/[^a-z0-9]/gi, '').toLowerCase();
      return (!brandKey || rowBrandKey === brandKey) && (!sizeKey || row.size === sizeKey);
    });
    if (partKey) {
      const byPart = candidates.find((row) => String(row.part || '').trim().toLowerCase() === partKey);
      if (byPart) return sanitizeModel(byPart.model, brand);
    }
    const models = [...new Map(candidates.map((row) => {
      const model = sanitizeModel(row.model, brand);
      return [model.toLowerCase(), model];
    }).filter(([key]) => key)).values()];
    return models.length === 1 ? models[0] : '';
  }

  function quoteFromSelectEvent(payload) {
    const tires = extractTires(payload);
    const vehicle = payload.vehicle || {};
    if (!tires.length) return null;
    rememberSearchTires(payload);
    return {
      tires: tires.map((tire) => ({
        brand: brandValueFromTire(tire),
        model: sanitizeModel(
          tire.model_name || tire.model || tire.product_name || tire.tire_model,
          brandValueFromTire(tire),
        ),
        size: tireSizeValue(tire.size || tire.sizeShort || tire.size_short || tire.tire_size || tire.size_display),
        qty: (() => {
          const parsed = Number(tire.selectedQuantity ?? tire.selected_quantity ?? tire.quantity ?? tire.qty);
          return parsed >= 1 && parsed <= 8 ? parsed : 0;
        })(),
        price: Math.max(0, Number(tire.price || tire.unit_price || tire.unitPrice || tire.display_price || tire.price_per_tire || tire.retail_price) || 0),
        partNumber: String(tire.part_number || tire.partNumber || '').trim(),
      })),
      vehicle: {
        year: String(vehicle.year || '').trim(),
        make: String(vehicle.make || '').trim(),
        model: String(vehicle.model || '').trim(),
        submodel: String(vehicle.submodel || vehicle.trim || '').trim(),
      },
      hash: window.location.hash || '',
    };
  }

  function decodeTireId(value) {
    try {
      const padded = String(value || '').replace(/-/g, '+').replace(/_/g, '/');
      const decoded = atob(padded);
      const parts = decoded.split(/\|\|?/).map((part) => part.trim()).filter(Boolean);
      if (!parts.length) return {};
      return {
        brand: /^[A-Za-z][A-Za-z0-9 .+-]*$/.test(parts[0] || '') ? parts[0] : '',
        partNumber: parts[1] || '',
        model: parts.find((part, index) => index > 1 && /[A-Za-z]/.test(part) && part.length > 2 && part.length < 48) || '',
      };
    } catch (error) {
      return {};
    }
  }

  function widgetPlainText() {
    const root = document.getElementById('tireconnect');
    if (!root) return '';
    let text = String(root.innerText || '');
    const iframe = root.querySelector('iframe');
    if (iframe) {
      try {
        text += `\n${iframe.contentDocument?.body?.innerText || ''}`;
      } catch (error) {
        /* cross-origin */
      }
    }
    const alts = [...root.querySelectorAll('img')].map((img) => img.getAttribute('alt') || '').join('\n');
    return `${text}\n${alts}`;
  }

  const ADD_TO_CART_LABEL = 'Add to cart';
  const OUT_THE_DOOR_LABEL = /see\s+out[-\s]?the[-\s]?door[-\s]?price/i;

  function isOutTheDoorLabel(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return Boolean(text) && text.length <= 80 && OUT_THE_DOOR_LABEL.test(text);
  }

  function setWidgetButtonLabel(el, label) {
    if (!el || el.nodeType !== 1) return;
    if ('value' in el && isOutTheDoorLabel(el.value)) el.value = label;
    if (el.getAttribute?.('aria-label') && isOutTheDoorLabel(el.getAttribute('aria-label'))) {
      el.setAttribute('aria-label', label);
    }
    if (el.getAttribute?.('title') && isOutTheDoorLabel(el.getAttribute('title'))) {
      el.setAttribute('title', label);
    }
    const texts = [];
    const walker = (el.ownerDocument || document).createTreeWalker(el, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (String(walker.currentNode.nodeValue || '').replace(/\s+/g, ' ').trim()) {
        texts.push(walker.currentNode);
      }
    }
    if (!texts.length) {
      if (isOutTheDoorLabel(el.textContent)) el.textContent = label;
      return;
    }
    texts[0].nodeValue = label;
    texts.slice(1).forEach((node) => {
      node.nodeValue = '';
    });
  }

  function relabelWidgetButtons() {
    collectWidgetElements(document.getElementById('tireconnect')).forEach((el) => {
      if (el.nodeType !== 1) return;
      if (!/^(BUTTON|A|INPUT)$/i.test(el.tagName) && el.getAttribute('role') !== 'button') return;
      if (!isOutTheDoorLabel(widgetButtonLabel(el))) return;
      if ([...el.children].some((child) => isOutTheDoorLabel(widgetButtonLabel(child)))) return;
      setWidgetButtonLabel(el, ADD_TO_CART_LABEL);
    });
  }

  function isWidgetSummaryPage() {
    const hash = window.location.hash || '';
    if (/(summary|quote)/i.test(hash) && !/results/i.test(hash)) return true;
    const text = widgetPlainText();
    if (/BACK TO SUMMARY|CREDIT CARD NUMBER|PAY WITH CREDIT CARD/i.test(text)) return false;
    return /CHANGE\s*TIRE/i.test(text) && /warranty|category|size:|price summary|sub-total|summary/i.test(text);
  }

  function isWidgetSearchFormPage() {
    const text = widgetPlainText();
    if (!/HOW WOULD YOU LIKE TO SEARCH/i.test(text)) return false;
    if (!/FIND YOUR TIRES NOW|Width[\s\S]{0,120}Profile[\s\S]{0,120}Wheel Size/i.test(text)) return false;
    return !isWidgetSummaryPage();
  }

  function clearQuoteForWidgetSearch(pageName = '') {
    const page = String(pageName || '');
    const explicitSearchPage = /search|vehicle|tire size|by size|home|start/i.test(page)
      && !/results?|summary|quote|order|checkout|payment/i.test(page);
    if (!explicitSearchPage && !isWidgetSearchFormPage()) return false;
    suppressSummaryCapture = true;
    clearCheckoutSnapshot();
    if (selectedQuote || lastClickedCard || highlightedCard) clearQuote();
    else hideHighlightOverlay({ clearHold: true });
    highlightedCard = null;
    return true;
  }

  function isWidgetCheckoutPage() {
    const text = widgetPlainText();
    return /PLACE YOUR ORDER|BACK TO SUMMARY|PAY WITH CREDIT CARD|CREDIT CARD NUMBER/i.test(text);
  }

  function noteWidgetPage(page) {
    const name = String(page || '');
    if (/checkout|payment|place(?:\s|-)?order|credit/i.test(name)) {
      widgetOnPaymentPage = true;
      suppressSummaryCapture = false;
      return;
    }
    if (/summary|quote/i.test(name) && !/search/i.test(name)) suppressSummaryCapture = false;
    if (/search|results|summary|quote/i.test(name)) widgetOnPaymentPage = false;
  }

  function paymentPageOpen() {
    if (isWidgetCheckoutPage()) {
      widgetOnPaymentPage = true;
      return true;
    }
    if (isWidgetSummaryPage() || isWidgetSearchFormPage() || isWidgetResultsPage()) {
      widgetOnPaymentPage = false;
    }
    return widgetOnPaymentPage;
  }

  function syncCheckoutLoginWall() {
    document.getElementById('eastcord-checkout-login-wall')?.remove();
    document.getElementById('tireconnect')?.removeAttribute('inert');
  }

  function bindCheckoutLoginBlock() {
    const shell = document.querySelector('[data-tireconnect-shell]');
    if (!shell || shell.dataset.loginBlock === 'true') return;
    shell.dataset.loginBlock = 'true';
    const stop = (event) => {
      const wall = document.getElementById('eastcord-checkout-login-wall');
      if (!wall || wall.hidden) return;
      if (event.target?.closest?.('#eastcord-checkout-login-wall')) return;
      event.preventDefault();
      event.stopPropagation();
    };
    ['click', 'submit', 'pointerdown', 'keydown'].forEach((type) => {
      shell.addEventListener(type, stop, true);
    });
  }

  function syncSummaryLayout() {
    const workspace = document.querySelector('.new-tires-workspace');
    if (!workspace) return;
    workspace.classList.toggle('is-widget-summary', isWidgetSummaryPage());
    syncSummaryCustomer();
  }

  function directWidgetText(element) {
    return Array.from(element?.childNodes || [])
      .filter((node) => node.nodeType === 3)
      .map((node) => node.textContent || '')
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function moveDisplayedEcoFeeToPriceSummary() {
    const root = document.getElementById('tireconnect');
    if (!root) return;
    const elements = collectWidgetElements(root);
    const labels = elements.filter((element) => /^tire eco fee$/i.test(directWidgetText(element)));
    const existingSummaryRow = elements.find((element) => element.hasAttribute?.('data-eastcord-eco-fee-summary'));
    if (existingSummaryRow) {
      const displayedAmount = [existingSummaryRow, ...existingSummaryRow.querySelectorAll('*')]
        .find((element) => /^\$\s*[\d,.]+$/.test(directWidgetText(element)));
      if (displayedAmount && directWidgetText(displayedAmount) !== '$6.00') {
        displayedAmount.textContent = '$6.00';
      }
      applyFixedEcoFee();
      placeRequiredServicesInPriceSummary();
      return;
    }

    labels.forEach((label) => {
      let row = label.closest?.('li, tr, [role="row"]') || label.parentElement;
      for (let depth = 0; row && depth < 5; depth += 1) {
        const text = String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
        if (/tire eco fee/i.test(text) && /\$\s*\d/i.test(text) && text.length <= 180) break;
        row = row.parentElement;
      }
      if (!row || row.id === 'tireconnect') return;

      const requiredHeading = elements.find((element) => /^required services$/i.test(directWidgetText(element)));
      let requiredGroup = requiredHeading?.parentElement;
      for (let depth = 0; requiredGroup && depth < 5 && !requiredGroup.contains(row); depth += 1) {
        requiredGroup = requiredGroup.parentElement;
      }

      const subtotalLabel = elements.find((element) => /^sub-?total$/i.test(directWidgetText(element)));
      let subtotalRow = subtotalLabel?.closest?.('li, tr, [role="row"]') || subtotalLabel?.parentElement;
      for (let depth = 0; subtotalRow && depth < 4; depth += 1) {
        const text = String(subtotalRow.innerText || subtotalRow.textContent || '').replace(/\s+/g, ' ').trim();
        if (/sub-?total/i.test(text) && /\$\s*\d/i.test(text) && text.length <= 160) break;
        subtotalRow = subtotalRow.parentElement;
      }
      if (!subtotalRow || subtotalRow.id === 'tireconnect' || subtotalRow.contains(row)) return;

      const feeAmount = '$6.00';
      const summaryRow = subtotalRow.cloneNode(true);
      summaryRow.removeAttribute?.('id');
      summaryRow.querySelectorAll?.('[id]').forEach((element) => element.removeAttribute('id'));
      summaryRow.setAttribute('data-eastcord-eco-fee-summary', 'true');
      const summaryElements = [summaryRow, ...summaryRow.querySelectorAll('*')];
      const summaryLabel = summaryElements.find((element) => /^sub-?total$/i.test(directWidgetText(element)));
      const summaryAmount = summaryElements.find((element) => /^\$\s*[\d,.]+$/.test(directWidgetText(element)));
      if (!summaryLabel || !summaryAmount) return;
      summaryLabel.textContent = 'Tire Eco Fee';
      summaryAmount.textContent = feeAmount.replace(/\s+/g, '');
      subtotalRow.parentElement.insertBefore(summaryRow, subtotalRow);

      row.hidden = true;
      row.setAttribute('aria-hidden', 'true');
      row.setAttribute('data-eastcord-eco-fee-hidden', 'true');

      if (requiredGroup && requiredGroup.id !== 'tireconnect') {
        const groupText = String(requiredGroup.innerText || '').replace(/\s+/g, ' ').trim();
        const hasAnotherVisibleCharge = collectWidgetElements(requiredGroup).some((element) => (
          !row.contains(element)
          && isElementVisible(element)
          && /\$\s*\d/.test(directWidgetText(element))
        ));
        if (!hasAnotherVisibleCharge && groupText.length <= 240) {
          requiredGroup.hidden = true;
          requiredGroup.setAttribute('aria-hidden', 'true');
        }
      }
    });
    applyFixedEcoFee();
    placeRequiredServicesInPriceSummary();
  }

  function parseWidgetMoney(value) {
    const match = String(value || '').replace(/,/g, '').match(/\$\s*(-?\d+(?:\.\d+)?)/);
    return match ? Number(match[1]) : null;
  }

  function rowForWidgetLabel(label) {
    let row = label?.closest?.('li, tr, [role="row"]') || label?.parentElement;
    for (let depth = 0; row && depth < 5; depth += 1) {
      const text = String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
      if (/\$\s*\d/.test(text) && text.length <= 180) return row;
      row = row.parentElement;
    }
    return null;
  }

  function moneyElementInRow(row) {
    if (!row) return null;
    return [row, ...row.querySelectorAll('*')].find((element) => /^\$\s*[\d,.]+$/.test(directWidgetText(element)));
  }

  function labeledWidgetMoney(elements, pattern) {
    const label = elements.find((element) => (
      pattern.test(directWidgetText(element))
      && !element.closest('[data-eastcord-eco-fee-summary]')
    ));
    const row = rowForWidgetLabel(label);
    const money = moneyElementInRow(row);
    return { money, amount: money ? parseWidgetMoney(directWidgetText(money)) : null };
  }

  function writeWidgetMoney(entry, amount) {
    if (!entry?.money || !Number.isFinite(amount)) return;
    entry.money.textContent = `$${Math.max(0, amount).toFixed(2)}`;
  }

  function applyFixedEcoFee() {
    const root = document.getElementById('tireconnect');
    if (!root) return;
    const elements = collectWidgetElements(root);
    const labels = elements.filter((element) => /^tire eco fee$/i.test(directWidgetText(element)));
    if (!labels.length) return;
    const sourceLabel = labels.find((label) => !label.closest('[data-eastcord-eco-fee-summary]'));
    const sourceMoney = moneyElementInRow(rowForWidgetLabel(sourceLabel));
    const oldFee = sourceMoney ? parseWidgetMoney(directWidgetText(sourceMoney)) : null;
    const tireTotal = labeledWidgetMoney(elements, /^tire total$/i);
    const subtotal = labeledWidgetMoney(elements, /^sub-?total$/i);
    const taxes = labeledWidgetMoney(elements, /^taxes?$/i);
    const charges = [
      labeledWidgetMoney(elements, /^total price$/i),
      labeledWidgetMoney(elements, /^payment due$/i),
      labeledWidgetMoney(elements, /^total$/i),
    ];
    labels.forEach((label) => {
      const money = moneyElementInRow(rowForWidgetLabel(label));
      if (money && directWidgetText(money) !== '$6.00') money.textContent = '$6.00';
    });
    if (oldFee == null || Math.abs(oldFee - 6) < 0.001) return;
    if (root.dataset.eastcordEcoBase === String(oldFee)) return;
    root.dataset.eastcordEcoBase = String(oldFee);
    const delta = Math.round((oldFee - 6) * 100) / 100;
    const subtotalIncludesFee = tireTotal.amount != null
      && subtotal.amount != null
      && Math.abs(subtotal.amount - (tireTotal.amount + oldFee)) < 0.06;
    if (subtotalIncludesFee) {
      writeWidgetMoney(subtotal, Math.round((subtotal.amount - delta) * 100) / 100);
      if (taxes.amount != null) {
        writeWidgetMoney(taxes, Math.round((taxes.amount - delta * 0.13) * 100) / 100);
      }
      charges.forEach((entry) => {
        if (entry.amount == null) return;
        writeWidgetMoney(entry, Math.round((entry.amount - delta * 1.13) * 100) / 100);
      });
      return;
    }
    charges.forEach((entry) => {
      if (entry.amount == null || subtotal.amount == null) return;
      if (Math.abs(entry.amount - (subtotal.amount + oldFee)) > 0.06) return;
      writeWidgetMoney(entry, Math.round((entry.amount - delta) * 100) / 100);
    });
  }

  function cleanServiceName(value) {
    return String(value || '')
      .replace(/[\uE000-\uF8FF]/g, '')
      .replace(/\$\s*[\d,.]+/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function isOffRimServiceName(name) {
    if (/storage|warranty|protection|road hazard|alignment/i.test(name)) return false;
    return /off[-\s]?rim|\binstall|\bmount|\bappointment|\blabor/i.test(name);
  }

  function requiredServiceSourceRows() {
    const elements = collectWidgetElements(document.getElementById('tireconnect'));
    const heading = elements.find((element) => /^required services$/i.test(cleanServiceName(directWidgetText(element))));
    const group = heading?.closest?.('[data-tctid="required_services"]') || heading?.parentElement;
    return elements.filter((element) => {
      if (element.tagName !== 'TR') return false;
      if (element.closest('[data-eastcord-eco-fee-summary], [data-eastcord-install-summary]')) return false;
      const inRequired = element.closest('[data-tctid="required_services"]') || (group && group.contains(element));
      if (!inRequired) return false;
      const text = String(element.innerText || element.textContent || '').replace(/\s+/g, ' ').trim();
      return Boolean(text) && !/tire eco fee/i.test(text) && /\$\s*\d/.test(text);
    });
  }

  function summarySubtotalRow(elements) {
    const subtotalLabel = elements.find((element) => /^sub-?total$/i.test(directWidgetText(element)));
    let subtotalRow = subtotalLabel?.closest?.('li, tr, [role="row"]') || subtotalLabel?.parentElement;
    for (let depth = 0; subtotalRow && depth < 4; depth += 1) {
      const text = String(subtotalRow.innerText || subtotalRow.textContent || '').replace(/\s+/g, ' ').trim();
      if (/sub-?total/i.test(text) && /\$\s*\d/i.test(text) && text.length <= 160) return subtotalRow;
      subtotalRow = subtotalRow.parentElement;
    }
    return null;
  }

  function widgetQuoteQuantity() {
    const hashQty = decodeURIComponent(window.location.hash).match(/t_qty[^0-9]{0,4}(\d+)/i);
    if (hashQty) return Math.max(1, Number(hashQty[1]) || 1);
    const qtySelect = collectWidgetElements(document.getElementById('tireconnect'))
      .find((element) => element.tagName === 'SELECT' && element.options.length <= 10 && [...element.options].some((option) => option.value === '4'));
    return Math.max(1, Number(qtySelect?.value) || 1);
  }

  function widgetTireMerchandise(elements) {
    const labeled = labeledWidgetMoney(elements, /^tire total$/i).amount;
    if (labeled) return labeled;
    const perTire = widgetPlainText().match(/per tire:\s*\$\s*([\d,.]+)/i);
    if (!perTire) return null;
    return Math.round(Number(perTire[1].replace(/,/g, '')) * widgetQuoteQuantity() * 100) / 100;
  }

  function placeRequiredServicesInPriceSummary() {
    const root = document.getElementById('tireconnect');
    if (!root) return;
    const elements = collectWidgetElements(root);
    const subtotalRow = summarySubtotalRow(elements);
    if (!subtotalRow) return;
    const sources = requiredServiceSourceRows().map((row) => ({
      row,
      amount: parseWidgetMoney(row.textContent),
      name: cleanServiceName(row.querySelector('td')?.innerText || row.textContent),
    })).filter((item) => item.name && item.amount > 0);
    const showOffRim = selectedFulfillment() === 'Installation';
    sources.forEach(({ row, amount, name }) => {
      if (!name || !(amount > 0)) return;
      const key = name.toLowerCase();
      const offRim = isOffRimServiceName(name);
      let summaryRow = elements.find((element) => element.getAttribute?.('data-eastcord-install-summary') === key);
      if (!summaryRow) {
        summaryRow = subtotalRow.cloneNode(true);
        summaryRow.removeAttribute?.('id');
        summaryRow.querySelectorAll?.('[id]').forEach((element) => element.removeAttribute('id'));
        summaryRow.setAttribute('data-eastcord-install-summary', key);
        subtotalRow.parentElement.insertBefore(summaryRow, subtotalRow);
      }
      const summaryElements = [summaryRow, ...summaryRow.querySelectorAll('*')];
      const summaryLabel = summaryElements.find((element) => /^sub-?total$/i.test(directWidgetText(element)))
        || summaryElements.find((element) => directWidgetText(element) && !/^\$/.test(directWidgetText(element)));
      const summaryAmount = summaryElements.find((element) => /^\$\s*[\d,.]+$/.test(directWidgetText(element)));
      if (summaryLabel) summaryLabel.textContent = name;
      if (summaryAmount) summaryAmount.textContent = `$${amount.toFixed(2)}`;
      const showRow = !offRim || showOffRim;
      summaryRow.hidden = !showRow;
      summaryRow.setAttribute('aria-hidden', showRow ? 'false' : 'true');
      row.hidden = true;
      row.setAttribute('aria-hidden', 'true');
    });
    hideEmptyRequiredServices();
    const offRimAmount = Math.round(sources
      .filter((item) => isOffRimServiceName(item.name))
      .reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    const otherAmount = Math.round(sources
      .filter((item) => !isOffRimServiceName(item.name))
      .reduce((sum, item) => sum + item.amount, 0) * 100) / 100;
    if (otherAmount > 0) applyRequiredServiceDollars(root, otherAmount, 'other');
    if (offRimAmount > 0) applyRequiredServiceDollars(root, offRimAmount, 'install');
  }

  function hideEmptyRequiredServices() {
    const root = document.getElementById('tireconnect');
    if (!root) return;
    const elements = collectWidgetElements(root);
    const heading = elements.find((element) => /^required services$/i.test(cleanServiceName(directWidgetText(element))));
    const group = heading?.closest?.('[data-tctid="required_services"]');
    const rows = requiredServiceSourceRows();
    if (!rows.length) return;
    const visible = rows.some((row) => !row.hidden);
    if (group && group.id !== 'tireconnect') {
      group.hidden = !visible;
      group.setAttribute('aria-hidden', visible ? 'false' : 'true');
    }
    if (heading) heading.hidden = !visible;
  }

  function applyRequiredServiceDollars(root, amount, kind) {
    const fresh = collectWidgetElements(root);
    const subtotal = labeledWidgetMoney(fresh, /^sub-?total$/i);
    const taxes = labeledWidgetMoney(fresh, /^taxes?$/i);
    const charges = [
      labeledWidgetMoney(fresh, /^total\s*price:?$/i),
      labeledWidgetMoney(fresh, /^payment due$/i),
    ];
    if (subtotal.amount == null) return;
    const tire = widgetTireMerchandise(fresh);
    const qty = widgetQuoteQuantity();
    const shownEco = labeledWidgetMoney(fresh, /^tire\s*eco\s*fee:?$/i).amount || 0;
    const includedInSubtotal = tire != null && [shownEco, 6 * qty].some((eco) => (
      Math.abs(subtotal.amount - (tire + eco + amount)) < 0.25
    ));
    const addedKey = kind === 'install' ? 'eastcordInstallAdded' : 'eastcordOtherAdded';
    const baseKey = kind === 'install' ? 'eastcordInstallBase' : 'eastcordOtherBase';
    const appliedAmount = Number(root.dataset[addedKey]);
    const appliedBase = Number(root.dataset[baseKey]);
    const alreadyApplied = appliedAmount === amount
      && Number.isFinite(appliedBase)
      && Math.abs(subtotal.amount - (appliedBase + amount)) < 0.08;
    const removable = kind === 'install';
    const excludedAmount = Number(root.dataset.eastcordInstallExcluded);
    const excludedBase = Number(root.dataset.eastcordInstallExcludedBase);
    const alreadyExcluded = removable
      && excludedAmount === amount
      && Number.isFinite(excludedBase)
      && Math.abs(subtotal.amount - excludedBase) < 0.08;
    const wantService = !removable || selectedFulfillment() === 'Installation';
    if (removable && installServiceCheckbox()) {
      if (installServiceCheckbox().checked) root.dataset.eastcordInstallAdded = String(amount);
      else delete root.dataset.eastcordInstallAdded;
      delete root.dataset.eastcordInstallBase;
      delete root.dataset.eastcordInstallExcluded;
      delete root.dataset.eastcordInstallExcludedBase;
      return;
    }
    if (!wantService) {
      if (!(includedInSubtotal || alreadyApplied) || alreadyExcluded) {
        delete root.dataset.eastcordInstallAdded;
        delete root.dataset.eastcordInstallBase;
        return;
      }
      const reduced = Math.round((subtotal.amount - amount) * 100) / 100;
      writeWidgetMoney(subtotal, reduced);
      if (taxes.amount != null) writeWidgetMoney(taxes, Math.round((taxes.amount - amount * 0.13) * 100) / 100);
      charges.forEach((entry) => {
        if (entry.amount == null) return;
        writeWidgetMoney(entry, Math.round((entry.amount - amount * 1.13) * 100) / 100);
      });
      delete root.dataset.eastcordInstallAdded;
      delete root.dataset.eastcordInstallBase;
      root.dataset.eastcordInstallExcluded = String(amount);
      root.dataset.eastcordInstallExcludedBase = String(reduced);
      return;
    }
    if (includedInSubtotal || alreadyApplied) {
      root.dataset[addedKey] = String(amount);
      if (removable) {
        delete root.dataset.eastcordInstallExcluded;
        delete root.dataset.eastcordInstallExcludedBase;
      }
      return;
    }
    writeWidgetMoney(subtotal, Math.round((subtotal.amount + amount) * 100) / 100);
    if (taxes.amount != null) writeWidgetMoney(taxes, Math.round((taxes.amount + amount * 0.13) * 100) / 100);
    charges.forEach((entry) => {
      if (entry.amount == null) return;
      writeWidgetMoney(entry, Math.round((entry.amount + amount * 1.13) * 100) / 100);
    });
    root.dataset[baseKey] = String(subtotal.amount);
    root.dataset[addedKey] = String(amount);
    if (removable) {
      delete root.dataset.eastcordInstallExcluded;
      delete root.dataset.eastcordInstallExcludedBase;
    }
  }

  function onWidgetDomChanged() {
    syncSummaryLayout();
    clearQuoteForWidgetSearch();
    relabelWidgetButtons();
    moveDisplayedEcoFeeToPriceSummary();
    revealNativeOrderButton();
    ensureSummaryOrderButton();
    syncSummaryOrderPlacement();
    bindInstallOrderBlock();
    bindNativeOrderFallback();
    highlightSelectedWidgetTires();
    syncDemoOrderButton();
    refreshScrapedBrand();
    watchWidgetOrderConfirmation();
    syncCheckoutLoginWall();
    bindWidgetCustomerListener();
    readWidgetCustomerFields();
    advanceOrderDetailsToCard();
    if (fulfillmentChosenByUser) syncInstallService();
    else followWidgetInstallSwitch();
    refreshShopPriceSummary();
  }

  function isLocalCheckoutOpen() {
    const overlay = document.getElementById('eastcord-widget-checkout');
    return Boolean(overlay && !overlay.hidden);
  }

  function isNativeOrderAction(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.id === 'eastcord-widget-order' || el.id === 'eastcord-native-order' || el.hasAttribute?.('data-new-tire-demo-order')) return false;
    const text = widgetButtonLabel(el);
    if (!/^(order|order now|continue)$/i.test(text)) return false;
    return ![...el.children].some((child) => /^(order|order now|continue)$/i.test(widgetButtonLabel(child)));
  }

  function unhideWidgetNode(node) {
    if (!node || node.id === 'tireconnect') return;
    node.removeAttribute?.('data-eastcord-hide-field');
    node.removeAttribute?.('hidden');
    if (node.hidden) node.hidden = false;
    if (node.style) {
      node.style.removeProperty('display');
      node.style.removeProperty('visibility');
      node.style.removeProperty('opacity');
    }
    if (node.classList) {
      [...node.classList].forEach((name) => {
        if (/^(ignore|hidden|hide|invisible|is-hidden|d-none)$/i.test(name)) {
          node.classList.remove(name);
        }
      });
    }
  }

  function ensureWidgetOrderCss(root = document.getElementById('tireconnect')) {
    const docs = new Set([document]);
    collectWidgetElements(root).forEach((el) => {
      if (el.tagName !== 'IFRAME') return;
      try {
        if (el.contentDocument) docs.add(el.contentDocument);
      } catch (error) {
        /* cross-origin */
      }
    });
    docs.forEach((doc) => {
      if (!doc?.head || doc.getElementById('eastcord-show-native-order')) return;
      const style = doc.createElement('style');
      style.id = 'eastcord-show-native-order';
      style.textContent = [
        '[data-eastcord-order-held="true"]{display:none!important;visibility:hidden!important;pointer-events:none!important}',
        '[data-eastcord-omit="true"]{display:none!important}',
        '[data-eastcord-hide-field="true"]{display:revert!important;visibility:visible!important;opacity:1!important}',
        '[data-eastcord-tire-card="true"],.eastcord-tire-card-selected{',
        'border:4px solid #df1f2d!important;',
        'outline:4px solid #df1f2d!important;',
        'outline-offset:2px!important;',
        'box-shadow:0 0 0 6px rgba(223,31,45,.22)!important;',
        'background-color:#fff5f5!important;',
        'border-radius:12px!important;',
        '}',
      ].join('');
      doc.head.appendChild(style);
    });
  }

  function revealNativeOrderButton() {
    ensureWidgetOrderCss();
    if (isWidgetSummaryPage() || isWidgetCheckoutPage()) return;
    const nodes = collectWidgetElements(document.getElementById('tireconnect')).filter(isNativeOrderAction);
    logFlow('widget.revealOrder', { summary: isWidgetSummaryPage(), count: nodes.length });
    nodes.forEach((el) => {
      let node = el;
      for (let i = 0; i < 6 && node && node.id !== 'tireconnect'; i += 1) {
        unhideWidgetNode(node);
        node = node.parentElement;
      }
    });
  }

  function summaryActionButton(label) {
    return collectWidgetElements(document.getElementById('tireconnect')).find((el) => (
      el.nodeType === 1 && label.test(widgetButtonLabel(el))
    ));
  }

  function visibleNativeOrderButtons() {
    return collectWidgetElements(document.getElementById('tireconnect')).filter((el) => (
      isNativeOrderAction(el) && isElementVisible(el)
    ));
  }

  function nativeOrderControls() {
    return collectWidgetElements(document.getElementById('tireconnect')).filter((el) => (
      isNativeOrderAction(el) || el.id === 'eastcord-native-order'
    ));
  }

  function widgetStore() {
    const root = document.getElementById('tireconnect');
    if (!root) return null;
    const key = Object.keys(root).find((name) => name.startsWith('__reactContainer') || name.startsWith('__reactFiber'));
    const seen = new Set();
    const stack = [key ? root[key] : null];
    while (stack.length) {
      const current = stack.pop();
      if (!current || seen.has(current)) continue;
      seen.add(current);
      const props = current.memoizedProps || current.pendingProps;
      const value = props?.value;
      if (value && typeof value.dispatch === 'function' && typeof value.getState === 'function') return value;
      if (value?.store?.dispatch && value.store.getState) return value.store;
      if (props?.store?.dispatch && props.store.getState) return props.store;
      if (current.child) stack.push(current.child);
      if (current.sibling) stack.push(current.sibling);
    }
    return null;
  }

  function openWidgetCheckoutPage() {
    const store = widgetStore();
    if (!store) return false;
    const page = store.getState()?.page?.page;
    if (page === 'payment') return true;
    if (page !== 'checkout') store.dispatch({ type: 'page/showPage', payload: 'checkout' });
    return true;
  }

  function reopenWidgetCheckout() {
    const store = widgetStore();
    if (!store) return false;
    store.dispatch({ type: 'page/showPage', payload: 'summary' });
    window.setTimeout(() => {
      if (store.getState()?.page?.page !== 'payment') {
        store.dispatch({ type: 'page/showPage', payload: 'checkout' });
      }
    }, 400);
    return true;
  }

  function openWidgetOrder() {
    pushCardCustomerIntoWidget();
    const summary = readSummaryCustomer();
    if (summary.ok && summary.customer?.email) fillWidgetOrderFields(summary.customer);
    const native = nativeOrderControls()[0] || visibleNativeOrderButtons()[0];
    allowWidgetOrderClick = true;
    try {
      if (native) {
        native.click();
        return true;
      }
      if (openWidgetCheckoutPage()) return true;
      return startWidgetCheckout();
    } finally {
      allowWidgetOrderClick = false;
    }
  }

  function startWidgetCheckout() {
    const api = widgetApi || window.TCWidget;
    const names = ['startEcommerceOrder', 'startOrder', 'placeOrder', 'openCheckout', 'goToCheckout'];
    for (const name of names) {
      if (typeof api?.[name] !== 'function') continue;
      logFlow('widget.checkoutMethod', name);
      api[name]();
      return true;
    }
    return clickWidgetCheckoutCta();
  }

  function handleSummaryOrderClick(event) {
    event?.preventDefault?.();
    logFlow('checkout.summaryOrderClick');
    const prepared = prepareWidgetPayment();
    if (prepared === 'blocked') return;
    if (prepared === 'passthrough') {
      const gate = memberGate();
      if (!gate.ok) {
        if (isDemoOrderEnabled()) {
          openInstallationFromWidget();
          return;
        }
        setFulfillmentMessage(gate.message, true);
        syncFulfillmentUi();
        scrollToFulfillment();
        return;
      }
      pushCustomerIntoWidget();
    }
    const native = visibleNativeOrderButtons()[0];
    if (native) clickClickable(native);
    else startWidgetCheckout();
    window.setTimeout(() => {
      if (skipOrderDetails) {
        advanceOrderDetailsToCard();
        return;
      }
      beginOrderDetailsSkip();
    }, 700);
  }

  function bindNativeOrderFallback() {
    collectWidgetElements(document.getElementById('tireconnect')).filter(isNativeOrderAction).forEach((el) => {
      if (el.dataset.eastcordOrderBound === 'true') return;
      el.dataset.eastcordOrderBound = 'true';
      el.addEventListener('click', () => {
        logFlow('checkout.nativeOrderClick');
        window.setTimeout(beginOrderDetailsSkip, 400);
      });
    });
  }

  function checkoutOverlay() {
    return document.getElementById('eastcord-widget-checkout');
  }

  function fillCheckoutSummary() {
    const box = document.querySelector('[data-eastcord-checkout-summary]');
    if (!box) return;
    const tire = selectedQuote?.tires?.[0] || {};
    const qty = Math.max(1, Number(tire.qty) || 1);
    const unit = Number(tire.price) || 0;
    const totals = totalsFromWidget();
    const subtotal = totals.subtotal || unit * qty;
    const tax = totals.tax || Math.round(subtotal * 0.13 * 100) / 100;
    const total = totals.total || Math.round((subtotal + tax) * 100) / 100;
    box.innerHTML = [
      ['Tire', [tire.brand, tire.model, tire.size].filter(Boolean).join(' ') || 'Selected tire'],
      ['Quantity', String(qty)],
      ['Sub-total', money(subtotal) || '—'],
      ['Taxes', money(tax) || '—'],
      ['Total', money(total) || '—'],
    ].map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('');
  }

  function openLocalWidgetCheckout() {
    if (!isDemoOrderEnabled()) return;
    const overlay = checkoutOverlay();
    if (!overlay) return;
    logFlow('checkout.localOverlay.open');
    highlightHoldUntil = 0;
    hideHighlightOverlay({ clearHold: true });
    fillCheckoutSummary();
    const guestFields = overlay.querySelector('[data-guest-checkout-fields]');
    if (guestFields) guestFields.hidden = Boolean(currentProfile);
    overlay.hidden = false;
    overlay.scrollTop = 0;
    (guestFields && !guestFields.hidden ? guestFields.querySelector('[data-guest-name]') : overlay.querySelector('[name="card"]'))?.focus();
  }

  function closeLocalWidgetCheckout() {
    const overlay = checkoutOverlay();
    if (overlay) overlay.hidden = true;
  }

  function bindLocalWidgetCheckout() {
    const overlay = checkoutOverlay();
    if (!overlay || overlay.dataset.bound === 'true') return;
    overlay.dataset.bound = 'true';
    overlay.querySelector('[data-eastcord-checkout-back]')?.addEventListener('click', closeLocalWidgetCheckout);
    overlay.querySelector('[data-eastcord-checkout-gpay]')?.addEventListener('click', () => {
      payLocalWidgetCheckout('gpay');
    });
    overlay.querySelector('[data-eastcord-checkout-form]')?.addEventListener('submit', (event) => {
      event.preventDefault();
      payLocalWidgetCheckout('card');
    });
    overlay.querySelector('[name="card"]')?.addEventListener('input', (event) => {
      const digits = String(event.target.value || '').replace(/\D/g, '').slice(0, 16);
      event.target.value = digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
    });
    overlay.querySelector('[name="expiry"]')?.addEventListener('input', (event) => {
      const digits = String(event.target.value || '').replace(/\D/g, '').slice(0, 4);
      event.target.value = digits.length > 2 ? `${digits.slice(0, 2)} / ${digits.slice(2)}` : digits;
    });
  }

  async function payLocalWidgetCheckout(method) {
    logFlow('checkout.localPay', method);
    if (!isDemoOrderEnabled()) return;
    if (!currentProfile) {
      const guest = readGuestCustomer(document.querySelector('[data-eastcord-checkout-form]') || document);
      if (!guest.ok) {
        setFulfillmentMessage(guest.message, true);
        return;
      }
      guestCustomer = guest.customer;
      guestCheckoutReady = true;
    }
    const gate = memberGate();
    if (!gate.ok) {
      setFulfillmentMessage(gate.message, true);
      syncFulfillmentUi();
      scrollToFulfillment();
      return;
    }
    if (!hasCapturedTire()) {
      setFulfillmentMessage('Select a tire in the search first, then place the order.', true);
      return;
    }
    const form = document.querySelector('[data-eastcord-checkout-form]');
    const card = String(form?.elements?.namedItem('card')?.value || '').replace(/\s+/g, '');
    if (method === 'card' && !/^\d{13,19}$/.test(card)) {
      setFulfillmentMessage('Enter a test card number, such as 4242 4242 4242 4242.', true);
      return;
    }
    const totals = totalsFromWidget();
    const tire = selectedQuote?.tires?.[0] || {};
    const qty = Math.max(1, Number(tire.qty) || 1);
    const unit = Number(tire.price) || 0;
    const subtotal = totals.subtotal || Math.round(unit * qty * 100) / 100;
    const tax = totals.tax || Math.round(subtotal * 0.13 * 100) / 100;
    const total = totals.total || Math.round((subtotal + tax) * 100) / 100;
    const payload = mockSubmittedOrderPayload({
      order_number: `widget-test-${Date.now()}`,
      subtotal,
      total_tax: tax,
      total_price: total,
      notes_extra: method === 'gpay' ? 'Local widget test: G Pay' : `Local widget test card ending ${card.slice(-4)}`,
    });
    const payBtn = form?.querySelector('[type="submit"]');
    if (payBtn) {
      payBtn.disabled = true;
      payBtn.textContent = 'PLACING ORDER...';
    }
    try {
      const result = await handleWidgetOrderComplete({
        ...payload,
        status: 'submitted',
      }, 'widget-checkout');
      logFlow('checkout.localPay.done', result);
      if (result?.saved) closeLocalWidgetCheckout();
    } finally {
      if (payBtn) {
        payBtn.disabled = false;
        payBtn.textContent = 'PLACE YOUR ORDER';
      }
    }
  }

  function ensureSummaryOrderButton() {
    document.getElementById('eastcord-native-order')?.remove();
  }

  function isSelectCtaText(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    return isOutTheDoorLabel(text) || /add to cart|place order|select tire|view details/i.test(text);
  }

  function collectWidgetElements(root, list = []) {
    if (!root) return list;
    if (root.nodeType === 1) list.push(root);
    if (root.shadowRoot) collectWidgetElements(root.shadowRoot, list);
    if (root.tagName === 'IFRAME') {
      try {
        if (root.contentDocument?.body) collectWidgetElements(root.contentDocument.body, list);
      } catch (error) {
        /* cross-origin */
      }
    }
    if (root.querySelectorAll) {
      root.querySelectorAll('*').forEach((el) => {
        list.push(el);
        if (el.shadowRoot) collectWidgetElements(el.shadowRoot, list);
        if (el.tagName === 'IFRAME') {
          try {
            if (el.contentDocument?.body) collectWidgetElements(el.contentDocument.body, list);
          } catch (error) {
            /* cross-origin */
          }
        }
      });
    }
    return list;
  }

  function findSelectButtons(root) {
    return collectWidgetElements(root).filter((el) => {
      if (el.nodeType !== 1) return false;
      if (!isSelectCtaText(el.textContent) && !isSelectCtaText(el.value)) return false;
      return ![...el.children].some((child) => isSelectCtaText(child.textContent) || isSelectCtaText(child.value));
    });
  }

  function cardMatchesTire(card, tire) {
    const text = String(card.innerText || '');
    const hay = `${text}\n${collectBrandHaystack(card)}`;
    const compact = `${text}${hay}`.replace(/\s+/g, '').toLowerCase();
    const sizeKey = String(tire.size || '').match(/(\d{3}\s*\/\s*\d{2}\s*R\s*\d{2})/i)?.[1]?.replace(/\s+/g, '').toLowerCase();
    if (!sizeKey || !compact.includes(sizeKey)) return false;
    const model = String(tire.model || '').replace(/\s+/g, ' ').trim();
    if (model.length >= 3) {
      const modelEscaped = model.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      if (new RegExp(modelEscaped, 'i').test(hay)) return true;
    }
    const brand = sanitizeBrand(tire.brand || '');
    if (!brand || brand.length < 3) return true;
    const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
    return new RegExp(`(?:^|[^A-Za-z])${escaped}(?:$|[^A-Za-z])`, 'i').test(hay);
  }

  function isFullTireCard(el) {
    if (!el || el.nodeType !== 1) return false;
    const text = String(el.innerText || '').replace(/\s+/g, ' ').toLowerCase();
    const ctaCount = (text.match(/add to cart|place order|see out|select tire|view details/i) || []).length;
    if (ctaCount < 1 || ctaCount > 4) return false;
    if (!/\d{3}\s*\/\s*\d{2}\s*r\s*\d{2}/.test(text)) return false;
    return /per tire|\$[\d,.]+\.\d{2}/.test(text);
  }

  function brandFromElement(node) {
    if (!node) return '';
    const text = String(node.innerText || '');
    const hay = `${text}\n${collectBrandHaystack(node)}`;
    return headingBrandFrom(text) || knownBrandIn(text) || brandFromLogoHint(hay);
  }

  function qtyFromCard(card) {
    if (!card) return 0;
    const nodes = collectWidgetElements(card);
    for (const el of nodes) {
      if (!el || el.nodeType !== 1) continue;
      const label = `${el.name || ''} ${el.id || ''} ${el.getAttribute?.('aria-label') || ''} ${el.className || ''}`;
      const isQtyControl = el.tagName === 'SELECT'
        || (el.tagName === 'INPUT' && (el.type === 'number' || /qty|quantity/i.test(label)));
      if (!isQtyControl) continue;
      const selectedText = String(el.selectedOptions?.[0]?.textContent || el.value || el.getAttribute?.('aria-valuenow') || '');
      const qty = Math.abs(Number(selectedText.match(/-?\d{1,2}/)?.[0] || selectedText));
      if (qty >= 1 && qty <= 8) return qty;
    }
    return scrapeQty(card.innerText);
  }

  function qtyFromSummaryControl() {
    const root = document.getElementById('tireconnect');
    const controls = collectWidgetElements(root).filter((el) => {
      if (!el || !isVisibleWidgetElement(el)) return false;
      const label = `${el.name || ''} ${el.id || ''} ${el.getAttribute?.('aria-label') || ''} ${el.className || ''}`;
      if (el.tagName === 'INPUT') return el.type === 'number' || /qty|quantity/i.test(label);
      if (el.tagName !== 'SELECT') return false;
      const optionNumbers = [...(el.options || [])]
        .map((option) => Math.abs(Number(String(option.textContent || option.value).match(/-?\d{1,2}/)?.[0])))
        .filter(Number.isFinite);
      const nearby = String(el.parentElement?.parentElement?.innerText || el.parentElement?.innerText || '');
      return /qty|quantity/i.test(`${label} ${nearby}`)
        || (optionNumbers.length >= 2 && optionNumbers.every((value) => value >= 1 && value <= 8));
    });
    for (const control of controls) {
      const raw = String(
        control.selectedOptions?.[0]?.textContent
        || control.value
        || control.getAttribute?.('aria-valuenow')
        || '',
      );
      const qty = Math.abs(Number(raw.match(/-?\d{1,2}/)?.[0] || raw));
      if (qty >= 1 && qty <= 8) return qty;
    }
    return 0;
  }

  function quoteFromCard(card) {
    if (!card) return null;
    const text = String(card.innerText || '');
    const size = tireSizeValue(text);
    const skip = /add to compare|size:|warranty|qty|per tire|add to cart|place order|specs|features|performance|all season|all weather|summer|winter|n\/a|km|see out|filter results/i;
    const hay = `${text}\n${collectBrandHaystack(card)}`;
    const part = String(text.match(/\b(?:part(?:\s*#| number)?|sku)[:\s]*([A-Za-z0-9-]{3,})/i)?.[1] || '').trim();
    const brand = headingBrandFrom(text)
      || brandFromElement(card)
      || brandFromLogoHint(hay)
      || brandFromCache(hay, size, part)
      || brandFromModelHint(text)
      || String(text).split(/\n/).map((line) => cleanTireField(line)).find((line) => (
        line
        && looksLikeBrand(line)
        && !skip.test(line)
        && !tireSizeValue(line)
        && !/\$/.test(line)
        && line.length >= 2
        && line.length <= 32
        && /[A-Za-z]/.test(line)
      )) || '';
    const qty = qtyFromCard(card) || scrapeQty(text);
    const price = scrapeUnitPrice(text) || Number(String(text.match(/\$([\d,.]+)/)?.[1] || '').replace(/,/g, '')) || 0;
    if (!brand && !size) return null;
    return {
      tires: [{ brand: sanitizeBrand(brand), model: '', size, qty, price, partNumber: '' }],
      vehicle: {},
      hash: window.location.hash || '',
    };
  }

  function visualCardFrom(node) {
    const root = document.getElementById('tireconnect');
    let el = node && node.nodeType === 1 ? node : node?.parentElement;
    while (el && el !== document.body) {
      if (isFullTireCard(el)) return el;
      if (el === root) break;
      el = el.parentElement || el.getRootNode?.()?.host;
    }
    el = node && node.nodeType === 1 ? node : node?.parentElement;
    let fallback = node;
    while (el && el !== document.body) {
      if (el.getBoundingClientRect) {
        const rect = el.getBoundingClientRect();
        if (rect.width >= 200 && rect.height >= 280 && rect.height <= 1800 && rect.width <= 1200) {
          fallback = el;
        }
      }
      if (el === root) break;
      el = el.parentElement || el.getRootNode?.()?.host;
    }
    return fallback;
  }

  function applyCardHighlightStyles(card) {
    if (!card || card.id === 'tireconnect') return;
    card.setAttribute('data-eastcord-tire-card', 'true');
    card.classList?.add('eastcord-tire-card-selected');
    card.style.setProperty('border', '4px solid #df1f2d', 'important');
    card.style.setProperty('outline', '4px solid #df1f2d', 'important');
    card.style.setProperty('outline-offset', '2px', 'important');
    card.style.setProperty('box-shadow', '0 0 0 6px rgba(223, 31, 45, 0.22)', 'important');
    card.style.setProperty('background-color', '#fff5f5', 'important');
    card.style.setProperty('border-radius', '12px', 'important');
  }

  function clearCardHighlightStyles(card) {
    if (!card) return;
    card.removeAttribute('data-eastcord-tire-card');
    card.classList?.remove('eastcord-tire-card-selected');
    ['border', 'box-shadow', 'background-color', 'outline', 'outline-offset', 'border-radius'].forEach((prop) => {
      card.style.removeProperty(prop);
    });
  }

  function isHighlightableCard(card) {
    if (!card?.isConnected || card.id === 'tireconnect') return false;
    if (!isFullTireCard(card)) return false;
    const rect = card.getBoundingClientRect();
    const root = document.getElementById('tireconnect');
    const rootRect = root?.getBoundingClientRect?.();
    if (rect.width < 100 || rect.height < 100) return false;
    if (rect.width > 620 || rect.height > 900) return false;
    if (rootRect && (rect.width > rootRect.width * 0.85 || rect.height > rootRect.height * 0.9)) return false;
    return true;
  }

  function isVisibleWidgetElement(el) {
    if (!el?.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return false;
    try {
      const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
      return style?.display !== 'none' && style?.visibility !== 'hidden' && Number(style?.opacity ?? 1) !== 0;
    } catch (error) {
      return true;
    }
  }

  function isWidgetModalOpen() {
    const root = document.getElementById('tireconnect');
    return collectWidgetElements(root).some((el) => {
      if (!isVisibleWidgetElement(el)) return false;
      if (el.matches?.('dialog[open], [role="dialog"], [aria-modal="true"]')) return true;
      const className = String(el.className || '');
      return /(?:^|[\s_-])modal(?:$|[\s_-])|lightbox|image[_-]?(?:modal|popup)|modal[_-]?(?:open|active|show)|(?:open|active|show)[_-]?modal/i.test(className);
    });
  }

  function rememberWidgetPointer(clientX, clientY) {
    const frame = document.querySelector('#tireconnect iframe');
    const root = document.getElementById('tireconnect');
    const bounds = (frame || root)?.getBoundingClientRect?.();
    if (!bounds) return;
    if (clientX < bounds.left || clientX > bounds.right || clientY < bounds.top || clientY > bounds.bottom) return;
    const width = Math.min(340, Math.max(200, bounds.width * 0.44));
    const height = Math.min(440, Math.max(240, bounds.height * 0.36));
    const left = Math.min(Math.max(bounds.left + 8, clientX - (width / 2)), bounds.right - width - 8);
    const top = Math.min(Math.max(bounds.top + 8, clientY - (height / 3)), bounds.bottom - height - 8);
    lastWidgetPointerRect = { left, top, width, height };
  }

  function placeHighlightRect(rect) {
    if (!rect || rect.width < 80 || rect.height < 80) return false;
    const overlay = ensureHighlightOverlay();
    lastHighlightRect = { ...rect };
    overlay.hidden = false;
    overlay.style.left = `${Math.round(rect.left - 4)}px`;
    overlay.style.top = `${Math.round(rect.top - 4)}px`;
    overlay.style.width = `${Math.round(rect.width + 8)}px`;
    overlay.style.height = `${Math.round(rect.height + 8)}px`;
    return true;
  }

  function showTireHighlight(card) {
    if (card && isHighlightableCard(card)) {
      placeHighlightOverlay(card);
      return true;
    }
    if (lastWidgetPointerRect) return placeHighlightRect(lastWidgetPointerRect);
    return false;
  }

  function selectionCtaFromClickPath(path) {
    for (const node of path) {
      if (!node || node.nodeType !== 1) continue;
      if (!node.matches?.('button, a, [role="button"], input[type="button"], input[type="submit"]')) continue;
      if (isSelectCtaText(node.textContent || node.value)) return node;
    }
    return null;
  }

  function scheduleHighlightRefresh() {
    holdTireHighlight();
    [0, 50, 150, 400, 900, 1600, 2800].forEach((delay) => {
      window.setTimeout(highlightSelectedWidgetTires, delay);
    });
  }

  function ensureHighlightOverlay() {
    let overlay = document.getElementById('eastcord-tire-highlight');
    if (overlay) return overlay;
    overlay = document.createElement('div');
    overlay.id = 'eastcord-tire-highlight';
    overlay.setAttribute('aria-hidden', 'true');
    document.body.appendChild(overlay);
    return overlay;
  }

  function hideHighlightOverlay({ clearHold = false } = {}) {
    window.clearInterval(highlightPulseTimer);
    if (clearHold) {
      highlightHoldUntil = 0;
      lastWidgetPointerRect = null;
      highlightedCard = null;
      lastHighlightRect = null;
    }
    const overlay = document.getElementById('eastcord-tire-highlight');
    if (overlay) overlay.hidden = true;
    const root = document.getElementById('tireconnect');
    if (!clearHold) return;
    collectWidgetElements(root).forEach((el) => {
      if (el.nodeType !== 1) return;
      if (el.getAttribute?.('data-eastcord-tire-card') === 'true' || el.classList?.contains('eastcord-tire-card-selected')) {
        clearCardHighlightStyles(el);
      }
    });
  }

  function placeHighlightOverlay(card) {
    const overlay = ensureHighlightOverlay();
    if (!isHighlightableCard(card)) {
      overlay.hidden = true;
      return;
    }
    const rect = card.getBoundingClientRect();
    highlightedCard = card;
    lastClickedCard = card;
    applyCardHighlightStyles(card);
    lastHighlightRect = {
      left: rect.left,
      top: rect.top,
      width: rect.width,
      height: rect.height,
    };
    overlay.hidden = false;
    overlay.style.left = `${Math.round(rect.left - 4)}px`;
    overlay.style.top = `${Math.round(rect.top - 4)}px`;
    overlay.style.width = `${Math.round(rect.width + 8)}px`;
    overlay.style.height = `${Math.round(rect.height + 8)}px`;
  }

  function findMatchingCards() {
    const root = document.getElementById('tireconnect');
    if (!root || !hasCapturedTire()) return [];
    const seen = new Set();
    const matches = [];
    const remember = (card) => {
      if (!card || seen.has(card)) return;
      if (!selectedQuote.tires.some((tire) => cardMatchesTire(card, tire))) return;
      seen.add(card);
      matches.push(card);
    };
    findSelectButtons(root).forEach((button) => remember(visualCardFrom(button)));
    collectWidgetElements(root).forEach((el) => {
      if (isFullTireCard(el)) remember(el);
    });
    const clicked = lastClickedCard?.isConnected ? visualCardFrom(lastClickedCard) : null;
    if (clicked && (matches.includes(clicked) || selectedQuote.tires.some((tire) => cardMatchesTire(clicked, tire)))) {
      return [clicked];
    }
    if (!matches.length) return [];
    const smallest = matches.slice().sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return (ar.width * ar.height) - (br.width * br.height);
    })[0];
    return smallest ? [smallest] : [];
  }

  function holdTireHighlight() {
    highlightHoldUntil = Date.now() + 12000;
    window.clearInterval(highlightPulseTimer);
    let ticks = 0;
    highlightPulseTimer = window.setInterval(() => {
      highlightSelectedWidgetTires();
      ticks += 1;
      if (ticks >= 24) window.clearInterval(highlightPulseTimer);
    }, 400);
  }

  function isWidgetResultsPage() {
    const root = document.getElementById('tireconnect');
    return collectWidgetElements(root).some((el) => isFullTireCard(el));
  }

  function highlightSelectedWidgetTires() {
    syncSummaryLayout();
    if (isWidgetModalOpen()) {
      hideHighlightOverlay();
      return;
    }
    if (isLocalCheckoutOpen() || isWidgetCheckoutPage() || isWidgetSummaryPage()) {
      hideHighlightOverlay({ clearHold: true });
      return;
    }
    const holding = Date.now() < highlightHoldUntil;
    if (!isWidgetResultsPage()) {
      const heldCard = lastClickedCard?.isConnected ? (visualCardFrom(lastClickedCard) || lastClickedCard) : null;
      if (holding && showTireHighlight(heldCard)) return;
      if (!holding) hideHighlightOverlay({ clearHold: true });
      return;
    }
    let matches = findMatchingCards().filter(isHighlightableCard);
    if (!matches.length && isHighlightableCard(lastClickedCard)) {
      matches = [visualCardFrom(lastClickedCard) || lastClickedCard].filter(isHighlightableCard);
    }
    const root = document.getElementById('tireconnect');
    collectWidgetElements(root).forEach((el) => {
      if (el.nodeType !== 1) return;
      if (el.getAttribute?.('data-eastcord-tire-card') === 'true' && !matches.includes(el)) {
        clearCardHighlightStyles(el);
      }
    });
    if (!matches.length) {
      const heldCard = lastClickedCard?.isConnected ? (visualCardFrom(lastClickedCard) || lastClickedCard) : null;
      if (holding && showTireHighlight(heldCard)) return;
      if (!holding) hideHighlightOverlay({ clearHold: true });
      return;
    }
    const visible = matches.find((card) => {
      const rect = card.getBoundingClientRect();
      return rect.bottom > 90 && rect.top < window.innerHeight - 20;
    }) || matches[0];
    lastClickedCard = visible;
    placeHighlightOverlay(visible);
  }

  function bindWidgetHighlightClicks() {
    if (document.body.dataset.eastcordHighlightBound === 'true') return;
    document.body.dataset.eastcordHighlightBound = 'true';
    document.addEventListener('mousedown', (event) => {
      rememberWidgetPointer(event.clientX, event.clientY);
    }, true);
    document.addEventListener('click', (event) => {
      const root = document.getElementById('tireconnect');
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      const frame = root?.querySelector('iframe');
      const inWidget = Boolean(
        root && (path.includes(root) || root.contains(event.target) || event.target === frame),
      );
      if (!inWidget) return;
      scheduleSelectedPanelSync();
      if (path.some((node) => node && node.nodeType === 1 && (isNativeOrderAction(node) || node.id === 'eastcord-native-order'))) return;
      const cta = selectionCtaFromClickPath(path);
      const card = visualCardFrom(cta);
      if (!card) return;
      lastClickedCard = card;
      highlightedCard = card;
      const quote = quoteFromCard(card);
      if (quote) applyCapturedQuote(quote, { replace: false, scroll: false });
      scheduleHighlightRefresh();
    }, true);
    document.addEventListener('change', (event) => {
      const root = document.getElementById('tireconnect');
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      if (root && !path.includes(root) && !root.contains(event.target)) return;
      const card = visualCardFrom(event.target);
      if (card && isFullTireCard(card)) lastClickedCard = card;
      syncSelectedPanelFromWidget();
    }, true);
    document.addEventListener('input', (event) => {
      const root = document.getElementById('tireconnect');
      const path = typeof event.composedPath === 'function' ? event.composedPath() : [event.target];
      if (root && !path.includes(root) && !root.contains(event.target)) return;
      scheduleSelectedPanelSync();
    }, true);
    document.addEventListener('scroll', () => {
      placeHighlightOverlay(highlightedCard);
    }, true);
    window.addEventListener('resize', () => {
      placeHighlightOverlay(highlightedCard);
    });
  }

  function refreshScrapedBrand() {
    if (suppressSummaryCapture || !isWidgetSummaryPage()) return;
    const quote = quoteFromWidget();
    if (!quote?.tires?.length) return;
    const merged = mergeTire(selectedQuote?.tires?.[0] || {}, quote.tires[0]);
    if (tireSignature({ tires: [merged] }) === tireSignature(selectedQuote)) return;
    applyCapturedQuote(quote, { scroll: false });
  }

  function quoteFromWidget() {
    const text = widgetPlainText();
    const fromCard = isWidgetSummaryPage() ? null : quoteFromCard(lastClickedCard || highlightedCard);
    const fromHash = quoteFromHash();
    if (isWidgetResultsPage() && !isWidgetSummaryPage() && !fromCard && !fromHash) return null;
    if (!text.trim()) return fromCard || fromHash;
    const onQuotePage = /PRICE SUMMARY|CHANGE TIRE|PER TIRE/i.test(text)
      || /summary|quote/i.test(window.location.hash || '');
    if (!onQuotePage) return fromCard || fromHash;
    const panel = isWidgetSummaryPage() ? summaryPanelText() : text;
    const summaryHay = isWidgetSummaryPage() && summaryBrandRoot()
      ? collectBrandHaystack(summaryBrandRoot())
      : '';
    const brand = isWidgetSummaryPage()
      ? pickSummaryBrand(panel, summaryHay)
      : (sanitizeBrand(fromCard?.tires?.[0]?.brand) || sanitizeBrand(fromHash?.tires?.[0]?.brand) || scrapeBrand(text) || '');
    const size = tireSizeValue(panel || text) || fromCard?.tires?.[0]?.size || fromHash?.tires?.[0]?.size || '';
    const partNumber = fromHash?.tires?.[0]?.partNumber
      || String((panel || text).match(/\bpart(?:\s*#|\s+number)?\s*:?\s*([A-Za-z0-9-]{3,})/i)?.[1] || '').trim();
    const model = headingModelFrom(text, brand)
      || modelFromCache(brand, size, partNumber)
      || headingModelFrom(panel || text, brand)
      || sanitizeModel(fromCard?.tires?.[0]?.model, brand)
      || sanitizeModel(fromHash?.tires?.[0]?.model, brand)
      || '';
    const qty = isWidgetSummaryPage()
      ? (qtyFromSummaryControl() || scrapeQty(panel) || qtyFromCard(summaryBrandRoot()) || scrapeQtyFromHash(window.location.hash) || 0)
      : (Number(fromCard?.tires?.[0]?.qty) >= 1
        ? Number(fromCard.tires[0].qty)
        : (Number(fromHash?.tires?.[0]?.qty) >= 1 ? Number(fromHash.tires[0].qty) : scrapeQty(panel || text)));
    const price = scrapeUnitPrice(panel) || (isWidgetSummaryPage() ? 0 : (fromCard?.tires?.[0]?.price || 0));
    const scraped = {
      brand: sanitizeBrand(brand),
      model: sanitizeModel(model, brand),
      size,
      qty,
      price,
      partNumber,
    };
    const tire = mergeTire(fromCard?.tires?.[0] || {}, scraped);
    if (!isUsableTire(tire)) return fromCard || fromHash;
    return {
      tires: [tire],
      vehicle: fromCard?.vehicle || fromHash?.vehicle || {},
      hash: window.location.hash || '',
    };
  }

  function summaryBrandRoot() {
    const root = document.getElementById('tireconnect');
    const change = collectWidgetElements(root).find((el) => /change\s*tire/i.test(widgetButtonLabel(el)));
    let node = change;
    let best = null;
    while (node && node !== root) {
      const text = String(node.innerText || '');
      if (/change\s*tire/i.test(text) && /warranty|category|size:/i.test(text) && text.length < 2500) {
        best = node;
      }
      node = node.parentElement || node.getRootNode?.()?.host;
    }
    return best;
  }

  function summaryPanelText() {
    const scoped = summaryBrandRoot();
    const scopedText = scoped ? String(scoped.innerText || '') : '';
    const summaryHay = scoped ? collectBrandHaystack(scoped) : '';
    const full = widgetPlainText();
    const idx = full.search(/change\s*tire/i);
    const sliced = idx < 0 ? '' : full.slice(Math.max(0, idx - 1800), idx + 40);
    const candidates = [scopedText, sliced].filter(Boolean);
    const withFacts = candidates.find((text) => (
      pickSummaryBrand(text, summaryHay) && scrapeQty(text) && scrapeUnitPrice(text)
    ));
    if (withFacts) return withFacts;
    return candidates.find((text) => pickSummaryBrand(text, summaryHay)) || sliced || scopedText;
  }

  function collectBrandHaystack(root) {
    const chunks = [];
    collectWidgetElements(root).forEach((el) => {
      if (!el || el.nodeType !== 1) return;
      chunks.push(String(el.className || ''), String(el.id || ''));
      ['alt', 'title', 'aria-label', 'src', 'srcset', 'href', 'data-src', 'data-brand', 'data-srcset'].forEach((attr) => {
        const value = el.getAttribute?.(attr);
        if (value) chunks.push(value);
      });
      if (el.src) chunks.push(el.src);
      if (el.currentSrc) chunks.push(el.currentSrc);
      if (el.tagName === 'SVG' || el.tagName === 'IMG' || el.tagName === 'USE' || el.tagName === 'IMAGE') {
        try { chunks.push(el.outerHTML || ''); } catch (error) { /* ignore */ }
      }
      try {
        const bg = el.ownerDocument?.defaultView?.getComputedStyle?.(el)?.backgroundImage || '';
        if (bg && bg !== 'none') chunks.push(bg);
      } catch (error) {
        /* ignore */
      }
    });
    try { chunks.push(root?.outerHTML || ''); } catch (error) { /* ignore */ }
    return chunks.join('\n');
  }

  function scrapeBrand(text = '') {
    if (isWidgetSummaryPage()) {
      const panel = summaryPanelText();
      const scoped = summaryBrandRoot();
      const hay = scoped ? collectBrandHaystack(scoped) : '';
      return pickSummaryBrand(panel, hay);
    }
    return headingBrandFrom(text) || '';
  }

  function quoteFromHash() {
    const raw = decodeURIComponent(window.location.hash || '');
    if (!raw) return null;
    if (/(?:!|\/)(?:tires\/)?(?:search|results)\b/i.test(raw) && !/tire_ids?(?:\[|%5B|=)/i.test(raw)) {
      return null;
    }
    const qty = scrapeQtyFromHash(raw);
    const width = raw.match(/(?:width|t>width)[^0-9]{0,6}(\d{3})/i)?.[1];
    const height = raw.match(/(?:height|t>height)[^0-9]{0,6}(\d{2})/i)?.[1];
    const rim = raw.match(/(?:rim|t>rim)[^0-9]{0,6}(\d{2})/i)?.[1];
    const sizeFromParts = width && height && rim ? `${width}/${height}R${rim}` : '';
    const size = tireSizeValue(raw) || sizeFromParts;
    const encodedId = raw.match(/tire_ids(?:\[|%5B)0(?:\]|%5D)=([^&]+)/i)?.[1] || '';
    const decoded = decodeTireId(encodedId);
    const tire = {
      brand: sanitizeBrand(decoded.brand),
      model: sanitizeModel(decoded.model, decoded.brand),
      size,
      qty,
      price: 0,
      partNumber: decoded.partNumber || '',
    };
    if (!isUsableTire(tire)) return null;
    return {
      tires: [tire],
      vehicle: {},
      hash: window.location.hash || '',
    };
  }

  function tireSignature(quote) {
    const tire = quote?.tires?.[0];
    if (!tire) return '';
    return [
      cleanTireField(tire.brand),
      cleanTireField(tire.model),
      tireSizeValue(tire.size),
      Number(tire.qty) >= 1 ? Number(tire.qty) : '',
      Number(tire.price) > 0 ? Number(tire.price) : '',
      String(tire.partNumber || ''),
    ].join('|');
  }

  function syncSelectedPanelFromWidget() {
    const fromCard = isWidgetSummaryPage() ? null : quoteFromCard(lastClickedCard || highlightedCard);
    const scraped = fromCard || quoteFromWidget();
    if (!scraped?.tires?.length) return;
    if (hasCapturedTire()) {
      const merged = mergeTire(selectedQuote.tires[0], scraped.tires[0]);
      if (tireSignature({ tires: [merged] }) === tireSignature(selectedQuote)) return;
    }
    applyCapturedQuote(scraped, { replace: false, scroll: false });
  }

  function scheduleSelectedPanelSync() {
    [0, 60, 180, 400].forEach((delay) => {
      window.setTimeout(syncSelectedPanelFromWidget, delay);
    });
  }

  function startSummaryPanelSync() {
    if (summarySyncTimer) return;
    summarySyncTimer = window.setInterval(() => {
      if (isWidgetSummaryPage()) syncSelectedPanelFromWidget();
    }, 500);
  }

  function hasCapturedTire(quote = selectedQuote) {
    return isUsableTire(quote?.tires?.[0]);
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatQuoteSummary(quote) {
    if (!hasCapturedTire(quote)) {
      return 'Select a tire in the search. We copy the brand and size for you.';
    }
    return quote.tires.map((tire) => {
      const name = [tire.brand, tire.size].filter(Boolean).join(' ');
      const qty = tire.qty ? `${tire.qty} tires` : '';
      const price = money(tire.price);
      return [name, qty, price].filter(Boolean).join(' · ');
    }).join('\n');
  }

  function selectedTireMoney(tire) {
    const elements = collectWidgetElements(document.getElementById('tireconnect'));
    const summary = selectedFulfillment() === 'Installation' ? orderGrandTotal() : null;
    const perTireMatch = widgetPlainText().match(/per\s*tire[:\s]*\$?\s*([\d,]+\.\d{2})/i);
    const api = window.EastCordNewTireMoney;
    if (!api?.selectedTireCardMoney) return { unit: 0, ecoFee: 0, taxes: 0, total: 0 };
    return api.selectedTireCardMoney({
      qty: tire?.qty,
      storedPrice: tire?.price,
      tireTotal: Number(labeledWidgetMoney(elements, /^tire total$/i).amount) || 0,
      perTire: perTireMatch ? Number(perTireMatch[1].replace(/,/g, '')) : 0,
      scrapedEco: Number(widgetPriceLines().ecoFee) || 0,
      targetWithTax: summary && summary.tires > 0 ? summary.tires : 0,
      taxRate: Number(window.EastCordAppointmentServices?.TAX_RATE) || 0.13,
    });
  }

  function selectedTireFactsHtml(quote) {
    return (quote?.tires || []).map((tire) => {
      const model = sanitizeModel(tire.model, tire.brand);
      const moneyLines = selectedTireMoney(tire);
      const rows = [
        ['Brand', sanitizeBrand(tire.brand) || '—'],
        ...(model ? [['Model', model]] : []),
        ['Size', tireSizeValue(tire.size) || '—'],
        ['Quantity', Number(tire.qty) >= 1 ? String(tire.qty) : '—'],
        ['Price/tire', moneyLines.unit > 0 ? moneyAmount(moneyLines.unit) : (money(tire.price) || '—')],
      ];
      if (moneyLines.ecoFee > 0) rows.push(['Tire eco fee', moneyAmount(moneyLines.ecoFee)]);
      if (moneyLines.unit > 0 || moneyLines.ecoFee > 0) rows.push(['Taxes', moneyAmount(moneyLines.taxes)]);
      const facts = rows.map(([label, value]) => (
        `<div class="new-tire-selected-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`
      )).join('');
      if (!(moneyLines.total > 0)) return facts;
      return `${facts}<div class="new-tire-selected-row is-total"><dt>Total</dt><dd>${escapeHtml(moneyAmount(moneyLines.total))}</dd></div>`;
    }).join('');
  }

  function returnUrl() {
    return `/new-tires${window.location.hash || selectedQuote?.hash || ''}`;
  }

  function updateAuthLinks() {
    const redirect = encodeURIComponent(returnUrl());
    document.querySelectorAll('[data-new-tire-login]').forEach((login) => {
      login.href = `/login?redirect=${redirect}`;
    });
    document.querySelectorAll('[data-new-tire-signup]').forEach((signup) => {
      signup.href = `/signup?redirect=${redirect}`;
    });
    try {
      localStorage.setItem('eastcord_auth_redirect', returnUrl());
    } catch (error) {
      /* ignore */
    }
  }

  function selectedFulfillment() {
    const checked = document.querySelector('[data-new-tire-fulfillment-form] input[name="Fulfillment Preference"]:checked');
    return checked?.value === 'Installation' ? 'Installation' : 'Pickup';
  }

  function moneyAmount(value) {
    return `$${Number(value || 0).toFixed(2)}`;
  }

  function installPlateValue() {
    return String(document.querySelector('[data-install-plate]')?.value || '').trim().toUpperCase();
  }

  function offRimInstallQuote() {
    const api = window.EastCordAppointmentServices;
    const tire = selectedQuote?.tires?.[0];
    const size = tireSizeValue(tire?.size);
    const qty = Math.max(1, Math.min(8, Number(tire?.qty) || 0));
    const bandId = size && api?.sizeBandFromTireSize ? api.sizeBandFromTireSize(size) : '';
    const band = bandId ? api.SIZE_BANDS[bandId] : null;
    if (!tire || !size || !qty) {
      return { ok: false, message: 'Select a tire in the search so the off-rim swap can use its rim size and quantity.' };
    }
    if (!band) {
      return { ok: false, message: `Off-rim swap prices cover 14 to 24 inch rims. The selected size is ${size}.` };
    }
    const subtotal = Math.round(band.unitPrice * qty * 100) / 100;
    const taxRate = Number(api.TAX_RATE) || 0.13;
    const hst = Math.round(subtotal * taxRate * 100) / 100;
    const total = Math.round((subtotal + hst) * 100) / 100;
    return {
      ok: true,
      size,
      qty,
      band,
      unitPrice: band.unitPrice,
      subtotal,
      hst,
      total,
    };
  }

  function selectedTireTotal() {
    const total = (selectedQuote?.tires || []).reduce((sum, tire) => {
      const qty = Number(tire?.qty);
      const price = Number(tire?.price);
      if (!(qty >= 1) || !(price >= 0)) return sum;
      return sum + (qty * price);
    }, 0);
    return Math.round(total * 100) / 100;
  }

  function installPriceMarkup() {
    const quote = offRimInstallQuote();
    if (!quote.ok) return `<p>${escapeHtml(quote.message)}</p>`;
    return `
      <p class="new-tire-install-price-title">Off-rim swap + balance</p>
      <dl>
        <div><dt>Rim size</dt><dd>${escapeHtml(quote.band.label)}</dd></div>
        <div><dt>Tire size</dt><dd>${escapeHtml(quote.size)}</dd></div>
        <div><dt>Price</dt><dd>${moneyAmount(quote.unitPrice)} per tire</dd></div>
        <div><dt>Quantity</dt><dd>${quote.qty}</dd></div>
        <div><dt>Subtotal</dt><dd>${moneyAmount(quote.subtotal)}</dd></div>
        <div><dt>HST (13%)</dt><dd>${moneyAmount(quote.hst)}</dd></div>
        <div class="is-total"><dt>Total</dt><dd>${moneyAmount(quote.total)}</dd></div>
      </dl>
    `;
  }

  function moneyFromText(value) {
    const match = String(value || '').replace(/,/g, '').match(/\$\s*(\d+(?:\.\d{1,2})?)/);
    return match ? Math.round(Number(match[1]) * 100) / 100 : 0;
  }

  function widgetSummaryAmount(labelPattern) {
    const root = document.getElementById('tireconnect');
    const label = root && collectWidgetElements(root).find((element) => {
      const text = directWidgetText(element).replace(/[†*]/g, '').trim();
      return labelPattern.test(text);
    });
    let row = label?.parentElement;
    for (let depth = 0; row && depth < 6 && row.id !== 'tireconnect'; depth += 1) {
      const text = String(row.innerText || row.textContent || '').replace(/\s+/g, ' ').trim();
      const labelText = text.split('$')[0].trim();
      if (labelPattern.test(labelText) && /\$\s*\d/.test(text) && text.length <= 90) {
        const amount = moneyFromText(text);
        if (amount > 0) return amount;
      }
      row = row.parentElement;
    }
    return 0;
  }

  function amountBesideLabel(pattern) {
    const root = document.getElementById('tireconnect');
    if (!root) return 0;
    const labels = collectWidgetElements(root).filter((element) => (
      pattern.test(directWidgetText(element).replace(/[†*]/g, '').trim())
    ));
    const ordered = [
      ...labels.filter((label) => label.closest('[data-eastcord-eco-fee-summary]')),
      ...labels.filter((label) => !label.closest('[data-eastcord-eco-fee-summary]')),
    ];
    for (const label of ordered) {
      const row = rowForWidgetLabel(label);
      const money = moneyElementInRow(row);
      const amount = money ? parseWidgetMoney(directWidgetText(money)) : moneyFromText(row?.innerText || '');
      if (amount > 0) return Math.round(amount * 100) / 100;
    }
    return 0;
  }

  function widgetPriceLines() {
    const scraped = totalsFromWidget();
    const ecoMatch = widgetPlainText().match(/tire\s*eco\s*fee[^$]{0,40}\$\s*([\d,.]+)/i);
    const ecoFromText = ecoMatch ? Math.round(Number(ecoMatch[1].replace(/,/g, '')) * 100) / 100 : 0;
    const total = amountBesideLabel(/^total\s*price:?$/i) || scraped.total || 0;
    return {
      ecoFee: amountBesideLabel(/^tire\s*eco\s*fee:?$/i) || ecoFromText || (total > 0 ? 6 : 0),
      taxes: amountBesideLabel(/^taxes?:?$/i) || scraped.tax || 0,
      total,
    };
  }

  function widgetSummaryTotal() {
    return widgetPriceLines().total;
  }

  function tireAmountForSummary() {
    return widgetSummaryTotal() || selectedTireTotal();
  }

  function serviceSwitchText(box) {
    const row = box?.closest?.('tr') || box?.parentElement;
    return String(row?.innerText || '').replace(/\s+/g, ' ').trim();
  }

  function isInstallServiceText(text) {
    if (/storage|warranty|protection|road hazard|alignment/i.test(text)) return false;
    return /off[-\s]?rim|\binstall|\bmount|\bappointment|\blabor/i.test(text);
  }

  function installServiceCheckbox() {
    const boxes = collectWidgetElements(document.getElementById('tireconnect')).filter((el) => (
      el.tagName === 'INPUT'
      && String(el.type || '').toLowerCase() === 'checkbox'
      && /service switch/i.test(el.getAttribute('aria-label') || '')
    ));
    return boxes.find((box) => isInstallServiceText(serviceSwitchText(box))) || null;
  }

  function setFulfillmentQuiet(next) {
    const input = document.querySelector(`[data-new-tire-fulfillment-form] input[name="Fulfillment Preference"][value="${next}"]`);
    if (!input || input.checked) return;
    input.checked = true;
    logFlow('panel.fulfillmentFromWidget', next);
    rememberCheckoutSnapshot();
    syncFulfillmentUi();
    pushCustomerIntoWidget();
  }

  function bindInstallSwitch(box) {
    if (!box || boundInstallSwitches.has(box)) return;
    boundInstallSwitches.add(box);
    box.addEventListener('change', onInstallSwitchChosen);
  }

  function onInstallSwitchChosen(event) {
    if (!event.isTrusted || installServiceSyncing) return;
    const box = event.target;
    if (!box || !isInstallServiceText(serviceSwitchText(box))) return;
    const next = box.checked ? 'Installation' : 'Pickup';
    fulfillmentChosenByUser = true;
    installServiceWant = box.checked;
    installServiceAttempts = 0;
    installServiceHoldUntil = 0;
    if (selectedFulfillment() === next) return;
    setFulfillmentQuiet(next);
  }

  function followWidgetInstallSwitch() {
    const box = installServiceCheckbox();
    if (!box) return;
    bindInstallSwitch(box);
    const next = box.checked ? 'Installation' : 'Pickup';
    if (selectedFulfillment() === next) return;
    setFulfillmentQuiet(next);
  }

  function syncInstallService() {
    const want = selectedFulfillment() === 'Installation';
    if (installServiceWant !== want) {
      installServiceWant = want;
      installServiceAttempts = 0;
      installServiceHoldUntil = 0;
    }
    if (Date.now() < installServiceHoldUntil) return;
    const box = installServiceCheckbox();
    if (box) bindInstallSwitch(box);
    if (!box || box.checked === want) {
      installServiceAttempts = 0;
      return;
    }
    if (installServiceAttempts >= 3) return;
    installServiceAttempts += 1;
    installServiceHoldUntil = Date.now() + 1500;
    logFlow('widget.installService', { want, label: serviceSwitchText(box) });
    installServiceSyncing = true;
    box.click();
    installServiceSyncing = false;
    window.setTimeout(syncInstallService, 1600);
  }

  function priceSummaryMarkup() {
    const quote = offRimInstallQuote();
    if (!quote.ok) return '';
    const amount = orderGrandTotal();
    return `
      <p class="new-tire-install-price-title">Price summary</p>
      <dl>
        <div><dt>Selected tire</dt><dd>${moneyAmount(amount.tires)}</dd></div>
        <div><dt>Off-rim swap + balance</dt><dd>${moneyAmount(amount.install)}</dd></div>
        <div class="is-total"><dt>Total</dt><dd>${moneyAmount(amount.total)}</dd></div>
      </dl>
    `;
  }

  function refreshShopPriceSummary() {
    if (selectedFulfillment() !== 'Installation' || !installLocationReady()) return;
    const label = document.querySelector('[data-new-tire-selected-label]');
    if (label && hasCapturedTire()) label.innerHTML = selectedTireFactsHtml(selectedQuote);
    const price = document.querySelector('[data-install-price]');
    if (price) price.innerHTML = installPriceMarkup();
    const summary = document.querySelector('[data-price-summary]');
    if (!summary) return;
    const markup = priceSummaryMarkup();
    summary.hidden = !markup;
    if (markup && summary.innerHTML !== markup) summary.innerHTML = markup;
  }

  function syncInstallSlotChoices() {
    const dateInput = document.querySelector('[data-install-date]');
    const timeSelect = document.querySelector('[data-install-time]');
    if (!dateInput || !timeSelect) return;
    const min = formatDateValue(earliestInstallDate());
    dateInput.min = min;
    if (dateInput.value && dateInput.value < min) dateInput.value = '';
    const arrivalDay = dateInput.value === min;
    const current = timeSelect.value;
    timeSelect.innerHTML = ['<option value="">Select a time</option>'].concat(TIME_WINDOWS.map((slot) => {
      const start = timeWindowStartMinutes(slot);
      const tooEarly = arrivalDay && start !== null && start < NEW_TIRE_ARRIVAL_START_MINUTES;
      const label = tooEarly ? `${slot} (from 1:00 PM)` : slot;
      return `<option value="${slot}"${tooEarly ? ' disabled' : ''}>${label}</option>`;
    })).join('');
    if ([...timeSelect.options].some((option) => option.value === current && !option.disabled)) timeSelect.value = current;
    renderInstallTimeMenu();
  }

  function renderInstallTimeMenu() {
    const timeSelect = document.querySelector('[data-install-time]');
    const list = document.querySelector('[data-install-time-list]');
    const toggle = document.querySelector('[data-install-time-toggle]');
    if (!timeSelect || !list || !toggle) return;
    list.innerHTML = [...timeSelect.options].filter((option) => option.value).map((option) => (
      `<button type="button" class="new-tire-time-option${option.disabled ? ' is-disabled' : ''}${option.selected ? ' is-selected' : ''}" data-time-value="${escapeHtml(option.value)}"${option.disabled ? ' disabled' : ''}>${escapeHtml(option.textContent)}</button>`
    )).join('');
    const selected = timeSelect.selectedOptions[0];
    toggle.textContent = selected?.value ? selected.textContent : 'Select a time';
  }

  function chooseInstallTime(value) {
    const timeSelect = document.querySelector('[data-install-time]');
    const list = document.querySelector('[data-install-time-list]');
    const toggle = document.querySelector('[data-install-time-toggle]');
    if (!timeSelect) return;
    const option = [...timeSelect.options].find((item) => item.value === value && !item.disabled);
    if (!option) return;
    timeSelect.value = value;
    timeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    if (list) list.hidden = true;
    if (toggle) toggle.setAttribute('aria-expanded', 'false');
    renderInstallTimeMenu();
  }

  function installBookingQuote() {
    const quote = offRimInstallQuote();
    const api = window.EastCordAppointmentServices;
    if (!quote.ok || !api) return { ok: false, message: quote.message || 'The off-rim price is not ready yet.' };
    const quantity = Math.min(4, quote.qty);
    const sizeBand = api.sizeBandFromTireSize(quote.size);
    if (!sizeBand) return { ok: false, message: quote.message };
    const priced = api.calculateSelections([{ id: 'off-rim-swap', quantity, sizeBand }]);
    return { ok: true, quote, quantity, sizeBand, priced };
  }

  function orderGrandTotal() {
    const booking = installBookingQuote();
    const install = booking.ok ? Number(booking.priced.totalWithHst) || 0 : 0;
    const shown = tireAmountForSummary();
    const installInWidget = installServiceCheckbox()?.checked || Number(document.getElementById('tireconnect')?.dataset.eastcordInstallAdded || 0) > 0;
    if (installInWidget && shown > install) {
      const tires = Math.max(0, Math.round((shown - install) * 100) / 100);
      return { ok: booking.ok, tires, install, total: shown };
    }
    return {
      ok: booking.ok,
      tires: shown,
      install,
      total: Math.round((shown + install) * 100) / 100,
    };
  }

  function syncBookAndPayButton() {
    const button = document.querySelector('[data-book-and-pay]');
    if (!button || button.dataset.busy === 'true') return;
    button.textContent = 'ORDER';
  }

  function widgetOrderBar(el) {
    const button = el.closest?.('button, a, [role="button"], input') || el;
    let node = button;
    for (let i = 0; i < 4 && node.parentElement && node.parentElement.id !== 'tireconnect'; i += 1) {
      const parent = node.parentElement;
      const text = widgetButtonLabel(parent).replace(/\s+/g, ' ').trim();
      if (!/^(order|order now|continue)$/i.test(text)) break;
      node = parent;
    }
    return node;
  }

  function holdWidgetOrder(el) {
    const bar = widgetOrderBar(el);
    bar.setAttribute('data-eastcord-order-held', 'true');
    bar.style.setProperty('display', 'none', 'important');
  }

  function releaseWidgetOrder(el) {
    const bar = widgetOrderBar(el);
    if (bar.getAttribute('data-eastcord-order-held') !== 'true' && el.getAttribute('data-eastcord-order-held') !== 'true') return;
    [bar, el].forEach((node) => {
      node.removeAttribute('data-eastcord-order-held');
      node.style.removeProperty('display');
    });
  }

  function orderChoiceReady() {
    return fulfillmentChosenByUser && (selectedFulfillment() === 'Pickup' || selectedFulfillment() === 'Installation');
  }

  function syncSummaryOrderPlacement() {
    ensureWidgetOrderCss();
    const onSummary = isWidgetSummaryPage() && !isWidgetCheckoutPage() && !isWidgetOrderDetailsPage() && !isWidgetCardPage();
    const showOrder = onSummary && (
      (fulfillmentChosenByUser && selectedFulfillment() === 'Pickup')
      || (selectedFulfillment() === 'Installation' && installLocationReady())
    );
    const bottom = document.querySelector('[data-book-and-pay]');
    if (bottom) bottom.hidden = !showOrder;
    if (showOrder && bottom?.dataset.busy !== 'true') syncBookAndPayButton();
    syncOrderButtonDock();
    collectWidgetElements(document.getElementById('tireconnect')).forEach((el) => {
      if (!(isNativeOrderAction(el) || el.id === 'eastcord-native-order')) return;
      if (onSummary) holdWidgetOrder(el);
      else releaseWidgetOrder(el);
    });
  }

  function syncOrderButtonDock() {
    const workspace = document.querySelector('.new-tires-workspace');
    const slot = document.querySelector('[data-order-slot]');
    const button = document.querySelector('[data-book-and-pay]');
    if (!workspace || !slot || !button || button.hidden) {
      workspace?.classList.remove('is-order-floating');
      return;
    }
    const releaseLine = window.innerHeight - button.offsetHeight - 16;
    workspace.classList.toggle('is-order-floating', slot.getBoundingClientRect().top > releaseLine);
  }

  function bindInstallOrderBlock(root = document.getElementById('tireconnect')) {
    const targets = [];
    if (root && root.dataset?.installOrderBlock !== 'true') targets.push(root);
    collectWidgetElements(root).forEach((el) => {
      if (el.tagName !== 'IFRAME') return;
      try {
        const doc = el.contentDocument;
        if (doc && doc.documentElement?.dataset?.installOrderBlock !== 'true') targets.push(doc);
      } catch (error) {
        /* cross-origin */
      }
    });
    targets.forEach((target) => {
      const marker = target === root ? target : target.documentElement;
      if (!marker || marker.dataset.installOrderBlock === 'true') return;
      marker.dataset.installOrderBlock = 'true';
    });
  }

  function installPayCustomer() {
    const summary = readSummaryCustomer();
    if (summary.ok) {
      return {
        ok: true,
        customer: {
          customerId: currentProfile?.customerId || currentProfile?.id || '',
          name: summary.customer.name,
          email: summary.customer.email,
          phone: summary.customer.phone,
        },
      };
    }
    const phone = phoneValue();
    if (currentProfile?.name && currentProfile?.email && phone.replace(/\D/g, '').length >= 10) {
      return {
        ok: true,
        customer: {
          customerId: currentProfile.customerId || currentProfile.id || '',
          name: currentProfile.name,
          email: currentProfile.email,
          phone,
        },
      };
    }
    return { ok: false, message: summary.message };
  }

  async function bookAndPayInstallation() {
    const button = document.querySelector('[data-book-and-pay]');
    if (button?.dataset.busy === 'true') return;
    if (!isWidgetSummaryPage() && !isWidgetOrderDetailsPage() && !isWidgetCardPage()) {
      setFulfillmentMessage('Select a tire and open its price summary, then choose Order.', true);
      document.getElementById('tireconnect')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    if (isWidgetCardPage()) {
      document.getElementById('tireconnect')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setFulfillmentMessage('Card payment is open. Leave the card blank.', false);
      return;
    }
    const summary = readSummaryCustomer();
    if (!summary.ok) {
      setFulfillmentMessage(summary.message, true);
      const focus = document.querySelector(summary.focus || '[data-customer-first]');
      focus?.focus();
      return;
    }
    setFulfillmentMessage('Opening card payment…', false);
    if (button) {
      button.dataset.busy = 'true';
      button.disabled = true;
    }
    pushCardCustomerIntoWidget();
    let started = isWidgetOrderDetailsPage() || isWidgetCardPage();
    if (!started) started = openWidgetOrder();
    if (!started) {
      setFulfillmentMessage('Stay on the tire price summary, then choose Order again.', true);
      if (button) {
        button.dataset.busy = '';
        button.disabled = false;
      }
      return;
    }
    beginOrderDetailsSkip();
  }

  function syncInstallDetails() {
    const panel = document.querySelector('[data-install-location-panel]');
    const shop = document.querySelector('[data-shop-install-details]');
    const price = document.querySelector('[data-install-price]');
    const summary = document.querySelector('[data-price-summary]');
    const installing = selectedFulfillment() === 'Installation';
    if (panel) panel.hidden = !installing;
    document.querySelectorAll('[data-install-location-option]').forEach((button) => {
      const selected = installing && button.dataset.installLocationOption === installLocation;
      button.classList.toggle('is-selected', selected);
      if (!button.disabled) button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });
    const showInstall = installing && installLocationReady();
    const showMobile = installing && installLocation === 'mobile' && mobileServiceEnabled();
    const mobileFields = document.querySelector('[data-mobile-install-fields]');
    if (shop) shop.hidden = !showInstall;
    if (mobileFields) mobileFields.hidden = !showMobile;
    const selectedTire = document.querySelector('[data-new-tire-selected]');
    if (selectedTire) selectedTire.hidden = !showInstall || !hasCapturedTire();
    if (price && showInstall) price.innerHTML = installPriceMarkup();
    if (summary) {
      const markup = showInstall ? priceSummaryMarkup() : '';
      summary.hidden = !markup;
      summary.innerHTML = markup;
    }
    if (showInstall) {
      syncInstallSlotChoices();
      syncBookAndPayButton();
    }
    syncSummaryCustomer();
    syncSummaryOrderPlacement();
  }

  function installShopNote() {
    if (selectedFulfillment() !== 'Installation' || !installLocationReady()) return '';
    const quote = offRimInstallQuote();
    const plate = installPlateValue();
    const price = quote.ok
      ? `Off-rim swap + balance × ${quote.qty}, ${quote.band.label}, ${moneyAmount(quote.unitPrice)} per tire, total ${moneyAmount(quote.total)}.`
      : '';
    const place = installLocation === 'mobile'
      ? `Mobile install at ${installAddressValue()}, ${installCityValue()} ${installPostalValue()}.`
      : 'Install at the EastCord shop.';
    return [
      place,
      plate ? `License plate: ${plate}` : '',
      price,
    ].filter(Boolean).join(' ');
  }

  function setFulfillmentMessage(message, isError = false) {
    const el = document.querySelector('[data-new-tire-fulfillment-message]');
    if (!el) return;
    el.hidden = !message;
    el.textContent = message || '';
    el.dataset.error = isError ? 'true' : 'false';
  }

  function isSideBySideLayout() {
    return window.matchMedia('(min-width: 980px)').matches;
  }

  function scrollToFulfillment() {
    if (isSideBySideLayout()) return;
    const panel = document.querySelector('[data-new-tire-fulfillment]');
    if (!panel) return;
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function applyCapturedQuote(quote, { scroll = true, allowScrape = false, replace = false } = {}) {
    if (!quote?.tires?.length) return;
    storeQuote(quote, { replace });
    if (allowScrape) storeQuote(quoteFromWidget());
    syncFulfillmentUi();
    if (scroll && hasCapturedTire(selectedQuote) && !didAutoScroll) {
      didAutoScroll = true;
      window.setTimeout(scrollToFulfillment, 250);
    }
  }

  function syncFulfillmentUi() {
    const selected = document.querySelector('[data-new-tire-selected]');
    const selectedLabel = document.querySelector('[data-new-tire-selected-label]');
    const selectedEmpty = document.querySelector('[data-new-tire-selected-empty]');
    const auth = document.querySelector('[data-new-tire-auth]');
    const submit = document.querySelector('[data-new-tire-submit]');
    const phoneField = document.querySelector('[data-new-tire-phone-field]');
    const phoneInput = phoneField?.querySelector('input');
    const signedIn = Boolean(currentProfile);
    const captured = hasCapturedTire();
    const installing = selectedFulfillment() === 'Installation';

    if (selected) selected.hidden = !captured || !installing || !installLocationReady();
    if (selectedEmpty) selectedEmpty.hidden = true;
    if (selectedLabel) selectedLabel.innerHTML = selectedTireFactsHtml(selectedQuote);
    if (auth) auth.hidden = signedIn;
    if (submit) submit.hidden = true;
    const needsPhone = false;
    if (phoneField) phoneField.hidden = !needsPhone;
    if (phoneInput) {
      phoneInput.required = needsPhone;
      if (!needsPhone) phoneInput.value = currentProfile?.phone || '';
    }
    document.querySelectorAll('[data-guest-checkout-fields]').forEach((fields) => {
      fields.hidden = signedIn;
    });
    if (signedIn) guestCheckoutReady = false;
    updateAuthLinks();
    highlightSelectedWidgetTires();
    syncDemoOrderButton();
    syncCheckoutLoginWall();
    syncInstallDetails();
    syncSummaryCustomer();
    syncSummaryOrderPlacement();
    placeRequiredServicesInPriceSummary();
  }

  async function refreshProfile() {
    try {
      currentProfile = await window.EastCordAccount?.getCurrentProfile?.() || null;
    } catch (error) {
      currentProfile = null;
    }
    profileReady = true;
    syncFulfillmentUi();
    pushCustomerIntoWidget();
  }

  function phoneValue() {
    return String(
      document.querySelector('[data-customer-phone]')?.value
      || document.querySelector('[data-new-tire-phone-field] input')?.value
      || currentProfile?.phone
      || '',
    ).trim();
  }

  function splitName(name) {
    const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
    return {
      first_name: parts[0] || 'Customer',
      last_name: parts.slice(1).join(' ') || parts[0] || 'EastCord',
    };
  }

  function fulfillmentNote() {
    if (selectedFulfillment() === 'Installation') {
      const plate = installPlateValue();
      const when = chosenInstallDateTime();
      return [
        installLocation === 'mobile'
          ? `EastCord fulfillment: Off-rim swap + balance booked with these new tires as mobile service at ${installAddressValue()}, ${installCityValue()} ${installPostalValue()}.`
          : 'EastCord fulfillment: Off-rim swap + balance booked with these new tires at the EastCord shop, 600 Harrop Drive, Milton.',
        plate ? `License plate: ${plate}` : '',
        when ? `Appointment: ${when}` : '',
      ].filter(Boolean).join(' ');
    }
    return 'EastCord fulfillment: Pickup. Customer can pick up whenever the shop is open, 8:00 AM to 8:00 PM. No appointment.';
  }

  function rememberWidget(target) {
    if (target && typeof target.on === 'function') widgetApi = target;
  }

  function readSummaryCustomer() {
    const root = document.querySelector('[data-summary-customer]');
    const first = String(root?.querySelector('[data-customer-first]')?.value || '').trim();
    const last = String(root?.querySelector('[data-customer-last]')?.value || '').trim();
    const email = String(root?.querySelector('[data-customer-email]')?.value || '').trim();
    const phone = String(root?.querySelector('[data-customer-phone]')?.value || '').trim();
    const contact = String(root?.querySelector('[data-customer-contact]')?.value || '').trim();
    const customer = { first, last, email, phone, contact, name: `${first} ${last}`.trim() };
    const asksForCustomer = Boolean(root?.querySelector('[data-customer-first]'));
    if (asksForCustomer) {
      if (!first || !last) return { ok: false, message: 'Enter your first and last name before payment.', customer };
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, message: 'Enter a valid email address before payment.', customer };
      if (phone.replace(/\D/g, '').length < 10) return { ok: false, message: 'Enter a phone number with at least 10 digits before payment.', customer };
      if (contact !== 'email' && contact !== 'phone') return { ok: false, message: 'Choose email or phone as the way to reach you.', customer };
    }
    if (selectedFulfillment() === 'Installation' && installLocationReady()) {
      if (installPlateValue().length < 2) return { ok: false, message: 'Enter the license plate for this installation.', customer, focus: '[data-install-plate]' };
      const mobileReady = mobileInstallReady();
      if (!mobileReady.ok) return { ok: false, message: mobileReady.message, customer, focus: mobileReady.focus };
      if (!chosenInstallDateTime()) return { ok: false, message: 'Choose an appointment date and time before payment.', customer, focus: '[data-install-date]' };
    }
    return { ok: true, customer };
  }

  function syncSummaryCustomer() {
    const box = document.querySelector('[data-summary-customer]');
    if (!box) return;
    const onSummary = isWidgetSummaryPage() && !isWidgetCheckoutPage() && !isWidgetOrderDetailsPage() && !isWidgetCardPage();
    const showShopFields = onSummary && selectedFulfillment() === 'Installation' && installLocationReady();
    const show = showShopFields || (onSummary && fulfillmentChosenByUser && selectedFulfillment() === 'Pickup');
    box.hidden = !show;
    const form = box.closest('form') || document;
    form.querySelectorAll('[data-shop-only]').forEach((field) => {
      field.hidden = !showShopFields;
    });
    if (!show || !currentProfile) return;
    const names = splitName(currentProfile.name);
    const first = box.querySelector('[data-customer-first]');
    const last = box.querySelector('[data-customer-last]');
    const email = box.querySelector('[data-customer-email]');
    const phone = box.querySelector('[data-customer-phone]');
    if (first && !first.value && names.first_name && names.first_name !== 'Customer') first.value = names.first_name;
    if (last && !last.value && names.last_name && names.last_name !== names.first_name && names.last_name !== 'EastCord') last.value = names.last_name;
    if (email && !email.value && currentProfile.email) email.value = currentProfile.email;
    if (phone && !phone.value && currentProfile.phone) phone.value = currentProfile.phone;
  }

  function chosenInstallDateTime() {
    const date = String(document.querySelector('[data-install-date]')?.value || '').trim();
    const time = String(document.querySelector('[data-install-time]')?.value || '').trim();
    if (date && time) return `${date} ${time}`;
    return '';
  }

  function clearCopiedWidgetNotes() {
    const input = widgetInputByName('notes');
    const current = String(input?.value || '');
    if (!input || !current) return;
    if (!/EastCord fulfillment|License plate:|Requested appointment:|send the customer to book installation|Book installation at/i.test(current)) return;
    commitWidgetControl(input, '');
  }

  function widgetDateTimeValue() {
    const chosenDate = String(document.querySelector('[data-install-date]')?.value || '').trim();
    const chosenTime = String(document.querySelector('[data-install-time]')?.value || '').trim();
    const start = timeWindowStartMinutes(chosenTime);
    const minutes = start === null ? 13 * 60 : start;
    const hours = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mins = String(minutes % 60).padStart(2, '0');
    const day = /^\d{4}-\d{2}-\d{2}$/.test(chosenDate) ? chosenDate : formatDateValue(earliestInstallDate());
    return `${day} ${hours}:${mins}:00`;
  }

  function preferredInstallDateTime() {
    return widgetDateTimeValue();
  }

  function isWidgetCardPage() {
    const text = widgetPlainText();
    return /CREDIT CARD|CARD NUMBER|CARDHOLDER|EXPIR|CVV|CVC|PAY WITH CARD|PAYMENT METHOD/i.test(text);
  }

  function isWidgetOrderDetailsPage() {
    if (isWidgetCardPage()) return false;
    const text = widgetPlainText();
    return /PLACE YOUR ORDER/i.test(text) && /FIRST NAME|EMAIL ADDRESS|PHONE NUMBER/i.test(text);
  }

  function setSkippingOrderDetails(skipping) {
    document.querySelector('[data-tireconnect-shell]')?.classList.toggle('is-skipping-order-details', skipping);
  }

  function setWidgetFieldValue(element, value) {
    if (!element || value == null || value === '') return;
    const prototype = Object.getPrototypeOf(element);
    const descriptor = Object.getOwnPropertyDescriptor(prototype, 'value')
      || Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')
      || Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')
      || Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
    if (descriptor?.set) descriptor.set.call(element, value);
    else element.value = value;
    element.dispatchEvent(new Event('input', { bubbles: true }));
    element.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function widgetControlByLabel(pattern) {
    const nodes = collectWidgetElements(document.getElementById('tireconnect'));
    for (const el of nodes) {
      if (el.nodeType !== 1) continue;
      const label = `${directWidgetText(el)} ${el.getAttribute?.('aria-label') || ''}`;
      if (!pattern.test(label)) continue;
      const nested = el.querySelector?.('input, select, textarea');
      if (nested) return nested;
      const sibling = el.nextElementSibling;
      if (sibling?.matches?.('input, select, textarea')) return sibling;
      const inParent = el.parentElement?.querySelector?.('input, select, textarea');
      if (inParent && inParent !== el) return inParent;
    }
    return null;
  }

  function chooseSelectOption(select, pattern) {
    if (!select) return;
    const option = [...select.options].find((item) => pattern.test(item.text) || pattern.test(item.value));
    if (!option) return;
    setWidgetFieldValue(select, option.value);
  }

  function widgetInputs() {
    return collectWidgetElements(document.getElementById('tireconnect')).filter((el) => (
      el.matches?.('input, textarea, select')
    ));
  }

  function widgetInputByName(name) {
    return widgetInputs().find((el) => el.getAttribute('name') === name) || null;
  }

  function commitWidgetControl(input, value) {
    if (!input || value == null) return false;
    if (value === '' && String(input.value || '') === '') return false;
    const proto = input.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : input.tagName === 'SELECT'
        ? window.HTMLSelectElement.prototype
        : window.HTMLInputElement.prototype;
    const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
    if (descriptor?.set) descriptor.set.call(input, value);
    else input.value = value;
    const fiberKey = Object.keys(input).find((name) => name.startsWith('__reactFiber$'));
    let node = fiberKey ? input[fiberKey] : null;
    for (let i = 0; node && i < 12; i += 1) {
      const onChange = (node.memoizedProps || node.pendingProps)?.onChange;
      if (typeof onChange === 'function') {
        onChange({ target: input, currentTarget: input });
        return true;
      }
      node = node.return;
    }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return false;
  }

  function formatWidgetDate(date) {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hours = String(date.getHours()).padStart(2, '0');
    const minutes = String(date.getMinutes()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day} ${hours}:${minutes}:00`;
  }

  function commitWidgetAppointment() {
    const input = widgetPreferredDateInput();
    if (!input) return false;
    const fiberKey = Object.keys(input).find((name) => name.startsWith('__reactFiber$'));
    let node = fiberKey ? input[fiberKey] : null;
    let picker = null;
    for (let i = 0; node && i < 30; i += 1) {
      const props = node.memoizedProps || node.pendingProps;
      if (typeof props?.onChange === 'function' && (props.name === 'preferredDateTime' || typeof props.isValidDate === 'function')) {
        picker = props;
        if (typeof props.isValidDate === 'function') break;
      }
      node = node.return;
    }
    const preferred = widgetDateTimeValue();
    const [dayPart, timePart] = preferred.split(' ');
    const base = new Date(`${String(dayPart).replace(/-/g, '/')} ${timePart || '09:00:00'}`);
    if (Number.isNaN(base.getTime())) return commitWidgetControl(input, preferred);
    if (picker && typeof picker.isValidDate === 'function') {
      for (let offset = 0; offset < 21; offset += 1) {
        const day = new Date(base);
        day.setDate(base.getDate() + offset);
        const probe = new Date(day);
        probe.setHours(12, 0, 0, 0);
        if (!picker.isValidDate(probe)) continue;
        const times = typeof picker.timeList === 'function' ? picker.timeList(probe) : null;
        if (Array.isArray(times) && times.length) {
          const wanted = `${String(base.getHours()).padStart(2, '0')}:${String(base.getMinutes()).padStart(2, '0')}`;
          const match = times.find((item) => item.key === wanted) || times[0];
          const [hours, minutes] = String(match.key || '09:00').split(':');
          day.setHours(Number(hours), Number(minutes), 0, 0);
        }
        picker.onChange({ target: { name: 'preferredDateTime', value: formatWidgetDate(day) } });
        return true;
      }
    }
    if (picker?.onChange) {
      picker.onChange({ target: { name: 'preferredDateTime', value: preferred } });
      return true;
    }
    const opened = clickWidgetAppointment();
    return opened || commitWidgetControl(input, preferred);
  }

  function clickWidgetAppointment() {
    const input = widgetPreferredDateInput();
    if (!input) return false;
    input.focus();
    input.click();
    const scope = input.parentElement || input;
    const days = collectWidgetElements(scope).filter((el) => {
      const day = Number(el.getAttribute?.('data-value'));
      if (!day || day < 1 || day > 31) return false;
      return !/disabled|rdtOld|rdtDisabled/i.test(String(el.className || ''));
    });
    const wanted = new Date(widgetDateTimeValue().replace(/-/g, '/')).getDate();
    const day = days.find((el) => Number(el.getAttribute('data-value')) === wanted) || days[0];
    if (!day) return false;
    day.click();
    const time = collectWidgetElements(scope).find((el) => el.tagName === 'SELECT' && /time/i.test(String(el.className || '')));
    if (time?.options?.length) {
      const option = [...time.options].find((item) => item.value) || time.options[0];
      commitWidgetControl(time, option.value);
    }
    return true;
  }

  function fillWidgetOrderFields(customer) {
    commitWidgetControl(widgetInputByName('firstName'), customer.first);
    commitWidgetControl(widgetInputByName('lastName'), customer.last);
    commitWidgetControl(widgetInputByName('email'), customer.email);
    commitWidgetControl(widgetInputByName('phoneNumber'), customer.phone);
    const contact = widgetInputByName('wayToContact');
    const wanted = customer.contact === 'phone' ? 'phone' : 'email';
    const option = contact?.options
      ? ([...contact.options].find((item) => item.value === wanted) || [...contact.options].find((item) => item.value))
      : null;
    if (option) commitWidgetControl(contact, option.value);
    commitWidgetAppointment();
  }

  function isCheckoutAdvanceButton(el) {
    const tag = String(el?.tagName || '');
    const role = String(el?.getAttribute?.('role') || '');
    const type = String(el?.getAttribute?.('type') || '');
    const clickable = tag === 'BUTTON' || tag === 'A' || role === 'button' || (tag === 'INPUT' && /submit|button/i.test(type));
    if (!clickable) return false;
    const value = widgetButtonLabel(el).replace(/\s+/g, ' ').trim();
    if (!value || value.length > 40) return false;
    if (/back|discount|apply|summary|change tire/i.test(value)) return false;
    return /^(continue|next|place your order|pay now|proceed)$/i.test(value);
  }

  function checkoutContinueLabel(el) {
    return widgetButtonLabel(el).replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  }

  function findCheckoutAdvanceButton() {
    return collectWidgetElements(document.getElementById('tireconnect')).find((el) => {
      const tag = String(el.tagName || '');
      if (tag !== 'BUTTON' && el.getAttribute?.('role') !== 'button') return false;
      const label = checkoutContinueLabel(el);
      if (!/continue/i.test(label) || /back|discount|apply/i.test(label)) return false;
      return ![...el.children].some((child) => (
        (child.tagName === 'BUTTON' || child.getAttribute?.('role') === 'button')
        && /continue/i.test(checkoutContinueLabel(child))
      ));
    }) || null;
  }

  function orderContinueReady(button) {
    if (!button || button.disabled) return false;
    return button.getAttribute('aria-disabled') !== 'true';
  }

  function submitOrderContinue(button) {
    const form = button.form || button.closest?.('form');
    const fiberKey = form && Object.keys(form).find((name) => name.startsWith('__reactFiber$'));
    let node = fiberKey ? form[fiberKey] : null;
    for (let i = 0; node && i < 15; i += 1) {
      const onSubmit = (node.memoizedProps || node.pendingProps)?.onSubmit;
      if (typeof onSubmit === 'function') {
        onSubmit({ preventDefault() {}, stopPropagation() {}, target: form, currentTarget: form });
        return;
      }
      node = node.return;
    }
    if (form && typeof form.requestSubmit === 'function') form.requestSubmit(button);
    else button.click();
  }

  function widgetPreferredDateInput() {
    const inputs = collectWidgetElements(document.getElementById('tireconnect')).filter((el) => el.tagName === 'INPUT');
    return inputs.find((el) => /not chosen|preferred date/i.test(`${el.getAttribute('placeholder') || ''} ${el.getAttribute('aria-label') || ''}`))
      || inputs.find((el) => /preferred date|date and time for installation/i.test(el.closest('div')?.innerText || ''))
      || null;
  }

  function widgetPreferredDateReady() {
    const value = String(widgetPreferredDateInput()?.value || '').trim();
    return Boolean(value) && !/not chosen|invalid date/i.test(value);
  }

  function setWidgetPreferredDate(value) {
    const input = widgetPreferredDateInput();
    if (!input || !value) return false;
    const fiberKey = Object.keys(input).find((name) => name.startsWith('__reactFiber$'));
    let node = fiberKey ? input[fiberKey] : null;
    for (let i = 0; node && i < 30; i += 1) {
      const props = node.memoizedProps || node.pendingProps;
      if (props?.name === 'preferredDateTime' && typeof props.onChange === 'function') {
        props.onChange({ target: { name: 'preferredDateTime', value } });
        return true;
      }
      node = node.return;
    }
    setWidgetFieldValue(input, value);
    return false;
  }

  function markOmittedField(start, pattern) {
    let best = null;
    let node = start;
    for (let i = 0; node && i < 10 && node.id !== 'tireconnect'; i += 1) {
      const text = String(node.innerText || '').replace(/\s+/g, ' ').trim();
      if (pattern.test(text) && text.length > 0 && text.length < 700) best = node;
      else if (best) break;
      node = node.parentElement;
    }
    if (!best) return;
    best.setAttribute('data-eastcord-omit', 'true');
    best.style.setProperty('display', 'none', 'important');
  }

  function omitWidgetCheckoutFields() {
    if (!isWidgetOrderDetailsPage()) return;
    ensureWidgetOrderCss();
    markOmittedField(widgetPreferredDateInput(), /preferred date|date and time for installation/i);
    collectWidgetElements(document.getElementById('tireconnect')).forEach((el) => {
      if (el.nodeType !== 1) return;
      const own = directWidgetText(el).replace(/\s+/g, ' ').trim();
      if (/^vehicle\b/i.test(own)) markOmittedField(el, /^vehicle\b/i);
    });
  }

  function cardPreviewCustomer() {
    const summary = readSummaryCustomer();
    const typed = summary.customer || {};
    if (summary.ok && typed.first && typed.email && String(typed.phone || '').replace(/\D/g, '').length >= 10) return typed;
    return profileForWidgetCheckout();
  }

  function pushCardCustomerIntoWidget() {
    const customer = cardPreviewCustomer();
    if (!customer) return;
    fillWidgetOrderFields(customer);
    const api = widgetApi || window.TCWidget;
    if (!api || typeof api.addCustomerInfo !== 'function') return;
    try {
      api.addCustomerInfo({
        first_name: customer.first,
        last_name: customer.last,
        email: customer.email,
        phone_number: customer.phone,
        way_to_contact: customer.contact || 'email',
      });
    } catch (error) {
      logFlow('widget.addCustomerInfo.error', error);
    }
  }

  function profileForWidgetCheckout() {
    if (!currentProfile?.email) return null;
    const names = splitName(currentProfile.name);
    const phone = phoneValue() || currentProfile.phone || '';
    if (!names.first_name || phone.replace(/\D/g, '').length < 10) return null;
    return {
      first: names.first_name,
      last: names.last_name,
      email: currentProfile.email,
      phone,
      contact: 'email',
    };
  }

  function advanceOrderDetailsToCard() {
    if (isWidgetCardPage()) {
      orderContinueSubmitted = false;
      orderContinueAt = 0;
      revealSkippedCheckout();
      document.getElementById('tireconnect')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      setFulfillmentMessage('Card payment is open. Leave the card blank.', false);
      return;
    }
    if (!skipOrderDetails || !isWidgetOrderDetailsPage()) return;
    pushCardCustomerIntoWidget();
    clearCopiedWidgetNotes();
    readWidgetCustomerFields();
    const button = findCheckoutAdvanceButton();
    if (!orderContinueReady(button)) {
      if (!orderCheckoutReopened && Date.now() - skipOrderDetailsStarted > 2500) {
        orderCheckoutReopened = true;
        reopenWidgetCheckout();
      }
      return;
    }
    if (orderContinueSubmitted && Date.now() - orderContinueAt < 5000) return;
    orderContinueSubmitted = true;
    orderContinueAt = Date.now();
    submitOrderContinue(button);
  }

  function beginOrderDetailsSkip() {
    if (!skipOrderDetails) {
      skipOrderDetails = true;
      skipOrderDetailsStarted = Date.now();
      orderContinueSubmitted = false;
      orderContinueAt = 0;
      orderCheckoutReopened = false;
      orderDetailsClicks = 0;
    }
    armOrderDetailsSkip();
    advanceOrderDetailsToCard();
  }

  function revealSkippedCheckout() {
    const stillOnDetails = isWidgetOrderDetailsPage();
    skipOrderDetails = false;
    skipOrderDetailsStarted = 0;
    orderDetailsClicks = 0;
    orderContinueSubmitted = false;
    orderContinueAt = 0;
    window.clearTimeout(skipOrderDetailsTimer);
    setSkippingOrderDetails(false);
    const payButton = document.querySelector('[data-book-and-pay]');
    if (payButton) {
      payButton.dataset.busy = '';
      payButton.disabled = false;
      syncBookAndPayButton();
    }
    if (stillOnDetails) {
      setFulfillmentMessage('Enter your name, email, and phone, then continue to the card.', false);
    }
  }

  function armOrderDetailsSkip() {
    window.clearTimeout(skipOrderDetailsTimer);
    skipOrderDetailsTimer = window.setTimeout(() => {
      if (!skipOrderDetails) return;
      if (isWidgetCardPage()) {
        revealSkippedCheckout();
        return;
      }
      const elapsed = Date.now() - skipOrderDetailsStarted;
      if (elapsed > 25000) {
        revealSkippedCheckout();
        setFulfillmentMessage('The card page did not open. Choose Order again from the price summary.', true);
        return;
      }
      advanceOrderDetailsToCard();
      if (skipOrderDetails) armOrderDetailsSkip();
    }, 700);
  }

  function prepareWidgetPayment(event) {
    if (!isWidgetSummaryPage() && !isWidgetOrderDetailsPage()) return 'passthrough';
    const summary = readSummaryCustomer();
    if (!summary.ok) {
      if (event) rejectWidgetEvent(event);
      setFulfillmentMessage(summary.message, true);
      const focus = document.querySelector(summary.focus || '[data-customer-first]');
      focus?.closest('[data-summary-customer], [data-new-tire-fulfillment]')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focus?.focus();
      return 'blocked';
    }
    pushCardCustomerIntoWidget();
    pushInstallDetailsIntoWidget();
    return 'passthrough';
  }

  function pushInstallDetailsIntoWidget() {
    const api = widgetApi || window.TCWidget;
    commitWidgetAppointment();
    clearCopiedWidgetNotes();
    if (!api || typeof api.addCustomerInfo !== 'function') return;
    const payload = {
      preferred_date_time: widgetDateTimeValue(),
      preferredTime: widgetDateTimeValue(),
    };
    const typed = readSummaryCustomer();
    const customer = typed.ok && typed.customer?.email ? typed.customer : null;
    if (customer?.email) {
      payload.first_name = customer.first;
      payload.last_name = customer.last;
      payload.email = customer.email;
      payload.phone_number = customer.phone;
      payload.way_to_contact = customer.contact || 'email';
    } else if (currentProfile?.email) {
      const names = splitName(currentProfile.name);
      payload.first_name = names.first_name;
      payload.last_name = names.last_name;
      payload.email = currentProfile.email;
      payload.way_to_contact = 'email';
      if (phoneValue()) payload.phone_number = phoneValue();
    }
    try {
      api.addCustomerInfo(payload);
      logFlow('widget.addCustomerInfo', { email: payload.email || '' });
    } catch (error) {
      logFlow('widget.addCustomerInfo.error', error);
    }
  }

  function pushCustomerIntoWidget() {
    const api = widgetApi || window.TCWidget;
    if (!api || typeof api.addCustomerInfo !== 'function') return;
    const summary = readSummaryCustomer();
    const names = summary.ok
      ? { first_name: summary.customer.first, last_name: summary.customer.last }
      : (currentProfile ? splitName(currentProfile.name) : null);
    const email = summary.ok ? summary.customer.email : (currentProfile?.email || '');
    const phone = summary.ok ? summary.customer.phone : phoneValue();
    if (!names || !email || !phone) return;
    try {
      api.addCustomerInfo({
        first_name: names.first_name,
        last_name: names.last_name,
        phone_number: phone,
        email,
        way_to_contact: summary.ok ? summary.customer.contact : 'email',
        preferred_date_time: widgetDateTimeValue(),
        preferredTime: widgetDateTimeValue(),
      });
      logFlow('widget.addCustomerInfo', { email });
    } catch (error) {
      logFlow('widget.addCustomerInfo.error', error);
    }
  }

  function quoteFromWidgetPayload(payload) {
    const data = eventPayload(payload);
    const nested = data.quote && typeof data.quote === 'object' ? data.quote : data;
    const leadQuote = Array.isArray(data.leads) ? data.leads[0]?.quotes?.[0] : null;
    const source = (leadQuote && typeof leadQuote === 'object') ? leadQuote : nested;
    return quoteFromSelectEvent({
      ...source,
      tires: source.tires || nested.tires || data.tires,
      vehicle: source.vehicle || nested.vehicle || data.vehicle,
    });
  }

  function customerFromWidgetPayload(payload) {
    const data = eventPayload(payload);
    const nested = data.customer && typeof data.customer === 'object' ? data.customer : {};
    const leadCustomer = Array.isArray(data.leads) ? data.leads[0]?.customer : null;
    const src = (nested.first_name || nested.email || nested.phone_number)
      ? nested
      : (leadCustomer && typeof leadCustomer === 'object' ? leadCustomer : {});
    rememberWidgetCustomer(src);
    const heard = widgetCustomerRecord();
    const name = [src.first_name, src.last_name].filter(Boolean).join(' ').trim()
      || heard.name
      || currentProfile?.name
      || '';
    return {
      name,
      email: String(src.email || heard.email || currentProfile?.email || '').trim(),
      phone: String(src.phone_number || src.phone || heard.phone || phoneValue()).trim(),
    };
  }

  function rememberWidgetCustomer(source) {
    const nested = source && typeof source === 'object' ? source : {};
    const first = String(nested.first_name || nested.firstName || '').trim();
    const last = String(nested.last_name || nested.lastName || '').trim();
    const email = String(nested.email || '').trim();
    const phone = String(nested.phone_number || nested.phoneNumber || nested.phone || '').trim();
    const contact = String(nested.way_to_contact || nested.wayToContact || '').trim();
    if (first) widgetCustomerDetails.first = first;
    if (last) widgetCustomerDetails.last = last;
    if (email) widgetCustomerDetails.email = email;
    if (phone) widgetCustomerDetails.phone = phone;
    if (contact) widgetCustomerDetails.contact = contact;
  }

  function readWidgetCustomerFields() {
    rememberWidgetCustomer({
      first_name: widgetInputByName('firstName')?.value,
      last_name: widgetInputByName('lastName')?.value,
      email: widgetInputByName('email')?.value,
      phone_number: widgetInputByName('phoneNumber')?.value,
      way_to_contact: widgetInputByName('wayToContact')?.value,
    });
  }

  function widgetCustomerRecord() {
    const name = `${widgetCustomerDetails.first} ${widgetCustomerDetails.last}`.trim();
    return {
      name,
      first: widgetCustomerDetails.first,
      last: widgetCustomerDetails.last,
      email: widgetCustomerDetails.email,
      phone: widgetCustomerDetails.phone,
      contact: widgetCustomerDetails.contact,
    };
  }

  function bindWidgetCustomerListener() {
    const root = document.getElementById('tireconnect');
    if (!root || root.dataset.customerListen === 'true') return;
    root.dataset.customerListen = 'true';
    const capture = () => readWidgetCustomerFields();
    ['input', 'change'].forEach((type) => root.addEventListener(type, capture, true));
  }

  function linkedTiresForAppointment() {
    return (selectedQuote?.tires || []).map((tire, index) => ({
      linkId: `new-widget:${index}`,
      source: 'purchased',
      type: 'new_tire',
      brand: tire.brand || '',
      model: tire.model || '',
      size: tire.size || '',
      qty: Math.max(1, Number(tire.qty) || 1),
      unitPrice: Number(tire.price) || 0,
      partNumber: tire.partNumber || '',
    }));
  }

  function installationAppointmentForOrder() {
    if (selectedFulfillment() !== 'Installation' || !installLocationReady()) return null;
    const date = String(document.querySelector('[data-install-date]')?.value || installSlot?.date || '').trim();
    const time = String(document.querySelector('[data-install-time]')?.value || installSlot?.time || '').trim();
    const plate = installPlateValue();
    if (!date || !time || plate.length < 2) return null;
    if (!mobileInstallReady().ok) return null;
    const booking = installBookingQuote();
    const priced = booking.ok ? booking.priced : null;
    const qty = booking.ok ? booking.quantity : selectedTireQty();
    const serviceSubtotal = Number(priced?.serviceSubtotal || 0);
    const hstAmount = Number(priced?.hstAmount || 0);
    const totalWithHst = Number(priced?.totalWithHst || 0);
    return {
      serviceId: 'off-rim-swap',
      serviceName: `Off-rim swap + balance × ${qty}`,
      startingPrice: serviceSubtotal,
      serviceSubtotal,
      hstAmount,
      totalWithHst,
      taxRate: Number(priced?.taxRate || 0.13),
      depositAmount: totalWithHst,
      remainingBalance: 0,
      paymentStatus: 'paid',
      preferredDate: date,
      preferredTimeWindow: time,
      vehiclePlateNumber: plate,
      numberOfTires: qty,
      tireSize: selectedQuote?.tires?.[0]?.size || '',
      installLocation: installLocation === 'mobile' ? 'mobile' : 'shop',
      city: installLocation === 'mobile' ? installCityValue() : 'Milton',
      postalCode: installLocation === 'mobile' ? installPostalValue() : '',
      fullServiceAddress: installLocation === 'mobile' ? installAddressValue() : '600 Harrop Drive, Milton, Ontario',
      additionalNotes: 'Booked from the new tire order. The customer details came from the tire checkout, and installation is included in that payment.',
      linkedTires: linkedTiresForAppointment(),
      newTirePurchasedAt: new Date().toISOString(),
    };
  }

  function totalsFromWidget() {
    const text = widgetPlainText();
    const moneyMatch = (pattern) => Number(String(text.match(pattern)?.[1] || '').replace(/,/g, '')) || 0;
    return {
      subtotal: moneyMatch(/sub-total[:\s]*\$([\d,.]+)/i),
      tax: moneyMatch(/taxes[:\s]*\$([\d,.]+)/i),
      total: moneyMatch(/(?:payment due|total price)[:\s]*\$([\d,.]+)/i),
    };
  }

  function orderNotifyKey(payload) {
    const items = (payload.items || []).map((item) => (
      `${item.qty || 1}-${item.brand || ''}-${item.size || ''}-${item.partNumber || ''}`
    )).join(',');
    return [
      payload.orderNumber || '',
      payload.customer?.email || '',
      payload.fulfillment || '',
      items,
    ].join('|');
  }

  function successMessage(fulfillment) {
    return fulfillment === 'Installation'
      ? 'Off-rim swap + balance booked with these tires.'
      : 'Order placed. You can pick up the tires whenever the shop is open, 8:00 AM to 8:00 PM. No appointment is needed.';
  }

  function roundMoney(value) {
    return Math.round(Number(value || 0) * 100) / 100;
  }

  function selectedTireQty() {
    const tires = selectedQuote?.tires || [];
    const qty = tires.reduce((sum, tire) => sum + (Number(tire.qty) || 1), 0);
    return Math.min(4, Math.max(1, qty || 4));
  }

  function panelInstallationAppointment() {
    if (selectedFulfillment() !== 'Installation' || !installSlot?.date || !installSlot?.time) return null;
    const qty = selectedTireQty();
    const serviceSubtotal = qty * 25;
    const hstAmount = roundMoney(serviceSubtotal * 0.13);
    const totalWithHst = roundMoney(serviceSubtotal + hstAmount);
    const depositAmount = roundMoney(totalWithHst * 0.2);
    return {
      type: 'appointment',
      serviceId: `mount-balance-${qty}`,
      serviceName: `Mount & Balance - ${qty} Tire${qty === 1 ? '' : 's'}`,
      startingPrice: serviceSubtotal,
      serviceSubtotal,
      hstAmount,
      totalWithHst,
      taxRate: 0.13,
      depositAmount,
      remainingBalance: roundMoney(totalWithHst - depositAmount),
      preferredDate: installSlot.date,
      preferredTimeWindow: installSlot.time,
      numberOfTires: qty,
      tireSize: selectedQuote?.tires?.[0]?.size || '',
      city: 'Milton',
      fullServiceAddress: 'To be confirmed with the new tire installation',
      parkingAccessNotes: 'Booked with new tire order',
      additionalNotes: 'Mock or widget new-tire installation booking.',
      awaitingNewTireOrder: true,
      source: 'new-tires',
    };
  }

  function pendingInstallationAppointments() {
    let fromCart = [];
    try {
      fromCart = (window.EastCordAccount?.getCart?.() || []).filter((item) => {
        if (item?.type !== 'appointment') return false;
        if (item.newTireOrderId) return false;
        return item.awaitingNewTireOrder || item.source === 'new-tires' || String(item.serviceId || '').startsWith('mount-balance');
      });
    } catch (error) {
      fromCart = [];
    }
    const panel = panelInstallationAppointment();
    if (!panel) return fromCart;
    const already = fromCart.some((item) => (
      item.preferredDate === panel.preferredDate && item.preferredTimeWindow === panel.preferredTimeWindow
    ));
    return already ? fromCart : [panel, ...fromCart];
  }

  function linkCartAppointmentsToOrder(orderId, appointmentIds = []) {
    if (!orderId || !window.EastCordAccount?.getCart || !window.EastCordAccount?.saveCart) return;
    const unused = [...appointmentIds].filter(Boolean);
    const next = window.EastCordAccount.getCart().map((item) => {
      if (item?.type !== 'appointment' || item.newTireOrderId) return item;
      if (!(item.awaitingNewTireOrder || item.source === 'new-tires' || String(item.serviceId || '').startsWith('mount-balance'))) {
        return item;
      }
      const matched = unused.findIndex((id) => id === item.bookingId);
      const bookingId = matched >= 0 ? unused.splice(matched, 1)[0] : (unused.shift() || item.bookingId);
      return {
        ...item,
        newTireOrderId: orderId,
        bookingId,
        awaitingNewTireOrder: false,
        source: 'new-tires',
      };
    });
    window.EastCordAccount.saveCart(next);
    window.EastCordAccount.saveCustomerCart?.('appointment', next).catch(() => {});
  }

  function readGuestCustomer(root = document) {
    const name = String(root.querySelector('[data-guest-name]')?.value || guestCustomer.name || '').trim();
    const email = String(root.querySelector('[data-guest-email]')?.value || guestCustomer.email || '').trim();
    const phone = String(root.querySelector('[data-guest-phone]')?.value || guestCustomer.phone || '').trim();
    if (!name || !email || !phone) {
      return { ok: false, message: 'Enter your name, email, and phone before payment.', customer: { name, email, phone } };
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return { ok: false, message: 'Enter a valid email address.', customer: { name, email, phone } };
    }
    if (phone.replace(/\D/g, '').length < 10) {
      return { ok: false, message: 'Enter a phone number with at least 10 digits.', customer: { name, email, phone } };
    }
    return { ok: true, customer: { name, email, phone } };
  }

  function copyGuestIntoCheckout(customer) {
    const form = document.querySelector('[data-eastcord-checkout-form]');
    if (!form || !customer) return;
    const name = form.querySelector('[data-guest-name]');
    const email = form.querySelector('[data-guest-email]');
    const phone = form.querySelector('[data-guest-phone]');
    if (name) name.value = customer.name || '';
    if (email) email.value = customer.email || '';
    if (phone) phone.value = customer.phone || '';
  }

  function memberGate() {
    guestCheckoutReady = true;
    return { ok: true };
  }

  function captureQuoteFromWidgetEvent(event, { replace = true, allowScrape = false } = {}) {
    const quote = quoteFromWidgetPayload(event);
    if (quote) applyCapturedQuote(quote, { replace, allowScrape, scroll: false });
    return quote;
  }

  function isCompletedOrderStatus(status) {
    return /^(submitted|success|succeeded|paid|complete|completed|confirmed|approved)$/.test(status);
  }

  function isWidgetOrderConfirmedPage() {
    const text = widgetPlainText().replace(/\s+/g, ' ');
    const hash = window.location.hash || '';
    if (isWidgetCheckoutPage() || isWidgetSearchFormPage()) return false;
    if (/thank you for your (order|purchase)|your order (?:has been|was) (?:placed|submitted|received)|order (?:placed|submitted) successfully|payment (?:was )?successful|we (?:have )?received your order/i.test(text)) {
      return true;
    }
    return /(?:thank|success|complete|confirmation)/i.test(hash)
      && !/summary|quote|search|results/i.test(hash)
      && /order|thank|payment/i.test(text);
  }

  function orderNumberFromText(text) {
    const match = String(text || '').match(/order\s*(?:#|number|no\.?)\s*[:#]?\s*([A-Z0-9][A-Z0-9-]{2,})/i);
    const value = String(match?.[1] || '').trim();
    if (!value || /^(summary|number|submitted|placed|received|complete|completed|successful)$/i.test(value)) return '';
    return value;
  }

  function itemsFromWidgetPayload(data) {
    const fromEvent = (quoteFromWidgetPayload(data)?.tires || []).filter((tire) => isUsableTire(tire));
    const fromSelected = selectedQuote?.tires || [];
    const fromSnapshot = readCheckoutSnapshot()?.tires || [];
    const saved = fromSelected.length ? fromSelected : fromSnapshot;
    if (!fromEvent.length) return saved;
    if (!saved.length) return fromEvent;
    return fromEvent.map((tire, index) => mergeTire(saved[index] || saved[0] || {}, tire));
  }

  let confirmationWatchKey = '';

  function watchWidgetOrderConfirmation() {
    if (!isWidgetOrderConfirmedPage()) return;
    const text = widgetPlainText();
    if (lastSavedOrder?.id && !orderNumberFromText(text)) return;
    const key = orderNumberFromText(text) || text.replace(/\s+/g, ' ').slice(0, 180);
    if (!key || key === confirmationWatchKey) return;
    confirmationWatchKey = key;
    handleWidgetOrderComplete({
      status: 'submitted',
      order_number: orderNumberFromText(text),
      notes_extra: 'Saved from the TireConnect confirmation screen.',
    }, 'widget-confirmation').then((result) => {
      if (!result?.saved && currentProfile) confirmationWatchKey = '';
    });
  }

  async function handleWidgetOrderComplete(event, source = 'callback') {
    const data = eventPayload(event);
    const status = String(data.status || data.order_status || '').toLowerCase();
    logFlow(`checkout.complete.${source}`, { status, data });
    captureQuoteFromWidgetEvent(event);
    readWidgetCustomerFields();
    const summaryCustomer = readSummaryCustomer();
    const customer = summaryCustomer.ok && summaryCustomer.customer?.email
      ? {
        name: summaryCustomer.customer.name,
        email: summaryCustomer.customer.email,
        phone: summaryCustomer.customer.phone,
      }
      : customerFromWidgetPayload(event);
    const localDemo = source === 'demo' && isLocalHost();
    if (localDemo) {
      if (!customer.name) customer.name = 'Demo Customer';
      if (!customer.email) customer.email = `burnertestin+mock-${Date.now()}@gmail.com`;
      if (!customer.phone) customer.phone = '3658225553';
    } else if (currentProfile) {
      if (!customer.name) customer.name = currentProfile.name || 'EastCord customer';
      if (!customer.email) customer.email = currentProfile.email || '';
      if (!customer.phone) customer.phone = phoneValue() || customer.phone || 'Not provided';
    }
    let items = itemsFromWidgetPayload(data);
    const detailsPending = !items.length;
    if (detailsPending) {
      items = [{
        brand: 'New tires',
        model: '',
        size: '',
        qty: 1,
        price: 0,
        partNumber: '',
        detailsPending: true,
      }];
    }
    logFlow('supabase.prepare', { customer, items, detailsPending, fulfillment: selectedFulfillment() });
    if (!customer.email || !customer.name || !customer.phone) {
      logFlow('supabase.skipped', 'Missing guest customer details.');
      setFulfillmentMessage('Enter your name, email, and phone on the order page before continuing.', true);
      return { saved: false };
    }
    const nested = data.quote && typeof data.quote === 'object' ? data.quote : data;
    const widgetCustomer = data.customer && typeof data.customer === 'object' ? data.customer : {};
    const address = widgetCustomer.address || {};
    const addressLine = [
      address.address_line_1 || address.address_1,
      address.address_line_2 || address.address_2,
      address.city,
      address.province,
      address.postal_code,
      address.country,
    ].filter(Boolean).join(', ');
    const scrapedTotals = totalsFromWidget();
    const snapshot = readCheckoutSnapshot();
    const orderNumber = String(
      data.order_number || nested.order_number || orderNumberFromText(widgetPlainText()) || '',
    ).trim();
    return saveWidgetOrderToAccount({
      customer,
      fulfillment: source === 'demo' && isLocalHost() ? 'Installation' : selectedFulfillment(),
      items,
      detailsPending,
      notes: [
        detailsPending ? '' : (formatQuoteSummary(selectedQuote) || fulfillmentNote()),
        detailsPending ? 'Tire details were not copied from TireConnect.' : '',
        addressLine ? `Address: ${addressLine}` : '',
        widgetCustomer.notes ? `Widget notes: ${widgetCustomer.notes}` : '',
        installShopNote(),
        data.notes_extra || '',
        source === 'demo' || source === 'widget-checkout'
          ? 'Local widget test checkout. No live card was charged.'
          : 'Paid in the TireConnect widget checkout.',
      ].filter(Boolean).join('\n'),
      vehicle: {
        ...(selectedQuote?.vehicle && typeof selectedQuote.vehicle === 'object' ? selectedQuote.vehicle : {}),
        ...(snapshot?.vehicle && typeof snapshot.vehicle === 'object' ? snapshot.vehicle : {}),
        ...(nested.vehicle && typeof nested.vehicle === 'object' ? nested.vehicle : {}),
        ...(installPlateValue() ? { plate: installPlateValue() } : {}),
      },
      orderNumber,
      recordedLocally: source === 'demo' || source === 'widget-checkout',
      appointments: installationAppointmentForOrder() ? [installationAppointmentForOrder()] : [],
      totals: {
        subtotal: nested.subtotal ?? data.subtotal ?? scrapedTotals.subtotal,
        tax: nested.total_tax ?? data.total_tax ?? scrapedTotals.tax,
        total: nested.total_price ?? data.total_price ?? scrapedTotals.total,
        deposit: data.deposit_payment,
        outstanding: data.outstanding_balance,
      },
    });
  }

  function mockSubmittedOrderPayload(overrides = {}) {
    const names = splitName(currentProfile?.name || 'Demo Customer');
    const tire = selectedQuote?.tires?.[0] || {
      brand: 'Toyo',
      model: 'Celsius',
      size: '215/50R17',
      qty: 4,
      price: 159.99,
      partNumber: '128430',
    };
    const qty = Math.max(1, Number(tire.qty) || 4);
    const unit = Number(tire.price) || 159.99;
    const subtotal = Math.round(unit * qty * 100) / 100;
    const payload = {
      status: 'submitted',
      order_number: `demo-${Date.now()}`,
      total_price: subtotal,
      subtotal,
      total_tax: 0,
      quote: {
        tires: [{
          brand_name: tire.brand || 'Toyo',
          model_name: tire.model || 'Celsius',
          size: tire.size || '215/50R17',
          quantity: qty,
          part_number: tire.partNumber || '128430',
          price: unit,
        }],
        vehicle: selectedQuote?.vehicle || { year: 2022, make: 'Honda', model: 'Civic' },
      },
      customer: {
        first_name: names.first_name,
        last_name: names.last_name,
        email: currentProfile?.email || `burnertestin+mock-${Date.now()}@gmail.com`,
        phone_number: phoneValue() || '3658225553',
      },
    };
    return { ...payload, ...overrides };
  }

  function isDemoOrderEnabled() {
    return isLocalHost();
  }

  function syncDemoOrderButton() {
    const button = document.querySelector('[data-new-tire-demo-order]');
    const hint = document.querySelector('[data-new-tire-demo-hint]');
    if (!button) return;
    const enabled = isDemoOrderEnabled();
    button.hidden = !enabled;
    if (hint) hint.hidden = !enabled;
    if (button.dataset.bound === 'true') return;
    button.dataset.bound = 'true';
    button.addEventListener('click', () => {
      logFlow('demo.buttonClick');
      simulateSubmittedOrder();
    });
  }

  function openInstallationFromWidget(event) {
    if (event) {
      rejectWidgetEvent(event);
      captureQuoteFromWidgetEvent(event);
    }
    simulateSubmittedOrder();
  }

  function openLocalInstallationBooking() {
    if (!isLocalHost()) return;
    if (!hasCapturedTire()) {
      const restored = quoteFromWidget() || readStoredQuote();
      if (restored) applyCapturedQuote(restored, { replace: false, scroll: false });
    }
    if (!hasCapturedTire()) {
      setFulfillmentMessage('Select a tire in the search first. Installation booking opens with those tires linked to your account.', true);
      syncFulfillmentUi();
      return;
    }
    simulateSubmittedOrder();
  }

  async function simulateSubmittedOrder(overrides = {}) {
    if (!isLocalHost()) return { saved: false };
    logFlow('demo.simulateSubmittedOrder.start');
    const button = document.querySelector('[data-new-tire-demo-order]');
    if (!hasCapturedTire()) {
      setFulfillmentMessage('Select a tire in the search first, then use Mock order.', true);
      syncFulfillmentUi();
      return { saved: false };
    }
    if (selectedFulfillment() === 'Installation') {
      if (!installLocationReady()) {
        setFulfillmentMessage(mobileServiceEnabled()
          ? 'Choose mobile service or the EastCord shop to continue.'
          : 'Choose the EastCord shop to continue. Mobile service is coming soon.', true);
        syncFulfillmentUi();
        return { saved: false };
      }
      const mobileReady = mobileInstallReady();
      if (!mobileReady.ok) {
        setFulfillmentMessage(mobileReady.message, true);
        syncFulfillmentUi();
        document.querySelector(mobileReady.focus)?.focus();
        return { saved: false };
      }
      if (installPlateValue().length < 2) {
        setFulfillmentMessage('Enter the license plate for this installation.', true);
        syncFulfillmentUi();
        document.querySelector('[data-install-plate]')?.focus();
        return { saved: false };
      }
    }
    if (button) {
      button.disabled = true;
      button.textContent = 'Saving mock order…';
    }
    try {
      const payload = mockSubmittedOrderPayload(overrides);
      logFlow('demo.mockPayload', payload);
      applyCapturedQuote(quoteFromWidgetPayload(payload) || selectedQuote, { replace: false, scroll: false });
      const result = await handleWidgetOrderComplete(payload, 'demo');
      logFlow('demo.simulateSubmittedOrder.done', result);
      return result;
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = 'Mock order';
      }
    }
  }

  async function signInGuestForBooking(guestSignIn) {
    const client = window.EastCordAccount?.getSupabaseClient?.();
    const tokenHash = String(guestSignIn?.tokenHash || '').trim();
    if (!client || !tokenHash) return false;
    const { error } = await client.auth.verifyOtp({
      token_hash: tokenHash,
      type: guestSignIn.type || 'magiclink',
    });
    if (error) {
      logFlow('guest.signIn.failed', error.message || error);
      return false;
    }
    currentProfile = await window.EastCordAccount.getCurrentProfile?.() || null;
    logFlow('guest.signIn.ready', { signedIn: Boolean(currentProfile) });
    return Boolean(currentProfile);
  }

  async function saveWidgetOrderToAccount(payload, options = {}) {
    const key = orderNotifyKey(payload);
    logFlow('supabase.submit.start', payload);
    if (key && key === lastNotifiedOrderKey) {
      logFlow('supabase.submit.duplicate', key);
      return { saved: true, duplicate: true, orderId: lastSavedOrder?.id || '' };
    }

    try {
      const token = currentProfile ? await window.EastCordAccount?.getAccessToken?.() : '';
      logFlow('supabase.submit.auth', { hasToken: Boolean(token), guest: !currentProfile });
      if (currentProfile && !token) {
        setFulfillmentMessage(
          'The header still shows you as signed in, but EastCord could not read your login token. Log out, log in, then try Mock order again.',
          true,
        );
        return { saved: false };
      }
      const response = await fetch('/.netlify/functions/save-new-tire-widget-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(payload),
      });
      const data = await response.json().catch(() => ({}));
      logFlow('supabase.submit.response', {
        status: response.status,
        orderId: data.orderId || '',
        guestSignIn: Boolean(data.guestSignIn?.tokenHash),
      });
      if (!response.ok) {
        if (response.status === 401 && isLocalHost() && payload.recordedLocally && !options.retriedAuth) {
          const client = window.EastCordAccount?.getSupabaseClient?.();
          await client?.auth?.signOut?.().catch(() => {});
          currentProfile = null;
          return saveWidgetOrderToAccount({
            ...payload,
            customer: {
              name: 'Demo Customer',
              email: `burnertestin+mock-${Date.now()}@gmail.com`,
              phone: '3658225553',
            },
            orderNumber: `demo-${Date.now()}`,
          }, { retriedAuth: true });
        }
        setFulfillmentMessage(
          data.message
            || (payload.recordedLocally
              ? 'The demo order could not be saved to your account.'
              : 'Checkout finished in the tire search. EastCord still needs to save this order to your account.'),
          true,
        );
        return { saved: false };
      }
      lastNotifiedOrderKey = key;
      rememberConfirmedOrder(data.orderId, payload.fulfillment);
      clearCheckoutSnapshot();
      linkCartAppointmentsToOrder(data.orderId, data.appointmentIds || []);
      const wantsInstall = payload.fulfillment === 'Installation' && data.orderId;
      const booked = wantsInstall && (data.appointmentIds || []).length > 0;
      if (booked) {
        setFulfillmentMessage('Off-rim swap + balance booked with these tires.', false);
        return {
          saved: true,
          orderId: data.orderId || '',
          appointmentIds: data.appointmentIds || [],
          appointmentCount: Number(data.appointmentCount || 0),
        };
      }
      if (wantsInstall) {
        setFulfillmentMessage('Off-rim swap + balance is booked with this tire order.', false);
        return { saved: true, orderId: data.orderId || '' };
      }
      setFulfillmentMessage(
        payload.recordedLocally
          ? `Mock order saved. Tire order ${data.orderId || ''} is in your account.`
          : successMessage(payload.fulfillment),
        false,
      );
      if (!payload.recordedLocally) {
        try {
          sessionStorage.removeItem(QUOTE_STORAGE_KEY);
        } catch (error) {
          /* ignore */
        }
      }
      logFlow('supabase.submit.saved', {
        orderId: data.orderId || '',
        alreadySaved: data.alreadySaved,
      });
      return {
        saved: true,
        orderId: data.orderId || '',
        appointmentIds: data.appointmentIds || [],
        appointmentCount: Number(data.appointmentCount || 0),
      };
    } catch (error) {
      logFlow('supabase.submit.error', error);
      const detail = String(error?.message || error || '');
      const unreachable = /failed to fetch|networkerror|load failed|network request failed/i.test(detail);
      setFulfillmentMessage(
        payload.recordedLocally
          ? (unreachable
            ? 'The demo order could not reach the local save function. Keep npm run dev running at http://localhost:8888, refresh this page, then try Mock order again.'
            : `The demo order could not be saved. ${detail || 'Try again.'}`)
          : 'Checkout finished in the tire search. If it does not appear on My Account, contact info@eastcordtires.ca.',
        true,
      );
      return { saved: false };
    }
  }

  function bindWidgetEvents(target) {
    if (!target || typeof target.on !== 'function') return;
    if (boundWidgets.has(target)) return;
    boundWidgets.add(target);
    rememberWidget(target);
    logFlow('widget.eventsBound');

    const listen = (name, handler) => {
      target.on(name, (event) => {
        logFlow(`callback.${name}`, eventPayload(event));
        return handler(event);
      });
    };
    const listenOptional = (name, handler) => {
      try {
        listen(name, handler);
      } catch (error) {
        logFlow(`callback.${name}.unsupported`);
      }
    };

    listen('onTireSearchResults', (event) => {
      clearQuote();
      hideHighlightOverlay({ clearHold: true });
      rememberSearchTires(eventPayload(event));
      resolveWidgetEvent(event);
    });
    listen('onTireSelect', (event) => {
      const fromEvent = quoteFromSelectEvent(eventPayload(event));
      const fromCard = quoteFromCard(lastClickedCard || highlightedCard);
      applyCapturedQuote(fromEvent || fromCard, { replace: false });
      if (fromCard) applyCapturedQuote(fromCard, { replace: false, scroll: false });
      scheduleHighlightRefresh();
      pushCustomerIntoWidget();
      resolveWidgetEvent(event);
    });
    listen('onSummaryInitiated', (event) => {
      applyCapturedQuote(quoteFromWidgetPayload(event) || quoteFromSelectEvent(eventPayload(event)), { allowScrape: true });
      applyQuantityFromPayload(event);
      pushCustomerIntoWidget();
      resolveWidgetEvent(event);
    });
    [
      'onTireQuantityChange',
      'onTireQuantityChanged',
      'onQuantityChange',
      'onQuantityChanged',
      'onCartUpdated',
      'onSummaryUpdated',
      'onQuoteUpdated',
    ].forEach((name) => {
      listenOptional(name, (event) => {
        const quote = quoteFromSelectEvent(eventPayload(event)) || quoteFromWidgetPayload(event);
        if (quote) applyCapturedQuote(quote, { scroll: false });
        applyQuantityFromPayload(event);
        resolveWidgetEvent(event);
      });
    });
    listen('onPageChanged', (event) => {
      const page = String(eventPayload(event).page || event?.page || '');
      logFlow('checkout.pageChanged', page);
      if (clearQuoteForWidgetSearch(page)) {
        resolveWidgetEvent(event);
        return;
      }
      noteWidgetPage(page);
      if (/summary|quote|order|checkout|payment/i.test(page)) {
        applyCapturedQuote(quoteFromHash() || selectedQuote, { allowScrape: true });
        pushCustomerIntoWidget();
      }
      syncSummaryLayout();
      syncCheckoutLoginWall();
      advanceOrderDetailsToCard();
      resolveWidgetEvent(event);
    });
    listen('onResultsReviseClick', (event) => {
      didAutoScroll = false;
      hideHighlightOverlay({ clearHold: true });
      resolveWidgetEvent(event);
    });
    listen('onResultsReviseClicked', (event) => {
      didAutoScroll = false;
      hideHighlightOverlay({ clearHold: true });
      resolveWidgetEvent(event);
    });
    listen('onAppointmentClick', (event) => {
      captureQuoteFromWidgetEvent(event);
      rejectWidgetEvent(event);
      setFulfillmentMessage('The off-rim swap is booked with this tire order.', false);
      syncFulfillmentUi();
    });
    const handleOrderClick = (event) => {
      logFlow('checkout.orderClick', eventPayload(event));
      const prepared = prepareWidgetPayment(event);
      if (prepared === 'blocked') return;
      if (prepared === 'passthrough') {
        const gate = memberGate();
        if (!gate.ok) {
          if (isDemoOrderEnabled()) {
            openInstallationFromWidget(event);
            return;
          }
          rejectWidgetEvent(event);
          setFulfillmentMessage(gate.message, true);
          syncFulfillmentUi();
          scrollToFulfillment();
          return;
        }
        pushCustomerIntoWidget();
      }
      captureQuoteFromWidgetEvent(event);
      resolveWidgetEvent(event);
      window.setTimeout(beginOrderDetailsSkip, 400);
    };
    listen('onEcommerceOrderClick', handleOrderClick);
    listen('onOrderClick', handleOrderClick);
    listen('onOrderInitiated', (event) => {
      logFlow('checkout.orderInitiated', eventPayload(event));
      const prepared = prepareWidgetPayment(event);
      if (prepared === 'blocked') return;
      if (prepared === 'passthrough') {
        const gate = memberGate();
        if (!gate.ok) {
          if (isDemoOrderEnabled()) {
            openInstallationFromWidget(event);
            return;
          }
          rejectWidgetEvent(event);
          setFulfillmentMessage(gate.message, true);
          syncFulfillmentUi();
          scrollToFulfillment();
          return;
        }
        pushCustomerIntoWidget();
      }
      captureQuoteFromWidgetEvent(event);
      resolveWidgetEvent(event);
      window.setTimeout(beginOrderDetailsSkip, 400);
    });
    listen('onEcommerceOrder', (event) => {
      const status = String(eventPayload(event).status || '').toLowerCase();
      logFlow('checkout.ecommerceOrder', { status, payload: eventPayload(event) });
      captureQuoteFromWidgetEvent(event);
      resolveWidgetEvent(event);
      if (isCompletedOrderStatus(status)) {
        handleWidgetOrderComplete(event, 'onEcommerceOrder');
        return;
      }
      pushCustomerIntoWidget();
    });
    listen('onOrderSubmitted', (event) => {
      resolveWidgetEvent(event);
      handleWidgetOrderComplete(event, 'onOrderSubmitted');
    });
    [
      'onOrderComplete',
      'onOrderCompleted',
      'onCheckoutSuccess',
      'onPaymentSuccess',
      'onEcommerceOrderSuccess',
    ].forEach((name) => {
      listenOptional(name, (event) => {
        resolveWidgetEvent(event);
        handleWidgetOrderComplete(event, name);
      });
    });
    listen('onLead', (event) => {
      rememberWidgetCustomer(eventPayload(event).customer || eventPayload(event));
      readWidgetCustomerFields();
      captureQuoteFromWidgetEvent(event);
      pushCustomerIntoWidget();
      resolveWidgetEvent(event);
    });
    [
      'onCustomerInfo',
      'onCustomerUpdated',
      'onCustomerInfoUpdated',
      'onContactInfo',
    ].forEach((name) => {
      listenOptional(name, (event) => {
        rememberWidgetCustomer(eventPayload(event).customer || eventPayload(event));
        readWidgetCustomerFields();
        resolveWidgetEvent(event);
      });
    });
  }

  function widgetButtonLabel(el) {
    return String(el?.textContent || el?.value || '').replace(/\s+/g, ' ').trim();
  }

  function isElementVisible(el) {
    if (!el?.isConnected || !el.getBoundingClientRect) return false;
    const rect = el.getBoundingClientRect();
    if (rect.width < 8 || rect.height < 8) return false;
    const style = el.ownerDocument?.defaultView?.getComputedStyle?.(el);
    if (!style) return true;
    return style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) !== 0;
  }

  function isLeafButton(el, test) {
    if (!el || el.nodeType !== 1 || !test(widgetButtonLabel(el))) return false;
    return ![...el.children].some((child) => test(widgetButtonLabel(child)));
  }

  function isSelectCtaLabel(text) {
    return isOutTheDoorLabel(text) || /^(add to cart|place order)$/i.test(text);
  }

  function isCheckoutCtaLabel(text) {
    return /^(place\s+order|order|order now|checkout|pay now|continue to (order|checkout|payment))$/i.test(String(text || '').trim());
  }

  function clickClickable(el) {
    const clickable = el.closest?.('button, a, [role="button"]') || el;
    if (typeof clickable.scrollIntoView === 'function') {
      clickable.scrollIntoView({ block: 'center', inline: 'nearest' });
    }
    clickable.click();
  }

  function findVisibleWidgetButtons(test) {
    return collectWidgetElements(document.getElementById('tireconnect'))
      .filter((el) => isLeafButton(el, test) && isElementVisible(el));
  }

  function clickWidgetSelectCta() {
    const scoped = collectWidgetElements(highlightedCard || lastClickedCard || document.getElementById('tireconnect'))
      .filter((el) => isLeafButton(el, isSelectCtaLabel) && isElementVisible(el));
    const buttons = scoped.length ? scoped : findVisibleWidgetButtons(isSelectCtaLabel);
    if (!buttons.length) return false;
    clickClickable(buttons[0]);
    return true;
  }

  function findCheckoutButtons() {
    return findVisibleWidgetButtons(isCheckoutCtaLabel).filter((el) => {
      const text = widgetButtonLabel(el);
      if (isOutTheDoorLabel(text) || /^add to cart$/i.test(text)) return false;
      return true;
    }).sort((a, b) => {
      const aOrder = /^order/i.test(widgetButtonLabel(a)) ? 0 : 1;
      const bOrder = /^order/i.test(widgetButtonLabel(b)) ? 0 : 1;
      return aOrder - bOrder;
    });
  }

  function clickWidgetCheckoutCta() {
    const buttons = findCheckoutButtons();
    if (!buttons.length) return false;
    clickClickable(buttons[0]);
    return true;
  }

  function waitUntil(test, timeoutMs) {
    return new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (test()) return resolve(true);
        if (Date.now() - started >= timeoutMs) return resolve(false);
        window.setTimeout(tick, 150);
      };
      tick();
    });
  }

  function submitOrderRequest(event) {
    event.preventDefault();
    logFlow('panel.formSubmit');
    const gate = memberGate();
    if (!gate.ok) {
      setFulfillmentMessage(gate.message, true);
      syncFulfillmentUi();
      return;
    }
    pushCustomerIntoWidget();
  }

  function initTireConnect() {
    const config = window.EASTCORD_TIRECONNECT_CONFIG || {};
    const apiKey = String(config.apiKey || '').trim();
    const container = document.getElementById('tireconnect');

    if (!container || !apiKey) {
      logFlow('widget.init.missingConfig', { hasContainer: Boolean(container), hasApiKey: Boolean(apiKey) });
      showFallback();
      return;
    }

    if (!window.TCWidget || typeof window.TCWidget.init !== 'function') {
      console.error('[EastCord TireConnect] TireConnect widget script did not load.');
      showFallback();
      return;
    }

    try {
      logFlow('widget.init.start');
      bindWidgetEvents(window.TCWidget);
      const initialized = window.TCWidget.init({
        apikey: apiKey,
        container: 'tireconnect',
      });
      if (initialized && typeof initialized.then === 'function') {
        initialized.then((widget) => {
          logFlow('widget.init.ready');
          rememberWidget(widget);
          bindWidgetEvents(widget);
          pushCustomerIntoWidget();
          onWidgetDomChanged();
        }).catch((error) => {
          console.error('[EastCord TireConnect] Widget initialization failed.', error);
          showFallback();
        });
      }
    } catch (error) {
      console.error('[EastCord TireConnect] Widget initialization failed.', error);
      showFallback();
    }
  }

  function isTireConnectMessage(event) {
    const origin = String(event.origin || '');
    if (/tireconnect/i.test(origin)) return true;
    const data = event.data;
    if (!data || typeof data !== 'object') return false;
    const type = String(data.type || data.event || data.name || '');
    return Boolean(data.order_number || /onEcommerceOrder|onOrderSubmitted|order.?submitted/i.test(type));
  }

  function handleWidgetMessage(event) {
    if (!isTireConnectMessage(event)) return;
    logFlow('postMessage', { origin: event.origin, data: event.data });
    const data = eventPayload(event.data);
    const type = String(data.type || data.event || data.name || '');
    const status = String(data.status || data.order_status || '').toLowerCase();
    const quote = quoteFromSelectEvent(data) || quoteFromWidgetPayload(data);
    if (quote) applyCapturedQuote(quote, { scroll: false });
    applyQuantityFromPayload(data);
    if (isCompletedOrderStatus(status) || /order.?(submitted|complete|completed|paid|success)/i.test(type)) {
      handleWidgetOrderComplete(data, 'postMessage');
    }
  }

  function bindPage() {
    document.querySelector('[data-new-tire-fulfillment-form]')?.addEventListener('change', (event) => {
      if (event.target.name !== 'Fulfillment Preference') return;
      fulfillmentChosenByUser = true;
      logFlow('panel.fulfillmentChanged', selectedFulfillment());
      rememberCheckoutSnapshot();
      document.querySelectorAll('[data-choice-info]').forEach((button) => {
        const tip = document.getElementById(button.getAttribute('aria-controls') || '');
        if (tip) tip.hidden = true;
        button.setAttribute('aria-expanded', 'false');
      });
      syncFulfillmentUi();
      pushCustomerIntoWidget();
      syncInstallService();
    });
    document.querySelector('[data-install-location-options]')?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-install-location-option]');
      if (!button || button.disabled) return;
      const choice = button.dataset.installLocationOption;
      const mobileAllowed = window.EastCordCapabilities?.mobileServiceEnabled?.() === true;
      installLocation = choice === 'shop' || (choice === 'mobile' && mobileAllowed) ? choice : '';
      logFlow('panel.installLocation', installLocation);
      syncInstallDetails();
    });
    document.querySelector('[data-install-date]')?.addEventListener('change', syncInstallSlotChoices);
    document.querySelector('[data-install-time-toggle]')?.addEventListener('click', () => {
      const list = document.querySelector('[data-install-time-list]');
      const toggle = document.querySelector('[data-install-time-toggle]');
      if (!list || !toggle) return;
      const open = list.hidden;
      list.hidden = !open;
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    document.querySelector('[data-install-time-list]')?.addEventListener('click', (event) => {
      const choice = event.target.closest('[data-time-value]');
      if (!choice || choice.disabled) return;
      chooseInstallTime(choice.dataset.timeValue);
    });
    document.querySelector('[data-book-and-pay]')?.addEventListener('click', bookAndPayInstallation);
    window.addEventListener('scroll', syncOrderButtonDock, { passive: true });
    window.addEventListener('resize', syncOrderButtonDock);
    document.querySelector('[data-new-tire-fulfillment-form]')?.addEventListener('submit', submitOrderRequest);
    document.querySelector('[data-new-tire-change]')?.addEventListener('click', () => {
      clearQuote();
      clearCheckoutSnapshot();
      document.getElementById('tireconnect')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    window.addEventListener('eastcord:auth-changed', (event) => {
      currentProfile = event.detail?.signedIn ? event.detail.profile : null;
      confirmationWatchKey = '';
      logFlow('auth.changed', { signedIn: Boolean(currentProfile) });
      syncFulfillmentUi();
      pushCustomerIntoWidget();
      watchWidgetOrderConfirmation();
    });
    window.addEventListener('hashchange', () => {
      logFlow('widget.hashchange', window.location.hash);
      if (!isWidgetResultsPage()) hideHighlightOverlay({ clearHold: true });
      applyCapturedQuote(
        isWidgetSummaryPage() ? (quoteFromWidget() || quoteFromHash()) : (quoteFromHash() || quoteFromWidget()),
        { scroll: /summary|quote|order/i.test(window.location.hash) },
      );
      if (skipOrderDetails) advanceOrderDetailsToCard();
    });
    const widget = document.getElementById('tireconnect');
    if (widget && typeof MutationObserver === 'function') {
      let timer = 0;
      const observer = new MutationObserver(() => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          onWidgetDomChanged();
          syncSelectedPanelFromWidget();
        }, 50);
      });
      observer.observe(widget, {
        attributes: true,
        attributeFilter: ['value', 'selected', 'aria-valuenow', 'data-value'],
        childList: true,
        subtree: true,
        characterData: true,
      });
      widget.addEventListener('load', onWidgetDomChanged, true);
    }
    startSummaryPanelSync();
    onWidgetDomChanged();
    bindWidgetHighlightClicks();
    bindLocalWidgetCheckout();
    bindCheckoutLoginBlock();
    bindChoiceInfo();
    window.addEventListener('message', handleWidgetMessage);
  }

  window.EastCordNewTiresDemo = {
    mockSubmittedOrderPayload,
    simulateSubmittedOrder,
    logFlow,
  };

  window.addEventListener('DOMContentLoaded', () => {
    logFlow('page.ready', { host: window.location.host });
    window.EastCordCapabilities?.applyMobileServiceOptions?.();
    bindPage();
    initTireConnect();
    refreshProfile();
    applyCapturedQuote(selectedQuote || quoteFromHash(), { scroll: false });
  });
})();
