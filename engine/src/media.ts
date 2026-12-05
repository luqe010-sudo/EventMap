// Event images with a licence that allows reuse (owner request 2026-12-01: "legalnie pobrać
// plakat ze źródła albo dobrać pasującą grafikę z darmową licencją"). In this order:
// 1. the organiser's own image (schema.org image / og:image) — ONLY when the image itself
//    (ImageObject.license) or the page (rel="license") states CC0, public domain, CC BY or
//    CC BY-SA. A poster without such a statement is never used: "publicly visible" is not a licence;
// 2. a photo of the venue from Wikimedia Commons (Wikidata P18 of the source's own entity, or
//    of an item with exactly the venue's name located in the event's city);
// 3. a photo of the performer from Wikimedia Commons (exactly one musician/band/comedian item
//    with that exact name).
// Commons licences are checked file by file via the Commons API (extmetadata): only CC0, public
// domain, CC BY and CC BY-SA, nothing marked non-free or with personality/trademark restrictions.
// The credit (author, licence, file page) travels in the URL fragment of main_image_url
// ("#fot=…&lic=…&src=…"; a fragment is never sent to the image server) and is shown by the
// frontend next to the image (lib/image-credit.ts) — no new Supabase column.

import type { EngineConfig } from "./config.ts";
import { type Db } from "./db.ts";
import { cleanPerformers, type ImageCandidate, reusableLicense } from "./extract/details.ts";
import { cleanText, type EventFacts, normalizeText } from "./facts.ts";
import { isBlockedDomain } from "./legal/policy.ts";
import type { Fetcher } from "./net/fetcher.ts";
import { recall, remember } from "./store.ts";

export type ImageCredit = { author: string | null; license: string; licenseUrl: string | null; page: string };
export type EventImage = {
  url: string;
  credit: ImageCredit;
  origin: "source_licensed" | "commons_source" | "commons_venue" | "commons_performer" | "openverse_venue" | "openverse_theme";
  matched: string;
  /** A photo of the theme, not of this event (openverse.ts): the portal labels it "Zdjęcie ilustracyjne". */
  illustrative?: boolean;
};

export const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
export const LOOKUP_TTL_MS = 30 * 24 * 3600_000;
export const IMAGE_FILE = /\.(jpe?g|png|webp)$/i;

/** main_image_url with the credit in the fragment. */
export function imageUrlWithCredit(image: EventImage): string {
  const params = new URLSearchParams();
  if (image.credit.author) params.set("fot", image.credit.author.slice(0, 120));
  params.set("lic", image.credit.license);
  params.set("src", image.credit.page);
  if (image.illustrative) params.set("ilu", "1");
  const base = image.url.split("#")[0];
  return `${base}#${params.toString()}`.slice(0, 2000);
}

function httpUrl(value: string): URL | null {
  try { const url = new URL(value); return /^https?:$/.test(url.protocol) ? url : null; } catch { return null; }
}

/** The organiser's own image, only with an explicit reusable licence. */
export function licensedSourceImage(candidates: ImageCandidate[] | undefined, pageUrl: string): EventImage | null {
  for (const candidate of candidates ?? []) {
    const url = httpUrl(candidate.url);
    if (!url || isBlockedDomain(url.hostname) || !candidate.license || !reusableLicense(candidate.license)) continue;
    if (/\.(svg|gif|ico)(\?|$)/i.test(url.pathname) || /(logo|favicon|placeholder|default|sprite|icon)/i.test(url.pathname)) continue;
    return {
      url: url.toString(),
      credit: { author: candidate.author, license: candidate.license, licenseUrl: candidate.licenseUrl, page: pageUrl },
      origin: "source_licensed", matched: "licencja na stronie organizatora"
    };
  }
  return null;
}

/** Accepts a Commons licence label only when it allows commercial reuse and adaptation. */
export function commonsLicenseOk(meta: Record<string, { value?: string } | undefined>): string | null {
  if (String(meta.NonFree?.value ?? "").toLowerCase() === "true") return null;
  if (/(personality|trademark|insignia|costume)/i.test(String(meta.Restrictions?.value ?? ""))) return null;
  const short = cleanText(meta.LicenseShortName?.value ?? "", 80) ?? "";
  // The licence name decides when present (a mismatching LicenseUrl never rescues an NC/ND file).
  const label = short ? reusableLicense(short) : reusableLicense(meta.LicenseUrl?.value ?? "");
  if (!label) return null;
  return /^cc0|^public domain|^pd\b|domena/i.test(short) ? label : short.replace(/\s+/g, " ").trim() || label;
}

