// Growth Intelligence (Event Engine 2.0): business-potential scores that steer the engine's work.
// - Event Opportunity Score (EOS, 0–100): how much traffic and future revenue an event may bring.
// - Source Opportunity Score (SOS, 0–100): value delivered (or expected) per unit of handling cost.
// Scores are separate from quality: a low-potential event is still published if it is correct.
// No search volumes, popularity or revenue are invented. Until analytics are connected every
// signal is an explicit heuristic (listed in `signals`) and the confidence says so.

import type { Db } from "./db.ts";
import { type EventFacts, normalizeText } from "./facts.ts";
import { getMeta, setMeta } from "./store.ts";

export type EventWeights = { demand: number; popularity: number; audience: number; timing: number; seo: number; monetization: number; gap: number };
export const DEFAULT_EVENT_WEIGHTS: EventWeights = { demand: 25, popularity: 20, audience: 10, timing: 15, seo: 15, monetization: 10, gap: 5 };
export const EXPLORATION_SHARE = 0.2;

export type ScoreDetail = { score: number; confidence: "low" | "medium" | "high"; parts: Record<string, number>; signals: string[]; heuristic: boolean };

/** Owner-configurable weights (panel → control API). Missing or invalid values fall back to defaults. */
export function eventWeights(db: Db): EventWeights {
  const stored = JSON.parse(getMeta(db, "growth_weights") ?? "{}") as Partial<EventWeights>;
  const merged = { ...DEFAULT_EVENT_WEIGHTS };
  for (const key of Object.keys(merged) as Array<keyof EventWeights>) {
    const value = Number(stored[key]);
    if (Number.isFinite(value) && value >= 0 && value <= 100) merged[key] = value;
  }
  return merged;
}

export function setEventWeights(db: Db, weights: Partial<EventWeights>): EventWeights {
  const next = { ...eventWeights(db) };
  for (const key of Object.keys(next) as Array<keyof EventWeights>) {
    const value = Number(weights[key]);
    if (Number.isFinite(value) && value >= 0 && value <= 100) next[key] = value;
  }
  if (Object.values(next).reduce((sum, value) => sum + value, 0) <= 0) throw new Error("Suma wag musi być dodatnia.");
  setMeta(db, "growth_weights", JSON.stringify(next));
  return next;
}

/**
 * Relative search interest by category — a starting heuristic (ticketed entertainment is searched
 * for by name and date; library meetings rarely are). Replaced by measured CTR/clicks per category
 * once Search Console data is connected.
 */
const CATEGORY_DEMAND: Record<string, number> = {
  koncerty: 1, "stand-up": 0.95, kabaret: 0.85, festiwale: 0.95, mecze: 0.85, imprezy: 0.75, targi: 0.6, motoryzacja: 0.6,
  sport: 0.55, rodzinne: 0.6, kultura: 0.5, charytatywne: 0.4, inne: 0.25,
  // Target categories (docs/category-taxonomy-plan.md), same heuristic.
  teatr: 0.8, wystawy: 0.45, kino: 0.55, warsztaty: 0.45, turystyka: 0.45, festyny: 0.6, kulinaria: 0.6, gry: 0.5
};
const CATEGORY_MONETIZATION: Record<string, number> = {
  koncerty: 1, "stand-up": 1, kabaret: 0.9, festiwale: 0.9, mecze: 0.8, imprezy: 0.7, targi: 0.6, motoryzacja: 0.5,
  sport: 0.5, rodzinne: 0.5, kultura: 0.45, charytatywne: 0.2, inne: 0.2,
  teatr: 0.85, wystawy: 0.4, kino: 0.55, warsztaty: 0.4, turystyka: 0.35, festyny: 0.4, kulinaria: 0.5, gry: 0.5
};
/** Cities with over ~250k inhabitants (GUS order of magnitude), then regional capitals. Audience-size proxy. */
const BIG_CITIES = new Set(["warszawa", "krakow", "wroclaw", "lodz", "poznan", "gdansk", "szczecin", "bydgoszcz", "lublin", "bialystok", "katowice", "gdynia"]);
const REGIONAL_CITIES = new Set(["czestochowa", "radom", "torun", "sosnowiec", "rzeszow", "kielce", "gliwice", "olsztyn", "zabrze", "bielsko biala", "bytom", "zielona gora", "rybnik", "ruda slaska", "opole", "tychy", "gorzow wielkopolski", "elblag", "plock", "dabrowa gornicza", "walbrzych", "wloclawek", "tarnow", "chorzow", "koszalin", "kalisz", "legnica", "grudziadz", "slupsk", "jaworzno", "jastrzebie zdroj", "nowy sacz", "jelenia gora", "siedlce", "myslowice", "konin", "piotrkow trybunalski", "pila", "inowroclaw", "lubin", "ostrow wielkopolski", "suwalki", "stargard", "gniezno", "ostrowiec swietokrzyski", "siemianowice slaskie", "glogow", "pabianice", "leszno", "zamosc", "lomza", "zory", "pruszkow", "elk", "przemysl", "tomaszow mazowiecki", "chelm", "mielec", "tczew", "biala podlaska", "swidnica", "stalowa wola", "zakopane", "sopot"]);
export const BIG_VENUE = /\b(arena|stadion|hala|atlas|torwar|spodek|ergo|tauron|amfiteatr|filharmoni|opera|teatr wielki|centrum kongresow|expo|targi)\b/;
export const TOUR = /\b(trasa|tour|jubileusz|urodzinow\w* koncert|gala|premiera|festiwal|festival|edycja|mistrzostw|final|derby|sylwester)\b/;

