import { describe, expect, it } from "vitest";
import { confirms, extractHtmlDetail, extractHtmlListing, mergeConfirmed } from "../src/extract/html.ts";
import { findDates, inferYear, toIsoRange } from "../src/extract/pldate.ts";

const now = new Date("2026-11-30T12:00:00Z");

describe("Polish dates", () => {
  it("reads word, numeric, ISO and Roman dates with times", () => {
    const found = findDates("Koncert 12 grudnia 2026, godz. 19:00 | Spektakl 13.12.2026 / 18.00 | Wystawa 2027-01-05 | Gala 20 XII 2026", now);
    expect(found.map(date => [date.start, date.time])).toEqual([
      [{ y: 2026, m: 12, d: 12 }, { h: 19, mi: 0 }],
      [{ y: 2026, m: 12, d: 13 }, { h: 18, mi: 0 }],
      [{ y: 2027, m: 1, d: 5 }, null],
      [{ y: 2026, m: 12, d: 20 }, null]
    ]);
  });

  it("reads ranges within and across months", () => {
    const [within, across, numeric] = findDates("Jarmark 12–14 grudnia 2026 · Festiwal 30 listopada – 2 grudnia 2026 · Targi 5-7.02.2027", now);
    expect([within.start, within.end]).toEqual([{ y: 2026, m: 12, d: 12 }, { y: 2026, m: 12, d: 14 }]);
    expect([across.start, across.end]).toEqual([{ y: 2026, m: 11, d: 30 }, { y: 2026, m: 12, d: 2 }]);
    expect([numeric.start, numeric.end]).toEqual([{ y: 2027, m: 2, d: 5 }, { y: 2027, m: 2, d: 7 }]);
  });

  it("flags publication dates and limits yearless dates to the next 120 days", () => {
    const [published] = findDates("Opublikowano: 27.11.2026", now);
    expect(published.published).toBe(true);
    expect(findDates("koncert 20 grudnia", now)[0]).toMatchObject({ start: { y: 2026, m: 12, d: 20 }, yearInferred: true });
    expect(inferYear(2, 14, now)).toBe(2027);
    // "zagra 1 maja" in last spring's news must not become next May.
    expect(findDates("zagra 1 maja we Wrocławiu", now)).toEqual([]);
  });

  it("does not take a bare dotted number for a time", () => {
    const [date] = findDates("12 grudnia 2026 12.30 zł", now);
    expect(date.time).toBeNull();
    expect(toIsoRange(date)).toMatchObject({ isAllDay: true, startAt: "2026-12-11T23:00:00.000Z" });
  });
});

const LISTING = `<html><body>
<nav><ul><li><a href="/kontakt">Kontakt 01.12.2026</a></li><li><a href="/o-nas">O nas 02.12.2026</a></li></ul></nav>
<main><h1>Wydarzenia</h1><div class="row">
  <div class="col card"><a class="event" href="/wydarzenia/1,koncert-kolend"><span class="date">12.12.2026</span>
    <h3 class="title"><span class="sr-only">Więcej o wydarzeniu:</span> Koncert kolęd</h3><span class="tags"><span>Sala kameralna</span><span>bilety: 40 zł</span></span></a></div>
  <div class="col card"><a class="event" href="/wydarzenia/2,spektakl"><span class="date">14.12.2026 / 18.00</span>
    <h3 class="title">Spektakl „Opowieść wigilijna”</h3><span class="place">Miejsce: Duża scena</span></a></div>
  <div class="col card"><a class="event" href="/wydarzenia/3,wernisaz"><span class="date">03.01.2027</span>
    <h3 class="title">Wernisaż wystawy fotografii</h3></a></div>
  <div class="col card"><a class="event" href="/wydarzenia/0,stare"><span class="date">10.11.2026</span><h3 class="title">Minione wydarzenie</h3></a></div>
</div></main>
<footer><p>Copyright 2026</p></footer></body></html>`;

