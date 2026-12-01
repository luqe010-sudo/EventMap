// Missing cities (owner decision 2026-11-28: the engine may add cities it has verified events in).
// A city is added only when several events wait for it, the name is a plausible place name,
// and OpenStreetMap (Nominatim) confirms one unambiguous town/village of that exact name in
// the expected voivodeship. Public pages and sitemaps are built from events, so a new city
// never appears without events.

import { normalizeText } from "./facts.ts";
import { VOIVODESHIPS } from "./sources.ts";

/** Event Engine 2.0: one waiting event is enough to verify a place (owner brief 2026-11-30). */
export const CITY_MIN_WAITING_EVENTS = 1;
/** Raised from 30 (2026-11-30): every city is OSM-verified; 30/day held back hundreds of events. */
export const CITY_DAILY_CAP = 150;

export type NominatimPlace = {
  name?: string; lat?: string; lon?: string; addresstype?: string; type?: string; category?: string; class?: string;
  address?: { state?: string; county?: string; country_code?: string };
};

export type VerifiedCity = { name: string; voivodeship: string; county: string | null; latitude: number; longitude: number; placeType: string };

/** Rejects venue strings, addresses and junk before any lookup. */
export function plausibleCityName(name: string | null): name is string {
  if (!name) return false;
  const text = name.trim();
  return text.length >= 2 && text.length <= 60 && !/\d|\b(ul|al|pl|os)\.|[,;/()@]|https?:/i.test(text) && /^[\p{L}][\p{L} .'-]*$/u.test(text);
}

function voivodeshipOf(state: string | undefined): string | null {
  const name = (state ?? "").replace(/^województwo\s+/i, "").trim().toLocaleLowerCase("pl-PL");
  return VOIVODESHIPS.includes(name) ? name : null;
}

const PLACE_RANK: Record<string, number> = { city: 0, town: 1, village: 2 };

/** Picks the single place that matches the name (and voivodeship when known). Ambiguity → null. */
export function pickCity(results: NominatimPlace[], name: string, expectedVoivodeship: string | null): VerifiedCity | null {
  const wanted = normalizeText(name);
  const candidates = results.flatMap(result => {
    const placeType = result.addresstype ?? result.type ?? "";
    const voivodeship = voivodeshipOf(result.address?.state);
    const lat = Number(result.lat);
    const lon = Number(result.lon);
    if (!(placeType in PLACE_RANK) || normalizeText(result.name ?? "") !== wanted || !voivodeship) return [];
    if (result.address?.country_code && result.address.country_code !== "pl") return [];
    if (expectedVoivodeship && voivodeship !== expectedVoivodeship.toLocaleLowerCase("pl-PL")) return [];
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    const county = result.address?.county?.trim() || null;
    return [{ name: (result.name ?? name).trim(), voivodeship, county, latitude: lat, longitude: lon, placeType }];
  });
  if (!candidates.length) return null;
  const best = Math.min(...candidates.map(candidate => PLACE_RANK[candidate.placeType]));
  const top = candidates.filter(candidate => PLACE_RANK[candidate.placeType] === best);
  // Several distinct places of the same rank (e.g. two villages "Nowa Wieś" in one voivodeship) are ambiguous.
  const distinct = new Set(top.map(candidate => `${candidate.voivodeship}|${candidate.county ?? ""}`));
  return distinct.size === 1 ? top[0] : null;
}

/** URL slug like the admin form: "Kąty Wrocławskie" → "katy-wroclawskie"; homonyms get the voivodeship. */
export function citySlug(name: string, voivodeship: string | null, taken: ReadonlySet<string>): string {
  const base = normalizeText(name).replaceAll(" ", "-");
  if (!taken.has(base)) return base;
  const withRegion = `${base}-${normalizeText(voivodeship ?? "").replaceAll(" ", "-")}`.replace(/-+$/, "");
  return taken.has(withRegion) ? `${withRegion}-${Date.now().toString(36)}` : withRegion;
}
