// Photos for events without their own image, found through Openverse (owner 2026-12-05: "Zaplanuj
// użycie Openverse API do dopasowywania zdjęć do wydarzeń, do których nie ma oryginalnego zdjęcia";
// plan: docs/event-engine/openverse-images.md). This is the LAST step after media.ts chooseImage:
// the organiser's licensed image and the Wikidata photos always come first.
//
// - Openverse is only the search engine. Its terms say it does not verify licences, so every result
//   is checked at its source: in stage 1 only Wikimedia Commons files (source=wikimedia), verified
//   through the Commons API (media.ts commonsFile). Licence, author, thumbnail and file page come from
//   Commons, never from Openverse. Flickr and other providers are not used (owner decision D2).
// - Two kinds of photos: the venue itself (every significant word of its name and the city in the
//   file title), or the theme of the event (a fixed dictionary: tag, category or a word of the
//   title → an English query). A theme photo is never presented as a photo of the event:
//   `illustrative: true` → "ilu=1" in the credit fragment → "Zdjęcie ilustracyjne" on the portal.
// - Never searched by a performer's name (a text search returns random people) and nothing that
//   looks like a portrait, a child or a face (title, Openverse tags, Commons categories); Commons
//   files with personality restrictions are already refused by commonsLicenseOk.
// - Requests: through the Fetcher (neutral User-Agent, VPN on the owner's computer, per-host spacing),
//   no account, results cached for 30 days, a daily cap, and a cooldown after 429 or a server error.

import type { EngineConfig } from "./config.ts";
import { type Db, json, nowIso } from "./db.ts";
import { suggestTags } from "./event-tags.ts";
import type { EventFacts } from "./facts.ts";
import { localDay, normalizeText } from "./facts.ts";
import { type CommonsFile, commonsFile, type EventImage, IMAGE_FILE, LOOKUP_TTL_MS } from "./media.ts";
import { FetchRefused, type Fetcher } from "./net/fetcher.ts";
import { bumpMetric, metricsForDay, recall, remember, warsawDay } from "./store.ts";

/** Licences asked from Openverse; each file is checked again on Commons (invariant 2). */
export const OPENVERSE_LICENSES = "cc0,pdm,by,by-sa";
/** A theme photo appears at most once per city within this many days of another event's start. */
export const THEME_CITY_GAP_DAYS = 7;
/** A theme photo illustrates at most this many upcoming events in total. */
export const THEME_MAX_UPCOMING = 10;
/** Commons checks per event (each is one request unless cached). */
const MAX_VERIFY = 4;
/** A miss is not searched again for this long (new events and refreshed caches may change it). */
export const MISS_RETRY_MS = 7 * 24 * 3600_000;
const MIN_WIDTH = 1000;
const MIN_RATIO = 1.2;
const MAX_RATIO = 2.3;

/** People in the picture: title words, Openverse tags or Commons categories (normalizeText form). */
const PERSON = /\b(portrait|portraits|portret|portrety|selfie|headshot|face|faces|twarz|child|children|kid|kids|baby|babies|toddler|infant|dziecko|dzieci|niemowle|girl|girls|boy|boys|nude|nudity|naked|wedding|slub|bride|groom|people of|men of|women of|school|schools|pupils|students|kindergarten|ysgol|szkola|szkoly|uczniowie|przedszkole|przedszkola|performing|performer|performers|bassist|guitarist|drummer|singer|singers|rapper|vocalist|musician|musicians|dancer|dancers|actor|actress|hosts|presenter|troupe|band members)\b/;
/** Not a photo of a place or a scene. */
const NOT_A_PHOTO = /\b(logo|logos|icon|map|mapa|plan|diagram|poster|plakat|flyer|ulotka|screenshot|zrzut|coat of arms|herb|flag|flaga|signature|podpis|scan|skan|document|dokument)\b/;
/** Photographs only: on Commons a PNG is nearly always a graphic (an emblem came back for "sheet music"). */
const PHOTO_FILE = /\.(jpe?g|webp)$/i;
/**
 * A theme photo shows the scene, not a part of a building or an ancient ruin: "theatre stage" found Roman
 * theatres and "concert hall interior" ceilings and stairs (owner review of the dry run, 2026-12-05).
 */
const NOT_A_SCENE = /\b(ceiling|ceilings|detail|details|staircase|stairs|stairway|lobby|foyer|corridor|hallway|toilet|restroom|roman|ancient|ruin|ruins|archaeological)\b/;
/** Commons categories of ancient sites (theme photos only: a castle ruin can be a real venue). */
const ANCIENT_CATEGORY = /\b(ancient|roman theat\w*|archaeological sites?)\b/i;

