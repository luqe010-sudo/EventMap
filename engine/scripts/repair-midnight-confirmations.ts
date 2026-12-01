// One-off repair (2026-12-01): content.enrich briefly took a page's "00:00" schema.org start as the
// event's start time. Restores the date-only event, scores it again with the unchanged rules and
// re-sends the record through content.write → publish.candidate (refresh) so Supabase gets it too.
// Run with the engine stopped (kill switch on): node engine/scripts/repair-midnight-confirmations.ts [--apply]

import { openDb, json, nowIso } from "../src/db.ts";
import { rescoreAfterConfirmation } from "../src/enrich.ts";
import type { EventFacts } from "../src/facts.ts";
import type { QualityIssue } from "../src/quality.ts";
import { enqueue } from "../src/queue.ts";

const apply = process.argv.includes("--apply");
const db = openDb(process.env.ENGINE_DB_PATH ?? "engine/.data/engine.sqlite");
const clock = (iso: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));

const jobs = db.prepare("SELECT payload, result FROM jobs WHERE type = 'content.enrich' AND status = 'done' AND result LIKE '%\"time\"%' AND updated_at > '2026-12-01T17:00:00Z'").all() as Array<{ payload: string; result: string }>;
const ids = [...new Set(jobs.filter(job => json<{ confirmed?: string[] }>(job.result, {}).confirmed?.includes("time")).map(job => Number(json<{ candidateId: number }>(job.payload, { candidateId: 0 }).candidateId)))];
let fixed = 0;
for (const id of ids) {
  const row = db.prepare("SELECT c.id, c.facts, c.status, c.quality_score, c.quality_issues, c.city_id, c.category_slug, s.kind FROM candidates c JOIN sources s ON s.id = c.source_id WHERE c.id = ?").get(id) as
    { id: number; facts: string; status: string; quality_score: number | null; quality_issues: string | null; city_id: string | null; category_slug: string | null; kind: string | null } | undefined;
  if (!row) continue;
  const facts = json<EventFacts | null>(row.facts, null);
  if (!facts || facts.isAllDay || clock(facts.startAt) !== "00:00") continue;
  const restored: EventFacts = { ...facts, isAllDay: true, endAt: facts.endAt && Date.parse(facts.endAt) > Date.parse(facts.startAt) ? facts.endAt : null };
  const score = rescoreAfterConfirmation(restored, json<QualityIssue[]>(row.quality_issues, []), { cityId: row.city_id, categorySlug: row.category_slug, sourceKind: row.kind, now: new Date() });
  console.log(`${row.id} ${row.status} ${row.quality_score} -> ${score?.score ?? "(bez zmiany)"} | ${facts.title.slice(0, 70)}`);
  if (!apply) continue;
  db.prepare("UPDATE candidates SET facts = ?, quality_score = COALESCE(?, quality_score), quality_issues = COALESCE(?, quality_issues), updated_at = ? WHERE id = ?")
    .run(JSON.stringify(restored), score?.score ?? null, score ? JSON.stringify(score.issues) : null, nowIso(), row.id);
  if (["published", "pending_review", "quality_ok"].includes(row.status)) {
    enqueue(db, "content", "content.write", { candidateId: row.id, ...(row.status === "quality_ok" ? {} : { refresh: true }) }, { dedupeKey: `content:${row.id}`, priority: 43 });
  }
  fixed += 1;
}
console.log(apply ? `naprawiono ${fixed}` : `do naprawy: ${ids.length} sprawdzonych (bez --apply nic nie zapisano)`);
