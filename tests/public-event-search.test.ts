import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", () => ({ createSupabaseServerClient: vi.fn() }));

import { createSupabaseServerClient } from "../lib/supabase";
import { getActiveCityLocations, listOtherPublicOccurrences, listPublicEventsByIds, mapCityPageToLocation, rankPublicEvents, readPublicMarkerInventory, resolveCityLocation, searchPublicCategoryButtonCounts, searchPublicEventMarkers, searchPublicEvents, type CityPage } from "../lib/events";

type Row = Record<string, unknown>;
type Trace = { table: string; selection: string; methods: Array<[string, ...unknown[]]>; from: number; to: number };
const traces: Trace[] = [];
const centre = { latitude: 52.2297, longitude: 21.0122 };
const city = { id: "warszawa-id", name: "Warszawa", slug: "warszawa", is_active: true, ...centre };

function event(id: string, overrides: Row = {}): Row {
  return {
    id, title: id, slug: id, start_at: "2026-10-07T10:00:00Z", end_at: null,
    status: "published", visibility: "public", is_cancelled: false, is_featured: false,
    category_id: "concert-id", price_type: "free", price_min: null, price_max: null,
    category: { name: "Koncert", slug: "koncert", icon: "music", color: "#8b5cf6" },
    location: { id: `location-${id}`, city_id: city.id, name: "Klub", address: "ul. Testowa 1", ...centre, city },
    sources: [], organizer: null, ...overrides
  };
}

function valueAt(row: Row, path: string): unknown {
  return path.split(".").reduce<unknown>((value, key) => value && typeof value === "object" ? (value as Row)[key] : undefined, row);
}

function mockDatabase(
  events: Row[],
  cities: Row[] = [city],
  options: { maxRows?: number; count?: number | null; emptyAfter?: number; failedAfter?: number; hydrationMissing?: string; changedCountAfter?: number; duplicateAfter?: number; hydrationMoved?: boolean; classificationBlocked?: boolean; tables?: Record<string, Row[]>; blockedTables?: string[] } = {}
) {
  const tables: Record<string, Row[]> = { events, cities, categories: [], ...options.tables };
  function from(table: string) {
    const trace: Trace = { table, selection: "", methods: [], from: 0, to: Number.MAX_SAFE_INTEGER };
    traces.push(trace);
    const filters: Array<(row: Row) => boolean> = [];
    const orders: string[] = [];
    let single = false;
    function result() {
      let rows = [...(tables[table] ?? [])].filter(row => filters.every(filter => filter(row)));
      if (table === "events" && trace.selection.includes("description") && options.hydrationMissing) {
        rows = rows.filter(row => row.id !== options.hydrationMissing);
      }
      rows.sort((first, second) => {
        for (const key of orders) {
          const comparison = String(valueAt(first, key)).localeCompare(String(valueAt(second, key)));
          if (comparison) return comparison;
        }
        return 0;
      });
      const count = "count" in options && table === "events" ? options.count :
        options.changedCountAfter != null && trace.from >= options.changedCountAfter ? rows.length + 1 : rows.length;
      const sliced = options.emptyAfter != null && trace.from >= options.emptyAfter ? [] : rows.slice(trace.from, Math.min(trace.to + 1, trace.from + (options.maxRows ?? 1000)));
      if (options.duplicateAfter != null && trace.from >= options.duplicateAfter && sliced.length) sliced[0] = rows[0];
      if (options.hydrationMoved && trace.selection.includes("description")) {
        for (let index = 0; index < sliced.length; index++) sliced[index] = { ...sliced[index], location: { ...(sliced[index].location as Row), latitude: centre.latitude + 0.001 } };
      }
      const error = (options.classificationBlocked && trace.selection.includes("classificationTags")) || options.blockedTables?.includes(table)
        ? { code: "42501", message: "permission denied for table event_tags" }
        : options.failedAfter != null && trace.from >= options.failedAfter ? { message: "temporary unavailable" } : null;
      return { data: single ? sliced[0] ?? null : sliced, error, count };
    }
    const builder = {
      select(selection: string, options?: unknown) { trace.selection = selection; trace.methods.push(["select", selection, options]); return builder; },
      eq(key: string, value: unknown) { trace.methods.push(["eq", key, value]); filters.push(row => valueAt(row, key) === value); return builder; },
      in(key: string, values: unknown[]) { trace.methods.push(["in", key, values]); filters.push(row => values.includes(valueAt(row, key))); return builder; },
      order(key: string, options?: unknown) { trace.methods.push(["order", key, options]); orders.push(key); return builder; },
      gte(key: string, value: number) { trace.methods.push(["gte", key, value]); filters.push(row => valueAt(row, key) != null && Number(valueAt(row, key)) >= value); return builder; },
      lte(key: string, value: number) { trace.methods.push(["lte", key, value]); filters.push(row => valueAt(row, key) != null && Number(valueAt(row, key)) <= value); return builder; },
      lt(key: string, value: string) { trace.methods.push(["lt", key, value]); filters.push(row => String(valueAt(row, key)) < value); return builder; },
      or(expression: string) {
        trace.methods.push(["or", expression]);
        if (expression === "is_cancelled.is.null,is_cancelled.eq.false") filters.push(row => row.is_cancelled !== true);
        if (expression === "price_type.eq.free,price_type.eq.bezplatne") filters.push(row => row.price_type === "free" || row.price_type === "bezplatne");
        if (expression.startsWith("title.ilike.")) {
          const patterns = expression.split(",").map(clause => clause.split(".ilike.%"));
          filters.push(row => patterns.some(([column, suffix]) =>
            String(valueAt(row, column)).toLocaleLowerCase("pl").includes(suffix.slice(0, -1).toLocaleLowerCase("pl"))
          ));
        }
        return builder;
      },
      ilike(key: string, pattern: string) {
        trace.methods.push(["ilike", key, pattern]);
        const literal = pattern.replace(/\\([\\%_])/g, "$1").toLocaleLowerCase("pl");
        filters.push(row => String(valueAt(row, key)).toLocaleLowerCase("pl") === literal);
        return builder;
      },
      limit(count: number) { trace.methods.push(["limit", count]); trace.to = trace.from + count - 1; return builder; },
      range(start: number, end: number) { trace.from = start; trace.to = end; trace.methods.push(["range", start, end]); return builder; },
      maybeSingle() { single = true; return builder; },
      returns() { return Promise.resolve(result()); },
      then(resolve: (value: ReturnType<typeof result>) => unknown, reject: (reason: unknown) => unknown) { return Promise.resolve(result()).then(resolve, reject); }
    };
    return builder;
  }
  vi.mocked(createSupabaseServerClient).mockReturnValue({ from } as unknown as ReturnType<typeof createSupabaseServerClient>);
}

