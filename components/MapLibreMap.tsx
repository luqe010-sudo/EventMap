"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { PHONE_LAYOUT_QUERY } from "@/lib/breakpoints";
import maplibregl from "maplibre-gl";
import type { ExpressionSpecification, FilterSpecification } from "maplibre-gl";
import type { MutableRefObject } from "react";
import type { EventItem, EventMapMarker, KnownLocation } from "@/lib/events";
import { hasLocationCoordinates } from "@/lib/event-search";
import { eventPath } from "@/lib/slugs";
import { formatPolishDate } from "@/lib/date-format";
import { formatOccurrenceList } from "@/lib/event-presentation";
import { formatMoreOccurrences } from "@/lib/event-occurrences";
import { getEventCoverPhoto } from "@/lib/event-cover-media";
import { getMapSpiderLayout } from "@/lib/map-spider-layout";
import { mapPinColor } from "@/lib/map-category-palette";
import { objectPosition, parseEventImages, pickSlotImage, sizedImageUrl } from "@/lib/event-image";
import * as LucideIcons from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";

type MapLibreMapProps = {
  events: MapEvent[];
  selectedEventId?: string;
  focusedEventId?: string;
  location?: KnownLocation;
  onSelectEvent: (eventId: string) => void;
  showEventPopup?: boolean;
  isVisible?: boolean;
  detailMode?: boolean;
  discoveryTheme?: boolean;
  fullscreenControl?: boolean;
  controlsOnRight?: boolean;
  bottomInset?: number;
  /** "dot" draws compact round markers without count badges (sidebar preview). */
  markerVariant?: MarkerVariant;
  /** Called 300 ms after a pan or zoom ends with the visible area, so a list can follow the map. */
  onViewportChange?: (viewport: MapViewport) => void;
  /** A cluster that cannot be split any further (beyond zoom 14, or one place): its events, earliest first. */
  onOpenClusterList?: (eventIds: string[]) => void;
  /** A click on the map outside any pin or cluster. */
  onBackgroundClick?: () => void;
};

export type MapViewport = {
  west: number;
  south: number;
  east: number;
  north: number;
  center: { longitude: number; latitude: number };
};

type MarkerVariant = "pin" | "dot";

type EventFeatureProperties = {
  pin: string;
  id: string;
  title: string;
  address: string;
  category: string;
  categorySlug: string;
  color: string;
  icon: string;
  description?: string;
  imageUrl?: string;
  startDate?: string;
  city?: string;
  url?: string;
  /** Other dates of the same event at this place, folded into this pin. */
  moreCount?: number;
  /** Their first dates, already formatted ("pt 5 gru · 19:00, …"). */
  moreDates?: string;
  /** Draw order: earlier events above later ones. */
  sortKey?: number;
  /** Image of the same pin when selected. */
  selectedPin?: string;
};

type MapEvent = EventMapMarker | EventItem;
type EventFeatureCollection = GeoJSON.FeatureCollection<GeoJSON.Point, EventFeatureProperties>;
type EventLayers = {
  source: string;
  clusterHalo: string;
  cluster: string;
  clusterCount: string;
  pin: string;
  icon: string;
};
type PinLayers = Pick<EventLayers, "source" | "pin" | "icon">;
type SpiderPage = { groupId: string; page: number; pageCount: number; first: number; last: number; total: number };
type MapSpider = {
  setEvents: (events: EventFeatureCollection) => void;
  showPage: (groupId: string, page: number) => void;
  contains: (eventId: string) => boolean;
  dispose: () => void;
};

const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";
const EVENT_SOURCE_ID = "eventmap-events";
const POLAND_SOURCE_ID = "eventmap-poland";
const VOIVODESHIP_SOURCE_ID = "eventmap-voivodeships";
const LOCATION_MARKER_CLASS = "locationMarker";
const NO_SELECTED_EVENT_ID = "__none__";
// Map rules ("Mapa — zasady"): clusters up to zoom 14, none from 15. The values are a starting
// point for tuning and live only here.
const EVENT_CLUSTER_MAX_ZOOM = 14;
// One clustered source for every category: nearby events merge into a single count bubble
// instead of one pin per category per town. Individual pins keep their category icons.
// A fixed radius per device class: no scaling with the map width.
const EVENT_CLUSTER_RADIUS = 56;
const PHONE_CLUSTER_RADIUS = 48;
// Selecting from the list zooms in only when the pin is off screen or the whole country is shown.
const FOCUS_MIN_ZOOM = 8;
const FOCUS_ZOOM = 12;
const VIEWPORT_REPORT_DELAY = 300;
const SELECTED_SOURCE_ID = "eventmap-selected";
const SELECTED_LAYER_ID = "eventmap-selected-pin";
const EVENT_LAYERS: EventLayers = {
  source: EVENT_SOURCE_ID,
  clusterHalo: `${EVENT_SOURCE_ID}-cluster-halo`,
  cluster: `${EVENT_SOURCE_ID}-cluster`,
  clusterCount: `${EVENT_SOURCE_ID}-cluster-count`,
  pin: `${EVENT_SOURCE_ID}-pin`,
  icon: `${EVENT_SOURCE_ID}-pin-icon`
};
// Brand-orange bubbles with dark text; diameter 40 / 48 / 56 / 64 px for 2–9 / 10–49 / 50–199 / 200+.
const CLUSTER_COLOR = "#fa5907";
const CLUSTER_TEXT_COLOR = "#1a0a02";
const CLUSTER_RADIUS_PX: ExpressionSpecification = ["step", ["get", "point_count"], 20, 10, 24, 50, 28, 200, 32];
// "1,2 tys." from 1000 on.
const CLUSTER_COUNT_TEXT: ExpressionSpecification = [
  "case",
  [">=", ["get", "point_count"], 1000],
  ["concat", ["number-format", ["/", ["get", "point_count"], 1000], { locale: "pl-PL", "max-fraction-digits": 1 }], " tys."],
  ["to-string", ["get", "point_count"]]
];
const CLUSTER_HOVER: ExpressionSpecification = ["boolean", ["feature-state", "hover"], false];
const SPIDER_MIN_ZOOM = EVENT_CLUSTER_MAX_ZOOM + 1;
const SPIDER_REFRESH_INTERVAL = 80;
const SPIDER_LAYERS: PinLayers = {
  source: "eventmap-spider", pin: "eventmap-spider-pin", icon: "eventmap-spider-icon"
};
const SPIDER_LINES = "eventmap-spider-lines";
const EMPTY_SPIDER_DATA: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const EMPTY_EVENT_FEATURES: EventFeatureCollection = { type: "FeatureCollection", features: [] };
// Round pins (see buildPinSvg): 34 px in the category colour, a dark 3 px ring, no tail.
// Earlier events are drawn above later ones.
const EVENT_PIN_LAYOUT = {
  "icon-image": ["get", "pin"] as ExpressionSpecification,
  "icon-anchor": "center" as const,
  "icon-size": 1,
  "icon-allow-overlap": true,
  "icon-ignore-placement": true,
  "symbol-sort-key": ["get", "sortKey"] as ExpressionSpecification
};
// Invisible 44 px hit area under each pin.
const PIN_HIT_RADIUS = 22;
const CLUSTER_SORT_KEY: ExpressionSpecification = ["-", 0, ["get", "point_count"]];
const POLAND_CENTER: [number, number] = [19.1451, 51.9194];
const POLAND_BOUNDS: [[number, number], [number, number]] = [
  [14.07, 49.0],
  [24.15, 54.84]
];

const MAP_LOCALE = {
  "NavigationControl.ZoomIn": "Przybliż",
  "NavigationControl.ZoomOut": "Oddal",
  "NavigationControl.ResetBearing": "Resetuj obrót",
  "AttributionControl.ToggleAttribution": "Pokaż atrybucję",
  "FullscreenControl.Enter": "Powiększ mapę",
  "FullscreenControl.Exit": "Zamknij pełny ekran"
};

