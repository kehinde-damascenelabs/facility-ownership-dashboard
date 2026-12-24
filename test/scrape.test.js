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

test('stops when one directory page states a different total from the first', async () => {
  const site = fakeSite(world().listings, { pageSize: 4 });
  const page1 = await site.fetchText(`${BASE}/communities`);
  site.override('/communities', page1.replace('9 communities listed', '12 communities listed'));
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /Directory page 2 did not match the first page/);
});

test('stops when fewer communities are read than every directory page says are listed', async () => {
  const site = fakeSite(world().listings, { pageSize: 4 });
  // All three pages agree with each other and claim 12, but only 9 cards exist.
  for (const path of ['/communities', '/communities?page=2', '/communities?page=3']) {
    site.override(path, (await site.fetchText(BASE + path)).replace('9 communities listed', '12 communities listed'));
  }
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /The directory says 12 communities are listed but 9 were read/);
});

test('stops when the home page is not the real home page', () => fails((site) => site.override('/', '<html><body><h1>Scheduled maintenance</h1></body></html>'), /The home page was not recognised/));

test('stops when a community page has an unknown field and no phone: the field may have been renamed', async () => {
  const site = fakeSite(world().listings);
  const page = await site.fetchText(`${BASE}/communities/bellhaven-of-goshen`);
  site.override('/communities/bellhaven-of-goshen', page.replace('<dt>Phone</dt>', '<dt>Main Line</dt>'));
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /has a field this tool does not know \("main line"\) and no phone/);
});

test('fields are read when their tags carry attributes', async () => {
  const site = fakeSite(world().listings);
  const page = await site.fetchText(`${BASE}/communities/bellhaven-of-goshen`);
  site.override('/communities/bellhaven-of-goshen', page.replaceAll('<dt>', '<dt class="label">').replaceAll('<dd>', '<dd class="value" data-kind="x">'));
  const result = await scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText });
  const goshen = result.listings.find((l) => l.id === 'bellhaven-of-goshen');
  assert.equal(goshen.phone, '(555) 010-0003');
  assert.equal(goshen.administrator, 'Gus Same');
});

test('stops when a labelled field on a community page could not be read with its value', async () => {
  const site = fakeSite(world().listings);
  const page = await site.fetchText(`${BASE}/communities/bellhaven-of-goshen`);
  // The phone is still on the page, in a layout this tool does not read. It must not pass for "not published".
  site.override('/communities/bellhaven-of-goshen', page.replace(/<dt>Phone<\/dt><dd>([^<]*)<\/dd>/, '<dt>Phone</dt><div class="tel">$1</div>'));
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /has 4 labelled fields but 3 could be read\. The page layout may have changed/);
});

test('an extra field on a page that still has phone and administrator is reported, and the read goes on', async () => {
  const site = fakeSite(world().listings);
  const page = await site.fetchText(`${BASE}/communities/bellhaven-of-goshen`);
  site.override('/communities/bellhaven-of-goshen', page.replace('</dl>', '<dt>Visiting Hours</dt><dd>9 to 5</dd></dl>'));
  const result = await scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText });
  assert.equal(result.listings.length, 9);
  assert.deepEqual(result.checks.unreadLabels, ['visiting hours']);
  assert.equal(result.listings.find((l) => l.id === 'bellhaven-of-goshen').phone, '(555) 010-0003');
  assert.ok(!('otherLabels' in result.listings[0]));
});

test('stops when a community page has no address', () => fails((site) => site.override('/communities/bellhaven-of-goshen', '<h1>Bellhaven of Goshen</h1><dl class="detail"><dt>Care Offerings</dt><dd><span class="badge">Assisted Living</span></dd></dl>'), /is missing: street, city, state, zip/));

test('stops when a community page cannot be fetched', () => fails((site) => site.fail('/communities/bellhaven-of-goshen'), /timed out/));

test('stops when the layout is not recognised', () => fails((site) => site.override('/communities', '<html><body>Maintenance</body></html>'), /was not recognised/));

test('stops when the home page states more communities than were found', async () => {
  const site = fakeSite(world().listings, { statedTotal: 10 });
  await assert.rejects(() => scrapeBellhaven({ baseUrl: BASE, fetchText: site.fetchText }), /says 10 communities but only 9 were found/);
});