beforeEach(() => { vi.clearAllMocks(); traces.length = 0; });

describe("saved public event hydration", () => {
  it("batches unique IDs and reads complete batches despite a lower server row limit", async () => {
    const ids = Array.from({ length: 235 }, (_, index) => `event-${String(index).padStart(3, "0")}`);
    mockDatabase(ids.map(id => event(id)), [city], { maxRows: 37 });
    const events = await listPublicEventsByIds([...ids, ids[0], ids[100]]);
    expect(events.map(item => item.id)).toEqual(ids);
    expect(events[0]).toMatchObject({ title: ids[0], city: city.name, category: "Koncerty", sourceType: "supabase" });
    const queries = traces.filter(trace => trace.table === "events");
    expect(queries.map(trace => trace.from)).toEqual([0, 37, 74, 0, 37, 74, 0]);
    for (const trace of queries) {
      const batch = trace.methods.find(method => method[0] === "in")?.[2] as string[];
      expect(batch.length).toBeLessThanOrEqual(100);
      expect(trace.methods).toContainEqual(["order", "id", { ascending: true }]);
      expect(trace.methods).toContainEqual(["eq", "status", "published"]);
      expect(trace.methods).toContainEqual(["eq", "visibility", "public"]);
      expect(trace.methods).toContainEqual(["or", "is_cancelled.is.null,is_cancelled.eq.false"]);
    }
  });

  it("omits withdrawn IDs without confusing unavailable content with an incomplete read", async () => {
    mockDatabase([event("visible"), event("draft", { status: "draft" }), event("private", { visibility: "private" }), event("cancelled", { is_cancelled: true })], [city], { maxRows: 1 });
    expect((await listPublicEventsByIds(["visible", "draft", "private", "cancelled", "missing"])).map(item => item.id)).toEqual(["visible"]);
  });

  it("rejects a later page failure or incomplete stream instead of returning partial saved events", async () => {
    mockDatabase([event("a"), event("b")], [city], { maxRows: 1, failedAfter: 1 });
    await expect(listPublicEventsByIds(["a", "b"])).rejects.toThrow("temporary unavailable");
    mockDatabase([event("a"), event("b")], [city], { maxRows: 1, emptyAfter: 1 });
    await expect(listPublicEventsByIds(["a", "b"])).rejects.toThrow("wszystkich wydarzeń");
  });

  it("does not query an empty ID list", async () => {
    mockDatabase([]);
    expect(await listPublicEventsByIds([])).toEqual([]);
    expect(traces).toHaveLength(0);
  });
});

