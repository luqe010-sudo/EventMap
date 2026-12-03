// Supervisor housekeeping, Maintenance, Growth and Financial Controller agents.

import { readdirSync, rmSync } from "node:fs";
import path from "node:path";
import { costSummary } from "../budget.ts";
import { backupTo, nowIso } from "../db.ts";
import { pruneJobs, queueStats, requeueExpired } from "../queue.ts";
import { sourceCounts, updateSource, VOIVODESHIPS } from "../sources.ts";
import { isArchiveDomain } from "../legal/policy.ts";
import { audit, listAgents, listDecisions, metricsForDay, openIncident, recall, remember, requestDecision, warsawDay } from "../store.ts";
import { upcomingCoverage } from "../supabase.ts";
import { normalizeText } from "../facts.ts";
import { priorityFromScore, sourceOpportunity } from "../growth.ts";
import { scoreCandidate } from "./pipeline.ts";
import { type AgentDefinition, DAY, DeferError, HOUR } from "./types.ts";

export const supervisorAgent: AgentDefinition = {
  name: "supervisor",
  title: "Supervisor",
  description: "Zarządza kolejką, harmonogramami, priorytetami i retencją; generuje raport dzienny; pilnuje wyłącznika awaryjnego i pauz agentów.",
  role: "worker",
  schedules: [
    { jobType: "supervisor.housekeeping", everyMs: 10 * 60_000 },
    { jobType: "supervisor.daily_report", everyMs: HOUR }
  ],
  handlers: {
    async "supervisor.housekeeping"(_job, ctx) {
      const requeued = requeueExpired(ctx.db);
      const pruned = pruneJobs(ctx.db, 14);
      const cutoff = new Date(ctx.now().getTime() - 30 * DAY).toISOString();
      const activity = Number(ctx.db.prepare("DELETE FROM activity WHERE at < ?").run(cutoff).changes);
      ctx.db.exec("PRAGMA wal_checkpoint(PASSIVE)");
      return { requeued, pruned, activity };
    },

    async "supervisor.daily_report"(_job, ctx) {
      const now = ctx.now();
      const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", hourCycle: "h23" }).format(now));
      // Report for yesterday, generated after 07:00 Warsaw time, once.
      const yesterday = warsawDay(new Date(now.getTime() - DAY));
      if (hour < 7) return { notYet: true };
      if (ctx.db.prepare("SELECT 1 FROM reports WHERE day = ?").get(yesterday)) return { exists: yesterday };
      const metrics = metricsForDay(ctx.db, yesterday);
      const sources = sourceCounts(ctx.db);
      const costs = costSummary(ctx.db, ctx.config, now);
      const decisions = listDecisions(ctx.db, "open", 500).length;
      const incidents = ctx.db.prepare("SELECT kind, severity, message FROM incidents WHERE status = 'open' ORDER BY id DESC LIMIT 15").all() as Array<{ kind: string; severity: string; message: string }>;
      const agents = listAgents(ctx.db);
      const m = (key: string) => metrics[key] ?? 0;
      const markdown = [
        `# Event Engine — raport za ${yesterday}`,
        "",
        `Tryb publikacji: **${ctx.config.publishMode}** · środowisko: ${ctx.config.env}`,
        "",
        "## Wydarzenia",
        `- nowe wyodrębnione: ${m("events_extracted")}, zmienione: ${m("events_changed")}`,
        `- opublikowane: ${m("events_published")}, do moderacji (pending_review): ${m("events_pending_review")}, aktualizacje: ${m("events_updated")}, odwołane: ${m("events_cancelled")}`,
        `- odrzucone przez jakość: ${m("quality_failed")}, duplikaty: ${m("duplicates")}, brak miasta: ${m("needs_city")}, brak pinezki: ${m("needs_geo")}`,
        `- wstrzymane — skończą się, zanim Google zaindeksuje stronę (< ${ctx.config.publishMinLeadDays} dni): ${m("short_lead")}`,
        `- poziomy publikacji: A opublikowane ${m("tier_a_published")} / do moderacji ${m("tier_a_pending")}, B opublikowane ${m("tier_b_published")} / do moderacji ${m("tier_b_pending")}; C wstrzymane do uzupełnienia danych ${m("tier_hold")}, odrzucone po terminie ${m("tier_rejected")}`,
        "",
        "## Źródła",
        ...Object.entries(sources).map(([status, count]) => `- ${status}: ${count}`),
        `- pobrania OK: ${m("crawl_ok")}, bez zmian (304): ${m("crawl_not_modified")}, błędy: ${m("crawl_failed")}`,
        "",
        "## Koszty",
        `- dziś: ${costs.today.toFixed(2)} PLN, miesiąc: ${costs.month.toFixed(2)} / ${costs.limits.monthlyPln} PLN (+ infrastruktura ${costs.infraMonthPln} PLN)`,
        `- koszt jednego opublikowanego wydarzenia w miesiącu: ${costs.costPerPublishedEvent === null ? "—" : `${costs.costPerPublishedEvent.toFixed(3)} PLN`}`,
        "",
        "## Wymaga uwagi",
        `- otwarte decyzje właściciela: ${decisions}`,
        `- decyzje AI o źródłach: zatwierdzone ${m("ai_decisions_approved")}, odrzucone ${m("ai_decisions_rejected")}`,
        ...incidents.map(incident => `- [${incident.severity}] ${incident.kind}: ${incident.message}`),
        ...agents.filter(agent => agent.paused).map(agent => `- agent ${agent.name} wstrzymany: ${agent.paused_reason ?? ""}`)
      ].join("\n");
      ctx.db.prepare("INSERT INTO reports (day, markdown, metrics, created_at) VALUES (?, ?, ?, ?)").run(yesterday, markdown, JSON.stringify({ metrics, sources, decisions }), nowIso());
      const attention = decisions > 0 || incidents.some(incident => incident.severity === "critical");
      await ctx.services.notify(`Raport Event Engine ${yesterday}`, `Opublikowane: ${m("events_published")}, do moderacji: ${m("events_pending_review")}, decyzje: ${decisions}, incydenty: ${incidents.length}.`, attention ? "warning" : "info");
      return { day: yesterday };
    }
  }
};

