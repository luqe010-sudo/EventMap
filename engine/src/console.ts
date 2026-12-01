// Live console: a short-lived, append-only stream of what the engine does right now
// (job started/finished/failed, every log line, every outgoing request). Every process
// (worker, publisher) writes to the shared SQLite table `console`; the control API serves
// it to the admin panel with a cursor (GET /api/console?after=<id>).
//
// Writing to the console must never break real work: every write swallows its own errors.
// The job scope (AsyncLocalStorage) lets the fetcher and ctx.log tag entries with the job
// they belong to without passing the job around.

import { AsyncLocalStorage } from "node:async_hooks";
import { type Db, json, nowIso } from "./db.ts";

export type ConsoleKind = "start" | "done" | "retry" | "fail" | "defer" | "log" | "fetch" | "system";
export type ConsoleLevel = "debug" | "info" | "ok" | "warn" | "error";

export type ConsoleEntry = {
  id: number; at: string; kind: ConsoleKind; level: ConsoleLevel; agent: string | null;
  job_id: number | null; job_type: string | null; subject: string | null; text: string; ms: number | null;
};

type JobScope = { jobId: number; jobType: string; agent: string };

const scope = new AsyncLocalStorage<JobScope>();

/** Runs `fn` with console entries tagged with this job (fetches, ctx.log lines). */
export function withJobScope<T>(job: JobScope, fn: () => Promise<T>): Promise<T> {
  return scope.run(job, fn);
}

/** Rows kept in the console table; older ones are pruned as new ones arrive. */
export const CONSOLE_KEEP_ROWS = 20_000;
const PRUNE_EVERY = 200;

export function consoleEmit(db: Db, entry: {
  kind: ConsoleKind; level: ConsoleLevel; text: string; agent?: string | null;
  jobId?: number | null; jobType?: string | null; subject?: string | null; ms?: number | null;
}): void {
  try {
    const current = scope.getStore();
    const result = db.prepare("INSERT INTO console (at, kind, level, agent, job_id, job_type, subject, text, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
      nowIso(), entry.kind, entry.level,
      entry.agent ?? current?.agent ?? null,
      entry.jobId ?? current?.jobId ?? null,
      entry.jobType ?? current?.jobType ?? null,
      entry.subject?.slice(0, 200) ?? null,
      entry.text.slice(0, 600),
      entry.ms === undefined || entry.ms === null ? null : Math.round(entry.ms)
    );
    const id = Number(result.lastInsertRowid);
    if (id % PRUNE_EVERY === 0) db.prepare("DELETE FROM console WHERE id <= ?").run(id - CONSOLE_KEEP_ROWS);
  } catch {
    // The console is a view, not a record: losing a line is better than failing a job.
  }
}

export function readConsole(db: Db, after: number | null, limit: number): { entries: ConsoleEntry[]; more: boolean } {
  const capped = Math.max(1, Math.min(500, limit));
  if (after === null) {
    const rows = db.prepare("SELECT * FROM console ORDER BY id DESC LIMIT ?").all(capped) as unknown as ConsoleEntry[];
    return { entries: rows.reverse(), more: false };
  }
  const rows = db.prepare("SELECT * FROM console WHERE id > ? ORDER BY id ASC LIMIT ?").all(after, capped + 1) as unknown as ConsoleEntry[];
  return { entries: rows.slice(0, capped), more: rows.length > capped };
}

/** What a runtime process is doing, refreshed every few seconds (meta `beat:<role>`). */
export type RuntimeBeat = {
  at: string; role: string; workerId: string; running: number; capacity: number;
  state: "working" | "idle" | "kill" | "vpn" | "waking" | "stopped";
};

