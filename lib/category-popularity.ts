import { unstable_cache } from "next/cache";
import { countUpcomingPublicEventsWithTag, getPublicTagBySlug, listCategories, type CategoryOption } from "@/lib/events";
import { CATEGORY_TAG_SLUGS, hasTargetTaxonomy, PARENT_CATEGORIES } from "@/lib/category-taxonomy";
import { parseTagFilterSlug, TAG_FILTER_BUTTONS, tagFilterSlug } from "@/lib/event-tags";
import { publicDateLowerBoundExpression } from "@/lib/event-dates";
import { toPluralCategorySlug } from "@/lib/slugs";
import { createSupabaseServerClient } from "@/lib/supabase";
import { supabaseUrl } from "@/lib/supabase-config";

const POPULARITY_MAX_AGE_SECONDS = 3600;

/**
 * Upcoming public events per category id (published, public, not cancelled, not finished).
 * One head-count per category, so no event rows are transferred; refreshed hourly.
 */
const getUpcomingEventCountsByCategory = unstable_cache(async (): Promise<Record<string, number>> => {
  const supabase = createSupabaseServerClient();
  const { data: rows, error } = await supabase.from("categories").select("id");
  if (error) throw new Error(`Nie udalo sie pobrac kategorii: ${error.message}`);
  const now = new Date().toISOString();
  const counts = await Promise.all((rows ?? []).map(async ({ id }) => {
    const { count, error: countError } = await supabase
      .from("events")
      .select("id", { count: "exact", head: true })
      .eq("status", "published")
      .eq("visibility", "public")
      .or("is_cancelled.is.null,is_cancelled.eq.false")
      .or(publicDateLowerBoundExpression(now))
      .eq("category_id", id);
    if (countError) throw new Error(`Nie udalo sie policzyc wydarzen kategorii: ${countError.message}`);
    return [id, count ?? 0] as const;
  }));
  return Object.fromEntries(counts);
}, ["public-category-popularity-v1", supabaseUrl ?? ""], { revalidate: POPULARITY_MAX_AGE_SECONDS });

const getUpcomingEventCountsByTag = unstable_cache(async (tagSlugs: string[]): Promise<Record<string, number>> => {
  const counts = await Promise.all(tagSlugs.map(async (slug) => {
    const tag = await getPublicTagBySlug(slug);
    return [slug, tag ? await countUpcomingPublicEventsWithTag(tag.id) : 0] as const;
  }));
  return Object.fromEntries(counts);
}, ["public-tag-popularity-v1", supabaseUrl ?? ""], { revalidate: POPULARITY_MAX_AGE_SECONDS });

/**
 * The category buttons of the public pages (docs/category-taxonomy-plan.md, stage 3):
 * - once the target taxonomy exists, parent categories ("kultura", its page lists the children) and
 *   old categories that became tags ("rodzinne", "charytatywne") are no buttons; the tag buttons
 *   "Dla dzieci" and "Charytatywne" take their place;
 * - categories and tags without upcoming events are hidden;
 * - most upcoming events first; ties keep the database `sort_order`; "Inne" always closes the list.
 * On any error the categories are returned as they are, so public pages never fail on it.
 */
export async function publicCategoryOptions(categories: CategoryOption[]): Promise<CategoryOption[]> {
  try {
    const slugs = new Set(categories.map((option) => toPluralCategorySlug(option.slug)));
    const target = hasTargetTaxonomy(slugs);
    const tagButtons = target ? TAG_FILTER_BUTTONS : [];
    const [counts, tagCounts] = await Promise.all([
      getUpcomingEventCountsByCategory(),
      tagButtons.length ? getUpcomingEventCountsByTag(tagButtons.map((button) => button.tag)) : Promise.resolve({} as Record<string, number>)
    ]);
    const countOf = (option: CategoryOption) => {
      const tag = parseTagFilterSlug(option.slug);
      return tag ? tagCounts[tag] ?? 0 : counts[option.id] ?? 0;
    };
    const kept = categories.filter((option) => {
      const slug = toPluralCategorySlug(option.slug);
      return !(target && (slug in PARENT_CATEGORIES || slug in CATEGORY_TAG_SLUGS));
    });
    const options = [
      ...kept,
      ...tagButtons.map((button) => ({
        id: `tag:${button.tag}`,
        name: button.name,
        slug: tagFilterSlug(button.tag),
        icon: null,
        color: null
      }))
    ].filter((option) => countOf(option) > 0);
    const isOther = (option: CategoryOption) => toPluralCategorySlug(option.slug) === "inne";
    return options
      .map((option, index) => ({ option, index }))
      .sort((first, second) =>
        Number(isOther(first.option)) - Number(isOther(second.option)) ||
        countOf(second.option) - countOf(first.option) ||
        first.index - second.index)
      .map(({ option }) => option);
  } catch (error) {
    console.error("[category-popularity] Falling back to the database categories", error);
    return categories;
  }
}

/** Public category buttons (see `publicCategoryOptions`). */
export async function listPublicCategories(): Promise<CategoryOption[]> {
  return publicCategoryOptions(await listCategories());
}

/** Categories for the wide desktop side menu. A failed query only hides that menu section, never the page. */
export async function listRailCategories(): Promise<CategoryOption[]> {
  try {
    return await listPublicCategories();
  } catch (error) {
    console.error("[category-popularity] Side menu categories unavailable", error);
    return [];
  }
}
