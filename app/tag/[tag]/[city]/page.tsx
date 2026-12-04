import type { Metadata } from "next";
import { notFound, permanentRedirect, redirect } from "next/navigation";
import TagListingPage, { isTagIndexable } from "@/components/TagListingPage";
import { getPublicTagBySlug, resolveCityLocation, type KnownLocation } from "@/lib/events";
import { formatHashtag, tagPath } from "@/lib/event-tags";
import { hasLocationCoordinates } from "@/lib/event-search";
import { parsePublicFilterParams } from "@/lib/filters";
import { listingMetadata } from "@/lib/listing-metadata";
import { normalizeCitySearchFilters, publicSearchOptionsFromParams } from "@/lib/public-search-params";
import { appendPublicFilters, formatInCity, toSlug } from "@/lib/slugs";

type Params = { tag: string; city: string };
type SearchParams = Record<string, string | string[] | undefined>;
export const dynamic = "force-dynamic";

const DATE_SEGMENTS = { dzis: "today", weekend: "weekend", "ten-tydzien": "week" } as const;

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const { tag: tagSlug, city: citySlug } = await params;
  const tag = await getPublicTagBySlug(tagSlug);
  if (!tag) return {};
  const hashtag = formatHashtag(tag.name);
  if (citySlug === "lokalizacja") {
    return listingMetadata({
      title: `${hashtag} w okolicy | MapaImprez`,
      description: `Wydarzenia oznaczone ${hashtag} w pobliżu wybranego punktu.`,
      robots: { index: false, follow: false }
    });
  }
  const city = await resolveCityLocation(citySlug);
  if (!city) return {};
  const inCity = formatInCity(city.label);
  return listingMetadata({
    title: `${hashtag} ${inCity} | MapaImprez`,
    description: `Nadchodzące wydarzenia oznaczone ${hashtag} ${inCity}. Filtruj po dacie, odległości i cenie.`,
    alternates: { canonical: tagPath(tag.slug, city.slug ?? toSlug(city.label)) },
    ...(await isTagIndexable(tag) ? {} : { robots: { index: false, follow: true } })
  });
}

export default async function TagCityPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<SearchParams> }) {
  const { tag: tagSlug, city: citySlug } = await params;
  const rawSearchParams = await searchParams;
  const tag = await getPublicTagBySlug(tagSlug);
  if (!tag) notFound();
  const requested = parsePublicFilterParams(rawSearchParams);

  // /tag/<tag>/dzis → /tag/<tag>?kiedy=today (the same rule as category pages).
  if (citySlug in DATE_SEGMENTS) {
    redirect(appendPublicFilters(tagPath(tag.slug), {
      ...requested, dateFilter: DATE_SEGMENTS[citySlug as keyof typeof DATE_SEGMENTS], customDate: undefined
    }));
  }

  // /tag/<tag>/lokalizacja?lat=…&lng=…&radius=… (built by the search controls for a point).
  if (citySlug === "lokalizacja") {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(rawSearchParams)) {
      const first = Array.isArray(value) ? value[0] : value;
      if (first != null) query.set(key, first);
    }
    let point: ReturnType<typeof publicSearchOptionsFromParams> | null = null;
    try {
      point = publicSearchOptionsFromParams(query);
    } catch {
      // An invalid point returns to the tag without a radius.
    }
    if (!point || !hasLocationCoordinates(point.location)) {
      redirect(appendPublicFilters(tagPath(tag.slug), { ...requested, radiusKm: undefined, sortBy: "date" }));
    }
    const location: KnownLocation = { label: "Wybrana lokalizacja", aliases: [], ...point.location };
    return <TagListingPage tag={tag} filters={requested} location={location} pointRadiusKm={point.radiusKm ?? 30} />;
  }

  const city = await resolveCityLocation(citySlug);
  if (!city) notFound();
  const normalizedCitySlug = city.slug ?? toSlug(city.label);
  const filters = normalizeCitySearchFilters(requested, city);
  if (tagSlug !== tag.slug || citySlug !== normalizedCitySlug) {
    permanentRedirect(appendPublicFilters(tagPath(tag.slug, normalizedCitySlug), filters));
  }
  return <TagListingPage tag={tag} filters={filters} location={{ ...city, slug: normalizedCitySlug }} />;
}
