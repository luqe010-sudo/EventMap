// Integration, Crawler and Extraction agents — all deterministic code.

import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Db } from "../db.ts";
import { nowIso } from "../db.ts";
import { eventDetailLinks, parseRss } from "../extract/discover.ts";
import { parseIcs } from "../extract/ics.ts";
import { embeddedRegisterCsv, MKIDN_CSV, ODKRYJ_KULTURE, parseOdkryjKulture } from "../extract/odkryj-kulture.ts";
import { type DomainQuirks, extractJsonLdEvents } from "../extract/jsonld.ts";
import { mergeDailySeries, unionSeries } from "../extract/series.ts";
import { confirms, eventPageDetails, extractHtmlDetail, extractHtmlListing, type HtmlEvent, mergeConfirmed } from "../extract/html.ts";
import { mergeDetails } from "../extract/details.ts";
import { parseTribe, tribeEndpoint } from "../extract/tribe.ts";
import { parseWpPosts, wpEventCategoryRoutes, wpEventTypeRoutes, wpHasTribe, type WpRoute } from "../extract/wordpress.ts";
import { type EventFacts, canonicalUrl, localDay, occurrenceFingerprint, sha256 } from "../facts.ts";
import { ensureOwnerPolicyDecision, htmlChannelAllowed, ownerPolicies, sourceContext } from "../owner-policy.ts";
import { pickWithExploration, priorityFromScore } from "../growth.ts";
import { type DefaultVenue, noteLinkedSite } from "./discovery.ts";
import { FetchRefused } from "../net/fetcher.ts";
import { exploreSites, foundChannel, mergeIntoProbe, readSitemap, type SiteFindings, sitemapEventUrls } from "../net/site-explorer.ts";
import { isArchiveDomain, isBlockedDomain } from "../legal/policy.ts";
import { looksLikeNetworkError, OFFLINE_RETRY_MS } from "../net/connectivity.ts";
import { getSource, type SourceRow, updateSource } from "../sources.ts";
import { bumpMetric, recall, remember, resolveIncidents } from "../store.ts";
import { type AgentContext, type AgentDefinition, DAY, DeferError, HOUR, PermanentError } from "./types.ts";

const MAX_DETAIL_PAGES_PER_CRAWL = 30;
const RAW_BODY_LIMIT = 2_000_000;

let fileQuirks: Record<string, DomainQuirks> | null = null;

export function quirksFor(db: Db, domain: string): DomainQuirks {
  if (!fileQuirks) {
    const path = fileURLToPath(new URL("../../data/domain-quirks.json", import.meta.url));
    fileQuirks = existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) as Record<string, DomainQuirks> : {};
  }
  return { ...(fileQuirks[domain] ?? {}), ...recall<DomainQuirks>(db, "quirks", domain, {}) };
}

export type Extraction = { events: EventFacts[]; detailLinks: string[]; skipped: number };
/** What the HTML readers may assume for the source: its city and (for a venue/institution) its own seat. */
export type ExtractOptions = { city?: string | null; defaultVenue?: string | null };

