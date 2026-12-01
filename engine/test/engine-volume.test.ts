// Volume fixes 2026-11-30: worker fairness, autopublish ignoring non-defect failures,
// venue-source penalty and city verification without repeated geocoder calls.
import { describe, expect, it } from "vitest";
import { upsertCandidate } from "../src/agents/ingest.ts";
import { sourcesReadyForAutopublish } from "../src/autopublish.ts";
import { openDb } from "../src/db.ts";
import type { EventFacts } from "../src/facts.ts";
import { assessQuality } from "../src/quality.ts";
import { agentConcurrencyCap } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { decisionTier, listDecisions, openDecisionCounts, requestDecision } from "../src/store.ts";

const now = new Date("2026-11-30T10:00:00Z");
const base: EventFacts = {
  externalId: "x:0", title: "Koncert", startAt: "2026-12-12T18:00:00.000Z", endAt: null, isAllDay: false, venueName: "Filharmonia", address: "ul. Długa 1",
  city: "Szczecin", postalCode: null, latitude: 53.43, longitude: 14.55, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN",
  url: "https://filharmonia.example.pl/e", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
};

type Row = { score: number; status?: string; issues?: string[] };

function source(db: ReturnType<typeof openDb>, host: string, rows: Row[]): number {
  const { id } = registerSource(db, { url: `https://${host}`, discoveredVia: "test" })!;
  updateSource(db, id, { status: "active", integration_type: "jsonld" });
  rows.forEach((row, index) => {
    const candidate = upsertCandidate(db, getSource(db, id)!, { ...base, externalId: `${host}:${index}`, title: `Koncert ${host} ${index}` }, null, now);
    const issues = row.issues ? JSON.stringify(row.issues.map(code => ({ code, blocking: true, message: code }))) : null;
    db.prepare("UPDATE candidates SET status = ?, quality_score = ?, quality_issues = ? WHERE id = ?").run(row.status ?? "pending_review", row.score, issues, candidate.id);
  });
  return id;
}

describe("autopublish ignores failures that are not parser defects", () => {
  it("past or closed events do not block a strong source; parser defects still do", () => {
    const db = openDb(":memory:");
    try {
      const strong = Array.from({ length: 5 }, () => ({ score: 0.95 }));
      source(db, "past.example.pl", [...strong, { score: 0, status: "quality_failed", issues: ["start_past"] }, { score: 0, status: "quality_failed", issues: ["not_public"] }]);
      source(db, "defect.example.pl", [...strong, { score: 0, status: "quality_failed", issues: ["no_venue"] }]);
      source(db, "unknown.example.pl", [...strong, { score: 0, status: "quality_failed" }]);
      // One defect among 20+ events is within the 5% tolerance.
      source(db, "big.example.pl", [...Array.from({ length: 20 }, () => ({ score: 0.95 })), { score: 0, status: "quality_failed", issues: ["title_garbage"] }]);
      expect(sourcesReadyForAutopublish(db, 0.85, now).map(row => row.domain)).toEqual(["past.example.pl", "big.example.pl"]);
    } finally { db.close(); }
  });
});

describe("worker fairness", () => {
  it("one agent holds at most a third of the worker slots", () => {
    expect(agentConcurrencyCap(12)).toBe(4);
    expect(agentConcurrencyCap(6)).toBe(2);
    expect(agentConcurrencyCap(3)).toBe(2);
    expect(agentConcurrencyCap(1)).toBe(1);
  });
});

describe("venue sources and their assumed seat", () => {
  it("penalises an assumed seat less for a single venue than for an institution", () => {
    const facts: EventFacts = { ...base, address: null, venueAssumed: true } as EventFacts;
    const context = { cityId: "c", categorySlug: "koncerty", now };
    const venue = assessQuality(facts, { ...context, sourceKind: "venue" });
    const institution = assessQuality(facts, { ...context, sourceKind: "institution" });
    expect(venue.score).toBeGreaterThanOrEqual(0.85);
    expect(institution.score).toBeLessThan(0.85);
    expect(venue.issues.map(issue => issue.code)).toContain("venue_assumed");
  });
});