export function cityTier(city: string | null): number {
  const key = normalizeText(city ?? "");
  if (BIG_CITIES.has(key)) return 1;
  if (REGIONAL_CITIES.has(key)) return 0.65;
  return key ? 0.35 : 0;
}

export type EventSignals = {
  facts: EventFacts; category: string | null; city: string | null; now: Date;
  /** Same occurrence seen in other sources (engine duplicates): a measured popularity signal. */
  otherSources: number;
  /** Upcoming published events in this city (site inventory); fewer = less competition, long tail. */
  cityInventory: number | null;
  /** Upcoming events of this category in the region vs. the regional average (coverage), 0..2. */
  categoryShareInRegion: number | null;
  measured?: { clicks: number; impressions: number } | null;
};

const clamp = (value: number) => Math.max(0, Math.min(1, value));

export function eventOpportunity(signals: EventSignals, weights: EventWeights = DEFAULT_EVENT_WEIGHTS): ScoreDetail {
  const { facts, category, city, now } = signals;
  const text = ` ${normalizeText([facts.title, facts.venueName ?? ""].join(" "))} `;
  const used: string[] = [];
  const tier = cityTier(city);
  const days = (Date.parse(facts.startAt) - now.getTime()) / 86400_000;
  const demand = clamp((CATEGORY_DEMAND[category ?? "inne"] ?? 0.3) * (0.55 + 0.45 * tier));
  used.push(`popyt: kategoria ${category ?? "?"} × wielkość miasta (heurystyka)`);
  let popularity = 0.3;
  if (BIG_VENUE.test(text)) { popularity += 0.3; used.push("duży obiekt (arena/filharmonia/teatr wielki)"); }
  if (TOUR.test(text)) { popularity += 0.2; used.push("trasa/festiwal/gala/premiera w tytule"); }
  if (signals.otherSources > 0) { popularity += Math.min(0.4, 0.2 * signals.otherSources); used.push(`ogłoszone też w ${signals.otherSources} innych źródłach (pomiar)`); }
  if (facts.priceType === "paid" && (facts.priceMax ?? 0) >= 80) { popularity += 0.1; used.push("bilety ≥ 80 zł"); }
  const audience = clamp(0.25 + 0.75 * tier);
  // Traffic needs lead time to be indexed and found: best 7–60 days ahead.
  const timing = days < 1 ? 0.1 : days < 7 ? 0.5 : days <= 60 ? 1 : days <= 120 ? 0.75 : days <= 240 ? 0.5 : 0.3;
  let seo = 0.5;
  if (signals.cityInventory !== null) {
    seo = signals.cityInventory < 20 ? 0.9 : signals.cityInventory < 100 ? 0.7 : signals.cityInventory < 400 ? 0.55 : 0.4;
    used.push(`konkurencja w mieście: ${signals.cityInventory} nadchodzących wydarzeń w serwisie (pomiar)`);
  }
  if (facts.endAt && Date.parse(facts.endAt) - Date.parse(facts.startAt) > 2 * 86400_000) seo = Math.min(1, seo + 0.1);
  const monetization = clamp((CATEGORY_MONETIZATION[category ?? "inne"] ?? 0.3) * (facts.priceType === "paid" ? 1 : facts.priceType === "free" ? 0.6 : 0.8));
  const gap = signals.categoryShareInRegion === null ? 0.5 : clamp(1 - signals.categoryShareInRegion / 2);
  const parts = { demand, popularity: clamp(popularity), audience, timing, seo, monetization, gap };
  let total = 0;
  let weightSum = 0;
  for (const key of Object.keys(parts) as Array<keyof typeof parts>) { total += parts[key] * weights[key]; weightSum += weights[key]; }
  let score = weightSum ? (total / weightSum) * 100 : 0;
  let confidence: ScoreDetail["confidence"] = signals.otherSources > 0 || signals.cityInventory !== null ? "medium" : "low";
  if (signals.measured && signals.measured.impressions >= 100) {
    // Measured Search Console interest outweighs the heuristics once it exists.
    const ctrBoost = clamp(signals.measured.clicks / 50);
    score = 0.5 * score + 50 * ctrBoost;
    confidence = "high";
    used.push(`Search Console: ${signals.measured.clicks} kliknięć / ${signals.measured.impressions} wyświetleń`);
  }
  return { score: Math.round(score), confidence, parts: roundParts(parts), signals: used, heuristic: confidence !== "high" };
}

