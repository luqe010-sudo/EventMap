import { PublicSearchInputError } from "./public-search-params";
import { resolveDateRange } from "./date-range";
import { eventOverlapsWindow, publicDateLowerBoundExpression } from "./event-dates";
import type { Database } from "@/database.types";
import { createSupabaseServerClient } from "@/lib/supabase";
import { toPluralCategoryName, toPluralCategorySlug, toSlug } from "@/lib/slugs";
import { toAppDate } from "@/lib/date-format";
import { isPromotionActive } from "@/lib/promotion";
import { slugify } from "@/lib/slugify";
import type { DateFilter, PriceFilterMode } from "@/lib/filters";
import { comparePublicSearchItems, distanceBetweenCoordinates, hasLocationCoordinates, matchesPublicEventQuery, publicEventSearchTerms, radiusBoundingBox, type Coordinates, type PublicEventSort } from "./event-search";
import { PUBLIC_DISCOVERY_TAG_SELECT, readDiscoveryTagSlugs, type DiscoveryTagJoin } from "./discovery-tags";
import { LISTED_OCCURRENCES_LIMIT, groupOccurrences, occurrenceGroupKey, type EventOccurrence, type OccurrenceGroup } from "./event-occurrences";
import { eventPath } from "./slugs";
import { CATEGORY_TAG_SLUGS, hasTargetTaxonomy, NEW_CATEGORY_SLUGS, PARENT_CATEGORIES, TARGET_CATEGORIES } from "./category-taxonomy";
import { parseTagFilterSlug, TAG_FILTER_BUTTONS, tagFilterSlug } from "./event-tags";
export { hasLocationCoordinates } from "./event-search";
export type { EventOccurrence } from "./event-occurrences";

type Tables = Database["public"]["Tables"];
type EventRow = Tables["events"]["Row"];
type CategoryRow = Tables["categories"]["Row"];
type CityRow = Tables["cities"]["Row"];
type LocationRow = Tables["locations"]["Row"];
type OrganizerRow = Tables["organizers"]["Row"];
type EventSourceRow = Tables["event_sources"]["Row"];
type CityPageRow = Tables["city_pages"]["Row"];

export type EventCategory = string;

export type EventSourceSummary = Pick<
  EventSourceRow,
  "source_name" | "source_url" | "source_type" | "last_seen_at"
>;

export type EventWithRelations = Pick<
  EventRow,
  | "id"
  | "title"
  | "slug"
  | "description"
  | "short_description"
  | "start_at"
  | "end_at"
  | "is_all_day"
  | "main_image_url"
  | "price_type"
  | "price_min"
  | "price_max"
  | "currency"
  | "status"
  | "visibility"
  | "is_featured"
  | "featured_until"
  | "is_verified"
  | "is_cancelled"
  | "updated_at"
> & {
  category: Pick<CategoryRow, "id" | "name" | "slug" | "icon" | "color"> | null;
  location: Pick<
    LocationRow,
    | "id"
    | "name"
    | "address"
    | "city_id"
    | "municipality"
    | "county"
    | "voivodeship"
    | "latitude"
    | "longitude"
    | "google_maps_url"
  > & {
    city: Pick<CityRow, "id" | "name" | "slug" | "latitude" | "longitude" | "county" | "voivodeship" | "is_active"> | null;
  } | null;
  organizer: Pick<
    OrganizerRow,
    "name" | "slug" | "website" | "facebook_url" | "phone" | "logo_url" | "type" | "is_verified"
  > | null;
  sources: EventSourceSummary[];
};

export type EventItem = Omit<EventWithRelations, "category" | "organizer"> & {
  imageUrl: string;
  startDate: string;
  endDate?: string;
  address: string;
  city: string;
  citySlug: string;
  latitude: number | null;
  longitude: number | null;
  categoryName: EventCategory;
  categorySlug: string;
  categoryRelation: EventWithRelations["category"];
  category: EventCategory;
  categoryColor: string;
  organizerName: string;
  organizer: string;
  organizerRelation: EventWithRelations["organizer"];
  organizerUrl: string;
  ticketUrl?: string;
  price: string;
  tags: string[];
  sourceType: "supabase";
  isFeatured: boolean;
  /** Other dates of the same event at the same venue (soonest first, capped). */
  otherOccurrences?: EventOccurrence[];
  /** How many other dates there are; may exceed otherOccurrences.length. */
  otherOccurrenceCount?: number;
};

