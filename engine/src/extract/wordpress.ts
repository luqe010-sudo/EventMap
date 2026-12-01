// WordPress REST API (the site's own public API, /wp-json). About half of the sources without
// ICS/JSON-LD run WordPress. The API gives titles and links of event posts (custom post types
// such as "events", "spektakl", "kalendarium", or posts in an events category); the event's date
// is then read from each post's own page by the HTML detail reader. Post dates are publication
// dates and are never used as event dates — only to skip archive posts (older than STALE_POST_DAYS).

import { cleanText } from "../facts.ts";
import { isStalePost } from "./pldate.ts";

export type WpRoute = { kind: "tribe"; url: string } | { kind: "posts"; url: string; label: string };

const EVENT_WORDS = /(event|wydarz|imprez|kalendar|spektakl|koncert|repertuar|zapowied|afisz|seans|wystaw)/i;
const NOT_EVENT_TYPES = /(venue|organizer|organizator|location|lokaliz|calendar_embed|series|gallery|galeri|product|portfolio|faq|elementor|popup|cta|snippet|template|font|block|form|feedback|jp_|rcb-|team|player|staff|table|list$|osoba|person|document|notice|komunikat|obwieszcz|aktualno|artykul|nagrod|wydawnictw|edukacj|kursy|zbiory|oddzial)/i;

/** "https://api.w.org/" link or wp-json references in a page. */
export function wpApiRoot(html: string, pageUrl: string): string | null {
  const link = /<link[^>]+rel=["']https:\/\/api\.w\.org\/["'][^>]*href=["']([^"']+)["']/i.exec(html)?.[1]
    ?? /<link[^>]+href=["']([^"']+)["'][^>]*rel=["']https:\/\/api\.w\.org\/["']/i.exec(html)?.[1];
  try {
    if (link) return new URL(link, pageUrl).toString().replace(/\/?$/, "/");
    if (/wp-content|wp-json/.test(html)) return new URL("/wp-json/", pageUrl).toString();
  } catch { /* bad URL */ }
  return null;
}

/** Event routes from /wp-json/wp/v2/types, newest posts first. Venue/organizer helper types are skipped. */
export function wpEventTypeRoutes(typesJson: string, apiRoot: string): WpRoute[] {
  let types: Record<string, { slug?: string; name?: string; rest_base?: string; rest_namespace?: string }>;
  try { types = JSON.parse(typesJson) as typeof types; } catch { return []; }
  const routes: WpRoute[] = [];
  for (const [key, type] of Object.entries(types ?? {})) {
    const base = type?.rest_base;
    if (!base || ["posts", "pages", "media", "attachment"].includes(base)) continue;
    const words = `${key} ${type.slug ?? ""} ${type.name ?? ""} ${base}`;
    if (!EVENT_WORDS.test(words) || NOT_EVENT_TYPES.test(`${key} ${base}`)) continue;
    const namespace = type.rest_namespace ?? "wp/v2";
    routes.push({ kind: "posts", url: `${apiRoot}${namespace}/${base}?per_page=40&orderby=date&order=desc&_fields=id,link,title,date,modified`, label: `typ ${key}` });
  }
  return routes;
}

/** Posts of categories named like event categories ("wydarzenia", "koncerty", "zapowiedzi"). */
export function wpEventCategoryRoutes(categoriesJson: string, apiRoot: string): WpRoute[] {
  let categories: Array<{ id?: number; slug?: string; name?: string; count?: number }>;
  try { categories = JSON.parse(categoriesJson) as typeof categories; } catch { return []; }
  const picked = (Array.isArray(categories) ? categories : [])
    .filter(category => category.id && (category.count ?? 0) > 0 && /(wydarz|imprez|kalendar|koncert|spektakl|repertuar|zapowied|zaproszen|zapraszamy|afisz|events?\b)/i.test(`${category.slug} ${category.name}`)
      // Reports, not announcements: "Zdjęcia z koncertów", "Fotorelacje", "Galeria", "Archiwum".
      && !/(wydarzylo|relacj|archiw|odbyl|galeri|minion|zdj[eę]ci|foto|photo|wideo|video|podsumow|wspomnie)/i.test(`${category.slug} ${category.name}`))
    .sort((a, b) => (b.count ?? 0) - (a.count ?? 0)).slice(0, 3);
  if (!picked.length) return [];
  return [{ kind: "posts", url: `${apiRoot}wp/v2/posts?categories=${picked.map(category => category.id).join(",")}&per_page=40&orderby=date&order=desc&_fields=id,link,title,date,modified`, label: `kategorie ${picked.map(category => category.slug).join(", ")}` }];
}

export function wpHasTribe(indexJson: string): boolean {
  try { return ((JSON.parse(indexJson) as { namespaces?: string[] }).namespaces ?? []).includes("tribe/events/v1"); } catch { return false; }
}

export type WpPost = { link: string; title: string; modified: string | null; date?: string | null };

/**
 * Items of a /wp/v2 collection: only the link and title (never content or excerpt). With `now`,
 * posts published longer ago than STALE_POST_DAYS are dropped: an old blog post is archive
 * (a concert report, last season's announcement), and its page is not even fetched.
 */
export function parseWpPosts(body: string, siteUrl: string, options: { now?: Date } = {}): WpPost[] {
  let rows: Array<{ link?: string; title?: { rendered?: string } | string; modified?: string; date?: string; date_gmt?: string }>;
  try { rows = JSON.parse(body) as typeof rows; } catch { return []; }
  if (!Array.isArray(rows)) return [];
  const site = new URL(siteUrl);
  const out: WpPost[] = [];
  for (const row of rows) {
    if (!row?.link) continue;
    let url: URL;
    try { url = new URL(row.link, siteUrl); } catch { continue; }
    if (url.hostname.replace(/^www\./, "") !== site.hostname.replace(/^www\./, "")) continue;
    const title = cleanText(typeof row.title === "string" ? row.title : row.title?.rendered ?? "", 300) ?? "";
    const date = row.date_gmt ? `${row.date_gmt.replace(/Z?$/, "")}Z` : row.date ?? null;
    const published = date ? new Date(Date.parse(date)) : null;
    if (options.now && published && Number.isFinite(published.getTime()) && isStalePost(published, options.now)) continue;
    out.push({ link: url.toString(), title, modified: row.modified ?? null, ...(date ? { date } : {}) });
  }
  return out;
}
