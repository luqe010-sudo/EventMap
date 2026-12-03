// What value does the engine deliver to MapaImprez.pl? Read model for the panel (Event Engine 2.0).
// New publications are counted once (first time public); updates, duplicates and promotions from
// moderation are reported separately. Traffic is shown only when measured; the potential index is
// a heuristic and labelled as such, never presented as a traffic forecast.

import type { EngineConfig } from "./config.ts";
import { costSummary } from "./budget.ts";
import { type Db, json } from "./db.ts";
import { cityTier, DEFAULT_EVENT_WEIGHTS, eventWeights, EXPLORATION_SHARE, type ScoreDetail } from "./growth.ts";
import { ownerPolicies } from "./owner-policy.ts";
import { recall, warsawDay } from "./store.ts";

function sumMetric(db: Db, key: string, days: number, now: Date): number {
  const from = warsawDay(new Date(now.getTime() - (days - 1) * 86400_000));
  return (db.prepare("SELECT COALESCE(SUM(value), 0) AS n FROM metrics_daily WHERE key = ? AND day >= ?").get(key, from) as { n: number }).n;
}

const detailOf = (value: string | null) => json<ScoreDetail | null>(value, null);

export function growthPayload(db: Db, config: EngineConfig, now: Date = new Date()) {
  const iso = now.toISOString();
  const published = (days: number) => sumMetric(db, "events_published", days, now);
  const promoted = (days: number) => sumMetric(db, "events_promoted", days, now);
  const written = (days: number) => published(days) - promoted(days) + sumMetric(db, "events_pending_review", days, now);
  const futurePublished = (db.prepare("SELECT COUNT(*) AS n FROM candidates WHERE status = 'published' AND json_extract(facts, '$.startAt') > ?").get(iso) as { n: number }).n;
  const potential = (db.prepare("SELECT COALESCE(SUM(opportunity_score), 0) AS s, SUM(opportunity_score >= 70) AS high FROM candidates WHERE status IN ('published','pending_review','ready') AND json_extract(facts, '$.startAt') > ?").get(iso) as { s: number; high: number | null });
  const sources = Object.fromEntries((db.prepare("SELECT status, COUNT(*) AS n FROM sources GROUP BY status").all() as Array<{ status: string; n: number }>).map(row => [row.status, row.n]));
  const integrations = Object.fromEntries((db.prepare("SELECT integration_type, COUNT(*) AS n FROM sources WHERE status = 'active' GROUP BY integration_type").all() as Array<{ integration_type: string; n: number }>).map(row => [row.integration_type, row.n]));
  const attempted = (sources.active ?? 0) + (sources.no_integration ?? 0) + (sources.failing ?? 0);
  const since30 = new Date(now.getTime() - 30 * 86400_000).toISOString();
  const extraction = db.prepare(`SELECT COUNT(*) AS total, SUM(status IN ('published','pending_review','ready','quality_ok','ai_text_pending','ai_rewrite_pending')) AS passed,
      SUM(status = 'duplicate') AS duplicates, SUM(status = 'quality_failed') AS failed FROM candidates WHERE first_seen_at >= ?`).get(since30) as { total: number; passed: number | null; duplicates: number | null; failed: number | null };
  const writes7 = written(7);
  const costs = costSummary(db, config, now);
  const coverage = json<{ totalEvents: number; regions: Array<{ name: string; events: number; sources: number }>; categories: Record<string, number> } | null>(
    (db.prepare("SELECT data FROM coverage ORDER BY id DESC LIMIT 1").get() as { data: string } | undefined)?.data, null);
  const candidates = Object.fromEntries((db.prepare("SELECT status, COUNT(*) AS n FROM candidates GROUP BY status").all() as Array<{ status: string; n: number }>).map(row => [row.status, row.n]));
  const integrationBacklog = (db.prepare("SELECT COUNT(*) AS n FROM jobs WHERE type = 'integration.activate' AND status IN ('queued','running')").get() as { n: number }).n;
  const l5Waiting = (db.prepare("SELECT COUNT(*) AS n FROM sources WHERE status = 'no_integration' AND legal_rule = 'L5_organizer_own_channel'").get() as { n: number }).n;
  const policies = ownerPolicies(db);
  // Publication tiers of upcoming events (tiers.ts): what is published, what waits for data.
  const tierRows = db.prepare(`SELECT COALESCE(tier, '?') AS tier, SUM(status = 'published') AS published, SUM(status IN ('pending_review','ready')) AS waiting,
      SUM(status = 'tier_hold') AS held FROM candidates WHERE COALESCE(json_extract(facts, '$.endAt'), json_extract(facts, '$.startAt')) > ? GROUP BY COALESCE(tier, '?')`)
    .all(iso) as Array<{ tier: string; published: number | null; waiting: number | null; held: number | null }>;
  const tiers = { settings: config.tiers, upcoming: Object.fromEntries(tierRows.map(row => [row.tier, { published: row.published ?? 0, waiting: row.waiting ?? 0, held: row.held ?? 0 }])) };
  const bottlenecks = [
    { key: "integration_backlog", label: "Źródła czekające na integrację", count: integrationBacklog },
    { key: "awaiting_confirmation", label: "Wydarzenia z HTML czekające na potwierdzenie na stronie szczegółów", count: candidates.awaiting_confirmation ?? 0 },
    { key: "pending_review", label: "Wydarzenia w moderacji", count: candidates.pending_review ?? 0 },
    { key: "tier_hold", label: "Wydarzenia poziomu C czekające na uzupełnienie danych (data niepotwierdzona albo mało informacji)", count: candidates.tier_hold ?? 0 },
    { key: "needs_city", label: "Wydarzenia bez rozpoznanego miasta", count: candidates.needs_city ?? 0 },
    { key: "needs_geo", label: "Wydarzenia czekające na pinezkę (stary stan, przetwarzane ponownie)", count: candidates.needs_geo ?? 0 },
    ...(policies.html_l5 ? [] : [{ key: "l5_html_policy", label: "Źródła L5 bez kanału strukturalnego — odczyt HTML czeka na decyzję właściciela", count: l5Waiting }])
  ].filter(item => item.count > 0).sort((a, b) => b.count - a.count);

  const topSources = (db.prepare(`SELECT id, domain, name, integration_type, status, opportunity_score, opportunity_detail, events_published_total FROM sources
    WHERE status = 'active' AND opportunity_score IS NOT NULL ORDER BY opportunity_score DESC LIMIT 15`).all() as Array<{ id: number; domain: string; name: string | null; integration_type: string; status: string; opportunity_score: number; opportunity_detail: string | null; events_published_total: number }>)
    .map(row => ({ ...row, opportunity_detail: detailOf(row.opportunity_detail) }));
  const waitingSources = (db.prepare(`SELECT id, domain, name, status, legal_rule, opportunity_score, opportunity_detail, last_error FROM sources
    WHERE status IN ('no_integration','approved') AND opportunity_score IS NOT NULL ORDER BY opportunity_score DESC LIMIT 15`).all() as Array<{ id: number; domain: string; name: string | null; status: string; legal_rule: string | null; opportunity_score: number; opportunity_detail: string | null; last_error: string | null }>)
    .map(row => ({ ...row, opportunity_detail: detailOf(row.opportunity_detail) }));
  const topEvents = (db.prepare(`SELECT c.id, json_extract(c.facts, '$.title') AS title, json_extract(c.facts, '$.startAt') AS start_at, c.city_name, c.category_slug, c.status,
      c.opportunity_score, c.opportunity_detail, s.domain FROM candidates c JOIN sources s ON s.id = c.source_id
    WHERE c.status IN ('published','pending_review','ready') AND json_extract(c.facts, '$.startAt') > ? AND c.opportunity_score IS NOT NULL
    ORDER BY c.opportunity_score DESC LIMIT 15`).all(iso) as Array<{ id: number; title: string; start_at: string; city_name: string | null; category_slug: string | null; status: string; opportunity_score: number; opportunity_detail: string | null; domain: string }>)
    .map(row => ({ ...row, opportunity_detail: detailOf(row.opportunity_detail) }));
  const categories = db.prepare(`SELECT category_slug AS slug, COUNT(*) AS events, ROUND(AVG(opportunity_score)) AS avg_score FROM candidates
    WHERE status IN ('published','pending_review','ready') AND json_extract(facts, '$.startAt') > ? AND category_slug IS NOT NULL GROUP BY category_slug ORDER BY events DESC`).all(iso) as Array<{ slug: string; events: number; avg_score: number | null }>;
  const inventory = recall<{ cities: Record<string, number> } | null>(db, "growth", "city_inventory", null);
  const cityRows = db.prepare(`SELECT city_name AS city, COUNT(*) AS events FROM candidates WHERE status IN ('published','pending_review','ready') AND json_extract(facts, '$.startAt') > ? AND city_name IS NOT NULL GROUP BY city_name`).all(iso) as Array<{ city: string; events: number }>;
  const cities = cityRows.map(row => {
    const onSite = inventory?.cities[row.city.toLocaleLowerCase("pl-PL").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/[^a-z0-9]+/g, " ").trim()] ?? null;
    // Big audience and few events on the site = most room to grow (heuristic).
    const room = Math.round(cityTier(row.city) * 100 * (onSite === null ? 0.5 : 1 / (1 + onSite / 50)));
    return { city: row.city, engineEvents: row.events, siteEvents: onSite, growthRoom: room };
  }).sort((a, b) => b.growthRoom - a.growthRoom).slice(0, 15);
  const adapters = db.prepare(`SELECT CASE
        WHEN last_error LIKE '%decyzję właściciela%' THEN 'html_l5_policy'
        WHEN last_error LIKE 'HTTP%' OR last_error LIKE '%fetch failed%' THEN 'site_errors'
        ELSE 'no_channel' END AS reason, COUNT(*) AS sources, ROUND(AVG(opportunity_score)) AS avg_score
      FROM sources WHERE status = 'no_integration' GROUP BY reason ORDER BY sources DESC`).all() as Array<{ reason: string; sources: number; avg_score: number | null }>;
  const daily = db.prepare(`SELECT day, SUM(CASE WHEN key = 'events_published' THEN value ELSE 0 END) AS published, SUM(CASE WHEN key = 'events_promoted' THEN value ELSE 0 END) AS promoted,
      SUM(CASE WHEN key = 'events_pending_review' THEN value ELSE 0 END) AS pending, SUM(CASE WHEN key = 'events_updated' THEN value ELSE 0 END) AS updated,
      SUM(CASE WHEN key = 'duplicates' THEN value ELSE 0 END) AS duplicates FROM metrics_daily WHERE day >= ? GROUP BY day ORDER BY day`).all(warsawDay(new Date(now.getTime() - 29 * 86400_000))) as Array<{ day: string; published: number; promoted: number; pending: number; updated: number; duplicates: number }>;
  return {
    generatedAt: iso,
    value: {
      newPublished: { today: published(1), d7: published(7), d30: published(30) },
      fromModeration: { today: promoted(1), d7: promoted(7), d30: promoted(30) },
      updates: { d7: sumMetric(db, "events_updated", 7, now), d30: sumMetric(db, "events_updated", 30, now) },
      duplicates: { d7: sumMetric(db, "duplicates", 7, now), d30: sumMetric(db, "duplicates", 30, now) },
      avgDailyPublished7: Math.round(published(7) / 7 * 10) / 10,
      futurePublishedByEngine: futurePublished,
      futureOnSite60d: coverage?.totalEvents ?? null,
      highPotentialUpcoming: potential.high ?? 0,
      potentialIndex: Math.round(potential.s / 100),
      organicTraffic: null as null | { clicks: number; impressions: number },
      organicTrafficNote: "Brak pomiaru: Search Console nie jest jeszcze podłączony do silnika (wymaga zgody i klucza konta serwisowego).",
      activeSources: sources.active ?? 0,
      integrationRate: attempted ? Math.round(((sources.active ?? 0) / attempted) * 1000) / 10 : null,
      extractionRate: extraction.total ? Math.round(((extraction.passed ?? 0) / Math.max(1, extraction.total - (extraction.duplicates ?? 0))) * 1000) / 10 : null,
      autopublishRate7: writes7 ? Math.round(((published(7) - promoted(7)) / writes7) * 1000) / 10 : null,
      costPer1000Pln: costs.costPerPublishedEvent === null ? null : Math.round(costs.costPerPublishedEvent * 1000 * 100) / 100,
      regionsCovered: coverage ? coverage.regions.filter(region => region.events > 0).length : null,
      categoriesCovered: coverage ? Object.keys(coverage.categories).length : null,
      integrations
    },
    bottlenecks,
    rankings: { topSources, topEvents, categories, cities, waitingSources, adapters },
    daily,
    weights: { current: eventWeights(db), defaults: DEFAULT_EVENT_WEIGHTS, explorationShare: EXPLORATION_SHARE },
    policies,
    tiers
  };
}