export type KnownLocation = {
  label: string;
  aliases: string[];
  slug?: string;
  voivodeship?: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type CategoryOption = Pick<CategoryRow, "id" | "name" | "slug" | "icon" | "color">;
export type CityPage = CityPageRow & {
  city: Pick<CityRow, "id" | "name" | "slug" | "latitude" | "longitude" | "county" | "voivodeship" | "is_active"> | null;
};
export type CategoryCityRoute = {
  categorySlug: string;
  citySlug: string;
  cityLabel: string;
  latitude: number;
  longitude: number;
  lastmod: string;
};

export type PublicEventSitemapEntry = {
  path: string;
  lastmod: string;
};

export type PublicEventSearchOptions = {
  query?: string;
  page?: number;
  pageSize?: number;
  maxResults?: number;
  dateFilter?: DateFilter;
  customDate?: string;
  dateFrom?: string;
  dateTo?: string;
  categoryId?: string;
  /** A category slug, or "tag/<slug>" for a tag filter (see lib/event-tags.ts). */
  categorySlug?: string;
  /** Only events with this tag (tags.slug). */
  tagSlug?: string;
  cityId?: string;
  citySlug?: string;
  voivodeship?: readonly string[];
  location?: Pick<KnownLocation, "latitude" | "longitude">;
  radiusKm?: number | null;
  fallbackToCityOnly?: boolean;
  priceMode?: PriceFilterMode;
  maxPrice?: number | null;
  featuredOnly?: boolean;
  includeCancelled?: boolean;
  includePast?: boolean;
  sortBy?: PublicEventSort;
};

export type PublicEventSearchResult = {
  events: EventItem[];
  totalCount: number;
  page: number;
  pageSize: number;
  maxResults: number;
  shownCount: number;
  hasMore: boolean;
};

export type EventMapMarker = {
  id: string;
  title: string;
  slug: string;
  startDate: string;
  address: string;
  city: string;
  citySlug: string;
  latitude: number | null;
  longitude: number | null;
  category: EventCategory;
  categorySlug: string;
  categoryColor: string;
  categoryIcon: string | null;
  /** Other dates of the same event at the same place, folded into this marker. */
  otherOccurrenceCount?: number;
  otherOccurrenceDates?: Array<Pick<EventOccurrence, "startDate" | "isAllDay">>;
};

/** Events per category button slug for the current filters (see `searchPublicCategoryButtonCounts`). */
export type PublicCategoryButtonCounts = Record<string, number>;

type SupabaseEventRecord = EventRow & {
  category: Pick<CategoryRow, "id" | "name" | "slug" | "icon" | "color"> | null;
  location: Pick<
    LocationRow,
    | "id"
    | "name"
    | "address"
    | "city_id"
    | "municipality"
    | "county"
    | "voivodeship"
    | "latitude"
    | "longitude"
    | "google_maps_url"
  > & {
    city: Pick<CityRow, "id" | "name" | "slug" | "latitude" | "longitude" | "county" | "voivodeship" | "is_active"> | null;
  } | null;
  organizer: Pick<
    OrganizerRow,
    "name" | "slug" | "website" | "facebook_url" | "phone" | "logo_url" | "type" | "is_verified"
  > | null;
  sources: EventSourceSummary[] | null;
};

type CategoryCityEventRecord = Pick<EventRow, "published_at" | "start_at" | "updated_at"> & {
  category: Pick<CategoryRow, "slug"> | null;
  location: (Pick<LocationRow, "latitude" | "longitude"> & {
    city: Pick<CityRow, "name" | "slug" | "latitude" | "longitude" | "is_active"> | null;
  }) | null;
};

type SupabaseEventMarkerRecord = Pick<EventRow, "id" | "title" | "slug" | "start_at"> & {
  category: Pick<CategoryRow, "name" | "slug" | "icon" | "color"> | null;
  location: (Pick<LocationRow, "name" | "address" | "city_id" | "latitude" | "longitude"> & {
    city: Pick<CityRow, "name" | "slug"> | null;
  }) | null;
};

type PublicSearchRecord = SupabaseEventMarkerRecord & Pick<EventRow, "is_all_day"> & {
  location: (NonNullable<SupabaseEventMarkerRecord["location"]> & Pick<LocationRow, "id">) | null;
};

export type PublicRankedEventCandidate = Pick<EventItem,
  "id" | "title" | "categorySlug" | "start_at" | "end_at" | "is_all_day" | "updated_at" |
  "price_type" | "price_min" | "price_max" | "currency" | "is_verified" | "short_description" |
  "main_image_url" | "latitude" | "longitude" | "citySlug" | "tags"
> & {
  venueName: string | null;
  venueAddress: string | null;
  /** Database location; with the title it identifies other dates of the same event. */
  locationId: string | null;
  confidence_score: number | null;
  source_quality_score: number | null;
  sources: Array<Pick<EventSourceSummary, "source_url" | "last_seen_at">>;
};

type PublicRankedSearchRecord = PublicSearchRecord & Pick<PublicRankedEventCandidate,
  "end_at" | "is_all_day" | "price_type" | "price_min" | "price_max" | "currency" |
  "is_verified" | "short_description" | "main_image_url" | "updated_at"
> & {
  confidence_score?: number | null;
  source_quality_score?: number | null;
  sources?: PublicRankedEventCandidate["sources"] | null;
  classificationTags?: DiscoveryTagJoin[] | null;
};

const PUBLIC_RANKED_EVENT_SELECT = ", end_at, price_type, price_min, price_max, currency, is_verified, short_description, main_image_url, updated_at, sources:event_sources(source_url, last_seen_at)";

type PublicMarkerInventoryRecord = PublicSearchRecord & Pick<
  EventRow, "end_at" | "category_id" | "price_type" | "price_min" | "price_max"
>;

export type PublicMarkerInventory = {
  dateFrom: string;
  records: PublicMarkerInventoryRecord[];
};

type SupabaseEventSitemapRecord = Pick<EventRow, "slug" | "start_at" | "updated_at"> & {
  category: Pick<CategoryRow, "slug"> | null;
  location: {
    city: Pick<CityRow, "slug"> | null;
  } | null;
};

const DEFAULT_CATEGORY_COLOR = "#64748b";
export const PUBLIC_EVENTS_PAGE_SIZE = 12;
// Matches the candidate clamp in searchPublicEvents: "load more" can reach every matching event.
export const PUBLIC_EVENTS_MAX_RESULTS = 10000;
export const PUBLIC_EVENT_MARKER_LIMIT = 10000;
// Above this volume, a database search/RPC is required. Never present a truncated pool as complete.
export const PUBLIC_EVENT_CANDIDATE_LIMIT = 50000;
const PUBLIC_EVENT_FETCH_BATCH_SIZE = 1000;

const EVENT_SELECT = `
  id,
  title,
  slug,
  description,
  short_description,
  start_at,
  end_at,
  is_all_day,
  main_image_url,
  price_type,
  price_min,
  price_max,
  currency,
  status,
  visibility,
  is_featured,
  featured_until,
  is_verified,
  is_cancelled,
  updated_at,
  category:categories(id, name, slug, icon, color),
  location:locations(id, name, address, city_id, municipality, county, voivodeship, latitude, longitude, google_maps_url, city:cities(id, name, slug, latitude, longitude, county, voivodeship, is_active)),
  organizer:organizers!events_organizer_id_fkey(name, slug, website, facebook_url, phone, logo_url, type, is_verified),
  sources:event_sources(source_name, source_url, source_type, last_seen_at)
`;

const EVENT_SELECT_WITH_INNER_LOCATION = `
  id,
  title,
  slug,
  description,
  short_description,
  start_at,
  end_at,
  is_all_day,
  main_image_url,
  price_type,
  price_min,
  price_max,
  currency,
  status,
  visibility,
  is_featured,
  featured_until,
  is_verified,
  is_cancelled,
  updated_at,
  category:categories(id, name, slug, icon, color),
  location:locations!inner(id, name, address, city_id, municipality, county, voivodeship, latitude, longitude, google_maps_url, city:cities(id, name, slug, latitude, longitude, county, voivodeship, is_active)),
  organizer:organizers!events_organizer_id_fkey(name, slug, website, facebook_url, phone, logo_url, type, is_verified),
  sources:event_sources(source_name, source_url, source_type, last_seen_at)
`;

const PUBLIC_SEARCH_SELECT = `
  id,
  title,
  slug,
  start_at,
  is_all_day,
  category:categories(name, slug, icon, color),
  location:locations(id, name, address, city_id, latitude, longitude, city:cities(name, slug))
`;

const PUBLIC_SEARCH_SELECT_WITH_INNER_LOCATION = `
  id,
  title,
  slug,
  start_at,
  is_all_day,
  category:categories(name, slug, icon, color),
  location:locations!inner(id, name, address, city_id, latitude, longitude, city:cities(name, slug))
`;

/**
 * Fallback when the categories table cannot be read: the target categories whose slugs exist both
 * before and after the taxonomy migration (docs/category-taxonomy-plan.md), so every link works.
 */
const FALLBACK_CATEGORIES = TARGET_CATEGORIES.filter((category) => !NEW_CATEGORY_SLUGS.includes(category.slug));

export const categories: EventCategory[] = FALLBACK_CATEGORIES.map((category) => category.name);

export const categoryColors: Record<EventCategory, string> = {
  Koncerty: "#8b5cf6",
  Festiwale: "#a855f7",
  "Imprezy klubowe": "#ec4899",
  "Teatr i spektakle": "#e0567a",
  "Stand-up i kabaret": "#84cc16",
  "Wystawy i sztuka": "#14b8a6",
  "Kino i film": "#f43f5e",
  "Warsztaty i edukacja": "#0ea5e9",
  Sport: "#3b82f6",
  "Turystyka i rekreacja": "#16a34a",
  "Festyny i pikniki": "#f59e0b",
  "Targi i jarmarki": "#f97316",
  Kulinaria: "#ea580c",
  "Gry i konwenty": "#a855f7",
  Motoryzacja: "#6366f1",
  Kultura: "#14b8a6",
  Inne: DEFAULT_CATEGORY_COLOR
};

export const knownLocations: KnownLocation[] = [
  { label: "Warszawa", aliases: ["warszawa"], slug: "warszawa", latitude: 52.2297, longitude: 21.0122 },
  { label: "Kraków", aliases: ["krakow"], slug: "krakow", latitude: 50.0647, longitude: 19.945 },
  { label: "Wrocław", aliases: ["wroclaw"], slug: "wroclaw", latitude: 51.1079, longitude: 17.0385 },
  { label: "Poznań", aliases: ["poznan"], slug: "poznan", latitude: 52.4064, longitude: 16.9252 },
  { label: "Gdańsk", aliases: ["gdansk"], slug: "gdansk", latitude: 54.352, longitude: 18.6466 },
  { label: "Łódź", aliases: ["lodz"], slug: "lodz", latitude: 51.7592, longitude: 19.456 },
  { label: "Katowice", aliases: ["katowice"], slug: "katowice", latitude: 50.2649, longitude: 19.0238 }
];

export type ListEventsOptions = {
  limit?: number;
  dateFrom?: string;
  dateTo?: string;
  categoryId?: string;
  featuredOnly?: boolean;
  includeCancelled?: boolean;
};

export async function listEvents(options: ListEventsOptions = {}): Promise<EventItem[]> {
  const result = await searchPublicEvents({
    ...options,
    page: 1,
    pageSize: options.limit ?? 300,
    maxResults: options.limit ?? 300,
    includePast: options.dateFrom == null
  });
  return result.events;
}

export async function searchPublicEvents(options: PublicEventSearchOptions = {}): Promise<PublicEventSearchResult> {
  const page = clampPublicInteger(options.page, 1, 1, Number.MAX_SAFE_INTEGER);
  const maxResults = clampPublicInteger(options.maxResults, PUBLIC_EVENTS_MAX_RESULTS, 1, 10000);
  const pageSize = clampPublicInteger(options.pageSize, PUBLIC_EVENTS_PAGE_SIZE, 1, maxResults);
  const offset = (page - 1) * pageSize;
  const context = await resolvePublicSearchContext(options);
  if (!context) return emptyPublicEventSearchResult(page, pageSize, maxResults);
  const records = await collectPublicSearchRecords(context);
  records.sort((first, second) => comparePublicSearchItems(
    { id: first.id, startDate: first.start_at, ...getSearchRecordCoordinates(first) },
    { id: second.id, startDate: second.start_at, ...getSearchRecordCoordinates(second) },
    options.sortBy,
    context.origin
  ));
  // Several dates of one event at one venue become one card, represented by its first date in this order.
  const groups = groupPublicSearchRecords(records);
  // The display cap is applied after filtering, sorting and grouping the whole candidate pool.
  const selectedGroups = groups.slice(offset, Math.min(offset + pageSize, maxResults));
  const pageEvents = await readPublicSearchPage(context, selectedGroups.map(group => group.representative));
  const events = pageEvents.map((event, index) => withOtherOccurrences(event, selectedGroups[index].others));
  const totalCount = groups.length;
  const cappedTotal = Math.min(totalCount, maxResults);
  const shownCount = Math.min(offset + events.length, cappedTotal);

  return {
    events,
    totalCount,
    page,
    pageSize,
    maxResults,
    shownCount,
    hasMore: shownCount < cappedTotal
  };
}

/** Rank the entire matching candidate pool, then hydrate only the requested results. */
export async function rankPublicEvents<T>(
  options: PublicEventSearchOptions,
  rank: (candidate: PublicRankedEventCandidate, origin?: Coordinates) => T | null,
  compare: (left: T, right: T) => number
): Promise<{ results: Array<{ event: EventItem; match: T }>; totalCount: number }> {
  const context = await resolvePublicSearchContext(options);
  if (!context) return { results: [], totalCount: 0 };
  const maxResults = clampPublicInteger(options.maxResults, PUBLIC_EVENTS_MAX_RESULTS, 1, 10000);
  const limit = clampPublicInteger(options.pageSize, PUBLIC_EVENTS_PAGE_SIZE, 1, maxResults);
  const records = await readPublicRankedCandidates(context);
  const ranked = records.flatMap(record => {
    const candidate = mapPublicRankedCandidate(record);
    const match = rank(candidate, context.origin);
    return match === null ? [] : [{ record, match, candidate }];
  });
  ranked.sort((left, right) => compare(left.match, right.match) || comparePublicSearchItems(
    { id: left.record.id, startDate: left.record.start_at, ...getSearchRecordCoordinates(left.record) },
    { id: right.record.id, startDate: right.record.start_at, ...getSearchRecordCoordinates(right.record) }
  ));
  // The best-ranked date represents an event; its other dates travel with the card.
  const groups = groupOccurrences(
    ranked.map(item => ({ ...item, id: item.record.id, title: item.record.title, location: item.record.location })),
    item => item.record.start_at
  );
  const selected = groups.slice(0, limit);
  const events = await readPublicSearchPage(context, selected.map(group => group.representative.record));
  const results = events.map((event, index) => {
    const { representative: { record, match, candidate }, others } = selected[index];
    if (event.updated_at !== record.updated_at) {
      throw new Error("Katalog wydarzeń zmienił się podczas wyszukiwania. Spróbuj ponownie.");
    }
    return { event: withOtherOccurrences({ ...event, tags: candidate.tags }, others.map(other => other.record)), match };
  });
  return { results, totalCount: groups.length };
}

export async function listPublicEventRankCandidates(options: PublicEventSearchOptions): Promise<PublicRankedEventCandidate[]> {
  const context = await resolvePublicSearchContext(options);
  return context ? (await readPublicRankedCandidates(context)).map(mapPublicRankedCandidate) : [];
}

async function readPublicRankedCandidates(context: PublicSearchContext): Promise<PublicRankedSearchRecord[]> {
  const optionalSelect = `, confidence_score, source_quality_score, ${PUBLIC_DISCOVERY_TAG_SELECT}`;
  try {
    return await collectPublicSearchRecords<PublicRankedSearchRecord>(context, PUBLIC_RANKED_EVENT_SELECT + optionalSelect);
  } catch (error) {
    // Existing projects can grant anonymous access to event cards without granting access to all classification fields.
    if (!(error instanceof Error) || (error.cause as { code?: string } | undefined)?.code !== "42501") throw error;
    return collectPublicSearchRecords<PublicRankedSearchRecord>(context, PUBLIC_RANKED_EVENT_SELECT);
  }
}

function mapPublicRankedCandidate(record: PublicRankedSearchRecord): PublicRankedEventCandidate {
  return {
    id: record.id,
    title: record.title,
    categorySlug: toPluralCategorySlug(record.category?.slug ?? ""),
    start_at: record.start_at,
    end_at: record.end_at,
    is_all_day: record.is_all_day,
    updated_at: record.updated_at,
    price_type: record.price_type,
    price_min: record.price_min,
    price_max: record.price_max,
    currency: record.currency,
    is_verified: record.is_verified,
    short_description: record.short_description,
    main_image_url: record.main_image_url,
    citySlug: record.location?.city?.slug ?? "",
    venueName: record.location?.name ?? null,
    venueAddress: record.location?.address ?? null,
    locationId: record.location?.id ?? null,
    confidence_score: record.confidence_score ?? null,
    source_quality_score: record.source_quality_score ?? null,
    sources: record.sources ?? [],
    ...getSearchRecordCoordinates(record),
    tags: readDiscoveryTagSlugs(record.classificationTags)
  };
}

export async function searchPublicEventMarkers(
  options: PublicEventSearchOptions = {},
  readInventory?: () => Promise<PublicMarkerInventory | null>
): Promise<EventMapMarker[]> {
  const context = await resolvePublicSearchContext(options);
  if (!context) return [];
  const cachedRecords = readInventory ? await filterPublicMarkerInventory(context, readInventory) : null;
  const records = cachedRecords ?? await collectPublicSearchRecords(context);
  // Records arrive in date order: one pin per event and venue, at its next date.
  const markers = groupPublicSearchRecords(records).map(({ representative, others }) => ({
    ...mapEventMarkerRecord(representative),
    ...(others.length ? {
      otherOccurrenceCount: others.length,
      otherOccurrenceDates: others.slice(0, LISTED_OCCURRENCES_LIMIT).map(other => ({ startDate: other.start_at, isAllDay: other.is_all_day === true }))
    } : {})
  })).filter(hasMarkerCoordinates);
  const markerLimit = clampPublicInteger(options.maxResults, PUBLIC_EVENT_MARKER_LIMIT, 1, PUBLIC_EVENT_MARKER_LIMIT);
  if (markers.length > markerLimit) {
    throw new Error("Zbyt wiele wydarzeń na mapie. Zawęź termin, kategorię lub obszar wyszukiwania.");
  }
  return markers;
}

/**
 * Events per category button for the current filters (place and radius, dates, price, phrase), without
 * the category or tag filter itself: what each button would show if picked. Keys are button slugs:
 * category slugs ("koncerty"), parent categories ("kultura", counting their children) and tag buttons
 * ("tag/dla-dzieci"). A category without events has no key, i.e. 0. A tag button has no key when its
 * events could not be read (unknown, not 0): `lib/category-buttons.ts` then keeps it visible.
 * Counts match the cards: several dates of one event at one venue count once.
 */
export async function searchPublicCategoryButtonCounts(
  options: PublicEventSearchOptions = {},
  readInventory?: () => Promise<PublicMarkerInventory | null>
): Promise<PublicCategoryButtonCounts> {
  const filters = withoutCategoryFilter(options);
  const context = await resolvePublicSearchContext(filters);
  // An unknown city matches no event: every button is empty, tag buttons included.
  if (!context) return Object.fromEntries(TAG_FILTER_BUTTONS.map((button) => [tagFilterSlug(button.tag), 0]));
  // The cached inventory holds only events with coordinates, like a radius search, so it is exact only there.
  const cachedRecords = context.radiusKm != null && readInventory ? await filterPublicMarkerInventory(context, readInventory) : null;
  const records: PublicSearchRecord[] = cachedRecords ?? await collectPublicSearchRecords(context);
  const taggedEvents = await readTagButtonEventIds();
  const counts: PublicCategoryButtonCounts = {};
  const add = (slug: string) => { counts[slug] = (counts[slug] ?? 0) + 1; };
  for (const tag of taggedEvents?.keys() ?? []) counts[tagFilterSlug(tag)] = 0;
  for (const { representative, others } of groupPublicSearchRecords(records)) {
    const categorySlug = toPluralCategorySlug(representative.category?.slug ?? "inne");
    add(categorySlug);
    for (const parent of PARENT_OF_CATEGORY.get(categorySlug) ?? []) add(parent);
    for (const [tag, eventIds] of taggedEvents ?? []) {
      if (eventIds.has(representative.id) || others.some((other) => eventIds.has(other.id))) add(tagFilterSlug(tag));
    }
  }
  return counts;
}

function withoutCategoryFilter(options: PublicEventSearchOptions): PublicEventSearchOptions {
  const filters = { ...options };
  delete filters.categoryId;
  delete filters.categorySlug;
  delete filters.tagSlug;
  return filters;
}

/**
 * Event ids per tag button (`TAG_FILTER_BUTTONS`), read from event_tags by tag rather than by event, so
 * one small query serves any filter. Null when tags cannot be read (no public access to event_tags).
 */
async function readTagButtonEventIds(): Promise<Map<string, Set<string>> | null> {
  try {
    const supabase = createSupabaseServerClient();
    const buttonTags = TAG_FILTER_BUTTONS.map((button) => button.tag);
    const { data: tags, error } = await supabase.from("tags").select("id, slug").in("slug", buttonTags)
      .returns<Array<{ id: string; slug: string }>>();
    if (error) throw error;
    const slugById = new Map((tags ?? []).map((tag) => [tag.id, tag.slug]));
    const eventIds = new Map(buttonTags.map((tag) => [tag, new Set<string>()]));
    if (!slugById.size) return eventIds;
    // Advance by the rows received: the server's max_rows may be lower than the requested page.
    for (let read = 0; ;) {
      const { data, error: rowsError, count } = await supabase.from("event_tags")
        .select("event_id, tag_id", { count: "exact" })
        .in("tag_id", [...slugById.keys()])
        .order("event_id", { ascending: true }).order("tag_id", { ascending: true })
        .range(read, read + PUBLIC_EVENT_FETCH_BATCH_SIZE - 1)
        .returns<Array<{ event_id: string; tag_id: string }>>();
      if (rowsError) throw rowsError;
      for (const row of data ?? []) eventIds.get(slugById.get(row.tag_id)!)?.add(row.event_id);
      read += data?.length ?? 0;
      if (!data?.length || count == null || read >= count) return eventIds;
    }
  } catch (error) {
    console.error("[events] Tag button counts unavailable; tag buttons stay visible", error);
    return null;
  }
}

export async function listPublicEventsByIds(eventIds: string[]): Promise<EventItem[]> {
  if (!eventIds.length) return [];

  const supabase = createSupabaseServerClient();
  const uniqueIds = [...new Set(eventIds)];
  const records: SupabaseEventRecord[] = [];
  // Keep URLs bounded and read every row even when Supabase's max_rows is low.
  for (let offset = 0; offset < uniqueIds.length; offset += 100) {
    const ids = uniqueIds.slice(offset, offset + 100);
    const batch = await readAllPublicRows((from, to) => supabase
      .from("events")
      .select(EVENT_SELECT, { count: "exact" })
      .in("id", ids)
      .eq("status", "published")
      .eq("visibility", "public")
      .or("is_cancelled.is.null,is_cancelled.eq.false")
      .order("id", { ascending: true })
      .range(from, to)
      .returns<SupabaseEventRecord[]>());
    records.push(...batch);
  }
  return withPublicEventTags(records.map(mapEventRecord));
}

/** Main images of public events, for lists built from map markers (which carry no images). Missing or hidden ids are left out. */
export async function listPublicEventImages(eventIds: string[]): Promise<Record<string, string | null>> {
  const ids = [...new Set(eventIds)].slice(0, PUBLIC_EVENT_IMAGE_BATCH_LIMIT);
  if (!ids.length) return {};
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select("id, main_image_url")
    .in("id", ids)
    .eq("status", "published")
    .eq("visibility", "public")
    .or("is_cancelled.is.null,is_cancelled.eq.false")
    .returns<Array<Pick<EventRow, "id" | "main_image_url">>>();
  if (error) throw new Error(`Nie udalo sie pobrac grafik wydarzen: ${error.message}`);
  return Object.fromEntries((data ?? []).map((row) => [row.id, row.main_image_url?.trim() || null]));
}

export const PUBLIC_EVENT_IMAGE_BATCH_LIMIT = 60;

export async function listPublicEventSitemapEntries(limit = 10000): Promise<PublicEventSitemapEntry[]> {
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase
    .from("events")
    .select(`
      slug,
      start_at,
      updated_at,
      category:categories(slug),
      location:locations(city:cities(slug))
    `)
    .eq("status", "published")
    .eq("visibility", "public")
    .or("is_cancelled.is.null,is_cancelled.eq.false")
    .order("start_at", { ascending: true })
    .limit(Math.min(Math.max(Math.floor(limit), 1), 10000))
    .or(publicDateLowerBoundExpression(new Date().toISOString()))
    .returns<SupabaseEventSitemapRecord[]>();

  if (error) throw new Error(`Nie udalo sie pobrac mapy wydarzen: ${error.message}`);

  return (data ?? []).flatMap((event) => {
    if (!event.slug) return [];

    const categorySlug = toPluralCategorySlug(event.category?.slug ?? "inne");
    const citySlug = (event.location?.city?.slug ?? "polska").toLowerCase();
    const eventSlug = event.slug.toLowerCase();

    return [{
      path: `/${categorySlug}/${citySlug}/${eventSlug}`,
      lastmod: event.updated_at ?? event.start_at
    }];
  });
}

type CategoryFilter = { categoryIds?: string[]; tagSlug?: string };

/**
 * What a category filter matches. A parent category ("kultura") matches its children, and once the
 * target taxonomy exists an old category that became a tag ("rodzinne") matches its tag. A tag
 * filter slug ("tag/dla-dzieci") matches the tag. Null: the category or tag does not exist.
 */
async function resolveCategoryFilter(options: PublicEventSearchOptions): Promise<CategoryFilter | null> {
  const tagSlug = options.tagSlug?.trim().toLowerCase() || parseTagFilterSlug(options.categorySlug) || undefined;
  if (tagSlug && !options.categoryId && (!options.categorySlug || parseTagFilterSlug(options.categorySlug))) {
    return { tagSlug };
  }
  if (!options.categoryId && !options.categorySlug) return tagSlug ? { tagSlug } : {};
  const categories = await listCategories();
  const category = options.categoryId
    ? categories.find((item) => item.id === options.categoryId)
    : categories.find((item) => item.slug === toPluralCategorySlug(options.categorySlug!));
  if (!category) return options.categoryId ? { categoryIds: [options.categoryId], tagSlug } : null;
  const available = new Set(categories.map((item) => item.slug));
  const retiredTag = hasTargetTaxonomy(available) ? CATEGORY_TAG_SLUGS[category.slug] : undefined;
  if (retiredTag && !tagSlug) return { tagSlug: retiredTag };
  const children = PARENT_CATEGORIES[category.slug] ?? [];
  const childIds = categories.filter((item) => children.includes(item.slug)).map((item) => item.id);
  return { categoryIds: [category.id, ...childIds], tagSlug };
}

async function resolveTagId(tagSlug?: string) {
  if (!tagSlug) return undefined;
  const tag = await getPublicTagBySlug(tagSlug);
  return tag?.id ?? null;
}

type PublicSearchContext = {
  options: PublicEventSearchOptions;
  dateRange: { dateFrom?: string; dateTo?: string };
  categoryIds?: string[];
  tagId?: string;
  cityId?: string;
  origin?: Coordinates;
  radiusKm?: number;
};

async function resolveSearchCity(options: PublicEventSearchOptions) {
  if (!options.cityId && !options.citySlug) return null;
  const supabase = createSupabaseServerClient();
  let query = supabase.from("cities").select("id, latitude, longitude").eq("is_active", true);
  query = options.cityId ? query.eq("id", options.cityId) : query.eq("slug", options.citySlug!);
  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`Nie udalo sie pobrac miasta: ${error.message}`);
  return data;
}

