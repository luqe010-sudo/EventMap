// Event details beyond the core facts: performers, age limit, duration, doors, language,
// registration, festival, ticket link, the organiser's own description (working data for the
// AI rewrite — never published as such) and image candidates with their stated licence.
// Everything here is read deterministically from schema.org JSON-LD or labelled page text.

import { cleanText, decodeEntities } from "../facts.ts";

export type ImageCandidate = {
  url: string;
  /** Licence stated for this image (ImageObject.license) or for the whole page (rel="license"). */
  license: string | null;
  licenseUrl: string | null;
  author: string | null;
  origin: "jsonld" | "og";
};

export type EventDetails = {
  performers?: string[];
  /** "od 16 lat", "3–6 lat". */
  ageLimit?: string | null;
  durationMinutes?: number | null;
  /** Language of the performance when it is not Polish, e.g. "angielskim". */
  language?: string | null;
  signLanguage?: boolean;
  subtitles?: boolean;
  /** "18:30". */
  doorsTime?: string | null;
  ticketUrl?: string | null;
  soldOut?: boolean;
  registrationRequired?: boolean;
  /** Name of the festival / cycle the event belongs to (schema.org superEvent). */
  festival?: string | null;
  organizerUrl?: string | null;
  venueUrl?: string | null;
  /** The organiser's description, plain text. Input of the AI rewrite only; never published. */
  sourceText?: string | null;
  images?: ImageCandidate[];
  /** Licence declared for the page's content with rel="license". */
  pageLicense?: string | null;
  /** The event's own page was read (detail reader or enrichment). */
  pageRead?: boolean;
};

export const SOURCE_TEXT_MAX = 4000;

/** schema.org type names and placeholders some templates put where a performer's name belongs. */
const NOT_A_NAME = /^(organi[sz]ation|person|performinggroup|musicgroup|dancegroup|theatergroup|thing|performer|artist|wykonawca|artysta|organizator|organizer|tba|tbc|n\/a|brak|none|null|undefined|-)$/i;

/** Performer names without type names, placeholders and the event title itself. */
export function cleanPerformers(names: string[] | undefined, title?: string): string[] {
  const titleNorm = title ? title.toLocaleLowerCase("pl-PL").trim() : null;
  return [...new Set((names ?? []).map(name => name.trim()).filter(name => name.length >= 2 && !NOT_A_NAME.test(name) && name.toLocaleLowerCase("pl-PL") !== titleNorm))].slice(0, 8);
}

// ---------- licences ----------

/**
 * Normalises a licence URL or name to a label we may reuse commercially with attribution:
 * CC0 / public domain, CC BY, CC BY-SA (any version). NC/ND and anything unknown → null.
 */
export function reusableLicense(value: string | null | undefined): string | null {
  if (!value) return null;
  const text = decodeEntities(String(value)).trim();
  if (!text) return null;
  if (/(by-nc|by-nd|\bnc\b|\bnd\b|non-?commercial|no-?deriv|niekomercyjn|bez utwor[oó]w zale[zż]nych|fair use|non-free|all rights reserved|wszelkie prawa zastrze[zż]one)/i.test(text)) return null;
  const version = /\/(\d\.\d)\/?/.exec(text)?.[1] ?? /\b(\d\.\d)\b/.exec(text)?.[1] ?? null;
  if (/publicdomain\/zero|\bcc0\b|cc-zero/i.test(text)) return "CC0";
  if (/publicdomain\/mark|public domain|domena publiczna|\bpd\b|pd-/i.test(text)) return "domena publiczna";
  if (/licenses\/by-sa|\bcc[\s-]?by[\s-]?sa\b/i.test(text)) return `CC BY-SA${version ? ` ${version}` : ""}`;
  if (/licenses\/by\/|\bcc[\s-]?by\b/i.test(text)) return `CC BY${version ? ` ${version}` : ""}`;
  return null;
}

