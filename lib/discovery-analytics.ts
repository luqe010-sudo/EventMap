import { readAnalyticsConsent } from "@/lib/analytics-consent";
import type { EventAnalyticsType } from "@/lib/event-analytics-contract";

type DiscoveryLocation = { city?: string; intent?: string };
export type DiscoverySurface = DiscoveryLocation & { surface: "theme" | "wizard" };

type DiscoveryEvents = {
  discovery_theme_view: DiscoveryLocation;
  discovery_wizard_view: DiscoveryLocation;
  discovery_wizard_search: DiscoveryLocation & { count: number; date: string; budget: string; audience?: string; mood?: string };
  discovery_no_results: DiscoverySurface & { date?: string; budget?: string };
  discovery_surprise: { event_id: string };
  discovery_event_open: DiscoverySurface & { event_id: string };
  discovery_event_save: DiscoverySurface & { event_id: string };
  discovery_map_open: DiscoverySurface & { event_id?: string };
  event_detail_action: { event_id: string; action: Exclude<EventAnalyticsType, "view">; destination?: "organizer" | "source" };
};

export const GOOGLE_ANALYTICS_READY = "eventmap:ga-ready";

/** Pass only catalog identifiers and predefined choice values. */
export function trackDiscoveryEvent<Action extends keyof DiscoveryEvents>(action: Action, parameters: DiscoveryEvents[Action]): boolean {
  if (readAnalyticsConsent() !== "accepted" || typeof window.gtag !== "function") return false;
  window.gtag("event", action, parameters);
  return true;
}
