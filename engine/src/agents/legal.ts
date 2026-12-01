// Legal Compliance agent: decides whether a source may be used, based on the
// rule set in legal/policy.ts. Default is blocked; approval only by an
// owner-approved rule or an explicit owner decision.

import { isAiResolver } from "../decisions.ts";
import { cleanText } from "../facts.ts";
import { evaluateSource, isPublicSectorDomain, LEGAL_RULES, LEGAL_RULES_VERSION } from "../legal/policy.ts";
import { aiTaskEnabled } from "../ai/settings.ts";
import { FetchRefused } from "../net/fetcher.ts";
import { ownerPolicies } from "../owner-policy.ts";
import { getSource, updateSource } from "../sources.ts";
import { audit, getMeta, latestResolution, recall, requestDecision } from "../store.ts";
import type { Db } from "../db.ts";
import { decideCallsLeft } from "./ai.ts";
import { type AgentContext, type AgentDefinition, DAY, HOUR, PermanentError } from "./types.ts";

export function approvedLegalRules(db: Db): Set<string> {
  const raw = getMeta(db, "legal_rules");
  if (!raw) return new Set();
  try {
    const parsed = JSON.parse(raw) as { version: string; approved: string[] };
    return parsed.version === LEGAL_RULES_VERSION ? new Set(parsed.approved) : new Set();
  } catch { return new Set(); }
}

/**
 * Owner 2026-11-30: source decisions must not pile up. An open source_approval decision lives at most
 * DECISION_TTL_MS; then the source goes back to the legal review queue (re-checked after RETRY_DELAY_MS,
 * when it gets a fresh decision for the AI). Re-decisions the owner asked for are never expired.
 */
export const DECISION_TTL_MS = DAY;
export const RETRY_DELAY_MS = DAY;

/** Sources discovered as an entity's official website (Wikidata P856) or from the curated venue list. */
export function isOfficialSite(discoveredVia: string | null): boolean {
  return typeof discoveredVia === "string" && (discoveredVia.startsWith("wikidata:") || discoveredVia === "curated_history");
}

/** Sends a source back to the legal review queue instead of leaving it as an open decision. */
export function requeueLegalReview(ctx: Pick<AgentContext, "enqueue" | "now">, sourceId: number): void {
  ctx.enqueue("legal.review", { sourceId, retry: true }, { dedupeKey: `legal-retry:${sourceId}`, priority: 80, runAfter: new Date(ctx.now().getTime() + RETRY_DELAY_MS) });
}

type Probe = { tribeApi?: string | null; icsFeeds: string[]; rssFeeds: string[]; listingPages: string[]; hasJsonLdEvents: boolean; termsPages: string[]; tdmMeta: boolean; homeExcerpt: string };

