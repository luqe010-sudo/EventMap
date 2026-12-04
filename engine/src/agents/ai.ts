// AI Agent — optional language-model help, each task approved separately by the owner,
// with daily call/token quotas (panel) and the shared cost ledger. Backend: local Codex.
// Model output is never trusted: tasks.ts verifies every value before it is used, and
// events read by AI from plain page text are never auto-published.

import { assignableCategorySlugs } from "../category-taxonomy.ts";
import { factsForWriter, SOURCE_NOTE, writeDescriptions } from "../content.ts";
import { json, nowIso } from "../db.ts";
import { type EventFacts, normalizeText, sha256 } from "../facts.ts";
import { AiCallError, type AiRequest, type AiResult } from "../ai/provider.ts";
import { modelForTask } from "../ai/providers.ts";
import { runRepair } from "../ai/repair.ts";
import { type AiTask, aiTaskEnabled, aiUsage, authorizeAi, describeMayUseAi, getAiSettings, recordAiCall, rewriteMayUseAi } from "../ai/settings.ts";
import {
  categorizeInstructions, categorizeSchema, DECIDE_INSTRUCTIONS, DECIDE_SCHEMA, decisionDataLine, type DecisionSubject, DESCRIBE_INSTRUCTIONS, DESCRIBE_SCHEMA,
  EXTRACT_SCHEMA, type ExtractedItem, extractInstructions, hardDecision, htmlToText, REWRITE_INSTRUCTIONS, REWRITE_SCHEMA, rewriteKey, verifyCategories, verifyDecisions,
  verifyDescription, verifyExtraction, verifyRewrite
} from "../ai/tasks.ts";
import { resolveSourceDecisionByAi } from "../decisions.ts";
import { FetchRefused } from "../net/fetcher.ts";
import { getSource, type SourceRow, updateSource } from "../sources.ts";
import { bumpMetric, openIncident, recall, remember, requestDecision, warsawDay } from "../store.ts";
import { storeRaw, upsertCandidate } from "./ingest.ts";
import { type AgentContext, type AgentDefinition, DAY, DeferError, HOUR, PermanentError } from "./types.ts";

/** Candidate statuses that wait for an AI batch. Released after HOLD_MS without an answer. */
export const AI_HOLD_STATUSES = ["ai_category_pending", "ai_text_pending", "ai_rewrite_pending"] as const;
const HOLD_MS = 2 * HOUR;
const CATEGORY_BATCH = 40;
/** Moderation records in "inne" sent back to categorisation per sweep (two model batches). */
const RECATEGORIZE_PER_SWEEP = 80;
const DESCRIBE_BATCH = 12;
/** Events per rewrite call (each carries up to REWRITE_SOURCE_CHARS of the organiser's text). */
const REWRITE_BATCH = 6;
export const REWRITE_SOURCE_CHARS = 1800;
/** Fixed overhead of one call when no provider is known (Codex measured ~9k tokens; HTTP providers report their own). */
const DEFAULT_CALL_OVERHEAD_TOKENS = 10_000;
const DECIDE_BATCH = 25;
/** Prompt + answer tokens one source costs in a decide batch (Codex: ~22k per full batch of 25 incl. ~10k overhead). */
const DECIDE_TOKENS_PER_SOURCE = 480;
/** Room kept in the context window for instructions and the answer of a batch. */
const CONTEXT_RESERVE_TOKENS = 2_500;
/** Daily calls and tokens the decide task leaves for extraction, categories and descriptions. */
const DECIDE_RESERVE_CALLS = 10;
const DECIDE_RESERVE_TOKENS = 150_000;
/** An unanswered decision is offered to the model again after this time. */
const DECIDE_RETRY_MS = DAY;

type MaybeServices = { services?: Pick<AgentContext["services"], "ai"> };

function callOverhead(ctx: MaybeServices): number {
  return ctx.services?.ai?.callOverheadTokens ?? DEFAULT_CALL_OVERHEAD_TOKENS;
}

/** Decide batch that fits the provider's context window (small local models get smaller batches). */
export function decideBatchSize(ctx: MaybeServices): number {
  const context = ctx.services?.ai?.contextTokens;
  if (!context) return DECIDE_BATCH;
  return Math.max(3, Math.min(DECIDE_BATCH, Math.floor((context - CONTEXT_RESERVE_TOKENS - callOverhead(ctx)) / DECIDE_TOKENS_PER_SOURCE)));
}

/** Characters of page text sent to extraction: 14k for Codex, less when the context window is small. */
export function extractTextChars(ctx: MaybeServices): number {
  const context = ctx.services?.ai?.contextTokens;
  if (!context) return 14_000;
  return Math.max(3_000, Math.min(14_000, Math.floor((context - callOverhead(ctx) - 1_000 - 4_000) * 2.5)));
}

