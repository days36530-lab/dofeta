const text = value => String(value ?? '').trim();
const finite = value => {
  if (value === undefined || value === null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};
const timestamp = item => Number(item.at) || 0;
const price = item => Number(item.pr) || 0;
const allowedTags = new Set(['it', 'manufacturing', 'retail', 'services', 'construction', 'logistics', 'education', 'media', 'finance', 'agro', 'template', 'tool', 'learning']);

export function normalizeCatalogTags(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 6 || value.some(tag => typeof tag !== 'string' || !allowedTags.has(tag))) return null;
  return [...new Set(value)];
}

export function filterCatalog(items, params = {}) {
  const source = Array.isArray(items) ? items : [];
  const categories = [...new Set(source
    .filter(item => item.sourceType !== 'project')
    .map(item => text(item.l))
    .filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'ru', { sensitivity: 'base' }));
  const q = text(params.q).toLocaleLowerCase('ru');
  const category = text(params.category).toLocaleLowerCase('ru');
  const minPrice = finite(params.minPrice);
  const maxPrice = finite(params.maxPrice);
  const idsSpecified = Object.hasOwn(params, 'ids');
  const ids = new Set(text(params.ids).split(',').slice(0, 100).filter(id => /^[\w-]{1,128}$/.test(id)));
  const sort = ['newest', 'price-asc', 'price-desc', 'name-asc'].includes(params.sort) ? params.sort : 'newest';
  const filtered = source.filter(item => {
    const searchable = [item.n, item.d, item.o, item.l, item.v, ...(Array.isArray(item.tags) ? item.tags : [])].map(text).join(' ').toLocaleLowerCase('ru');
    const itemCategory = text(item.l).toLocaleLowerCase('ru');
    const itemPrice = price(item);
    return (!idsSpecified || ids.has(String(item.id)))
      && (!q || searchable.includes(q))
      && (!category || itemCategory === category)
      && (minPrice === null || itemPrice >= minPrice)
      && (maxPrice === null || itemPrice <= maxPrice);
  });

  filtered.sort((a, b) => {
    if (sort === 'price-asc') return price(a) - price(b) || text(a.n).localeCompare(text(b.n), 'ru');
    if (sort === 'price-desc') return price(b) - price(a) || text(a.n).localeCompare(text(b.n), 'ru');
    if (sort === 'name-asc') return text(a.n).localeCompare(text(b.n), 'ru', { sensitivity: 'base' });
    return timestamp(b) - timestamp(a) || text(a.id).localeCompare(text(b.id));
  });

  const requestedLimit = Math.floor(finite(params.limit) ?? 24);
  const limit = Math.max(1, Math.min(50, requestedLimit));
  const pages = Math.ceil(filtered.length / limit);
  const requestedPage = Math.floor(finite(params.page) ?? 1);
  const page = Math.max(1, Math.min(pages || 1, requestedPage));
  const start = (page - 1) * limit;
  return { items: filtered.slice(start, start + limit), total: filtered.length, page, limit, pages, categories };
}
