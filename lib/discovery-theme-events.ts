import { cache } from "react";
import { distanceBetweenCoordinates, hasLocationCoordinates } from "./event-search";
import {
  listCategories, listPublicEventRankCandidates, listPublicEventSitemapEntries, listPublicEventsByIds,
  resolveCityLocation, type KnownLocation, type PublicRankedEventCandidate,
} from "./events";
import { DISCOVERY_NEARBY_RADIUS_KM, DISCOVERY_REGIONS, DISCOVERY_THEMES, type DiscoveryTheme } from "./discovery-themes";
import { discoveryThemeWindow, evaluateDiscoveryThemes, type ThemeMatches } from "./discovery-theme-rules";
import { formatInCity, toPluralCategorySlug, toSlug } from "./slugs";
import { groupOccurrences } from "./event-occurrences";

const THEME_PAGE_SIZE = 24;
const SITEMAP_CITIES = 8;
const SITEMAP_REGIONS = 2;

type CityPlace = {
  kind: "city";
  slug: string;
  label: string;
  inPlace: string;
  location: KnownLocation;
};
type RegionPlace = (typeof DISCOVERY_REGIONS)[number];
export type DiscoveryPlace = CityPlace | RegionPlace;

export const getDiscoveryPlace = cache(async (slug: string): Promise<DiscoveryPlace | null> => {
  const location = await resolveCityLocation(slug);
  if (location) return { kind: "city", slug: location.slug ?? toSlug(location.label), label: location.label, inPlace: formatInCity(location.label), location };
  return DISCOVERY_REGIONS.find((region) => region.slug === slug) ?? null;
});

export function discoveryThemePath(place: DiscoveryPlace, theme: DiscoveryTheme) {
  return `/${encodeURIComponent(place.slug)}/${theme.slug}`;
}

export function themeSupportedInPlace(place: DiscoveryPlace, theme: DiscoveryTheme) {
  return theme.rule.kind !== "nearby" || place.kind === "city";
}

export function discoveryPageNumber(value?: string | string[]) {
  if (typeof value !== "string" || !/^[1-9]\d{0,3}$/.test(value)) return 1;
  return Number(value);
}

export const discoveryRequestTime = cache(() => new Date());

const getScopedThemeMatches = cache(async (place: DiscoveryPlace, nearby: boolean, now: Date): Promise<Map<string, ThemeMatches>> => {
  const rolling = discoveryThemeWindow("rolling", now);
  if (nearby && (place.kind !== "city" || !hasLocationCoordinates(place.location))) return new Map();

  const candidates = await listPublicEventRankCandidates({
    ...(place.kind === "city" ? { citySlug: place.slug } : { voivodeship: regionNames(place) }),
    ...(nearby ? { radiusKm: DISCOVERY_NEARBY_RADIUS_KM } : {}),
    dateFrom: now.toISOString(), dateTo: rolling.end.toISOString(),
  });
  return evaluateDiscoveryThemes(candidates, now, { nearbyCitySlug: nearby ? place.slug : undefined, regional: place.kind === "region" });
});

export function discoveryRegionForCity(location: KnownLocation) {
  const name = (location.voivodeship ?? "").replace(/^\s*(?:województwo|woj\.)\s+/i, "");
  return DISCOVERY_REGIONS.find((region) => region.slug === toSlug(name));
}

function regionNames(place: RegionPlace) {
  const spellings = new Set([place.name, place.slug]);
  return [...spellings].flatMap((name) => [name, `województwo ${name}`, `woj. ${name}`]);
}

