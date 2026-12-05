import { describe, expect, it } from "vitest";
import { extractFromBody, KNOWN_ADAPTERS, rawBodyFor } from "../src/agents/ingest.ts";
import type { Services } from "../src/agents/types.ts";
import { loadConfig } from "../src/config.ts";
import { openDb } from "../src/db.ts";
import { embeddedRegisterCsv, linkOf, MKIDN_CSV, ODKRYJ_KULTURE, parseDelimited, parseOdkryjKulture, timesOf, unwrapQuotes } from "../src/extract/odkryj-kulture.ts";
import { isPublicSectorDomain } from "../src/legal/policy.ts";
import type { FetchResult } from "../src/net/fetcher.ts";
import { claim, enqueue } from "../src/queue.ts";
import { createRuntime } from "../src/runtime.ts";
import { getSource, registerSource, updateSource } from "../src/sources.ts";

// Synthetic register (invented events, same layout as the gov.pl register: semicolons, CRLF, quoted descriptions).
const HEADER = "Nazwa wydarzenia;Data / od;Data do;Godzina;Miejscowość;Województwo;Opis wydarzenia;www;Organizator;Grupa docelowa";
const ROWS = [
  "Jarmark Adwentowy w Muzeum Rzemiosła;6.12.2026;7.12.2026;10:00;Przykładowo;mazowieckie;\"Stoiska z rękodziełem.\nWstęp wolny.\";{https://muzeum.example.pl/jarmark|https://muzeum.example.pl/jarmark};Muzeum Rzemiosła w Przykładowie;wszyscy, bez ograniczeń",
  "Koncert Kameralny;8.12.2026;;19.15;Kraków ;małopolskie;Kwartet smyczkowy gra Haydna;https://filharmonia.example.pl/kameralny;Filharmonia Przykładowa;dorośli",
  "Warsztaty ceramiczne;9.12.2026;;10:00-15:00;Nowa Wieś;pomorskie;\"Zajęcia z gliną; dla rodzin\";;Gminny Ośrodek Kultury w Nowej Wsi;dzieci i rodzice",
  "Wystawa Pejzaże Mazur;20.11.2026;28.02.2027;;Olsztyn;warmińsko-mazurskie;Malarstwo olejne;www.galeria.example.pl;Galeria Przykładowa;wszyscy, bez ograniczeń",
  "Spotkanie bez organizatora;10.12.2026;;18:00;Lublin;lubelskie;Opis;https://x.example.pl;;wszyscy",
  "Minione czytanie;1.12.2026;;18:00;Łódź;łódzkie;Opis;https://bib.example.pl/czytanie;Biblioteka Przykładowa;wszyscy",
  "ODWOŁANE Koncert kolęd;12.12.2026;;17:00;Gdańsk;pomorskie;Koncert odwołany z przyczyn technicznych;https://dk.example.pl/koledy;Dom Kultury Przykładowy;wszyscy",
  "\"Spektakl \"\"Dziadek do orzechów\"\"\";13.12.2026;;18.00;Poznań;wielkopolskie;Balet; bilety w kasie; zapraszamy;https://teatr.example.pl/dziadek;Teatr Przykładowy;wszyscy",
  "\"\"\"Tramwaj zwany pożądaniem\"\" reż. Jan Przykładowy \";14.12.2026;;19.00;Gniezno;wielkopolskie;\"Dramat.\r\nBilety: \"\"20 zł\"\"\r\n\";;Teatr w Gnieźnie Przykładowy;dorośli",
  "Wystawa bez daty początku;;31.01.2027;;Poznań;wielkopolskie;Opis;https://zamek.example.pl/w;Centrum Przykładowe;wszyscy"
];
const CSV = [HEADER, ...ROWS].join("\r\n");
const PAGE = `<html><body><div class="register"><h2>Odkryj kulturę</h2>
  <p>Liczba elementów: {{records.length}}</p>
  <script>window.registers = [{"register":{"columns":[]}}, ${JSON.stringify({ sourceType: "FILE", data: CSV })}];</script>
</div></body></html>`;
const now = new Date("2026-12-05T12:00:00Z");

