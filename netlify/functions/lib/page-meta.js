const SITE = 'https://eastcordtires.ca';
const IMAGE = `${SITE}/assets/tire-shop-hero.png`;

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function crumbName(title) {
  return String(title || 'EastCord Tires').replace(/\s+\|\s+EastCord Tires\s*$/i, '').trim() || 'EastCord Tires';
}

function offerPrice(priceText) {
  const match = String(priceText || '').replace(/,/g, '').match(/\$(\d+(?:\.\d+)?)/);
  return match ? match[1] : '';
}

function jsonScript(data) {
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return `<script type="application/ld+json">${json}</script>`;
}

function businessNode() {
  return {
    '@type': 'TireShop',
    '@id': `${SITE}/#business`,
    name: 'EastCord Tires',
    url: `${SITE}/`,
    image: IMAGE,
    telephone: '+1-365-822-5553',
    email: 'info@eastcordtires.ca',
    address: {
      '@type': 'PostalAddress',
      streetAddress: '600 Harrop Drive',
      addressLocality: 'Milton',
      addressRegion: 'ON',
      addressCountry: 'CA',
    },
    openingHours: 'Mo-Su 08:00-20:00',
    sameAs: [
      'https://www.youtube.com/@EastCordTires',
      'https://www.instagram.com/eastcordtires',
      'https://www.tiktok.com/@eastcordtires',
    ],
  };
}

function breadcrumbNode(url, currentName) {
  const path = new URL(url, SITE).pathname;
  const items = [{ name: 'Home', item: `${SITE}/` }];
  if (path.startsWith('/used-tire/') || (path.startsWith('/used-tires/') && path !== '/used-tires')) {
    items.push({ name: 'Used tires', item: `${SITE}/used-tires` });
  } else if (path.startsWith('/blog/') && path !== '/blog/') {
    items.push({ name: 'Blog', item: `${SITE}/blog/` });
  }
  items.push({ name: currentName, item: url });
  return {
    '@type': 'BreadcrumbList',
    itemListElement: items.map((crumb, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: crumb.name,
      item: crumb.item,
    })),
  };
}

function productNode(product, description, url) {
  const price = offerPrice(product.priceText);
  const node = {
    '@type': 'Product',
    name: product.name,
    description,
    url,
    brand: { '@type': 'Brand', name: product.brand || 'EastCord Tires' },
    category: 'Used tires',
  };
  if (product.sku) node.sku = String(product.sku);
  if (price) {
    node.offers = {
      '@type': 'Offer',
      url,
      priceCurrency: 'CAD',
      price,
      availability: 'https://schema.org/InStock',
      seller: { '@id': `${SITE}/#business` },
    };
  }
  return node;
}

function articleNode(title, description, url, image, datePublished) {
  const node = {
    '@type': 'BlogPosting',
    headline: crumbName(title),
    description,
    mainEntityOfPage: url,
    image,
    author: { '@type': 'Organization', name: 'EastCord Tires', url: `${SITE}/` },
    publisher: { '@type': 'Organization', name: 'EastCord Tires', url: `${SITE}/` },
  };
  if (datePublished) node.datePublished = datePublished;
  return node;
}

function metaBlock(options = {}) {
  const title = String(options.title || 'EastCord Tires');
  const description = String(options.description || '');
  const url = String(options.url || `${SITE}/`);
  const image = options.image || IMAGE;
  const type = options.kind === 'article' ? 'article' : 'website';
  const graph = [];
  if (options.kind === 'home') graph.push(businessNode());
  if (options.kind === 'product') graph.push(productNode(options.product || {}, description, url));
  if (options.kind === 'article') graph.push(articleNode(title, description, url, image, options.datePublished));
  if (options.kind !== 'home') graph.push(breadcrumbNode(url, crumbName(title)));
  const lines = [
    '<!-- eastcord-page-meta -->',
    '<meta property="og:site_name" content="EastCord Tires" />',
    `<meta property="og:type" content="${type}" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    '<meta name="twitter:card" content="summary_large_image" />',
    `<meta name="twitter:title" content="${escapeHtml(title)}" />`,
    `<meta name="twitter:description" content="${escapeHtml(description)}" />`,
    `<meta name="twitter:image" content="${escapeHtml(image)}" />`,
    jsonScript({ '@context': 'https://schema.org', '@graph': graph }),
    '<!-- /eastcord-page-meta -->',
  ];
  return lines.map((line) => `    ${line}`).join('\n');
}

function replaceMetaBlock(html, block) {
  if (String(html).includes('<!-- eastcord-page-meta -->')) {
    return html.replace(/<!-- eastcord-page-meta -->[\s\S]*?<!-- \/eastcord-page-meta -->/, block.trim());
  }
  return html.replace('</head>', `${block}\n  </head>`);
}

module.exports = {
  metaBlock,
  replaceMetaBlock,
  offerPrice,
};
