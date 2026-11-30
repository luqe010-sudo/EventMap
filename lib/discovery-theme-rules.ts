import { addDaysToDateKey, formatPolishDate, getDateKeyInAppTimeZone, toAppDate } from "./date-format";
import { resolveDateRange, resolveNextWeekendRange } from "./date-range";
import { eventOverlapsWindow } from "./event-dates";
import { classifyEventForDiscovery, type EventDiscoveryClassification } from "./event-classification";
import { discoveryPriceInPln, isDiscoveryFree } from "./discovery-price";
import { DISCOVERY_THEME_DAYS, DISCOVERY_THEMES, type DiscoveryTheme, type ThemePeriod } from "./discovery-themes";
import type { PublicRankedEventCandidate } from "./events";

const MIN_EVENTS = 3;
const MIN_COMPLETE_EVENTS = 2;
const SIMILARITY_LIMIT = 0.85;
const ESTABLISHED_CITY_TIME_INTENTS = new Set(["dzis", "weekend"]);
const INDEXING_ORDER = [...DISCOVERY_THEMES].sort((first, second) =>
  Number(ESTABLISHED_CITY_TIME_INTENTS.has(second.slug)) - Number(ESTABLISHED_CITY_TIME_INTENTS.has(first.slug)));

type DateWindow = { start: Date; end: Date };

export function discoveryThemeWindow(period: ThemePeriod, now: Date): DateWindow {
  if (period === "next-weekend") return resolveNextWeekendRange(now);
  if (period === "rolling") {
    const today = getDateKeyInAppTimeZone(now);
    return { start: toAppDate(`${today}T00:00:00`), end: toAppDate(`${addDaysToDateKey(today, DISCOVERY_THEME_DAYS)}T00:00:00`) };
  }
  const { start, end } = resolveDateRange(period, "", now);
  return { start, end: end! };
}

export function discoveryWindowLabel({ start, end }: DateWindow) {
  const last = new Date(end.getTime() - 1);
  const format = { day: "numeric", month: "long" } as const;
  const first = formatPolishDate(start, format);
  const final = formatPolishDate(last, format);
  return first === final ? first : `${first} – ${final}`;
}

function isCompleteForDiscovery(event: PublicRankedEventCandidate) {
  return Boolean(event.citySlug && (event.venueName?.trim() || event.venueAddress?.trim()) &&
    (event.is_verified || event.sources.some(({ source_url }) => /^https?:\/\//i.test(source_url ?? ""))));
}

export type ThemeMatches = { events: PublicRankedEventCandidate[]; indexable: boolean };

export function evaluateDiscoveryThemes(candidates: PublicRankedEventCandidate[], now: Date, options: { nearbyCitySlug?: string; regional?: boolean } = {}) {
  const { nearbyCitySlug, regional } = options;
  const matches = new Map<string, ThemeMatches>();
  const normalScope = new Set(candidates.filter(({ citySlug }) => !nearbyCitySlug || citySlug === nearbyCitySlug).map(({ id }) => id));
  const classifications = new Map<string, EventDiscoveryClassification>();
  const indexableMatches: Array<{ ids: Set<string>; established: boolean }> = [];
  for (const theme of INDEXING_ORDER) {
    if ((theme.rule.kind === "nearby") !== Boolean(nearbyCitySlug)) continue;
    const window = discoveryThemeWindow(theme.period, now);
    const from = new Date(Math.max(window.start.getTime(), now.getTime()));
    const events = candidates.filter((event) => {
      if (!eventOverlapsWindow(event.start_at, event.end_at, from, window.end)) return false;
      return qualifies(event, theme, classifications);
    });
    const ids = new Set(events.map(({ id }) => id));
    const uniqueScope = theme.rule.kind !== "dates";
    const established = !regional && ESTABLISHED_CITY_TIME_INTENTS.has(theme.slug);
    const indexable = events.length >= MIN_EVENTS &&
      events.filter(isCompleteForDiscovery).length >= MIN_COMPLETE_EVENTS &&
      (!uniqueScope || similarity(ids, normalScope) < SIMILARITY_LIMIT) &&
      (!regional || hasRegionalCoverage(events)) &&
      // Today and weekend have different horizons even when both temporarily show the same events.
      indexableMatches.every((other) => (established && other.established) || similarity(ids, other.ids) < SIMILARITY_LIMIT);
    if (indexable) indexableMatches.push({ ids, established });
    matches.set(theme.slug, { events, indexable });
  }
  return matches;
}

function hasRegionalCoverage(events: PublicRankedEventCandidate[]) {
  const counts = new Map<string, number>();
  for (const { citySlug } of events) counts.set(citySlug, (counts.get(citySlug) ?? 0) + 1);
  return [...counts.values()].every((count) => count / events.length < SIMILARITY_LIMIT);
}

function qualifies(
  event: PublicRankedEventCandidate,
  theme: DiscoveryTheme,
  classifications: Map<string, EventDiscoveryClassification>,
) {
  const { rule } = theme;
  if (rule.kind === "dates" || rule.kind === "nearby") return true;
  if (rule.kind === "budget") {
    if (rule.max === 0) return isDiscoveryFree(event);
    const price = discoveryPriceInPln(event);
    return price !== null && price <= rule.max;
  }
  let classification = classifications.get(event.id);
  if (!classification) {
    classification = classifyEventForDiscovery(event);
    classifications.set(event.id, classification);
  }
  if (rule.kind === "audience") return rule.audiences.some((audience) => classification.audiences.has(audience));
  if (rule.kind === "feature") return classification.features.has(rule.feature);
  return classification.moods.has(rule.mood);
}

function similarity(first: Set<string>, second: Set<string>) {
  let overlap = 0;
  for (const id of first) if (second.has(id)) overlap += 1;
  return overlap / (first.size + second.size - overlap || 1);
}
