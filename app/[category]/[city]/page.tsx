import { listPublicCategories } from "@/lib/category-popularity";
import { initialCategoryButtonCounts } from "@/lib/public-category-counts";
import { listingMetadata } from "@/lib/listing-metadata";
import { cityTimeListingSeo } from "@/lib/listing-seo";
import { redirectLegacyCategoryPath, redirectLowercasePath, redirectRetiredCategoryPath } from "@/lib/canonical-path";
import { serializeJsonLd } from "@/lib/json-ld";
import type { Metadata } from "next";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import HomePage from "@/components/HomePage";
import DiscoveryThemePage, { discoveryThemeMetadata } from "@/components/DiscoveryThemePage";
import {
  getCategoryBySlugFromDb,
  listPublicCategoryCityRoutes,
  resolveCityLocation,
  getActiveCityLocations,
  searchPublicEvents,
  type KnownLocation,
} from "@/lib/events";
import { appendPublicFilters, buildSearchUrl, toPluralCategorySlug, toPluralCategoryName, formatInCity, toSlug } from "@/lib/slugs";
import { searchAddress } from "@/lib/geocoding";
import { parsePublicFilterParams } from "@/lib/filters";
import { normalizeCitySearchFilters, publicSearchOptionsFromParams } from "@/lib/public-search-params";
import { hasLocationCoordinates } from "@/lib/event-search";
import { findDiscoveryTheme } from "@/lib/discovery-themes";
import { discoveryPageNumber, discoveryThemePath, getDiscoveryPlace, themeSupportedInPlace } from "@/lib/discovery-theme-events";

type Params = { category: string; city: string };
type SearchParams = {
  lat?: string;
  lng?: string;
  radius?: string;
} & Record<string, string | string[] | undefined>;

export const dynamic = "force-dynamic";

const dateFilterMap = {
  "dzis": "today",
  "weekend": "weekend",
  "ten-tydzien": "week",
} as const;

function hasLegacyThemeFilters(slug: string, filters: ReturnType<typeof parsePublicFilterParams>) {
  return (slug === "dzis" || slug === "weekend") && Object.keys(filters).length > 0;
}

function redirectDiscoveryPath(path: string, params: SearchParams): never {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    for (const item of Array.isArray(value) ? value : value == null ? [] : [value]) query.append(key, item);
  }
  permanentRedirect(`${path}${query.size ? `?${query}` : ""}`);
}

export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<SearchParams>;
}): Promise<Metadata> {
  const { category: categorySlug, city: citySlug } = await params;

  // Handle /{category}/lokalizacja?lat=...&lng=...
  if (citySlug === "lokalizacja") {
    const category = await getCategoryBySlugFromDb(categorySlug);
    if (!category) return {};
    const pluralName = toPluralCategoryName(category.name);
    return listingMetadata({
      title: `${pluralName} w okolicy | MapaImprez`,
      description: `Odkryj wydarzenia z kategorii ${pluralName} w pobliżu wybranego punktu.`,
      robots: { index: false, follow: false },
    });
  }

  // 1. Try category + city
  const category = await getCategoryBySlugFromDb(categorySlug);
  if (category) {
    const cityLocation = await resolveCityLocation(citySlug);
    if (!cityLocation) return {};

    const pluralCategory = toPluralCategoryName(category.name);
    const locationText = formatInCity(cityLocation.label);
    return listingMetadata({
      title: `${pluralCategory} ${locationText} | MapaImprez`,
      description: `Nadchodzące wydarzenia z kategorii ${pluralCategory} ${locationText}. Filtruj po dacie, odległości i cenie.`,
      alternates: {
        canonical: `/${toPluralCategorySlug(category.slug)}/${cityLocation.slug ?? toSlug(cityLocation.label)}`
      }
    });
  }

  // Recognized discovery intents share the existing city/time dispatcher.
  const theme = findDiscoveryTheme(citySlug);
  const place = theme ? await getDiscoveryPlace(categorySlug) : null;
  if (theme && place && themeSupportedInPlace(place, theme)) {
    const query = await searchParams;
    if (place.kind === "city" && hasLegacyThemeFilters(theme.slug, parsePublicFilterParams(query))) {
      return listingMetadata({
        ...cityTimeListingSeo(place.label, theme.slug as "dzis" | "weekend"),
        alternates: { canonical: discoveryThemePath(place, theme) },
        robots: { index: false, follow: true },
      });
    }
    return discoveryThemeMetadata({ place, theme, page: discoveryPageNumber(query.strona) });
  }

  // Older city/date aliases and filters keep the original search workspace.
  const cityLocation = theme ? (place?.kind === "city" ? place.location : null) : await resolveCityLocation(categorySlug);
  if (cityLocation) {
    const isTimeKeyword = citySlug === "dzis" || citySlug === "weekend" || citySlug === "ten-tydzien";
    if (!isTimeKeyword) return {};

    return listingMetadata({
      ...cityTimeListingSeo(cityLocation.label, citySlug),
      alternates: {
        canonical: `/${cityLocation.slug ?? toSlug(cityLocation.label)}/${citySlug}`
      }
    });
  }

  return {};
}

