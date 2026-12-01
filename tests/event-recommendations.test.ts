import { describe, expect, it } from "vitest";
import { readRecommendationRequest, recommendationSearch, type RecommendationRequest } from "../lib/event-recommendations";
import type { PublicRankedEventCandidate } from "../lib/events";

const now = new Date("2026-10-23T21:55:00Z");
const centre = { latitude: 51.1079, longitude: 17.0385 };
const input: RecommendationRequest = {
  location: { kind: "point", ...centre }, date: "tomorrow", customDate: "", radiusKm: 25,
  mood: "any", audience: "any", budget: "any"
};

function candidate(overrides: Partial<PublicRankedEventCandidate> = {}): PublicRankedEventCandidate {
  return {
    id: "event-1", title: "Koncert", categorySlug: "koncerty", start_at: "2026-10-24T15:00:00Z", end_at: null,
    is_all_day: false, updated_at: null, price_type: "free", price_min: null, price_max: null, currency: "PLN",
    is_verified: false, short_description: null, main_image_url: null, ...centre, citySlug: "wroclaw", tags: [],
    venueName: null, venueAddress: null, locationId: null, confidence_score: null, source_quality_score: null, sources: [], ...overrides
  };
}

describe("recommendation request", () => {
  it("validates the date, city and choice enums before any inventory read", () => {
    expect(readRecommendationRequest(input, now)).toEqual(input);
    expect(readRecommendationRequest({ ...input, date: "custom", customDate: "2026-10-22" }, now)).toBeNull();
    expect(readRecommendationRequest({ ...input, date: "custom", customDate: "2026-02-29" }, now)).toBeNull();
    expect(readRecommendationRequest({ ...input, location: { kind: "city", slug: "wroclaw,private" } }, now)).toBeNull();
    expect(readRecommendationRequest({ ...input, location: { kind: "point", latitude: 91, longitude: 19 } }, now)).toBeNull();
    expect(readRecommendationRequest({ ...input, radiusKm: "25" }, now)).toBeNull();
    expect(readRecommendationRequest({ ...input, mood: "__proto__" }, now)).toBeNull();
  });

  it("uses Warsaw midnight and the daylight saving transition", () => {
    const { options, rank } = recommendationSearch({ ...input, date: "weekend" }, now);
    expect(options).toMatchObject({ dateFrom: "2026-10-23T22:00:00.000Z", dateTo: "2026-10-25T23:00:00.000Z", radiusKm: 25 });
    expect(rank(candidate({ start_at: "2026-10-25T22:59:00Z" }))).not.toBeNull();
    expect(rank(candidate({ start_at: "2026-10-25T23:00:00Z" }))).toBeNull();
    const next = recommendationSearch({ ...input, date: "next-weekend" }, now).options;
    expect(next).toMatchObject({ dateFrom: "2026-10-30T23:00:00.000Z", dateTo: "2026-11-01T23:00:00.000Z" });
  });
});

describe("recommendation ranking", () => {
  it("keeps ongoing events and excludes finished or out of range events", () => {
    const { rank } = recommendationSearch(input, now);
    expect(rank(candidate({ start_at: "2026-10-23T20:00:00Z", end_at: "2026-10-24T01:00:00Z" }))).not.toBeNull();
    expect(rank(candidate({ start_at: "2026-10-23T20:00:00Z", end_at: "2026-10-23T22:00:00Z" }))).toBeNull();
    expect(rank(candidate({ latitude: 52.1 }))).toBeNull();
    expect(rank(candidate({ longitude: null }))).toBeNull();
  });

  it("accepts only documented prices for a declared budget", () => {
    const { rank } = recommendationSearch({ ...input, budget: "max-50" }, now);
    expect(rank(candidate())).not.toBeNull();
    expect(rank(candidate({ price_type: "paid", price_min: 35, price_max: 70 }))).not.toBeNull();
    expect(rank(candidate({ price_type: "paid", price_min: 70, price_max: 80 }))).toBeNull();
    expect(rank(candidate({ price_type: "unknown", price_min: 0 }))).toBeNull();
    expect(rank(candidate({ price_type: "paid", price_min: 10, currency: "EUR" }))).toBeNull();
    expect(recommendationSearch({ ...input, budget: "free" }, now).rank(candidate({ price_type: "paid", price_min: 0 }))).toBeNull();
  });

  it("uses explicit family and indoor evidence, including published semantic tags", () => {
    const { rank } = recommendationSearch({ ...input, audience: "children", mood: "indoor" }, now);
    expect(rank(candidate({ title: "Warsztaty dla dzieci", tags: ["pod-dachem"] }))).not.toBeNull();
    expect(rank(candidate({ title: "Warsztaty dla dzieci" }))).toBeNull();
    expect(rank(candidate({ title: "Warsztaty tylko dla dorosłych w sali", categorySlug: "rodzinne" }))).toBeNull();
  });

  it("weights documented adult preference, proximity, timing and source quality", () => {
    const { rank } = recommendationSearch({ ...input, audience: "couple" }, now);
    const baseline = rank(candidate())!.score;
    expect(rank(candidate({ title: "Koncert dla par" }))!.score).toBeGreaterThan(baseline);
    expect(rank(candidate({ latitude: 51.2 }))!.score).toBeLessThan(baseline);
    expect(rank(candidate({ start_at: "2026-10-24T01:00:00Z" }))!.score).toBeGreaterThan(baseline);
    expect(rank(candidate({ is_verified: true, sources: [{ source_url: "https://example.test/events", last_seen_at: "2026-10-22T16:00:00Z" }] }))!.score)
      .toBeGreaterThan(baseline);
  });
});
