// Universal HTML extraction for organiser pages without structured data.
// Two deterministic readers, both working inside one HTML container at a time so a title
// can never be paired with another event's date:
// - listing: finds the repeated block (cards, list items, table rows) whose members carry a
//   date and a title, and reads one event per member;
// - detail: reads one event from a single event page (h1 + labelled facts, <time>, the one
//   unambiguous date in the main content).
// Publication dates (labelled "opublikowano", <time class="published">, aria-label "data
// publikacji") are removed before any date is read, and so are "related posts" / previous-next
// blocks (other posts' titles and dates). A detail page that is a dated article (WordPress
// permalink /2025/10/22/, article:published_time) anchors yearless dates at its publication
// date, and an article older than STALE_POST_DAYS, or one whose title carries only past dates,
// is never an event. A section heading ("Blog", "Aktualności") is never a title: the post's own
// entry title is used instead (seen live 2026-12-01 on a WordPress blog: h1 "Blog" + h2 title,
// dates from the related posts). Facts: title, dates, place, price and the
// link. A detail page also gives `details` (labelled facts, the organiser's text as AI rewrite
// input only, the og:image with the page's declared licence) — see extract/details.ts.

import { type EventFacts, canonicalUrl, cleanText, localDay, normalizeText, sha256 } from "../facts.ts";
import { priceFromText, sameSite } from "./common.ts";
import { closest, type El, elements, insideChrome, isChrome, parseHtml, plainText, signature, textOf, walk } from "./dom.ts";
import { findDates, findTime, type FoundDate, isStalePost, looksLikeNews, toIsoRange } from "./pldate.ts";
import { detailsFromText, type EventDetails, mergeDetails, ogImage, pageLicenseOf, SOURCE_TEXT_MAX } from "./details.ts";

export type HtmlEvent = EventFacts & {
  /** How the facts were confirmed; drives the parser-confidence part of quality. */
  evidence: { reader: "listing" | "detail"; confirmedByDetail: boolean; yearInferred: boolean; venueAssumed: boolean };
};

export type HtmlListing = { events: HtmlEvent[]; containerSignature: string | null; members: number };

const GENERIC_LINK = /^(wi[eę]cej|czytaj( wi[eę]cej| dalej)?|szczeg[oó][lł]y|zobacz|kup bilet|bilety|rezerwacja|zapisy|sprawd[zź]|more|read more|details|info|>>|»|→)$/i;
const VENUE_LABEL = /(?:miejsce|gdzie|lokalizacja|adres|miejsce wydarzenia|miejsce imprezy)\s*:\s*([^|]{3,160})/i;
const PRICE_LABEL = /(?:bilety?|cena|wst[eę]p|op[lł]ata|koszt)\s*:?\s*([^|]{2,120})/i;
const DATE_LABEL = /(?:data|termin|kiedy|data wydarzenia|data i godzina|data imprezy|dzie[nń])\s*:\s*([^|]{4,120})/i;
const TIME_LABEL = /(?:godzina|godz\.|pocz[aą]tek|rozpocz[eę]cie(?: wydarzenia)?|start)\s*:?\s*(\d{1,2}[:.]\d{2})/i;
const PUBLISHED_MARK = /(publikac|published|posted|entry-date|updated|modified|post-date|data-dodania|date-added|news-date|data_publikacji)/i;

const HIDDEN_CLASS = /\b(sr-only|screen-reader-text|visually-hidden|hidden-wcag|element-invisible|wcag-hidden|d-none)\b/i;
/** Other posts shown next to an article ("Może ci się spodobać również", previous/next post). */
const RELATED_BLOCK = /(?:^|[\s_-])(related(?:[-_]?(?:posts?|articles?|news|entries))?|yarpp[\w-]*|jp-relatedposts|similar-posts|podobne[\w-]*|polecane[\w-]*|zobacz-(?:tez|rowniez)|more-posts|post-navigation|posts-navigation|nav-links|navigation-post|prev-next[\w-]*)(?=$|[\s_-])/i;
/** Headings naming a site section, archive or listing, never one event. */
const SECTION_TITLE = /^(blog|aktualnosci|wydarzenia|news|newsy|wiadomosci|kalendarz|kalendarz wydarzen|kalendarz imprez|kalendarium|repertuar|archiwum|wpisy|artykuly|ogloszenia|komunikaty|imprezy|events?|koncerty|spektakle|program|zapowiedzi|informacje|nowosci|galeria|relacje|strona glowna|home|kategoria|category|tag|archiwa)$/;
const ENTRY_TITLE = /\b(entry-title|single-post-title|post-title|article-title|event-title|single-title|news-title)\b/i;
const PAGE_HEADER = /\b(page-header|page-title|archive-title|archive-header|section-title|banner-title|hero-title|breadcrumbs?)\b/i;

