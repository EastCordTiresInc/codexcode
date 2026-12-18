const fs = require('fs');
const path = require('path');
const {
  SEASONS,
  COMMON_SIZES,
  catalogItems,
  filterItems,
  pageOf,
  pagePath,
  sizeFromSlug,
  loadUsedInventoryRows,
} = require('./lib/used-tire-catalog');
const { metaBlock, replaceMetaBlock } = require('./lib/page-meta');

function readTemplate() {
  const candidates = [
    path.join(__dirname, '..', '..', 'used-tires.html'),
    path.join(__dirname, 'used-tires.html'),
    path.join(process.cwd(), 'used-tires.html'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Used tires template was not found.');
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

function parseRequest(pathname) {
  const pathName = pathname.replace(/\/+$/, '') || '/used-tires';
  const seasonPage = pathName.match(/^\/used-tires\/season\/([a-z0-9-]+)(?:\/page\/(\d+))?$/);
  if (seasonPage) {
    const season = SEASONS.find((item) => item.slug === seasonPage[1]);
    if (!season) return { error: 404 };
    return { kind: 'season', season, page: Number(seasonPage[2] || 1) };
  }

  const sizePage = pathName.match(/^\/used-tires\/size\/([a-z0-9-]+)(?:\/page\/(\d+))?$/);
  if (sizePage) {
    const size = sizeFromSlug(sizePage[1]);
    if (!size) return { error: 404 };
    return { kind: 'size', size, page: Number(sizePage[2] || 1) };
  }

  const allPage = pathName.match(/^\/used-tires(?:\/page\/(\d+))?$/);
  if (allPage) return { kind: 'all', page: Number(allPage[1] || 1) };
  return { error: 404 };
}

function selectionOf(request) {
  if (request.kind === 'season') {
    return {
      basePath: `/used-tires/season/${request.season.slug}`,
      season: request.season.slug,
      title: `Used ${request.season.label.toLowerCase()} tires`,
      description: `Used ${request.season.label.toLowerCase()} tires in stock at EastCord Tires.`,
      heading: `Used ${request.season.label.toLowerCase()} tires`,
      empty: `No ${request.season.label.toLowerCase()} tires are in stock right now.`,
      data: ` data-catalog-season="${request.season.slug}"`,
    };
  }
  if (request.kind === 'size') {
    return {
      basePath: `/used-tires/size/${request.size.slug}`,
      size: request.size,
      title: `Used ${request.size.label} tires`,
      description: `Used ${request.size.label} tires in stock at EastCord Tires.`,
      heading: `Used ${request.size.label} tires`,
      empty: `No ${request.size.label} tires are in stock right now.`,
      data: ` data-catalog-width="${request.size.width}" data-catalog-profile="${request.size.profile}" data-catalog-rim="${request.size.rim}"`,
    };
  }
  return {
    basePath: '/used-tires',
    title: 'Used tires',
    description: 'Search EastCord Tires live used tire inventory by width, profile, wheel size, and season.',
    heading: 'Used tires',
    empty: 'No used tires are in stock right now.',
    data: '',
  };
}

function listHtml(items, emptyMessage) {
  if (!items.length) {
    return `<p class="used-catalog-empty">${escapeHtml(emptyMessage)} <a href="/used-tires">See all used tires</a>.</p>`;
  }
  return `<ul class="used-catalog-static-list">${items.map((item) => `
    <li>
      <a href="/used-tire/${escapeHtml(item.slug)}">
        <span class="used-catalog-static-size">${escapeHtml(item.size)}</span>
        <span class="used-catalog-static-brand">${escapeHtml(item.brand)}</span>
        <span class="used-catalog-static-season">${escapeHtml(item.season)}</span>
        <span class="used-catalog-static-price">${escapeHtml(item.priceText)}</span>
        <span class="used-catalog-static-stock">${escapeHtml(`${item.stock} in stock`)}</span>
      </a>
    </li>`).join('')}
  </ul>`;
}

function pagesHtml(basePath, pageInfo) {
  if (pageInfo.totalPages <= 1) return '';
  const prev = pageInfo.page > 1
    ? `<a href="${escapeHtml(pagePath(basePath, pageInfo.page - 1))}" rel="prev">Previous</a>`
    : '';
  const next = pageInfo.page < pageInfo.totalPages
    ? `<a href="${escapeHtml(pagePath(basePath, pageInfo.page + 1))}" rel="next">Next</a>`
    : '';
  return `${prev}<span>Page ${pageInfo.page} of ${pageInfo.totalPages}</span>${next}`;
}

function hubHtml(currentPath) {
  const links = [
    { href: '/used-tires', label: 'All used tires' },
    ...SEASONS.map((season) => ({
      href: `/used-tires/season/${season.slug}`,
      label: season.label,
    })),
    ...COMMON_SIZES.map((label) => ({
      href: `/used-tires/size/${label.replace('/', '-').replace('R', 'r')}`,
      label,
    })),
  ];
  return `<p>Browse used tires</p><div>${links.map((link) => {
    const current = link.href === currentPath ? ' aria-current="page"' : '';
    return `<a href="${escapeHtml(link.href)}"${current}>${escapeHtml(link.label)}</a>`;
  }).join('')}</div>`;
}

function headLinks(basePath, pageInfo) {
  const links = [];
  if (pageInfo.page > 1) {
    links.push(`<link rel="prev" href="https://eastcordtires.ca${pagePath(basePath, pageInfo.page - 1)}" />`);
  }
  if (pageInfo.page < pageInfo.totalPages) {
    links.push(`<link rel="next" href="https://eastcordtires.ca${pagePath(basePath, pageInfo.page + 1)}" />`);
  }
  return links.join('\n    ');
}

function renderPage(template, request, items) {
  const selection = selectionOf(request);
  const filtered = filterItems(items, selection);
  const requestedPage = request.page || 1;
  const pageInfo = pageOf(filtered, requestedPage);
  if (requestedPage > pageInfo.totalPages || (request.page === 1 && /\/page\/1$/.test(request.path || ''))) {
    return { redirect: pagePath(selection.basePath, pageInfo.totalPages < requestedPage ? pageInfo.totalPages : 1) };
  }
  const canonical = `https://eastcordtires.ca${pagePath(selection.basePath, pageInfo.page)}`;
  const status = filtered.length
    ? `${filtered.length} tire${filtered.length === 1 ? '' : 's'} in stock`
    : selection.empty;
  let html = template;
  html = html.replace(
    '<link rel="canonical" href="https://eastcordtires.ca/used-tires" />',
    `<link rel="canonical" href="${canonical}" />\n    ${headLinks(selection.basePath, pageInfo)}`,
  );
  html = html.replace(
    '<meta name="description" content="Search EastCord Tires live used tire inventory by width, profile, wheel size, and season." />',
    `<meta name="description" content="${escapeHtml(selection.description)}" />`,
  );
  html = html.replace('<title>Used Tires | EastCord Tires</title>', `<title>${escapeHtml(selection.title)} | EastCord Tires</title>`);
  html = replaceMetaBlock(html, metaBlock({
    title: `${selection.title} | EastCord Tires`,
    description: selection.description,
    url: canonical,
    kind: 'page',
  }));
  html = html.replace('<body class="used-tires-page">', `<body class="used-tires-page"${selection.data}>`);
  html = html.replace('<h2 id="inventory-results-title">Used tires</h2>', `<h2 id="inventory-results-title">${escapeHtml(selection.heading)}</h2>`);
  html = html.replace('hidden data-inventory-results', 'data-inventory-results');
  html = html.replace('<!-- used-inventory-status -->', escapeHtml(status));
  html = html.replace('<!-- used-catalog-links -->', hubHtml(pagePath(selection.basePath, 1)));
  html = html.replace('<!-- used-inventory-list -->', listHtml(pageInfo.items, selection.empty));
  html = html.replace('<!-- used-inventory-pages -->', pagesHtml(selection.basePath, pageInfo));
  return { html };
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

exports.handler = async function renderUsedTires(event) {
  if (event.httpMethod !== 'GET' && event.httpMethod !== 'HEAD') {
    return htmlResponse(405, 'Method not allowed.');
  }

  const pathname = requestPath(event);
  const request = parseRequest(pathname);
  if (request.error) {
    return htmlResponse(404, '<!doctype html><title>Page not found</title><p>That used tire page is not on the site. <a href="/used-tires">See used tires</a>.</p>');
  }
  request.path = pathname;

  let template = '';
  try {
    template = readTemplate();
  } catch (error) {
    return htmlResponse(500, 'Used tires page could not be loaded.');
  }

  try {
    const rows = await loadUsedInventoryRows();
    const rendered = renderPage(template, request, catalogItems(rows));
    if (rendered.redirect) {
      return htmlResponse(301, '', { Location: rendered.redirect });
    }
    return htmlResponse(event.httpMethod === 'HEAD' ? 200 : 200, event.httpMethod === 'HEAD' ? '' : rendered.html);
  } catch (error) {
    return htmlResponse(200, template);
  }
};
