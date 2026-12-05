// Geolocation, Quality, Content and Publisher agents.

import { aiTaskEnabled, describeMayUseAi, rewriteMayUseAi } from "../ai/settings.ts";
import { rewriteKey } from "../ai/tasks.ts";
import { confirmFromEventPage, ENRICH_EVERY_MS, ownEventPage, readEventPage, rescoreAfterConfirmation, reserveHostSlot } from "../enrich.ts";
import { mergeDetails } from "../extract/details.ts";
import { chooseImage, type EventImage, imageUrlWithCredit } from "../media.ts";
import { FetchRefused } from "../net/fetcher.ts";
import { chooseOpenverseImage, dropImagePick, isOpenverseImage, MISS_RETRY_MS, openverseBlocked, type OpenversePick, recordImagePick } from "../openverse.ts";
import { eventGoesLive, sourcesReadyForAutopublish } from "../autopublish.ts";
import { factsForWriter, SOURCE_NOTE, writeDescriptions } from "../content.ts";
import { type Db, json, nowIso } from "../db.ts";
import { classifyEventForDiscovery } from "../event-classification.ts";
import { ENGINE_TAG_RULES_VERSION, suggestTags } from "../event-tags.ts";
import { type EventFacts, normalizeText, sha256 } from "../facts.ts";
import { assignableCategorySlugs, resolveAssignableCategory } from "../category-taxonomy.ts";
import { assessQuality, classifyCategory, type EventRef, fallbackCategory, fallbackStrength, inPoland, isCollapsedStart, isSameEvent, type QualityIssue } from "../quality.ts";
import { getSource, updateSource } from "../sources.ts";
import { ensureOwnerPolicyDecision, ownerPolicies, sourceContext } from "../owner-policy.ts";
import { findVenue, rememberVenue, streetFromVenue, syncCityLocations } from "../venues.ts";
import { eventOpportunity, eventWeights, priorityFromScore } from "../growth.ts";
import { eventEndsAt, indexedPathSet, type LeadDecision, leadDecision, readIndexedPages, storeIndexedPages } from "../lead-time.ts";
import { type PublicationTier, publicationTier, type TierDecision, tierNote } from "../tiers.ts";
import { fetchPagesWithImpressions } from "../gsc.ts";
import type { Catalog } from "../supabase.ts";
import type { EngineConfig } from "../config.ts";
import type { DefaultVenue } from "./discovery.ts";
import { audit, bumpMetric, metricsForDay, recall, remember, warsawDay } from "../store.ts";
import { CITY_DAILY_CAP, CITY_MIN_WAITING_EVENTS, citySlug, pickCity, plausibleCityName, type VerifiedCity } from "../cities.ts";
import { addEventTags, addTagsToOwnedEvents, archiveOwnedEvent, insertCity, insertEvent, matchCity, promoteOwnedEvent, sameDayEvents, setOwnedEventImage, updateOwnedEvent } from "../supabase.ts";
import { type AgentContext, type AgentDefinition, DAY, DeferError, HOUR, type JobHandler, PermanentError } from "./types.ts";

type CandidateRow = {
  id: number; source_id: number; external_id: string; fingerprint: string; facts: string; status: string; quality_score: number | null;
  category_slug: string | null; city_id: string | null; city_name: string | null; voivodeship: string | null; short_description: string | null;
  description: string | null; supabase_event_id: string | null; supabase_updated_at: string | null; last_seen_at: string;
  image: string | null; enriched_at: string | null; quality_issues: string | null; tier: string | null; tags?: string | null;
};

/**
 * Openverse step for one candidate (openverse.ts): the pick or the miss is stored in image_picks;
 * applied only in mode "on". Errors are logged, never thrown: a photo never blocks an event.
 */
async function pickOpenverseImage(ctx: AgentContext, row: CandidateRow, facts: EventFacts): Promise<OpenversePick> {
  try {
    const pick = await chooseOpenverseImage(ctx, {
      candidateId: row.id, facts, city: row.city_name, cityId: row.city_id, categorySlug: row.category_slug, tags: json<string[] | null>(row.tags ?? null, null)
    });
    // Refusals of the moment (cooldown, daily cap, error) are not remembered as a miss.
    if (pick.image || ["venue", "theme", "no_theme", "no_results", "no_free_photo"].includes(pick.reason)) {
      recordImagePick(ctx.db, { candidateId: row.id, pick, cityId: row.city_id, startAt: facts.startAt, applied: Boolean(pick.image) && ctx.config.openverse.mode === "on", now: ctx.now() });
    }
    if (pick.image) bumpMetric(ctx.db, `openverse_${ctx.config.openverse.mode === "on" ? "applied" : "preview"}_${pick.reason}`);
    return pick;
  } catch (error) {
    if (!(error instanceof FetchRefused)) ctx.log("warn", `Openverse: dobór zdjęcia nieudany (${facts.title}): ${error instanceof Error ? error.message : String(error)}`);
    return { image: null, reason: "error", query: null };
  }
}

/**
 * True when this event's exact start is shared by most of the source's current titles — the reader
 * took one date (page date, today, a heading) for every entry. Duplicates and retracted rows do not count.
 */
export function startCollapsed(db: Db, sourceId: number, facts: EventFacts, now: Date): boolean {
  const rows = db.prepare(`SELECT json_extract(facts, '$.title') AS title, json_extract(facts, '$.startAt') AS startAt FROM candidates
    WHERE source_id = ? AND status NOT IN ('duplicate', 'retracted') AND COALESCE(json_extract(facts, '$.endAt'), json_extract(facts, '$.startAt')) >= ?`)
    .all(sourceId, now.toISOString()) as Array<{ title: string | null; startAt: string | null }>;
  const titles = new Set<string>();
  const sameStart = new Set<string>([normalizeText(facts.title)]);
  titles.add(normalizeText(facts.title));
  for (const row of rows) {
    if (!row.title) continue;
    const key = normalizeText(row.title);
    titles.add(key);
    if (row.startAt === facts.startAt) sameStart.add(key);
  }
  return isCollapsedStart(sameStart.size, titles.size);
}

function loadCandidate(db: Db, id: number): { row: CandidateRow; facts: EventFacts } {
  const row = db.prepare("SELECT * FROM candidates WHERE id = ?").get(id) as unknown as CandidateRow | undefined;
  if (!row) throw new PermanentError("Kandydat nie istnieje.");
  return { row, facts: json<EventFacts>(row.facts, null as unknown as EventFacts) };
}

function setCandidate(db: Db, id: number, patch: Record<string, string | number | null>): void {
  const keys = Object.keys(patch);
  db.prepare(`UPDATE candidates SET ${keys.map(key => `${key} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...keys.map(key => patch[key]), nowIso(), id);
}

/** Engine hashtags for a candidate (event-tags.ts): slugs present in the tags table and their ids. */
export function candidateTags(facts: EventFacts, categorySlug: string | null, catalog: Catalog | null): { slugs: string[]; ids: string[] } {
  const tags = catalog?.tags ?? new Map<string, string>();
  const slugs = suggestTags({ title: facts.title, keywords: facts.keywords, startAt: facts.startAt, details: facts.details, categorySlug }, new Set(tags.keys()));
  return { slugs, ids: slugs.map(slug => tags.get(slug)).filter((id): id is string => Boolean(id)) };
}

/** Candidates whose Supabase record needs the current engine tags (written or backfilled). */
const TAG_BACKFILL_BATCH = 100;
const TAG_BACKFILL_PER_RUN = 500;

function localTime(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}

/** Event Opportunity Score for one candidate (stored next to the quality score, never mixed with it). */
export function scoreCandidate(db: Db, id: number, now: Date): number | null {
  const row = db.prepare("SELECT facts, fingerprint, category_slug, city_name, voivodeship, source_id FROM candidates WHERE id = ?").get(id) as { facts: string; fingerprint: string; category_slug: string | null; city_name: string | null; voivodeship: string | null; source_id: number } | undefined;
  if (!row) return null;
  const facts = json<EventFacts | null>(row.facts, null);
  if (!facts) return null;
  const otherSources = (db.prepare("SELECT COUNT(DISTINCT source_id) AS n FROM candidates WHERE fingerprint = ? AND source_id != ?").get(row.fingerprint, row.source_id) as { n: number }).n;
  const inventory = recall<{ cities: Record<string, number> } | null>(db, "growth", "city_inventory", null);
  const shares = recall<{ regions: Record<string, Record<string, number>> } | null>(db, "growth", "category_shares", null);
  const detail = eventOpportunity({
    facts, category: row.category_slug, city: row.city_name, now, otherSources,
    cityInventory: inventory ? inventory.cities[normalizeText(row.city_name ?? "")] ?? 0 : null,
    categoryShareInRegion: shares && row.voivodeship && row.category_slug ? shares.regions[row.voivodeship]?.[row.category_slug] ?? null : null
  }, eventWeights(db));
  db.prepare("UPDATE candidates SET opportunity_score = ?, opportunity_detail = ? WHERE id = ?").run(detail.score, JSON.stringify(detail), id);
  return detail.score;
}