describe("global public search", () => {
  it("searches the whole public catalogue by name across list and map, including cached markers", async () => {
    mockDatabase([
      event("earlier", { title: "Warsztaty w mieście" }),
      event("hit", { title: "Jarmark Świąteczny w Łodzi", slug: "jarmark-swiateczny-w-lodzi" }),
      event("other", { title: "Jarmark nocny" }),
      event("hidden", { title: "Jarmark w Łodzi", slug: "jarmark-w-lodzi", visibility: "private" }),
      event("cancelled", { title: "Jarmark w Łodzi", slug: "jarmark-w-lodzi", is_cancelled: true })
    ]);
    const options = { query: "JARMARK / lodzi", dateFrom: "2026-10-01T00:00:00Z", pageSize: 1 };
    const inventory = await readPublicMarkerInventory(options.dateFrom);
    const results = await searchPublicEvents(options);
    expect(results.events.map(({ id }) => id)).toEqual(["hit"]);
    expect(results.totalCount).toBe(1);
    expect((await searchPublicEventMarkers(options)).map(({ id }) => id)).toEqual(["hit"]);
    expect((await searchPublicEventMarkers(options, async () => inventory)).map(({ id }) => id)).toEqual(["hit"]);
  });

  it("finds nearest events beyond the date page and display cap before pagination", async () => {
    const events = Array.from({ length: 45 }, (_, index) => event(`event-${String(index).padStart(2, "0")}`, {
      start_at: `2026-11-${String(1 + Math.floor(index / 2)).padStart(2, "0")}T10:00:00Z`,
      location: { id: `location-${index}`, city_id: city.id, latitude: 52.4 - index * 0.0038, longitude: centre.longitude, city }
    }));
    mockDatabase(events, [city], { maxRows: 7 });
    const result = await searchPublicEvents({ location: centre, sortBy: "nearest", maxResults: 20, pageSize: 2 });
    expect(result.events.map(item => item.id)).toEqual(["event-44", "event-43"]);
    expect(result).toMatchObject({ totalCount: 45, shownCount: 2, hasMore: true });
    const next = await searchPublicEvents({ location: centre, sortBy: "nearest", maxResults: 20, pageSize: 2, page: 2 });
    expect(next.events.map(item => item.id)).toEqual(["event-42", "event-41"]);
  });

  it("uses exact count when the server returns shorter pages than requested", async () => {
    mockDatabase(Array.from({ length: 23 }, (_, index) => event(`event-${String(index).padStart(2, "0")}`)), [city], { maxRows: 6 });
    const result = await searchPublicEvents({ pageSize: 20 });
    expect(result).toMatchObject({ totalCount: 23, shownCount: 20, hasMore: true });
    expect(result.events).toHaveLength(20);
    const candidateRanges = traces.filter(trace => trace.table === "events" && !trace.selection.includes("description")).map(trace => trace.from);
    expect(candidateRanges).toEqual([0, 6, 12, 18]);
  });

  it("includes neighbouring cities in a canonical city radius and excludes distant or missing event coordinates", async () => {
    const nearby = event("nearby", { location: { id: "neighbour", city_id: "another-city", latitude: 52.3, longitude: 21.02, city: { name: "Sąsiednie miasto", slug: "sasiad" } } });
    const distant = event("distant", { location: { id: "far", city_id: city.id, latitude: 50.1, longitude: 19.9, city } });
    const missing = event("missing", { location: { id: "missing", city_id: city.id, latitude: null, longitude: null, city } });
    mockDatabase([event("in-city"), nearby, distant, missing]);
    const result = await searchPublicEvents({ citySlug: "warszawa", radiusKm: 15 });
    expect(result.events.map(item => item.id)).toEqual(["in-city", "nearby"]);
    const queries = traces.filter(trace => trace.table === "events");
    expect(queries.every(trace => !trace.methods.some(method => method[0] === "eq" && method[1] === "location.city_id"))).toBe(true);
    expect(await searchPublicEventMarkers({ citySlug: "warszawa", radiusKm: 15 })).toHaveLength(2);
    expect(await searchPublicCategoryButtonCounts({ citySlug: "warszawa", radiusKm: 15 })).toEqual({ koncerty: 2, "tag/dla-dzieci": 0, "tag/charytatywne": 0 });
  });

  it("uses the exact circular radius after the bounding rectangle", async () => {
    mockDatabase([event("centre"), event("rectangle-corner", { location: { id: "corner", latitude: 52.47, longitude: 21.4, city_id: "other" } })]);
    expect((await searchPublicEvents({ citySlug: "warszawa", radiusKm: 30 })).events.map(item => item.id)).toEqual(["centre"]);
  });

  it("keeps an unqualified city search restricted to the city", async () => {
    mockDatabase([event("in-city"), event("outside", { location: { id: "other", city_id: "other", ...centre, city } })]);
    expect((await searchPublicEvents({ citySlug: "warszawa" })).events.map(item => item.id)).toEqual(["in-city"]);
    expect(traces.find(trace => trace.table === "events")?.methods).toContainEqual(["eq", "location.city_id", city.id]);
  });

  it("keeps public visibility, cancellation, date overlap and price guards on candidate and hydration queries", async () => {
    mockDatabase([event("public"), event("draft", { status: "draft" }), event("private", { visibility: "private" }), event("cancelled", { is_cancelled: true })]);
    const result = await searchPublicEvents({ dateFrom: "2026-10-05T12:00:00Z", dateTo: "2026-12-01T00:00:00Z", priceMode: "max", maxPrice: 80 });
    expect(result.events.map(item => item.id)).toEqual(["public"]);
    for (const trace of traces.filter(trace => trace.table === "events")) {
      expect(trace.methods).toContainEqual(["eq", "status", "published"]);
      expect(trace.methods).toContainEqual(["eq", "visibility", "public"]);
      expect(trace.methods).toContainEqual(["or", "is_cancelled.is.null,is_cancelled.eq.false"]);
      expect(trace.methods).toContainEqual(["or", "start_at.gte.2026-10-05T12:00:00.000Z,end_at.gt.2026-10-05T12:00:00.000Z"]);
      expect(trace.methods).toContainEqual(["lt", "start_at", "2026-12-01T00:00:00Z"]);
      expect(trace.methods).toContainEqual(["or", "price_type.eq.free,price_type.eq.bezplatne,price_min.lte.80,price_max.lte.80"]);
      expect(trace.methods).toContainEqual(["order", "id", { ascending: true }]);
    }
  });

  it("returns the true total and stable date order even at or beyond the display cap", async () => {
    mockDatabase([event("b"), event("a"), event("c")]);
    const lastPage = await searchPublicEvents({ page: 2, pageSize: 1, maxResults: 2 });
    expect(lastPage.events.map(item => item.id)).toEqual(["b"]);
    expect(lastPage).toMatchObject({ totalCount: 3, shownCount: 2, hasMore: false });
    const beyond = await searchPublicEvents({ page: 3, pageSize: 1, maxResults: 2 });
    expect(beyond).toMatchObject({ events: [], totalCount: 3, shownCount: 2, hasMore: false });
  });
});

