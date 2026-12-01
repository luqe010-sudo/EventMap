// Control API used by the MapaImprez admin panel (server-side only). Bearer
// token auth; every mutating call is written to the append-only audit table.
// Owner-only powers (budget, kill switch, legal rules, decisions) live here and
// are not reachable from agent code.

import { timingSafeEqual, createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { resolveCodexBinary } from "./ai/provider.ts";
import { resolveOpencodeBinary } from "./ai/opencode-provider.ts";
import { modelForTask } from "./ai/providers.ts";
import { AI_TASK_INFO, AI_TASKS, type AiTask, aiUsage, getAiSettings, setAiSettings } from "./ai/settings.ts";
import { costSummary, setLimits } from "./budget.ts";
import { type EngineConfig, describeConfig } from "./config.ts";
import { jobSubject, readBeats, readConsole } from "./console.ts";
import { type Db, json, nowIso } from "./db.ts";
import { LEGAL_RULES, LEGAL_RULES_VERSION } from "./legal/policy.ts";
import { enqueue, queueStats } from "./queue.ts";
import { AGENTS } from "./runtime.ts";
import { getSource, registerSource, sourceCounts, updateSource } from "./sources.ts";
import { applySourceDecision, closeDecision, isAiResolver } from "./decisions.ts";
import { setOwnerPolicy } from "./owner-policy.ts";
import { setEventWeights } from "./growth.ts";
import { growthPayload } from "./growth-report.ts";
import { audit, decisionTier, getMeta, killState, latestResolution, listAgents, listDecisions, metricsForDay, openDecisionCounts, recall, requestDecision, setMeta, warsawDay } from "./store.ts";

export { jobSubject };

export type ControlRequest = { method: string; path: string; query: URLSearchParams; body: Record<string, unknown>; actor: string };
export type ControlResponse = { status: number; body: unknown };

function tokenMatches(expected: string, header: string | undefined): boolean {
  if (!header?.startsWith("Bearer ")) return false;
  const a = createHash("sha256").update(header.slice(7)).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

function str(value: unknown, max = 500): string | null {
  return typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null;
}

export function statusPayload(db: Db, config: EngineConfig) {
  const day = warsawDay();
  const agents = listAgents(db);
  const queue = queueStats(db);
  return {
    generatedAt: nowIso(),
    config: describeConfig(config),
    kill: killState(db, config.killFile),
    agents: AGENTS.map(definition => {
      const row = agents.find(agent => agent.name === definition.name);
      return {
        name: definition.name, title: definition.title, description: definition.description, role: definition.role,
        paused: row?.paused === 1, pausedReason: row?.paused_reason ?? null, lastHeartbeat: row?.last_heartbeat ?? null,
        lastRunAt: row?.last_run_at ?? null, lastError: row?.last_error ?? null, runsOk: row?.runs_ok ?? 0, runsFailed: row?.runs_failed ?? 0,
        queued: queue.find(item => item.agent === definition.name && item.status === "queued")?.count ?? 0,
        running: queue.find(item => item.agent === definition.name && item.status === "running")?.count ?? 0,
        dead: queue.find(item => item.agent === definition.name && item.status === "dead")?.count ?? 0
      };
    }),
    today: metricsForDay(db, day),
    yesterday: metricsForDay(db, warsawDay(new Date(Date.now() - 86400_000))),
    sources: sourceCounts(db),
    candidates: Object.fromEntries((db.prepare("SELECT status, COUNT(*) AS n FROM candidates GROUP BY status").all() as Array<{ status: string; n: number }>).map(row => [row.status, row.n])),
    openDecisions: (db.prepare("SELECT COUNT(*) AS n FROM decisions WHERE status = 'open'").get() as { n: number }).n,
    openDecisionsByTier: openDecisionCounts(db),
    openIncidents: (db.prepare("SELECT COUNT(*) AS n FROM incidents WHERE status = 'open'").get() as { n: number }).n,
    costs: costSummary(db, config),
    legalRules: { version: LEGAL_RULES_VERSION, rules: LEGAL_RULES, approved: json<{ approved: string[]; version: string } | null>(getMeta(db, "legal_rules"), null) },
    lastBackup: recall(db, "maintenance", "last_backup", null),
    ai: aiStatus(db, config)
  };
}

type LiveJobRow = {
  id: number; type: string; agent: string; payload: string; status: string; attempts: number;
  updated_at: string; finished_at: string | null; last_error: string | null;
};

/** Live view for the admin panel: jobs running now and the most recently finished ones. */
export function livePayload(db: Db, now: Date = new Date()) {
  const nowText = nowIso(now);
  const map = (row: LiveJobRow) => ({
    id: row.id, type: row.type, agent: row.agent, status: row.status, attempts: row.attempts, subject: jobSubject(db, row.payload)
  });
  const running = (db.prepare("SELECT id, type, agent, payload, status, attempts, updated_at, finished_at, last_error FROM jobs WHERE status = 'running' ORDER BY updated_at ASC, id ASC LIMIT 60").all() as LiveJobRow[])
    .map(row => ({ ...map(row), startedAt: row.updated_at }));
  const recent = (db.prepare("SELECT id, type, agent, payload, status, attempts, updated_at, finished_at, last_error FROM jobs WHERE status IN ('done','dead') AND finished_at IS NOT NULL ORDER BY finished_at DESC, id DESC LIMIT 40").all() as LiveJobRow[])
    .map(row => ({ ...map(row), finishedAt: row.finished_at as string, error: row.status === "dead" ? row.last_error?.slice(0, 200) ?? null : null }));
  const queued = db.prepare("SELECT COUNT(*) AS n, SUM(run_after <= ?) AS due FROM jobs WHERE status = 'queued'").get(nowText) as { n: number; due: number | null };
  const lastHour = db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE status = 'done' AND finished_at >= ?").get(nowIso(new Date(now.getTime() - 3600_000))) as { n: number };
  return { generatedAt: nowText, running, recent, queued: { total: queued.n, due: queued.due ?? 0 }, doneLastHour: lastHour.n };
}

/**
 * Live console for the admin panel: new entries after the cursor plus a pulse (what runs now,
 * queue, kill switch, runtime heartbeats), so the panel can tell "working", "waiting" and "stopped" apart.
 */
export function consolePayload(db: Db, config: EngineConfig, after: number | null, limit = 300, now: Date = new Date()) {
  const { entries, more } = readConsole(db, after, limit);
  const live = livePayload(db, now);
  const cursor = entries.length ? entries[entries.length - 1].id : after ?? 0;
  return {
    generatedAt: live.generatedAt, entries, cursor, more,
    running: live.running, queued: live.queued, doneLastHour: live.doneLastHour,
    kill: killState(db, config.killFile), beats: readBeats(db)
  };
}

export function aiStatus(db: Db, config: EngineConfig) {
  const binary = config.aiProvider === "codex" ? resolveCodexBinary(config) : config.aiProvider === "opencode" ? resolveOpencodeBinary(config) : null;
  const unavailableReason = config.aiProvider === "off" ? "ENGINE_AI_PROVIDER=off"
    : config.aiProvider === "codex" && !binary ? "Nie znaleziono Codex CLI"
    : config.aiProvider === "opencode" && !binary ? "Nie znaleziono opencode CLI" : null;
  return {
    provider: config.aiProvider,
    available: unavailableReason === null,
    unavailableReason,
    model: config.aiModel,
    fallback: config.aiFallbackProvider !== "off" && config.aiProvider !== config.aiFallbackProvider ? { provider: config.aiFallbackProvider, model: config.aiFallbackModel } : null,
    taskModels: Object.fromEntries(AI_TASKS.map(task => [task, modelForTask(config, task)])),
    repairModel: modelForTask(config, "repair"),
    repairRepo: Boolean(config.aiRepairRepo),
    settings: getAiSettings(db, config),
    ceilings: { dailyCalls: config.aiMaxDailyCalls, dailyTokens: config.aiMaxDailyTokens },
    usage: aiUsage(db),
    tasks: AI_TASK_INFO,
    pending: Object.fromEntries((db.prepare("SELECT status, COUNT(*) AS n FROM candidates WHERE status IN ('ai_category_pending','ai_text_pending','ai_rewrite_pending') GROUP BY status").all() as Array<{ status: string; n: number }>).map(row => [row.status, row.n])),
    aiSources: (db.prepare("SELECT COUNT(*) AS n FROM sources WHERE integration_type = 'ai_html'").get() as { n: number }).n
  };
}

export function handleControl(db: Db, config: EngineConfig, request: ControlRequest): ControlResponse {
  const { method, path, query, body, actor } = request;
  const parts = path.split("/").filter(Boolean); // ["api", ...]
  if (parts[0] !== "api") return { status: 404, body: { error: "not_found" } };
  const route = `${method} /${parts.slice(1).join("/")}`;

  if (route === "GET /status") return { status: 200, body: statusPayload(db, config) };
  if (route === "GET /live") return { status: 200, body: livePayload(db) };
  if (route === "GET /console") {
    const afterText = request.query.get("after");
    const after = afterText !== null && /^\d+$/.test(afterText) ? Number(afterText) : null;
    const limit = Number(request.query.get("limit") ?? "300");
    return { status: 200, body: consolePayload(db, config, after, Number.isFinite(limit) ? limit : 300) };
  }
  if (route === "GET /growth") return { status: 200, body: growthPayload(db, config) };
  if (route === "POST /growth/weights") {
    try {
      const weights = setEventWeights(db, (body.weights && typeof body.weights === "object" ? body.weights : {}) as Record<string, number>);
      audit(db, actor, "growth.weights", { weights });
      return { status: 200, body: { weights } };
    } catch (error) { return { status: 400, body: { error: error instanceof Error ? error.message : "invalid" } }; }
  }

  if (route === "GET /sources") {
    const status = str(query.get("status"), 40);
    const limit = Math.min(500, Number(query.get("limit") ?? 100) || 100);
    const rows = status
      ? db.prepare("SELECT id, url, domain, name, kind, integration_type, feed_url, status, legal_rule, legal_basis, voivodeship, city, last_success_at, consecutive_failures, last_error, events_found_total, events_published_total, autopublish, discovered_via FROM sources WHERE status = ? ORDER BY priority, id LIMIT ?").all(status, limit)
      : db.prepare("SELECT id, url, domain, name, kind, integration_type, feed_url, status, legal_rule, legal_basis, voivodeship, city, last_success_at, consecutive_failures, last_error, events_found_total, events_published_total, autopublish, discovered_via FROM sources ORDER BY updated_at DESC LIMIT ?").all(limit);
    return { status: 200, body: { sources: rows } };
  }

  if (route === "POST /sources") {
    const url = str(body.url, 2000);
    if (!url) return { status: 400, body: { error: "url_required" } };
    const result = registerSource(db, { url, name: str(body.name, 300), kind: str(body.kind, 40) ?? "organizer", city: str(body.city, 120), voivodeship: str(body.voivodeship, 60), discoveredVia: `owner:${actor}`, priority: 30 });
    if (!result) return { status: 400, body: { error: "invalid_url" } };
    audit(db, actor, "source.add", { url, id: result.id });
    return { status: 201, body: result };
  }

  const sourceMatch = /^POST \/sources\/(\d+)\/(pause|resume|retract|autopublish|recheck)$/.exec(route);
  if (sourceMatch) {
    const id = Number(sourceMatch[1]);
    const source = getSource(db, id);
    if (!source) return { status: 404, body: { error: "source_not_found" } };
    const action = sourceMatch[2];
    if (action === "pause") updateSource(db, id, { status: "paused" });
    if (action === "resume") updateSource(db, id, { status: source.integration_type !== "unknown" && source.feed_url ? "active" : "discovered", consecutive_failures: 0 });
    if (action === "recheck") {
      // An earlier owner verdict would decide the review again, so the owner gets a fresh decision instead.
      const previous = latestResolution(db, "source_approval", "source", String(id));
      if (previous) {
        updateSource(db, id, { status: "needs_owner" });
        requestDecision(db, "source_approval", "source", String(id), `Ponowna decyzja: ${source.domain} (poprzednio${isAiResolver(previous.resolved_by) ? " AI" : ""}: ${previous.status === "approved" ? "zatwierdzone" : "odrzucone"})`,
          { ...json<Record<string, unknown>>(previous.details, {}), url: source.url, previousResolution: previous.status, previousBy: previous.resolved_by, previousNote: previous.resolution_note, previousAt: previous.resolved_at });
      } else {
        updateSource(db, id, { status: "legal_review" });
        enqueue(db, "legal", "legal.review", { sourceId: id }, { dedupeKey: `legal:${id}` });
      }
    }
    if (action === "autopublish") updateSource(db, id, { autopublish: body.enabled === true ? 1 : 0 });
    if (action === "retract") {
      updateSource(db, id, { status: "retracted" });
      enqueue(db, "publisher", "publish.retract_source", { sourceId: id, actor }, { dedupeKey: `retract:${id}`, priority: 5 });
    }
    audit(db, actor, `source.${action}`, { id, domain: source.domain, enabled: body.enabled });
    return { status: 200, body: { ok: true } };
  }

  if (route === "GET /decisions") {
    const status = (str(query.get("status"), 20) ?? "open") as "open" | "approved" | "rejected" | "all" | "ai";
    return { status: 200, body: { decisions: listDecisions(db, status, 300).map(decision => ({ ...decision, tier: decisionTier(decision.kind), details: json(decision.details, {}) })) } };
  }

  const decisionMatch = /^POST \/decisions\/(\d+)$/.exec(route);
  if (decisionMatch) {
    const id = Number(decisionMatch[1]);
    const resolution = body.resolution === "approved" ? "approved" : body.resolution === "rejected" ? "rejected" : null;
    if (!resolution) return { status: 400, body: { error: "resolution_required" } };
    const decision = db.prepare("SELECT * FROM decisions WHERE id = ? AND status = 'open'").get(id) as { id: number; kind: string; subject_id: string; details: string } | undefined;
    if (!decision) return { status: 404, body: { error: "decision_not_open" } };
    const note = str(body.note, 2000);
    if (!closeDecision(db, id, resolution, actor, note)) return { status: 404, body: { error: "decision_not_open" } };
    audit(db, actor, "decision.resolve", { id, kind: decision.kind, subject: decision.subject_id, resolution, note });
    // Follow-up effects of the owner's decision.
    if (decision.kind === "source_approval") applySourceDecision(db, Number(decision.subject_id), resolution, actor, note);
    if (decision.kind === "code_repair" && resolution === "approved") {
      // The owner's approval is the consent for one sandboxed repair attempt (the repair task must also be enabled).
      const details = json<{ fixtureRawItemId?: number | null }>(decision.details, {});
      enqueue(db, "ai", "ai.repair", { sourceId: Number(decision.subject_id), fixtureRawItemId: details.fixtureRawItemId ?? null, decisionId: id }, { dedupeKey: `ai:repair:${decision.subject_id}`, priority: 70, maxAttempts: 2 });
    }
    if (decision.kind === "owner_policy" && (decision.subject_id === "html_l5" || decision.subject_id === "html_autopublish")) {
      setOwnerPolicy(db, decision.subject_id, resolution === "approved");
      // L5 sources that waited for this channel get a fresh integration attempt.
      if (decision.subject_id === "html_l5" && resolution === "approved") enqueue(db, "integration", "integration.reprocess", { reason: "html_l5" }, { dedupeKey: "reprocess:html_l5", priority: 30 });
    }
    if (decision.kind === "legal_ruleset") {
      const requested = Array.isArray(body.rules) ? (body.rules as unknown[]).map(String).filter(rule => rule in LEGAL_RULES) : Object.keys(LEGAL_RULES);
      setMeta(db, "legal_rules", JSON.stringify({ version: LEGAL_RULES_VERSION, approved: resolution === "approved" ? requested : [], by: actor, at: nowIso() }));
      if (resolution === "approved") enqueue(db, "legal", "legal.recheck_due", {}, { dedupeKey: "legal.recheck_due:manual", priority: 10 });
    }
    return { status: 200, body: { ok: true } };
  }

  const agentMatch = /^POST \/agents\/([a-z]+)\/(pause|resume)$/.exec(route);
  if (agentMatch) {
    const name = agentMatch[1];
    if (!AGENTS.some(agent => agent.name === name)) return { status: 404, body: { error: "agent_not_found" } };
    const paused = agentMatch[2] === "pause";
    db.prepare("UPDATE agents SET paused = ?, paused_reason = ?, paused_by = ? WHERE name = ?").run(paused ? 1 : 0, paused ? str(body.reason, 300) : null, paused ? actor : null, name);
    audit(db, actor, `agent.${agentMatch[2]}`, { name, reason: body.reason });
    return { status: 200, body: { ok: true } };
  }

  if (route === "POST /kill") {
    const active = body.active === true;
    setMeta(db, "kill_switch", JSON.stringify({ active, reason: active ? str(body.reason, 300) ?? "Wyłącznik awaryjny" : null, since: active ? nowIso() : null }));
    audit(db, actor, active ? "kill.on" : "kill.off", { reason: body.reason });
    return { status: 200, body: { kill: killState(db, config.killFile) } };
  }

  if (route === "POST /ai") {
    const requested = (body.tasks && typeof body.tasks === "object" ? body.tasks : {}) as Record<string, unknown>;
    const tasks: Partial<Record<AiTask, boolean>> = {};
    for (const task of AI_TASKS) tasks[task] = requested[task] === true;
    try {
      const settings = setAiSettings(db, config, actor, { tasks, dailyCalls: Number(body.dailyCalls), dailyTokens: Number(body.dailyTokens) });
      return { status: 200, body: { settings } };
    } catch (error) { return { status: 400, body: { error: error instanceof Error ? error.message : "invalid" } }; }
  }

  if (route === "POST /budget") {
    try {
      const limits = setLimits(db, config, actor, Number(body.dailyPln), Number(body.monthlyPln));
      return { status: 200, body: { limits } };
    } catch (error) { return { status: 400, body: { error: error instanceof Error ? error.message : "invalid" } }; }
  }

  if (route === "GET /activity") {
    const level = str(query.get("level"), 10);
    const rows = level
      ? db.prepare("SELECT * FROM activity WHERE level = ? ORDER BY id DESC LIMIT 200").all(level)
      : db.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 200").all();
    return { status: 200, body: { activity: rows } };
  }
  if (route === "GET /incidents") return { status: 200, body: { incidents: db.prepare("SELECT * FROM incidents ORDER BY status = 'open' DESC, id DESC LIMIT 200").all() } };
  if (route === "GET /coverage") {
    const row = db.prepare("SELECT computed_at, data FROM coverage ORDER BY id DESC LIMIT 1").get() as { computed_at: string; data: string } | undefined;
    const regionSources = db.prepare("SELECT voivodeship, status, COUNT(*) AS n FROM sources GROUP BY voivodeship, status").all();
    return { status: 200, body: { computedAt: row?.computed_at ?? null, coverage: json(row?.data, null), sources: regionSources } };
  }
  if (route === "GET /reports") return { status: 200, body: { reports: db.prepare("SELECT day, markdown, created_at FROM reports ORDER BY day DESC LIMIT 30").all() } };
  if (route === "GET /audit") return { status: 200, body: { audit: db.prepare("SELECT * FROM audit ORDER BY id DESC LIMIT 200").all() } };
  return { status: 404, body: { error: "not_found" } };
}

async function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (request.method === "GET") return {};
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > 100_000) throw new Error("body_too_large");
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return {};
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

export function startControlServer(db: Db, config: EngineConfig, options: { healthOnly?: boolean; port?: number; host?: string } = {}): Server {
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
      response.end(JSON.stringify(body));
    };
    try {
      const url = new URL(request.url ?? "/", "http://engine.local");
      if (url.pathname === "/healthz") {
        // Minimal, unauthenticated liveness for Docker/uptime checks. No internal details.
        const heartbeat = db.prepare("SELECT MAX(last_heartbeat) AS at FROM agents").get() as { at: string | null };
        const fresh = heartbeat.at ? Date.now() - Date.parse(heartbeat.at) < 120_000 : false;
        return send(fresh || config.role === "control" ? 200 : 503, { ok: fresh || config.role === "control" });
      }
      if (options.healthOnly) return send(404, { error: "not_found" });
      if (!config.controlToken) return send(503, { error: "control_token_not_configured" });
      if (!tokenMatches(config.controlToken, request.headers.authorization)) return send(401, { error: "unauthorized" });
      const actor = str(request.headers["x-engine-actor"] as string | undefined, 200) ?? "panel";
      const body = await readBody(request);
      const result = handleControl(db, config, { method: request.method ?? "GET", path: url.pathname, query: url.searchParams, body, actor });
      return send(result.status, result.body);
    } catch (error) {
      return send(400, { error: error instanceof Error ? error.message.slice(0, 200) : "bad_request" });
    }
  });
  server.listen(options.port ?? config.controlPort, options.host ?? config.controlHost);
  return server;
}
