import { describe, expect, it } from "vitest";
import { eventHashtags, TAG_DEFINITIONS, TAG_GROUP_LABELS, timeHashtags } from "../lib/event-tags";
import { easterSunday, longWeekendOf, polishHolidays } from "../lib/long-weekends";

const labels = (hashtags: { label: string }[]) => hashtags.map((hashtag) => hashtag.label);

describe("tag vocabulary", () => {
  it("has unique slugs, URL-safe slugs and a known group for every tag", () => {
    const slugs = TAG_DEFINITIONS.map((tag) => tag.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs.length).toBe(80);
    for (const tag of TAG_DEFINITIONS) {
      expect(tag.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
      expect(TAG_GROUP_LABELS[tag.group]).toBeTruthy();
    }
  });
});

describe("Polish holidays", () => {
  it("computes Easter and the holidays that move with it", () => {
    expect(easterSunday(2026)).toBe("2026-04-05");
    expect(easterSunday(2027)).toBe("2027-03-28");
    expect(easterSunday(2028)).toBe("2028-04-16");
    const holidays = polishHolidays(2027);
    expect(holidays.has("2027-03-29")).toBe(true); // Poniedziałek Wielkanocny
    expect(holidays.has("2027-05-27")).toBe(true); // Boże Ciało
    expect(holidays.has("2027-12-24")).toBe(true); // Wigilia, a day off since 2025
  });
});

describe("long weekends", () => {
  it("finds majówka with and without a bridge day", () => {
    // 2027: Sat 1 May, Sun 2 May, Mon 3 May.
    expect(longWeekendOf("2027-05-01")).toBe("majowka");
    expect(longWeekendOf("2027-05-03")).toBe("majowka");
    expect(longWeekendOf("2027-05-04")).toBeNull();
    // 2028: Mon 1 May, Tue 2 May (bridge), Wed 3 May — with the weekend before.
    expect(longWeekendOf("2028-04-29")).toBe("majowka");
    expect(longWeekendOf("2028-05-02")).toBe("majowka");
  });

  it("counts Boże Ciało with the bridge Friday, 11 November and New Year", () => {
    expect(longWeekendOf("2027-05-27")).toBe("dlugi-weekend"); // Thursday
    expect(longWeekendOf("2027-05-28")).toBe("dlugi-weekend"); // bridge Friday
    expect(longWeekendOf("2027-05-30")).toBe("dlugi-weekend");
    expect(longWeekendOf("2027-11-13")).toBe("dlugi-weekend"); // Thursday 11th, Friday 12th bridge
    expect(longWeekendOf("2027-11-10")).toBeNull();
    expect(longWeekendOf("2027-01-01")).toBe("dlugi-weekend"); // Friday
    expect(longWeekendOf("2027-01-03")).toBe("dlugi-weekend");
  });

  it("leaves out ordinary weekends, Easter and Christmas", () => {
    expect(longWeekendOf("2027-02-13")).toBeNull();
    expect(longWeekendOf("2027-03-28")).toBeNull(); // Easter Sunday
    expect(longWeekendOf("2026-12-26")).toBeNull();
  });
});

describe("date and time hashtags", () => {
  it("marks late starts and evening events running into the night as #Nocne", () => {
    expect(labels(timeHashtags({ startDate: "2027-02-12T22:00:00+01:00" }))).toContain("#Nocne");
    expect(labels(timeHashtags({ startDate: "2027-02-12T21:00:00+01:00", endDate: "2027-02-13T04:00:00+01:00" }))).toContain("#Nocne");
    expect(labels(timeHashtags({ startDate: "2027-02-12T19:00:00+01:00", endDate: "2027-02-12T22:00:00+01:00" }))).not.toContain("#Nocne");
  });

  it("treats midnight starts and all-day events as time unknown", () => {
    expect(labels(timeHashtags({ startDate: "2027-02-12T00:00:00+01:00" }))).not.toContain("#Nocne");
    expect(labels(timeHashtags({ startDate: "2027-02-12T23:00:00+01:00", is_all_day: true }))).not.toContain("#Nocne");
  });

  it("marks events of one day to two weeks as #Wielodniowe, not long exhibitions or one night", () => {
    expect(labels(timeHashtags({ startDate: "2027-02-12T18:00:00+01:00", endDate: "2027-02-14T23:00:00+01:00" }))).toContain("#Wielodniowe");
    expect(labels(timeHashtags({ startDate: "2027-02-12T20:00:00+01:00", endDate: "2027-02-13T04:00:00+01:00" }))).not.toContain("#Wielodniowe");
    expect(labels(timeHashtags({ startDate: "2027-02-01T10:00:00+01:00", endDate: "2027-04-30T18:00:00+02:00" }))).not.toContain("#Wielodniowe");
  });

  it("adds #Majówka and #DługiWeekend from the start day", () => {
    expect(labels(timeHashtags({ startDate: "2027-05-02T15:00:00+02:00" }))).toEqual(["#Majówka"]);
    expect(labels(timeHashtags({ startDate: "2027-05-28T15:00:00+02:00" }))).toEqual(["#DługiWeekend"]);
  });
});

describe("eventHashtags", () => {
  it("puts saved tags by group first, then seasonal and date hashtags, #Bezpłatne last", () => {
    const hashtags = eventHashtags({
      title: "Koncert kolęd",
      startDate: "2026-12-12T22:00:00+01:00",
      tags: ["koledy", "dla-dzieci", "boze-narodzenie"],
      price_type: "free",
      price: "Bezpłatne"
    }, new Date("2026-12-01T12:00:00Z"));
    expect(labels(hashtags)).toEqual(["#DlaDzieci", "#BożeNarodzenie", "#Kolędy", "#KoncertyŚwiąteczne", "#Nocne", "#Bezpłatne"]);
    expect(hashtags.find((hashtag) => hashtag.label === "#Kolędy")?.href).toBe("/tag/koledy");
    expect(hashtags.find((hashtag) => hashtag.label === "#Nocne")?.href).toBeUndefined();
  });

  it("shows the vocabulary name, not the slug", () => {
    expect(labels(eventHashtags({ title: "Piknik", startDate: "2027-06-12T12:00:00+02:00", tags: ["plener", "zapisy"], price_type: null }))).toEqual(["#Plenerowe", "#WymaganeZapisy"]);
  });
});
