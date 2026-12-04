import { describe, expect, it } from "vitest";
import { categorizeInstructions } from "../src/ai/tasks.ts";
import {
  assignableCategorySlugs,
  hasTargetTaxonomy,
  NEW_CATEGORY_SLUGS,
  pluralCategorySlug,
  resolveAssignableCategory,
  TARGET_CATEGORIES
} from "../src/category-taxonomy.ts";
import { writeDescriptions } from "../src/content.ts";
import { classifyEventForDiscovery } from "../src/event-classification.ts";
import type { EventFacts } from "../src/facts.ts";
import { classifyCategory, fallbackCategory } from "../src/quality.ts";
import { potentialSignals } from "../src/tiers.ts";

// Catalogue today (2026-12-04) and after the stage 1 migration of docs/category-taxonomy-plan.md.
const BEFORE = new Set(["koncerty", "kultura", "rodzinne", "inne", "targi", "imprezy", "sport", "stand-up", "kabaret", "festiwale",
  "mecze", "charytatywne", "motoryzacja", "dozynki", "festyny"]);
const AFTER = new Set([...TARGET_CATEGORIES.map(category => category.slug), "kultura", "rodzinne", "charytatywne"]);

const base: EventFacts = {
  externalId: "1", title: "Wydarzenie", startAt: "2026-12-12T17:00:00.000Z", endAt: null, isAllDay: false, venueName: "Dom Kultury",
  address: "ul. Długa 5", city: "Warszawa", postalCode: null, latitude: 52.23, longitude: 21.01, priceType: "free", priceMin: 0, priceMax: 0,
  currency: "PLN", url: "https://dk.example.pl/k", status: "scheduled", organizerName: null, keywords: [], method: "ics"
};
const classify = (title: string, available: ReadonlySet<string>) => classifyCategory({ ...base, title }, available);

describe("category taxonomy", () => {
  it("lists 16 unique target categories with the 7 new ones among them", () => {
    const slugs = TARGET_CATEGORIES.map(category => category.slug);
    expect(slugs).toHaveLength(16);
    expect(new Set(slugs).size).toBe(16);
    expect(NEW_CATEGORY_SLUGS.every(slug => slugs.includes(slug))).toBe(true);
    expect(slugs).not.toContain("kultura");
  });

  it("recognises the target taxonomy only when all children of kultura exist", () => {
    expect(hasTargetTaxonomy(BEFORE)).toBe(false);
    expect(hasTargetTaxonomy(new Set([...BEFORE, "kino"]))).toBe(false);
    expect(hasTargetTaxonomy(AFTER)).toBe(true);
  });

  it("keeps the whole catalogue assignable before the migration and drops parent and to-be-tag categories after", () => {
    expect(assignableCategorySlugs(BEFORE)).toEqual(BEFORE);
    const after = assignableCategorySlugs(AFTER);
    for (const slug of ["kultura", "rodzinne", "charytatywne"]) expect(after.has(slug)).toBe(false);
    expect(after.size).toBe(16);
  });

  it("resolves remembered slugs: merges follow, parents and tags drop, current ones stay", () => {
    const after = assignableCategorySlugs(AFTER);
    expect(resolveAssignableCategory("mecze", after)).toBe("sport");
    expect(resolveAssignableCategory("kabaret", after)).toBe("stand-up");
    expect(resolveAssignableCategory("dozynki", after)).toBe("festyny");
    expect(resolveAssignableCategory("kultura", after)).toBeNull();
    expect(resolveAssignableCategory("rodzinne", after)).toBeNull();
    expect(resolveAssignableCategory("teatr", after)).toBe("teatr");
    expect(resolveAssignableCategory(null, after)).toBeNull();
    expect(resolveAssignableCategory("mecze", BEFORE)).toBe("mecze");
  });

  it("keeps the public URL form of old slugs", () => {
    expect(pluralCategorySlug("kabaret")).toBe("kabarety");
    expect(pluralCategorySlug("Koncert")).toBe("koncerty");
    expect(pluralCategorySlug("teatr")).toBe("teatr");
  });
});

describe("category rules before the migration", () => {
  it("behave as before (old rule set)", () => {
    expect(classify("Teatrzyk dla dzieci: Calineczka", BEFORE)).toBe("rodzinne");
    expect(classify("Spektakl „Wesele”", BEFORE)).toBe("kultura");
    expect(classify("Festyn rodzinny w parku", BEFORE)).toBe("rodzinne");
    expect(classify("Piknik sąsiedzki", BEFORE)).toBe("imprezy");
    expect(classify("Kabaret Moralnego Niepokoju", BEFORE)).toBe("kabaret");
    expect(classify("Mecz Wisła – Ruch", BEFORE)).toBe("mecze");
    expect(classify("Dni Miasta Łowicza", BEFORE)).toBe("festiwale");
    expect(classify("Aukcja charytatywna", BEFORE)).toBe("charytatywne");
  });

  it("use the old source-name hints", () => {
    expect(fallbackCategory({ ...base, title: "Calineczka" }, null, "Muzeum Narodowe", BEFORE)).toBe("kultura");
    expect(fallbackCategory({ ...base, title: "Calineczka" }, "mecze", null, BEFORE)).toBe("mecze");
  });
});

