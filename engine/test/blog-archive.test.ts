// Regression (2026-12-01): a WordPress blog of a philharmonic (wp_posts channel) produced 7
// candidates titled "Blog" with dates in 2026–2027, read from 2025 concert-report posts. Three
// causes: the page-header h1 "Blog" was taken as the title; "27 lutego 2025r." lost its year
// (the "r." suffix broke the match) and the yearless remainder was moved to the coming year;
// dates were read from the "related posts" block. Synthetic fixture, no network.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { extractFromBody } from "../src/agents/ingest.ts";
import { extractHtmlDetail, extractHtmlListing, publicationDateOf } from "../src/extract/html.ts";
import { findDates, inferYear, isStalePost } from "../src/extract/pldate.ts";
import { parseWpPosts, wpEventCategoryRoutes } from "../src/extract/wordpress.ts";

const now = new Date("2026-12-01T15:00:00Z");
const TEMPLATE = readFileSync(fileURLToPath(new URL("./fixtures/html/wp-blog-post.html", import.meta.url)), "utf8");

function blogPost(input: { published: string; title: string; body: string }): string {
  return TEMPLATE.replaceAll("{{PUBLISHED}}", input.published).replaceAll("{{TITLE}}", input.title).replaceAll("{{BODY}}", input.body);
}

const REPORT_BODY = "<p>Dziękujemy publiczności za wspólny wieczór. Poniżej zdjęcia z koncertu w wykonaniu orkiestry i solistów pod batutą dyrygenta gościnnego.</p>";
const NEXT_CONCERT = "<p>Kolejny koncert z tego cyklu odbędzie się 16 grudnia.</p>";

describe("Polish years with a suffix", () => {
  it("keeps the year of \"2025r.\", \"2022 r.\" and \"2026 roku\" instead of inferring the coming year", () => {
    expect(findDates("BOOM – 27 lutego 2025r. | Ballady – 16 grudnia 2022 r. | Gala 12 grudnia 2026 roku", now).map(date => [date.start, date.yearInferred])).toEqual([
      [{ y: 2025, m: 2, d: 27 }, false],
      [{ y: 2022, m: 12, d: 16 }, false],
      [{ y: 2026, m: 12, d: 12 }, false]
    ]);
  });

  it("reads ranges with suffixed years and a time after the suffix", () => {
    const [range] = findDates("Tournée: 27 grudnia 2025r. – 9 stycznia 2026r.", now);
    expect([range.start, range.end, range.yearInferred]).toEqual([{ y: 2025, m: 12, d: 27 }, { y: 2026, m: 1, d: 9 }, false]);
    const [days] = findDates("Koncerty mikołajkowe 2–5 grudnia 2025r.", now);
    expect([days.start, days.end, days.yearInferred]).toEqual([{ y: 2025, m: 12, d: 2 }, { y: 2025, m: 12, d: 5 }, false]);
    const [timed] = findDates("Koncert 12 grudnia 2026r., godz. 19:00", now);
    expect([timed.start, timed.time]).toEqual([{ y: 2026, m: 12, d: 12 }, { h: 19, mi: 0 }]);
  });

  it("reads \"12 grudnia, 2026\" with its year and never infers a year for a date followed by one in another form", () => {
    expect(findDates("Wystawy stałe: wtorek, 5 stycznia, 2021 | Gala 12 grudnia, 2026", now).map(date => [date.start, date.yearInferred])).toEqual([
      [{ y: 2021, m: 1, d: 5 }, false],
      [{ y: 2026, m: 12, d: 12 }, false]
    ]);
    expect(findDates("Koncert 17 grudnia. 2025", now)).toEqual([]);
  });
});

