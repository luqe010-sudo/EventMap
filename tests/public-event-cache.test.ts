import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  search: vi.fn(),
  markers: vi.fn(),
  counts: vi.fn(),
  byIds: vi.fn(),
  otherDates: vi.fn(),
  bySlug: vi.fn(),
  sitemapEvents: vi.fn(),
  categoryCityRoutes: vi.fn(),
  categories: vi.fn(),
  cities: vi.fn()
}));

vi.mock("next/cache", () => ({
  revalidatePath: mocks.revalidatePath,
  revalidateTag: mocks.revalidateTag,
  unstable_cache: (callback: unknown) => callback
}));
vi.mock("@/components/HomePage", () => ({ default: () => null }));
vi.mock("@/components/EventDetailView", () => ({ default: () => null }));
vi.mock("@/lib/geocoding", () => ({ searchAddress: vi.fn() }));
vi.mock("@/lib/events", () => ({
  PUBLIC_EVENTS_MAX_RESULTS: 300,
  PUBLIC_EVENTS_PAGE_SIZE: 20,
  PUBLIC_EVENT_MARKER_LIMIT: 10000,
  searchPublicEvents: mocks.search,
  searchPublicEventMarkers: mocks.markers,
  searchPublicCategoryButtonCounts: mocks.counts,
  listPublicEventsByIds: mocks.byIds,
  listOtherPublicOccurrences: mocks.otherDates,
  getEventBySlug: mocks.bySlug,
  listPublicEventSitemapEntries: mocks.sitemapEvents,
  listPublicCategoryCityRoutes: mocks.categoryCityRoutes,
  listCategories: mocks.categories,
  getCategoryBySlugFromDb: vi.fn(),
  resolveCityLocation: vi.fn(),
  getActiveCityLocations: vi.fn(),
  getHomeData: vi.fn(),
  listEvents: vi.fn(),
  isFreeEvent: vi.fn()
}));
vi.mock("@/lib/supabase", () => ({
  createSupabaseServerClient: () => ({
    from: () => ({ select: () => ({ eq: () => ({ order: mocks.cities }) }) })
  })
}));

import { PUBLIC_MAP_MARKER_CACHE_TAG, revalidatePublicEventCache } from "@/lib/public-event-cache";
import * as searchRoute from "../app/api/events/search/route";
import * as markerRoute from "../app/api/events/markers/route";
import { POST as revalidateMarkers } from "../app/api/events/markers/revalidate/route";
import * as countRoute from "../app/api/events/category-counts/route";
import * as detailRoute from "../app/api/events/[id]/route";
import * as singularAlias from "../app/wydarzenie/[slug]/route";
import * as pluralAlias from "../app/wydarzenia/[slug]/route";
import * as sitemapIndex from "../app/sitemap.xml/route";
import * as sitemapMain from "../app/sitemap-main.xml/route";
import * as sitemapEvents from "../app/sitemap-events.xml/route";
import * as sitemapCities from "../app/sitemap-cities.xml/route";
import * as sitemapCategoryCities from "../app/sitemap-category-cities.xml/route";
import * as sitemapCategories from "../app/sitemap-categories.xml/route";
import * as homePage from "../app/page";
import * as categoryPage from "../app/[category]/page";
import * as cityPage from "../app/[category]/[city]/page";
import * as eventPage from "../app/[category]/[city]/[event]/page";
import * as locationPage from "../app/lokalizacja/page";