async function resolvePublicSearchContext(options: PublicEventSearchOptions): Promise<PublicSearchContext | null> {
  const [categoryFilter, city] = await Promise.all([
    resolveCategoryFilter(options),
    resolveSearchCity(options)
  ]);
  if (!categoryFilter) return null;
  const tagId = await resolveTagId(categoryFilter.tagSlug);
  if (tagId === null) return null;
  if ((options.cityId || options.citySlug) && !city) return null;

  // A canonical city's centre is authoritative; an arbitrary point must not replace missing city data.
  const centre = city ?? options.location;
  const origin = hasLocationCoordinates(centre) ? { latitude: centre.latitude, longitude: centre.longitude } : undefined;
  const cityWithoutCoordinates = Boolean(options.fallbackToCityOnly && city && !origin && Number.isFinite(options.radiusKm));
  const radiusRequested = options.radiusKm != null && !cityWithoutCoordinates;
  if (radiusRequested && (!origin || !Number.isFinite(options.radiusKm))) {
    throw new PublicSearchInputError("Nie można wyznaczyć promienia: brak poprawnych współrzędnych miejsca.");
  }
  if (options.sortBy === "nearest" && !origin) {
    throw new PublicSearchInputError("Nie można sortować według odległości: brak współrzędnych miejsca.");
  }

  return {
    options,
    dateRange: getPublicSearchDateRange(options),
    categoryIds: categoryFilter.categoryIds,
    tagId,
    // Radius search intentionally includes locations in other cities.
    cityId: radiusRequested ? undefined : city?.id,
    origin,
    radiusKm: radiusRequested ? Math.min(Math.max(Math.round(options.radiusKm!), 1), 200) : undefined
  };
}

