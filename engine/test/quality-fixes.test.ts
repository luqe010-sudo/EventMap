import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "../../database.types.ts";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { writeDescriptions } from "../src/content.ts";
import { openDb } from "../src/db.ts";
import { mergeDailySeries } from "../src/extract/series.ts";
import { startCollapsed } from "../src/agents/pipeline.ts";
import { cleanText, decodeEntities, type EventFacts } from "../src/facts.ts";
import { assessQuality, classifyCategory, fallbackCategory, isCollapsedStart } from "../src/quality.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { insertEvent } from "../src/supabase.ts";

const base: EventFacts = {
  externalId: "1", title: "Wystawa „Szopki krakowskie”", startAt: "2026-12-07T09:00:00.000Z", endAt: null, isAllDay: false,
  venueName: "Resursa", address: "ul. Malczewskiego 7", city: "Radom", postalCode: null, latitude: 51.4, longitude: 21.15,
  priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN", url: "https://resursa.example.pl/w", status: "scheduled",
  organizerName: null, keywords: [], method: "json_api"
};
const at = (day: number, id = String(day)) => ({ ...base, externalId: `tribe:${id}`, startAt: new Date(Date.UTC(2026, 11, day, 9)).toISOString() });
const slugs = new Set(["koncerty", "kultura", "imprezy", "sport", "targi", "rodzinne", "inne"]);
const now = new Date("2026-11-26T12:00:00Z");

describe("daily series", () => {
  it("merges daily repeats of one exhibition into a single event with an end date", () => {
    const merged = mergeDailySeries([at(7), at(8), at(9), at(11), at(12)]);
    expect(merged).toHaveLength(1);
    expect(merged[0].startAt).toBe("2026-12-07T09:00:00.000Z");
    expect(merged[0].endAt).toBe("2026-12-12T09:00:00.000Z");
    expect(merged[0].externalId).toMatch(/^series:/);
  });

  it("keeps weekly repeats and pairs separate", () => {
    expect(mergeDailySeries([at(6), at(13), at(20), at(27)])).toHaveLength(4);
    expect(mergeDailySeries([at(7), at(8)])).toHaveLength(2);
    expect(mergeDailySeries([at(7), { ...at(8), title: "Inny koncert" }, at(9)])).toHaveLength(3);
  });

  it("never extends a joined series beyond 120 days from its start", async () => {
    const { unionSeries } = await import("../src/extract/series.ts");
    const joined = unionSeries({ ...at(7), endAt: "2027-02-01T09:00:00.000Z" }, { ...at(8), endAt: "2028-11-26T09:00:00.000Z" }, now);
    expect(joined.endAt).toBe("2027-02-01T09:00:00.000Z");
  });

  it("joins parts of one series seen on different API pages and ignores geo enrichment", () => {
    const db = openDb(":memory:");
    const source = getSource(db, registerSource(db, { url: "https://resursa.example.pl", discoveredVia: "test" })!.id)!;
    const first = mergeDailySeries([at(7), at(8), at(9)])[0];
    const second = mergeDailySeries([at(10), at(11), at(12)])[0];
    const created = upsertCandidate(db, source, first, null, now);
    const joined = upsertCandidate(db, source, second, null, now);
    expect(joined).toMatchObject({ id: created.id, changed: true });
    const facts = JSON.parse((db.prepare("SELECT facts FROM candidates WHERE id = ?").get(created.id) as { facts: string }).facts) as EventFacts;
    expect([facts.startAt, facts.endAt]).toEqual(["2026-12-07T09:00:00.000Z", "2026-12-12T09:00:00.000Z"]);
    // Geo later rewrites facts (coordinates); the same source observation must not count as a change.
    db.prepare("UPDATE candidates SET facts = ? WHERE id = ?").run(JSON.stringify({ ...facts, latitude: 51.41 }), created.id);
    const plain = upsertCandidate(db, source, at(20, "x"), null, now);
    expect(upsertCandidate(db, source, at(20, "x"), null, now)).toMatchObject({ id: plain.id, changed: false });
    db.prepare("UPDATE candidates SET facts = ? WHERE id = ?").run(JSON.stringify({ ...at(20, "x"), latitude: 51.5 }), plain.id);
    expect(upsertCandidate(db, source, at(20, "x"), null, now).changed).toBe(false);
  });
});

