import { classifyEventForDiscovery } from "./event-classification";
import { getDateKeyInAppTimeZone, toAppDate } from "./date-format";
import { normalizeDateInput, resolveDateRange, resolveNextWeekendRange } from "./date-range";
import { discoveryPriceInPln, isDiscoveryFree } from "./discovery-price";
import { eventOverlapsWindow } from "./event-dates";
import { distanceBetweenCoordinates, hasLocationCoordinates, type Coordinates } from "./event-search";
import type { EventItem, PublicEventSearchOptions, PublicRankedEventCandidate } from "./events";

export const RECOMMENDATION_DATES = {
  today: "Dzisiaj",
  tomorrow: "Jutro",
  weekend: "W weekend",
  "next-weekend": "Następny weekend",
  custom: "Wybierz datę"
} as const;

export const RECOMMENDATION_AUDIENCES = {
  any: "Bez preferencji",
  solo: "Samemu",
  couple: "We dwoje",
  children: "Z dziećmi",
  friends: "Ze znajomymi",
  family: "Z rodziną"
} as const;

export const RECOMMENDATION_BUDGETS = {
  any: "Dowolny",
  free: "Bezpłatnie",
  "max-50": "Do 50 zł",
  "max-100": "Do 100 zł"
} as const;

export const RECOMMENDATION_MOODS = {
  any: "Obojętnie",
  romantic: "Romantycznie",
  active: "Aktywnie",
  music: "Muzycznie",
  culture: "Kulturalnie",
  party: "Imprezowo",
  educational: "Edukacyjnie",
  calm: "Na spokojnie",
  outdoor: "Na świeżym powietrzu",
  indoor: "Pod dachem"
} as const;

export const RECOMMENDATION_RADII = [10, 25, 50, 100] as const;
export const RECOMMENDATION_RESULT_LIMIT = 8;

export type RecommendationPreferences = {
  date: keyof typeof RECOMMENDATION_DATES;
  customDate: string;
  radiusKm: (typeof RECOMMENDATION_RADII)[number];
  audience: keyof typeof RECOMMENDATION_AUDIENCES;
  budget: keyof typeof RECOMMENDATION_BUDGETS;
  mood: keyof typeof RECOMMENDATION_MOODS;
};

type RecommendationLocation = ({ kind: "point" } & Coordinates) | { kind: "city"; slug: string };

export type RecommendationRequest = RecommendationPreferences & { location: RecommendationLocation };

export type RecommendationMatch = {
  score: number;
  distanceKm: number | null;
};

export type RecommendationResult = {
  results: Array<{ event: EventItem; distanceKm: number | null }>;
  totalCount: number;
};

export function readRecommendationRequest(input: unknown, now = new Date()): RecommendationRequest | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const { location, date, customDate, radiusKm, audience, budget, mood } = input as Record<string, unknown>;
  if (!hasChoice(RECOMMENDATION_DATES, date) || !hasChoice(RECOMMENDATION_AUDIENCES, audience) ||
    !hasChoice(RECOMMENDATION_BUDGETS, budget) || !hasChoice(RECOMMENDATION_MOODS, mood)) return null;
  const radius = RECOMMENDATION_RADII.find(value => value === radiusKm);
  const place = readRecommendationLocation(location);
  if (!radius || !place) return null;
  const day = typeof customDate === "string" ? normalizeDateInput(customDate) : null;
  if (date === "custom" && (!day || day < getDateKeyInAppTimeZone(now))) return null;
  return { location: place, date, customDate: date === "custom" ? day ?? "" : "", radiusKm: radius, audience, budget, mood };
}

function readRecommendationLocation(value: unknown): RecommendationLocation | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { kind, slug, latitude, longitude } = value as Record<string, unknown>;
  if (kind === "city" && typeof slug === "string" && /^[a-z0-9-]{1,100}$/.test(slug)) return { kind, slug };
  if (kind !== "point" || typeof latitude !== "number" || typeof longitude !== "number") return null;
  return hasLocationCoordinates({ latitude, longitude }) ? { kind, latitude, longitude } : null;
}

