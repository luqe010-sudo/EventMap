import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import type { Database } from "../../database.types.ts";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";

const now = new Date("2026-11-28T10:00:00Z");
const base: EventFacts = {
  externalId: "x:1", title: "Koncert kolęd", startAt: "2026-12-12T18:00:00.000Z", endAt: null, isAllDay: false, venueName: "Filharmonia", address: "ul. Długa 1",
  city: "Koszalin", postalCode: null, latitude: 54.19, longitude: 16.17, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN",
  url: "https://filharmonia.example.pl/e/1", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
};

describe("promotion from moderation", () => {
  it("publishes untouched engine records that meet the auto-publication rule and leaves edited or AI-read ones", async () => {
    const db = openDb(":memory:");
    const patches: Array<{ id: string | null; updatedAt: string | null; filters: string }> = [];
    const client = createClient<Database>("https://supabase.example", "fixture-key", {
      auth: { persistSession: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        const id = url.searchParams.get("id")?.replace("eq.", "") ?? null;
        const updatedAt = url.searchParams.get("updated_at")?.replace("eq.", "") ?? null;
        patches.push({ id, updatedAt, filters: url.search });
        expect(init?.method).toBe("PATCH");
        // Event "edited" was changed by an admin: its updated_at no longer matches.
        const rows = id === "fresh" && updatedAt === "t1" ? [{ id, status: "published", updated_at: "t2" }] : [];
        const single = String(new Headers(init?.headers).get("accept")).includes("vnd.pgrst.object");
        return single ? (rows[0] ? Response.json(rows[0]) : new Response(JSON.stringify({ code: "PGRST116", message: "0 rows" }), { status: 406 })) : Response.json(rows);
      } }
    });
    try {
      const config = loadConfig({ ENGINE_ENV: "staging", ENGINE_PUBLISH_MODE: "publish", ENGINE_AUTOPUBLISH_MIN_SCORE: "0.85" });
      const { id: sourceId } = registerSource(db, { url: "https://filharmonia.example.pl", discoveredVia: "test" })!;
      updateSource(db, sourceId, { status: "active", autopublish: 1 });
      const source = getSource(db, sourceId)!;
      const add = (externalId: string, eventId: string, updatedAt: string, score: number, patch: Partial<EventFacts> = {}) => {
        const { id } = upsertCandidate(db, source, { ...base, ...patch, externalId, title: `${base.title} ${externalId}` }, null, now);
        db.prepare("UPDATE candidates SET status = 'pending_review', supabase_event_id = ?, supabase_updated_at = ?, quality_score = ? WHERE id = ?").run(eventId, updatedAt, score, id);
        return id;
      };
      const fresh = add("a", "fresh", "t1", 0.9);
      const edited = add("b", "edited", "t1", 0.95);
      add("c", "low", "t1", 0.8);
      add("d", "ai", "t1", 0.9, { method: "ai_html" });
      const services: Services = { publicDb: null, serviceDb: client, geocode: async () => null, notify: async () => undefined, catalog: async () => null };
      const runtime = createRuntime(db, config, { get: async () => { throw new Error("network disabled"); }, robotsAllows: async () => true }, services, { now: () => now });
      const run = async () => {
        const jobId = enqueue(db, "publisher", "publish.promote", {}, { runAfter: now });
        await runtime.runJob(claim(db, ["publisher"], "test", 1000, now)!);
        return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
      };
      expect(await run()).toEqual({ candidates: 3, promoted: 1, locked: 1 });
      expect(patches.map(patch => patch.id)).toEqual(["edited", "fresh"]);
      expect(patches[0].filters).toContain("status=eq.pending_review");
      expect(patches[0].filters).toContain("review_note=like.EventMap");
      expect(db.prepare("SELECT status, supabase_updated_at FROM candidates WHERE id = ?").get(fresh)).toMatchObject({ status: "published", supabase_updated_at: "t2" });
      expect(db.prepare("SELECT status FROM candidates WHERE id = ?").get(edited)).toMatchObject({ status: "pending_review" });
      // The admin-edited record is not retried until the engine writes it again.
      patches.length = 0;
      expect(await run()).toEqual({ candidates: 2, promoted: 0, locked: 0 });
      expect(patches).toEqual([]);
    } finally {
      db.close();
    }
  });
});
