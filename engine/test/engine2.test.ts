import { describe, expect, it } from "vitest";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { parseWpPosts, wpEventCategoryRoutes, wpEventTypeRoutes, wpHasTribe } from "../src/extract/wordpress.ts";
import type { EventFacts } from "../src/facts.ts";
import { eventOpportunity, pickWithExploration, priorityFromScore, setEventWeights, sourceOpportunity } from "../src/growth.ts";
import { growthPayload } from "../src/growth-report.ts";
import { isBlockedDomain } from "../src/legal/policy.ts";
import type { FetchResult } from "../src/net/fetcher.ts";
import { htmlChannelAllowed, ownerPolicies, setOwnerPolicy, sourceContext } from "../src/owner-policy.ts";
import { assessQuality } from "../src/quality.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { findVenue, rememberVenue, streetFromVenue, venueKeys } from "../src/venues.ts";

const now = new Date("2026-11-30T12:00:00Z");
const base: EventFacts = {
  externalId: "x:1", title: "Koncert kolęd", startAt: "2026-12-12T17:00:00.000Z", endAt: null, isAllDay: false, venueName: "Dom Kultury", address: null,
  city: "Gorlice", postalCode: null, latitude: null, longitude: null, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN",
  url: "https://gck.example.pl/koncert", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
};

describe("WordPress REST channel", () => {
  it("finds event post types and event categories, skipping helper types", () => {
    const types = JSON.stringify({
      post: { slug: "post", rest_base: "posts" }, tribe_venue: { slug: "tribe_venue", rest_base: "tribe_venue" },
      events: { slug: "events", name: "Wydarzenia", rest_base: "events" }, spektakl: { slug: "spektakl", rest_base: "spektakl" },
      product: { slug: "product", rest_base: "product" }, sp_team: { slug: "sp_team", rest_base: "teams" }
    });
    expect(wpEventTypeRoutes(types, "https://gck.example.pl/wp-json/").map(route => route.kind === "posts" ? route.label : "")).toEqual(["typ events", "typ spektakl"]);
    const categories = JSON.stringify([{ id: 4, slug: "wydarzenia", name: "Wydarzenia", count: 40 }, { id: 5, slug: "wydarzylo-sie", name: "Wydarzyło się", count: 80 }, { id: 6, slug: "ogloszenia", count: 9 }]);
    expect(wpEventCategoryRoutes(categories, "https://gck.example.pl/wp-json/")[0]).toMatchObject({ url: expect.stringContaining("categories=4&") });
    expect(wpHasTribe(JSON.stringify({ namespaces: ["wp/v2", "tribe/events/v1"] }))).toBe(true);
  });

  it("keeps only links and titles of same-site posts", () => {
    const body = JSON.stringify([{ link: "https://gck.example.pl/koncert/", title: { rendered: "Koncert &#8211; kolędy" }, content: { rendered: "<p>opis</p>" } }, { link: "https://obcy.example.com/x", title: { rendered: "X" } }]);
    expect(parseWpPosts(body, "https://www.gck.example.pl/")).toEqual([{ link: "https://gck.example.pl/koncert/", title: "Koncert – kolędy", modified: null }]);
  });
});

describe("source context and owner policies", () => {
  it("derives the city from a municipality name and the venue from an institution", () => {
    expect(sourceContext({ city: null, name: "Gmina Siechnice", kind: "municipality" }, null)).toEqual({ city: "Siechnice", defaultVenue: null });
    expect(sourceContext({ city: "powiat pruszkowski", name: "Starostwo", kind: "municipality" }, null).city).toBeNull();
    expect(sourceContext({ city: "Gorlice", name: "Gorlickie Centrum Kultury", kind: "institution" }, null)).toEqual({ city: "Gorlice", defaultVenue: "Gorlickie Centrum Kultury" });
  });

  it("allows HTML for channel-neutral rules and for L5 only after the owner's decision", () => {
    const db = openDb(":memory:");
    try {
      expect(htmlChannelAllowed(db, { legal_rule: "L6_public_sector" })).toBe(true);
      expect(htmlChannelAllowed(db, { legal_rule: "L1_ai" })).toBe(true);
      expect(htmlChannelAllowed(db, { legal_rule: "L5_organizer_own_channel" })).toBe(false);
      expect(htmlChannelAllowed(db, { legal_rule: null })).toBe(false);
      setOwnerPolicy(db, "html_l5", true);
      expect(htmlChannelAllowed(db, { legal_rule: "L5_organizer_own_channel" })).toBe(true);
      expect(ownerPolicies(db)).toEqual({ html_l5: true, html_autopublish: false });
    } finally { db.close(); }
  });

  it("treats web archives as blocked domains", () => {
    expect(isBlockedDomain("web.archive.org")).toBe(true);
    expect(isBlockedDomain("archive.ph")).toBe(true);
    expect(isBlockedDomain("gck.gorlice.pl")).toBe(false);
  });
});