function hasChoice<T extends object>(choices: T, value: unknown): value is Extract<keyof T, string> {
  return typeof value === "string" && Object.hasOwn(choices, value);
}

export function recommendationSearch(input: RecommendationRequest, now = new Date()) {
  const range = input.date === "next-weekend"
    ? resolveNextWeekendRange(now)
    : resolveDateRange(input.date, input.customDate, now);
  const start = new Date(Math.max(range.start.getTime(), now.getTime()));
  const origin = input.location.kind === "point" ? input.location : null;
  const options: PublicEventSearchOptions = {
    ...(input.location.kind === "point"
      ? { location: input.location, radiusKm: input.radiusKm }
      : { citySlug: input.location.slug, radiusKm: input.radiusKm, fallbackToCityOnly: true }),
    dateFrom: start.toISOString(),
    dateTo: range.end?.toISOString(),
    priceMode: input.budget === "any" ? "all" : input.budget === "free" ? "free" : "max",
    maxPrice: input.budget === "max-50" ? 50 : input.budget === "max-100" ? 100 : null,
    pageSize: RECOMMENDATION_RESULT_LIMIT
  };

  return {
    options,
    rank(event: PublicRankedEventCandidate, centre: Coordinates | undefined = origin ?? undefined): RecommendationMatch | null {
      if (!eventOverlapsWindow(event.start_at, event.end_at, start, range.end)) return null;
      const distance = centre ? distanceBetweenCoordinates(centre, event) : null;
      if (distance !== null && distance > input.radiusKm) return null;

      const free = isDiscoveryFree(event);
      const knownPrice = discoveryPriceInPln(event);
      const limit = options.maxPrice;
      if (input.budget === "free" && !free) return null;
      if (limit != null && !free && (knownPrice == null || knownPrice > limit)) return null;

      const classification = input.audience === "any" && input.mood === "any" ? null : classifyEventForDiscovery(event);
      const matchesAudience = Boolean(input.audience !== "any" && (classification?.audiences.has(input.audience) ||
        (input.audience === "family" && classification?.audiences.has("children")) ||
        (input.audience === "children" && classification?.audiences.has("family"))));
      const matchesMood = Boolean(input.mood !== "any" && classification?.moods.has(input.mood));
      if ((input.audience === "family" || input.audience === "children") && !matchesAudience) return null;
      if (input.mood !== "any" && !matchesMood) return null;

      const proximity = distance == null ? 0 : 25 * (1 - distance / input.radiusKm);
      const hoursUntilStart = Math.max(0, (toAppDate(event.start_at).getTime() - start.getTime()) / 3_600_000);
      const timing = 10 / (1 + hoursUntilStart / 12);
      const affordability = limit != null && knownPrice != null ? 8 * (1 - knownPrice / limit) : 0;
      const score = (matchesAudience ? 22 : 0) + proximity + timing + affordability +
        scoreRecommendationQuality(event, now, knownPrice != null);
      return { score, distanceKm: distance };
    }
  };
}

function scoreRecommendationQuality(event: PublicRankedEventCandidate, now: Date, hasPrice: boolean) {
  const hasRecentSource = event.sources.some(source => {
    if (!source.source_url || !source.last_seen_at) return false;
    const age = now.getTime() - Date.parse(source.last_seen_at);
    return age >= 0 && age <= 30 * 86_400_000;
  });
  const rating = (value: number | null) => value != null && Number.isFinite(value) && value >= 0 && value <= 1 ? value : 0;
  return (event.is_verified ? 12 : 0) + 5 * rating(event.confidence_score) + 5 * rating(event.source_quality_score) +
    (hasRecentSource ? 6 : 0) + (event.short_description?.trim() ? 3 : 0) + (event.main_image_url?.trim() ? 2 : 0) +
    (event.venueName?.trim() ? 2 : 0) + (event.venueAddress?.trim() ? 2 : 0) + (hasPrice ? 2 : 0);
}
