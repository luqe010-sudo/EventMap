// Automatic autopublish for sources (owner decision 2026-11-30, "Włącz autopublikację"),
// reworked for Event Engine 2.0: no source is blocked forever just because it is small.
// The rule weighs parser confidence, test results, completeness and history:
// - structured channels (ICS, schema.org, calendar APIs): no quality failures and either
//   ≥3 checked events with ≥60% at or above the threshold, or — for a small source — every one
//   of its events checked and at or above the threshold, observed for at least 12 hours;
// - RSS (links + detail pages): the same with ≥80%;
// - plain HTML / WordPress posts: only with the owner's html_autopublish policy, after the trial:
//   ≥5 checked events, ≥80% confirmed on their own detail pages, ≥60% at or above the threshold;
// - AI-read sources (ai_html): never.
// Only parser defects count as failures (≤5% tolerated); past, closed or cancelled events do not.
// Each event still needs its own score ≥ threshold to go live; a source the owner switched off
// is never switched back on. Tier A events (tiers.ts) go live at the same threshold without waiting
// for their source's autopublish.

import type { Db } from "./db.ts";
import { ownerPolicies } from "./owner-policy.ts";

export const AUTOPUBLISH_MIN_SAMPLE = 3;
export const AUTOPUBLISH_MIN_STRONG_SHARE = 0.6;
export const AUTOPUBLISH_HTML_MIN_SAMPLE = 5;
export const AUTOPUBLISH_HTML_MIN_CONFIRMED = 0.8;
export const SMALL_SOURCE_MIN_AGE_MS = 12 * 3600_000;
/** Share of a source's events that may fail on parser defects before autopublish is withheld. */
export const AUTOPUBLISH_MAX_DEFECT_SHARE = 0.05;

/**
 * Blocking quality codes that describe the real world correctly read, not a parser defect:
 * an event that already started, is far ahead, closed, cancelled, abroad or in a city not yet
 * in the catalogue. They say nothing against the source, so they never withhold autopublish
 * (before 2026-11-30 one past event blocked a source forever).
 */
export const NON_DEFECT_FAILURES = ["start_past", "start_far", "not_public", "not_event", "foreign_venue", "status_cancelled", "status_postponed", "city_unresolved", "duplicate"];

export type AutopublishCandidate = { id: number; domain: string; integration: string; sample: number; strong: number; confirmed: number; total: number; reason: string };

type Row = { id: number; domain: string; integration: string; sample: number; strong: number; failed: number; confirmed: number; total: number; first_seen: string };

