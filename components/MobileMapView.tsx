"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode } from "react";
import { PHONE_LAYOUT_QUERY, WIDE_LAYOUT_QUERY } from "@/lib/breakpoints";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ArrowDownUp, ArrowLeft, CalendarDays, ChevronDown, ChevronRight, List, LocateFixed, Map, MapPin, Search, SlidersHorizontal, X } from "lucide-react";
import type { CategoryOption, EventCategory, EventItem, EventMapMarker, KnownLocation } from "@/lib/events";
import type { DateFilter, PriceFilterMode } from "@/lib/filters";
import type { MapViewport } from "./MapLibreMap";
import EventVisual from "./EventVisual";
import CategoryIcon from "./CategoryIcon";
import { eventPath, toPluralCategoryName } from "@/lib/slugs";
import { formatPolishDate } from "@/lib/date-format";
import { distanceBetweenCoordinates } from "@/lib/event-search";

const MapLibreMap = dynamic(() => import("@/components/MapLibreMap"), {
  ssr: false,
  loading: () => <div className="mapLoading mobileMapLoading">Ładowanie mapy…</div>
});

const LIST_PAGE_SIZE = 40;
const QUICK_CATEGORY_COUNT = 5;
// Share of the map view an expanded sheet covers; matches `.mapWsSheetExpanded { height: 74% }`.
const SHEET_EXPANDED_SHARE = .74;
// A drag shorter than this is a tap on the handle, which toggles the sheet.
const SHEET_DRAG_SLOP = 6;
// A flick faster than this (px/ms) decides the direction regardless of where the sheet stops.
const SHEET_FLICK_VELOCITY = .45;
const SHEET_SETTLE_MS = 220;
const SHEET_STOPS: SheetState[] = ["minimized", "peek", "expanded"];
// Height of one row of cards, used when the row has not been measured yet.
const SHEET_ROW_FALLBACK = 96;

