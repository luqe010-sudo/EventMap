import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "../../database.types.ts";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { ENGINE_MAX_TAGS, ENGINE_TAG_RULES_VERSION, suggestTags } from "../src/event-tags.ts";
import type { EventFacts } from "../src/facts.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { type Catalog, engineMarker, insertEvent } from "../src/supabase.ts";

const ALL = new Set(["dla-dzieci", "rodzinne", "dla-mlodziezy", "dla-seniorow", "dla-par", "z-psem", "plener", "pod-dachem", "charytatywne", "wosp", "dozynki",
  "kabaret", "mecze", "jazz", "rock", "metal", "rap", "muzyka-klasyczna", "disco-polo", "elektronika", "folk", "koledy", "planszowki", "food-trucki"]);
const ALL_80 = new Set([...ALL, "dla-maluchow", "dla-studentow", "dla-doroslych", "dla-singli", "ferie-zimowe", "walentynki", "dzien-kobiet", "wielkanoc", "noc-muzeow",
  "dzien-matki", "dzien-dziecka", "dzien-ojca", "wakacje", "dni-miasta", "halloween", "swieto-niepodleglosci", "andrzejki", "boze-narodzenie", "blues", "muzyka-filmowa", "szanty",
  "muzyka-na-zywo", "kuchnia-regionalna", "degustacje", "rekodzielo", "folklor", "historia", "rekonstrukcje", "ksiazki", "fotografia", "taniec", "moda", "nauka", "technologia",
  "ekologia", "zwierzeta", "podroze", "gaming", "fantastyka", "anime", "motocykle", "aktywnie", "na-wodzie", "zwiedzanie", "dni-otwarte", "gry-terenowe", "edukacyjne", "relaks",
  "zdrowie", "networking", "kameralne", "lokalne", "integracyjne", "cykliczne", "zapisy", "bez-barier"]);
const tags = (title: string, extra: { keywords?: string[]; categorySlug?: string | null; ageLimit?: string | null } = {}, available: ReadonlySet<string> = ALL) =>
  suggestTags({ title, keywords: extra.keywords ?? [], categorySlug: extra.categorySlug ?? null, details: extra.ageLimit ? { ageLimit: extra.ageLimit } : undefined }, available);