describe("shared map inventory", () => {
  it("loads only public coordinates and applies the current date, category, price and radius after reading the inventory", async () => {
    const start = "2026-10-07T10:00:00Z";
    const end = "2026-10-07T14:00:00Z";
    const otherCity = { ...city, id: "other-city", latitude: city.latitude + 0.01 };
    mockDatabase([
      event("ongoing", { end_at: end, price_type: "bezplatne" }),
      event("ended", { end_at: "2026-10-07T12:00:00Z" }),
      event("neighbor", {
        end_at: end, price_type: "paid", price_min: null, price_max: 20,
        location: { city_id: otherCity.id, city: otherCity, latitude: otherCity.latitude, longitude: otherCity.longitude }
      }),
      event("too-expensive", { end_at: end, price_type: "paid", price_min: 35, price_max: null }),
      event("other-category", { end_at: end, category_id: "sport-id" }),
      event("without-coordinates", { end_at: end, location: null }),
      event("draft", { end_at: end, status: "draft" }),
      event("private", { end_at: end, visibility: "private" }),
      event("cancelled", { end_at: end, is_cancelled: true })
    ], [city], { maxRows: 2 });

    const inventory = await readPublicMarkerInventory(start);
    expect(inventory.records.map(record => record.id)).toEqual([
      "ended", "neighbor", "ongoing", "other-category", "too-expensive"
    ]);
    traces.length = 0;
    const read = async () => inventory;
    const filters = { categoryId: "concert-id", citySlug: city.slug, dateFrom: "2026-10-07T12:00:00Z" };
    expect((await searchPublicEventMarkers({ ...filters, priceMode: "free" }, read)).map(item => item.id)).toEqual(["ongoing"]);
    expect((await searchPublicEventMarkers({ ...filters, radiusKm: 5, priceMode: "max", maxPrice: 20 }, read)).map(item => item.id)).toEqual(["neighbor", "ongoing"]);
    expect(await searchPublicEventMarkers({ ...filters, dateFrom: end }, read)).toEqual([]);
    expect(traces.filter(trace => trace.table === "events")).toEqual([]);
  });

  it("falls back to the narrowed live query when the inventory is unavailable", async () => {
    mockDatabase([event("wanted"), event("other", { category_id: "sport-id" })]);
    const markers = await searchPublicEventMarkers({ categoryId: "concert-id" }, async () => null);
    expect(markers.map(item => item.id)).toEqual(["wanted"]);
    expect(traces.find(trace => trace.table === "events")?.methods).toContainEqual(["eq", "category_id", "concert-id"]);
  });
});