describe("categories", () => {
  it("recognises the titles that ended up in 'inne' during the live run", () => {
    const category = (title: string, keywords: string[] = []) => classifyCategory({ ...base, title, keywords }, slugs);
    expect(category("The Italian Tenors – pierwszy raz w Polsce!")).toBe("koncerty");
    expect(category("„Goniąc kormorany” – największe polskie przeboje")).toBe("koncerty");
    expect(category("Konkurs Kolęd i Pastorałek")).toBe("koncerty");
    expect(category("Gala Andrzejkowa na GŁÓWNYM")).toBe("imprezy");
    expect(category("Parkrun")).toBe("sport");
    expect(category("Dolnośląski Targ Rolny")).toBe("targi");
    expect(category("Retrospotkanie 83 – W Resursie jak w domu")).toBe("kultura");
    expect(category("Czarno to widzę - komedia improwizowana")).toBe("kultura");
    expect(category("Afrykańska przygoda | 1-3 lata")).toBe("rodzinne");
    expect(category("Jedna noc w Wiedniu z Orchestre de la Cour")).toBe("koncerty");
    expect(category("MOCferencja 2026 – jak budować markę w czasach AI")).toBe("inne");
  });

  it("uses a source default only for programme events, never for galas or conferences", () => {
    expect(fallbackCategory({ ...base, title: "IRA" }, "koncerty", "Klub Stodoła", slugs)).toBe("koncerty");
    expect(fallbackCategory({ ...base, title: "Gala Wolontariusza Roku" }, "koncerty", "Teatr", slugs)).toBeNull();
    expect(fallbackCategory({ ...base, title: "Kudo | Chrenowicz" }, null, "Filharmonia Koszalińska", slugs)).toBe("koncerty");
    expect(fallbackCategory({ ...base, title: "Spotkanie" }, null, "Urząd Miasta", slugs)).toBeNull();
    const scored = assessQuality(base, { cityId: "c", categorySlug: "koncerty", categoryFromFallback: "strong", now });
    expect(scored.score).toBe(0.9);
  });
});

describe("discovery during ingestion", () => {
  it("stores the automated score and observation time without setting manual verification", async () => {
    const written: Record<string, unknown> = {};
    const client = createClient<Database>("https://supabase.example", "fixture-key", {
      auth: { persistSession: false },
      global: { fetch: async (input, init) => {
        const table = new URL(String(input)).pathname.split("/").at(-1);
        if (table === "locations") return Response.json([{ id: "location", name: base.venueName, address: base.address }]);
        if (table !== "events" && table !== "event_sources") throw new Error("unexpected table");
        written[table] = JSON.parse(String(init?.body));
        return Response.json({ id: table, updated_at: now.toISOString() });
      } }
    });
    const result = await insertEvent(client, {
      sourceId: 1, sourceName: "Fixture", cityId: "radom", cityName: "Radom", categoryId: "kultura", facts: base,
      shortDescription: "Wystawa", description: "Wystawa", publish: false, checkedAt: now.toISOString(), confidenceScore: 0.85
    });
    expect(written.events).toMatchObject({ confidence_score: 0.85, is_verified: false, status: "pending_review" });
    expect(written.event_sources).toMatchObject({ last_seen_at: now.toISOString(), source_type: "engine" });
    expect(result.status).toBe("pending_review");
  });

  it("records supported intents in the quality job and simulates updates without a write key", async () => {
    const db = openDb(":memory:");
    try {
      const { id: sourceId } = registerSource(db, { url: "https://resursa.example.pl", discoveredVia: "test" })!;
      updateSource(db, sourceId, { status: "active" });
      const { id } = upsertCandidate(db, getSource(db, sourceId)!, {
        ...base, title: "Koncert dla dzieci w plenerze", keywords: ["Z psem"]
      }, null, now);
      db.prepare("UPDATE candidates SET city_id = ?, city_name = ?, status = 'geo_ok' WHERE id = ?").run("radom", "Radom", id);
      const services: Services = {
        publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined,
        catalog: async () => ({ categories: new Map([["koncerty", "muzyka"], ["rodzinne", "rodzina"]]), cities: [], loadedAt: 0 })
      };
      const runtime = createRuntime(db, loadConfig({ ENGINE_PUBLISH_MODE: "dry_run" }), {
        get: async () => { throw new Error("network disabled in tests"); }, robotsAllows: async () => true
      }, services, { now: () => now });
      const runJob = async (agent: string, type: string) => {
        const jobId = enqueue(db, agent, type, { candidateId: id }, { runAfter: now });
        await runtime.runJob(claim(db, [agent], "test", 1000, now)!);
        return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
      };
      expect(await runJob("quality", "quality.check")).toMatchObject({
        category: "rodzinne",
        discovery: { audiences: ["family", "children"], moods: ["music", "culture", "outdoor"], features: ["with-dog"] }
      });
      db.prepare("UPDATE candidates SET status = 'ready', supabase_event_id = ? WHERE id = ?").run("existing", id);
      expect(await runJob("publisher", "publish.candidate")).toEqual({ dryRun: true, wouldUpdate: true });
      expect(db.prepare("SELECT status FROM candidates WHERE id = ?").get(id)).toMatchObject({ status: "ready" });
    } finally {
      db.close();
    }
  });
});