function discoveryMapPaint(layer: maplibregl.LayerSpecification): Record<string, unknown> {
  const name = `${layer.id} ${"source-layer" in layer ? layer["source-layer"] : ""}`.toLowerCase();
  // Neutral graphite base ("Mapa — zasady" mockups): orange clusters and light category pins
  // stay the brightest things on the map. Poland reads as slate regions with dark borders.
  if (layer.id === "eventmap-voivodeship-fill") return { "fill-color": "#16202b", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0.92, 7, 0.75, 9, 0.3, 11, 0] };
  if (layer.id === "eventmap-voivodeship-boundaries") return { "line-color": "#0b1017", "line-opacity": .9, "line-width": ["interpolate", ["linear"], ["zoom"], 5, 1.5, 9, 2.5] };
  if (layer.id === "eventmap-county-boundaries") return { "line-color": "#1c2633", "line-opacity": .5 };
  if (layer.id === "eventmap-outside-poland") return { "fill-color": "#0b1017", "fill-opacity": ["interpolate", ["linear"], ["zoom"], 4, 0.9, 7, 0.75, 11, 0.35, 15, 0.15] };
  if (layer.id === "eventmap-poland-label") return { "text-opacity": ["interpolate", ["linear"], ["zoom"], 4.5, 1, 6.35, 0.0] };
  if (layer.id === "eventmap-country-halo") return { "line-opacity": 0 };
  if (layer.id === "eventmap-country-glow") return { "line-opacity": 0 };
  if (layer.id === "eventmap-country-line") return { "line-opacity": .9 };
  // Category pins, their glow and clustering retain their own colors.
  if (layer.id.startsWith("eventmap-") && layer.id !== "eventmap-house-numbers" && layer.id !== "eventmap-major-city-labels") return {};
  if (layer.type === "background") return { "background-color": "#0e141c" };
  if (layer.type === "fill") return {
    "fill-color": /water/.test(name) ? "#0c1a27" : /wood|forest|park|grass|landcover/.test(name) ? "#111e19" : /building/.test(name) ? "#161f29" : "#10161e"
  };
  if (layer.type === "raster") return { "raster-opacity": 0 };
  if (layer.type === "hillshade") return { "hillshade-exaggeration": 0 };
  if (layer.type === "fill-extrusion") return { "fill-extrusion-color": "#18212b" };
  if (layer.type === "line") return {
    "line-color": /boundary/.test(name) ? "#222d3a" : /water/.test(name) ? "#0c1a27" : /motorway|trunk/.test(name) ? "#2b394a" : /primary|secondary/.test(name) ? "#222d3a" : "#18212b"
  };
  // The country overview stays label-free; Polish place names appear once zoomed in.
  if (layer.type === "symbol" && layer.layout?.["text-field"]) return {
    "text-color": /city|town|country|state/.test(name) ? "#b3becb" : "#8a97a8",
    "text-halo-color": "#0b1017",
    "text-opacity": /country/.test(name) ? 0 : ["interpolate", ["linear"], ["zoom"], 5.6, 0, 6.3, 1]
  };
  return {};
}

function applyDiscoveryMapPaint(map: maplibregl.Map) {
  for (const layer of map.getStyle().layers ?? []) {
    for (const [property, value] of Object.entries(discoveryMapPaint(layer))) {
      map.setPaintProperty(layer.id, property, value);
    }
  }
}

function addPolandDiscoveryLayers(map: maplibregl.Map) {
  map.addSource(POLAND_SOURCE_ID, { type: "geojson", data: "/data/polska-outline.geojson" });
  const country: FilterSpecification = ["==", ["get", "kind"], "poland"];
  map.addLayer({
    id: "eventmap-outside-poland",
    type: "fill",
    source: POLAND_SOURCE_ID,
    filter: ["==", ["get", "kind"], "outside"],
    paint: { "fill-color": "#0b1017", "fill-opacity": 0 }
  });
  map.addLayer({
    id: "eventmap-country-halo", type: "line", source: POLAND_SOURCE_ID, filter: country,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#00e1ee", "line-opacity": 0, "line-width": 22, "line-blur": 16 }
  });
  map.addLayer({
    id: "eventmap-country-glow", type: "line", source: POLAND_SOURCE_ID, filter: country,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#10d8ee", "line-opacity": 0, "line-width": 9, "line-blur": 6 }
  });
  map.addLayer({
    id: "eventmap-country-line", type: "line", source: POLAND_SOURCE_ID, filter: country,
    layout: { "line-join": "round", "line-cap": "round" },
    paint: { "line-color": "#2b394a", "line-opacity": 0, "line-width": 1.6 }
  });
  map.addLayer({
    id: "eventmap-poland-label", type: "symbol", source: POLAND_SOURCE_ID,
    filter: ["==", ["get", "kind"], "label"],
    layout: { "text-field": "Polska", "text-font": ["Noto Sans Bold"], "text-size": 21 },
    paint: { "text-color": "#8a97a8", "text-opacity": 0, "text-halo-color": "#0b1017", "text-halo-width": 1 }
  });
}

