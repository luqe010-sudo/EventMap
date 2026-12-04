import { describe, expect, it } from "vitest";
import { isFamilyEvent, legacyCategoryRedirectPath, legacyCategoryTarget } from "../lib/category-taxonomy";
import { categoryLookColor, findCategoryLook } from "../components/CategoryLook";
import { mapPinColor } from "../lib/map-category-palette";
import { toPluralCategorySlug } from "../lib/slugs";
import { getEventCategoryCoverPhoto } from "../lib/event-cover-media";
import { buildDiscoverySections } from "../lib/event-discovery";
import type { EventItem } from "../lib/events";

describe("old category slugs", () => {
  it("lead to the merged category or the tag that replaces them", () => {
    expect(legacyCategoryTarget("kabaret")).toEqual({ kind: "category", slug: "stand-up" });
    expect(legacyCategoryTarget("kabarety")).toEqual({ kind: "category", slug: "stand-up" });
    expect(legacyCategoryTarget("mecze")).toEqual({ kind: "category", slug: "sport" });
    expect(legacyCategoryTarget("dozynki")).toEqual({ kind: "category", slug: "festyny" });
    expect(legacyCategoryTarget("dożynki")).toEqual({ kind: "category", slug: "festyny" });
    expect(legacyCategoryTarget("rodzinne")).toEqual({ kind: "tag", slug: "dla-dzieci" });
    expect(legacyCategoryTarget("rodzina")).toEqual({ kind: "tag", slug: "dla-dzieci" });
    expect(legacyCategoryTarget("charytatywne")).toEqual({ kind: "tag", slug: "charytatywne" });
  });

  it("are not redirected when they are kept or unknown", () => {
    for (const slug of ["koncerty", "kultura", "imprezy", "stand-up", "warszawa", "teatr"]) {
      expect(legacyCategoryTarget(slug)).toBeNull();
      expect(legacyCategoryRedirectPath([slug, "krakow"])).toBeNull();
    }
    expect(legacyCategoryRedirectPath([])).toBeNull();
  });

  it("keep the rest of the path and the query for merged categories", () => {
    expect(legacyCategoryRedirectPath(["kabarety"])).toBe("/stand-up");
    expect(legacyCategoryRedirectPath(["Mecze", "krakow"], { cena: "free" })).toBe("/sport/krakow?cena=free");
    expect(legacyCategoryRedirectPath(["dozynki", "dzis"])).toBe("/festyny/dzis");
    expect(legacyCategoryRedirectPath(["kabarety", "krakow", "weekend"])).toBe("/stand-up/krakow/weekend");
    expect(legacyCategoryRedirectPath(["mecze", "lokalizacja"], { lat: "50.06", lng: "19.94", radius: "30" }))
      .toBe("/sport/lokalizacja?lat=50.06&lng=19.94&radius=30");
  });

  it("send tag targets to /tag/<slug>[/<city>] with time words as the date filter", () => {
    expect(legacyCategoryRedirectPath(["rodzinne"])).toBe("/tag/dla-dzieci");
    expect(legacyCategoryRedirectPath(["rodzinne", "krakow"])).toBe("/tag/dla-dzieci/krakow");
    expect(legacyCategoryRedirectPath(["rodzinne", "weekend"])).toBe("/tag/dla-dzieci?kiedy=weekend");
    expect(legacyCategoryRedirectPath(["rodzinne", "krakow", "dzis"])).toBe("/tag/dla-dzieci/krakow?kiedy=today");
    expect(legacyCategoryRedirectPath(["charytatywne", "ten-tydzien"], { kiedy: "all" })).toBe("/tag/charytatywne?kiedy=all");
    expect(legacyCategoryRedirectPath(["charytatywne", "lokalizacja"], { lat: "52.2", lng: "21" })).toBe("/tag/charytatywne?lat=52.2&lng=21");
  });

  it("keep the existing URL form of categories before the migration", () => {
    expect(toPluralCategorySlug("kabaret")).toBe("kabarety");
    expect(toPluralCategorySlug("mecze")).toBe("mecze");
    expect(toPluralCategorySlug("koncert")).toBe("koncerty");
  });
});

describe("family events", () => {
  it("come from the old category or the #DlaDzieci tag", () => {
    expect(isFamilyEvent({ categorySlug: "rodzinne", tags: [] })).toBe(true);
    expect(isFamilyEvent({ categorySlug: "teatr", tags: ["dla-dzieci"] })).toBe(true);
    expect(isFamilyEvent({ categorySlug: "teatr", tags: ["jazz"] })).toBe(false);
    expect(isFamilyEvent({ categorySlug: null })).toBe(false);
  });
});

describe("look of the new categories", () => {
  it("has an icon, a colour and a map pin for every new slug", () => {
    for (const slug of ["teatr", "wystawy", "kino", "warsztaty", "turystyka", "kulinaria", "gry"]) {
      const option = { slug, name: slug, color: null };
      expect(findCategoryLook(option)?.slug).toBe(slug);
      expect(categoryLookColor(option)).toMatch(/^#[0-9a-f]{6}$/);
      expect(mapPinColor(slug)).not.toBe(mapPinColor("nieznana"));
      expect(getEventCategoryCoverPhoto({ title: "Wydarzenie", categorySlug: slug })).toBeDefined();
    }
  });
});

describe("discovery shelf for children", () => {
  it("includes events tagged #DlaDzieci in another category", () => {
    const now = new Date("2026-11-24T12:00:00Z");
    const item = (id: string, values: Partial<EventItem>) => ({
      event: { id, title: "Wydarzenie", startDate: "2026-11-27T18:00:00+01:00", end_at: null, categorySlug: "koncerty", price_type: "unknown", price: "Cena nieznana", tags: [], ...values } as EventItem,
      distanceKm: 2
    });
    const family = buildDiscoverySections([
      item("old", { categorySlug: "rodzinne" }),
      item("tagged", { categorySlug: "teatr", tags: ["dla-dzieci"] }),
      item("other", { categorySlug: "teatr" })
    ], { now, dateFilter: "weekend" }).find((section) => section.id === "family");
    expect(family?.events.map(({ event }) => event.id)).toEqual(["old", "tagged"]);
  });
});
