// Gateway to the existing MapaImprez Supabase. Uses only existing tables and
// columns (events, locations, event_sources, event_tags, categories, cities, tags); no schema
// change is needed. Reads use the publishable key; writes need the service key,
// which is only present in the `publisher` container.

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../database.types.ts";
import type { EngineConfig } from "./config.ts";
import { type EventFacts, eventKey, localDay, normalizeText } from "./facts.ts";

export type Client = SupabaseClient<Database>;
export type City = { id: string; name: string; slug: string; voivodeship: string | null; county: string | null; latitude: number | null; longitude: number | null };
/** Tags: slug → id from the admin's list (`tags`); empty when the table cannot be read. Optional for older fixtures. */
export type Catalog = { categories: Map<string, string>; cities: City[]; tags?: Map<string, string>; loadedAt: number };

export const ENGINE_MARKER_PREFIX = "EventMap engine v1;";

export function publicClient(config: EngineConfig): Client | null {
  if (!config.supabaseUrl || !config.supabasePublishableKey) return null;
  return createClient<Database>(config.supabaseUrl, config.supabasePublishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

export function serviceClient(config: EngineConfig): Client | null {
  if (!config.supabaseUrl || !config.supabaseServiceKey) return null;
  return createClient<Database>(config.supabaseUrl, config.supabaseServiceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function readAll<T>(fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>, max = 50000): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await fetchPage(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  return rows;
}

export async function loadCatalog(client: Client): Promise<Catalog> {
  const [categories, cities] = await Promise.all([
    readAll((from, to) => client.from("categories").select("id,slug").order("id").range(from, to)),
    readAll((from, to) => client.from("cities").select("id,name,slug,voivodeship,county,latitude,longitude").eq("is_active", true).order("id").range(from, to))
  ]);
  // Tags are optional: a project without the read policy still gets categories and cities.
  const tags = await readAll((from, to) => client.from("tags").select("id,slug").order("id").range(from, to)).catch(() => [] as Array<{ id: string; slug: string }>);
  return { categories: new Map(categories.map(row => [row.slug, row.id])), cities: cities as City[], tags: new Map(tags.map(row => [row.slug, row.id])), loadedAt: Date.now() };
}

/**
 * Adds hashtags to an event (owner 2026-12-04). Only adds, never removes: a tag set by the admin or
 * organiser stays, and a tag the engine gave once is not taken back. Returns how many were new.
 */
export async function addEventTags(client: Client, eventId: string, tagIds: readonly string[]): Promise<number> {
  const wanted = [...new Set(tagIds)];
  if (!wanted.length) return 0;
  const { data: existing, error } = await client.from("event_tags").select("tag_id").eq("event_id", eventId);
  if (error) throw new Error(`Odczyt tagów wydarzenia: ${error.message}`);
  const have = new Set((existing ?? []).map(row => row.tag_id));
  const missing = wanted.filter(id => !have.has(id));
  if (!missing.length) return 0;
  const inserted = await client.from("event_tags").upsert(missing.map(tag_id => ({ event_id: eventId, tag_id })), { onConflict: "event_id,tag_id", ignoreDuplicates: true });
  if (inserted.error) throw new Error(`Zapis tagów wydarzenia: ${inserted.error.message}`);
  return missing.length;
}

/**
 * Adds a city verified by the engine (owner decision 2026-11-28). Re-uses an existing row with the
 * same name and voivodeship; picks a free slug otherwise. Returns the city and whether it was created.
 */
export async function insertCity(client: Client, input: { name: string; voivodeship: string; county: string | null; latitude: number; longitude: number; slugFor: (taken: ReadonlySet<string>) => string }): Promise<{ city: City; created: boolean }> {
  const { data: sameName, error } = await client.from("cities").select("id,name,slug,voivodeship,county,latitude,longitude,is_active").ilike("name", input.name);
  if (error) throw new Error(`Odczyt miast: ${error.message}`);
  const existing = (sameName ?? []).find(row => normalizeText(row.name) === normalizeText(input.name) && (!row.voivodeship || normalizeText(row.voivodeship) === normalizeText(input.voivodeship)));
  if (existing) return { city: existing as City, created: false };
  const base = normalizeText(input.name).replaceAll(" ", "-");
  const { data: slugs, error: slugError } = await client.from("cities").select("slug").like("slug", `${base}%`);
  if (slugError) throw new Error(`Odczyt slugów miast: ${slugError.message}`);
  const slug = input.slugFor(new Set((slugs ?? []).map(row => row.slug)));
  const inserted = await client.from("cities").insert({
    name: input.name, slug, voivodeship: input.voivodeship, county: input.county, latitude: input.latitude, longitude: input.longitude, is_active: true
  }).select("id,name,slug,voivodeship,county,latitude,longitude").single();
  if (inserted.error || !inserted.data) throw new Error(`Zapis miasta: ${inserted.error?.message ?? "brak ID"}`);
  return { city: inserted.data as City, created: true };
}

/** Exact, unambiguous city match; optional voivodeship narrows homonyms (e.g. several "Nowa Wieś"). */
export function matchCity(catalog: Catalog, cityName: string | null, voivodeship?: string | null): City | null {
  if (!cityName) return null;
  const wanted = normalizeText(cityName);
  let matches = catalog.cities.filter(city => normalizeText(city.name) === wanted);
  if (matches.length > 1 && voivodeship) {
    const narrowed = matches.filter(city => normalizeText(city.voivodeship) === normalizeText(voivodeship));
    if (narrowed.length) matches = narrowed;
  }
  return matches.length === 1 ? matches[0] : null;
}

export function engineMarker(sourceId: number, key: string, url: string): string {
  return `${ENGINE_MARKER_PREFIX} source=${sourceId}; key=${key}; url=${url}`.slice(0, 3900);
}

export function engineSlug(title: string, city: string, startAt: string, key: string): string {
  const base = normalizeText(`${title} ${city} ${localDay(startAt)}`).replaceAll(" ", "-").slice(0, 140).replace(/-+$/, "");
  return `${base}-${key.slice(0, 10)}`;
}

/** Existing events in the same city on the same local day — for cross-source deduplication. */
export type SameDayEvent = { id: string; title: string; start_at: string; is_all_day: boolean | null; review_note: string | null; sourceUrls: string[]; engineSourceId: number | null };

export async function sameDayEvents(client: Client, cityId: string, startAt: string): Promise<SameDayEvent[]> {
  const day = localDay(startAt);
  const from = new Date(`${day}T00:00:00Z`).getTime() - 3 * 3600_000;
  const to = from + 30 * 3600_000;
  const { data, error } = await client.from("events")
    .select("id,title,start_at,is_all_day,review_note,status,locations!inner(city_id),event_sources(source_url)")
    .eq("locations.city_id", cityId)
    .gte("start_at", new Date(from).toISOString()).lt("start_at", new Date(to).toISOString())
    .neq("status", "rejected").limit(1000);
  if (error) throw new Error(`Odczyt duplikatów: ${error.message}`);
  return (data ?? []).filter(row => localDay(row.start_at) === day).map(row => ({
    id: row.id, title: row.title, start_at: row.start_at, is_all_day: row.is_all_day, review_note: row.review_note,
    sourceUrls: (row.event_sources ?? []).map(source => source.source_url).filter((url): url is string => Boolean(url)),
    engineSourceId: engineSourceOf(row.review_note)
  }));
}

/** Engine source id from our review_note marker; null for curated/manual records. */
export function engineSourceOf(reviewNote: string | null): number | null {
  if (!reviewNote?.startsWith(ENGINE_MARKER_PREFIX)) return null;
  const match = /source=(\d+);/.exec(reviewNote);
  return match ? Number(match[1]) : null;
}

export async function ensureLocation(client: Client, cityId: string, facts: EventFacts): Promise<string> {
  const name = facts.venueName ?? facts.address ?? "";
  const { data, error } = await client.from("locations").select("id,name,address").eq("city_id", cityId).limit(2000);
  if (error) throw new Error(`Odczyt lokalizacji: ${error.message}`);
  const existing = (data ?? []).find(row => normalizeText(row.name) === normalizeText(name)
    && (!facts.address || !row.address || normalizeText(row.address) === normalizeText(facts.address)));
  if (existing) return existing.id;
  const inserted = await client.from("locations").insert({
    name, address: facts.address, city_id: cityId, latitude: facts.latitude, longitude: facts.longitude, postal_code: facts.postalCode
  }).select("id").single();
  if (inserted.error || !inserted.data) throw new Error(`Zapis lokalizacji: ${inserted.error?.message ?? "brak ID"}`);
  return inserted.data.id;
}

export type PublishInput = {
  sourceId: number; sourceName: string; facts: EventFacts; cityId: string; cityName: string; categoryId: string;
  shortDescription: string; description: string; publish: boolean; checkedAt: string; confidenceScore: number | null;
  /** Image with a reusable licence, credit in the URL fragment (media.ts); null = licensed EventVisual cover. */
  mainImageUrl?: string | null;
  /** Tag ids (event-tags.ts, only from the tags table); written before publication, a failure never blocks the event. */
  tagIds?: readonly string[];
};

export type PublishResult = { eventId: string; status: "published" | "pending_review"; updatedAt: string | null; slug: string; tagsWritten?: number; tagError?: string };

/**
 * Same safe order as scripts/import-curated-events.mjs: insert as pending_review,
 * attach the source, confirm it, and only then publish with an optimistic guard.
 * main_image_url is set only for an image with a reusable licence (media.ts), else null → EventVisual covers.
 */
export async function insertEvent(client: Client, input: PublishInput): Promise<PublishResult> {
  const key = eventKey(input.facts.title, input.cityName, input.facts.startAt);
  const marker = engineMarker(input.sourceId, key, input.facts.url);
  const slug = engineSlug(input.facts.title, input.cityName, input.facts.startAt, key);
  const locationId = await ensureLocation(client, input.cityId, input.facts);
  const created = await client.from("events").insert({
    title: input.facts.title, slug, category_id: input.categoryId, location_id: locationId,
    start_at: input.facts.startAt, end_at: input.facts.endAt, timezone: "Europe/Warsaw", is_all_day: input.facts.isAllDay,
    short_description: input.shortDescription, description: input.description,
    price_type: input.facts.priceType, price_min: input.facts.priceMin, price_max: input.facts.priceMax, currency: input.facts.currency,
    confidence_score: input.confidenceScore,
    organizer_id: null, submitted_by_organizer_id: null, status: "pending_review", visibility: "public",
    is_cancelled: false, is_featured: false, is_verified: false, published_at: null, main_image_url: input.mainImageUrl ?? null, review_note: marker
  }).select("id,updated_at").single();
  if (created.error || !created.data) throw new Error(`Zapis wydarzenia: ${created.error?.message ?? "brak ID"}`);
  const eventId = created.data.id;
  const source = await client.from("event_sources").insert({
    event_id: eventId, source_type: "engine", source_name: input.sourceName.slice(0, 300), source_url: input.facts.url,
    external_id: `engine:${input.sourceId}:${input.facts.externalId}`.slice(0, 500), raw_title: input.facts.title,
    raw_date: input.facts.startAt, raw_location: [input.facts.venueName, input.facts.address, input.cityName].filter(Boolean).join(", "),
    scraped_at: input.checkedAt, last_seen_at: input.checkedAt, is_active: true
  }).select("id").single();
  if (source.error || !source.data) throw new Error(`Zapis źródła (wydarzenie ${eventId} pozostaje pending_review): ${source.error?.message ?? "brak ID"}`);
  // Hashtags before publication, so the first public render has them. event_tags has no updated_at guard to break.
  let tagsWritten = 0;
  let tagError: string | undefined;
  try { tagsWritten = await addEventTags(client, eventId, input.tagIds ?? []); }
  catch (error) { tagError = error instanceof Error ? error.message : String(error); }
  const tagged = { tagsWritten, ...(tagError ? { tagError } : {}) };
  if (!input.publish) return { eventId, status: "pending_review", updatedAt: created.data.updated_at, slug, ...tagged };
  let publication = client.from("events").update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", eventId).eq("status", "pending_review").eq("review_note", marker).is("submitted_by_organizer_id", null);
  publication = created.data.updated_at ? publication.eq("updated_at", created.data.updated_at) : publication.is("updated_at", null);
  const published = await publication.select("id,status,updated_at").maybeSingle();
  if (published.error || !published.data || published.data.status !== "published") {
    return { eventId, status: "pending_review", updatedAt: created.data.updated_at, slug, ...tagged };
  }
  return { eventId, status: "published", updatedAt: published.data.updated_at, slug, ...tagged };
}

/**
 * Applies a factual change from the source (date, place, price, cancellation) only
 * if nobody edited the record since our last write (updated_at guard) and the
 * record still carries our marker. Otherwise the change becomes a review item.
 */
export async function updateOwnedEvent(client: Client, eventId: string, expectedUpdatedAt: string | null, patch: Database["public"]["Tables"]["events"]["Update"]): Promise<{ applied: boolean; updatedAt: string | null }> {
  let query = client.from("events").update(patch).eq("id", eventId).like("review_note", `${ENGINE_MARKER_PREFIX}%`);
  query = expectedUpdatedAt ? query.eq("updated_at", expectedUpdatedAt) : query.is("updated_at", null);
  const { data, error } = await query.select("id,updated_at").maybeSingle();
  if (error) throw new Error(`Aktualizacja wydarzenia: ${error.message}`);
  return { applied: Boolean(data), updatedAt: data?.updated_at ?? null };
}

/**
 * Image for an engine record that has none (openverse.ts backfill): only our own record (marker),
 * only while main_image_url is still empty and untouched since our last write (manual edits win).
 */
export async function setOwnedEventImage(client: Client, eventId: string, expectedUpdatedAt: string | null, mainImageUrl: string): Promise<{ applied: boolean; updatedAt: string | null }> {
  let query = client.from("events").update({ main_image_url: mainImageUrl }).eq("id", eventId).like("review_note", `${ENGINE_MARKER_PREFIX}%`).is("main_image_url", null);
  query = expectedUpdatedAt ? query.eq("updated_at", expectedUpdatedAt) : query.is("updated_at", null);
  const { data, error } = await query.select("id,updated_at").maybeSingle();
  if (error) throw new Error(`Zapis grafiki wydarzenia: ${error.message}`);
  return { applied: Boolean(data), updatedAt: data?.updated_at ?? null };
}

/**
 * Publishes an engine record that is still waiting in moderation. Only our own,
 * untouched records qualify: status pending_review, engine marker, no organiser,
 * and updated_at unchanged since our last write (an admin edit or decision wins).
 */
export async function promoteOwnedEvent(client: Client, eventId: string, expectedUpdatedAt: string | null): Promise<{ applied: boolean; updatedAt: string | null }> {
  let query = client.from("events").update({ status: "published", published_at: new Date().toISOString() })
    .eq("id", eventId).eq("status", "pending_review").like("review_note", `${ENGINE_MARKER_PREFIX}%`).is("submitted_by_organizer_id", null);
  query = expectedUpdatedAt ? query.eq("updated_at", expectedUpdatedAt) : query.is("updated_at", null);
  const { data, error } = await query.select("id,status,updated_at").maybeSingle();
  if (error) throw new Error(`Publikacja wydarzenia z moderacji: ${error.message}`);
  return { applied: data?.status === "published", updatedAt: data?.updated_at ?? null };
}

/**
 * Backfill of engine hashtags on records already in Supabase: only events that still carry our
 * marker and are published or waiting in moderation (never rejected, archived or organiser records).
 * Adds missing tags only. Reads existing tags in one query per chunk and writes in one upsert.
 */
export async function addTagsToOwnedEvents(client: Client, entries: ReadonlyArray<{ eventId: string; tagIds: readonly string[] }>): Promise<{ eligible: Set<string>; written: number }> {
  const ids = [...new Set(entries.filter(entry => entry.tagIds.length).map(entry => entry.eventId))];
  const eligible = new Set<string>();
  if (!ids.length) return { eligible, written: 0 };
  const owned = await client.from("events").select("id,status,review_note,submitted_by_organizer_id").in("id", ids);
  if (owned.error) throw new Error(`Odczyt wydarzeń do tagowania: ${owned.error.message}`);
  for (const row of owned.data ?? []) {
    if (row.review_note?.startsWith(ENGINE_MARKER_PREFIX) && !row.submitted_by_organizer_id && (row.status === "published" || row.status === "pending_review")) eligible.add(row.id);
  }
  if (!eligible.size) return { eligible, written: 0 };
  const existing = await client.from("event_tags").select("event_id,tag_id").in("event_id", [...eligible]);
  if (existing.error) throw new Error(`Odczyt tagów wydarzeń: ${existing.error.message}`);
  const have = new Set((existing.data ?? []).map(row => `${row.event_id}|${row.tag_id}`));
  const rows: Array<{ event_id: string; tag_id: string }> = [];
  for (const entry of entries) {
    if (!eligible.has(entry.eventId)) continue;
    for (const tagId of new Set(entry.tagIds)) {
      const key = `${entry.eventId}|${tagId}`;
      if (have.has(key)) continue;
      have.add(key);
      rows.push({ event_id: entry.eventId, tag_id: tagId });
    }
  }
  if (!rows.length) return { eligible, written: 0 };
  const inserted = await client.from("event_tags").upsert(rows, { onConflict: "event_id,tag_id", ignoreDuplicates: true });
  if (inserted.error) throw new Error(`Zapis tagów wydarzeń: ${inserted.error.message}`);
  return { eligible, written: rows.length };
}

/** Retraction (per source): archive, never delete — reversible by the admin. */
export async function archiveOwnedEvent(client: Client, eventId: string, sourceId: number): Promise<boolean> {
  const { data, error } = await client.from("events").update({ status: "archived" })
    .eq("id", eventId).like("review_note", `${ENGINE_MARKER_PREFIX} source=${sourceId};%`).select("id").maybeSingle();
  if (error) throw new Error(`Wycofanie wydarzenia: ${error.message}`);
  if (data) await client.from("event_sources").update({ is_active: false }).eq("event_id", eventId).like("external_id", `engine:${sourceId}:%`);
  return Boolean(data);
}

/** Public, upcoming events for coverage analysis (publishable key; published/public/not cancelled). */
export async function upcomingCoverage(client: Client, days = 60): Promise<Array<{ category: string | null; voivodeship: string | null; city: string | null }>> {
  const now = new Date();
  const until = new Date(now.getTime() + days * 86400_000);
  const rows = await readAll((from, to) => client.from("events")
    .select("id,category:categories(slug),location:locations(city:cities(name,voivodeship))")
    .eq("status", "published").eq("visibility", "public").or("is_cancelled.is.null,is_cancelled.eq.false")
    .gte("start_at", now.toISOString()).lt("start_at", until.toISOString()).order("id").range(from, to), 100000);
  type Row = { category: { slug: string } | { slug: string }[] | null; location: { city: { name: string; voivodeship: string | null } | { name: string; voivodeship: string | null }[] | null } | { city: unknown }[] | null };
  const one = <T>(value: T | T[] | null | undefined): T | null => Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
  return (rows as unknown as Row[]).map(row => {
    const location = one(row.location as { city: { name: string; voivodeship: string | null } | { name: string; voivodeship: string | null }[] | null } | null);
    const city = one(location?.city ?? null);
    return { category: one(row.category)?.slug ?? null, voivodeship: city?.voivodeship ?? null, city: city?.name ?? null };
  });
}