describe("year of a yearless date on a dated article", () => {
  it("anchors at the publication date, so last year's post stays in last year", () => {
    const publishedAt = new Date("2025-10-22T09:59:03Z");
    expect(inferYear(12, 16, now, publishedAt)).toBe(2025);
    expect(findDates("Kolejny koncert 16 grudnia", now, { publishedAt })[0]).toMatchObject({ start: { y: 2025, m: 12, d: 16 }, yearInferred: true });
    // Without a publication date the old behaviour stays: the next 120 days from now.
    expect(inferYear(12, 16, now)).toBe(2026);
  });

  it("reads the publication date from a dated permalink or article:published_time", () => {
    expect(publicationDateOf("", "https://filharmonia.example.pl/blog/2025/10/22/koncert/")?.toISOString().slice(0, 10)).toBe("2025-10-22");
    expect(publicationDateOf('<meta property="article:published_time" content="2026-11-20T08:00:00+00:00" />', "https://x.example.pl/koncert/")?.toISOString()).toBe("2026-11-20T08:00:00.000Z");
    expect(publicationDateOf("<p>Koncert</p>", "https://x.example.pl/wydarzenia/koncert/")).toBeNull();
    expect(isStalePost(new Date("2025-10-22T00:00:00Z"), now)).toBe(true);
    expect(isStalePost(new Date("2026-11-20T00:00:00Z"), now)).toBe(false);
    expect(isStalePost(null, now)).toBe(false);
  });
});

describe("WordPress blog post (wp_posts channel, HTML detail reader)", () => {
  it("does not turn an archive concert report into a future event titled \"Blog\"", () => {
    const html = blogPost({ published: "2025-10-22T09:59:03+00:00", title: "Koncert symfoniczny – 17 października 2025r.", body: REPORT_BODY });
    const url = "https://filharmonia.example.pl/blog/2025/10/22/koncert-symfoniczny-17-pazdziernika-2025r/";
    expect(extractHtmlDetail(html, url, { now, city: "Rzeszów", defaultVenue: "Filharmonia Przykładowa" })).toBeNull();
    expect(extractFromBody("html_detail", html, url, {}, now, { city: "Rzeszów" }).events).toEqual([]);
  });

  it("refuses an old post even when its title carries no date", () => {
    const html = blogPost({ published: "2025-10-29T10:00:00+00:00", title: "Soliści orkiestry w koncercie kameralnym", body: "<p>Program koncertu i zdjęcia z wieczoru. Koncert odbył się w sali kameralnej. Następny termin: 12 grudnia 2026r.</p>" });
    expect(extractHtmlDetail(html, "https://filharmonia.example.pl/blog/2025/10/29/solisci/", { now })).toBeNull();
  });

  it("refuses a recent post whose title is dated only in the past", () => {
    // Without the title rule the body's "16 grudnia" (→ 2026-12-16) would become this post's event.
    const html = blogPost({ published: "2026-11-25T10:00:00+00:00", title: "Koncert symfoniczny – 21 listopada 2026r.", body: REPORT_BODY + NEXT_CONCERT });
    expect(extractHtmlDetail(html, "https://filharmonia.example.pl/blog/2026/11/25/koncert-symfoniczny/", { now })).toBeNull();
  });

  it("reads a fresh announcement with the post's own title, ignoring the section heading and related posts", () => {
    const html = blogPost({
      published: "2026-11-20T08:00:00+00:00",
      title: "Koncert noworoczny – 9 stycznia 2027r.",
      body: "<p>Zapraszamy na koncert noworoczny orkiestry symfonicznej. Początek o godz. 19:00, bilety w kasie filharmonii. W programie walce i polki.</p>"
    });
    const url = "https://filharmonia.example.pl/blog/2026/11/20/koncert-noworoczny/";
    const event = extractHtmlDetail(html, url, { now, city: "Rzeszów", defaultVenue: "Filharmonia Przykładowa" });
    expect(event).toMatchObject({ title: "Koncert noworoczny", startAt: "2027-01-09T18:00:00.000Z", isAllDay: false, evidence: { reader: "detail", yearInferred: false } });
    // The title comes from the post's own heading (h2.entry-title inside <header class="entry-header">), not only from og:title.
    const withoutOg = html.replace(/<meta property="og:title"[^>]*>/, "");
    expect(extractHtmlDetail(withoutOg, url, { now })).toMatchObject({ title: "Koncert noworoczny", startAt: "2027-01-09T18:00:00.000Z" });
  });

  it("never uses a section heading as the title, even via og:title", () => {
    const html = `<html><head><meta property="og:title" content="Blog - Filharmonia Przykładowa" /><meta property="og:site_name" content="Filharmonia Przykładowa" /></head><body>
      <main><header class="page-header"><h1 class="page-header-title">Blog</h1></header>
      <div class="entry-content"><p>Zapraszamy na koncert 12 grudnia 2026r. o godz. 19:00 w sali głównej filharmonii, bilety w kasie.</p></div></main></body></html>`;
    expect(extractHtmlDetail(html, "https://filharmonia.example.pl/blog/zaproszenie/", { now })).toBeNull();
    // An event page whose slug is its only path segment keeps its h1.
    const page = `<main><article><h1>Koncert kolęd</h1><p>Data: 12 grudnia 2026r., godz. 18:00. Zapraszamy całe rodziny na wspólne kolędowanie.</p></article></main>`;
    expect(extractHtmlDetail(page, "https://dk.example.pl/koncert-koled", { now })).toMatchObject({ title: "Koncert kolęd", startAt: "2026-12-12T17:00:00.000Z" });
  });

  it("does not read listing dates from related posts", () => {
    const html = blogPost({ published: "2026-11-20T08:00:00+00:00", title: "Galeria", body: "<p>Zdjęcia.</p>" });
    expect(extractHtmlListing(html, "https://filharmonia.example.pl/blog/2026/11/20/galeria/", { now }).events).toEqual([]);
  });
});

