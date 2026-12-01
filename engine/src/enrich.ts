// Enrichment of a known event from its own page at the organiser (owner 2026-12-01: "podstrony
// są bardzo ubogie"). The page is read once (then every 14 days at most) through the Fetcher
// (robots.txt, per-host interval); details come from the page's schema.org Event that matches
// the title, else from the HTML event block. Details and image candidates are kept, and
// (2026-12-01) facts the page confirms for the same day — the start time of a date-only
// event, the venue that was assumed from the source's seat, a missing street, a listing item
// seen on its own page — so the unchanged quality rules can score the event again.

import { mergeDetails, type EventDetails } from "./extract/details.ts";
import { confirms, eventPageDetails, extractHtmlDetail, type HtmlEvent } from "./extract/html.ts";
import { extractJsonLdEvents } from "./extract/jsonld.ts";
import { canonicalUrl, type EventFacts, localDay, normalizeText, titleSimilarity } from "./facts.ts";
import { assessQuality, type QualityIssue } from "./quality.ts";

export const ENRICH_EVERY_MS = 14 * 24 * 3600_000;

function site(host: string): string {
  return host.replace(/^www\./, "").split(".").slice(-2).join(".");
}

/** The event's own page on the source's site — not its home page, not the listing we crawl. */
export function ownEventPage(url: string, source: { domain: string; url: string; feed_url: string | null }): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(parsed.protocol) || site(parsed.hostname) !== site(source.domain)) return false;
  if (parsed.pathname.replace(/\/+$/, "") === "") return false;
  const page = canonicalUrl(url);
  for (const other of [source.url, source.feed_url]) {
    if (!other) continue;
    try { if (canonicalUrl(other) === page) return false; } catch { /* ignore */ }
  }
  return !/\.(ics|xml|json|pdf|jpe?g|png|webp|docx?)$/i.test(parsed.pathname);
}

/** Details of the event from its page: the matching schema.org Event first, then the HTML block. */
export function readEventPage(html: string, pageUrl: string, facts: Pick<EventFacts, "title">): EventDetails {
  const structured = extractJsonLdEvents(html, pageUrl).events;
  const match = structured.find(event => titleSimilarity(event.title, facts.title) >= 0.6) ?? (structured.length === 1 ? structured[0] : null);
  return { ...mergeDetails(match?.details, eventPageDetails(html, pageUrl)), pageRead: true };
}

type Evidence = { reader?: "listing" | "detail"; confirmedByDetail?: boolean; yearInferred?: boolean; venueAssumed?: boolean };
type PageFacts = EventFacts & { evidence?: Evidence };

function localClock(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

function sameVenue(a: string | null, b: string | null): boolean {
  if (!a || !b) return false;
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (x.length < 3 || y.length < 3) return false;
  return x === y || x.includes(y) || y.includes(x) || titleSimilarity(a, b) >= 0.6;
}

/**
 * Facts the event's own page confirms for the same local day: the page's schema.org Event with a
 * matching title, else (plain HTML sources) the page's event block that confirms the listing item.
 * Only fills gaps — never moves the date, never replaces a stated venue, never invents a place:
 * - a start time for a date-only event;
 * - an assumed venue (the source's seat) when the page names the same venue itself;
 * - a missing street of the same venue; a missing price;
 * - "confirmed by detail" for an HTML listing item.
 */
export function confirmFromEventPage<T extends PageFacts>(facts: T, html: string, pageUrl: string, now: Date): { facts: T; confirmed: string[] } {
  const day = localDay(facts.startAt);
  const structured = extractJsonLdEvents(html, pageUrl).events.filter(event => localDay(event.startAt) === day && event.status === "scheduled");
  let page: PageFacts | null = structured.find(event => titleSimilarity(event.title, facts.title) >= 0.6) ?? null;
  let htmlConfirmed = false;
  if (!page && facts.method === "html" && facts.evidence) {
    const detail = extractHtmlDetail(html, pageUrl, { now, city: facts.city, expectedTitle: facts.title });
    if (detail && confirms(facts as unknown as HtmlEvent, detail) && detail.status === "scheduled") { page = detail; htmlConfirmed = true; }
  } else if (page && facts.method === "html") htmlConfirmed = true;
  if (!page) return { facts, confirmed: [] };
  const next: T = { ...facts, ...(facts.evidence ? { evidence: { ...facts.evidence } } : {}) };
  const confirmed: string[] = [];
  if (htmlConfirmed && next.evidence?.reader === "listing" && !next.evidence.confirmedByDetail) { next.evidence.confirmedByDetail = true; confirmed.push("event"); }
  // "00:00" is how many pages write "no time given" (seen live 2026-12-01): never a start time.
  if (next.isAllDay && !page.isAllDay && localClock(page.startAt) !== "00:00") {
    next.startAt = page.startAt;
    next.isAllDay = false;
    const pageEnd = page.endAt && Date.parse(page.endAt) > Date.parse(page.startAt) ? page.endAt : null;
    if (!next.endAt || Date.parse(next.endAt) <= Date.parse(next.startAt)) next.endAt = pageEnd;
    confirmed.push("time");
  }
  const pageVenueAssumed = Boolean(page.venueAssumed || page.evidence?.venueAssumed);
  const venueStated = Boolean(page.venueName) && !pageVenueAssumed && sameVenue(page.venueName, next.venueName);
  if ((next.venueAssumed || next.evidence?.venueAssumed) && venueStated) {
    next.venueAssumed = false;
    if (next.evidence) next.evidence.venueAssumed = false;
    confirmed.push("venue");
  }
  if (!next.address && page.address && venueStated && (!page.city || !next.city || normalizeText(page.city) === normalizeText(next.city))) {
    next.address = page.address;
    confirmed.push("address");
  }
  if (next.priceType === "unknown" && page.priceType !== "unknown") {
    next.priceType = page.priceType;
    next.priceMin = page.priceMin;
    next.priceMax = page.priceMax;
    confirmed.push("price");
  }
  return { facts: next, confirmed };
}

/**
 * The quality score again after the page confirmed facts, with the same rules and the category
 * evidence recorded at the first check. Null when the event would now fail (e.g. it has started):
 * the stored score is kept and the regular checks deal with it.
 */
export function rescoreAfterConfirmation(facts: EventFacts, previous: QualityIssue[], context: { cityId: string | null; categorySlug: string | null; sourceKind: string | null; now: Date }): { score: number; issues: QualityIssue[] } | null {
  const codes = new Set(previous.map(issue => issue.code));
  const result = assessQuality(facts, {
    cityId: context.cityId, categorySlug: context.categorySlug, sourceKind: context.sourceKind, now: context.now,
    categoryFromAi: codes.has("category_ai"),
    categoryFromFallback: codes.has("category_default") ? "strong" : codes.has("category_default_weak") ? "weak" : false
  });
  return result.issues.some(issue => issue.blocking) ? null : result;
}

const slots = new Map<string, number>();

/**
 * Reserves a place for one enrichment request to a host. Returns how long the caller would wait;
 * the job is deferred instead of holding a worker slot while the Fetcher sleeps. Enrichment takes
 * every third interval of a host, so crawling the same site keeps its pace.
 */
export function reserveHostSlot(host: string, now: number, intervalMs: number): number {
  const key = site(host);
  const slot = Math.max(now, slots.get(key) ?? 0);
  const wait = slot - now;
  if (wait <= 20_000) slots.set(key, slot + 3 * intervalMs);
  return wait;
}