export const getDiscoveryThemeData = cache(async (place: DiscoveryPlace, theme: DiscoveryTheme, page: number) => {
  const now = discoveryRequestTime();
  const nearby = theme.rule.kind === "nearby";
  const matches = await getScopedThemeMatches(place, nearby, now);
  const match = matches.get(theme.slug);
  // Several dates of one event at one venue are one card (its first matching date).
  const groups = groupOccurrences((match?.events ?? []).map((candidate: PublicRankedEventCandidate) => ({
    ...candidate, location: { id: candidate.locationId }
  })), (candidate) => candidate.start_at);
  const total = groups.length;
  const pageCount = Math.max(1, Math.ceil(total / THEME_PAGE_SIZE));
  const pageGroups = groups.slice((page - 1) * THEME_PAGE_SIZE, page * THEME_PAGE_SIZE);
  const candidates = pageGroups.map(({ representative }) => representative);
  const otherCounts = new Map(pageGroups.map(({ representative, others }) => [representative.id, others.length]));
  const details = await listPublicEventsByIds(candidates.map(({ id }) => id));
  const byId = new Map(details.map((event) => [event.id, event]));
  const events = candidates.flatMap((candidate) => {
    const event = byId.get(candidate.id);
    if (!event || event.updated_at !== candidate.updated_at || event.start_at !== candidate.start_at || event.end_at !== candidate.end_at ||
      (event.location?.city?.slug ?? "") !== candidate.citySlug || event.latitude !== candidate.latitude || event.longitude !== candidate.longitude) return [];
    if (place.kind === "region" && (!event.location?.city?.is_active ||
      !regionNames(place).includes(event.location.city.voivodeship?.toLocaleLowerCase("pl-PL") ?? ""))) return [];
    const distance = place.kind === "city" && nearby ? distanceBetweenCoordinates(place.location, event) : Number.NaN;
    const otherOccurrenceCount = otherCounts.get(candidate.id) ?? 0;
    return [{ event: otherOccurrenceCount ? { ...event, otherOccurrenceCount } : event, distance }];
  });

  // A modified/removed detail between the two reads can lower the immediately visible quality.
  const indexable = match?.indexable === true && events.length >= Math.min(3, total) && page === 1;
  return { now, total, events, indexable, pageCount, matches, window: discoveryThemeWindow(theme.period, now) };
});

export async function listDiscoveryThemeSitemapPaths() {
  const [entries, categories] = await Promise.all([listPublicEventSitemapEntries(750), listCategories()]);
  const categorySlugs = new Set(categories.map(({ slug }) => toPluralCategorySlug(slug)));
  const counts = new Map<string, number>();
  for (const { path } of entries) {
    const [, , citySlug] = path.split("/");
    if (!citySlug || citySlug === "polska" || categorySlugs.has(toPluralCategorySlug(citySlug))) continue;
    counts.set(citySlug, (counts.get(citySlug) ?? 0) + 1);
  }

  const rankedCities = [...counts].sort((first, second) => second[1] - first[1] || first[0].localeCompare(second[0]));
  const cities = await Promise.all(rankedCities.slice(0, SITEMAP_CITIES).map(([slug]) => getDiscoveryPlace(slug)));
  const regions = new Map<string, RegionPlace>();
  for (const city of cities) {
    if (city?.kind !== "city") continue;
    const region = discoveryRegionForCity(city.location);
    if (region && !categorySlugs.has(toPluralCategorySlug(region.slug))) regions.set(region.slug, region);
  }
  const places = [...cities, ...[...regions.values()].slice(0, SITEMAP_REGIONS)].filter((place): place is DiscoveryPlace => place !== null);
  const now = discoveryRequestTime();
  const batches = await Promise.all(places.map(async (place) => {
    try {
      const [local, nearby] = await Promise.all([
        getScopedThemeMatches(place, false, now),
        place.kind === "city" ? getScopedThemeMatches(place, true, now) : undefined,
      ]);
      return DISCOVERY_THEMES.filter((theme) => (local.get(theme.slug) ?? nearby?.get(theme.slug))?.indexable)
        .map((theme) => discoveryThemePath(place, theme));
    } catch (error) {
      console.error(`Failed to list discovery themes for sitemap (${place.slug}):`, error);
      return [];
    }
  }));
  return batches.flat();
}
