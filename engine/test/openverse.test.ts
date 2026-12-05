// Openverse photos (openverse.ts): synthetic API answers, no network.
import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "../../database.types.ts";
import { parseImageCredit } from "../../lib/image-credit.ts";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { type Db, openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { imageUrlWithCredit } from "../src/media.ts";
import { FetchRefused, type FetchResult } from "../src/net/fetcher.ts";
import { acceptableItem, chooseOpenverseImage, itemAllowed, listImagePicks, openverseBlocked, recordImagePick, themeFor, titleShowsTheme, titleShowsVenue, venueWords, verifiedFile, verifiedThemeFile } from "../src/openverse.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { metricsForDay, warsawDay } from "../src/store.ts";

const now = new Date("2026-12-05T12:00:00Z");

function result(url: string, body: string | null, status = body === null ? 404 : 200): FetchResult {
  return { ok: status >= 200 && status < 300, status, url, contentType: "application/json", body: body ?? "", bytes: body?.length ?? 0, notModified: false, etag: null, lastModified: null };
}

type Hit = { id: string; title: string; file: string; license?: string; width?: number; height?: number; tags?: string[]; host?: string };

function openverseAnswer(hits: Hit[]): string {
  return JSON.stringify({ result_count: hits.length, results: hits.map(hit => ({
    id: hit.id, title: hit.title, license: hit.license ?? "by-sa", license_version: "4.0", provider: "wikimedia", source: "wikimedia", mature: false,
    url: `https://${hit.host ?? "upload.wikimedia.org"}/wikipedia/commons/a/ab/${encodeURIComponent(hit.file.replaceAll(" ", "_"))}`,
    foreign_landing_url: `https://commons.wikimedia.org/w/index.php?curid=${hit.id}`, width: hit.width ?? 2000, height: hit.height ?? 1300,
    tags: (hit.tags ?? []).map(name => ({ name, accuracy: null })), creator: "Openverse creator (not used)", attribution: "not used"
  })) });
}

function commonsAnswer(file: string, options: { license?: string; categories?: string; width?: number; height?: number } = {}): string {
  const slug = file.replaceAll(" ", "_");
  return JSON.stringify({ query: { pages: [{ imageinfo: [{
    thumburl: `https://upload.wikimedia.org/thumb/${slug}/1280px-${slug}`, descriptionurl: `https://commons.wikimedia.org/wiki/File:${slug}`,
    width: options.width ?? 3000, height: options.height ?? 2000,
    extmetadata: { LicenseShortName: { value: options.license ?? "CC BY-SA 4.0" }, Artist: { value: "<a href=\"x\">Anna Nowak</a>" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" }, Categories: { value: options.categories ?? "Concert halls in Poland" } }
  }] }] } });
}

/** Openverse answers per query text, Commons answers per file; records every request. */
function fakeFetcher(search: (query: string) => Hit[] | Error | number, commons: (file: string) => string | null = file => commonsAnswer(file)) {
  const calls: string[] = [];
  return {
    calls,
    openverseCalls: () => calls.filter(url => url.includes("api.openverse.org")).length,
    fetcher: {
      get: async (url: string) => {
        calls.push(url);
        const parsed = new URL(url);
        if (parsed.hostname === "api.openverse.org") {
          const answer = search(parsed.searchParams.get("q") ?? "");
          if (answer instanceof Error) throw answer;
          if (typeof answer === "number") return result(url, "{}", answer);
          return result(url, openverseAnswer(answer));
        }
        if (parsed.hostname === "commons.wikimedia.org") return result(url, commons((parsed.searchParams.get("titles") ?? "").replace(/^File:/, "")));
        return result(url, null);
      },
      robotsAllows: async () => true
    }
  };
}

const facts = (overrides: Partial<EventFacts> = {}): EventFacts => ({
  externalId: "x:1", title: "Wieczór z muzyką", startAt: "2026-12-12T18:00:00.000Z", endAt: null, isAllDay: false, venueName: null, address: null, city: "Kraków",
  postalCode: null, latitude: null, longitude: null, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN", url: "https://org.example.pl/e/1",
  status: "scheduled", organizerName: null, keywords: [], method: "jsonld", ...overrides
});

const config = (mode: "off" | "dry_run" | "on" = "on", extra: Record<string, string> = {}) => loadConfig({ ENGINE_ENV: "development", ENGINE_OPENVERSE: mode, ...extra });

function withDb(run: (db: Db) => Promise<void>): () => Promise<void> {
  return async () => {
    const db = openDb(":memory:");
    try { await run(db); } finally { db.close(); }
  };
}

/** A candidate row (image_picks references candidates). */
function candidate(db: Db, overrides: Partial<EventFacts> = {}, externalId = `x:${Math.random()}`): number {
  const existing = db.prepare("SELECT id FROM sources LIMIT 1").get() as { id: number } | undefined;
  const sourceId = existing?.id ?? registerSource(db, { url: "https://org.example.pl", discoveredVia: "test" })!.id;
  return upsertCandidate(db, getSource(db, sourceId)!, facts({ ...overrides, externalId }), null, now).id;
}

describe("Openverse themes and venues", () => {
  it("picks a theme from the title, the engine tags or the whole category, specific first", () => {
    const theme = (title: string, categorySlug: string | null, tags: string[] = []) => themeFor({ title, categorySlug, tags })?.id ?? null;
    expect(theme("Koncert organowy w katedrze", "koncerty")).toBe("organ");
    expect(theme("Organizacja pozarządowa — spotkanie", "kultura")).toBeNull();
    expect(theme("Wieczór standardów", "koncerty", ["jazz"])).toBe("jazz");
    expect(theme("Wieczór standardów", "koncerty")).toBe("concert");
    expect(theme("Jarmark Bożonarodzeniowy na Rynku", "targi", ["boze-narodzenie"])).toBe("christmas-market");
    expect(theme("Kolędowanie", "kultura", ["koledy", "boze-narodzenie"])).toBe("carols");
    expect(theme("PlusLiga: Asseco Resovia – Jastrzębski Węgiel", "mecze", ["mecze"])).toBe("volleyball");
    // A match without a discipline in the title gets no sport photo (it could be the wrong sport).
    expect(theme("Derby miasta", "mecze", ["mecze"])).toBeNull();
    expect(theme("Hamlet", "teatr")).toBe("theatre");
    expect(theme("Koncert muzyki filmowej", "koncerty")).toBe("concert");
    // Audience tags are never themes: no photos of other people's children.
    expect(theme("Zajęcia plastyczne", "rodzinne", ["dla-dzieci", "rodzinne"])).toBeNull();
    expect(theme("Spotkanie", "kultura")).toBeNull();
  });

  it("searches a venue only by words that identify it, never by the town alone", () => {
    expect(venueWords("Teatr")).toEqual([]);
    expect(venueWords("TAURON Arena Kraków")).toEqual(["tauron", "arena", "krakow"]);
    expect(venueWords("Filharmonia Koszalińska im. Stanisława Moniuszki")).toEqual(["filharmonia", "koszalinska"]);
    expect(venueWords("NFM, Sala Główna ORLEN")).toEqual(["nfm"]);
    expect(titleShowsVenue({ title: "TAURON Arena Kraków 2019", tags: [] }, ["tauron", "arena", "krakow"], "Kraków")).toBe(true);
    expect(titleShowsVenue({ title: "Arena Gliwice", tags: [] }, ["tauron", "arena", "krakow"], "Kraków")).toBe(false);
    expect(titleShowsVenue({ title: "NFM building", tags: [] }, ["nfm"], "Wrocław")).toBe(false);
    expect(titleShowsVenue({ title: "NFM building", tags: ["Wrocław"] }, ["nfm"], "Wrocław")).toBe(true);
  });

  it("live dry run 2026-12-05: a band at the venue, a street named after a person and a performer's photo are refused", () => {
    // The town in the locative is not part of the name, and inflected town names count.
    expect(venueWords("Hala Stulecia we Wrocławiu")).toEqual(["hala", "stulecia"]);
    expect(titleShowsVenue({ title: "Hala Stulecia We Wroclawiu (152991769)", tags: [] }, ["hala", "stulecia"], "Wrocław")).toBe(true);
    // A photo of a band playing there is not a photo of the venue.
    expect(titleShowsVenue({ title: "Mother's Cake Progresja Warszawa 2014", tags: [] }, ["progresja"], "Warszawa")).toBe(false);
    expect(titleShowsVenue({ title: "Progresja Warszawa 2014", tags: [] }, ["progresja"], "Warszawa")).toBe(true);
    // Addresses are not venues (a street named after a person would find their portrait).
    expect(venueWords("Jana Nowaka-Jeziorańskiego 24, Warszawa")).toEqual([]);
    expect(venueWords("ul. Długa 1")).toEqual([]);
    // Theme photos must say what they show; a name alone is a person.
    expect(titleShowsTheme("Pitbull (7906567880)", { query: "concert stage lights" })).toBe(false);
    expect(titleShowsTheme("Blake 1", { query: "concert stage lights" })).toBe(false);
    expect(titleShowsTheme("Concert at the old town square", { query: "concert stage lights" })).toBe(false);
    expect(titleShowsTheme("Open-air concert stage at the old town square", { query: "concert stage lights" })).toBe(true);
    expect(titleShowsTheme("Diorama sculptural monument of Bhai Sukha Singh and Bhai Mehtab Singh at night with lights", { query: "dance floor lights" })).toBe(false);
    expect(titleShowsTheme("DFC 5474 Bassist on stage under colorful lights", { query: "microphone stand stage" })).toBe(false);
    expect(titleShowsTheme("Christmas candle Greece", { query: "christmas candles" })).toBe(true);
    expect(titleShowsTheme("Stage lights 2", { query: "concert stage lights" })).toBe(true);
    // "Christmas" alone proves nothing about carols (a school decorating a tree matched it).
    expect(titleShowsTheme("Ysgol Cystennin Christmas Tree Decorating 2013", { query: "christmas carol choir concert" })).toBe(false);
    expect(titleShowsTheme("Pendulum, Future Music Festival 2011 (5521624904)", { query: "festival stage lights" })).toBe(false);
    expect(titleShowsTheme("Kazantip, Popovka, Crimea, Techno dance floor at night, Red lights", { query: "dance floor lights" })).toBe(false);
    expect(titleShowsTheme("Beach-Please-2022-main-stage-green-lights", { query: "festival stage lights" })).toBe(true);
    expect(verifiedFile({ thumb: "https://upload.wikimedia.org/x.jpg", page: "https://commons.wikimedia.org/wiki/File:X.jpg", license: "CC0", licenseUrl: null, author: null, width: 3000, height: 2000, categories: "Anna Crusis Women's Choir|Feminist organizations" })).toBeNull();
    expect(themeFor({ title: "Jazz w piwnicy", categorySlug: "koncerty", tags: ["jazz"] })?.query).toBe("saxophone");
    expect(acceptableItem(JSON.parse(openverseAnswer([{ id: "1", title: "Ysgol Cystennin Christmas choir concert", file: "Ysgol choir.jpg" }])).results[0])).toBeNull();
    // Commons categories of performers.
    const file = { thumb: "https://upload.wikimedia.org/x.jpg", page: "https://commons.wikimedia.org/wiki/File:X.jpg", license: "CC BY-SA 2.0", licenseUrl: null, author: null, width: 3000, height: 2000 };
    expect(verifiedFile({ ...file, categories: "Pitbull (rapper) in concert|Concerts in 2012" })).toBeNull();
    expect(verifiedFile({ ...file, categories: "Jessica Mauboy performing" })).toBeNull();
    expect(verifiedFile({ ...file, categories: "Concert halls in Poland|Stage lighting" })).not.toBeNull();
  });

  it("drops results that are not free, not on Commons, too small, or show people or documents", () => {
    const item = (hit: Partial<Hit>) => acceptableItem(JSON.parse(openverseAnswer([{ id: "1", title: "Jazz club stage", file: "Jazz club stage.jpg", ...hit }])).results[0]);
    expect(item({})).toMatchObject({ id: "1", file: "Jazz club stage.jpg" });
    expect(item({ license: "by-nc-sa" })).toBeNull();
    expect(item({ host: "live.staticflickr.com" })).toBeNull();
    expect(item({ width: 640, height: 480 })).toBeNull();
    expect(item({ width: 1200, height: 1800 })).toBeNull();
    expect(item({ title: "Portrait of a saxophonist", file: "Saxophonist.jpg" })).toBeNull();
    expect(item({ tags: ["children", "music"] })).toBeNull();
    expect(item({ title: "Festival poster", file: "Festival poster.png" })).toBeNull();
    expect(item({ file: "Jazz club stage.svg" })).toBeNull();
  });

  it("owner review of the dry run 2026-12-05: genre tags only for music, photographs only, no ruins or building details, refused files", () => {
    const theme = (title: string, categorySlug: string | null, tags: string[] = []) => themeFor({ title, categorySlug, tags })?.id ?? null;
    // "jazz" named a dance style in a workshop, "taniec" a talk about a film.
    expect(theme("Bezpłatne warsztaty taneczne street fusion (videoclip dance, jazz, commercial)", "warsztaty", ["jazz"])).toBeNull();
    expect(theme("„Córki dancingu” (2015) | Spotkanie z reżyserką", "warsztaty", ["taniec"])).toBeNull();
    expect(theme("Spotkanie z Chopinem", "warsztaty", ["muzyka-klasyczna"])).toBeNull();
    expect(theme("3Hz Jazz Jam Session", "koncerty", ["jazz"])).toBe("jazz");
    expect(theme("Sylwester 2026/2027", "imprezy", ["taniec"])).toBe("dance");
    // Photographs only, and files refused by hand stay out even when Openverse returns them again.
    expect(itemAllowed({ title: "Himne Aceh Mulia Sheet Music", file: "Himne Aceh Mulia Sheet Music.png", tags: [] })).toBe(false);
    expect(itemAllowed({ title: "Christmas candle", file: "Christmas candle.JPG", tags: [] })).toBe(false);
    expect(itemAllowed({ title: "Christmas candle Greece", file: "Christmas candle Greece.jpg", tags: [] })).toBe(true);
    // A theme photo shows the scene: no ancient ruins, no ceilings, details or stairs.
    expect(titleShowsTheme("Bet She'an Roman theatre stage WV IL", { query: "theatre stage" })).toBe(false);
    expect(titleShowsTheme("Arlene Schnitzer Concert Hall - interior detail", { query: "concert hall interior" })).toBe(false);
    expect(titleShowsTheme("Leicester Haymarket Theatre stage", { query: "theatre stage" })).toBe(true);
    const file = { thumb: "https://upload.wikimedia.org/x.jpg", page: "https://commons.wikimedia.org/wiki/File:X.jpg", license: "CC BY-SA 3.0", licenseUrl: null, author: null, width: 3000, height: 2000 };
    expect(verifiedThemeFile({ ...file, categories: "Taken with Canon PowerShot A630|Ancient Roman Theatre in Beit She'an" })).toBeNull();
    expect(verifiedThemeFile({ ...file, categories: "Theatres in Leicester|Stages" })).not.toBeNull();
    // A castle ruin can be a real venue: the ancient-site rule is for theme photos only.
    expect(verifiedFile({ ...file, categories: "Ruins of castles in Poland" })).not.toBeNull();
  });
});

describe("chooseOpenverseImage", () => {
  it("uses a venue photo verified on Commons, with the Commons credit and without the illustrative mark", withDb(async db => {
    const fake = fakeFetcher(query => query === "tauron arena krakow" ? [
      { id: "a", title: "Arena Gliwice", file: "Arena Gliwice.jpg" },
      { id: "b", title: "TAURON Arena Kraków 2019", file: "TAURON Arena Kraków 2019.jpg" }
    ] : []);
    const id = candidate(db, { venueName: "TAURON Arena Kraków" });
    const pick = await chooseOpenverseImage({ db, fetcher: fake.fetcher, config: config(), now: () => now }, { candidateId: id, facts: facts({ venueName: "TAURON Arena Kraków" }), city: "Kraków", cityId: "krakow", categorySlug: "koncerty" });
    expect(pick.reason).toBe("venue");
    expect(pick.image).toMatchObject({ origin: "openverse_venue", url: "https://upload.wikimedia.org/thumb/TAURON_Arena_Kraków_2019.jpg/1280px-TAURON_Arena_Kraków_2019.jpg",
      credit: { author: "Anna Nowak", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:TAURON_Arena_Kraków_2019.jpg" } });
    expect(pick.image?.illustrative).toBeUndefined();
    // Only the matching file was checked on Commons.
    expect(fake.calls.filter(url => url.includes("commons.wikimedia.org"))).toHaveLength(1);
    const url = new URL(fake.calls[0]);
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ source: "wikimedia", license: "cc0,pdm,by,by-sa", mature: "false" });
  }));

  it("falls back to a theme photo marked as illustrative and never searches a town or a performer", withDb(async db => {
    const fake = fakeFetcher(query => query === "saxophone" ? [{ id: "j1", title: "Tenor saxophone on a stand", file: "Saxophone 1.jpg" }] : []);
    const event = facts({ title: "Jazz w piwnicy: Kwartet Jana Kowalskiego", venueName: "Jastrzębia Góra - Dom Św. Ignacego", city: "Jastrzębia Góra", details: { performers: ["Jan Kowalski"] } });
    const id = candidate(db, event);
    const pick = await chooseOpenverseImage({ db, fetcher: fake.fetcher, config: config(), now: () => now }, { candidateId: id, facts: event, city: "Jastrzębia Góra", cityId: "jastrzebia-gora", categorySlug: "koncerty", tags: ["jazz"] });
    expect(pick).toMatchObject({ reason: "theme", query: "saxophone", image: { origin: "openverse_theme", illustrative: true, matched: "jazz" } });
    const queries = fake.calls.filter(url => url.includes("api.openverse.org")).map(url => new URL(url).searchParams.get("q"));
    expect(queries).toEqual(["saxophone"]);
    // The credit fragment carries the mark and the portal reads it.
    const credit = parseImageCredit(imageUrlWithCredit(pick.image!));
    expect(credit).toMatchObject({ illustrative: true, license: "CC BY-SA 4.0", sourceLabel: "Wikimedia Commons" });
  }));

  it("asks the theme's next query only when the photos of the first one are refused or used up", withDb(async db => {
    const fake = fakeFetcher(query => query === "theatre stage" ? [{ id: "r1", title: "Jerash South Theatre Stage", file: "Jerash South Theatre Stage.jpg" }]
      : query === "theatre auditorium" ? [{ id: "t1", title: "Theatre auditorium and stage", file: "Theatre auditorium 1.jpg" }] : []);
    const event = facts({ title: "Spektakl \"Wyspa\"" });
    const id = candidate(db, event);
    const pick = await chooseOpenverseImage({ db, fetcher: fake.fetcher, config: config(), now: () => now }, { candidateId: id, facts: event, city: "Kraków", cityId: "krakow", categorySlug: "teatr" });
    expect(pick).toMatchObject({ reason: "theme", query: "theatre auditorium", image: { origin: "openverse_theme", matched: "theatre" } });
    expect(fake.calls.filter(url => url.includes("api.openverse.org")).map(url => new URL(url).searchParams.get("q"))).toEqual(["theatre stage", "theatre auditorium"]);
    // The refused file was never checked on Commons.
    expect(fake.calls.some(url => url.includes("Jerash"))).toBe(false);
  }));

  it("refuses files Commons marks as non-free or that show people, whatever Openverse said", withDb(async db => {
    const fake = fakeFetcher(() => [
      { id: "1", title: "Alto saxophone A", file: "Jazz A.jpg" },
      { id: "2", title: "Alto saxophone B", file: "Jazz B.jpg" }
    ], file => file === "Jazz A.jpg" ? commonsAnswer(file, { license: "CC BY-NC-SA 4.0" }) : commonsAnswer(file, { categories: "Portraits of musicians|Jazz" }));
    const id = candidate(db);
    const pick = await chooseOpenverseImage({ db, fetcher: fake.fetcher, config: config(), now: () => now }, { candidateId: id, facts: facts(), city: "Kraków", cityId: "krakow", categorySlug: "koncerty", tags: ["jazz"] });
    expect(pick).toMatchObject({ image: null, reason: "no_free_photo" });
  }));

  it("spreads one theme over several photos and keeps a photo out of the same city in the same week", withDb(async db => {
    const fake = fakeFetcher(() => [
      { id: "1", title: "Stage lights 1", file: "Stage 1.jpg" },
      { id: "2", title: "Stage lights 2", file: "Stage 2.jpg" }
    ]);
    const ctx = { db, fetcher: fake.fetcher, config: config(), now: () => now };
    const pages = new Set<string>();
    for (const day of ["2026-12-10T19:00:00.000Z", "2026-12-11T19:00:00.000Z", "2026-12-12T19:00:00.000Z"]) {
      const event = facts({ startAt: day });
      const id = candidate(db, event);
      const pick = await chooseOpenverseImage(ctx, { candidateId: id, facts: event, city: "Kraków", cityId: "krakow", categorySlug: "koncerty" });
      if (pick.image) {
        pages.add(pick.image.credit.page);
        recordImagePick(db, { candidateId: id, pick, cityId: "krakow", startAt: event.startAt, applied: true, now });
      } else expect(pick.reason).toBe("no_free_photo");
    }
    // Two photos, three concerts in Kraków within a week: the third gets the portal's own cover.
    expect(pages.size).toBe(2);
    // Another city may use the same photo.
    const elsewhere = facts({ city: "Gdańsk" });
    const otherId = candidate(db, elsewhere);
    expect((await chooseOpenverseImage(ctx, { candidateId: otherId, facts: elsewhere, city: "Gdańsk", cityId: "gdansk", categorySlug: "koncerty" })).image).not.toBeNull();
    // One Openverse request per query (30-day cache): the theme's next query only for the third concert,
    // when both photos were taken; each file checked on Commons once.
    expect(fake.openverseCalls()).toBe(2);
    expect(fake.calls.filter(url => url.includes("commons.wikimedia.org"))).toHaveLength(2);
    expect(listImagePicks(db).length).toBe(2);
  }));

  it("stops after 429 (cooldown) and at the daily cap; does nothing when off", withDb(async db => {
    const limited = fakeFetcher(() => new FetchRefused("rate_limited", "429"));
    const ctx = { db, fetcher: limited.fetcher, config: config(), now: () => now };
    const id = candidate(db);
    expect((await chooseOpenverseImage(ctx, { candidateId: id, facts: facts(), city: "Kraków", cityId: "krakow", categorySlug: "koncerty" })).reason).toBe("cooldown");
    expect(openverseBlocked(ctx)).toBe("cooldown");
    expect((await chooseOpenverseImage(ctx, { candidateId: id, facts: facts({ title: "Koncert jazzowy" }), city: "Kraków", cityId: "krakow", categorySlug: "koncerty", tags: ["jazz"] })).reason).toBe("cooldown");
    expect(limited.openverseCalls()).toBe(1);
    // An hour later the cooldown is over.
    expect(openverseBlocked({ ...ctx, now: () => new Date(now.getTime() + 61 * 60_000) })).toBeNull();

    const capped = openDb(":memory:");
    try {
      const fake = fakeFetcher(() => []);
      const cappedCtx = { db: capped, fetcher: fake.fetcher, config: config("on", { ENGINE_OPENVERSE_DAILY_CALLS: "1" }), now: () => now };
      const cid = candidate(capped);
      await chooseOpenverseImage(cappedCtx, { candidateId: cid, facts: facts(), city: "Kraków", cityId: "krakow", categorySlug: "koncerty" });
      expect((await chooseOpenverseImage(cappedCtx, { candidateId: cid, facts: facts({ title: "Hamlet" }), city: "Kraków", cityId: "krakow", categorySlug: "teatr" })).reason).toBe("daily_limit");
      expect(fake.openverseCalls()).toBe(1);
      expect(metricsForDay(capped, warsawDay(now)).openverse_calls).toBe(1);

      const off = fakeFetcher(() => []);
      expect((await chooseOpenverseImage({ db: capped, fetcher: off.fetcher, config: config("off"), now: () => now }, { candidateId: cid, facts: facts(), city: "Kraków", cityId: "krakow", categorySlug: "koncerty" })).reason).toBe("off");
      expect(off.calls).toHaveLength(0);
    } finally { capped.close(); }
  }));
});

type Request = { method: string; table: string; search: URLSearchParams; body: unknown };

function fakeClient(answer: (request: Request) => unknown, requests: Request[]) {
  return createClient<Database>("https://supabase.example", "fixture-key", {
    auth: { persistSession: false },
    global: { fetch: async (input, init) => {
      const url = new URL(String(input));
      const request: Request = { method: init?.method ?? "GET", table: url.pathname.split("/").pop() ?? "", search: url.searchParams, body: init?.body ? JSON.parse(String(init.body)) : null };
      requests.push(request);
      const single = String(new Headers(init?.headers).get("accept")).includes("vnd.pgrst.object");
      const out = answer(request);
      return Response.json(single && Array.isArray(out) ? out[0] ?? null : out ?? []);
    } }
  });
}

describe("Openverse in the pipeline", () => {
  async function setup(db: Db, mode: "dry_run" | "on", fetcher: ReturnType<typeof fakeFetcher>["fetcher"], requests: Request[] = []) {
    const client = fakeClient(request => request.method === "PATCH" ? [{ id: "ev-1", updated_at: "2026-12-05T12:01:00Z" }] : [], requests);
    const cfg = loadConfig({ ENGINE_ENV: "staging", ENGINE_PUBLISH_MODE: "publish", ENGINE_OPENVERSE: mode });
    const services: Services = { publicDb: null, serviceDb: client, geocode: async () => null, notify: async () => undefined, catalog: async () => null };
    const runtime = createRuntime(db, cfg, fetcher, services, { now: () => now });
    const later = new Date(now.getTime() + 10 * 60_000);
    const run = async (agent: string, type: string, payload: Record<string, unknown> = {}) => {
      db.prepare("DELETE FROM jobs WHERE status = 'queued'").run();
      const jobId = enqueue(db, agent, type, payload, { runAfter: now });
      await runtime.runJob(claim(db, [agent], "test", 1000, later)!);
      return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
    };
    return { run, queued: () => db.prepare("SELECT type AS job_type, payload FROM jobs WHERE status = 'queued'").all() as Array<{ job_type: string; payload: string }> };
  }

  function publishedCandidate(db: Db, event: EventFacts): number {
    const { id: sourceId } = registerSource(db, { url: "https://org.example.pl", discoveredVia: "test" })!;
    updateSource(db, sourceId, { status: "active" });
    const { id } = upsertCandidate(db, getSource(db, sourceId)!, event, null, now);
    db.prepare(`UPDATE candidates SET status = 'published', supabase_event_id = 'ev-1', supabase_updated_at = '2026-12-05T10:00:00Z', city_id = 'krakow', city_name = 'Kraków',
      category_slug = 'koncerty', enriched_at = '2026-12-04T10:00:00Z' WHERE id = ?`).run(id);
    return id;
  }

  it("dry run: stores the pick for review, never the image; on: writes it only where Supabase has no image", withDb(async db => {
    const fake = fakeFetcher(query => query === "saxophone" ? [{ id: "j1", title: "Saxophone", file: "Saxophone 1.jpg" }] : []);
    const event = facts({ title: "Koncert jazzowy", keywords: ["jazz"] });
    const id = publishedCandidate(db, event);

    const dry = await setup(db, "dry_run", fake.fetcher);
    expect(await dry.run("content", "content.image_backfill")).toMatchObject({ mode: "dry_run", candidates: 1, outcome: { theme: 1 } });
    expect(db.prepare("SELECT image FROM candidates WHERE id = ?").get(id)).toMatchObject({ image: null });
    expect(listImagePicks(db)).toMatchObject([{ candidateId: id, origin: "openverse_theme", applied: false, query: "saxophone" }]);
    // A reviewed preview is not searched again in dry run.
    expect(await dry.run("content", "content.image_backfill")).toMatchObject({ candidates: 0 });
    expect(dry.queued().filter(job => job.job_type === "publish.image_update")).toHaveLength(0);

    const requests: Request[] = [];
    const on = await setup(db, "on", fake.fetcher, requests);
    expect(await on.run("content", "content.image_backfill")).toMatchObject({ mode: "on", candidates: 1, outcome: { theme: 1 } });
    expect(JSON.parse((db.prepare("SELECT image FROM candidates WHERE id = ?").get(id) as { image: string }).image)).toMatchObject({ origin: "openverse_theme", illustrative: true });
    expect(on.queued().map(job => job.job_type)).toContain("publish.image_update");
    expect(await on.run("publisher", "publish.image_update", { candidateId: id })).toEqual({ applied: true, origin: "openverse_theme" });
    const patch = requests.find(request => request.method === "PATCH")!;
    expect(patch.table).toBe("events");
    expect(String((patch.body as { main_image_url: string }).main_image_url)).toContain("#fot=Anna+Nowak&lic=CC+BY-SA+4.0&src=");
    expect(String((patch.body as { main_image_url: string }).main_image_url)).toContain("ilu=1");
    expect(patch.search.get("main_image_url")).toBe("is.null");
    expect(patch.search.get("updated_at")).toBe("eq.2026-12-05T10:00:00Z");
    expect(patch.search.get("review_note")).toMatch(/^like\./);
    expect(db.prepare("SELECT supabase_updated_at FROM candidates WHERE id = ?").get(id)).toMatchObject({ supabase_updated_at: "2026-12-05T12:01:00Z" });
    // Applied: the backfill leaves it alone from now on.
    expect(await on.run("content", "content.image_backfill")).toMatchObject({ candidates: 0 });
  }));

  it("a miss waits a week; the organiser's licensed image found later replaces an Openverse photo", withDb(async db => {
    const empty = fakeFetcher(() => []);
    const event = facts({ title: "Koncert jazzowy", keywords: ["jazz"] });
    const id = publishedCandidate(db, event);
    const on = await setup(db, "on", empty.fetcher);
    expect(await on.run("content", "content.image_backfill")).toMatchObject({ candidates: 1, outcome: { no_results: 1 } });
    expect(await on.run("content", "content.image_backfill")).toMatchObject({ candidates: 0 });

    // An Openverse photo is in place; the event page now declares a licence for its own image.
    db.prepare("UPDATE candidates SET image = ? WHERE id = ?").run(JSON.stringify({ url: "https://upload.wikimedia.org/thumb/x.jpg", credit: { author: null, license: "CC0", licenseUrl: null, page: "https://commons.wikimedia.org/wiki/File:X.jpg" }, origin: "openverse_theme", matched: "jazz", illustrative: true }), id);
    db.prepare("UPDATE candidates SET facts = json_set(facts, '$.details', json(?)) WHERE id = ?").run(JSON.stringify({ pageRead: true, images: [{ url: "https://org.example.pl/foto.jpg", license: "CC BY 4.0", licenseUrl: null, author: "Org", origin: "jsonld" }] }), id);
    expect(await on.run("content", "content.enrich", { candidateId: id, refresh: true })).toMatchObject({ image: "source_licensed" });
    expect(JSON.parse((db.prepare("SELECT image FROM candidates WHERE id = ?").get(id) as { image: string }).image)).toMatchObject({ origin: "source_licensed", url: "https://org.example.pl/foto.jpg" });
    expect(db.prepare("SELECT COUNT(*) AS n FROM image_picks WHERE candidate_id = ?").get(id)).toMatchObject({ n: 0 });
  }));
});
