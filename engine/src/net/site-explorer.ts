// Site Explorer — Crawlee (Apache-2.0, https://crawlee.dev) as the crawl orchestrator.
//
// What Crawlee does here: one in-memory request queue for many sites at once, URL
// de-duplication, autoscaled concurrency across hosts, `sameDomainDelaySecs` so a slot
// waiting for one host serves another, crawl depth / request caps and sitemap parsing
// (sitemap index, <lastmod>). One run explores a batch of sources in parallel.
//
// What Crawlee never does here (legal policy, docs/event-engine/legal-policy.md):
// - it never opens a connection itself: every request — pages AND sitemaps — goes through
//   the engine's own Fetcher (robots.txt, per-host interval and Crawl-delay, anti-SSRF,
//   size/time caps, no retries around 401/403/429/CAPTCHA). `sendRequest`, got-scraping,
//   proxies, session pools, browser fingerprints and headless browsers are not used;
// - it stores nothing on disk (MemoryStorage, persistStorage=false) and keeps no page
//   content: the result is URLs and counts only (channels to try), facts are read later
//   by the existing extractors;
// - it only follows links on the source's own site, and only to a small depth.
// A site that answers with 401/403/429/CAPTCHA is left alone for the rest of the run.

import { BasicCrawler, Configuration, log as crawleeLog, LogLevel } from "@crawlee/basic";
import { MemoryStorage } from "@crawlee/memory-storage";
import { parseSitemap } from "@crawlee/utils";
import { eventDetailLinks, probeSite } from "../extract/discover.ts";
import { sameSite } from "../extract/common.ts";
import { extractHtmlListing } from "../extract/html.ts";
import { extractJsonLdEvents } from "../extract/jsonld.ts";
import { type Fetcher, FetchRefused } from "./fetcher.ts";

crawleeLog.setLevel(LogLevel.OFF);

export type ExploreSite = {
  /** Caller's id for the site (the source id). */
  key: string;
  url: string;
  /** Plain-HTML listings are only analysed where the legal rule allows the HTML channel. */
  htmlAllowed: boolean;
  city?: string | null;
  defaultVenue?: string | null;
};

export type ExploreOptions = {
  now?: Date;
  /** Pages + sitemaps fetched per site (default 18). */
  maxRequestsPerSite?: number;
  /** Link depth from the home page (default 2). */
  maxDepth?: number;
  /** Parallel requests across all sites (default 4); one host is still served one request at a time. */
  maxConcurrency?: number;
  /** Minimum gap between two requests to one host, seconds (default 5; the Fetcher enforces it too). */
  sameDomainDelaySecs?: number;
  /** Whole run stops after this many ms (default 8 min); unfinished sites keep what was found. */
  timeoutMs?: number;
};

export type SiteFindings = {
  key: string;
  pages: number;
  sitemapsRead: number;
  refused: Record<string, number>;
  /** robots.txt disallows the home page: the source must be blocked (L2_robots). */
  robotsBlocked: boolean;
  /** 401/403/429/CAPTCHA seen: exploration of the site was stopped. */
  halted: string | null;
  title: string | null;
  icsFeeds: string[];
  rssFeeds: string[];
  tribeApi: string | null;
  /** Pages carrying schema.org Event (count of future events read on the page itself). */
  jsonLdPages: Array<{ url: string; events: number }>;
  /** Listing pages whose event links lead to detail pages with schema.org Event. */
  jsonLdDetailListings: string[];
  /** Plain-HTML listing pages with ≥2 future events (only when htmlAllowed). */
  htmlListings: Array<{ url: string; events: number }>;
  /** Other same-site pages that look like event listings. */
  listingPages: string[];
  /** Sitemap whose event URLs were confirmed to carry schema.org Event on their pages. */
  sitemapFeed: { url: string; eventUrls: number; confirmed: number } | null;
};

type Kind = "page" | "detail" | "sitemap";
type UserData = { site: string; kind: Kind; depth: number; listing?: string; sitemap?: string };
/** jsonLd: null until fetched; waiters are detail probes (sitemap/listing) answered by this visit. */
type Visit = { jsonLd: boolean | null; waiters: UserData[] };

