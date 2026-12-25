const AUTH_CONFIG = window.EASTCORD_AUTH_CONFIG || {};
const CART_KEY = 'eastcord_cart_v1';
const ACCOUNT_SETUP_MESSAGE = 'Account signup is being connected. Please contact EastCord Tires or check back soon.';
const EMAIL_CONFIRMATION_MESSAGE = 'Account created. Please check your email to confirm your account, then log in.';
const EXISTING_MEMBER_LOGIN_MESSAGE = 'This email already has an EastCord Tires account. Please sign in.';
const PASSWORD_RECOVERY_KEY = 'eastcord_password_recovery_pending';
const TAX_RATE = 0.13;
const CUSTOMER_CART_TYPES = new Set(['appointment', 'used_tire']);
const ACCOUNT_USED_TIRE_CART_KEY = 'eastcord_used_tire_cart_v1';
const CUSTOMER_CART_OWNER_KEY_PREFIX = 'eastcord_customer_cart_owner_';
const customerCartSaveChains = {
  appointment: Promise.resolve(),
  used_tire: Promise.resolve(),
};
const CART_STORAGE_KEYS = [
  CART_KEY,
  'cart',
  'eastcord_cart',
  'appointment_cart',
  'eastcord_appointment_cart',
  'eastcord_appointment_cart_v1',
];
const APPOINTMENT_DRAFT_STORAGE_KEYS = [
  'eastcord_pending_appointment_v1',
  'eastcord_auth_redirect',
  'pendingAppointment',
  'pending_appointment',
  'appointmentDraft',
  'savedAppointment',
  'eastcord_appointment_draft',
  'eastcord_saved_appointment',
];
const CART_RESET_STORAGE_KEYS = [...new Set([...CART_STORAGE_KEYS, ...APPOINTMENT_DRAFT_STORAGE_KEYS])];

function logDeveloperError(context, error) {
  console.error(`[EastCord appointment automation] ${context}`, error);
}

function logSupabaseError(context, error) {
  console.error(`[EastCord appointment automation] ${context}`, {
    message: error?.message || '',
    code: error?.code || '',
    details: error?.details || '',
    hint: error?.hint || '',
  });
}

function logAuthDiagnostic(message, value) {
  console.info(`[EastCord appointment automation] ${message}: ${value ? 'yes' : 'no'}`);
}

function logAuthConfigStatus() {
  logAuthDiagnostic('Supabase URL exists', Boolean(AUTH_CONFIG.supabaseUrl));
  logAuthDiagnostic('Supabase anon key exists', Boolean(AUTH_CONFIG.supabaseAnonKey));
  logAuthDiagnostic('Supabase browser library exists', Boolean(window.supabase));
}

function isAuthConfigured() {
  const url = AUTH_CONFIG.supabaseUrl;
  const key = AUTH_CONFIG.supabaseAnonKey;
  return Boolean(
    url
    && key
    && key.startsWith('eyJ')
    && window.supabase,
  );
}

function getPasswordRequirementError(password) {
  const value = String(password || '');
  if (window.EastCordPassword?.evaluatePassword) {
    const result = window.EastCordPassword.evaluatePassword(value);
    return result.requiredOk ? '' : result.message;
  }
  if (value.length < 8 || !/\d/.test(value)) {
    return 'Password must be at least 8 characters and include a number.';
  }
  return '';
}

function shouldDetectSessionInUrl() {
  const path = String(window.location.pathname || '').toLowerCase();
  return !/reset-password|confirm-signup/.test(path);
}

function getSupabaseClient() {
  if (!isAuthConfigured()) return null;
  if (!window.eastcordSupabaseClient) {
    window.eastcordSupabaseClient = window.supabase.createClient(
      AUTH_CONFIG.supabaseUrl,
      AUTH_CONFIG.supabaseAnonKey,
      {
        auth: {
          detectSessionInUrl: shouldDetectSessionInUrl(),
          persistSession: true,
          autoRefreshToken: true,
          flowType: 'implicit',
        },
      },
    );
  }
  return window.eastcordSupabaseClient;
}

function safeRedirectPath(value) {
  const text = String(value || '').trim();
  return text.startsWith('/') && !text.startsWith('//') ? text : '';
}

function readAuthRedirectCookie() {
  const match = document.cookie.match(/(?:^|; )eastcord_auth_redirect=([^;]*)/);
  if (!match) return '';
  try {
    return safeRedirectPath(decodeURIComponent(match[1]));
  } catch (error) {
    return '';
  }
}

function clearAuthRedirectCookie() {
  document.cookie = 'eastcord_auth_redirect=; Path=/; Max-Age=0; SameSite=Lax';
}

function clearStoredAuthRedirect() {
  localStorage.removeItem('eastcord_auth_redirect');
  clearAuthRedirectCookie();
}

function getRedirectTarget(defaultTarget = '/account') {
  const params = new URLSearchParams(window.location.search);
  const fromCookie = readAuthRedirectCookie();
  if (fromCookie && !localStorage.getItem('eastcord_auth_redirect')) {
    localStorage.setItem('eastcord_auth_redirect', fromCookie);
  }
  if (fromCookie) clearAuthRedirectCookie();
  const candidate = safeRedirectPath(params.get('redirect'))
    || fromCookie
    || safeRedirectPath(localStorage.getItem('eastcord_auth_redirect'))
    || defaultTarget;
  return candidate.startsWith('/') && !candidate.startsWith('//') ? candidate : defaultTarget;
}

async function mintAdminGateCookie() {
  const token = await getAccessToken();
  if (!token) return '';
  try {
    const response = await fetch('/.netlify/functions/admin-session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'same-origin',
    });
    if (!response.ok) return '';
    const body = await response.json().catch(() => ({}));
    return body.role === 'admin' || body.role === 'installer' ? body.role : '';
  } catch (error) {
    logDeveloperError('Admin gate cookie could not be set.', error);
    return '';
  }
}

async function getStaffRole() {
  return mintAdminGateCookie();
}

async function clearAdminGateCookie() {
  try {
    await fetch('/.netlify/functions/admin-session', {
      method: 'DELETE',
      credentials: 'same-origin',
    });
  } catch (error) {
    logDeveloperError('Admin gate cookie could not be cleared.', error);
  }
}

function isAdminPath(path) {
  return String(path || '').startsWith('/admin');
}

async function goToAdminPath(path) {
  await mintAdminGateCookie();
  window.location.href = path;
}

async function goToRedirectTarget(defaultTarget = '/account') {
  const redirectTo = getRedirectTarget(defaultTarget);
  clearStoredAuthRedirect();
  if (isAdminPath(redirectTo)) await mintAdminGateCookie();
  window.location.href = redirectTo;
}

async function resumeAdminGateIfNeeded() {
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  if (path !== '/login') return;
  const redirectTo = getRedirectTarget('');
  if (!isAdminPath(redirectTo)) return;
  const profile = await getCurrentProfile();
  if (!profile) return;
  const minted = await mintAdminGateCookie();
  if (!minted) return;
  clearStoredAuthRedirect();
  window.location.replace(redirectTo);
}

function isStaffAdminEmail() {
  return false;
}

function isInstallerUser(user) {
  const role = user?.app_metadata?.role || user?.user_metadata?.role || '';
  return role === 'installer';
}

function isInstallerProfile(profile) {
  return profile?.role === 'installer';
}

function isInstallerCustomerPage() {
  const path = window.location.pathname.replace(/\/$/, '') || '/';
  return [
    '/account',
    '/cart',
    '/appointment',
    '/tire-cart',
  ].includes(path);
}

function syncInstallerNav(profile) {
  const installer = isInstallerProfile(profile);
  document.body.dataset.eastcordInstaller = installer ? 'true' : 'false';
  document.querySelectorAll('.nav-carts').forEach((element) => {
    element.hidden = installer;
    element.style.display = installer ? 'none' : '';
  });
  document.querySelectorAll('a[href="/account"], a[href="/account"], a[data-installer-job-link]').forEach((link) => {
    if (!link.dataset.customerHref) link.dataset.customerHref = link.getAttribute('href') || '/account';
    if (!link.dataset.customerLabel) link.dataset.customerLabel = link.textContent;
    if (installer) {
      link.href = '/admin/job-photos';
      link.setAttribute('data-installer-job-link', '');
      if (/view account/i.test(link.dataset.customerLabel || '')) link.textContent = 'Job photos';
    } else if (link.dataset.customerHref) {
      link.href = link.dataset.customerHref;
      link.textContent = link.dataset.customerLabel || link.textContent;
      link.removeAttribute('data-installer-job-link');
    }
  });
  if (installer && isInstallerCustomerPage()) {
    goToAdminPath('/admin/job-photos');
  }
}