describe("engine hashtags (event-tags.ts)", () => {
  it("tags audience, cause, place, form and genre from the title", () => {
    expect(tags("Teatrzyk dla dzieci: Calineczka")).toEqual(["dla-dzieci"]);
    expect(tags("Rodzinny piknik w parku")).toEqual(["rodzinne", "plener"]);
    expect(tags("Mecze ligowe: Wisła – Ruch", { categorySlug: "sport" })).toEqual(["mecze"]);
    expect(tags("Finał WOŚP — koncert na rynku")).toEqual(["charytatywne", "wosp"]);
    expect(tags("Dożynki gminne 2027")).toEqual(["dozynki"]);
    expect(tags("Koncert kolęd i pastorałek")).toEqual(["koledy"]);
    expect(tags("Wieczór jazzowy: Big Band Gdańsk")).toEqual(["jazz"]);
    expect(tags("Koncert symfoniczny — Beethoven IX")).toEqual(["muzyka-klasyczna"]);
    expect(tags("Kabaret Moralnego Niepokoju", { categorySlug: "stand-up" })).toEqual(["kabaret"]);
    expect(tags("Wieczór planszówek")).toEqual(["planszowki"]);
    expect(tags("Zlot food trucków")).toEqual(["food-trucki"]);
    expect(tags("Spotkanie Klubu Seniora")).toEqual(["dla-seniorow"]);
    expect(tags("Walentynkowy koncert dla par")).toEqual(["dla-par"]);
    expect(tags("Dogtrekking z psem po lesie")).toEqual(["z-psem", "plener"]);
  });

  it("uses the source's keywords and the age range from the event page", () => {
    expect(tags("Calineczka", { keywords: ["ChildrensEvent"] })).toEqual(["dla-dzieci"]);
    expect(tags("Calineczka", { ageLimit: "3–6 lat" })).toEqual(["dla-dzieci"]);
    expect(tags("Warsztaty filmowe", { ageLimit: "13-17 lat" })).toEqual(["dla-mlodziezy"]);
  });

  it("gives match tags only in sport", () => {
    expect(tags("Mecz: Lech Poznań vs Legia Warszawa", { categorySlug: "sport" })).toEqual(["mecze"]);
    expect(tags("Liga mistrzów kuchni", { categorySlug: "kulinaria" })).toEqual([]);
  });

  it("does not tag on look-alike words", () => {
    // Adult shows are never for children or families.
    expect(tags("Bajki dla dorosłych 18+")).toEqual([]);
    expect(tags("Rodzinne sekrety — spektakl", { ageLimit: "od 16 lat" })).toEqual([]);
    // "Open House" is an open day, not house music; a chamber play is not classical music.
    expect(tags("Open House w Politechnice")).toEqual([]);
    expect(tags("Kameralny spektakl o miłości")).toEqual([]);
    // A senior league is sport, not an event for seniors; a water park is not outdoors.
    expect(tags("Mistrzostwa Polski seniorów w judo", { categorySlug: "sport" })).toEqual([]);
    expect(tags("Noc w parku wodnym")).toEqual([]);
    // Seen in live data (2026-12-04): a cabaret title with "męczących", "punktem" in an exhibition title,
    // a comedy called "Rodzinne rewolucje", a light-music gala of a chamber orchestra, a teatrzyk that is a cabaret.
    expect(tags("Kabaret Skeczów Męczących – Wielcy wracają", { categorySlug: "sport" })).toEqual(["kabaret"]);
    expect(tags("Finisaż wystawy „Pomiędzy punktem a formą”")).toEqual([]);
    expect(tags("Spektakl „Rodzinne rewolucje” reż. Wojciech Malajkat")).toEqual([]);
    expect(tags("Rodzinne warsztaty dekoracji świątecznych")).toEqual(["rodzinne"]);
    expect(tags("Lubuska Orkiestra Kameralna | Noworoczna Gala Muzyki Rozrywkowej")).toEqual([]);
    expect(tags("Teatrzyk A’la Kabaret • Śladami kabaretowych szlagierów")).toEqual(["kabaret"]);
    expect(tags("Praga – dzielnica nad Wisłą. Spacer po wystawie stałej")).toEqual([]);
    // Moved indoors is indoors; conflicting place signals give neither.
    expect(tags("Koncert w plenerze przeniesiony do sali")).toEqual(["pod-dachem"]);
    expect(tags("Jarmark w plenerze i w hali")).toEqual([]);
  });

  it("gives the 56 expansion tags, with occasion words only in their season", () => {
    const at = (title: string, startAt: string, extra: Partial<Parameters<typeof suggestTags>[0]> = {}) =>
      suggestTags({ title, keywords: [], startAt, ...extra }, ALL_80);
    expect(at("Świąteczny koncert kolęd", "2026-12-20T17:00:00Z")).toEqual(["boze-narodzenie", "koledy"]);
    // "Świąteczny" in April is Easter, and no occasion at all in July.
    expect(at("Świąteczny kiermasz", "2027-04-01T10:00:00Z")).toEqual(["wielkanoc"]);
    expect(at("Świąteczny kiermasz", "2027-07-01T10:00:00Z")).toEqual([]);
    expect(at("Koncert walentynkowy", "2027-02-14T18:00:00Z")).toEqual(["walentynki"]);
    expect(at("Koncert z okazji Święta Niepodległości", "2026-11-11T12:00:00Z")).toEqual(["swieto-niepodleglosci"]);
    // A street name is not a topic, nor is a venue that sounds like one.
    expect(at("Jarmark, al. Niepodległości 5", "2026-11-11T12:00:00Z")).toEqual([]);
    expect(at("Koncert w Domu Muzyki i Tańca", "2026-12-01T18:00:00Z")).toEqual([]);
    expect(at("Warsztaty makramy i szydełkowania", "2026-12-01T18:00:00Z")).toEqual(["rekodzielo"]);
    expect(at("Spotkanie autorskie z Olgą Tokarczuk", "2026-12-01T18:00:00Z")).toEqual(["ksiazki"]);
    expect(at("Oprowadzanie kuratorskie po wystawie", "2026-12-01T18:00:00Z")).toEqual(["zwiedzanie"]);
    expect(at("Morsowanie nad jeziorem", "2026-12-01T10:00:00Z")).toEqual(["aktywnie", "na-wodzie"]);
    expect(at("Koncert muzyki filmowej — Hans Zimmer", "2026-12-01T18:00:00Z")).toEqual(["muzyka-filmowa"]);
    expect(at("Wieczór szant", "2026-12-01T18:00:00Z")).toEqual(["szanty"]);
    // Live music repeats the concert category.
    expect(at("Muzyka na żywo w pubie", "2026-12-01T20:00:00Z", { categorySlug: "imprezy" })).toEqual(["muzyka-na-zywo"]);
    expect(at("Muzyka na żywo w pubie", "2026-12-01T20:00:00Z", { categorySlug: "koncerty" })).toEqual([]);
    // Look-alikes seen in live data: an auditor's report, a toddler's age.
    expect(at("Sprawozdanie niezależnego biegłego rewidenta", "2026-12-01T10:00:00Z")).toEqual([]);
    expect(at("Gimnastyka", "2026-12-01T10:00:00Z", { details: { ageLimit: "od 18 miesięcy" } })).toEqual([]);
  });

  it("reads access facts and audience labels from the source", () => {
    const tagsOf = (title: string, extra: Partial<Parameters<typeof suggestTags>[0]> = {}) => suggestTags({ title, keywords: [], ...extra }, ALL_80);
    expect(tagsOf("Warsztaty ceramiczne", { details: { registrationRequired: true } })).toEqual(["rekodzielo", "zapisy"]);
    expect(tagsOf("Spektakl", { details: { signLanguage: true } })).toEqual(["bez-barier"]);
    // The organiser's description is read only for access tags.
    expect(tagsOf("Spektakl", { details: { sourceText: "Liczba miejsc ograniczona. Spektakl z audiodeskrypcją. Wieczór jazzowy po spektaklu." } })).toEqual(["zapisy", "bez-barier"]);
    expect(tagsOf("Klub nocny", { details: { ageLimit: "od 21 lat" } })).toEqual(["dla-doroslych"]);
    expect(tagsOf("Speed dating", { details: { ageLimit: "18–29 lat" } })).toEqual(["dla-doroslych", "dla-singli"]);
    // "dla dorosłych" next to "dla dzieci" labels an event for everyone.
    expect(tagsOf("Kolęda razem — koncert", { keywords: ["dla dorosłych", "dla dzieci"] })).toEqual(["dla-dzieci", "koledy"]);
    expect(tagsOf("Spotkanie przy globusie", { keywords: ["dla dorosłych"] })).toEqual(["dla-doroslych"]);
  });

  it("returns only tags present in the tags table, at most the organiser limit", () => {
    expect(tags("Teatrzyk dla dzieci", {}, new Set(["rodzinne"]))).toEqual([]);
    expect(tags("Teatrzyk dla dzieci", {}, new Set())).toEqual([]);
    const many = tags("Rodzinny koncert charytatywny, kolędy dla dzieci i młodzieży w plenerze, jazz i rock");
    expect(many).toHaveLength(ENGINE_MAX_TAGS);
    expect(many.slice(0, 3)).toEqual(["dla-dzieci", "rodzinne", "dla-mlodziezy"]);
  });
});

