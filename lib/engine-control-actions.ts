"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { engineCommand, EngineUnavailableError } from "@/lib/engine-control";

// Every action re-checks the admin role on the server (inside engineCommand → requireAdmin).

const PATH = "/admin/engine";

function text(formData: FormData, name: string, max = 500): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const TABS = new Set(["overview", "console", "growth", "decisions", "sources", "agents", "coverage", "costs", "log"]);

/** Panel URL with a notice/error that keeps the tab the form was submitted from (hidden "tab" field). */
function back(formData: FormData, key: "notice" | "error", message: string): string {
  const tab = text(formData, "tab", 20);
  const query = new URLSearchParams({ [key]: message });
  if (TABS.has(tab) && tab !== "overview") query.set("tab", tab);
  const sources = text(formData, "sources", 30);
  if (/^[a-z_]+$/.test(sources)) query.set("sources", sources);
  return `${PATH}?${query.toString()}`;
}

async function run(formData: FormData, path: string, body: Record<string, unknown>, notice: string): Promise<never> {
  let target = back(formData, "notice", notice);
  try {
    await engineCommand(path, body);
  } catch (error) {
    if (!(error instanceof EngineUnavailableError)) throw error;
    target = back(formData, "error", error.message.slice(0, 200));
  }
  revalidatePath(PATH);
  redirect(target);
}

export async function engineKillAction(formData: FormData) {
  const active = text(formData, "active") === "1";
  await run(formData, "/api/kill", { active, reason: text(formData, "reason", 300) || undefined }, active ? "Wyłącznik awaryjny włączony." : "Silnik wznowiony.");
}

export async function engineAgentAction(formData: FormData) {
  const name = text(formData, "agent", 40);
  const action = text(formData, "action", 10) === "resume" ? "resume" : "pause";
  if (!/^[a-z]+$/.test(name)) redirect(back(formData, "error", "Nieprawidłowy agent."));
  await run(formData, `/api/agents/${name}/${action}`, { reason: text(formData, "reason", 300) || "Wstrzymane z panelu" }, `Agent ${name}: ${action === "pause" ? "wstrzymany" : "wznowiony"}.`);
}

async function resolveDecision(formData: FormData, resolution: "approved" | "rejected") {
  const id = Number(text(formData, "id", 12));
  if (!Number.isSafeInteger(id) || id <= 0) redirect(back(formData, "error", "Nieprawidłowa decyzja."));
  const rules = formData.getAll("rules").filter((value): value is string => typeof value === "string");
  await run(formData, `/api/decisions/${id}`, { resolution, note: text(formData, "note", 2000) || undefined, ...(rules.length ? { rules } : {}) }, resolution === "approved" ? "Decyzja zatwierdzona." : "Decyzja odrzucona.");
}

// One action per button: the outcome never depends on the submitter's name/value being forwarded.
export async function engineApproveDecisionAction(formData: FormData) {
  await resolveDecision(formData, "approved");
}

export async function engineRejectDecisionAction(formData: FormData) {
  await resolveDecision(formData, "rejected");
}

/** Generic entry point kept for non-JS posts; a missing or unknown resolution is an error, never a rejection. */
export async function engineDecisionAction(formData: FormData) {
  const value = text(formData, "resolution", 10);
  if (value !== "approved" && value !== "rejected") redirect(back(formData, "error", "Nie rozpoznano decyzji — nic nie zapisano."));
  await resolveDecision(formData, value);
}

export async function engineSourceAction(formData: FormData) {
  const id = Number(text(formData, "id", 12));
  const action = text(formData, "action", 20);
  if (!Number.isSafeInteger(id) || id <= 0 || !["pause", "resume", "retract", "autopublish", "recheck"].includes(action)) {
    redirect(back(formData, "error", "Nieprawidłowa operacja na źródle."));
  }
  await run(formData, `/api/sources/${id}/${action}`, { enabled: text(formData, "enabled") === "1" }, `Źródło #${id}: ${action}.`);
}

export async function engineAddSourceAction(formData: FormData) {
  const url = text(formData, "url", 2000);
  try { new URL(url); } catch { redirect(back(formData, "error", "Podaj pełny adres strony (https://…).")); }
  await run(formData, "/api/sources", { url, name: text(formData, "name", 300) || undefined, city: text(formData, "city", 120) || undefined, kind: text(formData, "kind", 40) || "organizer" }, "Źródło dodane — przejdzie weryfikację prawną.");
}

export async function engineAiAction(formData: FormData) {
  const tasks = Object.fromEntries(["extract", "categorize", "describe", "rewrite", "decide", "repair"].map(task => [task, formData.get(`task_${task}`) === "1"]));
  const dailyCalls = Number(text(formData, "dailyCalls", 12));
  const dailyTokens = Number(text(formData, "dailyTokens", 14).replace(/\s/g, ""));
  if (![dailyCalls, dailyTokens].every(value => Number.isFinite(value) && value >= 0)) redirect(back(formData, "error", "Limity AI muszą być nieujemnymi liczbami."));
  await run(formData, "/api/ai", { tasks, dailyCalls, dailyTokens }, "Ustawienia modułu AI zapisane.");
}

const GROWTH_WEIGHT_KEYS = ["demand", "popularity", "audience", "timing", "seo", "monetization", "gap"] as const;

/** Event Opportunity Score weights (0–100 each); the engine rejects an all-zero set. */
export async function engineGrowthWeightsAction(formData: FormData) {
  const weights = Object.fromEntries(GROWTH_WEIGHT_KEYS.map(key => [key, Number(text(formData, `w_${key}`, 6).replace(",", "."))]));
  if (!Object.values(weights).every(value => Number.isFinite(value) && value >= 0 && value <= 100)) redirect(back(formData, "error", "Wagi muszą być liczbami 0–100."));
  await run(formData, "/api/growth/weights", { weights }, "Wagi oceny potencjału zapisane — nowe oceny w ciągu godziny.");
}

export async function engineBudgetAction(formData: FormData) {
  const dailyPln = Number(text(formData, "dailyPln", 12).replace(",", "."));
  const monthlyPln = Number(text(formData, "monthlyPln", 12).replace(",", "."));
  await run(formData, "/api/budget", { dailyPln, monthlyPln }, "Limity budżetu zapisane.");
}