describe("category rules after the migration", () => {
  it.each([
    ["Teatrzyk dla dzieci: Calineczka", "teatr"],
    ["Spektakl „Wesele”", "teatr"],
    ["Opera Carmen", "teatr"],
    ["Koncert w Teatrze Wielkim", "koncerty"],
    ["Muzyka filmowa – koncert", "koncerty"],
    ["Seans filmowy: Dzień świra", "kino"],
    ["Kino plenerowe nad Wisłą", "kino"],
    ["Wernisaż wystawy malarstwa", "wystawy"],
    ["Oprowadzanie kuratorskie", "wystawy"],
    ["Warsztaty ceramiczne dla dorosłych", "warsztaty"],
    ["Spotkanie autorskie z Olgą Tokarczuk", "warsztaty"],
    ["Wykład o astronomii", "warsztaty"],
    ["Spacer z przewodnikiem po Starym Mieście", "turystyka"],
    ["Rajd pieszy szlakiem zamków", "turystyka"],
    ["Spływ kajakowy Krutynią", "turystyka"],
    ["Bieg Niepodległości 10 km", "sport"],
    ["Mecz Wisła – Ruch, I liga", "sport"],
    ["Kabaret Moralnego Niepokoju", "stand-up"],
    ["Stand-up: Rafał Pacześ", "stand-up"],
    ["Festyn rodzinny w parku", "festyny"],
    ["Dożynki gminne", "festyny"],
    ["Dni Miasta Łowicza", "festyny"],
    ["Piknik sąsiedzki", "festyny"],
    ["Zlot food trucków", "kulinaria"],
    ["Festiwal Smaków", "kulinaria"],
    ["Festiwal Muzyki Dawnej", "festiwale"],
    ["Jarmark bożonarodzeniowy", "targi"],
    ["Wieczór planszówek", "gry"],
    ["Konwent fantastyki Pyrkon", "gry"],
    ["Zlot samochodów zabytkowych", "motoryzacja"],
    ["Silent disco party", "imprezy"],
    ["Koncert charytatywny dla Hospicjum", "koncerty"],
    ["Aukcja charytatywna", "inne"]
  ])("%s → %s", (title, expected) => {
    expect(classify(title, AFTER)).toBe(expected);
  });

  it("never gives a parent or to-be-tag category, even when the catalogue still has it", () => {
    for (const title of ["Teatrzyk dla dzieci", "Zbiórka na rzecz schroniska", "Kulturalny wieczór"]) {
      expect(["kultura", "rodzinne", "charytatywne"]).not.toContain(classify(title, AFTER));
    }
  });

  it("map an old source default through its merge and skip old parent defaults", () => {
    const facts = { ...base, title: "Calineczka" };
    expect(fallbackCategory(facts, "mecze", null, AFTER)).toBe("sport");
    expect(fallbackCategory(facts, "kultura", "Muzeum Narodowe", AFTER)).toBe("wystawy");
    expect(fallbackCategory(facts, "rodzinne", "Teatr Lalek Banialuka", AFTER)).toBe("teatr");
    expect(fallbackCategory(facts, null, "Miejska Biblioteka Publiczna", AFTER)).toBe("warsztaty");
    expect(fallbackCategory(facts, null, "Filharmonia Krakowska", AFTER)).toBe("koncerty");
  });

  it("give the AI the target hints and precedence rules only with the target taxonomy", () => {
    const after = categorizeInstructions([...assignableCategorySlugs(AFTER)].sort());
    expect(after).toContain("- teatr: teatr, opera, balet");
    expect(after).toContain("spektakl dla dzieci → teatr");
    expect(after).not.toContain("- kultura:");
    const before = categorizeInstructions([...BEFORE].sort());
    expect(before).toContain("- kultura: teatr, wystawy, kino");
    expect(before).not.toContain("spektakl dla dzieci → teatr");
  });

  it("write descriptions with nouns for the new categories", () => {
    expect(writeDescriptions({ ...base, title: "Wesele" }, "teatr", "Warszawa").short).toMatch(/^Spektakl: /);
    expect(writeDescriptions({ ...base, title: "Festyn" }, "festyny", "Warszawa").short).toMatch(/^Festyn: /);
  });

  it("still sees a team match in a big city once mecze is merged into sport", () => {
    const facts = { ...base, title: "Mecz Legia – Lech, Ekstraklasa", venueName: "Stadion Wojska Polskiego" };
    const signals = (categorySlug: string) => potentialSignals({ facts, categorySlug, cityName: "Warszawa", opportunityScore: 50, otherSources: 0, issues: [] });
    expect(signals("sport")).toContain("mecz w dużym mieście");
    expect(signals("mecze")).toContain("mecz w dużym mieście");
    expect(potentialSignals({ facts: { ...facts, title: "Bieg Niepodległości" }, categorySlug: "sport", cityName: "Warszawa", opportunityScore: 50, otherSources: 0, issues: [] }))
      .not.toContain("mecz w dużym mieście");
  });
});

describe("discovery classification with the #DlaDzieci tag", () => {
  it("treats the dla-dzieci tag like the old rodzinne category", () => {
    const tagged = classifyEventForDiscovery({ title: "Calineczka", categorySlug: "teatr", tags: ["dla-dzieci"] });
    expect(tagged.audiences.has("family")).toBe(true);
    expect(tagged.audiences.has("children")).toBe(true);
    expect(classifyEventForDiscovery({ title: "Calineczka", categorySlug: "rodzinne" }).audiences.has("family")).toBe(true);
    expect(classifyEventForDiscovery({ title: "Calineczka", categorySlug: "teatr" }).audiences.size).toBe(0);
  });

  it("gives moods to the new categories", () => {
    expect(classifyEventForDiscovery({ title: "Wesele", categorySlug: "teatr" }).moods.has("culture")).toBe(true);
    expect(classifyEventForDiscovery({ title: "Obrazy", categorySlug: "wystawy" }).moods.has("culture")).toBe(true);
    expect(classifyEventForDiscovery({ title: "Ceramika", categorySlug: "warsztaty" }).moods.has("educational")).toBe(true);
  });
});
