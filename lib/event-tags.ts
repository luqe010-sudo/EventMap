// Tags shown as hashtags (docs/category-taxonomy-plan.md, stage 3). The tags table has no group
// column, so the groups live here. Tags are created by the admin only; the site reads them.
import { isFreeEvent } from "./events";
import { listSeasons, resolveSeasonEdition, type SeasonMatchEvent } from "./seasons";
import { formatPolishDate, getDateKeyInAppTimeZone, toAppDate } from "./date-format";
import { longWeekendOf } from "./long-weekends";

export type TagGroup = "audience" | "occasion" | "form" | "music" | "interest" | "activity" | "character" | "access";

export type TagDefinition = { slug: string; name: string; group: TagGroup };

/** Group order is the order of the form picker and of hashtags on a card. */
export const TAG_GROUP_LABELS: Readonly<Record<TagGroup, string>> = {
  audience: "Dla kogo",
  occasion: "Okazje i cel",
  form: "Forma",
  music: "Muzyka",
  interest: "Zainteresowania",
  activity: "Aktywność",
  character: "Charakter",
  access: "Dostępność"
};

/**
 * The tag vocabulary: 24 tags from the stage 1 migration and 56 from
 * docs/hashtags-expansion-proposal.sql, in display order within each group. The site shows these
 * names, not the ones in the database. Price, dates and times give the computed hashtags below.
 */
export const TAG_DEFINITIONS: readonly TagDefinition[] = [
  { slug: "dla-dzieci", name: "Dla dzieci", group: "audience" },
  { slug: "dla-maluchow", name: "Dla maluchów", group: "audience" },
  { slug: "rodzinne", name: "Rodzinne", group: "audience" },
  { slug: "dla-mlodziezy", name: "Dla młodzieży", group: "audience" },
  { slug: "dla-studentow", name: "Dla studentów", group: "audience" },
  { slug: "dla-doroslych", name: "Dla dorosłych", group: "audience" },
  { slug: "dla-seniorow", name: "Dla seniorów", group: "audience" },
  { slug: "dla-par", name: "Dla par", group: "audience" },
  { slug: "dla-singli", name: "Dla singli", group: "audience" },
  { slug: "z-psem", name: "Z psem", group: "audience" },
  { slug: "charytatywne", name: "Charytatywne", group: "occasion" },
  { slug: "wosp", name: "WOŚP", group: "occasion" },
  { slug: "ferie-zimowe", name: "Ferie zimowe", group: "occasion" },
  { slug: "walentynki", name: "Walentynki", group: "occasion" },
  { slug: "dzien-kobiet", name: "Dzień Kobiet", group: "occasion" },
  { slug: "wielkanoc", name: "Wielkanoc", group: "occasion" },
  { slug: "noc-muzeow", name: "Noc Muzeów", group: "occasion" },
  { slug: "dzien-matki", name: "Dzień Matki", group: "occasion" },
  { slug: "dzien-dziecka", name: "Dzień Dziecka", group: "occasion" },
  { slug: "dzien-ojca", name: "Dzień Ojca", group: "occasion" },
  { slug: "wakacje", name: "Wakacje", group: "occasion" },
  { slug: "dni-miasta", name: "Dni miasta", group: "occasion" },
  { slug: "dozynki", name: "Dożynki", group: "occasion" },
  { slug: "halloween", name: "Halloween", group: "occasion" },
  { slug: "swieto-niepodleglosci", name: "Święto Niepodległości", group: "occasion" },
  { slug: "andrzejki", name: "Andrzejki", group: "occasion" },
  { slug: "boze-narodzenie", name: "Boże Narodzenie", group: "occasion" },
  { slug: "kabaret", name: "Kabaret", group: "form" },
  { slug: "mecze", name: "Mecze", group: "form" },
  { slug: "jazz", name: "Jazz", group: "music" },
  { slug: "blues", name: "Blues", group: "music" },
  { slug: "rock", name: "Rock", group: "music" },
  { slug: "metal", name: "Metal", group: "music" },
  { slug: "rap", name: "Rap i hip-hop", group: "music" },
  { slug: "muzyka-klasyczna", name: "Muzyka klasyczna", group: "music" },
  { slug: "muzyka-filmowa", name: "Muzyka filmowa", group: "music" },
  { slug: "disco-polo", name: "Disco polo", group: "music" },
  { slug: "elektronika", name: "Muzyka elektroniczna", group: "music" },
  { slug: "folk", name: "Folk", group: "music" },
  { slug: "szanty", name: "Szanty", group: "music" },
  { slug: "koledy", name: "Kolędy", group: "music" },
  { slug: "muzyka-na-zywo", name: "Muzyka na żywo", group: "music" },
  { slug: "food-trucki", name: "Food trucki", group: "interest" },
  { slug: "kuchnia-regionalna", name: "Kuchnia regionalna", group: "interest" },
  { slug: "degustacje", name: "Degustacje", group: "interest" },
  { slug: "rekodzielo", name: "Rękodzieło", group: "interest" },
  { slug: "folklor", name: "Folklor", group: "interest" },
  { slug: "historia", name: "Historia", group: "interest" },
  { slug: "rekonstrukcje", name: "Rekonstrukcje", group: "interest" },
  { slug: "ksiazki", name: "Książki", group: "interest" },
  { slug: "fotografia", name: "Fotografia", group: "interest" },
  { slug: "taniec", name: "Taniec", group: "interest" },
  { slug: "moda", name: "Moda", group: "interest" },
  { slug: "nauka", name: "Nauka", group: "interest" },
  { slug: "technologia", name: "Technologia", group: "interest" },
  { slug: "ekologia", name: "Ekologia", group: "interest" },
  { slug: "zwierzeta", name: "Zwierzęta", group: "interest" },
  { slug: "podroze", name: "Podróże", group: "interest" },
  { slug: "planszowki", name: "Planszówki", group: "interest" },
  { slug: "gaming", name: "Gaming", group: "interest" },
  { slug: "fantastyka", name: "Fantastyka", group: "interest" },
  { slug: "anime", name: "Anime", group: "interest" },
  { slug: "motocykle", name: "Motocykle", group: "interest" },
  { slug: "aktywnie", name: "Aktywnie", group: "activity" },
  { slug: "na-wodzie", name: "Na wodzie", group: "activity" },
  { slug: "zwiedzanie", name: "Zwiedzanie", group: "activity" },
  { slug: "dni-otwarte", name: "Dni otwarte", group: "activity" },
  { slug: "gry-terenowe", name: "Gry terenowe", group: "activity" },
  { slug: "edukacyjne", name: "Edukacyjne", group: "activity" },
  { slug: "relaks", name: "Relaks", group: "activity" },
  { slug: "zdrowie", name: "Zdrowie", group: "activity" },
  { slug: "networking", name: "Networking", group: "activity" },
  { slug: "plener", name: "Plenerowe", group: "character" },
  { slug: "pod-dachem", name: "Pod dachem", group: "character" },
  { slug: "kameralne", name: "Kameralne", group: "character" },
  { slug: "lokalne", name: "Lokalne", group: "character" },
  { slug: "integracyjne", name: "Integracyjne", group: "character" },
  { slug: "cykliczne", name: "Cykliczne", group: "character" },
  { slug: "zapisy", name: "Wymagane zapisy", group: "access" },
  { slug: "bez-barier", name: "Bez barier", group: "access" }
];