async function syncStaffAdminNav(profile) {
  const isStaff = Boolean(profile) && (await getStaffRole()) === 'admin';
  document.body.dataset.eastcordStaffAdmin = isStaff ? 'true' : 'false';

  document.querySelectorAll('.nav-account-dropdown .nav-dropdown-menu').forEach((menu) => {
    let adminLink = menu.querySelector('[data-staff-admin-link]');
    if (!isStaff) {
      adminLink?.remove();
      return;
    }
    if (adminLink) return;
    adminLink = document.createElement('a');
    adminLink.href = '/admin';
    adminLink.setAttribute('data-staff-admin-link', '');
    adminLink.textContent = 'Admin';
    if (/\/admin(?:[?#]|$)/.test(window.location.pathname)) {
      adminLink.setAttribute('aria-current', 'page');
    }
    const logoutButton = menu.querySelector('[data-logout-button]');
    if (logoutButton) menu.insertBefore(adminLink, logoutButton);
    else menu.appendChild(adminLink);
  });
}

function authSwitchLinkSelector(page) {
  return [
    `a[href="/${page}"]`,
    `a[href="${page}"]`,
  ].join(', ');
}

function preserveAuthSwitchLinks() {
  const redirectTarget = getRedirectTarget('');
  if (!redirectTarget) return;

  const applyRedirect = (page) => {
    document.querySelectorAll(authSwitchLinkSelector(page)).forEach((link) => {
      if (link.hasAttribute('data-auth-keep-href') || link.hasAttribute('data-appointment-login') || link.hasAttribute('data-appointment-signup')) {
        return;
      }
      link.href = `/${page}?redirect=${encodeURIComponent(redirectTarget)}`;
    });
  };

  applyRedirect('signup');
  applyRedirect('login');
  applyRedirect('forgot-password');
}

function getFriendlySupabaseError(error, fallback = 'Signup could not be completed right now. Please try again shortly.') {
  const message = String(error?.message || '').trim();
  const lowerMessage = message.toLowerCase();

  if (!message) return fallback;
  if (lowerMessage.includes('already registered') || lowerMessage.includes('already exists') || lowerMessage.includes('already been registered')) {
    return EXISTING_MEMBER_LOGIN_MESSAGE;
  }
  if (lowerMessage.includes('invalid email')) return 'Please enter a valid email address.';
  if (lowerMessage.includes('password')) return message;
  if (lowerMessage.includes('email rate limit')) return 'Too many emails were requested. Please wait a few minutes and try again.';
  if (lowerMessage.includes('signup') && lowerMessage.includes('disabled')) return 'Online signup is not enabled yet. Please contact EastCord Tires.';
  if (lowerMessage.includes('fetch') || lowerMessage.includes('network')) return 'Authentication could not connect right now. Please check your connection and try again.';

  return message;
}

function isAppointmentLikeItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (item.type === 'appointment') return true;
  if (item.type === 'used_tire' || item.inventoryId) return false;
  return Boolean(item.serviceId)
    || Boolean(item.serviceName)
    || Boolean(item.bookingId)
    || Boolean(item.preferredDate)
    || Boolean(item.vehicleYear || item.vehicleMake || item.vehicleModel);
}

function normalizeCartCollection(value) {
  if (Array.isArray(value)) {
    return value.filter((item) => item && typeof item === 'object' && isAppointmentLikeItem(item));
  }

  if (value && typeof value === 'object') {
    const nestedCart = value.items || value.cart || value.appointments || value.appointmentItems;
    if (Array.isArray(nestedCart)) {
      return nestedCart.filter((item) => item && typeof item === 'object' && isAppointmentLikeItem(item));
    }
    if (isAppointmentLikeItem(value)) return [value];
  }

  return [];
}

function readStorageJson(storage, key) {
  try {
    const raw = storage?.getItem?.(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (error) {
    logDeveloperError(`Cart storage could not be read from ${key}.`, error);
    return null;
  }
}

let lastWrittenAppointmentCart = null;
let appointmentCartWriteGeneration = 0;

function pickRichestAppointmentCart(carts) {
  return carts.reduce((best, cart) => {
    const normalized = normalizeCartCollection(cart);
    return normalized.length > best.length ? normalized : best;
  }, []);
}

function readStoredAppointmentCart(storage) {
  return pickRichestAppointmentCart(
    CART_STORAGE_KEYS.map((key) => readStorageJson(storage, key)),
  );
}

function persistAppointmentCartToStorage(cart) {
  const json = JSON.stringify(cart);
  CART_STORAGE_KEYS.forEach((key) => {
    localStorage.setItem(key, json);
    try {
      sessionStorage.setItem(key, json);
    } catch (error) {
      logDeveloperError('Appointment cart could not be copied to session storage.', error);
    }
  });
}

function readActiveAppointmentCart(storage) {
  const raw = storage?.getItem?.(CART_KEY);
  if (raw == null || raw === '') return null;
  return normalizeCartCollection(readStorageJson(storage, CART_KEY));
}

function getCart() {
  if (Array.isArray(lastWrittenAppointmentCart)) {
    return normalizeCartCollection(lastWrittenAppointmentCart);
  }

  const localActive = readActiveAppointmentCart(localStorage);
  const sessionActive = readActiveAppointmentCart(sessionStorage);
  if (localActive || sessionActive) {
    const localCart = localActive || [];
    const sessionCart = sessionActive || [];
    return localCart.length >= sessionCart.length ? localCart : sessionCart;
  }

  return pickRichestAppointmentCart([
    readStoredAppointmentCart(localStorage),
    readStoredAppointmentCart(sessionStorage),
  ]);
}

function rememberAppointmentCart(cart) {
  const normalizedCart = normalizeCartCollection(cart);
  lastWrittenAppointmentCart = normalizedCart;
  persistAppointmentCartToStorage(normalizedCart);
  return normalizedCart;
}

function validateCustomerCartType(cartType) {
  if (!CUSTOMER_CART_TYPES.has(cartType)) {
    throw new Error(`Unsupported customer cart type: ${cartType}`);
  }
}

function unwrapCartItems(items) {
  if (Array.isArray(items)) return items;
  if (typeof items === 'string') {
    try {
      return unwrapCartItems(JSON.parse(items));
    } catch (error) {
      return [];
    }
  }
  if (!items || typeof items !== 'object') return [];
  if (Array.isArray(items.items)) return items.items;
  const keys = Object.keys(items);
  if (keys.length && keys.every((key) => /^\d+$/.test(key))) {
    return keys.sort((a, b) => Number(a) - Number(b)).map((key) => items[key]);
  }
  return [];
}

function normalizeCustomerCartItems(items) {
  return unwrapCartItems(items).filter((item) => item && typeof item === 'object' && !Array.isArray(item));
}

function parseUsedTireInventoryId(item) {
  const candidates = [item?.inventoryId, item?.inventory_id, item?.id];
  for (const candidate of candidates) {
    if (candidate == null || candidate === '') continue;
    const raw = String(candidate).trim();
    if (!raw || raw === 'undefined' || raw === 'null') continue;
    const usedMatch = raw.match(/^used-tire-(.+)$/i);
    const value = usedMatch ? usedMatch[1] : raw;
    if (/^\d+$/.test(value)) return Number(value);
    return value;
  }
  return '';
}

function normalizeUsedTireCartItems(items) {
  const byId = new Map();
  normalizeCustomerCartItems(items).forEach((item) => {
    const inventoryId = parseUsedTireInventoryId(item);
    if (inventoryId === '' || inventoryId == null) return;
    const qty = Math.max(1, Number(item.qty ?? item.quantity) || 1);
    const key = String(inventoryId);
    const existing = byId.get(key);
    byId.set(key, {
      ...(existing || {}),
      ...item,
      id: item.id || existing?.id || `used-tire-${inventoryId}`,
      type: 'used_tire',
      inventoryId,
      qty: Math.min(4, qty),
      maxStock: Number(item.maxStock ?? item.current_stock ?? existing?.maxStock) || qty,
      listPrice: item.listPrice ?? existing?.listPrice ?? item.unitPrice ?? item.selling_price ?? existing?.unitPrice ?? null,
      unitPrice: item.unitPrice ?? item.price ?? item.selling_price ?? existing?.unitPrice ?? null,
      markdown: Boolean(item.markdown ?? existing?.markdown),
      brand: item.brand || existing?.brand || '',
      size: item.size || item.size_label || item.tire_size || existing?.size || '',
    });
  });
  return Array.from(byId.values());
}

function getCustomerCartItemKey(cartType, item, index) {
  if (cartType === 'used_tire') {
    return item.inventoryId ? `inventory:${item.inventoryId}` : `fallback:${item.id || index}`;
  }
  return item.bookingId
    ? `booking:${item.bookingId}`
    : `appointment:${item.id || `${item.preferredDate || ''}:${item.preferredTimeWindow || ''}:${index}`}`;
}

function mergeCustomerCartItems(cartType, remoteItems, localItems) {
  validateCustomerCartType(cartType);
  if (cartType === 'used_tire') {
    return normalizeUsedTireCartItems([
      ...normalizeCustomerCartItems(remoteItems),
      ...normalizeCustomerCartItems(localItems),
    ]);
  }
  const merged = new Map();
  normalizeCustomerCartItems(remoteItems).forEach((item, index) => {
    merged.set(getCustomerCartItemKey(cartType, item, index), item);
  });
  normalizeCustomerCartItems(localItems).forEach((item, index) => {
    merged.set(getCustomerCartItemKey(cartType, item, index), item);
  });
  return Array.from(merged.values());
}

function getCustomerCartOwnerKey(cartType) {
  return `${CUSTOMER_CART_OWNER_KEY_PREFIX}${cartType}`;
}

function normalizeCartItemsByType(cartType, items) {
  return cartType === 'used_tire'
    ? normalizeUsedTireCartItems(items)
    : normalizeCustomerCartItems(items);
}

function notifyUsedTireCartChanged(cart = getLocalUsedTireCart()) {
  updateCartCount();
  window.dispatchEvent(new CustomEvent('eastcord:used-tire-cart-changed', {
    detail: { tireCart: cart },
  }));
}

async function persistCustomerCart(cartType, items, options = {}) {
  validateCustomerCartType(cartType);
  const client = getSupabaseClient();
  const user = await getCurrentUser();
  const normalizedItems = normalizeCartItemsByType(cartType, items);

  if (!normalizedItems.length && !options.allowEmpty) {
    if (cartType === 'used_tire') {
      const latestLocal = getLocalUsedTireCart();
      if (latestLocal.length) return latestLocal;
      return [];
    }
    const latestLocal = getCart();
    if (latestLocal.length) return latestLocal;
  }

  if (!client || !user) return normalizedItems;

  const { error } = await client
    .from('customer_carts')
    .upsert({
      customer_id: user.id,
      cart_type: cartType,
      items: normalizedItems,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'customer_id,cart_type' });

  if (error) {
    logSupabaseError(`${cartType} customer cart save failed.`, error);
    throw new Error('Your cart is saved on this device, but it could not be synced to your account.');
  }
  localStorage.setItem(getCustomerCartOwnerKey(cartType), user.id);
  return normalizedItems;
}

function saveCustomerCart(cartType, items, options = {}) {
  validateCustomerCartType(cartType);
  const next = customerCartSaveChains[cartType]
    .catch(() => undefined)
    .then(() => persistCustomerCart(cartType, items, options));
  customerCartSaveChains[cartType] = next;
  return next;
}

async function loadCustomerCart(cartType, localItems = []) {
  validateCustomerCartType(cartType);
  const snapshotLocalItems = normalizeCartItemsByType(cartType, localItems);
  const client = getSupabaseClient();
  const user = await getCurrentUser();
  if (!client || !user) {
    return cartType === 'used_tire'
      ? mergeCustomerCartItems(cartType, snapshotLocalItems, getLocalUsedTireCart())
      : snapshotLocalItems;
  }

  const { data, error } = await client
    .from('customer_carts')
    .select('items')
    .eq('customer_id', user.id)
    .eq('cart_type', cartType)
    .maybeSingle();

  if (error) {
    logSupabaseError(`${cartType} customer cart read failed.`, error);
    throw new Error('Your account cart could not be loaded. Your cart on this device is still available.');
  }

  const remoteItems = normalizeCartItemsByType(cartType, data?.items);
  const latestLocalItems = cartType === 'used_tire'
    ? mergeCustomerCartItems(cartType, snapshotLocalItems, getLocalUsedTireCart())
    : mergeCustomerCartItems(cartType, snapshotLocalItems, getCart());
  const localCartOwner = localStorage.getItem(getCustomerCartOwnerKey(cartType));
  const belongsToOtherUser = Boolean(localCartOwner && localCartOwner !== user.id);

  if (cartType === 'appointment' && Array.isArray(lastWrittenAppointmentCart)) {
    const localTruth = normalizeCartCollection(lastWrittenAppointmentCart);
    const shouldSave = JSON.stringify(localTruth) !== JSON.stringify(remoteItems);
    if (shouldSave) {
      await saveCustomerCart(cartType, localTruth, { allowEmpty: localTruth.length === 0 });
    }
    localStorage.setItem(getCustomerCartOwnerKey(cartType), user.id);
    return localTruth;
  }

  let mergedItems = belongsToOtherUser && !latestLocalItems.length
    ? remoteItems
    : mergeCustomerCartItems(cartType, remoteItems, latestLocalItems);

  if (!mergedItems.length && latestLocalItems.length) {
    mergedItems = latestLocalItems;
  }

  const shouldSave = !data || JSON.stringify(mergedItems) !== JSON.stringify(remoteItems);
  if (shouldSave && mergedItems.length) {
    await saveCustomerCart(cartType, mergedItems);
  }
  localStorage.setItem(getCustomerCartOwnerKey(cartType), user.id);
  return mergedItems;
}

async function clearCustomerCart(cartType) {
  return saveCustomerCart(cartType, [], { allowEmpty: true });
}

function saveCart(cart) {
  appointmentCartWriteGeneration += 1;
  const normalizedCart = rememberAppointmentCart(cart);
  updateCartCount();
  window.dispatchEvent(new CustomEvent('eastcord:appointment-cart-changed', {
    detail: { appointmentCart: normalizedCart },
  }));
  saveCustomerCart('appointment', normalizedCart, { allowEmpty: normalizedCart.length === 0 }).catch((error) => {
    logDeveloperError('Appointment cart background sync failed.', error);
  });
}

function getExistingStorageKeys(storage) {
  const keys = [];
  if (!storage) return keys;
  for (let index = 0; index < storage.length; index += 1) {
    const key = storage.key(index);
    if (key) keys.push(key);
  }
  return keys;
}

function isCartRelatedStorageKey(key) {
  return CART_RESET_STORAGE_KEYS.includes(key)
    || /appointment/i.test(key)
    || /pendingAppointment/i.test(key)
    || /appointmentDraft/i.test(key)
    || /savedAppointment/i.test(key);
}

function removeStorageKeys(storage, keys) {
  if (!storage) return;
  keys.forEach((key) => storage.removeItem(key));
}

function clearCartStorage() {
  const localKeysBefore = getExistingStorageKeys(localStorage).filter(isCartRelatedStorageKey);
  const sessionKeysBefore = getExistingStorageKeys(sessionStorage).filter(isCartRelatedStorageKey);

  console.info('[EastCord appointment automation] Clearing cart storage.', {
    localKeysBefore,
    sessionKeysBefore,
    cartItemCountBefore: getCart().length,
  });

  removeStorageKeys(localStorage, localKeysBefore);
  removeStorageKeys(sessionStorage, sessionKeysBefore);
  clearAuthRedirectCookie();
  lastWrittenAppointmentCart = [];
  localStorage.setItem(CART_KEY, '[]');
  try {
    sessionStorage.setItem(CART_KEY, '[]');
  } catch (error) {
    logDeveloperError('Appointment cart session storage could not be cleared.', error);
  }

  console.info('[EastCord appointment automation] Cart storage cleared.', {
    localKeysAfter: getExistingStorageKeys(localStorage).filter(isCartRelatedStorageKey),
    sessionKeysAfter: getExistingStorageKeys(sessionStorage).filter(isCartRelatedStorageKey),
    cartItemCountAfter: getCart().length,
  });
}

function clearCart() {
  appointmentCartWriteGeneration += 1;
  clearCartStorage();
  updateCartCount();
  window.dispatchEvent(new CustomEvent('eastcord:cart-cleared'));
  saveCustomerCart('appointment', [], { allowEmpty: true }).catch((error) => {
    logDeveloperError('Empty appointment cart could not be cleared from the account.', error);
  });
}

function money(value) {
  return new Intl.NumberFormat('en-CA', {
    style: 'currency',
    currency: 'CAD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function roundMoney(value) {
  return Math.round(Number(value || 0) * 100) / 100;
}

function calculateTaxBreakdown(subtotal) {
  const serviceSubtotal = roundMoney(subtotal);
  const hstAmount = roundMoney(serviceSubtotal * TAX_RATE);
  const totalWithHst = roundMoney(serviceSubtotal + hstAmount);
  const depositAmount = roundMoney(totalWithHst * 0.20);
  const remainingBalance = roundMoney(totalWithHst - depositAmount);

  return {
    serviceSubtotal,
    hstAmount,
    totalWithHst,
    depositAmount,
    remainingBalance,
    taxRate: TAX_RATE,
  };
}

function getBookingTaxDetails(item) {
  const fallback = calculateTaxBreakdown(item.serviceSubtotal ?? item.startingPrice ?? 0);
  return {
    serviceSubtotal: roundMoney(item.serviceSubtotal ?? item.startingPrice ?? fallback.serviceSubtotal),
    hstAmount: roundMoney(item.hstAmount ?? fallback.hstAmount),
    totalWithHst: roundMoney(item.totalWithHst ?? fallback.totalWithHst),
    depositAmount: roundMoney(item.depositAmount ?? fallback.depositAmount),
    remainingBalance: roundMoney(item.remainingBalance ?? fallback.remainingBalance),
    taxRate: Number(item.taxRate ?? TAX_RATE),
  };
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

async function getCurrentUser() {
  const client = getSupabaseClient();
  if (!client) return null;

  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (!sessionError) return sessionData?.session?.user || null;
  logSupabaseError('Supabase session lookup failed.', sessionError);
  if (sessionData?.session?.user) return sessionData.session.user;

  const { data, error } = await client.auth.getUser();
  if (error) {
    logSupabaseError('Supabase user lookup failed.', error);
    return null;
  }
  return data?.user || null;
}

async function getAccessToken() {
  const client = getSupabaseClient();
  if (!client) return '';
  try {
    const { data, error } = await client.auth.getSession();
    if (error) {
      logSupabaseError('Supabase session lookup failed.', error);
    }
    if (data?.session?.access_token) return data.session.access_token;
    if (data?.session?.refresh_token) {
      const { data: refreshed, error: refreshError } = await client.auth.refreshSession();
      if (refreshError) {
        logSupabaseError('Supabase session refresh failed.', refreshError);
      }
      return refreshed?.session?.access_token || '';
    }
    return '';
  } catch (error) {
    logSupabaseError('Supabase session lookup failed.', error);
    return '';
  }
}

function profileFromUser(user) {
  if (!user) return null;
  return {
    customerId: user.id,
    name: user.user_metadata?.full_name || user.user_metadata?.name || '',
    email: user.email || '',
    phone: user.user_metadata?.phone || '',
    role: user.app_metadata?.role || user.user_metadata?.role || '',
  };
}

function profileFromRow(row, fallbackUser) {
  const fallback = profileFromUser(fallbackUser) || {};
  if (!row && fallbackUser) return fallback;
  if (!row) return null;
  return {
    customerId: row.id || fallback.customerId,
    name: row.full_name || fallback.name || '',
    email: row.email || fallback.email || '',
    phone: row.phone || fallback.phone || '',
    role: fallback.role || '',
  };
}

function buildCustomerProfileRow(profile) {
  return {
    id: profile.customerId,
    full_name: profile.name || '',
    phone: profile.phone || '',
    email: profile.email || '',
    updated_at: new Date().toISOString(),
  };
}

function isDuplicateKeyError(error) {
  return error?.code === '23505' || String(error?.message || '').toLowerCase().includes('duplicate key');
}

function extractMissingColumnName(error) {
  const message = String(error?.message || error?.details || '');
  const schemaCacheMatch = message.match(/could not find the '([^']+)' column/i);
  if (schemaCacheMatch) return schemaCacheMatch[1];
  const postgresMatch = message.match(/column "([^"]+)" of relation/i);
  if (postgresMatch) return postgresMatch[1];
  return '';
}

function isMissingColumnError(error, columnName) {
  const message = String(error?.message || error?.details || '').toLowerCase();
  const code = String(error?.code || '');
  const isColumnError = code === '42703' || code === 'PGRST204' || message.includes('schema cache') || /column ".+" of relation/.test(message);
  if (!isColumnError) return false;
  if (!columnName) return true;
  return message.includes(columnName.toLowerCase());
}

function profileSaveErrorMessage(error) {
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('row-level security') || error?.code === '42501') {
    return 'Customer profile could not be saved because Supabase row security blocked the profile write. Please check the customer_profiles RLS insert/update/select policies.';
  }
  if (isMissingColumnError(error, 'updated_at')) {
    return 'Customer profile could not be saved because the customer_profiles table is missing the updated_at column used by the website.';
  }
  return 'Customer profile could not be saved right now. Please try again shortly.';
}

async function insertCustomerProfile(client, row) {
  return client
    .from('customer_profiles')
    .upsert(row, { onConflict: 'id' })
    .select('id, full_name, phone, email')
    .single();
}

async function updateCustomerProfile(client, row) {
  return client
    .from('customer_profiles')
    .update(row)
    .eq('id', row.id)
    .select('id, full_name, phone, email')
    .single();
}

async function upsertCustomerProfile(profile) {
  const client = getSupabaseClient();
  if (!client) throw new Error(ACCOUNT_SETUP_MESSAGE);
  if (!profile?.customerId) throw new Error('Please log in again before continuing.');

  const row = buildCustomerProfileRow(profile);
  console.info('[EastCord appointment automation] customer_profiles save started', {
    idMatchesAuthUser: Boolean(row.id),
    columns: Object.keys(row),
  });

  let insertResult = await insertCustomerProfile(client, row);

  if (isMissingColumnError(insertResult.error, 'updated_at')) {
    delete row.updated_at;
    console.info('[EastCord appointment automation] customer_profiles updated_at column missing; retrying without updated_at.');
    insertResult = await insertCustomerProfile(client, row);
  }

  if (!insertResult.error) {
    console.info('[EastCord appointment automation] customer_profiles insert success');
    return insertResult.data;
  }

  if (!isDuplicateKeyError(insertResult.error)) {
    logSupabaseError('customer_profiles insert failed.', insertResult.error);
    throw new Error(profileSaveErrorMessage(insertResult.error));
  }

  console.info('[EastCord appointment automation] customer_profiles already exists; trying update.');
  let updateResult = await updateCustomerProfile(client, row);

  if (isMissingColumnError(updateResult.error, 'updated_at')) {
    delete row.updated_at;
    console.info('[EastCord appointment automation] customer_profiles updated_at column missing on update; retrying without updated_at.');
    updateResult = await updateCustomerProfile(client, row);
  }

  if (updateResult.error) {
    logSupabaseError('customer_profiles update failed.', updateResult.error);
    throw new Error(profileSaveErrorMessage(updateResult.error));
  }

  console.info('[EastCord appointment automation] customer_profiles update success');
  return updateResult.data;
}

async function getCurrentProfile() {
  const client = getSupabaseClient();
  const user = await getCurrentUser();
  if (!client || !user) return null;
  if (isInstallerUser(user)) return profileFromUser(user);

  const { data, error } = await client
    .from('customer_profiles')
    .select('id, full_name, phone, email')
    .eq('id', user.id)
    .maybeSingle();

  if (error) {
    logSupabaseError('customer_profiles read failed.', error);
    return profileFromUser(user);
  }

  if (!data) {
    const fallback = profileFromUser(user);
    try {
      const inserted = await upsertCustomerProfile(fallback);
      return profileFromRow(inserted, user);
    } catch (profileError) {
      logDeveloperError('customer_profiles fallback create failed.', profileError);
      return fallback;
    }
  }

  return profileFromRow(data, user);
}

function buildBookingRecord(item, profile) {
  const tax = getBookingTaxDetails(item);
  return {
    customer_id: profile.customerId,
    customer_name: profile.name || '',
    customer_email: profile.email || '',
    customer_phone: profile.phone || '',
    service_id: item.serviceId || '',
    service_name: item.serviceName || '',
    starting_price: tax.serviceSubtotal,
    service_subtotal: tax.serviceSubtotal,
    hst_amount: tax.hstAmount,
    total_with_hst: tax.totalWithHst,
    deposit_amount: tax.depositAmount,
    remaining_balance: tax.remainingBalance,
    tax_rate: tax.taxRate,
    preferred_date: item.preferredDate || null,
    preferred_time_window: item.preferredTimeWindow || '',
    vehicle_year: item.vehicleYear || '',
    vehicle_make: item.vehicleMake || '',
    vehicle_model: item.vehicleModel || '',
    vehicle_plate_number: item.vehiclePlateNumber || '',
    vehicle_colour: item.vehicleColour || '',
    tire_size: item.tireSize || '',
    tires_already_on_rims: item.tiresAlreadyOnRims || '',
    number_of_tires: Number(item.numberOfTires || 0),
    full_service_address: item.fullServiceAddress || '',
    city: item.city || '',
    postal_code: item.postalCode || '',
    parking_access_notes: item.parkingAccessNotes || '',
    install_location: item.installLocation || null,
    additional_notes: item.additionalNotes || '',
    linked_tires: Array.isArray(item.linkedTires) ? item.linkedTires : [],
    new_tire_order_id: item.newTireOrderId || null,
    new_tire_purchased_at: item.newTirePurchasedAt || null,
    service_area_status: item.serviceAreaStatus || 'In service area',
    booking_status: 'Pending Confirmation',
    payment_status: item.paymentStatus || 'pending_checkout',
    stripe_session_id: item.stripeSessionId || '',
    updated_at: new Date().toISOString(),
  };
}

function bookingSaveErrorMessage(error) {
  const message = String(error?.message || '').toLowerCase();
  if (message.includes('row-level security') || error?.code === '42501') {
    return 'Booking details could not be saved because your account is not allowed to create this booking. Please log out, log back in, and try again.';
  }
  if (error?.code === 'PGRST205' || (message.includes('could not find the table') && message.includes('appointment_bookings'))) {
    return 'Booking details could not be saved because the appointment bookings table is not set up yet.';
  }
  if (error?.code === '23502') {
    return 'Booking details could not be saved because a required field is missing. Please complete the appointment form and try again.';
  }
  return 'Booking details could not be saved right now. Please try again shortly.';
}

async function insertAppointmentBooking(client, record) {
  const row = { ...record };
  const strippedColumns = new Set();

  while (Object.keys(row).length) {
    const result = await client
      .from('appointment_bookings')
      .insert(row)
      .select('id')
      .single();

    if (!result.error) return result;

    const missingColumn = extractMissingColumnName(result.error);
    if (!missingColumn || !(missingColumn in row) || strippedColumns.has(missingColumn)) {
      return result;
    }

    delete row[missingColumn];
    strippedColumns.add(missingColumn);
    console.info('[EastCord appointment automation] appointment_bookings missing column; retrying without it.', missingColumn);
  }

  return { data: null, error: { message: 'No remaining booking columns to save.' } };
}

async function saveAppointmentBooking(item, profile) {
  const client = getSupabaseClient();
  if (!client) throw new Error(ACCOUNT_SETUP_MESSAGE);
  if (!profile?.customerId) throw new Error('Please sign up or log in before booking.');

  const { data, error } = await insertAppointmentBooking(client, buildBookingRecord(item, profile));

  if (error) {
    logSupabaseError('appointment_bookings insert failed.', error);
    throw new Error(bookingSaveErrorMessage(error));
  }
  return data.id;
}

async function getCustomerBookings() {
  const client = getSupabaseClient();
  const profile = await getCurrentProfile();
  if (!client || !profile) return [];

  const { data, error } = await client
    .from('appointment_bookings')
    .select('*')
    .eq('customer_id', profile.customerId)
    .order('created_at', { ascending: false });

  if (error) {
    logSupabaseError('appointment_bookings read failed.', error);
    return [];
  }
  return data || [];
}

function flattenPaidUsedTireItems(orders) {
  const tires = [];
  (orders || []).forEach((order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach((item, index) => {
      const inventoryId = String(item.inventoryId || item.id || '').replace(/^used-tire-/i, '').trim();
      if (!inventoryId) return;
      tires.push({
        linkId: `order:${order.id}:${inventoryId}:${index}`,
        source: 'purchased',
        orderId: order.id,
        paidAt: order.paid_at || order.created_at || '',
        fulfillmentPreference: order.fulfillment_preference || '',
        inventoryId,
        type: 'used_tire',
        brand: item.brand || '',
        size: item.size || item.tire_size || item.size_label || '',
        qty: Math.max(1, Number(item.qty) || 1),
        unitPrice: item.unitPrice ?? item.unit_price ?? item.price ?? null,
        season: item.season || 'Used tire',
      });
    });
  });
  return tires;
}

function cleanNewTireField(value) {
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

function cleanNewTireSize(value) {
  const compact = String(value || '').replace(/\s+/g, '').toUpperCase();
  const metric = compact.match(/(\d{3}\/\d{2}Z?R\d{2})/);
  if (metric) return metric[1];
  const flotation = compact.match(/(\d{2}X\d{2}(?:\.\d{1,2})?R\d{2})/);
  if (flotation) return flotation[1];
  const text = String(value || '').trim();
  if (!text || /warranty|found\s+\d+\s+tires|tires for/i.test(text)) return '';
  return text;
}

function flattenPaidNewTireItems(orders) {
  const tires = [];
  (orders || []).forEach((order) => {
    const items = Array.isArray(order.items) ? order.items : [];
    items.forEach((item, index) => {
      tires.push({
        linkId: `new-order:${order.id}:${index}`,
        source: 'purchased',
        orderId: order.id,
        paidAt: order.paid_at || order.created_at || '',
        fulfillmentPreference: order.fulfillment_preference || '',
        inventoryId: String(item.partNumber || `new-${order.id}-${index}`),
        type: 'new_tire',
        brand: cleanNewTireField(item.brand),
        model: cleanNewTireField(item.model),
        size: cleanNewTireSize(item.size),
        qty: Math.max(1, Number(item.qty) || 1),
        unitPrice: item.unitPrice ?? item.price ?? null,
        season: 'New tire',
      });
    });
  });
  return tires;
}

async function getPaidUsedTireOrders() {
  const client = getSupabaseClient();
  const profile = await getCurrentProfile();
  if (!client || !profile) return [];

  const { data, error } = await client
    .from('used_tire_orders')
    .select('id, items, paid_at, created_at, payment_status, fulfillment_preference, total_with_hst')
    .eq('customer_id', profile.customerId)
    .eq('payment_status', 'paid')
    .order('paid_at', { ascending: false });

  if (error) {
    logSupabaseError('used_tire_orders read failed.', error);
    return [];
  }
  return (data || []).map((order) => ({ ...order, tireKind: 'Used' }));
}

async function getPaidNewTireOrders() {
  const client = getSupabaseClient();
  const profile = await getCurrentProfile();
  if (!client || !profile) return [];

  const trackedSelect = 'id, items, notes, stripe_session_id, paid_at, created_at, payment_status, fulfillment_preference, fulfillment_status, pickup_ready_at, pickup_ready_emailed_at, picked_up_at, total_with_hst, vehicle';
  const basicSelect = 'id, items, notes, stripe_session_id, paid_at, created_at, payment_status, fulfillment_preference, fulfillment_status, total_with_hst, vehicle';
  let { data, error } = await client
    .from('new_tire_orders')
    .select(trackedSelect)
    .eq('customer_id', profile.customerId)
    .eq('payment_status', 'paid')
    .order('paid_at', { ascending: false });

  if (error && /pickup_ready|picked_up_at|column/i.test(String(error.message || ''))) {
    ({ data, error } = await client
      .from('new_tire_orders')
      .select(basicSelect)
      .eq('customer_id', profile.customerId)
      .eq('payment_status', 'paid')
      .order('paid_at', { ascending: false }));
  }

  if (error) {
    logSupabaseError('new_tire_orders read failed.', error);
    return [];
  }
  return (data || []).map((order) => ({ ...order, tireKind: 'New' }));
}

async function getPaidTireOrders() {
  const [used, neu] = await Promise.all([getPaidUsedTireOrders(), getPaidNewTireOrders()]);
  return [...neu, ...used].sort((a, b) => {
    const aDate = new Date(a.paid_at || a.created_at || 0).getTime();
    const bDate = new Date(b.paid_at || b.created_at || 0).getTime();
    return bDate - aDate;
  });
}

async function getPaidUsedTires() {
  const orders = await getPaidTireOrders();
  return orders.flatMap((order) => (
    order.tireKind === 'New' ? flattenPaidNewTireItems([order]) : flattenPaidUsedTireItems([order])
  ));
}

function formatPaidDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
}

function tireConnectOrderNumber(order) {
  const fromNotes = String(order?.notes || '').match(/Order #:\s*([A-Za-z0-9-]+)/i);
  if (fromNotes) return fromNotes[1];
  const session = String(order?.stripe_session_id || '');
  if (!session.startsWith('tireconnect:')) return '';
  const number = session.slice('tireconnect:'.length);
  if (!number || /unnumbered|demo-|local-|widget-test/i.test(number)) return '';
  return number;
}

function orderNeedsTireDetails(order) {
  return /tire details were not copied/i.test(String(order?.notes || ''))
    || (Array.isArray(order?.items) && order.items.length > 0 && order.items.every((item) => item?.detailsPending));
}

function isLocalAccountPreview() {
  return /localhost|127\.0\.0\.1/i.test(window.location.hostname);
}

function localPurchasedTirePreviewOrders() {
  return [
    {
      id: 'local-preview-yesterday',
      tireKind: 'New',
      paid_at: '2026-10-05T16:00:00.000Z',
      notes: 'Order #: 376313',
      stripe_session_id: 'tireconnect:376313',
      fulfillment_preference: 'Pickup',
      total_with_hst: 0,
      items: [{ brand: 'Maxin', model: 'All Weather', size: '215/45R17', qty: 1, unitPrice: 0 }],
    },
    {
      id: 'local-preview-future',
      tireKind: 'New',
      paid_at: '2026-10-06T16:00:00.000Z',
      notes: 'Order #: 376314',
      stripe_session_id: 'tireconnect:376314',
      fulfillment_preference: 'Pickup',
      total_with_hst: 858.35,
      items: [{ brand: 'Maxin', model: 'All Weather', size: '215/45R17', qty: 4, unitPrice: 189.9 }],
    },
  ];
}

function renderLocalPurchasedTirePreview() {
  if (!isLocalAccountPreview()) return '';
  const [yesterday, future] = localPurchasedTirePreviewOrders();
  return `
    <p class="account-section-copy">Demo preview on this computer only. These cards are samples and are not saved to an account.</p>
    <div class="account-section-heading"><h2>Yesterday’s order</h2></div>
    ${renderPurchasedTires([yesterday])}
    <div class="account-section-heading"><h2>Future paid order</h2></div>
    ${renderPurchasedTires([future])}
  `;
}

function renderPurchasedTiresPanel(orders) {
  const preview = renderLocalPurchasedTirePreview();
  const saved = Array.isArray(orders) && orders.length ? renderPurchasedTires(orders) : '';
  if (preview) {
    return `${preview}${saved ? `<div class="account-section-heading"><h2>Saved on this account</h2></div>${saved}` : ''}`;
  }
  return Array.isArray(orders) ? renderPurchasedTires(orders) : '';
}

function renderPurchasedTires(orders) {
  if (!orders.length) {
    return '<p class="empty-cart">No paid tires yet. After you pay for used tires or complete a new-tire order, those tires are saved here.</p>';
  }

  return orders.map((order) => {
    const isNew = order.tireKind === 'New';
    const tires = isNew ? flattenPaidNewTireItems([order]) : flattenPaidUsedTireItems([order]);
    const paidLabel = formatPaidDate(order.paid_at || order.created_at);
    const itemLines = tires.map((tire) => (
      `<div class="purchased-tire-line">
        <div>
          <strong>${escapeHtml([tire.brand, tire.model].filter(Boolean).join(' ') || 'Tire')}</strong>
          <span>${escapeHtml(tire.size || 'Size not provided')}</span>
        </div>
        <b>Qty ${escapeHtml(tire.qty)}</b>
      </div>`
    )).join('');
    const detailsPending = isNew && orderNeedsTireDetails(order);
    const orderNumber = isNew ? tireConnectOrderNumber(order) : '';
    const hasPrice = Number(order.total_with_hst) > 0 || tires.some((tire) => Number(tire.unitPrice) > 0);
    const fulfillment = order.fulfillment_preference || 'Pickup';
    const status = String(order.fulfillment_status || '').toLowerCase();
    const ready = Boolean(order.pickup_ready_emailed_at || order.pickup_ready_at)
      || status === 'ready_for_pickup'
      || status === 'arrived';
    const pickedUp = status === 'picked_up' || status === 'completed' || Boolean(order.picked_up_at);
    const nextStep = detailsPending
      ? '<div class="purchased-order-action"><div><strong>Confirming your order</strong><span>EastCord is matching this TireConnect checkout to the tire size. It will update here.</span></div></div>'
      : pickedUp
      ? `<div class="purchased-order-action"><div><strong>${fulfillment === 'Installation' ? 'Installation complete' : 'Picked up'}</strong><span>This EastCord order is finished.</span></div></div>`
      : fulfillment === 'Installation' && isNew && ready
        ? `<div class="purchased-order-action">
          <div><strong>Your tires are in</strong><span>Book installation at 600 Harrop Drive · 8:00 AM–8:00 PM</span></div>
          <a class="button button-primary" href="/appointment?source=new-tires&newTireOrder=${encodeURIComponent(order.id)}#appointment-booking">Book installation</a>
        </div>`
      : fulfillment === 'Installation' && isNew
      ? `<div class="purchased-order-action">
          <div><strong>Schedule installation</strong><span>First appointment is 1:00 PM the day after your order. Later days are 8:00 AM–8:00 PM.</span></div>
          <a class="button button-primary" href="/appointment?source=new-tires&newTireOrder=${encodeURIComponent(order.id)}#appointment-booking">Book installation</a>
        </div>`
      : fulfillment === 'Installation'
        ? '<div class="purchased-order-action"><div><strong>Installation selected</strong><span>EastCord will confirm your next steps.</span></div></div>'
        : ready
          ? '<div class="purchased-order-action"><div><strong>Ready for pickup</strong><span>Your tires are at 600 Harrop Drive, Milton. Shop hours 8:00 AM–8:00 PM. No appointment needed.</span></div></div>'
        : '<div class="purchased-order-action"><div><strong>Pickup</strong><span>Pick up whenever the shop is open, 8:00 AM–8:00 PM. No appointment needed.</span></div></div>';
    return `
      <article class="purchased-order">
        <header class="purchased-order-header">
          <div><span class="purchased-order-badge">${isNew ? 'New tires' : 'Used tires'}</span><span>Paid${paidLabel ? ` ${escapeHtml(paidLabel)}` : ''}</span></div>
          <div class="purchased-order-total"><span>Order total</span><strong>${detailsPending || !hasPrice ? 'Not on file' : money(order.total_with_hst || 0)}</strong></div>
        </header>
        <div class="purchased-tire-list">${detailsPending
          ? '<div class="purchased-tire-line"><div><strong>TireConnect order</strong><span>Tire size and order number are being confirmed.</span></div></div>'
          : itemLines}</div>
        ${orderNumber ? `<div class="purchased-order-fulfillment"><span>TireConnect order</span><strong>${escapeHtml(orderNumber)}</strong></div>` : ''}
        <div class="purchased-order-fulfillment"><span>Fulfillment</span><strong>${escapeHtml(fulfillment)}</strong></div>
        ${nextStep}
      </article>
    `;
  }).join('');
}

function getSignupEmailRedirectTo() {
  const origin = window.location.origin;
  // Always send production confirmations back to the live account page.
  if (/localhost|127\.0\.0\.1/i.test(origin)) {
    return 'https://eastcordtires.ca/account';
  }
  return new URL('/account', origin).toString();
}

async function signupWithResendConfirmation({ fullName, email, phone, password }) {
  const response = await fetch('/.netlify/functions/send-signup-confirmation', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      fullName,
      phone,
      redirectTo: getSignupEmailRedirectTo(),
    }),
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (response.status === 409 || payload.alreadyMember) {
    return { alreadyMember: true };
  }

  if (!response.ok) {
    throw new Error(payload.message || 'Account could not be created right now.');
  }

  return {
    emailed: true,
    user: { email: String(email || '').trim() },
    session: null,
  };
}

function getPasswordResetRedirectTo() {
  return 'https://eastcordtires.ca/reset-password';
}

async function requestPasswordReset(email) {
  const response = await fetch('/.netlify/functions/send-password-reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: String(email || '').trim() }),
  });

  let payload = {};
  try {
    payload = await response.json();
  } catch (error) {
    payload = {};
  }

  if (!response.ok) {
    throw new Error(payload.message || 'Password reset email could not be sent. Please try again shortly.');
  }
}

function isAlreadyRegisteredError(error) {
  const message = String(error?.message || '').toLowerCase();
  const code = String(error?.code || '').toLowerCase();
  return code === 'user_already_exists'
    || message.includes('already registered')
    || message.includes('already been registered')
    || message.includes('user already exists');
}

function isExistingAuthUser(data) {
  if (!data?.user || data.session) return false;
  return Array.isArray(data.user.identities) && data.user.identities.length === 0;
}

function existingMemberSignupResult() {
  return { alreadyMember: true, session: null };
}

async function signUpCustomer({ fullName, email, phone, password }) {
  if (!isAuthConfigured()) throw new Error(ACCOUNT_SETUP_MESSAGE);

  console.info('[EastCord appointment automation] signup request started');

  // Create the auth user via admin generateLink and email the confirm URL with Resend.
  // This avoids Supabase Auth's unreliable built-in mailer for signup confirmation.
  try {
    const result = await signupWithResendConfirmation({ fullName, email, phone, password });
    if (result?.alreadyMember) {
      return existingMemberSignupResult();
    }

    console.info('[EastCord appointment automation] signup success', {
      userCreated: true,
      sessionCreated: false,
      emailConfirmationLikelyRequired: true,
      emailed: Boolean(result?.emailed),
    });
    return result;
  } catch (error) {
    console.info('[EastCord appointment automation] signup error');
    logDeveloperError('Resend signup confirmation failed.', error);
    throw error;
  }
}

async function signInCustomer({ email, password }) {
  const client = getSupabaseClient();
  if (!client) throw new Error(ACCOUNT_SETUP_MESSAGE);

  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    logSupabaseError('Supabase login failed.', error);
    throw new Error(getFriendlySupabaseError(error, 'Login could not be completed. Please check your email and password.'));
  }

  const profile = profileFromUser(data?.user);
  if (profile && !isInstallerUser(data?.user)) await upsertCustomerProfile(profile);
  await hydrateSignedInCarts();
  return data;
}

function hasPasswordRecoveryParameters() {
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
  const token = getAuthTokenFromUrl();
  return search.has('code')
    || search.get('type') === 'recovery'
    || hash.get('type') === 'recovery'
    || hash.has('access_token')
    || search.get('type') === 'invite'
    || hash.get('type') === 'invite'
    || Boolean(token.tokenHash && (token.type === 'recovery' || token.type === 'invite' || !token.type));
}

const ALLOWED_OTP_TYPES = new Set(['signup', 'invite', 'magiclink', 'recovery', 'email_change', 'email']);

function getAuthTokenFromUrl() {
  const search = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(String(window.location.hash || '').replace(/^#/, ''));
  const tokenHash = String(search.get('token_hash') || hash.get('token_hash') || '').trim();
  const rawType = String(search.get('type') || hash.get('type') || '').trim().toLowerCase();
  return {
    tokenHash,
    type: ALLOWED_OTP_TYPES.has(rawType) ? rawType : '',
  };
}

function clearAuthTokenFromUrl() {
  if (!window.history.replaceState) return;
  const url = new URL(window.location.href);
  url.searchParams.delete('token_hash');
  url.searchParams.delete('type');
  url.hash = '';
  const redirectTarget = getRedirectTarget('');
  if (redirectTarget) url.searchParams.set('redirect', redirectTarget);
  window.history.replaceState({}, document.title, `${url.pathname}${url.search}`);
}

async function verifyEmailToken({ fallbackType, otpType } = {}) {
  const client = getSupabaseClient();
  if (!client) throw new Error(ACCOUNT_SETUP_MESSAGE);

  const { tokenHash, type } = getAuthTokenFromUrl();
  if (!tokenHash) return { ok: false, reason: 'missing_token' };

  const { data, error } = await client.auth.verifyOtp({
    token_hash: tokenHash,
    type: otpType || type || fallbackType,
  });
  if (error) {
    logSupabaseError('Email token verification failed.', error);
    return { ok: false, reason: 'invalid_token', error };
  }
  return { ok: true, data };
}

async function persistVerifiedAuthSession(data) {
  const client = getSupabaseClient();
  if (!client) throw new Error(ACCOUNT_SETUP_MESSAGE);

  const session = data?.session;
  if (session?.access_token && session?.refresh_token) {
    const { error } = await client.auth.setSession({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    if (error) logSupabaseError('Confirmed session could not be saved.', error);
  }

  const { data: sessionData, error: sessionError } = await client.auth.getSession();
  if (sessionError) logSupabaseError('Confirmed session lookup failed.', sessionError);
  const user = sessionData?.session?.user || data?.user || null;
  if (!sessionData?.session?.user) return { signedIn: false, user };

  const profile = profileFromUser(user);
  if (profile) {
    try {
      await upsertCustomerProfile(profile);
    } catch (error) {
      logDeveloperError('Customer profile could not be saved after email confirmation.', error);
    }
  }
  return { signedIn: true, user };
}

function goToSignedInAccount() {
  clearStoredAuthRedirect();
  window.location.replace('/account');
}

async function confirmSignupFromEmailLink() {
  const result = await verifyEmailToken({ fallbackType: 'signup' });
  if (!result.ok) return result;
  const persisted = await persistVerifiedAuthSession(result.data);
  return { ...result, ...persisted };
}

async function handleConfirmSignupPage() {
  const panel = document.querySelector('[data-confirm-signup]');
  if (!panel) return;

  const button = panel.querySelector('[data-confirm-signup-button]');
  const hideButton = () => {
    if (!button) return;
    button.hidden = true;
    button.disabled = true;
  };
  const showButton = () => {
    if (!button) return;
    button.hidden = false;
    button.disabled = false;
  };

  if (!isAuthConfigured()) {
    setAuthMessage(ACCOUNT_SETUP_MESSAGE, 'error');
    hideButton();
    return;
  }

  const { tokenHash } = getAuthTokenFromUrl();
  if (!tokenHash) {
    setAuthMessage('This confirmation link is missing or incomplete. Open the latest email from EastCord Tires, or sign up again.', 'error');
    hideButton();
    return;
  }

  let confirming = false;
  const finishConfirm = async () => {
    if (confirming) return;
    confirming = true;
    hideButton();
    setAuthMessage('Confirming your EastCord account and signing you in...', 'success');
    try {
      const result = await confirmSignupFromEmailLink();
      if (!result.ok) {
        confirming = false;
        showButton();
        setAuthMessage('This confirmation link is invalid or has expired. Sign up again, or contact EastCord Tires.', 'error');
        appendLoginLinkToAuthMessage();
        return;
      }
      clearAuthTokenFromUrl();
      if (!result.signedIn) {
        confirming = false;
        setAuthMessage('Your email is confirmed. Please log in to continue.', 'success');
        appendLoginLinkToAuthMessage();
        window.setTimeout(() => {
          window.location.replace(getLoginPageUrl());
        }, 1200);
        return;
      }
      setAuthMessage('You are signed in. Opening your account...', 'success');
      window.setTimeout(goToSignedInAccount, 400);
    } catch (error) {
      confirming = false;
      showButton();
      throw error;
    }
  };

  button?.addEventListener('click', () => {
    finishConfirm().catch((error) => {
      showButton();
      setAuthMessage(error.message || 'Your account could not be confirmed right now.', 'error');
    });
  });

  try {
    await finishConfirm();
  } catch (error) {
    showButton();
    setAuthMessage(error.message || 'Your account could not be confirmed right now.', 'error');
  }
}

function clearPasswordRecoveryUrlSecrets() {
  const safeUrl = new URL(window.location.pathname, window.location.origin);
  const redirectTarget = getRedirectTarget('');
  if (redirectTarget) safeUrl.searchParams.set('redirect', redirectTarget);
  window.history.replaceState(null, '', `${safeUrl.pathname}${safeUrl.search}`);
}

async function hasRecoverySession(client) {
  const { data, error } = await client.auth.getSession();
  return Boolean(!error && data?.session?.user);
}

async function verifyRecoveryTokenHash(tokenHash, preferredType) {
  const client = getSupabaseClient();
  const types = [];
  if (preferredType) types.push(preferredType);
  ['invite', 'recovery', 'email', 'magiclink'].forEach((type) => {
    if (!types.includes(type)) types.push(type);
  });

  let lastError = null;
  for (const type of types) {
    const { data, error } = await client.auth.verifyOtp({
      token_hash: tokenHash,
      type,
    });
    if (!error) return { ok: true, data };
    lastError = error;
  }
  return { ok: false, error: lastError };
}

async function preparePasswordRecoveryForm(form) {
  if (!form) return;
  const client = getSupabaseClient();
  if (!client) {
    setAuthMessage(ACCOUNT_SETUP_MESSAGE, 'error');
    return;
  }

  const verifyWrap = document.querySelector('[data-verify-reset-wrap]');
  const hideVerify = () => {
    if (verifyWrap) verifyWrap.hidden = true;
  };

  const showReadyForm = () => {
    sessionStorage.setItem(PASSWORD_RECOVERY_KEY, 'true');
    clearAuthTokenFromUrl();
    hideVerify();
    form.hidden = false;
    setAuthMessage('Reset link verified. Enter a new password below.', 'success');
  };

  const fail = () => {
    sessionStorage.removeItem(PASSWORD_RECOVERY_KEY);
    hideVerify();
    form.hidden = true;
    setAuthMessage('This password reset link is invalid or has expired. Request a new link.', 'error');
  };

  const token = getAuthTokenFromUrl();
  if (token.tokenHash) {
    form.hidden = true;
    hideVerify();
    setAuthMessage('Checking your secure reset link...', 'success');

    if (await hasRecoverySession(client)) {
      showReadyForm();
      return;
    }

    const result = await verifyRecoveryTokenHash(token.tokenHash, token.type || 'recovery');
    if (result.ok) {
      await persistVerifiedAuthSession(result.data);
      showReadyForm();
      return;
    }

    if (await hasRecoverySession(client)) {
      showReadyForm();
      return;
    }

    fail();
    return;
  }

  if (hasPasswordRecoveryParameters()) {
    sessionStorage.setItem(PASSWORD_RECOVERY_KEY, 'true');
  }
  if (sessionStorage.getItem(PASSWORD_RECOVERY_KEY) !== 'true') {
    form.hidden = true;
    setAuthMessage('This password reset link is missing or has expired. Use Forgot password to email yourself a new link — opening this page on its own will not work.', 'error');
    return;
  }

  setAuthMessage('Checking your secure reset link...', 'success');
  if (await hasRecoverySession(client)) {
    showReadyForm();
    return;
  }

  fail();
}

async function completePasswordRecovery(password) {
  const client = getSupabaseClient();
  if (!client) throw new Error(ACCOUNT_SETUP_MESSAGE);
  const passwordError = getPasswordRequirementError(password);
  if (passwordError) throw new Error(passwordError);
  if (sessionStorage.getItem(PASSWORD_RECOVERY_KEY) !== 'true') {
    throw new Error('This password reset link is invalid or has expired.');
  }

  const { error } = await client.auth.updateUser({ password });
  if (error) {
    logSupabaseError('Supabase password update failed.', error);
    throw new Error(getFriendlySupabaseError(error, 'Password could not be updated. Please request a new reset link.'));
  }

  sessionStorage.removeItem(PASSWORD_RECOVERY_KEY);
  const { error: signOutError } = await client.auth.signOut({ scope: 'global' });
  if (signOutError) logSupabaseError('Password recovery sign-out failed.', signOutError);
}

async function signOutCustomer() {
  const client = getSupabaseClient();
  if (client) {
    try {
      await Promise.all([
        saveCustomerCart('appointment', getCart()),
        saveCustomerCart('used_tire', getLocalUsedTireCart()),
      ]);
    } catch (error) {
      logDeveloperError('Carts could not be fully synced before logout.', error);
    }
    await client.auth.signOut();
  }
  await clearAdminGateCookie();
  removeStorageKeys(localStorage, CART_STORAGE_KEYS);
  removeStorageKeys(sessionStorage, CART_STORAGE_KEYS);
  localStorage.removeItem(ACCOUNT_USED_TIRE_CART_KEY);
  localStorage.removeItem(getCustomerCartOwnerKey('appointment'));
  localStorage.removeItem(getCustomerCartOwnerKey('used_tire'));
  window.location.href = '/login';
}

function getAppointmentCartCount() {
  return getCart().filter((item) => item.serviceId || item.serviceName || item.type === 'appointment').length;
}

function formatCartLineDate(value) {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const date = new Date(`${raw}T00:00:00`);
  if (Number.isNaN(date.getTime())) return raw;
  return date.toLocaleDateString('en-CA', { month: 'short', day: 'numeric' });
}

function formatCartLineMeta(item) {
  const vehicle = [item.vehicleYear, item.vehicleMake, item.vehicleModel].filter(Boolean).join(' ');
  const date = formatCartLineDate(item.preferredDate);
  const time = String(item.preferredTimeWindow || '').split(/\s*[-–—]\s*/)[0].trim();
  const city = String(item.installLocation || item.install_location || '').trim() === 'shop'
    || String(item.city || '').trim() === 'EastCord shop'
    ? 'EastCord shop'
    : String(item.city || '').trim();
  return [vehicle, date, time, city].filter(Boolean).join(' · ');
}

function formatCartLineAddress(item) {
  const shop = String(item.installLocation || item.install_location || '').trim() === 'shop'
    || String(item.city || '').trim() === 'EastCord shop';
  if (shop) return 'EastCord Tires shop';
  return [item.fullServiceAddress || item.full_service_address, item.city, item.postalCode || item.postal_code]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(', ');
}

function appointmentCartServicesHtml(item) {
  const selections = Array.isArray(item.serviceSelections) ? item.serviceSelections : [];
  const api = window.EastCordAppointmentServices;
  if (!selections.length || !api) {
    return `<strong class="cart-line-service-fallback">${escapeHtml(item.serviceName || 'Appointment service')}</strong>`;
  }
  return `
    <ol class="cart-line-services" aria-label="Appointment services">
      ${selections.map((selection, index) => {
        const label = api.selectionLabel(selection) || api.SERVICES?.[selection.id]?.shortName || 'Appointment service';
        const price = api.selectionPrice(selection);
        return `
          <li>
            <span class="cart-line-service-number">${index + 1}</span>
            <strong>${escapeHtml(label)}</strong>
            <span class="cart-line-service-price">${escapeHtml(money(price))}</span>
          </li>
        `;
      }).join('')}
    </ol>
  `;
}

function renderVisibleAppointmentCart(cart = getCart()) {
  const root = document.querySelector('[data-cart-items]');
  if (!root) return cart;

  const items = normalizeCartCollection(cart);
  if (!items.length) {
    root.innerHTML = '<p class="empty-cart">Your cart is empty. Add an appointment to continue.</p>';
    return items;
  }

  root.innerHTML = items.map((item, index) => {
    const meta = formatCartLineMeta(item);
    const address = formatCartLineAddress(item);
    const price = item.serviceSubtotal ?? item.startingPrice ?? 0;
    return `
      <article class="cart-line">
        <div class="cart-line-main">
          ${appointmentCartServicesHtml(item)}
          ${meta ? `<p class="cart-line-meta">${escapeHtml(meta)}</p>` : ''}
          ${address ? `<p class="cart-line-address"><span>Service address:</span> ${escapeHtml(address)}</p>` : ''}
        </div>
        <div class="cart-line-side">
          <span class="cart-line-total"><span>Appointment total</span><strong class="cart-line-price">${escapeHtml(money(price))}</strong></span>
          <button class="cart-line-remove" type="button" data-remove-cart-item="${escapeHtml(item.id || '')}" data-remove-cart-index="${index}">Remove</button>
        </div>
      </article>
    `;
  }).join('');

  const totals = items.reduce((sum, item) => {
    const tax = getBookingTaxDetails(item);
    return {
      serviceSubtotal: roundMoney(sum.serviceSubtotal + tax.serviceSubtotal),
      hstAmount: roundMoney(sum.hstAmount + tax.hstAmount),
      totalWithHst: roundMoney(sum.totalWithHst + tax.totalWithHst),
      depositAmount: roundMoney(sum.depositAmount + tax.depositAmount),
      remainingBalance: roundMoney(sum.remainingBalance + tax.remainingBalance),
    };
  }, {
    serviceSubtotal: 0,
    hstAmount: 0,
    totalWithHst: 0,
    depositAmount: 0,
    remainingBalance: 0,
  });

  const setText = (selector, value) => {
    document.querySelectorAll(selector).forEach((element) => {
      element.textContent = value;
    });
  };
  setText('[data-cart-subtotal]', money(totals.serviceSubtotal));
  setText('[data-cart-hst]', money(totals.hstAmount));
  setText('[data-cart-total]', money(totals.totalWithHst));
  setText('[data-cart-deposit]', money(totals.depositAmount));
  setText('[data-cart-balance]', money(totals.remainingBalance));
  const payButton = document.querySelector('[data-appointment-pay-button]');
  if (payButton && !payButton.disabled) {
    const label = totals.depositAmount > 0 ? `Pay ${money(totals.depositAmount)} deposit` : 'Pay deposit';
    payButton.dataset.idleLabel = label;
    payButton.textContent = label;
  }
  return items;
}

function getUsedTireCartCount() {
  return getLocalUsedTireCart().reduce((total, item) => total + (Number(item.qty) || 0), 0);
}

function setCartCountText(selector, count) {
  document.querySelectorAll(selector).forEach((element) => {
    element.textContent = count ? ` (${count})` : '';
  });
}

function ensureAppointmentCartCountSlots() {
  document.querySelectorAll('.nav-carts a[href="/cart"], .nav-carts a[href="/cart"]').forEach((link) => {
    if (link.querySelector('[data-appointment-cart-count]')) return;
    const span = document.createElement('span');
    span.setAttribute('data-appointment-cart-count', '');
    link.appendChild(span);
  });
}

function updateCartCount() {
  ensureAppointmentCartCountSlots();
  const appointmentCart = getCart();
  const appointmentCount = appointmentCart.filter(isAppointmentLikeItem).length;
  const tireCount = getUsedTireCartCount();
  setCartCountText('[data-tire-cart-count]', tireCount);
  setCartCountText('[data-appointment-cart-count]', appointmentCount);
  document.querySelectorAll('[data-cart-count]').forEach((element) => {
    const href = element.closest('a')?.getAttribute('href') || '';
    if (/tire-cart/.test(href)) {
      element.textContent = tireCount ? ` (${tireCount})` : '';
      return;
    }
    if (/\/cart/.test(href)) {
      element.textContent = appointmentCount ? ` (${appointmentCount})` : '';
      return;
    }
    element.textContent = '';
  });
  renderVisibleAppointmentCart(appointmentCart);
}

function displayNameFromProfile(profile) {
  return String(profile?.name || '').trim() || profile?.email || 'My Account';
}

function applySignedInProfile(profile) {
  const signedIn = Boolean(profile);
  document.body.dataset.eastcordSignedIn = signedIn ? 'true' : 'false';

  document.querySelectorAll('[data-auth-logged-out]').forEach((element) => {
    element.hidden = signedIn;
  });
  document.querySelectorAll('[data-auth-logged-in]').forEach((element) => {
    element.hidden = !signedIn;
  });

  const displayName = signedIn ? displayNameFromProfile(profile) : 'My Account';
  document.querySelectorAll('[data-account-name]').forEach((element) => {
    element.textContent = displayName;
  });

  document.querySelectorAll('[data-account-email]').forEach((element) => {
    const email = signedIn ? (profile.email || '') : '';
    element.textContent = email;
    element.hidden = !email;
  });

  document.querySelectorAll('[data-account-phone]').forEach((element) => {
    element.textContent = signedIn ? (profile.phone || '') : '';
  });

  document.querySelectorAll('[data-signed-in-identity]').forEach((element) => {
    element.hidden = !signedIn;
  });

  document.querySelectorAll('[data-auth-session-indicator]').forEach((element) => {
    element.remove();
  });

  syncStaffAdminNav(signedIn ? profile : null);
  syncInstallerNav(signedIn ? profile : null);

  if (signedIn) fillKnownCustomerFields(profile);
  window.dispatchEvent(new CustomEvent('eastcord:auth-changed', { detail: { profile, signedIn } }));
}

function fillKnownCustomerFields(profile) {
  if (!profile) return;

  const values = {
    'Full Name': profile.name || '',
    Name: profile.name || '',
    Email: profile.email || '',
    'Email Address': profile.email || '',
    Phone: profile.phone || '',
    'Phone Number': profile.phone || '',
  };

  document.querySelectorAll('form').forEach((form) => {
    if (form.matches('[data-login-form], [data-signup-form], [name="eastcord-inquiry"]')) return;
    Object.entries(values).forEach(([name, value]) => {
      if (!value) return;
      const field = form.elements?.namedItem(name);
      if (field && 'value' in field && field.type !== 'password') {
        field.value = value;
      }
    });
  });
}

function bindAuthStateChanges() {
  const client = getSupabaseClient();
  if (!client || bindAuthStateChanges.bound) return;
  bindAuthStateChanges.bound = true;

  client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      applySignedInProfile(null);
      updateCartCount();
      return;
    }
    if (
      event === 'INITIAL_SESSION'
      || event === 'SIGNED_IN'
      || event === 'TOKEN_REFRESHED'
      || event === 'USER_UPDATED'
    ) {
      updateAuthNavigation();
      if (event === 'INITIAL_SESSION' || event === 'SIGNED_IN') {
        hydrateSignedInCarts().catch((error) => {
          logDeveloperError('Signed-in carts could not be loaded.', error);
        });
      }
    }
  });
}

async function updateAuthNavigation() {
  let profile = null;
  try {
    profile = await getCurrentProfile();
  } catch (error) {
    logDeveloperError('Auth navigation profile lookup failed.', error);
    profile = null;
  }

  applySignedInProfile(profile);
  updateCartCount();
}

function setAuthMessage(message, type = '') {
  const authMessage = document.querySelector('[data-auth-message]');
  if (!authMessage) return;
  authMessage.textContent = message;
  authMessage.className = `account-message ${type}`.trim();
}

function getLoginPageUrl() {
  const redirectTarget = getRedirectTarget('/account');
  return `/login?redirect=${encodeURIComponent(redirectTarget)}`;
}

function appendLoginLinkToAuthMessage() {
  const messageElement = document.querySelector('[data-auth-message]');
  if (!messageElement) return;
  messageElement.insertAdjacentHTML('beforeend', ` <a href="${getLoginPageUrl()}">Go to sign in</a>`);
}

function bindAuthForms() {
  const signupForm = document.querySelector('[data-signup-form]');
  const loginForm = document.querySelector('[data-login-form]');
  const forgotPasswordForm = document.querySelector('[data-forgot-password-form]');
  const resetPasswordForm = document.querySelector('[data-reset-password-form]');

  if (!isAuthConfigured() && (signupForm || loginForm || forgotPasswordForm || resetPasswordForm)) {
    setAuthMessage(ACCOUNT_SETUP_MESSAGE, 'error');
  } else {
    setAuthMessage('');
  }

  signupForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    logAuthConfigStatus();

    if (!isAuthConfigured()) {
      setAuthMessage(ACCOUNT_SETUP_MESSAGE, 'error');
      logDeveloperError('Signup attempted before Supabase env vars were configured.', {
        supabaseUrlExists: Boolean(AUTH_CONFIG.supabaseUrl),
        supabaseAnonKeyExists: Boolean(AUTH_CONFIG.supabaseAnonKey),
        supabaseLibraryExists: Boolean(window.supabase),
      });
      return;
    }

    const formData = new FormData(signupForm);
    const password = String(formData.get('Password') || '');
    const confirmPassword = String(formData.get('Confirm Password') || '');
    const passwordError = getPasswordRequirementError(password);

    if (passwordError) {
      setAuthMessage(passwordError, 'error');
      return;
    }

    if (password !== confirmPassword) {
      setAuthMessage('Passwords do not match.', 'error');
      return;
    }

    setAuthMessage('Creating your account...', 'success');

    try {
      const signupResult = await signUpCustomer({
        fullName: formData.get('Full Name'),
        email: formData.get('Email'),
        phone: formData.get('Phone'),
        password,
      });

      if (signupResult?.alreadyMember) {
        setAuthMessage(EXISTING_MEMBER_LOGIN_MESSAGE, 'success');
        appendLoginLinkToAuthMessage();
        window.setTimeout(() => {
          window.location.href = getLoginPageUrl();
        }, 1200);
        return;
      }

      if (signupResult?.session) {
        setAuthMessage('Account created. Redirecting you back...', 'success');
        window.setTimeout(() => {
          goToRedirectTarget('/account');
        }, 800);
        return;
      }

      setAuthMessage(`${EMAIL_CONFIRMATION_MESSAGE} After confirming, log in to continue.`, 'success');
      appendLoginLinkToAuthMessage();
    } catch (error) {
      setAuthMessage(error.message || 'Signup could not be completed.', 'error');
    }
  });

  loginForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    logAuthConfigStatus();

    if (!isAuthConfigured()) {
      setAuthMessage(ACCOUNT_SETUP_MESSAGE, 'error');
      logDeveloperError('Login attempted before Supabase env vars were configured.', {
        supabaseUrlExists: Boolean(AUTH_CONFIG.supabaseUrl),
        supabaseAnonKeyExists: Boolean(AUTH_CONFIG.supabaseAnonKey),
        supabaseLibraryExists: Boolean(window.supabase),
      });
      return;
    }

    const formData = new FormData(loginForm);
    setAuthMessage('Logging you in...', 'success');

    try {
      const session = await signInCustomer({
        email: formData.get('Email'),
        password: formData.get('Password'),
      });
      const role = session?.user?.app_metadata?.role || session?.user?.user_metadata?.role;
      if (role === 'installer') {
        clearStoredAuthRedirect();
        await goToAdminPath('/admin/job-photos');
        return;
      }
      const redirectTarget = getRedirectTarget('/account');
      const goingToAccount = redirectTarget === '/account' || redirectTarget === '/account';
      if ((await getStaffRole()) === 'admin' && goingToAccount) {
        clearStoredAuthRedirect();
        await goToAdminPath('/admin');
        return;
      }
      await goToRedirectTarget('/account');
    } catch (error) {
      setAuthMessage(error.message || 'Login could not be completed.', 'error');
    }
  });

  forgotPasswordForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!isAuthConfigured()) {
      setAuthMessage(ACCOUNT_SETUP_MESSAGE, 'error');
      return;
    }

    const submitButton = forgotPasswordForm.querySelector('button[type="submit"]');
    const email = new FormData(forgotPasswordForm).get('Email');
    if (submitButton) submitButton.disabled = true;
    setAuthMessage('Sending a secure reset link...', 'success');
    try {
      await requestPasswordReset(email);
      forgotPasswordForm.reset();
      setAuthMessage(
        'If an EastCord account exists for that email, a password reset link has been sent. Check your inbox and spam folder.',
        'success',
      );
    } catch (error) {
      setAuthMessage(error.message || 'Password reset email could not be sent.', 'error');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });

  resetPasswordForm?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(resetPasswordForm);
    const password = String(formData.get('Password') || '');
    const confirmPassword = String(formData.get('Confirm Password') || '');
    const passwordError = getPasswordRequirementError(password);
    if (passwordError) {
      setAuthMessage(passwordError, 'error');
      return;
    }
    if (password !== confirmPassword) {
      setAuthMessage('Passwords do not match.', 'error');
      return;
    }

    const submitButton = resetPasswordForm.querySelector('button[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    setAuthMessage('Updating your password...', 'success');
    try {
      await completePasswordRecovery(password);
      resetPasswordForm.reset();
      resetPasswordForm.hidden = true;
      setAuthMessage('Password updated. For security, please log in again with your new password.', 'success');
      appendLoginLinkToAuthMessage();
    } catch (error) {
      setAuthMessage(error.message || 'Password could not be updated.', 'error');
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });

  preparePasswordRecoveryForm(resetPasswordForm).catch((error) => {
    logSupabaseError('Password recovery link verification failed.', error);
    if (resetPasswordForm) resetPasswordForm.hidden = true;
    setAuthMessage('This password reset link could not be verified. Request a new link.', 'error');
  });
}

