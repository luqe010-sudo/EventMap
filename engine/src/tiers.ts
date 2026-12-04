// Publication tiers (owner 2026-12-03: "Ważniejsze od tempa jest to, CO publikujesz").
// - A, high potential (well-known artists, big festivals, big sports events, popular cycles,
//   big cities): goes first through enrichment and publication, and goes live straight after
//   verification (quality ≥ the source autopublish threshold, the HTML/AI guards still apply).
// - B, local (local bands, town events, exhibitions, workshops, smaller towns): published
//   regularly as data comes in, under the existing rules.
// - C, low potential (small, poorly described meetings, no confirmed date, little useful
//   information): held in SQLite until the source fills the gaps, never written to Supabase,
//   rejected when the event passes. Duplicates are already stopped earlier (status duplicate).
// The tier decides order and whether a page is worth publishing at all; it never replaces quality
// checks or the legal basis of a source. Every reason is listed, heuristics are named as such.

import type { EventFacts } from "./facts.ts";
import { normalizeText } from "./facts.ts";
import { BIG_VENUE, cityTier, TOUR } from "./growth.ts";
import { MATCH_TITLE, type QualityIssue } from "./quality.ts";

export type PublicationTier = "A" | "B" | "C";

export type TierSettings = {
  /** off = every correct event is B (behaviour before 2026-12-03). */
  enabled: boolean;
  /** Event Opportunity Score (growth.ts, 0–100) from which an event is A on its own. */
  aMinOpportunity: number;
  /** Below this completeness (0–1) an event is C. 0 = only the unconfirmed-date rule holds events. */
  cMinCompleteness: number;
};

export const DEFAULT_TIER_SETTINGS: TierSettings = { enabled: true, aMinOpportunity: 70, cMinCompleteness: 0.4 };

/** Minimum completeness of an A event: a big name with an empty page is still a poor page. */
export const A_MIN_COMPLETENESS = 0.6;
/** Number of independent high-potential signals that make an event A without a high EOS. */
export const A_MIN_SIGNALS = 2;

export type TierInput = {
  facts: EventFacts;
  categorySlug: string | null;
  cityName: string | null;
  opportunityScore: number | null;
  /** Other engine sources announcing the same occurrence (measured). */
  otherSources: number;
  /** Non-blocking quality issues of the event (blocking ones never reach the tier). */
  issues: QualityIssue[];
  /** Origin of the chosen licensed image; "commons_performer" = the performer has a Wikidata entry. */
  imageOrigin?: string | null;
};

export type TierDecision = {
  tier: PublicationTier;
  completeness: number;
  signals: string[];
  missing: string[];
  reasons: string[];
};

/** Categories where a start time matters (all-day is fine for exhibitions and fairs). */
const TIMED = new Set(["koncerty", "stand-up", "kabaret", "mecze", "imprezy", "teatr", "kino"]);
/** A title that names only the kind of meeting, not what it is. */
const GENERIC_TITLE = /^(spotkanie|spotkania|zajecia|warsztaty|warsztat|wyklad|prelekcja|koncert|wystawa|impreza|wydarzenie|seans|projekcja|spektakl|przedstawienie|konkurs|turniej|zebranie|klub \w+|kolko \w+|dyskusyjny klub \w+|spotkanie (autorskie|klubu|grupy|czlonkow|seniorow)|wieczor \w+|czytanie|gry planszowe|szachy|bajki|robotyka|lego)$/;
const DATE_UNCONFIRMED = new Set(["html_unconfirmed", "year_inferred"]);

export function isGenericTitle(title: string): boolean {
  const normalized = normalizeText(title);
  return normalized.split(" ").length <= 1 || GENERIC_TITLE.test(normalized);
}

/** How much a visitor learns from the event's facts (0–1), and what is missing. */
export function completeness(facts: EventFacts, categorySlug: string | null, issues: QualityIssue[]): { score: number; missing: string[] } {
  const codes = new Set(issues.map(issue => issue.code));
  const missing: string[] = [];
  let score = 0;
  const add = (ok: boolean, weight: number, label: string) => { if (ok) score += weight; else missing.push(label); };
  const timeKnown = !codes.has("midnight_start") && !codes.has("time_unknown") && (!facts.isAllDay || !TIMED.has(categorySlug ?? ""));
  add(timeKnown, 0.2, "godzina");
  add(Boolean(facts.venueName), 0.15, "miejsce");
  add(Boolean(facts.address) || facts.latitude !== null, 0.15, "adres");
  add(facts.priceType !== "unknown", 0.15, "cena");
  const details = facts.details ?? {};
  const rich = Boolean(details.performers?.length || details.ageLimit || details.durationMinutes || details.festival
    || (details.sourceText?.length ?? 0) >= 200 || facts.organizerName);
  add(rich, 0.2, "szczegóły (wykonawcy, opis organizatora, wiek, czas trwania)");
  add(Boolean(categorySlug) && categorySlug !== "inne" && !codes.has("category_default_weak"), 0.15, "konkretna kategoria");
  return { score: Math.round(score * 100) / 100, missing };
}