describe("venues and pins", () => {
  it("remembers a venue under its name, its name without room details and its street", () => {
    expect(venueKeys("Warsztaty Kultury w Lublinie, ul. Grodzka 5a - sala widowiskowa, II piętro", null)).toEqual(expect.arrayContaining(["warsztaty kultury w lublinie", "adres grodzka 5a"]));
    expect(streetFromVenue("IX LO ul. ks. P. Skargi 31")).toBe("ul. ks. P. Skargi 31");
    const db = openDb(":memory:");
    try {
      rememberVenue(db, { cityId: "lub", name: "Warsztaty Kultury w Lublinie", address: "ul. Grodzka 7", latitude: 51.25, longitude: 22.57, origin: "supabase" });
      expect(findVenue(db, "lub", "Warsztaty Kultury w Lublinie, ul. Grodzka 7 – sala warsztatowa, parter", null)).toMatchObject({ latitude: 51.25, origin: "supabase" });
      expect(findVenue(db, "lub", "Inne miejsce", "Grodzka 7")).toMatchObject({ latitude: 51.25 });
      expect(findVenue(db, "waw", "Warsztaty Kultury w Lublinie", null)).toBeNull();
      rememberVenue(db, { cityId: "x", name: "Za granicą", address: null, latitude: 48.1, longitude: 11.5, origin: "geocode" });
      expect(findVenue(db, "x", "Za granicą", null)).toBeNull();
    } finally { db.close(); }
  });

  it("publishes a verified city and venue without a pin instead of blocking, and never at the city centre", async () => {
    const db = openDb(":memory:");
    try {
      const { id } = registerSource(db, { url: "https://gck.example.pl", discoveredVia: "test", city: "Gorlice", kind: "institution", name: "GCK" })!;
      updateSource(db, id, { status: "active", legal_rule: "L6_public_sector" });
      const candidate = upsertCandidate(db, getSource(db, id)!, base, null, now);
      const services: Services = {
        publicDb: null, serviceDb: null, notify: async () => undefined, geocode: async () => null,
        catalog: async () => ({ categories: new Map([["koncerty", "k"]]), cities: [{ id: "gor", name: "Gorlice", slug: "gorlice", voivodeship: "małopolskie", county: null, latitude: 49.65, longitude: 21.16 }], loadedAt: 0 })
      };
      const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "staging" }), { get: async () => { throw new Error("offline"); }, robotsAllows: async () => true }, services, { now: () => now });
      enqueue(db, "geo", "geo.resolve", { candidateId: candidate.id }, { runAfter: now });
      await runtime.runJob(claim(db, ["geo"], "t", 1000, new Date(Date.now() + 1000))!);
      const row = db.prepare("SELECT status, facts FROM candidates WHERE id = ?").get(candidate.id) as { status: string; facts: string };
      const facts = JSON.parse(row.facts) as EventFacts;
      expect(row.status).toBe("geo_ok");
      expect(facts).toMatchObject({ pin: "none", latitude: null, longitude: null, city: "Gorlice" });
      const quality = assessQuality(facts, { cityId: "gor", categorySlug: "koncerty", now });
      expect(quality.issues.filter(issue => issue.blocking)).toEqual([]);
      expect(quality.issues.map(issue => issue.code)).toEqual(expect.arrayContaining(["no_pin", "no_address"]));
      expect(quality.score).toBeCloseTo(0.85, 2);
    } finally { db.close(); }
  });

  it("turns a fake midnight into a date-only event", async () => {
    const db = openDb(":memory:");
    try {
      const { id } = registerSource(db, { url: "https://teatr.example.pl", discoveredVia: "test", city: "Gorlice" })!;
      const candidate = upsertCandidate(db, getSource(db, id)!, { ...base, startAt: "2026-12-12T23:00:00.000Z", latitude: 49.65, longitude: 21.16 }, null, now);
      const services: Services = { publicDb: null, serviceDb: null, notify: async () => undefined, geocode: async () => null,
        catalog: async () => ({ categories: new Map(), cities: [{ id: "gor", name: "Gorlice", slug: "gorlice", voivodeship: null, county: null, latitude: 49.65, longitude: 21.16 }], loadedAt: 0 }) };
      const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "staging" }), { get: async () => { throw new Error("offline"); }, robotsAllows: async () => true }, services, { now: () => now });
      enqueue(db, "geo", "geo.resolve", { candidateId: candidate.id }, { runAfter: now });
      await runtime.runJob(claim(db, ["geo"], "t", 1000, new Date(Date.now() + 1000))!);
      expect(JSON.parse((db.prepare("SELECT facts FROM candidates WHERE id = ?").get(candidate.id) as { facts: string }).facts)).toMatchObject({ isAllDay: true, pin: "source" });
    } finally { db.close(); }
  });
});

