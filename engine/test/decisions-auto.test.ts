// Owner 2026-11-30: source decisions must be settled automatically, even without AI, or go back to the queue.
import { describe, expect, it } from "vitest";
import { isOfficialSite, legalAgent } from "../src/agents/legal.ts";
import type { AgentContext } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { evaluateSource, type LegalObservation } from "../src/legal/policy.ts";
import { enqueue } from "../src/queue.ts";
import { requestDecision } from "../src/store.ts";

const rules = new Set(["L4_open_license", "L5_organizer_own_channel", "L6_public_sector"]);
const museum: LegalObservation = {
  domain: "muzeum.example.pl", kind: "institution", integration: "unknown", robotsAllowsHome: true, robotsAllowsFeed: null,
  tdmReserved: false, termsTexts: [], pageText: "", isPublicSector: false, ownerDecision: null, officialSite: true, htmlL5: true
};

describe("official websites are accepted without AI under L5 + html_l5", () => {
  it("approves an official museum site, keeps the safeguards", () => {
    expect(evaluateSource(museum, rules)).toMatchObject({ outcome: "approved", rule: "L5_organizer_own_channel" });
    // Without the owner's html_l5 policy, or for a page that is not the official site, it is not settled here.
    expect(evaluateSource({ ...museum, htmlL5: false }, rules).outcome).toBe("needs_owner");
    expect(evaluateSource({ ...museum, officialSite: false }, rules).outcome).toBe("needs_owner");
    expect(evaluateSource({ ...museum, kind: "unknown" }, rules).outcome).toBe("needs_owner");
    // Robots, terms, TDM, blocklist and earlier rejections still win.
    expect(evaluateSource({ ...museum, robotsAllowsHome: false }, rules).outcome).toBe("blocked");
    expect(evaluateSource({ ...museum, termsTexts: ["Zabrania się kopiowania treści serwisu."] }, rules)).toMatchObject({ outcome: "needs_owner", rule: "L3_terms" });
    expect(evaluateSource({ ...museum, tdmReserved: true }, rules).rule).toBe("L3_terms");
    expect(evaluateSource({ ...museum, domain: "going.pl" }, rules).outcome).toBe("blocked");
    expect(evaluateSource({ ...museum, ownerDecision: "rejected", decisionBy: "ai" }, rules).outcome).toBe("blocked");
    // The rule must be approved by the owner.
    expect(evaluateSource(museum, new Set(["L6_public_sector"])).outcome).toBe("needs_owner");
  });

  it("recognises official sites by provenance", () => {
    expect(isOfficialSite("wikidata:culture")).toBe(true);
    expect(isOfficialSite("curated_history")).toBe(true);
    expect(isOfficialSite("probe:link")).toBe(false);
    expect(isOfficialSite(null)).toBe(false);
  });
});

describe("stale source decisions go back to the queue", () => {
  it("expires day-old decisions and schedules a legal re-review; owner re-decisions stay", async () => {
    const db = openDb(":memory:");
    try {
      const now = new Date("2026-12-02T12:00:00Z");
      const old = requestDecision(db, "source_approval", "source", "11", "Źródło a", {});
      const fresh = requestDecision(db, "source_approval", "source", "12", "Źródło b", {});
      const ownerAsked = requestDecision(db, "source_approval", "source", "13", "Ponowna decyzja", { previousResolution: "approved" });
      db.prepare("UPDATE decisions SET created_at = ? WHERE id IN (?, ?)").run("2026-12-01T10:00:00.000Z", old, ownerAsked);
      db.prepare("UPDATE decisions SET created_at = ? WHERE id = ?").run("2026-12-02T09:00:00.000Z", fresh);
      const ctx = {
        db, now: () => now, config: loadConfig({ ENGINE_ENV: "development" }), log: () => {},
        enqueue: (type: string, payload?: Record<string, unknown>, options?: Parameters<AgentContext["enqueue"]>[2]) => enqueue(db, "legal", type, payload, options)
      } as unknown as AgentContext;
      const result = await legalAgent.handlers["legal.decisions_requeue"]({ id: 1, type: "legal.decisions_requeue", payload: {} } as never, ctx);
      expect(result).toEqual({ requeued: 1 });
      const status = (id: number) => (db.prepare("SELECT status, resolved_by FROM decisions WHERE id = ?").get(id) as { status: string; resolved_by: string | null });
      expect(status(old)).toEqual({ status: "expired", resolved_by: "engine:requeue" });
      expect(status(fresh).status).toBe("open");
      expect(status(ownerAsked).status).toBe("open");
      const job = db.prepare("SELECT type, payload, run_after FROM jobs WHERE dedupe_key = 'legal-retry:11'").get() as { type: string; payload: string; run_after: string };
      expect(job.type).toBe("legal.review");
      expect(JSON.parse(job.payload)).toMatchObject({ sourceId: 11 });
      expect(job.run_after).toBe("2026-12-03T12:00:00.000Z");
    } finally { db.close(); }
  });
});
