import HomePage from "@/components/HomePage";
import { listPublicCategories } from "@/lib/category-popularity";
import { initialCategoryButtonCounts } from "@/lib/public-category-counts";
import {
  countUpcomingPublicEventsWithTag,
  getActiveCityLocations,
  searchPublicEvents,
  type CategoryOption,
  type KnownLocation,
  type PublicTag
} from "@/lib/events";
import { formatHashtag, TAG_MIN_INDEXABLE_EVENTS, tagFilterSlug, tagPath } from "@/lib/event-tags";
import type { PublicFilterParams } from "@/lib/filters";
import { serializeJsonLd } from "@/lib/json-ld";
import { formatInCity } from "@/lib/slugs";

export async function isTagIndexable(tag: PublicTag) {
  try {
    return (await countUpcomingPublicEventsWithTag(tag.id)) >= TAG_MIN_INDEXABLE_EVENTS;
  } catch (error) {
    console.error("[tag-page] Could not count tagged events", error);
    return false;
  }
}

/** The category buttons, with this tag as a selectable button even when it has none of its own. */
function withTagOption(options: CategoryOption[], tag: PublicTag): { options: CategoryOption[]; name: string } {
  const slug = tagFilterSlug(tag.slug);
  const existing = options.find((option) => option.slug === slug);
  if (existing) return { options, name: existing.name };
  return { options: [...options, { id: `tag:${tag.slug}`, name: tag.name, slug, icon: null, color: null }], name: tag.name };
}

type TagListingProps = {
  tag: PublicTag;
  filters: PublicFilterParams;
  /** A city page (`/tag/<tag>/<city>`) or a point search (`/tag/<tag>/lokalizacja?lat=…`). */
  location?: KnownLocation & { slug?: string };
  pointRadiusKm?: number;
};

export default async function TagListingPage({ tag, filters, location, pointRadiusKm }: TagListingProps) {
  const isPoint = Boolean(location && !location.slug);
  const searchOptions = {
    tagSlug: tag.slug,
    ...(location?.slug ? { citySlug: location.slug, radiusKm: filters.radiusKm } : {}),
    ...(isPoint && location ? { location, radiusKm: pointRadiusKm ?? 30 } : {}),
    dateFilter: filters.dateFilter ?? "all",
    customDate: filters.customDate,
    query: filters.query,
    priceMode: filters.priceMode ?? "all",
    maxPrice: filters.maxPrice,
    sortBy: filters.sortBy
  };
  const [eventSearch, categoryRows, activeCityLocations, initialCategoryCounts] = await Promise.all([
    searchPublicEvents(searchOptions),
    listPublicCategories(),
    getActiveCityLocations(),
    initialCategoryButtonCounts(searchOptions)
  ]);
  const { options, name } = withTagOption(categoryRows, tag);
  const hashtag = formatHashtag(tag.name);
  const placeText = location?.slug ? formatInCity(location.label) : "w Polsce";
  const path = tagPath(tag.slug, location?.slug);

  return (
    <>
      {isPoint ? null : (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd({
              "@context": "https://schema.org",
              "@type": "CollectionPage",
              name: `${hashtag} – wydarzenia ${placeText}`,
              description: `Nadchodzące wydarzenia oznaczone ${hashtag} ${placeText} na MapaImprez.pl.`,
              url: `https://mapaimprez.pl${path}`
            })
          }}
        />
      )}
      <HomePage
        initialEvents={eventSearch.events}
        initialEventSearch={eventSearch}
        initialCategory={name}
        initialLocation={location}
        categoryOptions={options}
        initialCategoryCounts={initialCategoryCounts}
        initialFilters={isPoint ? { ...filters, radiusKm: pointRadiusKm ?? 30 } : filters}
        activeCityLocations={activeCityLocations}
        availableCategoryCityRoutes={[]}
      />
    </>
  );
}