function isPaidAppointment(booking) {
  const payment = String(booking.payment_status || '').toLowerCase();
  const status = String(booking.booking_status || '').toLowerCase();
  return payment === 'paid_deposit' || payment === 'paid_in_full' || status === 'confirmed';
}

function canPayAppointmentBalance(booking) {
  const remaining = Number(booking.remaining_balance || 0);
  const payment = String(booking.payment_status || '').toLowerCase();
  const status = String(booking.booking_status || '');
  if (!booking.id || remaining <= 0.009) return false;
  if (payment !== 'paid_deposit') return false;
  return !['Cancelled', 'Abandoned', 'No-show'].includes(status);
}

function formatAppointmentDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return String(value || '');
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return date.toLocaleDateString('en-CA', { year: 'numeric', month: 'short', day: 'numeric' });
}

function renderBookingHistory(bookings) {
  if (!bookings.length) {
    return '<p class="empty-cart">No appointments saved to this account yet. Add an appointment while signed in and it will appear here.</p>';
  }

  return bookings.map((booking) => {
    const paid = isPaidAppointment(booking);
    const payBalance = canPayAppointmentBalance(booking);
    const remaining = Number(booking.remaining_balance || 0);
    const vehicle = [booking.vehicle_year, booking.vehicle_make, booking.vehicle_model].filter(Boolean).join(' ');
    const location = booking.install_location === 'shop' || booking.city === 'EastCord shop'
      ? 'EastCord Tires shop'
      : [booking.city, booking.postal_code].filter(Boolean).join(', ') || 'Mobile service';
    const appointmentDate = formatAppointmentDate(booking.preferred_date);
    const badge = paid ? (booking.booking_status || 'Confirmed') : 'Awaiting deposit';
    const balanceLabel = remaining > 0.009 ? 'Remaining' : 'Paid in full';
    const balanceAction = payBalance
      ? `
          <div class="appointment-balance-action">
            <p data-balance-error hidden></p>
            <button type="button" data-pay-balance="${escapeHtml(booking.id)}">Pay ${money(remaining)} online</button>
          </div>
        `
      : '';
    const paymentFooter = paid
      ? `
        <footer class="appointment-history-payment">
          <div><span>Paid online</span><strong>${money(booking.deposit_amount)}</strong></div>
          <div><span>${balanceLabel}</span><strong>${money(remaining)}</strong></div>
          <div><span>HST included</span><strong>${money(booking.hst_amount || 0)}</strong></div>
          ${balanceAction}
        </footer>
      `
      : `
        <footer class="appointment-history-payment">
          <div><span>Deposit due</span><strong>${money(booking.deposit_amount)}</strong></div>
          <div><span>Pay after service</span><strong>${money(booking.remaining_balance)}</strong></div>
          <div><span>Next step</span><strong><a href="/cart">Pay deposit</a></strong></div>
        </footer>
      `;
    return `
      <article class="appointment-history-item${paid ? '' : ' is-pending'}">
        <header class="appointment-history-header">
          <div>
            <span class="appointment-history-badge${paid ? '' : ' is-pending'}">${escapeHtml(badge)}</span>
            <span>${escapeHtml(appointmentDate)}${booking.preferred_time_window ? ` · ${escapeHtml(booking.preferred_time_window)}` : ''}</span>
          </div>
          <div class="appointment-history-total"><span>Total</span><strong>${money(booking.total_with_hst || 0)}</strong></div>
        </header>
        <div class="appointment-history-service"><span>Service</span><strong>${escapeHtml(booking.service_name || 'Tire service')}</strong></div>
        <div class="appointment-history-details">
          <div><span>Vehicle</span><strong>${escapeHtml(vehicle || 'Vehicle details submitted')}</strong></div>
          <div><span>Plate</span><strong>${escapeHtml(booking.vehicle_plate_number || 'Not provided')}</strong></div>
          ${booking.tire_size ? `<div><span>Tire size</span><strong>${escapeHtml(booking.tire_size)}</strong></div>` : ''}
          <div><span>Location</span><strong>${escapeHtml(location)}</strong></div>
        </div>
        ${paymentFooter}
      </article>
    `;
  }).join('');
}

