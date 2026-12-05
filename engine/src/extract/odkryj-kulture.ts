// MKiDN "Odkryj kulturę" (gov.pl, since 18.11.2025): a national register of cultural events sent in by
// institutions. The page embeds its data as a semicolon CSV inside a JSON object
// ({"sourceType":"FILE","data":"…"}) that the gov.pl register template renders in the browser.
//
// Legal basis: public-sector information on gov.pl (L6). gov.pl robots.txt allows everything and text
// content is CC BY-SA 4.0. We take facts only. The organiser's description is kept as working data
// (details.sourceText) and is never published. The register has no venue column: the organiser's seat
// stands in for the venue and is flagged (venueAssumed, penalised in quality). The organiser's site is
// noted as a linked site, so it can become a source of its own after its own legal review.

import { type EventFacts, cleanText, normalizeText, parseFlexibleDate, sha256, warsawLocalToIso, decodeEntities } from "../facts.ts";
import { SOURCE_TEXT_MAX } from "./details.ts";
import { homepageOf } from "../sources.ts";

/** Integration type of sources read by this adapter (sources.integration_type). */
export const MKIDN_CSV = "mkidn_csv";

/** The register page. The source itself is registered under the gov.pl homepage (one source per homepage). */
export const ODKRYJ_KULTURE = {
  pageUrl: "https://www.gov.pl/web/kultura/odkryj-kulture",
  sourceUrl: "https://www.gov.pl/",
  name: "MKiDN — Odkryj kulturę (rejestr wydarzeń)",
  kind: "institution"
} as const;

type Column = "title" | "start" | "end" | "time" | "city" | "voivodeship" | "description" | "www" | "organizer" | "audience";

const HEADERS: Record<string, Column> = {
  "nazwa wydarzenia": "title",
  "data od": "start",
  "data": "start",
  "data do": "end",
  "godzina": "time",
  "miejscowosc": "city",
  "wojewodztwo": "voivodeship",
  "opis wydarzenia": "description",
  "opis": "description",
  "www": "www",
  "strona www": "www",
  "organizator": "organizer",
  "grupa docelowa": "audience"
};

const VOIVODESHIPS = new Set(["dolnoslaskie", "kujawsko pomorskie", "lubelskie", "lubuskie", "lodzkie", "malopolskie", "mazowieckie", "opolskie",
  "podkarpackie", "podlaskie", "pomorskie", "slaskie", "swietokrzyskie", "warminsko mazurskie", "wielkopolskie", "zachodniopomorskie"]);

/**
 * The CSV text of the register: the JSON string under "data" next to "sourceType":"FILE". The object may sit
 * in a script (plain quotes) or in an HTML attribute (&quot;), so the entity-decoded page is tried as well.
 * With several registers on a page, the one whose header names the event title wins.
 */
export function embeddedRegisterCsv(html: string): string | null {
  const literal = String.raw`"(?:[^"\\]|\\.)*"`;
  const patterns = [
    new RegExp(String.raw`"sourceType"\s*:\s*"FILE"\s*,\s*"data"\s*:\s*(${literal})`, "g"),
    new RegExp(String.raw`"data"\s*:\s*(${literal})\s*,\s*"sourceType"\s*:\s*"FILE"`, "g")
  ];
  for (const text of [html, html.includes("&quot;") ? decodeEntities(html) : null]) {
    if (!text) continue;
    for (const pattern of patterns) {
      for (const match of text.matchAll(pattern)) {
        let csv: unknown;
        try { csv = JSON.parse(match[1]); } catch { continue; }
        if (typeof csv === "string" && /nazwa wydarzenia/i.test(csv.slice(0, 500))) return csv;
      }
    }
  }
  return null;
}

/**
 * Semicolon CSV (RFC 4180, as the register publishes it): a field is quoted only when it starts with a quote,
 * "" inside it is a quote, line breaks inside it (CRLF too) are kept. A quote in an unquoted field is text.
 */