describe("growth intelligence", () => {
  it("scores events 0–100 from explicit heuristics, separately from quality", () => {
    const concert = eventOpportunity({ facts: { ...base, title: "Trasa jubileuszowa — koncert", venueName: "TAURON Arena", priceType: "paid", priceMin: 120, priceMax: 250 }, category: "koncerty", city: "Kraków", now, otherSources: 2, cityInventory: 500, categoryShareInRegion: 1 });
    const meeting = eventOpportunity({ facts: { ...base, title: "Spotkanie klubu książki", venueName: "Filia nr 3" }, category: "kultura", city: "Bobowa", now, otherSources: 0, cityInventory: null, categoryShareInRegion: null });
    expect(concert.score).toBeGreaterThan(meeting.score);
    expect(concert.score).toBeLessThanOrEqual(100);
    expect(meeting.score).toBeGreaterThanOrEqual(0);
    expect(concert.confidence).toBe("medium");
    expect(meeting).toMatchObject({ confidence: "low", heuristic: true });
    expect(concert.signals.join(" ")).toContain("innych źródłach");
  });

  it("uses the owner's weights and rejects an all-zero set", () => {
    const db = openDb(":memory:");
    try {
      expect(setEventWeights(db, { demand: 0, popularity: 0, audience: 0, timing: 100, seo: 0, monetization: 0, gap: 0 }).timing).toBe(100);
      expect(() => setEventWeights(db, { timing: 0 })).toThrow();
    } finally { db.close(); }
  });

  it("values productive sources and estimates unintegrated ones; maps scores to queue priorities", () => {
    const active = sourceOpportunity({ status: "active", integration: "jsonld", kind: "venue", city: "Wrocław", name: "Klub", legalRule: "L5", candidates30d: 60, unique30d: 55, duplicates30d: 5, avgEos: 70, highEos: 12, failures: 0, aiHtml: false, published30d: 50, fetches30d: 40 });
    const waiting = sourceOpportunity({ status: "no_integration", integration: "unknown", kind: "institution", city: "Wrocław", name: "Filharmonia", legalRule: "L6", candidates30d: 0, unique30d: 0, duplicates30d: 0, avgEos: null, highEos: 0, failures: 0, aiHtml: false, published30d: 0, fetches30d: 0 });
    expect(active.score).toBeGreaterThan(60);
    expect(waiting.score).toBeGreaterThan(40);
    expect(priorityFromScore(100, 20, 120)).toBe(20);
    expect(priorityFromScore(0, 20, 120)).toBe(120);
    expect(priorityFromScore(null, 20, 120)).toBe(70);
  });

  it("reserves a share of picks for exploration", () => {
    const rows = Array.from({ length: 100 }, (_, index) => ({ id: index, score: index < 50 ? 90 : null }));
    const picked = pickWithExploration(rows, 10, row => row.score, () => 0.99);
    expect(picked.filter(row => row.score === 90)).toHaveLength(8);
    expect(picked).toHaveLength(10);
  });

  it("reports value without inventing traffic", () => {
    const db = openDb(":memory:");
    try {
      const report = growthPayload(db, loadConfig({}), now);
      expect(report.value.organicTraffic).toBeNull();
      expect(report.value.organicTrafficNote).toContain("Search Console");
      expect(report.weights.explorationShare).toBe(0.2);
    } finally { db.close(); }
  });
});