export default function MapLibreMap({
  events,
  selectedEventId,
  focusedEventId,
  location,
  onSelectEvent,
  showEventPopup = true,
  detailMode = false,
  discoveryTheme = false,
  fullscreenControl = false,
  controlsOnRight = false,
  bottomInset = 0,
  isVisible = true,
  markerVariant = "pin",
  onViewportChange,
  onOpenClusterList,
  onBackgroundClick
}: MapLibreMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const locationMarkerRef = useRef<maplibregl.Marker | null>(null);
  const spiderRef = useRef<MapSpider | null>(null);
  const clusterRadiusRef = useRef<number | undefined>(undefined);
  const onSelectEventRef = useRef(onSelectEvent);
  const onViewportChangeRef = useRef(onViewportChange);
  const onOpenClusterListRef = useRef(onOpenClusterList);
  const onBackgroundClickRef = useRef(onBackgroundClick);
  // The camera frames a place once; new filters recount the clusters but keep the view.
  const framedLocationRef = useRef<string | null>(null);
  const showEventPopupRef = useRef(showEventPopup);
  const selectedEventIdRef = useRef(selectedEventId);
  // Without a location the map opens on the whole country, already above any bottom sheet.
  const initialMapViewRef = useRef(location ? {
    center: hasLocationCoordinates(location) ? [location.longitude, location.latitude] as [number, number] : POLAND_CENTER,
    zoom: 6,
    scrollZoom: !detailMode
  } : {
    bounds: POLAND_BOUNDS,
    fitBoundsOptions: { padding: polandOverviewPadding(bottomInset, bottomInset) },
    scrollZoom: !detailMode
  });
  const bottomInsetRef = useRef(bottomInset);
  const [mapReady, setMapReady] = useState(false);
  const [spiderPage, setSpiderPage] = useState<SpiderPage | null>(null);
  // Without WebGL MapLibre throws in its constructor; the page must stay usable without the map.
  const [mapFailed, setMapFailed] = useState(false);
  const eventFeatures = useMemo(() => buildEventFeatureCollection(events), [events]);

  useEffect(() => {
    onSelectEventRef.current = onSelectEvent;
  }, [onSelectEvent]);

  useEffect(() => {
    showEventPopupRef.current = showEventPopup;
  }, [showEventPopup]);

  useEffect(() => {
    onViewportChangeRef.current = onViewportChange;
    onOpenClusterListRef.current = onOpenClusterList;
    onBackgroundClickRef.current = onBackgroundClick;
  }, [onBackgroundClick, onOpenClusterList, onViewportChange]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: STYLE_URL,
        ...initialMapViewRef.current,
        attributionControl: false,
        // Cluster bubbles are circle layers that switch instantly on zoom, while their counts are
        // symbols that would fade for 300 ms: without this, stale counts linger without bubbles.
        fadeDuration: 0,
        locale: MAP_LOCALE
      });
    } catch (error) {
      console.warn("[map] Map unavailable", error);
      setMapFailed(true);
      return;
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), controlsOnRight ? "top-right" : "top-left");
    map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    if (fullscreenControl) map.addControl(new maplibregl.FullscreenControl(), "top-right");
    mapRef.current = map;

    const reportViewport = () => {
      const report = onViewportChangeRef.current;
      if (!report) return;
      // Only the part of the map not covered by a bottom sheet counts as "this area".
      const canvas = map.getCanvas();
      const coveredBottom = map.getPadding().bottom ?? 0;
      const northWest = map.unproject([0, 0]);
      const southEast = map.unproject([canvas.clientWidth, Math.max(1, canvas.clientHeight - coveredBottom)]);
      const center = map.getCenter();
      report({
        west: northWest.lng,
        south: southEast.lat,
        east: southEast.lng,
        north: northWest.lat,
        center: { longitude: center.lng, latitude: center.lat }
      });
    };
    // The list follows the map 300 ms after it stops, not on every frame of a pan.
    let viewportTimer: number | undefined;
    const scheduleViewportReport = () => {
      window.clearTimeout(viewportTimer);
      viewportTimer = window.setTimeout(reportViewport, VIEWPORT_REPORT_DELAY);
    };
    map.on("load", reportViewport);
    map.on("moveend", scheduleViewportReport);
    map.on("resize", scheduleViewportReport);

    let styleReady = false;
    const fallbackTimer = discoveryTheme ? window.setTimeout(() => {
      if (styleReady) return;
      map.setStyle({
        version: 8,
        glyphs: "https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf",
        sources: {},
        layers: [{ id: "background", type: "background", paint: { "background-color": "#0e141c" } }]
      });
    }, 6500) : undefined;

    map.on("style.load", () => {
      if (styleReady) return;
      styleReady = true;
      window.clearTimeout(fallbackTimer);
      applyPolishLabels(map);
      addAdministrativeBoundaryLayers(map);
      addHouseNumberLayer(map);
      if (discoveryTheme) {
        addPolandDiscoveryLayers(map);
        applyDiscoveryMapPaint(map);
      }
      spiderRef.current = bindEventLayerInteractions(map, {
        onSelectEvent: onSelectEventRef,
        onOpenClusterList: onOpenClusterListRef,
        onBackgroundClick: onBackgroundClickRef,
        showEventPopup: showEventPopupRef,
        selectedEventId: selectedEventIdRef
      }, setSpiderPage);
      map.once("idle", () => {
        const attribution = containerRef.current?.querySelector(".maplibregl-ctrl-attrib");
        attribution?.classList.remove("maplibregl-compact-show");
        attribution?.querySelector("button")?.setAttribute("aria-expanded", "false");
      });
      setMapReady(true);
    });

    return () => {
      window.clearTimeout(fallbackTimer);
      window.clearTimeout(viewportTimer);
      locationMarkerRef.current?.remove();
      locationMarkerRef.current = null;
      spiderRef.current?.dispose();
      spiderRef.current = null;
      map.remove();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [controlsOnRight, discoveryTheme, fullscreenControl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    // Phones and the small sidebar preview group with the phone radius; it switches only with the device class.
    const updateClusterRadius = () => {
      const source = map.getSource<maplibregl.GeoJSONSource>(EVENT_LAYERS.source);
      const radius = clusterRadiusFor(map, markerVariant);
      if (source && clusterRadiusRef.current !== radius) {
        clusterRadiusRef.current = radius;
        void source.setClusterOptions({ cluster: true, clusterMaxZoom: EVENT_CLUSTER_MAX_ZOOM, clusterRadius: radius });
      }
    };
    const controller = new AbortController();
    spiderRef.current?.setEvents(EMPTY_EVENT_FEATURES);
    void addCategoryImages(map, eventFeatures, controller.signal).then(() => {
      if (controller.signal.aborted) return;
      const radius = clusterRadiusFor(map, markerVariant);
      if (!map.getSource(EVENT_LAYERS.source)) clusterRadiusRef.current = radius;
      syncEventSource(map, eventFeatures, radius, markerVariant);
      updateSelectedPin(map, eventFeatures, selectedEventIdRef.current);
      updateClusterRadius();
      spiderRef.current?.setEvents(eventFeatures);
    });
    map.on("resize", updateClusterRadius);
    return () => {
      controller.abort();
      map.off("resize", updateClusterRadius);
    };
  }, [eventFeatures, mapReady, markerVariant]);

  // setPadding() runs jumpTo(), which stops camera animations, so the padding is
  // applied before any fit below. A country overview is refitted above a new sheet.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const previousInset = bottomInsetRef.current;
    bottomInsetRef.current = bottomInset;
    map.setPadding({ top: 0, left: 0, right: 0, bottom: bottomInset });
    if (!location && previousInset !== bottomInset && map.getZoom() < 5.4) fitMapToPoland(map, 350);
  }, [bottomInset, location, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;

    updateLocationMarker(map, location, locationMarkerRef);
    if (detailMode && hasLocationCoordinates(location)) {
      map.jumpTo({ center: [location.longitude, location.latitude], zoom: 14 });
      return;
    }
    // A new place (or the country) is framed once its events are known. Changing the date,
    // price, category or phrase only recounts the clusters and leaves the view where it is.
    const key = locationFrameKey(location);
    if (framedLocationRef.current === key) return;
    const hasPoints = events.some(hasCoordinates);
    fitMapToPoints(map, location, events);
    if (!location || hasPoints) framedLocationRef.current = key;
  }, [detailMode, events, location, mapReady]);

  useEffect(() => {
    selectedEventIdRef.current = selectedEventId;
    const map = mapRef.current;
    if (!map || !mapReady) return;
    updateSelectedPin(map, eventFeatures, selectedEventId);
  }, [eventFeatures, mapReady, selectedEventId]);

  // A new bottom sheet resets the padding (and stops the camera), so the focus is replayed above it.
  // A map that was hidden (e.g. the mobile tab opened from an event) is centred once it is shown.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isVisible || !focusedEventId || spiderRef.current?.contains(focusedEventId)) return;
    const frameId = window.requestAnimationFrame(() => {
      map.resize();
      focusMapOnEvent(map, eventFeatures, focusedEventId);
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [bottomInset, eventFeatures, focusedEventId, isVisible, mapReady]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !isVisible) return;

    const frameId = window.requestAnimationFrame(() => {
      map.resize();
      // A map created while hidden or mid-transition may never have framed the country.
      if (!location && !focusedEventId && map.getZoom() < 3.5) fitMapToPoland(map, 0);
    });
    return () => window.cancelAnimationFrame(frameId);
    // Only visibility changes should trigger this pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isVisible, mapReady]);

  if (mapFailed) {
    return <div className="mapLoading mapUnavailable" role="status">Mapa nie jest dostępna w tej przeglądarce (wymaga WebGL).</div>;
  }

  return (
    <div ref={containerRef} className="mapLibreCanvas">
      {spiderPage && (
        <div className="mapSpiderControls" role="group" aria-label="Rozsunięte pinezki">
          <button
            type="button"
            aria-label="Poprzednie pinezki"
            disabled={spiderPage.page === 0}
            onClick={() => spiderRef.current?.showPage(spiderPage.groupId, spiderPage.page - 1)}
          >
            <LucideIcons.ChevronLeft size={16} aria-hidden="true" />
          </button>
          <span aria-live="polite">{spiderPage.first}–{spiderPage.last} z {spiderPage.total}</span>
          <button
            type="button"
            aria-label="Następne pinezki"
            disabled={spiderPage.page + 1 === spiderPage.pageCount}
            onClick={() => spiderRef.current?.showPage(spiderPage.groupId, spiderPage.page + 1)}
          >
            <LucideIcons.ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

function clusterRadiusFor(map: maplibregl.Map, variant: MarkerVariant) {
  const narrow = variant === "dot" || window.matchMedia(PHONE_LAYOUT_QUERY).matches || map.getContainer().clientWidth <= 760;
  return narrow ? PHONE_CLUSTER_RADIUS : EVENT_CLUSTER_RADIUS;
}

function syncEventSource(
  map: maplibregl.Map,
  data: EventFeatureCollection,
  clusterRadius: number,
  variant: MarkerVariant
) {
  const source = map.getSource<maplibregl.GeoJSONSource>(EVENT_LAYERS.source);
  if (source) source.setData(data);
  else addEventLayers(map, data, clusterRadius, variant);
}

function addEventLayers(map: maplibregl.Map, data: EventFeatureCollection, clusterRadius: number, variant: MarkerVariant) {
  const layers = EVENT_LAYERS;
  const visibleZoom = { maxzoom: SPIDER_MIN_ZOOM };
  const compact = variant === "dot";
  map.addSource(layers.source, {
    type: "geojson",
    data,
    cluster: true,
    clusterMaxZoom: EVENT_CLUSTER_MAX_ZOOM,
    clusterRadius
  });

  // A cluster is an orange count bubble with a soft ring; hovering it strengthens the ring.
  map.addLayer({
    id: layers.clusterHalo,
    ...visibleZoom,
    type: "circle",
    source: layers.source,
    filter: ["has", "point_count"],
    layout: { "circle-sort-key": CLUSTER_SORT_KEY },
    paint: {
      "circle-color": CLUSTER_COLOR,
      "circle-radius": ["+", compact ? ["*", CLUSTER_RADIUS_PX, 0.75] : CLUSTER_RADIUS_PX, ["case", CLUSTER_HOVER, 10, 6]],
      "circle-opacity": ["case", CLUSTER_HOVER, 0.42, 0.22],
      "circle-blur": 0.25
    }
  });

  map.addLayer({
    id: layers.cluster,
    ...visibleZoom,
    type: "circle",
    source: layers.source,
    filter: ["has", "point_count"],
    layout: { "circle-sort-key": CLUSTER_SORT_KEY },
    paint: {
      "circle-color": CLUSTER_COLOR,
      "circle-radius": compact ? ["*", CLUSTER_RADIUS_PX, 0.75] : CLUSTER_RADIUS_PX
    }
  });

  map.addLayer({
    id: layers.clusterCount,
    ...visibleZoom,
    type: "symbol",
    source: layers.source,
    filter: ["has", "point_count"],
    layout: {
      "text-field": CLUSTER_COUNT_TEXT,
      "text-font": ["Noto Sans Bold"],
      "text-size": ["step", ["get", "point_count"], compact ? 11 : 14, 200, compact ? 12 : 16],
      "text-allow-overlap": true,
      "text-ignore-placement": true
    },
    paint: { "text-color": CLUSTER_TEXT_COLOR }
  });

  addEventPinLayers(map, layers, ["!", ["has", "point_count"]], visibleZoom, layers.clusterHalo);
  if (compact) map.setLayoutProperty(layers.icon, "icon-size", 0.76);

  // The selected pin has its own source so it stays on top, even over a cluster.
  map.addSource(SELECTED_SOURCE_ID, { type: "geojson", data: EMPTY_SPIDER_DATA });
  map.addLayer({
    id: SELECTED_LAYER_ID,
    maxzoom: SPIDER_MIN_ZOOM,
    type: "symbol",
    source: SELECTED_SOURCE_ID,
    layout: {
      "icon-image": ["get", "selectedPin"] as ExpressionSpecification,
      // The artwork puts the tip of the tail at the image centre.
      "icon-anchor": "center",
      "icon-size": compact ? 0.76 : 1,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true
    }
  });
}

function addEventPinLayers(
  map: maplibregl.Map,
  layers: PinLayers,
  filter: FilterSpecification,
  visibleZoom: { minzoom?: number; maxzoom?: number } = {},
  beforePin?: string
) {
  // An invisible 44 px hit area under the 34 px pin; the pin itself is the symbol layer.
  map.addLayer({
    id: layers.pin,
    ...visibleZoom,
    type: "circle",
    source: layers.source,
    filter,
    paint: {
      "circle-radius": PIN_HIT_RADIUS,
      "circle-color": "#000000",
      "circle-opacity": 0
    }
  }, beforePin);

  map.addLayer({
    id: layers.icon,
    ...visibleZoom,
    type: "symbol",
    source: layers.source,
    filter,
    layout: EVENT_PIN_LAYOUT
  });
}

type MapInteractionRefs = {
  onSelectEvent: MutableRefObject<(eventId: string) => void>;
  onOpenClusterList: MutableRefObject<((eventIds: string[]) => void) | undefined>;
  onBackgroundClick: MutableRefObject<(() => void) | undefined>;
  showEventPopup: MutableRefObject<boolean>;
  selectedEventId: MutableRefObject<string | undefined>;
};

function bindEventLayerInteractions(
  map: maplibregl.Map,
  refs: MapInteractionRefs,
  setSpiderPage: (page: SpiderPage | null) => void
): MapSpider {
  const { onSelectEvent: onSelectEventRef, showEventPopup: showEventPopupRef } = refs;
  const spiderSource = addSpiderLayers(map);
  let hoveredClusterId: number | undefined;
  let events = EMPTY_EVENT_FEATURES;
  let layoutVisible = false;
  let layoutFrame: number | undefined;
  let lastRefresh = 0;
  let clickVersion = 0;
  let activeGroupId: string | undefined;
  let pagerKey = "";
  let spiderPopup: maplibregl.Popup | undefined;
  let groups: ReturnType<typeof getMapSpiderLayout>["groups"] = [];
  const groupPages = new Map<string, number>();
  const eventGroups = new Map<string, string>();

  function closeSpiderPopup() {
    spiderPopup?.remove();
    spiderPopup = undefined;
  }

  function updatePager() {
    const group = groups.find(item => item.id === activeGroupId && item.pageCount > 1)
      ?? groups.find(item => item.pageCount > 1);
    const key = group ? JSON.stringify(group) : "";
    if (key === pagerKey) return;
    pagerKey = key;
    setSpiderPage(group ? {
      groupId: group.id,
      page: group.page,
      pageCount: group.pageCount,
      first: group.page * group.pageSize + 1,
      last: Math.min((group.page + 1) * group.pageSize, group.total),
      total: group.total
    } : null);
  }

  function refreshLayout() {
    lastRefresh = performance.now();
    if (layoutFrame !== undefined) window.cancelAnimationFrame(layoutFrame);
    layoutFrame = undefined;
    eventGroups.clear();
    if (map.getZoom() < SPIDER_MIN_ZOOM || !events.features.length) {
      if (layoutVisible) spiderSource.setData(EMPTY_SPIDER_DATA);
      layoutVisible = false;
      groups = [];
      updatePager();
      return;
    }

    const canvas = map.getCanvas();
    const bottomInset = map.getContainer().closest(".mobileMapView") ? Math.min(64, canvas.clientHeight / 5) : 0;
    const bounds = map.getBounds();
    const visibleEvents = new Map<string, EventFeatureCollection["features"][number]>();
    const points: Array<{ id: string; x: number; y: number }> = [];
    for (const feature of events.features) {
      const coordinates = feature.geometry.coordinates as [number, number];
      if (!bounds.contains(coordinates)) continue;
      const point = map.project(coordinates);
      const id = feature.properties.id;
      visibleEvents.set(id, feature);
      points.push({ id, x: point.x, y: point.y });
    }
    const layout = getMapSpiderLayout(
      points,
      { width: canvas.clientWidth, height: canvas.clientHeight - bottomInset },
      groupPages
    );
    const features: GeoJSON.Feature[] = [];
    for (const pin of layout.pins) {
      const feature = visibleEvents.get(pin.id)!;
      if (!pin.groupId) {
        features.push(feature);
        continue;
      }
      const position = map.unproject([pin.x, pin.y]).toArray();
      features.push(
        { type: "Feature", geometry: { type: "LineString", coordinates: [feature.geometry.coordinates, position] }, properties: {} },
        { ...feature, geometry: { type: "Point", coordinates: position } }
      );
      eventGroups.set(pin.id, pin.groupId);
    }
    spiderSource.setData({ type: "FeatureCollection", features });
    layoutVisible = true;
    groups = layout.groups;
    updatePager();
  }

  const getEventFeature = (point: maplibregl.Point) => {
    const layers = (map.getZoom() >= SPIDER_MIN_ZOOM
      ? [SELECTED_LAYER_ID, SPIDER_LAYERS.icon, SPIDER_LAYERS.pin]
      : [SELECTED_LAYER_ID, EVENT_LAYERS.cluster, EVENT_LAYERS.icon, EVENT_LAYERS.pin]).filter(layer => map.getLayer(layer));
    return layers.length ? map.queryRenderedFeatures(point, { layers })[0] : undefined;
  };

  function setHoveredCluster(clusterId: number | undefined) {
    if (clusterId === hoveredClusterId) return;
    if (hoveredClusterId !== undefined && map.getSource(EVENT_LAYERS.source)) {
      map.setFeatureState({ source: EVENT_LAYERS.source, id: hoveredClusterId }, { hover: false });
    }
    hoveredClusterId = clusterId;
    if (clusterId !== undefined) map.setFeatureState({ source: EVENT_LAYERS.source, id: clusterId }, { hover: true });
  }

  /** Beyond zoom 14, or when every event shares one spot, zooming in cannot split a cluster: list it. */
  async function expandCluster(source: maplibregl.GeoJSONSource, clusterId: number, coordinates: [number, number], version: number) {
    const zoom = await source.getClusterExpansionZoom(clusterId);
    if (version !== clickVersion) return;
    const openList = refs.onOpenClusterList.current;
    if (openList) {
      const leaves = zoom > EVENT_CLUSTER_MAX_ZOOM || map.getZoom() >= EVENT_CLUSTER_MAX_ZOOM
        ? await source.getClusterLeaves(clusterId, Infinity, 0)
        : null;
      if (version !== clickVersion) return;
      const points = leaves?.filter((leaf): leaf is GeoJSON.Feature<GeoJSON.Point, EventFeatureProperties> => leaf.geometry.type === "Point") ?? [];
      const onePlace = points.length > 1 && points.every(({ geometry }) =>
        geometry.coordinates[0] === points[0].geometry.coordinates[0] && geometry.coordinates[1] === points[0].geometry.coordinates[1]);
      if (points.length && (zoom > EVENT_CLUSTER_MAX_ZOOM || onePlace)) {
        openList(points
          .map(({ properties }) => properties)
          .sort((first, second) => Date.parse(first.startDate ?? "") - Date.parse(second.startDate ?? ""))
          .map(({ id }) => id));
        return;
      }
    }
    map.easeTo({ center: coordinates, zoom, duration: 500 });
  }

  map.on("click", (event) => {
    const version = ++clickVersion;
    const feature = getEventFeature(event.point);
    const geometry = feature?.geometry;
    if (!feature?.properties || !geometry || geometry.type !== "Point") {
      refs.onBackgroundClick.current?.();
      return;
    }

    const coordinates = geometry.coordinates as [number, number];
    const clusterId = feature.properties.cluster_id;
    if (typeof clusterId === "number") {
      const source = map.getSource<maplibregl.GeoJSONSource>(feature.source);
      if (source) void expandCluster(source, clusterId, coordinates, version).catch((error) => {
        if (version === clickVersion) console.error("[map] Failed to expand event cluster", error);
      });
      return;
    }

    const properties = feature.properties as EventFeatureProperties;
    const groupId = eventGroups.get(properties.id);
    if (groupId) {
      activeGroupId = groupId;
      updatePager();
    }
    onSelectEventRef.current(properties.id);

    if (showEventPopupRef.current) {
      const popup = new maplibregl.Popup({ offset: 18 })
        .setLngLat(coordinates)
        .setHTML(renderEventPopup(properties))
        .addTo(map);
      if (groupId) spiderPopup = popup;
      bindPopupImageFallback(popup);

      if (!properties.imageUrl) {
        void loadEventPopupProperties(properties.id).then((fullProperties) => {
          if (fullProperties) {
            popup.setHTML(renderEventPopup(fullProperties));
            bindPopupImageFallback(popup);
          }
        });
      }
    }
  });

  map.on("movestart", () => {
    clickVersion += 1;
    closeSpiderPopup();
  });
  map.on("move", () => {
    const needsLayout = map.getZoom() >= SPIDER_MIN_ZOOM && events.features.length > 0;
    if (!needsLayout && !layoutVisible) return;
    if (layoutFrame === undefined && (needsLayout !== layoutVisible || performance.now() - lastRefresh >= SPIDER_REFRESH_INTERVAL)) {
      layoutFrame = window.requestAnimationFrame(refreshLayout);
    }
  });
  map.on("moveend", refreshLayout);
  map.on("resize", refreshLayout);
  map.on("mousemove", (event) => {
    const feature = getEventFeature(event.point);
    map.getCanvas().style.cursor = feature ? "pointer" : "";
    const clusterId = feature?.properties?.cluster_id;
    setHoveredCluster(typeof clusterId === "number" ? clusterId : undefined);
  });
  map.on("mouseout", () => {
    map.getCanvas().style.cursor = "";
    setHoveredCluster(undefined);
  });
  return {
    setEvents(data) {
      clickVersion += 1;
      events = data;
      activeGroupId = undefined;
      groupPages.clear();
      closeSpiderPopup();
      refreshLayout();
    },
    showPage(groupId, page) {
      activeGroupId = groupId;
      groupPages.set(groupId, page);
      closeSpiderPopup();
      refreshLayout();
    },
    contains: eventId => eventGroups.has(eventId),
    dispose() {
      clickVersion += 1;
      if (layoutFrame !== undefined) window.cancelAnimationFrame(layoutFrame);
      closeSpiderPopup();
    }
  };
}

function addSpiderLayers(map: maplibregl.Map) {
  map.addSource(SPIDER_LAYERS.source, {
    type: "geojson", data: EMPTY_SPIDER_DATA, maxzoom: Math.ceil(map.getMaxZoom())
  });
  map.addLayer({
    id: SPIDER_LINES,
    type: "line",
    source: SPIDER_LAYERS.source,
    minzoom: SPIDER_MIN_ZOOM,
    filter: ["==", ["geometry-type"], "LineString"],
    paint: {
      "line-color": "#334155",
      "line-width": 2,
      "line-opacity": ["interpolate", ["linear"], ["zoom"], SPIDER_MIN_ZOOM, 0.55, SPIDER_MIN_ZOOM + 3, 0.78]
    }
  });
  addEventPinLayers(map, SPIDER_LAYERS, ["==", ["geometry-type"], "Point"], { minzoom: SPIDER_MIN_ZOOM });
  return map.getSource<maplibregl.GeoJSONSource>(SPIDER_LAYERS.source)!;
}

function buildEventFeatureCollection(events: MapEvent[]): EventFeatureCollection {
  return {
    type: "FeatureCollection",
    features: events.filter(hasCoordinates).map(event => ({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [event.longitude, event.latitude]
      },
      properties: {
        id: event.id,
        title: event.title,
        address: event.address,
        category: event.category,
        categorySlug: event.categorySlug,
        color: mapPinColor(event.categorySlug, event.categoryColor),
        icon: getMapEventIcon(event),
        pin: pinImageId(mapPinColor(event.categorySlug, event.categoryColor), getMapEventIcon(event)),
        selectedPin: selectedPinImageId(getMapEventIcon(event)),
        sortKey: pinSortKey(event.startDate),
        description: "short_description" in event ? event.short_description ?? event.description ?? "" : undefined,
        imageUrl: "imageUrl" in event ? event.imageUrl : undefined,
        startDate: event.startDate,
        city: event.city,
        url: getMapEventUrl(event),
        ...mapEventMoreDates(event)
      }
    }))
  };
}

function updateLocationMarker(
  map: maplibregl.Map,
  location: KnownLocation | undefined,
  markerRef: React.MutableRefObject<maplibregl.Marker | null>
) {
  if (!hasLocationCoordinates(location)) {
    markerRef.current?.remove();
    markerRef.current = null;
    return;
  }

  if (!markerRef.current) {
    const element = document.createElement("div");
    element.className = LOCATION_MARKER_CLASS;
    element.innerHTML = "<span>+</span>";
    markerRef.current = new maplibregl.Marker({ element, anchor: "center" });
  }

  markerRef.current.setLngLat([location.longitude, location.latitude]).addTo(map);
}

function fitMapToPoints(map: maplibregl.Map, location: KnownLocation | undefined, events: MapEvent[]) {
  if (!location) {
    fitMapToPoland(map);
    return;
  }

  const points: Array<[number, number]> = hasLocationCoordinates(location) ? [[location.longitude, location.latitude]] : [];
  events.forEach((event) => {
    if (event.latitude != null && event.longitude != null) {
      points.push([event.longitude, event.latitude]);
    }
  });

  if (!points.length) {
    fitMapToPoland(map);
    return;
  }

  if (points.length === 1) {
    map.easeTo({ center: points[0], zoom: 6, duration: 400 });
    return;
  }

  const bounds = new maplibregl.LngLatBounds(points[0], points[0]);
  points.slice(1).forEach((point) => bounds.extend(point));
  map.fitBounds(bounds, { padding: 32, maxZoom: 12, duration: 500 });
}

function fitMapToPoland(map: maplibregl.Map, duration = 500) {
  map.fitBounds(POLAND_BOUNDS, { padding: polandOverviewPadding(map.getPadding().bottom ?? 0, 0), duration });
}

/** Country framing: narrow side margins on the phone map, even ones in the sidebar preview.
 *  `sheet` adds a bottom sheet height that is not yet applied as map padding. */
function polandOverviewPadding(bottomInset: number, sheet: number) {
  const phone = bottomInset > 0;
  const edge = phone ? 9 : 16;
  const vertical = phone ? 16 : 6;
  return { top: vertical, right: edge, bottom: vertical + sheet, left: edge };
}

/** The selected pin moves the map only when it is off screen or the whole country is shown. */
function focusMapOnEvent(map: maplibregl.Map, data: EventFeatureCollection, eventId: string) {
  const feature = data.features.find((item) => item.properties.id === eventId);
  if (!feature) return;
  const coordinates = feature.geometry.coordinates as [number, number];
  if (map.getZoom() >= FOCUS_MIN_ZOOM && map.getBounds().contains(coordinates)) return;

  map.easeTo({
    center: coordinates,
    zoom: Math.max(map.getZoom(), FOCUS_ZOOM),
    duration: 550
  });
}

/** One selected pin at a time: orange, larger, with a tail, drawn above everything else. */
function updateSelectedPin(map: maplibregl.Map, data: EventFeatureCollection, selectedEventId?: string) {
  const selectedId = selectedEventId ?? NO_SELECTED_EVENT_ID;
  const feature = selectedEventId ? data.features.find((item) => item.properties.id === selectedEventId) : undefined;
  map.getSource<maplibregl.GeoJSONSource>(SELECTED_SOURCE_ID)?.setData({
    type: "FeatureCollection",
    features: feature ? [feature] : []
  });
  const isSelected: ExpressionSpecification = ["==", ["get", "id"], selectedId];
  if (map.getLayer(EVENT_LAYERS.icon)) {
    map.setFilter(EVENT_LAYERS.icon, ["all", ["!", ["has", "point_count"]], ["!", isSelected]]);
  }
  // Fanned-out pins (zoom 15+) swap their own image, so the selection follows the fanned position.
  if (map.getLayer(SPIDER_LAYERS.icon)) {
    map.setLayoutProperty(SPIDER_LAYERS.icon, "icon-image", ["case", isSelected, ["get", "selectedPin"], ["get", "pin"]]);
    map.setLayoutProperty(SPIDER_LAYERS.icon, "symbol-sort-key", ["case", isSelected, 1e12, ["get", "sortKey"]]);
  }
}

function locationFrameKey(location: KnownLocation | undefined) {
  if (!location) return "polska";
  return location.slug ?? (hasLocationCoordinates(location) ? `${location.latitude},${location.longitude}` : location.label);
}

function addAdministrativeBoundaryLayers(map: maplibregl.Map) {
  const sourceId = getVectorTileSourceId(map);

  if (!map.getSource(VOIVODESHIP_SOURCE_ID)) {
    map.addSource(VOIVODESHIP_SOURCE_ID, {
      type: "geojson",
      data: "/data/wojewodztwa-min.geojson"
    });
  }

  const beforeId = findFirstSymbolLayerId(map);

  if (!map.getLayer("eventmap-voivodeship-fill")) {
    map.addLayer(
      {
        id: "eventmap-voivodeship-fill",
        type: "fill",
        source: VOIVODESHIP_SOURCE_ID,
        paint: {
          "fill-color": [
            "match",
            ["get", "nazwa"],
            "dolnośląskie",
            "#f59e0b",
            "kujawsko-pomorskie",
            "#22c55e",
            "lubelskie",
            "#3b82f6",
            "lubuskie",
            "#ec4899",
            "łódzkie",
            "#8b5cf6",
            "małopolskie",
            "#14b8a6",
            "mazowieckie",
            "#ef4444",
            "opolskie",
            "#0ea5e9",
            "podkarpackie",
            "#eab308",
            "podlaskie",
            "#10b981",
            "pomorskie",
            "#2563eb",
            "śląskie",
            "#d946ef",
            "świętokrzyskie",
            "#f97316",
            "warmińsko-mazurskie",
            "#06b6d4",
            "wielkopolskie",
            "#84cc16",
            "zachodniopomorskie",
            "#6366f1",
            "#f59e0b"
          ],
          "fill-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            4,
            0.18,
            7,
            0.23,
            10,
            0.17
          ]
        }
      },
      beforeId
    );
  }

  if (!map.getLayer("eventmap-voivodeship-boundaries")) {
    map.addLayer(
      {
        id: "eventmap-voivodeship-boundaries",
        type: "line",
        source: VOIVODESHIP_SOURCE_ID,
        paint: {
          "line-color": "#dc2626",
          "line-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            5,
            0.5,
            8,
            0.68,
            11,
            0.78
          ],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            5,
            1.4,
            8,
            2.4,
            11,
            3.4
          ],
          "line-blur": 0.12
        }
      },
      beforeId
    );
  }

  if (sourceId && !map.getLayer("eventmap-county-boundaries")) {
    map.addLayer(
      {
        id: "eventmap-county-boundaries",
        type: "line",
        source: sourceId,
        "source-layer": "boundary",
        minzoom: 3,
        filter: adminLevelFilter("6"),
        paint: {
          "line-color": "#1d4ed8",
          "line-opacity": [
            "interpolate",
            ["linear"],
            ["zoom"],
            3,
            0.05,
            3.5,
            0.08,
            4,
            0.12,
            5,
            0.24,
            6,
            0.42,
            10,
            0.62,
            13,
            0.78
          ],
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            3,
            0.3,
            3.5,
            0.4,
            4,
            0.5,
            5,
            0.7,
            6,
            1,
            10,
            1.8,
            13,
            2.6
          ],
          "line-dasharray": [3, 1.5]
        }
      },
      beforeId
    );
  }


}

