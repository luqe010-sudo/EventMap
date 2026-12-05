// Runtime configuration. Everything comes from environment variables so the same
// image runs as development, staging and production. Secrets are never logged.

export type EngineEnv = "development" | "staging" | "production";
export type EngineRole = "all" | "worker" | "publisher" | "control";
export type PublishMode = "off" | "dry_run" | "pending_review" | "publish";
export type AiProviderName = "off" | "codex" | "ollama" | "openai" | "opencode";

export type EngineConfig = {
  env: EngineEnv;
  role: EngineRole;
  dbPath: string;
  backupDir: string;
  dataDir: string;
  controlPort: number;
  controlHost: string;
  controlToken: string | null;
  userAgent: string;
  supabaseUrl: string | null;
  supabasePublishableKey: string | null;
  supabaseServiceKey: string | null;
  publishMode: PublishMode;
  autoPublishMinScore: number;
  /**
   * Kickstart (owner request 2026-11-30): an event at or above this score goes live even when its source
   * has no autopublish yet — the event's own score decides. 0 = off. Owner switch-offs and the HTML/AI
   * event guards still apply.
   */
  eventAutopublishMinScore: number;
  /** Sources without integration re-tried per integration.reprocess run (every 30 min). */
  reprocessBatch: number;
  /** Max new events written to Supabase per Warsaw day (Etap 6 raises this step by step). */
  publishDailyCap: number;
  /**
   * Owner request 2026-12-03: a NEW event is published only if it ends at least this many days from
   * now (Google needs time to index its page), unless a city listing it appears on is already in
   * Google (Search Console impressions). 0 = off. Updates of published events are never held back.
   * Default 2 measured on GSC 2026-12-03: events ending < 2 days after publication got an impression
   * in 6–15% of cases (≈0.05 clicks each); from 2 days on ≈45–50% and ≈0.3 clicks each.
   */
  publishMinLeadDays: number;
  /**
   * Publication tiers (owner 2026-12-03, engine/src/tiers.ts): A high potential goes first and live straight
   * after verification, B local is published as before, C (no confirmed date, little information) is held.
   */
  tiers: { enabled: boolean; aMinOpportunity: number; cMinCompleteness: number; aAutopublish: boolean };
  /** Service-account JSON key for Search Console (read-only), mounted only into the publisher; null = no GSC data. */
  gscCredentialsFile: string | null;
  /** Search Console property, e.g. "sc-domain:mapaimprez.pl". */
  gscSite: string;
  /** Hard ceilings no API call can exceed. Budgets stored in the DB are clamped to these. */
  budgetCeilingDailyPln: number;
  budgetCeilingMonthlyPln: number;
  defaultBudgetDailyPln: number;
  defaultBudgetMonthlyPln: number;
  infraMonthlyPln: number;
  workerConcurrency: number;
  /** Per-agent slot limits overriding the default third of the pool (ENGINE_AGENT_CAPS, e.g. "integration=16,legal=6"). */
  agentCaps: Record<string, number>;
  /** Name (substring) of the VPN network interface every request must leave through; null = no requirement (VPS). */
  requireVpnInterface: string | null;
  /** Crawlee site exploration: sources per run, parallel requests across hosts, requests per site. */
  exploreBatchSize: number;
  exploreConcurrency: number;
  exploreMaxRequestsPerSite: number;
  hostMinIntervalMs: number;
  fetchTimeoutMs: number;
  fetchMaxBytes: number;
  nominatimUrl: string | null;
  nominatimMinIntervalMs: number;
  wikidataSparqlUrl: string;
  /**
   * Photos for events without their own image, searched in Openverse (owner 2026-12-05, openverse.ts).
   * off = never asked; dry_run = picks are stored in image_picks for review but never go to Supabase;
   * on = picks become the event image. Every pick is a Commons file checked through the Commons API.
   */
  openverse: { mode: "off" | "dry_run" | "on"; url: string; dailyCalls: number; backfillBatch: number };
  notifyWebhookUrl: string | null;
  notifyWebhookKind: "generic" | "ntfy" | "discord" | "slack";
  killFile: string;
  siteUrl: string;
  /**
   * AI module backend. "ollama" = local Ollama server (free, nothing leaves the computer);
   * "openai" = any OpenAI-compatible chat API (ENGINE_AI_BASE_URL + ENGINE_AI_API_KEY);
   * "opencode" = free models of OpenCode's gateway via the opencode CLI (tool-less agent, VPN only);
   * "codex" = the owner's local Codex CLI (ChatGPT login), the only one that can do repairs.
   */
  aiProvider: AiProviderName;
  aiCodexBin: string | null;
  aiOpencodeBin: string | null;
  /** HTTP providers: server address (Ollama default http://127.0.0.1:11434). */
  aiBaseUrl: string | null;
  /** HTTP providers: bearer key. Engine env only, never NEXT_PUBLIC_*. */
  aiApiKey: string | null;
  /** Context window requested from Ollama (num_ctx); also caps batch sizes for HTTP providers. */
  aiContextTokens: number;
  /** Per-task model overrides (ENGINE_AI_TASK_MODELS="categorize=qwen3:4b,extract=qwen3:8b"). */
  aiTaskModels: Partial<Record<string, string>>;
  aiModel: string;
  /**
   * Local fallback while the main backend is out of quota or unavailable (2026-12-01):
   * "ollama" = local Ollama (nothing leaves the computer), "off" = none.
   */
  aiFallbackProvider: "off" | "ollama";
  aiFallbackModel: string;
  /** Ollama address for the fallback (default http://127.0.0.1:11434). */
  aiFallbackBaseUrl: string | null;
  aiRepairModel: string;
  /** Server ceilings for the owner's AI quotas set in the panel. */
  aiMaxDailyCalls: number;
  aiMaxDailyTokens: number;
  aiTimeoutMs: number;
  /** Git checkout used for sandboxed parser repairs (Etap 7); null = repairs unavailable. */
  aiRepairRepo: string | null;
  /** Marginal PLN cost per million tokens (0 for a subscription such as Codex with ChatGPT). */
  aiPlnPerMTokens: number;
};