export function writeBeat(db: Db, beat: RuntimeBeat): void {
  try {
    db.prepare("INSERT INTO meta (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
      .run(`beat:${beat.role}`, JSON.stringify(beat), beat.at);
  } catch {
    // Same as consoleEmit: never break the supervisor loop over a status line.
  }
}

export function readBeats(db: Db): RuntimeBeat[] {
  const rows = db.prepare("SELECT value FROM meta WHERE key LIKE 'beat:%' ORDER BY key").all() as Array<{ value: string }>;
  return rows.map(row => json<RuntimeBeat | null>(row.value, null)).filter((beat): beat is RuntimeBeat => beat !== null);
}

/**
 * One-line summary of a job result for the console: numbers, flags and short strings,
 * array lengths; nested objects are skipped. Example: "found: 12 · published: 3".
 */
export function summarizeResult(result: unknown): string {
  if (result === undefined || result === null) return "";
  if (typeof result !== "object") return String(result).slice(0, 200);
  const parts: string[] = [];
  for (const [key, value] of Object.entries(result as Record<string, unknown>)) {
    if (parts.length >= 8) break;
    if (typeof value === "number" && Number.isFinite(value)) parts.push(`${key}: ${Number.isInteger(value) ? value : value.toFixed(2)}`);
    else if (typeof value === "boolean") parts.push(value ? key : `${key}: nie`);
    else if (typeof value === "string" && value.length <= 80) parts.push(`${key}: ${value}`);
    else if (Array.isArray(value)) parts.push(`${key}: ${value.length}`);
  }
  return parts.join(" · ").slice(0, 400);
}

/** "example.org/kalendarz?page=2" — host and path, no scheme, trimmed. */
export function shortUrl(raw: string): string {
  try {
    const url = new URL(raw);
    return `${url.host}${url.pathname === "/" && !url.search ? "" : url.pathname}${url.search}`.slice(0, 160);
  } catch {
    return raw.slice(0, 160);
  }
}

/**
 * Short human label for what a job works on (domain, event title, city). Built
 * only from fields the engine already stores; the raw payload never leaves.
 */
export function jobSubject(db: Db, payloadText: string): string | null {
  const payload = json<Record<string, unknown>>(payloadText, {});
  const num = (value: unknown) => typeof value === "number" && Number.isFinite(value) ? value : null;
  const domainOf = (sourceId: number | null) => sourceId === null ? null
    : (db.prepare("SELECT domain FROM sources WHERE id = ?").get(sourceId) as { domain: string } | undefined)?.domain ?? `źródło #${sourceId}`;
  const candidateId = num(payload.candidateId);
  if (candidateId !== null) {
    const row = db.prepare("SELECT c.facts, c.city_name, s.domain FROM candidates c LEFT JOIN sources s ON s.id = c.source_id WHERE c.id = ?").get(candidateId) as { facts: string; city_name: string | null; domain: string | null } | undefined;
    if (!row) return `wydarzenie #${candidateId}`;
    const title = json<{ title?: unknown }>(row.facts, {}).title;
    const parts = [typeof title === "string" ? title.slice(0, 120) : `wydarzenie #${candidateId}`, row.city_name, row.domain].filter(Boolean);
    return parts.join(" · ");
  }
  const rawItemId = num(payload.rawItemId);
  if (rawItemId !== null) {
    const row = db.prepare("SELECT source_id FROM raw_items WHERE id = ?").get(rawItemId) as { source_id: number } | undefined;
    return row ? domainOf(row.source_id) : `pobranie #${rawItemId}`;
  }
  const sourceId = num(payload.sourceId);
  if (sourceId !== null) {
    const domain = domainOf(sourceId);
    if (typeof payload.url === "string") {
      try { return `${domain} · ${new URL(payload.url).pathname.slice(0, 80)}`; } catch { return domain; }
    }
    return domain;
  }
  if (Array.isArray(payload.sourceIds)) {
    const ids = payload.sourceIds.map(num).filter((id): id is number => id !== null);
    const shown = ids.slice(0, 3).map(domainOf).join(", ");
    return ids.length > 3 ? `${shown} i ${ids.length - 3} innych` : shown || null;
  }
  if (typeof payload.requestedName === "string") return payload.requestedName.slice(0, 80);
  if (typeof payload.name === "string") return [payload.name, payload.voivodeship].filter(item => typeof item === "string").join(", ").slice(0, 120);
  if (typeof payload.set === "string") return `Wikidata: ${payload.set}${num(payload.offset) !== null ? ` od ${payload.offset}` : ""}`;
  return null;
}
