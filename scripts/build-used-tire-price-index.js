const fs = require('fs');
const path = require('path');

process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  fs.readFileSync(filePath, 'utf8').split(/\r?\n/).forEach((line) => {
    const match = line.match(/^\s*([^#=\s]+)\s*=(.*)$/);
    if (!match) return;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"'))
      || (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (!(key in process.env)) process.env[key] = value.replace(/\\n/g, '\n');
  });
}

const root = path.join(__dirname, '..');
loadEnvFile(path.join(root, '.env'));
loadEnvFile(path.join(root, '.netlify', '.env'));
if (!process.env.INVENTORY_TABLE) process.env.INVENTORY_TABLE = 'usedtireinventory_dev';
if (!process.env.GOOGLE_SHEETS_DEV_ID) {
  process.env.GOOGLE_SHEETS_DEV_ID = '1vszBv7qg609x_qmod7fb92KeRGH_0tJ6vZp7wWiQwf8';
}

const { loadUsedInventoryRows, SEASONS } = require('../netlify/functions/lib/used-tire-catalog');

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

function money(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return '—';
  return new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' }).format(amount);
}

function seasonLabel(row) {
  const raw = String(row.season || row.type || '').trim().toLowerCase();
  if (raw === 'aw' || raw.includes('all-weather') || raw.includes('all weather')) return 'All-weather';
  const match = SEASONS.find((season) => raw.includes(season.slug) || raw.includes(season.label.toLowerCase()));
  if (match) return match.label;
  if (raw.includes('winter')) return 'Winter';
  if (raw.includes('summer')) return 'Summer';
  if (raw.includes('all')) return 'All-season';
  return raw ? raw.replace(/\b\w/g, (letter) => letter.toUpperCase()) : 'Unlisted';
}

function rimSize(row) {
  const fromField = Number(String(row.rim_size || row.wheel_size || '').replace(/[^\d.]/g, ''));
  if (Number.isFinite(fromField) && fromField > 0) return fromField;
  const fromSize = String(row.tire_size || row.size_label || '').toUpperCase().match(/R(\d{2})/);
  return fromSize ? Number(fromSize[1]) : 0;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function summarize(rows) {
  const groups = new Map();
  rows.forEach((row) => {
    const rim = rimSize(row);
    const season = seasonLabel(row);
    const key = `${rim}|${season}`;
    if (!groups.has(key)) {
      groups.set(key, {
        rim,
        season,
        lots: 0,
        tires: 0,
        lotPrices: [],
      });
    }
    const group = groups.get(key);
    const stock = Number(row.current_stock) || 0;
    const lotPrice = Number(row.selling_price);
    group.lots += 1;
    group.tires += stock;
    if (Number.isFinite(lotPrice) && lotPrice > 0) group.lotPrices.push(lotPrice);
  });

  return Array.from(groups.values())
    .map((group) => ({
      rim: group.rim,
      season: group.season,
      lots: group.lots,
      tires: group.tires,
      websiteRate: WEBSITE_TIRE_RATES[group.rim] || null,
      minLot: group.lotPrices.length ? Math.min(...group.lotPrices) : null,
      maxLot: group.lotPrices.length ? Math.max(...group.lotPrices) : null,
    }))
    .sort((a, b) => a.rim - b.rim || a.season.localeCompare(b.season));
}

function tableRows(summary) {
  if (!summary.length) {
    return '<tr><td colspan="7">No in-stock used tires were available when this index was built.</td></tr>';
  }
  return summary.map((row) => `
              <tr>
                <td>${row.rim ? `${escapeHtml(row.rim)}"` : '—'}</td>
                <td>${escapeHtml(row.season)}</td>
                <td>${escapeHtml(row.lots)}</td>
                <td>${escapeHtml(row.tires)}</td>
                <td>${row.websiteRate ? money(row.websiteRate) : 'No listed rate'}</td>
                <td>${money(row.minLot)}</td>
                <td>${money(row.maxLot)}</td>
              </tr>`).join('');
}

function pageHtml(summary, generatedAt, lotCount) {
  const dateLabel = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Toronto',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(generatedAt);

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <link rel="canonical" href="https://eastcordtires.ca/used-tire-prices/" />
    <meta name="description" content="EastCord Tires used-tire price index by rim size and season, built from current Milton shop stock." />
    <title>Used Tire Prices | EastCord Tires</title>
    <link rel="stylesheet" href="/styles.css?v=8" />
    <link rel="stylesheet" href="/footer-section.css?v=5" />
    <link rel="stylesheet" href="/guide-pages.css?v=2" />
    <meta property="og:site_name" content="EastCord Tires" />
    <meta property="og:type" content="website" />
    <meta property="og:url" content="https://eastcordtires.ca/used-tire-prices/" />
    <meta property="og:title" content="Used Tire Prices | EastCord Tires" />
    <meta property="og:description" content="EastCord Tires used-tire price index by rim size and season, built from current Milton shop stock." />
    <meta property="og:image" content="https://eastcordtires.ca/assets/tire-shop-hero.png" />
    <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Home","item":"https://eastcordtires.ca/"},{"@type":"ListItem","position":2,"name":"Used Tire Prices","item":"https://eastcordtires.ca/used-tire-prices/"}]}]}</script>
  </head>
  <body class="guide-page">
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <header class="site-header">
      <div class="nav-shell">
        <a class="brand brand-logo" href="/" aria-label="EastCord Tires home">
          <img src="/assets/eastcord-logo-red-black.svg" alt="EastCord Tires" />
        </a>
        <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="primary-navigation" aria-label="Open navigation menu">
          <span></span><span></span><span></span>
        </button>
        <nav class="main-nav" id="primary-navigation" aria-label="Main navigation">
          <a href="/">Home</a>
          <div class="nav-dropdown">
            <button class="nav-dropdown-toggle" type="button" aria-expanded="false" aria-haspopup="true">Tires</button>
            <div class="nav-dropdown-menu">
              <a href="/used-tires">Used Tires</a>
              <a href="/new-tires">New Tires</a>
            </div>
          </div>
          <a href="/appointment">Appointment</a>
          <a href="/proudly-canadian/">Proudly Canadian</a>
          <a href="/blog/">Blog</a>
          <a href="/#contact">Contact</a>
          <span class="nav-carts" aria-label="Shopping carts">
            <a href="/cart">Appointment Cart</a>
          </span>
          <span class="auth-nav-group" data-auth-logged-out>
            <a href="/signup">Sign Up</a>
            <a href="/login">Log In</a>
          </span>
          <span class="auth-nav-group" data-auth-logged-in hidden>
            <div class="nav-dropdown nav-account-dropdown">
              <button class="nav-dropdown-toggle" type="button" aria-expanded="false" aria-haspopup="true">My Account</button>
              <div class="nav-dropdown-menu">
                <small class="nav-account-email" data-account-email hidden></small>
                <a href="/account">View Account</a>
                <button class="auth-link-button" type="button" data-logout-button>Log Out</button>
              </div>
            </div>
          </span>
        </nav>
      </div>
    </header>
    <main id="main-content">
      <section class="guide-hero">
        <div class="shell">
          <p class="eyebrow"><span></span> Used tire prices</p>
          <h1>Used Tire Price Index</h1>
          <p class="guide-intro">These figures come from EastCord’s current in-stock used tires in Milton. The table groups lots by rim size and season. Stock and prices change as tires sell.</p>
        </div>
      </section>
      <section class="guide-content">
        <div class="shell">
          <article class="guide-article">
            <div class="guide-section">
              <h2>How to read this index</h2>
              <p>Updated ${escapeHtml(dateLabel)} from ${escapeHtml(lotCount)} in-stock lots. Website rate is EastCord’s listed per-tire rate for that rim size. Lowest and highest lot prices are the current asking prices for the stock quantity in each lot.</p>
              <p>Rim sizes 14 and 24 do not have a website rate. Pickup is at 600 Harrop Drive, Milton. Installation can be booked when the appointment calendar has a time.</p>
            </div>
            <div class="guide-section">
              <h2>Current stock by rim size and season</h2>
              <div class="guide-table-wrap">
                <table class="guide-table">
                  <thead>
                    <tr>
                      <th>Rim</th>
                      <th>Season</th>
                      <th>Lots</th>
                      <th>Tires</th>
                      <th>Website rate / tire</th>
                      <th>Lowest lot price</th>
                      <th>Highest lot price</th>
                    </tr>
                  </thead>
                  <tbody>${tableRows(summary)}
                  </tbody>
                </table>
              </div>
            </div>
            <div class="guide-callout">
              <p>This index is a stock snapshot, not a quote. Confirm the exact tire, quantity, and installed price before you buy.</p>
            </div>
            <div class="guide-actions">
              <a class="button button-primary" href="/used-tires">Shop Used Tires</a>
              <a class="button button-dark" href="/how-we-inspect-used-tires/">How We Grade Used Tires</a>
            </div>
          </article>
        </div>
      </section>
    </main>
    <footer class="site-footer">
      <div class="shell footer-grid">
        <div>
          <img src="/assets/eastcord-logo-footer.svg" alt="EastCord Tires" class="footer-logo" />
          <p>Used tires, new tires, and changeover services.</p>
        </div>
        <div class="footer-social">
          <h3>Follow Us</h3>
          <div class="footer-social-links" aria-label="EastCord Tires social media links">
            <a href="https://www.youtube.com/@EastCordTires" target="_blank" rel="noopener noreferrer">YouTube</a>
            <a href="https://www.instagram.com/eastcordtires" target="_blank" rel="noopener noreferrer">Instagram</a>
            <a href="https://www.facebook.com/share/14cUJxJDSWD/?mibextid=wwXIfr" target="_blank" rel="noopener noreferrer">Facebook</a>
            <a href="https://www.tiktok.com/@eastcordtires?_r=1&amp;_t=ZS-985mxkvGCzE" target="_blank" rel="noopener noreferrer">TikTok</a>
          </div>
        </div>
        <div class="footer-info">
          <h3>Tire Information</h3>
          <div class="footer-info-links" aria-label="EastCord Tires tire information links">
            <a href="/used-tires">Used Tires</a>
            <a href="/new-tires">New Tires</a>
            <a href="/tire-size-guide/">Tire Size Guide</a>
            <a href="/tire-season-guide/">Tire Season Guide</a>
            <a href="/used-tire-prices/">Used Tire Prices</a>
            <a href="/service-prices/">Service Prices</a>
            <a href="/warranty-policy/">Used Tire Warranty</a>
            <a href="/how-we-inspect-used-tires/">How We Inspect Used Tires</a>
            <a href="/proudly-canadian/">Proudly Canadian</a>
            <a href="/appointment">Changeover / Swap Service</a>
            <a href="/local-installers">Installers</a>
            <a href="/#contact">Contact EastCord</a>
          </div>
        </div>
        <div>
          <h3>Quick Links</h3>
          <a href="/used-tires">Used Tires</a>
          <a href="/new-tires">New Tires</a>
          <a href="/appointment">Appointment</a>
          <a href="/local-installers">Installers</a>
          <a href="/proudly-canadian/">Proudly Canadian</a>
          <a href="/#warranty">Warranty</a>
          <a href="/#contact">Contact</a>
        </div>
      </div>
      <div class="shell footer-bottom">
        <p class="footer-legal">
          <span>© 2026 EastCord Tires</span>
          <span class="footer-legal-separator">|</span>
          <a href="/terms-and-conditions/">Terms &amp; Conditions</a>
          <span class="footer-legal-separator">|</span>
          <a href="/privacy-policy/">Privacy Policy</a>
          <span class="footer-legal-separator">|</span>
          <a href="/cookie-policy/">Cookie Policy</a>
          <span class="footer-legal-separator">|</span>
          <a href="/warranty-policy/">Warranty Policy</a>
        </p>
      </div>
    </footer>
    <script src="/mobile-menu.js?v=4" defer></script>
  </body>
</html>
`;
}

async function main() {
  const rows = await loadUsedInventoryRows();
  const summary = summarize(rows);
  const generatedAt = new Date();
  const dataDir = path.join(root, 'data');
  const pageDir = path.join(root, 'used-tire-prices');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(pageDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'used-tire-price-index.json'), `${JSON.stringify({
    generatedAt: generatedAt.toISOString(),
    lotCount: rows.length,
    rows: summary,
  }, null, 2)}\n`);
  fs.writeFileSync(path.join(pageDir, 'index.html'), pageHtml(summary, generatedAt, rows.length));
  console.log(JSON.stringify({ lots: rows.length, groups: summary.length }));
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