const PUBLIC_TAG_FILTER_ALIAS = "tagFilter";

/**
 * Tag slugs of the given events, for hashtags and the client-side tag filter. Read apart from the
 * events so a project that does not grant the public key access to event_tags still shows events
 * (without hashtags) instead of failing.
 */
async function readPublicEventTagSlugs(eventIds: readonly string[]): Promise<Map<string, string[]>> {
  const slugs = new Map<string, string[]>();
  if (!eventIds.length) return slugs;
  try {
    const supabase = createSupabaseServerClient();
    for (let offset = 0; offset < eventIds.length; offset += 100) {
      const ids = eventIds.slice(offset, offset + 100);
      const { data, error } = await supabase.from("event_tags").select("event_id, tag:tags(slug)").in("event_id", ids)
        .returns<Array<{ event_id: string; tag: { slug: string } | null }>>();
      if (error) throw error;
      for (const row of data ?? []) {
        if (row.tag?.slug) slugs.set(row.event_id, [...(slugs.get(row.event_id) ?? []), row.tag.slug]);
      }
    }
  } catch (error) {
    console.error("[events] Event tags unavailable; showing events without hashtags", error);
    return new Map();
  }
  return slugs;
}

async function withPublicEventTags(events: EventItem[]): Promise<EventItem[]> {
  const slugs = await readPublicEventTagSlugs(events.map(event => event.id));
  return slugs.size ? events.map(event => ({ ...event, tags: slugs.get(event.id) ?? event.tags })) : events;
}

