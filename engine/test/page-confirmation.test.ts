// Facts confirmed on the event's own page during enrichment (2026-12-01, "mnóstwo wydarzeń do ręcznego
// zatwierdzania"): the same quality rules score the event again. Synthetic fixtures only.

import { describe, expect, it } from "vitest";
import { confirmFromEventPage, rescoreAfterConfirmation } from "../src/enrich.ts";
import type { EventFacts } from "../src/facts.ts";
import { assessQuality } from "../src/quality.ts";

const now = new Date("2026-12-01T12:00:00Z");

function facts(patch: Partial<EventFacts> & Record<string, unknown> = {}): EventFacts {
  return {
    externalId: "e1", title: "Recital fortepianowy Anny Nowak", startAt: "2026-12-11T23:00:00.000Z", endAt: null, isAllDay: true,
    venueName: "Centrum Kultury Przykład", address: null, city: "Oświęcim", postalCode: null, latitude: 50.03, longitude: 19.2,
    priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN", url: "https://ck.example.pl/wydarzenia/recital/",
    status: "scheduled", organizerName: null, keywords: [], method: "json_api", pin: "venue", venueAssumed: true, ...patch
  } as EventFacts;
}

function page(event: Record<string, unknown>, body = ""): string {
  return `<html><head><script type="application/ld+json">${JSON.stringify({ "@context": "https://schema.org", "@type": "Event", ...event })}</script></head><body>${body}</body></html>`;
}

const recital = {
  name: "Recital fortepianowy Anny Nowak", startDate: "2026-12-12T18:00:00+01:00", endDate: "2026-12-12T19:30:00+01:00",
  location: { "@type": "Place", name: "Centrum Kultury Przykład", address: { "@type": "PostalAddress", streetAddress: "ul. Słoneczna 1", addressLocality: "Oświęcim" } },
  offers: { price: "30", priceCurrency: "PLN" }
};

describe("confirmation on the event's own page", () => {
  it("fills the time, confirms the assumed venue and adds its street and price", () => {
    const { facts: next, confirmed } = confirmFromEventPage(facts(), page(recital), "https://ck.example.pl/wydarzenia/recital/", now);
    expect(confirmed).toEqual(expect.arrayContaining(["time", "venue", "address", "price"]));
    expect(next).toMatchObject({ isAllDay: false, startAt: "2026-12-12T17:00:00.000Z", venueAssumed: false, address: "ul. Słoneczna 1", priceType: "paid", priceMin: 30 });
  });

  it("raises the score with the unchanged rules and keeps the category evidence", () => {
    const before = facts();
    const first = assessQuality(before, { cityId: "c1", categorySlug: "koncerty", categoryFromAi: true, sourceKind: "institution", now });
    const { facts: next } = confirmFromEventPage(before, page(recital), before.url, now);
    const again = rescoreAfterConfirmation(next, first.issues, { cityId: "c1", categorySlug: "koncerty", sourceKind: "institution", now });
    expect(first.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(["venue_assumed", "time_unknown", "category_ai"]));
    expect(again!.issues.map(issue => issue.code)).toEqual(["category_ai"]);
    expect(again!.score).toBeGreaterThan(first.score);
  });

  it("never moves the date, never takes another venue and ignores a different event", () => {
    const otherDay = confirmFromEventPage(facts(), page({ ...recital, startDate: "2026-12-13T18:00:00+01:00", endDate: undefined }), "https://ck.example.pl/x", now);
    expect(otherDay.confirmed).toEqual([]);
    const otherVenue = confirmFromEventPage(facts(), page({ ...recital, location: { "@type": "Place", name: "Hala Sportowa Miejska", address: "ul. Sportowa 5, Oświęcim" } }), "https://ck.example.pl/x", now);
    expect(otherVenue.confirmed).not.toContain("venue");
    expect(otherVenue.facts.venueAssumed).toBe(true);
    expect(otherVenue.facts.address).toBeNull();
    const otherEvent = confirmFromEventPage(facts(), page({ ...recital, name: "Warsztaty ceramiczne dla dzieci" }), "https://ck.example.pl/x", now);
    expect(otherEvent.confirmed).toEqual([]);
  });

  it("never takes a midnight from the page as the start time", () => {
    const midnight = confirmFromEventPage(facts(), page({ ...recital, startDate: "2026-12-12T00:00:00+01:00", endDate: undefined }), "https://ck.example.pl/x", now);
    expect(midnight.confirmed).not.toContain("time");
    expect(midnight.facts.isAllDay).toBe(true);
  });

  it("confirms a plain-HTML listing item seen on its own page", () => {
    const listing = facts({ method: "html", venueAssumed: undefined, isAllDay: false, startAt: "2026-12-12T17:00:00.000Z", evidence: { reader: "listing", confirmedByDetail: false, yearInferred: false, venueAssumed: false } });
    const html = `<html><body><main><article><h1>Recital fortepianowy Anny Nowak</h1><p>Termin: 12 grudnia 2026, godz. 18:00</p>
      <p>Zapraszamy na wieczór z muzyką Chopina w wykonaniu pianistki, laureatki konkursów krajowych i międzynarodowych.</p></article></main></body></html>`;
    const { facts: next, confirmed } = confirmFromEventPage(listing, html, listing.url, now);
    expect(confirmed).toContain("event");
    expect((next as EventFacts & { evidence: { confirmedByDetail: boolean } }).evidence.confirmedByDetail).toBe(true);
  });

  it("keeps the stored score when the event would now fail", () => {
    const started = facts({ isAllDay: false, startAt: "2026-12-01T11:00:00.000Z", venueAssumed: false });
    expect(rescoreAfterConfirmation(started, [], { cityId: "c1", categorySlug: "koncerty", sourceKind: "institution", now })).toBeNull();
  });
});
