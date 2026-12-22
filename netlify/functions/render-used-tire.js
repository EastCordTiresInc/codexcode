const fs = require('fs');
const path = require('path');
const { catalogItems, loadUsedInventoryRows, sizeFromSlug } = require('./lib/used-tire-catalog');
const { metaBlock, replaceMetaBlock } = require('./lib/page-meta');

const SEASON_SLUGS = new Set(['winter', 'all-season', 'summer']);

function readTemplate() {
  const candidates = [
    path.join(__dirname, '..', '..', 'used-tire.html'),
    path.join(__dirname, 'used-tire.html'),
    path.join(process.cwd(), 'used-tire.html'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Used tire template was not found.');
  return fs.readFileSync(found, 'utf8');
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function requestPath(event) {
  const raw = String(event.rawUrl || event.path || '');
  try {
    const url = raw.startsWith('http') ? new URL(raw) : new URL(raw || '/', 'https://eastcordtires.ca');
    return url.pathname.replace(/\/+$/, '') || '/';
  } catch (error) {
    return String(event.path || '/').split('?')[0].replace(/\/+$/, '') || '/';
  }
}

function requestId(event) {
  const params = event.queryStringParameters || {};
  return String(params.id || params.ID || '').trim();
}

function findTire(items, { slug, id }) {
  if (slug) return items.find((item) => item.slug === slug) || null;
  if (id) return items.find((item) => String(item.id) === id) || null;
  return null;
}

function tireTitle(item) {
  return [item.brand, item.model, item.size].filter(Boolean).join(' ');
}

function relatedLinks(item) {
  const links = ['<a href="/used-tires">All used tires</a>'];
  if (item.sizeSlug && sizeFromSlug(item.sizeSlug)) {
    links.push(`<a href="/used-tires/size/${escapeHtml(item.sizeSlug)}">Used ${escapeHtml(item.size)} tires</a>`);
  }
  if (SEASON_SLUGS.has(item.seasonKey)) {
    links.push(`<a href="/used-tires/season/${escapeHtml(item.seasonKey)}">Used ${escapeHtml(String(item.season || '').toLowerCase())} tires</a>`);
  }
  return links.join(' ');
}

function detailHtml(item) {
  const title = tireTitle(item);
  const facts = [
    ['Size', item.size],
    ['Season', item.season],
    ['Model', item.model],
    ['Stock', item.stock ? `${item.stock} in stock` : ''],
    ['Price', item.priceText],
  ].filter(([, value]) => String(value || '').trim());
  return `
    <article class="used-tire-detail" data-tire-slug="${escapeHtml(item.slug)}" data-inventory-id="${escapeHtml(item.id)}">
      <a class="used-tire-detail-back" href="/used-tires" aria-label="Back to used tires">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><path d="M15 5 8 12l7 7"/></svg>
      </a>
      <div class="used-tire-detail-layout">
        <div class="used-tire-detail-photo">
          <div class="used-list-photo-empty">Photos load with this tire</div>
        </div>
        <div class="used-tire-detail-copy">
          <p class="used-list-brand-name">${escapeHtml(item.brand)}</p>
          <h1>${escapeHtml(title)}</h1>
          <p class="used-list-size">${escapeHtml(item.size || 'Size unavailable')}</p>
          <p class="used-list-season${item.seasonKey === 'winter' ? ' is-winter' : ''}">${escapeHtml(item.season || 'Tire')} tires</p>
          <dl class="used-tire-detail-facts">
            ${facts.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}
          </dl>
          <div class="used-tire-detail-buy">
            <p class="used-list-price">
              <strong class="used-tire-card-price">${escapeHtml(item.priceText || 'Call for price')}</strong>
            </p>
            <div class="used-tire-detail-actions">
              <button class="used-tire-card-cta" type="button" data-tire-cart-action="add" data-inventory-id="${escapeHtml(item.id)}">Add to cart</button>
            </div>
            <p class="used-tire-card-cart-status" data-tire-cart-status aria-live="polite"></p>
          </div>
          <p class="used-tire-detail-related">${relatedLinks(item)}</p>
        </div>
      </div>
    </article>`;
}

function pageHtml(template, item) {
  const title = tireTitle(item);
  const description = `${title} used tire at EastCord Tires. ${item.priceText || 'Call for price'}. ${item.stock} in stock.`;
  const canonical = `https://eastcordtires.ca/used-tire/${item.slug}`;
  let html = template;
  if (!html.includes('rel="canonical"')) {
    html = html.replace(
      '<meta name="viewport" content="width=device-width, initial-scale=1" />',
      `<meta name="viewport" content="width=device-width, initial-scale=1" />\n    <link rel="canonical" href="${canonical}" />`,
    );
  } else {
    html = html.replace(/<link rel="canonical" href="[^"]*"\s*\/?>/, `<link rel="canonical" href="${canonical}" />`);
  }
  html = html.replace('<title>Used Tire | EastCord Tires</title>', `<title>${escapeHtml(title)} | EastCord Tires</title>`);
  html = html.replace(
    '<meta name="description" content="Used tire details from EastCord Tires." />',
    `<meta name="description" content="${escapeHtml(description)}" />`,
  );
  html = html.replace('<!-- used-tire-detail -->', detailHtml(item));
  html = replaceMetaBlock(html, metaBlock({
    title: `${title} | EastCord Tires`,
    description,
    url: canonical,
    kind: 'product',
    product: {
      name: title,
      brand: item.brand,
      sku: item.id,
      priceText: item.priceText,
    },
  }));
  return html;
}

function htmlResponse(statusCode, body, extraHeaders = {}) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
    body,
  };
}

exports.pageHtml = pageHtml;
exports.detailHtml = detailHtml;

exports.handler = async function renderUsedTire(event) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return htmlResponse(405, 'Method not allowed.');
  }

  const pathname = requestPath(event);
  const slug = (pathname.match(/^\/used-tire\/([a-z0-9-]+)$/) || [])[1] || '';
  const id = requestId(event);
  const detailPath = pathname === '/used-tire' || pathname === '/used-tire.html';

  let items = [];
  try {
    items = catalogItems(await loadUsedInventoryRows());
  } catch (error) {
    return htmlResponse(error.statusCode || 502, `<!doctype html><title>Used tires unavailable</title><p>${escapeHtml(error.message || 'Used tires could not be loaded.')} <a href="/used-tires">See used tires</a>.</p>`);
  }

  const item = findTire(items, { slug, id: slug ? '' : id });
  if (detailPath && id && item) {
    return htmlResponse(301, '', { Location: `/used-tire/${item.slug}?` });
  }
  if (detailPath && id && !item) {
    return htmlResponse(404, '<!doctype html><title>Tire not found</title><p>That used tire is not in stock. <a href="/used-tires">See used tires</a>.</p>');
  }
  if (!slug) {
    return htmlResponse(301, '', { Location: '/used-tires' });
  }
  if (!item) {
    return htmlResponse(404, '<!doctype html><title>Tire not found</title><p>That used tire is not in stock. <a href="/used-tires">See used tires</a>.</p>');
  }

  const html = pageHtml(readTemplate(), item);
  if (event.httpMethod === 'HEAD') return htmlResponse(200, '');
  return htmlResponse(200, html);
};