type DecisionRowLite = { id: number; subject_id: string; details: string };

/**
 * Open source_approval decisions the AI may take. Re-decisions the owner asked for
 * (details.previousResolution, from "Sprawdź ponownie") always stay with the owner.
 */
export function decisionsForAi(ctx: Pick<AgentContext, "db" | "now">, limit: number): DecisionRowLite[] {
  const rows = ctx.db.prepare("SELECT id, subject_id, details FROM decisions WHERE status = 'open' AND kind = 'source_approval' ORDER BY id ASC LIMIT 2000").all() as DecisionRowLite[];
  const retryAfter = ctx.now().getTime() - DECIDE_RETRY_MS;
  const picked: DecisionRowLite[] = [];
  for (const row of rows) {
    if (picked.length >= limit) break;
    if (json<{ previousResolution?: string } | null>(row.details, null)?.previousResolution) continue;
    const tried = recall<string | null>(ctx.db, "ai_decide_tried", String(row.id), null);
    if (tried && Date.parse(tried) > retryAfter) continue;
    picked.push(row);
  }
  return picked;
}

/** Decide batches still allowed today without eating the reserve of the other AI tasks. */
export function decideCallsLeft(ctx: Pick<AgentContext, "db" | "config" | "now"> & MaybeServices): number {
  const settings = getAiSettings(ctx.db, ctx.config);
  const used = aiUsage(ctx.db, ctx.now());
  const byCalls = settings.dailyCalls - used.calls - DECIDE_RESERVE_CALLS;
  const byTokens = Math.floor((settings.dailyTokens - used.tokens - DECIDE_RESERVE_TOKENS) / (callOverhead(ctx) + DECIDE_TOKENS_PER_SOURCE * decideBatchSize(ctx)));
  return Math.min(byCalls, byTokens);
}

type CallOutcome = { ok: true; result: AiResult } | { ok: false; reason: string };

/** Authorise, run and book one model call. */
export async function callAi(ctx: AgentContext, task: AiTask, detail: string, estimatedTokens: number, request: Omit<AiRequest, "model" | "effort" | "timeoutMs"> & Partial<Pick<AiRequest, "model" | "effort" | "timeoutMs">>): Promise<CallOutcome> {
  const provider = ctx.services.ai;
  if (!provider) return { ok: false, reason: "provider_off" };
  const availability = provider.available();
  if (!availability.ok) return { ok: false, reason: availability.reason ?? "provider_unavailable" };
  const auth = authorizeAi(ctx.db, ctx.config, task, estimatedTokens, ctx.now());
  if (!auth.allowed) return { ok: false, reason: auth.reason };
  const model = request.model ?? modelForTask(ctx.config, task);
  try {
    const result = await provider.run({ effort: "low", timeoutMs: ctx.config.aiTimeoutMs, ...request, model });
    recordAiCall(ctx.db, ctx.config, { task, detail, model: result.model, provider: result.provider, tokens: result.inputTokens + result.outputTokens, ok: true, at: ctx.now() });
    bumpMetric(ctx.db, `ai_${task}_calls`);
    return { ok: true, result };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordAiCall(ctx.db, ctx.config, { task, detail, model, tokens: error instanceof AiCallError ? error.tokens : 0, ok: false, at: ctx.now() });
    ctx.log("warn", `AI ${task} (${detail}) nieudane: ${message}`);
    return { ok: false, reason: message.slice(0, 200) };
  }
}

function setStatus(ctx: AgentContext, id: number, patch: Record<string, string | number | null>): void {
  const keys = Object.keys(patch);
  ctx.db.prepare(`UPDATE candidates SET ${keys.map(key => `${key} = ?`).join(", ")}, updated_at = ? WHERE id = ?`).run(...keys.map(key => patch[key]), nowIso(ctx.now()), id);
}

function release(ctx: AgentContext, id: number, status: string): void {
  if (status === "ai_category_pending") {
    setStatus(ctx, id, { status: "geo_ok" });
    ctx.enqueue("quality.check", { candidateId: id, skipAi: true }, { dedupeKey: `quality:${id}`, priority: 44 });
  } else {
    setStatus(ctx, id, { status: "quality_ok" });
    ctx.enqueue("content.write", { candidateId: id, skipAi: true }, { dedupeKey: `content:${id}`, priority: 43 });
  }
}

export type CachedCategory = { slug: string | null; confidence: "high" | "low"; model: string; at: string };

export function cachedAiCategory(ctx: Pick<AgentContext, "db">, title: string): CachedCategory | null {
  return recall<CachedCategory | null>(ctx.db, "ai_category", normalizeText(title), null);
}