export type CommonsFile = {
  thumb: string; page: string; license: string; licenseUrl: string | null; author: string | null;
  /** Size of the original file (null when the API did not say) and its Commons categories, pipe-separated. */
  width: number | null; height: number | null; categories: string;
};

/** Licence and thumbnail of one Commons file; null when not reusable. */
export async function commonsFile(fetcher: Fetcher, fileName: string): Promise<CommonsFile | null> {
  const name = fileName.replace(/^File:/i, "").trim();
  if (!name || !IMAGE_FILE.test(name)) return null;
  const url = `${COMMONS_API}?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=url%7Csize%7Cextmetadata&iiurlwidth=1280&titles=${encodeURIComponent(`File:${name}`)}`;
  const response = await fetcher.get(url, { accept: "application/json", skipRobots: true });
  if (!response.ok) return null;
  const data = JSON.parse(response.body) as { query?: { pages?: Array<{ imageinfo?: Array<{ thumburl?: string; url?: string; descriptionurl?: string; width?: number; height?: number; extmetadata?: Record<string, { value?: string }> }> }> } };
  const info = data.query?.pages?.[0]?.imageinfo?.[0];
  if (!info?.extmetadata) return null;
  const license = commonsLicenseOk(info.extmetadata);
  const thumb = info.thumburl ?? info.url;
  if (!license || !thumb || !httpUrl(thumb)) return null;
  const author = cleanText(info.extmetadata.Artist?.value ?? "", 120);
  return { thumb, page: info.descriptionurl ?? `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}`, license, licenseUrl: info.extmetadata.LicenseUrl?.value ?? null, author: author || null,
    width: typeof info.width === "number" ? info.width : null, height: typeof info.height === "number" ? info.height : null,
    categories: String(info.extmetadata.Categories?.value ?? "").slice(0, 2000) };
}

/** "http://commons.wikimedia.org/wiki/Special:FilePath/A%20B.jpg" → "A B.jpg". */
export function fileNameFromP18(value: string): string | null {
  const last = value.split("/").pop();
  if (!last) return null;
  try { return decodeURIComponent(last).replaceAll("_", " "); } catch { return null; }
}

function sparqlString(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"").replace(/[\r\n]+/g, " ")}"`;
}

async function sparql(fetcher: Fetcher, config: Pick<EngineConfig, "wikidataSparqlUrl">, query: string): Promise<Array<Record<string, { value: string } | undefined>>> {
  const response = await fetcher.get(`${config.wikidataSparqlUrl}?format=json&query=${encodeURIComponent(query)}`, { accept: "application/sparql-results+json", skipRobots: true });
  if (!response.ok) throw new Error(`Wikidata HTTP ${response.status}`);
  return (JSON.parse(response.body) as { results: { bindings: Array<Record<string, { value: string } | undefined>> } }).results.bindings;
}

/** P18 of one Wikidata item (the source's own entity, from discovery). */
export function sourceImageQuery(qid: string): string {
  return `SELECT ?img WHERE { wd:${qid} wdt:P18 ?img } LIMIT 1`;
}

/** Items named exactly like the venue (pl), located in a place named like the city, with a photo. */
export function venueImageQuery(venue: string, city: string): string {
  return `SELECT DISTINCT ?i ?img WHERE { ?i rdfs:label ${sparqlString(venue)}@pl ; wdt:P18 ?img ; wdt:P131* ?c . ?c rdfs:label ${sparqlString(city)}@pl . } LIMIT 4`;
}