export function parseDelimited(text: string, delimiter = ";"): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let index = 0;
  const endField = () => { row.push(field); field = ""; };
  const endRow = () => { endField(); if (row.some(value => value.trim() !== "")) rows.push(row); row = []; };
  while (index < text.length) {
    if (field === "" && text[index] === "\"") {
      index += 1;
      // RFC 4180: inside quotes "" is a quote and a single quote closes. Text after the closing quote (malformed)
      // is kept by the unquoted reader below until the next delimiter.
      while (index < text.length) {
        const char = text[index];
        if (char === "\"") {
          let run = 0;
          while (text[index + run] === "\"") run += 1;
          index += run;
          field += "\"".repeat(Math.floor(run / 2));
          if (run % 2 === 1) break;
          continue;
        }
        field += char;
        index += 1;
      }
      continue;
    }
    const char = text[index];
    if (char === delimiter) { endField(); index += 1; continue; }
    if (char === "\r" || char === "\n") {
      endRow();
      index += char === "\r" && text[index + 1] === "\n" ? 2 : 1;
      continue;
    }
    field += char;
    index += 1;
  }
  if (field !== "" || row.length) endRow();
  return rows;
}

function dayOf(value: string): { y: number; m: number; d: number } | null {
  const text = value.trim();
  const pl = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s*r\.?)?$/.exec(text);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const [y, m, d] = pl ? [Number(pl[3]), Number(pl[2]), Number(pl[1])] : iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : [0, 0, 0];
  if (!y) return null;
  const check = parseFlexibleDate(`${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
  return check ? { y, m, d } : null;
}

/** "18:00", "19.15", "10:00-15:00", "godz. 17.00 – 18.10". */
export function timesOf(value: string): { start: { h: number; mi: number } | null; end: { h: number; mi: number } | null } {
  const found = [...value.matchAll(/(?<![\d.:])(\d{1,2})[:.](\d{2})(?![\d.:])/g)]
    .map(match => ({ h: Number(match[1]), mi: Number(match[2]) }))
    .filter(time => time.h < 24 && time.mi < 60);
  const ranged = found.length >= 2 && /\d\s*[-–—]\s*(?:do\s*)?\d|\bdo\s+\d/i.test(value);
  return { start: found[0] ?? null, end: ranged ? found[1] : null };
}

/** The event's link: the first http(s) address of the field ("{url|url}" in the register), or a bare www. address. */
export function linkOf(value: string): string | null {
  const text = value.trim();
  const full = /https?:\/\/[^\s|{}"'<>;]+/i.exec(text)?.[0] ?? (/^www\.[^\s|{}"'<>;]+$/i.test(text) ? `https://${text}` : null);
  if (!full) return null;
  const cleaned = full.replace(/[),.]+$/, "");
  try {
    const url = new URL(cleaned);
    return /^https?:$/.test(url.protocol) && url.hostname.includes(".") ? url.toString() : null;
  } catch { return null; }
}

function cleanCity(value: string): string | null {
  const city = value.replace(/\s+/g, " ").trim().replace(/^(m\.|miasto|gmina|wieś)\s+/i, "");
  return city.length >= 2 && city.length <= 60 && !/\d/.test(city) ? city : null;
}

/**
 * "„Koriolan”" or "\"Koriolan\"" as the whole title → Koriolan; a quoted name inside a longer title stays.
 * A typed-in stray quote at the end (odd number of straight quotes: `Spektakl "Dziadek""`) is dropped.
 */
