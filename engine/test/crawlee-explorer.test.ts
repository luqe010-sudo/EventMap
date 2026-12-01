// Crawlee site explorer: every request through the engine's Fetcher, sitemaps parsed by
// Crawlee without fetching, legal stops (robots, 403/CAPTCHA), per-site caps, HTML only
// where the legal rule allows it. Synthetic fixtures, no network.

import { describe, expect, it } from "vitest";
import { crawlerAgent, EXPLORER_VERSION, extractSitemap, integrationAgent } from "../src/agents/ingest.ts";
import type { AgentContext, Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { type FetchResult, FetchRefused, type Fetcher } from "../src/net/fetcher.ts";
import { parseRobots } from "../src/net/robots.ts";
import { exploreSites, foundChannel, mergeIntoProbe, readSitemap, sitemapEventUrls } from "../src/net/site-explorer.ts";
import { enqueue, type Job } from "../src/queue.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";
import { recall } from "../src/store.ts";

const now = new Date("2026-11-30T12:00:00Z");

const eventPage = (title: string, start: string) => `<html><head><script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org", "@type": "Event", name: title, startDate: start,
  location: { "@type": "Place", name: "Gminny Ośrodek Kultury", address: { "@type": "PostalAddress", addressLocality: "Gorlice", streetAddress: "ul. Kościuszki 5" } }
})}</script></head><body><main><h1>${title}</h1></main></body></html>`;

const urlset = (entries: Array<[string, string | null]>) => `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${entries
  .map(([loc, lastmod]) => `<url><loc>${loc}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ""}</url>`).join("")}</urlset>`;

const HTML_LISTING = `<html><body><main><h1>Wydarzenia</h1><div class="row">
  <div class="col card"><a class="event" href="/kalendarz/1,koncert"><span class="date">12.12.2026</span><h3 class="title">Koncert kolęd</h3></a></div>
  <div class="col card"><a class="event" href="/kalendarz/2,spektakl"><span class="date">14.12.2026 / 18.00</span><h3 class="title">Spektakl „Opowieść wigilijna”</h3></a></div>
  <div class="col card"><a class="event" href="/kalendarz/3,wernisaz"><span class="date">03.01.2027</span><h3 class="title">Wernisaż wystawy fotografii</h3></a></div>
</div></main></body></html>`;

type Page = string | FetchRefused;

function fakeFetcher(pages: Record<string, Page>, robotsSitemaps: Record<string, string[]> = {}) {
  const fetched: string[] = [];
  const fetcher: Fetcher = {
    async get(url) {
      fetched.push(url);
      const page = pages[url];
      if (page instanceof FetchRefused) throw page;
      const result: FetchResult = { ok: page !== undefined, status: page !== undefined ? 200 : 404, url, contentType: "text/html", body: page ?? "", bytes: (page ?? "").length, notModified: false, etag: null, lastModified: null };
      return result;
    },
    async robotsAllows() { return true; },
    async robotsSitemaps(url) { return robotsSitemaps[new URL(url).origin] ?? []; }
  };
  return { fetcher, fetched };
}

describe("robots.txt Sitemap lines", () => {
  it("are collected outside user-agent groups and do not break grouping", () => {
    const rules = parseRobots("User-agent: *\nSitemap: https://gok.example.pl/sitemap_index.xml\nDisallow: /admin\nSitemap: /relative.xml\n");
    expect(rules.sitemaps).toEqual(["https://gok.example.pl/sitemap_index.xml"]);
    expect(rules.groups).toHaveLength(1);
    expect(rules.groups[0].rules).toEqual([{ allow: false, pattern: "/admin" }]);
  });
});

describe("sitemap reading (Crawlee parser on content from our Fetcher)", () => {
  it("reports nested sitemaps without fetching them and keeps only same-site URLs", async () => {
    const index = `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://gok.example.pl/tribe_events-sitemap.xml</loc></sitemap><sitemap><loc>https://obcy.example.com/s.xml</loc></sitemap></sitemapindex>`;
    const result = await readSitemap(index, "https://gok.example.pl/sitemap_index.xml");
    expect(result).toEqual({ urls: [], nested: ["https://gok.example.pl/tribe_events-sitemap.xml"] });
    const set = await readSitemap(urlset([["https://www.gok.example.pl/wydarzenia/a/", "2026-11-20"], ["https://obcy.example.com/wydarzenia/b/", null]]), "https://gok.example.pl/s.xml");
    expect(set.urls).toEqual([{ url: "https://www.gok.example.pl/wydarzenia/a/", lastmod: "2026-11-20T00:00:00.000Z" }]);
  });

  it("selects recent event pages, newest first, skipping tag/category pages and stale entries", () => {
    const urls = sitemapEventUrls([
      { url: "https://gok.example.pl/wydarzenia/stare/", lastmod: "2025-01-01T00:00:00.000Z" },
      { url: "https://gok.example.pl/wydarzenia/koncert/", lastmod: "2026-11-10T00:00:00.000Z" },
      { url: "https://gok.example.pl/wydarzenia/spektakl/", lastmod: "2026-11-25T00:00:00.000Z" },
      { url: "https://gok.example.pl/category/wydarzenia/", lastmod: "2026-11-25T00:00:00.000Z" },
      { url: "https://gok.example.pl/o-nas/", lastmod: "2026-11-25T00:00:00.000Z" },
      { url: "https://gok.example.pl/wydarzenia/", lastmod: null }
    ], now);
    expect(urls).toEqual(["https://gok.example.pl/wydarzenia/spektakl/", "https://gok.example.pl/wydarzenia/koncert/"]);
  });

  it("the sitemap channel turns a sitemap into detail links", async () => {
    const result = await extractSitemap(urlset([["https://gok.example.pl/wydarzenia/koncert/", "2026-11-28"]]), "https://gok.example.pl/event-sitemap.xml", now);
    expect(result).toEqual({ events: [], detailLinks: ["https://gok.example.pl/wydarzenia/koncert/"], skipped: 0 });
  });
});

