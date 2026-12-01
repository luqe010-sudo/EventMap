"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { EngineLive } from "@/lib/engine-control";

// "Teraz w toku" on /admin/engine: what the Event Engine is doing right now.
// Polls /api/admin/engine/live every 10 s while the tab is visible.

const REFRESH_MS = 10_000;

const JOB_LABELS: Record<string, string> = {
  "ai.categorize_batch": "AI: kategorie dla „inne”",
  "ai.describe_batch": "AI: opisy z faktów",
  "ai.extract_page": "AI: odczyt strony",
  "ai.extract_source": "AI: odczyt źródła",
  "ai.repair": "AI: naprawa parsera",
  "ai.sweep": "AI: przegląd oczekujących",
  "content.write": "Pisze opis",
  "crawl.due": "Planuje pobrania",
  "crawl.page": "Pobiera stronę wydarzenia",
  "site.explore_due": "Wybiera strony do eksploracji",
  "site.explore": "Eksploruje strony (Crawlee)",
  "crawl.source": "Pobiera kalendarz źródła",
  "discovery.probe": "Sprawdza stronę pod kątem kalendarza",
  "discovery.probe_due": "Planuje sondowanie stron",
  "discovery.seed": "Wczytuje listę znanych źródeł",
  "discovery.wikidata": "Pobiera instytucje z Wikidata",
  "discovery.wikidata_cycle": "Planuje odświeżenie Wikidata",
  "extract.raw": "Wyodrębnia wydarzenia",
  "finance.rollup": "Podsumowuje koszty",
  "geo.resolve": "Ustala miasto i pinezkę",
  "geo.verify_city": "Weryfikuje nowe miasto",
  "growth.analyze": "Analizuje pokrycie Polski",
  "integration.activate": "Włącza nowe źródło (próbka)",
  "legal.recheck_due": "Planuje ponowną weryfikację prawną",
  "legal.review": "Weryfikacja prawna (robots.txt, regulamin)",
  "maintenance.backup": "Kopia zapasowa",
  "maintenance.scan": "Szuka awarii źródeł",
  "publish.cancel": "Oznacza odwołane wydarzenie",
  "publish.candidate": "Zapisuje wydarzenie w serwisie",
  "publish.create_city": "Dodaje miasto",
  "publish.enable_autopublish": "Sprawdza autopublikację źródeł",
  "publish.promote": "Publikuje z moderacji",
  "publish.retract_source": "Wycofuje rekordy źródła",
  "publish.sweep": "Przegląda gotowe do zapisu",
  "quality.check": "Ocenia jakość i kategorię",
  "supervisor.daily_report": "Raport dzienny",
  "supervisor.housekeeping": "Porządki w kolejce"
};

export function jobLabel(type: string): string {
  return JOB_LABELS[type] ?? type;
}

const TIME_FORMAT = new Intl.DateTimeFormat("pl-PL", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", second: "2-digit" });

function clock(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : TIME_FORMAT.format(date);
}

/** Elapsed time relative to the payload's own timestamp, so server and client render the same text. */
function elapsed(from: string, to: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min ${seconds % 60} s` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

type Props = { initial: EngineLive | null; agentTitles: Record<string, string> };

export default function EngineLivePanel({ initial, agentTitles }: Props) {
  const [live, setLive] = useState<EngineLive | null>(initial);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const inFlight = useRef(false);
  const sectionRef = useRef<HTMLElement>(null);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      const response = await fetch("/api/admin/engine/live", { cache: "no-store" });
      const payload = await response.json().catch(() => ({})) as EngineLive & { error?: string };
      if (!response.ok) throw new Error(payload.error ?? `HTTP ${response.status}`);
      setLive(payload);
      setError(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Nie udało się odświeżyć.");
    } finally {
      inFlight.current = false;
    }
  }, []);

  useEffect(() => {
    if (paused) return;
    // Skip while the browser tab is hidden or the panel sits in an inactive engine tab.
    const tick = () => { if (document.visibilityState === "visible" && !sectionRef.current?.closest("[hidden]")) void refresh(); };
    const timer = window.setInterval(tick, REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", tick); };
  }, [paused, refresh]);

  const agentTitle = (name: string) => agentTitles[name] ?? name;

  return (
    <section ref={sectionRef} className="managementPanel engineLive" aria-labelledby="engine-live-title">
      <div className="managementPanelHeader engineLiveHeader">
        <h2 id="engine-live-title">
          <span className={`engineLiveDot ${paused || error ? "engineLiveDotOff" : ""}`} aria-hidden="true" />
          Teraz w toku
        </h2>
        <div className="engineLiveControls">
          <span className="tableSubtext" role="status">
            {error ? <span className="engineDanger">Błąd odświeżania: {error}</span>
              : live ? <>Stan na {clock(live.generatedAt)}{paused ? " · wstrzymane" : " · odświeża co 10 s"}</> : "Brak danych"}
          </span>
          <button type="button" className="secondaryButton" onClick={() => setPaused(value => !value)}>{paused ? "Wznów" : "Wstrzymaj"}</button>
          <button type="button" className="secondaryButton" onClick={() => void refresh()}>Odśwież</button>
        </div>
      </div>

      {!live ? <p className="engineEmpty">Silnik nie udostępnia jeszcze widoku na żywo (wymaga aktualnej wersji silnika z GET /api/live).</p> : (
        <>
          <p className="engineLiveSummary">
            <strong>{live.running.length}</strong> w toku · <strong>{live.queued.due}</strong> czeka na swoją kolej
            {live.queued.total > live.queued.due ? <> (+{live.queued.total - live.queued.due} zaplanowanych na później)</> : null}
            {" "}· <strong>{live.doneLastHour}</strong> zakończonych w ostatniej godzinie
          </p>
          <div className="engineTwoCols engineLiveCols">
            <div>
              <h3>Pracuje nad</h3>
              {live.running.length ? (
                <ul className="engineLiveList">
                  {live.running.map(job => (
                    <li key={job.id}>
                      <span className="engineLiveTask">{jobLabel(job.type)}</span>
                      {job.subject ? <span className="engineLiveSubject">{job.subject}</span> : null}
                      <span className="engineLiveMeta">
                        {agentTitle(job.agent)} · od {elapsed(job.startedAt, live.generatedAt)}{job.attempts > 1 ? ` · próba ${job.attempts}` : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              ) : <p className="engineEmpty">Nic w tej chwili. Silnik czeka na kolejne zaplanowane zadania.</p>}
            </div>
            <div>
              <h3>Ostatnio zakończone</h3>
              {live.recent.length ? (
                <ul className="engineLiveList engineLiveRecent">
                  {live.recent.map(job => (
                    <li key={job.id} className={job.status === "dead" ? "engineLiveFailed" : ""}>
                      <span className="engineLiveTask">
                        <time dateTime={job.finishedAt}>{clock(job.finishedAt)}</time>{" "}
                        <span aria-label={job.status === "dead" ? "nieudane" : "zakończone"}>{job.status === "dead" ? "✗" : "✓"}</span>{" "}
                        {jobLabel(job.type)}
                      </span>
                      {job.subject ? <span className="engineLiveSubject">{job.subject}</span> : null}
                      {job.error ? <span className="engineLiveMeta engineDanger">{job.error}</span> : null}
                    </li>
                  ))}
                </ul>
              ) : <p className="engineEmpty">Brak zakończonych zadań.</p>}
            </div>
          </div>
        </>
      )}
    </section>
  );
}