/** Independent, explainable high-potential signals (heuristics except "multi_source" and "known_performer"). */
export function potentialSignals(input: TierInput): string[] {
  const { facts, categorySlug, cityName } = input;
  const text = ` ${normalizeText([facts.title, facts.venueName ?? "", facts.details?.festival ?? ""].join(" "))} `;
  const tier = cityTier(cityName);
  const signals: string[] = [];
  if (input.imageOrigin === "commons_performer") signals.push("znany wykonawca (hasło w Wikidata)");
  if (BIG_VENUE.test(text)) signals.push("duży obiekt (arena, stadion, filharmonia, opera)");
  if (categorySlug === "festiwale" || /\b(festiwal|festival)\b/.test(text) || facts.details?.festival) signals.push("festiwal");
  else if (TOUR.test(text)) signals.push("trasa, gala, premiera, finał");
  // Matches are "sport" once the target taxonomy merged "mecze" (docs/category-taxonomy-plan.md).
  const isMatch = categorySlug === "mecze" || (categorySlug === "sport" && MATCH_TITLE.test(text));
  if (isMatch && tier >= 0.65) signals.push("mecz w dużym mieście");
  if (input.otherSources > 0) signals.push(`ogłoszone w ${input.otherSources + 1} źródłach (pomiar)`);
  if (tier === 1) signals.push("duże miasto");
  return signals;
}

export function publicationTier(input: TierInput, settings: TierSettings = DEFAULT_TIER_SETTINGS): TierDecision {
  const { score, missing } = completeness(input.facts, input.categorySlug, input.issues);
  const signals = potentialSignals(input);
  const base = { completeness: score, signals, missing };
  if (!settings.enabled) return { ...base, tier: "B", reasons: ["poziomy publikacji wyłączone"] };
  // C: hold until the source fills the gaps.
  const unconfirmed = input.issues.filter(issue => DATE_UNCONFIRMED.has(issue.code));
  if (unconfirmed.length) return { ...base, tier: "C", reasons: [`data niepotwierdzona (${unconfirmed.map(issue => issue.code).join(", ")})`] };
  if (settings.cMinCompleteness > 0 && score < settings.cMinCompleteness) {
    return { ...base, tier: "C", reasons: [`mało użytecznych informacji (${score} < ${settings.cMinCompleteness}); brakuje: ${missing.join(", ")}`] };
  }
  if (settings.cMinCompleteness > 0 && isGenericTitle(input.facts.title) && score < A_MIN_COMPLETENESS + 0.1) {
    return { ...base, tier: "C", reasons: [`słabo opisane spotkanie: ogólny tytuł „${input.facts.title}”, kompletność ${score}`] };
  }
  // A: high potential and a page worth reading.
  const eos = input.opportunityScore ?? 0;
  if (score >= A_MIN_COMPLETENESS && (eos >= settings.aMinOpportunity || signals.length >= A_MIN_SIGNALS)) {
    return { ...base, tier: "A", reasons: eos >= settings.aMinOpportunity ? [`wysoki potencjał (EOS ${eos} ≥ ${settings.aMinOpportunity})`] : [`sygnały: ${signals.join("; ")}`] };
  }
  return { ...base, tier: "B", reasons: [score < A_MIN_COMPLETENESS && (eos >= settings.aMinOpportunity || signals.length >= A_MIN_SIGNALS)
    ? `potencjał A, ale kompletność ${score} < ${A_MIN_COMPLETENESS}` : "wydarzenie lokalne"] };
}

export function tierNote(decision: TierDecision): string {
  return [`Poziom ${decision.tier}: ${decision.reasons.join("; ")}`, decision.signals.length ? `sygnały: ${decision.signals.join("; ")}` : null,
    decision.missing.length ? `brakuje: ${decision.missing.join(", ")}` : null].filter(Boolean).join(" · ");
}
