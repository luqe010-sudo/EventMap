// Owner policies for the plain-HTML channels (Event Engine 2.0). These are owner decisions,
// never taken by agents or by the AI "decide" task (it resolves only source_approval):
// - html_l5: may sources accepted under rule L5 ("organiser's own channel", whose approved text
//   lists ICS/RSS/schema.org/WordPress calendar API) also be read from plain HTML pages and the
//   generic WordPress posts API? Rules L4, L6 and per-source decisions (L1_*) do not name channels,
//   so HTML is within their basis already.
// - html_autopublish: may events read from HTML (confirmed on their own detail page, source past
//   its trial) be published without moderation, like structured sources?
// Until the owner decides, the safe default applies (no HTML for L5; HTML events go to moderation).

import type { Db } from "./db.ts";
import { type SourceRow } from "./sources.ts";
import { getMeta, latestResolution, requestDecision, setMeta } from "./store.ts";

export type OwnerPolicyKey = "html_l5" | "html_autopublish";
export type OwnerPolicies = Record<OwnerPolicyKey, boolean>;

export const OWNER_POLICY_DECISIONS: Record<OwnerPolicyKey, { title: string; details: Record<string, unknown> }> = {
  html_l5: {
    title: "Odczyt stron HTML także dla źródeł z reguły L5 (własny kanał organizatora)",
    details: {
      question: "Czy silnik może czytać fakty (tytuł, termin, miejsce, cena, link) z ogólnodostępnych stron HTML i z publicznego API wpisów WordPress organizatorów zaakceptowanych regułą L5?",
      why: "Reguła L5 w zatwierdzonym brzmieniu wymienia kanały ICS, RSS, schema.org i API kalendarza WordPress. Większość stron bez tych kanałów publikuje te same wydarzenia jako zwykły HTML.",
      unchanged: "Zostają: robots.txt, zakaz przy zastrzeżeniu TDM lub zakazie w regulaminie, lista zablokowanych domen, tylko fakty, własne opisy, brak zdjęć, link do organizatora.",
      scope: "Dotyczy ok. 350 źródeł L5 bez kanału strukturalnego. Reguły L4, L6 i decyzje per źródło (L1) nie wymieniają kanałów — tam HTML jest już w podstawie."
    }
  },
  html_autopublish: {
    title: "Autopublikacja wydarzeń odczytanych z HTML (po okresie próbnym źródła)",
    details: {
      question: "Czy wydarzenia odczytane z HTML mogą publikować się bez moderacji, gdy: data i tytuł z listy zgadzają się ze stroną szczegółów wydarzenia, źródło przeszło okres próbny (≥5 wydarzeń, ≥80% potwierdzonych, 0 błędów jakości) i wynik jakości ≥ progu?",
      default: "Bez zgody wydarzenia z HTML trafiają do moderacji (/admin/review).",
      unchanged: "Odczyt przez AI (ai_html) nadal zawsze idzie do moderacji. Dzienny limit publikacji i wyłącznik awaryjny bez zmian."
    }
  }
};

export function ownerPolicies(db: Db): OwnerPolicies {
  const stored = JSON.parse(getMeta(db, "owner_policies") ?? "{}") as Partial<OwnerPolicies>;
  return { html_l5: stored.html_l5 === true, html_autopublish: stored.html_autopublish === true };
}

export function setOwnerPolicy(db: Db, key: OwnerPolicyKey, value: boolean): void {
  setMeta(db, "owner_policies", JSON.stringify({ ...ownerPolicies(db), [key]: value }));
}

/** Opens the owner's decision once (an earlier verdict is kept until the owner reopens it). */
export function ensureOwnerPolicyDecision(db: Db, key: OwnerPolicyKey): void {
  if (latestResolution(db, "owner_policy", "policy", key)) return;
  const spec = OWNER_POLICY_DECISIONS[key];
  requestDecision(db, "owner_policy", "policy", key, spec.title, spec.details);
}

/** Legal rules whose approved text does not restrict the channel type. */
const CHANNEL_NEUTRAL_RULES = new Set(["L4_open_license", "L6_public_sector", "L1_ai", "L1_owner"]);

/** May this approved source be read from plain HTML / the generic WordPress posts API? */
export function htmlChannelAllowed(db: Db, source: Pick<SourceRow, "legal_rule">): boolean {
  if (!source.legal_rule) return false;
  if (CHANNEL_NEUTRAL_RULES.has(source.legal_rule)) return true;
  return source.legal_rule === "L5_organizer_own_channel" && ownerPolicies(db).html_l5;
}

/** City and default venue the HTML readers may assume for a source (never invented beyond the source itself). */
export function sourceContext(source: Pick<SourceRow, "city" | "name" | "kind">, seedVenue: { name: string; city: string } | null): { city: string | null; defaultVenue: string | null } {
  const clean = (value: string | null) => {
    if (!value) return null;
    const text = value.trim();
    if (/^(powiat|województwo|wojewodztwo|gmina wiejska)\b/i.test(text)) return null;
    return text.replace(/^(gmina miejsko-wiejska|gmina miejska|gmina|miasto i gmina|miasto|urząd miasta|urząd gminy)\s+/i, "").trim() || null;
  };
  let city = seedVenue?.city ?? clean(source.city);
  if (!city && source.kind === "municipality") {
    const fromName = clean(source.name);
    // "Gmina Siechnice" → "Siechnice"; skip names that are not a single place name.
    if (fromName && /^[\p{Lu}][\p{L} .-]{1,40}$/u.test(fromName) && !/\b(powiat|gmina|urząd|starostwo)\b/i.test(fromName)) city = fromName;
  }
  // A venue or cultural institution publishes events at its own seat unless the page says otherwise.
  const defaultVenue = seedVenue?.name ?? (["venue", "institution"].includes(source.kind) ? source.name : null);
  return { city, defaultVenue };
}
