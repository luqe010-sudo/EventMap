// Richer event pages (owner 2026-12-01): details from the organiser's page, the AI rewrite with
// copy checks, images with a reusable licence and discovery of big sources. Synthetic fixtures only.

import { describe, expect, it } from "vitest";
import { parseImageCredit, imageSource } from "../../lib/image-credit.ts";
import type { Services } from "../src/agents/types.ts";
import { importancePriority, LINKED_SITE_MIN_EVENTS, noteLinkedSite } from "../src/agents/discovery.ts";
import { upsertCandidate } from "../src/agents/ingest.ts";
import type { AiProvider, AiRequest } from "../src/ai/provider.ts";
import { setAiSettings } from "../src/ai/settings.ts";
import { copiedRun, verifyRewrite } from "../src/ai/tasks.ts";
import { loadConfig } from "../src/config.ts";
import { writeDescriptions } from "../src/content.ts";
import { openDb } from "../src/db.ts";
import { ownEventPage, readEventPage } from "../src/enrich.ts";
import { detailsFromJsonLd, detailsFromText, pageLicenseOf, reusableLicense } from "../src/extract/details.ts";
import { extractHtmlDetail } from "../src/extract/html.ts";
import type { EventFacts } from "../src/facts.ts";
import { chooseImage, commonsLicenseOk, imageUrlWithCredit, licensedSourceImage } from "../src/media.ts";
import type { FetchResult } from "../src/net/fetcher.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";

const now = new Date("2026-12-01T12:00:00Z");

function result(url: string, body: string | null, contentType = "text/html"): FetchResult {
  return { ok: body !== null, status: body === null ? 404 : 200, url, contentType, body: body ?? "", bytes: body?.length ?? 0, notModified: false, etag: null, lastModified: null };
}

