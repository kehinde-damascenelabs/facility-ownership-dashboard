'use strict';
const { get } = require('./http');

// Collects every community the site mentions. Anything unreadable stops the run:
// a partial list would wrongly make real facilities look missing from the website.

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
const text = html => String(html)
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(#39|amp|lt|gt|quot|apos|nbsp);/g, (_, name) => ENTITIES[name])
  .replace(/\s+/g, ' ')
  .trim();

const communitySlugs = html => [...new Set([...html.matchAll(/href="\/communities\/([a-z0-9-]+)"/g)].map(m => m[1]))];

function parseDirectory(html) {
  const pages = html.match(/Page \d+ \/ (\d+)/);
  const listed = html.match(/(\d+) communities listed/);
  if (!pages || !listed) throw new Error('Community directory layout not recognised');
  return { pages: Number(pages[1]), listed: Number(listed[1]), slugs: communitySlugs(html) };
}

function parseCommunity(html, slug) {
  const name = html.match(/<h1>([\s\S]*?)<\/h1>/);
  const address = html.match(/<dt>Address<\/dt>\s*<dd>([\s\S]*?)<br\s*\/?>([\s\S]*?)<\/dd>/);
  const care = html.match(/<dt>Care Offerings<\/dt>\s*<dd>([\s\S]*?)<\/dd>/);
  const place = address && text(address[2]).match(/^(.+), ([A-Z]{2}) (\d{5})(?:-\d{4})?$/);
  const offerings = care ? [...care[1].matchAll(/<span[^>]*>([\s\S]*?)<\/span>/g)].map(m => text(m[1])) : [];
  if (!name || !place || !offerings.length) throw new Error(`Community page "${slug}" could not be read`);
  // Administrator and phone only corroborate a match, so a page without them is still readable.
  const field = label => text((html.match(new RegExp(`<dt>${label}</dt>\\s*<dd>([\\s\\S]*?)</dd>`)) ?? ['', ''])[1]);
  return {
    slug, name: text(name[1]), street: text(address[1]), city: place[1], state: place[2], zip: place[3], care: offerings,
    administrator: field('Administrator'), phone: field('Phone'),
  };
}

async function scrapeSite(siteUrl, fetchText = url => get(url)) {
  const page = path => fetchText(siteUrl + path);
  const mentioned = new Set();
  for (const path of ['/', '/about']) for (const slug of communitySlugs(await page(path))) mentioned.add(slug);

  const first = parseDirectory(await page('/communities'));
  const directory = new Set(first.slugs);
  for (let n = 2; n <= first.pages; n++) {
    for (const slug of parseDirectory(await page(`/communities?page=${n}`)).slugs) directory.add(slug);
  }
  if (directory.size !== first.listed) {
    throw new Error(`Directory says ${first.listed} communities but ${directory.size} links were found`);
  }

  const communities = [];
  for (const slug of new Set([...directory, ...mentioned])) {
    communities.push({ ...parseCommunity(await page(`/communities/${slug}`), slug), inDirectory: directory.has(slug) });
  }
  return communities;
}

module.exports = { scrapeSite, parseCommunity, parseDirectory, communitySlugs };
