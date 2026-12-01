"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { jobLabel } from "@/components/EngineLivePanel";
import type { EngineConsole as EngineConsolePayload, EngineConsoleEntry, EngineRuntimeBeat } from "@/lib/engine-control";

// "Konsola" tab on /admin/engine: a live, agent-style stream of what the Event Engine does —
// every job start/finish/failure, every log line and request — plus a status line that says
// plainly whether the engine is working, waiting, stopped or silent. Polls
// /api/admin/engine/console?after=<cursor> every 2 s while the tab is visible.

const POLL_MS = 2_000;
const ERROR_POLL_MS = 5_000;
const MAX_LINES = 2_000;
/** A runtime that wrote no heartbeat for this long is reported as silent (it beats every 5 s). */
const SILENT_AFTER_S = 30;

type Filter = "all" | "jobs" | "net" | "problems";
const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Wszystko" },
  { key: "jobs", label: "Zadania" },
  { key: "net", label: "Sieć" },
  { key: "problems", label: "Ostrzeżenia i błędy" }
];

const KIND_ICON: Record<EngineConsoleEntry["kind"], string> = {
  start: "▶", done: "✓", retry: "↻", fail: "✗", defer: "⏸", log: "•", fetch: "↗", system: "◆"
};

const KIND_LABEL: Record<EngineConsoleEntry["kind"], string> = {
  start: "start", done: "zakończone", retry: "błąd, ponowi", fail: "nieudane", defer: "odłożone", log: "wpis", fetch: "żądanie", system: "system"
};

const ROLE_LABEL: Record<string, string> = { all: "silnik", worker: "worker", publisher: "publisher" };

const TIME = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function clock(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : TIME.format(date);
}

