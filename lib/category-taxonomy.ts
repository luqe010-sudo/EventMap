// Website side of the category taxonomy (docs/category-taxonomy-plan.md). The shared data lives in
// engine/src/category-taxonomy.ts, because the engine is deployed without lib/.
import { CATEGORY_TAG_SLUGS, FAMILY_TAG_SLUG, MERGED_CATEGORY_SLUGS, pluralCategorySlug } from "../engine/src/category-taxonomy";

export {
  assignableCategorySlugs,
  CATEGORY_TAG_SLUGS,
  CATEGORY_URL_SLUGS,
  FAMILY_TAG_SLUG,
  hasTargetTaxonomy,
  MERGED_CATEGORY_SLUGS,
  NEW_CATEGORY_SLUGS,
  PARENT_CATEGORIES,
  pluralCategorySlug,
  resolveAssignableCategory,
  TARGET_CATEGORIES,
  type CategoryDefinition
} from "../engine/src/category-taxonomy";

/** Tag pages live at /tag/<slug> and /tag/<slug>/<city> (owner decision 2026-12-04). */
export const TAG_PATH_PREFIX = "/tag";

export type LegacyCategoryTarget = { kind: "category"; slug: string } | { kind: "tag"; slug: string };

/** Where an old category slug leads once the database no longer has it. */
export function legacyCategoryTarget(slug: string): LegacyCategoryTarget | null {
  const s = pluralCategorySlug(slug);
  const merged = MERGED_CATEGORY_SLUGS[s] ?? MERGED_CATEGORY_SLUGS[slug.trim().toLowerCase()];
  if (merged) return { kind: "category", slug: merged };
  const tag = CATEGORY_TAG_SLUGS[s];
  return tag ? { kind: "tag", slug: tag } : null;
}

const TIME_SEGMENTS: Readonly<Record<string, string>> = { dzis: "today", weekend: "weekend", "ten-tydzien": "week" };

type RawSearchParams = Record<string, string | string[] | undefined>;

function toQuery(params: RawSearchParams) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value == null ? [] : [value]) query.append(key, item);
  }
  return query;
}

/**
 * 308 target for a listing under an old category slug (/kabarety, /mecze/krakow, /rodzinne/krakow/dzis…),
 * or null when the first segment is not an old category. Call it only after the database lookup
 * found no such category, so nothing changes before the migration.
 *
 * Merged categories keep the rest of the path. Tag targets keep only the city: a time word becomes
 * the date filter and a point search (/lokalizacja) keeps its query on /tag/<slug>.
 */
export function legacyCategoryRedirectPath(segments: readonly string[], params: RawSearchParams = {}): string | null {
  const [first, ...rest] = segments.map(segment => segment.trim().toLowerCase());
  if (!first) return null;
  const target = legacyCategoryTarget(first);
  if (!target) return null;
  const query = toQuery(params);
  const parts: string[] = [];
  if (target.kind === "category") {
    parts.push(target.slug, ...rest);
  } else {
    parts.push(TAG_PATH_PREFIX.slice(1), target.slug);
    for (const segment of rest) {
      const dateFilter = TIME_SEGMENTS[segment];
      if (dateFilter) {
        if (!query.has("kiedy")) query.set("kiedy", dateFilter);
      } else if (segment !== "lokalizacja" && parts.length === 2) {
        parts.push(segment);
      }
    }
  }
  const path = `/${parts.map(encodeURIComponent).join("/")}`;
  return query.size ? `${path}?${query}` : path;
}

/**
 * Event for children: the old "rodzinne" category or the "dla-dzieci" tag that replaces it.
 * Tags are slugs (EventItem.tags).
 */
export function isFamilyEvent(event: { categorySlug?: string | null; tags?: readonly string[] | null }): boolean {
  return (event.categorySlug ? pluralCategorySlug(event.categorySlug) === "rodzinne" : false)
    || Boolean(event.tags?.includes(FAMILY_TAG_SLUG));
}
