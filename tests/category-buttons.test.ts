import { describe, expect, it } from "vitest";
import { categoryButtonCountsQuery, visibleCategoryButtons } from "../lib/category-buttons";

const option = (name: string, slug: string) => ({ id: slug, name, slug, icon: null, color: null });
const buttons = [
  option("Koncerty", "koncerty"),
  option("Sport", "sport"),
  option("Dla dzieci", "tag/dla-dzieci"),
  option("Charytatywne", "tag/charytatywne"),
  option("Inne", "inne")
];

describe("visible category buttons", () => {
  it("hides buttons without events and keeps the popularity order with Inne last", () => {
    const counts = { koncerty: 4, inne: 2, "tag/dla-dzieci": 1, "tag/charytatywne": 0 };
    expect(visibleCategoryButtons(buttons, counts).map(item => item.slug)).toEqual(["koncerty", "tag/dla-dzieci", "inne"]);
  });

  it("keeps the selected category even when it has no events", () => {
    const counts = { koncerty: 4, "tag/dla-dzieci": 0, "tag/charytatywne": 0 };
    expect(visibleCategoryButtons(buttons, counts, "Sport").map(item => item.name)).toEqual(["Koncerty", "Sport"]);
    expect(visibleCategoryButtons(buttons, counts, "Charytatywne").map(item => item.name)).toEqual(["Koncerty", "Charytatywne"]);
  });

  it("shows every button without counts and tag buttons whose count is unknown", () => {
    expect(visibleCategoryButtons(buttons, null)).toBe(buttons);
    expect(visibleCategoryButtons(buttons, { koncerty: 1 }).map(item => item.slug)).toEqual(["koncerty", "tag/dla-dzieci", "tag/charytatywne"]);
  });

  it("asks for counts with the current filters but without the category, page and sort", () => {
    expect(categoryButtonCountsQuery("page=1&pageSize=12&q=jazz&categorySlug=tag%2Fdla-dzieci&citySlug=lodz&radius=10&sort=nearest&kiedy=today"))
      .toBe("q=jazz&citySlug=lodz&radius=10&kiedy=today");
  });
});
