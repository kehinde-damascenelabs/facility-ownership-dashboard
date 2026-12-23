'use strict';
const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { scrapeSite, parseCommunity, parseDirectory, communitySlugs } = require('../src/scrape');
const { links, directoryPage, communityPage } = require('./fixtures');

const SITE = 'https://site.invalid';

/** A fake website: paths to HTML. An unknown path fails like a missing page. */
function site(overrides = {}) {
  const pages = {
    '/': links(['alpha', 'announced']),
    '/about': links(['alpha']),
    '/communities': directoryPage(['alpha', 'beta'], { page: 1, pages: 2, listed: 3 }),
    '/communities?page=2': directoryPage(['gamma'], { page: 2, pages: 2, listed: 3 }),
    ...Object.fromEntries(['alpha', 'beta', 'gamma', 'announced'].map(s => [`/communities/${s}`, communityPage({ name: s })])),
    ...overrides,
  };
  const requested = [];
  const fetchText = async url => {
    assert.ok(url.startsWith(SITE), url);
    const path = url.slice(SITE.length);
    requested.push(path);
    if (pages[path] === undefined) throw new Error(`HTTP 404 ${path}`);
    return pages[path];
  };
  return { fetchText, requested };
}

describe('parsing', () => {
  test('reads every field of a community page', () => {
    const html = communityPage({
      name: 'Rose &amp; Fern&#39;s Home', street: '1 Test Way', cityLine: 'Fernhollow, OH 40001-1234',
      care: ['Assisted Living', 'Short-Term Rehabilitation &amp; Nursing'],
    });
    assert.deepEqual(parseCommunity(html, 'rose'), {
      slug: 'rose', name: "Rose & Fern's Home", street: '1 Test Way', city: 'Fernhollow', state: 'OH', zip: '40001',
      care: ['Assisted Living', 'Short-Term Rehabilitation & Nursing'], administrator: 'Pat Example', phone: '555-010-1000',
    });
  });

  test('administrator and phone are optional', () => {
    const c = parseCommunity(communityPage({ administrator: '', phone: '' }), 'x');
    assert.deepEqual([c.administrator, c.phone], ['', '']);
  });

  for (const [title, html] of [
    ['no heading', communityPage().replace(/<h1>.*<\/h1>/, '')],
    ['no address', communityPage().replace('<dt>Address</dt>', '')],
    ['an unreadable city line', communityPage({ cityLine: 'Fernhollow Ohio' })],
    ['no care offerings', communityPage({ care: [] })],
    ['an empty document', ''],
  ]) {
    test(`a page with ${title} throws`, () => {
      assert.throws(() => parseCommunity(html, 'broken'), /"broken" could not be read/);
    });
  }

  test('community links are de-duplicated', () => {
    assert.deepEqual(communitySlugs(links(['a', 'b', 'a'])), ['a', 'b']);
  });

  test('directory page count and total are read', () => {
    assert.deepEqual(parseDirectory(directoryPage(['a'], { page: 1, pages: 4, listed: 31 })), { pages: 4, listed: 31, slugs: ['a'] });
  });

  test('an unrecognised directory layout throws', () => {
    assert.throws(() => parseDirectory(links(['a'])), /layout not recognised/);
  });
});

describe('scrapeSite', () => {
  test('follows pagination and includes a community announced only on the home page', async () => {
    const { fetchText, requested } = site();
    const found = await scrapeSite(SITE, fetchText);
    assert.deepEqual(found.map(c => [c.slug, c.inDirectory]),
      [['alpha', true], ['beta', true], ['gamma', true], ['announced', false]]);
    assert.ok(requested.includes('/communities?page=2'));
    assert.equal(requested.filter(p => p === '/communities/alpha').length, 1);
  });

  test('includes a community announced only on the about page', async () => {
    const { fetchText } = site({ '/': '', '/about': links(['announced']) });
    assert.ok((await scrapeSite(SITE, fetchText)).some(c => c.slug === 'announced'));
  });

  for (const listed of [2, 4]) {
    test(`throws when the directory announces ${listed} communities but links 3`, async () => {
      const { fetchText } = site({ '/communities': directoryPage(['alpha', 'beta'], { pages: 2, listed }) });
      await assert.rejects(scrapeSite(SITE, fetchText), new RegExp(`says ${listed} communities but 3`));
    });
  }

  test('throws when one community page is unreadable', async () => {
    const { fetchText } = site({ '/communities/beta': '<h1>Under construction</h1>' });
    await assert.rejects(scrapeSite(SITE, fetchText), /"beta" could not be read/);
  });

  for (const path of ['/about', '/communities?page=2', '/communities/announced']) {
    test(`throws instead of returning a partial list when ${path} fails`, async () => {
      const { fetchText } = site({ [path]: undefined });
      await assert.rejects(scrapeSite(SITE, fetchText), /404/);
    });
  }
});
