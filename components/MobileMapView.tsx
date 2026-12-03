"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowDownUp, CalendarDays, ChevronDown, ChevronRight, List, LocateFixed, Map, MapPin, Search, SlidersHorizontal } from "lucide-react";
import type { CategoryOption, EventCategory, EventItem, EventMapMarker, KnownLocation } from "@/lib/events";
import type { DateFilter, PriceFilterMode } from "@/lib/filters";
import type { MapViewport } from "./MapLibreMap";
import EventVisual from "./EventVisual";
import EventCardSaveButton from "./EventCardSaveButton";
import PromotedBadge from "./PromotedBadge";
import CategoryIcon from "./CategoryIcon";
import { eventPath, toPluralCategoryName } from "@/lib/slugs";
import { formatPolishDate } from "@/lib/date-format";
import { distanceBetweenCoordinates } from "@/lib/event-search";
import { formatEventCardDate, formatEventCardLocation, formatEventCardPrice } from "@/lib/event-presentation";

const MapLibreMap = dynamic(() => import("@/components/MapLibreMap"), {
  ssr: false,
  loading: () => <div className="mapLoading mobileMapLoading">Ładowanie mapy…</div>
});

const LIST_PAGE_SIZE = 40;
const QUICK_CATEGORY_COUNT = 5;

type AreaSort = "date" | "distance";

type MobileMapViewProps = {
  active: boolean;
  parked?: boolean;
  events: EventMapMarker[];
  markersLoading?: boolean;
  markersError?: string | null;
  onRetryMarkers?: () => void;
  selectedEvent: EventItem | null;
  selectedEventLoading?: boolean;
  selectedEventId: string | null;
  focusedEventId?: string;
  location?: KnownLocation;
  onSelectEvent: (eventId: string) => void;
  onClearSelection: () => void;
  onShowList: () => void;
  onOpenEvent: (eventId: string) => void;
  query?: string;
  onQueryChange?: (value: string) => void;
  onShowFilters?: () => void;
  onUseGPS?: () => void;
  locationStatus?: string;
  dateFilter?: DateFilter;
  onDateFilterChange?: (value: DateFilter) => void;
  priceMode?: PriceFilterMode;
  onPriceModeChange?: (value: PriceFilterMode) => void;
  category?: EventCategory | "Wszystkie";
  categories?: CategoryOption[];
  onCategoryChange?: (value: EventCategory | "Wszystkie") => void;
};

