import { describe, expect, it } from "vitest";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { eventGoesLive } from "../src/autopublish.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { audit } from "../src/store.ts";
import { completeness, DEFAULT_TIER_SETTINGS, isGenericTitle, publicationTier, type TierInput } from "../src/tiers.ts";

const now = new Date("2026-12-03T12:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * 86400_000).toISOString();

const arena: EventFacts = {
  externalId: "a1", title: "Artysta X — trasa koncertowa 2027", startAt: inDays(30), endAt: null, isAllDay: false,
  venueName: "Tauron Arena Kraków", address: "ul. Lema 7", city: "Kraków", postalCode: null, latitude: 50.07, longitude: 19.99,
  priceType: "paid", priceMin: 150, priceMax: 300, currency: "PLN", url: "https://arena.example.pl/w/1", status: "scheduled",
  organizerName: null, keywords: [], method: "jsonld", details: { performers: ["Artysta X"] }
};
const local: EventFacts = {
  ...arena, externalId: "b1", title: "Koncert zespołu Lokalni", venueName: "Dom Kultury", address: "ul. Rynek 1", city: "Łowicz",
  latitude: 52.1, longitude: 19.94, priceType: "paid", priceMin: 20, priceMax: 20, details: { performers: ["Lokalni"] }
};
const thin: EventFacts = {
  ...local, externalId: "c1", title: "Spotkanie autorskie", address: null, latitude: null, longitude: null, pin: "none",
  priceType: "unknown", priceMin: null, priceMax: null, details: {}
};
const input = (facts: EventFacts, extra: Partial<TierInput> = {}): TierInput => ({
  facts, categorySlug: "koncerty", cityName: facts.city, opportunityScore: 50, otherSources: 0, issues: [], ...extra
});

describe("publication tiers", () => {
  it("puts a big-venue tour in a big city in A, with its signals", () => {
    const decision = publicationTier(input(arena));
    expect(decision.tier).toBe("A");
    expect(decision.completeness).toBe(1);
    expect(decision.signals.join(" ")).toMatch(/duży obiekt.*trasa.*duże miasto/);
  });

  it("puts a high-EOS event in A on its own, but not when its page would be empty", () => {
    expect(publicationTier(input(local, { opportunityScore: 75 })).tier).toBe("A");
    const empty = publicationTier(input({ ...local, priceType: "unknown", details: {} }, { opportunityScore: 90, categorySlug: "inne" }));
    expect(empty.tier).toBe("B");
    expect(empty.reasons[0]).toContain("potencjał A, ale kompletność");
  });

  it("counts a Wikidata performer and other sources as signals", () => {
    const small = { ...local, city: "Łowicz" };
    expect(publicationTier(input(small, { imageOrigin: "commons_performer", otherSources: 1 })).tier).toBe("A");
    expect(publicationTier(input(small, { imageOrigin: "commons_performer" })).tier).toBe("B");
  });

  it("keeps a well-described local event in B", () => {
    expect(publicationTier(input(local))).toMatchObject({ tier: "B", reasons: ["wydarzenie lokalne"] });
  });

  it("holds an event whose date is not confirmed in C", () => {
    const decision = publicationTier(input(arena, { issues: [{ code: "html_unconfirmed", blocking: false, message: "" }] }));
    expect(decision.tier).toBe("C");
    expect(decision.reasons[0]).toContain("data niepotwierdzona");
    expect(publicationTier(input(local, { issues: [{ code: "year_inferred", blocking: false, message: "" }] })).tier).toBe("C");
  });

  it("holds small, poorly described meetings in C and says what is missing", () => {
    const decision = publicationTier(input(thin, { categorySlug: "kultura" }));
    expect(decision.tier).toBe("C");
    expect(decision.missing).toEqual(expect.arrayContaining(["adres", "cena"]));
    const bare = publicationTier(input({ ...thin, title: "Wieczór poezji Marii Nowak", isAllDay: true }, { categorySlug: "inne" }));
    expect(bare.tier).toBe("C");
    expect(bare.reasons[0]).toContain("mało użytecznych informacji");
  });

  it("does not hold a generic title once the event is well described", () => {
    expect(publicationTier(input({ ...local, title: "Koncert" })).tier).toBe("B");
  });

  it("can be switched off and the completeness rule can be disabled", () => {
    expect(publicationTier(input(thin), { ...DEFAULT_TIER_SETTINGS, enabled: false }).tier).toBe("B");
    expect(publicationTier(input(thin, { categorySlug: "kultura" }), { ...DEFAULT_TIER_SETTINGS, cMinCompleteness: 0 }).tier).toBe("B");
  });

  it("scores completeness from facts a visitor needs", () => {
    expect(completeness(arena, "koncerty", []).score).toBe(1);
    expect(completeness({ ...arena, isAllDay: true }, "koncerty", []).missing).toContain("godzina");
    expect(completeness({ ...arena, isAllDay: true }, "kultura", []).missing).not.toContain("godzina");
    expect(isGenericTitle("Warsztaty")).toBe(true);
    expect(isGenericTitle("Warsztaty ceramiczne dla dorosłych")).toBe(false);
  });
});

describe("tier A goes live after verification", () => {
  const config = { autoPublishMinScore: 0.85, eventAutopublishMinScore: 0.9, tiers: { enabled: true, aAutopublish: true } };
  it("publishes A at the source threshold without source autopublish, never against the owner", () => {
    const db = openDb(":memory:");
    try {
      const source = { id: 7, autopublish: 0 };
      expect(eventGoesLive(db, config, source, arena, 0.86, "A")).toBe(true);
      expect(eventGoesLive(db, config, source, arena, 0.86, "B")).toBe(false);
      expect(eventGoesLive(db, config, source, arena, 0.8, "A")).toBe(false);
      expect(eventGoesLive(db, { ...config, tiers: { enabled: true, aAutopublish: false } }, source, arena, 0.86, "A")).toBe(false);
      expect(eventGoesLive(db, config, source, { ...arena, method: "ai_html" }, 0.95, "A")).toBe(false);
      audit(db, "owner", "source.autopublish", { id: 7, enabled: false });
      expect(eventGoesLive(db, config, source, arena, 0.95, "A")).toBe(false);
    } finally {
      db.close();
    }
  });
});

describe("tiers in the pipeline", () => {
  function setup() {
    const db = openDb(":memory:");
    const { id: sourceId } = registerSource(db, { url: "https://dk.example.pl", discoveredVia: "test" })!;
    updateSource(db, sourceId, { status: "active" });
    const add = (facts: EventFacts, status = "quality_ok") => {
      const { id } = upsertCandidate(db, getSource(db, sourceId)!, facts, null, now);
      db.prepare("UPDATE candidates SET city_id = 'lowicz-id', city_name = ?, category_slug = 'kultura', status = ?, quality_score = 0.9, quality_issues = '[]' WHERE id = ?")
        .run(facts.city, status, id);
      return id;
    };
    const services: Services = {
      publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined,
      catalog: async () => ({
        categories: new Map([["kultura", "kultura-id"], ["koncerty", "koncerty-id"]]),
        cities: [{ id: "lowicz-id", name: "Łowicz", slug: "lowicz", voivodeship: "łódzkie", county: null, latitude: 52.1, longitude: 19.94 }], loadedAt: 0
      })
    };
    const runtime = createRuntime(db, loadConfig({ ENGINE_PUBLISH_MODE: "dry_run", ENGINE_PUBLISH_MIN_LEAD_DAYS: "0" }), {
      get: async () => { throw new Error("network disabled in tests"); }, robotsAllows: async () => true
    }, services, { now: () => now });
    const run = async (agent: string, type: string, payload: Record<string, unknown> = {}) => {
      const jobId = enqueue(db, agent, type, payload, { runAfter: now });
      await runtime.runJob(claim(db, [agent], "test", 1000, now)!);
      return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
    };
    const row = (id: number) => db.prepare("SELECT status, tier, tier_note FROM candidates WHERE id = ?").get(id) as { status: string; tier: string | null; tier_note: string | null };
    return { db, add, run, row };
  }

  it("holds a thin event before any AI call and lets a described one through", async () => {
    const { db, add, run, row } = setup();
    try {
      const weak = add(thin);
      const good = add(local);
      expect(await run("content", "content.write", { candidateId: weak })).toMatchObject({ tier: "C" });
      expect(row(weak)).toMatchObject({ status: "tier_hold", tier: "C" });
      expect(row(weak).tier_note).toContain("brakuje");
      expect(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'publish.candidate'").get()).toEqual({ n: 0 });
      expect(await run("content", "content.write", { candidateId: good })).toMatchObject({ ok: true, tier: "B" });
      expect(row(good).status).toBe("ready");
    } finally {
      db.close();
    }
  });

  it("holds C again at publication for rows that became ready earlier", async () => {
    const { db, add, run, row } = setup();
    try {
      const ready = add(thin, "ready");
      expect(await run("publisher", "publish.candidate", { candidateId: ready })).toEqual({ tier: "C", held: true });
      expect(row(ready).status).toBe("tier_hold");
    } finally {
      db.close();
    }
  });

  it("rejects held events once they are over and releases those that now pass", async () => {
    const { db, add, run, row } = setup();
    try {
      const past = add({ ...thin, externalId: "past", startAt: inDays(-1) }, "tier_hold");
      const filled = add({ ...local, externalId: "filled" }, "tier_hold");
      const still = add({ ...thin, externalId: "still", title: "Spotkanie klubu" }, "tier_hold");
      expect(await run("quality", "quality.tier_recheck")).toEqual({ held: 1, released: 1, rejected: 1 });
      expect(row(past).status).toBe("tier_rejected");
      expect(row(filled).status).toBe("quality_ok");
      expect(row(still).status).toBe("tier_hold");
    } finally {
      db.close();
    }
  });
});