const GROUP_ORDER = Object.keys(TAG_GROUP_LABELS) as TagGroup[];
const DEFINITION_BY_SLUG = new Map(TAG_DEFINITIONS.map((tag) => [tag.slug, tag]));

/** Tags that have their own button next to the categories (they replace the old categories). */
export const TAG_FILTER_BUTTONS: readonly { tag: string; name: string }[] = [
  { tag: "dla-dzieci", name: "Dla dzieci" },
  { tag: "charytatywne", name: "Charytatywne" }
];

/** A tag page needs this many upcoming events to be indexed, like the discovery theme pages. */
export const TAG_MIN_INDEXABLE_EVENTS = 3;

/** Tag pages: /tag/<slug> and /tag/<slug>/<city> (owner decision 2026-12-04). */
export const TAG_PATH_SEGMENT = "tag";

/**
 * A tag filter travels through the category controls as the slug "tag/<slug>", so `/${slug}`,
 * `/${slug}/<city>` and the search API's categorySlug all lead to the tag.
 */
export function tagFilterSlug(tag: string): string {
  return `${TAG_PATH_SEGMENT}/${tag}`;
}

/** The tag of a "tag/<slug>" filter slug, or null for a category slug. */
export function parseTagFilterSlug(slug: string | null | undefined): string | null {
  const match = slug?.trim().toLowerCase().match(/^tag\/([a-z0-9-]+)$/);
  return match ? match[1] : null;
}