export default function MobileMapView({
  active,
  parked = false,
  events,
  markersLoading = false,
  markersError = null,
  onRetryMarkers,
  selectedEvent,
  selectedEventLoading = false,
  selectedEventId,
  focusedEventId,
  location,
  onSelectEvent,
  onClearSelection,
  onShowList,
  onOpenEvent,
  query = "",
  onQueryChange,
  onShowFilters,
  onUseGPS,
  locationStatus,
  dateFilter = "all",
  onDateFilterChange,
  priceMode = "all",
  onPriceModeChange,
  category = "Wszystkie",
  categories = [],
  onCategoryChange
}: MobileMapViewProps) {
  const [gpsRequested, setGPSRequested] = useState(false);
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const [sheetExpanded, setSheetExpanded] = useState(false);
  const [areaSort, setAreaSort] = useState<AreaSort>("date");
  const [visibleCount, setVisibleCount] = useState(LIST_PAGE_SIZE);
  const viewRef = useRef<HTMLElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const hasPreview = Boolean(selectedEvent || (selectedEventLoading && selectedEventId));
  const [sheetInset, setSheetInset] = useState(hasPreview ? 286 : 232);

  const areaEvents = useMemo(() => {
    const placed = events.filter((event) => event.latitude != null && event.longitude != null);
    const inArea = viewport ? placed.filter((event) => isInViewport(event, viewport)) : placed;
    const origin = viewport?.center;
    const withDistance = inArea.map((event) => ({
      event,
      distanceKm: origin ? distanceBetweenCoordinates(origin, event) : Number.POSITIVE_INFINITY
    }));
    withDistance.sort((first, second) => areaSort === "distance"
      ? first.distanceKm - second.distanceKm
      : Date.parse(first.event.startDate) - Date.parse(second.event.startDate));
    return withDistance;
  }, [areaSort, events, viewport]);

  // A new area or new filters start the list from the top.
  useEffect(() => {
    setVisibleCount(LIST_PAGE_SIZE);
    listRef.current?.scrollTo({ top: 0, left: 0 });
  }, [viewport, events, areaSort]);

  // Keep the map framed above the collapsed sheet or the event preview, including safe areas.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !active) return;
    const phone = window.matchMedia("(max-width: 760px)");
    // A bottom inset taller than the map would make every country fit fail and leave the world view.
    const setClampedInset = (inset: number) => setSheetInset(clamp(Math.round(inset), 0, Math.round(view.clientHeight * .62)));
    const measure = () => {
      if (!phone.matches) {
        setSheetInset(0);
        return;
      }
      const preview = previewRef.current;
      if (preview) {
        setClampedInset(view.clientHeight - preview.offsetTop + 6);
        return;
      }
      const sheet = sheetRef.current;
      // An expanded list covers most of the map; the map keeps the framing of the collapsed sheet.
      if (sheet && !sheet.classList.contains("mapWsSheetExpanded")) {
        setClampedInset(view.clientHeight - sheet.offsetTop + 6);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    if (previewRef.current) observer.observe(previewRef.current);
    if (sheetRef.current) observer.observe(sheetRef.current);
    phone.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      phone.removeEventListener("change", measure);
    };
  }, [active, hasPreview, selectedEvent, sheetExpanded]);

  const selectFromList = useCallback((eventId: string) => {
    setSheetExpanded(false);
    onSelectEvent(eventId);
  }, [onSelectEvent]);

  function openPreviewEvent(click: MouseEvent<HTMLAnchorElement>, eventId: string) {
    // Phones open the event inside the workspace; wide screens follow the link to the event page.
    if (!window.matchMedia("(max-width: 760px)").matches || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    click.preventDefault();
    onOpenEvent(eventId);
  }

  const quickCategories = categories.slice(0, QUICK_CATEGORY_COUNT);
  const activeCategoryOutsideQuick = category !== "Wszystkie" && !quickCategories.some((option) => option.name === category);
  const summary = [
    category !== "Wszystkie" ? toPluralCategoryName(category) : null,
    dateFilter !== "all" ? DATE_LABELS[dateFilter] : null,
    priceMode === "free" ? "Bezpłatne" : priceMode === "max" ? "Do wybranej ceny" : null,
    areaSort === "distance" ? "najbliżej środka mapy" : "według terminu"
  ].filter(Boolean).join(" · ");
  const shownEvents = areaEvents.slice(0, visibleCount);

  return (
    <section
      ref={viewRef}
      id="mobile-map-view"
      className={`mobileMapView mapWorkspace ${active ? "mobileMapViewActive" : ""} ${parked ? "mobileMapViewParked" : ""}`}
      aria-label="Mapa wydarzeń"
      aria-hidden={!active}
      inert={!active}
      tabIndex={-1}
    >
      <h1 className="srOnly">Mapa wydarzeń</h1>
      <div className="mapWsTop">
        <div className="mapWsSearch">
          <Search size={20} aria-hidden="true" />
          <input type="search" aria-label="Szukaj na mapie" placeholder="Szukaj na mapie, np. „jarmark”, „koncert”…" value={query} onChange={(event) => onQueryChange?.(event.target.value)} />
          {onShowFilters ? <button type="button" onClick={onShowFilters} aria-label="Wszystkie filtry"><SlidersHorizontal size={20} aria-hidden="true" /></button> : null}
        </div>
        <div className="mapWsChips" role="group" aria-label="Szybkie filtry mapy">
          {onDateFilterChange ? (
            <>
              <button type="button" aria-pressed={dateFilter === "today"} onClick={() => onDateFilterChange(dateFilter === "today" ? "all" : "today")}>Dziś</button>
              <button type="button" aria-pressed={dateFilter === "weekend"} onClick={() => onDateFilterChange(dateFilter === "weekend" ? "all" : "weekend")}>Ten weekend</button>
            </>
          ) : null}
          {onPriceModeChange ? (
            <button type="button" aria-pressed={priceMode === "free"} onClick={() => onPriceModeChange(priceMode === "free" ? "all" : "free")}>Bezpłatne</button>
          ) : null}
          {onCategoryChange ? (
            <>
              {activeCategoryOutsideQuick ? (
                <button type="button" aria-pressed onClick={() => onCategoryChange("Wszystkie")}>{toPluralCategoryName(category)}</button>
              ) : null}
              {quickCategories.map((option) => {
                const selected = category === option.name;
                return (
                  <button key={option.id} type="button" aria-pressed={selected} onClick={() => onCategoryChange(selected ? "Wszystkie" : option.name)} style={{ "--chip-color": option.color || "var(--brand)" } as CSSProperties}>
                    <CategoryIcon iconName={option.icon} size={16} />
                    {toPluralCategoryName(option.name)}
                  </button>
                );
              })}
            </>
          ) : null}
        </div>
      </div>

      <div className="mapWsCanvas">
        <MapLibreMap
          events={events}
          selectedEventId={selectedEventId ?? undefined}
          focusedEventId={focusedEventId}
          location={location}
          onSelectEvent={onSelectEvent}
          showEventPopup={false}
          isVisible={active || parked}
          discoveryTheme
          controlsOnRight
          bottomInset={sheetInset}
          onViewportChange={setViewport}
        />
        {onUseGPS ? (
          <button type="button" className="mobileMapLocate" aria-label="Użyj mojej lokalizacji" onClick={() => {
            setGPSRequested(true);
            onUseGPS();
          }}><LocateFixed size={22} aria-hidden="true" /></button>
        ) : null}
        {gpsRequested && locationStatus ? <span className="srOnly" role="status">{locationStatus}</span> : null}

        {!markersLoading && events.length === 0 ? (
          <div className="mobileMapEmpty">
            <Map size={28} aria-hidden="true" />
            <strong>{markersError ? "Nie udało się wczytać punktów" : "Brak wydarzeń na mapie"}</strong>
            <p>{markersError ? "Sprawdź połączenie i spróbuj ponownie." : "Zmień filtry albo wróć do listy."}</p>
            <button type="button" onClick={markersError ? onRetryMarkers : onShowList}>
              <List size={17} aria-hidden="true" />
              {markersError ? "Spróbuj ponownie" : "Wróć do listy"}
            </button>
          </div>
        ) : null}

        {selectedEventLoading && selectedEventId ? (
          <article ref={previewRef} className="mobileMapPreview mobileMapPreviewLoading" aria-label="Ładowanie wydarzenia">
            <div className="mobileMapPreviewBody">
              <span className="mobileMapPreviewCategory">Ładowanie</span>
              <h2>Pobieram wydarzenie…</h2>
            </div>
          </article>
        ) : selectedEvent ? (
          <article ref={previewRef} className="mobileMapPreview" data-category={selectedEvent.categorySlug} aria-label={`Wybrane wydarzenie: ${selectedEvent.title}`} style={{ "--rail-category": selectedEvent.categoryColor || "var(--brand)" } as CSSProperties}>
            <button
              type="button"
              className="mobileMapPreviewClose"
              onClick={onClearSelection}
              aria-label="Zamknij podgląd wydarzenia"
            >
              <span aria-hidden="true" />
            </button>
            <EventCardSaveButton eventId={selectedEvent.id} returnTo={eventPath(selectedEvent)} className="mobileMapPreviewSave" iconSize={23} />
            <EventVisual event={selectedEvent} variant="compact" />
            <div className="mobileMapPreviewBody">
              <div className="mobileMapPreviewBadges">
                <span className="mobileMapPreviewCategory"><CategoryIcon iconName={selectedEvent.categoryRelation?.icon ?? "CalendarDays"} size={14} />{selectedEvent.category}</span>
                {selectedEvent.isFeatured ? <PromotedBadge /> : null}
              </div>
              <h2>{selectedEvent.title}</h2>
              <div className="mobileMapPreviewMeta">
                <span>
                  <CalendarDays size={16} aria-hidden="true" />
                  {formatEventCardDate(selectedEvent)}
                </span>
                <span>
                  <MapPin size={16} aria-hidden="true" />
                  {formatEventCardLocation(selectedEvent)}
                </span>
              </div>
              <div className="mobileMapPreviewFooter">
                <strong>{formatEventCardPrice(selectedEvent)}</strong>
                <Link href={eventPath(selectedEvent)} prefetch={false} onClick={(click) => openPreviewEvent(click, selectedEvent.id)}>Zobacz szczegóły<ChevronRight size={17} aria-hidden="true" /></Link>
              </div>
            </div>
          </article>
        ) : null}
      </div>

      <section
        ref={sheetRef}
        className={`mapWsSheet ${sheetExpanded ? "mapWsSheetExpanded" : ""}`}
        aria-labelledby="map-area-title"
      >
        <button type="button" className="mapWsHandle" onClick={() => setSheetExpanded((expanded) => !expanded)} aria-label={sheetExpanded ? "Zwiń listę" : "Rozwiń listę"} aria-expanded={sheetExpanded} />
        <div className="mapWsSheetHeader">
          <div className="mapWsSheetTitle" aria-live="polite">
            <h2 id="map-area-title">
              {markersLoading ? "Odświeżam wydarzenia…" : markersError ? "Punkty niedostępne" : `${formatEventCount(areaEvents.length)} w tym obszarze`}
            </h2>
            <span>{summary}</span>
          </div>
          <div className="mapWsSheetActions">
            <button type="button" className="mapWsSort" onClick={() => setAreaSort((sort) => sort === "date" ? "distance" : "date")} aria-label={areaSort === "date" ? "Sortuj według odległości od środka mapy" : "Sortuj według terminu"}>
              <ArrowDownUp size={16} aria-hidden="true" />
              <span>{areaSort === "date" ? "Termin" : "Najbliżej"}</span>
            </button>
            <button type="button" className="mapWsToggle" onClick={() => setSheetExpanded((expanded) => !expanded)} aria-expanded={sheetExpanded}>
              {sheetExpanded ? <ChevronDown size={16} aria-hidden="true" /> : <List size={16} aria-hidden="true" />}
              {sheetExpanded ? "Zwiń" : "Lista"}
            </button>
          </div>
        </div>
        {!markersLoading && events.length > 0 && areaEvents.length === 0 ? (
          <p className="mapWsAreaEmpty">W tym miejscu mapy nie ma wydarzeń. Oddal mapę albo przesuń ją w inne miejsce.</p>
        ) : (
          <div className="mapWsList" ref={listRef}>
            <ul>
              {shownEvents.map(({ event, distanceKm }) => (
                <li key={event.id}>
                  <button
                    type="button"
                    className={`mapWsItem ${event.id === selectedEventId ? "mapWsItemSelected" : ""}`}
                    onClick={() => selectFromList(event.id)}
                    style={{ "--item-color": event.categoryColor || "var(--brand)" } as CSSProperties}
                  >
                    <span className="mapWsItemIcon" aria-hidden="true">
                      <CategoryIcon iconName={event.categoryIcon ?? "CalendarDays"} size={24} />
                    </span>
                    <span className="mapWsItemText">
                      <span className="mapWsItemMeta">
                        <span className="mapWsItemCategory">{event.category}</span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={event.startDate}>{formatMarkerDate(event.startDate)}</time>
                      </span>
                      <strong>{event.title}</strong>
                      <span className="mapWsItemPlace">
                        {[event.city, venueName(event)].filter(Boolean).join(" · ")}
                        {Number.isFinite(distanceKm) && areaSort === "distance" ? ` · ${formatDistance(distanceKm)}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {areaEvents.length > shownEvents.length ? (
              <button type="button" className="mapWsMore" onClick={() => setVisibleCount((count) => count + LIST_PAGE_SIZE)}>
                Pokaż kolejne ({areaEvents.length - shownEvents.length})
              </button>
            ) : null}
          </div>
        )}
      </section>
    </section>
  );
}

const DATE_LABELS: Record<DateFilter, string> = {
  today: "Dziś",
  tomorrow: "Jutro",
  weekend: "Ten weekend",
  week: "Ten tydzień",
  custom: "Wybrany termin",
  all: "Wszystkie terminy"
};

function isInViewport(event: EventMapMarker, viewport: MapViewport) {
  const { latitude, longitude } = event;
  if (latitude == null || longitude == null) return false;
  if (latitude < viewport.south || latitude > viewport.north) return false;
  return viewport.west <= viewport.east
    ? longitude >= viewport.west && longitude <= viewport.east
    : longitude >= viewport.west || longitude <= viewport.east;
}

function venueName(event: EventMapMarker) {
  const venue = event.address.split(",")[0]?.trim() ?? "";
  return venue && venue.toLocaleLowerCase("pl-PL") !== event.city.trim().toLocaleLowerCase("pl-PL") ? venue : "";
}

function formatMarkerDate(startDate: string) {
  const date = formatPolishDate(startDate, { weekday: "short", day: "numeric", month: "short" });
  const time = formatPolishDate(startDate, { hour: "2-digit", minute: "2-digit" });
  const label = date.charAt(0).toUpperCase() + date.slice(1);
  return time === "00:00" ? label : `${label} · ${time}`;
}

function formatDistance(distanceKm: number) {
  if (distanceKm < 1) return `${Math.max(100, Math.round(distanceKm * 10) * 100)} m`;
  return `${distanceKm.toLocaleString("pl-PL", { maximumFractionDigits: distanceKm < 10 ? 1 : 0 })} km`;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function formatEventCount(count: number) {
  if (count === 1) return "1 wydarzenie";
  const lastTwoDigits = count % 100;
  const lastDigit = count % 10;
  if (lastDigit >= 2 && lastDigit <= 4 && (lastTwoDigits < 12 || lastTwoDigits > 14)) {
    return `${count} wydarzenia`;
  }
  return `${count} wydarzeń`;
}
