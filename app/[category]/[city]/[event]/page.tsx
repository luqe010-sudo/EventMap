import { listPublicCategories, listRailCategories } from "@/lib/category-popularity";
import { initialCategoryButtonCounts } from "@/lib/public-category-counts";
import { listingMetadata } from "@/lib/listing-metadata";
import { buildEventSeoDescription, buildEventSeoTitle } from "@/lib/event-metadata";
import { redirectLegacyCategoryPath, redirectLowercasePath } from "@/lib/canonical-path";
import { serializeJsonLd } from "@/lib/json-ld";
import type { Metadata } from "next";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import HomePage from "@/components/HomePage";
import EventDetailView from "@/components/EventDetailView";
import {
  getCategoryBySlugFromDb,
  listPublicCategoryCityRoutes,
  resolveCityLocation,
  getEventBySlug,
  getActiveCityLocations,
  listOtherPublicOccurrences,
  searchPublicEvents,
} from "@/lib/events";
import { appendPublicFilters, buildSearchUrl, toPluralCategorySlug, toPluralCategoryName, formatInCity, toSlug, eventPath } from "@/lib/slugs";
import { searchAddress } from "@/lib/geocoding";
import { parsePublicFilterParams } from "@/lib/filters";
import { normalizeCitySearchFilters } from "@/lib/public-search-params";
import { hasLocationCoordinates } from "@/lib/event-search";
import { occurrenceGroupKey } from "@/lib/event-occurrences";
import type { EventItem } from "@/lib/events";

type Params = { category: string; city: string; event: string };
type SearchParams = Record<string, string | string[] | undefined>;
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { category: categorySlug, city: citySlug, event: eventOrTime } = await params;

  const isTimeKeyword = eventOrTime === "dzis" || eventOrTime === "weekend" || eventOrTime === "ten-tydzien";

  if (isTimeKeyword) {
    const [category, cityLocation] = await Promise.all([
      getCategoryBySlugFromDb(categorySlug),
      resolveCityLocation(citySlug),
    ]);
    if (!category || !cityLocation) return {};

    const pluralCategory = toPluralCategoryName(category.name);
    const locationText = formatInCity(cityLocation.label);
    const timeLabel = eventOrTime === "dzis" ? "dzisiaj" : eventOrTime === "weekend" ? "w weekend" : "w tym tygodniu";
    return listingMetadata({
      title: `${pluralCategory} ${locationText} - wydarzenia ${timeLabel} | MapaImprez`,
      description: `Wydarzenia z kategorii ${pluralCategory} ${locationText} zaplanowane ${timeLabel}. Sprawdź kalendarz i mapę.`,
      alternates: {
        canonical: `/${toPluralCategorySlug(category.slug)}/${cityLocation.slug ?? toSlug(cityLocation.label)}/${eventOrTime}`
      }
    });
  }

  const event = await getEventBySlug(eventOrTime);
  if (!event) return {};

  const title = buildEventSeoTitle(event);
  const description = buildEventSeoDescription(event);
  return listingMetadata({
    title,
    description,
    alternates: {
      canonical: eventPath(event),
    },
    openGraph: {
      title,
      description,
      url: `https://mapaimprez.pl${eventPath(event)}`,
      type: "article",
      locale: "pl_PL",
      siteName: "MapaImprez.pl",
      ...(event.imageUrl ? {
        images: [{
          url: event.imageUrl,
          width: 1200,
          height: 630,
          alt: event.title,
        }],
      } : {}),
    },
    twitter: {
      card: "summary_large_image",
      title,
      description,
      ...(event.imageUrl ? { images: [event.imageUrl] } : {}),
    },
  });
}

