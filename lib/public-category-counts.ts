import { unstable_cache } from "next/cache";
import { searchPublicCategoryButtonCounts, type PublicCategoryButtonCounts, type PublicEventSearchOptions } from "@/lib/events";
import { getPublicMapCacheSecret, PUBLIC_MAP_MARKER_CACHE_TAG } from "@/lib/public-event-cache";
import { readCachedPublicMarkerInventory } from "@/lib/public-map-cache";
import { supabaseUrl } from "@/lib/supabase-config";

const MAX_AGE_SECONDS = 300;

/** Only the filters that change the counts, without empty fields, so equal searches share a cache entry. */
function countFilters(options: PublicEventSearchOptions): PublicEventSearchOptions {
  const filters: PublicEventSearchOptions = {
    query: options.query?.trim() || undefined,
    dateFilter: options.dateFilter && options.dateFilter !== "all" ? options.dateFilter : undefined,
    customDate: options.dateFilter === "custom" ? options.customDate : undefined,
    dateFrom: options.dateFrom,
    dateTo: options.dateTo,
    includePast: options.includePast,
    cityId: options.cityId,
    citySlug: options.citySlug,
    voivodeship: options.voivodeship,
    location: options.location ? { latitude: options.location.latitude, longitude: options.location.longitude } : undefined,
    radiusKm: options.radiusKm ?? undefined,
    fallbackToCityOnly: options.fallbackToCityOnly,
    priceMode: options.priceMode && options.priceMode !== "all" ? options.priceMode : undefined,
    maxPrice: options.priceMode === "max" ? options.maxPrice : undefined
  };
  return Object.fromEntries(Object.entries(filters).filter(([, value]) => value !== undefined)) as PublicEventSearchOptions;
}

// Like the marker inventory (lib/public-map-cache.ts): cached only when event writes invalidate the tag.
const getCachedCounts = unstable_cache(async (filters: PublicEventSearchOptions) => {
  const startedAt = Date.now();
  const counts = await searchPublicCategoryButtonCounts(filters, readCachedPublicMarkerInventory);
  return { counts, expiresAt: startedAt + MAX_AGE_SECONDS * 1000 };
}, ["public-category-button-counts-v1", supabaseUrl ?? ""], {
  tags: [PUBLIC_MAP_MARKER_CACHE_TAG],
  revalidate: MAX_AGE_SECONDS
});

/**
 * Events per category button for the current filters (see `searchPublicCategoryButtonCounts`).
 * Throws `PublicSearchInputError` for an impossible search and any read error.
 */
export async function readPublicCategoryButtonCounts(options: PublicEventSearchOptions): Promise<PublicCategoryButtonCounts> {
  const filters = countFilters(options);
  if (getPublicMapCacheSecret()) {
    const snapshot = await getCachedCounts(filters);
    // Next may return an expired value while refreshing it in the background.
    if (Date.now() < snapshot.expiresAt) return snapshot.counts;
  }
  return searchPublicCategoryButtonCounts(filters, readCachedPublicMarkerInventory);
}

/** Counts for the first paint of a server-rendered page; null on any error (the page then shows every button). */
export async function initialCategoryButtonCounts(options: PublicEventSearchOptions): Promise<PublicCategoryButtonCounts | null> {
  try {
    return await readPublicCategoryButtonCounts(options);
  } catch (error) {
    console.error("[category-counts] Initial category button counts unavailable", error);
    return null;
  }
}