/** Lead-time rule for a new event (lead-time.ts): ends far enough ahead, or lands on a page Google already shows. */
function leadFor(db: Db, config: EngineConfig, catalog: Catalog, input: { facts: EventFacts; cityId: string | null; categorySlug: string | null; now: Date }): LeadDecision {
  const city = input.cityId ? catalog.cities.find(item => item.id === input.cityId) ?? null : null;
  return leadDecision({
    facts: input.facts, now: input.now, minLeadDays: config.publishMinLeadDays,
    citySlug: city?.slug ?? null, categorySlug: input.categorySlug, indexed: indexedPathSet(db, input.now)
  });
}

function holdForShortLead(db: Db, id: number, decision: Extract<LeadDecision, { publish: false }>, patch: Record<string, string | number | null> = {}): void {
  const message = `Kończy się za ${decision.endsInDays} dni (< ${decision.minLeadDays}) — Google nie zdąży zaindeksować strony; ` +
    (decision.indexedData ? `żadna ze stron ${decision.checkedPages.join(", ") || "(brak miasta)"} nie ma wyświetleń w Search Console.` : "brak danych z Search Console.");
  setCandidate(db, id, { ...patch, status: "short_lead", lead_note: message });
  bumpMetric(db, "short_lead");
}

/** Publication tier of a candidate from its stored facts, issues, EOS and image (tiers.ts); stored with its reasons. */
export function tierCandidate(db: Db, config: EngineConfig, id: number): TierDecision | null {
  const row = db.prepare("SELECT facts, fingerprint, source_id, category_slug, city_name, opportunity_score, quality_issues, image FROM candidates WHERE id = ?").get(id) as
    { facts: string; fingerprint: string; source_id: number; category_slug: string | null; city_name: string | null; opportunity_score: number | null; quality_issues: string | null; image: string | null } | undefined;
  const facts = row ? json<EventFacts | null>(row.facts, null) : null;
  if (!row || !facts) return null;
  const otherSources = (db.prepare("SELECT COUNT(DISTINCT source_id) AS n FROM candidates WHERE fingerprint = ? AND source_id != ?").get(row.fingerprint, row.source_id) as { n: number }).n;
  const decision = publicationTier({
    facts, categorySlug: row.category_slug, cityName: row.city_name, opportunityScore: row.opportunity_score, otherSources,
    issues: json<QualityIssue[]>(row.quality_issues, []).filter(issue => !issue.blocking), imageOrigin: json<EventImage | null>(row.image, null)?.origin ?? null
  }, config.tiers);
  db.prepare("UPDATE candidates SET tier = ?, tier_note = ? WHERE id = ?").run(decision.tier, tierNote(decision), id);
  return decision;
}

/** Tier C: kept in SQLite until the source fills the gaps (facts change → extracted again); never written to Supabase. */
function holdForTier(db: Db, id: number): void {
  setCandidate(db, id, { status: "tier_hold" });
  bumpMetric(db, "tier_hold");
}

/** Queue priority by tier: A first, then the business score (lower runs first). */
function tierPriority(tier: PublicationTier | string | null, score: number | null, low: number, high: number): number {
  return tier === "A" ? low - 8 : priorityFromScore(score, low, high);
}

/** Share of the daily cap kept for tier A: B events stop earlier, so A events are never queued behind them. */
export const TIER_A_CAP_RESERVE = 0.1;

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

const MAX_KM_FROM_CITY = 35;