describe("completeness and failures", () => {
  it("collects all markers and category counts across the default server row limit", async () => {
    mockDatabase(Array.from({ length: 1205 }, (_, index) => event(`event-${String(index).padStart(4, "0")}`)));
    expect(await searchPublicEventMarkers()).toHaveLength(1205);
    expect(await searchPublicCategoryButtonCounts()).toMatchObject({ koncerty: 1205 });
  });

  it("fails explicitly when the map would silently exceed its marker cap", async () => {
    mockDatabase([event("a"), event("b"), event("c")]);
    await expect(searchPublicEventMarkers({ maxResults: 2 })).rejects.toThrow("Zbyt wiele wydarzeń na mapie");
  });

  it.each([searchPublicEvents, searchPublicEventMarkers, searchPublicCategoryButtonCounts])("fails explicitly above the candidate guard", async (search) => {
    mockDatabase([event("a")], [city], { count: 50001 });
    await expect(search()).rejects.toThrow("Zbyt wiele wydarzeń");
  });

  it("refuses a missing exact count instead of assuming the returned page is the full pool", async () => {
    mockDatabase([event("a")], [city], { count: null });
    await expect(searchPublicEvents()).rejects.toThrow("pełnej liczby");
  });

  it("propagates a later batch failure instead of showing a partial success", async () => {
    mockDatabase([event("a"), event("b"), event("c")], [city], { maxRows: 1, failedAfter: 1 });
    await expect(searchPublicCategoryButtonCounts()).rejects.toThrow("temporary unavailable");
  });

  it("rejects an incomplete page stream or changed event during hydration", async () => {
    mockDatabase([event("a"), event("b")], [city], { maxRows: 1, emptyAfter: 1 });
    await expect(searchPublicEvents()).rejects.toThrow("wszystkich wydarzeń");
    mockDatabase([event("a"), event("b")], [city], { hydrationMissing: "b" });
    await expect(searchPublicEvents()).rejects.toThrow("Katalog wydarzeń zmienił");
  });

  it("rejects a changed count or duplicate page when the catalogue shifts during collection", async () => {
    mockDatabase([event("a"), event("b")], [city], { maxRows: 1, changedCountAfter: 1 });
    await expect(searchPublicEvents()).rejects.toThrow("Katalog wydarzeń zmienił");
    mockDatabase([event("a"), event("b")], [city], { maxRows: 1, duplicateAfter: 1 });
    await expect(searchPublicEvents()).rejects.toThrow("Katalog wydarzeń zmienił");
  });

  it("rejects changed coordinates during hydration instead of presenting a stale radius or distance order", async () => {
    mockDatabase([event("a")], [city], { hydrationMoved: true });
    await expect(searchPublicEvents({ citySlug: city.slug, radiusKm: 10 })).rejects.toThrow("Katalog wydarzeń zmienił");
  });

  it("puts events without coordinates last when sorting by distance but retains them for city/date search", async () => {
    mockDatabase([event("a", { location: { city_id: city.id, latitude: null, longitude: null, city } }), event("b")]);
    expect((await searchPublicEvents({ citySlug: city.slug, sortBy: "nearest" })).events.map(item => item.id)).toEqual(["b", "a"]);
    expect((await searchPublicEvents({ citySlug: city.slug })).totalCount).toBe(2);
    expect(await searchPublicEventMarkers({ citySlug: city.slug })).toHaveLength(1);
  });
});