beforeEach(() => {
  vi.stubEnv("EVENTMAP_MAP_CACHE_SECRET", undefined);
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.search.mockResolvedValue({ events: [{ id: "event" }], totalCount: 1 });
  mocks.markers.mockResolvedValue([{ id: "event" }]);
  mocks.counts.mockResolvedValue([{ categoryId: "music", count: 1 }]);
  mocks.byIds.mockResolvedValue([{ id: "event" }]);
  mocks.otherDates.mockResolvedValue([]);
  mocks.bySlug.mockResolvedValue({ id: "event", slug: "concert", categorySlug: "koncerty", citySlug: "warszawa" });
  mocks.sitemapEvents.mockResolvedValue([]);
  mocks.categoryCityRoutes.mockResolvedValue([]);
  mocks.categories.mockResolvedValue([]);
  mocks.cities.mockResolvedValue({ data: [] });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function expectFresh(response: Response) {
  expect(response.headers.get("Cache-Control")).toBe("no-store, max-age=0");
}

describe("publication invalidation", () => {
  it("also invalidates the shared marker inventory when configured", () => {
    vi.stubEnv("EVENTMAP_MAP_CACHE_SECRET", "test-map-secret");
    revalidatePublicEventCache();
    expect(mocks.revalidateTag).toHaveBeenCalledExactlyOnceWith(PUBLIC_MAP_MARKER_CACHE_TAG);
  });

  it("invalidates all detail/listing placements so old and new URLs cannot survive a move", () => {
    revalidatePublicEventCache();
    for (const path of ["/", "/lokalizacja", "/[category]", "/[category]/[city]", "/[category]/[city]/[event]"]) {
      expect(mocks.revalidatePath).toHaveBeenCalledWith(path, "page");
    }
    expect(mocks.revalidatePath).not.toHaveBeenCalledWith("/", "layout");
    expect(mocks.revalidatePath.mock.calls.some(([path]) => /^\/(auth|account|admin|organizer)(\/|$)/.test(path))).toBe(false);
  });

  it("covers dynamic ID/slug handlers by their scoped layout tags rather than page tags", () => {
    revalidatePublicEventCache();
    for (const path of ["/api/events", "/wydarzenie", "/wydarzenia"]) {
      expect(mocks.revalidatePath).toHaveBeenCalledWith(path, "layout");
    }
    expect(mocks.revalidatePath).not.toHaveBeenCalledWith("/api/events/[id]", "page");
  });

  it("invalidates the index and every sitemap feed", () => {
    revalidatePublicEventCache();
    for (const path of ["/sitemap.xml", "/sitemap-main.xml", "/sitemap-events.xml", "/sitemap-cities.xml", "/sitemap-category-cities.xml", "/sitemap-categories.xml"]) {
      expect(mocks.revalidatePath).toHaveBeenCalledWith(path);
    }
  });
});

describe("map marker invalidation webhook", () => {
  function request(authorization?: string) {
    return new Request("https://example.invalid/api/events/markers/revalidate", {
      method: "POST",
      headers: authorization ? { Authorization: authorization } : undefined,
      body: "unused webhook body"
    });
  }

  it("is unavailable until the server secret is configured", async () => {
    const response = await revalidateMarkers(request("Bearer test-map-secret"));
    expect(response.status).toBe(404);
    expectFresh(response);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it.each([undefined, "Bearer test-map-secrex", "Bearer wrong"])("rejects invalid authorization %j", async (authorization) => {
    vi.stubEnv("EVENTMAP_MAP_CACHE_SECRET", "test-map-secret");
    const response = await revalidateMarkers(request(authorization));
    expect(response.status).toBe(401);
    expectFresh(response);
    expect(mocks.revalidateTag).not.toHaveBeenCalled();
  });

  it("invalidates only the marker tag and ignores the webhook body", async () => {
    vi.stubEnv("EVENTMAP_MAP_CACHE_SECRET", "test-map-secret");
    const response = await revalidateMarkers(request("Bearer test-map-secret"));
    expect(response.status).toBe(204);
    expectFresh(response);
    expect(mocks.revalidateTag).toHaveBeenCalledExactlyOnceWith(PUBLIC_MAP_MARKER_CACHE_TAG);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("fresh public event HTTP responses", () => {
  it.each([
    ["search", searchRoute, mocks.search],
    ["markers", markerRoute, mocks.markers],
    ["category-counts", countRoute, mocks.counts]
  ] as const)("%s reads the current inventory on each request and never caches failures", async (path, route, query) => {
    const request = new NextRequest(`https://example.invalid/api/events/${path}`);
    const first = await route.GET(request);
    expect(first.status).toBe(200);
    expectFresh(first);
    const firstBody = await first.json();

    query.mockResolvedValue(path === "search" ? { events: [], totalCount: 0 } : []);
    const withdrawn = await route.GET(request);
    expectFresh(withdrawn);
    expect(await withdrawn.json()).not.toEqual(firstBody);
    expect(query).toHaveBeenCalledTimes(2);

    query.mockRejectedValue(new Error("service unavailable"));
    const failed = await route.GET(request);
    expect(failed.status).toBe(500);
    expectFresh(failed);
  });

  it("detail changes from public content to uncached 404 after withdrawal and does not cache a service error", async () => {
    const request = new NextRequest("https://example.invalid/api/events/event");
    const context = { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" }) };
    const first = await detailRoute.GET(request, context);
    expect(first.status).toBe(200);
    expectFresh(first);
    mocks.byIds.mockResolvedValue([]);
    const withdrawn = await detailRoute.GET(request, context);
    expect(withdrawn.status).toBe(404);
    expectFresh(withdrawn);
    expect(await withdrawn.json()).not.toHaveProperty("event");
    mocks.byIds.mockRejectedValue(new Error("service unavailable"));
    const failed = await detailRoute.GET(request, context);
    expect(failed.status).toBe(500);
    expectFresh(failed);
  });

  it.each([["wydarzenie", singularAlias], ["wydarzenia", pluralAlias]] as const)("/%s does not permanently cache an old canonical redirect or an unpublished 404", async (path, route) => {
    const request = new Request(`https://example.invalid/${path}/concert`);
    const context = { params: Promise.resolve({ slug: "concert" }) };
    const initial = await route.GET(request, context);
    expect(initial.status).toBe(308);
    expectFresh(initial);
    mocks.bySlug.mockResolvedValue({ slug: "concert", categorySlug: "festiwale", citySlug: "wroclaw" });
    const moved = await route.GET(request, context);
    expect(moved.headers.get("location")).toBe("https://example.invalid/festiwale/wroclaw/concert");
    expect(moved.headers.get("location")).not.toBe(initial.headers.get("location"));
    expectFresh(moved);
    mocks.bySlug.mockResolvedValue(null);
    const withdrawn = await route.GET(request, context);
    expect(withdrawn.status).toBe(404);
    expectFresh(withdrawn);
  });

  it("does not serve a withdrawn event from a previously requested sitemap", async () => {
    mocks.sitemapEvents.mockResolvedValue([{ path: "/koncerty/warszawa/concert", lastmod: "2026-10-06T10:00:00Z" }]);
    const before = await sitemapEvents.GET();
    expectFresh(before);
    expect(await before.text()).toContain("/koncerty/warszawa/concert");
    mocks.sitemapEvents.mockResolvedValue([]);
    const after = await sitemapEvents.GET();
    expectFresh(after);
    expect(await after.text()).not.toContain("/koncerty/warszawa/concert");
  });

  it.each([
    ["index", sitemapIndex], ["main", sitemapMain], ["events", sitemapEvents],
    ["cities", sitemapCities], ["category-cities", sitemapCategoryCities], ["categories", sitemapCategories]
  ] as const)("%s sitemap has no separate browser/CDN lifetime", async (_name, route) => {
    expectFresh(await route.GET());
  });

  it("disables full route/ISR caches as well as HTTP caches on every public data surface", () => {
    for (const route of [homePage, categoryPage, cityPage, eventPage, locationPage, searchRoute, markerRoute, countRoute, detailRoute, singularAlias, pluralAlias, sitemapIndex, sitemapMain, sitemapEvents, sitemapCities, sitemapCategoryCities, sitemapCategories]) {
      expect(route.dynamic).toBe("force-dynamic");
    }
  });
});