function addHouseNumberLayer(map: maplibregl.Map) {
  const sourceId = getVectorTileSourceId(map);
  if (!sourceId || map.getLayer("eventmap-house-numbers")) return;

  map.addLayer({
    id: "eventmap-house-numbers",
    type: "symbol",
    source: sourceId,
    "source-layer": "housenumber",
    minzoom: 17,
    layout: {
      "text-field": ["get", "housenumber"],
      "text-font": ["Noto Sans Regular"],
      "text-size": [
        "interpolate",
        ["linear"],
        ["zoom"],
        17,
        10,
        19,
        12
      ],
      "text-allow-overlap": false,
      "text-ignore-placement": false
    },
    paint: {
      "text-color": "#4b5563",
      "text-halo-color": "rgba(255, 255, 255, 0.88)",
      "text-halo-width": 1
    }
  });
}

function getVectorTileSourceId(map: maplibregl.Map) {
  const sources = map.getStyle().sources ?? {};
  const preferredSourceIds = [
    "openmaptiles",
    "openfreemap",
    "openstreetmap",
    "openstreetmap-openmaptiles"
  ];

  const preferredSourceId = preferredSourceIds.find((sourceId) => sources[sourceId]?.type === "vector");
  if (preferredSourceId) return preferredSourceId;

  return Object.entries(sources).find(([, source]) => source.type === "vector")?.[0] ?? null;
}