export function tagName(slug: string): string {
  const known = DEFINITION_BY_SLUG.get(slug);
  if (known) return known.name;
  const words = slug.split("-").filter(Boolean).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** "Dla dzieci" → "#DlaDzieci", "WOŚP" → "#WOŚP": capitals at word starts, Polish letters kept. */
export function formatHashtag(name: string): string {
  const words = name.split(/[\s\-_/]+/).filter(Boolean);
  return `#${words.map((word) => word.charAt(0).toLocaleUpperCase("pl") + word.slice(1)).join("")}`;
}

export function tagPath(tag: string, citySlug?: string | null): string {
  return citySlug ? `/${TAG_PATH_SEGMENT}/${tag}/${citySlug}` : `/${TAG_PATH_SEGMENT}/${tag}`;
}

export type EventHashtag = {
  key: string;
  label: string;
  /** Where the hashtag leads; computed hashtags without a page have none. */
  href?: string;
};

type HashtagEvent = SeasonMatchEvent & {
  tags?: readonly string[] | null;
  price_type: string | null;
  price?: string;
  endDate?: string | null;
  is_all_day?: boolean | null;
};

/**
 * Saved tags first (by group), then computed ones: seasonal (lib/seasons), date and time
 * (timeHashtags) and #Bezpłatne from the price. Cards show the first few, so the order matters.
 */
export function eventHashtags(event: HashtagEvent, now = new Date()): EventHashtag[] {
  const saved = [...new Set(event.tags ?? [])]
    .sort((first, second) => tagRank(first) - tagRank(second))
    .map((slug) => ({ key: `tag:${slug}`, label: formatHashtag(tagName(slug)), href: tagPath(slug) }));
  const seasonal: EventHashtag[] = [];
  const start = toAppDate(event.startDate);
  for (const season of listSeasons()) {
    const edition = resolveSeasonEdition(season, now);
    if (start < edition.start || start >= edition.end || !season.matches(event)) continue;
    seasonal.push({ key: `season:${season.slug}`, label: formatHashtag(season.linkLabel), href: `/${season.slug}` });
  }
  const free: EventHashtag[] = isFreeEvent({ price_type: event.price_type, price: event.price ?? "" })
    ? [{ key: "free", label: "#Bezpłatne" }]
    : [];
  return [...saved, ...seasonal, ...timeHashtags(event), ...free];
}

const HOUR_MS = 60 * 60 * 1000;
/** #Wielodniowe: ends on a later day, lasts at least a day and at most two weeks (longer runs are exhibitions). */
const MULTI_DAY_MIN_MS = 24 * HOUR_MS;
const MULTI_DAY_MAX_MS = 14 * 24 * HOUR_MS;
/** #Nocne for an evening event that runs into the night: ends between 01:00 and 08:00, within 12 hours. */
const INTO_NIGHT_MAX_MS = 12 * HOUR_MS;

function appHour(date: Date) {
  return Number(formatPolishDate(date, { hour: "2-digit", hourCycle: "h23" }));
}

/**
 * Hashtags read from the dates, without a page of their own: #Majówka or #DługiWeekend (start day
 * in a long weekend, lib/long-weekends.ts), #Wielodniowe and #Nocne. Midnight starts count as
 * "time unknown" (imports without an hour are saved at 00:00), so they never give #Nocne.
 */
export function timeHashtags(event: Pick<HashtagEvent, "startDate" | "endDate" | "is_all_day">): EventHashtag[] {
  const start = toAppDate(event.startDate);
  if (Number.isNaN(start.getTime())) return [];
  const hashtags: EventHashtag[] = [];
  const startKey = getDateKeyInAppTimeZone(start);
  const longWeekend = longWeekendOf(startKey);
  if (longWeekend === "majowka") hashtags.push({ key: "time:majowka", label: "#Majówka" });
  if (longWeekend === "dlugi-weekend") hashtags.push({ key: "time:dlugi-weekend", label: "#DługiWeekend" });

  const end = event.endDate ? toAppDate(event.endDate) : null;
  const validEnd = end && !Number.isNaN(end.getTime()) && end > start ? end : null;
  const length = validEnd ? validEnd.getTime() - start.getTime() : 0;
  const endsLaterDay = validEnd ? getDateKeyInAppTimeZone(validEnd) > startKey : false;
  if (endsLaterDay && length >= MULTI_DAY_MIN_MS && length <= MULTI_DAY_MAX_MS) {
    hashtags.push({ key: "time:wielodniowe", label: "#Wielodniowe" });
  }
  if (!event.is_all_day) {
    const hour = appHour(start);
    const lateStart = hour >= 22 || (hour >= 1 && hour < 4);
    const endHour = validEnd ? appHour(validEnd) : null;
    const intoNight = endsLaterDay && length <= INTO_NIGHT_MAX_MS && endHour !== null && endHour >= 1 && endHour < 8;
    if (lateStart || intoNight) hashtags.push({ key: "time:nocne", label: "#Nocne" });
  }
  return hashtags;
}

function tagRank(slug: string) {
  const definition = DEFINITION_BY_SLUG.get(slug);
  if (!definition) return Number.MAX_SAFE_INTEGER;
  return GROUP_ORDER.indexOf(definition.group) * 1000 + TAG_DEFINITIONS.indexOf(definition);
}
