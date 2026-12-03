import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import EventCard from "@/components/EventCard";
import WideRail from "@/components/WideRail";
import { listRailCategories } from "@/lib/category-popularity";
import { DiscoveryView } from "@/components/DiscoveryAnalytics";
import DiscoveryThemeMap from "@/components/DiscoveryThemeMap";
import { addDaysToDateKey, formatPolishDate, getDateKeyInAppTimeZone, toAppDate } from "@/lib/date-format";
import { hasLocationCoordinates } from "@/lib/event-search";
import { serializeJsonLd } from "@/lib/json-ld";
import { listingMetadata } from "@/lib/listing-metadata";
import { cityTimeListingSeo } from "@/lib/listing-seo";
import {
  discoveryRegionForCity, discoveryThemePath, getDiscoveryThemeData, themeSupportedInPlace, type DiscoveryPlace,
} from "@/lib/discovery-theme-events";
import { discoveryWindowLabel } from "@/lib/discovery-theme-rules";
import { DISCOVERY_NEARBY_RADIUS_KM, DISCOVERY_THEMES, findDiscoveryTheme, type DiscoveryTheme } from "@/lib/discovery-themes";
import { appendPublicFilters, eventPath } from "@/lib/slugs";
import "@/app/seasonal.css";
import "@/app/discovery-themes.css";

const SITE_URL = "https://mapaimprez.pl";

type Props = { place: DiscoveryPlace; theme: DiscoveryTheme; page: number };

export async function discoveryThemeMetadata({ place, theme, page }: Props): Promise<Metadata> {
  const { indexable, now, window } = await getDiscoveryThemeData(place, theme, page);
  const name = theme.heading(place.inPlace);
  const base = place.kind === "city" && (theme.slug === "dzis" || theme.slug === "weekend")
    ? cityTimeListingSeo(place.label, theme.slug, now)
    : { title: `${name} | MapaImprez`, description: `${name} ${theme.description}` };
  const title = theme.period !== "rolling" && theme.slug !== "dzis" && theme.slug !== "weekend"
    ? `${name} ${discoveryWindowLabel(window)} | MapaImprez`
    : base.title;
  return listingMetadata({
    ...base,
    title: page > 1 ? `${title} – strona ${page}` : title,
    alternates: { canonical: discoveryThemePath(place, theme) },
    robots: indexable ? undefined : { index: false, follow: true },
  });
}

