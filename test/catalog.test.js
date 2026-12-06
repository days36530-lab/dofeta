import test from 'node:test';
import assert from 'node:assert/strict';
import { filterCatalog, normalizeCatalogTags } from '../src/lib/catalog.js';

const products = [
  { id: 'a', n: 'Node Starter', d: 'API template', o: 'Mira', l: 'Node.js', pr: 20, at: 100 },
  { id: 'b', n: 'CSS Kit', d: 'Design tools', o: 'Alex', l: 'CSS', pr: 5, at: 300 },
  { id: 'c', n: 'Node Store', d: 'Commerce starter', o: 'Mira', l: 'Node.js', pr: 50, at: 200 },
  { id: 'd', n: 'Zero price', d: '', o: 'Sam', l: '', pr: 0, at: 400 }
];

test('catalog search matches normalized text across product fields', () => {
  const result = filterCatalog(products, { q: 'MIRA' });
  assert.deepEqual(result.items.map(x => x.id), ['c', 'a']);
  assert.equal(result.total, 2);
});

test('catalog applies category and inclusive price filters together', () => {
  const result = filterCatalog(products, { category: 'Node.js', minPrice: '20', maxPrice: '20' });
  assert.deepEqual(result.items.map(x => x.id), ['a']);
  assert.equal(result.total, 1);
});

test('catalog supports deterministic price and newest sorting', () => {
  assert.deepEqual(filterCatalog(products, { sort: 'price-asc' }).items.map(x => x.id), ['d', 'b', 'a', 'c']);
  assert.deepEqual(filterCatalog(products, { sort: 'newest' }).items.map(x => x.id), ['d', 'b', 'c', 'a']);
});

test('catalog paginates and clamps invalid page and page size', () => {
  const result = filterCatalog(products, { page: '2', limit: '2' });
  assert.deepEqual(result.items.map(x => x.id), ['c', 'a']);
  assert.equal(result.pages, 2);
  const clamped = filterCatalog(products, { page: '999', limit: '999' });
  assert.equal(clamped.page, 1);
  assert.equal(clamped.limit, 50);
});

test('catalog can restore a bounded set of locally favorited product ids', () => {
  const result = filterCatalog(products, { ids: 'a,c' });
  assert.deepEqual(result.items.map(x => x.id), ['c', 'a']);
  assert.equal(result.total, 2);
});

test('catalog returns available categories and an empty page safely', () => {
  const result = filterCatalog(products, { q: 'missing' });
  assert.deepEqual(result.items, []);
  assert.equal(result.pages, 0);
  assert.deepEqual(result.categories, ['CSS', 'Node.js']);
});

test('catalog favorites filter includes only requested ids and keeps canonical ordering', () => {
  const result = filterCatalog(products, { ids: 'a,c,missing' });
  assert.deepEqual(result.items.map(x => x.id), ['c', 'a']);
  assert.equal(result.total, 2);
});

test('catalog category facets omit the fallback category assigned to editor projects', () => {
  const result = filterCatalog([
    ...products.slice(0, 1),
    { id: 'project-1', sourceType: 'project', l: 'HTML / CSS / JS', n: 'Published project' }
  ]);
  assert.deepEqual(result.categories, ['Node.js']);
});

test('catalog searches optional tags and validates them against the supported set', () => {
  const tagged = { id: 'tagged', n: 'Clothing', d: 'Store', tags: ['manufacturing', 'template'] };
  assert.deepEqual(filterCatalog([tagged], { q: 'manufacturing' }).items, [tagged]);
  assert.deepEqual(normalizeCatalogTags(['manufacturing', 'template', 'manufacturing']), ['manufacturing', 'template']);
  assert.equal(normalizeCatalogTags(['unknown']), null);
  assert.equal(normalizeCatalogTags(Array(7).fill('template')), null);
});
