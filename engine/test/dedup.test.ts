import { describe, expect, it } from "vitest";
import { canonicalEventUrl, eventTitleSimilarity, isDateOnly, isSameEvent } from "../src/quality.ts";
import { engineSourceOf } from "../src/supabase.ts";

// Pairs taken from duplicates found in Supabase on 2026-12-01 (curated record first, engine record second).
describe("isSameEvent — real duplicates", () => {
  it("date-only engine record matches a timed curated record the same day (Stodoła before the hour quirk)", () => {
    expect(isSameEvent(
      { title: "Ich Troje & Przyjaciele — koncert w Warszawie", startAt: "2026-12-05T18:00:00+00:00", city: "Warszawa" },
      { title: "ICH TROJE & PRZYJACIELE", startAt: "2026-12-04T23:00:00+00:00", isAllDay: true, city: "Warszawa", sourceId: 1 }
    )).toBe(true);
    expect(isSameEvent(
      { title: "Julia Pietrucha — Parsley X w Tarnowie", startAt: "2026-12-06T19:00:00+00:00", city: "Tarnów", url: "https://ftp.tck.pl/wydarzenia/482,koncert-julia-pietrucha-parsley-x" },
      { title: "Koncert: Julia Pietrucha - Parsley X", startAt: "2026-12-05T23:00:00+00:00", isAllDay: true, city: "Tarnów", sourceId: 125, url: "https://old.tck.pl/wydarzenia/482,koncert-julia-pietrucha-parsley-x" }
    )).toBe(true);
  });

  it("ignores editorial decorations: city, '— koncert', date in brackets, year", () => {
    expect(isSameEvent(
      { title: "Cosmic Gate — noc trance w Warszawie", startAt: "2026-12-18T21:30:00+00:00", city: "Warszawa" },
      { title: "Cosmic Gate", startAt: "2026-12-18T22:30:00+00:00", city: "Warszawa", sourceId: 2 }
    )).toBe(true);
    expect(isSameEvent(
      { title: "Dżem — koncert w Warszawie (4 grudnia)", startAt: "2026-12-04T18:00:00+00:00", city: "Warszawa" },
      { title: "DŻEM", startAt: "2026-12-04T18:00:00+00:00", city: "Warszawa", sourceId: 1 }
    )).toBe(true);
    expect(isSameEvent(
      { title: "Forest Festival 2026", startAt: "2026-07-25T18:00:00+00:00", city: "Sopot" },
      { title: "Forest Festival", startAt: "2026-07-25T18:00:00+00:00", city: "Sopot", sourceId: 9 }
    )).toBe(true);
  });

  it("same organiser page from another source counts even when titles diverge", () => {
    expect(isSameEvent(
      { title: "Rhapsody of Fire + Serious Black — koncert w Warszawie", startAt: "2027-02-06T18:00:00+00:00", city: "Warszawa", url: "https://www.stodola.pl/koncerty/motorcultor-across-europe-tour-2027-137100.html" },
      { title: "MOTORCULTOR ACROSS EUROPE TOUR 2027: RHAPSODY OF FIRE, SERIOUS BLACK, WIND ROSE", startAt: "2027-02-06T18:00:00+00:00", city: "Warszawa", sourceId: 1, url: "https://stodola.pl/koncerty/motorcultor-across-europe-tour-2027-137100.html/" }
    )).toBe(true);
  });
});

