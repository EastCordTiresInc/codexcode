(function usedTireSlugModule(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.EastcordTireSlug = api;
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function usedTireSlugFactory() {
  function slugify(value) {
    return String(value || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function tireSlug(item) {
    const name = [slugify(item && item.brand), slugify(item && item.model), slugify(item && item.size)]
      .filter(Boolean)
      .join('-') || 'used-tire';
    const id = slugify(item && item.id);
    return id ? `${name}-${id}` : name;
  }

  function assignTireSlugs(items) {
    const used = new Set();
    return (Array.isArray(items) ? items : []).map((item) => {
      const base = tireSlug(item);
      let slug = base;
      let extra = 2;
      while (used.has(slug)) {
        slug = `${base}-${extra}`;
        extra += 1;
      }
      used.add(slug);
      return Object.assign({}, item, { slug });
    });
  }

  function tirePath(item) {
    return item && item.slug ? `/used-tire/${item.slug}` : '/used-tires';
  }

  return {
    slugify,
    tireSlug,
    assignTireSlugs,
    tirePath,
  };
}));