describe("integration with plain HTML", () => {
  const listing = `<main><div class="list">
    <div class="item"><a href="/w/koncert"><span class="date">12.12.2026</span><h3>Koncert kolęd</h3></a></div>
    <div class="item"><a href="/w/spektakl"><span class="date">14.12.2026</span><h3>Spektakl dla dzieci</h3></a></div>
    <div class="item"><a href="/w/wystawa"><span class="date">03.01.2027</span><h3>Wernisaż wystawy</h3></a></div>
  </div></main>`;
  const detail = (title: string, date: string) => `<main><article><h1>${title}</h1><p>Data: ${date}, godz. 18:00</p><p>Miejsce: Sala widowiskowa</p></article></main>`;
  const pages: Record<string, string> = {
    "https://gok.example.pl/": `<html><body><a href="/wydarzenia">Wydarzenia</a></body></html>`,
    "https://gok.example.pl/wydarzenia": listing,
    "https://gok.example.pl/w/koncert": detail("Koncert kolęd", "12.12.2026"),
    "https://gok.example.pl/w/spektakl": detail("Spektakl dla dzieci", "14.12.2026"),
    "https://gok.example.pl/w/wystawa": detail("Wernisaż wystawy", "03.01.2027")
  };
  const fetcher = {
    async get(url: string): Promise<FetchResult> {
      const body = pages[url];
      return { ok: Boolean(body), status: body ? 200 : 404, url, contentType: "text/html", body: body ?? "", bytes: body?.length ?? 0, notModified: false, etag: null, lastModified: null };
    },
    robotsAllows: async () => true
  };

  it("activates a public-sector source on its HTML listing, confirms items on their pages, and waits for the owner for L5", async () => {
    const db = openDb(":memory:");
    try {
      const services: Services = { publicDb: null, serviceDb: null, notify: async () => undefined, geocode: async () => null, catalog: async () => null };
      const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "staging" }), fetcher, services, { now: () => now });
      const run = async (agent: string) => { const job = claim(db, [agent], "t", 1000, new Date(Date.now() + 1000))!; await runtime.runJob(job); return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(job.id) as { result: string }).result); };
      const { id } = registerSource(db, { url: "https://gok.example.pl", discoveredVia: "test", kind: "municipality", name: "Gmina Bobowa" })!;
      updateSource(db, id, { status: "approved", legal_rule: "L6_public_sector" });
      db.prepare("INSERT INTO memory (scope, key, value, updated_at) VALUES ('probe', ?, ?, ?)").run(String(id), JSON.stringify({ icsFeeds: [], rssFeeds: [], listingPages: ["https://gok.example.pl/wydarzenia"], hasJsonLdEvents: false, tribeApi: null }), now.toISOString());
      enqueue(db, "integration", "integration.activate", { sourceId: id }, { runAfter: now });
      expect(await run("integration")).toMatchObject({ activated: "html", sample: 3, tried: 3, confirmed: 3 });
      expect(getSource(db, id)).toMatchObject({ status: "active", integration_type: "html", feed_url: "https://gok.example.pl/wydarzenia" });

      // Crawl → listing items (unconfirmed) → their pages → confirmed with time and venue.
      enqueue(db, "crawler", "crawl.source", { sourceId: id }, { runAfter: now });
      await run("crawler");
      expect(await run("extraction")).toMatchObject({ events: 3, fresh: 3 });
      for (let i = 0; i < 3; i++) { await run("crawler"); await run("extraction"); }
      const rows = (db.prepare("SELECT facts FROM candidates WHERE source_id = ? ORDER BY id").all(id) as Array<{ facts: string }>).map(row => JSON.parse(row.facts));
      expect(rows).toHaveLength(3);
      expect(rows.every(row => row.evidence.confirmedByDetail && !row.isAllDay && row.venueName === "Sala widowiskowa" && row.city === "Bobowa")).toBe(true);

      const { id: l5 } = registerSource(db, { url: "https://klub.example.pl", discoveredVia: "test" })!;
      updateSource(db, l5, { status: "approved", legal_rule: "L5_organizer_own_channel" });
      enqueue(db, "integration", "integration.activate", { sourceId: l5 }, { runAfter: now });
      expect(await run("integration")).toMatchObject({ activated: null, waiting: "owner_policy:html_l5" });
      expect(db.prepare("SELECT kind, subject_id, status FROM decisions").all()).toEqual([{ kind: "owner_policy", subject_id: "html_l5", status: "open" }]);
    } finally { db.close(); }
  });
});
