"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Layers, MapPin, Music, Search, Smile, Tent, Ticket, Trash2, Wheat, X } from "lucide-react";
import type { CategoryOption, EventCategory, KnownLocation } from "@/lib/events";
import { PUBLIC_EVENT_QUERY_MAX_LENGTH } from "@/lib/event-search";
import { MAX_RADIUS_FILTER_LIMIT, type DateFilter, type PriceFilterMode } from "@/lib/filters";
import { toPluralCategoryName, toPluralCategorySlug, toSlug } from "@/lib/slugs";
import CityAutocomplete, { type LocationRadiusControl } from "@/components/CityAutocomplete";
import CategoryIcon from "@/components/CategoryIcon";

type SearchPanelProps = {
  query: string;
  onQueryChange: (value: string) => void;
  onShowResults: () => void;
  /** Bumped by the phone map, whose toolbar has no search fields: opens the full filter sheet. */
  advancedRequest?: number;
  listingToolbar?: ReactNode;
  locationInput: string;
  onLocationInputChange: (value: string) => void;
  onLocationSelect: (location: KnownLocation) => void;
  onUseGPS: () => void;
  citySuggestions?: KnownLocation[];
  locationStatus: string;
  dateFilter: DateFilter;
  onDateFilterChange: (filter: DateFilter) => void;
  customDate: string;
  onCustomDateChange: (date: string) => void;
  radiusKm: number;
  isAllPoland: boolean;
  locationMode: "city" | "radius";
  canSearchCity: boolean;
  hasLocationCenter: boolean;
  onLocationModeChange: (mode: "city" | "radius") => void;
  onRadiusChange: (radius: number) => void;
  onAllPolandSelect: () => void;
  /** Categories in display order (the server sorts them by popularity). */
  category: EventCategory | "Wszystkie";
  categories: CategoryOption[];
  onCategoryChange: (category: EventCategory | "Wszystkie") => void;
  priceMode: PriceFilterMode;
  maxPrice: number;
  onPriceModeChange: (mode: PriceFilterMode) => void;
  onMaxPriceChange: (price: number) => void;
};

/** "more" = categories + price (the "Więcej" chip); "all" = every filter (phone map, no search fields there). */
type MenuScope = "more" | "all";
type MenuState = { scope: MenuScope; presentation: "popover" | "sheet" };

const DATE_OPTIONS: Array<{ label: string; value: DateFilter }> = [
  { label: "Wszystkie terminy", value: "all" },
  { label: "Dziś", value: "today" },
  { label: "Jutro", value: "tomorrow" },
  { label: "Ten weekend", value: "weekend" },
  { label: "Ten tydzień", value: "week" },
  { label: "Własny zakres", value: "custom" }
];

const PRICE_PRESETS = [20, 50, 100, 200];
const SHEET_QUERY = "(max-width: 760px)";

/** Hand-drawn icons, colours and short labels for some categories; the order comes from the server. */
const CATEGORY_LOOK = [
  { slug: "koncerty", icon: Music, color: "#f25ea8" },
  { slug: "festyny", icon: Tent, color: "#ffc52e" },
  { slug: "dozynki", icon: Wheat, color: "#ffb619" },
  { slug: "sport", icon: RunningIcon, color: "#00a5ff" },
  { slug: "kultura", icon: TheaterMaskIcon, color: "#dc59f7" },
  { slug: "rodzinne", icon: Smile, color: "#ffd34a", label: "Dla dzieci" }
];

