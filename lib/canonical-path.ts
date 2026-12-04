import { permanentRedirect } from "next/navigation";
import { CATEGORY_TAG_SLUGS, hasTargetTaxonomy, legacyCategoryRedirectPath, pluralCategorySlug } from "./category-taxonomy";
import { listCategories } from "./events";

export function redirectLowercasePath(segments: string[], params: Record<string, string | string[] | undefined>) {
  const normalized = segments.map(segment => segment.toLowerCase());
  if (segments.every((segment, index) => segment === normalized[index])) return;
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value == null ? [] : [value]) query.append(key, item);
  }
  permanentRedirect(`/${normalized.map(encodeURIComponent).join("/")}${query.size ? `?${query}` : ""}`);
}

/** 308 from an old category slug (merged or turned into a tag); call only after the category lookup found nothing. */
export function redirectLegacyCategoryPath(segments: string[], params: Record<string, string | string[] | undefined>) {
  const target = legacyCategoryRedirectPath(segments, params);
  if (target) permanentRedirect(target);
}

/**
 * 308 from an old category that became a tag ("rodzinne" → /tag/dla-dzieci) as soon as the target
 * taxonomy exists, while the category row is still there until stage 4 removes it.
 */
export async function redirectRetiredCategoryPath(segments: string[], params: Record<string, string | string[] | undefined>) {
  const first = segments[0] ? pluralCategorySlug(segments[0]) : "";
  if (!(first in CATEGORY_TAG_SLUGS)) return;
  const categories = await listCategories();
  if (!hasTargetTaxonomy(new Set(categories.map(category => category.slug)))) return;
  redirectLegacyCategoryPath(segments, params);
}
