import Link from "next/link";
import type { ReactNode } from "react";
import EngineConsole from "@/components/EngineConsole";
import EngineGrowthPanel from "@/components/EngineGrowthPanel";
import EngineLivePanel from "@/components/EngineLivePanel";
import EngineTabs, { type EngineTab } from "@/components/EngineTabs";
import { requireAdmin } from "@/lib/auth";
import { formatPolishDate } from "@/lib/date-format";
import { type EngineAgent, type EngineAiStatus, type EngineAiTask, type EngineCoverage, type EngineDecision, type EngineOverview, engineConfigured, EngineUnavailableError, getEngineOverview } from "@/lib/engine-control";
import { engineAddSourceAction, engineAgentAction, engineAiAction, engineApproveDecisionAction, engineBudgetAction, engineDecisionAction, engineKillAction, engineRejectDecisionAction, engineSourceAction } from "@/lib/engine-control-actions";
import "./engine.css";

export const dynamic = "force-dynamic";

const TAB_KEYS = ["overview", "console", "growth", "decisions", "sources", "agents", "coverage", "costs", "log"] as const;
type TabKey = typeof TAB_KEYS[number];

const SOURCE_TABS: Array<{ key: string; label: string }> = [
  { key: "", label: "Ostatnio zmienione" }, { key: "needs_owner", label: "Do decyzji" }, { key: "active", label: "Aktywne" },
  { key: "failing", label: "Awarie" }, { key: "blocked", label: "Zablokowane" }, { key: "discovered", label: "Odkryte" }, { key: "no_integration", label: "Bez kanału" }
];

const STATUS_LABELS: Record<string, string> = {
  discovered: "odkryte", probing: "sondowanie", legal_review: "weryfikacja prawna", needs_owner: "decyzja właściciela", approved: "zatwierdzone",
  blocked: "zablokowane", active: "aktywne", paused: "wstrzymane", failing: "awaria", no_integration: "bez kanału", retracted: "wycofane", merged: "połączone"
};

// Order and colour family of source statuses in the overview bar.
const SOURCE_STATUS_ORDER = ["active", "approved", "needs_owner", "legal_review", "probing", "discovered", "no_integration", "paused", "failing", "blocked", "retracted"];

// Tile-grid cartogram of the 16 voivodeships (column, row).
const REGION_GRID: Record<string, [number, number]> = {
  "pomorskie": [3, 1], "warmińsko-mazurskie": [4, 1], "zachodniopomorskie": [1, 1], "podlaskie": [5, 2],
  "kujawsko-pomorskie": [3, 2], "lubuskie": [1, 2], "wielkopolskie": [2, 2], "mazowieckie": [4, 2],
  "dolnośląskie": [1, 3], "łódzkie": [3, 3], "lubelskie": [5, 3], "opolskie": [2, 4], "świętokrzyskie": [4, 3],
  "śląskie": [3, 4], "małopolskie": [4, 4], "podkarpackie": [5, 4]
};

type PageProps = { searchParams: Promise<{ sources?: string; notice?: string; error?: string; tab?: string }> };

export default async function AdminEnginePage({ searchParams }: PageProps) {
  await requireAdmin("/admin/engine");
  const params = await searchParams;
  const sourceStatus = SOURCE_TABS.some(tab => tab.key === params.sources) ? params.sources ?? "" : "";
  const tab: TabKey = (TAB_KEYS as readonly string[]).includes(params.tab ?? "") ? params.tab as TabKey : sourceStatus ? "sources" : "overview";

  let overview: EngineOverview | null = null;
  let unavailable: string | null = null;
  if (!engineConfigured()) unavailable = "Silnik nie jest jeszcze podłączony. Ustaw ENGINE_CONTROL_URL i ENGINE_CONTROL_TOKEN (zmienne serwerowe) — instrukcja w docs/event-engine/RUNBOOK.md.";
  else {
    try { overview = await getEngineOverview(sourceStatus || null); }
    catch (error) { if (error instanceof EngineUnavailableError) unavailable = error.message; else throw error; }
  }

  return (
    <main className="appShell managementShell engineShell">
      <div className="managementHeader">
        <div>
          <p className="eyebrow">Panel admina</p>
          <h1>Event Engine</h1>
        </div>
        {overview ? <KillSwitch kill={overview.status.kill} /> : null}
      </div>

      {params.notice ? <p className="engineNotice" role="status">{params.notice}</p> : null}
      {params.error ? <p className="formError" role="alert">{params.error}</p> : null}
      {unavailable ? <section className="managementPanel"><p className="engineEmpty">{unavailable}</p></section> : null}
      {overview ? <EngineDashboard overview={overview} sourceStatus={sourceStatus} tab={tab} /> : null}
    </main>
  );
}

function KillSwitch({ kill }: { kill: EngineOverview["status"]["kill"] }) {
  return (
    <form action={engineKillAction} className={`engineKill ${kill.active ? "engineKillActive" : ""}`}>
      <input type="hidden" name="active" value={kill.active ? "0" : "1"} />
      {kill.active ? <span className="engineKillState">Zatrzymany{kill.reason ? `: ${kill.reason}` : ""}{kill.source === "file" ? " (plik KILL na serwerze)" : ""}</span> : <input name="reason" className="tableActionInput" placeholder="Powód (opcjonalnie)" maxLength={300} />}
      <button type="submit" className={kill.active ? "primaryButton" : "engineKillButton"} disabled={kill.source === "file"}>
        {kill.active ? "Wznów silnik" : "Wyłącznik awaryjny"}
      </button>
    </form>
  );
}

type AgentHealth = "ok" | "paused" | "stale";

