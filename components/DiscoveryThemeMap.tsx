"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { Map as MapIcon } from "lucide-react";
import { DiscoveryLink } from "./DiscoveryAnalytics";
import { trackDiscoveryEvent } from "@/lib/discovery-analytics";
import type { EventMapMarker, KnownLocation } from "@/lib/events";
import { eventPath } from "@/lib/slugs";

const DiscoveryMap = dynamic(() => import("@/components/MapLibreMap"), {
  ssr: false,
  loading: () => <div className="mapLoading" role="status">Wczytywanie mapy…</div>,
});

export default function DiscoveryThemeMap({ events, location, placeSlug, intent }: {
  events: EventMapMarker[];
  location?: KnownLocation;
  placeSlug: string;
  intent: string;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string>();
  const selectedEvent = events.find((event) => event.id === selectedId);
  const parameters = { surface: "theme" as const, city: placeSlug, intent };

  function toggleMap() {
    if (!isOpen) trackDiscoveryEvent("discovery_map_open", parameters);
    setIsOpen(!isOpen);
  }

  if (!events.length) return null;
  return (
    <section className="themeMap" aria-label="Mapa wydarzeń">
      <button className="seasonalCityChip" type="button" onClick={toggleMap} aria-expanded={isOpen} aria-controls="theme-event-map">
        <MapIcon size={17} aria-hidden="true" /> {isOpen ? "Ukryj mapę" : "Pokaż wydarzenia na mapie"}
      </button>
      <div id="theme-event-map" hidden={!isOpen}>
        {isOpen && <>
          <p>Mapa pokazuje wydarzenia z tej strony, które mają współrzędne.</p>
          <DiscoveryMap events={events} location={location} selectedEventId={selectedId} onSelectEvent={setSelectedId} discoveryTheme />
          {selectedEvent && <p>
            <DiscoveryLink href={eventPath(selectedEvent)} prefetch={false} action="discovery_event_open" parameters={{ ...parameters, event_id: selectedEvent.id }}>
              {selectedEvent.title}
            </DiscoveryLink>
          </p>}
        </>}
      </div>
    </section>
  );
}