describe("missing city coordinates", () => {
  it("keeps missing canonical coordinates explicit even for a popular city", async () => {
    mockDatabase([event("a")], [{ ...city, latitude: null, longitude: null }]);
    expect(await getActiveCityLocations()).toMatchObject([{ slug: city.slug, latitude: null, longitude: null }]);
    expect(await resolveCityLocation(city.slug)).toMatchObject({ slug: city.slug, latitude: null, longitude: null });
    expect(mapCityPageToLocation({ city: { ...city, latitude: null, longitude: null } } as CityPage)).toMatchObject({ latitude: null, longitude: null });
    expect((await searchPublicEvents({ citySlug: city.slug })).events).toHaveLength(1);
  });

  it.each([searchPublicEvents, searchPublicEventMarkers, searchPublicCategoryButtonCounts])("rejects a radius without city coordinates, even when an arbitrary point is supplied", async (search) => {
    mockDatabase([event("a")], [{ ...city, latitude: null, longitude: null }]);
    await expect(search({ citySlug: city.slug, location: centre, radiusKm: 30 })).rejects.toThrow("współrzędnych");
  });

  it("rejects distance sorting without a centre", async () => {
    mockDatabase([event("a")], [{ ...city, latitude: null, longitude: null }]);
    await expect(searchPublicEvents({ citySlug: city.slug, sortBy: "nearest" })).rejects.toThrow("współrzędnych");
    await expect(searchPublicEvents({ sortBy: "nearest" })).rejects.toThrow("współrzędnych");
  });
});

describe("ranked public search", () => {
  it("ranks the whole candidate pool and hydrates only the winner", async () => {
    const rated = [event("a", { confidence_score: 0.3 }), event("b", { confidence_score: 0.7 }),
      event("c", { confidence_score: 0.9, classificationTags: [{ tag: { slug: "muzyka" } }] }),
      event("cancelled", { confidence_score: 1, is_cancelled: true })];
    mockDatabase(rated, [city], { maxRows: 1 });
    const result = await rankPublicEvents({ dateFrom: "2026-10-01T00:00:00Z", pageSize: 1 },
      candidate => candidate.confidence_score, (left, right) => right - left);
    expect(result).toMatchObject({ totalCount: 3, results: [{ event: { id: "c", tags: ["muzyka"] }, match: 0.9 }] });
    const hydration = traces.filter(trace => trace.methods.some(method => method[0] === "in" && method[1] === "id"));
    expect(hydration).toHaveLength(1);
    expect(hydration[0].methods).toContainEqual(["in", "id", ["c"]]);
  });

  it("passes the canonical centre to ranking and falls back to exact-city matching when opted in", async () => {
    const eventRows = [event("inside"), event("neighbour", { location: { city_id: "other", latitude: 52.23, longitude: 21.02 } })];
    const options = { citySlug: city.slug, radiusKm: 25, fallbackToCityOnly: true };
    mockDatabase(eventRows);
    const nearby = await rankPublicEvents(options, (_candidate, origin) => origin?.longitude ?? 0, () => 0);
    expect(nearby).toMatchObject({ totalCount: 2, results: [{ match: city.longitude }, { match: city.longitude }] });
    mockDatabase(eventRows, [{ ...city, latitude: null, longitude: null }]);
    const local = await rankPublicEvents(options, (_candidate, origin) => origin?.longitude ?? 0, () => 0);
    expect(local).toMatchObject({ totalCount: 1, results: [{ event: { id: "inside" }, match: 0 }] });
  });

  it("still returns ranked public events when classification grants are unavailable", async () => {
    mockDatabase([event("visible"), event("hidden", { visibility: "private" })], [city], { classificationBlocked: true });
    const result = await rankPublicEvents({}, candidate => candidate.tags.length, () => 0);
    expect(result).toMatchObject({ totalCount: 1, results: [{ event: { id: "visible", tags: [] }, match: 0 }] });
    expect(traces.filter(trace => trace.selection.includes("classificationTags"))).toHaveLength(1);
  });
});