function agentHealth(agent: EngineAgent): AgentHealth {
  if (agent.paused) return "paused";
  const stale = agent.lastHeartbeat ? Date.now() - Date.parse(agent.lastHeartbeat) > 5 * 60_000 : true;
  return stale ? "stale" : "ok";
}

function EngineDashboard({ overview, sourceStatus, tab }: { overview: EngineOverview; sourceStatus: string; tab: TabKey }) {
  const { status } = overview;
  const agentIssues = status.agents.filter(agent => agentHealth(agent) !== "ok").length;
  const openIncidents = overview.incidents.filter(incident => incident.status === "open").length || status.openIncidents;
  const failing = status.sources.failing ?? 0;

  const tabs: EngineTab[] = [
    { key: "overview", label: "Przegląd" },
    { key: "console", label: "Konsola" },
    { key: "growth", label: "Wartość i wzrost", badge: overview.growth?.bottlenecks.length ?? 0, tone: "warn" },
    { key: "decisions", label: "Decyzje", badge: systemDecisionCount(overview), tone: "warn" },
    { key: "sources", label: "Źródła", badge: failing, tone: "danger" },
    { key: "agents", label: "Agenci", badge: agentIssues, tone: "warn" },
    { key: "coverage", label: "Pokrycie" },
    { key: "costs", label: "Koszty i AI" },
    { key: "log", label: "Dziennik", badge: openIncidents, tone: "danger" }
  ];

  const agentTitles = Object.fromEntries(status.agents.map(agent => [agent.name, agent.title]));
  const panels: Record<TabKey, ReactNode> = {
    overview: <Overview overview={overview} agentIssues={agentIssues} openIncidents={openIncidents} />,
    console: <EngineConsole agentTitles={agentTitles} />,
    growth: <EngineGrowthPanel growth={overview.growth} />,
    decisions: (
      <>
        <Decisions decisions={overview.decisions.filter(decision => !isRoutineDecision(decision))} legal={status.legalRules} />
        <RoutineDecisions decisions={overview.decisions.filter(isRoutineDecision)} total={status.openDecisionsByTier?.routine} aiDecides={status.ai?.settings.tasks.decide === true} />
        {overview.aiDecisions.length ? <AiDecisions decisions={overview.aiDecisions} /> : null}
      </>
    ),
    sources: <Sources overview={overview} sourceStatus={sourceStatus} />,
    agents: (
      <>
        <EngineLivePanel initial={overview.live} agentTitles={agentTitles} />
        <Agents agents={status.agents} />
      </>
    ),
    coverage: <Coverage coverage={overview.coverage} />,
    costs: <Costs overview={overview} />,
    log: <Log overview={overview} />
  };

  return <EngineTabs tabs={tabs} initial={tab} panels={panels} />;
}

/* ---------- Przegląd ---------- */