/** Removes publication-date, screen-reader-only and related-posts elements so their text is never read as event facts. */
function stripPublicationDates(root: El): void {
  for (const el of [...walk(root)]) {
    if (RELATED_BLOCK.test(`${el.attrs.class ?? ""} ${el.attrs.id ?? ""}`) || HIDDEN_CLASS.test(el.attrs.class ?? "") || el.attrs.hidden !== undefined || el.attrs["aria-hidden"] === "true" && !/\d/.test(plainText(el, 50)) && el.tag !== "a") {
      if (el.parent) el.parent.children = el.parent.children.filter(child => child !== el);
      continue;
    }
    const marker = `${el.attrs.class ?? ""} ${el.attrs.itemprop ?? ""} ${el.attrs["aria-label"] ?? ""} ${el.attrs.id ?? ""}`;
    if ((el.tag === "time" || /date|data/i.test(marker)) && PUBLISHED_MARK.test(marker)) {
      if (el.parent) el.parent.children = el.parent.children.filter(child => child !== el);
    }
  }
}

function mainContent(root: El): El {
  let best: El | null = null;
  for (const el of walk(root)) {
    const marker = `${el.tag} ${el.attrs.id ?? ""} ${el.attrs.class ?? ""} ${el.attrs.role ?? ""}`.toLowerCase();
    if (el.tag === "main" || el.attrs.role === "main" || /\b(content|tresc|main-content|site-content|entry-content|page-content|primary)\b/.test(marker)) {
      if (!insideChrome(el)) { best = el; if (el.tag === "main" || el.attrs.role === "main") return el; }
    }
  }
  return best ?? root;
}

/**
 * Publication date of an article page: a WordPress-style dated permalink (/2025/10/22/slug) or
 * the article:published_time meta. Null for undated pages (event pages, static pages).
 */
export function publicationDateOf(html: string, pageUrl: string): Date | null {
  try {
    const path = /\/(20\d{2})\/(0[1-9]|1[0-2])\/(0[1-9]|[12]\d|3[01])\//.exec(new URL(pageUrl).pathname);
    if (path) return new Date(Date.UTC(Number(path[1]), Number(path[2]) - 1, Number(path[3]), 12));
  } catch { /* bad URL */ }
  const meta = /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)/i.exec(html)?.[1]
    ?? /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']article:published_time["']/i.exec(html)?.[1];
  const at = meta ? Date.parse(meta) : NaN;
  return Number.isFinite(at) ? new Date(at) : null;
}

function isSectionTitle(text: string, pageUrl: string): boolean {
  const value = normalizeText(text);
  if (!value || SECTION_TITLE.test(value)) return true;
  try {
    // The heading repeats the URL's section ("/blog/2025/…" → "Blog"); a one-segment path is the page's own slug.
    const segments = new URL(pageUrl).pathname.split("/").filter(Boolean);
    const first = segments.length >= 2 ? segments[0] : null;
    if (first && normalizeText(decodeURIComponent(first).replace(/[-_]+/g, " ")) === value) return true;
  } catch { /* bad URL */ }
  return false;
}

/** og:title without the trailing site name ("Koncert – Filharmonia X" → "Koncert"). */
function ogTitleOf(html: string): string | null {
  const og = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i.exec(html)?.[1];
  if (!og) return null;
  let title = cleanText(og, 300) ?? "";
  const site = cleanText(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i.exec(html)?.[1] ?? "", 200);
  if (site) {
    const at = title.lastIndexOf(site);
    if (at > 0 && /[\s|–—»:-]+$/.test(title.slice(0, at)) && title.slice(at + site.length).trim() === "") title = title.slice(0, at).replace(/[\s|–—»:-]+$/, "");
  }
  return title || null;
}

/**
 * The element holding the event's title on a single page: the h1, unless it names the site
 * section (page header "Blog", "Aktualności", the URL's first segment) — then the post's own
 * entry title. Null when the page has only section headings.
 */