function duration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const seconds = ms / 1000;
  if (seconds < 60) return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${Math.round(seconds % 60)} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function ago(seconds: number): string {
  if (seconds < 2) return "przed chwilą";
  if (seconds < 60) return `${Math.round(seconds)} s temu`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min temu`;
  return `${Math.floor(seconds / 3600)} h temu`;
}

function matches(entry: EngineConsoleEntry, filter: Filter, agent: string): boolean {
  if (agent && entry.agent !== agent) return false;
  if (filter === "jobs") return entry.kind !== "fetch" && entry.kind !== "log";
  if (filter === "net") return entry.kind === "fetch";
  if (filter === "problems") return entry.level === "warn" || entry.level === "error";
  return true;
}

type Health = { tone: "ok" | "idle" | "warn" | "bad"; title: string; detail: string };

/** Plain-language state of the engine from the latest payload; ages use the server clock. */
function health(data: EngineConsolePayload | null, connectionError: string | null, failingSince: number | null, nowMs: number, skewMs: number): Health {
  if (connectionError && /zwrócił 404/.test(connectionError)) {
    return { tone: "warn", title: "Silnik działa w starszej wersji bez konsoli", detail: "Konsola zacznie działać po restarcie silnika z aktualnym kodem (GET /api/console)." };
  }
  if (connectionError && (!data || (failingSince !== null && nowMs - failingSince > 10_000))) {
    return { tone: "bad", title: "Brak połączenia z silnikiem", detail: connectionError };
  }
  if (!data) return { tone: "idle", title: "Łączenie z silnikiem…", detail: "Pobieram pierwsze wpisy." };
  const serverNow = nowMs - skewMs;
  if (data.kill.active) {
    return { tone: "bad", title: "Silnik zatrzymany wyłącznikiem awaryjnym", detail: data.kill.reason ?? "Wznów go przyciskiem u góry strony." };
  }
  const beats = data.beats.filter(beat => beat.role !== "control");
  if (!beats.length) return { tone: "warn", title: "Silnik nie wysłał jeszcze sygnału życia", detail: "Wymaga silnika z konsolą na żywo (po restarcie pojawi się w ciągu kilku sekund)." };
  const age = (beat: EngineRuntimeBeat) => (serverNow - Date.parse(beat.at)) / 1000;
  const stopped = beats.filter(beat => beat.state === "stopped");
  const silent = beats.filter(beat => beat.state !== "stopped" && age(beat) > SILENT_AFTER_S);
  if (stopped.length === beats.length) {
    return { tone: "bad", title: "Proces silnika zatrzymany", detail: `Ostatni sygnał ${ago(age(stopped[0]))}. Jeśli to nie restart — sprawdź serwer (RUNBOOK).` };
  }
  if (silent.length) {
    const names = silent.map(beat => ROLE_LABEL[beat.role] ?? beat.role).join(", ");
    return { tone: "bad", title: `Brak sygnału życia: ${names}`, detail: `Ostatni sygnał ${ago(Math.min(...silent.map(age)))}. Proces mógł się zawiesić albo wysypać.` };
  }
  if (beats.some(beat => beat.state === "vpn")) return { tone: "warn", title: "Wstrzymany: VPN nie działa", detail: "Bez VPN silnik nie wysyła żadnych żądań. Włącz VPN — praca ruszy sama." };
  if (beats.some(beat => beat.state === "waking")) return { tone: "warn", title: "Wznawia pracę po uśpieniu komputera", detail: "Start za kilkadziesiąt sekund, gdy sieć wróci." };
  const capacity = beats.reduce((sum, beat) => sum + beat.capacity, 0);
  if (data.running.length) {
    return { tone: "ok", title: `Pracuje · ${data.running.length} ${data.running.length === 1 ? "zadanie" : "zadań"} w toku`, detail: `Wykorzystane sloty: ${data.running.length}/${capacity} · w kolejce: ${data.queued.due} · zakończone w ostatniej godzinie: ${data.doneLastHour}` };
  }
  return {
    tone: "idle", title: "Czeka na kolejne zadania",
    detail: `Silnik działa, ale nic teraz nie wykonuje · zaplanowane na później: ${Math.max(0, data.queued.total - data.queued.due)} · zakończone w ostatniej godzinie: ${data.doneLastHour}`
  };
}

type Props = { agentTitles: Record<string, string> };

export default function EngineConsole({ agentTitles }: Props) {
  const [data, setData] = useState<EngineConsolePayload | null>(null);
  const [lines, setLines] = useState<EngineConsoleEntry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [failingSince, setFailingSince] = useState<number | null>(null);
  const [skewMs, setSkewMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [paused, setPaused] = useState(false);
  const [filter, setFilter] = useState<Filter>("all");
  const [agent, setAgent] = useState("");
  const [unseen, setUnseen] = useState(0);
  const cursor = useRef<number | null>(null);
  const view = useRef({ filter, agent });
  view.current = { filter, agent };
  const inFlight = useRef(false);
  const stick = useRef(true);
  const rootRef = useRef<HTMLElement>(null);
  const feedRef = useRef<HTMLDivElement>(null);

  const agentTitle = useCallback((name: string | null) => (name ? agentTitles[name] ?? name : "system"), [agentTitles]);

  const pull = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      let rounds = 0;
      let more = true;
      while (more && rounds < 4) {
        rounds += 1;
        const query = cursor.current === null ? "" : `?after=${cursor.current}`;
        const response = await fetch(`/api/admin/engine/console${query}`, { cache: "no-store" });
        const payload = await response.json().catch(() => ({})) as EngineConsolePayload & { error?: string };
        if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
        // An engine restored from backup or a fresh database restarts ids: start over.
        const reset = cursor.current !== null && payload.cursor < cursor.current;
        cursor.current = payload.cursor;
        more = payload.more;
        setData(payload);
        setSkewMs(Date.now() - Date.parse(payload.generatedAt));
        if (payload.entries.length || reset) {
          setLines(previous => [...(reset ? [] : previous), ...payload.entries].slice(-MAX_LINES));
          const fresh = payload.entries.filter(entry => matches(entry, view.current.filter, view.current.agent)).length;
          if (!stick.current && fresh) setUnseen(count => count + fresh);
        }
      }
      // Far behind (tab hidden for long): jump to the latest entries instead of replaying everything.
      if (more) cursor.current = null;
      setError(null);
      setFailingSince(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Nie udało się pobrać konsoli.");
      setFailingSince(since => since ?? Date.now());
    } finally {
      inFlight.current = false;
    }
  }, []);

  const visible = useCallback(() => document.visibilityState === "visible" && !rootRef.current?.closest("[hidden]"), []);

  useEffect(() => {
    if (paused) return;
    let timer: number | undefined;
    let stopped = false;
    const loop = async () => {
      if (visible()) await pull();
      if (!stopped) timer = window.setTimeout(loop, error ? ERROR_POLL_MS : POLL_MS);
    };
    void loop();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [paused, pull, visible, error]);

  // One-second clock for elapsed timers and "last signal" ages.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const shown = useMemo(() => lines.filter(entry => matches(entry, filter, agent)), [lines, filter, agent]);

  useEffect(() => {
    const feed = feedRef.current;
    if (feed && stick.current) feed.scrollTop = feed.scrollHeight;
  }, [shown, data?.running.length]);

  const onScroll = () => {
    const feed = feedRef.current;
    if (!feed) return;
    const atBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 40;
    stick.current = atBottom;
    if (atBottom) setUnseen(0);
  };

  const jumpToEnd = () => {
    const feed = feedRef.current;
    stick.current = true;
    setUnseen(0);
    if (feed) feed.scrollTop = feed.scrollHeight;
  };

  const state = health(data, error, failingSince, nowMs, skewMs);
  const lastEntry = lines[lines.length - 1];
  const lastActivityAge = lastEntry ? (nowMs - skewMs - Date.parse(lastEntry.at)) / 1000 : null;
  const agents = useMemo(() => [...new Set(lines.map(entry => entry.agent).filter((name): name is string => Boolean(name)))].sort(), [lines]);
  const running = (data?.running ?? []).filter(job => !agent || job.agent === agent);

  return (
    <section ref={rootRef} className="managementPanel engineConsole" aria-labelledby="engine-console-title">
      <div className={`engineConsoleStatus engineConsoleStatus-${state.tone}`} role="status" aria-live="polite">
        <span className={`engineConsoleBeacon ${paused ? "engineConsoleBeaconPaused" : ""}`} aria-hidden="true" />
        <div className="engineConsoleStatusText">
          <h2 id="engine-console-title">{paused ? "Konsola wstrzymana" : state.title}</h2>
          <p>
            {paused ? "Nie pobieram nowych wpisów. Silnik pracuje dalej." : state.detail}
            {!paused && lastActivityAge !== null ? <> · ostatni wpis {ago(Math.max(0, lastActivityAge))}</> : null}
          </p>
        </div>
      </div>

      <div className="engineConsoleToolbar">
        <div className="engineConsoleFilters" role="group" aria-label="Filtr wpisów">
          {FILTERS.map(item => (
            <button key={item.key} type="button" aria-pressed={filter === item.key} className={`engineConsoleChip ${filter === item.key ? "engineConsoleChipActive" : ""}`} onClick={() => setFilter(item.key)}>
              {item.label}
            </button>
          ))}
        </div>
        <div className="engineConsoleActions">
          <label className="engineConsoleSelect">
            <span className="srOnly">Agent</span>
            <select value={agent} onChange={event => setAgent(event.target.value)}>
              <option value="">Wszyscy agenci</option>
              {agents.map(name => <option key={name} value={name}>{agentTitle(name)}</option>)}
            </select>
          </label>
          <button type="button" className="secondaryButton" onClick={() => setPaused(value => !value)}>{paused ? "Wznów" : "Wstrzymaj"}</button>
          <button type="button" className="secondaryButton" onClick={() => { setLines([]); setUnseen(0); }}>Wyczyść</button>
        </div>
      </div>

      <div className="engineConsoleFeedWrap">
        <div ref={feedRef} className="engineConsoleFeed" onScroll={onScroll} role="log" aria-label="Przebieg pracy silnika" aria-live="off">
          {!shown.length ? (
            <p className="engineConsoleEmpty">{data ? (lines.length ? "Brak wpisów dla tego filtra." : "Brak wpisów. Pierwsze pojawią się, gdy silnik zacznie zadanie.") : "Wczytywanie…"}</p>
          ) : shown.map(entry => <ConsoleLine key={entry.id} entry={entry} agentTitle={agentTitle} />)}

          {running.length ? (
            <div className="engineConsoleRunning">
              {running.map(job => (
                <div key={job.id} className="engineConsoleLine engineConsoleLineRunning">
                  <span className="engineConsoleSpinner" aria-hidden="true" />
                  <span className="engineConsoleBody">
                    <span className="engineConsoleAgent">{agentTitle(job.agent)}</span>
                    <strong>{jobLabel(job.type)}</strong>
                    {job.subject ? <span className="engineConsoleSubject">{job.subject}</span> : null}
                    <span className="engineConsoleMs">{duration(Math.max(0, nowMs - skewMs - Date.parse(job.startedAt)))}{job.attempts > 1 ? ` · próba ${job.attempts}` : ""}</span>
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
        {unseen > 0 ? <button type="button" className="engineConsoleJump" onClick={jumpToEnd}>↓ {unseen} {unseen === 1 ? "nowy wpis" : "nowych wpisów"}</button> : null}
      </div>
      <p className="tableSubtext">Konsola pokazuje ostatnie ok. 20 tys. zdarzeń silnika (każde zadanie, wpis i żądanie sieciowe). Pełna historia zostaje w zakładce Dziennik.</p>
    </section>
  );
}

function ConsoleLine({ entry, agentTitle }: { entry: EngineConsoleEntry; agentTitle: (name: string | null) => string }) {
  const isJob = entry.kind === "start" || entry.kind === "done" || entry.kind === "retry" || entry.kind === "fail" || entry.kind === "defer";
  return (
    <div className={`engineConsoleLine engineConsoleKind-${entry.kind} engineConsoleLevel-${entry.level}`}>
      <time dateTime={entry.at} className="engineConsoleTime">{clock(entry.at)}</time>
      <span className="engineConsoleIcon" aria-label={KIND_LABEL[entry.kind]} title={KIND_LABEL[entry.kind]}>{KIND_ICON[entry.kind]}</span>
      <span className="engineConsoleBody">
        <span className="engineConsoleAgent">{agentTitle(entry.agent)}</span>
        {isJob && entry.job_type ? <strong>{jobLabel(entry.job_type)}</strong> : null}
        {isJob && entry.subject ? <span className="engineConsoleSubject">{entry.subject}</span> : null}
        {entry.text ? <span className="engineConsoleText">{entry.text}</span> : null}
        {entry.ms !== null && entry.kind !== "start" ? <span className="engineConsoleMs">{duration(entry.ms)}</span> : null}
      </span>
    </div>
  );
}