/**
 * Commons files refused by hand in the owner's review of the dry run (2026-12-05): people in the
 * foreground, logos, unreadable or unrelated pictures that the word rules let through. Names as in
 * OpenverseItem.file (spaces, no "File:"). Reasons: docs/event-engine/STATE.md.
 */
export const BLOCKED_FILES: ReadonlySet<string> = new Set([
  "88mph high res illuminated dance floor 20260411.jpg",
  "Bet She'an Roman theatre stage WV IL.JPG",
  "Bet She'an Theatre stage 1230.jpg",
  "Jerash South Theatre Stage.jpg",
  "SH 上海旅遊 Shanghai Tour 白玉蘭劇場 Magnolia Theatre stage performance artists July-2011.jpg",
  "Arlene Schnitzer Concert Hall - interior detail.JPG",
  "Christmas Candle Veins (26120483570).jpg",
  "10th Pyongyang Autumn International Trade Fair (15357300862).jpg",
  "Nampo-Dong Christmas Lights in Busan.jpg",
  "Natchitoches Christmas Lights of 2021 13.jpg",
  "Basketball Hoop, Birkenshaw Bottoms - geograph.org.uk - 5114502.jpg",
  "Carl Perkins 1956 Gibson ES-5 Switchmaster with Blue Suede Shoes Sheet Music - Rock & Roll Hall of Fame and Museum, Cleveland (by Adam Jones).jpg",
  "Christmas Lights Park Street, Kolkata 6.jpg",
  "Christmas candle.JPG",
  "Himne Aceh Mulia Sheet Music.png",
  "Pole Mounted Christmas Candle - panoramio.jpg",
  "Rear panel of mixing console and amplifiers at concert of band 'Dead Can Dance' in Barcelona, May 2022.jpg",
  "Saydashev Big Concert Hall interiors (2021-06-02) 22.jpg",
  "Saydashev Big Concert Hall interiors (2022-11-20) 66.jpg",
  "View of an abandoned basketball hoop in Parsloes Park - geograph.org.uk - 6796359.jpg",
  "Wilmington Grand Opera House auditorium decoration.jpg"
]);

export type OpenverseItem = { id: string; title: string; file: string; width: number | null; height: number | null; tags: string[] };

export type Theme = {
  id: string;
  query: string;
  /** Further queries, asked in order only when every photo of the previous one is used up or refused. */
  more?: readonly string[];
  /** Any of these engine tags (event-tags.ts). */
  tags?: readonly string[];
  /** A word of the title (normalizeText form). */
  title?: RegExp;
  /** Every event of these categories. */
  wholeCategories?: readonly string[];
  /** Restriction: the theme applies only in these categories. */
  onlyIn?: readonly string[];
};

const SPORT = ["sport", "mecze"] as const;
/**
 * Music genre tags illustrate only musical events: in workshops, films or talks the same word names
 * something else ("jazz" in a street dance class, "taniec" in a talk about a film; dry run 2026-12-05).
 */
const MUSIC = ["koncerty", "festiwale", "imprezy"] as const;

