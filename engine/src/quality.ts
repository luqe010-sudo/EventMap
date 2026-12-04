// Quality Agent core: deterministic validation, scoring and category
// classification. No language model is involved.

import { assignableCategorySlugs, hasTargetTaxonomy, resolveAssignableCategory } from "./category-taxonomy.ts";
import { type EventFacts, localDay, normalizeText } from "./facts.ts";

export type QualityIssue = { code: string; blocking: boolean; message: string };
type HtmlEvidence = { reader: "listing" | "detail"; confirmedByDetail: boolean; yearInferred: boolean; venueAssumed: boolean };

export const POLAND_BBOX = { minLat: 49.0, maxLat: 54.9, minLon: 14.1, maxLon: 24.2 };

export function inPoland(lat: number | null, lon: number | null): boolean {
  return lat !== null && lon !== null && lat >= POLAND_BBOX.minLat && lat <= POLAND_BBOX.maxLat && lon >= POLAND_BBOX.minLon && lon <= POLAND_BBOX.maxLon;
}

const NOT_PUBLIC = /(zamkni[eę]t[aeyi]\b|tylko\s+dla\s+(cz[lł]onk[oó]w|pracownik[oó]w|zaproszonych)|wydarzenie\s+prywatne|private\s+event|odwo[lł]an[aey]|cancelled)/i;
/** Announcements published in event calendars that are not events. */
const NOT_EVENT = /^(specjalne\s+ceny|zmiana\s+godzin|nieczynn|og[lł]oszenie|nab[oó]r\b|rekrutacja|komunikat|uwaga[:!]|przerwa\s+(techniczna|świąteczna))/i;
/**
 * Calendar entries that are not events for the public, learned from the owner-requested review of
 * the moderation queue (2026-12-03). Matched on normalizeText() output (lower case, no diacritics).
 */
const NOT_EVENT_NORMALIZED: ReadonlyArray<RegExp> = [
  // Municipal council and committee business published in town-hall calendars.
  /\b(posiedzeni\w* (komisji|rady|zarzadu)|komisj\w* rewizyjn|sesj\w* (nadzwyczajn|zwyczajn|absolutoryjn|budzetow|rady)|dyzur\w* (radn|rady|czlonk)|bierze udzial w naradzie|narad\w* roczn)/,
  // Financial statements of the operating company.
  /\b(sprawozdani\w* (finansow|niezalezn)|bieglego rewidenta|rok obrotowy)\b/,
  // Monthly digests: "Grudzień z Zielonogórskim Ośrodkiem Kultury", "Kulturalny grudzień", "2026 grudzień".
  /^(grudzien|styczen|luty|marzec|kwiecien|maj|czerwiec|lipiec|sierpien|wrzesien|pazdziernik|listopad) z (\w+ )*(osrodk|bibliotek|centrum|domem kultury|muzeum|teatrem|filharmoni)/,
  /^(kulturaln\w+ )(grudzien|styczen|luty|marzec|kwiecien|maj|czerwiec|lipiec|sierpien|wrzesien|pazdziernik|listopad)$/,
  /^(\d{4} )?(grudzien|styczen|luty|marzec|kwiecien|maj|czerwiec|lipiec|sierpien|wrzesien|pazdziernik|listopad)( \d{4})?$/,
  // Venue information, calls and promotions.
  /^(wystawy stale|informacja dotyczaca|zmian\w* (w )?organizacji ruchu|godziny otwarcia|szukamy wystawcow|ruszamy z zapisami|ruszyla akcja|ostatnie dni promocji|nowy cykl \w+ (\w+ )*rozpoczety|badani\w* przesiewow)/,
  /\bzgloszenia do$/, /\boferta (warsztatow|zajec) stal/, /\bjeden bilet\b.*\btaniej\b/,
  // Liturgy from parish calendars; a virtual run has no place to go to.
  /^(sw |swieta )?liturgi|^nabozenstw|\bwirtualnie\b/,
  // Holiday day-camps with enrolment.
  /\b(polkoloni\w*|zimowa akademia zabawy)\b/,
  // Ticket products sold as separate entries.
  /\b(karnet\w*|one day pass|two days pass|day pass|bilet za bilet|pakiet wystaw)\b/
];
/** A page or section heading read as a title: "Blog", "Wydarzenia", "(niedziela)", "… | Najbliższe wydarzenia". */
const PLACEHOLDER_TITLES = new Set(["blog", "wydarzenia", "wydarzenie", "aktualnosci", "news", "obsada", "kalendarz", "kalendarz wydarzen",
  "repertuar", "program", "informacje", "informacja", "najblizsze wydarzenia", "imprezy", "events"]);
