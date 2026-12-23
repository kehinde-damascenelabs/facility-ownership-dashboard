import test from 'node:test';
import assert from 'node:assert/strict';
import { scrapeBellhaven, parseDetailPage } from '../src/site/bellhaven.js';
import { world, fakeSite } from './helpers/world.js';

const BASE = 'http://site.invalid';

test('reads every directory page and each community page', async () => {
  const { listings } = world();
  const site = fakeSite(listings, { pageSize: 4 });
  const result = await scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText });
  assert.equal(result.listings.length, 9);
  assert.deepEqual(result.checks, { directoryPages: 3, directoryStated: 9, directoryRead: 9, announcedOnly: 0, statedTotal: 9, total: 9 });
  const lima = result.listings.find((l) => l.id === 'bellhaven-crossings-of-lima');
  assert.deepEqual({ ...lima, foundOn: undefined, path: undefined }, { ...listings.find((l) => l.id === lima.id), foundOn: undefined, path: undefined });
  assert.equal(lima.foundOn, 'Directory page 1');
  assert.ok(site.requested.includes('/communities?page=3'));
});

test('finds a community that is announced on the home page but missing from the directory', async () => {
  const { listings } = world();
  const site = fakeSite(listings, { announcedOnly: ['bellhaven-of-batavia'] });
  const result = await scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText });
  assert.equal(result.checks.directoryRead, 8);
  assert.equal(result.checks.announcedOnly, 1);
  assert.equal(result.listings.find((l) => l.id === 'bellhaven-of-batavia').foundOn, 'Home page announcement');
});

test('keeps the About page text as context', async () => {
  const site = fakeSite(world().listings);
  const result = await scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText });
  assert.match(result.siteContext.find((p) => p.path === '/about').text, /welcomed the Harborview Care Group/);
});

test('decodes names and care offerings that contain "&"', () => {
  const html = '<h1>Bellhaven Rehabilitation &amp; Nursing of Grove City</h1><dl class="detail"><dt>Address</dt><dd>1 Crossway<br>Grove City, OH 43123</dd><dt>Care Offerings</dt><dd><span class="badge">Short-Term Rehabilitation &amp; Nursing</span></dd></dl>';
  const listing = parseDetailPage(html, 'x');
  assert.equal(listing.name, 'Bellhaven Rehabilitation & Nursing of Grove City');
  assert.deepEqual(listing.care, ['Short-Term Rehabilitation & Nursing']);
  assert.equal(listing.phone, '', 'phone is optional');
  assert.equal(listing.administrator, '', 'administrator is optional');
});

const fails = async (arrange, pattern) => {
  const site = fakeSite(world().listings, { pageSize: 4 });
  arrange(site);
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), pattern);
};

test('stops when a directory page cannot be fetched', () => fails((site) => site.fail('/communities?page=2'), /timed out/));

test('stops when the site repeats a page instead of serving the one asked for', async () => {
  const site = fakeSite(world().listings, { pageSize: 4 });
  const page2 = await site.fetchText(`${BASE}/communities?page=2`);
  site.override('/communities?page=3', page2);
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /did not match the first page/);
});

test('stops when fewer communities are read than the directory says it lists', async () => {
  const site = fakeSite(world().listings, { pageSize: 4 });
  const page1 = await site.fetchText(`${BASE}/communities`);
  site.override('/communities', page1.replace('9 communities listed', '12 communities listed'));
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /did not match the first page|says 12 communities are listed/);
});

test('stops when a community page has no address', () => fails((site) => site.override('/communities/bellhaven-of-goshen', '<h1>Bellhaven of Goshen</h1><dl class="detail"><dt>Care Offerings</dt><dd><span class="badge">Assisted Living</span></dd></dl>'), /is missing: street, city, state, zip/));

test('stops when a community page cannot be fetched', () => fails((site) => site.fail('/communities/bellhaven-of-goshen'), /timed out/));

test('stops when the layout is not recognised', () => fails((site) => site.override('/communities', '<html><body>Maintenance</body></html>'), /was not recognised/));

test('stops when the home page states more communities than were found', async () => {
  const site = fakeSite(world().listings, { statedTotal: 10 });
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /says 10 communities but only 9 were found/);
});