function findFirstSymbolLayerId(map: maplibregl.Map) {
  return map.getStyle().layers?.find((layer) => layer.type === "symbol")?.id;
}

function adminLevelFilter(adminLevel: string): FilterSpecification {
  return ["==", ["to-string", ["get", "admin_level"]], adminLevel];
}

const POLISH_VOIVODESHIP_NAME = ["match", ["get", "name"],
  "Lower Silesian Voivodeship", "dolnośląskie", "Kuyavian-Pomeranian Voivodeship", "kujawsko-pomorskie",
  "Lublin Voivodeship", "lubelskie", "Lubusz Voivodeship", "lubuskie",
  "Łódź Voivodeship", "łódzkie", "Lesser Poland Voivodeship", "małopolskie",
  "Masovian Voivodeship", "mazowieckie", "Opole Voivodeship", "opolskie",
  "Subcarpathian Voivodeship", "podkarpackie", "Podlaskie Voivodeship", "podlaskie",
  "Pomeranian Voivodeship", "pomorskie", "Silesian Voivodeship", "śląskie",
  "Świętokrzyskie Voivodeship", "świętokrzyskie", "Warmian-Masurian Voivodeship", "warmińsko-mazurskie",
  "Greater Poland Voivodeship", "wielkopolskie", "West Pomeranian Voivodeship", "zachodniopomorskie",
  ["get", "name"]] as unknown as ExpressionSpecification;