describe("exploreSites", () => {
  const site = "https://gok.example.pl/";
  const pages: Record<string, Page> = {
    [site]: `<html><head><title>GOK Gorlice</title></head><body><a href="/wydarzenia/">Wydarzenia</a><a href="https://obcy.example.com/wydarzenia/">Obcy</a></body></html>`,
    "https://gok.example.pl/sitemap_index.xml": `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><sitemap><loc>https://gok.example.pl/event-sitemap.xml</loc></sitemap><sitemap><loc>https://gok.example.pl/page-sitemap.xml</loc></sitemap></sitemapindex>`,
    "https://gok.example.pl/event-sitemap.xml": urlset([["https://gok.example.pl/wydarzenia/koncert-koled/", "2026-11-20"], ["https://gok.example.pl/wydarzenia/jaselka/", "2026-11-22"]]),
    "https://gok.example.pl/wydarzenia/": `<html><body><a href="/wydarzenia/koncert-koled/">Koncert kolęd</a></body></html>`,
    "https://gok.example.pl/wydarzenia/koncert-koled/": eventPage("Koncert kolęd", "2026-12-20T18:00:00+01:00"),
    "https://gok.example.pl/wydarzenia/jaselka/": eventPage("Jasełka", "2026-12-22T17:00:00+01:00")
  };

  it("finds an event sitemap and a listing with schema.org detail pages; every request goes through the Fetcher, once", async () => {
    const { fetcher, fetched } = fakeFetcher(pages, { "https://gok.example.pl": ["https://gok.example.pl/sitemap_index.xml"] });
    const found = (await exploreSites(fetcher, [{ key: "1", url: site, htmlAllowed: true }], { now, sameDomainDelaySecs: 0 })).get("1")!;
    expect(fetched.every(url => new URL(url).hostname === "gok.example.pl")).toBe(true);
    expect(new Set(fetched).size).toBe(fetched.length);
    expect(fetched).not.toContain("https://gok.example.pl/page-sitemap.xml");
    expect(found.title).toBe("GOK Gorlice");
    expect(found.sitemapFeed).toMatchObject({ url: "https://gok.example.pl/event-sitemap.xml", eventUrls: 2 });
    expect(found.sitemapFeed!.confirmed).toBeGreaterThanOrEqual(1);
    expect(found.jsonLdDetailListings).toEqual(["https://gok.example.pl/wydarzenia/"]);
    expect(foundChannel(found)).toBe(true);
    const probe = mergeIntoProbe({ icsFeeds: [], rssFeeds: [], listingPages: [], hasJsonLdEvents: false, tribeApi: null }, found);
    expect(probe).toMatchObject({ hasJsonLdEvents: true, sitemapFeed: "https://gok.example.pl/event-sitemap.xml" });
    expect(probe.listingPages[0]).toBe("https://gok.example.pl/wydarzenia/");
    // A single event page is never offered as a listing channel.
    expect(probe.listingPages).not.toContain("https://gok.example.pl/wydarzenia/koncert-koled/");
  });

  it("stops at robots.txt on the home page and leaves a site alone after 403/CAPTCHA", async () => {
    const { fetcher, fetched } = fakeFetcher({
      "https://zakaz.example.pl/": new FetchRefused("robots", "robots.txt nie pozwala"),
      "https://chroniony.example.pl/": `<html><body><a href="/wydarzenia/">Wydarzenia</a><a href="/kalendarz/">Kalendarz</a></body></html>`,
      "https://chroniony.example.pl/sitemap.xml": new FetchRefused("captcha", "challenge")
    });
    const result = await exploreSites(fetcher, [
      { key: "a", url: "https://zakaz.example.pl/", htmlAllowed: true },
      { key: "b", url: "https://chroniony.example.pl/", htmlAllowed: true }
    ], { now, sameDomainDelaySecs: 0, maxConcurrency: 1 });
    expect(result.get("a")).toMatchObject({ robotsBlocked: true, pages: 0 });
    expect(result.get("b")!.halted).toBe("captcha");
    // After the challenge nothing more is requested from that host.
    const afterChallenge = fetched.slice(fetched.indexOf("https://chroniony.example.pl/sitemap.xml") + 1);
    expect(afterChallenge.filter(url => url.includes("chroniony"))).toEqual([]);
  });

  it("reads plain-HTML listings only where the legal rule allows HTML, and caps requests per site", async () => {
    const htmlSite = (host: string) => ({
      [`https://${host}/`]: `<html><body>${Array.from({ length: 12 }, (_, i) => `<a href="/kalendarz-${i}/">Kalendarz ${i}</a>`).join("")}</body></html>`,
      ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`https://${host}/kalendarz-${i}/`, HTML_LISTING]))
    });
    const { fetcher, fetched } = fakeFetcher({ ...htmlSite("tak.example.pl"), ...htmlSite("nie.example.pl") });
    const result = await exploreSites(fetcher, [
      { key: "yes", url: "https://tak.example.pl/", htmlAllowed: true, city: "Tarnów" },
      { key: "no", url: "https://nie.example.pl/", htmlAllowed: false, city: "Tarnów" }
    ], { now, sameDomainDelaySecs: 0, maxRequestsPerSite: 6 });
    expect(result.get("yes")!.htmlListings.length).toBeGreaterThan(0);
    expect(result.get("yes")!.htmlListings[0].events).toBe(3);
    expect(result.get("no")!.htmlListings).toEqual([]);
    for (const host of ["tak.example.pl", "nie.example.pl"]) expect(fetched.filter(url => url.includes(host)).length).toBeLessThanOrEqual(6);
  });
});