export function isPlaceholderTitle(title: string): boolean {
  const raw = title.trim();
  if (/^(r\.\s*)?\([^)]*\)\s*$/.test(raw)) return true;
  if (/\|\s*najbli[zż]sze wydarzenia\s*$/i.test(raw)) return true;
  // Library branch and section headings: "FILIE OS. GRUNWALDZKIE", "SEKCJA DLA MŁODZIEŻY – BEKA".
  const words = normalizeText(raw).split(" ");
  if (words.length <= 5 && (/^(filia|filie|sekcja|dzial|oddzial)$/.test(words[0]) || (words[0] === "dzielnicowa" && words[1] === "biblioteka"))) return true;
  return PLACEHOLDER_TITLES.has(normalizeText(raw));
}
export function isNotEventTitle(title: string): boolean {
  const normalized = normalizeText(title);
  return NOT_EVENT.test(title.trim()) || NOT_EVENT_NORMALIZED.some(re => re.test(normalized));
}

/** Venue outside Poland (border towns: Görlitz, Český Těšín, Frankfurt (Oder)…). */
const FOREIGN_VENUE = /\((de|cz|sk|lt|ua|by|ru)\)|\b(niemcy|germany|deutschland|czechy|czech republic|cesko|slowacja|slovakia|litwa|lithuania|ukraina|bialorus)\b/;

/** How sure the fallback category is: "strong" = the source's history is ≥85% that category. */
export type QualityContext = { now?: Date; cityId: string | null; categorySlug: string | null; categoryFromFallback?: boolean | "strong" | "weak"; categoryFromAi?: boolean;
  /** Registry kind of the source; a "venue" source's own calendar takes place at its seat. */
  sourceKind?: string | null;
  /** The source's current events mostly share this start (see collapsedStartShare): the date was misread. */
  collapsedDate?: boolean };

/**
 * A misread date shows up as many different titles of one source sharing one exact start
 * (teatrslaski.art.pl: all 10 on 03.12 19:00; bibliotekawolin.eu: 18 on 08.12 17:00). A real busy day
 * (Hevelianum: 6 workshops on each weekend date) is a small share of the source.
 */
export const COLLAPSED_MIN_TITLES = 6;
export const COLLAPSED_MIN_SHARE = 0.6;
export function isCollapsedStart(sameStartTitles: number, sourceTitles: number): boolean {
  return sameStartTitles >= COLLAPSED_MIN_TITLES && sourceTitles > 0 && sameStartTitles / sourceTitles >= COLLAPSED_MIN_SHARE;
}

/** Categories where a start time matters: a date without time is not publishable automatically. */
const TIMED_CATEGORIES = new Set(["koncerty", "stand-up", "kabaret", "mecze", "imprezy", "teatr", "kino"]);