type Request = { method: string; table: string; search: URLSearchParams; body: unknown };

/** PostgREST stand-in: answers per table and records every request. */
function fakeClient(answer: (request: Request) => unknown, requests: Request[]) {
  return createClient<Database>("https://supabase.example", "fixture-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const request: Request = { method: init?.method ?? "GET", table: url.pathname.split("/").pop() ?? "", search: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : null };
      requests.push(request);
      const result = answer(request);
      if (result instanceof Response) return result;
      const single = String(new Headers(init?.headers).get("accept")).includes("vnd.pgrst.object");
      return Response.json(single && Array.isArray(result) ? result[0] ?? null : result ?? []);
    } }
  });
}

const facts: EventFacts = {
  externalId: "x:1", title: "Teatrzyk dla dzieci: Calineczka", startAt: "2026-12-12T10:00:00.000Z", endAt: null, isAllDay: false, venueName: "Dom Kultury", address: "ul. Długa 1",
  city: "Koszalin", postalCode: null, latitude: 54.19, longitude: 16.17, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN",
  url: "https://dk.example.pl/e/1", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
};

describe("writing engine hashtags to Supabase", () => {
  it("adds the tags of a new event before publishing it, and a failed tag write does not block it", async () => {
    for (const failTags of [false, true]) {
      const requests: Request[] = [];
      const client = fakeClient(request => {
        if (request.table === "locations" && request.method === "GET") return [];
        if (request.table === "locations") return [{ id: "loc-1" }];
        if (request.table === "events" && request.method === "POST") return [{ id: "ev-1", updated_at: "t1" }];
        if (request.table === "event_sources") return [{ id: "src-1" }];
        if (request.table === "event_tags" && request.method === "GET") return failTags ? new Response(JSON.stringify({ message: "permission denied" }), { status: 403 }) : [{ tag_id: "tag-old" }];
        if (request.table === "event_tags") return [];
        if (request.table === "events" && request.method === "PATCH") return [{ id: "ev-1", status: "published", updated_at: "t2" }];
        throw new Error(`unexpected ${request.method} ${request.table}`);
      }, requests);
      const result = await insertEvent(client, {
        sourceId: 7, sourceName: "Dom Kultury", facts, cityId: "city-1", cityName: "Koszalin", categoryId: "cat-teatr", shortDescription: "", description: "",
        publish: true, checkedAt: "2026-11-28T10:00:00Z", confidenceScore: 0.9, tagIds: ["tag-dzieci", "tag-old", "tag-dzieci"]
      });
      expect(result.status).toBe("published");
      const order = requests.map(request => `${request.method} ${request.table}`);
      if (failTags) {
        expect(result).toMatchObject({ tagsWritten: 0, tagError: expect.stringContaining("permission denied") });
        expect(order).not.toContain("POST event_tags");
      } else {
        expect(result).toMatchObject({ tagsWritten: 1 });
        expect(result.tagError).toBeUndefined();
        // Tags go in before the publication PATCH, only the missing one, with duplicates ignored.
        expect(order.indexOf("POST event_tags")).toBeLessThan(order.indexOf("PATCH events"));
        const upsert = requests.find(request => request.method === "POST" && request.table === "event_tags")!;
        expect(upsert.body).toEqual([{ event_id: "ev-1", tag_id: "tag-dzieci" }]);
        expect(upsert.search.get("on_conflict")).toBe("event_id,tag_id");
      }
      // Nothing ever deletes a tag.
      expect(requests.some(request => request.method === "DELETE")).toBe(false);
    }
  });

  it("backfills our upcoming published and pending records, skips foreign or rejected ones, and remembers the rules version", async () => {
    const now = new Date("2026-11-28T10:00:00Z");
    const db = openDb(":memory:");
    try {
      const requests: Request[] = [];
      const marker = engineMarker(1, "k", facts.url);
      const events: Record<string, { status: string; review_note: string | null; submitted_by_organizer_id: string | null }> = {
        "ev-kids": { status: "published", review_note: marker, submitted_by_organizer_id: null },
        "ev-jazz": { status: "pending_review", review_note: marker, submitted_by_organizer_id: null },
        "ev-rejected": { status: "rejected", review_note: marker, submitted_by_organizer_id: null },
        "ev-manual": { status: "published", review_note: "Dodane ręcznie", submitted_by_organizer_id: null }
      };
      const client = fakeClient(request => {
        if (request.table === "events" && request.method === "GET") {
          const ids = (request.search.get("id") ?? "").replace(/^in\.\(|\)$/g, "").split(",").map(id => id.replaceAll('"', ""));
          return ids.filter(id => events[id]).map(id => ({ id, ...events[id] }));
        }
        if (request.table === "event_tags" && request.method === "GET") return [{ event_id: "ev-kids", tag_id: "tag-dzieci" }];
        if (request.table === "event_tags") return [];
        throw new Error(`unexpected ${request.method} ${request.table}`);
      }, requests);
      const config = loadConfig({ ENGINE_ENV: "staging", ENGINE_PUBLISH_MODE: "publish" });
      const { id: sourceId } = registerSource(db, { url: "https://dk.example.pl", discoveredVia: "test" })!;
      updateSource(db, sourceId, { status: "active" });
      const source = getSource(db, sourceId)!;
      const add = (externalId: string, title: string, eventId: string, startAt = facts.startAt) => {
        const { id } = upsertCandidate(db, source, { ...facts, externalId, title, startAt }, null, now);
        db.prepare("UPDATE candidates SET status = 'published', supabase_event_id = ?, category_slug = 'teatr' WHERE id = ?").run(eventId, id);
        return id;
      };
      const kids = add("a", "Rodzinny teatrzyk dla dzieci", "ev-kids");
      const jazz = add("b", "Wieczór jazzowy", "ev-jazz");
      const rejected = add("c", "Koncert kolęd", "ev-rejected");
      const manual = add("d", "Koncert kolęd", "ev-manual");
      const plain = add("e", "Hamlet", "ev-plain");
      const past = add("f", "Teatrzyk dla dzieci", "ev-past", "2026-11-01T10:00:00.000Z");
      const catalog: Catalog = { categories: new Map(), cities: [], loadedAt: now.getTime(),
        tags: new Map([["dla-dzieci", "tag-dzieci"], ["rodzinne", "tag-rodzinne"], ["jazz", "tag-jazz"], ["koledy", "tag-koledy"]]) };
      const services: Services = { publicDb: null, serviceDb: client, geocode: async () => null, notify: async () => undefined, catalog: async () => catalog };
      const runtime = createRuntime(db, config, { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true }, services, { now: () => now });
      const run = async () => {
        const jobId = enqueue(db, "publisher", "publish.tag_backfill", {}, { runAfter: now });
        await runtime.runJob(claim(db, ["publisher"], "test", 1000, now)!);
        return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
      };
      expect(await run()).toEqual({ candidates: 5, tagged: 2, written: 2, skipped: 2, more: false });
      const upsert = requests.find(request => request.method === "POST" && request.table === "event_tags")!;
      // ev-kids already had #DlaDzieci: only #Rodzinne is added; ev-jazz gets #Jazz; rejected and manual records get nothing.
      expect(upsert.body).toEqual([{ event_id: "ev-kids", tag_id: "tag-rodzinne" }, { event_id: "ev-jazz", tag_id: "tag-jazz" }]);
      const row = (id: number) => db.prepare("SELECT tags, tags_version FROM candidates WHERE id = ?").get(id) as { tags: string | null; tags_version: number | null };
      expect(row(kids)).toEqual({ tags: JSON.stringify(["dla-dzieci", "rodzinne"]), tags_version: ENGINE_TAG_RULES_VERSION });
      expect(row(jazz).tags).toBe(JSON.stringify(["jazz"]));
      expect(row(rejected)).toEqual({ tags: "[]", tags_version: ENGINE_TAG_RULES_VERSION });
      expect(row(manual).tags).toBe("[]");
      expect(row(plain)).toEqual({ tags: "[]", tags_version: ENGINE_TAG_RULES_VERSION });
      // A past event is not worth a write.
      expect(row(past)).toEqual({ tags: null, tags_version: null });
      // Nothing left for this rules version: the second run makes no request.
      requests.length = 0;
      expect(await run()).toEqual({ candidates: 0, tagged: 0, written: 0, skipped: 0, more: false });
      expect(requests).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("chains backfill chunks until done, although the running chunk still holds its dedupe key", async () => {
    const now = new Date("2026-11-28T10:00:00Z");
    const db = openDb(":memory:");
    try {
      const client = fakeClient(request => request.method === "GET" && request.table === "events" ? [] : [], []);
      const config = loadConfig({ ENGINE_ENV: "staging", ENGINE_PUBLISH_MODE: "publish" });
      const { id: sourceId } = registerSource(db, { url: "https://dk.example.pl", discoveredVia: "test" })!;
      updateSource(db, sourceId, { status: "active" });
      const source = getSource(db, sourceId)!;
      for (let index = 0; index < 1100; index += 1) {
        const { id } = upsertCandidate(db, source, { ...facts, externalId: `x:${index}`, title: `Hamlet ${index}` }, null, now);
        db.prepare("UPDATE candidates SET status = 'published', supabase_event_id = ? WHERE id = ?").run(`ev-${index}`, id);
      }
      const catalog: Catalog = { categories: new Map(), cities: [], loadedAt: now.getTime(), tags: new Map([["dla-dzieci", "tag-dzieci"]]) };
      const services: Services = { publicDb: null, serviceDb: client, geocode: async () => null, notify: async () => undefined, catalog: async () => catalog };
      const runtime = createRuntime(db, config, { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true }, services, { now: () => now });
      enqueue(db, "publisher", "publish.tag_backfill", {}, { runAfter: now, dedupeKey: "sched:publish.tag_backfill" });
      const later = new Date(now.getTime() + 10 * 60_000);
      const results: Array<{ candidates: number; more: boolean }> = [];
      for (let step = 0; step < 5; step += 1) {
        const job = claim(db, ["publisher"], "test", 1000, later);
        if (!job) break;
        await runtime.runJob(job);
        results.push(JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(job.id) as { result: string }).result));
      }
      expect(results.map(result => [result.candidates, result.more])).toEqual([[500, true], [500, true], [100, false]]);
      expect(db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE tags_version IS NULL").get()).toMatchObject({ n: 0 });
    } finally {
      db.close();
    }
  });
});
