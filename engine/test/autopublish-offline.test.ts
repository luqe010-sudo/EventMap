import { describe, expect, it } from "vitest";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { sourcesReadyForAutopublish } from "../src/autopublish.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { createConnectivityProbe, looksLikeNetworkError } from "../src/net/connectivity.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { audit } from "../src/store.ts";

const now = new Date("2026-11-30T10:00:00Z");
const base: EventFacts = {
  externalId: "x:0", title: "Koncert", startAt: "2026-12-12T18:00:00.000Z", endAt: null, isAllDay: false, venueName: "Filharmonia", address: "ul. Długa 1",
  city: "Szczecin", postalCode: null, latitude: 53.43, longitude: 14.55, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN",
  url: "https://filharmonia.example.pl/e", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
};

function sourceWithSample(db: ReturnType<typeof openDb>, host: string, scores: Array<number | null>, statuses: string[] = []): number {
  const { id } = registerSource(db, { url: `https://${host}`, discoveredVia: "test" })!;
  updateSource(db, id, { status: "active", integration_type: "jsonld" });
  scores.forEach((score, index) => {
    const candidate = upsertCandidate(db, getSource(db, id)!, { ...base, externalId: `${host}:${index}`, title: `Koncert ${host} ${index}` }, null, now);
    db.prepare("UPDATE candidates SET status = ?, quality_score = ? WHERE id = ?").run(statuses[index] ?? "pending_review", score, candidate.id);
  });
  return id;
}