export function extractFromBody(integration: string, body: string, url: string, quirks: DomainQuirks, now: Date = new Date(), options: ExtractOptions = {}): Extraction {
  const future = (events: EventFacts[]) => mergeDailySeries(events.filter(event => Date.parse(event.startAt) > now.getTime())).slice(0, 500);
  if (integration === "wp_posts") {
    // The site's WordPress API lists event posts; each post page is read by the HTML detail reader.
    // Archive posts (published > STALE_POST_DAYS ago) are skipped before any page is fetched.
    return { events: [], detailLinks: parseWpPosts(body, url, { now }).map(post => post.link).slice(0, 40), skipped: 0 };
  }
  if (integration === MKIDN_CSV) {
    // National register (MKiDN "Odkryj kulturę"): the whole register in one CSV, no detail pages.
    const result = parseOdkryjKulture(body, ODKRYJ_KULTURE.pageUrl, now);
    return { events: result.events, detailLinks: [], skipped: result.skipped };
  }
  if (integration === "html") {
    const listing = extractHtmlListing(body, url, { now, city: options.city, defaultVenue: options.defaultVenue });
    const events = listing.events.filter(event => Date.parse(event.endAt ?? event.startAt) > now.getTime()).slice(0, 300);
    const page = canonicalUrl(url);
    // Every item with its own page is confirmed there (title + date must match).
    const detailLinks = [...new Set(events.map(event => event.url).filter(link => canonicalUrl(link) !== page))];
    return { events, detailLinks, skipped: listing.members - listing.events.length };
  }
  if (integration === "html_detail") {
    const structured = extractJsonLdEvents(body, url, quirks);
    if (structured.events.length) return { events: future(structured.events), detailLinks: [], skipped: structured.skipped };
    const detail = extractHtmlDetail(body, url, { now, city: options.city, defaultVenue: options.defaultVenue });
    return { events: detail ? [detail] : [], detailLinks: [], skipped: detail ? 0 : 1 };
  }
  if (integration === "json_api" || /^\s*\{[\s\S]{0,200}"events"\s*:/.test(body.slice(0, 400))) {
    const result = parseTribe(body);
    // The API paginates; the next page is followed like a detail link (same domain only).
    return { events: future(result.events), detailLinks: result.nextPage ? [result.nextPage] : [], skipped: result.skipped };
  }
  if (integration === "ics" || /^BEGIN:VCALENDAR/m.test(body.slice(0, 2000))) {
    const result = parseIcs(body, url);
    return { events: future(result.events), detailLinks: [], skipped: result.skipped + result.skippedRecurring };
  }
  if (integration === "rss" && /<(rss|feed)\b/i.test(body.slice(0, 5000))) {
    const items = parseRss(body, url);
    return { events: [], detailLinks: items.map(item => item.link), skipped: 0 };
  }
  const result = extractJsonLdEvents(body, url, quirks);
  return { events: future(result.events), detailLinks: result.events.length ? [] : eventDetailLinks(body, url), skipped: result.skipped };
}

/** Sitemap channel: event pages listed in the site's sitemap (parsed by Crawlee), read as schema.org detail pages. */
export async function extractSitemap(body: string, url: string, now: Date = new Date()): Promise<Extraction> {
  const { urls } = await readSitemap(body, url);
  return { events: [], detailLinks: sitemapEventUrls(urls, now, 120), skipped: 0 };
}

/** extractFromBody plus the channels whose parsers are asynchronous (sitemap). */
export async function extractAny(integration: string, body: string, url: string, quirks: DomainQuirks, now: Date = new Date(), options: ExtractOptions = {}): Promise<Extraction> {
  return integration === "sitemap" ? extractSitemap(body, url, now) : extractFromBody(integration, body, url, quirks, now, options);
}

/** Fixed-format registers read by a dedicated adapter instead of the channel search (by source domain). */
export const KNOWN_ADAPTERS: Record<string, { integration: string; feedUrl: string }> = {
  "gov.pl": { integration: MKIDN_CSV, feedUrl: ODKRYJ_KULTURE.pageUrl }
};

/**
 * What is kept of a fetched body: for the MKiDN register only its CSV (the page around it is large and
 * changes with every render), so the change check and the raw item see the data itself.
 */
export function rawBodyFor(integration: string, body: string): string {
  return integration === MKIDN_CSV ? embeddedRegisterCsv(body) ?? body : body;
}

export function storeRaw(db: Db, sourceId: number, url: string, contentType: string | null, body: string): number {
  const result = db.prepare("INSERT INTO raw_items (source_id, url, content_type, content_hash, bytes, body, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(sourceId, url, contentType, sha256(body), Buffer.byteLength(body), body.slice(0, RAW_BODY_LIMIT), nowIso());
  return Number(result.lastInsertRowid);
}

export function upsertCandidate(db: Db, source: SourceRow, observed: EventFacts, rawItemId: number | null, nowDate: Date = new Date()): { id: number; isNew: boolean; changed: boolean } {
  const now = nowIso(nowDate);
  const existing = db.prepare("SELECT id, facts, status, source_hash FROM candidates WHERE source_id = ? AND external_id = ?").get(source.id, observed.externalId) as { id: number; facts: string; status: string; source_hash: string | null } | undefined;
  // A merged series seen in parts (API pagination) keeps the union of its range.
  const facts = existing && observed.externalId.startsWith("series:") ? unionSeries(JSON.parse(existing.facts) as EventFacts, observed, nowDate) : observed;
  const factsJson = JSON.stringify(facts);
  const sourceHash = sha256(factsJson);
  const fingerprint = occurrenceFingerprint(facts.title, facts.city ?? source.city ?? "", facts.startAt);
  if (existing) {
    if (existing.source_hash === sourceHash) {
      db.prepare("UPDATE candidates SET last_seen_at = ? WHERE id = ?").run(now, existing.id);
      return { id: existing.id, isNew: false, changed: false };
    }
    db.prepare("UPDATE candidates SET facts = ?, source_hash = ?, fingerprint = ?, status = CASE WHEN status = 'retracted' THEN status ELSE 'extracted' END, last_seen_at = ?, updated_at = ? WHERE id = ?")
      .run(factsJson, sourceHash, fingerprint, now, now, existing.id);
    db.prepare("INSERT INTO provenance (candidate_id, source_id, raw_item_id, url, content_hash, legal_rule, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(existing.id, source.id, rawItemId, facts.url, sha256(factsJson), source.legal_rule, now);
    return { id: existing.id, isNew: false, changed: true };
  }
  const result = db.prepare(`INSERT INTO candidates (source_id, external_id, fingerprint, facts, source_hash, status, first_seen_at, last_seen_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'extracted', ?, ?, ?)`).run(source.id, facts.externalId, fingerprint, factsJson, sourceHash, now, now, now);
  const id = Number(result.lastInsertRowid);
  db.prepare("INSERT INTO provenance (candidate_id, source_id, raw_item_id, url, content_hash, legal_rule, observed_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, source.id, rawItemId, facts.url, sha256(factsJson), source.legal_rule, now);
  return { id, isNew: true, changed: true };
}

/** Candidates of an HTML source with their facts (to confirm listing items on their detail pages). */
function htmlCandidatesOf(db: Db, sourceId: number): Array<{ id: number; facts: HtmlEvent }> {
  return (db.prepare("SELECT id, facts FROM candidates WHERE source_id = ? AND status != 'retracted' AND json_extract(facts, '$.method') = 'html'").all(sourceId) as Array<{ id: number; facts: string }>)
    .map(row => ({ id: row.id, facts: JSON.parse(row.facts) as HtmlEvent }));
}

function requireUsable(ctx: AgentContext, id: number): SourceRow {
  const source = getSource(ctx.db, id);
  if (!source) throw new PermanentError("Źródło nie istnieje.");
  if (!["approved", "active", "failing"].includes(source.status)) throw new PermanentError(`Źródło ma status ${source.status}; pobieranie zablokowane.`);
  return source;
}

/** City and assumed venue for HTML readers of this source. */
export function extractOptionsFor(db: Db, source: SourceRow): ExtractOptions {
  const seed = recall<DefaultVenue | null>(db, "venue", String(source.id), null);
  return sourceContext(source, seed ? { name: seed.name, city: seed.city } : null);
}

/** Detail pages of HTML-family sources fall back to the HTML detail reader; structured sources stay JSON-LD only. */
export function detailModeFor(integration: string): "html_detail" | "jsonld" {
  return ["html", "wp_posts", "rss"].includes(integration) ? "html_detail" : "jsonld";
}

type Found = { integration: string; url: string; sample: number; note?: Record<string, unknown> };
const ACTIVATION_FETCH_BUDGET = 14;

/** WordPress: Tribe calendar API (structured), else event post types / event categories read page by page. */
async function findWordPressChannel(ctx: AgentContext, source: SourceRow, budget: { left: number }, htmlAllowed: boolean): Promise<Found | null> {
  const origin = new URL(source.url).origin;
  const get = async (url: string, accept = "application/json") => {
    if (budget.left <= 0) return null;
    budget.left -= 1;
    try { const response = await ctx.fetcher.get(url, { accept }); return response.ok ? response : null; }
    catch (error) { if (error instanceof FetchRefused && error.code === "robots") throw error; return null; }
  };
  const index = await get(`${origin}/wp-json/`);
  if (!index || !/^\s*\{/.test(index.body)) return null;
  if (wpHasTribe(index.body)) {
    const api = await get(tribeEndpoint(source.url));
    const events = api ? extractFromBody("json_api", api.body, api.url, quirksFor(ctx.db, source.domain), ctx.now()).events : [];
    if (events.length) return { integration: "json_api", url: tribeEndpoint(source.url), sample: events.length };
  }
  if (!htmlAllowed) return null;
  const routes: WpRoute[] = [];
  const types = await get(`${origin}/wp-json/wp/v2/types`);
  if (types) routes.push(...wpEventTypeRoutes(types.body, `${origin}/wp-json/`));
  const categories = await get(`${origin}/wp-json/wp/v2/categories?per_page=100&_fields=id,name,slug,count`);
  if (categories) routes.push(...wpEventCategoryRoutes(categories.body, `${origin}/wp-json/`));
  const options = extractOptionsFor(ctx.db, source);
  for (const route of routes.slice(0, 3)) {
    if (route.kind !== "posts") continue;
    const list = await get(route.url);
    const links = list ? parseWpPosts(list.body, source.url, { now: ctx.now() }).map(post => post.link) : [];
    let sample = 0;
    for (const link of links.slice(0, 4)) {
      const page = await get(link, "text/html");
      if (page && extractFromBody("html_detail", page.body, page.url, quirksFor(ctx.db, source.domain), ctx.now(), options).events.length) sample += 1;
      if (sample >= 2) break;
    }
    if (sample) return { integration: "wp_posts", url: route.url, sample, note: { route: route.label } };
  }
  return null;
}

/** Plain HTML: the listing page whose repeated block yields the most events, confirmed on their own pages. */
async function findHtmlListing(ctx: AgentContext, source: SourceRow, pages: string[], budget: { left: number }): Promise<Found | null> {
  const options = extractOptionsFor(ctx.db, source);
  const quirks = quirksFor(ctx.db, source.domain);
  let best: (Found & { score: number }) | null = null;
  for (const page of [...new Set(pages)].slice(0, 5)) {
    if (budget.left <= 1) break;
    budget.left -= 1;
    const response = await ctx.fetcher.get(page).catch(error => { if (error instanceof FetchRefused && error.code === "robots") throw error; return null; });
    if (!response?.ok) continue;
    const extraction = extractFromBody("html", response.body, response.url, quirks, ctx.now(), options);
    if (extraction.events.length < 2) continue;
    let tried = 0;
    let confirmed = 0;
    for (const event of extraction.events as HtmlEvent[]) {
      if (tried >= 3 || budget.left <= 0) break;
      if (canonicalUrl(event.url) === canonicalUrl(response.url)) continue;
      tried += 1;
      budget.left -= 1;
      const detail = await ctx.fetcher.get(event.url).catch(() => null);
      const read = detail?.ok ? extractFromBody("html_detail", detail.body, detail.url, quirks, ctx.now(), options).events[0] as HtmlEvent | undefined : undefined;
      if (read && confirms(event, read)) confirmed += 1;
    }
    // Items with their own pages must be confirmed by at least one of them; pages without links count half.
    if (tried && !confirmed) continue;
    const score = extraction.events.length * (tried ? confirmed / tried : 0.5);
    if (!best || score > best.score) best = { integration: "html", url: response.url, sample: extraction.events.length, score, note: { tried, confirmed } };
  }
  return best;
}

export const integrationAgent: AgentDefinition = {
  name: "integration",
  title: "Integration Agent",
  description: "Dobiera kanał integracji (ICS > schema.org JSON-LD > RSS), testuje ekstrakcję i aktywuje źródło z harmonogramem.",
  role: "worker",
  handlers: {
    async "integration.activate"(job, ctx) {
      const source = requireUsable(ctx, Number(job.payload.sourceId));
      const probe = recall<{ tribeApi?: string | null; icsFeeds: string[]; rssFeeds: string[]; listingPages: string[]; hasJsonLdEvents: boolean; sitemapFeed?: string | null; htmlListingPages?: string[] } | null>(ctx.db, "probe", String(source.id), null);
      const adapter = KNOWN_ADAPTERS[source.domain];
      if (adapter) {
        // A known register: its adapter or nothing (no channel search or HTML exploration of the whole portal).
        const response = await ctx.fetcher.get(adapter.feedUrl).catch(error => { if (error instanceof FetchRefused && error.code === "robots") throw error; return null; });
        const events = response?.ok ? extractFromBody(adapter.integration, rawBodyFor(adapter.integration, response.body), response.url, quirksFor(ctx.db, source.domain), ctx.now()).events : [];
        remember(ctx.db, "explored", String(source.id), EXPLORER_VERSION);
        if (!events.length) {
          updateSource(ctx.db, source.id, { status: "no_integration", last_error: `Adapter ${adapter.integration}: ${response ? `HTTP ${response.status}, ` : "brak odpowiedzi, "}0 wydarzeń w ${adapter.feedUrl}.` });
          return { activated: null, adapter: adapter.integration };
        }
        updateSource(ctx.db, source.id, { status: "active", integration_type: adapter.integration, feed_url: adapter.feedUrl, crawl_interval_ms: DAY, next_crawl_at: ctx.now().toISOString(), consecutive_failures: 0, last_error: null });
        remember(ctx.db, "extraction_methods", source.domain, { integration: adapter.integration, feedUrl: adapter.feedUrl, sampleEvents: events.length, at: ctx.now().toISOString() });
        bumpMetric(ctx.db, `integration_${adapter.integration}`);
        ctx.log("info", `Aktywowano ${source.domain} (${adapter.integration}), próbka ${events.length} wydarzeń.`);
        return { activated: adapter.integration, sample: events.length };
      }
      const channels: Array<{ type: string; url: string }> = [];
      if (probe?.tribeApi) channels.push({ type: "json_api", url: probe.tribeApi });
      for (const url of probe?.icsFeeds ?? []) channels.push({ type: "ics", url });
      if (probe?.hasJsonLdEvents) for (const url of probe.listingPages.length ? probe.listingPages : [source.url]) channels.push({ type: "jsonld", url });
      for (const url of probe?.listingPages ?? []) channels.push({ type: "jsonld", url });
      // Event sitemap found by the Crawlee explorer (event pages confirmed to carry schema.org Event).
      if (probe?.sitemapFeed) channels.push({ type: "sitemap", url: probe.sitemapFeed });
      for (const url of probe?.rssFeeds ?? []) channels.push({ type: "rss", url });
      const quirks = quirksFor(ctx.db, source.domain);
      const tried = new Set<string>();
      for (const channel of channels) {
        if (tried.has(channel.url)) continue;
        tried.add(channel.url);
        try {
          const response = await ctx.fetcher.get(channel.url);
          if (!response.ok) continue;
          let extraction = await extractAny(channel.type, response.body, response.url, quirks, ctx.now());
          if (!extraction.events.length && extraction.detailLinks.length) {
            for (const link of extraction.detailLinks.slice(0, 3)) {
              const detail = await ctx.fetcher.get(link).catch(() => null);
              if (detail?.ok) {
                const inner = extractFromBody("jsonld", detail.body, detail.url, quirks, ctx.now());
                if (inner.events.length) { extraction = { ...extraction, events: inner.events }; break; }
              }
            }
          }
          if (!extraction.events.length) continue;
          const integration = channel.type === "rss" ? "rss" : channel.type;
          updateSource(ctx.db, source.id, { status: "active", integration_type: integration, feed_url: channel.url, next_crawl_at: ctx.now().toISOString(), consecutive_failures: 0, last_error: null });
          remember(ctx.db, "extraction_methods", source.domain, { integration, feedUrl: channel.url, sampleEvents: extraction.events.length, at: ctx.now().toISOString() });
          ctx.log("info", `Aktywowano ${source.domain} (${integration}), próbka ${extraction.events.length} wydarzeń.`);
          return { activated: integration, sample: extraction.events.length };
        } catch (error) {
          if (error instanceof FetchRefused && error.code !== "robots") continue;
          if (error instanceof FetchRefused) { updateSource(ctx.db, source.id, { status: "blocked", legal_rule: "L2_robots", legal_basis: error.message }); return { blocked: "robots" }; }
          throw error;
        }
      }
      // No structured feed: WordPress API, then plain HTML listings (Event Engine 2.0).
      const htmlAllowed = htmlChannelAllowed(ctx.db, source);
      const budget = { left: ACTIVATION_FETCH_BUDGET };
      try {
        const found = await findWordPressChannel(ctx, source, budget, htmlAllowed)
          ?? (htmlAllowed ? await findHtmlListing(ctx, source, [...(probe?.htmlListingPages ?? []), ...(probe?.listingPages ?? []), source.url], budget) : null);
        if (found) {
          updateSource(ctx.db, source.id, { status: "active", integration_type: found.integration, feed_url: found.url, next_crawl_at: ctx.now().toISOString(), consecutive_failures: 0, last_error: null });
          remember(ctx.db, "extraction_methods", source.domain, { integration: found.integration, feedUrl: found.url, sampleEvents: found.sample, ...found.note, at: ctx.now().toISOString() });
          // HTML parsers start in a trial: their events are checked before the source may autopublish.
          if (found.integration === "html" || found.integration === "wp_posts") remember(ctx.db, "trial", String(source.id), { since: ctx.now().toISOString(), integration: found.integration });
          bumpMetric(ctx.db, `integration_${found.integration}`);
          ctx.log("info", `Aktywowano ${source.domain} (${found.integration}), próbka ${found.sample} wydarzeń.`);
          return { activated: found.integration, sample: found.sample, ...found.note };
        }
      } catch (error) {
        if (error instanceof FetchRefused && error.code === "robots") { updateSource(ctx.db, source.id, { status: "blocked", legal_rule: "L2_robots", legal_basis: error.message }); return { blocked: "robots" }; }
        throw error;
      }
      if (!htmlAllowed && source.legal_rule === "L5_organizer_own_channel") {
        ensureOwnerPolicyDecision(ctx.db, "html_l5");
        // Retried once the owner allows HTML for L5 (integration.reprocess skips L5 until then).
        ctx.db.prepare("DELETE FROM memory WHERE scope = 'reprocessed' AND key = ?").run(String(source.id));
        updateSource(ctx.db, source.id, { status: "no_integration", last_error: "Brak kanału strukturalnego; odczyt HTML dla reguły L5 czeka na decyzję właściciela." });
        return { activated: null, waiting: "owner_policy:html_l5" };
      }
      updateSource(ctx.db, source.id, { status: "no_integration", last_error: "Brak kanału z przyszłymi wydarzeniami (ICS/JSON-LD/RSS/WordPress/HTML)." });
      return { activated: null };
    },

    /**
     * Re-tries sources without integration after the extractor gained new channels. Highest
     * source opportunity first; bounded per run so crawling and publishing keep their share.
     */
    async "integration.reprocess"(job, ctx) {
      const limit = Math.min(400, Number(job.payload.limit ?? ctx.config.reprocessBatch));
      const version = EXTRACTOR_VERSION;
      // L5 sources wait for the owner's html_l5 policy; they are not retried in a loop meanwhile.
      const l5 = ownerPolicies(ctx.db).html_l5 ? 1 : 0;
      const pool = ctx.db.prepare(`SELECT s.id, s.opportunity_score FROM sources s
        WHERE s.status = 'no_integration' AND s.legal_rule IS NOT NULL AND s.legal_rule NOT LIKE 'L2%' AND s.domain NOT IN ('web.archive.org', 'archive.org')
          AND (s.legal_rule != 'L5_organizer_own_channel' OR ? = 1)
          AND NOT EXISTS (SELECT 1 FROM memory m WHERE m.scope = 'reprocessed' AND m.key = CAST(s.id AS TEXT) AND m.value = ?)
        ORDER BY s.priority ASC, s.id ASC LIMIT 2000`).all(l5, JSON.stringify(version)) as Array<{ id: number; opportunity_score: number | null }>;
      // Highest expected value first, with a share reserved for exploring the rest.
      const rows = pickWithExploration(pool, limit, row => row.opportunity_score);
      for (const row of rows) {
        remember(ctx.db, "reprocessed", String(row.id), version);
        updateSource(ctx.db, row.id, { status: "approved" });
        ctx.enqueue("integration.activate", { sourceId: row.id }, { dedupeKey: `activate:${row.id}`, priority: priorityFromScore(row.opportunity_score, 62, 82) });
      }
      return { queued: rows.length, version };
    }
  },
  schedules: [{ jobType: "integration.reprocess", everyMs: 30 * 60_000 }]
};

/** Bump when the site explorer learns new tricks, so explored sources get one fresh exploration. */
export const EXPLORER_VERSION = "2026-11-30.crawlee1";

/** Compact record of an exploration for the panel and diagnostics (URLs and counts only). */
export function explorationSummary(found: SiteFindings, at: Date): Record<string, unknown> {
  return {
    at: at.toISOString(), pages: found.pages, sitemapsRead: found.sitemapsRead, refused: found.refused, halted: found.halted,
    ics: found.icsFeeds.length, rss: found.rssFeeds.length, tribe: !!found.tribeApi,
    jsonLdPages: found.jsonLdPages.length, jsonLdDetailListings: found.jsonLdDetailListings.length, htmlListings: found.htmlListings.length,
    sitemap: found.sitemapFeed
  };
}

/** Bump when the extractor gains channels, so sources without integration get one fresh attempt. */
export const EXTRACTOR_VERSION = "2026-11-30.html1";

export const crawlerAgent: AgentDefinition = {
  name: "crawler",
  title: "Crawler",
  description: "Cyklicznie pobiera dozwolone kanały (warunkowe GET, limity na host, robots.txt), zapisuje surowe dane do ekstrakcji. Eksploruje strony źródeł bez kanału przez Crawlee (sitemapy, podstrony z wydarzeniami) — każde żądanie przez bezpieczny fetcher.",
  role: "worker",
  schedules: [{ jobType: "crawl.due", everyMs: 5 * 60_000 }, { jobType: "site.explore_due", everyMs: 10 * 60_000 }],
  handlers: {
    /** Picks sources without a channel for Crawlee exploration; highest opportunity first, 20% exploration share. */
    async "site.explore_due"(job, ctx) {
      const waiting = (ctx.db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'site.explore' AND status IN ('queued','running')").get() as { n: number }).n;
      if (waiting >= 2) return { skipped: "backlog", waiting };
      const batch = ctx.config.exploreBatchSize;
      const pool = ctx.db.prepare(`SELECT s.id, s.opportunity_score FROM sources s
        WHERE s.status = 'no_integration' AND s.legal_rule IS NOT NULL AND s.legal_rule NOT LIKE 'L2%'
          AND NOT EXISTS (SELECT 1 FROM memory m WHERE m.scope = 'explored' AND m.key = CAST(s.id AS TEXT) AND m.value = ?)
        ORDER BY s.priority ASC, s.id ASC LIMIT 2000`).all(JSON.stringify(EXPLORER_VERSION)) as Array<{ id: number; opportunity_score: number | null }>;
      const rows = pickWithExploration(pool, batch * Math.max(1, Number(job.payload.batches ?? 2)), row => row.opportunity_score);
      let queued = 0;
      for (let index = 0; index < rows.length; index += batch) {
        const ids = rows.slice(index, index + batch).map(row => row.id);
        if (ctx.enqueue("site.explore", { sourceIds: ids }, { dedupeKey: `explore:${ids.join(",")}`, priority: 75 })) queued += 1;
      }
      return { candidates: pool.length, batches: queued };
    },

    /**
     * One Crawlee run over a batch of sources: sitemaps (robots.txt Sitemap:, /sitemap.xml, WordPress),
     * listing pages two links deep, sampled event pages. Findings are merged into the source's probe
     * and integration.activate tries the channels again. Nothing of the pages is stored.
     */
    async "site.explore"(job, ctx) {
      const ids = (Array.isArray(job.payload.sourceIds) ? job.payload.sourceIds : [job.payload.sourceId]).map(Number).filter(Number.isFinite).slice(0, 40);
      const sources = ids.map(id => getSource(ctx.db, id)).filter((source): source is SourceRow => !!source
        && ["approved", "active", "failing", "no_integration"].includes(source.status)
        && !!source.legal_rule && !source.legal_rule.startsWith("L2") && !isBlockedDomain(source.domain) && !isArchiveDomain(source.domain));
      if (!sources.length) return { explored: 0 };
      const findings = await exploreSites(ctx.fetcher, sources.map(source => ({
        key: String(source.id), url: source.url, htmlAllowed: htmlChannelAllowed(ctx.db, source), ...extractOptionsFor(ctx.db, source)
      })), {
        now: ctx.now(), maxConcurrency: ctx.config.exploreConcurrency, maxRequestsPerSite: ctx.config.exploreMaxRequestsPerSite,
        sameDomainDelaySecs: Math.ceil(ctx.config.hostMinIntervalMs / 1000), timeoutMs: 6 * 60_000
      });
      const summary = { explored: sources.length, withChannel: 0, blocked: 0, pages: 0 };
      for (const source of sources) {
        const found = findings.get(String(source.id));
        if (!found) continue;
        summary.pages += found.pages + found.sitemapsRead;
        // Nothing fetched at all (network/VPN dropped mid-run): try this source again next time.
        if (!found.pages && !found.sitemapsRead && !found.robotsBlocked && !found.halted) continue;
        remember(ctx.db, "explored", String(source.id), EXPLORER_VERSION);
        remember(ctx.db, "exploration", String(source.id), explorationSummary(found, ctx.now()));
        if (found.robotsBlocked) {
          updateSource(ctx.db, source.id, { status: "blocked", legal_rule: "L2_robots", legal_basis: "robots.txt nie pozwala pobrać strony głównej (eksploracja)." });
          summary.blocked += 1;
          continue;
        }
        const probe = recall<(Record<string, unknown> & { icsFeeds?: string[]; rssFeeds?: string[]; listingPages?: string[]; hasJsonLdEvents?: boolean; tribeApi?: string | null }) | null>(ctx.db, "probe", String(source.id), null);
        remember(ctx.db, "probe", String(source.id), { ...mergeIntoProbe(probe, found), exploredAt: ctx.now().toISOString() });
        if (!foundChannel(found) || source.status !== "no_integration") continue;
        summary.withChannel += 1;
        updateSource(ctx.db, source.id, { status: "approved", last_error: null });
        ctx.enqueue("integration.activate", { sourceId: source.id }, { dedupeKey: `activate:${source.id}`, priority: priorityFromScore(source.opportunity_score, 60, 80) });
      }
      bumpMetric(ctx.db, "explore_sites", summary.explored);
      bumpMetric(ctx.db, "explore_pages", summary.pages);
      bumpMetric(ctx.db, "explore_found_channel", summary.withChannel);
      ctx.log("info", `Eksploracja Crawlee: ${summary.explored} źródeł, ${summary.pages} żądań, ${summary.withChannel} z kanałem do sprawdzenia.`);
      return summary;
    },

    async "crawl.due"(_job, ctx) {
      const due = ctx.db.prepare("SELECT id, opportunity_score FROM sources WHERE status IN ('active','failing') AND (next_crawl_at IS NULL OR next_crawl_at <= ?) ORDER BY priority ASC, next_crawl_at ASC LIMIT 200")
        .all(ctx.now().toISOString()) as Array<{ id: number; opportunity_score: number | null }>;
      let queued = 0;
      // Valuable sources are fetched first when the queue is busy; the host rate limits still apply to all.
      for (const row of due) if (ctx.enqueue("crawl.source", { sourceId: row.id }, { dedupeKey: `crawl:${row.id}`, priority: priorityFromScore(row.opportunity_score, 44, 58) })) queued += 1;
      return { due: due.length, queued };
    },

    async "crawl.source"(job, ctx) {
      const source = requireUsable(ctx, Number(job.payload.sourceId));
      if (!source.feed_url) throw new PermanentError("Brak feed_url.");
      const started = ctx.now();
      try {
        const response = await ctx.fetcher.get(source.feed_url, { etag: source.etag, lastModified: source.last_modified });
        const nextInterval = (factor: number) => Math.min(7 * DAY, Math.max(6 * HOUR, Math.round(source.crawl_interval_ms * factor)));
        if (response.notModified) {
          const interval = nextInterval(1.5);
          updateSource(ctx.db, source.id, { last_crawl_at: started.toISOString(), last_success_at: started.toISOString(), consecutive_failures: 0, crawl_interval_ms: interval, next_crawl_at: new Date(started.getTime() + interval).toISOString(), status: "active", last_error: null });
          bumpMetric(ctx.db, "crawl_not_modified");
          return { notModified: true };
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const body = rawBodyFor(source.integration_type, response.body);
        const hash = sha256(body);
        const unchanged = hash === source.content_hash;
        const interval = unchanged ? nextInterval(1.5) : nextInterval(0.75);
        updateSource(ctx.db, source.id, {
          last_crawl_at: started.toISOString(), last_success_at: started.toISOString(), consecutive_failures: 0, etag: response.etag,
          last_modified: response.lastModified, content_hash: hash, crawl_interval_ms: interval, next_crawl_at: new Date(started.getTime() + interval).toISOString(),
          status: "active", last_error: null
        });
        resolveIncidents(ctx.db, "source_failing", source.id);
        bumpMetric(ctx.db, "crawl_ok");
        if (unchanged) return { unchanged: true };
        const rawId = storeRaw(ctx.db, source.id, response.url, response.contentType, body);
        ctx.enqueue("extract.raw", { rawItemId: rawId, listing: true }, { priority: 40 });
        return { rawItemId: rawId, bytes: response.bytes };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (!(error instanceof FetchRefused) && looksLikeNetworkError(message) && ctx.services.networkUp && !(await ctx.services.networkUp())) {
          throw new DeferError(`Brak internetu na komputerze silnika (${message}); źródło bez kary.`, OFFLINE_RETRY_MS);
        }
        const failures = source.consecutive_failures + 1;
        updateSource(ctx.db, source.id, {
          last_crawl_at: started.toISOString(), consecutive_failures: failures, last_error: message.slice(0, 500),
          status: failures >= 3 ? "failing" : source.status, next_crawl_at: new Date(started.getTime() + Math.min(DAY, HOUR * 2 ** failures)).toISOString()
        });
        bumpMetric(ctx.db, "crawl_failed");
        if (error instanceof FetchRefused && error.code === "robots") {
          updateSource(ctx.db, source.id, { status: "blocked", legal_rule: "L2_robots", legal_basis: message });
          return { blocked: "robots" };
        }
        if (error instanceof FetchRefused) return { refused: error.code };
        return { failed: message };
      }
    },

    async "crawl.page"(job, ctx) {
      const source = requireUsable(ctx, Number(job.payload.sourceId));
      const url = String(job.payload.url);
      if (new URL(url).hostname.replace(/^www\./, "").split(".").slice(-2).join(".") !== source.domain.split(".").slice(-2).join(".")) throw new PermanentError("Strona spoza domeny źródła.");
      try {
        const response = await ctx.fetcher.get(url);
        ctx.db.prepare("INSERT INTO pages (url, source_id, last_fetched_at, content_hash) VALUES (?, ?, ?, ?) ON CONFLICT(url) DO UPDATE SET last_fetched_at = excluded.last_fetched_at, content_hash = excluded.content_hash")
          .run(url, source.id, nowIso(), response.ok ? sha256(response.body) : null);
        if (!response.ok) return { status: response.status };
        const rawId = storeRaw(ctx.db, source.id, response.url, response.contentType, response.body);
        ctx.enqueue("extract.raw", { rawItemId: rawId, listing: false, pageUrl: url }, { priority: 40 });
        return { rawItemId: rawId };
      } catch (error) {
        if (error instanceof FetchRefused) return { refused: error.code };
        throw error;
      }
    }
  }
};

export const extractionAgent: AgentDefinition = {
  name: "extraction",
  title: "Extraction Agent",
  description: "Wyodrębnia fakty (tytuł, termin, miejsce, cena, status) z ICS, schema.org i HTML oraz szczegóły (wykonawcy, wiek, czas trwania, opis organizatora jako dane do przeredagowania, grafiki z deklarowaną licencją).",
  role: "worker",
  handlers: {
    async "extract.raw"(job, ctx) {
      const raw = ctx.db.prepare("SELECT id, source_id, url, body FROM raw_items WHERE id = ?").get(Number(job.payload.rawItemId)) as { id: number; source_id: number; url: string; body: string } | undefined;
      if (!raw) throw new PermanentError("Brak surowego rekordu.");
      const source = getSource(ctx.db, raw.source_id);
      if (!source) throw new PermanentError("Źródło nie istnieje.");
      if (source.integration_type === "ai_html") {
        // Plain-HTML source read by the AI module (only when the owner enabled that task).
        ctx.db.prepare("UPDATE raw_items SET status = 'processed' WHERE id = ?").run(raw.id);
        ctx.enqueue("ai.extract_page", { rawItemId: raw.id }, { dedupeKey: `ai:page:${source.id}`, priority: 65 });
        return { ai: true };
      }
      const mode = job.payload.listing ? source.integration_type : detailModeFor(source.integration_type);
      const extraction = await extractAny(mode, raw.body, raw.url, quirksFor(ctx.db, source.domain), ctx.now(), extractOptionsFor(ctx.db, source));
      let fresh = 0;
      let changed = 0;
      let confirmedNow = 0;
      const htmlCandidates = source.integration_type === "html" ? htmlCandidatesOf(ctx.db, source.id) : [];
      // A single event's own page: its description, labelled facts and og:image complete the structured data.
      const onePage = !job.payload.listing && extraction.events.length === 1 && extraction.events[0].method !== "html" ? eventPageDetails(raw.body, raw.url) : null;
      let linked = 0;
      for (let facts of extraction.events) {
        if (onePage) facts = { ...facts, details: mergeDetails(facts.details, onePage) };
        for (const [url, kind, name] of [[facts.details?.organizerUrl, "organizer", facts.organizerName], [facts.details?.venueUrl, "venue", facts.venueName]] as const) {
          if (url && noteLinkedSite(ctx.db, { url, name: name ?? null, kind, from: { id: source.id, domain: source.domain }, eventKey: facts.externalId, city: facts.city })) linked += 1;
        }
        if (source.integration_type === "html") {
          const html = facts as HtmlEvent;
          if (job.payload.listing) {
            // A listing re-crawl keeps what the item's own page confirmed earlier (time, venue, price).
            const earlier = htmlCandidates.find(row => row.facts.externalId === html.externalId);
            if (earlier?.facts.evidence?.confirmedByDetail && localDay(earlier.facts.startAt) === localDay(html.startAt)) facts = mergeConfirmed(html, earlier.facts);
          } else if (html.evidence?.reader === "detail") {
            // A detail page of a listing item confirms it (same day, matching title) or is ignored.
            const page = canonicalUrl(String(job.payload.pageUrl ?? raw.url));
            const items = htmlCandidates.filter(row => canonicalUrl(row.facts.url) === page || canonicalUrl(row.facts.url) === canonicalUrl(raw.url));
            if (items.length) {
              const match = items.find(row => confirms(row.facts, html));
              if (!match) { bumpMetric(ctx.db, "html_detail_mismatch"); continue; }
              facts = mergeConfirmed(match.facts, html);
              confirmedNow += 1;
            }
          }
        }
        const result = upsertCandidate(ctx.db, source, facts, raw.id, ctx.now());
        if (result.isNew) fresh += 1;
        if (result.changed) { changed += 1; ctx.enqueue("geo.resolve", { candidateId: result.id }, { dedupeKey: `geo:${result.id}`, priority: 45 }); }
      }
      if (confirmedNow) bumpMetric(ctx.db, "html_confirmed", confirmedNow);
      if (linked) { bumpMetric(ctx.db, "sources_from_jsonld_links", linked); ctx.log("info", `Nowe źródła wskazane w danych schema.org ${source.domain}: ${linked}.`); }
      const apiPage = source.integration_type === "json_api";
      if ((job.payload.listing || apiPage) && extraction.detailLinks.length) {
        const recentCutoff = new Date(ctx.now().getTime() - 7 * DAY).toISOString();
        // Unconfirmed HTML items are re-checked on their own page after a day, confirmed ones weekly.
        const dayCutoff = new Date(ctx.now().getTime() - DAY).toISOString();
        const confirmedUrls = new Set(htmlCandidates.filter(row => row.facts.evidence?.confirmedByDetail).map(row => canonicalUrl(row.facts.url)));
        let queued = 0;
        for (const link of extraction.detailLinks) {
          if (queued >= MAX_DETAIL_PAGES_PER_CRAWL) break;
          const seen = ctx.db.prepare("SELECT last_fetched_at FROM pages WHERE url = ?").get(link) as { last_fetched_at: string } | undefined;
          const cutoff = source.integration_type === "html" && !confirmedUrls.has(canonicalUrl(link)) ? dayCutoff : recentCutoff;
          if (seen && seen.last_fetched_at > cutoff) continue;
          if (ctx.enqueue("crawl.page", { sourceId: source.id, url: link }, { dedupeKey: `page:${link}`, priority: 55 })) queued += 1;
        }
      }
      ctx.db.prepare("UPDATE raw_items SET status = 'processed' WHERE id = ?").run(raw.id);
      if (job.payload.listing) {
        const yieldNow = extraction.events.length + extraction.detailLinks.length;
        ctx.db.prepare("UPDATE sources SET last_yield = ?, best_yield = MAX(best_yield, ?), events_found_total = events_found_total + ? WHERE id = ?")
          .run(yieldNow, yieldNow, fresh, source.id);
      } else if (fresh) {
        ctx.db.prepare("UPDATE sources SET events_found_total = events_found_total + ? WHERE id = ?").run(fresh, source.id);
      }
      // Keep only the last 5 raw items per source as diagnostic fixtures; never drop one still waiting for extraction.
      ctx.db.prepare("DELETE FROM raw_items WHERE source_id = ? AND (status = 'processed' OR fetched_at < ?) AND id NOT IN (SELECT id FROM raw_items WHERE source_id = ? ORDER BY id DESC LIMIT 5)")
        .run(source.id, new Date(ctx.now().getTime() - 2 * DAY).toISOString(), source.id);
      bumpMetric(ctx.db, "events_extracted", fresh);
      bumpMetric(ctx.db, "events_changed", changed - fresh);
      return { events: extraction.events.length, fresh, changed, detailLinks: extraction.detailLinks.length };
    }
  }
};
