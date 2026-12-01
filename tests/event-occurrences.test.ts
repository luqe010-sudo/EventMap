import { describe, expect, it } from "vitest";
import { formatMoreOccurrences, groupOccurrences, occurrenceGroupKey } from "../lib/event-occurrences";
import { formatOccurrenceDate } from "../lib/event-presentation";

type Item = { id: string; title: string; start: string; location: { id: string | null } | null };
const item = (id: string, title: string, start: string, locationId: string | null = "venue-1"): Item =>
  ({ id, title, start, location: locationId ? { id: locationId } : null });

describe("occurrence grouping", () => {
  it("groups the same title at the same venue, ignoring case, diacritics and punctuation", () => {
    expect(occurrenceGroupKey(item("a", "Straszny dwór – Moniuszko", "")))
      .toBe(occurrenceGroupKey(item("b", "STRASZNY DWOR - moniuszko", "")));
  });

  it("never groups different venues, missing venues or different titles", () => {
    const base = occurrenceGroupKey(item("a", "Pubquiz", ""));
    expect(occurrenceGroupKey(item("b", "Pubquiz", "", "venue-2"))).not.toBe(base);
    expect(occurrenceGroupKey(item("c", "Pubquiz", "", null))).not.toBe(occurrenceGroupKey(item("d", "Pubquiz", "", null)));
    expect(occurrenceGroupKey(item("e", "Pubquiz finał", ""))).not.toBe(base);
  });

  it("keeps the caller's order of groups and lists the other dates chronologically", () => {
    const groups = groupOccurrences([
      item("show-2", "Spektakl", "2026-12-05T18:00:00Z"),
      item("other", "Koncert", "2026-12-03T18:00:00Z"),
      item("show-3", "Spektakl", "2026-12-09T18:00:00Z"),
      item("show-1", "Spektakl", "2026-12-04T18:00:00Z")
    ], record => record.start);
    expect(groups.map(group => group.representative.id)).toEqual(["show-2", "other"]);
    expect(groups[0].others.map(other => other.id)).toEqual(["show-1", "show-3"]);
    expect(groups[1].others).toEqual([]);
  });
});

describe("occurrence labels", () => {
  it("uses Polish plural forms", () => {
    expect([1, 2, 4, 5, 12, 14, 22, 25, 112].map(formatMoreOccurrences)).toEqual([
      "jeszcze 1 termin", "jeszcze 2 terminy", "jeszcze 4 terminy", "jeszcze 5 terminów", "jeszcze 12 terminów",
      "jeszcze 14 terminów", "jeszcze 22 terminy", "jeszcze 25 terminów", "jeszcze 112 terminów"
    ]);
  });

  it("shows the Warsaw hour, and no hour for all-day dates", () => {
    expect(formatOccurrenceDate({ startDate: "2026-12-05T18:00:00Z", isAllDay: false })).toBe("sob., 5 gru · 19:00");
    expect(formatOccurrenceDate({ startDate: "2026-12-04T23:00:00Z", isAllDay: true })).toBe("sob., 5 gru");
  });
});