describe("isSameEvent — must stay separate", () => {
  it("two showings from one source at different hours", () => {
    expect(isSameEvent(
      { title: "Spektakl „Rodzinne rewolucje”", startAt: "2026-12-12T15:00:00+00:00", city: "Grudziądz", sourceId: 8 },
      { title: "Spektakl „Rodzinne rewolucje”", startAt: "2026-12-12T17:30:00+00:00", city: "Grudziądz", sourceId: 8 }
    )).toBe(false);
  });

  it("different days, or times far apart", () => {
    expect(isSameEvent(
      { title: "Dżem", startAt: "2026-12-04T18:00:00+00:00", city: "Warszawa" },
      { title: "Dżem", startAt: "2026-12-05T18:00:00+00:00", city: "Warszawa", sourceId: 1 }
    )).toBe(false);
    // Two New Year's Eve concerts, 18:00 and 21:00 local.
    expect(isSameEvent(
      { title: "Sylwester z Orkiestrą — koncert w Płocku o 21:00", startAt: "2026-12-31T20:00:00+00:00", city: "Płock" },
      { title: "SYLWESTER Z ORKIESTRĄ", startAt: "2026-12-31T17:00:00+00:00", city: "Płock", sourceId: 40 }
    )).toBe(false);
  });

  it("a one-word title is not contained in every party that day", () => {
    for (const title of ["Sylwester z Prywatką", "Sylwester w Kawonie", "Sylwester z Gwiazdami"]) {
      expect(isSameEvent(
        { title: "Sylwester 2026/2027", startAt: "2026-12-30T23:00:00+00:00", isAllDay: true, city: "Zielona Góra", sourceId: 117 },
        { title, startAt: "2026-12-30T23:00:00+00:00", isAllDay: true, city: "Zielona Góra", sourceId: 300 }
      )).toBe(false);
    }
  });

  it("one source listing two date-only items with different titles", () => {
    expect(isSameEvent(
      { title: "Jarmark św. Mikołaja 2026", startAt: "2026-12-02T23:00:00+00:00", isAllDay: true, city: "Grudziądz", sourceId: 8 },
      { title: "Jarmark św. Mikołaja 2026 | Dzień I", startAt: "2026-12-02T23:00:00+00:00", isAllDay: true, city: "Grudziądz", sourceId: 8 }
    )).toBe(false);
  });

  it("different events at one venue the same evening", () => {
    expect(isSameEvent(
      { title: "Urodziny - Teatr Śląski", startAt: "2026-12-01T18:00:00+00:00", city: "Katowice", sourceId: 7 },
      { title: "Krzyżacy - Teatr Śląski", startAt: "2026-12-01T18:00:00+00:00", city: "Katowice", sourceId: 5 }
    )).toBe(false);
    const suffix = " - Teatr Śląski im. St. Wyspiańskiego w Katowicach";
    for (const other of ["Nim skończy się noc…", "Wycinka | Teatr Polski w Podziemiu Wrocław", "Strach zżera duszę | INTERPRETACJE"]) {
      expect(isSameEvent(
        { title: `Urodziny${suffix}`, startAt: "2026-12-01T18:00:00+00:00", city: "Katowice", sourceId: 2351 },
        { title: `${other}${suffix}`, startAt: "2026-12-01T18:00:00+00:00", city: "Katowice", sourceId: 2351 }
      )).toBe(false);
    }
    // A shared listing page is not an event page: different titles stay apart.
    expect(isSameEvent(
      { title: "Jarmark świąteczny", startAt: "2026-12-10T10:00:00+00:00", city: "Piła", url: "https://rck.pila.pl/program" },
      { title: "Bieg Mikołajów", startAt: "2026-12-10T10:00:00+00:00", city: "Piła", sourceId: 13, url: "https://rck.pila.pl/program/" }
    )).toBe(false);
  });
});

describe("helpers", () => {
  it("date-only detection", () => {
    expect(isDateOnly({ startAt: "2026-12-04T23:00:00Z" })).toBe(true); // 00:00 in Warsaw (winter)
    expect(isDateOnly({ startAt: "2026-07-04T22:00:00Z" })).toBe(true); // 00:00 in Warsaw (summer)
    expect(isDateOnly({ startAt: "2026-12-04T18:00:00Z" })).toBe(false);
    expect(isDateOnly({ startAt: "2026-12-04T18:00:00Z", isAllDay: true })).toBe(true);
  });

  it("canonical URL drops mirrors, scheme, query and trailing slash; home pages are ignored", () => {
    expect(canonicalEventUrl("https://old.tck.pl/wydarzenia/481,x/?utm=1#a")).toBe("tck.pl/wydarzenia/481,x");
    expect(canonicalEventUrl("http://www.tck.pl/wydarzenia/481,x")).toBe("tck.pl/wydarzenia/481,x");
    expect(canonicalEventUrl("https://tck.pl/")).toBeNull();
    expect(canonicalEventUrl("not a url")).toBeNull();
  });

  it("inflected city names are ignored in titles", () => {
    expect(eventTitleSimilarity("Myslovitz — koncert w Warszawie", "MYSLOVITZ", "Warszawa")).toBe(1);
    expect(eventTitleSimilarity("Król Maciuś Pierwszy — musical w Gorzowie", "MUSICAL KRÓL MACIUŚ PIERWSZY", "Gorzów Wielkopolski")).toBeGreaterThanOrEqual(0.8);
  });

  it("reads the engine source id from the marker", () => {
    expect(engineSourceOf("EventMap engine v1; source=125; key=abc; url=x")).toBe(125);
    expect(engineSourceOf("EventMap curated import v1; key=abc")).toBeNull();
    expect(engineSourceOf(null)).toBeNull();
  });
});
