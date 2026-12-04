"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { CalendarDays, ChevronDown, Compass, Heart, Map as MapIcon, Sparkles } from "lucide-react";
import { categoryLookColor, CategoryLookIcon, categoryLookLabel, categoryOptionSlug } from "@/components/CategoryLook";
import type { CategoryOption, EventCategory } from "@/lib/events";
import { listSeasons, resolveSeasonEdition } from "@/lib/seasons";
import { useWorkspaceReturnHref } from "@/components/useWorkspaceReturnHref";

/** Left column of the wide desktop layout (≥1024 px). Hidden below 1024 px, where the phone layout applies. */
type WideRailProps = {
  categories?: CategoryOption[];
  /** In the event workspace categories filter the results instead of opening the category page. */
  activeCategory?: EventCategory | "Wszystkie";
  onCategorySelect?: (category: EventCategory | "Wszystkie") => void;
  /** Categories shown before "Więcej"; the rest unfold under it. */
  categoryLimit?: number;
  /** Placeholder rows while the page loads its categories. */
  categoriesLoading?: boolean;
  /** Page-specific sections, shown between the categories and the seasons. */
  children?: ReactNode;
  showSeasons?: boolean;
};

const SEASONS = listSeasons();

export function currentSeasonSlug(now = new Date()) {
  const running = SEASONS.find((season) => {
    const edition = resolveSeasonEdition(season, now);
    return edition.start.getTime() <= now.getTime();
  });
  return (running ?? SEASONS[0]).slug;
}

