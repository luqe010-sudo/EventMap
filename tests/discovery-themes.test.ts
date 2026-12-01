import { describe, expect, it } from "vitest";
import { discoveryThemeWindow, discoveryWindowLabel, evaluateDiscoveryThemes } from "../lib/discovery-theme-rules";
import { cityDiscoveryLinks, findDiscoveryTheme } from "../lib/discovery-themes";
import type { PublicRankedEventCandidate } from "../lib/events";

const now = new Date("2026-11-27T18:00:00+01:00");

function event(id: string, fields: Partial<PublicRankedEventCandidate> = {}): PublicRankedEventCandidate {
  return {
    id, title: `Wydarzenie ${id}`, categorySlug: "inne", tags: [],
    start_at: "2026-11-28T19:00:00+01:00", end_at: null, is_all_day: false, updated_at: null,
    price_type: "unknown", price_min: null, price_max: null, currency: "PLN",
    citySlug: "wroclaw", venueName: "Centrum kultury", venueAddress: null, locationId: null, latitude: 51.1, longitude: 17,
    is_verified: false, main_image_url: null, short_description: null, confidence_score: null, source_quality_score: null,
    sources: [{ source_url: "https://example.test/program", last_seen_at: null }], ...fields,
  };
}

describe("discovery theme windows", () => {
  it("uses Warsaw midnight for today and tomorrow across the UTC date boundary", () => {
    const time = new Date("2026-11-27T23:15:00Z");
    expect(discoveryThemeWindow("today", time).start.toISOString()).toBe("2026-11-27T23:00:00.000Z");
    expect(discoveryWindowLabel(discoveryThemeWindow("tomorrow", time))).toBe("29 listopada");
  });

  it("keeps the next weekend separate on Sunday evening and crosses daylight saving time", () => {
    const sunday = new Date("2026-11-29T18:00:00+01:00");
    expect(discoveryWindowLabel(discoveryThemeWindow("weekend", sunday))).toBe("5 grudnia – 6 grudnia");
    expect(discoveryWindowLabel(discoveryThemeWindow("next-weekend", sunday))).toBe("12 grudnia – 13 grudnia");

    const march = new Date("2027-03-16T13:15:00Z");
    const weekend = discoveryThemeWindow("next-weekend", march);
    expect(weekend.start.toISOString()).toBe("2027-03-26T23:00:00.000Z");
    expect(weekend.end.toISOString()).toBe("2027-03-28T22:00:00.000Z");
  });

  it("retains canonical URLs for the existing city intents", () => {
    expect(findDiscoveryTheme("dzisiaj")?.slug).toBe("dzis");
    expect(findDiscoveryTheme("w-weekend")?.slug).toBe("weekend");
    expect(findDiscoveryTheme("pod-dachem")?.slug).toBe("gdy-pada");
    expect(cityDiscoveryLinks("wroclaw").map(({ href }) => href)).toEqual([
      "/wroclaw/dzis", "/wroclaw/jutro", "/wroclaw/weekend", "/wroclaw/za-darmo", "/wroclaw/z-dziecmi", "/wroclaw/na-randke", "/wroclaw/w-okolicy",
    ]);
  });
});

describe("discovery theme qualification", () => {
  it("keeps active events, excludes ended events and uses several qualified intents per record", () => {
    const matches = evaluateDiscoveryThemes([
      event("family", { title: "Warsztaty dla dzieci", price_type: "free" }),
      event("unknown", { price_min: 0 }),
      event("ends-now", { start_at: "2026-11-27T14:00:00+01:00", end_at: now.toISOString() }),
      event("ongoing", { start_at: "2026-11-27T14:00:00+01:00", end_at: "2026-11-27T20:00:00+01:00" }),
      event("monday", { start_at: "2026-11-30T00:00:00+01:00" }),
    ], now);
    expect(matches.get("dzis")?.events.map(({ id }) => id)).toEqual(["ongoing"]);
    expect(matches.get("weekend")?.events.map(({ id }) => id)).toEqual(["family", "unknown"]);
    expect(matches.get("za-darmo")?.events.map(({ id }) => id)).toEqual(["family"]);
    expect(matches.get("do-50-zl")?.events.map(({ id }) => id)).toEqual(["family"]);
    expect(matches.get("z-dziecmi")?.events.map(({ id }) => id)).toEqual(["family"]);
    expect(matches.get("na-randke")?.events).toEqual([]);
  });

  it("requires a useful choice of complete records and keeps only the preferred duplicate", () => {
    const candidates = [event("a"), event("b"), event("c")];
    const matches = evaluateDiscoveryThemes(candidates, now);
    expect(matches.get("weekend")?.indexable).toBe(true);
    expect(matches.get("jutro")?.indexable).toBe(false);
    expect(evaluateDiscoveryThemes(candidates.map((item) => ({ ...item, sources: [] })), now).get("weekend")?.indexable).toBe(false);
    expect(evaluateDiscoveryThemes(candidates, now, { regional: true }).get("weekend")?.indexable).toBe(false);
    candidates[2].citySlug = "olawa";
    expect(evaluateDiscoveryThemes(candidates, now, { regional: true }).get("weekend")?.indexable).toBe(true);
  });

  it("gates a nearby page on real additional localities", () => {
    const candidates = [event("a"), event("b"), event("c")];
    const options = { nearbyCitySlug: "wroclaw" };
    expect(evaluateDiscoveryThemes(candidates, now, options).get("w-okolicy")?.indexable).toBe(false);
    candidates[2].citySlug = "olawa";
    expect(evaluateDiscoveryThemes(candidates, now, options).get("w-okolicy")?.indexable).toBe(true);
  });
});