describe("site.explore job", () => {
  it("merges findings into the probe, re-queues activation, and activation picks the sitemap channel", async () => {
    const db = openDb(":memory:");
    try {
      const config = loadConfig({ ENGINE_ENV: "staging", ENGINE_HOST_MIN_INTERVAL_MS: "1000" });
      const registered = registerSource(db, { url: "https://gok.example.pl/", name: "GOK", city: "Gorlice", kind: "institution", discoveredVia: "test", priority: 50 })!;
      updateSource(db, registered.id, { status: "no_integration", legal_rule: "L6_public_sector" });
      const pages: Record<string, Page> = {
        "https://gok.example.pl/": `<html><body><p>Strona GOK</p></body></html>`,
        "https://gok.example.pl/sitemap.xml": urlset([["https://gok.example.pl/wydarzenia/koncert-koled/", "2026-11-20"], ["https://gok.example.pl/wydarzenia/jaselka/", "2026-11-22"]]),
        "https://gok.example.pl/wydarzenia/koncert-koled/": eventPage("Koncert kolęd", "2026-12-20T18:00:00+01:00"),
        "https://gok.example.pl/wydarzenia/jaselka/": eventPage("Jasełka", "2026-12-22T17:00:00+01:00")
      };
      const { fetcher } = fakeFetcher(pages);
      const queued: Array<{ type: string; payload: Record<string, unknown> }> = [];
      const ctx: AgentContext = {
        db, config, fetcher, services: {} as Services, agent: "crawler", log() {}, now: () => now,
        enqueue(type, payload = {}, options) { queued.push({ type, payload }); return enqueue(db, "crawler", type, payload, options); }
      };
      const job = { id: 1, type: "site.explore", payload: { sourceIds: [registered.id] } } as unknown as Job;
      const summary = await crawlerAgent.handlers["site.explore"](job, ctx) as { withChannel: number };
      expect(summary.withChannel).toBe(1);
      expect(getSource(db, registered.id)!.status).toBe("approved");
      expect(recall(db, "explored", String(registered.id), null)).toBe(EXPLORER_VERSION);
      expect(recall<{ sitemapFeed: string }>(db, "probe", String(registered.id), { sitemapFeed: "" }).sitemapFeed).toBe("https://gok.example.pl/sitemap.xml");
      expect(queued.map(item => item.type)).toContain("integration.activate");

      const activation = await integrationAgent.handlers["integration.activate"]({ id: 2, type: "integration.activate", payload: { sourceId: registered.id } } as unknown as Job, ctx) as { activated: string };
      expect(activation.activated).toBe("sitemap");
      expect(getSource(db, registered.id)).toMatchObject({ status: "active", integration_type: "sitemap", feed_url: "https://gok.example.pl/sitemap.xml" });

      // Explored sources are not picked again for the same explorer version.
      const due = await crawlerAgent.handlers["site.explore_due"]({ id: 3, type: "site.explore_due", payload: {} } as unknown as Job, ctx) as { candidates: number };
      expect(due.candidates).toBe(0);
    } finally {
      db.close();
    }
  }, 30_000); // one host, 1 s politeness gap between its requests
});