export const NEUTRAL_USER_AGENT = "Mozilla/5.0 (compatible)";

/**
 * robots.txt groups written for the engine's former public name are still honoured (it
 * only makes us stricter); the name is never sent anywhere.
 */
export const LEGACY_ROBOTS_TOKENS = ["MapaImprezBot"];

export function parseAgentCaps(value: string | undefined): Record<string, number> {
  const caps: Record<string, number> = {};
  for (const part of (value ?? "").split(",")) {
    const match = /^\s*([a-z_]+)\s*=\s*(\d+)\s*$/.exec(part);
    if (match) caps[match[1]] = Math.min(32, Math.max(1, Number(match[2])));
  }
  return caps;
}

const AI_TASK_NAMES = ["extract", "categorize", "describe", "decide", "repair"];

export function parseTaskModels(value: string | undefined): Partial<Record<string, string>> {
  const models: Partial<Record<string, string>> = {};
  for (const part of (value ?? "").split(",")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const task = part.slice(0, at).trim();
    const model = part.slice(at + 1).trim();
    if (!AI_TASK_NAMES.includes(task)) throw new Error(`ENGINE_AI_TASK_MODELS: unknown task "${task}"`);
    if (model) models[task] = model;
  }
  return models;
}

function num(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`Invalid numeric configuration value: ${value}`);
  return Math.min(max, Math.max(min, parsed));
}