/** Shared by the first read of a source and later crawls of an AI-read source. */
async function extractPage(ctx: AgentContext, source: SourceRow, html: string, pageUrl: string, rawItemId: number | null, force = false) {
  const text = htmlToText(html, extractTextChars(ctx));
  if (text.length < 200) return { skipped: "too_little_text" };
  const textHash = sha256(text);
  const last = recall<{ hash: string; at: string } | null>(ctx.db, "ai_extract", String(source.id), null);
  if (last?.hash === textHash) return { skipped: "text_unchanged" };
  if (!force && last && ctx.now().getTime() - Date.parse(last.at) < 20 * HOUR) return { skipped: "read_today" };
  const today = warsawDay(ctx.now());
  const call = await callAi(ctx, "extract", source.domain, callOverhead(ctx) + Math.ceil(text.length / 2.5) + 4000, {
    label: `extract:${source.domain}`, instructions: extractInstructions(today, source.city), data: text, schema: EXTRACT_SCHEMA as unknown as Record<string, unknown>
  });
  if (!call.ok) return { skipped: call.reason };
  const items = (call.result.output as { events?: ExtractedItem[] }).events ?? [];
  const verified = verifyExtraction(Array.isArray(items) ? items : [], { text, html, pageUrl, sourceCity: source.city, now: ctx.now() });
  remember(ctx.db, "ai_extract", String(source.id), { hash: textHash, at: nowIso(ctx.now()), proposed: items.length, kept: verified.facts.length, rejected: verified.rejected.slice(0, 20) });
  let fresh = 0;
  for (const facts of verified.facts) {
    const result = upsertCandidate(ctx.db, source, facts, rawItemId, ctx.now());
    if (result.isNew) fresh += 1;
    if (result.changed) ctx.enqueue("geo.resolve", { candidateId: result.id }, { dedupeKey: `geo:${result.id}`, priority: 45 });
  }
  ctx.db.prepare("UPDATE sources SET last_yield = ?, best_yield = MAX(best_yield, ?), events_found_total = events_found_total + ? WHERE id = ?")
    .run(verified.facts.length, verified.facts.length, fresh, source.id);
  bumpMetric(ctx.db, "ai_events_kept", verified.facts.length);
  bumpMetric(ctx.db, "ai_events_rejected", verified.rejected.length);
  bumpMetric(ctx.db, "events_extracted", fresh);
  ctx.log("info", `AI odczytało ${source.domain}: zaproponowane ${items.length}, zweryfikowane ${verified.facts.length}, nowe ${fresh}.`);
  return { proposed: items.length, kept: verified.facts.length, fresh, rejected: verified.rejected.length };
}

