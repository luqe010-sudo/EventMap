// Automatic autopublish for new sources (owner decision 2026-11-30, "Włącz autopublikację").
// A source that passed legal review gets autopublish once a sample of its events came through the
// quality check without errors. Each event still needs score >= threshold to go live on its own;
// AI-read sources never qualify, and a source the owner switched off is never switched back on.

import type { Db } from "./db.ts";

export const AUTOPUBLISH_MIN_SAMPLE = 5;
export const AUTOPUBLISH_MIN_STRONG_SHARE = 0.6;

export type AutopublishCandidate = { id: number; domain: string; sample: number; strong: number };

export function sourcesReadyForAutopublish(db: Db, minScore: number): AutopublishCandidate[] {
  return db.prepare(`
    SELECT s.id, s.domain,
      SUM(c.quality_score IS NOT NULL AND c.status NOT IN ('duplicate','retracted','quality_failed')) AS sample,
      SUM(c.quality_score >= ? AND c.status NOT IN ('duplicate','retracted','quality_failed')) AS strong,
      SUM(c.status = 'quality_failed') AS failed
    FROM sources s JOIN candidates c ON c.source_id = s.id
    WHERE s.status = 'active' AND s.autopublish = 0 AND s.integration_type != 'ai_html'
      AND NOT EXISTS (SELECT 1 FROM audit a WHERE a.action = 'source.autopublish'
        AND json_extract(a.details, '$.id') = s.id AND COALESCE(json_extract(a.details, '$.enabled'), 0) != 1)
    GROUP BY s.id
    HAVING sample >= ? AND failed = 0 AND strong * 1.0 / sample >= ?
    ORDER BY s.id`).all(minScore, AUTOPUBLISH_MIN_SAMPLE, AUTOPUBLISH_MIN_STRONG_SHARE) as AutopublishCandidate[];
}
