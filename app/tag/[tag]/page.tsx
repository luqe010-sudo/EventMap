import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import TagListingPage, { isTagIndexable } from "@/components/TagListingPage";
import { getPublicTagBySlug } from "@/lib/events";
import { formatHashtag, tagPath } from "@/lib/event-tags";
import { parsePublicFilterParams } from "@/lib/filters";
import { listingMetadata } from "@/lib/listing-metadata";
import { appendPublicFilters } from "@/lib/slugs";

type Params = { tag: string };
type SearchParams = Record<string, string | string[] | undefined>;
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<Params> }): Promise<Metadata> {
  const tag = await getPublicTagBySlug((await params).tag);
  if (!tag) return {};
  const hashtag = formatHashtag(tag.name);
  return listingMetadata({
    title: `${hashtag} – wydarzenia w Polsce | MapaImprez`,
    description: `Nadchodzące wydarzenia oznaczone ${hashtag} w Polsce. Filtruj po dacie, mieście i cenie.`,
    alternates: { canonical: tagPath(tag.slug) },
    ...(await isTagIndexable(tag) ? {} : { robots: { index: false, follow: true } })
  });
}

export default async function TagPage({ params, searchParams }: { params: Promise<Params>; searchParams: Promise<SearchParams> }) {
  const { tag: tagSlug } = await params;
  const rawSearchParams = await searchParams;
  const tag = await getPublicTagBySlug(tagSlug);
  if (!tag) notFound();
  const filters = { ...parsePublicFilterParams(rawSearchParams), radiusKm: undefined, sortBy: "date" as const };
  if (tagSlug !== tag.slug) permanentRedirect(appendPublicFilters(tagPath(tag.slug), filters));
  return <TagListingPage tag={tag} filters={filters} />;
}
