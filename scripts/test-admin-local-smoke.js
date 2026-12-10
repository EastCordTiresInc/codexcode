#!/usr/bin/env node
/**
 * Local smoke checks for admin pages + helper logic.
 * Does not require staff login for page/auth-gate tests.
 */

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

async function fetchText(url) {
  const response = await fetch(url, { redirect: 'follow' });
  const text = await response.text();
  return { response, text, contentType: response.headers.get('content-type') || '' };
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, options);
  let payload = null;
  try {
    payload = await response.json();
  } catch (error) {
    payload = null;
  }
  return { response, payload };
}

function runUnitTests() {
  const LOW_STOCK_MAX = 2;
  const isLowStock = (item) => {
    const stock = Number(item.current_stock) || 0;
    return stock > 0 && stock <= LOW_STOCK_MAX;
  };

  assert(!isLowStock({ current_stock: 0 }), 'stock 0 should not be low');
  assert(isLowStock({ current_stock: 1 }), 'stock 1 should be low');
  assert(isLowStock({ current_stock: 2 }), 'stock 2 should be low');
  assert(!isLowStock({ current_stock: 3 }), 'stock 3 should not be low');

  const isPaid = (appointment) => (
    String(appointment.payment_status || '').toLowerCase().includes('paid')
    || String(appointment.booking_status || '').toLowerCase() === 'confirmed'
  );

  const dayStats = (appointments, date) => {
    const forDay = appointments.filter((item) => String(item.preferred_date) === date);
    let pending = 0;
    let booked = 0;
    forDay.forEach((appointment) => {
      const status = String(appointment.booking_status || '').toLowerCase();
      if (status === 'cancelled' || status === 'no-show') return;
      if (status === 'confirmed' || status === 'completed' || isPaid(appointment)) {
        booked += 1;
      } else {
        pending += 1;
      }
    });
    return { pending, booked, total: pending + booked };
  };

  const sample = [
    { preferred_date: '2026-09-18', booking_status: 'Pending Confirmation' },
    { preferred_date: '2026-09-18', booking_status: 'Confirmed' },
    { preferred_date: '2026-09-18', booking_status: 'Completed' },
    { preferred_date: '2026-09-18', booking_status: 'Cancelled' },
    { preferred_date: '2026-09-18', booking_status: 'No-Show' },
    { preferred_date: '2026-09-19', booking_status: 'Pending Confirmation' },
  ];
  const stats = dayStats(sample, '2026-09-18');
  assert(stats.pending === 1, `expected 1 pending, got ${stats.pending}`);
  assert(stats.booked === 2, `expected 2 booked, got ${stats.booked}`);
  assert(stats.total === 3, `expected total 3, got ${stats.total}`);
  assert(dayStats(sample, '2026-09-20').total === 0, 'empty day should be 0');

  const mapsHref = (appointment) => {
    if (
      appointment.install_location === 'shop'
      || String(appointment.city || '').toLowerCase() === 'eastcord shop'
    ) {
      return '';
    }
    const query = [
      appointment.full_service_address,
      appointment.city,
      appointment.postal_code,
    ].filter(Boolean).join(', ');
    if (!query) return '';
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
  };

  assert(mapsHref({ install_location: 'shop', full_service_address: '123 Main' }) === '', 'shop has no maps link');
  assert(
    mapsHref({ city: 'Halifax', full_service_address: '10 Water St' }).includes('Water'),
    'mobile address should map',
  );

  const windowStartMinutes = (windowLabel) => {
    const start = String(windowLabel || '').split(' - ')[0]?.trim() || '';
    const match = start.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
    if (!match) return null;
    let hour = Number(match[1]);
    const minute = Number(match[2]);
    const meridian = match[3].toUpperCase();
    if (meridian === 'PM' && hour < 12) hour += 12;
    if (meridian === 'AM' && hour === 12) hour = 0;
    return (hour * 60) + minute;
  };

  assert(windowStartMinutes('8:00 AM - 9:00 AM') === 480, '8am should be 480 minutes');
  assert(windowStartMinutes('12:00 PM - 1:00 PM') === 720, 'noon should be 720');
  assert(windowStartMinutes('12:00 AM - 1:00 AM') === 0, 'midnight should be 0');

  const { slugify, renderSafeMarkdown } = require('../blog-render');
  assert(slugify('Winter Tire Guide!') === 'winter-tire-guide', 'slugify should hyphenate titles');
  assert(renderSafeMarkdown('**Ready**').includes('<strong>Ready</strong>'), 'markdown should render bold');

  const {
    readApplicationInput,
    validateApplication,
  } = require('../netlify/functions/lib/installer-applications');
  const installer = readApplicationInput({
    fullName: 'Alex Rivera',
    email: 'alex@example.com',
    phone: '3655550100',
    yearsExperience: '3-5 years',
    licensedTechnician: 'Yes',
    city: 'Milton',
    postalCode: 'L9T 0A1',
    jobsPerWeek: '6-10',
    serviceArea: 'Milton, Oakville',
    weekdayHours: 'Mon-Fri, 8:00 AM - 6:00 PM',
    afterHours: 'Limited',
    liabilityInsurance: 'Yes',
    wsibCoverage: 'Yes',
    services: ['Seasonal changeover', 'Mount and balance'],
    vehicles: ['Passenger'],
    equipment: ['Torque wrench'],
  });
  assert(installer.full_name === 'Alex Rivera', 'installer parser should map full name');
  assert(installer.services.includes('Mount and balance'), 'installer parser should keep service checkboxes');
  assert(!validateApplication(installer), 'complete installer application should validate');
  assert(validateApplication({ ...installer, email: 'nope' }), 'invalid installer email should fail');
  assert(validateApplication({ ...installer, services: [] }), 'installer with no services should fail');
  assert(validateApplication({ ...installer, vehicles: [] }), 'installer with no vehicles should fail');
  assert(validateApplication({ ...installer, equipment: [] }), 'installer with no equipment should fail');

  const { writeCell } = require('../netlify/functions/lib/google-sheets-inventory');
  const sheetData = [];
  const sheetUpdated = [];
  writeCell(sheetData, sheetUpdated, {
    id: '12',
    sheetTitle: 'Sheet1',
    sheetRow: 4,
    columnKey: 'add_qty',
    columnIndexValue: 6,
    value: 3,
  });
  writeCell(sheetData, sheetUpdated, {
    id: '12',
    sheetTitle: 'Sheet1',
    sheetRow: 4,
    columnKey: 'opening_qty',
    columnIndexValue: -1,
    value: 0,
  });
  assert(sheetData.length === 1, 'writeCell should skip missing columns');
  assert(sheetData[0].range === "'Sheet1'!G4", `expected Sheet1!G4, got ${sheetData[0].range}`);
  assert(sheetData[0].values[0][0] === 3, 'writeCell should queue the value');
  assert(sheetUpdated[0].field === 'add_qty', 'writeCell should record the field');

  console.log('PASS unit helpers');
}

