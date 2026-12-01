import type { EngineGrowth, EngineScoreDetail } from "@/lib/engine-control";
import { engineGrowthWeightsAction } from "@/lib/engine-control-actions";
import { formatPolishDate } from "@/lib/date-format";

// "Wartość i wzrost" tab of /admin/engine (Event Engine 2.0): what the engine delivers, where it is
// stuck, and the Growth Intelligence rankings. Measured numbers and heuristics are labelled apart.

const WEIGHT_LABELS: Record<string, string> = {
  demand: "Popyt w wyszukiwarkach", popularity: "Popularność wydarzenia i wykonawcy", audience: "Grupa odbiorców",
  timing: "Termin i aktualność", seo: "Potencjał SEO i unikalność", monetization: "Potencjał monetyzacji", gap: "Uzupełnianie braków"
};
const ADAPTER_LABELS: Record<string, string> = {
  html_l5_policy: "Źródła L5 — odczyt HTML czeka na decyzję właściciela", site_errors: "Błędy stron (HTTP, sieć)", no_channel: "Brak kanału po sprawdzeniu ICS/JSON-LD/RSS/WordPress/HTML"
};
const INTEGRATION_LABELS: Record<string, string> = { json_api: "API kalendarza", jsonld: "schema.org", ics: "iCalendar", rss: "RSS", html: "HTML", wp_posts: "WordPress API", sitemap: "Sitemap + schema.org", ai_html: "AI" };

const percent = (value: number | null) => value === null ? "—" : `${value.toLocaleString("pl-PL")}%`;
const pln = (value: number | null) => value === null ? "—" : `${value.toLocaleString("pl-PL", { maximumFractionDigits: 2 })} zł`;

function Why({ detail }: { detail: EngineScoreDetail | null }) {
  if (!detail) return null;
  return (
    <details className="engineWhy">
      <summary>dlaczego? · pewność: {detail.confidence === "high" ? "wysoka" : detail.confidence === "medium" ? "średnia" : "niska (heurystyka)"}</summary>
      <ul>{detail.signals.map(signal => <li key={signal}>{signal}</li>)}</ul>
      <p className="tableSubtext">{Object.entries(detail.parts).map(([key, value]) => `${WEIGHT_LABELS[key] ?? key}: ${Math.round(value * 100)}`).join(" · ")}</p>
    </details>
  );
}

function Stat({ value, label, note }: { value: string | number; label: string; note?: string }) {
  return (
    <div className="managementStat engineKpi">
      <span>{value}</span>
      <p>{label}</p>
      {note ? <p className="engineKpiDelta">{note}</p> : null}
    </div>
  );
}