function buildPublicSearchQuery(context: PublicSearchContext, select: string) {
  const supabase = createSupabaseServerClient();
  // A tag filter joins event_tags; the alias keeps it apart from the tags read for display.
  const tagSelect = context.tagId ? `, ${PUBLIC_TAG_FILTER_ALIAS}:event_tags!inner(tag_id)` : "";
  let query = supabase.from("events").select(select + tagSelect, { count: "exact" })
    .eq("status", "published").eq("visibility", "public")
    .order("start_at", { ascending: true }).order("id", { ascending: true });
  if (!context.options.includeCancelled) query = query.or("is_cancelled.is.null,is_cancelled.eq.false");
  if (context.dateRange.dateFrom) query = query.or(publicDateLowerBoundExpression(context.dateRange.dateFrom));
  if (context.dateRange.dateTo) query = query.lt("start_at", context.dateRange.dateTo);
  if (context.categoryIds?.length === 1) query = query.eq("category_id", context.categoryIds[0]);
  else if (context.categoryIds?.length) query = query.in("category_id", context.categoryIds);
  if (context.tagId) query = query.eq(`${PUBLIC_TAG_FILTER_ALIAS}.tag_id`, context.tagId);
  if (context.cityId) query = query.eq("location.city_id", context.cityId);
  if (context.options.voivodeship?.length) {
    query = query.eq("location.city.is_active", true).or(
      context.options.voivodeship.map((name) => `voivodeship.ilike.${name}`).join(","),
      { referencedTable: "location.city" },
    );
  }
  for (const term of publicEventSearchTerms(context.options.query)) {
    // Terms contain only letters and digits, so PostgREST delimiters and LIKE wildcards cannot enter the expression.
    query = term.slug
      ? query.or(`title.ilike.%${term.title}%,slug.ilike.%${term.slug}%`)
      : query.ilike("title", `%${term.title}%`);
  }
  if (context.radiusKm != null && context.origin) {
    const bounds = radiusBoundingBox(context.origin, context.radiusKm);
    query = query.gte("location.latitude", bounds.minLatitude).lte("location.latitude", bounds.maxLatitude);
    if (bounds.minLongitude != null && bounds.maxLongitude != null) {
      query = query.gte("location.longitude", bounds.minLongitude).lte("location.longitude", bounds.maxLongitude);
    }
  }
  if (context.options.featuredOnly) query = query.eq("is_featured", true).gt("featured_until", new Date().toISOString());
  return applyPublicPriceFilters(query, context.options);
}

type PublicRowsResponse<T> = {
  data: T[] | null;
  error: { message: string; code?: string } | null;
  count: number | null;
};

async function readAllPublicRows<T extends { id: string }>(
  fetchPage: (from: number, to: number) => PromiseLike<PublicRowsResponse<T>>
): Promise<T[]> {
  const records: T[] = [];
  const seen = new Set<string>();
  let expectedCount: number | undefined;
  while (true) {
    const { data, error, count } = await fetchPage(records.length, records.length + PUBLIC_EVENT_FETCH_BATCH_SIZE - 1);
    if (error) throw new Error(`Nie udalo sie pobrac wydarzen: ${error.message}`, { cause: error });
    if (count == null || !Number.isSafeInteger(count) || count < 0) {
      throw new Error("Nie udało się potwierdzić pełnej liczby wydarzeń.");
    }
    if (count > PUBLIC_EVENT_CANDIDATE_LIMIT) {
      throw new Error("Zbyt wiele wydarzeń. Zawęź termin, kategorię lub obszar wyszukiwania.");
    }
    if (expectedCount != null && count !== expectedCount) {
      throw new Error("Katalog wydarzeń zmienił się podczas wyszukiwania. Spróbuj ponownie.");
    }
    expectedCount = count;
    const rows = data ?? [];
    if (!rows.length && records.length < expectedCount) {
      throw new Error("Nie udało się pobrać wszystkich wydarzeń. Spróbuj ponownie.");
    }
    for (const record of rows) {
      if (seen.has(record.id)) throw new Error("Katalog wydarzeń zmienił się podczas wyszukiwania. Spróbuj ponownie.");
      seen.add(record.id);
      records.push(record);
    }
    if (records.length > expectedCount) throw new Error("Nie udało się potwierdzić pełnej liczby wydarzeń.");
    if (records.length === expectedCount) return records;
    // Supabase may enforce a lower max_rows than our requested page size.
    // Advance by actual rows, and use exact count rather than a short page as the end signal.
  }
}

function getSearchRecordCoordinates(record: PublicSearchRecord) {
  return { latitude: record.location?.latitude ?? null, longitude: record.location?.longitude ?? null };
}

function groupPublicSearchRecords<T extends PublicSearchRecord>(records: readonly T[]): OccurrenceGroup<T>[] {
  return groupOccurrences(records, record => record.start_at);
}

type OccurrenceRecord = Pick<EventRow, "id" | "title" | "slug" | "start_at" | "is_all_day"> & {
  category: Pick<CategoryRow, "name" | "slug"> | null;
  location: { city: Pick<CityRow, "name" | "slug"> | null } | null;
};

function toEventOccurrence(record: OccurrenceRecord): EventOccurrence {
  const categoryName = toPluralCategoryName(record.category?.name ?? "Inne");
  const city = record.location?.city?.name ?? "";
  return {
    id: record.id,
    path: eventPath({
      categorySlug: toPluralCategorySlug(record.category?.slug ?? createSlug(categoryName)),
      category: categoryName,
      citySlug: record.location?.city?.slug ?? createSlug(city || "polska"),
      city,
      slug: record.slug,
      title: record.title
    }),
    startDate: record.start_at,
    isAllDay: record.is_all_day === true
  };
}

function withOtherOccurrences(event: EventItem, others: readonly OccurrenceRecord[]): EventItem {
  if (!others.length) return event;
  return {
    ...event,
    otherOccurrences: others.slice(0, LISTED_OCCURRENCES_LIMIT).map(toEventOccurrence),
    otherOccurrenceCount: others.length
  };
}