describe("WordPress API list (wp_posts)", () => {
  const body = JSON.stringify([
    { id: 1, link: "https://filharmonia.example.pl/blog/2026/11/20/koncert-noworoczny/", title: { rendered: "Koncert noworoczny" }, date: "2026-11-20T09:00:00", modified: "2026-11-20T09:00:00" },
    { id: 2, link: "https://filharmonia.example.pl/blog/2026/04/17/koncert-symfoniczny/", title: { rendered: "Koncert symfoniczny – 17 kwietnia 2026r." }, date: "2026-04-17T10:00:00", modified: "2026-11-02T10:00:00" },
    { id: 3, link: "https://filharmonia.example.pl/blog/2025/10/22/koncert/", title: { rendered: "Koncert" }, date: "2025-10-22T11:59:03", modified: "2025-10-22T11:59:03" }
  ]);

  it("never picks a photo-report category (\"Zdjęcia z koncertów\") as an events category", () => {
    const categories = JSON.stringify([
      { id: 44, slug: "zdjecia-z-koncertow", name: "Zdjęcia z koncertów", count: 120 },
      { id: 45, slug: "fotorelacje", name: "Fotorelacje", count: 60 },
      { id: 7, slug: "koncerty", name: "Koncerty", count: 30 }
    ]);
    const [route] = wpEventCategoryRoutes(categories, "https://filharmonia.example.pl/wp-json/");
    expect(route).toMatchObject({ url: expect.stringContaining("categories=7&"), label: "kategorie koncerty" });
  });

  it("skips archive posts before their pages are fetched", () => {
    expect(parseWpPosts(body, "https://filharmonia.example.pl/", { now }).map(post => post.link)).toEqual(["https://filharmonia.example.pl/blog/2026/11/20/koncert-noworoczny/"]);
    expect(extractFromBody("wp_posts", body, "https://filharmonia.example.pl/wp-json/wp/v2/posts", {}, now).detailLinks).toEqual(["https://filharmonia.example.pl/blog/2026/11/20/koncert-noworoczny/"]);
    // Without a reference time nothing is dropped (parsing only).
    expect(parseWpPosts(body, "https://filharmonia.example.pl/")).toHaveLength(3);
  });
});