function getLocalUsedTireCart() {
  const stored = readStorageJson(localStorage, ACCOUNT_USED_TIRE_CART_KEY);
  return normalizeUsedTireCartItems(stored);
}

let accountCartsHydrated = false;
let accountCartHydratePromise = null;

async function hydrateSignedInCarts() {
  if (accountCartHydratePromise) return accountCartHydratePromise;

  accountCartHydratePromise = (async () => {
    const generationAtStart = appointmentCartWriteGeneration;
    const user = await getCurrentUser();
    if (!user) {
      accountCartHydratePromise = null;
      accountCartsHydrated = false;
      updateCartCount();
      window.dispatchEvent(new CustomEvent('eastcord:account-carts-hydrated', {
        detail: { appointmentCart: getCart(), tireCart: getLocalUsedTireCart() },
      }));
      return {
        appointmentCart: getCart(),
        tireCart: getLocalUsedTireCart(),
      };
    }

    const [appointmentCart, remoteTireCart] = await Promise.all([
      loadCustomerCart('appointment', getCart()),
      loadCustomerCart('used_tire', getLocalUsedTireCart()),
    ]);
    const latestLocalTireCart = getLocalUsedTireCart();
    const latestLocalAppointmentCart = getCart();
    const normalizedTireCart = mergeCustomerCartItems(
      'used_tire',
      remoteTireCart,
      latestLocalTireCart,
    );

    const normalizedAppointmentCart = mergeCustomerCartItems(
      'appointment',
      normalizeCartCollection(appointmentCart),
      latestLocalAppointmentCart,
    );

    if (
      appointmentCartWriteGeneration === generationAtStart
      && normalizedAppointmentCart.length
      && normalizedAppointmentCart.length >= latestLocalAppointmentCart.length
    ) {
      rememberAppointmentCart(normalizedAppointmentCart);
    }
    if (normalizedTireCart.length >= latestLocalTireCart.length) {
      localStorage.setItem(ACCOUNT_USED_TIRE_CART_KEY, JSON.stringify(normalizedTireCart));
    }
    accountCartsHydrated = true;
    notifyUsedTireCartChanged();
    updateCartCount();
    window.dispatchEvent(new CustomEvent('eastcord:account-carts-hydrated', {
      detail: { appointmentCart: getCart(), tireCart: getLocalUsedTireCart() },
    }));
    return { appointmentCart: getCart(), tireCart: getLocalUsedTireCart() };
  })().catch((error) => {
    accountCartHydratePromise = null;
    accountCartsHydrated = false;
    throw error;
  });

  return accountCartHydratePromise;
}