describe("details from schema.org and labelled text", () => {
  it("reads performers, age, duration, doors, sold out, festival, organiser link and licensed images", () => {
    const details = detailsFromJsonLd({
      "@type": "MusicEvent", name: "Koncert", performer: [{ "@type": "MusicGroup", name: "Kwartet Smyczkowy Aria" }, { name: "Anna Nowak" }],
      typicalAgeRange: "16-", duration: "PT1H45M", doorTime: "2026-12-12T18:30:00", inLanguage: "en",
      offers: { url: "/bilety/123", availability: "https://schema.org/SoldOut" }, superEvent: { name: "Festiwal Muzyki Dawnej" },
      organizer: { name: "Fundacja Aria", url: "https://fundacja-aria.example.pl/o-nas" },
      description: "Wieczór z muzyką baroku. Program obejmuje sonaty Vivaldiego i Bacha w wykonaniu zespołu, który od dekady gra na instrumentach historycznych.",
      image: [{ "@type": "ImageObject", url: "https://club.example.pl/img/aria.jpg", license: "https://creativecommons.org/licenses/by-sa/4.0/", creator: { name: "Jan Foto" } }, "https://club.example.pl/img/poster.jpg"]
    }, "https://club.example.pl/e/1");
    expect(details).toMatchObject({
      performers: ["Kwartet Smyczkowy Aria", "Anna Nowak"], ageLimit: "od 16 lat", durationMinutes: 105, doorsTime: "18:30", language: "angielskim",
      ticketUrl: "https://club.example.pl/bilety/123", soldOut: true, festival: "Festiwal Muzyki Dawnej", organizerUrl: "https://fundacja-aria.example.pl/o-nas"
    });
    expect(details.sourceText).toContain("muzyką baroku");
    expect(details.images).toEqual([
      { url: "https://club.example.pl/img/aria.jpg", license: "CC BY-SA 4.0", licenseUrl: "https://creativecommons.org/licenses/by-sa/4.0/", author: "Jan Foto", origin: "jsonld" },
      { url: "https://club.example.pl/img/poster.jpg", license: null, licenseUrl: null, author: null, origin: "jsonld" }
    ]);
  });

  it("drops schema.org type names and placeholders given as performers", () => {
    expect(detailsFromJsonLd({ "@type": "Event", name: "Gala", performer: ["Organization", { "@type": "Person", name: "Person" }, { name: "Jan Nowak" }] }, "https://x.example.pl/e").performers).toEqual(["Jan Nowak"]);
    expect(detailsFromJsonLd({ "@type": "Event", name: "Gala", performer: "Organization" }, "https://x.example.pl/e").performers).toBeUndefined();
  });

  it("finds only explicitly labelled facts in Polish text", () => {
    expect(detailsFromText("Spektakl dla dzieci w wieku 4-8 lat. Czas trwania: 50 minut. Obowiązują zapisy pod numerem telefonu.")).toMatchObject({ ageLimit: "4–8 lat", durationMinutes: 50, registrationRequired: true });
    expect(detailsFromText("Czas trwania: ok. 2 godz. 15 min (z przerwą). Spektakl w języku angielskim z polskimi napisami. Wstęp od 16 lat.")).toMatchObject({ durationMinutes: 135, language: "angielskim", subtitles: true, ageLimit: "od 16 lat" });
    expect(detailsFromText("Otwarcie drzwi: 19:00. Wystąpią: Hey, Organek oraz Kasia Lins. Koncert w ramach festiwalu „Jesień w Mieście”.")).toMatchObject({ doorsTime: "19:00", performers: ["Hey", "Organek", "Kasia Lins"], festival: "Jesień w Mieście" });
    // Nothing labelled → nothing guessed.
    expect(detailsFromText("Zapraszamy na wyjątkowy wieczór pełen muzyki i wzruszeń, 3 godziny dobrej zabawy!")).toEqual({});
  });

  it("accepts only licences that allow commercial reuse and adaptation", () => {
    expect(reusableLicense("https://creativecommons.org/licenses/by/4.0/")).toBe("CC BY 4.0");
    expect(reusableLicense("https://creativecommons.org/publicdomain/zero/1.0/")).toBe("CC0");
    expect(reusableLicense("https://creativecommons.org/licenses/by-nc/4.0/")).toBeNull();
    expect(reusableLicense("https://creativecommons.org/licenses/by-nd/4.0/")).toBeNull();
    expect(reusableLicense("Wszelkie prawa zastrzeżone")).toBeNull();
    expect(pageLicenseOf(`<footer><a rel="license" href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA</a></footer>`)).toEqual({ license: "CC BY-SA 4.0", url: "https://creativecommons.org/licenses/by-sa/4.0/" });
    expect(commonsLicenseOk({ LicenseShortName: { value: "CC BY-SA 3.0" } })).toBe("CC BY-SA 3.0");
    expect(commonsLicenseOk({ LicenseShortName: { value: "CC BY-NC 2.0" } })).toBeNull();
    expect(commonsLicenseOk({ LicenseShortName: { value: "CC BY 4.0" }, Restrictions: { value: "personality" } })).toBeNull();
    expect(commonsLicenseOk({ LicenseShortName: { value: "Public domain" }, NonFree: { value: "true" } })).toBeNull();
  });

  it("reads the description and the page-licensed og:image from an HTML event page", () => {
    const html = `<html><head><meta property="og:image" content="https://gok.example.pl/media/plakat.jpg"></head><body>
      <main><article><h1>Koncert kolęd</h1><p>Data: 12.12.2026, godz. 18:00</p><p>Miejsce: Sala widowiskowa</p>
      <p>Chór parafialny i orkiestra dęta wykonają tradycyjne polskie kolędy oraz pastorałki w nowych aranżacjach.</p>
      <p>Czas trwania: 90 minut. Wstęp wolny, obowiązują wcześniejsze zapisy.</p></article></main>
      <footer><a rel="license" href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a></footer></body></html>`;
    const event = extractHtmlDetail(html, "https://gok.example.pl/w/koncert", { now, city: "Bobowa" })!;
    expect(event.details).toMatchObject({ durationMinutes: 90, registrationRequired: true, pageRead: true, pageLicense: "CC BY 4.0" });
    expect(event.details?.sourceText).toContain("orkiestra dęta");
    expect(licensedSourceImage(event.details?.images, event.url)).toMatchObject({ url: "https://gok.example.pl/media/plakat.jpg", origin: "source_licensed", credit: { license: "CC BY 4.0" } });
    expect(readEventPage(html, "https://gok.example.pl/w/koncert", { title: "Koncert kolęd" })).toMatchObject({ durationMinutes: 90, pageRead: true });
  });

  it("writes detail sentences into the description from facts", () => {
    const facts: EventFacts = {
      externalId: "1", title: "Koncert noworoczny", startAt: "2026-12-12T18:00:00.000Z", endAt: null, isAllDay: false, venueName: "Filharmonia", address: null, city: "Opole",
      postalCode: null, latitude: null, longitude: null, priceType: "paid", priceMin: 40, priceMax: 60, currency: "PLN", url: "https://f.example.pl/e/1",
      status: "scheduled", organizerName: null, keywords: [], method: "jsonld",
      details: { performers: ["Kwartet Aria"], durationMinutes: 105, ageLimit: "od 16 lat", doorsTime: "18:30", registrationRequired: true }
    };
    const text = writeDescriptions(facts, "koncerty", "Opole");
    expect(text.long).toContain("Wykonawca: Kwartet Aria.");
    expect(text.long).toContain("Czas trwania: ok. 1 godz. 45 min.");
    expect(text.long).toContain("Wiek uczestników: od 16 lat.");
    expect(text.long).toContain("Otwarcie drzwi: godz. 18:30.");
    expect(text.short).toContain("Wystąpią: Kwartet Aria.");
  });

  it("knows the event's own page from the source's home and listing", () => {
    const source = { domain: "club.example.pl", url: "https://club.example.pl/", feed_url: "https://club.example.pl/repertuar" };
    expect(ownEventPage("https://club.example.pl/e/kwartet", source)).toBe(true);
    expect(ownEventPage("https://club.example.pl/repertuar", source)).toBe(false);
    expect(ownEventPage("https://club.example.pl/", source)).toBe(false);
    expect(ownEventPage("https://bilety.example.com/e/1", source)).toBe(false);
  });
});