export default function SearchPanel({
  query,
  onQueryChange,
  onShowResults,
  advancedRequest = 0,
  listingToolbar,
  locationInput,
  onLocationInputChange,
  onLocationSelect,
  onUseGPS,
  citySuggestions,
  locationStatus,
  dateFilter,
  onDateFilterChange,
  customDate,
  onCustomDateChange,
  radiusKm,
  isAllPoland,
  locationMode,
  canSearchCity,
  hasLocationCenter,
  onLocationModeChange,
  onRadiusChange,
  onAllPolandSelect,
  category,
  categories,
  onCategoryChange,
  priceMode,
  maxPrice,
  onPriceModeChange,
  onMaxPriceChange
}: SearchPanelProps) {
  const id = useId();
  const [menu, setMenu] = useState<MenuState | null>(null);
  const handledRequest = useRef(0);
  const triggerRef = useRef<HTMLElement | null>(null);
  const moreRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dateFromRef = useRef<HTMLInputElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const [railOverflow, setRailOverflow] = useState({ start: false, end: false });
  const [dateFrom = "", dateTo = ""] = customDate.split("/");
  const isNearby = !isAllPoland && locationMode === "radius" && hasLocationCenter;
  const canSetRadius = !isAllPoland && hasLocationCenter;
  const hasLocationFeedback = !/^(Szukam |Przeglądasz |Pokazuję |Używam )/.test(locationStatus);
  const dateRangeLabel = formatDateRangeLabel(dateFrom, dateTo);
  const menuId = `${id}-menu`;
  const isMoreOpen = menu?.scope === "more";

  useEffect(() => {
    if (!advancedRequest || handledRequest.current === advancedRequest) return;
    handledRequest.current = advancedRequest;
    triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setMenu({ scope: "all", presentation: "sheet" });
  }, [advancedRequest]);

  // Phone sheet: a modal dialog that locks the page scroll.
  useEffect(() => {
    if (menu?.presentation !== "sheet") return;
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousOverflow = document.body.style.overflow;
    if (!dialog.open) dialog.showModal();
    closeRef.current?.focus({ preventScroll: true });
    document.body.style.overflow = "hidden";
    return () => {
      if (dialog.open) dialog.close();
      document.body.style.overflow = previousOverflow;
    };
  }, [menu?.presentation]);

  // Desktop popover: closes on a click outside it or on Escape.
  useEffect(() => {
    if (menu?.presentation !== "popover") return;
    closeRef.current?.focus({ preventScroll: true });
    function handlePointerDown(event: PointerEvent) {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target) || moreRef.current?.contains(target)) return;
      setMenu(null);
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setMenu(null);
      triggerRef.current?.focus({ preventScroll: true });
      triggerRef.current = null;
    }
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [menu?.presentation]);

  const updateRailOverflow = useCallback(() => {
    const rail = railRef.current;
    if (!rail) return;
    const start = rail.scrollLeft > 2;
    const end = rail.scrollLeft + rail.clientWidth < rail.scrollWidth - 2;
    setRailOverflow((current) => current.start === start && current.end === end ? current : { start, end });
  }, []);

  useEffect(() => {
    const rail = railRef.current;
    if (!rail) return;
    updateRailOverflow();
    const observer = new ResizeObserver(updateRailOverflow);
    observer.observe(rail);
    return () => observer.disconnect();
  }, [updateRailOverflow, categories.length]);

  // Keep the selected category in view (e.g. after opening a category URL) without moving the page.
  useLayoutEffect(() => {
    const rail = railRef.current;
    const selected = rail?.querySelector<HTMLElement>('button[aria-pressed="true"]');
    if (!rail || !selected) return;
    const left = selected.offsetLeft - rail.offsetLeft;
    const right = left + selected.offsetWidth;
    if (left < rail.scrollLeft) rail.scrollLeft = Math.max(0, left - 40);
    else if (right > rail.scrollLeft + rail.clientWidth) rail.scrollLeft = right - rail.clientWidth + 40;
    updateRailOverflow();
  }, [category, updateRailOverflow]);

  function scrollRail(direction: -1 | 1) {
    const rail = railRef.current;
    if (!rail) return;
    rail.scrollBy({ left: direction * Math.max(160, rail.clientWidth * 0.7), behavior: "smooth" });
  }

  function toggleMoreMenu(trigger: HTMLElement) {
    if (menu) {
      closeMenu();
      return;
    }
    triggerRef.current = trigger;
    setMenu({ scope: "more", presentation: window.matchMedia(SHEET_QUERY).matches ? "sheet" : "popover" });
  }

  function closeMenu() {
    dialogRef.current?.close();
    setMenu(null);
    triggerRef.current?.focus({ preventScroll: true });
    triggerRef.current = null;
  }

  function changeDate(filter: DateFilter) {
    onDateFilterChange(filter);
    if (filter !== "custom") onCustomDateChange("");
  }

  function updateDateRange(from: string, to: string) {
    onCustomDateChange(to ? `${from}/${to}` : from);
  }

  function changePrice(value: string) {
    if (value === "all" || value === "free") {
      onPriceModeChange(value);
      return;
    }
    onMaxPriceChange(Number(value));
    onPriceModeChange("max");
  }

  // Hidden in the location dropdown; only offered once a place with coordinates is chosen.
  const radiusControl: LocationRadiusControl | undefined = canSetRadius ? {
    km: isNearby ? radiusKm : null,
    allowPlaceOnly: canSearchCity,
    max: MAX_RADIUS_FILTER_LIMIT,
    onChange: (km) => {
      if (km == null) onLocationModeChange("city");
      else onRadiusChange(km);
    }
  } : undefined;

  const priceValue = priceMode === "max" ? String(maxPrice) : priceMode;
  const priceOptions = [
    { value: "all", label: "Każda cena" },
    { value: "free", label: "Za darmo" },
    ...withCurrent(PRICE_PRESETS, priceMode === "max" ? maxPrice : null).map((price) => ({ value: String(price), label: `Do ${price} zł` }))
  ];

  const activeFilters = [
    query.trim() ? { key: "query", label: query.trim(), clear: () => onQueryChange("") } : null,
    !isAllPoland ? { key: "location", label: isNearby ? `${locationInput} + ${radiusKm} km` : locationInput, clear: onAllPolandSelect } : null,
    dateFilter !== "all" ? { key: "date", label: dateRangeLabel || DATE_OPTIONS.find(({ value }) => value === dateFilter)?.label, clear: () => changeDate("all") } : null,
    priceMode !== "all" ? { key: "price", label: priceMode === "free" ? "Za darmo" : `Do ${maxPrice} zł`, clear: () => onPriceModeChange("all") } : null,
    category !== "Wszystkie" ? { key: "category", label: toPluralCategoryName(category), clear: () => onCategoryChange("Wszystkie") } : null
  ];
  const menuHasFilters = menu?.scope === "all" ? activeFilters.some(Boolean) : priceMode !== "all" || category !== "Wszystkie";

  function clearMenuFilters() {
    onPriceModeChange("all");
    onCategoryChange("Wszystkie");
    if (menu?.scope !== "all") return;
    onQueryChange("");
    onLocationInputChange("");
    onAllPolandSelect();
    changeDate("all");
  }

  function renderLocation(inputId: string) {
    return (
      <CityAutocomplete
        id={inputId}
        value={locationInput}
        onChange={onLocationInputChange}
        onSelect={onLocationSelect}
        onUseGPS={onUseGPS}
        onAllPolandSelect={onAllPolandSelect}
        priorityLocations={citySuggestions}
        placeholder={isAllPoland ? "Cała Polska" : "Wpisz miejscowość…"}
        radius={radiusControl}
      />
    );
  }

  function renderDatePicker(inputId: string) {
    return (
      <div className="discoverySearchDatePicker">
        <CalendarDays size={20} aria-hidden="true" />
        <span className="discoverySearchDateLabel" aria-hidden="true">{dateOptionLabel(dateFilter)}</span>
        <select id={inputId} value={dateFilter} onChange={(event) => {
          const next = event.target.value as DateFilter;
          changeDate(next);
          if (next === "custom") requestAnimationFrame(() => dateFromRef.current?.focus({ preventScroll: true }));
        }}>
          {DATE_OPTIONS.map(({ value }) => (
            <option key={value} value={value}>{dateOptionLabel(value)}</option>
          ))}
        </select>
        <ChevronDown size={17} aria-hidden="true" />
      </div>
    );
  }

  function dateOptionLabel(value: DateFilter) {
    if (value === "all") return "Wybierz datę";
    if (value === "custom" && dateRangeLabel) return dateRangeLabel;
    return DATE_OPTIONS.find((option) => option.value === value)?.label ?? "";
  }

  function renderDateRange(inline: boolean) {
    return (
      <div className={`discoverySearchDateRange${inline ? " discoverySearchDateRangeInline" : ""}`} role="group" aria-label="Własny zakres dat">
        <label>
          <span>Od</span>
          <input ref={inline ? dateFromRef : undefined} type="date" value={dateFrom} onChange={(event) => {
            const value = event.target.value;
            updateDateRange(value, dateTo && value > dateTo ? value : dateTo);
          }} />
        </label>
        <label>
          <span>Do</span>
          <input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => {
            const value = event.target.value;
            updateDateRange(dateFrom && value && value < dateFrom ? value : dateFrom, value);
          }} />
        </label>
      </div>
    );
  }

  function renderCategory(option?: CategoryOption) {
    const look = option ? CATEGORY_LOOK.find(({ slug }) => slug === categorySlug(option)) : null;
    const Icon = option ? look?.icon : Layers;
    const name = option?.name ?? "Wszystkie";
    const selected = category === name;
    const label = option ? look?.label || toPluralCategoryName(name) : "Wszystkie";
    return (
      <button
        type="button"
        key={option?.id ?? "all"}
        aria-pressed={selected}
        onClick={() => onCategoryChange(selected ? "Wszystkie" : name)}
        style={categoryColor(look?.color ?? option?.color ?? "var(--search-accent)")}
      >
        {Icon ? <Icon size={21} aria-hidden="true" /> : <CategoryIcon iconName={option?.icon} size={21} />}
        <span>{label}</span>
      </button>
    );
  }

  function renderPills(label: string, value: string, options: Array<{ value: string; label: string }>, onChange: (value: string) => void) {
    return (
      <div className="discoveryFilterPills" role="group" aria-label={label}>
        {options.map((option) => (
          <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.label}</button>
        ))}
      </div>
    );
  }

  const locationFeedback = (
    <p className={`discoverySearchStatus${hasLocationFeedback ? "" : " discoverySearchVisuallyHidden"}`} role="status">{locationStatus}</p>
  );

  const menuContents = menu ? (
    <>
      <div className="discoveryFilterHeader">
        <h2 id={`${id}-menu-heading`}>{menu.scope === "all" ? "Filtry wydarzeń" : "Kategorie i cena"}</h2>
        <button ref={closeRef} type="button" className="discoveryFilterClose" aria-label="Zamknij" onClick={closeMenu}><X size={20} aria-hidden="true" /></button>
      </div>

      {menu.scope === "all" && activeFilters.some(Boolean) ? (
        <div className="discoveryFilterChips" role="group" aria-label="Aktywne filtry">
          {activeFilters.map((filter) => filter?.label ? (
            <button key={filter.key} type="button" aria-label={`Usuń filtr ${filter.label}`} onClick={filter.clear}>
              <span>{filter.label}</span> <X size={13} aria-hidden="true" />
            </button>
          ) : null)}
        </div>
      ) : null}

      <div className="discoverySearchAdvanced">
        {menu.scope === "all" ? (
          <>
            <div className="discoveryFilterSection">
              <h3 className="discoveryFilterSectionTitle"><MapPin size={16} aria-hidden="true" />Gdzie</h3>
              <div className="discoverySearchField discoveryFilterLocation">
                <label className="discoverySearchVisuallyHidden" htmlFor={`${id}-sheet-location`}>Miejscowość</label>
                {renderLocation(`${id}-sheet-location`)}
                {locationFeedback}
              </div>
            </div>
            <div className="discoveryFilterSection">
              <h3 className="discoveryFilterSectionTitle"><CalendarDays size={16} aria-hidden="true" />Kiedy</h3>
              {renderPills("Termin", dateFilter, DATE_OPTIONS, (value) => changeDate(value as DateFilter))}
              {dateFilter === "custom" ? renderDateRange(false) : null}
            </div>
          </>
        ) : null}

        <div className="discoveryFilterSection">
          <h3 className="discoveryFilterSectionTitle"><Layers size={16} aria-hidden="true" />Kategoria</h3>
          <div className="discoverySearchCategoryOptions discoveryFilterCategoryPills">
            {renderCategory()}
            {categories.map((option) => renderCategory(option))}
          </div>
        </div>

        <div className="discoveryFilterSection">
          <h3 className="discoveryFilterSectionTitle"><Ticket size={16} aria-hidden="true" />Cena</h3>
          {renderPills("Cena biletu", priceValue, priceOptions, changePrice)}
        </div>
      </div>

      <div className="discoveryFilterFooter">
        <button type="button" className="discoverySearchClear" onClick={clearMenuFilters} disabled={!menuHasFilters}><Trash2 size={16} aria-hidden="true" />Wyczyść</button>
        <button type="button" className="discoveryFilterDone" onClick={closeMenu}>{menu.presentation === "sheet" ? "Pokaż wyniki" : "Gotowe"}</button>
      </div>
    </>
  ) : null;

  return (
    <section className="discoverySearch" id="search-panel" aria-labelledby={`${id}-heading`}>
      <h2 className="discoverySearchVisuallyHidden" id={`${id}-heading`}>Znajdź wydarzenia</h2>

      <form className="discoverySearchControls" onSubmit={(event) => {
        event.preventDefault();
        onShowResults();
      }}>
        <div className="discoverySearchField discoverySearchLocation">
          <label className="discoverySearchVisuallyHidden" htmlFor={`${id}-location`}>Lokalizacja</label>
          {renderLocation(`${id}-location`)}
          {locationFeedback}
        </div>

        <div className="discoverySearchField discoverySearchKeyword">
          <label className="discoverySearchVisuallyHidden" htmlFor={`${id}-query`}>Szukaj wydarzeń</label>
          <div className="discoverySearchKeywordInput">
            <Search size={21} aria-hidden="true" />
            <input id={`${id}-query`} type="search" maxLength={PUBLIC_EVENT_QUERY_MAX_LENGTH} placeholder="Szukaj wydarzeń, np. „jarmark”, „koncert”, „festiwal”…" value={query} onChange={(event) => onQueryChange(event.target.value)} />
          </div>
        </div>

        <div className="discoverySearchField discoverySearchDate">
          <label className="discoverySearchVisuallyHidden" htmlFor={`${id}-date`}>Termin</label>
          {renderDatePicker(`${id}-date`)}
        </div>

        {dateFilter === "custom" ? renderDateRange(true) : null}

        <button type="submit" className="discoverySearchSubmit"><Search size={20} aria-hidden="true" /> Szukaj</button>
      </form>

      <div className="discoverySearchCategoryBar">
        <div className={`discoverySearchCategories${railOverflow.start ? " canScrollStart" : ""}${railOverflow.end ? " canScrollEnd" : ""}`} role="group" aria-label="Kategorie">
          <button type="button" className="discoverySearchRailArrow isStart" tabIndex={-1} aria-hidden="true" onClick={() => scrollRail(-1)}><ChevronLeft size={18} /></button>
          <div ref={railRef} className="discoverySearchCategoryOptions" onScroll={updateRailOverflow}>
            {renderCategory()}
            {categories.map((option) => renderCategory(option))}
          </div>
          <button type="button" className="discoverySearchRailArrow isEnd" tabIndex={-1} aria-hidden="true" onClick={() => scrollRail(1)}><ChevronRight size={18} /></button>
        </div>

        <button
          ref={moreRef} type="button" className={`discoverySearchMore${priceMode !== "all" ? " isActive" : ""}`}
          aria-expanded={isMoreOpen} aria-haspopup="dialog" aria-controls={isMoreOpen ? menuId : undefined}
          aria-label={priceMode !== "all" ? "Więcej: kategorie i cena (aktywny filtr ceny)" : "Więcej: kategorie i cena"}
          onClick={(event) => toggleMoreMenu(event.currentTarget)}
        >
          <MoreCategoriesIcon size={21} /><span>Więcej</span>
          {priceMode !== "all" ? <span className="discoverySearchFilterCount" aria-hidden="true">1</span> : null}
        </button>

        {menu?.presentation === "popover" ? (
          <div ref={popoverRef} className="discoveryFilterPanel discoveryFilterPopover" id={menuId} role="dialog" aria-labelledby={`${id}-menu-heading`}>
            {menuContents}
          </div>
        ) : null}
      </div>

      {listingToolbar ? <div className="listingToolbar">{listingToolbar}</div> : null}

      {menu?.presentation === "sheet" ? createPortal(
        <dialog
          ref={dialogRef}
          className="discoveryFilterPanel discoveryFilterDialog"
          id={menuId}
          aria-labelledby={`${id}-menu-heading`}
          onCancel={(event) => {
            event.preventDefault();
            closeMenu();
          }}
          onClick={(event) => {
            if (event.target !== event.currentTarget) return;
            const rect = event.currentTarget.getBoundingClientRect();
            if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) closeMenu();
          }}
        >
          {menuContents}
        </dialog>,
        document.body
      ) : null}
    </section>
  );
}