async function persistSignedInCarts() {
  try {
    const user = await getCurrentUser();
    if (!user) return;

    const appointmentCart = getCart();
    const tireCart = getLocalUsedTireCart();
    await Promise.all([
      appointmentCart.length ? saveCustomerCart('appointment', appointmentCart) : Promise.resolve(),
      tireCart.length ? saveCustomerCart('used_tire', tireCart) : Promise.resolve(),
    ]);
  } catch (error) {
    logDeveloperError('Signed-in carts could not be saved.', error);
  }
}

function bindAccountCartPersistence() {
  hydrateSignedInCarts().catch((error) => {
    logDeveloperError('Signed-in carts could not be loaded.', error);
  });

  const persist = () => {
    persistSignedInCarts();
  };

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persist();
  });
  window.addEventListener('pagehide', persist);
}

async function hydrateAccountCartSummaries() {
  const appointmentSummary = document.querySelector('[data-account-appointment-cart]');
  const tireSummary = document.querySelector('[data-account-tire-cart]');
  if (!appointmentSummary && !tireSummary) return;

  try {
    const { appointmentCart, tireCart } = await hydrateSignedInCarts();

    if (appointmentSummary) {
      if (!appointmentCart.length) {
        appointmentSummary.textContent = 'No unpaid appointments in your cart.';
      } else {
        appointmentSummary.textContent = `${appointmentCart.length} appointment${appointmentCart.length === 1 ? '' : 's'} saved. Pay the deposit to confirm ${appointmentCart.length === 1 ? 'it' : 'them'}.`;
      }
    }
    if (tireSummary) {
      const tireCount = tireCart.reduce((total, item) => total + (Number(item.qty) || 0), 0);
      tireSummary.textContent = `${tireCount} tire${tireCount === 1 ? '' : 's'} saved`;
    }
  } catch (error) {
    logDeveloperError('Account cart summaries could not be loaded.', error);
    if (appointmentSummary) appointmentSummary.textContent = 'Could not load account cart';
    if (tireSummary) tireSummary.textContent = 'Could not load account cart';
  }
}