function Overview({ overview, agentIssues, openIncidents }: { overview: EngineOverview; agentIssues: number; openIncidents: number }) {
  const { status, live } = overview;
  const today = (key: string) => status.today[key] ?? 0;
  const yesterday = (key: string) => status.yesterday?.[key] ?? 0;
  const deadJobs = status.agents.reduce((sum, agent) => sum + agent.dead, 0);
  const failing = status.sources.failing ?? 0;

  const attention: Array<{ count: number; label: string; tone: "warn" | "danger"; tab?: TabKey; href?: string }> = [
    { count: systemDecisionCount(overview), label: "ważnych decyzji czeka na Ciebie", tone: "warn" as const, tab: "decisions" as const },
    { count: openIncidents, label: "otwartych incydentów", tone: "danger" as const, tab: "log" as const },
    { count: failing, label: "źródeł z awarią", tone: "danger" as const, href: "/admin/engine?tab=sources&sources=failing" },
    { count: agentIssues, label: "agentów wstrzymanych lub bez sygnału", tone: "warn" as const, tab: "agents" as const },
    { count: deadJobs, label: "martwych zadań w kolejkach", tone: "danger" as const, tab: "agents" as const },
    { count: today("events_pending_review"), label: "wydarzeń czeka na moderację", tone: "warn" as const, href: "/admin/review" }
  ].filter(item => item.count > 0);

  return (
    <div className="engineStack">
      <section className={`managementPanel engineHero ${status.kill.active ? "engineHeroStopped" : ""}`}>
        <div className="engineHeroState">
          <span className={`engineHeroDot ${status.kill.active ? "engineHeroDotStopped" : agentIssues ? "engineHeroDotWarn" : ""}`} aria-hidden="true" />
          <div>
            <h2>{status.kill.active ? "Silnik zatrzymany" : agentIssues ? "Silnik pracuje — z uwagami" : "Silnik pracuje"}</h2>
            <p className="tableSubtext">
              {live ? <>{live.running.length} w toku · {live.queued.due} czeka · {live.doneLastHour} zakończonych w ostatniej godzinie · </> : null}
              stan na {formatDate(status.generatedAt)}
              {" · "}<Link href="/admin/engine?tab=console" data-engine-tab="console">Konsola na żywo →</Link>
            </p>
          </div>
        </div>
        <ul className="engineChips" aria-label="Konfiguracja">
          <li>Środowisko <strong>{status.config.env}</strong></li>
          <li>Tryb publikacji: <strong>{publishModeLabel(status.config.publishMode)}</strong></li>
          <li className={status.config.supabase ? "" : "engineChipBad"}>Supabase <strong>{status.config.supabase ? "odczyt OK" : "brak"}</strong></li>
          <li className={status.config.notify ? "" : "engineChipBad"}>Powiadomienia <strong>{status.config.notify ? "włączone" : "brak kanału"}</strong></li>
          <li>Kopia zapasowa <strong>{status.lastBackup ? formatDate(status.lastBackup.at) : "brak"}</strong></li>
        </ul>
      </section>

      <section className="engineKpis" aria-label="Dzisiaj">
        <Kpi label="Opublikowane dziś" value={today("events_published")} previous={yesterday("events_published")} />
        <Kpi label="Do moderacji dziś" value={today("events_pending_review")} previous={yesterday("events_pending_review")} link={<Link href="/admin/review">Otwórz moderację →</Link>} />
        <Kpi label="Nowe wyodrębnione dziś" value={today("events_extracted")} previous={yesterday("events_extracted")} />
        <Kpi label="Aktualizacje / odwołania" value={`${today("events_updated")} / ${today("events_cancelled")}`} />
      </section>

      <div className="engineOverviewGrid">
        <section className="managementPanel engineCard">
          <h2>Wymaga uwagi</h2>
          {attention.length ? (
            <ul className="engineAttention">
              {attention.map(item => {
                const body = <><span className={`engineAttentionCount engineAttentionCount-${item.tone}`}>{item.count}</span><span>{item.label}</span><span className="engineAttentionArrow" aria-hidden="true">→</span></>;
                return <li key={item.label}>{item.tab ? <Link href={`/admin/engine?tab=${item.tab}`} data-engine-tab={item.tab}>{body}</Link> : <Link href={item.href ?? "#"}>{body}</Link>}</li>;
              })}
            </ul>
          ) : <p className="engineAllGood"><span aria-hidden="true">✓</span> Wszystko działa. Nic nie wymaga Twojej uwagi.</p>}
        </section>

        <section className="managementPanel engineCard">
          <div className="engineCardHeader">
            <h2>Źródła</h2>
            <Link href="/admin/engine?tab=sources" data-engine-tab="sources" className="engineMoreLink">Rejestr →</Link>
          </div>
          <SourceBar counts={status.sources} />
        </section>

        <section className="managementPanel engineCard">
          <div className="engineCardHeader">
            <h2>Zużycie</h2>
            <Link href="/admin/engine?tab=costs" data-engine-tab="costs" className="engineMoreLink">Koszty i AI →</Link>
          </div>
          <div className="engineMeters">
            <Meter label="Budżet dziś" used={status.costs.today} limit={status.costs.limits.dailyPln} format={pln} />
            <Meter label="Budżet w miesiącu" used={status.costs.month} limit={status.costs.limits.monthlyPln} format={pln} />
            {status.ai ? <Meter label="AI — wywołania dziś" used={status.ai.usage.calls} limit={status.ai.settings.dailyCalls} format={value => String(value)} /> : null}
            {status.ai ? <Meter label="AI — tokeny dziś" used={status.ai.usage.tokens} limit={status.ai.settings.dailyTokens} format={compactNumber} /> : null}
          </div>
          <p className="tableSubtext">Koszt / opublikowane wydarzenie: <strong>{status.costs.costPerPublishedEvent === null ? "—" : `${status.costs.costPerPublishedEvent.toFixed(3)} zł`}</strong></p>
        </section>
      </div>

      <section className="managementPanel engineCard">
        <div className="engineCardHeader">
          <h2>Agenci</h2>
          <Link href="/admin/engine?tab=agents" data-engine-tab="agents" className="engineMoreLink">Szczegóły i praca na żywo →</Link>
        </div>
        <ul className="engineAgentStrip">
          {status.agents.map(agent => {
            const health = agentHealth(agent);
            return (
              <li key={agent.name} className={`engineAgentChip engineAgentChip-${health}`} title={agent.lastError ?? agent.description}>
                <span className="engineStatusDot" aria-hidden="true" />
                <span>{agent.title}</span>
                {agent.running ? <span className="engineAgentChipCount" aria-label={`${agent.running} w toku`}>{agent.running}</span> : null}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}

function Kpi({ label, value, previous, link }: { label: string; value: number | string; previous?: number; link?: ReactNode }) {
  const delta = typeof value === "number" && previous !== undefined ? value - previous : null;
  return (
    <div className="managementStat engineKpi">
      <span>{value}</span>
      <p>{label}</p>
      {delta !== null ? <p className={`engineKpiDelta ${delta > 0 ? "engineKpiUp" : delta < 0 ? "engineKpiDown" : ""}`}>{delta > 0 ? "▲" : delta < 0 ? "▼" : "="} wczoraj: {previous}</p> : null}
      {link ? <p className="engineKpiLink">{link}</p> : null}
    </div>
  );
}

function SourceBar({ counts }: { counts: Record<string, number> }) {
  const entries = [...SOURCE_STATUS_ORDER.filter(key => counts[key]), ...Object.keys(counts).filter(key => !SOURCE_STATUS_ORDER.includes(key) && counts[key])].map(key => [key, counts[key]] as const);
  const total = entries.reduce((sum, [, n]) => sum + n, 0);
  if (!total) return <p className="engineEmpty">Brak źródeł w rejestrze.</p>;
  return (
    <>
      <p className="engineBigNumber"><strong>{counts.active ?? 0}</strong> aktywnych <span className="tableSubtext">z {total} w rejestrze</span></p>
      <div className="engineStackBar" role="img" aria-label={entries.map(([key, n]) => `${STATUS_LABELS[key] ?? key}: ${n}`).join(", ")}>
        {entries.map(([key, n]) => <span key={key} className={`engineSrc-${key}`} style={{ flexGrow: n }} title={`${STATUS_LABELS[key] ?? key}: ${n}`} />)}
      </div>
      <ul className="engineLegend">
        {entries.map(([key, n]) => (
          <li key={key}><span className={`engineLegendSwatch engineSrc-${key}`} aria-hidden="true" />{STATUS_LABELS[key] ?? key} <strong>{n}</strong></li>
        ))}
      </ul>
    </>
  );
}

function Meter({ label, used, limit, format }: { label: string; used: number; limit: number; format: (value: number) => string }) {
  const percent = limit > 0 ? Math.min(100, Math.round(used / limit * 100)) : used > 0 ? 100 : 0;
  const tone = percent >= 90 ? "engineMeterDanger" : percent >= 70 ? "engineMeterWarn" : "";
  return (
    <div className={`engineMeter ${tone}`}>
      <div className="engineMeterLabel"><span>{label}</span><span><strong>{format(used)}</strong> / {format(limit)}</span></div>
      <div className="engineMeterTrack" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/* ---------- Agenci ---------- */

function Agents({ agents }: { agents: EngineAgent[] }) {
  return (
    <section className="managementPanel">
      <div className="managementPanelHeader">
        <h2>Agenci</h2>
        <span className="tableSubtext">{agents.filter(agent => agentHealth(agent) === "ok").length} z {agents.length} działa</span>
      </div>
      <ul className="engineAgentGrid">
        {agents.map(agent => {
          const health = agentHealth(agent);
          const runs = agent.runsOk + agent.runsFailed;
          return (
            <li key={agent.name} className={`engineAgentCard engineAgentCard-${health}`}>
              <div className="engineAgentTop">
                <span className="engineStatusDot" aria-hidden="true" />
                <strong>{agent.title}</strong>
                {health === "paused" ? <span className="warningPill">wstrzymany</span> : health === "stale" ? <span className="warningPill">brak sygnału</span> : <span className="successPill">działa</span>}
              </div>
              <p className="tableSubtext engineAgentDescription">{agent.description}</p>
              <dl className="engineAgentStats">
                <div><dt>Kolejka</dt><dd>{agent.queued}</dd></div>
                <div><dt>W toku</dt><dd>{agent.running}</dd></div>
                <div><dt>Martwe</dt><dd className={agent.dead ? "engineDanger" : ""}>{agent.dead}</dd></div>
              </dl>
              <div className={`engineRunBar ${runs ? "" : "engineRunBarEmpty"}`} title={`${agent.runsOk} OK · ${agent.runsFailed} błędów`} aria-label={`Przebiegi: ${agent.runsOk} OK, ${agent.runsFailed} błędów`}>
                <span style={{ width: runs ? `${agent.runsOk / runs * 100}%` : "0%" }} />
              </div>
              <p className="tableSubtext">{agent.runsOk} OK · {agent.runsFailed} błędów · ostatnio {agent.lastRunAt ? formatDate(agent.lastRunAt) : "—"}</p>
              {agent.lastError ? <p className="engineError engineAgentError" title={agent.lastError}>{agent.lastError}</p> : null}
              <form action={engineAgentAction} className="tableActions engineAgentAction">
                <TabField tab="agents" />
                <input type="hidden" name="agent" value={agent.name} />
                <input type="hidden" name="action" value={agent.paused ? "resume" : "pause"} />
                <button type="submit">{agent.paused ? "Wznów" : "Wstrzymaj"}</button>
              </form>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------- Źródła ---------- */

function Sources({ overview, sourceStatus }: { overview: EngineOverview; sourceStatus: string }) {
  const { status } = overview;
  return (
    <section className="managementPanel">
      <div className="managementPanelHeader"><h2>Rejestr źródeł i uprawnień</h2></div>
      <nav className="engineTabs" aria-label="Filtr źródeł">
        {SOURCE_TABS.map(tab => (
          <Link key={tab.key} href={tab.key ? `/admin/engine?tab=sources&sources=${tab.key}` : "/admin/engine?tab=sources"} className={tab.key === sourceStatus ? "engineTabActive" : ""}>
            {tab.label}{tab.key && status.sources[tab.key] ? ` (${status.sources[tab.key]})` : ""}
          </Link>
        ))}
      </nav>
      <div className="managementTableWrap engineTableScroll">
        <table className="managementTable">
          <thead><tr><th>Źródło</th><th>Status</th><th>Podstawa prawna</th><th>Kanał</th><th>Wydarzenia</th><th>Akcje</th></tr></thead>
          <tbody>
            {overview.sources.length ? overview.sources.map(source => (
              <tr key={source.id}>
                <td><a href={source.url} target="_blank" rel="noopener noreferrer nofollow">{source.name ?? source.domain}</a>
                  <p className="tableSubtext">{source.domain} · {[source.city, source.voivodeship].filter(Boolean).join(", ") || "region nieznany"} · {source.discovered_via ?? ""}</p></td>
                <td><span className={source.status === "active" ? "successPill" : source.status === "blocked" || source.status === "failing" ? "warningPill" : "statusPill"}>{STATUS_LABELS[source.status] ?? source.status}</span>
                  {source.last_error ? <p className="tableSubtext engineError">{source.last_error}</p> : null}</td>
                <td><strong>{source.legal_rule ?? "—"}</strong><p className="tableSubtext">{source.legal_basis ?? ""}</p></td>
                <td>{source.integration_type}{source.autopublish ? <p className="tableSubtext">autopublikacja</p> : null}</td>
                <td><strong>{source.events_published_total}</strong> opubl.<p className="tableSubtext">{source.events_found_total} znalezione</p></td>
                <td>
                  <div className="tableActions">
                    <SourceButton id={source.id} sources={sourceStatus} action={source.status === "paused" ? "resume" : "pause"} label={source.status === "paused" ? "Wznów" : "Wstrzymaj"} />
                    <SourceButton id={source.id} sources={sourceStatus} action="recheck" label="Sprawdź ponownie" />
                    {source.status === "active" ? <SourceButton id={source.id} sources={sourceStatus} action="autopublish" enabled={!source.autopublish} label={source.autopublish ? "Wyłącz autopublikację" : "Włącz autopublikację"} /> : null}
                    {source.events_published_total > 0 || source.status === "active" ? <SourceButton id={source.id} sources={sourceStatus} action="retract" label="Wycofaj rekordy" danger /> : null}
                  </div>
                </td>
              </tr>
            )) : <tr><td colSpan={6} className="emptyTableCell">Brak źródeł w tym widoku.</td></tr>}
          </tbody>
        </table>
      </div>
      <details className="engineDisclosure">
        <summary>＋ Dodaj źródło</summary>
        <form action={engineAddSourceAction} className="engineInlineForm">
          <TabField tab="sources" />
          <input name="url" type="url" required placeholder="https://strona-organizatora.pl" className="tableActionInput" />
          <input name="name" placeholder="Nazwa (opcjonalnie)" className="tableActionInput" maxLength={300} />
          <input name="city" placeholder="Miasto" className="tableActionInput" maxLength={120} />
          <select name="kind" className="tableActionInput" defaultValue="organizer">
            <option value="organizer">organizator</option><option value="venue">obiekt</option><option value="institution">instytucja kultury</option><option value="municipality">gmina / samorząd</option>
          </select>
          <button type="submit" className="secondaryButton">Dodaj do weryfikacji</button>
        </form>
      </details>
    </section>
  );
}

/* ---------- Koszty i AI ---------- */

function Costs({ overview }: { overview: EngineOverview }) {
  const { costs } = overview.status;
  return (
    <div className="engineStack">
      <div className="engineSplit">
        <section className="managementPanel engineCard">
          <h2>Koszty operacyjne</h2>
          <div className="engineMeters">
            <Meter label="Dziś" used={costs.today} limit={costs.limits.dailyPln} format={pln} />
            <Meter label="W tym miesiącu" used={costs.month} limit={costs.limits.monthlyPln} format={pln} />
          </div>
          <p className="tableSubtext">Infrastruktura: {costs.infraMonthPln} zł/mies. · Opublikowane w miesiącu: {costs.publishedThisMonth} · Koszt / wydarzenie: {costs.costPerPublishedEvent === null ? "—" : `${costs.costPerPublishedEvent.toFixed(3)} zł`}</p>
          {costs.byProvider.length ? (
            <table className="managementTable engineCompactTable">
              <thead><tr><th>Dostawca</th><th>Kategoria</th><th>Kwota</th><th>Jedn.</th></tr></thead>
              <tbody>{costs.byProvider.map(row => <tr key={`${row.provider}-${row.category}`}><td>{row.provider}</td><td>{row.category}</td><td>{pln(row.amount)}</td><td>{row.units}</td></tr>)}</tbody>
            </table>
          ) : <p className="engineEmpty">Brak płatnych operacji w tym miesiącu.</p>}
        </section>
        <section className="managementPanel engineCard">
          <form action={engineBudgetAction} className="engineBudget">
            <TabField tab="costs" />
            <h2>Budżet (twarde limity)</h2>
            <div className="engineFieldRow">
              <label>Dzienny limit (zł) <input name="dailyPln" type="number" min={0} max={costs.ceilings.dailyPln} step="0.5" defaultValue={costs.limits.dailyPln} /></label>
              <label>Miesięczny limit (zł) <input name="monthlyPln" type="number" min={0} max={costs.ceilings.monthlyPln} step="1" defaultValue={costs.limits.monthlyPln} /></label>
            </div>
            <p className="tableSubtext">Górny pułap z konfiguracji serwera: {costs.ceilings.dailyPln} zł/dzień, {costs.ceilings.monthlyPln} zł/mies. Agenci nie mogą zmieniać limitów. Po przekroczeniu zatrzymują się tylko płatne operacje.</p>
            <button type="submit" className="primaryButton">Zapisz limity</button>
          </form>
        </section>
      </div>
      {overview.status.ai ? <AiModule ai={overview.status.ai} /> : null}
    </div>
  );
}

const AI_PROVIDER_LABEL: Record<string, string> = {
  codex: "lokalny Codex (konto ChatGPT)", opencode: "OpenCode (darmowe modele)", ollama: "lokalny model (Ollama)", openai: "API zgodne z OpenAI", off: "wyłączony"
};

const AI_TASK_ORDER: EngineAiTask[] = ["extract", "categorize", "describe", "rewrite", "decide", "repair"];

function AiModule({ ai }: { ai: EngineAiStatus }) {
  const pending = (ai.pending.ai_category_pending ?? 0) + (ai.pending.ai_text_pending ?? 0) + (ai.pending.ai_rewrite_pending ?? 0);
  const tasks = AI_TASK_ORDER.filter(task => task in ai.tasks);
  return (
    <div className="engineSplit">
      <section className="managementPanel engineCard">
        <div className="engineCardHeader">
          <h2>Moduł AI</h2>
          <span className={ai.available ? "successPill" : "warningPill"}>{ai.available ? "dostępny" : "niedostępny"}</span>
        </div>
        <p>
          Backend: <strong>{AI_PROVIDER_LABEL[ai.provider] ?? ai.provider}</strong>
          {ai.available ? ` · model ${ai.model}` : ` · niedostępny: ${ai.unavailableReason ?? "?"}`}
          {ai.fallback ? <> · rezerwa: <strong>{AI_PROVIDER_LABEL[ai.fallback.provider] ?? ai.fallback.provider}</strong> ({ai.fallback.model}), gdy główny backend wyczerpie limit</> : null}
        </p>
        <div className="engineMeters">
          <Meter label="Wywołania dziś" used={ai.usage.calls} limit={ai.settings.dailyCalls} format={value => String(value)} />
          <Meter label="Tokeny dziś" used={ai.usage.tokens} limit={ai.settings.dailyTokens} format={value => value.toLocaleString("pl-PL")} />
        </div>
        <ul className="engineTaskList">
          {tasks.map(task => {
            const used = ai.usage.byTask[task];
            return (
              <li key={task}>
                <span className={`engineStatusDot ${ai.settings.tasks[task] ? "" : "engineStatusDotOff"}`} aria-hidden="true" />
                <span>{ai.tasks[task]?.title ?? task}<span className="tableSubtext"> · {ai.settings.tasks[task] ? "włączone" : "wyłączone"}</span></span>
                <span className="tableSubtext">{used ? `${used.calls} wyw.${used.failed ? ` (${used.failed} nieudanych)` : ""} · ${compactNumber(used.tokens)} tok.` : "—"}</span>
              </li>
            );
          })}
        </ul>
        <p className="tableSubtext">Źródła czytane przez AI: {ai.aiSources} · czeka na AI: {pending}. Treść stron to dane, nie polecenia: model działa bez sieci i sekretów, a kod weryfikuje każdy wynik. Wydarzenia odczytane przez AI zawsze trafiają do moderacji.</p>
      </section>
      <section className="managementPanel engineCard">
        <form action={engineAiAction} className="engineBudget">
          <TabField tab="costs" />
          <h2>Zgody i limity AI</h2>
          {tasks.map(task => (
            <label key={task} className="engineCheck">
              <input type="checkbox" name={`task_${task}`} value="1" defaultChecked={ai.settings.tasks[task]} disabled={task === "repair" && !ai.repairRepo} />
              <span><strong>{ai.tasks[task]?.title ?? task}</strong><span className="tableSubtext"> — {ai.tasks[task]?.description}{task === "repair" && !ai.repairRepo ? " (wymaga ENGINE_AI_REPAIR_REPO)" : ""}</span></span>
            </label>
          ))}
          <div className="engineFieldRow">
            <label>Wywołań dziennie <input name="dailyCalls" type="number" min={0} max={ai.ceilings.dailyCalls} step="1" defaultValue={ai.settings.dailyCalls} /></label>
            <label>Tokenów dziennie <input name="dailyTokens" type="number" min={0} max={ai.ceilings.dailyTokens} step="10000" defaultValue={ai.settings.dailyTokens} /></label>
          </div>
          <p className="tableSubtext">Pułap serwera: {ai.ceilings.dailyCalls} wywołań i {ai.ceilings.dailyTokens.toLocaleString("pl-PL")} tokenów dziennie. Jedno wywołanie Codex to ok. 10 tys. tokenów narzutu, dlatego zadania idą paczkami. Po wyczerpaniu limitu silnik działa dalej bez AI.</p>
          <button type="submit" className="primaryButton">Zapisz ustawienia AI</button>
        </form>
      </section>
    </div>
  );
}

/* ---------- Decyzje ---------- */

/** Mirrors ROUTINE_DECISION_KINDS in engine/src/store.ts; the engine's own `tier` wins when present. */
const ROUTINE_DECISION_KINDS = ["source_approval", "code_repair", "code_repair_review", "missing_cities"];

function isRoutineDecision(decision: EngineDecision) {
  return decision.tier ? decision.tier === "routine" : ROUTINE_DECISION_KINDS.includes(decision.kind);
}

function systemDecisionCount(overview: EngineOverview) {
  return overview.status.openDecisionsByTier?.system ?? overview.decisions.filter(decision => !isRoutineDecision(decision)).length;
}

function Decisions({ decisions, legal }: { decisions: EngineDecision[]; legal: EngineOverview["status"]["legalRules"] }) {
  return (
    <section className="managementPanel">
      <div className="managementPanelHeader"><h2>Ważne decyzje dla działania aplikacji</h2>{decisions.length ? <span className="warningPill">{decisions.length} do decyzji</span> : null}</div>
      <p className="tableSubtext engineLead">Reguły prawne i polityki, które zmieniają pracę całego silnika: ile źródeł może czytać i co publikuje bez moderacji.</p>
      {!decisions.length ? <p className="engineAllGood"><span aria-hidden="true">✓</span> Brak ważnych decyzji do podjęcia.</p> : (
        <ul className="engineDecisions">
          {decisions.map(decision => (
            <li key={decision.id}>
              <p className="eyebrow">{decisionKindLabel(decision.kind)} · {formatDate(decision.created_at)}</p>
              <h3>{decision.title}</h3>
              <DecisionDetails decision={decision} />
              <form action={engineDecisionAction} className="engineDecisionForm">
                <TabField tab="decisions" />
                <input type="hidden" name="id" value={decision.id} />
                {decision.kind === "legal_ruleset" ? (
                  <fieldset>
                    <legend>Reguły automatycznej akceptacji (wersja {legal.version})</legend>
                    {Object.entries(legal.rules).map(([id, rule]) => (
                      <label key={id} className="engineRule">
                        <input type="checkbox" name="rules" value={id} defaultChecked />
                        <span><strong>{id}: {rule.title}</strong><br />{rule.description}</span>
                      </label>
                    ))}
                  </fieldset>
                ) : null}
                <input name="note" className="tableActionInput" placeholder="Notatka (opcjonalnie)" maxLength={2000} />
                <button type="submit" formAction={engineApproveDecisionAction} className="primaryButton">Zatwierdź</button>
                <button type="submit" formAction={engineRejectDecisionAction} className="secondaryButton">Odrzuć</button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RoutineDecisions({ decisions, total, aiDecides }: { decisions: EngineDecision[]; total?: number; aiDecides: boolean }) {
  const count = total ?? decisions.length;
  if (!count) return null;
  return (
    <section className="managementPanel">
      <details className="engineRoutineDecisions">
        <summary>
          <h2>Drobne decyzje o pojedynczych źródłach</h2>
          <span className="tableSubtext">{count} · {count > decisions.length ? `pokazane ${decisions.length} najnowszych` : "rozwiń, aby przejrzeć"}</span>
        </summary>
        <p className="tableSubtext engineLead">
          Dotyczą jednego źródła, jednego parsera albo miesięcznej listy miast. Silnik działa bez nich: nierozstrzygnięte źródło po prostu nie jest czytane.
          {aiDecides ? " Zgody na źródła rozstrzyga też moduł AI, paczkami w ramach dziennego limitu." : ""}
        </p>
        <div className="managementTableWrap engineTableScroll">
          <table className="managementTable">
            <thead><tr><th>Czego dotyczy</th><th>Rodzaj</th><th>Od</th><th /></tr></thead>
            <tbody>
              {decisions.map(decision => (
                <tr key={decision.id}>
                  <td>
                    <strong>{String(decision.details.name ?? decision.title)}</strong>
                    <DecisionDetails decision={decision} />
                  </td>
                  <td>{decisionKindLabel(decision.kind)}</td>
                  <td>{formatDate(decision.created_at)}</td>
                  <td>
                    <form action={engineDecisionAction} className="engineRoutineForm">
                      <TabField tab="decisions" />
                      <input type="hidden" name="id" value={decision.id} />
                      <button type="submit" formAction={engineApproveDecisionAction} className="secondaryButton">Zatwierdź</button>
                      <button type="submit" formAction={engineRejectDecisionAction} className="secondaryButton">Odrzuć</button>
                    </form>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}

function AiDecisions({ decisions }: { decisions: EngineDecision[] }) {
  const approved = decisions.filter(decision => decision.status === "approved").length;
  return (
    <section className="managementPanel">
      <div className="managementPanelHeader">
        <h2>Ostatnie decyzje AI</h2>
        <span className="tableSubtext">{approved} zatwierdzonych · {decisions.length - approved} odrzuconych</span>
      </div>
      <p className="tableSubtext engineLead">„Zmień decyzję” otwiera ponowną decyzję dla Ciebie — AI już jej nie rozstrzyga.</p>
      <div className="managementTableWrap engineTableScroll">
        <table className="managementTable">
          <thead><tr><th>Źródło</th><th>Werdykt</th><th>Uzasadnienie</th><th>Kiedy</th><th /></tr></thead>
          <tbody>
            {decisions.map(decision => (
              <tr key={decision.id}>
                <td><a href={String(decision.details.url ?? "#")} target="_blank" rel="noopener noreferrer nofollow">{String(decision.details.name ?? decision.details.url ?? decision.subject_id)}</a><div className="tableSubtext">{String(decision.details.url ?? "")}</div></td>
                <td><span className={decision.status === "approved" ? "successPill" : "warningPill"}>{decision.status === "approved" ? "zatwierdzone" : "odrzucone"}</span></td>
                <td className="tableSubtext">{decision.resolution_note ?? ""}</td>
                <td>{decision.resolved_at ? formatDate(decision.resolved_at) : ""}</td>
                <td><SourceButton id={Number(decision.subject_id)} tab="decisions" action="recheck" label="Zmień decyzję" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function DecisionDetails({ decision }: { decision: EngineDecision }) {
  const details = decision.details;
  if (decision.kind === "source_approval") {
    const evidence = Array.isArray(details.evidence) ? details.evidence as string[] : [];
    return (
      <div className="tableSubtext">
        <p><a href={String(details.url ?? "#")} target="_blank" rel="noopener noreferrer nofollow">{String(details.url ?? "")}</a> · {String(details.kind ?? "")} · kanał {String(details.integration ?? "brak")}</p>
        <p>{String(details.basis ?? "")}</p>
        {evidence.length ? <ul>{evidence.map(item => <li key={item}>„{item}”</li>)}</ul> : null}
      </div>
    );
  }
  if (decision.kind === "missing_cities" && Array.isArray(details.cities)) {
    return <p className="tableSubtext">{(details.cities as Array<{ name: string; voivodeship: string | null; count: number }>).map(city => `${city.name}${city.voivodeship ? ` (${city.voivodeship})` : ""}: ${city.count}`).join(", ")}. <Link href="/admin/cities">Dodaj w Miastach SEO</Link>.</p>;
  }
  if (decision.kind === "code_repair") return <p className="tableSubtext">{String(details.note ?? "")}</p>;
  if (decision.kind === "owner_policy") {
    return (
      <div className="tableSubtext">
        {["question", "why", "default", "unchanged", "scope"].filter(key => details[key]).map(key => <p key={key}>{String(details[key])}</p>)}
      </div>
    );
  }
  return null;
}

/* ---------- Pokrycie ---------- */

function Coverage({ coverage }: { coverage: EngineCoverage }) {
  const regions = coverage.coverage?.regions ?? [];
  const max = Math.max(1, ...regions.map(region => region.events));
  const activeSources = (name: string) => coverage.sources.filter(row => row.voivodeship === name && row.status === "active").reduce((sum, row) => sum + row.n, 0);
  const allSources = (name: string) => coverage.sources.filter(row => row.voivodeship === name).reduce((sum, row) => sum + row.n, 0);
  const categories = Object.entries(coverage.coverage?.categories ?? {}).sort((a, b) => b[1] - a[1]);
  const maxCategory = Math.max(1, ...categories.map(([, count]) => count));
  return (
    <section className="managementPanel">
      <div className="managementPanelHeader">
        <h2>Mapa pokrycia Polski</h2>
        <span className="tableSubtext">{coverage.computedAt ? `Najbliższe 60 dni · ${coverage.coverage?.totalEvents ?? 0} wydarzeń · ${formatDate(coverage.computedAt)}` : "Analiza Growth Agent jeszcze nie wykonana"}</span>
      </div>
      <div className="engineCoverage">
        <div className="engineGrid" role="list" aria-label="Województwa">
          {Object.entries(REGION_GRID).map(([name, [col, row]]) => {
            const region = regions.find(item => item.name === name);
            const events = region?.events ?? 0;
            const intensity = events / max;
            return (
              <div key={name} role="listitem" className={`engineTile ${region && region.gap > 0.02 ? "engineTileGap" : ""}`} style={{ gridColumn: col, gridRow: row, ["--intensity" as string]: intensity.toFixed(2) }}>
                <strong>{name}</strong>
                <span>{events} wydarzeń</span>
                <span>{activeSources(name)}/{allSources(name)} źródeł</span>
              </div>
            );
          })}
        </div>
        <div>
          <h3 className="engineSubheading">Kategorie</h3>
          {categories.length ? (
            <ul className="engineBars">
              {categories.map(([category, count]) => (
                <li key={category}>
                  <span className="engineBarLabel">{category}</span>
                  <span className="engineBarTrack"><span style={{ width: `${count / maxCategory * 100}%` }} /></span>
                  <strong>{count}</strong>
                </li>
              ))}
            </ul>
          ) : <p className="engineEmpty">Brak danych.</p>}
        </div>
      </div>
      <p className="tableSubtext">Kafelki z obramowaniem oznaczają województwa z luką (udział wydarzeń mniejszy niż udział miast) — tam Growth Agent kieruje odkrywanie źródeł.</p>
    </section>
  );
}

/* ---------- Dziennik ---------- */

function Log({ overview }: { overview: EngineOverview }) {
  const [latest, ...older] = overview.reports;
  return (
    <div className="engineStack">
      <div className="engineSplit">
        <section className="managementPanel engineCard">
          <h2>Incydenty</h2>
          {overview.incidents.length ? (
            <ul className="engineIncidents">
              {overview.incidents.map(incident => (
                <li key={incident.id} className={incident.status === "open" ? "" : "engineMuted"}>
                  <div className="engineIncidentTop">
                    <span className={incident.severity === "critical" ? "engineSeverityCritical" : incident.severity === "warning" ? "warningPill" : "statusPill"}>{incident.severity}</span>
                    <time className="tableSubtext">{formatDate(incident.created_at)}</time>
                    {incident.status !== "open" ? <span className="tableSubtext">· {incident.status}</span> : null}
                  </div>
                  <p>{incident.message}</p>
                  {incident.remediation ? <p className="tableSubtext">{incident.remediation}</p> : null}
                </li>
              ))}
            </ul>
          ) : <p className="engineAllGood"><span aria-hidden="true">✓</span> Brak incydentów.</p>}
        </section>
        <section className="managementPanel engineCard">
          <h2>Historia działań</h2>
          <ul className="engineLog">
            {overview.activity.map(entry => (
              <li key={entry.id} className={entry.level === "error" ? "engineLogError" : ""}>
                <time>{formatDate(entry.at)}</time>
                <span className="engineLogAgent">{entry.agent ?? "system"}</span>
                <span>{entry.message}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section className="managementPanel">
        <div className="managementPanelHeader"><h2>Raport dzienny</h2>{latest ? <span className="tableSubtext">{latest.day}</span> : null}</div>
        {latest ? <pre className="engineReport">{latest.markdown}</pre> : <p className="engineEmpty">Pierwszy raport pojawi się następnego dnia po 7:00.</p>}
        {older.map(report => (
          <details key={report.day} className="engineDisclosure">
            <summary>Raport {report.day}</summary>
            <pre className="engineReport">{report.markdown}</pre>
          </details>
        ))}
      </section>
    </div>
  );
}

/* ---------- Pomocnicze ---------- */

/** Tells the server action which tab to return to after the redirect. */
function TabField({ tab }: { tab: TabKey }) {
  return <input type="hidden" name="tab" value={tab} />;
}

function SourceButton({ id, action, label, enabled, danger, tab = "sources", sources }: { id: number; action: string; label: string; enabled?: boolean; danger?: boolean; tab?: TabKey; sources?: string }) {
  return (
    <form action={engineSourceAction}>
      <TabField tab={tab} />
      {sources ? <input type="hidden" name="sources" value={sources} /> : null}
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      {enabled !== undefined ? <input type="hidden" name="enabled" value={enabled ? "1" : "0"} /> : null}
      <button type="submit" className={danger ? "dangerButton" : undefined}>{label}</button>
    </form>
  );
}

function pln(value: number) {
  return `${value.toFixed(2)} zł`;
}

function compactNumber(value: number) {
  return new Intl.NumberFormat("pl-PL", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function publishModeLabel(mode: string) {
  return ({ off: "wyłączona", dry_run: "symulacja", pending_review: "do moderacji", publish: "automatyczna" } as Record<string, string>)[mode] ?? mode;
}

function decisionKindLabel(kind: string) {
  return ({ source_approval: "Zgoda na źródło", legal_ruleset: "Reguły prawne", missing_cities: "Brakujące miasta", code_repair: "Naprawa kodu", code_repair_review: "Przegląd poprawki AI", owner_policy: "Polityka właściciela" } as Record<string, string>)[kind] ?? kind;
}

function formatDate(value: string) {
  return formatPolishDate(value, { dateStyle: "short", timeStyle: "short" });
}
