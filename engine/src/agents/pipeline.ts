// Geolocation, Quality, Content and Publisher agents.

import { aiTaskEnabled } from "../ai/settings.ts";
import { sourcesReadyForAutopublish } from "../autopublish.ts";
import { factsForWriter, SOURCE_NOTE, writeDescriptions } from "../content.ts";
import { type Db, json, nowIso } from "../db.ts";
import { classifyEventForDiscovery } from "../event-classification.ts";
import { type EventFacts, normalizeText, sha256, titleSimilarity } from "../facts.ts";
import { assessQuality, classifyCategory, fallbackCategory, fallbackStrength, inPoland, sameOccurrence } from "../quality.ts";
import { getSource, updateSource } from "../sources.ts";
import type { DefaultVenue } from "./discovery.ts";
import { audit, bumpMetric, metricsForDay, recall, remember, warsawDay } from "../store.ts";
import { CITY_DAILY_CAP, CITY_MIN_WAITING_EVENTS, citySlug, pickCity, plausibleCityName, type VerifiedCity } from "../cities.ts";
import { archiveOwnedEvent, insertCity, insertEvent, matchCity, promoteOwnedEvent, sameDayEvents, updateOwnedEvent } from "../supabase.ts";
import { type AgentDefinition, DAY, DeferError, HOUR, type JobHandler, PermanentError } from "./types.ts";

type CandidateRow = {
  id: number; source_id: number; external_id: string; fingerprint: string; facts: string; status: string; quality_score: number | null;
  category_slug: string | null; city_id: string | null; city_name: string | null; voivodeship: string | null; short_description: string | null;
  description: string | null; supabase_event_id: string | null; supabase_updated_at: string | null; last_seen_at: string;
};

function loadCandidate(db: Db, id: number): { row: CandidateRow; facts: EventFacts } {
  const row = db.prepare("SELECT * FROM candidates WHERE id = ?").get(id) as unknown as CandidateRow | undefined;
  if (!row) throw new PermanentError("Kandydat nie istnieje.");
  return { row, facts: json<EventFacts>(row.facts, null as unknown as EventFacts) };
}

function setCandidate(db: Db, id: number, patch: Record<string, string | number | null>): void {
  const keys = Object.keys(patch);
  db.prepare(`UPDATE candidates SET ${keys.map(key => `${key} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...keys.map(key => patch[key]), nowIso(), id);
}