async function addCategoryImages(map: maplibregl.Map, data: EventFeatureCollection, signal: AbortSignal) {
  // Lucide icons are rendered synchronously into a separate React root.
  await Promise.resolve();
  if (signal.aborted) return;

  const uniqueIcons = new Set(data.features.map(({ properties }) => properties.icon));
  const pins = new Map(data.features.map(({ properties }) => [properties.pin, properties]));

  await Promise.all(
    Array.from(uniqueIcons, async (iconName) => {
      if (map.hasImage(iconName)) return;

      try {
        const svgString = getLucideIconSvgString(iconName);
        if (svgString) {
          const image = await loadSvgImage(svgString);
          if (!signal.aborted && !map.hasImage(iconName)) map.addImage(iconName, image);
        }
      } catch (err) {
        console.error(`Failed to load map icon ${iconName}:`, err);
      }
    })
  );

  const selectedPins = new Map(data.features.map(({ properties }) => [properties.selectedPin ?? selectedPinImageId(properties.icon), properties.icon]));

  await Promise.all([
    ...Array.from(pins, async ([pinId, { color, icon }]) => {
      if (map.hasImage(pinId)) return;
      try {
        const image = await loadSvgImage(buildPinSvg(color, getLucideIconSvgString(icon, PIN_ICON_COLOR)), PIN_CANVAS * 2, PIN_CANVAS * 2);
        if (!signal.aborted && !map.hasImage(pinId)) map.addImage(pinId, image, { pixelRatio: 2 });
      } catch (err) {
        console.error(`Failed to load map pin ${pinId}:`, err);
      }
    }),
    ...Array.from(selectedPins, async ([pinId, icon]) => {
      if (map.hasImage(pinId)) return;
      try {
        const image = await loadSvgImage(buildSelectedPinSvg(getLucideIconSvgString(icon, SELECTED_ICON_COLOR)), SELECTED_CANVAS_W * 2, SELECTED_CANVAS_H * 2);
        if (!signal.aborted && !map.hasImage(pinId)) map.addImage(pinId, image, { pixelRatio: 2 });
      } catch (err) {
        console.error(`Failed to load selected map pin ${pinId}:`, err);
      }
    })
  ]);
}