async function hydrateAccountPage() {
  const accountPanel = document.querySelector('[data-account-panel]');
  const bookingPanel = document.querySelector('[data-booking-history]');
  if (!accountPanel) return;

  if (!isAuthConfigured()) {
    accountPanel.innerHTML = `<p>${ACCOUNT_SETUP_MESSAGE}</p>`;
    if (bookingPanel) bookingPanel.innerHTML = '';
    const purchasedPanel = document.querySelector('[data-purchased-tires]');
    if (purchasedPanel) purchasedPanel.innerHTML = renderPurchasedTiresPanel();
    const appointmentSummary = document.querySelector('[data-account-appointment-cart]');
    if (appointmentSummary) appointmentSummary.textContent = 'Account signup is being connected.';
    return;
  }

  try {
    // Email confirm links land here with tokens in the URL; pick up the session first.
    const client = getSupabaseClient();
    const confirmToken = getAuthTokenFromUrl();
    if (client && confirmToken.tokenHash && (confirmToken.type === 'signup' || confirmToken.type === 'email' || confirmToken.type === 'magiclink' || !confirmToken.type)) {
      const result = await confirmSignupFromEmailLink();
      clearAuthTokenFromUrl();
      if (result.ok && result.signedIn) {
        await updateAuthNavigation();
      }
    } else if (client && (window.location.hash.includes('access_token') || new URLSearchParams(window.location.search).has('code'))) {
      await client.auth.getSession();
      if (window.history.replaceState) {
        window.history.replaceState({}, document.title, `${window.location.pathname}${window.location.search}`);
      }
    }

    const profile = await getCurrentProfile();
    if (isInstallerProfile(profile)) {
      await goToAdminPath('/admin/job-photos');
      return;
    }
    if (!profile) {
      accountPanel.innerHTML = '<p>Please log in to view your account.</p><p><a class="button button-primary" href="/login?redirect=/account">Log In</a></p>';
      if (bookingPanel) bookingPanel.innerHTML = '';
      const purchasedPanel = document.querySelector('[data-purchased-tires]');
      if (purchasedPanel) purchasedPanel.innerHTML = renderPurchasedTiresPanel();
      const appointmentSummary = document.querySelector('[data-account-appointment-cart]');
      if (appointmentSummary) appointmentSummary.textContent = 'Log in to see appointments saved to your account.';
      return;
    }

    accountPanel.innerHTML = `
      <dl class="account-profile-list">
        <div>
          <dt>Name</dt>
          <dd>${escapeHtml(profile.name || 'Not provided')}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>${escapeHtml(profile.email)}</dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>${escapeHtml(profile.phone || 'Not provided')}</dd>
        </div>
      </dl>
    `;

    const purchasedPanel = document.querySelector('[data-purchased-tires]');
    if (purchasedPanel) {
      const paidOrders = await getPaidTireOrders();
      purchasedPanel.innerHTML = renderPurchasedTiresPanel(paidOrders);
    }
    if (bookingPanel) {
      const bookings = await getCustomerBookings();
      bookingPanel.innerHTML = renderBookingHistory(bookings);
    }
    await hydrateAccountCartSummaries();
  } catch (error) {
    logDeveloperError('Account page hydration failed.', error);
    accountPanel.innerHTML = '<p>Account details could not be loaded right now. Please try again shortly.</p>';
    if (bookingPanel) bookingPanel.innerHTML = '';
  }
}