/** Licence declared for the page content with rel="license" (the standard Creative Commons embed code). */
export function pageLicenseOf(html: string): { license: string; url: string } | null {
  for (const match of html.matchAll(/<(?:a|link)\b[^>]*\brel\s*=\s*["'][^"']*\blicense\b[^"']*["'][^>]*>/gi)) {
    const href = /\bhref\s*=\s*["']([^"']+)["']/i.exec(match[0])?.[1];
    const license = reusableLicense(href);
    if (href && license) return { license, url: href };
  }
  return null;
}

// ---------- labelled facts in text ----------

const LANGUAGES: Record<string, string> = {
  angielskim: "angielskim", niemieckim: "niemieckim", ukrainskim: "ukraińskim", "ukraińskim": "ukraińskim", hiszpanskim: "hiszpańskim",
  "hiszpańskim": "hiszpańskim", francuskim: "francuskim", wloskim: "włoskim", "włoskim": "włoskim", rosyjskim: "rosyjskim", czeskim: "czeskim"
};

function hhmm(hour: string, minute: string): string | null {
  const h = Number(hour); const m = Number(minute);
  return h <= 23 && m <= 59 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : null;
}

/** Splits "A, B oraz C" into names; keeps only capitalised names of a sensible length. */
export function splitNames(raw: string, max = 8): string[] {
  return [...new Set(raw.split(/\s*(?:,|;|\/|\boraz\b|\bi\b|&|\+)\s*/).map(part => part.replace(/^[\s–—-]+|[\s–—.-]+$/g, "").replace(/\s*\(.*?\)\s*/g, " ").trim())
    .filter(name => name.length >= 2 && name.length <= 60 && /^[\p{Lu}0-9]/u.test(name) && !/^\d+$/.test(name) && name.split(" ").length <= 6))].slice(0, max);
}

/** Facts stated in labelled phrases of a page or description. Never guesses. */
export function detailsFromText(input: string): EventDetails {
  const text = decodeEntities(input).replace(/\s+/g, " ");
  const out: EventDetails = {};
  const range = /w\s+wieku\s+(?:od\s+)?(\d{1,2})\s*(?:[-–]|do)\s*(\d{1,2})\s+lat/i.exec(text);
  const from = /(?:od|powy[zż]ej)\s+(\d{1,2})\s*(?:\.\s*)?(?:roku\s+[zż]ycia|lat|r\.\s*[zż]\.)/i.exec(text);
  const plus = /(?:wiek|ograniczenie\s+wiekowe|kategoria\s+wiekowa|wst[eę]p|dla\s+widz[oó]w)\s*:?\s*(?:od\s+)?(\d{1,2})\s*\+/i.exec(text) ?? /(?:^|[\s(])(1[2-8])\s*\+(?=[\s),.;]|$)/.exec(text);
  if (range && Number(range[1]) < Number(range[2])) out.ageLimit = `${Number(range[1])}–${Number(range[2])} lat`;
  else if (from && Number(from[1]) > 0 && Number(from[1]) <= 21) out.ageLimit = `od ${Number(from[1])} lat`;
  else if (plus && Number(plus[1]) > 0 && Number(plus[1]) <= 21) out.ageLimit = `od ${Number(plus[1])} lat`;
  else if (/(tylko\s+dla\s+(?:os[oó]b\s+)?doros[lł]ych|tylko\s+dla\s+pe[lł]noletnich|wst[eę]p\s+od\s+18)/i.test(text)) out.ageLimit = "od 18 lat";
  const hoursMinutes = /czas\s+trwania\s*:?\s*(?:ok\.?|oko[lł]o)?\s*(\d{1,2})\s*(?:h|godz\.?|godzin[ya]?)\s*(?:i\s*)?(\d{1,2})\s*min/i.exec(text);
  const minutes = /czas\s+trwania\s*:?\s*(?:ok\.?|oko[lł]o)?\s*(\d{2,3})\s*(?:min|minut)/i.exec(text);
  const hours = /czas\s+trwania\s*:?\s*(?:ok\.?|oko[lł]o)?\s*(\d{1,2})(?:[.,](\d))?\s*(?:h\b|godz\.?|godzin[ya]?)/i.exec(text);
  const duration = hoursMinutes ? Number(hoursMinutes[1]) * 60 + Number(hoursMinutes[2]) : minutes ? Number(minutes[1]) : hours ? Math.round((Number(hours[1]) + Number(hours[2] ?? 0) / 10) * 60) : null;
  if (duration && duration >= 10 && duration <= 16 * 60) out.durationMinutes = duration;
  const doors = /(?:otwarcie\s+(?:drzwi|bram|klubu|sali)|drzwi\s+otwieramy|wpuszczanie\s+(?:widz[oó]w|publiczno[sś]ci))\s*:?\s*(?:od\s+)?(?:godz\.?\s*)?(\d{1,2})[:.](\d{2})/i.exec(text);
  if (doors) out.doorsTime = hhmm(doors[1], doors[2]);
  const language = /(?:w\s+j[eę]zyku|j[eę]zyk\s*:)\s*(angielskim|niemieckim|ukrai[nń]skim|hiszpa[nń]skim|francuskim|w[lł]oskim|rosyjskim|czeskim)/i.exec(text);
  if (language) out.language = LANGUAGES[language[1].toLocaleLowerCase("pl-PL")] ?? null;
  if (/(t[lł]umacz(?:enie|em)?\s+(?:na\s+)?(?:polski\s+)?j[eę]zyk(?:a|iem)?\s+migow|\bPJM\b)/i.test(text)) out.signLanguage = true;
  if (/\bz\s+(?:polskimi\s+)?napisami\b|napisy\s+(?:w\s+j[eę]zyku\s+)?polsk/i.test(text)) out.subtitles = true;
  if (/(obowi[aą]zuj[aą]\s+(?:wcze[sś]niejsze\s+)?zapisy|wymagan[aey]\s+(?:jest\s+)?(?:wcze[sś]niejsz[aey]\s+)?(?:zapisy|rejestracja|rezerwacja|zg[lł]oszeni)|liczba\s+miejsc\s+(?:jest\s+)?ograniczona|decyduje\s+kolejno[sś][cć]\s+zg[lł]osze[nń]|zapisy\s+(?:pod\s+numerem|przez\s+formularz|mailowo|telefoniczn))/i.test(text)) out.registrationRequired = true;
  if (/\b(bilety\s+(?:zosta[lł]y\s+)?wyprzedane|brak\s+wolnych\s+(?:miejsc|bilet[oó]w)|sold\s*out)\b/i.test(text)) out.soldOut = true;
  const cast = /(?:wyst[aą]pi[aą]?|wyst[eę]puj[aą]|wykonawcy|wykonawca|obsada|w\s+rolach\s+g[lł][oó]wnych|dyrygent|dyryguje|solista|soli[sś]ci|prowadzenie|prowadz[aą]cy|support)\s*:\s*([^.\n|]{3,220})/i.exec(text);
  if (cast) { const names = cleanPerformers(splitNames(cast[1])); if (names.length) out.performers = names; }
  // Only an explicit, quoted or capitalised festival/cycle name: "w ramach festiwalu „Jazz nad Odrą”", "w ramach Festiwalu Kultury Żydowskiej".
  const quoted = /w\s+ramach\s+(?:\p{L}+\s+){0,3}?[„"]([^”"\n]{3,80})[”"]/u.exec(text);
  const named = /w\s+ramach\s+((?:\d+\.\s+)?(?:Festiwalu|Przegl[aą]du|Dni|Nocy|Tygodnia|Cyklu)(?:\s+[\p{Lu}0-9][\p{L}0-9'’-]*){1,6})/u.exec(text);
  if (quoted) out.festival = quoted[1].trim();
  else if (named) out.festival = named[1].trim();
  return out;
}

// ---------- schema.org ----------

type Node = Record<string, unknown>;

function asArray<T>(value: T | T[] | undefined | null): T[] {
  return value == null ? [] : Array.isArray(value) ? value : [value];
}

function nameOf(value: unknown): string | null {
  if (typeof value === "string") return cleanText(value, 120);
  if (value && typeof value === "object") return cleanText((value as Node).name as string, 120);
  return null;
}

function urlOf(value: unknown, base: string): string | null {
  const raw = typeof value === "string" ? value : value && typeof value === "object" ? ((value as Node).url ?? (value as Node).contentUrl ?? asArray((value as Node).sameAs as string | string[])[0]) : null;
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim(), base);
    return /^https?:$/.test(url.protocol) ? url.toString() : null;
  } catch { return null; }
}

/** ISO 8601 duration "PT1H30M" → 90. */
export function isoDurationMinutes(value: unknown): number | null {
  if (typeof value !== "string") return null;
  const match = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2] && !match[3])) return null;
  const total = Number(match[1] ?? 0) * 1440 + Number(match[2] ?? 0) * 60 + Number(match[3] ?? 0);
  return total >= 10 && total <= 16 * 60 ? total : null;
}