describe("repeated dates of one event", () => {
  const venue = { id: "venue-1", city_id: city.id, name: "Teatr", address: "ul. Teatralna 1", ...centre, city };
  const show = (id: string, start: string, overrides: Row = {}) =>
    event(id, { title: "Straszny dwór", slug: `straszny-dwor-${id}`, start_at: start, location: venue, location_id: venue.id, ...overrides });

  it("shows one card per event and venue at its first date, carrying the other dates and counting cards", async () => {
    mockDatabase([
      show("d3", "2026-12-09T18:00:00Z"),
      show("d1", "2026-12-04T18:00:00Z", { is_all_day: false }),
      event("concert", { start_at: "2026-12-05T18:00:00Z" }),
      show("d2", "2026-12-06T18:00:00Z"),
      show("elsewhere", "2026-12-07T18:00:00Z", { location: { ...venue, id: "venue-2" }, location_id: "venue-2" })
    ]);
    const result = await searchPublicEvents({ dateFrom: "2026-12-01T00:00:00Z" });
    expect(result.events.map(item => item.id)).toEqual(["d1", "concert", "elsewhere"]);
    expect(result.totalCount).toBe(3);
    expect(result.events[0]).toMatchObject({ otherOccurrenceCount: 2 });
    expect(result.events[0].otherOccurrences?.map(item => [item.id, item.path])).toEqual([
      ["d2", "/koncerty/warszawa/straszny-dwor-d2"],
      ["d3", "/koncerty/warszawa/straszny-dwor-d3"]
    ]);
    expect(result.events[1].otherOccurrences).toBeUndefined();

    const markers = await searchPublicEventMarkers({ dateFrom: "2026-12-01T00:00:00Z" });
    expect(markers.map(marker => marker.id)).toEqual(["d1", "concert", "elsewhere"]);
    expect(markers[0]).toMatchObject({ otherOccurrenceCount: 2, otherOccurrenceDates: [
      { startDate: "2026-12-06T18:00:00Z", isAllDay: false }, { startDate: "2026-12-09T18:00:00Z", isAllDay: false }
    ] });
    expect(await searchPublicCategoryButtonCounts({ dateFrom: "2026-12-01T00:00:00Z" })).toMatchObject({ koncerty: 3 });
  });

  it("lists other public dates for the event page, matching the title literally at the same venue", async () => {
    mockDatabase([
      show("current", "2026-12-04T18:00:00Z"),
      show("next", "2026-12-06T18:00:00Z"),
      show("draft", "2026-12-07T18:00:00Z", { status: "draft" }),
      show("other-title", "2026-12-08T18:00:00Z", { title: "Halka" }),
      show("other-venue", "2026-12-08T18:00:00Z", { location: { ...venue, id: "venue-2" }, location_id: "venue-2" })
    ]);
    const current = (await searchPublicEvents({ dateFrom: "2026-12-01T00:00:00Z" })).events[0];
    const dates = await listOtherPublicOccurrences(current, new Date("2026-12-01T00:00:00Z"));
    expect(dates.map(item => item.id)).toEqual(["next"]);
    const query = traces.at(-1)!;
    expect(query.methods).toContainEqual(["eq", "location_id", "venue-1"]);
    expect(query.methods).toContainEqual(["ilike", "title", "Straszny dwór"]);
    expect(query.methods).toContainEqual(["eq", "status", "published"]);
    expect(query.methods).toContainEqual(["or", "start_at.gte.2026-12-01T00:00:00.000Z,end_at.gt.2026-12-01T00:00:00.000Z"]);
  });

  it("escapes LIKE wildcards in the title and skips events without a venue", async () => {
    mockDatabase([show("a", "2026-12-04T18:00:00Z", { title: "100% jazzu_live" })]);
    const [current] = (await searchPublicEvents({ dateFrom: "2026-12-01T00:00:00Z" })).events;
    await listOtherPublicOccurrences(current, new Date("2026-12-01T00:00:00Z"));
    expect(traces.at(-1)!.methods).toContainEqual(["ilike", "title", "100\\% jazzu\\_live"]);
    traces.length = 0;
    expect(await listOtherPublicOccurrences({ ...current, location: null })).toEqual([]);
    expect(traces).toHaveLength(0);
  });
});

