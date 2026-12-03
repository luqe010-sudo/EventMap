// Publication lead time (owner request 2026-12-03): an event that is over before Google can index
// its page brings no search traffic, only costs (detail page read, AI text, a slot in the daily
// cap). A new event is therefore published only when it ends at least `minLeadDays` from now —
// unless a listing page it will appear on (the city page, or category + city with its time
// variants) already shows up in Google, which Search Console impressions prove. Then the event
// is useful on a page people already find.

import type { Db } from "./db.ts";
import type { EventFacts } from "./facts.ts";
import { getMeta, setMeta } from "./store.ts";

/** Category + city time pages (app/[category]/[city]/[event]). */
const TIME_PAGES = ["dzis", "weekend", "ten-tydzien"];
/** City discovery pages that list all upcoming events of the city by time (lib/discovery-themes.ts). */
const CITY_TIME_THEMES = ["dzis", "jutro", "weekend", "nastepny-weekend", "w-okolicy"];
/** Indexed-page data older than this is ignored (the exception then simply does not apply). */
export const INDEXED_PAGES_MAX_AGE_MS = 14 * 86400_000;

export type IndexedPages = { fetchedAt: string; site: string; days: number; paths: string[] };

/** Same mapping as `toPluralCategorySlug` in lib/slugs.ts (public URLs use the plural form). */
export function pluralCategorySlug(slug: string): string {
  const s = slug.trim().toLowerCase();
  const plural: Record<string, string> = { koncert: "koncerty", festyn: "festyny", "dożynki": "dozynki", rodzina: "rodzinne", festiwal: "festiwale", kabaret: "kabarety" };
  return plural[s] ?? s;
}

/** Normalised path for comparison: lowercase, no query, no trailing slash. */
export function normalizePath(pathOrUrl: string): string {
  let path = pathOrUrl.trim();
  try { if (/^https?:\/\//i.test(path)) path = new URL(path).pathname; } catch { /* keep as is */ }
  path = path.split(/[?#]/)[0].toLowerCase().replace(/\/+$/, "");
  return path.startsWith("/") ? path : `/${path}`;
}

/** Public listing pages the event will be shown on, most specific first. */
export function listingPathsFor(citySlug: string | null, categorySlug: string | null): string[] {
  if (!citySlug) return [];
  const city = citySlug.toLowerCase();
  const paths: string[] = [];
  if (categorySlug) {
    const category = pluralCategorySlug(categorySlug);
    paths.push(`/${category}/${city}`, ...TIME_PAGES.map(page => `/${category}/${city}/${page}`));
  }
  paths.push(`/${city}`, ...CITY_TIME_THEMES.map(theme => `/${city}/${theme}`));
  return paths;
}

/** When the event is over: its end, or the end of its day for an all-day event without one. */
export function eventEndsAt(facts: Pick<EventFacts, "startAt" | "endAt" | "isAllDay">): number {
  const end = facts.endAt ? Date.parse(facts.endAt) : NaN;
  if (Number.isFinite(end)) return end;
  const start = Date.parse(facts.startAt);
  return facts.isAllDay ? start + 86400_000 : start;
}

export type LeadDecision =
  | { publish: true; reason: "off" | "lead" | "indexed_listing"; page?: string; endsInDays: number }
  | { publish: false; reason: "short_lead"; endsInDays: number; minLeadDays: number; checkedPages: string[]; indexedData: boolean };

export function leadDecision(input: {
  facts: Pick<EventFacts, "startAt" | "endAt" | "isAllDay">; now: Date; minLeadDays: number;
  citySlug: string | null; categorySlug: string | null; indexed: ReadonlySet<string> | null;
}): LeadDecision {
  const endsInDays = Math.round(((eventEndsAt(input.facts) - input.now.getTime()) / 86400_000) * 10) / 10;
  if (input.minLeadDays <= 0) return { publish: true, reason: "off", endsInDays };
  if (endsInDays >= input.minLeadDays) return { publish: true, reason: "lead", endsInDays };
  const pages = listingPathsFor(input.citySlug, input.categorySlug);
  const page = input.indexed ? pages.find(path => input.indexed!.has(path)) : undefined;
  if (page) return { publish: true, reason: "indexed_listing", page, endsInDays };
  return { publish: false, reason: "short_lead", endsInDays, minLeadDays: input.minLeadDays, checkedPages: pages, indexedData: input.indexed !== null };
}

export function storeIndexedPages(db: Db, data: IndexedPages): void {
  setMeta(db, "gsc_indexed_pages", JSON.stringify({ ...data, paths: [...new Set(data.paths.map(normalizePath))].sort() }));
}

export function readIndexedPages(db: Db): IndexedPages | null {
  try {
    const parsed = JSON.parse(getMeta(db, "gsc_indexed_pages") ?? "null") as IndexedPages | null;
    return parsed && Array.isArray(parsed.paths) && typeof parsed.fetchedAt === "string" ? parsed : null;
  } catch {
    return null;
  }
}

/** Paths with Search Console impressions, or null when there is no fresh data (exception unavailable). */
export function indexedPathSet(db: Db, now: Date): Set<string> | null {
  const data = readIndexedPages(db);
  if (!data || now.getTime() - Date.parse(data.fetchedAt) > INDEXED_PAGES_MAX_AGE_MS) return null;
  return new Set(data.paths);
}