/** Details of one schema.org Event node. */
export function detailsFromJsonLd(node: Node, pageUrl: string): EventDetails {
  const out: EventDetails = {};
  const performers = cleanPerformers(asArray(node.performer as unknown).map(nameOf).filter((name): name is string => Boolean(name)));
  if (performers.length) out.performers = performers;
  const age = typeof node.typicalAgeRange === "string" ? /^(\d{1,2})\s*(?:-\s*(\d{1,2})?)?\+?$/.exec(node.typicalAgeRange.trim()) : null;
  if (age) out.ageLimit = age[2] && Number(age[2]) > Number(age[1]) ? `${Number(age[1])}–${Number(age[2])} lat` : Number(age[1]) > 0 ? `od ${Number(age[1])} lat` : null;
  const duration = isoDurationMinutes(node.duration);
  if (duration) out.durationMinutes = duration;
  const language = typeof node.inLanguage === "string" ? node.inLanguage : nameOf(node.inLanguage);
  if (language && /^(en|eng|english|angielski)/i.test(language)) out.language = "angielskim";
  const door = typeof node.doorTime === "string" ? /T?(\d{2}):(\d{2})/.exec(node.doorTime) : null;
  if (door) out.doorsTime = hhmm(door[1], door[2]);
  for (const offer of asArray(node.offers as Node | Node[])) {
    if (!offer || typeof offer !== "object") continue;
    if (!out.ticketUrl) out.ticketUrl = urlOf(offer.url, pageUrl);
    if (/SoldOut/i.test(String(offer.availability ?? ""))) out.soldOut = true;
  }
  const festival = nameOf(asArray(node.superEvent as unknown)[0]);
  if (festival) out.festival = festival;
  const organizer = asArray(node.organizer as unknown)[0];
  const organizerUrl = organizer && typeof organizer === "object" ? urlOf(organizer, pageUrl) : null;
  if (organizerUrl) out.organizerUrl = organizerUrl;
  const location = asArray(node.location as unknown)[0];
  const venueUrl = location && typeof location === "object" ? urlOf(location, pageUrl) : null;
  if (venueUrl) out.venueUrl = venueUrl;
  const description = typeof node.description === "string" ? cleanText(node.description, SOURCE_TEXT_MAX) : null;
  if (description && description.length >= 60) out.sourceText = description;
  const images: ImageCandidate[] = [];
  for (const image of asArray(node.image as unknown).slice(0, 4)) {
    const url = urlOf(image, pageUrl);
    if (!url) continue;
    const object = image && typeof image === "object" ? image as Node : null;
    const licenseRaw = object ? String(object.license ?? object.acquireLicensePage ?? "") : "";
    images.push({
      url, license: reusableLicense(licenseRaw), licenseUrl: licenseRaw && /^https?:/.test(licenseRaw) ? licenseRaw : null,
      author: object ? nameOf(object.creator ?? object.author ?? object.copyrightHolder) : null, origin: "jsonld"
    });
  }
  if (images.length) out.images = images;
  // Labelled facts inside the description fill the gaps (age, duration, cast…).
  return description ? mergeDetails(out, detailsFromText(description)) : out;
}