async function collectPublicSearchRecords<T extends PublicSearchRecord = PublicSearchRecord>(context: PublicSearchContext, extraSelect = "") {
  const select = publicLocationSelect(context, PUBLIC_SEARCH_SELECT, PUBLIC_SEARCH_SELECT_WITH_INNER_LOCATION);
  const records = await readAllPublicRows((from, to) => buildPublicSearchQuery(context, select + extraSelect)
    .range(from, to).returns<T[]>());
  return context.radiusKm == null ? records : records.filter(record =>
    distanceBetweenCoordinates(context.origin, getSearchRecordCoordinates(record)) <= context.radiusKm!
  );
}

function publicLocationSelect(context: PublicSearchContext, select: string, innerLocationSelect: string) {
  if (context.options.voivodeship?.length) return innerLocationSelect.replace("city:cities(", "city:cities!inner(");
  return context.cityId || context.radiusKm != null ? innerLocationSelect : select;
}

export async function readPublicMarkerInventory(dateFrom: string): Promise<PublicMarkerInventory> {
  const context: PublicSearchContext = { options: {}, dateRange: { dateFrom } };
  const select = `${PUBLIC_SEARCH_SELECT_WITH_INNER_LOCATION}, end_at, category_id, price_type, price_min, price_max`;
  const records = await readAllPublicRows((from, to) => buildPublicSearchQuery(context, select)
    .gte("location.latitude", -90).lte("location.latitude", 90)
    .gte("location.longitude", -180).lte("location.longitude", 180)
    .range(from, to).returns<PublicMarkerInventoryRecord[]>());
  return { dateFrom, records };
}

async function filterPublicMarkerInventory(
  context: PublicSearchContext,
  readInventory: () => Promise<PublicMarkerInventory | null>
) {
  const { options, dateRange, categoryIds, tagId, cityId, origin, radiusKm } = context;
  // The cached inventory has no tags, so a tag filter reads the database.
  if (!dateRange.dateFrom || tagId || options.includeCancelled || options.featuredOnly || options.voivodeship?.length) return null;

  const from = toAppDate(dateRange.dateFrom);
  const to = dateRange.dateTo ? toAppDate(dateRange.dateTo) : null;
  const inventory = await readInventory();
  if (!inventory || !(from >= toAppDate(inventory.dateFrom))) return null;

  const maxPrice = clampPublicMaxPrice(options.maxPrice ?? 100);
  return inventory.records.filter(record => {
    if (categoryIds && !categoryIds.includes(record.category_id ?? "")) return false;
    if (cityId && cityId !== record.location?.city_id) return false;
    if (!eventOverlapsWindow(record.start_at, record.end_at, from, to)) return false;
    if (radiusKm != null && distanceBetweenCoordinates(origin, getSearchRecordCoordinates(record)) > radiusKm) return false;
    if (options.query && !matchesPublicEventQuery(record, options.query)) return false;

    const isFree = record.price_type === "free" || record.price_type === "bezplatne";
    if (options.priceMode === "free") return isFree;
    if (options.priceMode === "max") {
      return isFree || (record.price_min != null && record.price_min <= maxPrice)
        || (record.price_max != null && record.price_max <= maxPrice);
    }
    return true;
  });
}

async function readPublicSearchPage(context: PublicSearchContext, selectedRecords: PublicSearchRecord[]) {
  const selectedIds = selectedRecords.map(record => record.id);
  if (!selectedIds.length) return [];
  const select = publicLocationSelect(context, EVENT_SELECT, EVENT_SELECT_WITH_INNER_LOCATION);
  const records: SupabaseEventRecord[] = [];
  // Keep IN filters short enough for the PostgREST URL even for an internal large page request.
  for (let offset = 0; offset < selectedIds.length; offset += 100) {
    const ids = selectedIds.slice(offset, offset + 100);
    const batch = await readAllPublicRows((from, to) => buildPublicSearchQuery(context, select)
      .in("id", ids).range(from, to).returns<SupabaseEventRecord[]>());
    if (batch.length !== ids.length || batch.some(record => !ids.includes(record.id))) {
      throw new Error("Katalog wydarzeń zmienił się podczas wyszukiwania. Spróbuj ponownie.");
    }
    records.push(...batch);
  }
  const candidates = new Map(selectedRecords.map(record => [record.id, record]));
  for (const record of records) {
    const candidate = candidates.get(record.id)!;
    if (record.start_at !== candidate.start_at ||
      record.location?.latitude !== candidate.location?.latitude ||
      record.location?.longitude !== candidate.location?.longitude ||
      record.location?.city_id !== candidate.location?.city_id) {
      throw new Error("Katalog wydarzeń zmienił się podczas wyszukiwania. Spróbuj ponownie.");
    }
  }
  const byId = new Map(records.map(record => [record.id, mapEventRecord(record)]));
  return withPublicEventTags(selectedIds.map(id => byId.get(id)!));
}

function getPublicSearchDateRange(options: PublicEventSearchOptions) {
  const now = new Date();
  let dateFrom = options.includePast ? options.dateFrom : options.dateFrom ?? now.toISOString();
  let dateTo = options.dateTo;

  if (options.dateFilter) {
    const range = resolveDateRange(options.dateFilter, options.customDate ?? "", now);
    dateFrom = new Date(Math.max(range.start.getTime(), now.getTime())).toISOString();
    dateTo = range.end?.toISOString();
  }

  return { dateFrom, dateTo };
}

function applyPublicPriceFilters<T extends { or: (filters: string) => T }>(
  query: T,
  options: Pick<PublicEventSearchOptions, "priceMode" | "maxPrice">
) {
  if (options.priceMode === "free") {
    return query.or("price_type.eq.free,price_type.eq.bezplatne");
  }

  if (options.priceMode === "max") {
    const maxPrice = clampPublicMaxPrice(options.maxPrice ?? 100);
    return query.or(`price_type.eq.free,price_type.eq.bezplatne,price_min.lte.${maxPrice},price_max.lte.${maxPrice}`);
  }

  return query;
}

function clampPublicMaxPrice(value: number) {
  if (!Number.isFinite(value)) return 100;
  return Math.min(Math.max(Math.round(value), 0), 500);
}

function clampPublicInteger(value: number | undefined, fallback: number, minimum: number, maximum: number) {
  return Number.isFinite(value) ? Math.min(Math.max(Math.floor(value!), minimum), maximum) : fallback;
}

function emptyPublicEventSearchResult(page: number, pageSize: number, maxResults: number): PublicEventSearchResult {
  return {
    events: [],
    totalCount: 0,
    page,
    pageSize,
    maxResults,
    shownCount: 0,
    hasMore: false
  };
}

export async function listPublicCategoryCityRoutes(
  options: Pick<ListEventsOptions, "dateFrom" | "dateTo" | "limit"> = {}
): Promise<CategoryCityRoute[]> {
  const supabase = createSupabaseServerClient();
  let query = supabase
    .from("events")
    .select(`
      start_at,
      published_at,
      updated_at,
      category:categories!inner(slug),
      location:locations!inner(
        latitude,
        longitude,
        city:cities!inner(name, slug, latitude, longitude, is_active)
      )
    `)
    .eq("status", "published")
    .eq("visibility", "public")
    .or("is_cancelled.is.null,is_cancelled.eq.false")
    .order("start_at", { ascending: true });

  if (options.dateFrom) {
    query = query.gte("start_at", options.dateFrom);
  }

  if (options.dateTo) {
    query = query.lt("start_at", options.dateTo);
  }

  if (options.limit) {
    query = query.limit(options.limit);
  }

  const { data, error } = await query.returns<CategoryCityEventRecord[]>();
  if (error) throw new Error(`Nie udalo sie pobrac tras kategorii i miast: ${error.message}`);

  const routes = new Map<string, CategoryCityRoute>();
  for (const record of data ?? []) {
    const categorySlug = record.category?.slug ? toPluralCategorySlug(record.category.slug) : null;
    const city = record.location?.city;
    if (!categorySlug || !city?.slug || city.is_active !== true) continue;

    const latitude = city.latitude ?? record.location?.latitude;
    const longitude = city.longitude ?? record.location?.longitude;
    if (latitude == null || longitude == null) continue;

    const lastmod = record.updated_at ?? record.published_at ?? record.start_at;
    // A parent category ("kultura") lists its children's events, so it has their cities too.
    for (const routeCategorySlug of [categorySlug, ...(PARENT_OF_CATEGORY.get(categorySlug) ?? [])]) {
      const key = `${routeCategorySlug}/${city.slug}`;
      const existing = routes.get(key);
      if (!existing) {
        routes.set(key, {
          categorySlug: routeCategorySlug,
          citySlug: city.slug,
          cityLabel: city.name,
          latitude,
          longitude,
          lastmod
        });
      } else if (new Date(lastmod).getTime() > new Date(existing.lastmod).getTime()) {
        existing.lastmod = lastmod;
      }
    }
  }

  return Array.from(routes.values()).sort((first, second) => {
    const byCategory = first.categorySlug.localeCompare(second.categorySlug, "pl");
    return byCategory || first.citySlug.localeCompare(second.citySlug, "pl");
  });
}

