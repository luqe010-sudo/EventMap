import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { fetchPagesWithImpressions } from "../src/gsc.ts";
import { eventEndsAt, indexedPathSet, leadDecision, listingPathsFor, normalizePath, storeIndexedPages } from "../src/lead-time.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";

const now = new Date("2026-12-03T12:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * 86400_000).toISOString();
const base: EventFacts = {
  externalId: "1", title: "Koncert kolęd w Resursie", startAt: inDays(1), endAt: null, isAllDay: false,
  venueName: "Resursa", address: "ul. Malczewskiego 7", city: "Radom", postalCode: null, latitude: 51.4, longitude: 21.15,
  priceType: "paid", priceMin: 40, priceMax: 60, currency: "PLN", url: "https://resursa.example.pl/w", status: "scheduled",
  organizerName: null, keywords: [], method: "json_api"
};

describe("lead-time rule", () => {
  it("lists the city-scoped pages an event appears on, with the public plural category", () => {
    expect(listingPathsFor("radom", "koncert")).toEqual([
      "/koncerty/radom", "/koncerty/radom/dzis", "/koncerty/radom/weekend", "/koncerty/radom/ten-tydzien",
      "/radom", "/radom/dzis", "/radom/jutro", "/radom/weekend", "/radom/nastepny-weekend", "/radom/w-okolicy"
    ]);
    expect(listingPathsFor(null, "koncert")).toEqual([]);
    expect(normalizePath("https://mapaimprez.pl/Koncerty/Radom/?utm=x")).toBe("/koncerty/radom");
  });

  it("measures until the event is over: end date, or the end of an all-day event's day", () => {
    expect(eventEndsAt({ startAt: inDays(1), endAt: inDays(20), isAllDay: false })).toBe(Date.parse(inDays(20)));
    expect(eventEndsAt({ startAt: inDays(1), endAt: null, isAllDay: true })).toBe(Date.parse(inDays(2)));
  });

  it("holds an event that ends too soon unless one of its listing pages is in Google", () => {
    const input = { facts: base, now, minLeadDays: 7, citySlug: "radom", categorySlug: "koncerty", indexed: null };
    expect(leadDecision(input)).toMatchObject({ publish: false, reason: "short_lead", endsInDays: 1, indexedData: false });
    expect(leadDecision({ ...input, indexed: new Set(["/sport/radom"]) })).toMatchObject({ publish: false, indexedData: true });
    expect(leadDecision({ ...input, indexed: new Set(["/radom"]) })).toMatchObject({ publish: true, reason: "indexed_listing", page: "/radom" });
    expect(leadDecision({ ...input, facts: { ...base, startAt: inDays(8) } })).toMatchObject({ publish: true, reason: "lead" });
    // A long exhibition that started yesterday is still on for weeks.
    expect(leadDecision({ ...input, facts: { ...base, startAt: inDays(-1), endAt: inDays(40) } })).toMatchObject({ publish: true, reason: "lead" });
    expect(leadDecision({ ...input, minLeadDays: 0 })).toMatchObject({ publish: true, reason: "off" });
  });

  it("ignores stale Search Console data", () => {
    const db = openDb(":memory:");
    try {
      storeIndexedPages(db, { fetchedAt: new Date(now.getTime() - 20 * 86400_000).toISOString(), site: "sc-domain:example.pl", days: 28, paths: ["/radom"] });
      expect(indexedPathSet(db, now)).toBeNull();
      storeIndexedPages(db, { fetchedAt: now.toISOString(), site: "sc-domain:example.pl", days: 28, paths: ["https://example.pl/Radom/"] });
      expect([...indexedPathSet(db, now)!]).toEqual(["/radom"]);
    } finally {
      db.close();
    }
  });
});

describe("lead-time rule in the pipeline", () => {
  function setup() {
    const db = openDb(":memory:");
    const { id: sourceId } = registerSource(db, { url: "https://resursa.example.pl", discoveredVia: "test" })!;
    updateSource(db, sourceId, { status: "active" });
    const add = (facts: EventFacts) => {
      const { id } = upsertCandidate(db, getSource(db, sourceId)!, facts, null, now);
      db.prepare("UPDATE candidates SET city_id = 'radom-id', city_name = 'Radom', status = 'geo_ok' WHERE id = ?").run(id);
      return id;
    };
    const services: Services = {
      publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined,
      catalog: async () => ({
        categories: new Map([["koncerty", "muzyka"]]),
        cities: [{ id: "radom-id", name: "Radom", slug: "radom", voivodeship: "mazowieckie", county: null, latitude: 51.4, longitude: 21.15 }], loadedAt: 0
      })
    };
    const runtime = createRuntime(db, loadConfig({ ENGINE_PUBLISH_MODE: "dry_run", ENGINE_PUBLISH_MIN_LEAD_DAYS: "7" }), {
      get: async () => { throw new Error("network disabled in tests"); }, robotsAllows: async () => true
    }, services, { now: () => now });
    const run = async (agent: string, type: string, payload: Record<string, unknown> = {}) => {
      const jobId = enqueue(db, agent, type, payload, { runAfter: now });
      await runtime.runJob(claim(db, [agent], "test", 1000, now)!);
      return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
    };
    const status = (id: number) => db.prepare("SELECT status, lead_note FROM candidates WHERE id = ?").get(id) as { status: string; lead_note: string | null };
    return { db, add, run, status };
  }

  it("holds a new event that ends tomorrow before enrichment and lets a later one through", async () => {
    const { db, add, run, status } = setup();
    try {
      const soon = add({ ...base, externalId: "soon" });
      const later = add({ ...base, externalId: "later", title: "Koncert noworoczny w Resursie", startAt: inDays(10) });
      expect(await run("quality", "quality.check", { candidateId: soon })).toEqual({ shortLead: 1 });
      expect(status(soon)).toMatchObject({ status: "short_lead" });
      expect(status(soon).lead_note).toContain("brak danych z Search Console");
      expect(db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'content.enrich' AND payload LIKE ?").get(`%"candidateId":${soon}%`)).toEqual({ n: 0 });
      await run("quality", "quality.check", { candidateId: later });
      expect(status(later).status).toBe("quality_ok");
    } finally {
      db.close();
    }
  });

  it("re-queues a held event once its city page shows up in Search Console", async () => {
    const { db, add, run, status } = setup();
    try {
      const soon = add({ ...base, externalId: "soon" });
      await run("quality", "quality.check", { candidateId: soon });
      expect(await run("quality", "quality.short_lead_recheck")).toMatchObject({ held: 1, requeued: 0 });
      storeIndexedPages(db, { fetchedAt: now.toISOString(), site: "sc-domain:example.pl", days: 28, paths: ["/koncerty/radom"] });
      expect(await run("quality", "quality.short_lead_recheck")).toMatchObject({ held: 1, requeued: 1 });
      await run("quality", "quality.check", { candidateId: soon });
      expect(status(soon)).toEqual({ status: "quality_ok", lead_note: null });
    } finally {
      db.close();
    }
  });

  it("checks again at publication (after waiting for the cap or AI) but never holds updates", async () => {
    const { db, add, run, status } = setup();
    try {
      const fresh = add({ ...base, externalId: "fresh" });
      db.prepare("UPDATE candidates SET status = 'ready', category_slug = 'koncerty' WHERE id = ?").run(fresh);
      expect(await run("publisher", "publish.candidate", { candidateId: fresh })).toEqual({ shortLead: 1 });
      expect(status(fresh).status).toBe("short_lead");
      const owned = add({ ...base, externalId: "owned", title: "Koncert w Resursie (aktualizacja)" });
      db.prepare("UPDATE candidates SET status = 'ready', category_slug = 'koncerty', supabase_event_id = 'existing' WHERE id = ?").run(owned);
      expect(await run("publisher", "publish.candidate", { candidateId: owned })).toEqual({ dryRun: true, wouldUpdate: true });
    } finally {
      db.close();
    }
  });
});

describe("Search Console pages", () => {
  it("signs a service-account token request and keeps only pages with impressions", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "gsc-test-"));
    try {
      const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const keyFile = path.join(dir, "key.json");
      writeFileSync(keyFile, JSON.stringify({ type: "service_account", client_email: "reader@example.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }));
      const calls: string[] = [];
      const fetchImpl = async (url: string, init: RequestInit) => {
        calls.push(url);
        if (url.includes("oauth2")) {
          expect(String(init.body)).toContain("grant_type=urn");
          return Response.json({ access_token: "token" });
        }
        expect((init.headers as Record<string, string>).authorization).toBe("Bearer token");
        expect(JSON.parse(String(init.body))).toMatchObject({ dimensions: ["page"], startDate: "2026-11-06", endDate: "2026-12-03" });
        return Response.json({ rows: [{ keys: ["https://example.pl/radom"], impressions: 4 }, { keys: ["https://example.pl/koncerty/radom/"], impressions: 1 }, { keys: ["https://example.pl/nic"], impressions: 0 }] });
      };
      const result = await fetchPagesWithImpressions({ credentialsFile: keyFile, site: "sc-domain:example.pl", now, fetchImpl });
      expect(result.paths.sort()).toEqual(["/koncerty/radom", "/radom"]);
      expect(calls[1]).toContain(encodeURIComponent("sc-domain:example.pl"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