export type SourceSignals = {
  status: string; integration: string; kind: string; city: string | null; name: string | null; legalRule: string | null;
  candidates30d: number; unique30d: number; duplicates30d: number; avgEos: number | null; highEos: number; failures: number;
  aiHtml: boolean; published30d: number; fetches30d: number;
};

/** Value of a source per unit of cost; for sources not yet integrated, the expected value. */
export function sourceOpportunity(signals: SourceSignals): ScoreDetail {
  const used: string[] = [];
  const name = ` ${normalizeText(signals.name ?? "")} `;
  const tier = cityTier(signals.city);
  if (signals.status === "active" && signals.candidates30d > 0) {
    const volume = clamp(Math.log10(1 + signals.unique30d) / 2); // 100 unique events / 30 days → 1
    const value = (signals.avgEos ?? 40) / 100;
    const high = clamp(signals.highEos / 10);
    const dupRate = signals.duplicates30d / Math.max(1, signals.candidates30d);
    const efficiency = clamp(signals.unique30d / Math.max(1, signals.fetches30d));
    const stability = signals.failures >= 3 ? 0.3 : signals.failures ? 0.7 : 1;
    const cost = signals.aiHtml ? 0.6 : 1;
    const parts = { volume, value, high, uniqueness: 1 - dupRate, efficiency, stability };
    const score = (0.3 * volume + 0.25 * value + 0.1 * high + 0.15 * (1 - dupRate) + 0.1 * efficiency + 0.1 * stability) * cost * 100;
    used.push(`${signals.unique30d} nowych unikalnych / 30 dni`, `duplikaty ${(dupRate * 100).toFixed(0)}%`, `średni EOS ${signals.avgEos ?? "—"}`);
    if (signals.aiHtml) used.push("wymaga AI (koszt)");
    return { score: Math.round(score), confidence: signals.candidates30d >= 10 ? "medium" : "low", parts: roundParts(parts), signals: used, heuristic: true };
  }
  // Expected value of a source we cannot read yet: what kind of organiser, where, how likely to work.
  let kindValue = 0.4;
  if (/\b(filharmoni|opera|teatr|arena|hala|klub|centrum kultury|dom kultury|osrodek kultury|ok\b|mok\b|gok\b|ck\b|festiwal|amfiteatr)/.test(name)) { kindValue = 0.85; used.push("typ: teatr/filharmonia/dom kultury/klub/festiwal"); }
  else if (/\b(muzeum|galeria|bibliotek|kino)/.test(name)) { kindValue = 0.6; used.push("typ: muzeum/biblioteka/kino"); }
  else if (signals.kind === "municipality") { kindValue = 0.55; used.push("strona gminy/miasta (kalendarz lokalny)"); }
  else if (/\b(klub sportowy|ks\b|mks\b|fc\b|sport)/.test(name)) { kindValue = 0.5; used.push("klub sportowy"); }
  const feasibility = signals.status === "no_integration" ? 0.5 : signals.status === "approved" ? 0.8 : 0.6;
  const legal = signals.legalRule ? 1 : 0.6;
  const parts = { kind: kindValue, audience: 0.3 + 0.7 * tier, feasibility, legal };
  const score = (0.45 * kindValue + 0.3 * (0.3 + 0.7 * tier) + 0.25 * feasibility) * legal * 100;
  used.push(`miasto: ${signals.city ?? "?"} (heurystyka wielkości)`);
  return { score: Math.round(score), confidence: "low", parts: roundParts(parts), signals: used, heuristic: true };
}

function roundParts(parts: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(parts).map(([key, value]) => [key, Math.round(value * 100) / 100]));
}

/** Queue priority from a 0–100 score: lower number runs first. Range [low, high]. */
export function priorityFromScore(score: number | null | undefined, low: number, high: number): number {
  const value = Number.isFinite(score) ? Math.max(0, Math.min(100, Number(score))) : 50;
  return Math.round(high - (value / 100) * (high - low));
}

/**
 * Picks `limit` items: (1 − exploration) by score, the rest at random among the remaining ones,
 * so new and unscored sources are never starved by sources that already have history.
 */
export function pickWithExploration<T>(rows: T[], limit: number, score: (row: T) => number | null, random: () => number = Math.random): T[] {
  if (rows.length <= limit) return rows;
  const exploit = Math.max(0, Math.round(limit * (1 - EXPLORATION_SHARE)));
  const sorted = [...rows].sort((a, b) => (score(b) ?? -1) - (score(a) ?? -1));
  const chosen = sorted.slice(0, exploit);
  const rest = sorted.slice(exploit);
  while (chosen.length < limit && rest.length) chosen.push(rest.splice(Math.floor(random() * rest.length), 1)[0]);
  return chosen;
}