export default async function DiscoveryThemePage({ place, theme, page }: Props) {
  const [{ total, events, pageCount, now, window, matches }, railCategories] = await Promise.all([getDiscoveryThemeData(place, theme, page), listRailCategories()]);
  if (page > pageCount) notFound();
  const path = discoveryThemePath(place, theme);
  const placePath = place.kind === "city" ? `/${encodeURIComponent(place.slug)}` : null;
  const location = place.kind === "city" ? place.location : undefined;
  const nearbyWithoutCentre = theme.rule.kind === "nearby" && !hasLocationCoordinates(location);
  const name = theme.heading(place.inPlace);
  const region = location ? discoveryRegionForCity(location) : undefined;
  const regionalTheme = (theme.rule.kind === "nearby" ? findDiscoveryTheme("weekend") : theme)!;
  const wizardPath = `/co-dzis-robimy${place.kind === "city" ? `?miasto=${encodeURIComponent(place.slug)}` : ""}`;

  const related = DISCOVERY_THEMES.filter((other) => other.slug !== theme.slug && themeSupportedInPlace(place, other) &&
    ((matches.get(other.slug)?.events.length ?? 0) > 0 || ["dzis", "jutro", "weekend"].includes(other.slug))).slice(0, 7);

  const groups = new Map<string, typeof events>();
  const firstDay = Math.max(now.getTime(), window.start.getTime());
  for (const item of events) {
    const day = getDateKeyInAppTimeZone(new Date(Math.max(firstDay, toAppDate(item.event.start_at).getTime())));
    const group = groups.get(day) ?? [];
    group.push(item);
    groups.set(day, group);
  }

  const breadcrumbs = [
    { name: "MapaImprez.pl", path: "/" },
    ...(placePath ? [{ name: place.label, path: placePath }] : []),
    { name: placePath ? theme.label : name, path },
  ];
  const jsonLd = [
    {
      "@context": "https://schema.org", "@type": "CollectionPage", name, description: theme.description, url: `${SITE_URL}${path}`,
      ...(events.length ? { mainEntity: {
        "@type": "ItemList",
        numberOfItems: events.length,
        itemListElement: events.map(({ event }, index) => ({
          "@type": "ListItem", name: event.title, position: index + 1, url: `${SITE_URL}${eventPath(event)}`,
        })),
      } } : {}),
    },
    {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: breadcrumbs.map((crumb, index) => ({
        "@type": "ListItem", position: index + 1, name: crumb.name, item: `${SITE_URL}${crumb.path}`,
      })),
    },
  ];
  const markers = events.filter(({ event }) => hasLocationCoordinates(event)).map(({ event }) => ({
    id: event.id, title: event.title, slug: event.slug, startDate: event.startDate, address: event.address,
    city: event.city, citySlug: event.citySlug, latitude: event.latitude, longitude: event.longitude,
    category: event.category, categorySlug: event.categorySlug, categoryColor: event.categoryColor, categoryIcon: event.categoryRelation?.icon ?? null,
  }));
  const browseFilters = placePath && editFiltersPath(placePath, theme, window);

  return (
    <main className="homePage seasonalPage discoveryThemePage">
      <WideRail categories={railCategories} />
      <DiscoveryView action="discovery_theme_view" city={place.slug} intent={theme.slug} noResults={total === 0} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: serializeJsonLd(jsonLd) }} />
      <nav className="seasonalBreadcrumbs" aria-label="Ścieżka nawigacji">
        {breadcrumbs.slice(0, -1).map((crumb) => <span key={crumb.path}><Link href={crumb.path} prefetch={false}>{crumb.name}</Link> <span aria-hidden="true">›</span></span>)}
        <span aria-current="page">{breadcrumbs.at(-1)?.name}</span>
      </nav>

      <header className="seasonalHero">
        <h1>{name}</h1>
        <p>{discoveryWindowLabel(window)}</p>
        <p>{theme.description}</p>
        <div className="themeActions">
          <Link className="seasonalCityChip themeWizardLink" href={wizardPath}>Co dziś robimy?</Link>
          {browseFilters && <Link className="seasonalCityChip" href={browseFilters} prefetch={false}>Zmień filtry</Link>}
        </div>
      </header>

      <DiscoveryThemeMap events={markers} location={hasLocationCoordinates(location) ? location : undefined} placeSlug={place.slug} intent={theme.slug} />

      {events.length === 0 && <div className="seasonalEmpty themeEmpty">
        <p>{nearbyWithoutCentre ? "Brakuje współrzędnych centrum tej miejscowości. Możesz przeglądać wydarzenia w mieście lub wpisać inne miejsce w kreatorze." : "W tym terminie nie ma wydarzeń spełniających te kryteria. Wybierz inny termin albo rozszerz poszukiwania w kreatorze."}</p>
        {placePath && <Link href={placePath} prefetch={false}>Zobacz wydarzenia {place.inPlace}</Link>}
      </div>}

      {groups.size > 1 && <nav className="seasonalCities" aria-label="Wybierz dzień">
        {[...groups].map(([key, group]) => <a key={key} href={`#dzien-${key}`} className="seasonalCityChip">
          {formatPolishDate(key, { day: "numeric", month: "long" })} <span>{group.length}</span>
        </a>)}
      </nav>}

      {[...groups].map(([key, group]) => <section key={key} id={`dzien-${key}`} className="seasonalCitySection" aria-labelledby={`naglowek-${key}`}>
        <div className="seasonalCityHeader"><h2 id={`naglowek-${key}`}>{formatPolishDate(key, { weekday: "long", day: "numeric", month: "long" })}</h2></div>
        <div className="eventsList">{group.map(({ event, distance }) =>
          <EventCard key={event.id} event={event} distanceKm={distance} listing discovery={{ surface: "theme", city: place.slug, intent: theme.slug }} />
        )}</div>
      </section>)}

      {pageCount > 1 && <nav className="themePagination" aria-label="Strony wydarzeń">
        {page > 1 && <Link className="seasonalCityChip" href={page === 2 ? path : `${path}?strona=${page - 1}`} prefetch={false} rel="nofollow">Poprzednia</Link>}
        <span>Strona {page} z {pageCount}</span>
        {page < pageCount && <Link className="seasonalCityChip" href={`${path}?strona=${page + 1}`} prefetch={false} rel="nofollow">Następna</Link>}
      </nav>}

      <section className="seasonalRelated" aria-labelledby="theme-related-title">
        <h2 id="theme-related-title">Zobacz też</h2>
        <ul>
          {related.map((item) => <li key={item.slug}><Link href={discoveryThemePath(place, item)} prefetch={false}>{item.label}</Link></li>)}
          {placePath && <li><Link href={placePath} prefetch={false}>Wszystkie wydarzenia {place.inPlace}</Link></li>}
          {region && <li><Link href={discoveryThemePath(region, regionalTheme)} prefetch={false}>{regionalTheme.label} {region.inPlace}</Link></li>}
        </ul>
      </section>
    </main>
  );
}

function editFiltersPath(cityPath: string, theme: DiscoveryTheme, window: { start: Date; end: Date }) {
  if (theme.rule.kind !== "dates" && theme.rule.kind !== "budget" && theme.rule.kind !== "nearby") return null;
  if (theme.period === "today" || theme.period === "tomorrow" || theme.period === "weekend") {
    return appendPublicFilters(cityPath, { dateFilter: theme.period });
  }
  const start = getDateKeyInAppTimeZone(window.start);
  const end = addDaysToDateKey(getDateKeyInAppTimeZone(window.end), -1);
  const { rule } = theme;
  return appendPublicFilters(cityPath, {
    dateFilter: "custom", customDate: `${start}/${end}`,
    ...(rule.kind === "budget" ? { priceMode: rule.max === 0 ? "free" : "max", maxPrice: rule.max } : {}),
    ...(rule.kind === "nearby" ? { radiusKm: DISCOVERY_NEARBY_RADIUS_KM } : {}),
  });
}