// Order matters: the first theme that matches wins, so specific titles go before tags and tags
// before whole categories. Audience tags (children, families) are not themes on purpose: a photo
// of other people's children must not illustrate an event. Queries are English (the index is).
export const THEMES: readonly Theme[] = [
  { id: "opera", query: "opera house auditorium", title: /\b(opera|operow\w*|operetk\w*)\b/ },
  { id: "ballet", query: "ballet pointe shoes", title: /\b(balet\w*|dziadek do orzechow)\b/ },
  { id: "organ", query: "pipe organ church interior", title: /\b(organy|organach|organow\w*|organista|organisty)\b/ },
  { id: "choir", query: "sheet music", title: /\b(chor|choru|chorow\w*|chorem)\b/ },
  { id: "christmas-market", query: "christmas market stalls", title: /\b(jarmark|kiermasz)\w* (swiateczn|bozonarodzeniow|adwentow|gwiazdkow)\w*/ },
  { id: "run", query: "running shoes", title: /\b(bieg|biegi|biegu|maraton\w*|polmaraton\w*|parkrun|nordic walking)\b/ },
  // Sport disciplines only by the title: the category alone would put a football photo on a volleyball match.
  { id: "volleyball", query: "volleyball net", onlyIn: SPORT, title: /\b(siatkow\w*|plusliga|tauron liga)\b/ },
  { id: "basketball", query: "basketball hoop", onlyIn: SPORT, title: /\b(koszykow\w*|basket\w*)\b/ },
  { id: "handball", query: "handball goal", onlyIn: SPORT, title: /\b(reczn\w*|szczypiorn\w*)\b/ },
  { id: "ice-hockey", query: "ice hockey rink", onlyIn: SPORT, title: /\b(hokej\w*)\b/ },
  { id: "speedway", query: "speedway track", onlyIn: SPORT, title: /\b(zuzel\w*|speedway)\b/ },
  { id: "football", query: "football stadium", onlyIn: SPORT, title: /\b(pilk\w* nozn\w*|ekstraklas\w*|i liga|ii liga)\b/ },
  { id: "exhibition", query: "art exhibition gallery interior", title: /\b(wystaw\w*|wernisaz\w*|ekspozycj\w*)\b/ },
  { id: "film", query: "cinema hall screen", title: /\b(film|filmu|filmy|filmow|seans\w*|kino|kina|dkf|projekcj\w*)\b/ },
  { id: "carols", query: "christmas candles", tags: ["koledy"] },
  { id: "christmas-concert", query: "christmas lights", tags: ["boze-narodzenie"], onlyIn: ["koncerty", "festiwale"] },
  { id: "jazz", query: "saxophone", tags: ["jazz"], onlyIn: MUSIC },
  { id: "classical", query: "concert hall interior", more: ["concert hall stage", "philharmonic hall"], tags: ["muzyka-klasyczna"], onlyIn: MUSIC },
  { id: "rock", query: "electric guitar amplifier", tags: ["rock", "metal"], onlyIn: MUSIC },
  { id: "blues", query: "acoustic guitar", tags: ["blues"], onlyIn: MUSIC },
  { id: "shanty", query: "sailing ship rigging", tags: ["szanty"] },
  { id: "folk", query: "polish folk embroidery", tags: ["folk", "folklor"] },
  { id: "electronic", query: "dj mixer turntables", tags: ["elektronika"], onlyIn: MUSIC },
  { id: "hip-hop", query: "microphone stage lights", tags: ["rap"], onlyIn: MUSIC },
  { id: "dance", query: "dance floor lights", tags: ["taniec"], onlyIn: MUSIC },
  { id: "board-games", query: "board games table", tags: ["planszowki"] },
  { id: "crafts", query: "handicraft tools", tags: ["rekodzielo"] },
  { id: "photography", query: "photography exhibition", tags: ["fotografia"] },
  { id: "books", query: "library bookshelves reading", tags: ["ksiazki"] },
  { id: "reenactment", query: "medieval armour", tags: ["rekonstrukcje"] },
  { id: "food-trucks", query: "food trucks festival", tags: ["food-trucki"] },
  { id: "regional-food", query: "traditional polish food", tags: ["kuchnia-regionalna"] },
  { id: "motorcycles", query: "motorcycles parked", tags: ["motocykle"] },
  { id: "museum-night", query: "museum interior", tags: ["noc-muzeow"] },
  { id: "halloween", query: "halloween pumpkins", tags: ["halloween"] },
  { id: "easter", query: "easter eggs decorated", tags: ["wielkanoc"] },
  { id: "harvest", query: "harvest wreath", tags: ["dozynki"] },
  { id: "kayaks", query: "kayaks river", tags: ["na-wodzie"] },
  { id: "christmas", query: "christmas lights decorations", tags: ["boze-narodzenie"] },
  { id: "theatre", query: "theatre stage", more: ["theatre auditorium", "proscenium theatre"], wholeCategories: ["teatr"], title: /\b(spektakl\w*|teatr\w*|przedstawieni\w*)\b/ },
  { id: "stand-up", query: "microphone stand stage", wholeCategories: ["stand-up"] },
  { id: "cabaret", query: "theatre curtain", wholeCategories: ["kabaret", "kabarety"] },
  { id: "cinema", query: "cinema hall screen", wholeCategories: ["kino"] },
  { id: "concert", query: "concert stage lights", more: ["concert hall stage"], wholeCategories: ["koncerty"], title: /\b(koncert\w*|recital\w*)\b/ },
  { id: "festival", query: "festival stage lights", wholeCategories: ["festiwale"] },
  { id: "party", query: "dance floor lights", wholeCategories: ["imprezy"] },
  { id: "fair", query: "trade fair hall", wholeCategories: ["targi"] },
  { id: "car-show", query: "classic car show", wholeCategories: ["motoryzacja"] }
];

