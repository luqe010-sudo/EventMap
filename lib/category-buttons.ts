// Which category buttons a page shows for the current filters (docs/category-taxonomy-plan.md,
// stage 3, item 8). Client-safe: the counts come from /api/events/category-counts or the server page.
import type { CategoryOption, PublicCategoryButtonCounts } from "./events";
import { parseTagFilterSlug } from "./event-tags";
import { toPluralCategorySlug } from "./slugs";

/**
 * The buttons with events for the current filters, in the given (popularity) order. The selected
 * category always stays, so it can be seen and cleared. Without counts (not loaded, or the request
 * failed) every button is shown.
 */
export function visibleCategoryButtons(
  options: CategoryOption[],
  counts: PublicCategoryButtonCounts | null | undefined,
  selectedName?: string | null
): CategoryOption[] {
  if (!counts) return options;
  const visible = options.filter((option) => option.name === selectedName || categoryButtonHasEvents(option.slug, counts));
  return visible.length === options.length ? options : visible;
}

/** A category missing from the counts has none; a tag button missing from them is unknown and stays. */
export function categoryButtonHasEvents(slug: string, counts: PublicCategoryButtonCounts): boolean {
  if (parseTagFilterSlug(slug)) return !(slug in counts) || counts[slug] > 0;
  return (counts[toPluralCategorySlug(slug)] ?? 0) > 0;
}

/** The query of /api/events/category-counts for a search query: the same filters without the category. */
export function categoryButtonCountsQuery(searchQuery: string): string {
  const params = new URLSearchParams(searchQuery);
  for (const key of ["categorySlug", "tag", "page", "pageSize", "sort"]) params.delete(key);
  return params.toString();
}