export function assessQuality(facts: EventFacts, context: QualityContext): { score: number; issues: QualityIssue[] } {
  const now = context.now ?? new Date();
  const issues: QualityIssue[] = [];
  const add = (code: string, blocking: boolean, message: string) => issues.push({ code, blocking, message });
  const start = Date.parse(facts.startAt);
  if (facts.title.length < 3 || facts.title.length > 300) add("title_length", true, "Tytuł ma nieprawidłową długość.");
  if (/^[^a-ząćęłńóśźż]*$/i.test(facts.title)) add("title_garbage", true, "Tytuł nie zawiera liter.");
  if (facts.title === facts.title.toUpperCase() && facts.title.length > 25) add("title_caps", false, "Tytuł wielkimi literami.");
  if (!Number.isFinite(start)) add("start_invalid", true, "Brak poprawnej daty rozpoczęcia.");
  else {
    if (start < now.getTime() + 30 * 60_000) add("start_past", true, "Wydarzenie już się rozpoczęło lub zaczyna za chwilę.");
    if (start > now.getTime() + 18 * 30 * 86400_000) add("start_far", true, "Data dalej niż 18 miesięcy.");
    const hm = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(start);
    if (!facts.isAllDay && hm === "00:00") add("midnight_start", false, "Godzina 00:00 — prawdopodobnie brak godziny rozpoczęcia.");
  }
  if (facts.endAt) {
    const end = Date.parse(facts.endAt);
    if (!(end > start)) add("end_before_start", true, "Koniec przed początkiem.");
    else if (end - start > 120 * 86400_000) add("very_long", false, "Wydarzenie trwa ponad 120 dni.");
  }
  if (facts.status !== "scheduled") add(`status_${facts.status}`, true, facts.status === "cancelled" ? "Wydarzenie odwołane." : "Wydarzenie przełożone bez nowej daty.");
  // Note: venue tags like "Wynajem" mean an external organiser, not a private event.
  if (NOT_PUBLIC.test(facts.title) || facts.keywords.some(keyword => /^(impreza zamkni[eę]ta|wydarzenie prywatne)$/i.test(keyword.trim()))) {
    add("not_public", true, "Tytuł lub kategoria źródła sugeruje wydarzenie zamknięte lub odwołane.");
  }
  if (isPlaceholderTitle(facts.title)) add("title_placeholder", true, "Tytuł to nagłówek strony lub fragment daty, nie nazwa wydarzenia.");
  else if (isNotEventTitle(facts.title)) add("not_event", true, "Ogłoszenie, posiedzenie, sprawozdanie, zestawienie lub produkt biletowy — nie wydarzenie.");
  if (context.collapsedDate) add("date_collapsed", true, "Większość wydarzeń źródła ma ten sam termin — data źle odczytana.");
  if (/\b(zaj[eę]cia|kurs|lekcj[aei]|korepetycj|trening|nab[oó]r)\b/i.test(facts.title)) add("class_like", false, "Zajęcia/kurs — sprawdź, czy to wydarzenie otwarte dla publiczności.");
  if (FOREIGN_VENUE.test(` ${normalizeText([facts.venueName, facts.address, facts.city].filter(Boolean).join(" "))} `)
    || /\((DE|CZ|SK|LT|UA|BY|RU)\)/.test([facts.venueName, facts.address, facts.city].join(" "))) {
    add("foreign_venue", true, "Miejsce poza Polską.");
  }
  if (!facts.venueName && !facts.address) add("no_venue", true, "Brak nazwy miejsca i adresu.");
  // A missing street matters less once the venue has a verified pin.
  if (!facts.address) add(inPoland(facts.latitude, facts.longitude) ? "no_address_pinned" : "no_address", false, "Brak adresu.");
  if (!context.cityId) add("city_unresolved", true, "Miasto nie występuje jednoznacznie w tabeli cities.");
  // Event Engine 2.0: a verified city and venue without a verified pin is published without coordinates
  // (lists, city pages; no map marker). Coordinates outside Poland or an unchecked missing pin still block.
  if (facts.pin === "none" && facts.latitude === null && facts.longitude === null) add("no_pin", false, "Brak pewnej pinezki — wydarzenie bez znacznika na mapie (miasto i miejsce znane).");
  else if (!inPoland(facts.latitude, facts.longitude)) add("coords_missing", true, "Brak wiarygodnych współrzędnych w Polsce.");
  if (!context.categorySlug) add("category_unresolved", true, "Nie przypisano kategorii.");
  else if (context.categorySlug === "inne") add("category_generic", false, "Kategoria ogólna „inne” — wymaga przeglądu przed publikacją.");
  else if (context.categoryFromAi) add("category_ai", false, "Kategoria przypisana przez AI na podstawie samego tytułu.");
  else if (context.categoryFromFallback === "strong") add("category_default", false, "Kategoria domyślna źródła (≥85% historii), nie z treści wydarzenia.");
  else if (context.categoryFromFallback) add("category_default_weak", false, "Kategoria domyślna źródła o niepewnym profilu — wymaga przeglądu.");
  if (facts.isAllDay && context.categorySlug && TIMED_CATEGORIES.has(context.categorySlug)) {
    add("time_unknown", false, "Źródło podaje tylko datę — brak godziny rozpoczęcia.");
  }
  if (facts.priceType === "paid" && facts.priceMin === null && facts.priceMax === null) add("price_inconsistent", true, "Cena paid bez kwoty.");
  if (facts.priceMin !== null && facts.priceMax !== null && facts.priceMin > facts.priceMax) add("price_inverted", true, "Odwrócony zakres ceny.");
  if ((facts.priceMax ?? 0) > 3000) add("price_implausible", false, "Cena powyżej 3000 zł — prawdopodobnie błąd odczytu.");
  if (facts.method === "ai_html") add("ai_extracted", false, "Fakty odczytane przez AI z tekstu strony (zweryfikowane w tekście) — zawsze moderacja.");
  if (facts.venueAssumed && facts.method !== "html") add("venue_assumed", false, "Miejsce przyjęte z siedziby źródła (źródło go nie podaje).");
  if (facts.method === "html") {
    const evidence = (facts as EventFacts & { evidence?: HtmlEvidence }).evidence;
    if (evidence?.reader === "listing" && !evidence.confirmedByDetail) add("html_unconfirmed", false, "Wydarzenie z listy HTML niepotwierdzone na własnej stronie szczegółów.");
    if (evidence?.yearInferred) add("year_inferred", false, "Rok daty wywnioskowany (strona podaje dzień i miesiąc).");
    if (evidence?.venueAssumed) add("venue_assumed", false, "Miejsce przyjęte z siedziby źródła (strona go nie podaje).");
  }
  try { const url = new URL(facts.url); if (!/^https?:$/.test(url.protocol)) add("url_scheme", true, "Nieprawidłowy URL źródła."); }
  catch { add("url_invalid", true, "Nieprawidłowy URL źródła."); }

  const weights: Record<string, number> = { title_caps: 0.05, midnight_start: 0.25, very_long: 0.1, no_address: 0.1, no_address_pinned: 0.03, no_pin: 0.05,
    html_unconfirmed: 0.15, year_inferred: 0.05, venue_assumed: 0.15, category_generic: 0.2, category_default: 0.1, category_default_weak: 0.2, category_ai: 0.1, ai_extracted: 0.15, time_unknown: 0.2, class_like: 0.2, price_implausible: 0.3 };
  // A single venue's own calendar (arena, club, cultural centre) is held at that venue: assuming its seat
  // is a small risk. Institutions keep the full penalty — libraries and museums often run branches.
  if (context.sourceKind === "venue") weights.venue_assumed = 0.05;
  let score = 1;
  for (const issue of issues) score -= issue.blocking ? 1 : (weights[issue.code] ?? 0.1);
  // Structured data (ICS, schema.org) carries no penalty; looser channels do.
  if (facts.method === "rss") score -= 0.1;
  // Plain HTML is read by a generic parser: a small base penalty against structured channels.
  if (facts.method === "html") score -= 0.05;
  return { score: Math.max(0, Math.min(1, Number(score.toFixed(3)))), issues };
}

