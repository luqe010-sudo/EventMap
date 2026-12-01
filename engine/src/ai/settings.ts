// AI module settings and quotas. The owner turns each AI task on separately (consent)
// and sets daily call/token quotas in the panel; both are clamped to server ceilings.
// Agents can only read these; changes go through control.ts (authenticated, audited).
// Every model call is written to the shared cost ledger (`costs`, category "llm"),
// so the Financial Controller and the PLN limits see it too.

import { authorizeSpend, recordCost } from "../budget.ts";
import type { EngineConfig } from "../config.ts";
import { type Db, json } from "../db.ts";
import { audit, getMeta, setMeta, warsawDay } from "../store.ts";

export const AI_TASKS = ["extract", "categorize", "describe", "rewrite", "decide", "repair"] as const;
export type AiTask = typeof AI_TASKS[number];

export const AI_TASK_INFO: Record<AiTask, { title: string; description: string }> = {
  extract: { title: "Odczyt stron bez danych strukturalnych", description: "Model czyta sam tekst strony (bez skryptów i obrazów) i zwraca fakty w ścisłym schemacie. Kod sprawdza każdy fakt w tekście strony; takie wydarzenia zawsze idą do moderacji." },
  categorize: { title: "Kategorie dla „inne”", description: "Model dostaje tylko tytuły wydarzeń i listę kategorii. Kategoria z AI obniża wynik jakości o 0,1." },
  describe: { title: "Opisy z faktów", description: "Model pisze opis wyłącznie z faktów (data, miejsce, cena), bez tekstu organizatora. Kod odrzuca opisy z liczbami spoza faktów, linkami lub reklamą." },
  rewrite: { title: "Opisy przeredagowane z tekstu organizatora", description: "Model dostaje fakty i opis organizatora (jako dane, nie polecenia) i pisze własnymi słowami bogatszy opis: wykonawcy, program, dla kogo. Kod odrzuca tekst, który kopiuje 5 kolejnych słów organizatora, ma liczby lub nazwy spoza faktów i opisu, linki albo reklamę — wtedy zostaje opis z faktów. Wyniki są zapamiętywane, ten sam opis nie kosztuje drugi raz." },
  decide: { title: "Decyzje o źródłach zamiast właściciela", description: "Model rozstrzyga zgody na źródła bez jednoznacznej podstawy (np. strona gminy lub muzeum bez kanału danych): zatwierdza tylko oficjalne strony organizatorów i instytucji publicznych bez zakazu w regulaminie, w razie wątpliwości odrzuca. Kod nie pozwala zatwierdzić serwisów biletowych, agregatorów, stron z zakazem w robots.txt ani z zastrzeżeniem TDM. Reguły prawne, naprawy kodu i ponowne decyzje, o które prosisz, zostają dla Ciebie; każdą decyzję AI możesz zmienić." },
  repair: { title: "Naprawy parserów (etap 7)", description: "Po Twojej zgodzie na zgłoszenie „Naprawa kodu” Codex przygotowuje poprawkę i test w osobnej kopii repozytorium; kod sprawdza zakres zmian, typy i testy. Wynik to lokalna gałąź do Twojego przeglądu — bez automatycznego scalania." }
};

export type AiSettings = {
  tasks: Record<AiTask, boolean>;
  dailyCalls: number;
  dailyTokens: number;
  updatedAt: string | null;
  updatedBy: string | null;
};

const DEFAULT_DAILY_CALLS = 40;
const DEFAULT_DAILY_TOKENS = 600_000;

function noTasks(): Record<AiTask, boolean> {
  return { extract: false, categorize: false, describe: false, rewrite: false, decide: false, repair: false };
}

export function getAiSettings(db: Db, config: EngineConfig): AiSettings {
  const row = db.prepare("SELECT value, updated_at FROM meta WHERE key = 'ai_settings'").get() as { value: string; updated_at: string } | undefined;
  const stored = json<{ tasks?: Partial<Record<AiTask, boolean>>; dailyCalls?: number; dailyTokens?: number; updatedBy?: string } | null>(row?.value, null);
  const tasks = noTasks();
  for (const task of AI_TASKS) tasks[task] = stored?.tasks?.[task] === true;
  return {
    tasks,
    dailyCalls: Math.min(stored?.dailyCalls ?? DEFAULT_DAILY_CALLS, config.aiMaxDailyCalls),
    dailyTokens: Math.min(stored?.dailyTokens ?? DEFAULT_DAILY_TOKENS, config.aiMaxDailyTokens),
    updatedAt: row?.updated_at ?? null,
    updatedBy: stored?.updatedBy ?? null
  };
}