export default async function EventOrTimePage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<SearchParams>;
}) {
  const { category: categorySlug, city: citySlug, event: eventOrTime } = await params;
  const rawSearchParams = await searchParams;
  redirectLowercasePath([categorySlug, citySlug, eventOrTime], rawSearchParams);
  const requestedFilters = parsePublicFilterParams(rawSearchParams);

  const isTimeKeyword = eventOrTime === "dzis" || eventOrTime === "weekend" || eventOrTime === "ten-tydzien";

  if (isTimeKeyword) {
    const [category, cityLocation] = await Promise.all([
      getCategoryBySlugFromDb(categorySlug),
      resolveCityLocation(citySlug),
    ]);

    if (!category) {
      redirectLegacyCategoryPath([categorySlug, citySlug, eventOrTime], rawSearchParams);
      notFound();
    }
    const pluralCategorySlug = toPluralCategorySlug(category.slug);
    const dateFilterMap = {
      "dzis": "today",
      "weekend": "weekend",
      "ten-tydzien": "week",
    } as const;

    if (!cityLocation) {
      // Try to geocode the citySlug as a fallback
      let geocoded: Awaited<ReturnType<typeof searchAddress>> = [];
      try {
        const query = citySlug.replace(/-/g, " ");
        geocoded = await searchAddress(query);
      } catch (err) {
        console.error("Failed to geocode fallback city for event or time page:", err);
      }
      const best = geocoded.find(hasLocationCoordinates);
      if (best) {
        redirect(buildSearchUrl({
          ...requestedFilters,
          categorySlug: pluralCategorySlug,
          dateFilter: requestedFilters.dateFilter ?? dateFilterMap[eventOrTime],
          geoLocation: {
            lat: Math.round(best.latitude * 1000) / 1000,
            lng: Math.round(best.longitude * 1000) / 1000,
            radius: requestedFilters.radiusKm ?? 30
          }
        }));
      }
      notFound();
    }
    const initialFilters = normalizeCitySearchFilters(requestedFilters, cityLocation);
    const normalizedCitySlug = cityLocation.slug ?? toSlug(cityLocation.label);
    if (categorySlug !== pluralCategorySlug || citySlug !== normalizedCitySlug) {
      redirect(appendPublicFilters(`/${pluralCategorySlug}/${normalizedCitySlug}/${eventOrTime}`, initialFilters));
    }

    const searchOptions = {
      categoryId: category.id,
      citySlug: normalizedCitySlug,
      radiusKm: initialFilters.radiusKm,
      dateFilter: initialFilters.dateFilter ?? dateFilterMap[eventOrTime],
      customDate: initialFilters.customDate,
      query: initialFilters.query,
      priceMode: initialFilters.priceMode ?? "all",
      maxPrice: initialFilters.maxPrice,
      sortBy: initialFilters.sortBy
    };
    const [eventSearch, categoryRows, activeCityLocations, availableCategoryCityRoutes, initialCategoryCounts] = await Promise.all([
      searchPublicEvents(searchOptions),
      listPublicCategories(),
      getActiveCityLocations(),
      listPublicCategoryCityRoutes({ dateFrom: new Date().toISOString(), limit: 10000 }),
      initialCategoryButtonCounts(searchOptions)
    ]);

    return (
      <>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{
            __html: serializeJsonLd({
              "@context": "https://schema.org",
              "@type": "CollectionPage",
              name: `${category.name} ${formatInCity(cityLocation.label)} - wydarzenia ${eventOrTime}`,
              description: `Wydarzenia z kategorii ${category.name} ${formatInCity(cityLocation.label)} na ${eventOrTime}.`,
              url: `https://mapaimprez.pl/${category.slug}/${citySlug}/${eventOrTime}`
            })
          }}
        />
        <HomePage
          initialEvents={eventSearch.events}
          initialEventSearch={eventSearch}
          initialCategory={category.name}
          initialLocation={cityLocation}
          initialDateFilter={dateFilterMap[eventOrTime]}
          categoryOptions={categoryRows}
          initialCategoryCounts={initialCategoryCounts}
          initialFilters={initialFilters}
          activeCityLocations={activeCityLocations}
          availableCategoryCityRoutes={availableCategoryCityRoutes}
        />
      </>
    );
  }

  const event = await getEventBySlug(eventOrTime);
  if (!event) {
    notFound();
  }

  const canonPath = eventPath(event);
  const currentPath = `/${categorySlug}/${citySlug}/${eventOrTime}`;
  if (currentPath !== canonPath) {
    // Permanent: a category change (reclassification) moves the event's URL for good.
    permanentRedirect(appendPublicFilters(canonPath, requestedFilters));
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const [nearby, otherOccurrences, railCategories] = await Promise.all([
    searchPublicEvents({
      categoryId: event.categoryRelation?.id,
      citySlug: event.citySlug,
      dateFrom: today.toISOString(),
      pageSize: 5,
    }),
    loadOtherOccurrences(event),
    listRailCategories(),
  ]);
  // Other dates of this event are listed under "Inne terminy", not as related events.
  const eventGroup = occurrenceGroupKey(event);
  const relatedEvents = nearby.events.filter((item) => item.id !== event.id && occurrenceGroupKey(item) !== eventGroup).slice(0, 3);
  const eventWithDates: EventItem = otherOccurrences.length
    ? { ...event, otherOccurrences: otherOccurrences.slice(0, DETAIL_OCCURRENCES_LIMIT), otherOccurrenceCount: otherOccurrences.length }
    : event;

  return <EventDetailView event={eventWithDates} relatedEvents={relatedEvents} railCategories={railCategories} />;
}

const DETAIL_OCCURRENCES_LIMIT = 24;

/** Other dates are an extra: a failed read must not take the event page down. */
async function loadOtherOccurrences(event: EventItem) {
  try {
    return await listOtherPublicOccurrences(event);
  } catch (error) {
    console.error("[event-page] Failed to load other dates", error);
    return [];
  }
}