export const aiAgent: AgentDefinition = {
  name: "ai",
  title: "AI Agent",
  description: "Opcjonalna pomoc modelu (OpenCode, Codex, Ollama lub zgodne API): odczyt stron bez danych strukturalnych, kategorie dla „inne”, opisy z faktów i przeredagowane z tekstu organizatora, decyzje o źródłach, naprawy parserów. Każde zadanie wymaga zgody właściciela i mieści się w dziennych limitach.",
  role: "worker",
  leaseMs: 40 * 60_000,
  usesPaidServices: true,
  schedules: [{ jobType: "ai.sweep", everyMs: 30 * 60_000 }],
  handlers: {
    async "ai.sweep"(_job, ctx) {
      const cutoff = new Date(ctx.now().getTime() - HOLD_MS).toISOString();
      const stale = ctx.db.prepare(`SELECT id, status FROM candidates WHERE status IN ('ai_category_pending','ai_text_pending','ai_rewrite_pending') AND updated_at < ?`).all(cutoff) as Array<{ id: number; status: string }>;
      for (const row of stale) release(ctx, row.id, row.status);
      const pending = Object.fromEntries((ctx.db.prepare("SELECT status, COUNT(*) AS n FROM candidates WHERE status IN ('ai_category_pending','ai_text_pending','ai_rewrite_pending') GROUP BY status").all() as Array<{ status: string; n: number }>).map(row => [row.status, row.n]));
      if (pending.ai_rewrite_pending) ctx.enqueue("ai.rewrite_batch", {}, { dedupeKey: "ai:rewrite", priority: 61 });
      if (pending.ai_category_pending) ctx.enqueue("ai.categorize_batch", {}, { dedupeKey: "ai:categorize", priority: 60 });
      if (pending.ai_text_pending) ctx.enqueue("ai.describe_batch", {}, { dedupeKey: "ai:describe", priority: 60 });
      // Events written to moderation as "inne" while the AI quota was spent: ask again once there is quota.
      let recategorized = 0;
      if (aiTaskEnabled(ctx.db, ctx.config, "categorize") && getAiSettings(ctx.db, ctx.config).dailyCalls - aiUsage(ctx.db, ctx.now()).calls > 3) {
        const generic = ctx.db.prepare(`SELECT id, facts FROM candidates WHERE status = 'pending_review' AND category_slug = 'inne'
          AND json_extract(facts, '$.startAt') > ? ORDER BY id ASC LIMIT 400`).all(new Date(ctx.now().getTime() + HOUR).toISOString()) as Array<{ id: number; facts: string }>;
        for (const row of generic) {
          if (recategorized >= RECATEGORIZE_PER_SWEEP) break;
          const title = json<EventFacts | null>(row.facts, null)?.title ?? "";
          if (recall(ctx.db, "ai_category", normalizeText(title), null)) continue;
          if (ctx.enqueue("quality.check", { candidateId: row.id }, { dedupeKey: `quality:${row.id}`, priority: 44 })) recategorized += 1;
        }
      }
      let decisionsQueued = false;
      if (aiTaskEnabled(ctx.db, ctx.config, "decide") && decideCallsLeft(ctx) > 0 && decisionsForAi(ctx, 1).length) {
        decisionsQueued = ctx.enqueue("ai.decide_batch", {}, { dedupeKey: "ai:decide", priority: 62 }) !== null;
      }
      let queuedSources = 0;
      if (aiTaskEnabled(ctx.db, ctx.config, "extract")) {
        const settings = getAiSettings(ctx.db, ctx.config);
        const remaining = settings.dailyCalls - aiUsage(ctx.db, ctx.now()).calls;
        // Keep a reserve for categories and descriptions; at most 2 new pages per sweep.
        const slots = Math.min(2, Math.max(0, remaining - 5));
        if (slots > 0) {
          const rows = ctx.db.prepare("SELECT id FROM sources WHERE status = 'no_integration' AND legal_rule IS NOT NULL ORDER BY priority ASC, id ASC LIMIT 200").all() as Array<{ id: number }>;
          const retryAfter = ctx.now().getTime() - 30 * DAY;
          for (const row of rows) {
            if (queuedSources >= slots) break;
            const tried = recall<string | null>(ctx.db, "ai_extract_tried", String(row.id), null);
            if (tried && Date.parse(tried) > retryAfter) continue;
            if (ctx.enqueue("ai.extract_source", { sourceId: row.id }, { dedupeKey: `ai:extract:${row.id}`, priority: 65 })) queuedSources += 1;
          }
        }
      }
      return { released: stale.length, pending, queuedSources, decisionsQueued, recategorized };
    },

    /**
     * Source approvals decided by the model instead of the owner (owner consent 2026-11-30, task "decide").
     * The model sees only registry facts, the page title, a short home-page excerpt and quoted terms;
     * tasks.ts turns its answer into verdicts and hard rules (blocklist, TDM) always win.
     */
    async "ai.decide_batch"(job, ctx) {
      if (!aiTaskEnabled(ctx.db, ctx.config, "decide")) return { skipped: "task_disabled" };
      const rows = decisionsForAi(ctx, decideBatchSize(ctx));
      if (!rows.length) return { pending: 0 };
      const subjects = new Map<number, DecisionSubject & { decision: DecisionRowLite }>();
      let hard = 0;
      let expired = 0;
      for (const row of rows) {
        const source = getSource(ctx.db, Number(row.subject_id));
        if (!source) {
          ctx.db.prepare("UPDATE decisions SET status = 'expired', resolved_by = 'ai:rules', resolution_note = 'Źródło nie istnieje.', resolved_at = ? WHERE id = ? AND status = 'open'").run(nowIso(ctx.now()), row.id);
          expired += 1;
          continue;
        }
        const details = json<{ evidence?: unknown } | null>(row.details, null);
        const probe = recall<{ title?: string; homeExcerpt?: string } | null>(ctx.db, "probe", String(source.id), null);
        const legal = json<{ tdmReserved?: boolean } | null>(source.legal_evidence, null);
        const subject: DecisionSubject = {
          id: source.id, domain: source.domain, name: source.name, kind: source.kind, origin: source.discovered_via,
          title: probe?.title ?? null, homeExcerpt: probe?.homeExcerpt ?? null,
          termsEvidence: Array.isArray(details?.evidence) ? (details.evidence as unknown[]).map(String).slice(0, 3) : [],
          tdmReserved: legal?.tdmReserved === true
        };
        const rule = hardDecision(subject);
        if (rule) {
          if (resolveSourceDecisionByAi(ctx.db, row, "rejected", "ai:rules", `Reguła kodu: ${rule}`)) hard += 1;
          continue;
        }
        subjects.set(subjects.size + 1, { ...subject, decision: row });
      }
      if (!subjects.size) return { decided: 0, hard, expired };
      const data = [...subjects.entries()].map(([index, subject]) => decisionDataLine(index, subject)).join("\n");
      const call = await callAi(ctx, "decide", `${subjects.size} źródeł`, callOverhead(ctx) + Math.ceil(data.length / 2.5) + 120 * subjects.size, {
        label: "decide", instructions: DECIDE_INSTRUCTIONS, data, schema: DECIDE_SCHEMA as unknown as Record<string, unknown>
      });
      if (!call.ok) return { decided: 0, hard, expired, reason: call.reason };
      const verdicts = verifyDecisions(call.result.output, subjects);
      const actor = `ai:${call.result.model}`.slice(0, 120);
      let approved = 0;
      let rejected = 0;
      for (const [index, subject] of subjects) {
        const verdict = verdicts.get(index);
        if (!verdict) { remember(ctx.db, "ai_decide_tried", String(subject.decision.id), nowIso(ctx.now())); continue; }
        if (!resolveSourceDecisionByAi(ctx.db, subject.decision, verdict.resolution, actor, verdict.reason)) continue;
        if (verdict.resolution === "approved") approved += 1; else rejected += 1;
      }
      bumpMetric(ctx.db, "ai_decisions_approved", approved);
      bumpMetric(ctx.db, "ai_decisions_rejected", rejected + hard);
      ctx.log("info", `AI rozstrzygnęło zgody na źródła: zatwierdzone ${approved}, odrzucone ${rejected}, reguły kodu ${hard}, bez odpowiedzi ${subjects.size - approved - rejected}.`);
      if (decideCallsLeft(ctx) > 0 && decisionsForAi(ctx, 1).length) {
        ctx.enqueue("ai.decide_batch", {}, { dedupeKey: `ai:decide:after:${job.id}`, priority: 62, runAfter: new Date(ctx.now().getTime() + 60_000) });
      }
      return { decided: approved + rejected, approved, rejected, hard, expired, unanswered: subjects.size - approved - rejected };
    },

    /** First AI read of a legally approved source that has no structured channel. */
    async "ai.extract_source"(job, ctx) {
      const source = getSource(ctx.db, Number(job.payload.sourceId));
      if (!source) throw new PermanentError("Źródło nie istnieje.");
      if (source.status !== "no_integration" || !source.legal_rule) return { skipped: `status_${source.status}` };
      if (!aiTaskEnabled(ctx.db, ctx.config, "extract")) return { skipped: "task_disabled" };
      remember(ctx.db, "ai_extract_tried", String(source.id), nowIso(ctx.now()));
      const probe = recall<{ listingPages?: string[] } | null>(ctx.db, "probe", String(source.id), null);
      const url = probe?.listingPages?.[0] ?? source.url;
      let response;
      try { response = await ctx.fetcher.get(url); } catch (error) {
        if (error instanceof FetchRefused) return { refused: error.code };
        throw error;
      }
      if (!response.ok || !/html/i.test(response.contentType ?? "text/html")) return { skipped: `http_${response.status}` };
      const rawId = storeRaw(ctx.db, source.id, response.url, response.contentType, response.body);
      const result = await extractPage(ctx, source, response.body, response.url, rawId, true);
      ctx.db.prepare("UPDATE raw_items SET status = 'processed' WHERE id = ?").run(rawId);
      if ("kept" in result && (result.kept ?? 0) > 0) {
        updateSource(ctx.db, source.id, {
          status: "active", integration_type: "ai_html", feed_url: response.url, crawl_interval_ms: DAY,
          next_crawl_at: new Date(ctx.now().getTime() + DAY).toISOString(), consecutive_failures: 0, last_error: null, content_hash: sha256(response.body)
        });
        ctx.log("info", `Źródło ${source.domain} aktywne przez odczyt AI (${result.kept ?? 0} wydarzeń, zawsze moderacja).`);
      }
      return result;
    },

    /** Later crawls of an AI-read source (enqueued by extract.raw for integration ai_html). */
    async "ai.extract_page"(job, ctx) {
      const raw = ctx.db.prepare("SELECT id, source_id, url, body FROM raw_items WHERE id = ?").get(Number(job.payload.rawItemId)) as { id: number; source_id: number; url: string; body: string } | undefined;
      if (!raw) return { skipped: "raw_missing" };
      const source = getSource(ctx.db, raw.source_id);
      if (!source || source.integration_type !== "ai_html" || !["active", "failing"].includes(source.status)) return { skipped: "source_not_ai" };
      if (!aiTaskEnabled(ctx.db, ctx.config, "extract")) return { skipped: "task_disabled" };
      return extractPage(ctx, source, raw.body, raw.url, raw.id);
    },

    async "ai.categorize_batch"(job, ctx) {
      const rows = ctx.db.prepare("SELECT id, facts FROM candidates WHERE status = 'ai_category_pending' ORDER BY id ASC LIMIT 400").all() as Array<{ id: number; facts: string }>;
      if (!rows.length) return { pending: 0 };
      const catalog = await ctx.services.catalog();
      if (!catalog) throw new DeferError("Brak katalogu kategorii.", HOUR);
      const slugs = [...assignableCategorySlugs(new Set(catalog.categories.keys()))].sort();
      const byTitle = new Map<string, { title: string; ids: number[] }>();
      for (const row of rows) {
        const title = json<EventFacts | null>(row.facts, null)?.title ?? "";
        const key = normalizeText(title);
        const entry = byTitle.get(key) ?? { title, ids: [] };
        entry.ids.push(row.id);
        byTitle.set(key, entry);
      }
      const batch = [...byTitle.entries()].slice(0, CATEGORY_BATCH);
      const data = batch.map(([, entry], index) => `${index + 1}. ${entry.title.slice(0, 200)}`).join("\n");
      const call = await callAi(ctx, "categorize", `${batch.length} tytułów`, callOverhead(ctx) + data.length + 60 * batch.length, {
        label: "categorize", instructions: categorizeInstructions(slugs), data, schema: categorizeSchema(slugs)
      });
      let classified = 0;
      if (call.ok) {
        const answers = verifyCategories(call.result.output, new Set(batch.map((_, index) => index + 1)), new Set(slugs));
        batch.forEach(([key], index) => {
          const answer = answers.get(index + 1);
          // Unanswered titles are cached as "no answer" too, so they never loop back to the model.
          remember(ctx.db, "ai_category", key, { slug: answer?.slug ?? null, confidence: answer?.confidence ?? "low", model: call.result.model, at: nowIso(ctx.now()) } satisfies CachedCategory);
          if (answer?.confidence === "high" && answer.slug !== "inne") classified += 1;
        });
      }
      // Answered titles go back to quality with the cached answer; on failure everything is released.
      const handled = call.ok ? batch.flatMap(([, entry]) => entry.ids) : rows.map(row => row.id);
      for (const id of handled) release(ctx, id, "ai_category_pending");
      if (call.ok && rows.length > handled.length) ctx.enqueue("ai.categorize_batch", {}, { dedupeKey: `ai:categorize:after:${job.id}`, priority: 60, runAfter: new Date(ctx.now().getTime() + 60_000) });
      return { titles: batch.length, classified, released: handled.length, reason: call.ok ? null : call.reason };
    },

    async "ai.describe_batch"(job, ctx) {
      const rows = ctx.db.prepare("SELECT id, facts, category_slug, city_name FROM candidates WHERE status = 'ai_text_pending' ORDER BY id ASC LIMIT 200").all() as Array<{ id: number; facts: string; category_slug: string | null; city_name: string | null }>;
      if (!rows.length) return { pending: 0 };
      const batch = rows.slice(0, DESCRIBE_BATCH).map((row, index) => {
        const facts = json<EventFacts>(row.facts, null as unknown as EventFacts);
        const writer = factsForWriter(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? "");
        return { index: index + 1, row, facts, writer, key: sha256(JSON.stringify(writer)) };
      });
      const data = batch.map(item => JSON.stringify({ id: item.index, fakty: item.writer })).join("\n");
      // Below the reserve the calls belong to categories and decisions: template text right away.
      const call: CallOutcome = !describeMayUseAi(ctx.db, ctx.config, ctx.now()) ? { ok: false, reason: "reserved_for_publication" } : await callAi(ctx, "describe", `${batch.length} opisów`, callOverhead(ctx) + data.length + 350 * batch.length, {
        label: "describe", instructions: DESCRIBE_INSTRUCTIONS, data, schema: DESCRIBE_SCHEMA as unknown as Record<string, unknown>
      });
      if (!call.ok) {
        // No AI answer today (limit reached, unavailable): every waiting event gets the template text now,
        // instead of 12 per minute — descriptions must never hold back publication.
        for (const row of rows) {
          const facts = json<EventFacts>(row.facts, null as unknown as EventFacts);
          const text = writeDescriptions(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? "");
          setStatus(ctx, row.id, { status: "ready", short_description: text.short, description: text.long });
          ctx.enqueue("publish.candidate", { candidateId: row.id }, { dedupeKey: `publish:${row.id}`, priority: 42 });
        }
        return { described: rows.length, accepted: 0, rejected: 0, reason: call.reason, template: rows.length };
      }
      const answers = new Map<number, { short: string; long: string }>();
      if (call.ok) {
        for (const item of ((call.result.output as { items?: Array<{ id: number; short: string; long: string }> }).items ?? [])) {
          if (typeof item?.short === "string" && typeof item?.long === "string") answers.set(Number(item.id), item);
        }
      }
      let accepted = 0;
      const rejected: string[] = [];
      for (const item of batch) {
        const answer = answers.get(item.index);
        const problem = answer ? verifyDescription(answer, Object.values(item.writer).filter(Boolean).join(" ")) : "no_answer";
        let text: { short: string; long: string };
        if (answer && !problem) {
          text = { short: answer.short.replace(/\s+/g, " ").trim(), long: `${answer.long.replace(/\s+/g, " ").trim()} ${SOURCE_NOTE}` };
          remember(ctx.db, "ai_text", item.key, text);
          accepted += 1;
        } else {
          if (call.ok) rejected.push(`${item.row.id}:${problem}`);
          text = writeDescriptions(item.facts, item.row.category_slug ?? "inne", item.row.city_name ?? item.facts.city ?? "");
        }
        setStatus(ctx, item.row.id, { status: "ready", short_description: text.short, description: text.long });
        ctx.enqueue("publish.candidate", { candidateId: item.row.id }, { dedupeKey: `publish:${item.row.id}`, priority: 42 });
      }
      if (rows.length > batch.length) ctx.enqueue("ai.describe_batch", {}, { dedupeKey: `ai:describe:after:${job.id}`, priority: 60, runAfter: new Date(ctx.now().getTime() + 60_000) });
      if (rejected.length) ctx.log("info", `AI opisy odrzucone przez weryfikację: ${rejected.slice(0, 10).join(", ")}`);
      return { described: batch.length, accepted, rejected: rejected.length, reason: null };
    },

    /**
     * Rewrites the organiser's description in our own words (task "rewrite", owner consent in the
     * panel). The organiser's text goes to the model as fenced data; verifyRewrite rejects copied
     * runs of 5 words, numbers and names that are in neither the facts nor that text, links and
     * advertising. Rejected or unanswered events fall back to the description from facts.
     */
    async "ai.rewrite_batch"(job, ctx) {
      const rows = ctx.db.prepare("SELECT id, facts, category_slug, city_name FROM candidates WHERE status = 'ai_rewrite_pending' ORDER BY COALESCE(opportunity_score, 50) DESC, id ASC LIMIT 200").all() as Array<{ id: number; facts: string; category_slug: string | null; city_name: string | null }>;
      if (!rows.length) return { pending: 0 };
      const batch = rows.slice(0, REWRITE_BATCH).map((row, index) => {
        const facts = json<EventFacts>(row.facts, null as unknown as EventFacts);
        const writer = factsForWriter(facts, row.category_slug ?? "inne", row.city_name ?? facts.city ?? "");
        const sourceText = (facts.details?.sourceText ?? "").slice(0, REWRITE_SOURCE_CHARS);
        return { index: index + 1, row, facts, writer, sourceText, key: rewriteKey(writer, facts.details?.sourceText ?? "") };
      });
      const data = batch.map(item => JSON.stringify({ id: item.index, fakty: item.writer, opis_organizatora: item.sourceText })).join("\n");
      const call: CallOutcome = !rewriteMayUseAi(ctx.db, ctx.config, ctx.now()) ? { ok: false, reason: "reserved_for_publication" } : await callAi(ctx, "rewrite", `${batch.length} opisów`, callOverhead(ctx) + Math.ceil(data.length / 2.5) + 450 * batch.length, {
        label: "rewrite", instructions: REWRITE_INSTRUCTIONS, data, schema: REWRITE_SCHEMA as unknown as Record<string, unknown>
      });
      if (!call.ok) {
        // No answer today: every waiting event gets the description from facts now.
        for (const row of rows) release(ctx, row.id, "ai_rewrite_pending");
        return { rewritten: 0, released: rows.length, reason: call.reason };
      }
      const answers = new Map<number, { short: string; long: string }>();
      for (const item of ((call.result.output as { items?: Array<{ id: number; short: string; long: string }> }).items ?? [])) {
        if (typeof item?.short === "string" && typeof item?.long === "string") answers.set(Number(item.id), item);
      }
      let accepted = 0;
      const rejected: string[] = [];
      for (const item of batch) {
        const answer = answers.get(item.index);
        const problem = answer ? verifyRewrite(answer, Object.values(item.writer).filter(Boolean).join(" "), item.facts.details?.sourceText ?? "") : "no_answer";
        remember(ctx.db, "ai_rewrite", item.key, answer && !problem ? {
          short: answer.short.replace(/\s+/g, " ").trim(),
          long: `${answer.long.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()}\n\n${SOURCE_NOTE}`
        } : { rejected: problem });
        if (answer && !problem) accepted += 1; else rejected.push(`${item.row.id}:${problem}`);
        // content.write picks the cached rewrite (or the description from facts when it was rejected).
        setStatus(ctx, item.row.id, { status: "quality_ok" });
        ctx.enqueue("content.write", { candidateId: item.row.id, skipAi: !(answer && !problem) }, { dedupeKey: `content:${item.row.id}`, priority: 43 });
      }
      bumpMetric(ctx.db, "ai_rewrite_accepted", accepted);
      bumpMetric(ctx.db, "ai_rewrite_rejected", rejected.length);
      if (rows.length > batch.length) ctx.enqueue("ai.rewrite_batch", {}, { dedupeKey: `ai:rewrite:after:${job.id}`, priority: 61, runAfter: new Date(ctx.now().getTime() + 30_000) });
      if (rejected.length) ctx.log("info", `AI: przeredagowane opisy odrzucone przez weryfikację: ${rejected.slice(0, 10).join(", ")}`);
      return { rewritten: batch.length, accepted, rejected: rejected.length, reason: null };
    },

    /** Runs only for a "code_repair" decision approved by the owner (see control.ts). */
    async "ai.repair"(job, ctx) {
      const sourceId = Number(job.payload.sourceId);
      const source = getSource(ctx.db, sourceId);
      if (!source) throw new PermanentError("Źródło nie istnieje.");
      if (!ctx.config.aiRepairRepo) throw new PermanentError("Brak ENGINE_AI_REPAIR_REPO — naprawy kodu niedostępne na tym serwerze.");
      const provider = ctx.services.ai;
      if (!provider?.available().ok) throw new PermanentError("Moduł AI niedostępny (ENGINE_AI_PROVIDER/Codex).");
      if (!provider.supportsWorkspace) throw new PermanentError(`Naprawy kodu wymagają ENGINE_AI_PROVIDER=codex (teraz: ${provider.name}); napraw parser ręcznie.`);
      const auth = authorizeAi(ctx.db, ctx.config, "repair", 400_000, ctx.now());
      if (!auth.allowed) {
        if (auth.reason === "task_disabled" || auth.reason === "provider_off") return { skipped: auth.reason };
        throw new DeferError(`Naprawa wstrzymana: ${auth.reason}`, 6 * HOUR);
      }
      const fixtureId = Number(job.payload.fixtureRawItemId) || null;
      const raw = (fixtureId
        ? ctx.db.prepare("SELECT body, content_type FROM raw_items WHERE id = ? AND source_id = ?").get(fixtureId, sourceId)
        : ctx.db.prepare("SELECT body, content_type FROM raw_items WHERE source_id = ? ORDER BY id DESC LIMIT 1").get(sourceId)) as { body: string; content_type: string | null } | undefined;
      if (!raw) throw new PermanentError("Brak próbki danych (raw_items) dla tego źródła.");
      const ext = /json/i.test(raw.content_type ?? "") ? "json" : /calendar/i.test(raw.content_type ?? "") ? "ics" : /xml|rss/i.test(raw.content_type ?? "") ? "xml" : "html";
      const result = await runRepair({
        repo: ctx.config.aiRepairRepo, provider, model: modelForTask(ctx.config, "repair"), timeoutMs: Math.max(ctx.config.aiTimeoutMs, 20 * 60_000),
        domain: source.domain, integration: source.integration_type, fixture: raw.body, fixtureExt: ext, now: ctx.now()
      });
      recordAiCall(ctx.db, ctx.config, { task: "repair", detail: source.domain, model: modelForTask(ctx.config, "repair"), tokens: result.ok ? result.tokens : result.tokens ?? 0, ok: result.ok, at: ctx.now() });
      if (result.ok) {
        requestDecision(ctx.db, "code_repair_review", "source", String(sourceId), `Poprawka parsera gotowa do przeglądu: ${source.domain}`, {
          branch: result.branch, files: result.files, summary: result.summary,
          review: `git diff HEAD...refs/heads/${result.branch} — scal ręcznie po przeglądzie; silnik niczego nie scala ani nie wypycha.`
        });
        await ctx.services.notify("Event Engine — poprawka parsera", `${source.domain}: gałąź ${result.branch} czeka na przegląd.`, "info");
      } else {
        openIncident(ctx.db, { kind: "ai_repair_failed", agent: "ai", sourceId, severity: "warning", message: `${source.domain}: naprawa AI nieudana — ${result.reason.slice(0, 300)}`, remediation: "Naprawa ręczna albo ponowne zgłoszenie po zmianie strony." });
      }
      return result.ok ? { branch: result.branch, files: result.files } : { failed: result.reason.slice(0, 300) };
    }
  }
};