describe("quality guards", () => {
  const blocking = (facts: Partial<EventFacts>) => assessQuality({ ...base, ...facts }, { cityId: "c", categorySlug: "kultura", now }).issues.filter(issue => issue.blocking).map(issue => issue.code);
  it("blocks closed events, announcements and venues abroad", () => {
    expect(blocking({ title: "La Rive – uroczystość zamknięta" })).toContain("not_public");
    expect(blocking({ title: "Bankiet", keywords: ["Impreza zamknięta"] })).toContain("not_public");
    // Teatr Grudziądz tags external organisers' public concerts as "Wynajem".
    expect(blocking({ title: "Zenek Grabowski", keywords: ["Koncert", "Wynajem"] })).not.toContain("not_public");
    expect(blocking({ title: "Specjalne ceny biletów dla seniorów do NFM" })).toContain("not_event");
    expect(blocking({ title: "Śląski Jarmark Bożonarodzeniowy", venueName: "Görlitz (DE)" })).toContain("foreign_venue");
    expect(blocking({ title: "Koncert", city: "Český Těšín", venueName: "Dom Kultury", address: "Czechy" })).toContain("foreign_venue");
    expect(blocking({})).toEqual([]);
  });
});

describe("moderation-review guards (2026-12-03)", () => {
  const codes = (facts: Partial<EventFacts>, collapsedDate = false) => assessQuality({ ...base, ...facts }, { cityId: "c", categorySlug: "kultura", now, collapsedDate })
    .issues.filter(issue => issue.blocking).map(issue => issue.code);
  it("blocks council business, financial statements, digests, venue notices and ticket products", () => {
    for (const title of [
      "Posiedzenie Komisji Budżetu i Rozwoju Miasta Rady Miasta Oświęcim", "Kontrola Komisji Rewizyjnej", "Sesja nadzwyczajna nr XXXIII w dniu",
      "Dyżur Rady Seniorów Dzielnicy Śródmieście", "17:00 - Burmistrz bierze udział w naradzie rocznej Zarządu",
      "Sprawozdanie niezależnego biegłego rewidenta z badania JSF", "SSF Cavatina Sp. z o.o. za rok obrotowy zakończony dnia 2023r.",
      "Grudzień z Zielonogórskim Ośrodkiem Kultury", "KULTURALNY GRUDZIEŃ", "2026 grudzień", "Wystawy stałe",
      "Informacja dotycząca funkcjonowania Muzeum w dniach 24.12- r.", "Zmiany organizacji ruchu – pl. Grunwaldzki – r.", "SZUKAMY WYSTAWCÓW! TWÓRZMY RAZEM MAGIĘ ŚWIĄT!",
      "Ruszamy z zapisami! – Feniks Siedlce", "Ostatnie dni Promocji -50%", "CavaCELLOS - One-Day Pass 30 January", "CavaCELLOS – karnet jednodniowy",
      "Pakiet wystaw interaktywnych", "Warsztaty ETNO-DESIGN [OFERTA WARSZTATÓW STAŁYCH]", "II Charytatywny Bieg Mikołajkowy – wirtualnie – Feniks Siedlce",
      "Półkolonie zimowe z MOK Radlin – „Zima w kolorach”", "Świąteczny konkurs plastyczny zgłoszenia do"
    ]) expect(codes({ title }), title).toContain("not_event");
  });
  it("blocks page headings and date fragments read as titles", () => {
    for (const title of ["Blog", "Wydarzenia", "Obsada", "(niedziela)", "r. (środa – Święto Trzech Króli)", "Urban Lab Zielona Góra | Najbliższe wydarzenia", "FILIE OS. GRUNWALDZKIE", "SEKCJA DLA MŁODZIEŻY – BEKA", "DZIELNICOWA BIBLIOTEKA PUBLICZNA"]) {
      expect(codes({ title }), title).toContain("title_placeholder");
    }
  });
  it("keeps real events that share words with the rules", () => {
    for (const title of [
      "Promocja książki „Arcydzieła z Biblioteki Raczyńskich”", "Arcydzieła pod choinkę. Promocja książki", "Koncert świąteczny. Zapisy od 7 grudnia",
      "Sesja zdjęciowa z Mikołajem", "Gala Sylwestrowa – Opowieści Tysiąca i jednej nocy", "Mikołajki w Filii nr 2", "Filharmonia dzieciom: Grudzień z Mozartem",
      "Mokotowska akcja poboru krwi", "Blog Story – koncert", "Wigilia Miejska", "Klub Książki u Raczyńskich", "Spotkanie Klubu Książki Marynistycznej"
    ]) expect(codes({ title }), title).toEqual([]);
  });
  it("blocks every event of a source whose dates collapsed onto one start", () => {
    expect(isCollapsedStart(10, 10)).toBe(true);
    expect(isCollapsedStart(18, 20)).toBe(true);
    // Hevelianum: six real workshops on each weekend date, 55 titles in total.
    expect(isCollapsedStart(6, 55)).toBe(false);
    expect(isCollapsedStart(3, 3)).toBe(false);
    expect(codes({}, true)).toContain("date_collapsed");
  });
  it("counts a source's current titles sharing one start", () => {
    const db = openDb(":memory:");
    const source = getSource(db, registerSource(db, { url: "https://teatr.example.pl", discoveredVia: "test" })!.id)!;
    const same = "2026-12-03T18:00:00.000Z";
    for (let i = 0; i < 7; i += 1) upsertCandidate(db, source, { ...base, externalId: `s${i}`, title: `Spektakl ${i}`, startAt: same }, null, now);
    upsertCandidate(db, source, { ...base, externalId: "x", title: "Inny spektakl", startAt: "2026-12-10T18:00:00.000Z" }, null, now);
    expect(startCollapsed(db, source.id, { ...base, title: "Spektakl 0", startAt: same }, now)).toBe(true);
    expect(startCollapsed(db, source.id, { ...base, title: "Inny spektakl", startAt: "2026-12-10T18:00:00.000Z" }, now)).toBe(false);
    db.close();
  });
  it("decodes named entities left by CMS feeds", () => {
    expect(cleanText("P&oacute;łkolonie zimowe z MOK Radlin &ndash; &bdquo;Zima w kolorach&rdquo")).toBe("Półkolonie zimowe z MOK Radlin – „Zima w kolorach”");
    expect(cleanText("Rock &amp;oacute; roll")).toBe("Rock ó roll");
    expect(cleanText("Tom &amp; Jerry")).toBe("Tom & Jerry");
    expect(decodeEntities("https://x.pl/?a=1&copy=2")).toBe("https://x.pl/?a=1&copy=2");
  });
});