describe("HTML listing reader", () => {
  it("reads one event per repeated card, inside its own container, skipping past and chrome", () => {
    const result = extractHtmlListing(LISTING, "https://kultura.example.pl/wydarzenia", { now, city: "Tarnów", defaultVenue: "Centrum Sztuki" });
    expect(result.events.map(event => [event.title, event.startAt, event.isAllDay, event.url])).toEqual([
      ["Koncert kolęd", "2026-12-11T23:00:00.000Z", true, "https://kultura.example.pl/wydarzenia/1,koncert-kolend"],
      ["Spektakl „Opowieść wigilijna”", "2026-12-14T17:00:00.000Z", false, "https://kultura.example.pl/wydarzenia/2,spektakl"],
      ["Wernisaż wystawy fotografii", "2027-01-02T23:00:00.000Z", true, "https://kultura.example.pl/wydarzenia/3,wernisaz"]
    ]);
    expect(result.events[0]).toMatchObject({ priceType: "paid", priceMin: 40, city: "Tarnów", method: "html", venueName: "Centrum Sztuki", evidence: { reader: "listing", confirmedByDetail: false, venueAssumed: true } });
    expect(result.events[1]).toMatchObject({ venueName: "Duża scena", evidence: { venueAssumed: false } });
    expect(result.events.every(event => !event.title.includes("Kontakt"))).toBe(true);
  });

  it("never takes a labelled publication date as the event date", () => {
    const news = `<main><div class="list">
      <div class="wpis"><time datetime="2026-12-01" aria-label="data publikacji: 1 grudnia 2026">01.12.2026</time><h2>Relacja z koncertu</h2><a href="/a">czytaj</a></div>
      <div class="wpis"><time datetime="2026-12-02" aria-label="data publikacji: 2 grudnia 2026">02.12.2026</time><h2>Podsumowanie roku</h2><a href="/b">czytaj</a></div>
      <div class="wpis"><span class="post-date">Opublikowano: 03.12.2026</span><h2>Nowy dyrektor</h2><a href="/c">czytaj</a></div>
    </div></main>`;
    expect(extractHtmlListing(news, "https://gok.example.pl/aktualnosci", { now }).events).toEqual([]);
  });
});

const DETAIL = `<html><head><meta property="og:title" content="Koncert kolęd | Dom Kultury"></head><body>
<header><a href="/">Dom Kultury</a> Dziś: 30.11.2026</header>
<main><article><h1>Koncert kolęd</h1><p class="meta">Dodano: 20.11.2026</p>
<ul><li>Data: 12 grudnia 2026</li><li>Godzina: 18:30</li><li>Miejsce: Sala widowiskowa, ul. Kościuszki 5</li><li>Wstęp wolny</li></ul>
<p>Zapraszamy na wieczór kolęd w wykonaniu chóru. Zapisy do 5 grudnia 2026.</p></article></main></body></html>`;

describe("HTML detail reader", () => {
  it("prefers labelled facts and ignores publication and header dates", () => {
    const event = extractHtmlDetail(DETAIL, "https://dk.example.pl/koncert-koled", { now, city: "Gorlice" });
    expect(event).toMatchObject({ title: "Koncert kolęd", startAt: "2026-12-12T17:30:00.000Z", isAllDay: false, venueName: "Sala widowiskowa, ul. Kościuszki 5", priceType: "free", city: "Gorlice", evidence: { reader: "detail" } });
  });

  it("refuses a page with several unlabelled event dates", () => {
    const ambiguous = `<main><article><h1>Ferie w bibliotece</h1><p>Spotkania 12.01.2027, 19.01.2027 i 26.01.2027 o godz. 10:00.</p></article></main>`;
    expect(extractHtmlDetail(ambiguous, "https://bib.example.pl/ferie", { now })).toBeNull();
    const single = `<main><article><h1>Bajkowe czytanie</h1><p>Zapraszamy dzieci 12.01.2027 o godz. 10:00 do czytelni.</p></article></main>`;
    expect(extractHtmlDetail(single, "https://bib.example.pl/czytanie", { now })).toMatchObject({ startAt: "2027-01-12T09:00:00.000Z" });
  });

  it("confirms a listing item only with the same day and a matching title, then adds the page's time and venue", () => {
    const listing = extractHtmlListing(LISTING, "https://kultura.example.pl/wydarzenia", { now, defaultVenue: "Centrum Sztuki" }).events[0];
    const detail = extractHtmlDetail(DETAIL, "https://kultura.example.pl/wydarzenia/1,koncert-kolend", { now })!;
    expect(confirms(listing, detail)).toBe(true);
    const merged = mergeConfirmed(listing, detail);
    expect(merged).toMatchObject({ externalId: listing.externalId, startAt: "2026-12-12T17:30:00.000Z", isAllDay: false, venueName: "Sala widowiskowa, ul. Kościuszki 5", evidence: { confirmedByDetail: true, venueAssumed: false } });
    expect(confirms(listing, { ...detail, startAt: "2026-12-13T17:30:00.000Z" })).toBe(false);
    expect(confirms(listing, { ...detail, title: "Turniej szachowy" })).toBe(false);
  });
});