const OTHER_OCCURRENCES_SCAN_LIMIT = 200;

/**
 * Upcoming public dates of the same event at the same venue (phase 0 of docs/event-series-plan.md):
 * same database location and the same title, the event itself excluded, soonest first.
 */
export async function listOtherPublicOccurrences(
  event: Pick<EventItem, "id" | "title" | "location">,
  now: Date = new Date()
): Promise<EventOccurrence[]> {
  const locationId = event.location?.id;
  if (!locationId || !event.title.trim()) return [];
  const supabase = createSupabaseServerClient();
  // Escape LIKE metacharacters: the title is matched literally (case-insensitively), then normalised below.
  const literalTitle = event.title.trim().replace(/[\\%_]/g, "\\$&");
  const { data, error } = await supabase
    .from("events")
    .select("id, title, slug, start_at, is_all_day, category:categories(name, slug), location:locations(id, city:cities(name, slug))")
    .eq("location_id", locationId)
    .eq("status", "published")
    .eq("visibility", "public")
    .or("is_cancelled.is.null,is_cancelled.eq.false")
    .or(publicDateLowerBoundExpression(now.toISOString()))
    .ilike("title", literalTitle)
    .order("start_at", { ascending: true })
    .limit(OTHER_OCCURRENCES_SCAN_LIMIT)
    .returns<Array<OccurrenceRecord & { location: { id: string; city: Pick<CityRow, "name" | "slug"> | null } | null }>>();
  if (error) throw new Error(`Nie udalo sie pobrac innych terminow: ${error.message}`);
  const key = occurrenceGroupKey(event);
  return (data ?? [])
    .filter(record => record.id !== event.id && occurrenceGroupKey(record) === key)
    .map(toEventOccurrence);
}

export async function getEventBySlug(slug: string): Promise<EventItem | null> {
  const supabase = createSupabaseServerClient();
  const publicQuery = () => supabase
    .from("events")
    .select(EVENT_SELECT)
    .eq("status", "published")
    .eq("visibility", "public")
    .or("is_cancelled.is.null,is_cancelled.eq.false");
  const { data, error } = await publicQuery()
    .eq("slug", slug)
    .maybeSingle()
    .returns<SupabaseEventRecord | null>();

  if (error) throw new Error(`Nie udalo sie pobrac wydarzenia: ${error.message}`);
  if (data) return (await withPublicEventTags([mapEventRecord(data)]))[0];

  // Imported slugs may retain capitals while public URLs use lowercase.
  // Escape LIKE metacharacters so the route segment remains a literal slug.
  const literalSlug = slug.replace(/[\\%_]/g, "\\$&");
  const { data: matches, error: lookupError } = await publicQuery()
    .ilike("slug", literalSlug)
    .limit(2)
    .returns<SupabaseEventRecord[]>();

  if (lookupError) throw new Error(`Nie udalo sie pobrac wydarzenia: ${lookupError.message}`);
  if (matches && matches.length > 1) throw new Error("Nie udalo sie pobrac wydarzenia: niejednoznaczny slug.");
  return matches?.[0] ? (await withPublicEventTags([mapEventRecord(matches[0])]))[0] : null;
}

export async function listCategories(): Promise<CategoryOption[]> {
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase
    .from("categories")
    .select("id, name, slug, icon, color")
    .order("sort_order", { ascending: true })
    .order("name", { ascending: true });

  if (error) throw new Error(`Nie udalo sie pobrac kategorii: ${error.message}`);
  return (data ?? []).map(item => ({
    ...item,
    name: toPluralCategoryName(item.name),
    slug: toPluralCategorySlug(item.slug)
  }));
}

const PARENT_OF_CATEGORY = new Map<string, string[]>();
for (const [parent, children] of Object.entries(PARENT_CATEGORIES)) {
  for (const child of children) PARENT_OF_CATEGORY.set(child, [...(PARENT_OF_CATEGORY.get(child) ?? []), parent]);
}

export type PublicTag = { id: string; slug: string; name: string };

/** One tag by slug (RLS lets the public key read every tag). */
export async function getPublicTagBySlug(slug: string): Promise<PublicTag | null> {
  const normalized = slug.trim().toLowerCase();
  if (!/^[a-z0-9-]+$/.test(normalized)) return null;
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase.from("tags").select("id, slug, name").eq("slug", normalized).maybeSingle();
  if (error) throw new Error(`Nie udalo sie pobrac tagu: ${error.message}`);
  return data;
}

export async function listPublicTags(): Promise<PublicTag[]> {
  const supabase = createSupabaseServerClient();
  const { data, error } = await supabase.from("tags").select("id, slug, name").order("name", { ascending: true });
  if (error) throw new Error(`Nie udalo sie pobrac tagow: ${error.message}`);
  return data ?? [];
}

/** Upcoming public events (published, public, not cancelled, not finished) carrying the tag. */
export async function countUpcomingPublicEventsWithTag(tagId: string, now = new Date()): Promise<number> {
  const supabase = createSupabaseServerClient();
  const { count, error } = await supabase
    .from("events")
    .select(`id, ${PUBLIC_TAG_FILTER_ALIAS}:event_tags!inner(tag_id)`, { count: "exact", head: true })
    .eq("status", "published")
    .eq("visibility", "public")
    .or("is_cancelled.is.null,is_cancelled.eq.false")
    .or(publicDateLowerBoundExpression(now.toISOString()))
    .eq(`${PUBLIC_TAG_FILTER_ALIAS}.tag_id`, tagId);
  if (error) throw new Error(`Nie udalo sie policzyc wydarzen z tagiem: ${error.message}`);
  return count ?? 0;
}

export async function getCategoryBySlugFromDb(slug: string): Promise<CategoryOption | null> {
  const cats = await listCategories();
  const found = cats.find(c => toPluralCategorySlug(c.slug) === toPluralCategorySlug(slug));
  return found ?? null;
}

export async function getCityPageBySlug(slug: string): Promise<CityPage | null> {
  const supabase = createSupabaseServerClient();
  const { data: city, error: cityError } = await supabase
    .from("cities")
    .select("id, name, slug, latitude, longitude, county, voivodeship, is_active")
    .eq("slug", slug)
    .eq("is_active", true)
    .maybeSingle();

  if (cityError) throw new Error(`Nie udalo sie pobrac miasta: ${cityError.message}`);
  if (!city) return null;

  const { data, error } = await supabase
    .from("city_pages")
    .select("*, city:cities(id, name, slug, latitude, longitude, county, voivodeship, is_active)")
    .eq("city_id", city.id)
    .maybeSingle()
    .returns<CityPage | null>();

  if (error) throw new Error(`Nie udalo sie pobrac strony miasta: ${error.message}`);
  return data;
}

export async function getActiveCitySlugs(): Promise<string[]> {
  const supabase = createSupabaseServerClient();
  try {
    const { data, error } = await supabase
      .from("cities")
      .select("slug")
      .eq("is_active", true);
    if (error) throw new Error(error.message);
    return (data ?? []).map(item => item.slug);
  } catch (err) {
    console.error("getActiveCitySlugs error:", err);
    return [];
  }
}

export async function getActiveCityLocations(): Promise<KnownLocation[]> {
  const supabase = createSupabaseServerClient();
  try {
    const { data, error } = await supabase
      .from("cities")
      .select("name, slug, latitude, longitude, voivodeship")
      .eq("is_active", true)
      .order("name", { ascending: true });
    if (error) throw new Error(error.message);

    return (data ?? []).map((city) => {
      const voivodeship = city.voivodeship?.replace(/^województwo\s+/i, "");
      const label = voivodeship ? `${city.name} (woj. ${voivodeship})` : city.name;

      return {
        label,
        aliases: Array.from(new Set([city.slug, createSlug(city.name)].filter(Boolean))),
        slug: city.slug,
        ...getCityCoordinates(city)
      };
    });
  } catch (err) {
    console.error("getActiveCityLocations error:", err);
    return [];
  }
}