const THEME_TAGS: ReadonlySet<string> = new Set(THEMES.flatMap(theme => theme.tags ?? []));

/** The theme of an event, or null (then the portal's own cover stays). */
export function themeFor(input: { title: string; categorySlug: string | null; tags: readonly string[] }): Theme | null {
  const title = normalizeText(input.title);
  const category = input.categorySlug ?? "";
  for (const theme of THEMES) {
    if (theme.onlyIn && !theme.onlyIn.includes(category)) continue;
    if (theme.title?.test(title) || theme.tags?.some(tag => input.tags.includes(tag)) || theme.wholeCategories?.includes(category)) return theme;
  }
  return null;
}

/** Words of a venue name that identify it; generic words alone ("Teatr", "Hala sportowa") do not. */
const GENERIC_VENUE = new Set(["teatr", "kino", "klub", "kosciol", "parafia", "hala", "sala", "dom", "kultury", "centrum", "osrodek", "muzeum", "biblioteka", "publiczna", "miejska", "miejski", "gminna", "gminny", "powiatowa", "wojewodzka", "filharmonia", "park", "rynek", "plac", "scena", "galeria", "aula", "szkola", "stadion", "arena", "amfiteatr", "kawiarnia", "cafe", "restauracja", "pub", "bar", "glowna", "duza", "mala", "kameralna", "sportowa", "widowiskowa", "widowiskowo", "sportowo", "im", "imienia", "the", "i", "w", "we", "na", "pod", "przy", "ul", "al"]);

/** A street address, not a venue ("Jana Nowaka-Jeziorańskiego 24", "ul. Długa 1"): a street named after a person would find their portrait. */
const ADDRESS = /^\s*(ul|al|os|pl|aleja|ulica|plac|osiedle)\b\.?|\s\d+[a-z]?(\s*\/\s*\d+)?\s*(,|$)/i;