export function sourcesReadyForAutopublish(db: Db, minScore: number, now: Date = new Date()): AutopublishCandidate[] {
  const htmlPolicy = ownerPolicies(db).html_autopublish;
  const rows = db.prepare(`
    SELECT s.id, s.domain, s.integration_type AS integration,
      SUM(c.quality_score IS NOT NULL AND c.status NOT IN ('duplicate','retracted','quality_failed')) AS sample,
      SUM(c.quality_score >= ? AND c.status NOT IN ('duplicate','retracted','quality_failed')) AS strong,
      SUM(c.status = 'quality_failed' AND (c.quality_issues IS NULL OR EXISTS (SELECT 1 FROM json_each(c.quality_issues) j
        WHERE json_extract(j.value, '$.blocking') = 1 AND json_extract(j.value, '$.code') NOT IN (${NON_DEFECT_FAILURES.map(() => "?").join(",")})))) AS failed,
      SUM((json_extract(c.facts, '$.evidence.confirmedByDetail') = 1 OR json_extract(c.facts, '$.evidence.reader') = 'detail') AND c.status NOT IN ('duplicate','retracted','quality_failed')) AS confirmed,
      SUM(c.status NOT IN ('duplicate','retracted')) AS total,
      MIN(c.first_seen_at) AS first_seen
    FROM sources s JOIN candidates c ON c.source_id = s.id
    WHERE s.status = 'active' AND s.autopublish = 0 AND s.integration_type != 'ai_html'
      AND NOT EXISTS (SELECT 1 FROM audit a WHERE a.action = 'source.autopublish'
        AND json_extract(a.details, '$.id') = s.id AND COALESCE(json_extract(a.details, '$.enabled'), 0) != 1)
    GROUP BY s.id ORDER BY s.id`).all(minScore, ...NON_DEFECT_FAILURES) as Row[];
  const ready: AutopublishCandidate[] = [];
  for (const row of rows) {
    if (row.sample < 1 || row.failed > Math.floor(row.total * AUTOPUBLISH_MAX_DEFECT_SHARE)) continue;
    const share = row.strong / row.sample;
    let reason: string | null = null;
    if (row.integration === "html" || row.integration === "wp_posts") {
      if (htmlPolicy && row.sample >= AUTOPUBLISH_HTML_MIN_SAMPLE && row.confirmed / row.sample >= AUTOPUBLISH_HTML_MIN_CONFIRMED && share >= AUTOPUBLISH_MIN_STRONG_SHARE) reason = "html_trial_passed";
    } else {
      const needed = row.integration === "rss" ? 0.8 : AUTOPUBLISH_MIN_STRONG_SHARE;
      if (row.sample >= AUTOPUBLISH_MIN_SAMPLE && share >= needed) reason = "sample";
      // A small source: every event it has is checked and strong, and it has been watched for a while.
      else if (row.sample === row.total && row.strong === row.sample && now.getTime() - Date.parse(row.first_seen) >= SMALL_SOURCE_MIN_AGE_MS) reason = "small_source_all_strong";
    }
    if (reason) ready.push({ id: row.id, domain: row.domain, integration: row.integration, sample: row.sample, strong: row.strong, confirmed: row.confirmed, total: row.total, reason });
  }
  return ready;
}

/** Event-level guard shared by publish.candidate and publish.promote. */
export function eventMayAutopublish(db: Db, facts: { method: string; evidence?: { confirmedByDetail?: boolean; reader?: string } }): boolean {
  if (facts.method === "ai_html") return false;
  // HTML: a listing item confirmed on its own page, or an event read from its own page (one unambiguous date).
  if (facts.method === "html") return ownerPolicies(db).html_autopublish && (facts.evidence?.confirmedByDetail === true || facts.evidence?.reader === "detail");
  return true;
}

/** True when the owner switched autopublish off for this source (panel or API); never overridden. */
export function ownerDisabledAutopublish(db: Db, sourceId: number): boolean {
  const row = db.prepare(`SELECT json_extract(details, '$.enabled') AS enabled FROM audit WHERE action = 'source.autopublish'
    AND json_extract(details, '$.id') = ? ORDER BY id DESC LIMIT 1`).get(sourceId) as { enabled: number | null } | undefined;
  return row !== undefined && row.enabled !== 1;
}

/**
 * Whether one event may go live without moderation: the source rule (source autopublish + threshold)
 * or, in kickstart mode, the event's own score at the stricter event-level threshold.
 */
export function eventGoesLive(db: Db, config: { autoPublishMinScore: number; eventAutopublishMinScore: number; tiers?: { enabled: boolean; aAutopublish: boolean } },
  source: { id: number; autopublish: number }, facts: { method: string; evidence?: { confirmedByDetail?: boolean; reader?: string } }, score: number,
  tier: string | null = null): boolean {
  if (!eventMayAutopublish(db, facts)) return false;
  if (source.autopublish === 1 && score >= config.autoPublishMinScore) return true;
  // Tier A (owner 2026-12-03, tiers.ts): high-potential events go live straight after verification, at the
  // source autopublish threshold, even before their source earned autopublish. Never against an owner switch-off.
  if (tier === "A" && config.tiers?.enabled && config.tiers.aAutopublish && score >= config.autoPublishMinScore && !ownerDisabledAutopublish(db, source.id)) return true;
  return config.eventAutopublishMinScore > 0 && score >= config.eventAutopublishMinScore && !ownerDisabledAutopublish(db, source.id);
}