type CategoryRule = { slug: string; re: RegExp };

/** Team matches; a sport signal in the target rules, in tiers.ts and for the #Mecze tag. "Męczących" is not a match. */
export const MATCH_TITLE = /\b(mecz(u|e|ow|em|ach|ami)?\b|liga\b|ekstraklas|derby|vs\b|puchar polski|siatkowk|koszykowk|pilka nozna|pilki recznej)/;

/**
 * Rules for the old category set (before the stage 1 migration of docs/category-taxonomy-plan.md),
 * kept unchanged so the engine behaves exactly as before until the new categories exist.
 * Remove with stage 4.
 */
const LEGACY_CATEGORY_RULES: CategoryRule[] = [
  { slug: "mecze", re: /\b(mecz|liga\b|ekstraklas|derby|vs\b|puchar polski|siatkowk|koszykowk|pilka nozna|pilki recznej)/ },
  { slug: "stand-up", re: /\b(stand[\s-]?up|open mic)\b/ },
  { slug: "kabaret", re: /\bkabaret/ },
  { slug: "charytatywne", re: /\b(charytatywn|wo[sś]p|zbi[oó]rk|na rzecz|aukcj|licytacj)/ },
  { slug: "festiwale", re: /\b(festiwal|festival|fest\b|dni miasta|juwenalia)/ },
  { slug: "targi", re: /\b(targi|targ\b|jarmark|kiermasz|gield|bazar|expo\b|fair\b|market\b)/ },
  { slug: "motoryzacja", re: /\b(moto|samochod|zlot|rajd|auto\s?show|tuning)/ },
  { slug: "sport", re: /\b(bieg|maraton|p[oó][lł]maraton|parkrun|turniej|zawody|rower|triathlon|sportsevent|fitness|joga|yoga|nordic)/ },
  // Guided tours of a philharmonic or museum are not concerts.
  { slug: "kultura", re: /\b(zwiedzan|oprowadzan|wycieczk|spacer z przewodnikiem)/ },
  { slug: "rodzinne", re: /\b(dla dzieci|rodzin|dzieci[eę]c|bajk|childrensevent|warsztaty dla|mikolaj|teatrzyk|familijn|maluch|\d{1,2} \d{1,2} lat[a]?\b)/ },
  { slug: "koncerty", re: /\b(koncert|musicevent|recital|orkiestr|orchest|filharmoni|symfoni|kameraln|kwartet|jazz|rock|metal|hip[\s-]?hop|rap\b|disco polo|chor\b|chorow|tour\b|trasa|tenor|przeboj|piosen|wokal|koled|pastoral|gospel|muzyk)/ },
  { slug: "imprezy", re: /\b(impreza|party|dj\b|potanc|dyskotek|bal\b|sylwester|andrzejk|festyn|dozynk|piknik)/ },
  { slug: "kultura", re: /\b(spektakl|teatr|theaterevent|wystaw|exhibitionevent|wernisa[zż]|muzeum|kino|film|screeningevent|seans|spotkan|literaryevent|wyk[lł]ad|prelekcj|opera|balet|musical|danceevent|visualartsevent|konkurs|warsztat|retro|impro|komedi|przedstawien|gra miejska|spacer)/ }
];