describe("AI rewrite verification", () => {
  const facts = "Koncert Kwartet Aria sobota, 12 grudnia 2026, godz. 19:00 Filharmonia Opolska Opole";
  const source = "Kwartet Aria zaprasza na wieczór z muzyką baroku. W programie sonaty Vivaldiego i Bacha grane na instrumentach historycznych. Zespół powstał w 2014 roku we Wrocławiu i koncertował w całej Europie.";

  it("accepts an own-words summary that uses only known facts and names", () => {
    const answer = {
      short: "Kwartet Aria zagra w Filharmonii Opolskiej utwory Vivaldiego i Bacha na dawnych instrumentach.",
      long: "W sobotę 12 grudnia o 19:00 Filharmonia Opolska gości Kwartet Aria. Zespół z Wrocławia, działający od 2014 roku, sięgnie po sonaty Vivaldiego i Bacha.\n\nMuzycy grają na instrumentach z epoki, więc to propozycja dla miłośników brzmienia barokowego w historycznym wydaniu."
    };
    expect(verifyRewrite(answer, facts, source)).toBeNull();
  });

  it("rejects copied runs, invented names and numbers", () => {
    const base = { short: "Kwartet Aria zagra w Filharmonii Opolskiej utwory Vivaldiego i Bacha na dawnych instrumentach.", long: "" };
    expect(verifyRewrite({ ...base, long: "Kwartet Aria zaprasza na wieczór z muzyką baroku w Opolu. Usłyszymy sonaty dwóch mistrzów epoki w historycznym brzmieniu, z udziałem całego zespołu i jego gości, a sam koncert odbędzie się w sali Filharmonii Opolskiej." }, facts, source)).toMatch(/^copied:/);
    expect(verifyRewrite({ ...base, long: "Kwartet Aria wystąpi w Filharmonii Opolskiej. Gościnnie zagra z nimi Krystian Zimerman, a program obejmie sonaty Vivaldiego i Bacha w historycznym brzmieniu dawnych instrumentów. Muzycy z Wrocławia grają razem od lat i koncertowali w całej Europie." }, facts, source)).toMatch(/^unknown_name:/);
    expect(verifyRewrite({ ...base, long: "Kwartet Aria wystąpi w Filharmonii Opolskiej. Koncert potrwa 120 minut, a program obejmie sonaty Vivaldiego i Bacha w historycznym brzmieniu dawnych instrumentów epoki. Muzycy z Wrocławia grają razem od lat i koncertowali w całej Europie." }, facts, source)).toMatch(/^number_not_in_source:/);
    expect(copiedRun("Kwartet Aria zagra Vivaldiego", source, facts)).toBeNull();
  });
});

