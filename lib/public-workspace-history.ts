import { TAG_PATH_SEGMENT, tagFilterSlug } from "./event-tags";
import type { CategoryOption, EventCategory, KnownLocation } from "./events";
import { hasLocationCoordinates } from "./event-search";
import { DEFAULT_MAX_PRICE, parsePublicFilterParams, type DateFilter, type PriceFilterMode } from "./filters";
import { normalizeCitySearchFilters, publicSearchOptionsFromParams } from "./public-search-params";
import { toPluralCategorySlug, toSlug } from "./slugs";

export type PublicWorkspaceSearchState = {
  query?: string;
  category: EventCategory | "Wszystkie";
  location: KnownLocation | null;
  locationMode: "city" | "radius";
  radiusKm: number;
  dateFilter: DateFilter;
  customDate: string;
  priceMode: PriceFilterMode;
  maxPrice: number;
  sortBy: "date" | "nearest";
};

export const WORKSPACE_RETURN_STORAGE_KEY = "eventmap-workspace-return";
/** Fired on window when the remembered workspace address changes. */
export const WORKSPACE_RETURN_EVENT = "eventmap:workspace-return";

/** Remember the workspace address (filters included) so links back from other pages restore it. */
export function storeWorkspaceReturn(url: string, scroll: { discover: number; results: number }) {
  try {
    window.sessionStorage.setItem(WORKSPACE_RETURN_STORAGE_KEY, JSON.stringify({ url, scroll }));
  } catch { /* Session storage is optional. */ }
  window.dispatchEvent(new Event(WORKSPACE_RETURN_EVENT));
}

/** The remembered workspace address, or null when there is none or it is not a same-site path. */
export function readWorkspaceReturnUrl(): string | null {
  try {
    const stored = JSON.parse(window.sessionStorage.getItem(WORKSPACE_RETURN_STORAGE_KEY) ?? "null") as { url?: unknown } | null;
    return typeof stored?.url === "string" && /^\/(?![\/])/.test(stored.url) ? stored.url : null;
  } catch {
    return null;
  }
}

const ROUTE_DATES: Record<string, DateFilter> = { dzis: "today", weekend: "weekend", "ten-tydzien": "week" };

/** Reconstruct the same search as its server route when browser history changes. */
export function restorePublicWorkspaceSearch(
  workspaceUrl: string,
  origin: string,
  categories: CategoryOption[],
  locations: ReadonlyMap<string, KnownLocation>
): PublicWorkspaceSearchState | null {
  try {
    const url = new URL(workspaceUrl, origin);
    if (url.origin !== origin) return null;
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    let category: PublicWorkspaceSearchState["category"] = "Wszystkie";
    if (segments[0] === TAG_PATH_SEGMENT && segments[1]) {
      // Tag pages: /tag/<tag>[/<city>|/lokalizacja].
      const option = categories.find(item => item.slug === tagFilterSlug(segments[1]));
      if (!option) return null;
      category = option.name;
      segments.splice(0, 2);
    } else if (segments[0] && segments[0] !== "lokalizacja") {
      const option = categories.find(item =>
        toPluralCategorySlug(item.slug) === segments[0] || toPluralCategorySlug(toSlug(item.name)) === segments[0]);
      if (option) { category = option.name; segments.shift(); }
    }

    let location: KnownLocation | null = null;
    let routeDate: DateFilter | undefined;
    let filters = parsePublicFilterParams(Object.fromEntries(url.searchParams));
    if (segments[0] === "lokalizacja" && segments.length === 1) {
      const point = publicSearchOptionsFromParams(url.searchParams);
      if (!hasLocationCoordinates(point.location)) return null;
      location = { ...point.location, label: "Wybrana lokalizacja", aliases: [] };
      filters = { ...filters, radiusKm: point.radiusKm ?? 30 };
    } else if (segments.length) {
      location = locations.get(segments[0]) ?? null;
      if (!location || segments.length > 2 || (segments[1] && !ROUTE_DATES[segments[1]])) return null;
      routeDate = ROUTE_DATES[segments[1]];
      filters = normalizeCitySearchFilters(filters, location);
    } else {
      filters = { ...filters, radiusKm: undefined, sortBy: "date" };
    }

    return {
      ...(filters.query ? { query: filters.query } : {}),
      category,
      location,
      locationMode: location && filters.radiusKm != null ? "radius" : "city",
      radiusKm: filters.radiusKm ?? 100,
      dateFilter: filters.dateFilter ?? routeDate ?? "all",
      customDate: filters.customDate ?? "",
      priceMode: filters.priceMode ?? "all",
      maxPrice: filters.maxPrice ?? DEFAULT_MAX_PRICE,
      sortBy: filters.sortBy ?? "date"
    };
  } catch { return null; }
}