export function diagnose(error: string | null): { kind: string; remediation: string } {
  const text = error ?? "";
  if (/robots/i.test(text)) return { kind: "robots", remediation: "Źródło zablokowane przez robots.txt — wyłączone, ponowna weryfikacja prawna za 90 dni." };
  if (/HTTP (404|410)\b/.test(text)) return { kind: "feed_moved", remediation: "Kanał zniknął — ponowne sondowanie strony i wybór nowego kanału." };
  if (/CAPTCHA|challenge|Brak dostępu|401|403/i.test(text)) return { kind: "access_denied", remediation: "Strona blokuje dostęp — nie obchodzimy, źródło wstrzymane." };
  if (/429|ograniczy/i.test(text)) return { kind: "rate_limited", remediation: "Host ograniczył żądania — wydłużony interwał." };
  if (/HTTP 5\d\d|ECONNRESET|ETIMEDOUT|abort|timeout|fetch failed|ENOTFOUND|EAI_AGAIN/i.test(text)) return { kind: "transient", remediation: "Błąd sieci/serwera — automatyczne ponowienia z wykładniczym odstępem." };
  return { kind: "unknown", remediation: "Nieznana przyczyna — zgłoszenie naprawy z próbką danych." };
}

export const maintenanceAgent: AgentDefinition = {
  name: "maintenance",
  title: "Maintenance Agent",
  description: "Wykrywa awarie źródeł i agentów, diagnozuje przyczynę, stosuje bezpieczne naprawy deterministyczne, przygotowuje zgłoszenia naprawy kodu i kopie zapasowe.",
  role: "worker",
  schedules: [
    { jobType: "maintenance.scan", everyMs: HOUR },
    { jobType: "maintenance.backup", everyMs: 6 * HOUR },
    { jobType: "maintenance.registry_cleanup", everyMs: DAY }
  ],
  handlers: {
    async "maintenance.scan"(_job, ctx) {
      const failing = ctx.db.prepare("SELECT id, domain, last_error, consecutive_failures FROM sources WHERE status = 'failing'").all() as Array<{ id: number; domain: string; last_error: string | null; consecutive_failures: number }>;
      let remediated = 0;
      for (const source of failing) {
        const diagnosis = diagnose(source.last_error);
        openIncident(ctx.db, { kind: "source_failing", agent: "crawler", sourceId: source.id, message: `${source.domain}: ${source.consecutive_failures} nieudanych pobrań (${source.last_error ?? "?"})`, diagnosis: diagnosis.kind, remediation: diagnosis.remediation });
        if (diagnosis.kind === "feed_moved" || (diagnosis.kind === "unknown" && source.consecutive_failures >= 5)) {
          updateSource(ctx.db, source.id, { status: "approved" });
          ctx.enqueue("discovery.probe", { sourceId: source.id }, { dedupeKey: `probe:${source.id}`, priority: 70 });
          remediated += 1;
        } else if (diagnosis.kind === "access_denied" || diagnosis.kind === "robots") {
          updateSource(ctx.db, source.id, { status: "paused" });
          remediated += 1;
        } else if (source.consecutive_failures >= 10) {
          updateSource(ctx.db, source.id, { status: "paused" });
        }
      }
      // Parser regressions: a source that used to yield events and now yields none twice in a row.
      const regressions = ctx.db.prepare("SELECT id, domain, best_yield FROM sources WHERE status = 'active' AND best_yield >= 3 AND last_yield = 0").all() as Array<{ id: number; domain: string; best_yield: number }>;
      for (const source of regressions) {
        const strikes = recall<number>(ctx.db, "regressions", String(source.id), 0) + 1;
        remember(ctx.db, "regressions", String(source.id), strikes);
        if (strikes < 2) continue;
        const raw = ctx.db.prepare("SELECT id FROM raw_items WHERE source_id = ? ORDER BY id DESC LIMIT 1").get(source.id) as { id: number } | undefined;
        openIncident(ctx.db, { kind: "parser_regression", agent: "extraction", sourceId: source.id, severity: "warning", message: `${source.domain}: wcześniej ${source.best_yield} wydarzeń, teraz 0.`, diagnosis: "Zmiana struktury strony lub kanału.", remediation: "Ponowne wykrycie kanału; jeśli nie pomoże — zgłoszenie naprawy kodu (wymaga zatwierdzenia)." });
        if (strikes === 2) {
          updateSource(ctx.db, source.id, { status: "approved" });
          ctx.enqueue("discovery.probe", { sourceId: source.id }, { dedupeKey: `probe:${source.id}`, priority: 70 });
        } else if (strikes >= 4) {
          requestDecision(ctx.db, "code_repair", "source", String(source.id), `Naprawa parsera dla ${source.domain}`, { sourceId: source.id, fixtureRawItemId: raw?.id ?? null, note: "Automatyczne wdrożenie poprawek kodu jest wyłączone do czasu zatwierdzenia klas zmian niskiego ryzyka (Etap 7)." });
        }
      }
      // Agents: dead jobs and stale heartbeats.
      const dead = ctx.db.prepare("SELECT agent, COUNT(*) AS n FROM jobs WHERE status = 'dead' AND finished_at > ? GROUP BY agent").all(new Date(ctx.now().getTime() - DAY).toISOString()) as Array<{ agent: string; n: number }>;
      for (const row of dead.filter(row => row.n >= 20)) {
        openIncident(ctx.db, { kind: `agent_dead_jobs_${row.agent}`, agent: row.agent, severity: row.n >= 100 ? "critical" : "warning", message: `${row.n} zadań agenta ${row.agent} trafiło do dead-letter w ciągu 24 h.` });
      }
      const backlog = queueStats(ctx.db).filter(row => row.status === "queued" && row.count > 5000);
      for (const row of backlog) openIncident(ctx.db, { kind: `backlog_${row.agent}`, agent: row.agent, message: `Kolejka ${row.agent}: ${row.count} zadań oczekujących.` });
      const critical = ctx.db.prepare("SELECT id, message FROM incidents WHERE status = 'open' AND severity = 'critical' AND created_at > ?").all(new Date(ctx.now().getTime() - HOUR).toISOString()) as Array<{ id: number; message: string }>;
      for (const incident of critical) await ctx.services.notify("Event Engine — krytyczny incydent", incident.message, "critical");
      return { failing: failing.length, remediated, regressions: regressions.length };
    },

    /**
     * Registry hygiene (Event Engine 2.0): web archives are never sources of current events
     * (blocked; their records retracted = archived, never deleted), and duplicate registrations of
     * one domain are merged into the most productive row. Rows are kept for history and links.
     */
    async "maintenance.registry_cleanup"(_job, ctx) {
      let archives = 0;
      for (const source of ctx.db.prepare("SELECT id, domain, status FROM sources WHERE status NOT IN ('blocked','retracted','merged')").all() as Array<{ id: number; domain: string; status: string }>) {
        if (!isArchiveDomain(source.domain)) continue;
        updateSource(ctx.db, source.id, { status: "blocked", legal_basis: "Archiwum internetowe — kopie starych stron, nie źródło bieżących wydarzeń.", last_error: null });
        const published = (ctx.db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE source_id = ? AND supabase_event_id IS NOT NULL AND status != 'retracted'").get(source.id) as { n: number }).n;
        if (published) ctx.enqueue("publish.retract_source", { sourceId: source.id, actor: "engine:registry_cleanup" }, { dedupeKey: `retract:${source.id}`, priority: 5 });
        else ctx.db.prepare("UPDATE candidates SET status = 'retracted' WHERE source_id = ?").run(source.id);
        audit(ctx.db, "engine", "source.blocked_archive", { id: source.id, domain: source.domain, published });
        archives += 1;
      }
      let merged = 0;
      const groups = ctx.db.prepare("SELECT domain FROM sources WHERE status != 'merged' GROUP BY domain HAVING COUNT(*) > 1").all() as Array<{ domain: string }>;
      for (const { domain } of groups) {
        const rows = ctx.db.prepare(`SELECT s.id, s.status, s.events_found_total,
            (SELECT COUNT(*) FROM candidates c WHERE c.source_id = s.id) AS candidates
          FROM sources s WHERE s.domain = ? AND s.status != 'merged'
          ORDER BY (s.status = 'active') DESC, s.events_found_total DESC, s.id ASC`).all(domain) as Array<{ id: number; status: string; events_found_total: number; candidates: number }>;
        const [primary, ...others] = rows;
        for (const other of others) {
          // Two working feeds of one site stay; a row with its own events keeps its history as is.
          if (other.status === "active" || other.candidates > 0) continue;
          updateSource(ctx.db, other.id, { status: "merged", last_error: `Połączone ze źródłem #${primary.id} (ta sama domena).` });
          audit(ctx.db, "engine", "source.merged", { id: other.id, into: primary.id, domain });
          merged += 1;
        }
      }
      return { archives, merged };
    },

    async "maintenance.backup"(_job, ctx) {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const file = path.join(ctx.config.backupDir, `engine-${stamp}.sqlite`);
      backupTo(ctx.db, file);
      const files = readdirSync(ctx.config.backupDir).filter(name => /^engine-.*\.sqlite$/.test(name)).sort();
      for (const old of files.slice(0, Math.max(0, files.length - 28))) rmSync(path.join(ctx.config.backupDir, old));
      remember(ctx.db, "maintenance", "last_backup", { file: path.basename(file), at: nowIso() });
      return { file: path.basename(file), kept: Math.min(files.length, 28) };
    }
  }
};

export const growthAgent: AgentDefinition = {
  name: "growth",
  title: "Growth Agent",
  description: "Growth Intelligence: ocenia potencjał wydarzeń (EOS) i źródeł (SOS), ustawia priorytety kolejek (20% na eksplorację nowych źródeł), analizuje pokrycie województw i kategorii, zgłasza brakujące miasta.",
  role: "worker",
  schedules: [{ jobType: "growth.analyze", everyMs: 12 * HOUR }, { jobType: "growth.score", everyMs: HOUR }],
  handlers: {
    /**
     * Source Opportunity Score for every source and EOS for events still without one; the scores
     * set the sources' queue priority (owner-added sources keep their boost).
     */
    async "growth.score"(_job, ctx) {
      const since = new Date(ctx.now().getTime() - 30 * DAY).toISOString();
      const stats = new Map((ctx.db.prepare(`SELECT source_id,
          COUNT(*) AS candidates, SUM(status != 'duplicate') AS uniq, SUM(status = 'duplicate') AS dups,
          AVG(opportunity_score) AS avg_eos, SUM(opportunity_score >= 70) AS high, SUM(published_at IS NOT NULL) AS published
        FROM candidates WHERE first_seen_at >= ? GROUP BY source_id`).all(since) as Array<{ source_id: number; candidates: number; uniq: number; dups: number; avg_eos: number | null; high: number; published: number }>)
        .map(row => [row.source_id, row]));
      const fetches = new Map((ctx.db.prepare("SELECT source_id, COUNT(*) AS n FROM pages WHERE last_fetched_at >= ? GROUP BY source_id").all(since) as Array<{ source_id: number; n: number }>).map(row => [row.source_id, row.n]));
      const sources = ctx.db.prepare("SELECT id, status, integration_type, kind, city, name, legal_rule, consecutive_failures, discovered_via, priority, voivodeship FROM sources WHERE status NOT IN ('blocked','retracted','merged')").all() as Array<{ id: number; status: string; integration_type: string; kind: string; city: string | null; name: string | null; legal_rule: string | null; consecutive_failures: number; discovered_via: string | null; priority: number; voivodeship: string | null }>;
      // Regions where the site has the biggest coverage gap (growth.analyze) get a visible bonus.
      const focus = new Set(recall<{ regions: string[] } | null>(ctx.db, "growth", "focus_regions", null)?.regions ?? []);
      let scored = 0;
      for (const source of sources) {
        const row = stats.get(source.id);
        const detail = sourceOpportunity({
          status: source.status, integration: source.integration_type, kind: source.kind, city: source.city, name: source.name, legalRule: source.legal_rule,
          candidates30d: row?.candidates ?? 0, unique30d: row?.uniq ?? 0, duplicates30d: row?.dups ?? 0, avgEos: row?.avg_eos == null ? null : Math.round(row.avg_eos),
          highEos: row?.high ?? 0, failures: source.consecutive_failures, aiHtml: source.integration_type === "ai_html", published30d: row?.published ?? 0,
          fetches30d: (fetches.get(source.id) ?? 0) + 30
        });
        if (source.voivodeship && focus.has(source.voivodeship)) {
          detail.score = Math.min(100, detail.score + 8);
          detail.signals.push(`województwo z luką w pokryciu: ${source.voivodeship} (+8)`);
        }
        const ownerBoost = source.discovered_via?.startsWith("owner:") ? 30 : 200;
        ctx.db.prepare("UPDATE sources SET opportunity_score = ?, opportunity_detail = ?, priority = ? WHERE id = ?")
          .run(detail.score, JSON.stringify(detail), Math.min(ownerBoost, priorityFromScore(detail.score, 20, 120)), source.id);
        scored += 1;
      }
      const backfill = ctx.db.prepare("SELECT id FROM candidates WHERE opportunity_score IS NULL AND status IN ('published','pending_review','ready','quality_ok') ORDER BY id DESC LIMIT 500").all() as Array<{ id: number }>;
      for (const candidate of backfill) scoreCandidate(ctx.db, candidate.id, ctx.now());
      return { sources: scored, events: backfill.length };
    },

    async "growth.analyze"(_job, ctx) {
      const client = ctx.services.publicDb;
      const catalog = await ctx.services.catalog();
      if (!client || !catalog) throw new DeferError("Brak odczytu Supabase.", 6 * HOUR);
      const events = await upcomingCoverage(client, 60);
      const byRegion: Record<string, { events: number; sources: number; cities: number; categories: Record<string, number> }> = {};
      for (const name of VOIVODESHIPS) byRegion[name] = { events: 0, sources: 0, cities: 0, categories: {} };
      for (const city of catalog.cities) if (city.voivodeship && byRegion[city.voivodeship]) byRegion[city.voivodeship].cities += 1;
      for (const event of events) {
        const region = event.voivodeship && byRegion[event.voivodeship] ? byRegion[event.voivodeship] : null;
        if (!region) continue;
        region.events += 1;
        const key = event.category ?? "inne";
        region.categories[key] = (region.categories[key] ?? 0) + 1;
      }
      const sourceRows = ctx.db.prepare("SELECT voivodeship, COUNT(*) AS n FROM sources WHERE status = 'active' GROUP BY voivodeship").all() as Array<{ voivodeship: string | null; n: number }>;
      for (const row of sourceRows) if (row.voivodeship && byRegion[row.voivodeship]) byRegion[row.voivodeship].sources = row.n;
      const totalEvents = Math.max(1, events.length);
      const totalCities = Math.max(1, catalog.cities.length);
      const gaps = Object.entries(byRegion).map(([name, region]) => ({
        name, ...region,
        expectedShare: region.cities / totalCities,
        actualShare: region.events / totalEvents,
        gap: region.cities / totalCities - region.events / totalEvents
      })).sort((a, b) => b.gap - a.gap);
      const categoryTotals: Record<string, number> = {};
      for (const event of events) categoryTotals[event.category ?? "inne"] = (categoryTotals[event.category ?? "inne"] ?? 0) + 1;
      ctx.db.prepare("INSERT INTO coverage (computed_at, data) VALUES (?, ?)").run(nowIso(), JSON.stringify({ totalEvents: events.length, regions: gaps, categories: categoryTotals }));
      // Inputs of the Event Opportunity Score: competition per city and category shares per region.
      const cityInventory: Record<string, number> = {};
      for (const event of events) if (event.city) cityInventory[normalizeText(event.city)] = (cityInventory[normalizeText(event.city)] ?? 0) + 1;
      remember(ctx.db, "growth", "city_inventory", { at: nowIso(), cities: cityInventory });
      const shares: Record<string, Record<string, number>> = {};
      for (const region of gaps) {
        shares[region.name] = {};
        for (const [category, count] of Object.entries(region.categories)) {
          const global = (categoryTotals[category] ?? 0) / totalEvents;
          shares[region.name][category] = global > 0 && region.events > 0 ? Math.round((count / region.events / global) * 100) / 100 : 1;
        }
      }
      remember(ctx.db, "growth", "category_shares", { at: nowIso(), regions: shares });
      ctx.db.prepare("DELETE FROM coverage WHERE id NOT IN (SELECT id FROM coverage ORDER BY id DESC LIMIT 60)").run();
      // Steer: boost probing priority for discovered sources in the 4 biggest gaps.
      const focus = gaps.filter(gap => gap.gap > 0).slice(0, 4).map(gap => gap.name);
      for (const region of focus) ctx.db.prepare("UPDATE sources SET priority = MIN(priority, 40) WHERE status = 'discovered' AND voivodeship = ?").run(region);
      remember(ctx.db, "growth", "focus_regions", { regions: focus, at: nowIso() });
      // Cities the engine could not verify itself (geo.verify_city) are an owner action; one open item at a time.
      const missing = Object.values(recall<Record<string, { name: string; voivodeship: string | null; count: number }>>(ctx.db, "geo", "missing_cities", {}))
        .filter(item => item.count >= 3).sort((a, b) => b.count - a.count).slice(0, 50);
      const month = warsawDay().slice(0, 7);
      ctx.db.prepare("UPDATE decisions SET status = 'expired', resolved_by = 'ops', resolution_note = 'Zastąpione listą z bieżącego miesiąca.', resolved_at = ? WHERE kind = 'missing_cities' AND status = 'open' AND subject_id <> ?").run(nowIso(), month);
      if (missing.length) requestDecision(ctx.db, "missing_cities", "cities", month, `Brakujące miasta w tabeli cities (${missing.length})`, { cities: missing, hint: "Silnik dodaje sam tylko miasta potwierdzone w Nominatim; te dodaj w /admin/cities." });
      return { events: events.length, focus };
    }
  }
};

export const financeAgent: AgentDefinition = {
  name: "finance",
  title: "Financial Controller",
  description: "Prowadzi księgę kosztów, pilnuje twardych limitów dziennych/miesięcznych, liczy koszt pozyskania wydarzenia i rentowność źródeł.",
  role: "worker",
  schedules: [{ jobType: "finance.rollup", everyMs: HOUR }],
  handlers: {
    async "finance.rollup"(_job, ctx) {
      const summary = costSummary(ctx.db, ctx.config, ctx.now());
      const topSources = ctx.db.prepare("SELECT id, domain, events_published_total, events_valid_total, events_found_total FROM sources WHERE events_found_total > 0 ORDER BY events_published_total DESC LIMIT 50").all();
      remember(ctx.db, "finance", "summary", { ...summary, topSources, at: nowIso() });
      if (summary.limits.monthlyPln > 0 && summary.month >= 0.8 * summary.limits.monthlyPln) {
        const flag = recall<string | null>(ctx.db, "finance", "alert80", null);
        if (flag !== warsawDay().slice(0, 7)) {
          remember(ctx.db, "finance", "alert80", warsawDay().slice(0, 7));
          await ctx.services.notify("Event Engine — 80% budżetu", `Wydano ${summary.month.toFixed(2)} z ${summary.limits.monthlyPln} PLN w tym miesiącu.`, "warning");
        }
      }
      return { month: summary.month, perEvent: summary.costPerPublishedEvent };
    }
  }
};