function bindLogoutButtons() {
  document.querySelectorAll('[data-logout-button]').forEach((button) => {
    button.addEventListener('click', signOutCustomer);
  });
}

function appointmentItemMatchesId(item, itemId) {
  const id = String(itemId || '').trim();
  if (!id) return false;
  return [item?.id, item?.bookingId, item?.booking_id, item?.cartId, item?.cart_id]
    .some((value) => String(value || '') === id);
}

function removeAppointmentCartItem(itemId, itemIndex, row) {
  const currentCart = getCart();
  if (!currentCart.length) return currentCart;

  let nextCart;
  const ifMatch = currentCart.some((item) => appointmentItemMatchesId(item, itemId));
  if (ifMatch) {
    nextCart = currentCart.filter((item) => !appointmentItemMatchesId(item, itemId));
  }

  if (!nextCart) {
    const rows = row?.parentElement
      ? Array.from(row.parentElement.querySelectorAll('.cart-line'))
      : [];
    const rowIndex = row ? rows.indexOf(row) : -1;
    const numericIndex = Number(itemIndex);
    const removeAt = rowIndex >= 0 ? rowIndex : numericIndex;
    if (!Number.isInteger(removeAt) || removeAt < 0 || removeAt >= currentCart.length) {
      return currentCart;
    }
    nextCart = currentCart.filter((_, index) => index !== removeAt);
  }

  saveCart(nextCart);
  return nextCart;
}