function oneOf<T extends string>(value: string | undefined, allowed: readonly T[], fallback: T, name: string): T {
  if (!value) return fallback;
  if ((allowed as readonly string[]).includes(value)) return value as T;
  throw new Error(`${name} must be one of ${allowed.join(", ")}`);
}

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  return new URL(value).origin;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): EngineConfig {
  const engineEnv = oneOf(env.ENGINE_ENV, ["development", "staging", "production"] as const, "development", "ENGINE_ENV");
  const dataDir = env.ENGINE_DATA_DIR ?? "./engine/.data";
  // Publication defaults to "off" everywhere. Etap 4 (no auto-publication) is the
  // safe default; turning on "publish" is an explicit owner decision per environment.
  const publishMode = oneOf(env.ENGINE_PUBLISH_MODE, ["off", "dry_run", "pending_review", "publish"] as const, "off", "ENGINE_PUBLISH_MODE");
  if (publishMode === "publish" && engineEnv === "development") {
    throw new Error("ENGINE_PUBLISH_MODE=publish is not allowed in development.");
  }
  const ceilingMonthly = num(env.ENGINE_BUDGET_CEILING_MONTHLY_PLN, 300, 0, 100000);
  const ceilingDaily = num(env.ENGINE_BUDGET_CEILING_DAILY_PLN, 20, 0, 10000);
  const aiProvider = oneOf(env.ENGINE_AI_PROVIDER, ["off", "codex", "ollama", "openai", "opencode"] as const, "off", "ENGINE_AI_PROVIDER");
  if (aiProvider === "openai" && (!env.ENGINE_AI_BASE_URL?.trim() || !env.ENGINE_AI_MODEL?.trim())) {
    throw new Error("ENGINE_AI_PROVIDER=openai needs ENGINE_AI_BASE_URL and ENGINE_AI_MODEL.");
  }
  const config: EngineConfig = {
    env: engineEnv,
    role: oneOf(env.ENGINE_ROLE, ["all", "worker", "publisher", "control"] as const, "all", "ENGINE_ROLE"),
    dbPath: env.ENGINE_DB_PATH ?? `${dataDir}/engine.sqlite`,
    backupDir: env.ENGINE_BACKUP_DIR ?? `${dataDir}/backups`,
    dataDir,
    controlPort: num(env.ENGINE_CONTROL_PORT, 8787, 1, 65535),
    controlHost: env.ENGINE_CONTROL_HOST ?? "127.0.0.1",
    controlToken: env.ENGINE_CONTROL_TOKEN && env.ENGINE_CONTROL_TOKEN.length >= 32 ? env.ENGINE_CONTROL_TOKEN : null,
    // Neutral User-Agent: no bot name, domain, contact or any other trace of the owner or the site.
    userAgent: env.ENGINE_USER_AGENT ?? NEUTRAL_USER_AGENT,
    supabaseUrl: originOf(env.NEXT_PUBLIC_SUPABASE_URL ?? env.SUPABASE_URL),
    supabasePublishableKey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? null,
    supabaseServiceKey: env.EVENTMAP_SUPABASE_SERVICE_ROLE_KEY ?? env.SUPABASE_SERVICE_ROLE_KEY ?? null,
    publishMode,
    autoPublishMinScore: num(env.ENGINE_AUTOPUBLISH_MIN_SCORE, 0.85, 0, 1),
    eventAutopublishMinScore: num(env.ENGINE_EVENT_AUTOPUBLISH_MIN_SCORE, 0, 0, 1),
    reprocessBatch: num(env.ENGINE_REPROCESS_BATCH, 60, 1, 400),
    publishDailyCap: num(env.ENGINE_PUBLISH_DAILY_CAP, 100, 0, 20000),
    publishMinLeadDays: num(env.ENGINE_PUBLISH_MIN_LEAD_DAYS, 2, 0, 60),
    tiers: {
      enabled: oneOf(env.ENGINE_PUBLISH_TIERS, ["on", "off"] as const, "on", "ENGINE_PUBLISH_TIERS") === "on",
      aMinOpportunity: num(env.ENGINE_TIER_A_MIN_OPPORTUNITY, 70, 0, 100),
      cMinCompleteness: num(env.ENGINE_TIER_C_MIN_COMPLETENESS, 0.4, 0, 1),
      aAutopublish: oneOf(env.ENGINE_TIER_A_AUTOPUBLISH, ["on", "off"] as const, "on", "ENGINE_TIER_A_AUTOPUBLISH") === "on"
    },
    gscCredentialsFile: env.ENGINE_GSC_CREDENTIALS_FILE?.trim() || null,
    gscSite: env.ENGINE_GSC_SITE?.trim() || "sc-domain:mapaimprez.pl",
    budgetCeilingDailyPln: ceilingDaily,
    budgetCeilingMonthlyPln: ceilingMonthly,
    defaultBudgetDailyPln: num(env.ENGINE_BUDGET_DAILY_PLN, 0, 0, ceilingDaily),
    defaultBudgetMonthlyPln: num(env.ENGINE_BUDGET_MONTHLY_PLN, 0, 0, ceilingMonthly),
    infraMonthlyPln: num(env.ENGINE_INFRA_MONTHLY_PLN, 0, 0, 100000),
    workerConcurrency: num(env.ENGINE_WORKER_CONCURRENCY, 4, 1, 32),
    agentCaps: parseAgentCaps(env.ENGINE_AGENT_CAPS),
    requireVpnInterface: env.ENGINE_REQUIRE_VPN_INTERFACE?.trim() || null,
    exploreBatchSize: num(env.ENGINE_EXPLORE_BATCH_SIZE, 8, 1, 40),
    exploreConcurrency: num(env.ENGINE_EXPLORE_CONCURRENCY, 4, 1, 16),
    exploreMaxRequestsPerSite: num(env.ENGINE_EXPLORE_MAX_REQUESTS_PER_SITE, 18, 5, 60),
    hostMinIntervalMs: num(env.ENGINE_HOST_MIN_INTERVAL_MS, 5000, 1000, 600000),
    fetchTimeoutMs: num(env.ENGINE_FETCH_TIMEOUT_MS, 20000, 1000, 120000),
    fetchMaxBytes: num(env.ENGINE_FETCH_MAX_BYTES, 3_000_000, 10_000, 20_000_000),
    nominatimUrl: env.ENGINE_NOMINATIM_URL === "" ? null : (env.ENGINE_NOMINATIM_URL ?? "https://nominatim.openstreetmap.org"),
    // Public Nominatim policy: absolute maximum one request per second.
    nominatimMinIntervalMs: num(env.ENGINE_NOMINATIM_MIN_INTERVAL_MS, 1100, 1100, 60000),
    wikidataSparqlUrl: env.ENGINE_WIKIDATA_SPARQL_URL ?? "https://query.wikidata.org/sparql",
    openverse: {
      mode: oneOf(env.ENGINE_OPENVERSE, ["off", "dry_run", "on"] as const, "off", "ENGINE_OPENVERSE"),
      url: originOf(env.ENGINE_OPENVERSE_URL) ?? "https://api.openverse.org",
      dailyCalls: num(env.ENGINE_OPENVERSE_DAILY_CALLS, 100, 0, 5000),
      backfillBatch: num(env.ENGINE_OPENVERSE_BACKFILL_BATCH, 25, 1, 200)
    },
    notifyWebhookUrl: env.ENGINE_NOTIFY_WEBHOOK_URL || null,
    notifyWebhookKind: oneOf(env.ENGINE_NOTIFY_WEBHOOK_KIND, ["generic", "ntfy", "discord", "slack"] as const, "generic", "ENGINE_NOTIFY_WEBHOOK_KIND"),
    killFile: env.ENGINE_KILL_FILE ?? `${dataDir}/KILL`,
    siteUrl: env.NEXT_PUBLIC_SITE_URL ?? "https://mapaimprez.pl",
    aiProvider,
    aiCodexBin: env.ENGINE_AI_CODEX_BIN || null,
    aiOpencodeBin: env.ENGINE_AI_OPENCODE_BIN || null,
    aiBaseUrl: env.ENGINE_AI_BASE_URL?.trim() || null,
    aiApiKey: env.ENGINE_AI_API_KEY?.trim() || null,
    aiContextTokens: num(env.ENGINE_AI_CONTEXT_TOKENS, 12_288, 2048, 262_144),
    aiTaskModels: parseTaskModels(env.ENGINE_AI_TASK_MODELS),
    aiModel: env.ENGINE_AI_MODEL || (aiProvider === "codex" ? "gpt-reserve" : aiProvider === "ollama" ? "qwen3:4b" : aiProvider === "opencode" ? "deepseek-v4.1-flash-free" : ""),
    aiRepairModel: env.ENGINE_AI_REPAIR_MODEL || "gpt-6.2-sol",
    aiFallbackProvider: oneOf(env.ENGINE_AI_FALLBACK_PROVIDER, ["off", "ollama"] as const, "off", "ENGINE_AI_FALLBACK_PROVIDER"),
    aiFallbackModel: env.ENGINE_AI_FALLBACK_MODEL?.trim() || "qwen3:4b",
    aiFallbackBaseUrl: env.ENGINE_AI_FALLBACK_BASE_URL?.trim() || null,
    aiMaxDailyCalls: num(env.ENGINE_AI_MAX_DAILY_CALLS, 80, 0, 2000),
    aiMaxDailyTokens: num(env.ENGINE_AI_MAX_DAILY_TOKENS, 2_000_000, 0, 100_000_000),
    aiTimeoutMs: num(env.ENGINE_AI_TIMEOUT_MS, 180_000, 10_000, 1_800_000),
    aiRepairRepo: env.ENGINE_AI_REPAIR_REPO || null,
    aiPlnPerMTokens: num(env.ENGINE_AI_PLN_PER_MTOK, 0, 0, 1000)
  };
  return config;
}

/** Roles that may run a given agent. Untrusted-content agents never run next to the service key. */
export function roleRunsAgent(role: EngineRole, agentRole: "worker" | "publisher"): boolean {
  return role === "all" || role === agentRole;
}

export function describeConfig(config: EngineConfig): Record<string, unknown> {
  return {
    env: config.env,
    role: config.role,
    publishMode: config.publishMode,
    supabase: Boolean(config.supabaseUrl),
    serviceKey: Boolean(config.supabaseServiceKey),
    controlApi: Boolean(config.controlToken),
    notify: Boolean(config.notifyWebhookUrl),
    geocoder: config.nominatimUrl ? new URL(config.nominatimUrl).host : null,
    budgetCeilingMonthlyPln: config.budgetCeilingMonthlyPln,
    ai: config.aiProvider,
    vpnRequired: Boolean(config.requireVpnInterface),
    publishMinLeadDays: config.publishMinLeadDays,
    tiers: config.tiers,
    searchConsole: Boolean(config.gscCredentialsFile),
    openverse: config.openverse.mode
  };
}