describe("descriptions", () => {
  it("never prints 00:00 and phrases multi-day events as 'potrwa do'", () => {
    const midnight = writeDescriptions({ ...base, title: "Andrzej Piaseczny", startAt: "2026-12-14T23:00:00.000Z" }, "koncerty", "Bielsko-Biała");
    expect(midnight.short).not.toContain("00:00");
    expect(midnight.long).toContain("odbędzie się we wtorek, 15 grudnia 2026 r.");
    const series = writeDescriptions({ ...base, endAt: "2027-01-15T09:00:00.000Z" }, "kultura", "Radom");
    expect(series.long).toContain("Potrwa do 15 stycznia 2027 r.");
    const evening = writeDescriptions({ ...base, startAt: "2026-12-12T17:00:00.000Z", endAt: "2026-12-12T21:00:00.000Z" }, "koncerty", "Radom");
    expect(evening.long).toContain("Zakończenie: godz. 22:00.");
  });
});

describe("title quoting", () => {
  it("does not double the quotation marks of titles that already have them", () => {
    const text = writeDescriptions({ ...base, title: "Wystawa „Szopki krakowskie”" }, "kultura", "Radom");
    expect(text.long).toContain("Wydarzenie kulturalne Wystawa „Szopki krakowskie” odbędzie się");
    expect(writeDescriptions({ ...base, title: "IRA" }, "koncerty", "Warszawa").long).toContain("Koncert „IRA” odbędzie się");
  });
});

