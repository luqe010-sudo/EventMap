import { unstable_cache } from "next/cache";
import { listCategories, type CategoryOption } from "@/lib/events";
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

/**
 * Most upcoming events first; ties keep the database `sort_order`. "Inne" always closes the list.
 * On any error the original order is returned, so public pages never fail on it.
 */
export async function sortCategoriesByPopularity(categories: CategoryOption[]): Promise<CategoryOption[]> {
  try {
    const counts = await getUpcomingEventCountsByCategory();
    const isOther = (option: CategoryOption) => toPluralCategorySlug(option.slug) === "inne";
    return [...categories].sort((first, second) =>
      Number(isOther(first)) - Number(isOther(second)) || (counts[second.id] ?? 0) - (counts[first.id] ?? 0));
  } catch (error) {
    console.error("[category-popularity] Falling back to the database order", error);
    return categories;
  }
}

/** Public category list ordered by popularity (see `sortCategoriesByPopularity`). */
export async function listPublicCategories(): Promise<CategoryOption[]> {
  return sortCategoriesByPopularity(await listCategories());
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
