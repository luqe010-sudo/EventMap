import type { EventCategory, EventItem } from "./events";
import type { DateFilter, PriceFilterMode } from "./filters";
import { slugify } from "./slugify";
import { cityLocative } from "./city-locative";
import { pluralCategorySlug } from "./category-taxonomy";

export function toSlug(text: string): string {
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

export function eventToSlug(event: EventItem): string {
  return event.slug || toSlug(event.title);
}

export function eventPath(event: Pick<EventItem, "categorySlug" | "category" | "citySlug" | "city" | "slug" | "title">): string {
  const categorySlug = toPluralCategorySlug(event.categorySlug || toSlug(event.category || "inne"));
  const citySlug = (event.citySlug || toSlug(event.city || "polska")).toLowerCase();
  const eventSlug = (event.slug || toSlug(event.title)).toLowerCase();
  return `/${categorySlug}/${citySlug}/${eventSlug}`;
}

/**
 * Public URL slug of a category given by its display name. The name is looked up in the database
 * categories first: names no longer follow slugs ("Teatr i spektakle" is /teatr, "Stand-up i kabaret"
 * is /stand-up). Slugifying the name is only the fallback for a name missing from the list.
 */
export function categorySlugForName(
  name: string,
  options: readonly { name: string; slug: string }[] = []
): string {
  const wanted = name.trim().toLowerCase();
  const option = options.find((item) => item.name.trim().toLowerCase() === wanted);
  return toPluralCategorySlug(option?.slug || toSlug(name));
}

export function categoryPath(category: string): string {
  return `/${toPluralCategorySlug(toSlug(category))}`;
}

export function toPluralCategoryName(name: string): string {
  const n = name.trim();
  const lower = n.toLowerCase();
  if (lower === "koncert") return "Koncerty";
  if (lower === "festyn") return "Festyny";
  if (lower === "dozynki" || lower === "dożynki") return "Dożynki";
  if (lower === "rodzina") return "Rodzinne";
  if (lower === "motoryzacja") return "Motoryzacja";
  if (lower === "kultura") return "Kultura";
  if (lower === "festiwal") return "Festiwale";
  if (lower === "kabaret") return "Kabarety";
  return n;
}

/**
 * Public URL slug of a category (shared with the engine: engine/src/category-taxonomy.ts).
 * Old merged slugs (kabaret, mecze, dozynki) are not rewritten here: before the migration they are
 * still real categories. Their 308 redirects run only once the database lacks them (lib/category-taxonomy.ts).
 */
export function toPluralCategorySlug(slug: string): string {
  return pluralCategorySlug(slug);
}

export function formatInCity(city: string): string {
  return cityLocative(city);
}

export type SearchUrlParams = {
  query?: string;
  categorySlug?: string;       // plural slug, e.g. "koncerty"
  citySlug?: string;           // e.g. "wroclaw"
  geoLocation?: { lat: number; lng: number; radius: number };
  dateFilter?: DateFilter;
  customDate?: string;
  priceMode?: PriceFilterMode;
  maxPrice?: number | null;
  radiusKm?: number | null;
  sortBy?: "date" | "nearest";
};

/**
 * Builds a navigation URL from the current search filter state.
 * Shared by the live filters and mobile workspace.
 */
export function buildSearchUrl(params: SearchUrlParams): string {
  const { categorySlug, citySlug, geoLocation } = params;
  const query = buildFilterQuery(params);

  // category + city
  if (categorySlug && citySlug) {
    return appendQuery(`/${categorySlug}/${citySlug}`, query);
  }

  // category + geolocation (non-known city)
  if (categorySlug && geoLocation) {
    query.set("lat", String(geoLocation.lat));
    query.set("lng", String(geoLocation.lng));
    query.set("radius", String(geoLocation.radius));
    return appendQuery(`/${categorySlug}/lokalizacja`, query);
  }

  // category only
  if (categorySlug) {
    return appendQuery(`/${categorySlug}`, query);
  }

  // city only
  if (citySlug) {
    return appendQuery(`/${citySlug}`, query);
  }

  // geolocation only
  if (geoLocation) {
    query.set("lat", String(geoLocation.lat));
    query.set("lng", String(geoLocation.lng));
    query.set("radius", String(geoLocation.radius));
    return appendQuery(`/lokalizacja`, query);
  }

  // nothing selected → stay home
  return appendQuery(`/`, query);
}

export function buildFilterQuery(params: Pick<SearchUrlParams, "query" | "dateFilter" | "customDate" | "priceMode" | "maxPrice" | "radiusKm" | "sortBy">) {
  const query = new URLSearchParams();
  if (params.query) query.set("q", params.query);

  if (params.dateFilter && params.dateFilter !== "all") {
    query.set("kiedy", params.dateFilter);
    if (params.dateFilter === "custom") {
      const [from = "", to = ""] = (params.customDate ?? "").split("/");
      if (from) query.set("dataOd", from);
      if (to) query.set("dataDo", to);
    }
  }

  if (params.priceMode === "free") {
    query.set("cena", "free");
  } else if (params.priceMode === "max" && params.maxPrice != null) {
    query.set("cena", "max");
    query.set("cenaMax", String(params.maxPrice));
  }

  if (params.radiusKm != null) {
    query.set("radius", String(params.radiusKm));
  }

  if (params.sortBy === "nearest") query.set("sort", "nearest");

  return query;
}

export function appendPublicFilters(path: string, params: Parameters<typeof buildFilterQuery>[0]) {
  const query = buildFilterQuery(params);
  if (params.dateFilter === "all") query.set("kiedy", "all");
  return appendQuery(path, query);
}

function appendQuery(path: string, query: URLSearchParams) {
  const queryString = query.toString();
  return queryString ? `${path}?${queryString}` : path;
}
