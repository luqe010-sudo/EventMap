// Polish date and time recognition for plain HTML pages. Deterministic and conservative:
// - full dates ("12 grudnia 2026", "12.12.2026", "2026-12-12", "12 XII 2026") and ranges
//   ("12–14 grudnia 2026", "30 listopada – 2 grudnia", "12.12–14.12.2026");
// - a date without a year is accepted only when it falls in the next 120 days, and is flagged;
//   on a dated article (blog post, news) the 120 days count from its publication date, so
//   "16 grudnia" in a post from October 2025 is December 2025, never the coming December;
// - a year written with a suffix ("2025r.", "2025 r.", "2025 roku") is a year: such a date is
//   never re-read as a yearless one and moved to the coming year;
// - dates labelled as publication dates ("opublikowano", "dodano", "aktualizacja") are flagged,
//   so an article's date is never taken as the event's date;
// - times: "godz. 18:00", "18:00", "18.00" only after "godz.", ranges "18:00–20:00".

import { normalizeText, warsawLocalToIso } from "../facts.ts";

export type Ymd = { y: number; m: number; d: number };
export type FoundDate = {
  start: Ymd;
  end: Ymd | null;
  time: { h: number; mi: number } | null;
  endTime: { h: number; mi: number } | null;
  index: number;
  length: number;
  yearInferred: boolean;
  /** Preceded by a publication label — never an event date. */
  published: boolean;
};

const MONTH_STEMS: Array<[RegExp, number]> = [
  [/^sty/, 1], [/^lut/, 2], [/^mar/, 3], [/^kwi/, 4], [/^maj/, 5], [/^cze/, 6], [/^lip/, 7], [/^sie/, 8], [/^wrz/, 9], [/^pa[zź]/, 10], [/^lis/, 11], [/^gru/, 12]
];
const ROMAN: Record<string, number> = { i: 1, ii: 2, iii: 3, iv: 4, v: 5, vi: 6, vii: 7, viii: 8, ix: 9, x: 10, xi: 11, xii: 12 };
const MONTH_WORD = "(stycz(?:nia|e[nń])|sty\\.?|lut(?:ego|y)|lut\\.?|mar(?:ca|zec)|mar\\.?|kwie(?:tnia|cie[nń])|kwi\\.?|maj(?:a)?|czerw(?:ca|iec)|cze\\.?|lip(?:ca|iec)|lip\\.?|sierp(?:nia|ie[nń])|sie\\.?|wrze(?:[sś]nia|sie[nń])|wrz\\.?|pa[zź]dziernik(?:a)?|pa[zź]\\.?|listopad(?:a)?|lis\\.?|grud(?:nia|zie[nń])|gru\\.?|XII|XI|IX|X|VIII|VII|VI|IV|V|III|II|I)";
const PUBLISHED_LABEL = /(opublikowan\w*|dodan[oya]\w*|data publikacji|data dodania|aktualizacj\w*|zaktualizowan\w*|utworzon\w*|wpis z dnia|news z|artyku[lł] z)\s*:?\s*(dnia)?\s*$/i;

function monthFrom(token: string): number | null {
  const lower = token.toLowerCase().replace(/\.$/, "");
  if (ROMAN[lower]) return token === token.toUpperCase() ? ROMAN[lower] : null;
  for (const [re, month] of MONTH_STEMS) if (re.test(lower)) return month;
  return null;
}

function valid(y: number, m: number, d: number): boolean {
  if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  return new Date(Date.UTC(y, m - 1, d)).getUTCDate() === d;
}

function year2(value: string | undefined): number | null {
  if (!value) return null;
  const n = Number(value);
  return value.length === 2 ? 2000 + n : n;
}

/** A yearless date further ahead than this is too often last year's news ("zagra 1 maja"). */
export const YEARLESS_WINDOW_DAYS = 120;

/**
 * Year for a date written without one: the occurrence within [anchor − 2 days, anchor + 120 days],
 * else null. The anchor is `now`, or the page's publication date when that is earlier.
 */