export const legalAgent: AgentDefinition = {
  name: "legal",
  title: "Legal Compliance",
  description: "Weryfikuje robots.txt, regulaminy, zastrzeżenia TDM i licencje. Akceptuje automatycznie tylko według reguł zatwierdzonych przez właściciela; resztę kieruje do kolejki decyzji.",
  role: "worker",
  schedules: [{ jobType: "legal.recheck_due", everyMs: 6 * 3600_000 }, { jobType: "legal.decisions_requeue", everyMs: HOUR }],
  handlers: {
    async "legal.review"(job, ctx) {
      const source = getSource(ctx.db, Number(job.payload.sourceId));
      if (!source) throw new PermanentError("Źródło nie istnieje.");
      const probe = recall<Probe | null>(ctx.db, "probe", String(source.id), null);
      if (!probe) { ctx.enqueue("discovery.probe", { sourceId: source.id }, { dedupeKey: `probe:${source.id}` }); return { reprobe: true }; }
      const integration = probe.tribeApi ? "json_api" : probe.icsFeeds.length ? "ics" : probe.hasJsonLdEvents ? "jsonld" : probe.rssFeeds.length ? "rss" : "unknown";
      const feedUrl = probe.tribeApi ?? probe.icsFeeds[0] ?? (probe.hasJsonLdEvents ? probe.listingPages[0] ?? source.url : probe.rssFeeds[0]) ?? null;
      let robotsAllowsHome = false;
      let robotsAllowsFeed: boolean | null = null;
      try {
        robotsAllowsHome = await ctx.fetcher.robotsAllows(source.url);
        robotsAllowsFeed = feedUrl ? await ctx.fetcher.robotsAllows(feedUrl) : null;
      } catch (error) {
        if (!(error instanceof FetchRefused)) throw error;
      }
      const termsTexts: string[] = [];
      for (const page of probe.termsPages.slice(0, 2)) {
        try {
          const response = await ctx.fetcher.get(page);
          if (response.ok) termsTexts.push(cleanText(response.body.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " "), 60000) ?? "");
        } catch (error) { if (!(error instanceof FetchRefused)) throw error; }
      }
      let tdmReserved = probe.tdmMeta;
      try {
        const tdm = await ctx.fetcher.get(new URL("/.well-known/tdmrep.json", source.url).toString(), { accept: "application/json" });
        if (tdm.ok && /"tdm-reservation"\s*:\s*1/.test(tdm.body)) tdmReserved = true;
      } catch { /* absent file is the norm */ }
      const owner = latestResolution(ctx.db, "source_approval", "source", String(source.id));
      const verdict = evaluateSource({
        domain: source.domain, kind: source.kind, integration, robotsAllowsHome, robotsAllowsFeed, tdmReserved, termsTexts,
        pageText: probe.homeExcerpt, isPublicSector: isPublicSectorDomain(source.domain, source.kind),
        ownerDecision: owner ? (owner.status === "approved" ? "approved" : "rejected") : null,
        decisionBy: owner && isAiResolver(owner.resolved_by) ? "ai" : "owner",
        officialSite: isOfficialSite(source.discovered_via), htmlL5: ownerPolicies(ctx.db).html_l5
      }, approvedLegalRules(ctx.db));
      const evidence = JSON.stringify({ evidence: verdict.evidence, license: verdict.license, robotsAllowsHome, robotsAllowsFeed, tdmReserved, termsPages: probe.termsPages, rulesVersion: LEGAL_RULES_VERSION });
      const common = {
        legal_rule: verdict.rule === "none" ? verdict.wouldApproveBy : verdict.rule, legal_basis: verdict.basis, legal_evidence: evidence,
        legal_reviewed_at: ctx.now().toISOString(), integration_type: integration, feed_url: feedUrl
      };
      if (verdict.outcome !== "needs_owner") {
        // A rule (or an earlier decision) settled it: an open approval request for this source is moot.
        ctx.db.prepare("UPDATE decisions SET status = 'expired', resolved_by = 'engine:rules', resolution_note = ?, resolved_at = ? WHERE kind = 'source_approval' AND subject_type = 'source' AND subject_id = ? AND status = 'open'")
          .run(`Rozstrzygnięte automatycznie: ${verdict.rule}.`, ctx.now().toISOString(), String(source.id));
      }
      if (verdict.outcome === "approved") {
        updateSource(ctx.db, source.id, { ...common, status: "approved" });
        ctx.enqueue("integration.activate", { sourceId: source.id }, { dedupeKey: `activate:${source.id}`, priority: 60 });
      } else if (verdict.outcome === "blocked") {
        updateSource(ctx.db, source.id, { ...common, status: "blocked" });
      } else {
        updateSource(ctx.db, source.id, { ...common, status: "needs_owner" });
        // Sources that would pass an unapproved rule are grouped under the rule-set decision
        // instead of flooding the queue with thousands of identical items.
        if (verdict.wouldApproveBy && verdict.rule === "none") {
          requestDecision(ctx.db, "legal_ruleset", "rules", LEGAL_RULES_VERSION, "Zatwierdź reguły automatycznej akceptacji źródeł",
            { version: LEGAL_RULES_VERSION, rules: LEGAL_RULES });
        } else if (!aiTaskEnabled(ctx.db, ctx.config, "decide") || decideCallsLeft(ctx) <= 0) {
          // Nobody will take the decision today: no queue item for the owner, the source comes back later.
          requeueLegalReview(ctx, source.id);
          return { outcome: verdict.outcome, rule: verdict.rule, requeued: true };
        } else {
          requestDecision(ctx.db, "source_approval", "source", String(source.id), `Źródło ${source.domain}: ${verdict.basis}`.slice(0, 300),
            { url: source.url, name: source.name, kind: source.kind, integration, feedUrl, basis: verdict.basis, evidence: verdict.evidence, license: verdict.license });
        }
      }
      return { outcome: verdict.outcome, rule: verdict.rule, would: verdict.wouldApproveBy };
    },

    async "legal.decisions_requeue"(_job, ctx) {
      const cutoff = new Date(ctx.now().getTime() - DECISION_TTL_MS).toISOString();
      const stale = ctx.db.prepare(`SELECT id, subject_id FROM decisions WHERE kind = 'source_approval' AND status = 'open' AND created_at < ?
        AND json_extract(details, '$.previousResolution') IS NULL LIMIT 2000`).all(cutoff) as Array<{ id: number; subject_id: string }>;
      const expire = ctx.db.prepare("UPDATE decisions SET status = 'expired', resolved_by = 'engine:requeue', resolution_note = ?, resolved_at = ? WHERE id = ? AND status = 'open'");
      let requeued = 0;
      for (const row of stale) {
        if (!expire.run("Brak decyzji w ciągu doby — źródło wróciło do kolejki oceny prawnej.", ctx.now().toISOString(), row.id).changes) continue;
        requeueLegalReview(ctx, Number(row.subject_id));
        requeued++;
      }
      if (requeued) audit(ctx.db, "engine:requeue", "decision.requeue", { count: requeued });
      return { requeued };
    },

    async "legal.recheck_due"(_job, ctx) {
      // Re-check approved/active sources every 90 days and sources waiting for the rule set when it changes.
      const cutoff = new Date(ctx.now().getTime() - 90 * 86400_000).toISOString();
      const due = ctx.db.prepare("SELECT id FROM sources WHERE status IN ('active','approved') AND (legal_reviewed_at IS NULL OR legal_reviewed_at < ?) LIMIT 50").all(cutoff) as Array<{ id: number }>;
      const rules = approvedLegalRules(ctx.db);
      // Sources waiting for an approved rule, and sources judged under an older rule set (a rule may now cover them).
      const waiting = rules.size
        ? ctx.db.prepare(`SELECT id FROM sources WHERE status = 'needs_owner' AND (legal_rule IN (${[...rules].map(() => "?").join(",")})
            OR COALESCE(json_extract(legal_evidence, '$.rulesVersion'), '') != ?) LIMIT 1000`).all(...rules, LEGAL_RULES_VERSION) as Array<{ id: number }>
        : [];
      // Official websites left without a basis before the html_l5 rule of 2026-11-30 (the rule settles them on re-review).
      const official = rules.has("L5_organizer_own_channel") && ownerPolicies(ctx.db).html_l5
        ? ctx.db.prepare(`SELECT id FROM sources WHERE status = 'needs_owner' AND legal_rule IS NULL AND kind IN ('organizer','institution','venue')
            AND (discovered_via LIKE 'wikidata:%' OR discovered_via = 'curated_history') LIMIT 1000`).all() as Array<{ id: number }>
        : [];
      waiting.push(...official);
      for (const row of [...due, ...waiting]) ctx.enqueue("legal.review", { sourceId: row.id }, { dedupeKey: `legal:${row.id}`, priority: 75 });
      return { recheck: due.length, released: waiting.length };
    }
  }
};