export async function getHomeData(searchOptions: PublicEventSearchOptions = {}) {
  const [eventSearch, categoryRows, activeCityLocations, featuredSearch] = await Promise.all([
    getHomeEvents(searchOptions),
    getHomeCategories(),
    getActiveCityLocations(),
    getHomeEvents({ ...searchOptions, featuredOnly: true, page: 1, pageSize: 8 })
  ]);

  return {
    events: eventSearch.events,
    featuredEvents: featuredSearch.events,
    eventSearch,
    categories: categoryRows.length ? categoryRows : getFallbackCategoryOptions(),
    activeCityLocations
  };
}

async function getHomeEvents(searchOptions: PublicEventSearchOptions = {}) {
  try {
    return await searchPublicEvents({
      ...searchOptions,
      page: searchOptions.page ?? 1,
      pageSize: searchOptions.pageSize ?? PUBLIC_EVENTS_PAGE_SIZE,
      maxResults: PUBLIC_EVENTS_MAX_RESULTS
    });
  } catch (error) {
    logPublicDataError("home events", error);
    return emptyPublicEventSearchResult(
      searchOptions.page ?? 1,
      searchOptions.pageSize ?? PUBLIC_EVENTS_PAGE_SIZE,
      PUBLIC_EVENTS_MAX_RESULTS
    );
  }
}

function mergeEventsById(...eventGroups: EventItem[][]) {
  const byId = new Map<string, EventItem>();
  for (const events of eventGroups) {
    for (const event of events) {
      byId.set(event.id, event);
    }
  }
  return Array.from(byId.values()).sort((first, second) => {
    return toAppDate(first.startDate).getTime() - toAppDate(second.startDate).getTime();
  });
}

async function getHomeCategories() {
  try {
    return await listCategories();
  } catch (error) {
    logPublicDataError("home categories", error);
    return getFallbackCategoryOptions();
  }
}

function getFallbackCategoryOptions(): CategoryOption[] {
  return FALLBACK_CATEGORIES.map(({ name, slug }) => ({
    id: slug,
    name,
    slug,
    icon: null,
    color: categoryColors[name] ?? DEFAULT_CATEGORY_COLOR
  }));
}

function logPublicDataError(context: string, error: unknown) {
  console.error(`[events] Failed to load ${context}`, error);
}

export function getDefaultLocation(): KnownLocation & Coordinates {
  return {
    label: "Polska",
    aliases: ["polska", "poland"],
    slug: "polska",
    latitude: 51.9194,
    longitude: 19.1451
  };
}

export function isFreeEvent(event: Pick<EventItem, "price_type" | "price">) {
  const priceType = event.price_type?.toLowerCase() ?? "";
  const price = event.price.toLowerCase();
  return priceType === "free" || priceType === "bezplatne" || price.includes("bezplat");
}

export function getCategoryColor(category: EventCategory, fallback?: string | null) {
  return fallback ?? categoryColors[category] ?? DEFAULT_CATEGORY_COLOR;
}

export function mapCityPageToLocation(cityPage: CityPage): KnownLocation {
  const city = cityPage.city;
  return {
    label: city?.name ?? "Polska",
    aliases: city ? [city.slug, createSlug(city.name)] : [],
    slug: city?.slug,
    ...getCityCoordinates(city)
  };
}

function mapEventRecord(record: SupabaseEventRecord): EventItem {
  const categoryName = toPluralCategoryName(record.category?.name ?? "Inne");
  const categorySlug = toPluralCategorySlug(record.category?.slug ?? createSlug(categoryName));
  const locationName = record.location?.name ?? "";
  const city = record.location?.city?.name ?? "";
  const citySlug = record.location?.city?.slug ?? createSlug(city || "polska");
  const address = [locationName, record.location?.address, city].filter(Boolean).join(", ");
  const organizerName = record.organizer?.name ?? "Organizator nieznany";
  const organizerUrl = record.organizer?.website ?? record.organizer?.facebook_url ?? "";

  const base: EventWithRelations = {
    id: record.id,
    title: record.title,
    slug: record.slug,
    description: record.description,
    short_description: record.short_description,
    start_at: record.start_at,
    end_at: record.end_at,
    is_all_day: record.is_all_day,
    main_image_url: record.main_image_url,
    price_type: record.price_type,
    price_min: record.price_min,
    price_max: record.price_max,
    currency: record.currency,
    status: record.status,
    visibility: record.visibility,
    is_featured: record.is_featured,
    featured_until: record.featured_until,
    is_verified: record.is_verified,
    is_cancelled: record.is_cancelled,
    updated_at: record.updated_at,
    category: record.category,
    location: record.location,
    organizer: record.organizer,
    sources: record.sources ?? []
  };

  return {
    ...base,
    imageUrl: record.main_image_url?.trim() || "",
    startDate: record.start_at,
    endDate: record.end_at ?? undefined,
    address,
    city,
    citySlug,
    latitude: record.location?.latitude ?? null,
    longitude: record.location?.longitude ?? null,
    categoryName,
    categorySlug,
    categoryRelation: record.category,
    category: categoryName,
    categoryColor: getCategoryColor(categoryName, record.category?.color),
    organizerName,
    organizer: organizerName,
    organizerRelation: record.organizer,
    organizerUrl,
    ticketUrl: record.sources?.find((source) => source.source_url)?.source_url ?? undefined,
    price: formatPrice(record),
    tags: [],
    sourceType: "supabase",
    isFeatured: isPromotionActive(record)
  };
}

function mapEventMarkerRecord(record: SupabaseEventMarkerRecord): EventMapMarker {
  const categoryName = toPluralCategoryName(record.category?.name ?? "Inne");
  const categorySlug = toPluralCategorySlug(record.category?.slug ?? createSlug(categoryName));
  const locationName = record.location?.name ?? "";
  const city = record.location?.city?.name ?? "";
  const citySlug = record.location?.city?.slug ?? createSlug(city || "polska");
  const address = [locationName, record.location?.address, city].filter(Boolean).join(", ");

  return {
    id: record.id,
    title: record.title,
    slug: record.slug,
    startDate: record.start_at,
    address,
    city,
    citySlug,
    latitude: record.location?.latitude ?? null,
    longitude: record.location?.longitude ?? null,
    category: categoryName,
    categorySlug,
    categoryColor: getCategoryColor(categoryName, record.category?.color),
    categoryIcon: record.category?.icon ?? null
  };
}

function hasMarkerCoordinates(marker: EventMapMarker): marker is EventMapMarker & { latitude: number; longitude: number } {
  return hasLocationCoordinates(marker);
}

function formatPrice(event: Pick<EventRow, "price_type" | "price_min" | "price_max" | "currency">) {
  const currency = event.currency ?? "PLN";
  const priceType = event.price_type?.toLowerCase() ?? "";

  if (priceType === "free" || priceType === "bezplatne") return "Bezpłatne";
  if (priceType === "unknown") return "Cena nieznana";
  if (event.price_min != null && event.price_max != null && event.price_min !== event.price_max) {
    return `${event.price_min}-${event.price_max} ${currency}`;
  }
  if (event.price_min != null) return `${event.price_min} ${currency}`;
  if (event.price_max != null) return `do ${event.price_max} ${currency}`;
  return priceType || "Cena nieznana";
}

export async function resolveCityLocation(citySlug: string): Promise<KnownLocation | null> {
  const normSlug = citySlug.trim().toLowerCase();

  const supabase = createSupabaseServerClient();

  // Canonical data takes precedence, including its explicit lack of coordinates.
  try {
    const { data: city, error } = await supabase
      .from("cities")
      .select("id, name, slug, latitude, longitude, county, voivodeship, is_active")
      .eq("slug", normSlug)
      .eq("is_active", true)
      .maybeSingle();
    if (error) throw new Error(error.message);

    if (city) {
      return {
        label: city.name,
        aliases: [city.slug],
        slug: city.slug,
        voivodeship: city.voivodeship,
        ...getCityCoordinates(city)
      };
    }
  } catch (err) {
    console.error("resolveCityLocation cities error:", err);
  }

  return knownLocations.find(loc => loc.aliases.includes(normSlug)) ?? null;
}

function getCityCoordinates(city: Pick<CityRow, "latitude" | "longitude"> | null | undefined) {
  return hasLocationCoordinates(city)
    ? { latitude: city.latitude, longitude: city.longitude }
    : { latitude: null, longitude: null };
}

function createSlug(text: string) {
  return slugify(text);
  /*
  return text
    .trim()
    .toLowerCase()
    .replace(/ł/g, "l")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  */
}