/** og:image of a page (licence unknown unless the page declares one). */
export function ogImage(html: string, pageUrl: string): ImageCandidate | null {
  const match = /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i.exec(html) ?? /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html);
  if (!match) return null;
  try {
    const url = new URL(decodeEntities(match[1]), pageUrl);
    return /^https?:$/.test(url.protocol) ? { url: url.toString(), license: null, licenseUrl: null, author: null, origin: "og" } : null;
  } catch { return null; }
}

/** Earlier values win; lists and images are unioned. */
export function mergeDetails(primary: EventDetails | undefined, extra: EventDetails | undefined): EventDetails {
  const a = primary ?? {};
  const b = extra ?? {};
  const merged: EventDetails = { ...b, ...Object.fromEntries(Object.entries(a).filter(([, value]) => value !== undefined && value !== null && value !== "")) };
  const performers = [...new Set([...(a.performers ?? []), ...(b.performers ?? [])])].slice(0, 8);
  if (performers.length) merged.performers = performers;
  const seen = new Set<string>();
  const images = [...(a.images ?? []), ...(b.images ?? [])].filter(image => !seen.has(image.url) && seen.add(image.url)).slice(0, 6);
  if (images.length) merged.images = images;
  if ((a.sourceText?.length ?? 0) < (b.sourceText?.length ?? 0)) merged.sourceText = b.sourceText;
  return merged;
}

/** True when nothing worth showing was found. */
export function emptyDetails(details: EventDetails | undefined): boolean {
  if (!details) return true;
  return !Object.entries(details).some(([key, value]) => key !== "pageRead" && value !== undefined && value !== null && value !== false && !(Array.isArray(value) && !value.length));
}