describe("images with a reusable licence", () => {
  const commons = (license: string) => JSON.stringify({ query: { pages: [{ imageinfo: [{ thumburl: "https://upload.wikimedia.org/thumb/Filharmonia.jpg/1280px-Filharmonia.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Filharmonia.jpg", extmetadata: { LicenseShortName: { value: license }, Artist: { value: "<a href=\"x\">Jan Kowalski</a>" }, LicenseUrl: { value: "https://creativecommons.org/licenses/by-sa/4.0" } } }] }] } });
  const sparqlRows = (rows: Array<{ i?: string; img: string }>) => JSON.stringify({ results: { bindings: rows.map(row => ({ ...(row.i ? { i: { value: row.i } } : {}), img: { value: row.img } })) } });

  function fakeFetcher(answers: (url: string) => string | null) {
    const calls: string[] = [];
    return { calls, fetcher: { get: async (url: string) => { calls.push(url); return result(url, answers(url), "application/json"); }, robotsAllows: async () => true } };
  }
  const config = loadConfig({ ENGINE_ENV: "development" });
  const facts: EventFacts = {
    externalId: "1", title: "Koncert noworoczny", startAt: "2026-12-31T19:00:00.000Z", endAt: null, isAllDay: false, venueName: "Filharmonia Opolska", address: null, city: "Opole",
    postalCode: null, latitude: null, longitude: null, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN", url: "https://filharmonia.example.pl/e/1",
    status: "scheduled", organizerName: null, keywords: [], method: "jsonld", details: { images: [{ url: "https://filharmonia.example.pl/plakat.jpg", license: null, licenseUrl: null, author: null, origin: "jsonld" }] }
  };

  it("uses the source's own Wikidata photo from Commons with its credit, and caches the lookup", async () => {
    const db = openDb(":memory:");
    try {
      const { calls, fetcher } = fakeFetcher(url => url.includes("query.wikidata.org") ? sparqlRows([{ img: "http://commons.wikimedia.org/wiki/Special:FilePath/Filharmonia.jpg" }]) : url.includes("commons.wikimedia.org/w/api.php") ? commons("CC BY-SA 4.0") : null);
      const ctx = { db, fetcher, config, now: () => now };
      const input = { facts, city: "Opole", categorySlug: "koncerty", source: { kind: "institution", name: "Filharmonia Opolska", wikidata_id: "Q123" } };
      const image = await chooseImage(ctx, input);
      expect(image).toMatchObject({ origin: "commons_source", url: "https://upload.wikimedia.org/thumb/Filharmonia.jpg/1280px-Filharmonia.jpg", credit: { author: "Jan Kowalski", license: "CC BY-SA 4.0", page: "https://commons.wikimedia.org/wiki/File:Filharmonia.jpg" } });
      expect(calls).toHaveLength(2);
      await chooseImage(ctx, input);
      expect(calls).toHaveLength(2);
      // Credit travels in the fragment and is read back by the frontend.
      const url = imageUrlWithCredit(image!);
      expect(imageSource(url)).toBe(image!.url);
      expect(parseImageCredit(url)).toEqual({ author: "Jan Kowalski", license: "CC BY-SA 4.0", sourceUrl: "https://commons.wikimedia.org/wiki/File:Filharmonia.jpg", sourceLabel: "Wikimedia Commons", illustrative: false });
    } finally { db.close(); }
  });

  it("never uses an unlicensed poster, a non-free Commons file or an ambiguous name", async () => {
    const db = openDb(":memory:");
    try {
      const nc = fakeFetcher(url => url.includes("query.wikidata.org") ? sparqlRows([{ i: "http://www.wikidata.org/entity/Q1", img: "http://commons.wikimedia.org/wiki/Special:FilePath/Filharmonia.jpg" }]) : commons("CC BY-NC-SA 4.0"));
      expect(await chooseImage({ db, fetcher: nc.fetcher, config, now: () => now }, { facts, city: "Opole", categorySlug: "koncerty", source: null })).toBeNull();
      const ambiguous = fakeFetcher(url => url.includes("query.wikidata.org") ? sparqlRows([
        { i: "http://www.wikidata.org/entity/Q1", img: "http://commons.wikimedia.org/wiki/Special:FilePath/A.jpg" },
        { i: "http://www.wikidata.org/entity/Q2", img: "http://commons.wikimedia.org/wiki/Special:FilePath/B.jpg" }
      ]) : commons("CC BY 4.0"));
      const other = { ...facts, venueName: "Klub Studio", details: { performers: ["Hey"] } };
      expect(await chooseImage({ db, fetcher: ambiguous.fetcher, config, now: () => now }, { facts: other, city: "Kraków", categorySlug: "koncerty", source: null })).toBeNull();
      expect(ambiguous.calls.every(url => !url.includes("commons.wikimedia.org/w/api.php"))).toBe(true);
    } finally { db.close(); }
  });
});

