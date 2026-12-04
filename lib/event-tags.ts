// Tags shown as hashtags (docs/category-taxonomy-plan.md, stage 3). The tags table has no group
// column, so the groups live here. Tags are created by the admin only; the site reads them.
import { isFreeEvent } from "./events";
import { listSeasons, resolveSeasonEdition, type SeasonMatchEvent } from "./seasons";
import { toAppDate } from "./date-format";

export type TagGroup = "audience" | "place" | "cause" | "form" | "genre";

export type TagDefinition = { slug: string; name: string; group: TagGroup };

export const TAG_GROUP_LABELS: Readonly<Record<TagGroup, string>> = {
  audience: "Dla kogo",
  place: "Miejsce",
  cause: "Cel i sezon",
  form: "Forma",
  genre: "Gatunek i temat"
};

/** The 24 tags created by the stage 1 migration, in display order within each group. */
export const TAG_DEFINITIONS: readonly TagDefinition[] = [
  { slug: "dla-dzieci", name: "Dla dzieci", group: "audience" },
  { slug: "rodzinne", name: "Rodzinne", group: "audience" },
  { slug: "dla-mlodziezy", name: "Dla młodzieży", group: "audience" },
  { slug: "dla-seniorow", name: "Dla seniorów", group: "audience" },
  { slug: "dla-par", name: "Dla par", group: "audience" },
  { slug: "z-psem", name: "Z psem", group: "audience" },
  { slug: "plener", name: "Plener", group: "place" },
  { slug: "pod-dachem", name: "Pod dachem", group: "place" },
  { slug: "charytatywne", name: "Charytatywne", group: "cause" },
  { slug: "wosp", name: "WOŚP", group: "cause" },
  { slug: "dozynki", name: "Dożynki", group: "cause" },
  { slug: "kabaret", name: "Kabaret", group: "form" },
  { slug: "mecze", name: "Mecze", group: "form" },
  { slug: "jazz", name: "Jazz", group: "genre" },
  { slug: "rock", name: "Rock", group: "genre" },
  { slug: "metal", name: "Metal", group: "genre" },
  { slug: "rap", name: "Rap i hip-hop", group: "genre" },
  { slug: "muzyka-klasyczna", name: "Muzyka klasyczna", group: "genre" },
  { slug: "disco-polo", name: "Disco polo", group: "genre" },
  { slug: "elektronika", name: "Muzyka elektroniczna", group: "genre" },
  { slug: "folk", name: "Folk", group: "genre" },
  { slug: "koledy", name: "Kolędy", group: "genre" },
  { slug: "planszowki", name: "Planszówki", group: "genre" },
  { slug: "food-trucki", name: "Food trucki", group: "genre" }
];

const GROUP_ORDER: readonly TagGroup[] = ["audience", "cause", "place", "form", "genre"];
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
};

/** Saved tags first (by group), then computed ones: #Bezpłatne from the price, seasonal from lib/seasons. */
export function eventHashtags(event: HashtagEvent, now = new Date()): EventHashtag[] {
  const saved = [...new Set(event.tags ?? [])]
    .sort((first, second) => tagRank(first) - tagRank(second))
    .map((slug) => ({ key: `tag:${slug}`, label: formatHashtag(tagName(slug)), href: tagPath(slug) }));
  const computed: EventHashtag[] = [];
  if (isFreeEvent({ price_type: event.price_type, price: event.price ?? "" })) {
    computed.push({ key: "free", label: "#Bezpłatne" });
  }
  const start = toAppDate(event.startDate);
  for (const season of listSeasons()) {
    const edition = resolveSeasonEdition(season, now);
    if (start < edition.start || start >= edition.end || !season.matches(event)) continue;
    computed.push({ key: `season:${season.slug}`, label: formatHashtag(season.linkLabel), href: `/${season.slug}` });
  }
  return [...saved, ...computed];
}

function tagRank(slug: string) {
  const definition = DEFINITION_BY_SLUG.get(slug);
  if (!definition) return Number.MAX_SAFE_INTEGER;
  return GROUP_ORDER.indexOf(definition.group) * 100 + TAG_DEFINITIONS.indexOf(definition);
}