const DEFAULT_PIN_COLOR = "#b3becb";
// The icon takes the page background colour; on the orange selected pin, the dark brand text.
const PIN_ICON_COLOR = "#0b1017";
const SELECTED_ICON_COLOR = "#1a0a02";
const PIN_CANVAS = 48;
const SELECTED_CANVAS_W = 64;
const SELECTED_CANVAS_H = 128;

function pinImageId(color: string | null | undefined, icon: string) {
  return `eventmap-pin|${normalizePinColor(color)}|${icon}`;
}

function selectedPinImageId(icon: string) {
  return `eventmap-pin-selected|${icon}`;
}

/** Earlier events draw above later ones (a larger key is drawn later, on top). */
function pinSortKey(startDate: string | undefined) {
  const time = startDate ? Date.parse(startDate) : NaN;
  return Number.isFinite(time) ? -Math.round(time / 60000) : -Number.MAX_SAFE_INTEGER;
}

function normalizePinColor(color: string | null | undefined) {
  return color && /^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(color.trim()) ? color.trim().toLowerCase() : DEFAULT_PIN_COLOR;
}

function placeIconSvg(iconSvg: string, x: number, y: number, size: number) {
  return iconSvg
    .replace(/\s(width|height)="[^"]*"/g, "")
    .replace("<svg", `<svg x="${x}" y="${y}" width="${size}" height="${size}"`);
}

/** Round category pin: 34 px disc in the category colour, a dark icon at half its size,
 *  a dark 3 px ring and a soft shadow, no tail. Centred on a 48-unit canvas. */
function buildPinSvg(rawColor: string | null | undefined, iconSvg: string) {
  const color = normalizePinColor(rawColor);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PIN_CANVAS * 2}" height="${PIN_CANVAS * 2}" viewBox="0 0 ${PIN_CANVAS} ${PIN_CANVAS}">
<defs><filter id="f" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="2.4"/></filter></defs>
<circle cx="24" cy="26.5" r="19" fill="#000000" opacity=".45" filter="url(#f)"/>
<circle cx="24" cy="24" r="20" fill="#0b1017" opacity=".88"/>
<circle cx="24" cy="24" r="17" fill="${color}"/>
${placeIconSvg(iconSvg, 15.5, 15.5, 17)}
</svg>`;
}

/** Selected pin: 48 px brand-orange disc with a glow and a short tail whose tip is the image centre. */
function buildSelectedPinSvg(iconSvg: string) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SELECTED_CANVAS_W * 2}" height="${SELECTED_CANVAS_H * 2}" viewBox="0 0 ${SELECTED_CANVAS_W} ${SELECTED_CANVAS_H}">
<defs><filter id="f" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="3"/></filter></defs>
<circle cx="32" cy="34" r="25" fill="#000000" opacity=".5" filter="url(#f)"/>
<circle cx="32" cy="30" r="30" fill="#fa5907" opacity=".28"/>
<rect x="30.5" y="50" width="3" height="14" rx="1.5" fill="#fa5907"/>
<circle cx="32" cy="30" r="24" fill="#fa5907"/>
${placeIconSvg(iconSvg, 21, 19, 22)}
</svg>`;
}

// Build a case-insensitive map of Lucide icon names for backward compatibility
const LOWERCASE_TO_PASCAL_MAP = new Map<string, string>();
Object.keys(LucideIcons).forEach((key) => {
  LOWERCASE_TO_PASCAL_MAP.set(key.toLowerCase(), key);
});

function getLucideIconSvgString(iconName: string, color = "#ffffff"): string {
  let resolvedKey: string | undefined;
  if (iconName) {
    if (iconName in LucideIcons) {
      resolvedKey = iconName;
    } else {
      resolvedKey = LOWERCASE_TO_PASCAL_MAP.get(iconName.toLowerCase());
    }
  }

  const IconComponent = resolvedKey
    ? (LucideIcons[resolvedKey as keyof typeof LucideIcons] as LucideIcon)
    : LucideIcons.CircleHelp;

  const tempDiv = document.createElement("div");
  const root = createRoot(tempDiv);
  
  flushSync(() => {
    root.render(
      <IconComponent 
        color={color} 
        size={32} 
        strokeWidth={2.3}
      />
    );
  });
  
  const svgHtml = (tempDiv.querySelector("svg")?.outerHTML || "")
    .replace(/currentColor/g, color)
    .replace(/stroke="[^"]*"/g, `stroke="${color}"`)
    .replace(/color="[^"]*"/g, `color="${color}"`);
  root.unmount();
  return svgHtml;
}


function loadSvgImage(svg: string, width = 32, height = 32) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image(width, height);
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Nie udało się załadować ikony mapy."));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function applyPolishLabels(map: maplibregl.Map) {
  const layers = map.getStyle().layers ?? [];
  layers.forEach((layer) => {
    if (layer.type !== "symbol" || !layer.layout?.["text-field"]) return;
    if (!shouldLocalizeLayer(layer.id, layer.layout["text-field"])) return;

    prioritizePlaceLabel(map, layer);

    map.setLayoutProperty(layer.id, "text-field", [
      "coalesce",
      ["get", "name:pl"],
      POLISH_VOIVODESHIP_NAME,
      ["get", "name"],
      ["get", "name:latin"],
      ["get", "name:nonlatin"]
    ]);
  });

  addPriorityCityLabels(map);
}

function prioritizePlaceLabel(
  map: maplibregl.Map,
  layer: Extract<maplibregl.LayerSpecification, { type: "symbol" }>
) {
  if (layer.id === "label_city" || layer.id === "label_city_capital") {
    map.setLayerZoomRange(layer.id, 1, layer.maxzoom ?? 24);
    map.setLayoutProperty(layer.id, "symbol-sort-key", ["coalesce", ["get", "rank"], 99]);
    map.setLayoutProperty(layer.id, "text-padding", 1);
    return;
  }

  if (layer.id === "label_town") {
    map.setLayerZoomRange(layer.id, 1, layer.maxzoom ?? 24);
    map.setLayoutProperty(layer.id, "symbol-sort-key", ["coalesce", ["get", "rank"], 99]);
    map.setLayoutProperty(layer.id, "text-padding", 1);
    return;
  }

  if (layer.id === "label_village") {
    map.setLayerZoomRange(layer.id, 1.5, layer.maxzoom ?? 24);
    map.setLayoutProperty(layer.id, "symbol-sort-key", ["coalesce", ["get", "rank"], 99]);
    map.setLayoutProperty(layer.id, "text-padding", 1);
  }
}