function bindCartRemoveButtons() {
  document.addEventListener('click', (event) => {
    const target = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
    const button = target?.closest?.('[data-remove-cart-item]');
    if (!button || !button.closest('[data-cart-items]')) return;
    event.preventDefault();
    event.stopPropagation();
    const row = button.closest('.cart-line');
    removeAppointmentCartItem(
      button.getAttribute('data-remove-cart-item'),
      button.getAttribute('data-remove-cart-index'),
      row,
    );
  }, true);
}

bindCartRemoveButtons();

function bindCartClearButtons() {
  document.addEventListener('click', (event) => {
    const clearButton = event.target.closest('[data-clear-cart]');
    if (!clearButton) return;
    if (event.defaultPrevented) return;

    event.preventDefault();
    clearCart();
  });
}

window.EastCordAccount = {
  isAuthConfigured,
  getSupabaseClient,
  getCurrentProfile,
  preserveAuthSwitchLinks,
  getAccessToken,
  isStaffAdminEmail,
  getStaffRole,
  getCart,
  saveCart,
  loadCustomerCart,
  saveCustomerCart,
  persistSignedInCarts,
  hydrateSignedInCarts,
  notifyUsedTireCartChanged,
  applySignedInProfile,
  clearCustomerCart,
  mergeCustomerCartItems,
  normalizeUsedTireCartItems,
  clearCart,
  clearCartStorage,
  removeAppointmentCartItem,
  getPaidUsedTires,
  getPaidUsedTireOrders,
  getPaidNewTireOrders,
  getPaidTireOrders,
  saveAppointmentBooking,
  updateCartCount,
  money,
  setupMessage: ACCOUNT_SETUP_MESSAGE,
};

function bindBalancePayments() {
  const panel = document.querySelector('[data-booking-history]');
  if (!panel || panel.dataset.balanceBound === 'true') return;
  panel.dataset.balanceBound = 'true';
  panel.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-pay-balance]');
    if (!button || button.disabled) return;
    const bookingId = button.getAttribute('data-pay-balance');
    const errorText = button.parentElement?.querySelector('[data-balance-error]');
    const idleLabel = button.textContent;
    button.disabled = true;
    button.textContent = 'Opening secure checkout...';
    if (errorText) {
      errorText.hidden = true;
      errorText.textContent = '';
    }
    try {
      const token = await getAccessToken();
      if (!token) throw new Error('Please log in before paying the remaining balance.');
      const response = await fetch('/.netlify/functions/pay-appointment-balance', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ bookingId }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok || !payload.url) {
        throw new Error(payload.message || 'Secure checkout could not be started.');
      }
      window.location.href = payload.url;
    } catch (error) {
      button.disabled = false;
      button.textContent = idleLabel;
      if (errorText) {
        errorText.hidden = false;
        errorText.textContent = error.message || 'Secure checkout could not be started.';
      }
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  logAuthConfigStatus();
  preserveAuthSwitchLinks();
  bindAuthForms();
  handleConfirmSignupPage();
  bindLogoutButtons();
  bindCartClearButtons();
  bindAuthStateChanges();
  bindAccountCartPersistence();
  bindBalancePayments();
  hydrateAccountPage();
  updateAuthNavigation();
  resumeAdminGateIfNeeded();
});