/**
 * Rules for the target categories (docs/category-taxonomy-plan.md). First match wins. Precedence:
 * festivals only by name (one-day food truck meet-ups are Kulinaria, film reviews are Kino), sport
 * means competition (recreation is Turystyka), audience and cause never decide (a children's play is
 * Teatr, a charity concert is Koncerty — both become tags, not categories).
 */
const CATEGORY_RULES: CategoryRule[] = [
  { slug: "sport", re: MATCH_TITLE },
  { slug: "stand-up", re: /\b(stand[\s-]?up|open mic|kabaret|impro\b|comedy)/ },
  { slug: "kulinaria", re: /\b(food ?truck|street food|degustac|kulinar|smakow|winobrani|gastronom|festiwal (piwa|wina|czekolady|pierog))/ },
  { slug: "festyny", re: /\b(festyn|dozynk|piknik|dni (miasta|gminy)|swieto (miasta|gminy|plonow)|odpust|mikolajki\b|final (wosp|wielkiej orkiestry))/ },
  { slug: "festiwale", re: /\b(festiwal|festival|fest\b|juwenalia)/ },
  { slug: "targi", re: /\b(targi|targ\b|jarmark|kiermasz|gield|bazar|expo\b|fair\b|market\b)/ },
  { slug: "turystyka", re: /\b(wycieczk|spacer|zwiedzan|wedrowk|rajd (piesz|rowerow|turystyczn|na orientacje)|splyw|kajak|szlakiem|gra miejska|nordic|joga|yoga|pilates|zumba|fitness)/ },
  { slug: "motoryzacja", re: /\b(moto|samochod|zlot|rajd|auto\s?show|tuning)/ },
  { slug: "gry", re: /\b(planszow|gry planszowe|e ?sport|konwent|fantastyk|cosplay|lan party|gier (komputerowych|wideo|bitewnych)|rpg\b|larp|escape room|warhammer|board ?game)/ },
  { slug: "sport", re: /\b(bieg|maraton|polmaraton|parkrun|turniej|zawody|rower|triathlon|sportsevent|regaty|wyscig|mistrzostw)/ },
  // A concert word wins over the venue ("Koncert w teatrze", "Muzyka filmowa — koncert").
  { slug: "koncerty", re: /\b(koncert|recital|musicevent)/ },
  { slug: "teatr", re: /\b(spektakl|teatr|theaterevent|przedstawien|opera|operetk|balet|musical|monodram|komedi|danceevent)/ },
  { slug: "kino", re: /\b(kino|kinow|film|seans|screeningevent|projekcj|dkf\b)/ },
  { slug: "wystawy", re: /\b(wystaw|exhibitionevent|wernisa[zż]|finisa[zż]|muze(um|aln)|galeri|oprowadzan|ekspozycj|visualartsevent)/ },
  { slug: "warsztaty", re: /\b(warsztat|wyk[lł]ad|prelekcj|spotkan|literaryevent|educationevent|konkurs|lekcj|kurs\b|zajeci|dyskusj|debat|seminari|czytani|dkk\b)/ },
  { slug: "koncerty", re: /\b(orkiestr|orchest|filharmoni|symfoni|kameraln|kwartet|jazz|rock|metal|hip[\s-]?hop|rap\b|disco polo|chor\b|chorow|tour\b|trasa|tenor|przeboj|piosen|wokal|koled|pastoral|gospel|muzyk)/ },
  { slug: "imprezy", re: /\b(impreza|party|dj\b|potanc|dyskotek|bal\b|sylwester|andrzejk|karaoke|clubbing)/ }
];