type AreaSort = "date" | "distance";
/** Phones: only the header ("minimized"), the header and a row of events ("peek"), or the full list. */
type SheetState = "minimized" | "peek" | "expanded";
type SheetDrag = {
  pointerId: number;
  startY: number;
  startHeight: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  moved: boolean;
  /** Where the drag began: a flick moves one stop from here, so a long swipe down from the list stops at the row. */
  startState: SheetState;
};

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
  maxPrice?: number;
  onPriceModeChange?: (value: PriceFilterMode) => void;
  /** The chosen place (with its radius), shown as a removable chip; absent for the whole country. */
  locationLabel?: string;
  onClearLocation?: () => void;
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
  maxPrice,
  onPriceModeChange,
  locationLabel,
  onClearLocation,
  category = "Wszystkie",
  categories = [],
  onCategoryChange
}: MobileMapViewProps) {
  const [gpsRequested, setGPSRequested] = useState(false);
  const [viewport, setViewport] = useState<MapViewport | null>(null);
  const [sheetState, setSheetState] = useState<SheetState>("peek");
  const sheetExpanded = sheetState === "expanded";
  const [areaSort, setAreaSort] = useState<AreaSort>("date");
  const [visibleCount, setVisibleCount] = useState(LIST_PAGE_SIZE);
  // A cluster that cannot be split further lists its events here instead of the area.
  const [clusterEventIds, setClusterEventIds] = useState<string[] | null>(null);
  const viewRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const sheetDragRef = useRef<SheetDrag | null>(null);
  const suppressHandleClickRef = useRef(false);
  const peekSheetHeightRef = useRef(0);
  const settleTimerRef = useRef<number | undefined>(undefined);
  const [sheetInset, setSheetInset] = useState(232);

  const areaEvents = useMemo(() => {
    const placed = events.filter((event) => event.latitude != null && event.longitude != null);
    const clusterIds = clusterEventIds ? new Set(clusterEventIds) : null;
    const inArea = clusterIds
      ? placed.filter((event) => clusterIds.has(event.id))
      : viewport ? placed.filter((event) => isInViewport(event, viewport)) : placed;
    const origin = viewport?.center;
    const withDistance = inArea.map((event) => ({
      event,
      distanceKm: origin ? distanceBetweenCoordinates(origin, event) : Number.POSITIVE_INFINITY
    }));
    withDistance.sort((first, second) => areaSort === "distance"
      ? first.distanceKm - second.distanceKm
      : Date.parse(first.event.startDate) - Date.parse(second.event.startDate));
    return withDistance;
  }, [areaSort, clusterEventIds, events, viewport]);

  // A new area or new filters start the list from the top.
  useEffect(() => {
    setVisibleCount(LIST_PAGE_SIZE);
    listRef.current?.scrollTo({ top: 0, left: 0 });
  }, [viewport, events, areaSort, clusterEventIds]);

  // New filters bring new clusters; a list of an old one no longer applies.
  useEffect(() => setClusterEventIds(null), [events]);

  const openClusterList = useCallback((eventIds: string[]) => {
    setClusterEventIds(eventIds);
    setSheetState("expanded");
  }, []);

  // Esc closes the preview first, then a cluster list; only then does it leave the map
  // (the workspace handler). Capture phase, so this runs before that handler.
  useEffect(() => {
    if (!active || (!selectedEventId && !clusterEventIds)) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      if (selectedEventId) onClearSelection();
      else setClusterEventIds(null);
    }
    window.addEventListener("keydown", closeOnEscape, true);
    return () => window.removeEventListener("keydown", closeOnEscape, true);
  }, [active, clusterEventIds, onClearSelection, selectedEventId]);

  const closePreviewFromMap = useCallback(() => {
    if (selectedEventId) onClearSelection();
  }, [onClearSelection, selectedEventId]);

  // Keep the map framed above the collapsed sheet, including safe areas.
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !active) return;
    const phone = window.matchMedia(PHONE_LAYOUT_QUERY);
    // A bottom inset taller than the map would make every country fit fail and leave the world view.
    const setClampedInset = (inset: number) => setSheetInset(clamp(Math.round(inset), 0, Math.round(view.clientHeight * .62)));
    const measure = () => {
      if (!phone.matches) {
        setSheetInset(0);
        return;
      }
      const sheet = sheetRef.current;
      // An expanded or moving sheet covers the map; the map keeps the framing of the lower sheet.
      if (sheet && !sheet.classList.contains("mapWsSheetExpanded") && !sheet.style.height) {
        if (!sheet.classList.contains("mapWsSheetMinimized")) peekSheetHeightRef.current = sheet.offsetHeight;
        setClampedInset(view.clientHeight - sheet.offsetTop + 6);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(view);
    if (sheetRef.current) observer.observe(sheetRef.current);
    phone.addEventListener("change", measure);
    return () => {
      observer.disconnect();
      phone.removeEventListener("change", measure);
    };
  }, [active, sheetState]);

  const selectFromList = useCallback((eventId: string) => {
    setSheetState((state) => state === "expanded" ? "peek" : state);
    onSelectEvent(eventId);
  }, [onSelectEvent]);

  // A chosen event is shown in the same sheet as the area list: the row of cards comes up
  // (from the header-only or the full list) with the chosen card highlighted.
  useEffect(() => {
    if (selectedEventId) setSheetState("peek");
  }, [selectedEventId]);

  useEffect(() => () => window.clearTimeout(settleTimerRef.current), []);

  // The handle and the sheet header follow the finger; on release the sheet snaps open or closed.
  function startSheetDrag(event: PointerEvent<HTMLDivElement>) {
    suppressHandleClickRef.current = false;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    // The sort and list buttons in the header keep working as plain buttons.
    if (event.target instanceof Element && event.target.closest("button:not(.mapWsHandle)")) return;
    const sheet = sheetRef.current;
    if (!sheet || window.matchMedia(WIDE_LAYOUT_QUERY).matches) return;
    window.clearTimeout(settleTimerRef.current);
    sheet.classList.remove("mapWsSheetSettling");
    const now = performance.now();
    sheetDragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: sheet.getBoundingClientRect().height,
      lastY: event.clientY,
      lastTime: now,
      velocity: 0,
      moved: false,
      startState: sheetState
    };
  }

  function moveSheetDrag(event: PointerEvent<HTMLDivElement>) {
    const drag = sheetDragRef.current;
    const sheet = sheetRef.current;
    const view = viewRef.current;
    if (!drag || drag.pointerId !== event.pointerId || !sheet || !view) return;
    const deltaY = event.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.abs(deltaY) < SHEET_DRAG_SLOP) return;
      // Captured only once it is a drag, so a tap still clicks the handle.
      drag.moved = true;
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch { /* A pointer that already ended cannot be captured; the drag still follows it. */ }
    }
    const now = performance.now();
    drag.velocity = (event.clientY - drag.lastY) / Math.max(1, now - drag.lastTime);
    drag.lastY = event.clientY;
    drag.lastTime = now;
    const { min, max } = sheetSnapHeights(sheet, view, drag.startHeight);
    sheet.classList.add("mapWsSheetDragging");
    sheet.style.height = `${clamp(drag.startHeight - deltaY, min, max)}px`;
  }

  function endSheetDrag(event: PointerEvent<HTMLDivElement>, cancelled = false) {
    const drag = sheetDragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    sheetDragRef.current = null;
    if (!drag.moved) return;
    // The click that follows a drag must not toggle the sheet back.
    suppressHandleClickRef.current = true;
    const sheet = sheetRef.current;
    const view = viewRef.current;
    if (!sheet || !view) return;
    const { min, peek, max } = sheetSnapHeights(sheet, view, drag.startHeight);
    const height = sheet.getBoundingClientRect().height;
    const snaps: Array<[SheetState, number]> = [["minimized", min], ["peek", peek], ["expanded", max]];
    const startIndex = SHEET_STOPS.indexOf(drag.startState);
    let target: SheetState;
    if (cancelled) target = sheetState;
    // A flick moves one stop from where the drag began; a slow drag stops at the nearest height (the row wins a tie).
    else if (drag.velocity <= -SHEET_FLICK_VELOCITY) target = SHEET_STOPS[Math.min(startIndex + 1, SHEET_STOPS.length - 1)];
    else if (drag.velocity >= SHEET_FLICK_VELOCITY) target = SHEET_STOPS[Math.max(startIndex - 1, 0)];
    else target = snaps.reduce((best, snap) => Math.abs(snap[1] - height) < Math.abs(best[1] - height) ? snap : best, snaps[1])[0];
    const targetHeight = snaps.find(([state]) => state === target)?.[1] ?? peek;
    sheet.classList.remove("mapWsSheetDragging");
    sheet.classList.add("mapWsSheetSettling");
    sheet.style.height = `${targetHeight}px`;
    settleTimerRef.current = window.setTimeout(() => {
      sheet.classList.remove("mapWsSheetSettling");
      sheet.style.removeProperty("height");
      setSheetState(target);
    }, SHEET_SETTLE_MS);
  }

  function toggleSheetFromHandle() {
    if (suppressHandleClickRef.current) {
      suppressHandleClickRef.current = false;
      return;
    }
    setSheetState((state) => state === "peek" ? "expanded" : "peek");
  }

  /** Heights of the three stops: header only (plus the room under the bottom menu), header and a row, full list. */
  function sheetSnapHeights(sheet: HTMLElement, view: HTMLElement, startHeight: number) {
    const max = Math.round(view.clientHeight * SHEET_EXPANDED_SHARE);
    const grip = sheet.querySelector<HTMLElement>(".mapWsSheetGrip");
    const min = Math.min(max, Math.round((grip?.offsetHeight ?? 0) + parseFloat(getComputedStyle(sheet).paddingBottom || "0")));
    // A row measured before the events arrived would sit on the header stop; keep room for one row of cards.
    const peek = clamp(Math.max(peekSheetHeightRef.current || startHeight, min + SHEET_ROW_FALLBACK), min, max);
    return { min, peek, max };
  }

  function openSelectedEvent(click: MouseEvent<HTMLAnchorElement>, eventId: string) {
    // Phones open the event inside the workspace; wide screens follow the link to the event page.
    if (!window.matchMedia(PHONE_LAYOUT_QUERY).matches || click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    // Until its details arrive the workspace cannot show the event, so the link opens its page instead.
    if (selectedEvent?.id !== eventId) return;
    click.preventDefault();
    onOpenEvent(eventId);
  }

  const quickCategories = categories.slice(0, QUICK_CATEGORY_COUNT);

  /** The logo starts over from the home page, like the logo in the header. */
  function goHome(click: MouseEvent<HTMLAnchorElement>) {
    if (click.metaKey || click.ctrlKey || click.shiftKey || click.altKey) return;
    click.preventDefault();
    window.location.assign("/");
  }

  /** A quick filter toggles; once on, it shows an × and a tap turns it off again. */
  function renderQuickChip(label: string, pressed: boolean, onClick: () => void, icon?: ReactNode, key?: string, color?: string | null) {
    return (
      <button
        key={key ?? label}
        type="button"
        aria-pressed={pressed}
        onClick={onClick}
        style={color ? { "--chip-color": color } as CSSProperties : undefined}
      >
        {icon}{label}{pressed ? <X size={15} className="mapWsChipClear" aria-hidden="true" /> : null}
      </button>
    );
  }
  const activeCategoryOutsideQuick = category !== "Wszystkie" && !quickCategories.some((option) => option.name === category);
  const summary = [
    category !== "Wszystkie" ? toPluralCategoryName(category) : null,
    dateFilter !== "all" ? DATE_LABELS[dateFilter] : null,
    priceMode === "free" ? "Bezpłatne" : priceMode === "max" ? (maxPrice ? `Do ${maxPrice} zł` : "Do wybranej ceny") : null,
    areaSort === "distance" ? "najbliżej środka mapy" : "według terminu"
  ].filter(Boolean).join(" · ");
  const shownEvents = useMemo(() => {
    const shown = areaEvents.slice(0, visibleCount);
    // The chosen event always has a card, even when it is off the list (another area, a later page).
    if (!selectedEventId || shown.some(({ event }) => event.id === selectedEventId)) return shown;
    const chosen = areaEvents.find(({ event }) => event.id === selectedEventId)
      ?? (() => {
        const marker = events.find((event) => event.id === selectedEventId);
        return marker ? { event: marker, distanceKm: Number.POSITIVE_INFINITY } : null;
      })();
    return chosen ? [chosen, ...shown] : shown;
  }, [areaEvents, events, selectedEventId, visibleCount]);

  // Bring the chosen card into view: across the row on phones, down the list beside the map on wide screens.
  useEffect(() => {
    if (!active || !selectedEventId) return;
    const frame = window.requestAnimationFrame(() => {
      const card = listRef.current?.querySelector<HTMLElement>(`[data-event-id="${CSS.escape(selectedEventId)}"]`);
      card?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "center" });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [active, selectedEventId, shownEvents, sheetState]);
  const listImages = useMarkerImages(active ? shownEvents.map(({ event }) => event.id) : []);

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
        {/* Phones: the map runs under an invisible top bar that keeps only the logo mark beside the search. */}
        <div className="mapWsTopRow">
          <Link href="/" className="mapWsLogo" aria-label="MapaImprez.pl – strona główna" prefetch={false} onClick={goHome}>
            <img src="/mapaimprez_logo.svg" alt="" aria-hidden="true" />
          </Link>
          <div className="mapWsSearch">
            <Search size={20} aria-hidden="true" />
            <input type="search" aria-label="Szukaj na mapie" placeholder="Szukaj na mapie, np. „jarmark”, „koncert”…" value={query} onChange={(event) => onQueryChange?.(event.target.value)} />
            {onShowFilters ? <button type="button" onClick={onShowFilters} aria-label="Wszystkie filtry"><SlidersHorizontal size={20} aria-hidden="true" /></button> : null}
          </div>
        </div>
        <div className="mapWsChips" role="group" aria-label="Szybkie filtry mapy">
          {/* Filters set elsewhere (place, other dates, a price limit, a category off the quick list) come first, each removable. */}
          {locationLabel && onClearLocation ? (
            <button type="button" aria-pressed aria-label={`Usuń filtr: ${locationLabel}`} onClick={onClearLocation}>
              <MapPin size={16} aria-hidden="true" />{locationLabel}<X size={15} className="mapWsChipClear" aria-hidden="true" />
            </button>
          ) : null}
          {onDateFilterChange && dateFilter !== "all" && dateFilter !== "today" && dateFilter !== "weekend" ? (
            <button type="button" aria-pressed aria-label={`Usuń filtr: ${DATE_LABELS[dateFilter]}`} onClick={() => onDateFilterChange("all")}>
              <CalendarDays size={16} aria-hidden="true" />{DATE_LABELS[dateFilter]}<X size={15} className="mapWsChipClear" aria-hidden="true" />
            </button>
          ) : null}
          {onPriceModeChange && priceMode === "max" ? (
            <button type="button" aria-pressed aria-label={`Usuń filtr: ${maxPrice ? `do ${maxPrice} zł` : "cena"}`} onClick={() => onPriceModeChange("all")}>
              {maxPrice ? `Do ${maxPrice} zł` : "Do wybranej ceny"}<X size={15} className="mapWsChipClear" aria-hidden="true" />
            </button>
          ) : null}
          {onCategoryChange && activeCategoryOutsideQuick ? (
            <button type="button" aria-pressed aria-label={`Usuń filtr: ${toPluralCategoryName(category)}`} onClick={() => onCategoryChange("Wszystkie")}>
              {toPluralCategoryName(category)}<X size={15} className="mapWsChipClear" aria-hidden="true" />
            </button>
          ) : null}
          {onDateFilterChange ? (
            <>
              {renderQuickChip("Dziś", dateFilter === "today", () => onDateFilterChange(dateFilter === "today" ? "all" : "today"))}
              {renderQuickChip("Ten weekend", dateFilter === "weekend", () => onDateFilterChange(dateFilter === "weekend" ? "all" : "weekend"))}
            </>
          ) : null}
          {onPriceModeChange ? renderQuickChip("Bezpłatne", priceMode === "free", () => onPriceModeChange(priceMode === "free" ? "all" : "free")) : null}
          {onCategoryChange ? quickCategories.map((option) => {
            const selected = category === option.name;
            return renderQuickChip(
              toPluralCategoryName(option.name),
              selected,
              () => onCategoryChange(selected ? "Wszystkie" : option.name),
              <CategoryIcon iconName={option.icon} size={16} />,
              option.id,
              option.color
            );
          }) : null}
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
          onOpenClusterList={openClusterList}
          onBackgroundClick={closePreviewFromMap}
        />
        {onUseGPS ? (
          <button type="button" className="mobileMapLocate" aria-label="Moja lokalizacja" title="Moja lokalizacja" onClick={() => {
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

      </div>

      <section
        ref={sheetRef}
        className={`mapWsSheet ${sheetExpanded ? "mapWsSheetExpanded" : ""} ${sheetState === "minimized" ? "mapWsSheetMinimized" : ""}`}
        aria-labelledby="map-area-title"
      >
        <div
          className="mapWsSheetGrip"
          onPointerDown={startSheetDrag}
          onPointerMove={moveSheetDrag}
          onPointerUp={(event) => endSheetDrag(event)}
          onPointerCancel={(event) => endSheetDrag(event, true)}
        >
          <button type="button" className="mapWsHandle" onClick={toggleSheetFromHandle} aria-label={sheetExpanded ? "Zwiń listę" : "Rozwiń listę"} aria-expanded={sheetExpanded} />
          <div className="mapWsSheetHeader">
            <div className="mapWsSheetTitle" aria-live="polite">
              <h2 id="map-area-title">
                {clusterEventIds ? (
                  <button type="button" className="mapWsBack" onClick={() => setClusterEventIds(null)} aria-label="Wróć do wydarzeń w obszarze mapy">
                    <ArrowLeft size={18} aria-hidden="true" />
                  </button>
                ) : null}
                {markersError && !events.length
                  ? "Punkty niedostępne"
                  : markersLoading && !events.length
                    ? "Wczytuję wydarzenia…"
                    : `${formatEventCount(areaEvents.length)} ${clusterEventIds ? "w tym miejscu" : "w tym obszarze"}`}
                {/* Old pins stay while new ones load; a small spinner marks the refresh. */}
                {markersLoading && events.length ? <span className="mapWsSpinner" role="status" aria-label="Odświeżam wydarzenia" /> : null}
              </h2>
              <span>{summary}</span>
            </div>
            <div className="mapWsSheetActions">
              <button type="button" className="mapWsSort" onClick={() => setAreaSort((sort) => sort === "date" ? "distance" : "date")} aria-label={areaSort === "date" ? "Sortuj według odległości od środka mapy" : "Sortuj według terminu"}>
                <ArrowDownUp size={16} aria-hidden="true" />
                <span>{areaSort === "date" ? "Termin" : "Najbliżej"}</span>
              </button>
              <button type="button" className="mapWsToggle" onClick={() => setSheetState(sheetExpanded ? "peek" : "expanded")} aria-expanded={sheetExpanded}>
                {sheetExpanded ? <ChevronDown size={16} aria-hidden="true" /> : <List size={16} aria-hidden="true" />}
                {sheetExpanded ? "Zwiń" : "Lista"}
              </button>
            </div>
          </div>
        </div>
        {!markersLoading && events.length > 0 && areaEvents.length === 0 ? (
          <p className="mapWsAreaEmpty">W tym miejscu mapy nie ma wydarzeń. Oddal mapę albo przesuń ją w inne miejsce.</p>
        ) : (
          <div className="mapWsList" ref={listRef}>
            <ul>
              {shownEvents.map(({ event, distanceKm }) => {
                const selected = event.id === selectedEventId;
                const content = (
                  <>
                    <span className="mapWsItemIcon" aria-hidden="true">
                      {event.id in listImages ? (
                        <EventVisual
                          event={{ main_image_url: listImages[event.id], title: event.title, startDate: event.startDate, city: event.city, category: event.category, categorySlug: event.categorySlug, is_all_day: false }}
                          variant="compact"
                          className="mapWsItemVisual"
                        />
                      ) : <CategoryIcon iconName={event.categoryIcon ?? "CalendarDays"} size={24} />}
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
                    {selected ? <span className="mapWsItemGo" aria-hidden="true"><ChevronRight size={18} /></span> : null}
                  </>
                );
                const style = { "--item-color": event.categoryColor || "var(--brand)" } as CSSProperties;
                return (
                  <li key={event.id} data-event-id={event.id}>
                    {/* The chosen card (its pin is highlighted) opens the event; the others choose their pin. */}
                    {selected ? (
                      <Link
                        href={selectedEvent?.id === event.id ? eventPath(selectedEvent) : eventPath(event)}
                        prefetch={false}
                        className="mapWsItem mapWsItemSelected"
                        aria-label={`Zobacz szczegóły: ${event.title}`}
                        aria-busy={selectedEventLoading || undefined}
                        onClick={(click) => openSelectedEvent(click, event.id)}
                        style={style}
                      >
                        {content}
                      </Link>
                    ) : (
                      <button type="button" className="mapWsItem" onClick={() => selectFromList(event.id)} style={style}>
                        {content}
                      </button>
                    )}
                  </li>
                );
              })}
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

/** Map markers carry no images: the thumbnails of the listed events are read in small batches and remembered. */
function useMarkerImages(eventIds: string[]) {
  const [images, setImages] = useState<Record<string, string | null>>({});
  const requested = useRef(new Set<string>());
  const key = eventIds.join(",");
  useEffect(() => {
    const missing = key ? key.split(",").filter((id) => !requested.current.has(id)) : [];
    if (!missing.length) return;
    missing.forEach((id) => requested.current.add(id));
    for (let offset = 0; offset < missing.length; offset += IMAGE_BATCH_SIZE) {
      const batch = missing.slice(offset, offset + IMAGE_BATCH_SIZE);
      fetch(`/api/events/images?ids=${batch.join(",")}`)
        .then((response) => response.ok ? response.json() as Promise<{ images?: Record<string, string | null> }> : Promise.reject(new Error(String(response.status))))
        .then(({ images: found = {} }) => {
          // Ids without a row still get an entry, so they show the category photo instead of waiting.
          setImages((current) => ({ ...current, ...Object.fromEntries(batch.map((id) => [id, found[id] ?? null])) }));
        })
        .catch(() => batch.forEach((id) => requested.current.delete(id)));
    }
  }, [key]);
  return images;
}

const IMAGE_BATCH_SIZE = 40;