function titleElementOf(content: El, root: El, pageUrl: string): { el: El | null; generic: boolean } {
  // Inside the main content a heading may sit in a <header> (entry-header, page-header); outside it, chrome is skipped.
  const usable = (el: El) => plainText(el, 300).length >= 3 && !closest(el, node => node !== el && /^(nav|footer|aside|form)$/.test(node.tag));
  const h1 = [...walk(content)].find(el => el.tag === "h1" && usable(el)) ?? [...walk(root)].find(el => el.tag === "h1" && !insideChrome(el) && usable(el)) ?? null;
  // One entry title = a single post; several = an archive/category page, where none of them is the page's title.
  const entries = [...walk(content)].filter(el => /^h[1-3]$/.test(el.tag) && el !== h1 && ENTRY_TITLE.test(el.attrs.class ?? "") && usable(el));
  const entry = entries.length === 1 ? entries[0] : null;
  if (h1) {
    const text = plainText(h1, 300);
    const inHeader = Boolean(closest(h1, node => node !== content && PAGE_HEADER.test(`${node.attrs.class ?? ""} ${node.attrs.id ?? ""}`)));
    const generic = isSectionTitle(text, pageUrl) || (inHeader && entry !== null && normalizeText(plainText(entry, 300)) !== normalizeText(text));
    if (!generic) return { el: h1, generic: false };
    return { el: entry && !isSectionTitle(plainText(entry, 300), pageUrl) ? entry : null, generic: true };
  }
  return { el: entry && !isSectionTitle(plainText(entry, 300), pageUrl) ? entry : null, generic: false };
}