/** Words that make an event something other than its venue's usual programme (no default category). */
const NON_PROGRAMME = /\b(gala|konferencj|ferencja|szkoleni|webinar|msza|uroczystosc|zebrani|sesja|dyzur|forum|kongres|spotkanie biznes)/;

/** Category signals a source name gives when its events lack them (e.g. a philharmonic's artist-only titles). */
const LEGACY_SOURCE_NAME_RULES: CategoryRule[] = [
  { slug: "koncerty", re: /\b(filharmoni|orkiestr|opera|klub muzyczny|jazz club)/ },
  { slug: "kultura", re: /\b(teatr|muzeum|galeria|bibliotek)/ }
];

/** Source-name signals for the target categories: museum or gallery → Wystawy, theatre → Teatr, library → Warsztaty. */
const SOURCE_NAME_RULES: CategoryRule[] = [
  { slug: "koncerty", re: /\b(filharmoni|orkiestr|klub muzyczny|jazz club)/ },
  { slug: "teatr", re: /\b(teatr|opera|operetk)/ },
  { slug: "wystawy", re: /\b(muzeum|galeri|bwa\b)/ },
  { slug: "warsztaty", re: /\b(bibliotek|dom kultury|domu kultury|osrodek kultury|centrum kultury)/ }
];

/**
 * Category from the title and keywords. Rules fire only for categories the catalogue has; with the
 * target taxonomy present the target rules apply and parent or old to-be-tag categories are never given.
 */
export function classifyCategory(facts: EventFacts, available: ReadonlySet<string>): string | null {
  const assignable = assignableCategorySlugs(available);
  const rules = hasTargetTaxonomy(assignable) ? CATEGORY_RULES : LEGACY_CATEGORY_RULES;
  const text = ` ${normalizeText([facts.title, ...facts.keywords].join(" "))} `;
  for (const rule of rules) {
    if (assignable.has(rule.slug) && rule.re.test(text)) return rule.slug;
  }
  return assignable.has("inne") ? "inne" : null;
}

/**
 * Category when the event text says nothing specific: the source's dominant category from
 * curated history, else a hint from the source name. Never for conferences, galas etc.
 * A remembered default from the old category set follows its merge (mecze → sport) or is skipped.
 */
export function fallbackCategory(facts: EventFacts, sourceDefault: string | null, sourceName: string | null, available: ReadonlySet<string>): string | null {
  if (NON_PROGRAMME.test(` ${normalizeText(facts.title)} `)) return null;
  const assignable = assignableCategorySlugs(available);
  const resolvedDefault = resolveAssignableCategory(sourceDefault, assignable);
  if (resolvedDefault) return resolvedDefault;
  const name = ` ${normalizeText(sourceName ?? "")} `;
  const rules = hasTargetTaxonomy(assignable) ? SOURCE_NAME_RULES : LEGACY_SOURCE_NAME_RULES;
  return rules.find(rule => assignable.has(rule.slug) && rule.re.test(name))?.slug ?? null;
}

/** A source default is "strong" when ≥85% of the source's curated history had that category. */
export function fallbackStrength(sourceDefaultShare: number | null): "strong" | "weak" {
  return sourceDefaultShare !== null && sourceDefaultShare >= 0.85 ? "strong" : "weak";
}

/** Same rule as the curated importer: title + local day + city. */
export function sameOccurrence(a: { title: string; startAt: string; city: string }, b: { title: string; startAt: string; city: string }): boolean {
  return normalizeText(a.title) === normalizeText(b.title) && localDay(a.startAt) === localDay(b.startAt) && normalizeText(a.city) === normalizeText(b.city);
}

/** One announcement of an event, as known to the engine or read back from Supabase (same city assumed). */
export type EventRef = {
  title: string; startAt: string; city: string;
  isAllDay?: boolean | null;
  /** Organiser's page of the event (facts.url / event_sources.source_url). */
  url?: string | null;
  /** Engine source id; null for curated/manual records. */
  sourceId?: number | null;
};