/** Musicians, bands and comedians named exactly like the performer, with a photo. */
export function performerImageQuery(name: string): string {
  const label = sparqlString(name);
  return `SELECT DISTINCT ?i ?img WHERE { { ?i rdfs:label ${label}@pl } UNION { ?i rdfs:label ${label}@en } ?i wdt:P18 ?img .
    { ?i wdt:P31/wdt:P279* wd:Q2088357 } UNION { ?i wdt:P106/wdt:P279* wd:Q639669 } UNION { ?i wdt:P106 wd:Q245068 } UNION { ?i wdt:P106 wd:Q177220 } } LIMIT 4`;
}

type Lookup = { image: EventImage | null; at: string };

async function cached(db: Db, key: string, now: Date, run: () => Promise<EventImage | null>): Promise<EventImage | null> {
  const hit = recall<Lookup | null>(db, "image_lookup", key, null);
  if (hit && now.getTime() - Date.parse(hit.at) < LOOKUP_TTL_MS) return hit.image;
  const image = await run();
  remember(db, "image_lookup", key, { image, at: now.toISOString() });
  return image;
}

async function fromBindings(fetcher: Fetcher, rows: Array<Record<string, { value: string } | undefined>>, origin: EventImage["origin"], matched: string): Promise<EventImage | null> {
  // Exactly one entity, or we would risk a photo of the wrong place/person.
  const entities = new Set(rows.map(row => row.i?.value).filter(Boolean));
  if (entities.size > 1 || !rows[0]?.img?.value) return null;
  const file = fileNameFromP18(rows[0].img.value);
  const info = file ? await commonsFile(fetcher, file) : null;
  if (!info) return null;
  return { url: info.thumb, credit: { author: info.author, license: info.license, licenseUrl: info.licenseUrl, page: info.page }, origin, matched };
}

export type ImageInput = {
  facts: EventFacts;
  city: string | null;
  categorySlug: string | null;
  source: { kind: string; name: string | null; wikidata_id: string | null } | null;
};

/**
 * Best reusable image for an event, or null. Network lookups are cached for 30 days per key,
 * so one venue or performer costs one Wikidata + one Commons request a month.
 */
export async function chooseImage(ctx: { db: Db; fetcher: Fetcher; config: Pick<EngineConfig, "wikidataSparqlUrl">; now(): Date }, input: ImageInput): Promise<EventImage | null> {
  const { facts, source } = input;
  const own = licensedSourceImage(facts.details?.images, facts.url);
  if (own) return own;
  const now = ctx.now();
  const venue = facts.venueName?.replace(/\s*[-–—,]\s*(sala|scena|hol|piętro|parter|foyer).*$/i, "").trim() ?? null;
  // The source is the venue itself (its own calendar, its Wikidata entity from discovery).
  const atSourceSeat = source?.wikidata_id && /^Q\d+$/.test(source.wikidata_id) && ["venue", "institution"].includes(source.kind)
    && (facts.venueAssumed || !venue || (source.name && normalizeText(source.name).includes(normalizeText(venue))) || (source.name && normalizeText(venue).includes(normalizeText(source.name))));
  if (atSourceSeat && source?.wikidata_id) {
    const qid = source.wikidata_id;
    const image = await cached(ctx.db, `source:${qid}`, now, async () => fromBindings(ctx.fetcher, (await sparql(ctx.fetcher, ctx.config, sourceImageQuery(qid))).map(row => ({ ...row, i: { value: qid } })), "commons_source", source.name ?? qid));
    if (image) return image;
  }
  if (venue && venue.length >= 4 && input.city && !facts.venueAssumed) {
    const city = input.city;
    const image = await cached(ctx.db, `venue:${normalizeText(venue)}|${normalizeText(city)}`, now, async () => fromBindings(ctx.fetcher, await sparql(ctx.fetcher, ctx.config, venueImageQuery(venue, city)), "commons_venue", `${venue}, ${city}`));
    if (image) return image;
  }
  if (["koncerty", "stand-up", "kabaret", "festiwale", "imprezy"].includes(input.categorySlug ?? "")) {
    for (const name of cleanPerformers(facts.details?.performers, facts.title).slice(0, 2)) {
      if (name.length < 3) continue;
      const image = await cached(ctx.db, `performer:${normalizeText(name)}`, now, async () => fromBindings(ctx.fetcher, await sparql(ctx.fetcher, ctx.config, performerImageQuery(name)), "commons_performer", name));
      if (image) return image;
    }
  }
  return null;
}