function linkOf(el: El, pageUrl: string): { href: string; text: string } | null {
  const anchors = el.tag === "a" ? [el] : [...walk(el)].filter(node => node.tag === "a");
  const base = new URL(pageUrl);
  let fallback: { href: string; text: string } | null = null;
  for (const anchor of anchors) {
    const raw = anchor.attrs.href;
    if (!raw || /^(#|javascript:|mailto:|tel:)/i.test(raw)) continue;
    let url: URL;
    try { url = new URL(raw, pageUrl); } catch { continue; }
    if (!sameSite(url, base) || /\.(jpg|jpeg|png|gif|webp|pdf|docx?|zip)$/i.test(url.pathname)) continue;
    url.hash = "";
    const text = plainText(anchor, 300);
    const candidate = { href: url.toString(), text };
    if (text && !GENERIC_LINK.test(text.trim())) return candidate;
    fallback ??= candidate;
  }
  return fallback;
}

function cleanTitle(value: string, dates: FoundDate[], source: string): string | null {
  let title = value;
  for (const date of dates) title = title.replace(source.slice(date.index, date.index + date.length), " ");
  title = title.replace(/\b(godz\.?|godzina)\s*\d{1,2}[:.]\d{2}\b/gi, " ").replace(/^\s*(więcej o wydarzeniu|wydarzenie)\s*:\s*/i, "")
    // Leftovers of "[12.12.2026 / 18.00]" once the date is gone: "[ / 18.00]", "( )".
    .replace(/[[(]\s*[/|,–-]?\s*(\d{1,2}[:.]\d{2}(\s*(i|,|-|–)\s*\d{1,2}[:.]\d{2})*)?\s*[\])]/g, " ")
    .replace(/^[\s|,;:/–—-]+|[\s|,;:/–—-]+$/g, "").replace(/\s+/g, " ").trim();
  // Markup that repeats the same title (desktop + mobile spans) reads as "X X".
  const words = title.split(" ");
  const half = words.length / 2;
  if (words.length >= 2 && words.length % 2 === 0 && words.slice(0, half).join(" ") === words.slice(half).join(" ")) title = words.slice(0, half).join(" ");
  if (title.length < 3 || title.length > 200 || !/[a-ząćęłńóśźż]{3}/i.test(title) || GENERIC_LINK.test(title)) return null;
  return cleanText(title, 200);
}

function titleOf(member: El, link: { href: string; text: string } | null): string | null {
  for (const el of walk(member)) {
    if (/^h[1-6]$/.test(el.tag)) { const text = plainText(el, 300); if (text.length >= 3) return text; }
  }
  for (const el of walk(member)) {
    if (/(title|tytul|name|nazwa|header|heading)/i.test(el.attrs.class ?? "") && !/(sub|date|data)/i.test(el.attrs.class ?? "")) {
      const text = plainText(el, 300); if (text.length >= 3) return text;
    }
  }
  if (link?.text && !GENERIC_LINK.test(link.text)) return link.text;
  for (const el of walk(member)) {
    if (el.tag === "strong" || el.tag === "b") { const text = plainText(el, 300); if (text.length >= 5) return text; }
  }
  return null;
}

function venueOf(member: El, text: string): string | null {
  const labelled = VENUE_LABEL.exec(text);
  if (labelled) return cleanText(labelled[1], 160);
  for (const el of walk(member)) {
    if (/\b(place|venue|location|miejsce|lokalizacja|localization|where)\b/i.test(el.attrs.class ?? "")) {
      const value = plainText(el, 200).replace(/^(miejsce|gdzie|lokalizacja)\s*:\s*/i, "");
      if (value.length >= 3 && !findDates(value).length) return cleanText(value, 160);
    }
  }
  return null;
}

function priceOf(text: string): Pick<EventFacts, "priceType" | "priceMin" | "priceMax"> {
  const labelled = PRICE_LABEL.exec(text);
  const price = priceFromText(labelled ? labelled[0] : text);
  // A bare amount somewhere in a card is too weak; require a price label or an explicit free entry.
  if (price.priceType === "paid" && !labelled) return { priceType: "unknown", priceMin: null, priceMax: null };
  return price;
}

function eventDates(text: string, now: Date, publishedAt: Date | null = null): FoundDate[] {
  return findDates(text, now, { publishedAt }).filter(date => !date.published);
}

function future(found: FoundDate, now: Date): boolean {
  const range = toIsoRange(found);
  const end = Date.parse(range.endAt ?? range.startAt) + (range.isAllDay && !range.endAt ? 86400_000 : 0);
  return end > now.getTime();
}

function buildFacts(input: {
  title: string; found: FoundDate; url: string; venue: string | null; city: string | null; price: Pick<EventFacts, "priceType" | "priceMin" | "priceMax">;
  reader: "listing" | "detail"; confirmedByDetail: boolean; venueAssumed: boolean; keywords?: string[];
}): HtmlEvent {
  const range = toIsoRange(input.found);
  const cancelled = /\b(odwo[lł]an[aey]|cancelled)\b/i.test(input.title);
  const postponed = /\b(prze[lł]o[zż]on[aey]|postponed)\b/i.test(input.title);
  return {
    externalId: `html:${sha256(`${canonicalUrl(input.url)}|${localDay(range.startAt)}|${normalizeText(input.title)}`).slice(0, 24)}`,
    title: input.title, startAt: range.startAt, endAt: range.endAt, isAllDay: range.isAllDay,
    venueName: input.venue, address: null, city: input.city, postalCode: null, latitude: null, longitude: null,
    ...input.price, currency: "PLN", url: input.url,
    status: cancelled ? "cancelled" : postponed ? "postponed" : "scheduled",
    organizerName: null, keywords: input.keywords ?? [], method: "html",
    evidence: { reader: input.reader, confirmedByDetail: input.confirmedByDetail, yearInferred: input.found.yearInferred, venueAssumed: input.venueAssumed }
  };
}

type Group = { parent: El; members: El[]; signature: string };

function repeatedGroups(root: El): Group[] {
  const groups: Group[] = [];
  for (const parent of [root, ...walk(root)]) {
    if (isChrome(parent)) continue;
    const children = elements(parent);
    if (children.length < 2) continue;
    const bySig = new Map<string, El[]>();
    for (const child of children) {
      if (["script", "style", "br", "hr", "img", "input", "option"].includes(child.tag)) continue;
      const sig = signature(child);
      bySig.set(sig, [...(bySig.get(sig) ?? []), child]);
    }
    for (const [sig, members] of bySig) if (members.length >= 2) groups.push({ parent, members, signature: sig });
  }
  return groups;
}

/**
 * Reads events from a listing page. A block qualifies when at least 2 of its repeated members
 * (and ≥60% of them) carry a future event date and a title. City comes from the source.
 */
export function extractHtmlListing(html: string, pageUrl: string, options: { now?: Date; city?: string | null; defaultVenue?: string | null } = {}): HtmlListing {
  const now = options.now ?? new Date();
  const root = parseHtml(html);
  stripPublicationDates(root);
  const content = mainContent(root);
  let best: { group: Group; items: HtmlEvent[]; dated: number } | null = null;
  for (const group of repeatedGroups(content)) {
    if (insideChrome(group.parent)) continue;
    const items: HtmlEvent[] = [];
    let dated = 0;
    for (const member of group.members) {
      const text = textOf(member, 4000);
      if (text.length > 3000 || looksLikeNews(text)) continue;
      const dates = eventDates(text, now);
      if (!dates.length) continue;
      dated += 1;
      const found = dates[0];
      if (!future(found, now)) continue;
      const link = linkOf(member, pageUrl);
      const rawTitle = titleOf(member, link);
      const title = rawTitle ? cleanTitle(rawTitle, findDates(rawTitle, now), rawTitle) : null;
      if (!title) continue;
      let venue = venueOf(member, text);
      let venueAssumed = false;
      if (!venue && options.defaultVenue) { venue = options.defaultVenue; venueAssumed = true; }
      items.push(buildFacts({ title, found, url: link?.href ?? pageUrl, venue, city: options.city ?? null, price: priceOf(text), reader: "listing", confirmedByDetail: false, venueAssumed }));
    }
    if (dated < 2 || dated / group.members.length < 0.6 || items.length < 2) continue;
    // Prefer the block with the most dated members; deeper (more specific) blocks win ties.
    if (!best || dated > best.dated || (dated === best.dated && items.length > best.items.length)) best = { group, items, dated };
  }
  if (!best) return { events: [], containerSignature: null, members: 0 };
  // Same event listed twice in one block (e.g. desktop + mobile markup).
  const seen = new Set<string>();
  const events = best.items.filter(item => !seen.has(item.externalId) && seen.add(item.externalId));
  return { events, containerSignature: `${signature(best.group.parent)} > ${best.group.signature}`, members: best.group.members.length };
}

/**
 * Reads one event from a single event page. Accepts the date only when it is labelled, given
 * in a non-publication <time>, written in the title, or is the only event date in the main text.
 */
export function extractHtmlDetail(html: string, pageUrl: string, options: { now?: Date; city?: string | null; defaultVenue?: string | null; expectedTitle?: string | null } = {}): HtmlEvent | null {
  const now = options.now ?? new Date();
  // An article published long ago is archive, whatever dates its text mentions.
  const publishedAt = publicationDateOf(html, pageUrl);
  if (isStalePost(publishedAt, now)) return null;
  const root = parseHtml(html);
  stripPublicationDates(root);
  const content = mainContent(root);
  const heading = titleElementOf(content, root, pageUrl);
  // A section heading ("Blog", "Kalendarz wydarzeń") without a single post title under it: a section or archive page.
  if (heading.generic && !heading.el) return null;
  const ogTitle = ogTitleOf(html);
  const siteName = normalizeText(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']+)/i.exec(html)?.[1] ?? "");
  const ogUsable = ogTitle && !isSectionTitle(ogTitle, pageUrl) && normalizeText(ogTitle) !== siteName ? ogTitle : null;
  const rawTitle = (heading.el ? plainText(heading.el, 300) : null) || options.expectedTitle || ogUsable;
  if (!rawTitle) return null;
  const dates = (value: string) => eventDates(value, now, publishedAt);
  // A title dated only in the past ("Koncert – 17 października 2025r.") is a report of a past event.
  const titleDates = dates(rawTitle);
  if (titleDates.length && !titleDates.some(date => future(date, now))) return null;
  // The event block: the title's nearest substantial ancestor, else the main content.
  let block: El = content;
  if (heading.el) {
    for (let node = heading.el.parent; node && node !== content.parent; node = node.parent) {
      if (plainText(node, 6000).length > 200) { block = node; break; }
    }
  }
  const text = textOf(block, 12000);
  if (looksLikeNews(text) && !DATE_LABEL.test(text)) return null;
  let found: FoundDate | null = null;
  const labelled = DATE_LABEL.exec(text);
  if (labelled) found = dates(labelled[1])[0] ?? null;
  if (!found) {
    for (const el of walk(block)) {
      if (el.tag !== "time") continue;
      const value = el.attrs.datetime ?? plainText(el, 100);
      const timeDates = dates(value.replace("T", " "));
      if (timeDates.length) { found = timeDates[0]; if (!found.time) { const t = findTime(plainText(el, 100)); if (t) found = { ...found, time: t }; } break; }
    }
  }
  if (!found) found = titleDates.find(date => future(date, now)) ?? null;
  if (!found) {
    const dates = eventDates(text, now, publishedAt).filter(date => future(date, now));
    const distinct = new Set(dates.map(date => `${date.start.y}-${date.start.m}-${date.start.d}|${date.end ? `${date.end.y}-${date.end.m}-${date.end.d}` : ""}`));
    if (distinct.size === 1) found = dates.find(date => date.time) ?? dates[0];
  }
  if (!found || !future(found, now)) return null;
  if (!found.time) {
    const time = TIME_LABEL.exec(text);
    if (time) { const t = findTime(`godz. ${time[1]}`); if (t) found = { ...found, time: t }; }
  }
  const title = cleanTitle(rawTitle, titleDates, rawTitle);
  if (!title || isSectionTitle(title, pageUrl)) return null;
  let venue = venueOf(block, text);
  let venueAssumed = false;
  if (!venue && options.defaultVenue) { venue = options.defaultVenue; venueAssumed = true; }
  const facts = buildFacts({ title, found, url: pageUrl, venue, city: options.city ?? null, price: priceOf(text), reader: "detail", confirmedByDetail: false, venueAssumed });
  return { ...facts, details: pageDetailsOf(html, pageUrl, block, text) };
}

/** Paragraph text of the event block: the organiser's description (AI rewrite input only). */
export function descriptionText(block: El): string | null {
  const parts: string[] = [];
  let total = 0;
  for (const el of walk(block)) {
    if (el.tag !== "p" && el.tag !== "li") continue;
    if (insideChrome(el)) continue;
    const text = plainText(el, 1500).replace(/\s+/g, " ").trim();
    if (text.length < 40 || parts.includes(text)) continue;
    parts.push(text);
    total += text.length;
    if (total > SOURCE_TEXT_MAX) break;
  }
  const joined = parts.join("\n").slice(0, SOURCE_TEXT_MAX).trim();
  return joined.length >= 80 ? joined : null;
}

/** Details from a single event page (labelled facts, description, og:image + page licence). */
export function pageDetailsOf(html: string, pageUrl: string, block: El, text: string): EventDetails {
  const license = pageLicenseOf(html);
  const image = ogImage(html, pageUrl);
  const details = mergeDetails(detailsFromText(text), {
    sourceText: descriptionText(block),
    images: image ? [license ? { ...image, license: license.license, licenseUrl: license.url } : image] : undefined,
    pageLicense: license?.license ?? null
  });
  return { ...details, pageRead: true };
}

/** True when a detail page confirms a listing item: same local day and a matching title. */
export function confirms(listing: HtmlEvent, detail: HtmlEvent | null): boolean {
  if (!detail) return false;
  if (localDay(listing.startAt) !== localDay(detail.startAt)) return false;
  const a = normalizeText(listing.title);
  const b = normalizeText(detail.title);
  return a === b || a.includes(b) || b.includes(a) || overlap(a, b) >= 0.6;
}

function overlap(a: string, b: string): number {
  const left = new Set(a.split(" ").filter(token => token.length > 2));
  const right = new Set(b.split(" ").filter(token => token.length > 2));
  if (!left.size || !right.size) return 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  return shared / Math.min(left.size, right.size);
}

/** Merges what a detail page adds (time, venue, price) into a listing item it confirmed. */
export function mergeConfirmed(listing: HtmlEvent, detail: HtmlEvent): HtmlEvent {
  const timed = listing.isAllDay && !detail.isAllDay;
  return {
    ...listing,
    startAt: timed ? detail.startAt : listing.startAt,
    endAt: listing.endAt ?? detail.endAt,
    isAllDay: listing.isAllDay && detail.isAllDay,
    venueName: listing.evidence.venueAssumed && detail.venueName && !detail.evidence.venueAssumed ? detail.venueName : listing.venueName ?? detail.venueName,
    priceType: listing.priceType === "unknown" ? detail.priceType : listing.priceType,
    priceMin: listing.priceType === "unknown" ? detail.priceMin : listing.priceMin,
    priceMax: listing.priceType === "unknown" ? detail.priceMax : listing.priceMax,
    status: detail.status !== "scheduled" ? detail.status : listing.status,
    details: mergeDetails(detail.details, listing.details),
    evidence: { ...listing.evidence, confirmedByDetail: true, venueAssumed: listing.evidence.venueAssumed && detail.evidence.venueAssumed }
  };
}

/** Details of any single event page, without requiring a date (enrichment of an already known event). */
export function eventPageDetails(html: string, pageUrl: string): EventDetails {
  const root = parseHtml(html);
  stripPublicationDates(root);
  const content = mainContent(root);
  const heading = titleElementOf(content, root, pageUrl).el;
  let block: El = content;
  if (heading) {
    for (let node = heading.parent; node && node !== content.parent; node = node.parent) {
      if (plainText(node, 6000).length > 200) { block = node; break; }
    }
  }
  return pageDetailsOf(html, pageUrl, block, textOf(block, 12000));
}
