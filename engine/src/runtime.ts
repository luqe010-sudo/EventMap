// Supervisor runtime: schedules periodic jobs, dispatches queued jobs to agents
// with bounded concurrency, honours the kill switch and per-agent pauses, and
// records heartbeats. All state is in SQLite, so a restart resumes where it stopped.

import { randomUUID } from "node:crypto";
import { aiAgent } from "./agents/ai.ts";
import { contentAgent, geoAgent, publisherAgent, qualityAgent } from "./agents/pipeline.ts";
import { discoveryAgent } from "./agents/discovery.ts";
import { crawlerAgent, extractionAgent, integrationAgent } from "./agents/ingest.ts";
import { legalAgent } from "./agents/legal.ts";
import { financeAgent, growthAgent, maintenanceAgent, supervisorAgent } from "./agents/ops.ts";
import { type AgentContext, type AgentDefinition, DeferError, PermanentError, type Services } from "./agents/types.ts";
import { type EngineConfig, roleRunsAgent } from "./config.ts";
import { consoleEmit, jobSubject, type RuntimeBeat, summarizeResult, withJobScope, writeBeat } from "./console.ts";
import { type Db, nowIso } from "./db.ts";
import { looksLikeNetworkError, OFFLINE_RETRY_MS } from "./net/connectivity.ts";
import { egressGuard } from "./net/egress.ts";
import type { Fetcher } from "./net/fetcher.ts";
import { claim, complete, defer, enqueue, extendLease, fail, type Job, requeueExpired } from "./queue.ts";
import { ensureAgent, heartbeat, isAgentPaused, killState, log, recordAgentRun } from "./store.ts";

export const AGENTS: AgentDefinition[] = [
  supervisorAgent, discoveryAgent, legalAgent, integrationAgent, crawlerAgent, extractionAgent,
  geoAgent, qualityAgent, contentAgent, publisherAgent, maintenanceAgent, growthAgent, financeAgent, aiAgent
];

export function agentForJob(type: string): AgentDefinition | null {
  return AGENTS.find(agent => type in agent.handlers) ?? null;
}

export function registerAgents(db: Db): void {
  for (const agent of AGENTS) {
    ensureAgent(db, agent.name);
    for (const schedule of agent.schedules ?? []) {
      db.prepare("INSERT INTO schedules (job_type, agent, every_ms) VALUES (?, ?, ?) ON CONFLICT(job_type) DO UPDATE SET every_ms = excluded.every_ms, agent = excluded.agent")
        .run(schedule.jobType, agent.name, schedule.everyMs);
    }
  }
}

/**
 * Most worker slots one agent may hold at once: a third of them (at least 2, never above the total),
 * so two slow agents (integration, geo with 1 req/s Nominatim) still leave room for discovery and crawling.
 */
export function agentConcurrencyCap(workerConcurrency: number): number {
  return Math.min(workerConcurrency, Math.max(2, Math.ceil(workerConcurrency / 3)));
}

/** Slots always left for other agents when one agent runs above the default cap (ENGINE_AGENT_CAPS). */
export const RESERVED_SLOTS = 4;

/**
 * May this agent take one more slot? Up to the default cap as before; above it (owner-raised cap)
 * only while at least RESERVED_SLOTS stay free, so publishing, crawling and discovery never wait.
 */
export function agentMayClaim(agent: string, runningForAgent: number, runningTotal: number, config: Pick<EngineConfig, "workerConcurrency" | "agentCaps">): boolean {
  const base = agentConcurrencyCap(config.workerConcurrency);
  const cap = Math.min(config.workerConcurrency, config.agentCaps[agent] ?? base);
  if (runningForAgent >= cap) return false;
  if (runningForAgent < base) return true;
  return config.workerConcurrency - runningTotal > RESERVED_SLOTS;
}

export type Runtime = { tick(): Promise<void>; start(): void; stop(): Promise<void>; runJob(job: Job): Promise<void>; idle(): Promise<void> };

const WAKE_GAP_MS = 2 * 60_000;
/** How often a runtime process writes its heartbeat for the live console. */
export const BEAT_EVERY_MS = 5_000;
const WAKE_HOLD_MS = 60_000;