export function distanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const rad = Math.PI / 180;
  const a = Math.sin((lat2 - lat1) * rad / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin((lon2 - lon1) * rad / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

const MAX_KM_FROM_CITY = 35;

export const geoAgent: AgentDefinition = {
  name: "geo",
  title: "Geolocation Agent",
  description: "Dopasowuje miasto do tabeli cities (bez tworzenia nowych), weryfikuje lub geokoduje współrzędne (Nominatim, 1 req/s, cache) i odrzuca pinezki spoza miasta.",
  role: "worker",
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
      let catalog = await ctx.services.catalog();
      if (!catalog) throw new DeferError("Brak dostępu do katalogu miast (Supabase).", HOUR);
      const cityName = facts.city ?? source?.city ?? null;
      let city = matchCity(catalog, cityName, source?.voivodeship);
      if (!city && cityName) {
        // A city added by the publisher after this process loaded its catalog.
        const added = recall<string | null>(ctx.db, "cities_added", normalizeText(cityName), null);
        if (added && Date.parse(added) > catalog.loadedAt) {
          catalog = await ctx.services.catalog({ fresh: true }) ?? catalog;
          city = matchCity(catalog, cityName, source?.voivodeship);
        }
      }
      if (!city) {
        setCandidate(ctx.db, row.id, { status: "needs_city", city_name: cityName });
        if (cityName) {
          const missing = recall<Record<string, { name: string; voivodeship: string | null; count: number }>>(ctx.db, "geo", "missing_cities", {});
          const key = cityName.toLowerCase();
          missing[key] = { name: cityName, voivodeship: source?.voivodeship ?? null, count: (missing[key]?.count ?? 0) + 1 };
          remember(ctx.db, "geo", "missing_cities", missing);
        }
        bumpMetric(ctx.db, "needs_city");
        if (plausibleCityName(cityName)) {
          const waiting = (ctx.db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE status = 'needs_city' AND city_name = ?").get(cityName) as { n: number }).n;
          if (waiting >= CITY_MIN_WAITING_EVENTS) {
            ctx.enqueue("geo.verify_city", { name: cityName, voivodeship: source?.voivodeship ?? null }, { dedupeKey: `city:${normalizeText(cityName)}`, priority: 46 });
          }
        }
        return { needsCity: cityName };
      }
      const near = (lat: number, lon: number) => inPoland(lat, lon) && (city.latitude == null || city.longitude == null || distanceKm(lat, lon, city.latitude, city.longitude) <= MAX_KM_FROM_CITY);
      let { latitude, longitude } = facts;
      if (latitude == null || longitude == null || !near(latitude, longitude)) {
        latitude = null; longitude = null;
        if (facts.venueName || facts.address) {
          const hit = await ctx.services.geocode({ venue: facts.venueName, street: facts.address, city: city.name, postalCode: facts.postalCode });
          if (hit && near(hit.lat, hit.lon)) { latitude = hit.lat; longitude = hit.lon; }
        }
      }
      if (latitude == null || longitude == null) {
        setCandidate(ctx.db, row.id, { status: "needs_geo", city_id: city.id, city_name: city.name, voivodeship: city.voivodeship });
        bumpMetric(ctx.db, "needs_geo");
        return { needsGeo: true };
      }
      const updated: EventFacts = { ...facts, latitude, longitude, city: city.name };
      setCandidate(ctx.db, row.id, { status: "geo_ok", facts: JSON.stringify(updated), city_id: city.id, city_name: city.name, voivodeship: city.voivodeship });
      ctx.enqueue("quality.check", { candidateId: row.id }, { dedupeKey: `quality:${row.id}`, priority: 44 });
      return { cityId: city.id };
    },

    /** Confirms a missing city in OpenStreetMap before the publisher may add it to `cities`. */
    async "geo.verify_city"(job, ctx) {
      const name = String(job.payload.name ?? "").trim();
      const voivodeship = typeof job.payload.voivodeship === "string" ? job.payload.voivodeship : null;
      if (!plausibleCityName(name)) return { rejected: "implausible_name" };
      const key = normalizeText(name);
      const previous = recall<{ result: string; at: string } | null>(ctx.db, "city_verification", key, null);
      if (previous?.result === "rejected" && ctx.now().getTime() - Date.parse(previous.at) < 30 * DAY) return { rejected: "recently_rejected" };
      if (!ctx.services.lookupCity) return { skipped: "no_geocoder" };
      const verified = pickCity(await ctx.services.lookupCity(name), name, voivodeship);
      remember(ctx.db, "city_verification", key, { result: verified ? "verified" : "rejected", at: ctx.now().toISOString(), voivodeship });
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
  description: "Waliduje fakty, liczy wynik jakości, przypisuje kategorię regułami i usuwa duplikaty między źródłami.",
  role: "worker",
  handlers: {
    async "quality.check"(job, ctx) {
      const { row, facts } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      if (row.status === "retracted") return { skipped: "retracted" };
      if (row.supabase_event_id && facts.status === "cancelled") {
        ctx.enqueue("publish.cancel", { candidateId: row.id }, { dedupeKey: `cancel:${row.id}`, priority: 30 });
        return { cancellation: true };
      }
      const catalog = await ctx.services.catalog();
      if (!catalog) throw new DeferError("Brak katalogu kategorii.", HOUR);
      const available = new Set(catalog.categories.keys());
      let categorySlug = classifyCategory(facts, available);
      let categoryFromFallback: false | "strong" | "weak" = false;
      let categoryFromAi = false;
      if (categorySlug === "inne" || !categorySlug) {
        // Rules found nothing: a cached AI answer (title only) wins over the source fallback.
        const cached = recall<{ slug: string | null; confidence: string } | null>(ctx.db, "ai_category", normalizeText(facts.title), null);
        if (cached?.slug && cached.confidence === "high" && cached.slug !== "inne" && available.has(cached.slug)) {
          categorySlug = cached.slug;
          categoryFromAi = true;
        } else if (!cached && !job.payload.skipAi && aiTaskEnabled(ctx.db, ctx.config, "categorize")) {
          setCandidate(ctx.db, row.id, { status: "ai_category_pending" });
          ctx.enqueue("ai.categorize_batch", {}, { dedupeKey: "ai:categorize", priority: 60, runAfter: new Date(ctx.now().getTime() + 2 * 60_000) });
          return { awaitingAi: "categorize" };
        }
      }
      if (!categoryFromAi && (categorySlug === "inne" || !categorySlug)) {
        const source = getSource(ctx.db, row.source_id);
        const sourceDefault = recall<string | null>(ctx.db, "default_category", String(row.source_id), null);
        const fallback = fallbackCategory(facts, sourceDefault, source?.name ?? null, available);
        if (fallback) {
          categorySlug = fallback;
          // Only a source default backed by ≥85% of its history is "strong"; name hints are always weak.
          categoryFromFallback = fallback === sourceDefault ? fallbackStrength(recall<number | null>(ctx.db, "default_category_share", String(row.source_id), null)) : "weak";
        }
      }
      const { score, issues } = assessQuality(facts, { cityId: row.city_id, categorySlug, categoryFromFallback, categoryFromAi, now: ctx.now() });
      const blocking = issues.filter(issue => issue.blocking);
      if (blocking.length) {
        setCandidate(ctx.db, row.id, { status: "quality_failed", quality_score: score, quality_issues: JSON.stringify(issues), category_slug: categorySlug });
        bumpMetric(ctx.db, "quality_failed");
        return { failed: blocking.map(issue => issue.code) };
      }
      if (!row.supabase_event_id) {
        // Cross-source duplicate inside the engine: same occurrence or very similar title the same day in the same city.
        const others = ctx.db.prepare(`SELECT id, facts, city_name, quality_score FROM candidates
          WHERE city_id = ? AND id != ? AND source_id != ? AND status IN ('ready','published','pending_review','quality_ok')`).all(row.city_id, row.id, row.source_id) as Array<{ id: number; facts: string; city_name: string; quality_score: number | null }>;
        const city = row.city_name ?? "";
        const duplicate = others.find(other => {
          const otherFacts = json<EventFacts>(other.facts, null as unknown as EventFacts);
          if (!otherFacts) return false;
          return sameOccurrence({ title: facts.title, startAt: facts.startAt, city }, { title: otherFacts.title, startAt: otherFacts.startAt, city: other.city_name })
            || (titleSimilarity(facts.title, otherFacts.title) >= 0.8 && Math.abs(Date.parse(facts.startAt) - Date.parse(otherFacts.startAt)) <= 3 * HOUR);
        });
        if (duplicate) {
          setCandidate(ctx.db, row.id, { status: "duplicate", quality_score: score, quality_issues: JSON.stringify([{ code: "duplicate", blocking: true, message: `Duplikat kandydata ${duplicate.id}` }]) });
          bumpMetric(ctx.db, "duplicates");
          return { duplicateOf: duplicate.id };
        }
      }
      setCandidate(ctx.db, row.id, { status: "quality_ok", quality_score: score, quality_issues: JSON.stringify(issues), category_slug: categorySlug });
      ctx.db.prepare("UPDATE sources SET events_valid_total = events_valid_total + ? WHERE id = ?").run(row.supabase_event_id ? 0 : 1, row.source_id);
      ctx.enqueue("content.write", { candidateId: row.id }, { dedupeKey: `content:${row.id}`, priority: 43 });
      const classification = classifyEventForDiscovery({ title: facts.title, categorySlug: categoryFromFallback ? null : categorySlug, keywords: facts.keywords });
      return { score, category: categorySlug, discovery: {
        audiences: [...classification.audiences], moods: [...classification.moods], features: [...classification.features]
      } };
    }
  }
};

export const contentAgent: AgentDefinition = {
  name: "content",
  title: "Content Agent",
  description: "Pisze własne krótkie opisy wyłącznie z faktów (szablony, bez modelu językowego). Nie czyta opisów źródła.",
  role: "worker",
  handlers: {
    async "content.write"(job, ctx) {
      const { row, facts } = loadCandidate(ctx.db, Number(job.payload.candidateId));
      if (row.status !== "quality_ok") return { skipped: row.status };
      let text = writeDescriptions(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? "");
      if (aiTaskEnabled(ctx.db, ctx.config, "describe")) {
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
      ctx.enqueue("publish.candidate", { candidateId: row.id }, { dedupeKey: `publish:${row.id}`, priority: 42 });
      return { ok: true };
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
  schedules: [{ jobType: "publish.sweep", everyMs: 15 * 60_000 }, { jobType: "publish.promote", everyMs: 15 * 60_000 }, { jobType: "publish.enable_autopublish", everyMs: 30 * 60_000 }],
  handlers: {
    async "publish.sweep"(_job, ctx) {
      if (ctx.config.publishMode === "off") return { mode: "off" };
      const rows = ctx.db.prepare("SELECT id FROM candidates WHERE status = 'ready' ORDER BY quality_score DESC, id ASC LIMIT 500").all() as Array<{ id: number }>;
      for (const row of rows) ctx.enqueue("publish.candidate", { candidateId: row.id }, { dedupeKey: `publish:${row.id}`, priority: 42 });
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

      if (row.supabase_event_id && mode === "dry_run") {
        ctx.log("info", `[dry-run] aktualizacja: ${facts.title} (${row.city_name}, ${facts.startAt})`);
        bumpMetric(ctx.db, "dry_run_ready");
        return { dryRun: true, wouldUpdate: true };
      }

      const client = ctx.services.serviceDb;
      if (!client) throw new DeferError("Brak klucza serwisowego Supabase w kontenerze publisher.", 6 * HOUR);
      if (row.supabase_event_id) {
        const result = await updateOwnedEvent(client, row.supabase_event_id, row.supabase_updated_at, {
          start_at: facts.startAt, end_at: facts.endAt, is_all_day: facts.isAllDay, price_type: facts.priceType, price_min: facts.priceMin,
          price_max: facts.priceMax, currency: facts.currency, short_description: row.short_description, description: row.description,
          category_id: categoryId, ...(row.quality_score == null ? {} : { confidence_score: row.quality_score })
        });
        // An update never changes moderation state: a pending_review record stays pending.
        const supabaseStatus = (ctx.db.prepare("SELECT published_at FROM candidates WHERE id = ?").get(row.id) as { published_at: string | null }).published_at ? "published" : "pending_review";
        setCandidate(ctx.db, row.id, { status: result.applied ? supabaseStatus : "update_conflict", supabase_updated_at: result.updatedAt ?? row.supabase_updated_at });
        bumpMetric(ctx.db, result.applied ? "events_updated" : "update_conflicts");
        return { updated: result.applied };
      }

      // Cap check, duplicate check and insert run one at a time, so parallel jobs can
      // neither overshoot the daily cap nor insert the same occurrence twice.
      return withWriteLock(async () => {
      if (mode !== "dry_run" && writtenToday(ctx.db) >= ctx.config.publishDailyCap) {
        throw new DeferError(`Dzienny limit zapisów (${ctx.config.publishDailyCap}) osiągnięty.`, 3 * HOUR);
      }
      if (!row.city_id || !row.city_name) throw new DeferError("Brak miasta.", HOUR);
      const existing = await sameDayEvents(client, row.city_id, facts.startAt);
      const duplicate = existing.find(event => sameOccurrence({ title: event.title, startAt: event.start_at, city: row.city_name ?? "" }, { title: facts.title, startAt: facts.startAt, city: row.city_name ?? "" })
        || (titleSimilarity(event.title, facts.title) >= 0.8 && Math.abs(Date.parse(event.start_at) - Date.parse(facts.startAt)) <= 3 * HOUR));
      if (duplicate) {
        setCandidate(ctx.db, row.id, { status: "duplicate", quality_issues: JSON.stringify([{ code: "duplicate_supabase", blocking: true, message: `Istnieje wydarzenie ${duplicate.id}` }]) });
        bumpMetric(ctx.db, "duplicates");
        return { duplicateOf: duplicate.id };
      }
      // Facts read by AI from plain page text always go to moderation, whatever the score.
      const autopublish = mode === "publish" && source.autopublish === 1 && facts.method !== "ai_html" && (row.quality_score ?? 0) >= ctx.config.autoPublishMinScore;
      if (mode === "dry_run") {
        ctx.log("info", `[dry-run] ${autopublish ? "publikacja" : "pending_review"}: ${facts.title} (${row.city_name}, ${facts.startAt})`);
        bumpMetric(ctx.db, "dry_run_ready");
        return { dryRun: true, autopublish };
      }
      const result = await insertEvent(client, {
        sourceId: source.id, sourceName: source.name ?? source.domain, facts, cityId: row.city_id, cityName: row.city_name, categoryId,
        shortDescription: row.short_description ?? "", description: row.description ?? "", publish: autopublish,
        checkedAt: row.last_seen_at, confidenceScore: row.quality_score
      });
      setCandidate(ctx.db, row.id, { status: result.status, supabase_event_id: result.eventId, supabase_updated_at: result.updatedAt, published_at: result.status === "published" ? nowIso() : null });
      if (result.status === "published") {
        ctx.db.prepare("UPDATE sources SET events_published_total = events_published_total + 1 WHERE id = ?").run(source.id);
        bumpMetric(ctx.db, "events_published");
      } else bumpMetric(ctx.db, "events_pending_review");
      return { eventId: result.eventId, status: result.status };
      });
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
      const ready = sourcesReadyForAutopublish(ctx.db, ctx.config.autoPublishMinScore);
      for (const source of ready) {
        updateSource(ctx.db, source.id, { autopublish: 1 });
        audit(ctx.db, "engine", "source.autopublish_auto", { id: source.id, domain: source.domain, sample: source.sample, strong: source.strong });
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
      const rows = ctx.db.prepare(`SELECT c.id, c.facts, c.supabase_event_id, c.supabase_updated_at, c.source_id FROM candidates c JOIN sources s ON s.id = c.source_id
        WHERE c.status = 'pending_review' AND c.supabase_event_id IS NOT NULL AND s.autopublish = 1 AND s.status IN ('active','approved','failing')
          AND c.quality_score >= ? ORDER BY c.quality_score DESC, c.id ASC LIMIT ?`).all(ctx.config.autoPublishMinScore, Math.min(200, budget)) as Array<{ id: number; facts: string; supabase_event_id: string; supabase_updated_at: string | null; source_id: number }>;
      let promoted = 0;
      let locked = 0;
      for (const row of rows) {
        const facts = json<EventFacts | null>(row.facts, null);
        if (!facts || facts.method === "ai_html" || Date.parse(facts.startAt) < ctx.now().getTime() + 30 * 60_000) continue;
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
