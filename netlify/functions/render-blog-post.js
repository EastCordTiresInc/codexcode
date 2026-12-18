const fs = require('fs');
const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const {
  PUBLIC_FIELDS,
  PUBLIC_FIELDS_WITHOUT_VIDEO,
  isMissingTableError,
  isMissingVideoColumn,
  publicPost,
} = require('./lib/blog-posts');
const { escapeHtml, videoEmbedHtml } = require('./lib/blog-render');
const { metaBlock, replaceMetaBlock } = require('./lib/page-meta');

function readBlogTemplate() {
  const candidates = [
    path.join(__dirname, '..', '..', 'blog-post.html'),
    path.join(__dirname, 'blog-post.html'),
    path.join(process.cwd(), 'blog-post.html'),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error('Blog template was not found.');
  return fs.readFileSync(found, 'utf8');
}

function htmlResponse(statusCode, body) {
  return {
    statusCode,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
    body,
  };
}

function getClient() {
  const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !key) return null;
  return createClient(supabaseUrl, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function loadPublishedPost(slug) {
  const client = getClient();
  if (!client || !slug) return null;
  let query = client.from('blog_posts').select(PUBLIC_FIELDS).eq('status', 'published').eq('slug', slug).maybeSingle();
  let { data, error } = await query;
  if (isMissingVideoColumn(error)) {
    const fallback = await client
      .from('blog_posts')
      .select(PUBLIC_FIELDS_WITHOUT_VIDEO)
      .eq('status', 'published')
      .eq('slug', slug)
      .maybeSingle();
    data = fallback.data;
    error = fallback.error;
  }
  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  return publicPost(data);
}

function articleHtml(post) {
  const image = post.featuredImage
    ? `<img src="${escapeHtml(post.featuredImage)}" alt="${escapeHtml(post.featuredImageAlt)}" />`
    : '';
  return `
        <div class="blog-post-featured-image">
          <div class="shell">${image}</div>
        </div>
        <header class="blog-post-header">
          <div class="shell">
            <h1>${escapeHtml(post.title)}</h1>
            <p class="blog-post-description">${escapeHtml(post.description)}</p>
            <p class="blog-post-meta"><span>${escapeHtml(post.category)}</span><span>${escapeHtml(post.formattedDate)}</span></p>
          </div>
        </header>
        <section class="blog-post-content-section">
          <div class="shell">
            ${videoEmbedHtml(post.videoUrl)}
            <div class="blog-post-content">${post.html || ''}</div>
            <div class="blog-post-actions">
              <a class="button button-secondary" href="/blog/">Back to blog</a>
              <a class="button button-primary" href="/appointment">Book Appointment</a>
            </div>
          </div>
        </section>`;
}

function missingArticleHtml() {
  return `
        <div class="shell">
          <div class="blog-empty-state" data-blog-not-found>
            <h1>This article was not found.</h1>
            <p>That blog post is not on the EastCord site. It may have been unpublished or the link is out of date.</p>
            <div class="blog-empty-actions">
              <a class="button button-primary" href="/blog/">Back to blog</a>
              <a class="button button-secondary" href="/appointment">Book Appointment</a>
            </div>
          </div>
        </div>`;
}

function renderPage(article, { title, description, canonical, datePublished }) {
  const template = readBlogTemplate();
  const safeTitle = escapeHtml(title);
  const safeDescription = escapeHtml(description);
  let page = template
    .replace('<title>Blog | EastCord Tires</title>', `<title>${safeTitle}</title>`)
    .replace(
      '<meta name="description" content="EastCord Tires blog article." />',
      `<meta name="description" content="${safeDescription}" />`,
    )
    .replace(/<article data-blog-post>[\s\S]*?<\/article>/, `<article data-blog-post>${article}</article>`);
  if (canonical) {
    page = page.replace(
      /<link rel="canonical" href="[^"]*"\s*\/?>/,
      `<link rel="canonical" href="${canonical}" />`,
    );
    page = replaceMetaBlock(page, metaBlock({
      title,
      description,
      url: canonical,
      kind: canonical.includes('/blog/') && !canonical.endsWith('/blog/') ? 'article' : 'page',
      datePublished,
    }));
  }
  return page;
}

function requestSlug(event) {
  const fromQuery = String(event.queryStringParameters?.slug || '').trim();
  if (fromQuery) return fromQuery;
  const candidates = [
    event.rawUrl,
    event.path,
    event.headers?.['x-forwarded-uri'],
    event.headers?.['x-nf-request-uri'],
    event.headers?.['x-original-url'],
  ];
  for (const value of candidates) {
    const path = String(value || '').split('?')[0];
    const match = path.match(/\/blog\/([^/]+)\/?$/);
    if (match && match[1] !== 'index.html') return decodeURIComponent(match[1]);
  }
  return '';
}

exports.handler = async (event) => {
  const slug = requestSlug(event);
  try {
    const post = await loadPublishedPost(slug);
    const canonical = slug
      ? `https://eastcordtires.ca/blog/${encodeURIComponent(slug)}/`
      : 'https://eastcordtires.ca/blog/';
    if (!post) {
      return htmlResponse(404, renderPage(missingArticleHtml(), {
        title: 'Article not found | EastCord Tires',
        description: 'That blog post is not on the EastCord site.',
        canonical: 'https://eastcordtires.ca/blog/',
      }));
    }
    return htmlResponse(200, renderPage(articleHtml(post), {
      title: `${post.title} | EastCord Tires`,
      description: post.description || post.title,
      canonical,
      datePublished: post.publishedAt,
    }));
  } catch (error) {
    console.error('[EastCord blog] Article page failed.', error.message);
    return htmlResponse(500, renderPage(missingArticleHtml(), {
      title: 'Article not found | EastCord Tires',
      description: 'That blog post could not be loaded.',
    }));
  }
};