describe("discovery of big sources", () => {
  it("orders well-known, large venues in big cities first", () => {
    const arena = importancePriority({ sitelinks: 25, capacity: 15_000, population: 750_000 });
    const club = importancePriority({ sitelinks: 3, capacity: 800, population: 300_000 });
    const village = importancePriority({ sitelinks: 1, population: 3_000 });
    expect(arena).toBeLessThan(club);
    expect(club).toBeLessThan(village);
    expect(arena).toBeGreaterThanOrEqual(20);
    expect(importancePriority({})).toBe(100);
  });

  it("registers an organiser named in schema.org data after enough events, never a blocked or same-site link", () => {
    const db = openDb(":memory:");
    try {
      const { id } = registerSource(db, { url: "https://dk.example.pl", discoveredVia: "test" })!;
      const from = { id, domain: "dk.example.pl" };
      for (let i = 1; i < LINKED_SITE_MIN_EVENTS; i++) expect(noteLinkedSite(db, { url: "https://fundacja.example.org/o-nas", name: "Fundacja", kind: "organizer", from, eventKey: `e${i}`, city: "Radom" })).toBeNull();
      expect(noteLinkedSite(db, { url: "https://fundacja.example.org/o-nas", name: "Fundacja", kind: "organizer", from, eventKey: "e1", city: "Radom" })).toBeNull();
      const created = noteLinkedSite(db, { url: "https://fundacja.example.org/", name: "Fundacja", kind: "organizer", from, eventKey: `e${LINKED_SITE_MIN_EVENTS}`, city: "Radom" });
      expect(getSource(db, created!)).toMatchObject({ url: "https://fundacja.example.org/", status: "discovered", discovered_via: "jsonld_link:dk.example.pl", name: "Fundacja" });
      for (let i = 0; i < 5; i++) {
        expect(noteLinkedSite(db, { url: "https://www.ebilet.pl/x", name: null, kind: "organizer", from, eventKey: `b${i}`, city: null })).toBeNull();
        expect(noteLinkedSite(db, { url: "https://sala.dk.example.pl/", name: null, kind: "venue", from, eventKey: `s${i}`, city: null })).toBeNull();
      }
    } finally { db.close(); }
  });

  it("raises the priority of a known source when a stronger signal arrives", () => {
    const db = openDb(":memory:");
    try {
      const { id } = registerSource(db, { url: "https://arena.example.pl", kind: "venue", discoveredVia: "wikidata:culture", priority: 100 })!;
      registerSource(db, { url: "https://arena.example.pl", kind: "venue", discoveredVia: "wikidata:venues", priority: 34 });
      registerSource(db, { url: "https://arena.example.pl", kind: "venue", discoveredVia: "wikidata:venues" });
      expect(getSource(db, id)?.priority).toBe(34);
    } finally { db.close(); }
  });
});