async function runHttpTests(base = 'http://localhost:8888') {
  const pages = [
    { path: '/admin', mustInclude: ['data-admin-status-filter', 'admin.js?v=17', 'admin.css?v=34'] },
    { path: '/admin/calendar', mustInclude: ['data-admin-calendar', 'data-admin-calendar-grid="shop"', 'data-admin-calendar-grid="mobile"', 'admin-calendar.js?v=5'] },
    { path: '/admin/inventory', mustInclude: ['Low stock', 'data-admin-inventory-search', 'data-admin-inventory-history', 'data-sync-to-sheet', 'admin-inventory.js?v=40'] },
    { path: '/admin/inventory/history', mustInclude: ['Inventory history', 'data-admin-inventory-log', 'admin-inventory-history.js?v=1', 'Back to inventory'] },
    { path: '/admin/orders', mustInclude: ['Waiting for tires', 'data-admin-orders-filter', 'admin-orders.js?v=9'] },
    { path: '/admin/blog', mustInclude: ['Publish to site', 'data-admin-blog-form', 'admin-blog.js?v=1', '/admin/installers'] },
    { path: '/admin/installers', mustInclude: ['data-admin-installers-form', 'admin-installers.js?v=1', 'Public form'] },
    { path: '/admin/job-photos', mustInclude: ['Upcoming appointments are listed here', 'Blurry or shaky photos are not accepted', 'data-admin-finished', 'data-admin-car-map', 'admin-job-photos.js?v=20', 'Job photos'] },
    { path: '/blog/', mustInclude: ['data-blog-featured', 'blog.js?v=7'] },
    { path: '/installer-application', mustInclude: ['data-installer-form', 'local-installers.js?v=7', 'data-required-group'] },
  ];

  for (const page of pages) {
    const { response, text, contentType } = await fetchText(`${base}${page.path}`);
    assert(response.status === 200, `${page.path} expected 200, got ${response.status}`);
    assert(contentType.includes('text/html'), `${page.path} expected HTML, got ${contentType}`);
    for (const marker of page.mustInclude) {
      assert(text.includes(marker), `${page.path} missing marker: ${marker}`);
    }
    console.log(`PASS page ${page.path}`);
  }

  const home = await fetchText(`${base}/`);
  assert(home.response.status === 200, `home expected 200, got ${home.response.status}`);
  assert(home.text.includes('<title>EASTCORD TIRES | Used & New Tires</title>'), 'home title should not include in Brantford');
  assert(!home.text.includes('Used & New Tires in Brantford'), 'old Brantford title should be gone');
  console.log('PASS homepage title');

  const assets = [
    '/admin.css?v=34',
    '/admin-blog.js?v=1',
    '/admin-installers.js?v=1',
    '/blog.js?v=7',
    '/admin.js?v=17',
    '/admin-calendar.js?v=5',
    '/admin-inventory.js?v=40',
    '/admin-orders.js?v=9',
  ];

  for (const asset of assets) {
    const { response, text, contentType } = await fetchText(`${base}${asset}`);
    assert(response.status === 200, `${asset} expected 200, got ${response.status}`);
    assert(!contentType.includes('octet-stream'), `${asset} should not be octet-stream`);
    assert(text.length > 50, `${asset} body too small`);
    console.log(`PASS asset ${asset}`);
  }

  // Source markers for today's features
  const inventoryJs = await fetchText(`${base}/admin-inventory.js?v=40`);
  assert(inventoryJs.text.includes('LOW_STOCK_MAX'), 'inventory js missing LOW_STOCK_MAX');
  assert(inventoryJs.text.includes('WEBSITE_COLUMNS'), 'inventory js missing website sheet columns');
  assert(inventoryJs.text.includes("stockFilter === 'low'"), 'inventory js missing low filter');
  assert(inventoryJs.text.includes('syncToSheet'), 'inventory js missing syncToSheet');
  assert(inventoryJs.text.includes('admin-drive-link'), 'inventory js missing compact drive link');

  const adminJs = await fetchText(`${base}/admin.js?v=17`);
  assert(adminJs.text.includes('statusActionsMarkup'), 'admin js missing appointment status buttons');
  assert(adminJs.text.includes('mapsHref'), 'admin js missing mapsHref');
  assert(adminJs.text.includes('installationPhotosMarkup'), 'admin js missing installation photos');
  assert(adminJs.text.includes('demoCompletedAppointment'), 'admin js missing local completed demo');
  assert(adminJs.text.includes('renderLocation'), 'admin js missing renderLocation');

  const ordersJs = await fetchText(`${base}/admin-orders.js?v=9`);
  assert(ordersJs.text.includes('isUsedOrder'), 'orders js should skip the arrival email for used tires');
  assert(ordersJs.text.includes("return 'At the shop'"), 'orders js should show used tires as already at the shop');
  assert(!ordersJs.text.includes("? 'Tires arrived — email customer'\n        : 'Tires arrived — email customer'"), 'orders js should not offer the arrival button for every order');

  const calendarJs = await fetchText(`${base}/admin-calendar.js?v=5`);
  assert(calendarJs.text.includes('bookingLocation'), 'calendar js missing separate shop and mobile calendars');
  assert(calendarJs.text.includes('dayStats'), 'calendar js missing dayStats');
  assert(calendarJs.text.includes('admin-cal-day-count'), 'calendar js missing day count markup');

  const installerFormJs = await fetchText(`${base}/local-installers.js?v=7`);
  assert(installerFormJs.text.includes('submit-installer-application'), 'public installer form should post to the admin-linked function');

  console.log('PASS feature markers in JS');

  const appointmentsApi = await fetchJson(`${base}/.netlify/functions/admin-appointments?date=2026-09-18`);
  assert(
    appointmentsApi.response.status === 401 || appointmentsApi.response.status === 403,
    `admin-appointments should require auth, got ${appointmentsApi.response.status}`,
  );
  console.log('PASS admin-appointments auth gate');

  const inventoryApi = await fetchJson(`${base}/.netlify/functions/admin-used-inventory`);
  assert(
    inventoryApi.response.status === 401 || inventoryApi.response.status === 403,
    `admin-used-inventory should require auth, got ${inventoryApi.response.status}`,
  );
  console.log('PASS admin-used-inventory auth gate');

  const inventoryPatch = await fetchJson(`${base}/.netlify/functions/admin-used-inventory`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: 1, add_qty: 1 }),
  });
  assert(
    inventoryPatch.response.status === 401 || inventoryPatch.response.status === 403,
    `inventory PATCH should require auth, got ${inventoryPatch.response.status}`,
  );
  console.log('PASS inventory PATCH auth gate');

  const syncToSheet = await fetchJson(`${base}/.netlify/functions/admin-used-inventory`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'syncToSheet' }),
  });
  assert(
    syncToSheet.response.status === 401 || syncToSheet.response.status === 403,
    `syncToSheet should require auth, got ${syncToSheet.response.status}`,
  );
  console.log('PASS syncToSheet auth gate');

  const ordersApi = await fetchJson(`${base}/.netlify/functions/admin-new-tire-orders`);
  assert(
    ordersApi.response.status === 401 || ordersApi.response.status === 403,
    `admin-new-tire-orders should require auth, got ${ordersApi.response.status}`,
  );
  console.log('PASS admin-new-tire-orders auth gate');

  const blogAdmin = await fetchJson(`${base}/.netlify/functions/admin-blog-posts`);
  assert(
    blogAdmin.response.status === 401 || blogAdmin.response.status === 403,
    `admin-blog-posts should require auth, got ${blogAdmin.response.status}`,
  );
  console.log('PASS admin-blog-posts auth gate');

  const installerAdmin = await fetchJson(`${base}/.netlify/functions/admin-installer-applications`);
  assert(
    installerAdmin.response.status === 401 || installerAdmin.response.status === 403,
    `admin-installer-applications should require auth, got ${installerAdmin.response.status}`,
  );
  console.log('PASS admin-installer-applications auth gate');

  const jobPhotos = await fetchJson(`${base}/.netlify/functions/admin-job-photos?date=2026-10-07`);
  assert(
    jobPhotos.response.status === 401 || jobPhotos.response.status === 403,
    `admin-job-photos should require auth, got ${jobPhotos.response.status}`,
  );
  console.log('PASS admin-job-photos auth gate');

  const installerSubmit = await fetchJson(`${base}/.netlify/functions/submit-installer-application`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'not-an-email' }),
  });
  assert(installerSubmit.response.status === 400, `installer submit should reject incomplete forms, got ${installerSubmit.response.status}`);
  console.log('PASS installer submit validation');

  const publicBlog = await fetchJson(`${base}/.netlify/functions/get-blog-posts`);
  assert(publicBlog.response.status === 200, `get-blog-posts expected 200, got ${publicBlog.response.status}`);
  assert(Array.isArray(publicBlog.payload?.posts), 'get-blog-posts should return posts array');
  console.log('PASS get-blog-posts public list');
}

async function main() {
  runUnitTests();
  await runHttpTests(process.env.ADMIN_BASE_URL || 'http://localhost:8888');
  console.log('\nAll admin local smoke tests passed.');
}

main().catch((error) => {
  console.error('\nFAIL:', error.message);
  process.exit(1);
});