function categorySlug(option: CategoryOption) {
  return toPluralCategorySlug(option.slug || toSlug(option.name));
}

/** Presets plus the current value when a URL brought one that is not a preset. */
function withCurrent(presets: number[], current: number | null) {
  return current == null || presets.includes(current) ? presets : [...presets, current].sort((a, b) => a - b);
}

function MoreCategoriesIcon({ size = 21 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><circle cx="6.5" cy="6.5" r="3.4" /><circle cx="17.5" cy="6.5" r="3.4" /><circle cx="6.5" cy="17.5" r="3.4" /><circle cx="17.5" cy="17.5" r="3.4" /></svg>;
}

function TheaterMaskIcon({ size = 21 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4.5 4.8c5-1.9 10-1.9 15 0v6.9c0 4.7-3.2 8-7.5 9.3-4.3-1.3-7.5-4.6-7.5-9.3V4.8Z" /><path d="M7.7 9.9c.9-.8 2.2-.9 3.1-.1M13.2 9.8c.9-.8 2.2-.7 3.1.1M8.9 15.7c1.8-1.5 4.4-1.5 6.2 0" /></svg>;
}

function RunningIcon({ size = 21 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="16.5" cy="3.5" r="2" /><path d="m8 9 4-3 4 5 4-1M12 6l-2 7 4 3-2 5M10 13l-4 4H2M5 7h3M3 11h3" /></svg>;
}

function categoryColor(color: string) {
  return { "--search-category-color": color } as CSSProperties;
}

function formatDateRangeLabel(from: string, to: string) {
  const dateLabel = (value: string) => value.split("-").slice(1).reverse().join(".");
  if (from && to && from !== to) return `${dateLabel(from)}–${dateLabel(to)}`;
  if (from) return to ? dateLabel(from) : `Od ${dateLabel(from)}`;
  return to ? `Do ${dateLabel(to)}` : "";
}