describe("content pipeline with enrichment and rewrite", () => {
  it("reads the event page, picks a licensed image, rewrites the organiser's text and publishes it with credit", async () => {
    const db = openDb(":memory:");
    try {
      const page = `<html><head><meta property="og:image" content="https://club.example.pl/media/aria.jpg"></head><body><main><article>
        <h1>Kwartet Aria</h1><p>Kwartet Aria zaprasza na wieczór z muzyką baroku. W programie sonaty Vivaldiego i Bacha grane na instrumentach historycznych.</p>
        <p>Zespół powstał w 2014 roku we Wrocławiu i koncertował w całej Europie. Czas trwania: 90 minut.</p></article></main>
        <footer><a rel="license" href="https://creativecommons.org/licenses/by/4.0/">CC BY</a></footer></body></html>`;
      const fetched: string[] = [];
      const fetcher = { get: async (url: string) => { fetched.push(url); return result(url, url === "https://club.example.pl/e/aria" ? page : null); }, robotsAllows: async () => true };
      const requests: AiRequest[] = [];
      const provider: AiProvider = {
        name: "fake", callOverheadTokens: 9_000, contextTokens: null, supportsWorkspace: false, available: () => ({ ok: true, reason: null }),
        run: async request => { requests.push(request); return { output: { items: [{ id: 1,
          short: "Kwartet Aria zagra w klubie utwory Vivaldiego i Bacha na dawnych instrumentach.",
          long: "Kwartet Aria, zespół z Wrocławia działający od 2014 roku, sięgnie po sonaty Vivaldiego i Bacha. Muzycy grają na instrumentach z epoki, więc to propozycja dla miłośników barokowego brzmienia w historycznym wydaniu, trwająca około 90 minut." }] }, inputTokens: 9000, outputTokens: 200, model: request.model, durationMs: 1 }; }
      };
      const services: Services = { publicDb: null, serviceDb: null, geocode: async () => null, notify: async () => undefined, ai: provider, catalog: async () => null };
      const config = { ...loadConfig({ ENGINE_ENV: "development", ENGINE_AI_PROVIDER: "opencode", ENGINE_AI_MAX_DAILY_CALLS: "500", ENGINE_AI_MAX_DAILY_TOKENS: "5000000" }), publishMode: "dry_run" as const };
      setAiSettings(db, config, "owner", { tasks: { rewrite: true }, dailyCalls: 100, dailyTokens: 1_000_000 });
      const { id: sourceId } = registerSource(db, { url: "https://club.example.pl", discoveredVia: "test", kind: "venue", name: "Klub" })!;
      updateSource(db, sourceId, { status: "active", feed_url: "https://club.example.pl/repertuar" });
      const facts: EventFacts = {
        externalId: "x:1", title: "Kwartet Aria", startAt: "2026-12-12T18:00:00.000Z", endAt: null, isAllDay: false, venueName: "Klub", address: "ul. Długa 1",
        city: "Radom", postalCode: null, latitude: 51.4, longitude: 21.15, priceType: "unknown", priceMin: null, priceMax: null, currency: "PLN",
        url: "https://club.example.pl/e/aria", status: "scheduled", organizerName: null, keywords: [], method: "jsonld"
      };
      const { id } = upsertCandidate(db, getSource(db, sourceId)!, facts, null, now);
      db.prepare("UPDATE candidates SET city_id = 'radom', city_name = 'Radom', category_slug = 'koncerty', status = 'quality_ok' WHERE id = ?").run(id);
      const runtime = createRuntime(db, config, fetcher, services, { now: () => now });
      const later = new Date(now.getTime() + 10 * 60_000);
      const run = async (agent: string, type: string, payload: Record<string, unknown>) => {
        db.prepare("DELETE FROM jobs WHERE status = 'queued'").run();
        const jobId = enqueue(db, agent, type, payload, { runAfter: now });
        await runtime.runJob(claim(db, [agent], "test", 1000, later)!);
        return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(jobId) as { result: string }).result);
      };
      expect(await run("content", "content.enrich", { candidateId: id })).toMatchObject({ read: "page", image: "source_licensed" });
      expect(fetched).toEqual(["https://club.example.pl/e/aria"]);
      expect(await run("content", "content.write", { candidateId: id })).toEqual({ awaitingAi: "rewrite" });
      expect(await run("ai", "ai.rewrite_batch", {})).toMatchObject({ rewritten: 1, accepted: 1, rejected: 0 });
      expect(requests[0].data).toContain("opis_organizatora");
      expect(requests[0].data).toContain("muzyką baroku");
      expect(await run("content", "content.write", { candidateId: id })).toMatchObject({ ok: true, rewritten: true });
      const row = db.prepare("SELECT status, description, image FROM candidates WHERE id = ?").get(id) as { status: string; description: string; image: string };
      expect(row.status).toBe("ready");
      expect(row.description).toContain("sięgnie po sonaty Vivaldiego");
      expect(row.description).toContain("Informacje pochodzą ze strony organizatora");
      expect(JSON.parse(row.image)).toMatchObject({ url: "https://club.example.pl/media/aria.jpg", credit: { license: "CC BY 4.0" } });
    } finally { db.close(); }
  });
});
