// Reads every community from the Bellhaven website.
//
// The site is small and consistent, so pages are read with a few patterns
// instead of an HTML library. The trade-off is that a layout change would
// break the patterns, so every step checks what it read and stops the whole
// run when something is missing. A partial list is never returned, because a
// community missing from the list would look like one missing from the site.
import { request } from '../http.js';

const decode = (text) => String(text ?? '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&nbsp;/g, ' ').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const text = (html) => decode(String(html ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const badges = (html) => [...String(html ?? '').matchAll(/<span class="badge">([\s\S]*?)<\/span>/g)].map((m) => text(m[1]));

export function parseDirectoryPage(html) {
  const header = html.match(/Page\s+(\d+)\s+of\s+(\d+)\s*(?:·|&middot;|-)\s*(\d+)\s+communities listed/);
  if (!header) throw new Error('The community directory page was not recognised (no "Page X of Y" line).');
  const chunks = html.split('<div class="card">').slice(1);
  const cards = chunks.map((chunk) => {
    const link = chunk.match(/<a href="\/communities\/([^"?#/]+)">([\s\S]*?)<\/a>/);
    const place = chunk.match(/<div class="city">([\s\S]*?)<\/div>/);
    if (!link || !place) throw new Error('A community card in the directory could not be read.');
    return { slug: link[1], name: text(link[2]), place: text(place[1]), care: badges(chunk) };
  });
  return { page: Number(header[1]), pages: Number(header[2]), stated: Number(header[3]), cards };
}

export function parseCommunityLinks(html) {
  return [...new Set([...html.matchAll(/href="\/communities\/([^"?#/]+)"/g)].map((m) => m[1]))];
}

const KNOWN_LABELS = ['address', 'care offerings', 'administrator', 'phone'];

export function parseDetailPage(html, slug) {
  const name = text(html.match(/<h1>([\s\S]*?)<\/h1>/)?.[1]);
  const list = html.match(/<dl class="detail">([\s\S]*?)<\/dl>/)?.[1];
  if (!name || !list) throw new Error(`The page for "${slug}" was not recognised.`);
  const fields = {};
  for (const m of list.matchAll(/<dt\b[^>]*>([\s\S]*?)<\/dt>\s*<dd\b[^>]*>([\s\S]*?)<\/dd>/g)) fields[text(m[1]).toLowerCase()] = m[2];
  // Every label on the page must have been read with its value. A label that
  // was skipped would otherwise look like a field the site does not publish.
  const labels = (list.match(/<dt\b/g) ?? []).length;
  if (labels !== Object.keys(fields).length) {
    throw new Error(`The page for "${name}" has ${labels} labelled fields but ${Object.keys(fields).length} could be read. The page layout may have changed.`);
  }
  // A label this tool does not know, on a page that also lacks a phone or an
  // administrator, may be that field under a new name. Reading it as "not
  // published" would hide a real difference, so the check stops instead.
  const unknown = Object.keys(fields).filter((label) => !KNOWN_LABELS.includes(label));
  const absent = ['administrator', 'phone'].filter((label) => !text(fields[label]));
  if (unknown.length && absent.length) {
    throw new Error(`The page for "${name}" has a field this tool does not know ("${unknown.join('", "')}") and no ${absent.join(' or ')}. The page layout may have changed.`);
  }
  const [streetHtml, placeHtml] = String(fields.address ?? '').split(/<br\s*\/?>/i);
  const place = text(placeHtml).match(/^(.+),\s*([A-Z]{2})\s+(\d{5})(?:-\d{4})?$/);
  const listing = {
    id: slug,
    name,
    street: text(streetHtml),
    city: place?.[1] ?? '',
    state: place?.[2] ?? '',
    zip: place?.[3] ?? '',
    care: badges(fields['care offerings']),
    // Phone and administrator are compared only where the site publishes them.
    administrator: text(fields.administrator),
    phone: text(fields.phone),
    // Labels that were on the page and not read. Reported with the check.
    otherLabels: unknown,
  };
  const missing = ['street', 'city', 'state', 'zip'].filter((k) => !listing[k]);
  if (!listing.care.length) missing.push('care offerings');
  if (missing.length) throw new Error(`The page for "${name}" is missing: ${missing.join(', ')}.`);
  return listing;
}

async function inBatches(list, size, work) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(...await Promise.all(list.slice(i, i + size).map(work)));
  return out;
}

export async function scrapeBellhaven({ baseUrl, fetchText = async (url) => (await request(url)).text }) {
  if (!baseUrl) throw new Error('No website address is configured for Bellhaven.');
  const origin = baseUrl.replace(/\/+$/, '');
  const get = (path) => fetchText(origin + path);

  // 1. The directory, page by page. Each page must say which page it is, so a
  //    site that silently repeats its last page cannot pass for a complete read.
  const first = parseDirectoryPage(await get('/communities'));
  const foundOn = new Map();
  const cards = new Map();
  const takePage = (page, number) => {
    if (page.page !== number || page.pages !== first.pages || page.stated !== first.stated) {
      throw new Error(`Directory page ${number} did not match the first page (it says page ${page.page} of ${page.pages}, ${page.stated} listed).`);
    }
    for (const card of page.cards) {
      if (cards.has(card.slug)) throw new Error(`"${card.name}" appears twice in the directory.`);
      cards.set(card.slug, card);
      foundOn.set(card.slug, `Directory page ${number}`);
    }
  };
  takePage(first, 1);
  for (let number = 2; number <= first.pages; number += 1) takePage(parseDirectoryPage(await get(`/communities?page=${number}`)), number);
  if (cards.size !== first.stated) throw new Error(`The directory says ${first.stated} communities are listed but ${cards.size} were read.`);

  // 2. Other pages can announce a community that is not in the directory yet.
  //    The home page must be the real one: an error or maintenance page served
  //    in its place would otherwise read as "nothing announced".
  const home = await get('/');
  const allNavPaths = [...new Set([...(home.match(/<nav>([\s\S]*?)<\/nav>/)?.[1] ?? '').matchAll(/href="(\/[^"?#]*)"/g)].map((m) => m[1]))];
  if (!allNavPaths.includes('/communities')) throw new Error('The home page was not recognised (its menu has no link to the community directory).');
  const navPaths = allNavPaths.filter((p) => p !== '/' && p !== '/communities');
  const pages = [{ path: '/', html: home, label: 'Home page announcement' }];
  for (const path of navPaths) pages.push({ path, html: await get(path), label: `Announcement on ${path}` });
  const siteContext = [];
  let announcedOnly = 0;
  for (const page of pages) {
    for (const slug of parseCommunityLinks(page.html)) {
      if (!foundOn.has(slug)) { foundOn.set(slug, page.label); announcedOnly += 1; }
    }
    const body = page.html.split('</header>')[1]?.split('<footer')[0] ?? '';
    siteContext.push({ path: page.path, text: text(body) });
  }

  // 3. Every community's own page.
  const unreadLabels = new Set();
  const listings = await inBatches([...foundOn.keys()], 6, async (slug) => {
    const listing = parseDetailPage(await get(`/communities/${slug}`), slug);
    const card = cards.get(slug);
    if (card && card.name !== listing.name) throw new Error(`The directory calls a community "${card.name}" but its page says "${listing.name}".`);
    const { otherLabels, ...fields } = listing;
    for (const label of otherLabels) unreadLabels.add(label);
    return { ...fields, foundOn: foundOn.get(slug), path: `/communities/${slug}` };
  });

  // 4. The home page states how many communities there are. Reading fewer
  //    than that means the list is incomplete.
  const statedTotal = Number(siteContext[0].text.match(/serve\s+(\d+)\s+communities/i)?.[1] ?? 0) || null;
  if (statedTotal && listings.length < statedTotal) {
    throw new Error(`The home page says ${statedTotal} communities but only ${listings.length} were found.`);
  }

  listings.sort((a, b) => a.name.localeCompare(b.name));
  return {
    listings,
    siteContext,
    checks: {
      directoryPages: first.pages, directoryStated: first.stated, directoryRead: cards.size, announcedOnly, statedTotal, total: listings.length,
      // Only present when there is something to say, so a normal check reads the same as before.
      ...(unreadLabels.size ? { unreadLabels: [...unreadLabels].sort() } : {}),
    },
  };
}
