(() => {
  const serviceAreaCities = new Set(['Milton', 'Oakville', 'Brampton', 'Mississauga']);
  const PENDING_APPOINTMENT_KEY = 'eastcord_pending_appointment_v1';
  const APPOINTMENT_RESTORE_PATH = '/appointment';
  const MIN_ADVANCE_MINUTES_MOBILE = 120;
  const MIN_ADVANCE_MINUTES_SHOP = 60;
  const NEW_TIRE_ARRIVAL_START_MINUTES = 13 * 60;
  const SERVICE_START_MINUTES = 8 * 60;
  const SERVICE_END_MINUTES = 20 * 60;
  const SERVICE_TIME_ZONE = 'America/Toronto';
  const TAX_RATE = 0.13;
  const MIN_ADVANCE_MESSAGE_MOBILE = 'Mobile appointments must be booked at least 2 hours in advance to allow technician scheduling and travel time.';
  const MIN_ADVANCE_MESSAGE_SHOP = 'Shop appointments must be booked at least 1 hour in advance.';
  const SHIPPING_HOLD_MESSAGE = 'The first installation appointment is 1:00 PM the day after you order, no matter what time you order. Later days are 8:00 AM to 8:00 PM.';
  const ARRIVAL_TIME_MESSAGE = 'On the day after purchase, the first appointment is 1:00 PM.';
  const SERVICE_HOURS_MESSAGE = 'Installation hours are 8:00 AM to 8:00 PM. Please choose a time in that window.';
  const SHOP_LOCATION = {
    address: '600 Harrop Drive',
    city: 'Milton',
    postalCode: '',
    parking: 'Customer will bring the vehicle to the EastCord shop at 600 Harrop Drive, Milton, Ontario.',
  };
  const REQUIRED_FIELD_MESSAGES = {
    'Vehicle Plate Number': 'Please enter the license plate.',
    'Tires Already On Rims': 'Please tell us if the tires are already on rims.',
    'Full Service Address': 'Please enter the service address.',
    'City': 'Please choose a city.',
    'Postal Code': 'Please enter the postal code.',
    'Preferred Date': 'Please choose an appointment date.',
    'Preferred Time Window': 'Please choose a time window.',
  };
  const money = new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

  const state = {
    currentStep: 0,
    currentService: null,
    initialized: false,
    paidBookedSlots: new Set(),
    paidBookedSlotsDate: '',
    paidBookedSlotsLoading: false,
    savedTires: [],
    selectedTireIds: new Set(),
    requiredNewTireOrderId: '',
    requiredNewTireOrder: null,
    fromNewTires: false,
  };

  const els = {};

  function logDeveloperError(context, error) {
    console.error(`[EastCord appointment automation] ${context}`, error);
  }

  function roundMoney(value) {
    return Math.round(Number(value || 0) * 100) / 100;
  }

  function calculateServiceAmounts(subtotal) {
    const serviceSubtotal = roundMoney(subtotal);
    const hstAmount = roundMoney(serviceSubtotal * TAX_RATE);
    const totalWithHst = roundMoney(serviceSubtotal + hstAmount);
    const deposit = roundMoney(totalWithHst * 0.20);
    const remaining = roundMoney(totalWithHst - deposit);

    return {
      serviceSubtotal,
      hstAmount,
      totalWithHst,
      deposit,
      remaining,
      taxRate: TAX_RATE,
    };
  }

  function setValue(element, value) {
    if (element) element.value = value;
  }

  function cacheElements() {
    els.appointmentForm = document.querySelector('[data-appointment-form]');
    els.citySelect = document.querySelector('[data-city-select]');
    els.installLocationField = document.querySelector('[data-install-location]');
    els.installLocationOptions = document.querySelector('[data-install-location-options]');
    els.mobileLocationFields = document.querySelector('[data-mobile-location-fields]');
    els.parkingAccessTypeField = document.querySelector('[data-parking-access-type]');
    els.parkingAccessOptions = document.querySelector('[data-parking-access-options]');
    els.parkingAccessNotesField = document.querySelector('[data-parking-access-notes-field]');
    els.parkingAccessNotesInput = els.appointmentForm?.elements.namedItem('Parking Driveway Access Notes');
    els.serviceAreaStatusField = document.querySelector('[data-service-area-status]');
    els.serviceAreaWarning = document.querySelector('[data-service-area-warning]');
    els.startingPrice = document.querySelector('[data-starting-price]');
    els.hstPrice = document.querySelector('[data-hst-price]');
    els.totalPrice = document.querySelector('[data-total-price]');
    els.depositPrice = document.querySelector('[data-deposit-price]');
    els.balancePrice = document.querySelector('[data-balance-price]');
    els.serviceOptions = document.querySelector('[data-service-options]');
    els.selectedServices = document.querySelector('[data-selected-services]');
    els.rimsField = document.querySelector('[data-rims-field]');
    els.serviceIdField = document.querySelector('[data-hidden-service-id]');
    els.serviceNameField = document.querySelector('[data-hidden-service-name]');
    els.startingPriceField = document.querySelector('[data-hidden-starting-price]');
    els.serviceSubtotalField = document.querySelector('[data-hidden-service-subtotal]');
    els.hstAmountField = document.querySelector('[data-hidden-hst-amount]');
    els.totalWithHstField = document.querySelector('[data-hidden-total-with-hst]');
    els.taxRateField = document.querySelector('[data-hidden-tax-rate]');
    els.depositField = document.querySelector('[data-hidden-deposit-price]');
    els.balanceField = document.querySelector('[data-hidden-balance-price]');
    els.preferredDate = document.querySelector('[data-preferred-date]');
    els.preferredTimeWindow = els.appointmentForm?.elements.namedItem('Preferred Time Window');
    els.dateNote = document.querySelector('[data-appointment-date-note]');
    els.todayTimeWarning = document.querySelector('[data-today-time-warning]');
    els.appointmentMessage = document.querySelector('[data-appointment-message]');
    els.submitButton = document.querySelector('.appointment-submit');
    els.stepPanels = Array.from(document.querySelectorAll('[data-booking-step]'));
    els.progressSteps = Array.from(document.querySelectorAll('[data-appointment-progress] li'));
    els.nextButtons = Array.from(document.querySelectorAll('[data-next-step]'));
    els.backButtons = Array.from(document.querySelectorAll('[data-back-step]'));
    els.reviewService = document.querySelector('[data-review-service]');
    els.reviewVehicle = document.querySelector('[data-review-vehicle]');
    els.reviewLocation = document.querySelector('[data-review-location]');
    els.reviewDate = document.querySelector('[data-review-date]');
    els.reviewTires = document.querySelector('[data-review-tires]');
    els.reviewTiresCard = document.querySelector('[data-review-tires-card]');
    els.reviewPrice = document.querySelector('[data-review-price]');
    els.tireSelector = document.querySelector('[data-appointment-tire-selector]');
    els.linkedTireHint = document.querySelector('[data-linked-tire-hint]');
    els.newTireOrderGate = document.querySelector('[data-new-tire-order-gate]');
    els.tireOptions = document.querySelector('[data-appointment-tire-options]');
    els.loginRequiredBlock = document.querySelector('[data-login-required-block]');
  }

  function getServiceSelectionsFromForm() {
    if (!els.serviceOptions) return [];
    return Array.from(els.serviceOptions.querySelectorAll('[data-service-item]'))
      .filter((item) => item.querySelector('[data-service-toggle]')?.checked)
      .map((item) => ({
        id: item.dataset.serviceItem,
        quantity: item.querySelector('[data-service-quantity]')?.value || '',
        sizeBand: item.querySelector('[data-service-size-band]')?.value || '',
      }));
  }

  function isServiceSelectionComplete(selection) {
    const definition = window.EastCordAppointmentServices?.SERVICES?.[selection?.id];
    if (!definition) return false;
    if (definition.quantity && !/^[1-4]$/.test(String(selection.quantity || ''))) return false;
    if (definition.sizePricing && !window.EastCordAppointmentServices?.SIZE_BANDS?.[selection.sizeBand]) return false;
    return true;
  }

  function describeServiceSelection(selection) {
    const api = window.EastCordAppointmentServices;
    const complete = isServiceSelectionComplete(selection);
    const definition = api?.SERVICES?.[selection?.id];
    const price = complete ? api.selectionPrice(selection) : 0;
    const label = complete
      ? api.selectionLabel(selection)
      : `${definition?.shortName || definition?.name || 'Service'} — choose ${definition?.sizePricing ? 'size and quantity' : 'quantity'}`;
    return {
      complete,
      label,
      price,
      priceText: complete ? (price ? money.format(price) : 'Quote requested') : 'Required',
    };
  }

  function resetServiceItemControls(item) {
    item?.querySelectorAll('select').forEach((select) => {
      select.value = '';
      delete select.dataset.autoDerived;
    });
  }

  function syncServiceOptionButtons() {
    els.serviceOptions?.querySelectorAll('[data-service-item]').forEach((item) => {
      const toggle = item.querySelector('[data-service-toggle]');
      const selected = Boolean(toggle?.checked);
      const selection = {
        id: item.dataset.serviceItem,
        quantity: item.querySelector('[data-service-quantity]')?.value || '',
        sizeBand: item.querySelector('[data-service-size-band]')?.value || '',
      };
      item.classList.toggle('is-selected', selected);
      item.classList.toggle('needs-details', selected && !isServiceSelectionComplete(selection));
      item.setAttribute('role', 'checkbox');
      item.setAttribute('aria-checked', selected ? 'true' : 'false');
      item.tabIndex = 0;
      if (toggle) {
        toggle.setAttribute('aria-hidden', 'true');
        toggle.tabIndex = -1;
      }
      item.querySelectorAll('select').forEach((select) => {
        select.disabled = !selected;
      });
      const priceEl = item.querySelector('[data-service-unit-price]');
      if (priceEl) {
        priceEl.textContent = window.EastCordAppointmentServices?.unitPriceLabel?.(
          item.dataset.serviceItem,
          selection.sizeBand,
        ) || priceEl.textContent;
      }
    });
    syncFlatRepairPanel();
  }

  function syncFlatRepairPanel() {
    const panel = document.querySelector('[data-flat-repair]');
    const toggle = panel?.querySelector('[data-flat-repair-toggle]');
    const options = panel?.querySelector('[data-flat-repair-options]');
    if (!panel || !toggle || !options) return;
    const checked = panel.querySelector('[data-service-toggle]:checked');
    const selected = Boolean(checked);
    if (selected) panel.classList.add('is-open');
    const open = panel.classList.contains('is-open');
    panel.classList.toggle('is-selected', selected);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    options.hidden = !open;
    const status = panel.querySelector('[data-flat-repair-status]');
    const repairName = checked?.closest('[data-service-item]')?.querySelector('strong')?.textContent?.trim() || '';
    if (status) {
      status.textContent = selected
        ? `${repairName} selected`
        : (open ? 'Pick one repair below' : 'Open to choose a repair');
    }
  }

  function closeFlatRepairPanel() {
    const panel = document.querySelector('[data-flat-repair]');
    if (!panel) return;
    panel.classList.remove('is-open');
    panel.querySelectorAll('[data-service-toggle]:checked').forEach((input) => {
      input.checked = false;
      resetServiceItemControls(input.closest('[data-service-item]'));
    });
    syncFlatRepairPanel();
  }

  function setSelectedService(serviceId) {
    if (!els.serviceOptions || !serviceId) return;
    const legacyMount = String(serviceId).match(/^mount-balance-([1-4])$/);
    const mappedId = legacyMount
      ? 'off-rim-swap'
      : serviceId === 'seasonal-changeover-rims'
        ? 'on-rim-swap'
        : serviceId === 'seasonal-swap-not-mounted'
          ? 'off-rim-swap'
          : serviceId;
    els.serviceOptions.querySelectorAll('[data-service-toggle]').forEach((toggle) => {
      toggle.checked = toggle.value === mappedId;
    });
    const selectedItem = els.serviceOptions.querySelector(`[data-service-item="${mappedId}"]`);
    const quantity = legacyMount ? Number(legacyMount[1]) : 4;
    const quantityControl = selectedItem?.querySelector('[data-service-quantity]');
    if (quantityControl) quantityControl.value = String(quantity);
    syncServiceOptionButtons();
  }

  function setServiceSelections(selections) {
    const selected = new Map((Array.isArray(selections) ? selections : []).map((item) => [item.id, item]));
    els.serviceOptions?.querySelectorAll('[data-service-item]').forEach((item) => {
      const selection = selected.get(item.dataset.serviceItem);
      const toggle = item.querySelector('[data-service-toggle]');
      if (toggle) toggle.checked = Boolean(selection);
      const quantity = item.querySelector('[data-service-quantity]');
      if (quantity && selection?.quantity) quantity.value = String(selection.quantity);
      const sizeBand = item.querySelector('[data-service-size-band]');
      if (sizeBand && selection?.sizeBand) sizeBand.value = selection.sizeBand;
    });
    syncServiceOptionButtons();
  }

  function getCurrentService() {
    const calculator = window.EastCordAppointmentServices;
    if (!calculator) {
      console.error('[EastCord appointment automation] appointment service calculator not found.');
      return null;
    }
    const selections = getServiceSelectionsFromForm();
    if (!selections.length) return null;
    const configuredSelections = selections.filter(isServiceSelectionComplete);
    const calculated = calculator.calculateSelections(configuredSelections);
    return {
      ...calculated,
      selections,
      incompleteSelections: selections.filter((selection) => !isServiceSelectionComplete(selection)),
    };
  }

  function renderSelectedServices(service) {
    if (!els.selectedServices) return;
    const selections = service?.selections || [];
    els.selectedServices.hidden = !selections.length;
    if (!selections.length) {
      els.selectedServices.innerHTML = '';
      return;
    }
    els.selectedServices.innerHTML = `
      <div class="appointment-selected-services-heading">
        <span aria-hidden="true">✓</span>
        <div>
          <strong>Your appointment services</strong>
          <small>${selections.length} service${selections.length === 1 ? '' : 's'} selected</small>
        </div>
      </div>
      <ul>${selections.map((selection, index) => {
        const display = describeServiceSelection(selection);
        const amount = display.complete
          ? (display.price ? money.format(display.price) : 'Quote')
          : 'Required';
        return `<li class="${display.complete ? '' : 'needs-details'}"><span class="appointment-selected-service-name"><span class="appointment-selected-service-number">${index + 1}</span>${escapeHtml(display.label)}</span><b>${amount}</b></li>`;
      }).join('')}</ul>
    `;
  }

  function updateServicePricing(service = getCurrentService()) {
    const emptyAmounts = calculateServiceAmounts(0);
    const current = service || { id: '', name: '', selections: [], ...emptyAmounts };
    state.currentService = service;

    if (els.startingPrice) els.startingPrice.textContent = money.format(current.serviceSubtotal);
    if (els.hstPrice) els.hstPrice.textContent = money.format(current.hstAmount);
    if (els.totalPrice) els.totalPrice.textContent = money.format(current.totalWithHst);
    if (els.depositPrice) els.depositPrice.textContent = money.format(current.deposit);
    if (els.balancePrice) els.balancePrice.textContent = money.format(current.remaining);

    setValue(els.serviceIdField, current.id);
    setValue(els.serviceNameField, current.name);
    setValue(els.startingPriceField, current.serviceSubtotal.toFixed(2));
    setValue(els.serviceSubtotalField, current.serviceSubtotal.toFixed(2));
    setValue(els.hstAmountField, current.hstAmount.toFixed(2));
    setValue(els.totalWithHstField, current.totalWithHst.toFixed(2));
    setValue(els.taxRateField, current.taxRate.toFixed(2));
    setValue(els.depositField, current.deposit.toFixed(2));
    setValue(els.balanceField, current.remaining.toFixed(2));

    renderSelectedServices(service);
    updateTireSelectorVisibility(service);
    syncServiceVehicleDefaults(service);
    updateReviewSummary(service);
  }

  function getServiceTireCount(service = getCurrentService()) {
    const quantities = (service?.selections || []).map((selection) => Number(selection.quantity) || 0).filter(Boolean);
    return quantities.length ? Math.max(...quantities) : 4;
  }

  function getServiceTiresOnRims(service = getCurrentService()) {
    return service?.selections?.some((selection) => selection.id === 'on-rim-swap') ? 'Yes' : 'No';
  }

  function syncServiceVehicleDefaults(service = getCurrentService()) {
    if (!els.appointmentForm || !service) return;
    const rimsField = els.appointmentForm.elements.namedItem('Tires Already On Rims');
    const qtyField = els.appointmentForm.elements.namedItem('Number of Tires');
    const tireCount = getServiceTireCount(service);
    const tiresOnRims = getServiceTiresOnRims(service);

    if (rimsField) rimsField.value = tiresOnRims;
    if (qtyField) qtyField.value = String(tireCount);
    if (els.rimsField) els.rimsField.hidden = true;
  }

  function getTireLinkId(item) {
    return String(item?.linkId || item?.inventoryId || '');
  }

  function isMountBalanceService(service = getCurrentService()) {
    return Boolean(service?.selections?.some((selection) => selection.id === 'off-rim-swap'));
  }

  function getMountBalanceTireCount(service = getCurrentService()) {
    const selection = service?.selections?.find((item) => item.id === 'off-rim-swap');
    return selection ? Number(selection.quantity) || 0 : 0;
  }

  function setA11yHidden(element, isHidden) {
    if (!element) return;
    element.hidden = isHidden;
    element.toggleAttribute('inert', isHidden);
    if (isHidden) element.setAttribute('aria-hidden', 'true');
    else element.removeAttribute('aria-hidden');
  }

  function updateTireSelectorVisibility(service = getCurrentService()) {
    const hasTiresToLink = state.savedTires.length > 0;
    const canLinkTires = isMountBalanceService(service) || hasTiresToLink;
    setA11yHidden(els.tireSelector, !canLinkTires);
    if (els.reviewTiresCard) els.reviewTiresCard.hidden = !canLinkTires;
    updateLinkedTireHint(service);

    if (!canLinkTires && state.selectedTireIds.size) {
      state.selectedTireIds.clear();
    } else if (isMountBalanceService(service)) {
      pruneSelectedTiresToService(service);
    }
    renderSavedTireOptions();
  }

  function getSelectedTireQuantity(selectedIds = state.selectedTireIds) {
    return state.savedTires
      .filter((item) => selectedIds.has(getTireLinkId(item)))
      .reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
  }

  function updateLinkedTireHint(service = getCurrentService()) {
    if (!els.linkedTireHint) return;
    if (els.tireSelector?.hidden) {
      els.linkedTireHint.textContent = '';
      return;
    }
    if (state.requiredNewTireOrderId) {
      els.linkedTireHint.textContent = 'These paid new tires are linked from your confirmed order. Keep them selected so this installation stays on that order.';
      return;
    }
    if (isMountBalanceService(service)) {
      const count = getMountBalanceTireCount(service);
      if (!count) {
        els.linkedTireHint.textContent = 'Choose the off-rim tire quantity above before linking purchased tires.';
        return;
      }
      els.linkedTireHint.textContent = `Link purchased tires from your profile. Select a total of ${count} tire${count === 1 ? '' : 's'} to match this appointment.`;
      return;
    }
    els.linkedTireHint.textContent = 'Link the tires you already paid for so this appointment is connected to your purchase.';
  }

  function pruneSelectedTiresToService(service = getCurrentService()) {
    if (state.requiredNewTireOrderId && state.requiredNewTireOrder) return;
    const limit = getMountBalanceTireCount(service);
    if (!limit || getSelectedTireQuantity() <= limit) return;

    const nextSelection = new Set();
    let runningQty = 0;
    state.savedTires.forEach((item) => {
      const linkId = getTireLinkId(item);
      if (!state.selectedTireIds.has(linkId)) return;
      const qty = Number(item.qty) || 1;
      if (runningQty + qty > limit) return;
      nextSelection.add(linkId);
      runningQty += qty;
    });
    state.selectedTireIds = nextSelection;
    renderSavedTireOptions();
  }

  function getLinkedTireMismatchMessage(service = getCurrentService()) {
    if (state.requiredNewTireOrderId && state.requiredNewTireOrder) {
      const selected = getSelectedTires().filter((item) => item.orderId === state.requiredNewTireOrderId);
      if (!selected.length) {
        return 'Select the paid tires from this confirmed new tire order before booking installation.';
      }
      return '';
    }
    if (!isMountBalanceService(service) || !state.selectedTireIds.size) return '';
    const needed = getMountBalanceTireCount(service);
    const selectedQty = getSelectedTireQuantity();
    if (selectedQty === needed) return '';
    if (selectedQty > needed) {
      return `This appointment is for ${needed} tire${needed === 1 ? '' : 's'}. Linked cart tires currently total ${selectedQty}.`;
    }
    return `Select ${needed - selectedQty} more tire${needed - selectedQty === 1 ? '' : 's'} from your cart so the linked quantity matches this appointment.`;
  }

  function validateLinkedTireQuantity() {
    const message = getLinkedTireMismatchMessage();
    if (!message) return true;
    showAppointmentMessage(message, 'error');
    return false;
  }

  function updateFromSelectedService() {
    const service = getCurrentService();
    syncServiceOptionButtons();
    updateServicePricing(service);
    if (getSelectedTires().length) applySelectedTiresToForm();
    showAppointmentMessage('', 'info');
  }

  function newTireOrderIdFromUrl() {
    return String(new URLSearchParams(window.location.search).get('newTireOrder') || '').trim();
  }

  function isNewTiresInstallSource() {
    return String(new URLSearchParams(window.location.search).get('source') || '').toLowerCase() === 'new-tires'
      || Boolean(state.fromNewTires)
      || Boolean(state.requiredNewTireOrderId);
  }

  function appointmentPageUrl({ restore = false } = {}) {
    const params = new URLSearchParams();
    const orderId = state.requiredNewTireOrderId || newTireOrderIdFromUrl();
    if (isNewTiresInstallSource()) params.set('source', 'new-tires');
    if (orderId) params.set('newTireOrder', orderId);
    if (restore) params.set('restore', 'appointment');
    const query = params.toString();
    return `${APPOINTMENT_RESTORE_PATH}${query ? `?${query}` : ''}#appointment-booking`;
  }

  function getLoginRedirectUrl() {
    return `/login?redirect=${encodeURIComponent(appointmentPageUrl({ restore: true }))}`;
  }

  function getSignupRedirectUrl() {
    return `/signup?redirect=${encodeURIComponent(appointmentPageUrl({ restore: true }))}`;
  }

  function updateAuthActionLinks() {
    if (!els.loginRequiredBlock) return;
    const loginLink = els.loginRequiredBlock.querySelector('[data-appointment-login], a[href*="login"]');
    const signupLink = els.loginRequiredBlock.querySelector('[data-appointment-signup], a[href*="signup"]');
    if (loginLink) loginLink.href = getLoginRedirectUrl();
    if (signupLink) signupLink.href = getSignupRedirectUrl();
  }

  function showLoginRequiredBlock() {
    if (!els.loginRequiredBlock) return;
    window.EastCordAccount?.preserveAuthSwitchLinks?.();
    updateAuthActionLinks();
    els.loginRequiredBlock.hidden = false;
    els.loginRequiredBlock.classList.add('is-visible');
    els.loginRequiredBlock.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function hideLoginRequiredBlock() {
    if (!els.loginRequiredBlock) return;
    els.loginRequiredBlock.hidden = true;
    els.loginRequiredBlock.classList.remove('is-visible');
  }

  function isNewTireInstallationBooking() {
    if (state.requiredNewTireOrder?.id || state.requiredNewTireOrderId) return true;
    return getSelectedTires().some((item) => item.type === 'new_tire' && item.orderId);
  }

  function startOfLocalDay(value = new Date()) {
    const date = value instanceof Date ? new Date(value) : new Date(`${value}T00:00:00`);
    date.setHours(0, 0, 0, 0);
    return date;
  }

  function torontoYmd(value = new Date()) {
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Toronto',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  }

  function addDaysYmd(ymd, days) {
    const [year, month, day] = String(ymd || '').split('-').map(Number);
    if (!year || !month || !day) return '';
    return new Date(Date.UTC(year, month - 1, day + Number(days || 0))).toISOString().slice(0, 10);
  }

  function newTirePurchaseDate() {
    const fromTires = getSelectedTires().find((item) => item.type === 'new_tire' && item.paidAt);
    const raw = state.requiredNewTireOrder?.paid_at
      || state.requiredNewTireOrder?.created_at
      || fromTires?.paidAt
      || '';
    if (raw) {
      const date = new Date(raw);
      if (!Number.isNaN(date.getTime())) {
        date.setHours(0, 0, 0, 0);
        return date;
      }
    }
    return startOfLocalDay();
  }

  function newTirePurchaseYmd() {
    const fromTires = getSelectedTires().find((item) => item.type === 'new_tire' && item.paidAt);
    const raw = state.requiredNewTireOrder?.paid_at
      || state.requiredNewTireOrder?.created_at
      || fromTires?.paidAt
      || '';
    return raw ? (torontoYmd(raw) || torontoYmd()) : torontoYmd();
  }

  function earliestNewTireInstallYmd() {
    return addDaysYmd(newTirePurchaseYmd(), 1);
  }

  function earliestNewTireInstallDate() {
    return startOfLocalDay(earliestNewTireInstallYmd());
  }

  function newTireHoldCopy() {
    const purchased = formatPaidDate(state.requiredNewTireOrder?.paid_at || state.requiredNewTireOrder?.created_at);
    if (purchased) {
      return `These are new tires. Purchase date: ${purchased}. This booking is linked to that order. ${SHIPPING_HOLD_MESSAGE}`;
    }
    return `These are new tires. ${SHIPPING_HOLD_MESSAGE}`;
  }

  function updateDateNote() {
    if (!els.dateNote) return;
    if (isNewTireInstallationBooking()) {
      els.dateNote.textContent = newTireHoldCopy();
      return;
    }
    if (isShopInstall()) {
      els.dateNote.textContent = 'Shop appointments must be booked at least 1 hour in advance. Hours are 8:00 AM to 8:00 PM.';
      return;
    }
    if (selectedInstallLocation() === 'mobile') {
      els.dateNote.textContent = 'Mobile appointments must be booked at least 2 hours in advance to allow technician scheduling and travel time. Hours are 8:00 AM to 8:00 PM.';
      return;
    }
    els.dateNote.textContent = 'Mobile appointments need 2 hours’ notice. Shop appointments need 1 hour’s notice. Hours are 8:00 AM to 8:00 PM.';
  }

  function getMinimumAdvanceMinutes() {
    return isShopInstall() ? MIN_ADVANCE_MINUTES_SHOP : MIN_ADVANCE_MINUTES_MOBILE;
  }

  function getMinimumAdvanceMessage() {
    return isShopInstall() ? MIN_ADVANCE_MESSAGE_SHOP : MIN_ADVANCE_MESSAGE_MOBILE;
  }

  function isWithinNewTireShippingHold(dateValue) {
    if (!isNewTireInstallationBooking() || !dateValue) return false;
    return String(dateValue) < earliestNewTireInstallYmd();
  }

  function isBeforeNewTireArrivalTime(dateValue, timeWindow) {
    if (!isNewTireInstallationBooking() || !dateValue || !timeWindow) return false;
    if (String(dateValue) !== earliestNewTireInstallYmd()) return false;
    const startMinutes = getTimeWindowStartMinutes(timeWindow);
    if (startMinutes === null) return false;
    return startMinutes < NEW_TIRE_ARRIVAL_START_MINUTES;
  }

  function isOutsideServiceHours(timeWindow) {
    const startMinutes = getTimeWindowStartMinutes(timeWindow);
    if (startMinutes === null) return false;
    return startMinutes < SERVICE_START_MINUTES || startMinutes >= SERVICE_END_MINUTES;
  }

  function formatDateInputValue(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  function bookingMinimumYmd() {
    const today = torontoYmd();
    if (!isNewTireInstallationBooking()) return today;
    const earliest = earliestNewTireInstallYmd();
    return earliest > today ? earliest : today;
  }

  function setMinimumDate() {
    if (!els.preferredDate) return;
    els.preferredDate.min = bookingMinimumYmd();
    if (els.preferredDate.value && String(els.preferredDate.value) < els.preferredDate.min) {
      els.preferredDate.value = '';
    }
    updateDateNote();
  }

  function isSameInputDate(dateValue, date) {
    return dateValue === torontoYmd(date);
  }

  function getTimeWindowStartMinutes(value) {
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

  function getTimeZoneOffsetMs(date, timeZone) {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date).reduce((values, part) => {
      if (part.type !== 'literal') values[part.type] = Number(part.value);
      return values;
    }, {});

    const hour = parts.hour === 24 ? 0 : parts.hour;
    const zonedAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, hour, parts.minute, parts.second);
    return zonedAsUtc - date.getTime();
  }

  function zonedTimeToDate(dateValue, startMinutes) {
    const [year, month, day] = String(dateValue || '').split('-').map(Number);
    if (!year || !month || !day || startMinutes === null) return null;

    const hours = Math.floor(startMinutes / 60);
    const minutes = startMinutes % 60;
    const utcGuess = new Date(Date.UTC(year, month - 1, day, hours, minutes, 0));
    const offset = getTimeZoneOffsetMs(utcGuess, SERVICE_TIME_ZONE);
    return new Date(utcGuess.getTime() - offset);
  }

  function getAppointmentStartDate(date, timeWindow) {
    const startMinutes = getTimeWindowStartMinutes(timeWindow);
    if (!date || startMinutes === null) return null;
    const startDate = zonedTimeToDate(date, startMinutes);
    if (!startDate || Number.isNaN(startDate.getTime())) return null;
    return startDate;
  }

  function isPastTimeSlot(date, timeWindow) {
    const startDate = getAppointmentStartDate(date, timeWindow);
    if (!startDate) return false;
    return startDate.getTime() <= Date.now();
  }

  function isLessThanMinimumAdvance(date, timeWindow) {
    const startDate = getAppointmentStartDate(date, timeWindow);
    if (!startDate) return false;
    return startDate.getTime() - Date.now() < getMinimumAdvanceMinutes() * 60 * 1000;
  }

  function bookingLocation(row) {
    const explicit = String(row?.installLocation || row?.install_location || '').trim().toLowerCase();
    if (explicit === 'shop') return 'shop';
    if (explicit === 'mobile') return 'mobile';
    if (String(row?.city || '').trim().toLowerCase() === 'eastcord shop') return 'shop';
    return explicit ? 'mobile' : '';
  }

  function getSlotKey(date, timeWindow, location) {
    const calendar = location === 'shop' ? 'shop' : 'mobile';
    return `${date || ''}__${timeWindow || ''}__${calendar}`;
  }

  function getLocalUsedTireCart() {
    try {
      const stored = JSON.parse(localStorage.getItem('eastcord_used_tire_cart_v1') || '[]');
      return Array.isArray(stored)
        ? stored.filter((item) => item?.type === 'used_tire' && item.inventoryId)
        : [];
    } catch (error) {
      logDeveloperError('Used tire cart could not be read.', error);
      return [];
    }
  }

  function getSelectedTires() {
    return state.savedTires.filter((item) => state.selectedTireIds.has(getTireLinkId(item)));
  }

  function cleanSavedTireText(value) {
    const text = String(value || '')
      .replace(/[\uE000-\uF8FF]/g, ' ')
      .replace(/found\s+\d+\s+tires(?:\s+for:?\s*)?/ig, ' ')
      .replace(/filter\s*results:?/ig, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^[:\-–]+\s*|\s*[:\-–]+$/g, '')
      .trim();
    if (!text) return '';
    if (/^(tires for:?|price summary|add to cart|see out|revise search|warranty|filter results)$/i.test(text)) return '';
    return text;
  }

  function cleanSavedTireSize(value) {
    const compact = String(value || '').replace(/\s+/g, '').toUpperCase();
    const metric = compact.match(/(\d{3}\/\d{2}Z?R\d{2})/);
    if (metric) return metric[1];
    const flotation = compact.match(/(\d{2}X\d{2}(?:\.\d{1,2})?R\d{2})/);
    if (flotation) return flotation[1];
    const text = String(value || '').trim();
    if (!text || /warranty|found\s+\d+\s+tires|tires for/i.test(text)) return '';
    return text;
  }

  function formatSavedTireLabel(item) {
    const qty = Math.max(1, Number(item.qty) || 1);
    const kind = item.type === 'new_tire' ? 'New' : '';
    const brand = cleanSavedTireText(item.brand);
    const model = cleanSavedTireText(item.model);
    const size = cleanSavedTireSize(item.size);
    return `${[kind, brand, model, size].filter(Boolean).join(' ')} × ${qty}`.trim();
  }

  function formatPaidDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatReviewDate(value) {
    const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return value || '';
    const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    return date.toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric' });
  }

  function getSelectedTiresSummary() {
    const selected = getSelectedTires();
    const needed = getMountBalanceTireCount() || getServiceTireCount();
    if (!selected.length) {
      return isMountBalanceService()
        ? `No tires selected. This appointment is for ${needed} tire${needed === 1 ? '' : 's'}.`
        : 'No purchased tires selected.';
    }
    const selectedQty = getSelectedTireQuantity();
    if (!isMountBalanceService() || selectedQty === needed) return selected.map(formatSavedTireLabel).join(', ');
    return `${selected.map(formatSavedTireLabel).join(', ')} — ${selectedQty} of ${needed} tires selected`;
  }

  function syncOffRimSizeFromLinkedTires(selected = getSelectedTires()) {
    const offRimItem = els.serviceOptions?.querySelector('[data-service-item="off-rim-swap"]');
    const offRimToggle = offRimItem?.querySelector('[data-service-toggle]');
    const sizeControl = offRimItem?.querySelector('[data-service-size-band]');
    if (!offRimToggle?.checked || !sizeControl) return false;

    const deriveBand = window.EastCordAppointmentServices?.deriveOffRimSizeBandFromSizes;
    const nextBand = deriveBand?.(selected.map((item) => cleanSavedTireSize(item.size))) || '';

    if (!nextBand) {
      if (sizeControl.dataset.autoDerived === 'true') {
        sizeControl.value = '';
        delete sizeControl.dataset.autoDerived;
        return true;
      }
      return false;
    }

    const changed = sizeControl.value !== nextBand;
    sizeControl.value = nextBand;
    sizeControl.dataset.autoDerived = 'true';
    return changed;
  }

  function applySelectedTiresToForm() {
    const selected = getSelectedTires();
    if (!els.appointmentForm) return;
    const pricingChanged = syncOffRimSizeFromLinkedTires(selected);

    if (selected.length) {
      const sizes = [...new Set(selected.map((item) => cleanSavedTireSize(item.size)).filter(Boolean))];
      const sizeField = els.appointmentForm.elements.namedItem('Tire Size');
      if (sizes.length === 1) {
        window.EastCordAppointmentVehicle?.setTireSize?.(sizes[0]);
        if (sizeField) sizeField.value = sizes[0];
      }
    }

    if (pricingChanged) {
      syncServiceOptionButtons();
      updateServicePricing(getCurrentService());
    }
  }

  function renderSavedTireOptions() {
    if (!els.tireOptions) return;

    if (!state.savedTires.length) {
      els.tireOptions.innerHTML = els.tireSelector?.hidden
        ? ''
        : '<p>No purchased tires found. After you pay for used tires, or complete a new-tire order, they are saved to your profile so you can link them here. You can also add used tires to your cart first.</p>';
      return;
    }

    els.tireOptions.innerHTML = state.savedTires.map((item) => {
      const id = getTireLinkId(item);
      const checked = state.selectedTireIds.has(id) ? ' checked' : '';
      const sourceLabel = item.type === 'new_tire'
        ? `New tires · Purchased${item.paidAt ? ` ${formatPaidDate(item.paidAt)}` : ''}`
        : item.source === 'purchased'
          ? `Purchased${item.paidAt ? ` ${formatPaidDate(item.paidAt)}` : ''}`
          : 'Saved tire';
      return `
        <label class="appointment-tire-option">
          <input type="checkbox" data-appointment-tire-id="${escapeHtml(id)}"${checked} />
          <span>
            <strong>${escapeHtml(formatSavedTireLabel(item))}</strong>
            <small>${escapeHtml(sourceLabel)}${item.unitPrice ? ` · ${escapeHtml(window.EastCordAccount?.money?.(item.unitPrice) || '')}${item.type === 'new_tire' ? '/tire' : ''}` : ''}</small>
          </span>
        </label>
      `;
    }).join('');
  }

  function applyNewTireOrderVehicle(order) {
    const vehicle = order?.vehicle && typeof order.vehicle === 'object' ? order.vehicle : {};
    const year = vehicle.year || vehicle.Year || '';
    const make = vehicle.make || vehicle.Make || '';
    const model = vehicle.model || vehicle.Model || '';
    const size = (Array.isArray(order?.items) ? order.items : [])
      .map((item) => cleanSavedTireSize(item.size))
      .find(Boolean) || '';
    window.EastCordAppointmentVehicle?.setVehicle?.({
      year,
      make,
      model,
      colour: vehicle.colour || vehicle.color || vehicle.Colour || '',
      tireSize: size,
    });
  }

  function updateNewTireOrderGateMessage(message, isError = false) {
    if (!els.newTireOrderGate) return;
    els.newTireOrderGate.hidden = !message;
    els.newTireOrderGate.textContent = message || '';
    els.newTireOrderGate.classList.toggle('error', Boolean(isError));
  }

  function tiresFromConfirmedOrder(order) {
    const items = Array.isArray(order?.items) ? order.items : [];
    return items.map((item, index) => ({
      linkId: `new-order:${order.id}:${index}`,
      source: 'purchased',
      orderId: order.id,
      paidAt: order.paid_at || order.created_at || '',
      fulfillmentPreference: order.fulfillment_preference || '',
      inventoryId: String(item.partNumber || item.part_number || `new-${order.id}-${index}`),
      type: 'new_tire',
      brand: cleanSavedTireText(item.brand) || 'New tires',
      model: cleanSavedTireText(item.model),
      size: cleanSavedTireSize(item.size),
      qty: Math.max(1, Number(item.qty) || 1),
      unitPrice: item.unitPrice ?? item.unit_price ?? item.price ?? null,
      season: 'New tire',
    }));
  }

  function rememberNewTireOrderInUrl(orderId) {
    if (!orderId) return;
    const params = new URLSearchParams(window.location.search);
    params.set('source', 'new-tires');
    params.set('newTireOrder', orderId);
    const hash = window.location.hash || '#appointment-booking';
    const next = `${window.location.pathname}?${params.toString()}${hash}`;
    const current = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (current !== next) history.replaceState(null, '', next);
  }

  async function applyConfirmedNewTireOrder() {
    let orderId = newTireOrderIdFromUrl();
    state.fromNewTires = isNewTiresInstallSource() || Boolean(orderId);
    state.requiredNewTireOrderId = orderId;
    state.requiredNewTireOrder = null;
    if (!state.fromNewTires) {
      updateNewTireOrderGateMessage('');
      hideLoginRequiredBlock();
      return true;
    }

    const profile = await window.EastCordAccount?.getCurrentProfile?.();
    if (!profile) {
      setSelectedService('mount-balance-4');
      updateFromSelectedService();
      setMinimumDate();
      updateNewTireOrderGateMessage('Sign in so these new tires stay linked to your installation booking.');
      showLoginRequiredBlock();
      return true;
    }

    hideLoginRequiredBlock();
    let orders = [];
    try {
      orders = await window.EastCordAccount.getPaidNewTireOrders();
    } catch (error) {
      logDeveloperError('Confirmed new tire order could not be loaded.', error);
    }

    if (!orderId) {
      const latest = orders.find((row) => String(row.fulfillment_preference || '') === 'Installation') || null;
      orderId = latest?.id ? String(latest.id) : '';
      state.requiredNewTireOrderId = orderId;
      if (orderId) rememberNewTireOrderInUrl(orderId);
    }

    if (!orderId) {
      setSelectedService('mount-balance-4');
      updateFromSelectedService();
      setMinimumDate();
      updateNewTireOrderGateMessage('No new tire order is on this account yet. Select a tire and choose Installation. Booking opens with those tires linked.');
      return true;
    }

    const order = orders.find((row) => String(row.id) === orderId);
    if (!order) {
      setSelectedService('mount-balance-4');
      updateFromSelectedService();
      setMinimumDate();
      updateNewTireOrderGateMessage('These tires belong to a different account. Stay signed in as the customer who bought them, then book installation again.');
      return false;
    }

    state.requiredNewTireOrder = order;
    const known = new Set(state.savedTires.map((item) => getTireLinkId(item)));
    tiresFromConfirmedOrder(order).forEach((item) => {
      if (!known.has(getTireLinkId(item))) state.savedTires.push(item);
    });
    const linked = state.savedTires.filter((item) => item.orderId === orderId && item.type === 'new_tire');
    if (linked.length) {
      const qty = linked.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
      const serviceId = `mount-balance-${Math.min(4, Math.max(1, qty))}`;
      setSelectedService(serviceId);
      updateFromSelectedService();
      state.selectedTireIds = new Set(linked.map((item) => getTireLinkId(item)));
      applyNewTireOrderVehicle(order);
      applySelectedTiresToForm();
    } else {
      setSelectedService('mount-balance-4');
      updateFromSelectedService();
      applyNewTireOrderVehicle(order);
    }
    setMinimumDate();
    const purchased = formatPaidDate(order.paid_at || order.created_at);
    updateNewTireOrderGateMessage(
      purchased
        ? `These are new tires from your purchase on ${purchased}. This booking is linked to that order. ${SHIPPING_HOLD_MESSAGE}`
        : `These are new tires linked to your confirmed order. ${SHIPPING_HOLD_MESSAGE}`,
    );
    renderSavedTireOptions();
    return true;
  }

  function normalizeCartTires(items) {
    return (Array.isArray(items) ? items : [])
      .filter((item) => item && !item.unavailable && (item.inventoryId || item.inventory_id))
      .map((item) => ({
        ...item,
        source: 'cart',
        inventoryId: String(item.inventoryId || item.inventory_id).replace(/^used-tire-/i, ''),
        linkId: `cart:${String(item.inventoryId || item.inventory_id).replace(/^used-tire-/i, '')}`,
      }));
  }

  async function hydrateCustomerTires() {
    let paidTires = [];
    let cartTires = normalizeCartTires(getLocalUsedTireCart());

    try {
      if (window.EastCordAccount?.getPaidUsedTires) {
        paidTires = await window.EastCordAccount.getPaidUsedTires();
      }
    } catch (error) {
      logDeveloperError('Paid tires could not be loaded for appointment booking.', error);
    }

    try {
      if (window.EastCordAccount?.loadCustomerCart) {
        cartTires = normalizeCartTires(await window.EastCordAccount.loadCustomerCart('used_tire', cartTires));
        window.EastCordAccount.updateCartCount?.();
      }
    } catch (error) {
      logDeveloperError('Saved tire cart could not be loaded for appointment booking.', error);
    }

    const paidIds = new Set(paidTires.map((item) => String(item.inventoryId)));
    state.savedTires = [
      ...paidTires,
      ...cartTires.filter((item) => !paidIds.has(String(item.inventoryId))),
    ];
    await applyConfirmedNewTireOrder();
    setMinimumDate();
    syncSelectedTiresWithSavedCart();
    renderSavedTireOptions();
    updateTireSelectorVisibility(state.currentService || getCurrentService());
    updateReviewSummary(state.currentService || getCurrentService());
  }

  function syncSelectedTiresWithSavedCart() {
    const validIds = new Set(state.savedTires.map((item) => getTireLinkId(item)));
    state.selectedTireIds = new Set([...state.selectedTireIds].filter((id) => validIds.has(id)));
  }

  function getCartAppointmentItems() {
    try {
      return window.EastCordAccount?.getCart?.().filter((item) => item.type === 'appointment') || [];
    } catch (error) {
      logDeveloperError('Cart could not be read for slot blocking.', error);
      return [];
    }
  }

  function currentCalendar() {
    return selectedInstallLocation() === 'shop' ? 'shop' : (selectedInstallLocation() === 'mobile' ? 'mobile' : '');
  }

  function getCartBlockedSlots(date, location) {
    if (!location) return new Set();
    return new Set(
      getCartAppointmentItems()
        .filter((item) => item.preferredDate === date && item.preferredTimeWindow && bookingLocation(item) === location)
        .map((item) => getSlotKey(item.preferredDate, item.preferredTimeWindow, location))
    );
  }

  function getSlotUnavailableReason(date, timeWindow) {
    if (!date || !timeWindow) return '';
    const location = currentCalendar();
    const key = location ? getSlotKey(date, timeWindow, location) : '';

    if (isPastTimeSlot(date, timeWindow)) return 'Please choose a future time window.';
    if (isOutsideServiceHours(timeWindow)) return SERVICE_HOURS_MESSAGE;
    if (isWithinNewTireShippingHold(date)) return SHIPPING_HOLD_MESSAGE;
    if (isBeforeNewTireArrivalTime(date, timeWindow)) return ARRIVAL_TIME_MESSAGE;
    if (isLessThanMinimumAdvance(date, timeWindow)) return getMinimumAdvanceMessage();
    if (location && getCartBlockedSlots(date, location).has(key)) {
      return location === 'shop'
        ? 'This shop time is already in your cart. A mobile service call can still use this hour.'
        : 'This mobile time is already in your cart. A shop visit can still use this hour.';
    }
    if (location && state.paidBookedSlotsDate === date && state.paidBookedSlots.has(key)) {
      return location === 'shop'
        ? 'This shop time is already booked. A mobile service call can still use this hour.'
        : 'This mobile time is already booked. A shop visit can still use this hour.';
    }
    return '';
  }

  function getSlotUnavailableShortLabel(unavailableMessage) {
    if (!unavailableMessage) return '';
    if (unavailableMessage.includes('already in your cart')) return 'Already in your cart';
    if (unavailableMessage.includes('already booked')) return 'Booked';
    if (unavailableMessage.includes('2 hours')) return '2-hour notice required';
    if (unavailableMessage.includes('1 hour')) return '1-hour notice required';
    if (unavailableMessage.includes('first appointment is 1:00 PM')) return 'From 1:00 PM';
    if (unavailableMessage.includes('day after you order')) return 'Next day at 1:00 PM';
    if (unavailableMessage.includes('8:00 AM')) return 'Outside 8 AM–8 PM';
    return 'Unavailable';
  }

  async function fetchPaidBookedSlots(date) {
    if (!date) return new Set();

    try {
      const response = await fetch(`/.netlify/functions/get-appointment-booked-slots?date=${encodeURIComponent(date)}`);
      if (!response.ok) {
        logDeveloperError('Confirmed paid appointment slots could not be loaded.', { status: response.status });
        return new Set();
      }
      const payload = await response.json();
      return new Set(Array.isArray(payload.slots) ? payload.slots.filter(Boolean) : []);
    } catch (error) {
      logDeveloperError('Confirmed paid appointment slots could not be loaded.', error);
      return new Set();
    }
  }

  async function refreshPaidBookedSlotsForSelectedDate() {
    if (!els.preferredDate?.value) {
      state.paidBookedSlots = new Set();
      state.paidBookedSlotsDate = '';
      updateAvailableTimeWindows();
      return;
    }

    const selectedDate = els.preferredDate.value;
    state.paidBookedSlotsLoading = true;
    state.paidBookedSlots = await fetchPaidBookedSlots(selectedDate);
    state.paidBookedSlotsDate = selectedDate;
    state.paidBookedSlotsLoading = false;
    updateAvailableTimeWindows();
  }

  function ensureTodayTimeWarning() {
    if (els.todayTimeWarning || !els.preferredTimeWindow) return els.todayTimeWarning;

    const warning = document.createElement('p');
    warning.className = 'appointment-service-area-warning';
    warning.dataset.todayTimeWarning = '';
    warning.hidden = true;
    warning.textContent = 'No appointment times are available for today. Please choose the next available date.';

    const fieldGrid = els.preferredTimeWindow.closest('.appointment-field-grid');
    if (fieldGrid) fieldGrid.insertAdjacentElement('afterend', warning);
    els.todayTimeWarning = warning;
    return warning;
  }

  function setTimeOptionState(option, isAvailable, reason) {
    option.dataset.originalLabel = option.dataset.originalLabel || option.textContent;
    option.disabled = !isAvailable;
    option.hidden = false;
    option.textContent = reason ? `${option.dataset.originalLabel} (${reason})` : option.dataset.originalLabel;
  }

  function updateAvailableTimeWindows() {
    if (!els.preferredDate || !els.preferredTimeWindow) return true;

    const selectedDate = els.preferredDate.value;
    const warning = ensureTodayTimeWarning();
    const options = Array.from(els.preferredTimeWindow.options).filter((option) => option.value);

    options.forEach((option) => setTimeOptionState(option, true, ''));
    els.preferredTimeWindow.setCustomValidity('');
    if (warning) warning.hidden = true;

    if (!selectedDate) {
      options.forEach((option) => setTimeOptionState(option, false, 'Choose a date first'));
      updateReviewSummary(state.currentService || getCurrentService());
      return true;
    }

    let availableCount = 0;

    options.forEach((option) => {
      const unavailableMessage = getSlotUnavailableReason(selectedDate, option.value);
      const isAvailable = !unavailableMessage;
      const labelReason = getSlotUnavailableShortLabel(unavailableMessage);
      setTimeOptionState(option, isAvailable, labelReason);
      if (isAvailable) availableCount += 1;
    });

    const selectedOption = els.preferredTimeWindow.options[els.preferredTimeWindow.selectedIndex];
    if (selectedOption?.disabled) els.preferredTimeWindow.value = '';

    if (!availableCount) {
      els.preferredTimeWindow.value = '';
      const noTimesMessage = isSameInputDate(selectedDate, new Date())
        ? 'No appointment times are available for today. Please choose the next available date.'
        : 'No appointment times are available for this date. Please choose another date.';
      els.preferredTimeWindow.setCustomValidity(noTimesMessage);
      if (warning) {
        warning.textContent = noTimesMessage;
        warning.hidden = false;
      }
      updateReviewSummary(state.currentService || getCurrentService());
      return false;
    }

    updateReviewSummary(state.currentService || getCurrentService());
    return true;
  }

  function validatePreferredDate() {
    if (!els.preferredDate || !els.preferredDate.value) {
      updateAvailableTimeWindows();
      return true;
    }

    if (String(els.preferredDate.value) < torontoYmd()) {
      els.preferredDate.setCustomValidity('Please choose today or a future date.');
      updateAvailableTimeWindows();
      return false;
    }

    if (isWithinNewTireShippingHold(els.preferredDate.value)) {
      els.preferredDate.setCustomValidity(SHIPPING_HOLD_MESSAGE);
      updateAvailableTimeWindows();
      return false;
    }

    els.preferredDate.setCustomValidity('');
    return updateAvailableTimeWindows();
  }

  function validatePreferredTimeWindow() {
    if (!els.preferredDate || !els.preferredTimeWindow) return true;
    updateAvailableTimeWindows();

    if (!els.preferredDate.value || !els.preferredTimeWindow.value) return true;

    const unavailableMessage = getSlotUnavailableReason(els.preferredDate.value, els.preferredTimeWindow.value);
    if (unavailableMessage) {
      els.preferredTimeWindow.value = '';
      els.preferredTimeWindow.setCustomValidity(unavailableMessage);
      updateReviewSummary(state.currentService || getCurrentService());
      return false;
    }

    els.preferredTimeWindow.setCustomValidity('');
    return true;
  }

  async function validateSelectedSlotAvailability() {
    if (!els.preferredDate?.value || !els.preferredTimeWindow?.value) return false;
    const selectedDate = els.preferredDate.value;
    const selectedTimeWindow = els.preferredTimeWindow.value;
    await refreshPaidBookedSlotsForSelectedDate();

    const unavailableMessage = getSlotUnavailableReason(selectedDate, selectedTimeWindow);
    if (unavailableMessage) {
      els.preferredTimeWindow.value = '';
      els.preferredTimeWindow.setCustomValidity(unavailableMessage);
      showAppointmentMessage(unavailableMessage);
      updateReviewSummary(state.currentService || getCurrentService());
      return false;
    }

    els.preferredTimeWindow.setCustomValidity('');
    return true;
  }

  function selectedInstallLocation() {
    return String(els.installLocationField?.value || getFieldValue('Install Location') || '').trim();
  }

  function isShopInstall() {
    return selectedInstallLocation() === 'shop';
  }

  function selectedParkingAccessType() {
    return String(els.parkingAccessTypeField?.value || getFieldValue('Parking Access Type') || '').trim().toLowerCase();
  }

  function parkingAccessLabel(type = selectedParkingAccessType()) {
    if (type === 'parking') return 'Parking';
    if (type === 'driveway') return 'Driveway';
    if (type === 'other') return 'Other';
    return '';
  }

  function syncParkingAccessNotesValue() {
    const type = selectedParkingAccessType();
    const notesInput = els.parkingAccessNotesInput;
    if (!notesInput) return;

    if (type === 'parking' || type === 'driveway') {
      notesInput.value = parkingAccessLabel(type);
      notesInput.required = false;
      notesInput.setCustomValidity('');
    } else if (type === 'other') {
      if (notesInput.value === 'Parking' || notesInput.value === 'Driveway') notesInput.value = '';
      notesInput.required = true;
    } else {
      notesInput.value = '';
      notesInput.required = false;
      notesInput.setCustomValidity('');
    }
  }

  function applyParkingAccessType(type, { notes = null } = {}) {
    const next = type === 'parking' || type === 'driveway' || type === 'other' ? type : '';
    if (els.parkingAccessTypeField) els.parkingAccessTypeField.value = next;
    els.parkingAccessOptions?.querySelectorAll('[data-parking-access-option]').forEach((button) => {
      const selected = button.dataset.parkingAccessOption === next;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });

    if (els.parkingAccessNotesField) els.parkingAccessNotesField.hidden = next !== 'other';
    if (notes !== null && els.parkingAccessNotesInput) {
      els.parkingAccessNotesInput.value = notes;
    }
    syncParkingAccessNotesValue();
    updateReviewSummary(state.currentService || getCurrentService());
  }

  function inferParkingAccessFromNotes(notes) {
    const value = String(notes || '').trim();
    const normalized = value.toLowerCase();
    if (normalized === 'parking') return { type: 'parking', notes: 'Parking' };
    if (normalized === 'driveway') return { type: 'driveway', notes: 'Driveway' };
    if (value) return { type: 'other', notes: value };
    return { type: '', notes: '' };
  }

  function validateParkingAccess(report = true) {
    if (!selectedInstallLocation() || isShopInstall()) return true;
    const type = selectedParkingAccessType();
    if (!type) {
      if (report) showAppointmentMessage('Please choose parking, driveway, or other.');
      return false;
    }
    if (type === 'other') {
      const notes = String(els.parkingAccessNotesInput?.value || '').trim();
      if (!notes) {
        els.parkingAccessNotesInput?.setCustomValidity('Please enter access notes.');
        if (report) reportInvalidControl(els.parkingAccessNotesInput, 'Please enter access notes.');
        return false;
      }
      els.parkingAccessNotesInput?.setCustomValidity('');
    }
    return true;
  }

  function locationField(name) {
    return els.appointmentForm?.elements.namedItem(name) || null;
  }

  function setLocationFieldValue(name, value) {
    const field = locationField(name);
    if (field) field.value = value;
  }

  function applyInstallLocation(location, { clearMobile = false } = {}) {
    const requested = location === 'mobile' || location === 'shop' ? location : '';
    const mobileAllowed = window.EastCordCapabilities?.mobileServiceEnabled?.() === true;
    const next = requested === 'mobile' && !mobileAllowed ? '' : requested;
    if (els.installLocationField) els.installLocationField.value = next;
    els.installLocationOptions?.querySelectorAll('[data-install-location-option]').forEach((button) => {
      const selected = button.dataset.installLocationOption === next;
      button.classList.toggle('is-selected', selected);
      button.setAttribute('aria-pressed', selected ? 'true' : 'false');
    });

    const shop = next === 'shop';
    const mobile = next === 'mobile';
    if (els.mobileLocationFields) els.mobileLocationFields.hidden = !mobile;

    const address = locationField('Full Service Address');
    const city = locationField('City');
    const postal = locationField('Postal Code');
    [address, city, postal].forEach((field) => {
      if (!field) return;
      field.required = mobile;
      field.disabled = !mobile;
    });

    if (els.parkingAccessNotesInput) {
      els.parkingAccessNotesInput.disabled = !mobile;
    }

    if (shop) {
      setLocationFieldValue('Full Service Address', SHOP_LOCATION.address);
      setLocationFieldValue('Postal Code', SHOP_LOCATION.postalCode);
      applyParkingAccessType('');
      setLocationFieldValue('Parking Driveway Access Notes', SHOP_LOCATION.parking);
      if (els.serviceAreaStatusField) els.serviceAreaStatusField.value = 'EastCord shop';
      if (els.serviceAreaWarning) els.serviceAreaWarning.hidden = true;
      if (els.citySelect) {
        els.citySelect.value = '';
        els.citySelect.setCustomValidity('');
      }
    } else if (mobile) {
      const addressValue = getFieldValue('Full Service Address');
      if (clearMobile || addressValue === SHOP_LOCATION.address) {
        setLocationFieldValue('Full Service Address', '');
        setLocationFieldValue('City', '');
        setLocationFieldValue('Postal Code', '');
        applyParkingAccessType('');
      } else if (!selectedParkingAccessType()) {
        applyParkingAccessType(inferParkingAccessFromNotes(getFieldValue('Parking Driveway Access Notes')).type);
      } else {
        syncParkingAccessNotesValue();
      }
      validateServiceArea();
    } else if (els.serviceAreaStatusField) {
      els.serviceAreaStatusField.value = '';
      applyParkingAccessType('');
    }

    updateDateNote();
    updateAvailableTimeWindows();
    updateReviewSummary(state.currentService || getCurrentService());
  }

  function validateServiceArea() {
    if (isShopInstall()) {
      if (els.serviceAreaStatusField) els.serviceAreaStatusField.value = 'EastCord shop';
      if (els.serviceAreaWarning) els.serviceAreaWarning.hidden = true;
      if (els.citySelect) els.citySelect.setCustomValidity('');
      return true;
    }
    if (!els.citySelect) return true;
    const city = els.citySelect.value;
    const isOther = city === 'Other';
    const inServiceArea = serviceAreaCities.has(city);
    const status = inServiceArea ? 'In service area' : isOther ? 'Outside service area' : '';

    if (els.serviceAreaStatusField) els.serviceAreaStatusField.value = status;
    if (els.serviceAreaWarning) els.serviceAreaWarning.hidden = !isOther;

    if (isOther) {
      els.citySelect.setCustomValidity('EastCord mobile tire service is currently available in Milton, Oakville, Brampton, and Mississauga only.');
      return false;
    }

    els.citySelect.setCustomValidity('');
    return true;
  }

  function showAppointmentMessage(message, type = 'error') {
    if (!els.appointmentMessage) return;
    const text = String(message || '').trim();
    els.appointmentMessage.textContent = text;
    els.appointmentMessage.hidden = !text;
    els.appointmentMessage.classList.toggle('error', Boolean(text) && type === 'error');
    els.appointmentMessage.classList.toggle('success', Boolean(text) && type === 'success');
    els.appointmentMessage.dataset.messageType = text ? type : '';
    if (text) {
      els.appointmentMessage.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  function getFieldValue(name) {
    const field = els.appointmentForm?.elements.namedItem(name);
    return field?.value?.trim() || '';
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatPlate(value) {
    return String(value || '').trim().toUpperCase();
  }

  function formatTireSize(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    const compact = raw.toUpperCase().replace(/\s+/g, '').replace(/-/g, '');
    const metric = compact.match(/(\d{3}\/\d{2}Z?R\d{2})/);
    if (metric) return metric[1];
    const flotation = compact.match(/(\d{2}X\d{2}(?:\.\d{1,2})?R\d{2})/);
    if (flotation) return flotation[1];
    const slashMatch = compact.match(/^(\d{3})\/?(\d{2})R(\d{2})(?:[1-4])?$/);
    if (slashMatch) return `${slashMatch[1]}/${slashMatch[2]}R${slashMatch[3]}`;
    const noRMatch = compact.match(/^(\d{3})(\d{2})(\d{2})(?:[1-4])?$/);
    if (noRMatch) return `${noRMatch[1]}/${noRMatch[2]}R${noRMatch[3]}`;
    return raw.toUpperCase();
  }

  function getCleanVehicleDetails() {
    const year = getFieldValue('Vehicle Year');
    const make = getFieldValue('Vehicle Make');
    const model = getFieldValue('Vehicle Model');

    return {
      vehicle: [year, make, model].filter(Boolean).join(' '),
      plate: formatPlate(getFieldValue('Vehicle Plate Number')),
      colour: getFieldValue('Vehicle Colour'),
      tireSize: formatTireSize(getFieldValue('Tire Size')),
      tireCount: getFieldValue('Number of Tires'),
    };
  }

  function buildDetailsHtml(rows) {
    return rows
      .filter(([, value]) => value)
      .map(([label, value]) => {
        const rowClass = label === 'Due Today' ? ' appointment-review-detail-due' : '';
        return `<div class="appointment-review-detail${rowClass}"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong></div>`;
      })
      .join('');
  }

  function getStepControls(stepIndex) {
    const step = els.stepPanels[stepIndex];
    if (!step) return [];
    return Array.from(step.querySelectorAll('input, select, textarea')).filter((control) => {
      return control.type !== 'hidden'
        && control.name !== 'bot-field'
        && !control.disabled
        && !control.closest('[hidden]');
    });
  }

  function getRequiredMessage(control) {
    if (!control) return 'Please complete this field.';
    if (Object.prototype.hasOwnProperty.call(REQUIRED_FIELD_MESSAGES, control.name)) {
      return REQUIRED_FIELD_MESSAGES[control.name];
    }
    if (control.hasAttribute('data-tire-width')) return 'Please choose tire width.';
    if (control.hasAttribute('data-tire-profile')) return 'Please choose tire profile.';
    if (control.hasAttribute('data-tire-rim')) return 'Please choose rim size.';
    return control.validationMessage || 'Please complete this field.';
  }

  function visibleInvalidTarget(control) {
    return control?.closest('[data-fancy-select]')?.querySelector('[data-fancy-select-trigger]:not(:disabled)') || control;
  }

  function clearInvalidFieldStyles() {
    els.appointmentForm?.querySelectorAll('.fancy-select.is-invalid').forEach((root) => root.classList.remove('is-invalid'));
  }

  function reportInvalidControl(control, message) {
    const existing = String(control?.validationMessage || '').trim();
    const isMissing = Boolean(control?.required && !String(control?.value || '').trim());
    const text = String(message || (!isMissing && existing) || getRequiredMessage(control) || '').trim();
    if (control && (isMissing || !control.checkValidity()) && !existing) {
      control.setCustomValidity(text);
    }
    const target = visibleInvalidTarget(control);
    target?.closest('[data-fancy-select]')?.classList.add('is-invalid');
    if (text) showAppointmentMessage(text);
    if (target && target !== control) {
      target.focus();
      return;
    }
    control?.reportValidity();
    control?.focus();
  }

  function applyCustomRequiredMessages(controls) {
    controls.forEach((control) => {
      const message = getRequiredMessage(control);
      const isMissing = control.required && !String(control.value || '').trim();
      if (isMissing) control.setCustomValidity(message);
      else if (control.validationMessage === message) control.setCustomValidity('');
    });
  }

  function validateStep(stepIndex, { report = true } = {}) {
    updateServicePricing(getCurrentService());
    clearInvalidFieldStyles();

    if (stepIndex === 0 && !state.currentService?.selections?.length) {
      if (report) showAppointmentMessage('Please choose a service before continuing.');
      return false;
    }

    if (stepIndex === 0 && state.currentService?.incompleteSelections?.length) {
      const firstIncomplete = state.currentService.incompleteSelections[0];
      const item = els.serviceOptions?.querySelector(`[data-service-item="${firstIncomplete.id}"]`);
      const missingControl = Array.from(item?.querySelectorAll('select') || []).find((select) => !select.value);
      if (report) {
        showAppointmentMessage('Choose the required size and quantity for each selected service.');
        missingControl?.focus();
      }
      return false;
    }

    if (stepIndex === 0 && !state.currentService?.pricedSelections?.length) {
      if (report) showAppointmentMessage('Add at least one priced service. Quote requests can be included with it.');
      return false;
    }

    if (stepIndex === 0 && !validateLinkedTireQuantity()) {
      return false;
    }

    if (stepIndex === 1 && !selectedInstallLocation()) {
      if (report) showAppointmentMessage('Please choose a service location.');
      return false;
    }

    if (stepIndex === 1 && !validateParkingAccess(report)) {
      return false;
    }

    if (stepIndex === 1) validateServiceArea();

    const dateIsValid = stepIndex === 2 ? validatePreferredDate() : true;
    const timeIsValid = stepIndex === 2 ? validatePreferredTimeWindow() : true;

    const controls = getStepControls(stepIndex);
    applyCustomRequiredMessages(controls);
    const firstInvalid = controls.find((control) => !control.checkValidity());
    if (firstInvalid) {
      if (report) reportInvalidControl(firstInvalid);
      return false;
    }

    if (stepIndex === 1 && !validateServiceArea()) {
      if (report) reportInvalidControl(els.citySelect, els.citySelect?.validationMessage);
      return false;
    }

    if (stepIndex === 2 && (!dateIsValid || !timeIsValid)) {
      if (report) {
        const target = !dateIsValid ? els.preferredDate : els.preferredTimeWindow;
        reportInvalidControl(target, target?.validationMessage);
      }
      return false;
    }

    return true;
  }

  function updateProgress() {
    els.progressSteps.forEach((step, index) => {
      step.classList.toggle('is-active', index === state.currentStep);
      step.classList.toggle('is-complete', index < state.currentStep);
    });
  }

  function showStep(index, shouldFocus = true) {
    if (!els.stepPanels.length) return;
    state.currentStep = Math.max(0, Math.min(index, els.stepPanels.length - 1));
    els.stepPanels.forEach((step, stepIndex) => {
      const isActive = stepIndex === state.currentStep;
      setA11yHidden(step, !isActive);
      step.classList.toggle('is-active', isActive);
    });
    updateProgress();
    updateServicePricing(getCurrentService());
    validatePreferredDate();
    showAppointmentMessage('', 'info');
    if (shouldFocus) {
      els.stepPanels[state.currentStep]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function updateReviewSummary(service = state.currentService || getCurrentService()) {
    if (!els.appointmentForm) return;
    const vehicleDetails = getCleanVehicleDetails();
    const shop = isShopInstall();
    const address = shop ? SHOP_LOCATION.address : getFieldValue('Full Service Address');
    const city = shop ? SHOP_LOCATION.city : getFieldValue('City');
    const postalCode = shop ? SHOP_LOCATION.postalCode : getFieldValue('Postal Code');
    const date = getFieldValue('Preferred Date');
    const time = getFieldValue('Preferred Time Window');

    if (els.reviewService) {
      els.reviewService.innerHTML = service?.selections?.length
        ? `<ul class="appointment-review-service-list">${service.selections.map((selection) => {
          const display = describeServiceSelection(selection);
          return `<li><span>${escapeHtml(display.label)}</span><strong>${escapeHtml(display.priceText)}</strong></li>`;
        }).join('')}</ul>`
        : 'Not selected yet';
    }
    const parkingNotes = shop ? '' : getFieldValue('Parking Driveway Access Notes');
    const parkingType = shop ? '' : parkingAccessLabel();
    if (els.reviewLocation) {
      els.reviewLocation.innerHTML = shop
        ? buildDetailsHtml([
          ['License plate', vehicleDetails.plate],
          ['Shop', 'EastCord Tires'],
          ['Address', '600 Harrop Drive, Milton, Ontario'],
          ['Type', 'Bring vehicle to the shop'],
        ])
        : address || city || postalCode || vehicleDetails.plate
          ? buildDetailsHtml([
            ['License plate', vehicleDetails.plate],
            ['Address', address],
            ['City/Postal', [city, postalCode].filter(Boolean).join(', ')],
            ['Type', 'Mobile service'],
            ['Vehicle location', parkingType === 'Other' ? (parkingNotes || 'Other') : (parkingType || parkingNotes)],
          ])
          : 'Not entered yet';
    }
    if (els.reviewDate) {
      els.reviewDate.innerHTML = date || time
        ? buildDetailsHtml([
          ['Date', formatReviewDate(date)],
          ['Time', time],
        ])
        : 'Not entered yet';
    }
    if (els.reviewTiresCard) els.reviewTiresCard.hidden = !isMountBalanceService(service);
    if (els.reviewTires) {
      els.reviewTires.textContent = getSelectedTiresSummary();
    }
    if (els.reviewPrice && service) {
      els.reviewPrice.innerHTML = buildDetailsHtml([
        ['Service Subtotal', money.format(service.serviceSubtotal)],
        ['HST 13%', money.format(service.hstAmount)],
        ['Total Including HST', money.format(service.totalWithHst)],
        ['Due Today', money.format(service.deposit)],
        ['Remaining On-Site', money.format(service.remaining)],
      ]);
    }
  }

  function validateAllSteps() {
    for (let index = 0; index < els.stepPanels.length; index += 1) {
      if (!validateStep(index, { report: false })) {
        showStep(index);
        validateStep(index, { report: true });
        return false;
      }
    }
    return true;
  }

  function collectAppointmentDraft() {
    const service = getCurrentService();
    const fields = {};
    if (els.appointmentForm) {
      new FormData(els.appointmentForm).forEach((value, key) => {
        if (!['form-name', 'Booking Status', 'Service area status', 'Service Name', 'Starting Price', 'Service Subtotal', 'HST Amount', 'Total With HST', 'Tax Rate', 'Booking Deposit', 'Remaining Balance'].includes(key)) {
          fields[key] = String(value || '');
        }
      });
      ['Vehicle Year', 'Vehicle Make', 'Vehicle Model', 'Vehicle Colour', 'Tire Size'].forEach((name) => {
        const value = getFieldValue(name);
        if (value) fields[name] = value;
      });
    }

    return {
      serviceId: service?.id || '',
      serviceSelections: service?.selections || [],
      fields,
      currentStep: state.currentStep,
      selectedTireIds: [...state.selectedTireIds],
      savedAt: new Date().toISOString(),
    };
  }

  function savePendingAppointmentDraft() {
    try {
      localStorage.setItem(PENDING_APPOINTMENT_KEY, JSON.stringify(collectAppointmentDraft()));
      localStorage.setItem('eastcord_auth_redirect', appointmentPageUrl({ restore: true }));
    } catch (error) {
      logDeveloperError('Pending appointment draft could not be saved.', error);
    }
  }

  function clearPendingAppointmentDraft() {
    localStorage.removeItem(PENDING_APPOINTMENT_KEY);
  }

  async function restorePendingAppointmentDraft() {
    let draft = null;
    try {
      draft = JSON.parse(localStorage.getItem(PENDING_APPOINTMENT_KEY) || 'null');
    } catch (error) {
      logDeveloperError('Pending appointment draft could not be read.', error);
    }

    if (!draft || !els.appointmentForm) return false;

    if (draft.serviceSelections?.length) setServiceSelections(draft.serviceSelections);
    else if (draft.serviceId) setSelectedService(draft.serviceId);

    applyInstallLocation(String(draft.fields?.['Install Location'] || '').trim());

    Object.entries(draft.fields || {}).forEach(([name, value]) => {
      const field = els.appointmentForm.elements.namedItem(name);
      if (!field || name === 'Install Location' || name === 'Parking Access Type') return;
      if (field.disabled && !['Vehicle Year', 'Vehicle Make', 'Vehicle Model', 'Vehicle Colour', 'Tire Size', 'WIDTH', 'PROFILE', 'RIM'].includes(name)) return;
      field.value = value;
    });

    await window.EastCordAppointmentVehicle?.setVehicle?.({
      year: String(draft.fields?.['Vehicle Year'] || ''),
      make: String(draft.fields?.['Vehicle Make'] || ''),
      model: String(draft.fields?.['Vehicle Model'] || ''),
      colour: String(draft.fields?.['Vehicle Colour'] || ''),
      tireSize: String(draft.fields?.['Tire Size'] || ''),
    });

    if (selectedInstallLocation() === 'mobile') {
      const savedType = String(draft.fields?.['Parking Access Type'] || '').trim().toLowerCase();
      const inferred = inferParkingAccessFromNotes(draft.fields?.['Parking Driveway Access Notes']);
      applyParkingAccessType(savedType || inferred.type, {
        notes: savedType === 'other' || inferred.type === 'other'
          ? (draft.fields?.['Parking Driveway Access Notes'] || '')
          : null,
      });
    }

    state.selectedTireIds = new Set((draft.selectedTireIds || []).map(String));
    syncSelectedTiresWithSavedCart();
    renderSavedTireOptions();

    updateServicePricing(getCurrentService());
    validateServiceArea();
    validatePreferredDate();
    refreshPaidBookedSlotsForSelectedDate();
    updateReviewSummary(state.currentService || getCurrentService());
    return true;
  }

  function buildAppointmentItem(profile) {
    const selectedService = getCurrentService();
    updateServicePricing(selectedService);

    if (!selectedService?.selections?.length) {
      throw new Error('Please choose a service.');
    }
    if (selectedService.incompleteSelections?.length) {
      throw new Error('Choose the required size and quantity for each selected service.');
    }
    if (!selectedService.pricedSelections?.length) {
      throw new Error('Add at least one priced service. Quote requests can be included with it.');
    }

    if (!validatePreferredDate() || !validatePreferredTimeWindow()) {
      throw new Error('Please choose a valid future appointment date and time window.');
    }

    const selectedTires = getSelectedTires();
    const linkedTireNotes = selectedTires.length
      ? `Linked ${selectedTires.some((item) => item.source === 'purchased') ? 'paid' : 'cart'} tires: ${selectedTires.map((item) => `${item.brand || 'Tire'} ${item.size || ''} x${item.qty || 1} (ID ${item.inventoryId}${item.orderId ? `, order ${item.orderId}` : ''})`).join('; ')}`
      : '';
    const additionalNotes = [getFieldValue('Additional Notes'), linkedTireNotes].filter(Boolean).join('\n');

    return {
      id: `appointment-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      type: 'appointment',
      customerId: profile.customerId,
      customerName: profile.name,
      customerEmail: profile.email,
      customerPhone: profile.phone,
      serviceId: selectedService.id,
      serviceName: selectedService.name,
      serviceSelections: selectedService.selections,
      quoteRequests: selectedService.quoteRequests.map((selection) => selection.id),
      startingPrice: selectedService.serviceSubtotal,
      serviceSubtotal: selectedService.serviceSubtotal,
      hstAmount: selectedService.hstAmount,
      totalWithHst: selectedService.totalWithHst,
      taxRate: selectedService.taxRate,
      depositAmount: selectedService.deposit,
      remainingBalance: selectedService.remaining,
      preferredDate: getFieldValue('Preferred Date'),
      preferredTimeWindow: getFieldValue('Preferred Time Window'),
      vehicleYear: getFieldValue('Vehicle Year'),
      vehicleMake: getFieldValue('Vehicle Make'),
      vehicleModel: getFieldValue('Vehicle Model'),
      vehiclePlateNumber: formatPlate(getFieldValue('Vehicle Plate Number')),
      vehicleColour: getFieldValue('Vehicle Colour'),
      tireSize: formatTireSize(getFieldValue('Tire Size')),
      tiresAlreadyOnRims: getFieldValue('Tires Already On Rims'),
      numberOfTires: getFieldValue('Number of Tires'),
      fullServiceAddress: isShopInstall() ? SHOP_LOCATION.address : getFieldValue('Full Service Address'),
      city: isShopInstall() ? SHOP_LOCATION.city : getFieldValue('City'),
      postalCode: isShopInstall() ? SHOP_LOCATION.postalCode : getFieldValue('Postal Code'),
      parkingAccessNotes: isShopInstall() ? SHOP_LOCATION.parking : getFieldValue('Parking Driveway Access Notes'),
      installLocation: selectedInstallLocation(),
      additionalNotes,
      linkedTires: selectedTires,
      newTireOrderId: state.requiredNewTireOrderId || selectedTires.find((item) => item.type === 'new_tire' && item.orderId)?.orderId || '',
      newTirePurchasedAt: state.requiredNewTireOrder?.paid_at || state.requiredNewTireOrder?.created_at || selectedTires.find((item) => item.type === 'new_tire' && item.paidAt)?.paidAt || '',
      awaitingNewTireOrder: false,
      source: isNewTiresInstallSource() ? 'new-tires' : '',
      serviceAreaStatus: els.serviceAreaStatusField?.value || 'In service area',
      bookingStatus: 'Pending Confirmation',
      paymentStatus: 'pending_checkout',
      stripeSessionId: '',
    };
  }

  async function handleAppointmentSubmit(event) {
    event.preventDefault();
    hideLoginRequiredBlock();
    updateServicePricing(getCurrentService());

    if (!validateAllSteps()) {
      return;
    }

    if (!validateLinkedTireQuantity()) {
      showStep(0);
      return;
    }

    if (!validateServiceArea()) {
      showStep(2);
      showAppointmentMessage('EastCord mobile tire service is currently available in Milton, Oakville, Brampton, and Mississauga only.');
      els.citySelect?.reportValidity();
      return;
    }

    if (!validatePreferredDate() || !validatePreferredTimeWindow()) {
      showStep(3);
      showAppointmentMessage('Please choose a valid future appointment date and time window.');
      return;
    }

    if (!(await validateSelectedSlotAvailability())) {
      return;
    }

    if (!window.EastCordAccount?.isAuthConfigured?.()) {
      savePendingAppointmentDraft();
      showLoginRequiredBlock();
      showAppointmentMessage(window.EastCordAccount?.setupMessage || 'Account signup is being connected. Please contact EastCord Tires or check back soon.');
      logDeveloperError('Add Appointment attempted before Supabase env vars were configured.', window.EASTCORD_AUTH_CONFIG || {});
      return;
    }

    const profile = await window.EastCordAccount?.getCurrentProfile?.();

    if (state.fromNewTires && !state.requiredNewTireOrder?.id) {
      showAppointmentMessage('These new tires are not linked yet. Go back to New Tires, select the tire, and choose Installation.');
      return;
    }

    try {
      if (els.submitButton) {
        els.submitButton.disabled = true;
        els.submitButton.textContent = 'Saving Booking...';
      }
      showAppointmentMessage('Saving your booking details...', 'info');

      const appointmentItem = buildAppointmentItem(profile || {
        customerId: '',
        name: '',
        email: '',
        phone: '',
      });
      if (profile?.customerId) {
        appointmentItem.bookingId = await window.EastCordAccount.saveAppointmentBooking(appointmentItem, profile);
      }

      const cart = window.EastCordAccount.getCart();
      cart.push(appointmentItem);
      window.EastCordAccount.saveCart(cart);
      const storedCart = window.EastCordAccount.getCart();
      if (!storedCart.length) {
        throw new Error('Your appointment could not be added to the cart. Please try again.');
      }
      await window.EastCordAccount.saveCustomerCart('appointment', storedCart);
      clearPendingAppointmentDraft();
      window.location.href = '/cart';
    } catch (error) {
      logDeveloperError('Appointment booking save failed.', error);
      showAppointmentMessage(error.message || 'Booking could not be saved. Please try again.');
      if (els.submitButton) {
        els.submitButton.disabled = false;
        els.submitButton.textContent = 'Add Appointment to Cart';
      }
    }
  }

  async function initializeAppointmentPage() {
    if (state.initialized) return;
    cacheElements();
    window.EastCordCapabilities?.applyMobileServiceOptions?.();
    state.initialized = true;

    console.log('[EastCord appointment automation] appointment.js loaded.');
    console.log('[EastCord appointment automation] Service builder found:', Boolean(els.serviceOptions));

    els.serviceOptions?.querySelectorAll('select').forEach((select) => {
      select.addEventListener('click', (event) => event.stopPropagation());
    });
    document.querySelector('[data-flat-repair-toggle]')?.addEventListener('click', () => {
      const panel = document.querySelector('[data-flat-repair]');
      if (!panel) return;
      if (panel.classList.contains('is-open')) {
        closeFlatRepairPanel();
        updateFromSelectedService();
        return;
      }
      panel.classList.add('is-open');
      syncFlatRepairPanel();
    });
    els.serviceOptions?.addEventListener('change', (event) => {
      const toggle = event.target.closest('[data-service-toggle]');
      if (toggle) {
        if (toggle.checked) {
          const selectedService = window.EastCordAppointmentServices?.SERVICES?.[toggle.value];
          if (selectedService?.group) {
            els.serviceOptions.querySelectorAll('[data-service-toggle]').forEach((other) => {
              const otherService = window.EastCordAppointmentServices?.SERVICES?.[other.value];
              if (other !== toggle && otherService?.group === selectedService.group) {
                other.checked = false;
                resetServiceItemControls(other.closest('[data-service-item]'));
              }
            });
          }
        } else {
          resetServiceItemControls(toggle.closest('[data-service-item]'));
        }
      }
      updateFromSelectedService();
    });
    els.serviceOptions?.addEventListener('keydown', (event) => {
      if (event.key !== ' ' && event.key !== 'Enter') return;
      if (event.target.closest('select, input:not([data-service-toggle])')) return;
      const item = event.target.closest('[data-service-item]');
      const toggle = item?.querySelector('[data-service-toggle]');
      if (!toggle) return;
      event.preventDefault();
      toggle.checked = !toggle.checked;
      toggle.dispatchEvent(new Event('change', { bubbles: true }));
    });

    els.nextButtons.forEach((button) => button.addEventListener('click', () => validateStep(state.currentStep) && showStep(state.currentStep + 1)));
    els.backButtons.forEach((button) => button.addEventListener('click', () => showStep(state.currentStep - 1)));
    els.appointmentForm?.addEventListener('input', (event) => {
      const root = event.target?.closest?.('[data-fancy-select]');
      const control = root?.querySelector('select') || event.target?.closest?.('select, input, textarea');
      if (control?.setCustomValidity) {
        const requiredMessage = getRequiredMessage(control);
        if (String(control.value || '').trim() && control.validationMessage === requiredMessage) {
          control.setCustomValidity('');
        }
        root?.classList.remove('is-invalid');
      }
      updateReviewSummary(state.currentService || getCurrentService());
    });
    els.appointmentForm?.addEventListener('change', (event) => {
      if (event.target?.closest?.('[data-service-options]')) return;
      event.target?.closest?.('[data-fancy-select]')?.classList.remove('is-invalid');
      updateReviewSummary(state.currentService || getCurrentService());
    });
    els.citySelect?.addEventListener('change', validateServiceArea);
    els.installLocationOptions?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-install-location-option]');
      if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
      applyInstallLocation(button.dataset.installLocationOption, { clearMobile: true });
      showAppointmentMessage('', 'info');
    });
    els.parkingAccessOptions?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-parking-access-option]');
      if (!button) return;
      applyParkingAccessType(button.dataset.parkingAccessOption);
      showAppointmentMessage('', 'info');
    });
    els.parkingAccessNotesInput?.addEventListener('input', () => {
      if (selectedParkingAccessType() === 'other') {
        els.parkingAccessNotesInput.setCustomValidity('');
        updateReviewSummary(state.currentService || getCurrentService());
      }
    });
    els.preferredDate?.addEventListener('input', () => {
      validatePreferredDate();
      refreshPaidBookedSlotsForSelectedDate();
    });
    els.preferredDate?.addEventListener('change', () => {
      validatePreferredDate();
      refreshPaidBookedSlotsForSelectedDate();
    });
    els.preferredTimeWindow?.addEventListener('change', validatePreferredTimeWindow);
    els.tireOptions?.addEventListener('change', (event) => {
      const checkbox = event.target.closest('[data-appointment-tire-id]');
      if (!checkbox) return;

      const tireId = String(checkbox.dataset.appointmentTireId);
      if (checkbox.checked) {
        const nextSelection = new Set(state.selectedTireIds);
        nextSelection.add(tireId);
        const needed = getMountBalanceTireCount() || getServiceTireCount();
        const nextQty = getSelectedTireQuantity(nextSelection);
        if (isMountBalanceService() && needed && nextQty > needed) {
          checkbox.checked = false;
          showAppointmentMessage(`This appointment is for ${needed} tire${needed === 1 ? '' : 's'}. Linked tires must match that number.`, 'error');
          return;
        }
        state.selectedTireIds.add(tireId);
      } else {
        state.selectedTireIds.delete(tireId);
      }
      applySelectedTiresToForm();
      updateReviewSummary(state.currentService || getCurrentService());
      const mismatch = getLinkedTireMismatchMessage();
      showAppointmentMessage(mismatch, mismatch ? 'error' : 'success');
    });
    els.appointmentForm?.addEventListener('submit', handleAppointmentSubmit);
    window.addEventListener('eastcord:auth-changed', () => {
      if (!state.fromNewTires && !newTireOrderIdFromUrl()) return;
      hydrateCustomerTires();
    });

    window.updateEastCordServicePrice = () => updateServicePricing(getCurrentService());
    window.getCurrentEastCordService = getCurrentService;

    hideLoginRequiredBlock();
    updateAuthActionLinks();
    applyInstallLocation('');
    setMinimumDate();
    window.EastCordAppointmentVehicle?.init?.();
    await hydrateCustomerTires();
    const restored = await restorePendingAppointmentDraft();
    if (!restored) await window.EastCordAppointmentVehicle?.hydrateFromForm?.();
    updateServicePricing(getCurrentService());
    validatePreferredDate();
    validateServiceArea();
    refreshPaidBookedSlotsForSelectedDate();
    const shouldRestoreToReview = restored && new URLSearchParams(window.location.search).get('restore') === 'appointment';
    showStep(shouldRestoreToReview ? 4 : 0, false);
    if (shouldRestoreToReview) showAppointmentMessage('Your saved appointment details have been restored. Please review and add this appointment to cart.', 'success');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initializeAppointmentPage, { once: true });
  } else {
    initializeAppointmentPage();
  }
})();