export default async function CategoryCityPage({
  params,
  searchParams,
}: {
  params: Promise<Params>;
  searchParams: Promise<SearchParams>;
}) {
  const { category: categorySlug, city: citySlug } = await params;
  const resolvedSearchParams = await searchParams;
  redirectLowercasePath([categorySlug, citySlug], resolvedSearchParams);
  await redirectRetiredCategoryPath([categorySlug, citySlug], resolvedSearchParams);
  const requestedFilters = parsePublicFilterParams(resolvedSearchParams);

  // Handle /{category}/lokalizacja?lat=...&lng=...&radius=...
  if (citySlug === "lokalizacja") {
    const category = await getCategoryBySlugFromDb(categorySlug);
    if (!category) {
      redirectLegacyCategoryPath([categorySlug, citySlug], resolvedSearchParams);
      notFound();
    }

    const pluralCategorySlug = toPluralCategorySlug(category.slug);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(resolvedSearchParams)) {
      const first = Array.isArray(value) ? value[0] : value;
      if (first != null) query.set(key, first);
    }
    let pointOptions: ReturnType<typeof publicSearchOptionsFromParams> | null = null;
    try {
      pointOptions = publicSearchOptionsFromParams(query);
    } catch {
      // Invalid points return to the category without a radius or distance sort.
    }
    const point = pointOptions?.location;
    if (!hasLocationCoordinates(point)) {
      redirect(appendPublicFilters(`/${pluralCategorySlug}`, { ...requestedFilters, radiusKm: undefined, sortBy: "date" }));
    }
    const radius = pointOptions?.radiusKm ?? 30;
    const initialFilters = { ...requestedFilters, radiusKm: radius };
    if (categorySlug !== pluralCategorySlug) {
      redirect(buildSearchUrl({
        ...initialFilters,
        categorySlug: pluralCategorySlug,
        geoLocation: { lat: point.latitude, lng: point.longitude, radius }
      }));
    }

    const geoLocation: KnownLocation = {
      label: "Wybrana lokalizacja",
      aliases: [],
      latitude: point.latitude,
      longitude: point.longitude,
    };

    const searchOptions = {
      categoryId: category.id,
      location: geoLocation,
      radiusKm: radius,
      dateFilter: initialFilters.dateFilter ?? "all",
      customDate: initialFilters.customDate,
      query: initialFilters.query,
      priceMode: initialFilters.priceMode ?? "all",
      maxPrice: initialFilters.maxPrice,
      sortBy: initialFilters.sortBy
    };
    const [eventSearch, categoryRows, activeCityLocations, initialCategoryCounts] = await Promise.all([
      searchPublicEvents(searchOptions),
      listPublicCategories(),
      getActiveCityLocations(),
      initialCategoryButtonCounts(searchOptions)
    ]);

    return (
      <HomePage
        initialEvents={eventSearch.events}
        initialEventSearch={eventSearch}
        initialCategory={category.name}
        initialLocation={geoLocation}
        categoryOptions={categoryRows}
        initialCategoryCounts={initialCategoryCounts}
        initialFilters={initialFilters}
        activeCityLocations={activeCityLocations}
        availableCategoryCityRoutes={[]}
      />
    );
  }

  // 1. Try category + city
  const category = await getCategoryBySlugFromDb(categorySlug);
  if (category) {
    const pluralCategorySlug = toPluralCategorySlug(category.slug);
    if (citySlug in dateFilterMap) {
      redirect(appendPublicFilters(`/${pluralCategorySlug}`, {
        ...requestedFilters, dateFilter: dateFilterMap[citySlug as keyof typeof dateFilterMap], customDate: undefined
      }));
    }

    const cityLocation = await resolveCityLocation(citySlug);
    if (!cityLocation) {
      // Try to geocode the citySlug as a fallback
      let geocoded: Awaited<ReturnType<typeof searchAddress>> = [];
      try {
        const query = citySlug.replace(/-/g, " ");
        geocoded = await searchAddress(query);
      } catch (err) {
        console.error("Failed to geocode fallback city:", err);
      }
      const best = geocoded.find(hasLocationCoordinates);
      if (best) {
        redirect(buildSearchUrl({
          ...requestedFilters,
          categorySlug: pluralCategorySlug,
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
      redirect(appendPublicFilters(`/${pluralCategorySlug}/${normalizedCitySlug}`, initialFilters));
    }

    const searchOptions = {
      categoryId: category.id,
      citySlug: normalizedCitySlug,
      radiusKm: initialFilters.radiusKm,
      dateFilter: initialFilters.dateFilter ?? "all",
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
              name: `${category.name} ${formatInCity(cityLocation.label)} - wydarzenia`,
              description: `Wszystkie wydarzenia z kategorii ${category.name} ${formatInCity(cityLocation.label)} na MapaImprez.pl.`,
              url: `https://mapaimprez.pl/${category.slug}/${citySlug}`
            })
          }}
      />
        <HomePage
          initialEvents={eventSearch.events}
          initialEventSearch={eventSearch}
          initialCategory={category.name}
          initialLocation={cityLocation}
          categoryOptions={categoryRows}
          initialCategoryCounts={initialCategoryCounts}
          initialFilters={initialFilters}
          activeCityLocations={activeCityLocations}
          availableCategoryCityRoutes={availableCategoryCityRoutes}
        />
      </>
    );
  }

  // Old category slugs (merged or turned into tags), including /dzis, /weekend and /ten-tydzien.
  redirectLegacyCategoryPath([categorySlug, citySlug], resolvedSearchParams);

  const theme = findDiscoveryTheme(citySlug);
  const place = theme ? await getDiscoveryPlace(categorySlug) : null;
  if (theme && place && themeSupportedInPlace(place, theme)) {
    if (categorySlug !== place.slug || citySlug !== theme.slug) {
      redirectDiscoveryPath(discoveryThemePath(place, theme), resolvedSearchParams);
    }
    if (place.kind === "region" || !hasLegacyThemeFilters(theme.slug, requestedFilters)) {
      return <DiscoveryThemePage place={place} theme={theme} page={discoveryPageNumber(resolvedSearchParams.strona)} />;
    }
  }

  // 2. Try city + time keyword
  const cityLocation = theme ? (place?.kind === "city" ? place.location : null) : await resolveCityLocation(categorySlug);
  if (cityLocation) {
    const isTimeKeyword = citySlug === "dzis" || citySlug === "weekend" || citySlug === "ten-tydzien";
    if (!isTimeKeyword) {
      notFound();
    }

    const normalizedCitySlug = cityLocation.slug ?? toSlug(cityLocation.label);
    const initialFilters = normalizeCitySearchFilters(requestedFilters, cityLocation);
    if (categorySlug !== normalizedCitySlug) {
      redirect(appendPublicFilters(`/${normalizedCitySlug}/${citySlug}`, initialFilters));
    }

    const searchOptions = {
      citySlug: normalizedCitySlug,
      radiusKm: initialFilters.radiusKm,
      dateFilter: initialFilters.dateFilter ?? dateFilterMap[citySlug],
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
              name: `Wydarzenia ${formatInCity(cityLocation.label)} - imprezy ${citySlug}`,
              description: `Wydarzenia i imprezy ${formatInCity(cityLocation.label)} zaplanowane na ${citySlug}.`,
              url: `https://mapaimprez.pl/${normalizedCitySlug}/${citySlug}`
            })
          }}
        />
        <HomePage
          initialEvents={eventSearch.events}
          initialEventSearch={eventSearch}
          initialLocation={cityLocation}
          initialDateFilter={dateFilterMap[citySlug]}
          categoryOptions={categoryRows}
          initialCategoryCounts={initialCategoryCounts}
          initialFilters={initialFilters}
          activeCityLocations={activeCityLocations}
          availableCategoryCityRoutes={availableCategoryCityRoutes}
        />
      </>
    );
  } else {
    // Fallback: if categorySlug is not a known city, but citySlug is a time keyword, try geocoding categorySlug
    const isTimeKeyword = citySlug === "dzis" || citySlug === "weekend" || citySlug === "ten-tydzien";
    if (isTimeKeyword) {
      let geocoded: Awaited<ReturnType<typeof searchAddress>> = [];
      try {
        const query = categorySlug.replace(/-/g, " ");
        geocoded = await searchAddress(query);
      } catch (err) {
        console.error("Failed to geocode city+time page fallback:", err);
      }
      const best = geocoded.find(hasLocationCoordinates);
      if (best) {
        redirect(buildSearchUrl({
          ...requestedFilters,
          dateFilter: requestedFilters.dateFilter ?? dateFilterMap[citySlug],
          geoLocation: {
            lat: Math.round(best.latitude * 1000) / 1000,
            lng: Math.round(best.longitude * 1000) / 1000,
            radius: requestedFilters.radiusKm ?? 30
          }
        }));
      }
    }
  }

  // 3. Fallback to 404
  notFound();
}