describe("autopublish guards from the local pilot", () => {
  it("keeps date-only concerts out of autopublication but not date-only fairs", () => {
    const concert = assessQuality({ ...base, title: "DŻEM", isAllDay: true }, { cityId: "c", categorySlug: "koncerty", categoryFromFallback: "strong", now });
    expect(concert.issues.map(issue => issue.code)).toContain("time_unknown");
    expect(concert.score).toBeLessThan(0.85);
    const fair = assessQuality({ ...base, title: "Jarmark", isAllDay: true }, { cityId: "c", categorySlug: "targi", now });
    expect(fair.score).toBe(1);
  });

  it("penalises weak source defaults (e.g. a multi-purpose arena) below the autopublish threshold", async () => {
    const { fallbackStrength } = await import("../src/quality.ts");
    expect(fallbackStrength(0.9)).toBe("strong");
    expect(fallbackStrength(0.72)).toBe("weak");
    expect(fallbackStrength(null)).toBe("weak");
    expect(assessQuality({ ...base, title: "CAVALIADA Kraków 2027" }, { cityId: "c", categorySlug: "koncerty", categoryFromFallback: "weak", now }).score).toBe(0.8);
    expect(assessQuality({ ...base, title: "IRA" }, { cityId: "c", categorySlug: "koncerty", categoryFromFallback: "strong", now }).score).toBe(0.9);
  });
});

describe("classes and courses", () => {
  it("sends classes to moderation instead of autopublication", () => {
    const scored = assessQuality({ ...base, title: "Amanti dell'Opera - zajęcia wokalne" }, { cityId: "c", categorySlug: "koncerty", now });
    expect(scored.issues.map(issue => issue.code)).toContain("class_like");
    expect(scored.score).toBeLessThan(0.85);
  });
});

describe("prices and tours found in the 300-limit run", () => {
  it("reads the human cost text before Tribe's separator-less values", async () => {
    const { tribeAmounts } = await import("../src/extract/tribe.ts");
    expect(tribeAmounts({ cost: "PLN140,00", cost_details: { values: ["14000"] } })).toEqual([140]);
    expect(tribeAmounts({ cost: "PLN99,00", cost_details: { values: ["9900"] } })).toEqual([99]);
    expect(tribeAmounts({ cost: "20 – 40 zł", cost_details: { values: ["20", "40"] } })).toEqual([20, 40]);
    expect(tribeAmounts({ cost: "Wstęp wolny", cost_details: { values: [] } })).toEqual([0]);
    expect(tribeAmounts({ cost: "", cost_details: { values: ["35"] } })).toEqual([35]);
  });

  it("sends implausible prices to moderation and treats guided tours as culture", () => {
    expect(assessQuality({ ...base, priceType: "paid", priceMin: 14000, priceMax: 14000 }, { cityId: "c", categorySlug: "kultura", now }).score).toBeLessThan(0.85);
    expect(classifyCategory({ ...base, title: "Zwiedzanie Filharmonii w języku niemieckim" }, slugs)).toBe("kultura");
  });
});

describe("raw item retention", () => {
  it("keeps pages that are still waiting for extraction when a burst of detail pages arrives", async () => {
    const { openDb: open } = await import("../src/db.ts");
    const { storeRaw } = await import("../src/agents/ingest.ts");
    const db = open(":memory:");
    try {
      const { id: sourceId } = registerSource(db, { url: "https://club.example.pl", discoveredVia: "test" })!;
      updateSource(db, sourceId, { status: "active", integration_type: "jsonld" });
      const page = (n: number) => `<script type="application/ld+json">{"@type":"Event","name":"Koncert ${n}","startDate":"2026-12-${10 + n}T19:00:00+01:00","location":{"@type":"Place","name":"Klub","address":"ul. Długa 1, 00-001 Warszawa"}}</script>`;
      const ids = Array.from({ length: 8 }, (_, n) => storeRaw(db, sourceId, `https://club.example.pl/e/${n}`, "text/html", page(n)));
      const services: Services = { publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined, catalog: async () => null };
      const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "development" }), { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true }, services, { now: () => now });
      for (const rawItemId of ids) {
        enqueue(db, "extraction", "extract.raw", { rawItemId, listing: false }, { runAfter: now });
        await runtime.runJob(claim(db, ["extraction"], "test", 1000, now)!);
      }
      expect(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'dead'").get()).toMatchObject({ n: 0 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE source_id = ?").get(sourceId)).toMatchObject({ n: 8 });
      expect(db.prepare("SELECT COUNT(*) AS n FROM raw_items WHERE source_id = ?").get(sourceId)).toMatchObject({ n: 5 });
    } finally {
      db.close();
    }
  });
});