function addPriorityCityLabels(map: maplibregl.Map) {
  const sourceId = getVectorTileSourceId(map);
  if (!sourceId || map.getLayer("eventmap-major-city-labels")) return;

  map.addLayer({
    id: "eventmap-major-city-labels",
    type: "symbol",
    source: sourceId,
    "source-layer": "place",
    minzoom: 1,
    maxzoom: 7,
    filter: [
      "all",
      ["in", ["get", "class"], ["literal", ["city", "town"]]],
      ["<=", ["get", "rank"], 8]
    ] as FilterSpecification,
    layout: {
      "symbol-sort-key": ["coalesce", ["get", "rank"], 99],
      "text-allow-overlap": true,
      "text-field": [
        "coalesce",
        ["get", "name:pl"],
        POLISH_VOIVODESHIP_NAME,
        ["get", "name"],
        ["get", "name:latin"],
        ["get", "name:nonlatin"]
      ],
      "text-font": ["Noto Sans Bold"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 2, 10, 5, 12, 7, 14]
    },
    paint: {
      "text-color": "#111827",
      "text-halo-blur": 0.8,
      "text-halo-color": "#ffffff",
      "text-halo-width": 1.4
    }
  });
}

function shouldLocalizeLayer(layerId: string, textField: unknown) {
  const id = layerId.toLowerCase();
  if (id.includes("housenumber") || id.includes("address") || id.includes("shield") || id.includes("ref")) {
    return false;
  }

  const field = JSON.stringify(textField).toLowerCase();
  return field.includes("name") || id.includes("label") || id.includes("place") || id.includes("poi");
}

function hasCoordinates(event: MapEvent): event is MapEvent & { latitude: number; longitude: number } {
  return event.latitude != null && event.longitude != null;
}

function getMapEventIcon(event: MapEvent) {
  return "categoryIcon" in event
    ? event.categoryIcon || "CircleHelp"
    : event.categoryRelation?.icon || "CircleHelp";
}

function getMapEventUrl(event: MapEvent) {
  if ("imageUrl" in event) return eventPath(event);
  return `/${event.categorySlug}/${event.citySlug}/${event.slug}`.toLowerCase();
}



function escapeHtml(value: string) {
  const replacements: Record<string, string> = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#039;"
  };

  return value.replace(/[&<>"']/g, (char) => replacements[char]);
}

function renderEventPopup(properties: EventFeatureProperties) {
  const url = escapeHtml(properties.url ?? "#");
  const title = escapeHtml(properties.title);
  const address = escapeHtml(properties.address);
  // The card slot of lib/event-image.ts: the landscape picture cropped, else the whole picture on its blur.
  const picked = pickSlotImage(parseEventImages(properties.imageUrl), "card");
  const imageUrl = picked ? escapeHtml(sizedImageUrl(picked.variant.src, 640)) : "";
  const imageStyle = picked?.fit === "cover" ? ` style="object-fit:cover;object-position:${objectPosition(picked.variant.focus)}"` : "";
  const blur = picked?.fit === "contain" ? `<img class="mapEventPopupImageBlur" src="${escapeHtml(sizedImageUrl(picked.variant.src, 160))}" alt="" loading="lazy" />` : "";
  const description = properties.description ? truncateText(properties.description, 130) : "";
  const date = properties.startDate ? formatPolishDate(properties.startDate, { day: "numeric", month: "short" }) : "";
  const photo = getEventCoverPhoto(properties);

  return `
    <article class="mapEventPopup">
      <a class="mapEventPopupImageLink" href="${url}" aria-label="${title}">
        <div class="mapEventPopupCover${photo ? " mapEventPopupCover--photo" : ""}" aria-hidden="true" ${imageUrl ? "hidden" : ""}>
          ${photo ? `<img class="mapEventPopupBackdrop" src="${escapeHtml(photo.url)}" alt="" width="1200" height="800" loading="lazy" /><em class="mapEventPopupPhotoNote">Zdjęcie ilustracyjne</em>` : ""}
          <small>${escapeHtml(properties.category)}</small><strong>${title}</strong>
          <span>${escapeHtml([date, properties.city].filter(Boolean).join(" · "))}</span>
        </div>
        ${imageUrl ? `${blur}<img class="mapEventPopupImage" src="${imageUrl}" alt="" loading="lazy"${imageStyle} />` : ""}
      </a>
      <div class="mapEventPopupBody">
        <a class="mapEventPopupTitle" href="${url}">${title}</a>
        <p class="mapEventPopupAddress">${address}</p>
        ${properties.moreCount ? `<p class="mapEventPopupMoreDates"><strong>${escapeHtml(formatMoreOccurrences(properties.moreCount))}</strong>${properties.moreDates ? `: ${escapeHtml(properties.moreDates)}${properties.moreCount > POPUP_LISTED_DATES ? "…" : ""}` : ""}</p>` : ""}
        ${description ? `<p class="mapEventPopupDescription">${escapeHtml(description)}</p>` : ""}
      </div>
    </article>
  `;
}

function bindPopupImageFallback(popup: maplibregl.Popup) {
  const element = popup.getElement();
  const image = element?.querySelector<HTMLImageElement>(".mapEventPopupImage");
  const cover = element?.querySelector<HTMLElement>(".mapEventPopupCover");
  const background = element?.querySelector<HTMLImageElement>(".mapEventPopupBackdrop");
  if (background) {
    const removeBackground = () => { background.remove(); element?.querySelector(".mapEventPopupPhotoNote")?.remove(); cover?.classList.remove("mapEventPopupCover--photo"); };
    background.addEventListener("error", removeBackground, { once: true });
    if (background.complete && background.naturalWidth === 0) removeBackground();
  }
  if (!image || !cover) return;
  const showCover = () => { image.remove(); element?.querySelector(".mapEventPopupImageBlur")?.remove(); cover.hidden = false; };
  image.addEventListener("error", showCover, { once: true });
  if (image.complete && image.naturalWidth === 0) showCover();
}

async function loadEventPopupProperties(eventId: string): Promise<EventFeatureProperties | null> {
  try {
    const response = await fetch(`/api/events/${encodeURIComponent(eventId)}`);
    if (!response.ok) return null;
    const { event } = (await response.json()) as { event?: EventItem };
    return event ? eventToFeatureProperties(event) : null;
  } catch (error) {
    console.error("[map] Failed to load event popup details", error);
    return null;
  }
}

function eventToFeatureProperties(event: EventItem): EventFeatureProperties {
  return {
    id: event.id,
    title: event.title,
    address: event.address,
    category: event.category,
    categorySlug: event.categorySlug,
    color: mapPinColor(event.categorySlug, event.categoryColor),
    icon: event.categoryRelation?.icon || "CircleHelp",
    pin: pinImageId(mapPinColor(event.categorySlug, event.categoryColor), event.categoryRelation?.icon || "CircleHelp"),
    description: event.short_description ?? event.description ?? "",
    imageUrl: event.imageUrl,
    startDate: event.startDate,
    city: event.city,
    url: eventPath(event),
    ...mapEventMoreDates(event)
  };
}

const POPUP_LISTED_DATES = 3;

function mapEventMoreDates(event: MapEvent): Pick<EventFeatureProperties, "moreCount" | "moreDates"> {
  const count = event.otherOccurrenceCount ?? 0;
  if (!count) return {};
  const dates = "otherOccurrences" in event
    ? (event.otherOccurrences ?? []).slice(0, POPUP_LISTED_DATES)
    : ((event as EventMapMarker).otherOccurrenceDates ?? []).slice(0, POPUP_LISTED_DATES);
  return { moreCount: count, moreDates: formatOccurrenceList(dates) };
}

function truncateText(value: string, maxLength: number) {
  const compact = value.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 3).trim()}...`;
}