/** Event-like URL paths in sitemaps (Polish and English slugs, WordPress event post types). */
export const SITEMAP_EVENT_PATH = /(wydarzen|wydarzeni|imprez|repertuar|spektakl|koncert|kalendar|seans|afisz|wystaw|festiwal|tribe[_-]events|\bevents?\b|\/event[s]?[-_/])/i;
const SITEMAP_NOT_EVENT = /(\/(tag|category|kategoria|author|autor|page|strona)\/|[?&](page|paged)=|\.(jpe?g|png|gif|webp|pdf|docx?|zip)$)/i;
const MAX_SITEMAP_AGE_DAYS = 180;

export type SitemapEntry = { url: string; lastmod: string | null };

/**
 * Parses a sitemap (urlset or sitemapindex) with Crawlee's parser, from content the Fetcher
 * already downloaded. maxDepth 0: nested sitemaps are only reported, never fetched by Crawlee.
 */
export async function readSitemap(xml: string, sitemapUrl: string): Promise<{ urls: SitemapEntry[]; nested: string[] }> {
  const urls: SitemapEntry[] = [];
  const nested: string[] = [];
  let base: URL;
  try { base = new URL(sitemapUrl); } catch { return { urls, nested }; }
  const sameSiteUrl = (raw: string) => { try { const url = new URL(raw); return /^https?:$/.test(url.protocol) && sameSite(url, base) ? url.toString() : null; } catch { return null; } };
  for await (const item of parseSitemap([{ type: "raw", content: xml.slice(0, 5_000_000) }], undefined, { emitNestedSitemaps: true, maxDepth: 0, reportNetworkErrors: false })) {
    const loc = sameSiteUrl(item.loc);
    if (!loc) continue;
    if (item.originSitemapUrl === null) { if (nested.length < 200) nested.push(loc); continue; }
    if (urls.length >= 50_000) break;
    const lastmod = "lastmod" in item && item.lastmod instanceof Date && !Number.isNaN(item.lastmod.getTime()) ? item.lastmod.toISOString() : null;
    urls.push({ url: loc, lastmod });
  }
  return { urls, nested };
}

/** Event pages from a sitemap: event-like path, not a listing/tag page, changed in the last 180 days; newest first. */
export function sitemapEventUrls(entries: SitemapEntry[], now: Date = new Date(), limit = 200): string[] {
  const cutoff = now.getTime() - MAX_SITEMAP_AGE_DAYS * 86_400_000;
  return entries
    .filter(entry => {
      const path = new URL(entry.url).pathname;
      return SITEMAP_EVENT_PATH.test(path) && !SITEMAP_NOT_EVENT.test(entry.url) && path.split("/").filter(Boolean).length >= 2
        && (!entry.lastmod || Date.parse(entry.lastmod) >= cutoff);
    })
    .sort((a, b) => (b.lastmod ?? "").localeCompare(a.lastmod ?? ""))
    .slice(0, limit)
    .map(entry => entry.url);
}

function emptyFindings(key: string): SiteFindings {
  return { key, pages: 0, sitemapsRead: 0, refused: {}, robotsBlocked: false, halted: null, title: null, icsFeeds: [], rssFeeds: [], tribeApi: null, jsonLdPages: [], jsonLdDetailListings: [], htmlListings: [], listingPages: [], sitemapFeed: null };
}

const pushUnique = (list: string[], ...values: string[]) => { for (const value of values) if (!list.includes(value)) list.push(value); };

/**
 * Explores a batch of sites in one Crawlee run and reports, per site, which integration
 * channels exist (feeds, schema.org pages, HTML listings, event sitemaps). Never throws for
 * a single site's failure.
 */