describe("category button counts for the current filters", () => {
  const krakow = { id: "krakow-id", name: "Kraków", slug: "krakow", is_active: true, latitude: 50.0614, longitude: 19.9366 };
  const sport = { name: "Sport", slug: "sport", icon: null, color: null };
  const theatre = { name: "Teatr", slug: "teatr", icon: null, color: null };
  const tagTables = {
    tags: [{ id: "kids-id", slug: "dla-dzieci" }, { id: "charity-id", slug: "charytatywne" }, { id: "jazz-id", slug: "jazz" }],
    event_tags: [
      { event_id: "kids-show", tag_id: "kids-id" },
      { event_id: "kids-show-2", tag_id: "kids-id" },
      { event_id: "jazz-night", tag_id: "jazz-id" }
    ]
  };

  it("counts tag buttons and parent categories, one per event and venue, ignoring the selected category", async () => {
    mockDatabase([
      event("concert"),
      // Two dates of one show at one venue count once, also for its tag.
      event("kids-show", { title: "Bajka", category_id: "theatre-id", category: theatre, location: { id: "scena", city_id: city.id, ...centre, city } }),
      event("kids-show-2", { title: "Bajka", start_at: "2026-10-08T10:00:00Z", category_id: "theatre-id", category: theatre, location: { id: "scena", city_id: city.id, ...centre, city } }),
      event("jazz-night")
    ], [city], { tables: tagTables });
    const counts = await searchPublicCategoryButtonCounts({ categorySlug: "sport" });
    expect(counts).toEqual({ koncerty: 2, teatr: 1, kultura: 1, "tag/dla-dzieci": 1, "tag/charytatywne": 0 });
    expect(await searchPublicCategoryButtonCounts({ categorySlug: "tag/dla-dzieci" })).toEqual(counts);
    // The tag filter is not applied to the candidate query either.
    expect(traces.filter(trace => trace.table === "events").every(trace => !trace.selection.includes("tagFilter"))).toBe(true);
  });

  it("counts only events in the selected city", async () => {
    mockDatabase([
      event("concert"),
      event("match", { category_id: "sport-id", category: sport, location: { id: "stadion", city_id: krakow.id, latitude: krakow.latitude, longitude: krakow.longitude, city: krakow } })
    ], [city, krakow], { tables: tagTables });
    expect(await searchPublicCategoryButtonCounts({ citySlug: "warszawa" })).toMatchObject({ koncerty: 1 });
    expect(await searchPublicCategoryButtonCounts({ citySlug: "warszawa" })).not.toHaveProperty("sport");
    expect(await searchPublicCategoryButtonCounts({ citySlug: "krakow", categorySlug: "koncerty" })).toEqual({ sport: 1, "tag/dla-dzieci": 0, "tag/charytatywne": 0 });
  });

  it("counts only events in the selected dates and price", async () => {
    mockDatabase([
      event("concert", { start_at: "2026-10-07T10:00:00Z" }),
      event("match", { start_at: "2026-10-20T10:00:00Z", category_id: "sport-id", category: sport }),
      event("paid-match", { start_at: "2026-10-07T12:00:00Z", category_id: "sport-id", category: sport, price_type: "paid", price_min: 50 })
    ], [city], { tables: tagTables });
    const week = { dateFrom: "2026-10-05T00:00:00Z", dateTo: "2026-10-12T00:00:00Z" };
    expect(await searchPublicCategoryButtonCounts(week)).toMatchObject({ koncerty: 1, sport: 1 });
    expect(await searchPublicCategoryButtonCounts({ ...week, priceMode: "free" })).not.toHaveProperty("sport");
    expect(await searchPublicCategoryButtonCounts({ dateFrom: week.dateFrom })).toMatchObject({ koncerty: 1, sport: 2 });
  });

  it("reuses the cached map inventory for a radius search and reads live otherwise", async () => {
    mockDatabase([event("concert"), event("far", { location: { id: "far", city_id: krakow.id, latitude: krakow.latitude, longitude: krakow.longitude, city: krakow } })], [city, krakow], { tables: tagTables });
    const inventory = await readPublicMarkerInventory("2026-10-01T00:00:00Z");
    traces.length = 0;
    const read = async () => inventory;
    const filters = { citySlug: "warszawa", radiusKm: 20, dateFrom: "2026-10-02T00:00:00Z" };
    expect(await searchPublicCategoryButtonCounts(filters, read)).toMatchObject({ koncerty: 1 });
    expect(traces.filter(trace => trace.table === "events")).toEqual([]);
    // Without a radius the inventory would miss events without coordinates, so the database is read.
    await searchPublicCategoryButtonCounts({ dateFrom: filters.dateFrom }, read);
    expect(traces.filter(trace => trace.table === "events")).not.toEqual([]);
  });

  it("leaves tag buttons out (unknown, not empty) when event tags cannot be read", async () => {
    mockDatabase([event("concert")], [city], { tables: tagTables, blockedTables: ["event_tags"] });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await searchPublicCategoryButtonCounts()).toEqual({ koncerty: 1 });
  });
});