export default function EngineGrowthPanel({ growth }: { growth: EngineGrowth | null }) {
  if (!growth) return <section className="managementPanel"><p className="engineEmpty">Ta wersja silnika nie udostępnia jeszcze raportu wartości (GET /api/growth). Pojawi się po restarcie silnika z Event Engine 2.0.</p></section>;
  const { value, rankings, bottlenecks, weights, daily } = growth;
  const maxDaily = Math.max(1, ...daily.map(day => day.published + day.pending));
  return (
    <div className="engineStack">
      <section className="engineKpis" aria-label="Wartość dla serwisu">
        <Stat value={value.newPublished.today} label="Nowe publikacje dziś" note={`7 dni: ${value.newPublished.d7} · 30 dni: ${value.newPublished.d30}`} />
        <Stat value={value.avgDailyPublished7} label="Średnio dziennie (7 dni)" note={`w tym z moderacji: ${value.fromModeration.d7}`} />
        <Stat value={value.futurePublishedByEngine} label="Nadchodzące wydarzenia od silnika" note={value.futureOnSite60d === null ? undefined : `w serwisie (60 dni): ${value.futureOnSite60d}`} />
        <Stat value={value.highPotentialUpcoming} label="Wydarzenia o wysokim potencjale (EOS ≥ 70)" />
      </section>

      <section className="engineKpis" aria-label="Skuteczność">
        <Stat value={value.activeSources} label="Aktywne źródła" note={Object.entries(value.integrations).map(([key, count]) => `${INTEGRATION_LABELS[key] ?? key} ${count}`).join(" · ")} />
        <Stat value={percent(value.integrationRate)} label="Skuteczność integracji" note="aktywne / sprawdzone" />
        <Stat value={percent(value.extractionRate)} label="Skuteczność ekstrakcji (30 dni)" note="przeszły jakość / bez duplikatów" />
        <Stat value={percent(value.autopublishRate7)} label="Autopublikacja (7 dni)" note={`koszt 1000 wydarzeń: ${pln(value.costPer1000Pln)}`} />
      </section>

      <div className="engineOverviewGrid">
        <section className="managementPanel engineCard">
          <h2>Ruch organiczny</h2>
          {value.organicTraffic ? <p><strong>{value.organicTraffic.clicks}</strong> kliknięć · {value.organicTraffic.impressions} wyświetleń (Search Console, pomiar)</p> : <p className="tableSubtext">{value.organicTrafficNote}</p>}
          <p className="tableSubtext">Indeks potencjału nadchodzących wydarzeń: <strong>{value.potentialIndex}</strong> — suma ocen EOS / 100. To heurystyka do porównań w czasie, nie prognoza liczby wizyt.</p>
          <p className="tableSubtext">Pokrycie: {value.regionsCovered ?? "—"}/16 województw · {value.categoriesCovered ?? "—"} kategorii.</p>
        </section>
        <section className="managementPanel engineCard">
          <h2>Wąskie gardła</h2>
          {bottlenecks.length ? (
            <ul className="engineAttention">
              {bottlenecks.map(item => <li key={item.key}><span className="engineAttentionCount engineAttentionCount-warn">{item.count}</span><span>{item.label}</span></li>)}
            </ul>
          ) : <p className="engineAllGood"><span aria-hidden="true">✓</span> Brak zatorów.</p>}
        </section>
        <section className="managementPanel engineCard">
          <h2>Ostatnie 30 dni</h2>
          <ul className="engineBars">
            {daily.slice(-14).map(day => (
              <li key={day.day}>
                <span className="engineBarLabel">{day.day.slice(5)}</span>
                <span className="engineBarTrack"><span style={{ width: `${(day.published + day.pending) / maxDaily * 100}%` }} /></span>
                <strong title="nowe publikacje / do moderacji / aktualizacje / duplikaty">{day.published}/{day.pending}/{day.updated}/{day.duplicates}</strong>
              </li>
            ))}
          </ul>
          <p className="tableSubtext">opublikowane / do moderacji / aktualizacje / duplikaty — aktualizacje i duplikaty nie są liczone jako nowe.</p>
        </section>
      </div>

      <section className="managementPanel">
        <div className="managementPanelHeader"><h2>Najbardziej wartościowe nadchodzące wydarzenia</h2><span className="tableSubtext">Event Opportunity Score 0–100, niezależny od oceny jakości</span></div>
        <div className="managementTableWrap engineTableScroll">
          <table className="managementTable">
            <thead><tr><th>EOS</th><th>Wydarzenie</th><th>Termin</th><th>Miasto · kategoria</th><th>Źródło</th></tr></thead>
            <tbody>{rankings.topEvents.map(event => (
              <tr key={event.id}><td><strong>{event.opportunity_score}</strong></td><td>{event.title}<Why detail={event.opportunity_detail} /></td>
                <td>{formatPolishDate(event.start_at, { dateStyle: "short", timeStyle: "short" })}</td><td>{event.city_name ?? "—"} · {event.category_slug ?? "—"}</td><td className="tableSubtext">{event.domain} · {event.status}</td></tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      <div className="engineOverviewGrid">
        <section className="managementPanel engineCard">
          <h2>Najbardziej wartościowe źródła</h2>
          <ol className="engineRanking">{rankings.topSources.map(source => (
            <li key={source.id}><strong>{source.opportunity_score}</strong> {source.name ?? source.domain} <span className="tableSubtext">{INTEGRATION_LABELS[source.integration_type] ?? source.integration_type} · {source.events_published_total} opubl.</span><Why detail={source.opportunity_detail} /></li>
          ))}</ol>
        </section>
        <section className="managementPanel engineCard">
          <h2>Wartościowe źródła czekające na integrację</h2>
          <ol className="engineRanking">{rankings.waitingSources.map(source => (
            <li key={source.id}><strong>{source.opportunity_score}</strong> {source.name ?? source.domain} <span className="tableSubtext">{source.status} · {source.legal_rule ?? "—"}</span><Why detail={source.opportunity_detail} /></li>
          ))}</ol>
        </section>
        <section className="managementPanel engineCard">
          <h2>Co odblokuje najwięcej źródeł</h2>
          <ul className="engineAttention">{rankings.adapters.map(row => (
            <li key={row.reason}><span className="engineAttentionCount engineAttentionCount-warn">{row.sources}</span><span>{ADAPTER_LABELS[row.reason] ?? row.reason}{row.avg_score !== null ? ` · śr. SOS ${row.avg_score}` : ""}</span></li>
          ))}</ul>
        </section>
      </div>

      <div className="engineOverviewGrid">
        <section className="managementPanel engineCard">
          <h2>Kategorie</h2>
          <ul className="engineBars">{rankings.categories.map(category => (
            <li key={category.slug}><span className="engineBarLabel">{category.slug}</span><span className="engineBarTrack"><span style={{ width: `${category.events / Math.max(1, rankings.categories[0]?.events ?? 1) * 100}%` }} /></span><strong>{category.events} · EOS {category.avg_score ?? "—"}</strong></li>
          ))}</ul>
        </section>
        <section className="managementPanel engineCard">
          <h2>Miasta z największym potencjałem wzrostu</h2>
          <ol className="engineRanking">{rankings.cities.map(city => (
            <li key={city.city}><strong>{city.growthRoom}</strong> {city.city} <span className="tableSubtext">silnik: {city.engineEvents} · serwis: {city.siteEvents ?? "—"}</span></li>
          ))}</ol>
          <p className="tableSubtext">Heurystyka: duże miasto i mało wydarzeń w serwisie = najwięcej miejsca na ruch.</p>
        </section>
        <section className="managementPanel engineCard">
          <h2>Wagi oceny potencjału (EOS)</h2>
          <form action={engineGrowthWeightsAction} className="engineWeights">
            <input type="hidden" name="tab" value="growth" />
            {Object.keys(WEIGHT_LABELS).map(key => (
              <label key={key}><span>{WEIGHT_LABELS[key]}</span><input type="number" name={`w_${key}`} min={0} max={100} step={1} defaultValue={weights.current[key] ?? 0} className="tableActionInput" /></label>
            ))}
            <button type="submit" className="primaryButton">Zapisz wagi</button>
          </form>
          <p className="tableSubtext">Wagi są względne (sumują się do dowolnej wartości). {Math.round(weights.explorationShare * 100)}% pracy integracji i sondowania zostaje na eksplorację nowych źródeł.</p>
        </section>
      </div>
    </div>
  );
}