const HOUR_MS = 3600_000;
const TITLE_NOISE = new Set([
  "i", "w", "we", "na", "z", "ze", "do", "the", "a", "o", "oraz", "pl", "of",
  "koncert", "spektakl", "wystawa", "nowy", "termin", "wydarzenie",
  "stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "wrzesnia", "pazdziernika", "listopada", "grudnia"
]);
const MIRROR_HOST_PREFIX = /^(www\d?|old\d*|ftp|m|mobile|new|beta)\./;
const WARSAW_TIME = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Warsaw", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

/** Date-only announcement: flagged all-day, or stored at local midnight because the source gave no time. */
export function isDateOnly(ref: Pick<EventRef, "startAt" | "isAllDay">): boolean {
  return Boolean(ref.isAllDay) || WARSAW_TIME.format(new Date(ref.startAt)) === "00:00";
}

/** Event page address without scheme, mirror subdomain (www., old., ftp.…), query, fragment and trailing slash. */
export function canonicalEventUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const path = decodeURIComponent(parsed.pathname).replace(/\/+$/, "").toLowerCase();
    if (!path) return null; // a home page is not the page of one event
    return `${parsed.hostname.toLowerCase().replace(MIRROR_HOST_PREFIX, "")}${path}`;
  } catch {
    return null;
  }
}

/**
 * Title similarity for deduplication. Like `titleSimilarity`, but also ignores the decorations
 * editors add ("— koncert w Warszawie", "(4 grudnia)", "2026"), including inflected city names.
 */
export function eventTitleSimilarity(a: string, b: string, city: string): number {
  const cityTokens = normalizeText(city).split(" ").filter(token => token.length >= 4);
  const isCity = (token: string) => cityTokens.some(cityToken => {
    let shared = 0;
    while (shared < token.length && shared < cityToken.length && token[shared] === cityToken[shared]) shared += 1;
    return shared >= Math.min(cityToken.length, 5);
  });
  const tokens = (value: string) => new Set(normalizeText(value).split(" ")
    .filter(token => token.length > 1 && !TITLE_NOISE.has(token) && !/^(19|20)\d\d$/.test(token) && !isCity(token)));
  const left = tokens(a);
  const right = tokens(b);
  if (!left.size || !right.size) return normalizeText(a) === normalizeText(b) ? 1 : 0;
  let shared = 0;
  for (const token of left) if (right.has(token)) shared += 1;
  // A one-word title ("Sylwester", "Jarmark") is contained in many others: only an exact match counts.
  if (Math.min(left.size, right.size) === 1 && left.size !== right.size) return 2 * shared / (left.size + right.size);
  return (shared / Math.min(left.size, right.size) + 2 * shared / (left.size + right.size)) / 2;
}

/**
 * Whether two announcements in the same city describe the same occurrence. One rule for the
 * engine's own candidates and for records already in Supabase (curated, manual, engine):
 * - the same local day is required;
 * - a date-only announcement matches any time that day (the source simply gave no hour);
 *   otherwise start times must be within 2 h (doors vs. show, rounding) — 18:00 and 21:00 are two shows;
 * - one engine source listed both separately, so only an identical title (and hour, if both have one)
 *   makes them one event;
 * - otherwise: same title, a similar title (≥ 0.8, decorations ignored), or the same organiser page
 *   with some title overlap.
 */
export function isSameEvent(a: EventRef, b: EventRef): boolean {
  if (localDay(a.startAt) !== localDay(b.startAt)) return false;
  const dateOnly = isDateOnly(a) || isDateOnly(b);
  const gap = Math.abs(Date.parse(a.startAt) - Date.parse(b.startAt));
  if (!dateOnly && gap > 2 * HOUR_MS) return false;
  const sameTitle = normalizeText(a.title) === normalizeText(b.title);
  if (a.sourceId != null && a.sourceId === b.sourceId) return sameTitle && (dateOnly || gap === 0);
  if (sameTitle) return true;
  const similarity = eventTitleSimilarity(a.title, b.title, a.city || b.city);
  if (similarity >= 0.8) return true;
  const url = canonicalEventUrl(a.url);
  return url !== null && url === canonicalEventUrl(b.url) && similarity >= 0.4;
}
