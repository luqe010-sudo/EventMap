// Resolving queued decisions. Shared by the control API (the owner, authenticated)
// and the AI agent's "decide" task (owner consent 2026-11-30, enabled per task in the
// panel). Every resolution is audited with its actor; AI actors start with "ai:".

import { type Db, nowIso } from "./db.ts";
import { enqueue } from "./queue.ts";
import { updateSource } from "./sources.ts";
import { audit } from "./store.ts";

export type Resolution = "approved" | "rejected";

export function isAiResolver(actor: string | null | undefined): boolean {
  return typeof actor === "string" && actor.startsWith("ai:");
}

/** Marks an open decision as resolved. False when it was no longer open (someone else was faster). */
export function closeDecision(db: Db, id: number, resolution: Resolution, actor: string, note: string | null): boolean {
  const result = db.prepare("UPDATE decisions SET status = ?, resolution_note = ?, resolved_by = ?, resolved_at = ? WHERE id = ? AND status = 'open'")
    .run(resolution, note, actor, nowIso(), id);
  return result.changes === 1;
}

/** Effects of a source_approval verdict: approved → activation, rejected → blocked. */
export function applySourceDecision(db: Db, sourceId: number, resolution: Resolution, actor: string, note: string | null): void {
  const ai = isAiResolver(actor);
  const suffix = note ? `: ${note}` : "";
  if (resolution === "approved") {
    updateSource(db, sourceId, { status: "approved", legal_rule: ai ? "L1_ai" : "L1_owner", legal_basis: (ai ? `Decyzja AI (${actor})${suffix}` : `Decyzja właściciela (${actor})${suffix}`).slice(0, 1000) });
    enqueue(db, "integration", "integration.activate", { sourceId }, { dedupeKey: `activate:${sourceId}` });
  } else {
    updateSource(db, sourceId, { status: "blocked", legal_rule: ai ? "L1_ai" : "L1_owner", legal_basis: (ai ? `Odrzucone przez AI (${actor})${suffix}` : `Odrzucone przez właściciela${suffix}`).slice(0, 1000) });
  }
}

/** One AI verdict on an open source_approval decision. */
export function resolveSourceDecisionByAi(db: Db, decision: { id: number; subject_id: string }, resolution: Resolution, actor: string, note: string): boolean {
  if (!isAiResolver(actor)) throw new Error("AI actor must start with ai:");
  if (!closeDecision(db, decision.id, resolution, actor, note)) return false;
  audit(db, actor, "decision.resolve_ai", { id: decision.id, kind: "source_approval", subject: decision.subject_id, resolution, note });
  applySourceDecision(db, Number(decision.subject_id), resolution, actor, note);
  return true;
}