export async function exploreSites(fetcher: Fetcher, sites: ExploreSite[], options: ExploreOptions = {}): Promise<Map<string, SiteFindings>> {
  const now = options.now ?? new Date();
  const perSite = Math.max(3, options.maxRequestsPerSite ?? 18);
  const maxDepth = Math.max(0, options.maxDepth ?? 2);
  const findings = new Map<string, SiteFindings>();
  const budget = new Map<string, number>();
  const bySite = new Map<string, ExploreSite>();
  const sitemapState = new Map<string, { eventUrls: number; probes: number; confirmed: number; nestedFollowed: number }>();
  const detailProbes = new Map<string, number>();
  const seen = new Map<string, Map<string, Visit>>();
  for (const site of sites) { findings.set(site.key, emptyFindings(site.key)); budget.set(site.key, perSite); bySite.set(site.key, site); seen.set(site.key, new Map()); }

  /** A detail page with schema.org Event confirms the sitemap or listing that pointed at it. */
  const credit = (found: SiteFindings, from: UserData) => {
    if (from.sitemap) {
      const state = sitemapState.get(from.site);
      if (state) {
        state.confirmed += 1;
        if (!found.sitemapFeed || found.sitemapFeed.confirmed < state.confirmed) found.sitemapFeed = { url: from.sitemap, eventUrls: state.eventUrls, confirmed: state.confirmed };
      }
    }
    if (from.listing) pushUnique(found.jsonLdDetailListings, from.listing);
  };

  const future = (iso: string | null | undefined) => !!iso && Date.parse(iso) > now.getTime();

  // Isolated, in-memory storage per run: concurrent runs never share a queue, nothing is written to disk.
  const config = new Configuration({ persistStorage: false, storageClient: new MemoryStorage({ persistStorage: false, writeMetadata: false }) });

  const crawler = new BasicCrawler({
    maxConcurrency: Math.max(1, options.maxConcurrency ?? 4),
    minConcurrency: 1,
    maxRequestRetries: 1,
    maxRequestsPerCrawl: sites.length * perSite + sites.length,
    requestHandlerTimeoutSecs: 180,
    sameDomainDelaySecs: options.sameDomainDelaySecs ?? 5,
    useSessionPool: false,
    retryOnBlocked: false,
    statusMessageLoggingInterval: 3600,
    async requestHandler({ request, addRequests }) {
      const data = request.userData as UserData;
      const found = findings.get(data.site);
      const site = bySite.get(data.site);
      if (!found || !site || found.halted || found.robotsBlocked) return;

      const enqueue = async (kind: Kind, urls: string[], extra: Partial<UserData> = {}) => {
        const base = new URL(site.url);
        const fresh: Array<{ url: string; uniqueKey: string; userData: UserData }> = [];
        const visits = seen.get(data.site) as Map<string, Visit>;
        for (const raw of urls) {
          let url: URL;
          try { url = new URL(raw); } catch { continue; }
          if (!sameSite(url, base)) continue;
          url.hash = "";
          const href = url.toString();
          const wanted: UserData = { site: data.site, kind, depth: data.depth + 1, ...extra };
          // One visit per URL: a sitemap and a listing may point at the same event page; both get the answer.
          const visit = visits.get(href);
          if (visit) {
            if (kind === "detail") { if (visit.jsonLd === null) visit.waiters.push(wanted); else if (visit.jsonLd) credit(found, wanted); }
            continue;
          }
          const left = budget.get(data.site) ?? 0;
          if (left <= 0) break;
          budget.set(data.site, left - 1);
          visits.set(href, { jsonLd: null, waiters: kind === "detail" ? [wanted] : [] });
          fresh.push({ url: href, uniqueKey: `${data.site}|${href}`, userData: wanted });
        }
        if (fresh.length) await addRequests(fresh);
      };

      let response;
      try {
        response = await fetcher.get(request.url, data.kind === "sitemap" ? { accept: "application/xml,text/xml;q=0.9,*/*;q=0.5" } : {});
      } catch (error) {
        if (!(error instanceof FetchRefused)) throw error; // network error: Crawlee retries once
        found.refused[error.code] = (found.refused[error.code] ?? 0) + 1;
        if (error.code === "robots" && data.kind === "page" && data.depth === 0) found.robotsBlocked = true;
        if (["access_denied", "captcha", "rate_limited", "blocked_address"].includes(error.code)) found.halted = error.code;
        return;
      }
      if (!response.ok || response.notModified) return;

      if (data.kind === "sitemap") {
        found.sitemapsRead += 1;
        if (!/<(urlset|sitemapindex)\b/i.test(response.body.slice(0, 5000))) return;
        const { urls, nested } = await readSitemap(response.body, response.url);
        const state = sitemapState.get(data.site) ?? { eventUrls: 0, probes: 0, confirmed: 0, nestedFollowed: 0 };
        sitemapState.set(data.site, state);
        // Sitemap index: follow at most 3 child sitemaps, event-like names first.
        const children = nested.filter(url => SITEMAP_EVENT_PATH.test(url)).slice(0, Math.max(0, 3 - state.nestedFollowed));
        state.nestedFollowed += children.length;
        await enqueue("sitemap", children, { depth: data.depth });
        const events = sitemapEventUrls(urls, now);
        if (events.length > state.eventUrls) state.eventUrls = events.length;
        if (events.length && state.probes < 3) {
          const sample = events.slice(0, 3 - state.probes);
          state.probes += sample.length;
          await enqueue("detail", sample, { sitemap: response.url });
        }
        return;
      }

      const body = response.body;
      if (/^BEGIN:VCALENDAR/m.test(body.slice(0, 2000))) { pushUnique(found.icsFeeds, response.url); return; }
      if (!/<html|<body|<div/i.test(body.slice(0, 20000))) return;
      found.pages += 1;
      const jsonLd = extractJsonLdEvents(body, response.url, {}).events.filter(event => future(event.endAt ?? event.startAt));
      const visit = seen.get(data.site)?.get(request.url);
      if (visit) {
        visit.jsonLd = jsonLd.length > 0;
        if (visit.jsonLd) for (const waiter of visit.waiters) credit(found, waiter);
        visit.waiters = [];
      }
      if (data.kind === "detail") return;

      const probe = probeSite(body, response.url);
      if (data.depth === 0) found.title ??= probe.title;
      pushUnique(found.icsFeeds, ...probe.icsFeeds);
      pushUnique(found.rssFeeds, ...probe.rssFeeds);
      found.tribeApi ??= probe.tribeApi;
      if (jsonLd.length) found.jsonLdPages.push({ url: response.url, events: jsonLd.length });
      let htmlEvents = 0;
      if (site.htmlAllowed && !jsonLd.length) {
        htmlEvents = extractHtmlListing(body, response.url, { now, city: site.city, defaultVenue: site.defaultVenue }).events.filter(event => future(event.endAt ?? event.startAt)).length;
        if (htmlEvents >= 2) found.htmlListings.push({ url: response.url, events: htmlEvents });
      }
      if (data.depth > 0) pushUnique(found.listingPages, response.url);
      if (data.depth < maxDepth) await enqueue("page", probe.listingPages.slice(0, 6));
      // Listing without JSON-LD on the page itself: sample two event pages for schema.org Event.
      if (data.depth > 0 && !jsonLd.length && !htmlEvents) {
        const probes = detailProbes.get(data.site) ?? 0;
        if (probes < 4) {
          const links = eventDetailLinks(body, response.url, 2);
          detailProbes.set(data.site, probes + links.length);
          await enqueue("detail", links, { listing: response.url });
        }
      }
    },
    failedRequestHandler({ request }, error) {
      const data = request.userData as UserData;
      const found = findings.get(data.site);
      if (found) found.refused.network = (found.refused.network ?? 0) + 1;
      void error;
    }
  }, config);

  const initial: Array<{ url: string; uniqueKey: string; userData: UserData }> = [];
  for (const site of sites) {
    let origin: string;
    try { origin = new URL(site.url).origin; } catch { continue; }
    initial.push({ url: site.url, uniqueKey: `${site.key}|${site.url}`, userData: { site: site.key, kind: "page", depth: 0 } });
    seen.get(site.key)?.set(site.url, { jsonLd: null, waiters: [] });
    let announced: string[] = [];
    try { announced = await fetcher.robotsSitemaps?.(site.url) ?? []; }
    catch (error) {
      const found = findings.get(site.key);
      if (found && error instanceof FetchRefused) { found.refused[error.code] = 1; if (error.code === "blocked_address") found.halted = error.code; }
    }
    const sitemaps = [...new Set([...announced.filter(url => { try { return sameSite(new URL(url), new URL(site.url)); } catch { return false; } }), `${origin}/sitemap.xml`, `${origin}/wp-sitemap.xml`])]
      .filter(url => !/\.gz($|\?)/i.test(url)).slice(0, 3);
    for (const url of sitemaps) {
      initial.push({ url, uniqueKey: `${site.key}|${url}`, userData: { site: site.key, kind: "sitemap", depth: 0 } });
      seen.get(site.key)?.set(url, { jsonLd: null, waiters: [] });
    }
    budget.set(site.key, perSite - 1 - sitemaps.length);
  }
  if (!initial.length) return findings;

  const timer = setTimeout(() => crawler.stop("Limit czasu eksploracji."), options.timeoutMs ?? 8 * 60_000);
  try { await crawler.run(initial); }
  finally { clearTimeout(timer); await crawler.teardown().catch(() => undefined); }
  for (const found of findings.values()) {
    found.jsonLdPages.sort((a, b) => b.events - a.events);
    found.htmlListings.sort((a, b) => b.events - a.events);
  }
  return findings;
}