describe("MKiDN Odkryj kulturę register", () => {
  it("finds the CSV embedded in the page (script or HTML attribute)", () => {
    expect(embeddedRegisterCsv(PAGE)).toBe(CSV);
    const attribute = `<div data-register="${JSON.stringify({ sourceType: "FILE", data: CSV }).replaceAll("\"", "&quot;")}"></div>`;
    expect(embeddedRegisterCsv(attribute)).toBe(CSV);
    expect(embeddedRegisterCsv(`<script>${JSON.stringify({ sourceType: "FILE", data: "a;b\r\n1;2" })}</script>`)).toBeNull();
  });

  it("parses semicolon CSV with quoted line breaks and stray quotes", () => {
    const rows = parseDelimited("a;b;c\r\n\"x\r\ny\";\"q \"\"z\"\"\";3\r\n\"\"\"T\"\" D \";2;\r\nx \"y\";\"\";\"a\"b\r\n");
    expect(rows).toEqual([["a", "b", "c"], ["x\r\ny", "q \"z\"", "3"], ["\"T\" D ", "2", ""], ["x \"y\"", "", "ab"]]);
  });

  it("reads times, ranges and links", () => {
    expect(timesOf("19.15")).toEqual({ start: { h: 19, mi: 15 }, end: null });
    expect(timesOf("10:00-15:00")).toEqual({ start: { h: 10, mi: 0 }, end: { h: 15, mi: 0 } });
    expect(timesOf("")).toEqual({ start: null, end: null });
    expect(linkOf("{https://a.example.pl/x|https://a.example.pl/x}")).toBe("https://a.example.pl/x");
    expect(linkOf("www.b.example.pl")).toBe("https://www.b.example.pl/");
    expect(linkOf("brak")).toBeNull();
    expect(unwrapQuotes("Spektakl \"Dziadek\"\"")).toBe("Spektakl \"Dziadek\"");
    expect(unwrapQuotes("„Koriolan”")).toBe("Koriolan");
    expect(unwrapQuotes("\"A\" i \"B\"")).toBe("\"A\" i \"B\"");
  });

  it("turns rows into facts: organiser seat as assumed venue, voivodeship, description as working data only", () => {
    const { events, skipped } = parseOdkryjKulture(PAGE, ODKRYJ_KULTURE.pageUrl, now);
    expect(skipped).toBe(2); // no organiser, no start date
    const byTitle = Object.fromEntries(events.map(event => [event.title, event]));
    expect(Object.keys(byTitle)).not.toContain("Minione czytanie");

    const fair = byTitle["Jarmark Adwentowy w Muzeum Rzemiosła"];
    expect(fair).toMatchObject({
      startAt: "2026-12-06T09:00:00.000Z", endAt: "2026-12-07T22:59:00.000Z", isAllDay: false, city: "Przykładowo", voivodeship: "mazowieckie",
      venueName: "Muzeum Rzemiosła w Przykładowie", venueAssumed: true, organizerName: "Muzeum Rzemiosła w Przykładowie",
      url: "https://muzeum.example.pl/jarmark", priceType: "free", method: "json_api", keywords: []
    });
    expect(fair.details).toMatchObject({ organizerUrl: "https://muzeum.example.pl/", sourceText: expect.stringContaining("rękodziełem") });
    expect(fair.externalId).toMatch(/^mkidn:[0-9a-f]{24}$/);

    expect(byTitle["Koncert Kameralny"]).toMatchObject({ startAt: "2026-12-08T18:15:00.000Z", endAt: null, city: "Kraków", priceType: "unknown", keywords: ["dorośli"] });
    // No link: the register page stands in; a time range on one day gives the end time.
    expect(byTitle["Warsztaty ceramiczne"]).toMatchObject({ url: ODKRYJ_KULTURE.pageUrl, startAt: "2026-12-09T09:00:00.000Z", endAt: "2026-12-09T14:00:00.000Z" });
    expect(byTitle["Warsztaty ceramiczne"].details?.organizerUrl).toBeUndefined();
    // An exhibition that already opened is kept until it closes; no time = all-day.
    expect(byTitle["Wystawa Pejzaże Mazur"]).toMatchObject({ isAllDay: true, url: "https://www.galeria.example.pl/", endAt: "2027-02-28T22:59:00.000Z" });
    expect(byTitle["ODWOŁANE Koncert kolęd"].status).toBe("cancelled");
    // RFC 4180 as published: quotes doubled inside quoted fields (kept in titles), CRLF inside a description;
    // an unquoted description with semicolons is folded back into one column.
    const ballet = byTitle["Spektakl \"Dziadek do orzechów\""];
    expect(ballet).toMatchObject({ url: "https://teatr.example.pl/dziadek", organizerName: "Teatr Przykładowy", startAt: "2026-12-13T17:00:00.000Z" });
    expect(ballet?.details?.sourceText).toBe("Balet; bilety w kasie; zapraszamy");
    expect(byTitle["\"Tramwaj zwany pożądaniem\" reż. Jan Przykładowy"]).toMatchObject({ url: ODKRYJ_KULTURE.pageUrl, startAt: "2026-12-14T18:00:00.000Z", organizerName: "Teatr w Gnieźnie Przykładowy" });
  });

  it("accepts the bare CSV kept as the raw item, and gov.pl counts as public sector", () => {
    expect(rawBodyFor(MKIDN_CSV, PAGE)).toBe(CSV);
    expect(rawBodyFor("html", PAGE)).toBe(PAGE);
    expect(extractFromBody(MKIDN_CSV, CSV, ODKRYJ_KULTURE.pageUrl, {}, now).events).toHaveLength(7);
    expect(isPublicSectorDomain("gov.pl", "institution")).toBe(true);
    expect(isPublicSectorDomain("notgov.pl", "institution")).toBe(false);
    expect(KNOWN_ADAPTERS["gov.pl"]).toEqual({ integration: MKIDN_CSV, feedUrl: ODKRYJ_KULTURE.pageUrl });
  });

  it("is registered by the weekly seed as a gov.pl institution waiting for legal review", async () => {
    const db = openDb(":memory:");
    try {
      const services: Services = { publicDb: null, serviceDb: null, notify: async () => undefined, geocode: async () => null, catalog: async () => null };
      const fetcher = { get: async (): Promise<FetchResult> => { throw new Error("no network in tests"); }, robotsAllows: async () => true };
      const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "staging" }), fetcher, services, { now: () => now });
      enqueue(db, "discovery", "discovery.seed", {}, { runAfter: now });
      await runtime.runJob(claim(db, ["discovery"], "t", 1000, new Date(Date.now() + 1000))!);
      const row = db.prepare("SELECT * FROM sources WHERE domain = 'gov.pl'").get() as Record<string, unknown> | undefined;
      expect(row).toMatchObject({ url: "https://www.gov.pl/", kind: "institution", status: "discovered", discovered_via: "public_register", name: ODKRYJ_KULTURE.name });
    } finally {
      db.close();
    }
  });

  it("activates the register through its adapter, crawls it daily and stores only the CSV", async () => {
    const fetched: string[] = [];
    const fetcher = {
      async get(url: string): Promise<FetchResult> {
        fetched.push(url);
        const body = url === ODKRYJ_KULTURE.pageUrl ? PAGE : "";
        return { ok: Boolean(body), status: body ? 200 : 404, url, contentType: "text/html", body, bytes: body.length, notModified: false, etag: null, lastModified: null };
      },
      robotsAllows: async () => true
    };
    const db = openDb(":memory:");
    try {
      const services: Services = { publicDb: null, serviceDb: null, notify: async () => undefined, geocode: async () => null, catalog: async () => null };
      const runtime = createRuntime(db, loadConfig({ ENGINE_ENV: "staging" }), fetcher, services, { now: () => now });
      const run = async (agent: string) => { const job = claim(db, [agent], "t", 1000, new Date(Date.now() + 1000))!; await runtime.runJob(job); return JSON.parse((db.prepare("SELECT result FROM jobs WHERE id = ?").get(job.id) as { result: string }).result); };
      const { id } = registerSource(db, { url: ODKRYJ_KULTURE.sourceUrl, name: ODKRYJ_KULTURE.name, kind: ODKRYJ_KULTURE.kind, discoveredVia: "public_register" })!;
      expect(getSource(db, id)?.domain).toBe("gov.pl");
      updateSource(db, id, { status: "approved", legal_rule: "L6_public_sector" });
      enqueue(db, "integration", "integration.activate", { sourceId: id }, { runAfter: now });
      expect(await run("integration")).toMatchObject({ activated: MKIDN_CSV, sample: 7 });
      expect(getSource(db, id)).toMatchObject({ status: "active", integration_type: MKIDN_CSV, feed_url: ODKRYJ_KULTURE.pageUrl, crawl_interval_ms: 86_400_000 });
      expect(fetched).toEqual([ODKRYJ_KULTURE.pageUrl]);

      enqueue(db, "crawler", "crawl.source", { sourceId: id }, { runAfter: now });
      await run("crawler");
      expect((db.prepare("SELECT body FROM raw_items WHERE source_id = ?").get(id) as { body: string }).body).toBe(CSV);
      expect(await run("extraction")).toMatchObject({ events: 7, fresh: 7, detailLinks: 0 });
      const facts = (db.prepare("SELECT facts FROM candidates WHERE source_id = ? ORDER BY id").all(id) as Array<{ facts: string }>).map(row => JSON.parse(row.facts));
      expect(facts.map(row => row.voivodeship)).toContain("pomorskie");
    } finally {
      db.close();
    }
  });
});