export function unwrapQuotes(value: string): string {
  let text = value.trim();
  if ((text.match(/"/g) ?? []).length % 2 === 1 && text.endsWith("\"")) text = text.slice(0, -1).trim();
  const wrapped = /^["„“”](.*)["”“]$/.exec(text);
  return wrapped && !/["„“”]/.test(wrapped[1]) ? wrapped[1].trim() : text;
}

const FREE = /wst[eę]p\s+(wolny|bezp[lł]atny)|bezp[lł]atn[aey]\b|wej[sś]cie\s+(wolne|bezp[lł]atne)|wst[eę]p\s+free/i;
const CANCELLED = /^\s*[([]?\s*(odwo[lł]an[eya]|wydarzenie odwo[lł]ane)\b/i;

export type RegisterParse = { events: EventFacts[]; skipped: number; rows: number };

/** Facts of every row of the register; rows that end before `now` are left out. */
export function parseOdkryjKulture(html: string, pageUrl: string = ODKRYJ_KULTURE.pageUrl, now: Date = new Date()): RegisterParse {
  const csv = embeddedRegisterCsv(html) ?? (/^\s*nazwa wydarzenia\s*;/i.test(html) ? html : null);
  if (!csv) return { events: [], skipped: 0, rows: 0 };
  const [header, ...rows] = parseDelimited(csv);
  if (!header) return { events: [], skipped: 0, rows: 0 };
  const columns = new Map<Column, number>();
  header.forEach((name, index) => {
    const column = HEADERS[normalizeText(name)];
    if (column && !columns.has(column)) columns.set(column, index);
  });
  if (!columns.has("title") || !columns.has("start") || !columns.has("city")) return { events: [], skipped: rows.length, rows: rows.length };
  const descriptionAt = columns.get("description");
  const events: EventFacts[] = [];
  const seen = new Set<string>();
  let skipped = 0;
  for (const raw of rows) {
    let cells = raw;
    // An unquoted description with semicolons spills into the next columns: fold the spill back into it.
    if (cells.length > header.length && descriptionAt !== undefined) {
      const extra = cells.length - header.length;
      cells = [...cells.slice(0, descriptionAt), cells.slice(descriptionAt, descriptionAt + extra + 1).join(";"), ...cells.slice(descriptionAt + extra + 1)];
    }
    if (cells.length < header.length) { skipped += 1; continue; }
    const cell = (column: Column) => { const index = columns.get(column); return index === undefined ? "" : (cells[index] ?? "").trim(); };
    const title = cleanText(unwrapQuotes(cell("title").replace(/\s+/g, " ")), 300);
    const city = cleanCity(cell("city"));
    const organizer = cleanText(cell("organizer").replace(/\s+/g, " "), 200);
    const startDay = dayOf(cell("start"));
    // Without an organiser there is no place at all; the register's own institution must never stand in for it.
    if (!title || !city || !startDay || !organizer) { skipped += 1; continue; }
    const endDay = cell("end") ? dayOf(cell("end")) : null;
    const times = timesOf(cell("time"));
    const startAt = times.start
      ? warsawLocalToIso(startDay.y, startDay.m, startDay.d, times.start.h, times.start.mi)
      : warsawLocalToIso(startDay.y, startDay.m, startDay.d, 0, 0);
    const lastDay = endDay ?? startDay;
    const sameDay = lastDay.y === startDay.y && lastDay.m === startDay.m && lastDay.d === startDay.d;
    let endAt: string | null = null;
    if (times.end) endAt = warsawLocalToIso(lastDay.y, lastDay.m, lastDay.d, times.end.h, times.end.mi);
    else if (!sameDay) endAt = warsawLocalToIso(lastDay.y, lastDay.m, lastDay.d, 23, 59);
    if (endAt && Date.parse(endAt) <= Date.parse(startAt)) endAt = null;
    if (Date.parse(endAt ?? startAt) <= now.getTime()) continue;
    const link = linkOf(cell("www"));
    const description = cleanText(cell("description"), SOURCE_TEXT_MAX);
    const voivodeshipText = normalizeText(cell("voivodeship"));
    const voivodeship = VOIVODESHIPS.has(voivodeshipText) ? cell("voivodeship").trim().toLocaleLowerCase("pl-PL") : null;
    const day = `${startDay.y}-${String(startDay.m).padStart(2, "0")}-${String(startDay.d).padStart(2, "0")}`;
    const externalId = `mkidn:${sha256([normalizeText(title), day, normalizeText(city), normalizeText(organizer)].join("|")).slice(0, 24)}`;
    if (seen.has(externalId)) continue;
    seen.add(externalId);
    const audience = cleanText(cell("audience"), 120);
    events.push({
      externalId,
      title,
      startAt,
      endAt,
      isAllDay: !times.start,
      venueName: organizer,
      venueAssumed: true,
      address: null,
      city,
      voivodeship,
      postalCode: null,
      latitude: null,
      longitude: null,
      priceType: description && FREE.test(description) ? "free" : "unknown",
      priceMin: description && FREE.test(description) ? 0 : null,
      priceMax: description && FREE.test(description) ? 0 : null,
      currency: "PLN",
      url: link ?? pageUrl,
      status: CANCELLED.test(title) ? "cancelled" : "scheduled",
      organizerName: organizer,
      keywords: audience && !/^wszyscy/i.test(audience) ? [audience] : [],
      method: "json_api",
      details: {
        ...(description ? { sourceText: description } : {}),
        ...(link ? { organizerUrl: homepageOf(link) } : {})
      }
    });
  }
  return { events: events.slice(0, 2000), skipped, rows: rows.length };
}