export const geoAgent: AgentDefinition = {
  name: "geo",
  title: "Geolocation Agent",
  description: "Dopasowuje miasto, korzysta z lokalnej bazy zweryfikowanych obiektów i lokalizacji serwisu, geokoduje tylko nowe miejsca (Nominatim, 1 req/s, cache); bez pewnej pinezki publikuje bez współrzędnych, nigdy w środku miasta.",
  role: "worker",
  schedules: [{ jobType: "geo.reprocess_stuck", everyMs: 6 * HOUR }],
  handlers: {
    async "geo.resolve"(job, ctx) {
      const loaded = loadCandidate(ctx.db, Number(job.payload.candidateId));
      const row = loaded.row;
      let facts = loaded.facts;
      if (row.status === "retracted") return { skipped: "retracted" };
      const source = getSource(ctx.db, row.source_id);
      const venue = recall<DefaultVenue | null>(ctx.db, "venue", String(row.source_id), null);
      if (venue && !facts.venueName && !facts.address) {
        // Single-venue source (verified in curated history) whose markup omits the location.
        facts = { ...facts, venueName: venue.name, address: venue.address, city: facts.city ?? venue.city, latitude: venue.latitude, longitude: venue.longitude };
      }
      if (!facts.venueName && !facts.address && source && ["venue", "institution"].includes(source.kind) && source.name) {
        // A venue or institution's own calendar without a place: its seat, flagged (penalised, so moderation decides).
        facts = { ...facts, venueName: source.name, venueAssumed: true };
      }
      let catalog = await ctx.services.catalog();
      if (!catalog) throw new DeferError("Brak dostępu do katalogu miast (Supabase).", HOUR);
      // A city written as a postal code, a county or nothing at all falls back to the source's own place.
      const sourcePlace = source ? sourceContext(source, venue ? { name: venue.name, city: venue.city } : null).city : null;
      const usable = (name: string | null | undefined) => name && !/\d{2}-\d{3}|^\d|\b(powiat|województwo|gmina)\b/i.test(name) ? name.replace(/\s*\(.*\)\s*$/, "").trim() : null;
      const cityName = usable(facts.city) ?? usable(source?.city) ?? sourcePlace;
      // A national register names the voivodeship per event; a local source's own voivodeship otherwise.
      const region = facts.voivodeship ?? source?.voivodeship ?? null;
      let city = matchCity(catalog, cityName, region);
      if (!city && cityName) {
        // A city added by the publisher after this process loaded its catalog.
        const added = recall<string | null>(ctx.db, "cities_added", normalizeText(cityName), null);
        if (added && Date.parse(added) > catalog.loadedAt) {
          catalog = await ctx.services.catalog({ fresh: true }) ?? catalog;
          city = matchCity(catalog, cityName, region);
        }
      }
      if (!city) {
        setCandidate(ctx.db, row.id, { status: "needs_city", city_name: cityName });
        if (cityName) {
          const missing = recall<Record<string, { name: string; voivodeship: string | null; count: number }>>(ctx.db, "geo", "missing_cities", {});
          const key = cityName.toLowerCase();
          missing[key] = { name: cityName, voivodeship: region, count: (missing[key]?.count ?? 0) + 1 };
          remember(ctx.db, "geo", "missing_cities", missing);
        }
        bumpMetric(ctx.db, "needs_city");
        if (plausibleCityName(cityName)) {
          const waiting = (ctx.db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE status = 'needs_city' AND city_name = ?").get(cityName) as { n: number }).n;
          if (waiting >= CITY_MIN_WAITING_EVENTS) {
            ctx.enqueue("geo.verify_city", { name: cityName, voivodeship: region }, { dedupeKey: `city:${normalizeText(cityName)}`, priority: 46 });
          }
        }
        return { needsCity: cityName };
      }
      // "00:00" with no end is how many calendars write "no time given": keep the date only, never a fake midnight.
      if (!facts.isAllDay && !facts.endAt && localTime(facts.startAt) === "00:00") facts = { ...facts, isAllDay: true };
      const near = (lat: number, lon: number) => inPoland(lat, lon) && (city.latitude == null || city.longitude == null || distanceKm(lat, lon, city.latitude, city.longitude) <= MAX_KM_FROM_CITY);
      let { latitude, longitude } = facts;
      let pin: NonNullable<EventFacts["pin"]> = "source";
      if (latitude == null || longitude == null || !near(latitude, longitude)) {
        latitude = null; longitude = null;
        if (facts.venueName || facts.address) {
          // 1) a venue already known in this city (site locations, earlier geocodes), 2) the public geocoder.
          await syncCityLocations(ctx.db, ctx.services.publicDb, city.id, ctx.now()).catch(() => 0);
          const known = findVenue(ctx.db, city.id, facts.venueName, facts.address);
          if (known && near(known.latitude, known.longitude)) {
            latitude = known.latitude; longitude = known.longitude; pin = "venue";
            if (!facts.address && known.address) facts = { ...facts, address: known.address };
          } else {
            const street = facts.address ?? streetFromVenue(facts.venueName);
            const venueName = facts.venueName ? facts.venueName.replace(/\s*[-–—,]\s*(sala|scena|hol|piętro|parter).*$/i, "") : null;
            const hit = await ctx.services.geocode({ venue: venueName, street, city: city.name, postalCode: facts.postalCode });
            if (hit && near(hit.lat, hit.lon)) {
              latitude = hit.lat; longitude = hit.lon; pin = "geocode";
              rememberVenue(ctx.db, { cityId: city.id, name: facts.venueName, address: street, latitude, longitude, origin: "geocode" });
            }
          }
        }
      } else if (facts.venueName || facts.address) {
        rememberVenue(ctx.db, { cityId: city.id, name: facts.venueName, address: facts.address, latitude, longitude, origin: "source" });
      }
      if (latitude == null || longitude == null) {
        // No verified pin: the event is still correct and goes on with its city and venue name but
        // without coordinates (lists and city pages, no map marker) — never the city centre as a fake pin.
        pin = "none";
        bumpMetric(ctx.db, "geo_no_pin");
      }
      const updated: EventFacts = { ...facts, latitude, longitude, city: city.name, pin };
      setCandidate(ctx.db, row.id, { status: "geo_ok", facts: JSON.stringify(updated), city_id: city.id, city_name: city.name, voivodeship: city.voivodeship });
      ctx.enqueue("quality.check", { candidateId: row.id }, { dedupeKey: `quality:${row.id}`, priority: 44 });
      return { cityId: city.id, pin };
    },

    /** Re-runs geolocation for events stuck on a city or pin (new venues, cities and rules since). */
    async "geo.reprocess_stuck"(_job, ctx) {
      const rows = ctx.db.prepare("SELECT id FROM candidates WHERE status IN ('needs_geo','needs_city','awaiting_confirmation') AND updated_at < ? ORDER BY id LIMIT 400")
        .all(new Date(ctx.now().getTime() - 6 * HOUR).toISOString()) as Array<{ id: number }>;
      for (const row of rows) ctx.enqueue("geo.resolve", { candidateId: row.id }, { dedupeKey: `geo:${row.id}`, priority: 47 });
      return { queued: rows.length };
    },

    /** Confirms a missing city in OpenStreetMap before the publisher may add it to `cities`. */
    async "geo.verify_city"(job, ctx) {
      const name = String(job.payload.name ?? "").trim();
      const voivodeship = typeof job.payload.voivodeship === "string" ? job.payload.voivodeship : null;
      if (!plausibleCityName(name)) return { rejected: "implausible_name" };
      const key = normalizeText(name);
      const previous = recall<{ result: string; at: string; city?: VerifiedCity } | null>(ctx.db, "city_verification", key, null);
      if (previous?.result === "rejected" && ctx.now().getTime() - Date.parse(previous.at) < 30 * DAY) return { rejected: "recently_rejected" };
      if (previous?.result === "verified" && previous.city && ctx.now().getTime() - Date.parse(previous.at) < 30 * DAY) {
        // Already confirmed: no second geocoder request, just make sure the city gets created.
        ctx.enqueue("publish.create_city", { requestedName: name, city: previous.city }, { dedupeKey: `create_city:${key}`, priority: 40 });
        return { verified: previous.city, cached: true };
      }
      if (!ctx.services.lookupCity) return { skipped: "no_geocoder" };
      const verified = pickCity(await ctx.services.lookupCity(name), name, voivodeship);
      remember(ctx.db, "city_verification", key, { result: verified ? "verified" : "rejected", at: ctx.now().toISOString(), voivodeship, ...(verified ? { city: verified } : {}) });
      if (!verified) {
        ctx.log("info", `Miasto „${name}” (${voivodeship ?? "?"}) nie zostało jednoznacznie potwierdzone w OpenStreetMap — wydarzenia czekają na decyzję.`);
        return { rejected: "not_confirmed" };
      }
      ctx.enqueue("publish.create_city", { requestedName: name, city: verified }, { dedupeKey: `create_city:${key}`, priority: 40 });
      return { verified };
    }
  }
};

/** Re-runs geolocation for events that waited for this city. */
function releaseWaitingForCity(ctx: Parameters<JobHandler>[1], cityName: string): number {
  const rows = ctx.db.prepare("SELECT id FROM candidates WHERE status = 'needs_city' AND city_name = ?").all(cityName) as Array<{ id: number }>;
  for (const row of rows) ctx.enqueue("geo.resolve", { candidateId: row.id }, { dedupeKey: `geo:${row.id}`, priority: 45 });
  return rows.length;
}

export const qualityAgent: AgentDefinition = {
  name: "quality",
  title: "Quality Agent",
  description: "Waliduje fakty, liczy wynik jakości, przypisuje kategorię regułami, usuwa duplikaty między źródłami i wstrzymuje nowe wydarzenia, które skończą się, zanim Google zaindeksuje ich stronę.",
  role: "worker",
  schedules: [{ jobType: "quality.short_lead_recheck", everyMs: 6 * HOUR }, { jobType: "quality.tier_recheck", everyMs: 12 * HOUR }],
  handlers: {
    /**
     * Held events whose city page has since appeared in Google (or after the owner lowered the
     * lead time) go back through quality.check; events that are over are left as they are.
     */
    async "quality.short_lead_recheck"(_job, ctx) {
      const catalog = await ctx.services.catalog();
      if (!catalog) throw new DeferError("Brak katalogu miast.", HOUR);
      const now = ctx.now();
      const rows = ctx.db.prepare("SELECT id, facts, city_id, category_slug FROM candidates WHERE status = 'short_lead' AND supabase_event_id IS NULL ORDER BY id DESC LIMIT 2000")
        .all() as Array<{ id: number; facts: string; city_id: string | null; category_slug: string | null }>;
      let requeued = 0;
      let over = 0;
      for (const row of rows) {
        const facts = json<EventFacts | null>(row.facts, null);
        if (!facts) continue;
        if (eventEndsAt(facts) <= now.getTime()) { over += 1; continue; }
        if (leadFor(ctx.db, ctx.config, catalog, { facts, cityId: row.city_id, categorySlug: row.category_slug, now }).publish
          && ctx.enqueue("quality.check", { candidateId: row.id }, { dedupeKey: `quality:${row.id}`, priority: 44 })) requeued += 1;
      }
      return { held: rows.length - over, over, requeued };
    },

    /**
     * Tier C events (tiers.ts) wait for the source to fill the gaps. A change of facts sends them through the
     * pipeline again on its own; this sweep releases those that pass under changed settings and rejects
     * those that are over (never written to Supabase).
     */
    async "quality.tier_recheck"(_job, ctx) {
      const now = ctx.now();
      const rows = ctx.db.prepare("SELECT id, facts FROM candidates WHERE status = 'tier_hold' AND supabase_event_id IS NULL ORDER BY id DESC LIMIT 2000").all() as Array<{ id: number; facts: string }>;
      let held = 0;
      let released = 0;
      let rejected = 0;
      for (const row of rows) {
        const facts = json<EventFacts | null>(row.facts, null);
        if (!facts || eventEndsAt(facts) <= now.getTime()) {
          setCandidate(ctx.db, row.id, { status: "tier_rejected" });
          bumpMetric(ctx.db, "tier_rejected");
          rejected += 1;
          continue;
        }
        if (tierCandidate(ctx.db, ctx.config, row.id)?.tier === "C") { held += 1; continue; }
        setCandidate(ctx.db, row.id, { status: "quality_ok" });
        if (ctx.enqueue("content.write", { candidateId: row.id }, { dedupeKey: `content:${row.id}`, priority: 43 })) released += 1;
      }
      return { held, released, rejected };
    },

    async "quality.check"(job, ctx) {
      const { row, facts } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      if (row.status === "retracted") return { skipped: "retracted" };
      if (row.supabase_event_id && facts.status === "cancelled") {
        ctx.enqueue("publish.cancel", { candidateId: row.id }, { dedupeKey: `cancel:${row.id}`, priority: 30 });
        return { cancellation: true };
      }
      const catalog = await ctx.services.catalog();
      if (!catalog) throw new DeferError("Brak katalogu kategorii.", HOUR);
      // Parent and old to-be-tag categories are never given once the target taxonomy exists (category-taxonomy.ts).
      const available = assignableCategorySlugs(new Set(catalog.categories.keys()));
      let categorySlug = classifyCategory(facts, available);
      let categoryFromFallback: false | "strong" | "weak" = false;
      let categoryFromAi = false;
      if (categorySlug === "inne" || !categorySlug) {
        // Rules found nothing: a cached AI answer (title only) wins over the source fallback.
        const cached = recall<{ slug: string | null; confidence: string } | null>(ctx.db, "ai_category", normalizeText(facts.title), null);
        const cachedSlug = resolveAssignableCategory(cached?.slug, available);
        // An answer from the old category set that no longer applies (e.g. "kultura") is asked again once.
        const outdated = Boolean(cached?.slug) && !cachedSlug;
        if (cachedSlug && cached?.confidence === "high" && cachedSlug !== "inne") {
          categorySlug = cachedSlug;
          categoryFromAi = true;
        } else if ((!cached || outdated) && !job.payload.skipAi && aiTaskEnabled(ctx.db, ctx.config, "categorize")) {
          setCandidate(ctx.db, row.id, { status: "ai_category_pending" });
          ctx.enqueue("ai.categorize_batch", {}, { dedupeKey: "ai:categorize", priority: 60, runAfter: new Date(ctx.now().getTime() + 2 * 60_000) });
          return { awaitingAi: "categorize" };
        }
      }
      if (!categoryFromAi && (categorySlug === "inne" || !categorySlug)) {
        const source = getSource(ctx.db, row.source_id);
        // Remembered from curated history, possibly an old slug: follows its merge or is skipped.
        const sourceDefault = resolveAssignableCategory(recall<string | null>(ctx.db, "default_category", String(row.source_id), null), available);
        const fallback = fallbackCategory(facts, sourceDefault, source?.name ?? null, available);
        if (fallback) {
          categorySlug = fallback;
          // Only a source default backed by ≥85% of its history is "strong"; name hints are always weak.
          categoryFromFallback = fallback === sourceDefault ? fallbackStrength(recall<number | null>(ctx.db, "default_category_share", String(row.source_id), null)) : "weak";
        }
      }
      const evidence = (facts as EventFacts & { evidence?: { reader?: string; confirmedByDetail?: boolean } }).evidence;
      if (facts.method === "html" && evidence?.reader === "listing" && !evidence.confirmedByDetail) {
        const source = getSource(ctx.db, row.source_id);
        const firstSeen = (ctx.db.prepare("SELECT first_seen_at FROM candidates WHERE id = ?").get(row.id) as { first_seen_at: string }).first_seen_at;
        const ownPage = source?.feed_url && facts.url && facts.url.replace(/\/+$/, "") !== source.feed_url.replace(/\/+$/, "");
        if (ownPage && ctx.now().getTime() - Date.parse(firstSeen) < 2 * DAY) {
          setCandidate(ctx.db, row.id, { status: "awaiting_confirmation", category_slug: categorySlug });
          return { awaiting: "detail_page" };
        }
      }
      const collapsedDate = startCollapsed(ctx.db, row.source_id, facts, ctx.now());
      const { score, issues } = assessQuality(facts, { cityId: row.city_id, categorySlug, categoryFromFallback, categoryFromAi, sourceKind: getSource(ctx.db, row.source_id)?.kind ?? null, now: ctx.now(), collapsedDate });
      const blocking = issues.filter(issue => issue.blocking);
      if (blocking.length) {
        setCandidate(ctx.db, row.id, { status: "quality_failed", quality_score: score, quality_issues: JSON.stringify(issues), category_slug: categorySlug });
        bumpMetric(ctx.db, "quality_failed");
        return { failed: blocking.map(issue => issue.code) };
      }
      if (!row.supabase_event_id) {
        // Cross-source duplicate inside the engine: same occurrence or very similar title the same day in the same city.
        const others = ctx.db.prepare(`SELECT id, source_id, facts, city_name, quality_score FROM candidates
          WHERE city_id = ? AND id != ? AND source_id != ? AND status IN ('ready','published','pending_review','quality_ok')`).all(row.city_id, row.id, row.source_id) as Array<{ id: number; source_id: number; facts: string; city_name: string; quality_score: number | null }>;
        const city = row.city_name ?? "";
        const self: EventRef = { title: facts.title, startAt: facts.startAt, isAllDay: facts.isAllDay, url: facts.url, city, sourceId: row.source_id };
        const duplicate = others.find(other => {
          const otherFacts = json<EventFacts>(other.facts, null as unknown as EventFacts);
          if (!otherFacts) return false;
          return isSameEvent(self, { title: otherFacts.title, startAt: otherFacts.startAt, isAllDay: otherFacts.isAllDay, url: otherFacts.url, city: other.city_name ?? city, sourceId: other.source_id });
        });
        if (duplicate) {
          setCandidate(ctx.db, row.id, { status: "duplicate", quality_score: score, quality_issues: JSON.stringify([{ code: "duplicate", blocking: true, message: `Duplikat kandydata ${duplicate.id}` }]) });
          bumpMetric(ctx.db, "duplicates");
          return { duplicateOf: duplicate.id };
        }
      }
      if (!row.supabase_event_id) {
        // New event that will be over before Google indexes it: no enrichment, no AI, no publication.
        const lead = leadFor(ctx.db, ctx.config, catalog, { facts, cityId: row.city_id, categorySlug, now: ctx.now() });
        if (!lead.publish) {
          holdForShortLead(ctx.db, row.id, lead, { quality_score: score, quality_issues: JSON.stringify(issues), category_slug: categorySlug });
          return { shortLead: lead.endsInDays };
        }
      }
      setCandidate(ctx.db, row.id, { status: "quality_ok", quality_score: score, quality_issues: JSON.stringify(issues), category_slug: categorySlug, lead_note: null });
      scoreCandidate(ctx.db, row.id, ctx.now());
      // Preliminary tier (before the event page and image): A is enriched first; C is decided after enrichment,
      // which may confirm the date or add the missing details.
      const tier = tierCandidate(ctx.db, ctx.config, row.id);
      ctx.db.prepare("UPDATE sources SET events_valid_total = events_valid_total + ? WHERE id = ?").run(row.supabase_event_id ? 0 : 1, row.source_id);
      ctx.enqueue("content.enrich", { candidateId: row.id }, { dedupeKey: `enrich:${row.id}`, priority: tier?.tier === "A" ? 35 : 43 });
      const tags = candidateTags(facts, categorySlug, catalog).slugs;
      const classification = classifyEventForDiscovery({ title: facts.title, categorySlug: categoryFromFallback ? null : categorySlug, keywords: facts.keywords, tags });
      return { score, category: categorySlug, tier: tier?.tier ?? null, tags, discovery: {
        audiences: [...classification.audiences], moods: [...classification.moods], features: [...classification.features]
      } };
    }
  }
};

export const contentAgent: AgentDefinition = {
  name: "content",
  title: "Content Agent",
  description: "Czyta stronę wydarzenia u organizatora (wykonawcy, wiek, czas trwania, opis organizatora), dobiera grafikę z wolną licencją (licencja na stronie organizatora, Wikimedia Commons z atrybucją, a na końcu zdjęcie miejsca lub tematu znalezione przez Openverse i sprawdzone w Commons) i pisze własne opisy z faktów; z tekstu organizatora — tylko przez zadanie AI „rewrite” z kontrolą kopiowania.",
  role: "worker",
  schedules: [{ jobType: "content.enrich_sweep", everyMs: HOUR }, { jobType: "content.image_backfill", everyMs: HOUR }],
  handlers: {
    /** Reads the event's own page for details and picks an image with a reusable licence. */
    async "content.enrich"(job, ctx) {
      const loaded = loadCandidate(ctx.db, Number(job.payload.candidateId));
      const { row } = loaded;
      let facts = loaded.facts;
      const refresh = Boolean(job.payload.refresh);
      if (!(row.status === "quality_ok" || (refresh && ["published", "pending_review"].includes(row.status)))) return { skipped: row.status };
      const source = getSource(ctx.db, row.source_id);
      const now = ctx.now();
      let read = "not_needed";
      let confirmed: string[] = [];
      const due = !row.enriched_at || now.getTime() - Date.parse(row.enriched_at) > ENRICH_EVERY_MS;
      if (due && !facts.details?.pageRead && source && ["approved", "active", "failing"].includes(source.status) && ownEventPage(facts.url, source)) {
        const wait = reserveHostSlot(new URL(facts.url).hostname, now.getTime(), ctx.config.hostMinIntervalMs);
        if (wait > 20_000) throw new DeferError("Strona organizatora zajęta innymi pobraniami — odczyt szczegółów później.", wait);
        try {
          const response = await ctx.fetcher.get(facts.url);
          if (response.ok && (!response.contentType || /html/i.test(response.contentType))) {
            const checked = confirmFromEventPage(facts, response.body, response.url, now);
            confirmed = checked.confirmed;
            facts = { ...checked.facts, details: mergeDetails(facts.details, readEventPage(response.body, response.url, facts)) };
            read = "page";
          } else read = `http_${response.status}`;
        } catch (error) {
          if (!(error instanceof FetchRefused)) throw error;
          read = `refused:${error.code}`;
        }
      }
      let image = json<EventImage | null>(row.image, null);
      // A photo found through Openverse gives way to the organiser's licensed image or a Wikidata photo found later.
      if (!image || isOpenverseImage(image)) {
        try {
          const better = await chooseImage(ctx, { facts, city: row.city_name, categorySlug: row.category_slug, source: source ? { kind: source.kind, name: source.name, wikidata_id: source.wikidata_id } : null });
          if (better) {
            if (image) dropImagePick(ctx.db, row.id);
            image = better;
          }
        } catch (error) {
          if (!(error instanceof FetchRefused)) ctx.log("warn", `Dobór grafiki nieudany (${facts.title}): ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      let openverse: string | null = null;
      if (!image && ctx.config.openverse.mode !== "off") {
        const pick = await pickOpenverseImage(ctx, row, facts);
        openverse = pick.reason;
        if (pick.image && ctx.config.openverse.mode === "on") image = pick.image;
      }
      const patch: Record<string, string | number | null> = { facts: JSON.stringify(facts), image: image ? JSON.stringify(image) : null, enriched_at: now.toISOString() };
      let rescored: { from: number | null; to: number } | null = null;
      if (confirmed.length) {
        // Facts confirmed on the event's own page: same quality rules, new evidence. publish.promote
        // then takes a pending_review record that now meets the owner's threshold.
        const result = rescoreAfterConfirmation(facts, json<QualityIssue[]>(row.quality_issues, []), { cityId: row.city_id, categorySlug: row.category_slug, sourceKind: source?.kind ?? null, now });
        if (result) {
          patch.quality_score = result.score;
          patch.quality_issues = JSON.stringify(result.issues);
          rescored = { from: row.quality_score, to: result.score };
        }
        bumpMetric(ctx.db, "events_confirmed_on_page");
      }
      setCandidate(ctx.db, row.id, patch);
      if (read === "page") bumpMetric(ctx.db, "events_enriched");
      if (image) bumpMetric(ctx.db, `images_${image.origin}`);
      ctx.enqueue("content.write", { candidateId: row.id, ...(refresh ? { refresh: true } : {}) }, { dedupeKey: `content:${row.id}`, priority: row.tier === "A" ? 35 : 43 });
      return { read, confirmed, rescored, image: image?.origin ?? null, ...(openverse ? { openverse } : {}), details: Object.keys(facts.details ?? {}).filter(key => key !== "sourceText" && key !== "images") };
    },

    /** Upcoming events already in Supabase, written before enrichment: read their pages and rewrite their texts. */
    async "content.enrich_sweep"(_job, ctx) {
      const rows = ctx.db.prepare(`SELECT id FROM candidates WHERE supabase_event_id IS NOT NULL AND status IN ('published','pending_review') AND enriched_at IS NULL
        AND json_extract(facts, '$.startAt') > ? ORDER BY COALESCE(opportunity_score, 50) DESC, id ASC LIMIT 120`).all(new Date(ctx.now().getTime() + 2 * HOUR).toISOString()) as Array<{ id: number }>;
      let queued = 0;
      for (const row of rows) if (ctx.enqueue("content.enrich", { candidateId: row.id, refresh: true }, { dedupeKey: `enrich:${row.id}`, priority: 70 })) queued += 1;
      return { queued };
    },

    /**
     * Openverse photos for upcoming records already in Supabase without an image (owner 2026-12-05).
     * dry_run: picks are only stored in image_picks for review. on: the pick becomes the candidate's
     * image and publish.image_update writes it, only where Supabase still has no image.
     * A miss is retried after a week; a cooldown or the daily cap ends the batch.
     */
    async "content.image_backfill"(job, ctx) {
      const mode = ctx.config.openverse.mode;
      if (mode === "off") return { mode };
      const now = ctx.now();
      const blocked = openverseBlocked(ctx);
      if (blocked) return { blocked };
      const batch = ctx.config.openverse.backfillBatch;
      const rows = ctx.db.prepare(`SELECT c.* FROM candidates c
        WHERE c.supabase_event_id IS NOT NULL AND c.status IN ('published','pending_review') AND c.image IS NULL AND c.enriched_at IS NOT NULL
          AND json_extract(c.facts, '$.startAt') > ?
          AND NOT EXISTS (SELECT 1 FROM image_picks p WHERE p.candidate_id = c.id
            AND ((p.origin = 'none' AND p.at > ?) OR (p.origin != 'none' AND (p.applied = 1 OR ? = 'dry_run'))))
        ORDER BY c.tier = 'A' DESC, COALESCE(c.opportunity_score, 50) DESC, c.id ASC LIMIT ?`)
        .all(new Date(now.getTime() + 2 * HOUR).toISOString(), new Date(now.getTime() - MISS_RETRY_MS).toISOString(), mode, batch + 1) as unknown as CandidateRow[];
      const more = rows.length > batch;
      const outcome: Record<string, number> = {};
      let stopped: string | null = null;
      for (const row of rows.slice(0, batch)) {
        const facts = json<EventFacts | null>(row.facts, null);
        if (!facts) continue;
        const pick = await pickOpenverseImage(ctx, row, facts);
        outcome[pick.reason] = (outcome[pick.reason] ?? 0) + 1;
        if (pick.reason === "cooldown" || pick.reason === "daily_limit") { stopped = pick.reason; break; }
        if (pick.image && mode === "on") {
          setCandidate(ctx.db, row.id, { image: JSON.stringify(pick.image) });
          bumpMetric(ctx.db, `images_${pick.image.origin}`);
          ctx.enqueue("publish.image_update", { candidateId: row.id }, { dedupeKey: `image_update:${row.id}`, priority: 52 });
        }
      }
      // The running job still holds its dedupe key: the next chunk takes the other one (as publish.tag_backfill).
      if (more && !stopped) ctx.enqueue("content.image_backfill", {}, { dedupeKey: job.dedupe_key === "image_backfill:more:a" ? "image_backfill:more:b" : "image_backfill:more:a", priority: 72, runAfter: new Date(now.getTime() + 60_000) });
      return { mode, candidates: Math.min(rows.length, batch), outcome, stopped, more };
    },

    async "content.write"(job, ctx) {
      const { row, facts } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      const refresh = Boolean(job.payload.refresh);
      if (!(row.status === "quality_ok" || (refresh && ["published", "pending_review"].includes(row.status)))) return { skipped: row.status };
      let tier: TierDecision | null = null;
      if (!row.supabase_event_id) {
        // Final tier with the event page read and the image chosen: C waits here, before any AI call.
        tier = tierCandidate(ctx.db, ctx.config, row.id);
        if (tier?.tier === "C") {
          holdForTier(ctx.db, row.id);
          return { tier: "C", held: tier.reasons };
        }
      }
      let text = writeDescriptions(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? "");
      const sourceText = facts.details?.sourceText ?? "";
      let rewritten = false;
      if (sourceText.length >= 200 && aiTaskEnabled(ctx.db, ctx.config, "rewrite")) {
        // The organiser's text rewritten in our own words (verified in ai.rewrite_batch), cached per facts + text.
        const key = rewriteKey(factsForWriter(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? ""), sourceText);
        const cached = recall<{ short: string; long: string } | { rejected: string } | null>(ctx.db, "ai_rewrite", key, null);
        if (cached && "long" in cached) { text = cached; rewritten = true; }
        else if (!cached && !job.payload.skipAi && rewriteMayUseAi(ctx.db, ctx.config, ctx.now())) {
          setCandidate(ctx.db, row.id, { status: "ai_rewrite_pending" });
          ctx.enqueue("ai.rewrite_batch", {}, { dedupeKey: "ai:rewrite", priority: 61, runAfter: new Date(ctx.now().getTime() + 60_000) });
          return { awaitingAi: "rewrite" };
        }
      }
      if (!rewritten && describeMayUseAi(ctx.db, ctx.config, ctx.now())) {
        // AI text is cached per set of formatted facts; unchanged facts never cost a second call.
        const key = sha256(JSON.stringify(factsForWriter(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? "")));
        const cached = recall<{ short: string; long: string } | null>(ctx.db, "ai_text", key, null);
        if (cached && cached.long.endsWith(SOURCE_NOTE)) text = cached;
        else if (!job.payload.skipAi) {
          setCandidate(ctx.db, row.id, { status: "ai_text_pending" });
          ctx.enqueue("ai.describe_batch", {}, { dedupeKey: "ai:describe", priority: 60, runAfter: new Date(ctx.now().getTime() + 2 * 60_000) });
          return { awaitingAi: "describe" };
        }
      }
      setCandidate(ctx.db, row.id, { status: "ready", short_description: text.short, description: text.long });
      ctx.enqueue("publish.candidate", { candidateId: row.id }, { dedupeKey: `publish:${row.id}`, priority: (tier?.tier ?? row.tier) === "A" ? 30 : 42 });
      return { ok: true, rewritten, tier: tier?.tier ?? row.tier };
    }
  }
};

let writeLock: Promise<unknown> = Promise.resolve();

/** Serialises Supabase writes within the publisher process. */
export function withWriteLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = writeLock.then(fn, fn);
  writeLock = run.catch(() => undefined);
  return run;
}

function writtenToday(db: Db): number {
  const metrics = metricsForDay(db, warsawDay());
  return (metrics.events_published ?? 0) + (metrics.events_pending_review ?? 0);
}

export const publisherAgent: AgentDefinition = {
  name: "publisher",
  title: "Publisher",
  description: "Zapisuje gotowe wydarzenia do Supabase (pending_review lub publikacja wg trybu i progu jakości), aktualizuje zmiany, odwołania i wycofuje rekordy źródła.",
  role: "publisher",
  schedules: [{ jobType: "publish.sweep", everyMs: 15 * 60_000 }, { jobType: "publish.promote", everyMs: 15 * 60_000 }, { jobType: "publish.enable_autopublish", everyMs: 30 * 60_000 }, { jobType: "publish.sync_indexed_pages", everyMs: 12 * HOUR }, { jobType: "publish.tag_backfill", everyMs: 6 * HOUR }],
  handlers: {
    /**
     * Pages Google already shows (Search Console impressions, last 28 days) for the lead-time rule.
     * Runs in the publisher: the read-only GSC key is mounted only there.
     */
    async "publish.sync_indexed_pages"(_job, ctx) {
      if (!ctx.config.gscCredentialsFile) return { skipped: "no_credentials", previous: readIndexedPages(ctx.db)?.fetchedAt ?? null };
      const now = ctx.now();
      let result: { paths: string[]; days: number };
      try {
        result = await fetchPagesWithImpressions({ credentialsFile: ctx.config.gscCredentialsFile, site: ctx.config.gscSite, now });
      } catch (error) {
        throw new DeferError(`Search Console: ${error instanceof Error ? error.message : String(error)}`, 6 * HOUR);
      }
      storeIndexedPages(ctx.db, { fetchedAt: now.toISOString(), site: ctx.config.gscSite, days: result.days, paths: result.paths });
      ctx.enqueue("quality.short_lead_recheck", {}, { dedupeKey: "short_lead_recheck:after-gsc", priority: 50 });
      return { pages: result.paths.length };
    },

    async "publish.sweep"(_job, ctx) {
      if (ctx.config.publishMode === "off") return { mode: "off" };
      // Highest business potential first when the daily cap is the limit (quality decides whether, EOS decides when).
      const rows = ctx.db.prepare("SELECT id, opportunity_score, tier FROM candidates WHERE status = 'ready' ORDER BY tier = 'A' DESC, COALESCE(opportunity_score, 50) DESC, quality_score DESC, id ASC LIMIT 500").all() as Array<{ id: number; opportunity_score: number | null; tier: string | null }>;
      for (const row of rows) ctx.enqueue("publish.candidate", { candidateId: row.id }, { dedupeKey: `publish:${row.id}`, priority: tierPriority(row.tier, row.opportunity_score, 38, 46) });
      return { queued: rows.length };
    },

    async "publish.candidate"(job, ctx) {
      const mode = ctx.config.publishMode;
      if (mode === "off") return { mode };
      const { row, facts } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      if (row.status !== "ready") return { skipped: row.status };
      const source = getSource(ctx.db, row.source_id);
      if (!source || !["active", "approved", "failing"].includes(source.status)) {
        setCandidate(ctx.db, row.id, { status: "skipped" });
        return { skipped: "source_not_active" };
      }
      const catalog = await ctx.services.catalog();
      const categoryId = catalog?.categories.get(row.category_slug ?? "");
      if (!catalog || !categoryId || !row.city_id || !row.city_name) throw new DeferError("Brak katalogu lub kategorii.", HOUR);
      if (!row.supabase_event_id) {
        // A new event may have waited for the daily cap or for AI text: check the lead time again.
        const lead = leadFor(ctx.db, ctx.config, catalog, { facts, cityId: row.city_id, categorySlug: row.category_slug, now: ctx.now() });
        if (!lead.publish) {
          holdForShortLead(ctx.db, row.id, lead);
          return { shortLead: lead.endsInDays };
        }
      }
      // New events: the tier again (rows that became ready before the tier rule, or whose data changed).
      const tier = row.supabase_event_id ? (row.tier as PublicationTier | null) : tierCandidate(ctx.db, ctx.config, row.id)?.tier ?? null;
      if (!row.supabase_event_id && tier === "C") {
        holdForTier(ctx.db, row.id);
        return { tier: "C", held: true };
      }

      if (row.supabase_event_id && mode === "dry_run") {
        ctx.log("info", `[dry-run] aktualizacja: ${facts.title} (${row.city_name}, ${facts.startAt})`);
        bumpMetric(ctx.db, "dry_run_ready");
        return { dryRun: true, wouldUpdate: true };
      }

      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego Supabase w kontenerze publisher.", 6 * HOUR);
      const image = json<EventImage | null>(row.image, null);
      if (row.supabase_event_id) {
        const result = await updateOwnedEvent(client, row.supabase_event_id, row.supabase_updated_at, {
          ...(image ? { main_image_url: imageUrlWithCredit(image) } : {}),
          start_at: facts.startAt, end_at: facts.endAt, is_all_day: facts.isAllDay, price_type: facts.priceType, price_min: facts.priceMin,
          price_max: facts.priceMax, currency: facts.currency, short_description: row.short_description, description: row.description,
          category_id: categoryId, ...(row.quality_score == null ? {} : { confidence_score: row.quality_score })
        });
        // An update never changes moderation state: a pending_review record stays pending.
        const supabaseStatus = (ctx.db.prepare("SELECT published_at FROM candidates WHERE id = ?").get(row.id) as { published_at: string | null }).published_at ? "published" : "pending_review";
        setCandidate(ctx.db, row.id, { status: result.applied ? supabaseStatus : "update_conflict", supabase_updated_at: result.updatedAt ?? row.supabase_updated_at });
        bumpMetric(ctx.db, result.applied ? "events_updated" : "update_conflicts");
        // Tags only on an untouched record (manual edits win); added, never removed.
        let tagsWritten = 0;
        if (result.applied) {
          const tags = candidateTags(facts, row.category_slug, catalog);
          try {
            tagsWritten = await addEventTags(client, row.supabase_event_id, tags.ids);
            setCandidate(ctx.db, row.id, { tags: JSON.stringify(tags.slugs), tags_version: ENGINE_TAG_RULES_VERSION });
            if (tagsWritten) bumpMetric(ctx.db, "tags_written", tagsWritten);
          } catch (error) {
            bumpMetric(ctx.db, "tag_errors");
            ctx.log("warn", `Tagi wydarzenia ${row.supabase_event_id}: ${error instanceof Error ? error.message : String(error)}`);
          }
        }
        return { updated: result.applied, tagsWritten };
      }

      // Cap check, duplicate check and insert run one at a time, so parallel jobs can
      // neither overshoot the daily cap nor insert the same occurrence twice.
      return withWriteLock(async () => {
      const cap = tier === "A" || !ctx.config.tiers.enabled ? ctx.config.publishDailyCap : Math.floor(ctx.config.publishDailyCap * (1 - TIER_A_CAP_RESERVE));
      if (mode !== "dry_run" && writtenToday(ctx.db) >= cap) {
        throw new DeferError(`Dzienny limit zapisów (${cap}${cap < ctx.config.publishDailyCap ? `, reszta zarezerwowana dla poziomu A` : ""}) osiągnięty.`, 3 * HOUR);
      }
      if (!row.city_id || !row.city_name) throw new DeferError("Brak miasta.", HOUR);
      const existing = await sameDayEvents(client, row.city_id, facts.startAt);
      const self: EventRef = { title: facts.title, startAt: facts.startAt, isAllDay: facts.isAllDay, url: facts.url, city: row.city_name, sourceId: source.id };
      // Every source URL of an existing record is tried (curated records keep the organiser page there too).
      const duplicate = existing.find(event => (event.sourceUrls.length ? event.sourceUrls : [null]).some(url =>
        isSameEvent(self, { title: event.title, startAt: event.start_at, isAllDay: event.is_all_day, url, city: row.city_name ?? "", sourceId: event.engineSourceId })));
      if (duplicate) {
        setCandidate(ctx.db, row.id, { status: "duplicate", quality_issues: JSON.stringify([{ code: "duplicate_supabase", blocking: true, message: `Istnieje wydarzenie ${duplicate.id}` }]) });
        bumpMetric(ctx.db, "duplicates");
        return { duplicateOf: duplicate.id };
      }
      // Facts read by AI from plain page text always go to moderation, whatever the score.
      const autopublish = mode === "publish" && eventGoesLive(ctx.db, ctx.config, source, facts, row.quality_score ?? 0, tier);
      if (mode === "dry_run") {
        ctx.log("info", `[dry-run] ${autopublish ? "publikacja" : "pending_review"} (poziom ${tier ?? "?"}): ${facts.title} (${row.city_name}, ${facts.startAt})`);
        bumpMetric(ctx.db, "dry_run_ready");
        return { dryRun: true, autopublish, tier };
      }
      const tags = candidateTags(facts, row.category_slug, catalog);
      const result = await insertEvent(client, {
        sourceId: source.id, sourceName: source.name ?? source.domain, facts, cityId: row.city_id, cityName: row.city_name, categoryId,
        shortDescription: row.short_description ?? "", description: row.description ?? "", publish: autopublish,
        checkedAt: row.last_seen_at, confidenceScore: row.quality_score, mainImageUrl: image ? imageUrlWithCredit(image) : null, tagIds: tags.ids
      });
      setCandidate(ctx.db, row.id, { status: result.status, supabase_event_id: result.eventId, supabase_updated_at: result.updatedAt, published_at: result.status === "published" ? nowIso() : null,
        // A failed tag write leaves tags_version empty, so the backfill retries it.
        ...(result.tagError ? {} : { tags: JSON.stringify(tags.slugs), tags_version: ENGINE_TAG_RULES_VERSION }) });
      if (result.tagsWritten) bumpMetric(ctx.db, "tags_written", result.tagsWritten);
      if (result.tagError) {
        bumpMetric(ctx.db, "tag_errors");
        ctx.log("warn", `Tagi nowego wydarzenia ${result.eventId}: ${result.tagError}`);
      }
      if (result.status === "published") {
        ctx.db.prepare("UPDATE sources SET events_published_total = events_published_total + 1 WHERE id = ?").run(source.id);
        bumpMetric(ctx.db, "events_published");
      } else bumpMetric(ctx.db, "events_pending_review");
      if (tier) bumpMetric(ctx.db, `tier_${tier.toLowerCase()}_${result.status === "published" ? "published" : "pending"}`);
      return { eventId: result.eventId, status: result.status, tier, tags: tags.slugs };
      });
    },

    /**
     * Hashtags for records the engine wrote before tagging existed, or under older rules
     * (ENGINE_TAG_RULES_VERSION). Upcoming events only; additive; only our own published or
     * pending records (addTagsToOwnedEvents). Runs in chunks and re-queues itself until done.
     */
    /** Writes an Openverse photo chosen by content.image_backfill, only where the record still has no image. */
    async "publish.image_update"(job, ctx) {
      const mode = ctx.config.publishMode;
      if (mode === "off" || mode === "dry_run") return { mode };
      if (ctx.config.openverse.mode !== "on") return { openverse: ctx.config.openverse.mode };
      const { row } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      const image = json<EventImage | null>(row.image, null);
      if (!row.supabase_event_id || !image) return { skipped: "no_image" };
      if (!["published", "pending_review"].includes(row.status)) return { skipped: row.status };
      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego Supabase w kontenerze publisher.", 6 * HOUR);
      const result = await setOwnedEventImage(client, row.supabase_event_id, row.supabase_updated_at, imageUrlWithCredit(image));
      if (result.applied) setCandidate(ctx.db, row.id, { supabase_updated_at: result.updatedAt ?? row.supabase_updated_at });
      bumpMetric(ctx.db, result.applied ? "images_backfilled" : "image_update_skipped");
      return { applied: result.applied, origin: image.origin };
    },

    async "publish.tag_backfill"(job, ctx) {
      const mode = ctx.config.publishMode;
      if (mode === "off" || mode === "dry_run") return { mode };
      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego.", 6 * HOUR);
      const catalog = await ctx.services.catalog();
      if (!catalog?.tags?.size) return { skipped: "no_tags" };
      const nowMs = ctx.now().getTime();
      const rows = ctx.db.prepare(`SELECT id, facts, category_slug, supabase_event_id FROM candidates
        WHERE supabase_event_id IS NOT NULL AND status NOT IN ('retracted','cancelled') AND COALESCE(tags_version, 0) < ?
          AND COALESCE(json_extract(facts, '$.endAt'), json_extract(facts, '$.startAt')) >= ?
        ORDER BY id ASC LIMIT ?`).all(ENGINE_TAG_RULES_VERSION, new Date(nowMs).toISOString(), TAG_BACKFILL_PER_RUN + 1) as Array<{ id: number; facts: string; category_slug: string | null; supabase_event_id: string }>;
      const more = rows.length > TAG_BACKFILL_PER_RUN;
      let written = 0;
      let tagged = 0;
      let skipped = 0;
      for (let from = 0; from < Math.min(rows.length, TAG_BACKFILL_PER_RUN); from += TAG_BACKFILL_BATCH) {
        const chunk = rows.slice(from, Math.min(from + TAG_BACKFILL_BATCH, TAG_BACKFILL_PER_RUN)).map(row => {
          const facts = json<EventFacts | null>(row.facts, null);
          return { row, tags: facts ? candidateTags(facts, row.category_slug, catalog) : { slugs: [], ids: [] } };
        });
        const result = await addTagsToOwnedEvents(client, chunk.map(({ row, tags }) => ({ eventId: row.supabase_event_id, tagIds: tags.ids })));
        written += result.written;
        for (const { row, tags } of chunk) {
          // Not ours any more (rejected, archived, organiser) or nothing to add: remembered as done for this version.
          const done = !tags.ids.length || result.eligible.has(row.supabase_event_id);
          if (tags.ids.length && done) tagged += 1;
          if (tags.ids.length && !done) skipped += 1;
          setCandidate(ctx.db, row.id, { tags: done ? JSON.stringify(tags.slugs) : JSON.stringify([]), tags_version: ENGINE_TAG_RULES_VERSION });
        }
      }
      if (written) bumpMetric(ctx.db, "tags_written", written);
      // The running job still holds its dedupe key (jobs_dedupe_active covers 'running'): the next chunk takes the other key.
      if (more) ctx.enqueue("publish.tag_backfill", {}, { dedupeKey: job.dedupe_key === "tag_backfill:more:a" ? "tag_backfill:more:b" : "tag_backfill:more:a", priority: 55, runAfter: new Date(nowMs + 60_000) });
      if (written) ctx.log("info", `Hasztagi: dopisano ${written} tagów do ${tagged} wydarzeń (uzupełnienie).`);
      return { candidates: Math.min(rows.length, TAG_BACKFILL_PER_RUN), tagged, written, skipped, more };
    },

    /**
     * Publishes records waiting in moderation once they meet the auto-publication rule
     * (source with autopublish, score >= threshold, not read by AI from plain text, still
     * upcoming). Covers records written before autopublish was enabled and records whose
     * score rose after a re-check. Admin edits/decisions win through the updated_at guard.
     */
    /** Adds a city confirmed by geo.verify_city (owner decision 2026-11-28), then re-runs waiting events. */
    async "publish.create_city"(job, ctx) {
      const requestedName = String(job.payload.requestedName ?? "");
      const city = job.payload.city as VerifiedCity | undefined;
      if (!city || !plausibleCityName(city.name) || !requestedName) throw new PermanentError("Nieprawidłowe dane miasta.");
      if (ctx.config.publishMode === "off" || ctx.config.publishMode === "dry_run") return { mode: ctx.config.publishMode };
      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego.", 6 * HOUR);
      if ((metricsForDay(ctx.db, warsawDay()).cities_created ?? 0) >= CITY_DAILY_CAP) throw new DeferError(`Dzienny limit nowych miast (${CITY_DAILY_CAP}) osiągnięty.`, 6 * HOUR);
      const result = await withWriteLock(() => insertCity(client, { ...city, slugFor: taken => citySlug(city.name, city.voivodeship, taken) }));
      remember(ctx.db, "cities_added", normalizeText(requestedName), ctx.now().toISOString());
      if (normalizeText(requestedName) !== normalizeText(result.city.name)) remember(ctx.db, "cities_added", normalizeText(result.city.name), ctx.now().toISOString());
      if (result.created) {
        bumpMetric(ctx.db, "cities_created");
        audit(ctx.db, "engine", "city.created", { id: result.city.id, name: result.city.name, slug: result.city.slug, voivodeship: result.city.voivodeship, county: result.city.county });
        ctx.log("info", `Dodano miasto ${result.city.name} (${result.city.voivodeship}, ${result.city.slug}).`);
      }
      await ctx.services.catalog({ fresh: true });
      const released = releaseWaitingForCity(ctx, requestedName);
      return { cityId: result.city.id, created: result.created, slug: result.city.slug, released };
    },

    /** Switches on autopublish for sources whose sample passed quality checks (owner decision 2026-11-30). */
    async "publish.enable_autopublish"(_job, ctx) {
      if (ctx.config.publishMode !== "publish") return { mode: ctx.config.publishMode };
      const ready = sourcesReadyForAutopublish(ctx.db, ctx.config.autoPublishMinScore, ctx.now());
      // HTML sources can only leave moderation with the owner's policy: put the question in the queue once there is something to decide.
      if (!ownerPolicies(ctx.db).html_autopublish && ctx.db.prepare("SELECT 1 FROM sources WHERE status = 'active' AND integration_type IN ('html','wp_posts') LIMIT 1").get()) ensureOwnerPolicyDecision(ctx.db, "html_autopublish");
      for (const source of ready) {
        updateSource(ctx.db, source.id, { autopublish: 1 });
        audit(ctx.db, "engine", "source.autopublish_auto", { id: source.id, domain: source.domain, integration: source.integration, sample: source.sample, strong: source.strong, confirmed: source.confirmed, reason: source.reason });
        ctx.log("info", `Włączono autopublikację dla ${source.domain}: ${source.strong}/${source.sample} wydarzeń z próbki z wynikiem ≥ ${ctx.config.autoPublishMinScore}, bez błędów jakości.`);
      }
      if (ready.length) ctx.enqueue("publish.promote", {}, { dedupeKey: "promote:after-autopublish", priority: 30 });
      return { enabled: ready.map(source => source.domain) };
    },

    async "publish.promote"(_job, ctx) {
      if (ctx.config.publishMode !== "publish") return { mode: ctx.config.publishMode };
      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego.", 6 * HOUR);
      const promotedToday = metricsForDay(ctx.db, warsawDay()).events_promoted ?? 0;
      const budget = Math.max(0, ctx.config.publishDailyCap - promotedToday);
      if (!budget) return { capped: true };
      const tierA = ctx.config.tiers.enabled && ctx.config.tiers.aAutopublish ? 1 : 0;
      const rows = ctx.db.prepare(`SELECT c.id, c.facts, c.supabase_event_id, c.supabase_updated_at, c.source_id, c.quality_score, c.tier, s.autopublish FROM candidates c JOIN sources s ON s.id = c.source_id
        WHERE c.status = 'pending_review' AND c.supabase_event_id IS NOT NULL AND s.status IN ('active','approved','failing')
          AND ((s.autopublish = 1 AND c.quality_score >= ?) OR (? > 0 AND c.quality_score >= ?) OR (? = 1 AND c.tier = 'A' AND c.quality_score >= ?))
          ORDER BY c.tier = 'A' DESC, c.quality_score DESC, c.id ASC LIMIT ?`).all(ctx.config.autoPublishMinScore, ctx.config.eventAutopublishMinScore, ctx.config.eventAutopublishMinScore,
          tierA, ctx.config.autoPublishMinScore, Math.min(200, budget)) as Array<{ id: number; facts: string; supabase_event_id: string; supabase_updated_at: string | null; source_id: number; quality_score: number; tier: string | null; autopublish: number }>;
      let promoted = 0;
      let locked = 0;
      for (const row of rows) {
        const facts = json<EventFacts | null>(row.facts, null);
        if (!facts || !eventGoesLive(ctx.db, ctx.config, { id: row.source_id, autopublish: row.autopublish }, facts, row.quality_score, row.tier) || Date.parse(facts.startAt) < ctx.now().getTime() + 30 * 60_000) continue;
        if (recall<string | null>(ctx.db, "promote_locked", String(row.id), null) === row.supabase_updated_at) continue;
        const result = await withWriteLock(() => promoteOwnedEvent(client, row.supabase_event_id, row.supabase_updated_at));
        if (result.applied) {
          setCandidate(ctx.db, row.id, { status: "published", published_at: nowIso(ctx.now()), supabase_updated_at: result.updatedAt });
          ctx.db.prepare("UPDATE sources SET events_published_total = events_published_total + 1 WHERE id = ?").run(row.source_id);
          bumpMetric(ctx.db, "events_published");
          bumpMetric(ctx.db, "events_promoted");
          promoted += 1;
        } else {
          // Edited, rejected or published by an admin: do not retry until our own next write.
          remember(ctx.db, "promote_locked", String(row.id), row.supabase_updated_at);
          locked += 1;
        }
      }
      if (promoted) ctx.log("info", `Opublikowano z moderacji ${promoted} wydarzeń spełniających regułę autopublikacji.`);
      return { candidates: rows.length, promoted, locked };
    },

    async "publish.cancel"(job, ctx) {
      const { row } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego.", 6 * HOUR);
      if (!row.supabase_event_id || ctx.config.publishMode === "off" || ctx.config.publishMode === "dry_run") return { skipped: true };
      const result = await updateOwnedEvent(client, row.supabase_event_id, row.supabase_updated_at, { is_cancelled: true });
      setCandidate(ctx.db, row.id, { status: result.applied ? "cancelled" : "update_conflict", supabase_updated_at: result.updatedAt ?? row.supabase_updated_at });
      bumpMetric(ctx.db, result.applied ? "events_cancelled" : "update_conflicts");
      return { cancelled: result.applied };
    },

    async "publish.retract_source"(job, ctx) {
      const sourceId = Number(job.payload.sourceId);
      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego.", 6 * HOUR);
      const rows = ctx.db.prepare("SELECT id, supabase_event_id FROM candidates WHERE source_id = ? AND supabase_event_id IS NOT NULL AND status != 'retracted'").all(sourceId) as Array<{ id: number; supabase_event_id: string }>;
      let archived = 0;
      for (const candidate of rows) {
        if (await archiveOwnedEvent(client, candidate.supabase_event_id, sourceId)) archived += 1;
        setCandidate(ctx.db, candidate.id, { status: "retracted" });
      }
      ctx.db.prepare("UPDATE candidates SET status = 'retracted' WHERE source_id = ?").run(sourceId);
      audit(ctx.db, String(job.payload.actor ?? "system"), "source.retracted", { sourceId, archived, candidates: rows.length });
      ctx.log("warn", `Wycofano źródło ${sourceId}: zarchiwizowano ${archived} wydarzeń.`);
      return { archived };
    }
  }
};