/** Significant words of a venue name (normalizeText form); empty when the name is too generic to search. */
export function venueWords(venue: string): string[] {
  if (ADDRESS.test(venue)) return [];
  const name = venue.replace(/\s*[-–—,(].*$/, "").replace(/\bim\.?\s.*$/i, "")
    // "Hala Stulecia we Wrocławiu": the town in the locative is not part of the name.
    .replace(/\s+we?\s+\p{Lu}[\p{L}-]*(\s+\p{Lu}[\p{L}-]*)?\s*$/u, "").trim();
  const words = normalizeText(name).split(" ").filter(word => word.length >= 3 || /^\d+$/.test(word));
  if (!words.some(word => !GENERIC_VENUE.has(word) && !/^\d+$/.test(word))) return [];
  return words.filter(word => !GENERIC_VENUE.has(word) || words.length <= 3).slice(0, 5);
}

/** Stem of a town name for inflected forms in titles ("Wrocław" → "wroclaw" matches "wroclawiu", "Warszawa" → "warszaw"). */
function cityStem(city: string): string {
  const first = normalizeText(city).split(" ")[0] ?? "";
  return first.length >= 5 && /[aeiouy]$/.test(first) ? first.slice(0, -1) : first;
}

/**
 * Words that may stand next to the venue in the title of a photo OF THE VENUE (building, hall,
 * interior, a year). Anything else — a band, a person, an event — means the photo shows something
 * at the venue ("Mother's Cake Progresja Warszawa 2014"), not the venue itself.
 */
const VENUE_PHOTO_WORDS = new Set(["w", "we", "na", "z", "i", "of", "the", "in", "at", "and", "a", "hala", "sala", "budynek", "budynku", "gmach", "gmachu", "wnetrze", "wnetrza", "widok", "fasada", "elewacja", "wejscie", "noca", "noc", "nocy",
  "zima", "lato", "jesien", "wiosna", "panorama", "building", "interior", "exterior", "view", "facade", "entrance", "front", "night", "hall", "main", "inside", "outside", "aerial", "from", "above", "jpg", "jpeg", "png", "webp"]);

/** A photo of the venue: every significant word and the town in the file title, and nothing else but building words. */
export function titleShowsVenue(item: Pick<OpenverseItem, "title" | "tags">, words: readonly string[], city: string): boolean {
  const titleWords = normalizeText(item.title).split(" ").filter(Boolean);
  if (!words.length || !words.every(word => titleWords.includes(word))) return false;
  const stem = cityStem(city);
  if (!stem) return false;
  const cityShown = titleWords.some(word => word.startsWith(stem)) || words.some(word => word.startsWith(stem)) || item.tags.some(tag => normalizeText(tag).startsWith(stem));
  if (!cityShown) return false;
  const cityWords = normalizeText(city).split(" ");
  return titleWords.every(word => words.includes(word) || word.startsWith(stem) || cityWords.includes(word) || VENUE_PHOTO_WORDS.has(word) || /^\d+$/.test(word) || word.length <= 1);
}

/**
 * A theme photo must say in its title what it shows ("Jazz concert in a club"): titles that are only a
 * name ("Pitbull (7906567880)", "Blake 1") are photos of a person, whatever the search ranked them for.
 */
export function titleShowsTheme(title: string, theme: Pick<Theme, "query">): boolean {
  const queryWords = normalizeText(theme.query).split(" ").filter(word => word.length >= 4 && !["polish", "with", "from", "christmas", "traditional", "classic", "music"].includes(word)).map(word => word.replace(/s$/, ""));
  const matches = (text: string) => { const words = normalizeText(text).split(" "); return queryWords.filter(word => words.some(titleWord => titleWord.startsWith(word))).length; };
  // "Pendulum, Future Music Festival 2011": a name before the first comma is who is in the picture.
  if (NOT_A_SCENE.test(normalizeText(title))) return false;
  const comma = title.indexOf(",");
  if (comma > 0 && !matches(title.slice(0, comma))) return false;
  // Two words of a several-word query ("Theatre stage", "stage … lights"): one word alone matched a
  // monument for "dance floor lights" and a bassist for "microphone stand stage" (live dry run 2026-12-05).
  return matches(title) >= Math.min(2, queryWords.length);
}

/** Pre-filter on Openverse metadata (the Commons check comes later and decides). */
export function acceptableItem(raw: unknown): OpenverseItem | null {
  if (!raw || typeof raw !== "object") return null;
  const item = raw as Record<string, unknown>;
  const license = String(item.license ?? "").toLowerCase();
  if (!["cc0", "pdm", "by", "by-sa"].includes(license)) return null;
  if (item.mature === true) return null;
  const id = typeof item.id === "string" ? item.id : "";
  const url = typeof item.url === "string" ? item.url : "";
  let file: string | null = null;
  try {
    const parsed = new URL(url);
    // Stage 1: Commons files only — the only provider whose licence we can check at the source without an account.
    if (parsed.protocol !== "https:" || parsed.hostname !== "upload.wikimedia.org") return null;
    file = decodeURIComponent(parsed.pathname.split("/").pop() ?? "").replaceAll("_", " ");
  } catch { return null; }
  if (!id || !file || !IMAGE_FILE.test(file)) return null;
  const title = typeof item.title === "string" ? item.title.slice(0, 300) : file;
  const tags = Array.isArray(item.tags) ? item.tags.map(tag => (tag && typeof tag === "object" ? String((tag as { name?: unknown }).name ?? "") : "")).filter(Boolean).slice(0, 40) : [];
  if (!itemAllowed({ title, file, tags })) return null;
  const width = typeof item.width === "number" ? item.width : null;
  const height = typeof item.height === "number" ? item.height : null;
  if (width && height && !sizeOk(width, height)) return null;
  return { id, title, file, width, height, tags };
}

/** No people and no documents in the title, file name or tags. */
export function titleAcceptable(item: Pick<OpenverseItem, "title" | "file" | "tags">): boolean {
  const words = normalizeText(`${item.title} ${item.file} ${item.tags.join(" ")}`);
  return !PERSON.test(words) && !NOT_A_PHOTO.test(words);
}

/** Title rules, photographs only and not refused by hand; runs on cached results too, so a change applies at once. */
export function itemAllowed(item: Pick<OpenverseItem, "title" | "file" | "tags">): boolean {
  return PHOTO_FILE.test(item.file) && !BLOCKED_FILES.has(item.file) && titleAcceptable(item);
}

function sizeOk(width: number, height: number): boolean {
  const ratio = width / height;
  return width >= MIN_WIDTH && ratio >= MIN_RATIO && ratio <= MAX_RATIO;
}

/** Commons categories of photos of a person or a band ("Pitbull (rapper) in concert", "Jessica Mauboy performing"). */
const PERFORMER_CATEGORY = /\b(in concert|performing|performances by|choirs?|dancers?|ensembles?|orchestras?|performers?|singers?|rappers?|musicians?|vocalists?|guitarists?|drummers?|bassists?|pianists?|violinists?|djs?|actors?|actresses|comedians?|politicians?|athletes?|footballers?|players?|living people|bands?|musical groups?|people)\b/i;

/** The Commons answer for a file Openverse found: licence, size and no people in its categories. */
export function verifiedFile(info: CommonsFile | null): CommonsFile | null {
  if (!info) return null;
  if (info.width && info.height && !sizeOk(info.width, info.height)) return null;
  if (PERSON.test(normalizeText(info.categories)) || /\b(portraits?|children|selfies?)\b/i.test(info.categories) || PERFORMER_CATEGORY.test(info.categories)) return null;
  return info;
}

/** A theme photo additionally is not an ancient site ("Ancient Roman Theatre in Beit She'an" for "theatre stage"). */
export function verifiedThemeFile(info: CommonsFile | null): CommonsFile | null {
  const verified = verifiedFile(info);
  return verified && !ANCIENT_CATEGORY.test(verified.categories) ? verified : null;
}

export function searchUrl(config: Pick<EngineConfig, "openverse">, query: string): string {
  const params = new URLSearchParams({ q: query.slice(0, 200), source: "wikimedia", license: OPENVERSE_LICENSES, mature: "false", page_size: "20" });
  return `${config.openverse.url}/v1/images/?${params.toString()}`;
}

type OpenverseCtx = { db: Db; fetcher: Fetcher; config: Pick<EngineConfig, "openverse">; now(): Date };
type QueryCache = { at: string; items: OpenverseItem[] };
type Cooldown = { until: string; streak: number };

export type OpenverseBlock = "off" | "cooldown" | "daily_limit" | null;

/** Why Openverse may not be asked right now (cached queries still work). */
export function openverseBlocked(ctx: Pick<OpenverseCtx, "db" | "config" | "now">): OpenverseBlock {
  if (ctx.config.openverse.mode === "off") return "off";
  const cooldown = recall<Cooldown | null>(ctx.db, "openverse", "cooldown", null);
  if (cooldown && Date.parse(cooldown.until) > ctx.now().getTime()) return "cooldown";
  if ((metricsForDay(ctx.db, warsawDay(ctx.now())).openverse_calls ?? 0) >= ctx.config.openverse.dailyCalls) return "daily_limit";
  return null;
}

function startCooldown(ctx: OpenverseCtx, baseMs: number): void {
  const previous = recall<Cooldown | null>(ctx.db, "openverse", "cooldown", null);
  const streak = Math.min((previous?.streak ?? 0) + 1, 6);
  const ms = Math.min(baseMs * 2 ** (streak - 1), 24 * 3600_000);
  remember(ctx.db, "openverse", "cooldown", { until: new Date(ctx.now().getTime() + ms).toISOString(), streak });
  bumpMetric(ctx.db, "openverse_cooldowns");
}

/** Results of one query (cached for 30 days); null = Openverse could not be asked now. */
export async function openverseSearch(ctx: OpenverseCtx, query: string): Promise<{ items: OpenverseItem[] } | { blocked: Exclude<OpenverseBlock, null> | "error" }> {
  const key = normalizeText(query);
  const hit = recall<QueryCache | null>(ctx.db, "openverse_query", key, null);
  // Cached results pass the title rules again: a word added to them later applies at once.
  if (hit && ctx.now().getTime() - Date.parse(hit.at) < LOOKUP_TTL_MS) return { items: hit.items.filter(itemAllowed) };
  const blocked = openverseBlocked(ctx);
  if (blocked) return { blocked };
  bumpMetric(ctx.db, "openverse_calls");
  let body: string;
  try {
    const response = await ctx.fetcher.get(searchUrl(ctx.config, query), { accept: "application/json", skipRobots: true });
    if (response.status >= 500) {
      startCooldown(ctx, 30 * 60_000);
      return { blocked: "cooldown" };
    }
    if (!response.ok) {
      // A query the API refuses (4xx) is remembered as empty instead of being repeated.
      remember(ctx.db, "openverse_query", key, { at: nowIso(ctx.now()), items: [] } satisfies QueryCache);
      bumpMetric(ctx.db, "openverse_http_errors");
      return { items: [] };
    }
    body = response.body;
  } catch (error) {
    if (error instanceof FetchRefused && (error.code === "rate_limited" || error.code === "access_denied" || error.code === "captcha")) {
      startCooldown(ctx, 3600_000);
      return { blocked: "cooldown" };
    }
    throw error;
  }
  let results: unknown[] = [];
  try {
    const data = JSON.parse(body) as { results?: unknown };
    results = Array.isArray(data.results) ? data.results : [];
  } catch {
    bumpMetric(ctx.db, "openverse_http_errors");
    return { blocked: "error" };
  }
  const items = results.map(acceptableItem).filter((item): item is OpenverseItem => Boolean(item));
  remember(ctx.db, "openverse_query", key, { at: nowIso(ctx.now()), items } satisfies QueryCache);
  remember(ctx.db, "openverse", "cooldown", null);
  return { items };
}

/** Commons check of one file, cached for 30 days (a refused file is not asked again). */
async function verify(ctx: OpenverseCtx, file: string): Promise<CommonsFile | null> {
  const hit = recall<{ at: string; info: CommonsFile | null } | null>(ctx.db, "openverse_verify", file, null);
  // The raw Commons answer is cached, the rules run on every use: a stricter rule applies to cached files too.
  if (hit && ctx.now().getTime() - Date.parse(hit.at) < LOOKUP_TTL_MS) return verifiedFile(hit.info);
  const info = await commonsFile(ctx.fetcher, file);
  remember(ctx.db, "openverse_verify", file, { at: nowIso(ctx.now()), info });
  return verifiedFile(info);
}

/** Stable spread of events over the photos of one theme. */
function rotation(seed: number, size: number): number {
  let hash = 2166136261;
  for (const char of String(seed)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return size ? (hash >>> 0) % size : 0;
}

/** A theme photo is free for this event: not in the same city around the same days, not overused. */
export function themePhotoFree(db: Db, imageKey: string, candidateId: number, cityId: string | null, startDay: string, today: string): boolean {
  const total = db.prepare("SELECT count(*) AS n FROM image_picks WHERE image_key = ? AND candidate_id != ? AND start_day >= ?").get(imageKey, candidateId, today) as { n: number };
  if (total.n >= THEME_MAX_UPCOMING) return false;
  if (!cityId) return true;
  const near = db.prepare(`SELECT count(*) AS n FROM image_picks WHERE image_key = ? AND candidate_id != ? AND city_id = ?
    AND abs(julianday(start_day) - julianday(?)) <= ?`).get(imageKey, candidateId, cityId, startDay, THEME_CITY_GAP_DAYS) as { n: number };
  return near.n === 0;
}

function toImage(info: CommonsFile, origin: EventImage["origin"], matched: string, illustrative: boolean): EventImage {
  return { url: info.thumb, credit: { author: info.author, license: info.license, licenseUrl: info.licenseUrl, page: info.page }, origin, matched, ...(illustrative ? { illustrative: true } : {}) };
}

export type OpenverseInput = {
  candidateId: number;
  facts: EventFacts;
  city: string | null;
  cityId: string | null;
  categorySlug: string | null;
  /** Engine tags already given to the record (candidates.tags); computed from the facts when absent. */
  tags?: readonly string[] | null;
};

export type OpenversePick = { image: EventImage | null; reason: string; query: string | null };

/**
 * A verified Commons photo found through Openverse: the venue first, then the theme. Never throws for
 * Openverse refusals (cooldown, cap); network errors of Commons propagate like in chooseImage.
 */
export async function chooseOpenverseImage(ctx: OpenverseCtx, input: OpenverseInput): Promise<OpenversePick> {
  if (ctx.config.openverse.mode === "off") return { image: null, reason: "off", query: null };
  const { facts } = input;
  let blocked: string | null = null;
  const city = input.city ?? facts.city ?? "";
  const venue = facts.venueName && !facts.venueAssumed ? facts.venueName : null;
  const cityWords = normalizeText(city).split(" ");
  // "Jastrzębia Góra - Dom Św. Ignacego" → only the town is left: a photo of the town is not the venue.
  const words = venue ? venueWords(venue).filter((_, __, all) => !all.every(word => cityWords.includes(word))) : [];
  if (venue && words.length && city) {
    const query = words.join(" ").includes(normalizeText(city)) ? words.join(" ") : `${words.join(" ")} ${city}`;
    const found = await openverseSearch(ctx, query);
    if ("blocked" in found) blocked = found.blocked;
    else {
      let checked = 0;
      for (const item of found.items) {
        if (!titleShowsVenue(item, words, city)) continue;
        if (checked++ >= MAX_VERIFY) break;
        const info = await verify(ctx, item.file);
        if (info) return { image: toImage(info, "openverse_venue", `${venue}, ${city}`, false), reason: "venue", query };
      }
    }
  }
  const tags = input.tags?.length ? input.tags : suggestTags({ title: facts.title, keywords: facts.keywords, startAt: facts.startAt, details: facts.details, categorySlug: input.categorySlug }, THEME_TAGS);
  const theme = themeFor({ title: facts.title, categorySlug: input.categorySlug, tags });
  if (!theme) return { image: null, reason: blocked ?? "no_theme", query: null };
  const today = warsawDay(ctx.now());
  const startDay = localDay(facts.startAt);
  let anyResults = false;
  // The next query is asked only when the photos of the previous one are used up or refused.
  for (const query of [theme.query, ...(theme.more ?? [])]) {
    const found = await openverseSearch(ctx, query);
    if ("blocked" in found) return { image: null, reason: found.blocked, query };
    const start = rotation(input.candidateId, found.items.length);
    let checked = 0;
    for (let offset = 0; offset < found.items.length && checked < MAX_VERIFY; offset += 1) {
      const item = found.items[(start + offset) % found.items.length];
      if (!titleShowsTheme(item.title, { query })) continue;
      const cachedInfo = recall<{ at: string; info: CommonsFile | null } | null>(ctx.db, "openverse_verify", item.file, null);
      // The usage limit is checked on the Commons page when the file was verified before, else on the file name.
      const key = cachedInfo?.info?.page ?? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(item.file.replaceAll(" ", "_"))}`;
      if (!themePhotoFree(ctx.db, key, input.candidateId, input.cityId, startDay, today)) continue;
      checked += 1;
      const info = verifiedThemeFile(await verify(ctx, item.file));
      if (!info || !themePhotoFree(ctx.db, info.page, input.candidateId, input.cityId, startDay, today)) continue;
      return { image: toImage(info, "openverse_theme", theme.id, true), reason: "theme", query };
    }
    if (found.items.length) anyResults = true;
  }
  return { image: null, reason: anyResults ? "no_free_photo" : "no_results", query: theme.query };
}

export function isOpenverseImage(image: EventImage | null | undefined): boolean {
  return image?.origin === "openverse_venue" || image?.origin === "openverse_theme";
}

/** Stores a pick (applied = it became candidates.image) or a miss, for the usage limits and the review report. */
export function recordImagePick(db: Db, input: { candidateId: number; pick: OpenversePick; cityId: string | null; startAt: string; applied: boolean; now: Date }): void {
  const image = input.pick.image;
  db.prepare(`INSERT INTO image_picks (candidate_id, image_key, city_id, start_day, origin, query, image, applied, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(candidate_id) DO UPDATE SET image_key = excluded.image_key, city_id = excluded.city_id, start_day = excluded.start_day, origin = excluded.origin,
    query = excluded.query, image = excluded.image, applied = excluded.applied, at = excluded.at`)
    .run(input.candidateId, image?.credit.page ?? null, input.cityId, localDay(input.startAt), image?.origin ?? "none", input.pick.query, image ? JSON.stringify(image) : null, input.applied ? 1 : 0, nowIso(input.now));
}

export function dropImagePick(db: Db, candidateId: number): void {
  db.prepare("DELETE FROM image_picks WHERE candidate_id = ?").run(candidateId);
}

/** Recent picks for the owner's review (newest first). */
export function listImagePicks(db: Db, limit = 100): Array<{ candidateId: number; title: string; city: string | null; origin: string; query: string | null; applied: boolean; image: EventImage | null; at: string }> {
  const rows = db.prepare(`SELECT p.candidate_id, p.origin, p.query, p.applied, p.image, p.at, c.city_name, json_extract(c.facts, '$.title') AS title
    FROM image_picks p JOIN candidates c ON c.id = p.candidate_id WHERE p.origin != 'none' ORDER BY p.at DESC LIMIT ?`).all(limit) as Array<{ candidate_id: number; origin: string; query: string | null; applied: number; image: string | null; at: string; city_name: string | null; title: string }>;
  return rows.map(row => ({ candidateId: row.candidate_id, title: row.title, city: row.city_name, origin: row.origin, query: row.query, applied: row.applied === 1, image: json<EventImage | null>(row.image, null), at: row.at }));
}