describe("automatic autopublish for new sources", () => {
  it("enables only sources with a clean, strong sample and never overrides the owner", async () => {
    const db = openDb(":memory:");
    try {
      const good = sourceWithSample(db, "good.example.pl", [0.9, 0.95, 1, 0.8, 0.9]);
      // Event Engine 2.0: four strong events are enough; a source is not blocked for being small.
      const small = sourceWithSample(db, "small.example.pl", [1, 1, 1, 1]);
      sourceWithSample(db, "failed.example.pl", [0.9, 0.9, 0.9, 0.9, 0.9, 0.3], ["pending_review", "pending_review", "pending_review", "pending_review", "pending_review", "quality_failed"]);
      sourceWithSample(db, "weak.example.pl", [0.8, 0.8, 0.8, 0.9, 0.9]);
      const ownerOff = sourceWithSample(db, "owner-off.example.pl", [1, 1, 1, 1, 1]);
      audit(db, "admin:owner", "source.autopublish", { id: ownerOff, domain: "owner-off.example.pl", enabled: false });
      const ai = sourceWithSample(db, "ai.example.pl", [1, 1, 1, 1, 1]);
      updateSource(db, ai, { integration_type: "ai_html" });
      // Plain HTML never qualifies without the owner's html_autopublish policy.
      const html = sourceWithSample(db, "html.example.pl", [1, 1, 1, 1, 1, 1]);
      updateSource(db, html, { integration_type: "html" });
      expect(sourcesReadyForAutopublish(db, 0.85, now).map(source => source.domain)).toEqual(["good.example.pl", "small.example.pl"]);

      const config = loadConfig({ ENGINE_ENV: "staging", ENGINE_PUBLISH_MODE: "publish" });
      const services: Services = { publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined, catalog: async () => null };
      const runtime = createRuntime(db, config, { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true }, services, { now: () => now });
      const jobId = enqueue(db, "publisher", "publish.enable_autopublish", {}, { runAfter: now });
      await runtime.runJob(claim(db, ["publisher"], "test", 1000, now)!);
      expect(JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result)).toEqual({ enabled: ["good.example.pl", "small.example.pl"] });
      expect(getSource(db, good)!.autopublish).toBe(1);
      expect(getSource(db, small)!.autopublish).toBe(1);
      expect(getSource(db, html)!.autopublish).toBe(0);
      expect(getSource(db, ownerOff)!.autopublish).toBe(0);
      expect(db.prepare("SELECT actor FROM audit WHERE action = 'source.autopublish_auto'").all()).toEqual([{ actor: "engine" }, { actor: "engine" }]);
      expect(sourcesReadyForAutopublish(db, 0.85, now)).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("lets a tiny structured source qualify once all its events are strong and it was watched for 12 hours", () => {
    const db = openDb(":memory:");
    try {
      sourceWithSample(db, "tiny.example.pl", [0.95]);
      expect(sourcesReadyForAutopublish(db, 0.85, new Date(now.getTime() + 3600_000))).toEqual([]);
      expect(sourcesReadyForAutopublish(db, 0.85, new Date(now.getTime() + 13 * 3600_000))).toMatchObject([{ domain: "tiny.example.pl", reason: "small_source_all_strong" }]);
    } finally {
      db.close();
    }
  });

  it("lets HTML sources graduate only with the owner's policy and confirmed events", async () => {
    const { setOwnerPolicy } = await import("../src/owner-policy.ts");
    const db = openDb(":memory:");
    try {
      const html = sourceWithSample(db, "html.example.pl", [1, 1, 1, 1, 1]);
      updateSource(db, html, { integration_type: "html" });
      setOwnerPolicy(db, "html_autopublish", true);
      expect(sourcesReadyForAutopublish(db, 0.85, now)).toEqual([]);
      db.prepare("UPDATE candidates SET facts = json_set(facts, '$.method', 'html', '$.evidence', json('{\"reader\":\"listing\",\"confirmedByDetail\":true}'))").run();
      expect(sourcesReadyForAutopublish(db, 0.85, now)).toMatchObject([{ domain: "html.example.pl", reason: "html_trial_passed", confirmed: 5 }]);
    } finally {
      db.close();
    }
  });
});

describe("offline computer", () => {
  it("recognises network errors and probes connectivity once per burst", async () => {
    expect(looksLikeNetworkError("getaddrinfo ENOTFOUND www.wroclaw.pl")).toBe(true);
    expect(looksLikeNetworkError("fetch failed")).toBe(true);
    expect(looksLikeNetworkError("HTTP 404")).toBe(false);
    let calls = 0;
    const down = createConnectivityProbe("https://supabase.example", async () => { calls += 1; throw new Error("offline"); });
    expect(await Promise.all([down(), down()])).toEqual([false, false]);
    expect(calls).toBe(1);
    expect(await createConnectivityProbe("https://supabase.example", async () => new Response(null, { status: 404 }))()).toBe(true);
    expect(await createConnectivityProbe(null)()).toBe(true);
  });

  it("does not penalise a source when the computer itself is offline", async () => {
    const db = openDb(":memory:");
    try {
      const { id } = registerSource(db, { url: "https://www.wroclaw.example.pl", discoveredVia: "test" })!;
      updateSource(db, id, { status: "active", integration_type: "ics", feed_url: "https://www.wroclaw.example.pl/cal.ics" });
      const config = loadConfig({ ENGINE_ENV: "staging" });
      let online = false;
      const services: Services = { publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined, catalog: async () => null, networkUp: async () => online };
      const fetcher = { get: async () => { throw new Error("getaddrinfo ENOTFOUND www.wroclaw.example.pl"); }, robotsAllows: async () => true };
      const runtime = createRuntime(db, config, fetcher, services, { now: () => now });
      const crawl = async () => {
        const jobId = enqueue(db, "crawler", "crawl.source", { sourceId: id }, { runAfter: now });
        await runtime.runJob(claim(db, ["crawler"], "test", 1000, now)!);
        return db.prepare("SELECT status, attempts, last_error FROM jobs WHERE id = ?").get(jobId) as { status: string; attempts: number; last_error: string };
      };
      expect(await crawl()).toMatchObject({ status: "queued", attempts: 0 });
      expect(getSource(db, id)).toMatchObject({ consecutive_failures: 0, status: "active", last_error: null });
      db.prepare("DELETE FROM jobs").run();
      online = true;
      expect(await crawl()).toMatchObject({ status: "done" });
      expect(getSource(db, id)).toMatchObject({ consecutive_failures: 1, last_error: "getaddrinfo ENOTFOUND www.wroclaw.example.pl" });
    } finally {
      db.close();
    }
  });
});
