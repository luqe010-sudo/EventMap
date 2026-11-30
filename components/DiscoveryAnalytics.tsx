"use client";

import Link from "next/link";
import { useEffect, useRef, type ComponentProps } from "react";
import { subscribeAnalyticsConsent } from "@/lib/analytics-consent";
import { GOOGLE_ANALYTICS_READY, trackDiscoveryEvent, type DiscoverySurface } from "@/lib/discovery-analytics";

export function DiscoveryView({ action, city, intent, noResults }: {
  action: "discovery_theme_view" | "discovery_wizard_view";
  city?: string;
  intent?: string;
  noResults?: boolean;
}) {
  const previous = useRef<{ key: string; view: boolean; empty: boolean } | null>(null);
  useEffect(() => {
    const key = `${action}/${city ?? ""}/${intent ?? ""}`;
    const record = () => {
      if (previous.current?.key !== key) previous.current = { key, view: false, empty: false };
      const current = previous.current;
      if (!current.view) current.view = trackDiscoveryEvent(action, { city, intent });
      if (!current.empty && noResults) {
        current.empty = trackDiscoveryEvent("discovery_no_results", { surface: action === "discovery_theme_view" ? "theme" : "wizard", city, intent });
      }
    };
    record();
    const unsubscribe = subscribeAnalyticsConsent(record);
    window.addEventListener(GOOGLE_ANALYTICS_READY, record);
    return () => {
      unsubscribe();
      window.removeEventListener(GOOGLE_ANALYTICS_READY, record);
    };
  }, [action, city, intent, noResults]);
  return null;
}

type DiscoveryLinkProps = Omit<ComponentProps<typeof Link>, "onClick"> & (
  { action: "discovery_map_open"; parameters: DiscoverySurface & { event_id?: string } } |
  { action: "discovery_event_open"; parameters: DiscoverySurface & { event_id: string } }
);

export function DiscoveryLink({ action, parameters, ...props }: DiscoveryLinkProps) {
  return <Link {...props} onClick={() => trackDiscoveryEvent(action, parameters)} />;
}