export default function WideRail({
  categories = [],
  activeCategory,
  onCategorySelect,
  categoryLimit = 6,
  categoriesLoading = false,
  children,
  showSeasons = true
}: WideRailProps) {
  const pathname = usePathname() ?? "/";
  const [mapActive, setMapActive] = useState(false);
  const [seasonSlug, setSeasonSlug] = useState(SEASONS[0].slug);
  const [categoriesExpanded, setCategoriesExpanded] = useState(false);
  // Odkryj and Mapa return to the last filters used there, also from an event page.
  const workspaceHref = useWorkspaceReturnHref();

  useEffect(() => {
    setSeasonSlug(currentSeasonSlug());
    const syncMap = () => setMapActive(/^#mapa(=|$)/.test(window.location.hash));
    syncMap();
    window.addEventListener("hashchange", syncMap);
    window.addEventListener("popstate", syncMap);
    window.addEventListener("eventmap:view-change", syncMap);
    return () => {
      window.removeEventListener("hashchange", syncMap);
      window.removeEventListener("popstate", syncMap);
      window.removeEventListener("eventmap:view-change", syncMap);
    };
  }, [pathname]);

  const onSeasonPage = SEASONS.some((season) => pathname === `/${season.slug}`);
  const items = [
    { key: "discover", href: workspaceHref, label: "Odkryj", icon: <Compass size={22} aria-hidden="true" />, active: pathname === "/" && !mapActive },
    { key: "map", href: `${workspaceHref}#mapa`, label: "Mapa", icon: <MapIcon size={22} aria-hidden="true" />, active: mapActive },
    { key: "wizard", href: "/co-dzis-robimy", label: "Co dziś robimy?", icon: <Sparkles size={22} aria-hidden="true" />, active: pathname.startsWith("/co-dzis-robimy") },
    { key: "saved", href: "/account#saved-events", label: "Zapisane", icon: <Heart size={22} aria-hidden="true" />, active: false },
    { key: "season", href: `/${seasonSlug}`, label: "Na sezon", icon: <CalendarDays size={22} aria-hidden="true" />, active: onSeasonPage }
  ];

  function handleWorkspaceClick(event: React.MouseEvent<HTMLAnchorElement>, key: string) {
    if (key !== "discover" && key !== "map") return;
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (!document.querySelector("[data-event-workspace]")) return;
    event.preventDefault();
    setMapActive(key === "map");
    window.dispatchEvent(new Event(key === "map" ? "eventmap:show-map" : "eventmap:show-discover"));
  }

  const hasMoreCategories = categories.length > categoryLimit + 1;
  const activeIndex = activeCategory ? categories.findIndex((option) => option.name === activeCategory) : -1;
  // The active category stays visible when the list is folded.
  const shownCategories = !hasMoreCategories || categoriesExpanded
    ? categories
    : activeIndex >= categoryLimit
      ? [...categories.slice(0, categoryLimit), categories[activeIndex]]
      : categories.slice(0, categoryLimit);

  return (
    <aside className="wideRail" aria-label="Menu boczne">
      <nav className="wrNav" aria-label="Sekcje serwisu">
        {items.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            className="wrNavItem"
            aria-current={item.active ? "page" : undefined}
            title={item.label}
            scroll={item.key === "map" ? false : undefined}
            onClick={(event) => handleWorkspaceClick(event, item.key)}
          >
            <span className="wrNavIcon">{item.icon}</span>
            <span className="wrLabel">{item.label}</span>
          </Link>
        ))}
      </nav>

      {categoriesLoading ? (
        <section className="wrSection" aria-hidden="true">
          <h2 className="wrHead">Kategorie</h2>
          <ul className="wrList">
            {Array.from({ length: categoryLimit }, (_, index) => (
              <li key={index} className="wrItem wrItemLoading"><span className="wrDot" /><span className="wrItemText" /></li>
            ))}
          </ul>
        </section>
      ) : categories.length ? (
        <section className="wrSection" aria-labelledby="wide-rail-categories">
          <h2 className="wrHead" id="wide-rail-categories">Kategorie</h2>
          <ul className="wrList" id="wide-rail-category-list">
            {shownCategories.map((option) => {
              const style = { "--wr-color": categoryLookColor(option) } as CSSProperties;
              const content = (
                <>
                  <span className="wrDot"><CategoryLookIcon option={option} size={17} /></span>
                  <span className="wrItemText">{categoryLookLabel(option)}</span>
                </>
              );
              if (onCategorySelect) {
                const selected = activeCategory === option.name;
                return (
                  <li key={option.id}>
                    <button type="button" className="wrItem" style={style} aria-pressed={selected} onClick={() => onCategorySelect(selected ? "Wszystkie" : option.name)}>
                      {content}
                    </button>
                  </li>
                );
              }
              return (
                <li key={option.id}>
                  <Link href={`/${categoryOptionSlug(option)}`} className="wrItem" style={style} prefetch={false}>{content}</Link>
                </li>
              );
            })}
          </ul>
          {hasMoreCategories ? (
            <button
              type="button"
              className="wrItem wrMore"
              aria-expanded={categoriesExpanded}
              aria-controls="wide-rail-category-list"
              onClick={() => setCategoriesExpanded((expanded) => !expanded)}
            >
              <span className="wrDot wrDotMore"><ChevronDown size={17} aria-hidden="true" /></span>
              <span className="wrItemText">{categoriesExpanded ? "Mniej" : `Więcej (${categories.length - categoryLimit})`}</span>
            </button>
          ) : null}
        </section>
      ) : null}

      {children}

      {showSeasons ? (
        <section className="wrSection" aria-labelledby="wide-rail-seasons">
          <h2 className="wrHead" id="wide-rail-seasons">Na sezon</h2>
          <ul className="wrList">
            {SEASONS.map((season) => (
              <li key={season.slug}>
                <Link href={`/${season.slug}`} className="wrItem" aria-current={pathname === `/${season.slug}` ? "page" : undefined} prefetch={false}>
                  <span className="wrDot wrDotSeason"><CalendarDays size={17} aria-hidden="true" /></span>
                  <span className="wrItemText">{season.linkLabel}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <footer className="wrFoot">
        <Link href="/regulamin">Regulamin i prywatność</Link>
        <button type="button" onClick={() => window.dispatchEvent(new Event("eventmap:cookie-settings"))}>Ustawienia cookies</button>
        <Link href="/dla-organizatorow">Dla organizatorów</Link>
        <Link href="/promowanie-wydarzen">Promuj wydarzenie</Link>
        <span>© {new Date().getFullYear()} MapaImprez.pl</span>
      </footer>
    </aside>
  );
}

/** Collapsible rail section used by pages for their own filters. */
export function WideRailSection({ title, id, children }: { title: string; id: string; children: ReactNode }) {
  return (
    <section className="wrSection" aria-labelledby={id}>
      <h2 className="wrHead" id={id}>{title}</h2>
      {children}
    </section>
  );
}