/** True when the exploration found anything `integration.activate` can try. */
export function foundChannel(found: SiteFindings): boolean {
  return found.icsFeeds.length > 0 || found.rssFeeds.length > 0 || !!found.tribeApi || found.jsonLdPages.some(page => page.events >= 2)
    || found.jsonLdDetailListings.length > 0 || !!found.sitemapFeed?.confirmed || found.htmlListings.length > 0;
}

/**
 * Turns findings into the probe shape `integration.activate` reads (channels in its order of
 * preference). Existing probe data is kept; exploration only adds what it found.
 */
export function mergeIntoProbe<T extends { icsFeeds?: string[]; rssFeeds?: string[]; listingPages?: string[]; hasJsonLdEvents?: boolean; tribeApi?: string | null }>(probe: T | null, found: SiteFindings): T & { icsFeeds: string[]; rssFeeds: string[]; listingPages: string[]; hasJsonLdEvents: boolean; tribeApi: string | null; sitemapFeed: string | null; htmlListingPages: string[] } {
  const listing: string[] = [];
  // A page with one schema.org Event is an event page, not a listing: it must never become the channel.
  const single = new Set(found.jsonLdPages.filter(page => page.events < 2).map(page => page.url));
  pushUnique(listing, ...found.jsonLdPages.filter(page => page.events >= 2).map(page => page.url), ...found.jsonLdDetailListings);
  const structured = listing.length > 0 || Boolean(found.sitemapFeed?.confirmed);
  pushUnique(listing, ...(probe?.listingPages ?? []), ...found.htmlListings.map(page => page.url), ...found.listingPages.filter(url => !single.has(url)));
  const ics = [...(probe?.icsFeeds ?? [])];
  pushUnique(ics, ...found.icsFeeds);
  const rss = [...(probe?.rssFeeds ?? [])];
  pushUnique(rss, ...found.rssFeeds);
  return {
    ...(probe ?? {} as T),
    icsFeeds: ics.slice(0, 8),
    rssFeeds: rss.slice(0, 8),
    listingPages: listing.slice(0, 12),
    hasJsonLdEvents: Boolean(probe?.hasJsonLdEvents) || structured,
    tribeApi: probe?.tribeApi ?? found.tribeApi,
    sitemapFeed: found.sitemapFeed && found.sitemapFeed.confirmed > 0 ? found.sitemapFeed.url : null,
    htmlListingPages: found.htmlListings.map(page => page.url).slice(0, 5)
  };
}