describe("kickstart: the event's own score decides", () => {
  it("publishes a strong event from a source without autopublish, but never over the owner or the HTML/AI guards", async () => {
    const { eventGoesLive } = await import("../src/autopublish.ts");
    const { audit } = await import("../src/store.ts");
    const db = openDb(":memory:");
    try {
      const fresh = source(db, "fresh.example.pl", [{ score: 0.95 }]);
      const off = source(db, "off.example.pl", [{ score: 0.95 }]);
      audit(db, "admin:owner", "source.autopublish", { id: off, domain: "off.example.pl", enabled: false });
      const kick = { autoPublishMinScore: 0.85, eventAutopublishMinScore: 0.9 };
      const facts = { method: "jsonld" };
      expect(eventGoesLive(db, kick, { id: fresh, autopublish: 0 }, facts, 0.95)).toBe(true);
      expect(eventGoesLive(db, kick, { id: fresh, autopublish: 0 }, facts, 0.87)).toBe(false);
      expect(eventGoesLive(db, kick, { id: fresh, autopublish: 1 }, facts, 0.87)).toBe(true);
      expect(eventGoesLive(db, kick, { id: off, autopublish: 0 }, facts, 1)).toBe(false);
      expect(eventGoesLive(db, kick, { id: fresh, autopublish: 0 }, { method: "ai_html" }, 1)).toBe(false);
      // Mode off: back to the source rule only.
      expect(eventGoesLive(db, { ...kick, eventAutopublishMinScore: 0 }, { id: fresh, autopublish: 0 }, facts, 1)).toBe(false);
    } finally { db.close(); }
  });
});

describe("legal rules v2: public sector in any format", () => {
  it("accepts a municipality page without a feed under L6, keeps institutions and terms prohibitions with the owner", async () => {
    const { evaluateSource } = await import("../src/legal/policy.ts");
    const rules = new Set(["L4_open_license", "L5_organizer_own_channel", "L6_public_sector"]);
    const observation = { domain: "gmina.example.pl", kind: "municipality", integration: "unknown", robotsAllowsHome: true, robotsAllowsFeed: null,
      tdmReserved: false, termsTexts: [], pageText: "", isPublicSector: true, ownerDecision: null };
    expect(evaluateSource(observation, rules)).toMatchObject({ outcome: "approved", rule: "L6_public_sector" });
    expect(evaluateSource({ ...observation, kind: "institution", isPublicSector: false }, rules).outcome).toBe("needs_owner");
    expect(evaluateSource({ ...observation, tdmReserved: true }, rules).outcome).toBe("needs_owner");
    expect(evaluateSource({ ...observation, robotsAllowsHome: false }, rules).outcome).toBe("blocked");
  });
});

describe("decision tiers (owner request 2026-11-30)", () => {
  it("separates engine-wide decisions from single-source ones and lists the former first", () => {
    const db = openDb(":memory:");
    requestDecision(db, "missing_cities", "cities", "2026-11", "Brakujące miasta", {});
    const policy = requestDecision(db, "owner_policy", "policy", "html_l5", "Odczyt HTML dla L5", {});
    for (let i = 0; i < 5; i++) requestDecision(db, "source_approval", "source", String(100 + i), `Źródło ${i}`, {});
    const rules = requestDecision(db, "legal_ruleset", "rules", "v2", "Reguły", {});
    expect(decisionTier("source_approval")).toBe("routine");
    expect(decisionTier("code_repair")).toBe("routine");
    expect(decisionTier("legal_ruleset")).toBe("system");
    expect(decisionTier("brand_new_kind")).toBe("system");
    expect(openDecisionCounts(db)).toEqual({ system: 2, routine: 6 });
    // Even with a tight limit the engine-wide decisions are not pushed out by routine ones.
    expect(listDecisions(db, "open", 2).map(decision => decision.id)).toEqual([rules, policy]);
  });
});

describe("owner-raised agent caps keep slots for the rest (2026-11-30)", () => {
  it("lets integration go above the default third only while 4 slots stay free", async () => {
    const { agentMayClaim } = await import("../src/runtime.ts");
    const { parseAgentCaps } = await import("../src/config.ts");
    const config = { workerConcurrency: 28, agentCaps: parseAgentCaps("integration=16, bad, legal=x") };
    expect(config.agentCaps).toEqual({ integration: 16 });
    expect(agentMayClaim("integration", 9, 27, config)).toBe(true); // below the default cap of 10
    expect(agentMayClaim("integration", 12, 20, config)).toBe(true); // 8 free
    expect(agentMayClaim("integration", 12, 24, config)).toBe(false); // would eat the reserve
    expect(agentMayClaim("integration", 16, 16, config)).toBe(false); // raised cap reached
    expect(agentMayClaim("legal", 10, 12, config)).toBe(false); // default cap unchanged
    expect(agentMayClaim("publisher", 0, 24, config)).toBe(true);
  });
});