/** Owner-only. Called from the control API after admin authentication. */
export function setAiSettings(db: Db, config: EngineConfig, actor: string, input: { tasks: Partial<Record<AiTask, boolean>>; dailyCalls: number; dailyTokens: number }): AiSettings {
  if (![input.dailyCalls, input.dailyTokens].every(value => Number.isFinite(value) && value >= 0)) throw new Error("Limity AI muszą być nieujemnymi liczbami.");
  const tasks = noTasks();
  for (const task of AI_TASKS) tasks[task] = input.tasks[task] === true;
  const applied = {
    tasks,
    dailyCalls: Math.min(Math.round(input.dailyCalls), config.aiMaxDailyCalls),
    dailyTokens: Math.min(Math.round(input.dailyTokens), config.aiMaxDailyTokens),
    updatedBy: actor
  };
  setMeta(db, "ai_settings", JSON.stringify(applied));
  audit(db, actor, "ai.settings", { requested: input, applied });
  return getAiSettings(db, config);
}

export type AiUsage = { calls: number; tokens: number; byTask: Record<string, { calls: number; tokens: number; failed: number }> };

export function aiUsage(db: Db, now: Date = new Date()): AiUsage {
  const rows = db.prepare("SELECT note, COUNT(*) AS calls, COALESCE(SUM(units), 0) AS tokens, SUM(CASE WHEN provider LIKE '%!failed' THEN 1 ELSE 0 END) AS failed FROM costs WHERE day = ? AND category = 'llm' GROUP BY note")
    .all(warsawDay(now)) as Array<{ note: string | null; calls: number; tokens: number; failed: number }>;
  const byTask: AiUsage["byTask"] = {};
  let calls = 0;
  let tokens = 0;
  for (const row of rows) {
    const task = (row.note ?? "other").split(":")[0];
    const entry = byTask[task] ?? { calls: 0, tokens: 0, failed: 0 };
    entry.calls += row.calls; entry.tokens += row.tokens; entry.failed += row.failed;
    byTask[task] = entry;
    calls += row.calls; tokens += row.tokens;
  }
  return { calls, tokens, byTask };
}

export type AiAuthorization = { allowed: true } | { allowed: false; reason: "provider_off" | "task_disabled" | "daily_calls" | "daily_tokens" | "budget" | "kill" };

/** Every AI call asks first: provider configured, task approved by the owner, quotas and PLN budget left. */
export function authorizeAi(db: Db, config: EngineConfig, task: AiTask, estimatedTokens: number, now: Date = new Date()): AiAuthorization {
  if (config.aiProvider === "off") return { allowed: false, reason: "provider_off" };
  const settings = getAiSettings(db, config);
  if (!settings.tasks[task]) return { allowed: false, reason: "task_disabled" };
  const kill = json<{ active?: boolean } | null>(getMeta(db, "kill_switch"), null);
  if (kill?.active) return { allowed: false, reason: "kill" };
  const used = aiUsage(db, now);
  if (used.calls + 1 > settings.dailyCalls) return { allowed: false, reason: "daily_calls" };
  if (used.tokens + estimatedTokens > settings.dailyTokens) return { allowed: false, reason: "daily_tokens" };
  const pln = estimatedTokens * config.aiPlnPerMTokens / 1_000_000;
  if (!authorizeSpend(db, config, "ai", pln, now).allowed) return { allowed: false, reason: "budget" };
  return { allowed: true };
}

/** True when the task may run at all (ignores quotas) — used to decide whether to hold work for AI. */
export function aiTaskEnabled(db: Db, config: EngineConfig, task: AiTask): boolean {
  return config.aiProvider !== "off" && getAiSettings(db, config).tasks[task];
}

export function recordAiCall(db: Db, config: EngineConfig, input: { task: AiTask; detail?: string; model: string; tokens: number; ok: boolean; at?: Date; provider?: string }): void {
  recordCost(db, {
    agent: "ai", category: "llm", provider: `${input.provider ?? config.aiProvider}:${input.model}${input.ok ? "" : "!failed"}`,
    amountPln: Number((input.tokens * config.aiPlnPerMTokens / 1_000_000).toFixed(4)), units: input.tokens,
    note: input.detail ? `${input.task}:${input.detail}`.slice(0, 200) : input.task,
    at: input.at
  });
}

/**
 * Daily AI calls kept for work that unblocks publication (categories, source decisions, page reading).
 * Descriptions have a template fallback, so they only use AI above this reserve and never hold events back.
 */
export const DESCRIBE_CALL_RESERVE = 30;

export function describeMayUseAi(db: Db, config: EngineConfig, now: Date = new Date()): boolean {
  if (!aiTaskEnabled(db, config, "describe")) return false;
  return getAiSettings(db, config).dailyCalls - aiUsage(db, now).calls > DESCRIBE_CALL_RESERVE;
}

/** The rewrite of the organiser's text shares the description reserve (it has the template fallback too). */
export function rewriteMayUseAi(db: Db, config: EngineConfig, now: Date = new Date()): boolean {
  if (!aiTaskEnabled(db, config, "rewrite")) return false;
  return getAiSettings(db, config).dailyCalls - aiUsage(db, now).calls > DESCRIBE_CALL_RESERVE;
}