export function createRuntime(db: Db, config: EngineConfig, fetcher: Fetcher, services: Services, options: { now?: () => Date } = {}): Runtime {
  const now = options.now ?? (() => new Date());
  const workerId = `${config.role}-${randomUUID().slice(0, 8)}`;
  const mine = AGENTS.filter(agent => roleRunsAgent(config.role, agent.role));
  const running = new Set<Promise<void>>();
  // Fairness: one slow agent (e.g. integration with 5 s per-host spacing) must not hold every worker
  // slot while discovery, crawling and publishing wait behind it.
  const runningByAgent = new Map<string, number>();
  let timer: NodeJS.Timeout | null = null;
  let stopping = false;
  let lastHeartbeat = 0;
  let lastVpnWarning = 0;
  let lastBeat = 0;
  let waking = false;
  const vpnUp = egressGuard(config.requireVpnInterface);
  registerAgents(db);

  function context(agent: AgentDefinition): AgentContext {
    return {
      db, config, fetcher, services, agent: agent.name, now,
      log: (level, message, data) => log(db, level, agent.name, message, data),
      enqueue: (type, payload = {}, enqueueOptions = {}) => {
        const target = agentForJob(type);
        if (!target) throw new Error(`Nieznany typ zadania: ${type}`);
        return enqueue(db, target.name, type, payload, enqueueOptions);
      }
    };
  }

  function schedule(): void {
    const rows = db.prepare("SELECT job_type, agent, every_ms, last_enqueued_at FROM schedules WHERE enabled = 1").all() as Array<{ job_type: string; agent: string; every_ms: number; last_enqueued_at: string | null }>;
    const current = now();
    for (const row of rows) {
      const agent = mine.find(item => item.name === row.agent);
      if (!agent || isAgentPaused(db, agent.name)) continue;
      if (row.last_enqueued_at && current.getTime() - Date.parse(row.last_enqueued_at) < row.every_ms) continue;
      const payload = agent.schedules?.find(item => item.jobType === row.job_type)?.payload ?? {};
      enqueue(db, agent.name, row.job_type, payload, { dedupeKey: `sched:${row.job_type}`, priority: 20 });
      db.prepare("UPDATE schedules SET last_enqueued_at = ? WHERE job_type = ?").run(nowIso(current), row.job_type);
    }
  }

  async function runJob(job: Job): Promise<void> {
    const agent = AGENTS.find(item => item.name === job.agent);
    const handler = agent?.handlers[job.type];
    if (!agent || !handler) { fail(db, job, `Brak obsługi zadania ${job.type}`, now(), false); return; }
    const leaseMs = agent.leaseMs ?? 10 * 60_000;
    const keepAlive = setInterval(() => extendLease(db, job.id, leaseMs), Math.min(60_000, leaseMs / 2));
    const started = Date.now();
    const tag = { agent: agent.name, jobId: job.id, jobType: job.type };
    let subject: string | null = null;
    try { subject = jobSubject(db, JSON.stringify(job.payload ?? {})); } catch { subject = null; }
    consoleEmit(db, { ...tag, kind: "start", level: "info", subject, text: job.attempts > 1 ? `próba ${job.attempts}` : "" });
    try {
      const result = await withJobScope(tag, () => handler(job, context(agent)));
      complete(db, job.id, result);
      recordAgentRun(db, agent.name, true);
      consoleEmit(db, { ...tag, kind: "done", level: "ok", subject, text: summarizeResult(result), ms: Date.now() - started });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const offline = !(error instanceof DeferError) && !(error instanceof PermanentError) && looksLikeNetworkError(message)
        && services.networkUp !== undefined && !(await services.networkUp());
      if (offline) {
        // This computer is offline (e.g. just woke from sleep): retry later without using up an attempt.
        defer(db, job.id, OFFLINE_RETRY_MS, `Brak internetu: ${message}`);
        recordAgentRun(db, agent.name, true);
        consoleEmit(db, { ...tag, kind: "defer", level: "warn", subject, text: `Brak internetu — ponowię za ${Math.round(OFFLINE_RETRY_MS / 60_000)} min: ${message}`, ms: Date.now() - started });
      } else if (error instanceof DeferError) {
        defer(db, job.id, error.delayMs, message);
        recordAgentRun(db, agent.name, true);
        log(db, "info", agent.name, `Odłożono ${job.type}: ${message}`, undefined, { console: false });
        consoleEmit(db, { ...tag, kind: "defer", level: "info", subject, text: message, ms: Date.now() - started });
      } else {
        const status = fail(db, job, message, now(), !(error instanceof PermanentError));
        recordAgentRun(db, agent.name, false, message);
        log(db, status === "dead" ? "error" : "warn", agent.name, `${job.type} #${job.id} (${status}): ${message}`, undefined, { console: false });
        consoleEmit(db, { ...tag, kind: status === "dead" ? "fail" : "retry", level: status === "dead" ? "error" : "warn", subject, text: message, ms: Date.now() - started });
      }
    } finally {
      clearInterval(keepAlive);
    }
  }

  /** Heartbeat for the live console: the panel shows "working / idle / stopped" from it. */
  function beat(state: RuntimeBeat["state"], force = false): void {
    if (!force && Date.now() - lastBeat < BEAT_EVERY_MS) return;
    lastBeat = Date.now();
    writeBeat(db, { at: nowIso(), role: config.role, workerId, running: running.size, capacity: config.workerConcurrency, state });
  }

  async function tick(): Promise<void> {
    if (stopping) return;
    const kill = killState(db, config.killFile);
    if (Date.now() - lastHeartbeat > 30_000) {
      lastHeartbeat = Date.now();
      for (const agent of mine) heartbeat(db, agent.name);
      requeueExpired(db, now());
    }
    if (kill.active) { beat("kill"); return; }
    // On the owner's computer: no VPN => no work at all (every job may touch the network).
    if (vpnUp && !vpnUp()) {
      beat("vpn");
      if (Date.now() - lastVpnWarning > 10 * 60_000) {
        lastVpnWarning = Date.now();
        log(db, "warn", "supervisor", `Wstrzymano pracę: wymagany VPN (${config.requireVpnInterface}) nie działa.`);
      }
      return;
    }
    schedule();
    while (running.size < config.workerConcurrency) {
      const active = mine.filter(agent => !isAgentPaused(db, agent.name) && agentMayClaim(agent.name, runningByAgent.get(agent.name) ?? 0, running.size, config)).map(agent => agent.name);
      const job = claim(db, active, workerId, 10 * 60_000, now());
      if (!job) break;
      runningByAgent.set(job.agent, (runningByAgent.get(job.agent) ?? 0) + 1);
      const task = runJob(job).finally(() => {
        running.delete(task);
        runningByAgent.set(job.agent, Math.max(0, (runningByAgent.get(job.agent) ?? 1) - 1));
      });
      running.add(task);
    }
    beat(running.size ? "working" : "idle");
  }

  return {
    tick,
    runJob,
    async idle() { while (running.size) await Promise.allSettled([...running]); },
    start() {
      log(db, "info", "supervisor", `Start ${workerId} (rola ${config.role}, agenci: ${mine.map(agent => agent.name).join(", ")})`);
      let lastSecond = Date.now();
      let holdUntil = 0;
      beat("idle", true);
      timer = setInterval(() => {
        const current = Date.now();
        // A long gap between one-second beats means the computer slept; Wi-Fi and DNS need a moment.
        if (current - lastSecond > WAKE_GAP_MS) {
          holdUntil = current + WAKE_HOLD_MS;
          log(db, "info", "supervisor", `Wznowienie po ${Math.round((current - lastSecond) / 60_000)} min przerwy (uśpienie komputera?) — start pracy za ${WAKE_HOLD_MS / 1000} s.`);
        }
        lastSecond = current;
        if (current < holdUntil) { waking = true; beat("waking"); return; }
        if (waking) { waking = false; beat("idle", true); }
        tick().catch(error => log(db, "error", "supervisor", `tick: ${error instanceof Error ? error.message : String(error)}`));
      }, 1000);
    },
    async stop() {
      stopping = true;
      if (timer) clearInterval(timer);
      const deadline = Date.now() + 30_000;
      while (running.size && Date.now() < deadline) await Promise.race([Promise.allSettled([...running]), new Promise(done => setTimeout(done, 1000))]);
      log(db, "info", "supervisor", `Stop ${workerId}; przerwane zadania wrócą do kolejki po wygaśnięciu dzierżawy.`);
      beat("stopped", true);
    }
  };
}