export function inferYear(m: number, d: number, now: Date, publishedAt: Date | null = null): number | null {
  const anchor = publishedAt && publishedAt.getTime() < now.getTime() ? publishedAt : now;
  const today = Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate());
  for (const y of [anchor.getUTCFullYear(), anchor.getUTCFullYear() + 1]) {
    if (!valid(y, m, d)) continue;
    const at = Date.UTC(y, m - 1, d);
    if (at >= today - 2 * 86400_000 && at <= today + YEARLESS_WINDOW_DAYS * 86400_000) return y;
  }
  return null;
}

function timeAfter(text: string, from: number, explicitYear = false): { time: FoundDate["time"]; endTime: FoundDate["endTime"] } {
  const window = text.slice(from, from + 60);
  const re = /^[\s,|(\[\]/–—-]*(?:(?:pon|wt|[sś]r|czw|pt|sob|niedz|nd)[a-ząćęłńóśźż]*\.?[\s,|]*)?(?:(?:godz(?:ina|\.)?|g\.|o\s+godz\.?|start|pocz[aą]tek|rozpocz[eę]cie)\s*:?\s*)?(\d{1,2})[:.](\d{2})(?:\s*(?:-|–|—|do)\s*(\d{1,2})[:.](\d{2}))?/i;
  const match = re.exec(window);
  if (!match) return { time: null, endTime: null };
  // "18.00" with a dot is a time only when labelled ("godz. 18.00"); "12.12" right after a date is ambiguous.
  const labelled = /godz|g\.|start|pocz|rozpocz/i.test(match[0]);
  // "12.12.2026 / 18.00": after a date with an explicit year, a dotted time behind a separator is unambiguous.
  const separated = explicitYear && /^[\s]*[/,|(–—-]/.test(window) && !/^[^\d]*\d{1,2}\.\d{2}[.\d]/.test(window);
  if (!labelled && !separated && !match[0].includes(":")) return { time: null, endTime: null };
  const h = Number(match[1]);
  const mi = Number(match[2]);
  if (h > 23 || mi > 59) return { time: null, endTime: null };
  const eh = match[3] ? Number(match[3]) : null;
  const emi = match[4] ? Number(match[4]) : null;
  return { time: { h, mi }, endTime: eh !== null && emi !== null && eh <= 23 && emi <= 59 ? { h: eh, mi: emi } : null };
}

/**
 * A blog post or news article published longer ago than this is archive, not an announcement:
 * its page never becomes an event (an announcement is published weeks, not half a year, ahead).
 */
export const STALE_POST_DAYS = 180;

export function isStalePost(publishedAt: Date | null | undefined, now: Date): boolean {
  return Boolean(publishedAt) && now.getTime() - publishedAt!.getTime() > STALE_POST_DAYS * 86400_000;
}

/** Year suffix after a 4-digit year: "2025r.", "2025 r.", "2025 roku". */
const YEAR_SUFFIX = String.raw`(?:\s*r(?:oku|\.)?)?`;
/** Between a month and its year: a space, or a comma ("12 grudnia, 2026"). */
const YEAR_GAP = String.raw`\s*,?\s*`;
/** A day + month followed by a year the patterns did not take ("17 października. 2025") has a year: never infer one. */
const FOLLOWED_BY_YEAR = /^\s*[,.]?\s*(?:19|20)\d{2}(?!\d)/;

export type FindDatesOptions = {
  /** Publication date of the page (blog post, news); anchors the year of yearless dates. */
  publishedAt?: Date | null;
};

/** All dates in a text, in order of appearance. */
export function findDates(text: string, now: Date = new Date(), options: FindDatesOptions = {}): FoundDate[] {
  const out: FoundDate[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (start: number, end: number) => taken.some(([a, b]) => start < b && end > a);
  const push = (index: number, length: number, start: Ymd, end: Ymd | null, yearInferred: boolean) => {
    if (overlaps(index, index + length)) return;
    if (!valid(start.y, start.m, start.d) || (end && !valid(end.y, end.m, end.d))) return;
    if (end && Date.UTC(end.y, end.m - 1, end.d) < Date.UTC(start.y, start.m - 1, start.d)) end = null;
    taken.push([index, index + length]);
    const before = text.slice(Math.max(0, index - 40), index);
    const { time, endTime } = timeAfter(text, index + length, !yearInferred && /\d{4}|\.\d{2}\b/.test(text.slice(index, index + length)));
    out.push({ start, end, time, endTime, index, length, yearInferred, published: PUBLISHED_LABEL.test(before) });
  };
  const resolveYear = (y: number | null, m: number, d: number, end: number): { y: number; inferred: boolean } | null => {
    if (y) return { y, inferred: false };
    if (FOLLOWED_BY_YEAR.test(text.slice(end, end + 12))) return null;
    const inferred = inferYear(m, d, now, options.publishedAt ?? null);
    return inferred ? { y: inferred, inferred: true } : null;
  };

  // ISO 2026-12-12 (optionally with time handled by timeAfter / "T18:00").
  for (const m of text.matchAll(/\b(20\d{2})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?\b/g)) {
    const start = { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
    if (m[4]) {
      if (overlaps(m.index, m.index + m[0].length) || !valid(start.y, start.m, start.d)) continue;
      taken.push([m.index, m.index + m[0].length]);
      out.push({ start, end: null, time: { h: Number(m[4]), mi: Number(m[5]) }, endTime: null, index: m.index, length: m[0].length, yearInferred: false, published: PUBLISHED_LABEL.test(text.slice(Math.max(0, m.index - 40), m.index)) });
    } else push(m.index, m.length ?? m[0].length, start, null, false);
  }

  // Word ranges across months: "30 listopada – 2 grudnia 2026".
  const wordRange = new RegExp(`\\b(\\d{1,2})\\s+${MONTH_WORD}\\s*(?:(\\d{4})${YEAR_SUFFIX}\\s*)?(?:-|–|—|do)\\s*(\\d{1,2})\\s+${MONTH_WORD}(?:${YEAR_GAP}(\\d{4})${YEAR_SUFFIX})?(?![\\d:])`, "gi");
  for (const m of text.matchAll(wordRange)) {
    const m1 = monthFrom(m[2]);
    const m2 = monthFrom(m[5]);
    if (!m1 || !m2) continue;
    const y2 = year2(m[6]);
    const y1raw = year2(m[3]) ?? (y2 ? (m1 > m2 ? y2 - 1 : y2) : null);
    const s = resolveYear(y1raw, m1, Number(m[1]), m.index + m[0].length);
    if (!s) continue;
    const ey = y2 ?? (m2 < m1 ? s.y + 1 : s.y);
    push(m.index, m[0].length, { y: s.y, m: m1, d: Number(m[1]) }, { y: ey, m: m2, d: Number(m[4]) }, s.inferred);
  }

  // Word ranges within a month: "12–14 grudnia 2026", "12 i 13 grudnia".
  const dayRange = new RegExp(`\\b(\\d{1,2})\\s*(?:-|–|—|i|oraz)\\s*(\\d{1,2})\\s+${MONTH_WORD}(?:${YEAR_GAP}(\\d{4})${YEAR_SUFFIX})?(?![\\d:])`, "gi");
  for (const m of text.matchAll(dayRange)) {
    const month = monthFrom(m[3]);
    if (!month) continue;
    const s = resolveYear(year2(m[4]), month, Number(m[1]), m.index + m[0].length);
    if (!s) continue;
    push(m.index, m[0].length, { y: s.y, m: month, d: Number(m[1]) }, { y: s.y, m: month, d: Number(m[2]) }, s.inferred);
  }

  // Single word date: "12 grudnia 2026", "12 gru", "12 XII 2026".
  const single = new RegExp(`\\b(\\d{1,2})\\s*${MONTH_WORD}(?:${YEAR_GAP}(\\d{4})${YEAR_SUFFIX})?(?![\\d:a-ząćęłńóśźż])`, "gi");
  for (const m of text.matchAll(single)) {
    const month = monthFrom(m[2]);
    if (!month) continue;
    // A lone Roman numeral needs a year ("12 X" is too ambiguous) and a space before it.
    if (/^[IVX]+$/.test(m[2]) && !m[3]) continue;
    const s = resolveYear(year2(m[3]), month, Number(m[1]), m.index + m[0].length);
    if (!s) continue;
    push(m.index, m[0].length, { y: s.y, m: month, d: Number(m[1]) }, null, s.inferred);
  }

  // Numeric ranges: "12-14.12.2026", "12.12-14.12.2026", "12.12.2026 - 14.12.2026".
  for (const m of text.matchAll(/\b(\d{1,2})(?:\.(\d{1,2}))?(?:\.(20\d{2}))?\s*(?:-|–|—)\s*(\d{1,2})\.(\d{1,2})\.(20\d{2}|\d{2})\b/g)) {
    const ey = year2(m[6])!;
    const em = Number(m[5]);
    const sm = m[2] ? Number(m[2]) : em;
    const sy = m[3] ? Number(m[3]) : (sm > em ? ey - 1 : ey);
    push(m.index, m[0].length, { y: sy, m: sm, d: Number(m[1]) }, { y: ey, m: em, d: Number(m[4]) }, false);
  }
  // Numeric single: "12.12.2026", "12/12/2026", "12.12.26".
  for (const m of text.matchAll(/\b(\d{1,2})[./](\d{1,2})[./](20\d{2}|\d{2})(?![\d.])/g)) {
    push(m.index, m[0].length, { y: year2(m[3])!, m: Number(m[2]), d: Number(m[1]) }, null, false);
  }
  return out.sort((a, b) => a.index - b.index);
}

/** First time ("godz. 18:00", "18:00") anywhere in a short text. */
export function findTime(text: string): { h: number; mi: number } | null {
  const m = /(?:godz(?:ina|\.)?|g\.|start|rozpocz[eę]cie\w*|pocz[aą]tek)\s*:?\s*(\d{1,2})[:.](\d{2})|(?<![\d.:])(\d{1,2}):(\d{2})(?![\d:])/i.exec(text);
  if (!m) return null;
  const h = Number(m[1] ?? m[3]);
  const mi = Number(m[2] ?? m[4]);
  return h <= 23 && mi <= 59 ? { h, mi } : null;
}

/** Converts a found date to ISO start/end in UTC (local Warsaw wall clock). */
export function toIsoRange(found: FoundDate): { startAt: string; endAt: string | null; isAllDay: boolean } {
  const { start, end, time, endTime } = found;
  const startAt = warsawLocalToIso(start.y, start.m, start.d, time?.h ?? 0, time?.mi ?? 0);
  let endAt: string | null = null;
  if (end) endAt = warsawLocalToIso(end.y, end.m, end.d, endTime?.h ?? 23, endTime?.mi ?? (endTime ? 0 : 59));
  else if (endTime && time && (endTime.h > time.h || (endTime.h === time.h && endTime.mi > time.mi))) endAt = warsawLocalToIso(start.y, start.m, start.d, endTime.h, endTime.mi);
  return { startAt, endAt, isAllDay: !time };
}

/** True when the text looks like a news teaser rather than an event entry. */
export function looksLikeNews(text: string): boolean {
  const lower = normalizeText(text);
  return /\b(czytaj wiecej|czytaj dalej|wiecej informacji o|komunikat|ogloszenie|zarzadzenie|przetarg|sesja rady|obwieszczenie|informacja o wynikach|nabor wnioskow|harmonogram odbioru|odbior odpadow)\b/.test(lower)
    && !/\b(koncert|spektakl|festiwal|wystawa|zaprasza|zapraszamy|bilety|wstep)\b/.test(lower);
}
